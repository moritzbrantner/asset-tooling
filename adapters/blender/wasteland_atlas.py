"""The shared atlas of the wasteland kit (docs/wasteland-kit.md): one 2048 px base colour page and its roughness and
metalness, painted with numpy.

Dustline looks down from 14 m to 210 m, mostly 45-60 m, where a pixel is 3-5 cm. The cells hold what reads from there:
the seams, rivets and patches of salvaged sheet metal, ribs, folds, cracks and streaks of rust, drawn a little larger
than life.

``CELLS`` are surfaces that repeat every ``metres``; ``DECALS`` are pictures a quad shows once (doors, a tyre, a grille);
``PAINTS`` are plain colours. Every cell also has a swatch of its mean colour for the coarse levels. ``flag``, ``coat``
and ``lamp`` paints are what a consumer tints or lets glow: see the ``tribe`` and ``glow`` nodes of the kit.
"""

import numpy as np

EDGE = 2048
GUTTER = 16  # on every side of a cell, filled with the cell's own repeat

# name: x, y, width, height in pixels from the top left, the metres it repeats at, roughness, metalness.
CELLS = {
    "sheet": (0, 0, 512, 512, 4.0, 0.62, 0.15),
    "container": (512, 0, 512, 512, 4.0, 0.7, 0.1),
    "rust": (1024, 0, 512, 512, 4.0, 0.88, 0.05),
    "armour": (1536, 0, 512, 512, 4.0, 0.55, 0.3),
    "tarp": (0, 512, 512, 512, 4.0, 0.92, 0.0),
    "concrete": (512, 512, 512, 512, 5.0, 0.94, 0.0),
    "solar": (1024, 512, 512, 512, 4.0, 0.25, 0.1),
    "white": (1536, 512, 512, 512, 4.0, 0.6, 0.05),
    "rock": (0, 1024, 512, 512, 5.0, 0.96, 0.0),
    "junk": (512, 1024, 512, 512, 3.0, 0.75, 0.2),
    "cloth": (1024, 1024, 256, 256, 1.0, 0.95, 0.0),
    "flag": (1280, 1024, 256, 256, 2.0, 0.85, 0.0),
    "leaf": (1024, 1280, 256, 256, 1.6, 0.9, 0.0),
    "soil": (1280, 1280, 256, 256, 2.0, 0.98, 0.0),
    "grate": (1536, 1024, 256, 256, 1.0, 0.6, 0.3),
    "planks": (1792, 1024, 256, 256, 2.0, 0.9, 0.0),
    "film": (1536, 1280, 256, 256, 2.0, 0.3, 0.0),
    "asphalt": (1792, 1280, 256, 256, 3.0, 0.95, 0.0),
}
# name: x, y, width, height in pixels, roughness.
DECALS = {
    "hatch": (0, 1536, 256, 256, 0.6),
    "roller": (256, 1536, 256, 256, 0.6),
    "window": (512, 1536, 256, 256, 0.3),
    "tyre": (768, 1536, 256, 256, 0.85),
    "grille": (1024, 1536, 256, 256, 0.5),
    "vent": (1280, 1536, 256, 256, 0.6),
    "stripes": (1536, 1536, 256, 128, 0.7),
    "gauges": (1536, 1664, 256, 128, 0.4),
    "cross": (1792, 1536, 256, 256, 0.6),
    "windscreen": (0, 1792, 256, 128, 0.25),
    "drum-lid": (0, 1920, 128, 128, 0.6),
    "crate": (128, 1920, 128, 128, 0.85),
    "face": (256, 1792, 128, 128, 0.8),
    "vest": (384, 1792, 128, 128, 0.8),
    "toolbelt": (256, 1920, 256, 128, 0.8),
    "water": (512, 1792, 256, 256, 0.15),
}
SWATCHES = (1024, 1792, 32, 32)  # x, y, patch edge, patches in a row
# name: sRGB, roughness, metalness.
PAINTS = {
    "steel": (0x8D9294, 0.45, 0.4),
    "dark-steel": (0x4A4E51, 0.5, 0.35),
    "iron": (0x35373A, 0.6, 0.3),
    "black": (0x222326, 0.7, 0.0),
    "rubber": (0x2B2A29, 0.95, 0.0),
    "rusty": (0x7C4527, 0.9, 0.05),
    "copper": (0xB06E42, 0.4, 0.5),
    "bone": (0xCFC5AF, 0.8, 0.0),
    "sand": (0xB59A73, 0.9, 0.0),
    "olive": (0x5D6140, 0.85, 0.0),
    "orange": (0xD9742B, 0.6, 0.0),
    "yellow": (0xE0A92E, 0.6, 0.0),
    "blue": (0x3F7FA6, 0.5, 0.0),
    "red": (0xB23A2B, 0.6, 0.0),
    "medic-green": (0x2E8B4A, 0.6, 0.0),
    "glass": (0x26343B, 0.15, 0.0),
    "wood": (0x7E6144, 0.9, 0.0),
    "stalk": (0x7F9A45, 0.9, 0.0),
    "fruit": (0xC9502C, 0.7, 0.0),
    "straw": (0xD9BE7C, 0.95, 0.0),
    "skin-1": (0xC68F68, 0.75, 0.0),
    "skin-2": (0x86583B, 0.75, 0.0),
    "hair-1": (0x33251C, 0.9, 0.0),
    "hair-2": (0x8A8178, 0.9, 0.0),
    "boot": (0x32291F, 0.85, 0.0),
    "leather": (0x6B4326, 0.75, 0.0),
    "grey-cloth": (0x6F6A60, 0.95, 0.0),
    "brown-cloth": (0x5A4735, 0.95, 0.0),
    "pale-cloth": (0xD8D3C6, 0.95, 0.0),
    "green-cloth": (0x6A7D3E, 0.95, 0.0),
    "ochre-cloth": (0xCB8A2C, 0.95, 0.0),
    "slate-cloth": (0x3C434B, 0.95, 0.0),
    "scorched": (0x2C2724, 0.97, 0.0),
    "dirt": (0x8A6B4B, 0.98, 0.0),
    "hair-red": (0x8E3E1B, 0.85, 0.0),
    "hair-fair": (0xD2A24A, 0.85, 0.0),
    "madder-cloth": (0x8E4638, 0.95, 0.0),
    # Tinted or glowing.
    "flag-plain": (0xF2F0EC, 0.8, 0.0),
    "lamp-warm": (0xFFC46B, 0.5, 0.0),
    "lamp-cold": (0x7FF0FF, 0.5, 0.0),
    "lamp-red": (0xFF4630, 0.5, 0.0),
    "lamp-violet": (0xC77BFF, 0.5, 0.0),
    "lamp-blue": (0x3FA2FF, 0.5, 0.0),
}

