"""The one picture every toy person is drawn with (docs/toy-people.md#the-atlas): eight faces and the cloth, straw, wood and metal.

A recipe declares this file as the Python input ``atlas`` and calls ``paint(shapes)``. The picture multiplies the colour of the face it lies on, so white
keeps the colour, and one cell serves every skin and every shirt. It is drawn from formulas at three times its size with a fixed random seed.
"""
import numpy as np

CELL, OVER = 256, 3


class Cell:
    """One cell's colours with its places: ``s`` from left to right and ``t`` from below, 0 to 1 inside the margin."""

    def __init__(self, margin):
        n = CELL * OVER
        step = (np.arange(n) + .5) / n
        self.s = ((step - margin) / (1 - 2 * margin))[None, :].repeat(n, 0)
        self.t = ((1 - step - margin) / (1 - 2 * margin))[:, None].repeat(n, 1)
        self.colour = np.ones((n, n, 3))
        self.soft = 1.6 / n

    def lay(self, mask, tone):
        """Multiply by ``tone`` where ``mask`` is 1."""
        tone = np.broadcast_to(np.asarray(tone, float), (3,))
        self.colour *= 1 - mask[..., None] * (1 - tone)

    def put(self, mask, tone):
        tone = np.broadcast_to(np.asarray(tone, float), (3,))
        self.colour += mask[..., None] * (tone - self.colour)

    def edge(self, distance):
        return np.clip(.5 - distance / (2 * self.soft), 0, 1)

    def disc(self, s, t, r, tall=1.0):
        return self.edge(np.hypot(self.s - s, (self.t - t) / tall) - r)

    def glow(self, s, t, r, tall=1.0):
        return np.exp(-((self.s - s) ** 2 + ((self.t - t) / tall) ** 2) / r ** 2)

    def line(self, points, r):
        far = np.full_like(self.s, 9.0)
        for (a, b), (c, d) in zip(points, points[1:]):
            u, v = c - a, d - b
            f = np.clip(((self.s - a) * u + (self.t - b) * v) / (u * u + v * v + 1e-9), 0, 1)
            far = np.minimum(far, np.hypot(self.s - a - f * u, self.t - b - f * v))
        return self.edge(far - r)

    def rect(self, s, t, wide, tall, r=.0):
        return self.edge(np.hypot(np.maximum(np.abs(self.s - s) - wide / 2 + r, 0), np.maximum(np.abs(self.t - t) - tall / 2 + r, 0)) - r)

    def frame(self, s, t, wide, tall, line, r=.01):
        return self.rect(s, t, wide, tall, r) - self.rect(s, t, wide - 2 * line, tall - 2 * line, r)

    def shape(self, points):
        """A filled polygon."""
        inside = np.zeros(self.s.shape, bool)
        for (a, b), (c, d) in zip(points, points[1:] + points[:1]):
            if b != d:
                crosses = (b > self.t) != (d > self.t)
                inside ^= crosses & (self.s < (c - a) * (self.t - b) / (d - b) + a)
        return inside.astype(float)

    def small(self):
        n = CELL
        return self.colour.reshape(n, OVER, n, OVER, 3).mean((1, 3))


def noise(rng, cells, n, stretch=(1, 1)):
    """Soft noise between -1 and 1; ``cells`` patches across, longer by ``stretch``."""
    rows, columns = max(2, round(cells / stretch[1])), max(2, round(cells / stretch[0]))
    grid = rng.uniform(-1, 1, (rows + 1, columns + 1))
    y, x = np.linspace(0, rows, n, endpoint=False), np.linspace(0, columns, n, endpoint=False)
    i, j = y.astype(int), x.astype(int)
    f, g = (y - i)[:, None], (x - j)[None, :]
    f, g = f * f * (3 - 2 * f), g * g * (3 - 2 * g)
    a, b, c, d = grid[i][:, j], grid[i][:, j + 1], grid[i + 1][:, j], grid[i + 1][:, j + 1]
    return (a * (1 - g) + b * g) * (1 - f) + (c * (1 - g) + d * g) * f


LIP, MOUTH, TONGUE, BLUSH, LINE = (.60, .30, .27), (.36, .12, .12), (.93, .50, .47), (1.0, .74, .69), (.76, .66, .62)
MOUTH_AT = .345


def curve(wide, bend, at=MOUTH_AT, middle=.5):
    """A mouth ``wide`` across that turns up by ``bend``."""
    return [(middle + x * wide / 2, at + bend * (x * x - .45)) for x in np.linspace(-1, 1, 15)]