C = {}


def use_common(namespace):
    C.update({name: namespace[name] for name in ("periodic_noise",)})


def rgb(value):
    return np.array([(value >> shift & 255) / 255 for shift in (16, 8, 0)])


def noise(size, cells, seed, octaves=3, stretch=(1, 1)):
    total, weight, amp = np.zeros((size, size)), 0.0, 1.0
    for octave in range(octaves):
        c = cells * 2**octave
        total += amp * C["periodic_noise"](size, (max(1, int(c * stretch[0])), max(1, int(c * stretch[1]))), seed + octave)
        weight += amp
        amp *= 0.5
    return total / weight


def spread(values):
    """The noise stretched to all of [0, 1]."""
    low, high = np.percentile(values, 2), np.percentile(values, 98)
    return np.clip((values - low) / (high - low), 0, 1)


def grid(size):
    """Pixel centres in [0, 1), x to the right and y down."""
    t = (np.arange(size) + 0.5) / size
    return np.meshgrid(t, t)


def pick(palette, values):
    """A colour between the palette's for every value in [0, 1]."""
    palette = np.array([rgb(value) for value in palette])
    at = np.clip(values, 0, 0.9999) * (len(palette) - 1)
    low = np.floor(at).astype(int)
    share = (at - low)[..., None]
    return palette[low] * (1 - share) + palette[low + 1] * share


def mix(image, color, share):
    share = np.clip(share, 0, 1)[..., None]
    return image * (1 - share) + rgb(color) * share


def panels(size, columns, rows, seed):
    """Sheets of uneven width in rows: which one, and how near its edge in pixels, for every pixel."""
    x, y = grid(size)
    random = np.random.RandomState(seed)
    row = np.floor(y * rows).astype(int) % rows
    which, edge = np.zeros((size, size), int), np.full((size, size), 1e9)
    for r in range(rows):
        cuts = np.sort((np.arange(columns) + random.uniform(-0.22, 0.22, columns)) / columns) % 1
        cuts.sort()
        mask = row == r
        index = np.searchsorted(cuts, x[mask], side="right") % columns
        which[mask] = r * columns + index
        near = np.min([np.minimum(np.abs(x[mask] - cut), 1 - np.abs(x[mask] - cut)) for cut in cuts], axis=0)
        edge[mask] = near * size
    fy = (y * rows) % 1
    edge = np.minimum(edge, np.minimum(fy, 1 - fy) * size / rows)
    return which, edge


def streaks(size, seed, amount):
    """Rust that ran down from above."""
    run = spread(noise(size, 5, seed, 4, stretch=(8, 1)))
    return np.clip((run - (1 - amount)) / 0.22, 0, 1)


def plated(size, columns, rows, palette, seed, rust=0.3, seam=0.5, rivets=True):
    """Sheets of salvaged metal: every one of another tone, with seams, rivets, scratches and rust along the edges."""
    which, edge = panels(size, columns, rows, seed)
    random = np.random.RandomState(seed + 1)
    image = pick(palette, random.rand(columns * rows)[which])
    image = image * (0.88 + 0.24 * spread(noise(size, 4, seed + 2, 5)))[..., None]
    scratch = spread(noise(size, 7, seed + 3, 3, stretch=(1, 9)))
    image = image * (1 + 0.10 * np.clip(scratch - 0.8, 0, 1) / 0.2)[..., None]
    old = spread(noise(size, 5, seed + 4, 4)) + 0.55 * np.clip(1 - edge / 34, 0, 1)
    image = mix(image, 0x7B4426, np.clip((old - (1.28 - rust)) / 0.2, 0, 1) * 0.85)
    image = mix(image, 0x6B3C22, streaks(size, seed + 5, rust * 0.5) * 0.5)
    if rivets:
        x, y = grid(size)
        step = size / 22
        px, py = (x * size) % step - step / 2, (y * size) % step - step / 2
        near = (np.abs(edge - 11) < step / 2)
        dot = np.hypot(px, py) < 3.2
        image = np.where((near & dot)[..., None], image * 1.28, image)
        image = np.where((near & (np.hypot(px, py - 3.5) < 3.2) & ~dot)[..., None], image * 0.66, image)
    image *= (1 - seam * np.clip(1 - edge / 4.0, 0, 1))[..., None]
    lit = np.clip(1 - np.abs(edge - 6.5) / 2.5, 0, 1)
    return image * (1 + 0.16 * lit)[..., None]


def lumps(size, cells, palette, seed, contrast=1.0):
    """Loose stones or lumps: the nearest of jittered points, lit from above."""
    x, y = grid(size)
    random = np.random.RandomState(seed)
    offset, tone = random.rand(cells, cells, 2), random.rand(cells, cells)
    best, second = np.full((size, size), 9.0), np.full((size, size), 9.0)
    chosen, lit = np.zeros((size, size)), np.zeros((size, size))
    cx, cy = np.floor(x * cells).astype(int), np.floor(y * cells).astype(int)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            i, j = (cx + dx) % cells, (cy + dy) % cells
            px, py = cx + dx + offset[j, i, 0], cy + dy + offset[j, i, 1]
            ex, ey = x * cells - px, y * cells - py
            far = np.hypot(ex, ey)
            nearer = far < best
            second = np.where(nearer, best, np.minimum(second, far))
            chosen, lit = np.where(nearer, tone[j, i], chosen), np.where(nearer, -ey - 0.4 * ex, lit)
            best = np.where(nearer, far, best)
    image = pick(palette, chosen)
    image *= (1 + 0.35 * contrast * np.clip(lit, -0.6, 0.6))[..., None]
    crack = np.clip(1 - (second - best) / 0.18, 0, 1)
    return image * (1 - 0.45 * contrast * crack)[..., None]