def face(c, kind, rng):
    n = c.s.shape[0]
    blush = {"gruff": .35, "stubble": .55, "old": .85}.get(kind, 1.0)
    for side in (-1, 1):
        c.lay(np.clip(c.glow(.5 + side * .285, .395, .085, .72) * blush, 0, 1), BLUSH)
    if kind in ("stubble", "gruff"):
        jaw = np.clip((.44 + .55 * np.abs(c.s - .5) ** 1.4 - c.t) / .07, 0, 1) * np.clip((.46 - np.abs(c.s - .5)) / .08, 0, 1)
        c.lay(jaw * (.80 + .20 * noise(rng, 120, n)), (.76, .72, .72))
        c.put(np.clip(c.glow(.5, MOUTH_AT, .11, .42) * 1.3, 0, 1) * .55, 1.0)
    if kind == "freckles":
        for side in (-1, 1):
            for x, y in ((.13, .44), (.17, .475), (.20, .43), (.235, .465), (.165, .405), (.27, .43)):
                c.lay(c.disc(.5 + side * x, y + .004 * side, .0085), (.80, .62, .52))
    if kind == "old":
        for side in (-1, 1):
            for d in (-1, 0, 1):
                c.lay(c.line([(.5 + side * .285, .555 + d * .020), (.5 + side * .325, .562 + d * .036)], .0045), LINE)
            c.lay(c.line([(.5 + side * .115, .455), (.5 + side * .150, .405), (.5 + side * .155, .350)], .0055), LINE)
            c.lay(c.line([(.5 + side * .135, .470), (.5 + side * .185, .452), (.5 + side * .235, .468)], .0045), LINE)
        for y in (.735, .765):
            c.lay(c.line([(.5 + x, y + .10 * x * x) for x in np.linspace(-.14, .14, 7)], .0045), LINE)
    if kind in ("smile", "freckles", "old"):
        c.lay(c.line(curve(.21, .058), .0105), LIP)
        for side in (-1, 1):
            c.lay(c.line([(.5 + side * .100, .380), (.5 + side * .116, .368)], .008), LIP)
    elif kind == "calm":
        c.lay(c.line(curve(.15, .026), .0105), LIP)
    elif kind == "stubble":
        c.lay(c.line(curve(.20, .034, middle=.508), .0115), LIP)
    elif kind == "gruff":
        c.lay(c.line(curve(.19, -.026), .0125), LIP)
        c.lay(c.line([(.705, .60), (.725, .50), (.715, .42)], .007), (.80, .55, .52))
        for y in (.565, .515, .465):
            c.lay(c.line([(.698, y - .008), (.740, y + .008)], .0045), (.80, .55, .52))
        for side in (-1, 1):
            c.lay(c.line([(.5 + side * .020, .62), (.5 + side * .034, .585)], .006), LINE)
    else:
        wide, deep = (.20, .070) if kind == "grin" else (.225, .125)
        lips = [(.5 + x * wide / 2, MOUTH_AT + .030 + .012 * x * x) for x in np.linspace(-1, 1, 13)] + [(.5 + x * wide / 2, MOUTH_AT + .042 - deep * (1 - abs(x) ** 2.4)) for x in np.linspace(1, -1, 25)][1:-1]
        c.put(np.maximum(c.shape(lips), c.line(lips + lips[:1], .007)), LIP)
        c.put(c.shape(lips), MOUTH)
        c.put(c.shape(lips) * c.disc(.5, MOUTH_AT + .042 - deep * 1.02, wide * .31, .72), TONGUE)
        c.put(c.shape(lips) * np.clip((c.t - MOUTH_AT - .014) / .004, 0, 1), 1.0)
        for side in (-1, 1):
            c.lay(c.line([(.5 + side * (wide / 2 + .004), MOUTH_AT + .056), (.5 + side * (wide / 2 + .018), MOUTH_AT + .038)], .007), LIP)