def cracks(size, cells, seed, width):
    """Thin lines between uneven fields."""
    x, y = grid(size)
    x = x + 0.05 * (noise(size, 8, seed + 1) - 0.5)
    y = y + 0.05 * (noise(size, 8, seed + 2) - 0.5)
    random = np.random.RandomState(seed)
    offset = random.rand(cells, cells, 2)
    best, second = np.full((size, size), 9.0), np.full((size, size), 9.0)
    cx, cy = np.floor(x * cells).astype(int), np.floor(y * cells).astype(int)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            i, j = (cx + dx) % cells, (cy + dy) % cells
            far = np.hypot(x * cells - cx - dx - offset[j, i, 0], y * cells - cy - dy - offset[j, i, 1])
            second = np.where(far < best, best, np.minimum(second, far))
            best = np.minimum(best, far)
    return np.clip(1 - (second - best) / width, 0, 1)


def surface(name, size):
    x, y = grid(size)
    if name == "sheet":
        return plated(size, 3, 4, (0x8C9390, 0xA7A596, 0x7F8A8E, 0xB3A88F, 0x98A09E), 11, rust=0.36)
    if name == "container":
        # Ribs with the light on one flank, a painted band and rust that runs down.
        image = np.ones((size, size, 3)) * rgb(0x6E8488) * (0.86 + 0.28 * spread(noise(size, 3, 21, 5)))[..., None]
        rib = np.sin(2 * np.pi * x * 16)
        image *= (1 + 0.20 * rib)[..., None]
        old = spread(noise(size, 6, 24, 4))
        image = mix(image, 0x7B4426, np.clip((old - 0.72) / 0.12, 0, 1) * 0.8)
        return mix(image, 0x6B3C22, streaks(size, 25, 0.3) * 0.6)
    if name == "rust":
        image = pick((0x54301D, 0x74402A, 0x8E5230, 0x6A3B26, 0xA2663B), spread(noise(size, 4, 31, 6)))
        image *= (1 + 0.13 * np.sin(2 * np.pi * y * 14))[..., None]
        return image * (0.84 + 0.32 * spread(noise(size, 24, 33, 2)))[..., None]
    if name == "armour":
        image = plated(size, 3, 3, (0x45494B, 0x53585A, 0x3C4144, 0x5D6060), 41, rust=0.2, seam=0.6)
        worn = spread(noise(size, 9, 44, 4))
        return mix(image, 0x8F9496, np.clip((worn - 0.9) / 0.1, 0, 1) * 0.6)
    if name == "tarp":
        folds = spread(noise(size, 3, 51, 3, stretch=(3, 1)))
        image = pick((0x8D7C58, 0xA8956C, 0xB9A67C), folds)
        for px, py, w, h, tone in ((0.12, 0.2, 0.2, 0.16, 0x6E7360), (0.6, 0.55, 0.24, 0.2, 0x9B6B45), (0.36, 0.78, 0.18, 0.14, 0xC0B59A), (0.72, 0.1, 0.16, 0.2, 0x7E6C52)):
            inside = (x > px) & (x < px + w) & (y > py) & (y < py + h)
            image = np.where(inside[..., None], rgb(tone) * (0.85 + 0.3 * folds[..., None]), image)
            rim = inside & ((np.minimum(x - px, px + w - x) < 0.012) | (np.minimum(y - py, py + h - y) < 0.012))
            stitch = ((x + y) * 60 % 1) < 0.55
            image = np.where((rim & stitch)[..., None], rgb(0x4B3E2C), image)
        seam = np.abs((x * 2) % 1 - 0.5) > 0.492
        return np.where(seam[..., None], image * 0.7, image)
    if name == "concrete":
        image = pick((0x8F897E, 0xA39C8F, 0xB2AB9D), spread(noise(size, 4, 61, 6)))
        lift = np.abs((y * 4) % 1 - 0.5) > 0.485
        image = np.where(lift[..., None], image * 0.82, image)
        image = image * (1 - 0.5 * cracks(size, 4, 63, 0.035))[..., None]
        image = mix(image, 0x5E554A, streaks(size, 66, 0.25) * 0.4)
        return mix(image, 0x7B4426, np.clip((spread(noise(size, 7, 68, 3)) - 0.93) / 0.05, 0, 1) * 0.6)
    if name == "solar":
        # Dark cells between bright lines, a few replaced by others.
        random = np.random.RandomState(71)
        cell = random.rand(8, 8)[np.floor(y * 8).astype(int) % 8, np.floor(x * 8).astype(int) % 8]
        image = pick((0x14233C, 0x1B3152, 0x21406A, 0x182A46, 0x2B4A5E), cell)
        fx, fy = (x * 8) % 1, (y * 8) % 1
        image *= (0.9 + 0.35 * fx * (1 - fy))[..., None]
        line = np.minimum(np.minimum(fx, 1 - fx), np.minimum(fy, 1 - fy)) < 0.045
        image = np.where(line[..., None], rgb(0x9AA7AE), image)
        dust = spread(noise(size, 4, 73, 4))
        return mix(image, 0xB59A73, np.clip((dust - 0.6) / 0.4, 0, 1) * 0.35)
    if name == "white":
        return plated(size, 3, 3, (0xD6D3C8, 0xE2DFD5, 0xC9C8BF, 0xDCD6C6), 81, rust=0.2, seam=0.4)
    if name == "rock":
        tone = spread(noise(size, 3, 91, 6))
        layers = 0.5 + 0.5 * np.sin(2 * np.pi * (y * 7 + 0.7 * noise(size, 4, 93, 3)))
        image = pick((0x7E5A3F, 0x9A7150, 0xB58A62, 0x8C6547), 0.65 * tone + 0.35 * layers)
        image = image * (1 - 0.4 * cracks(size, 5, 95, 0.05))[..., None]
        return image * (0.88 + 0.24 * spread(noise(size, 26, 97, 2)))[..., None]
    if name == "junk":
        return lumps(size, 12, (0x5C5F61, 0x8E9496, 0x7C4527, 0x3C3E40, 0xA06A3C, 0xB6AD98, 0x5B6E73), 101, 1.4)
    if name == "cloth":
        weave = 0.94 + 0.06 * np.sin(2 * np.pi * x * 40) * np.sin(2 * np.pi * y * 40)
        return np.ones((size, size, 3)) * rgb(0x9A8B72) * (weave * (0.84 + 0.32 * spread(noise(size, 4, 111, 4))))[..., None]
    if name == "flag":
        # Near white: a consumer's tint gives it the colour of a tribe.
        image = np.ones((size, size, 3)) * rgb(0xF4F2EE) * (0.80 + 0.20 * spread(noise(size, 3, 121, 5)))[..., None]
        worn = spread(noise(size, 7, 123, 4))
        return image * (1 - 0.28 * np.clip((worn - 0.82) / 0.1, 0, 1))[..., None]
    if name == "leaf":
        dabs = spread(noise(size, 14, 131, 2))
        return pick((0x2F4A1E, 0x4C6E2A, 0x6F9238, 0x9BB650), dabs)
    if name == "soil":
        return lumps(size, 16, (0x3B2A1E, 0x4B3626, 0x33251B, 0x5A4230), 141, 0.8)
    if name == "grate":
        bars = (np.minimum((x * 8) % 1, 1 - (x * 8) % 1) < 0.16) | (np.minimum((y * 8) % 1, 1 - (y * 8) % 1) < 0.10)
        image = np.where(bars[..., None], rgb(0x80847F), rgb(0x2A2B2C))
        return image * (0.85 + 0.3 * spread(noise(size, 4, 151, 3)))[..., None]
    if name == "planks":
        random = np.random.RandomState(161)
        board = np.floor(x * 7).astype(int) % 7
        image = pick((0x7A5F42, 0x947453, 0x6A5239, 0xA38663), random.rand(7)[board])
        image *= (0.82 + 0.36 * spread(noise(size, 4, 163, 4, stretch=(8, 1))))[..., None]
        return np.where((np.minimum((x * 7) % 1, 1 - (x * 7) % 1) < 0.05)[..., None], image * 0.5, image)
    if name == "film":
        # Greenhouse film: pale, with creases, green showing through.
        image = pick((0x93A98A, 0xB4C6A6, 0xD5DFCB), spread(noise(size, 4, 171, 4)))
        crease = cracks(size, 5, 173, 0.05)
        return image * (1 + 0.18 * crease)[..., None]
    if name == "asphalt":
        image = pick((0x4E4A45, 0x5E5953, 0x6B655D), spread(noise(size, 8, 181, 4)))
        image *= (1 - 0.45 * cracks(size, 4, 183, 0.05))[..., None]
        return image
    raise ValueError(name)