def cloth(c, kind, rng):
    s, t, n = c.s, c.t, c.s.shape[0]
    weave = 1 + .018 * noise(rng, 90, n) + .025 * noise(rng, 9, n)
    buttons = lambda ys, tone=.55: [(c.lay(c.disc(.5, y, .011), tone), c.lay(c.disc(.497, y + .003, .0035), 1.25)) for y in ys]
    stitch = lambda points: c.lay(c.line(points, .0032) * (np.sin((s + t) * 260) > -.2), .72)
    if kind == "plain":
        return
    if kind == "shade":
        c.colour *= .72
    elif kind == "mid":
        c.colour *= .66
    elif kind == "plaid":
        for at, wide, tone in ((0, .20, .74), (.10, .035, .62), (.5, .16, .84)):
            for axis in (s, t):
                c.lay(c.edge(np.abs((axis * 5 + at + .5) % 1 - .5) / 5 - wide / 10), tone)
    elif kind == "stripes":
        c.lay(c.edge(np.abs((t * 5) % 1 - .5) / 5 - .046), .50)
    elif kind == "dots":
        c.colour *= .74
        for row in range(10):
            for column in range(-1, 14):
                c.put(c.disc((column + .5 * (row % 2)) / 13, (row + .5) / 10, .015), 1.0)
    elif kind == "denim":
        c.colour *= (.93 + .05 * np.sin((s * 1.0 + t) * 420) * np.cos((s - t) * 300) + .06 * noise(rng, 14, n))[..., None]
        for x in (.25, .75):
            c.lay(c.line([(x, 0), (x, 1)], .006), .70)
            for d in (-.014, .014):
                c.put(c.line([(x + d, 0), (x + d, 1)], .0026) * (np.sin(t * 300) > -.3), 1.18)
        c.put(c.glow(.5, .50, .13, .9) * .28, 1.10)
    elif kind == "knit":
        c.colour *= (.90 + .075 * np.cos(s * np.pi * 2 * 32) + .040 * np.cos((t * 34 + np.abs((s * 32) % 1 - .5) * 1.4) * np.pi * 2))[..., None]
    elif kind == "hair":
        strands = .55 * noise(rng, 46, n, (1, 14)) + .45 * noise(rng, 18, n, (1, 10))
        c.colour *= (.89 + .13 * strands + .07 * np.exp(-((t - .66) / .10) ** 2))[..., None]
    elif kind in ("shirt", "keeper", "jacket"):
        c.colour *= (.965 * weave)[..., None]
        if kind == "jacket":
            c.lay(c.line([(.5, 0), (.5, 1)], .010), .52)
            c.put(c.line([(.5, 0), (.5, 1)], .0035) * (np.sin(t * 380) > 0), 1.0)
            for side in (-1, 1):
                c.lay(c.line([(.5 + side * .115, .34), (.5 + side * .085, .14)], .0060), .56)
                c.lay(c.line([(.5 + side * .03, .70), (.5 + side * .25, .66), (.5 + side * .5, .70)], .0045), .74)
        else:
            c.lay(c.line([(.478, 0), (.478, 1)], .0040), .74)
            c.lay(c.line([(.522, 0), (.522, 1)], .0030), .86)
            buttons((.12, .30, .48, .66, .84))
            for side in ((1,) if kind == "shirt" else (-1, 1)):
                x = .5 + side * .105
                c.lay(c.rect(x, .60, .088, .150, .012), .90)
                c.lay(c.frame(x, .60, .088, .150, .0050, .012), .66)
                if kind == "keeper":
                    c.lay(c.rect(x, .655, .092, .044, .010), .86)
                    c.lay(c.frame(x, .655, .092, .044, .0050, .010), .60)
                    c.lay(c.disc(x, .642, .009), .50)
            if kind == "keeper":
                c.put(c.rect(.395, .735, .070, .030, .006), 1.12)
                c.lay(c.line([(.375, .735), (.415, .735)], .0045), .45)
        c.lay(c.line([(0, .035), (1, .035)], .0035), .80)
    elif kind == "hivis":
        c.colour *= weave[..., None]
        c.lay(c.line([(.5, 0), (.5, 1)], .008), .55)
        for side in (-1, 1):
            c.lay(c.frame(.5 + side * .105, .26, .100, .130, .0050, .008), .70)
        c.lay(c.line([(0, .02), (1, .02)], .010), .72)
    elif kind == "bib":
        c.colour *= (.95 * weave)[..., None]
        c.lay(c.rect(.5, .54, .125, .30, .014), .92)
        c.lay(c.frame(.5, .54, .125, .30, .0055, .014), .64)
        c.lay(c.line([(.44, .60), (.56, .60)], .0040), .70)
        for x in (.385, .615):
            stitch([(x, .06), (x, .94)])
        stitch([(.38, .93), (.62, .93)])
    elif kind == "tunic":
        c.colour *= (.95 + .035 * noise(rng, 110, n) + .06 * noise(rng, 7, n))[..., None]
        c.lay(c.shape([(.468, 1.03), (.532, 1.03), (.5, .66)]), .50)
        for y in (.72, .78, .84, .90):
            w = .010 + (y - .66) * .09
            c.put(c.line([(.5 - w, y), (.5 + w, y + .045)], .0046), .98)
            c.put(c.line([(.5 + w, y), (.5 - w, y + .045)], .0046), .98)
        for x, y in ((.29, .30), (.80, .52)):
            c.lay(c.rect(x, y, .085, .11, .006), .84)
            c.lay(c.frame(x, y, .085, .11, .0040, .006) * (np.sin((s + t) * 330) > -.2), .55)
    elif kind == "apron":
        c.colour *= (.98 * weave)[..., None]
        c.lay(c.frame(.5, .30, .17, .30, .0050, .012), .68)
        c.lay(c.line([(.5, .15), (.5, .45)], .0040), .72)
        c.lay(c.line([(0, .94), (1, .94)], .0045), .75)
    elif kind == "leather":
        c.colour *= (.93 + .06 * noise(rng, 26, n) + .05 * noise(rng, 6, n))[..., None]
        for y in (.07, .93):
            c.lay(c.line([(0, y), (1, y)], .0040) * (np.sin(s * 330) > -.3), .66)
    elif kind == "wood":
        c.colour *= (.92 + .09 * noise(rng, 42, n, (1, 12)) + .05 * noise(rng, 10, n, (1, 6)))[..., None]
    elif kind == "straw":
        ring = np.cos(t * np.pi * 2 * 15)
        c.colour *= (.91 + .055 * ring + .050 * np.sign(ring) * np.cos(s * np.pi * 2 * 48) + .03 * noise(rng, 40, n))[..., None]
    elif kind == "metal":
        c.colour *= (.92 + .05 * noise(rng, 60, n, (14, 1)) + .06 * np.sin(s * np.pi * 4))[..., None]
        for x in np.arange(12) / 12 + 1 / 24:
            c.lay(c.disc(x, .10, .013), .70)
            c.put(c.disc(x - .003, .105, .006), 1.10)
    elif kind == "shoe":
        c.lay(c.line([(0, .33), (1, .33)], .008), .74)
        c.lay(c.shape([(.44, .52), (.56, .52), (.56, .98), (.44, .98)]), .86)
        for y in (.56, .66, .76, .86):
            c.put(c.line([(.45, y), (.55, y + .03)], .011), 1.15)
        for side in (-1, 1):
            c.lay(c.line([(.5 + side * .19, .40), (.5 + side * .25, .70)], .015), .80)
    elif kind == "fur":
        c.colour *= (.86 + .13 * noise(rng, 26, n, (1, 2.4)) + .07 * noise(rng, 70, n, (1, 3)))[..., None]
    elif kind == "floral":
        c.colour *= .80
        places = [((i + .5 * (j % 2) + .12 * rng.uniform(-1, 1)) / 9, (j + .5 + .16 * rng.uniform(-1, 1)) / 8) for i in range(10) for j in range(8)]
        for x, y in places:
            turn = rng.uniform(0, 6)
            for k in range(5):
                c.put(c.disc(x + .017 * np.cos(turn + k * 1.2566), y + .020 * np.sin(turn + k * 1.2566), .0125), 1.0)
            c.put(c.disc(x, y, .0095), .62)
    elif kind == "paw":
        c.colour *= .66
        c.put(c.disc(.5, .50, .043, 1.18), 1.0)
        for x, y in ((-.062, .625), (-.023, .690), (.023, .690), (.062, .625)):
            c.put(c.disc(.5 + x, y, .0195, 1.7), 1.0)
    else:
        raise ValueError(f"no such cell: {kind}")


def paint(shapes):
    """The atlas as rows of sRGB values from 0 to 1, the top row first."""
    rows = []
    for row in range(shapes.ROWS):
        cells = []
        for name in shapes.CELLS[row * shapes.COLUMNS:(row + 1) * shapes.COLUMNS]:
            c, rng = Cell(shapes.MARGIN), np.random.default_rng([7, shapes.CELLS.index(name)])
            if name.startswith("face."):
                face(c, name[5:], rng)
            else:
                cloth(c, name, rng)
            cells.append(np.clip(c.small(), 0, 1))
        rows.append(np.concatenate(cells, 1))
    return np.concatenate(rows, 0)