class Picture:
    """A decal in the making; coordinates run from 0 to 1, x to the right and y up."""

    def __init__(self, width, height, ground, seed=1):
        self.pixels = np.ones((height, width, 3)) * rgb(ground)
        x = (np.arange(width) + 0.5) / width
        y = 1 - (np.arange(height) + 0.5) / height
        self.x, self.y = np.meshgrid(x, y)
        self.wide = width / height
        big = spread(noise(256, 5, 900 + seed, 4))
        self.wear = big[:height, :width]

    def fill(self, mask, color):
        color = rgb(color) if isinstance(color, int) else color
        self.pixels[mask] = color if np.ndim(color) == 1 else color[mask]

    def box(self, x0, y0, x1, y1, color):
        self.fill((self.x >= x0) & (self.x < x1) & (self.y >= y0) & (self.y < y1), color)

    def frame(self, x0, y0, x1, y1, width, color):
        self.box(x0, y0, x1, y0 + width, color)
        self.box(x0, y1 - width, x1, y1, color)
        self.box(x0, y0, x0 + width, y1, color)
        self.box(x1 - width, y0, x1, y1, color)

    def disc(self, x, y, radius, color, inner=0.0):
        far = np.hypot((self.x - x) * self.wide, self.y - y)
        self.fill((far <= radius) & (far >= inner), color)

    def pane(self, x0, y0, x1, y1, sky=0x8FA9B4, dark=0x1F2B31):
        share = np.clip((self.y - y0) / (y1 - y0) - 0.35 + 0.25 * (self.x - x0) / (x1 - x0), 0, 1)[..., None]
        self.fill((self.x >= x0) & (self.x < x1) & (self.y >= y0) & (self.y < y1), rgb(dark) * (1 - 0.6 * share) + rgb(sky) * 0.6 * share)

    def aged(self, rust=0.25):
        self.pixels *= (0.86 + 0.28 * self.wear)[..., None]
        self.pixels = mix(self.pixels, 0x7B4426, np.clip((self.wear - (1 - rust)) / 0.12, 0, 1) * 0.7)
        return self.pixels


def decal(name, width, height):
    if name == "hatch":
        p = Picture(width, height, 0x4C5255, 1)
        p.box(0.1, 0.0, 0.9, 0.93, 0x7D8788)
        p.frame(0.1, 0.0, 0.9, 0.93, 0.035, 0x343A3D)
        for y in (0.3, 0.62):
            p.box(0.16, y, 0.84, y + 0.03, 0x5C6567)
        p.pane(0.32, 0.68, 0.68, 0.84)
        p.disc(0.72, 0.45, 0.07, 0xC8923A)
        p.disc(0.72, 0.45, 0.04, 0x7D8788)
        p.box(0.1, 0.0, 0.9, 0.09, 0x3F4547)
        return p.aged()
    if name == "roller":
        p = Picture(width, height, 0x3E4346, 2)
        p.box(0.05, 0.0, 0.95, 0.95, 0x8A8F8C)
        p.pixels *= np.where((p.x > 0.05) & (p.x < 0.95) & (p.y < 0.95), 1 + 0.2 * np.sin(2 * np.pi * p.y * 14), 1)[..., None]
        p.box(0.05, 0.0, 0.95, 0.08, 0xE0A92E)
        slant = ((p.x * 12 + p.y * 12) % 1) < 0.5
        p.fill((p.x > 0.05) & (p.x < 0.95) & (p.y < 0.08) & slant, 0x26272A)
        return p.aged(0.3)
    if name == "window":
        p = Picture(width, height, 0x575E60, 3)
        p.box(0.06, 0.1, 0.94, 0.9, 0x2F3537)
        p.pane(0.1, 0.15, 0.9, 0.85)
        for x in (0.36, 0.64):
            p.box(x - 0.02, 0.1, x + 0.02, 0.9, 0x4A5153)
        p.box(0.1, 0.48, 0.9, 0.52, 0x4A5153)
        return p.aged(0.15)
    if name == "tyre":
        p = Picture(width, height, 0x262524, 4)
        x, y = p.x - 0.5, p.y - 0.5
        angle, far = np.arctan2(y, x), np.hypot(x, y)
        tread = (np.abs((angle / (2 * np.pi) * 26) % 1 - 0.5) < 0.2) & (far > 0.44)
        p.fill(tread, 0x3B3937)
        p.disc(0.5, 0.5, 0.37, 0x3A3836, 0.34)
        p.disc(0.5, 0.5, 0.29, 0x8B8578)
        p.disc(0.5, 0.5, 0.29, 0x5A554B, 0.26)
        p.fill((np.abs((angle / (2 * np.pi) * 6) % 1 - 0.5) < 0.16) & (far > 0.12) & (far < 0.22), 0x2B2A29)
        p.disc(0.5, 0.5, 0.075, 0x7C4527)
        return p.aged(0.12)
    if name == "grille":
        p = Picture(width, height, 0x43484A, 5)
        p.box(0.2, 0.18, 0.8, 0.82, 0x191A1C)
        for i in range(7):
            at = 0.23 + i * 0.085
            p.box(at, 0.18, at + 0.035, 0.82, 0x7B8183)
        for x in (0.1, 0.9):
            p.disc(x, 0.5, 0.085, 0x26282A)
            p.disc(x, 0.5, 0.065, 0xE9DDB4)
        return p.aged(0.2)
    if name == "vent":
        p = Picture(width, height, 0x6B7274, 6)
        p.box(0.1, 0.1, 0.9, 0.9, 0x2A2D2F)
        for i in range(8):
            at = 0.13 + i * 0.095
            p.box(0.12, at, 0.88, at + 0.05, 0x858B8A)
        return p.aged(0.25)
    if name == "stripes":
        p = Picture(width, height, 0xE0A92E, 7)
        p.fill(((p.x * 8 + p.y * 4) % 1) < 0.5, 0x26272A)
        return p.aged(0.3)
    if name == "gauges":
        p = Picture(width, height, 0x3A3F42, 8)
        for i, tone in enumerate((0xD9D2BC, 0xD9D2BC, 0x4FA7B0)):
            p.disc(0.2 + 0.3 * i, 0.55, 0.26, 0x1D1F20)
            p.disc(0.2 + 0.3 * i, 0.55, 0.2, tone)
            p.box(0.19 + 0.3 * i, 0.55, 0.21 + 0.3 * i, 0.72, 0x1D1F20)
        p.box(0.05, 0.08, 0.95, 0.2, 0xB23A2B)
        return p.aged(0.1)
    if name == "cross":
        p = Picture(width, height, 0xE6E3DA, 9)
        p.box(0.38, 0.1, 0.62, 0.9, 0x2E8B4A)
        p.box(0.1, 0.38, 0.9, 0.62, 0x2E8B4A)
        p.pixels *= (0.9 + 0.2 * p.wear)[..., None]
        return p.pixels
    if name == "windscreen":
        p = Picture(width, height, 0x3A3F41, 10)
        p.pane(0.05, 0.14, 0.95, 0.9, sky=0xA9C0C8)
        p.box(0.485, 0.0, 0.515, 1.0, 0x3A3F41)
        for i in range(3):
            y = 0.3 + 0.22 * i
            p.box(0.52, y, 0.97, y + 0.07, 0x6A6F70)  # armoured slats over one half
        return p.aged(0.1)
    if name == "drum-lid":
        p = Picture(width, height, 0x7C4527, 11)
        p.disc(0.5, 0.5, 0.47, 0xC96A2A)
        p.disc(0.5, 0.5, 0.47, 0x8E4A22, 0.42)
        p.disc(0.66, 0.62, 0.07, 0x33302D)
        return p.aged(0.3)
    if name == "crate":
        p = Picture(width, height, 0x9B7C50, 12)
        for i in range(1, 4):
            p.box(i / 4 - 0.012, 0, i / 4 + 0.012, 1, 0x5C4629)
        p.frame(0, 0, 1, 1, 0.12, 0x7C6140)
        p.fill(np.abs(p.y - p.x) < 0.07, 0x7C6140)
        return p.aged(0.0)
    if name == "face":
        # Shadowed eyes and a scarf's edge: all a pixel or two can say.
        p = Picture(width, height, 0xC68F68, 13)
        p.box(0.1, 0.5, 0.9, 0.68, 0x7D5238)
        p.box(0.2, 0.55, 0.4, 0.64, 0x2A1D16)
        p.box(0.6, 0.55, 0.8, 0.64, 0x2A1D16)
        p.box(0.44, 0.3, 0.56, 0.56, 0xD6A27C)
        p.box(0.3, 0.18, 0.7, 0.24, 0x8E5A44)
        return p.pixels
    if name == "vest":
        p = Picture(width, height, 0x474D45, 14)
        for x0 in (0.08, 0.38, 0.68):
            p.box(x0, 0.1, x0 + 0.24, 0.5, 0x5D6456)
            p.box(x0, 0.42, x0 + 0.24, 0.5, 0x343932)
        p.box(0.0, 0.62, 1.0, 0.7, 0x2F342F)
        p.box(0.6, 0.75, 0.9, 0.92, 0x8A8F86)
        return p.aged(0.0)
    if name == "toolbelt":
        p = Picture(width, height, 0x6B4326, 15)
        p.box(0.0, 0.72, 1.0, 0.95, 0x4B2E1A)
        for i, tone in enumerate((0xA7ACAD, 0x8A5630, 0xB23A2B, 0x8A5630, 0xA7ACAD)):
            p.box(0.06 + 0.19 * i, 0.15, 0.17 + 0.19 * i, 0.8, tone)
        return p.pixels
    if name == "water":
        p = Picture(width, height, 0x2E6E86, 16)
        x, y = p.x - 0.5, p.y - 0.5
        rings = 0.5 + 0.5 * np.sin(np.hypot(x, y) * 46 + 4 * p.wear)
        p.pixels *= (0.86 + 0.34 * rings)[..., None]
        p.pixels = mix(p.pixels, 0xBFE4EA, np.clip((p.wear + p.y - 1.35) / 0.2, 0, 1) * 0.7)
        return p.pixels
    raise ValueError(name)


def swatch(name):
    """The pixel rectangle of a paint, or of a cell's mean colour."""
    index = (list(PAINTS) + list(CELLS)).index(name)
    x, y, edge, columns = SWATCHES
    return x + index % columns * edge, y + index // columns * edge, edge


def paint():
    """The base colour page and the packed roughness and metalness page, as top-down RGB in [0, 1]."""
    colour = np.ones((EDGE, EDGE, 3)) * 0.4
    packed = np.ones((EDGE, EDGE, 3)) * np.array([1.0, 0.9, 0.0])
    for name, (x, y, width, height, _, roughness, metal) in CELLS.items():
        inner = surface(name, width - 2 * GUTTER)
        colour[y:y + height, x:x + width] = np.pad(inner, ((GUTTER, GUTTER), (GUTTER, GUTTER), (0, 0)), mode="wrap")
        packed[y:y + height, x:x + width] = (1.0, roughness, metal)
        sx, sy, edge = swatch(name)
        colour[sy:sy + edge, sx:sx + edge] = inner.mean((0, 1))
        packed[sy:sy + edge, sx:sx + edge] = (1.0, roughness, metal)
    for name, (x, y, width, height, roughness) in DECALS.items():
        inner = decal(name, width - 2 * GUTTER, height - 2 * GUTTER)
        colour[y:y + height, x:x + width] = np.pad(inner, ((GUTTER, GUTTER), (GUTTER, GUTTER), (0, 0)), mode="edge")
        packed[y:y + height, x:x + width, 1] = roughness
    for name, (value, roughness, metal) in PAINTS.items():
        sx, sy, edge = swatch(name)
        colour[sy:sy + edge, sx:sx + edge] = rgb(value)
        packed[sy:sy + edge, sx:sx + edge] = (1.0, roughness, metal)
    # The packed page holds flat areas only: a quarter of the size keeps all of it.
    return np.clip(colour, 0, 1), packed[2::4, 2::4]
