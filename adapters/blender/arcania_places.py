"""Arcania's board (docs/arcania-board.md): buildings, wells, marks, bases and the rim of the terrace, and the faces of its hexes.

``arcania_board.py`` loads this file as its input ``places``. Lengths are in hexes: two neighbours stand 1 apart, a hex has its
points at +Z and -Z. A building leaves the middle of its hex to whoever occupies it and rises behind, away from the camera.
"""
import math

import numpy as np

X, Y, Z = np.eye(3)
PIECES = {}
EDGE = 1 / math.sqrt(3)
W = "root"


def use(shapes, figures):
    globals().update({name: shapes[name] for name in ("Shape", "v", "unit", "turn", "smooth")})
    globals().update(SHAPES=shapes)


def piece(name):
    def keep(build):
        def made():
            s, d = Shape(), Shape()
            build(s, d)
            return s, d
        PIECES[name] = made
        return build
    return keep


def around(degrees, r, y=0.0):
    """A place on a circle, 0 at the back (-Z), positive towards the figure's right hand (+X on the screen)."""
    a = math.radians(degrees)
    return v(math.sin(a) * r, y, -math.cos(a) * r)


def facing(degrees):
    """The frame of a thing on that circle that looks at the middle."""
    return turn(Y, -degrees)


def blocks(s, inner, outer, y0, y1, a0, a1, n, paint="stone", gap=1.6, seed=1, jag=0.0, taper=0.0):
    """A curved course of dressed stones from ``a0`` to ``a1`` degrees."""
    rng = np.random.default_rng(seed)
    step = (a1 - a0) / n
    for k in range(n):
        lo, hi = a0 + step * k + gap / 2, a0 + step * (k + 1) - gap / 2
        top = y1 + jag * rng.uniform(-1, 1)
        ids = [s.vertex(around(a, r + (taper if y > y0 else 0) * (1 if r == inner else -1), y), W) for y in (y0, top) for a, r in ((lo, inner), (hi, inner), (hi, outer), (lo, outer))]
        s.face(ids[:4][::-1], paint, False)
        s.face(ids[4:], paint, False)
        for i in range(4):
            j = (i + 1) % 4
            s.face((ids[i], ids[j], ids[4 + j], ids[4 + i]), paint, False)


def lathe(s, at, profile, paint, n=10, soft=True, rotation=None, caps=(True, True)):
    s.placed(at, rotation)
    s.lathe(profile, paint, W, n, caps=caps, soft=soft)
    s.placed()


def ivy(s, points, size=.05, seed=2, paint="moss"):
    rng = np.random.default_rng(seed)
    for p in points:
        s.plate([(0, -size), (size * .7, -.1 * size), (0, size), (-size * .7, -.1 * size)], size * .22, paint, W, turn(Y, rng.uniform(-60, 60)) @ turn(X, rng.uniform(-70, -20)) @ turn(Z, rng.uniform(0, 180)), np.asarray(p, float), bevel=.2)


def flame(s, at, r, tall):
    for x, z, k, lean in ((0, 0, 1, 0), (.55, .2, .62, -14), (-.5, .15, .68, 14), (.05, -.5, .6, 0)):
        lathe(s, np.asarray(at) + (x * r, 0, z * r), [(r * .55, 0), (r * .66, tall * k * .25), (r * .34, tall * k * .62), (0, tall * k)], "glow", 6, rotation=turn(Z, lean))


# ---------------------------------------------------------------- what a miniature stands on

@piece("base")
def base(s, d):
    """A round plinth: its rim takes the side's colour, its top is a bit of the ruin."""
    s.lathe([(.350, .0), (.356, .012), (.336, .040), (.318, .046)], ["dark", "team", "trim"], W, 24, caps=(False, False))
    s.lathe([(.318, .046), (.300, .050), (0, .052)], "stone", W, 16, caps=(False, False))
    rng = np.random.default_rng(5)
    for k in range(5):
        a, r = rng.uniform(0, 360), rng.uniform(.20, .27)
        s.box(around(a, r, .055), (.07 + .03 * rng.random(), .016, .06), "stone", W, turn(Y, rng.uniform(0, 180)))
    ivy(s, [around(a, .27, .060) for a in (24, 58, 200, 214, 310)], .034, 3)


# ---------------------------------------------------------------- wells

@piece("well")
def well(s, d):
    """A round basin of light. The coping lies outside a figure's base, so the well still shows under whoever holds it."""
    blocks(s, .385, .478, -.01, .085, 0, 360, 14, "stone", 1.4, taper=.012)
    s.lathe([(.386, .076), (.394, .094), (.412, .094), (.418, .080)], "trim", W, 28, caps=(False, False))
    s.lathe([(.388, .030), (.20, .034), (0, .036)], "glow", W, 20, caps=(False, False))
    for k in range(6):
        a = 60 * k + 30
        s.box(around(a, .470, .075), (.085, .110, .060), "stone", W, facing(a), taper=.8)
        s.box(around(a, .462, .140), (.050, .030, .044), "trim", W, facing(a), taper=.6)


@piece("well.heart")
def well_heart(s, d):
    """What stands in an open well: a carved spout and a crystal over it."""
    s.lathe([(.135, .030), (.120, .070), (.060, .100), (.052, .170), (.120, .215), (.128, .235), (.100, .240)], ["stone", "stone", "stone", "trim", "trim", "trim"], W, 10)
    s.lathe([(.100, .236), (0, .246)], "glow", W, 10, caps=(False, False))
    for k in range(4):
        a = 90 * k + 45
        p = [around(a, .11, .232), around(a, .185, .225), around(a, .235, .130), around(a, .245, .034)]
        s.tube([(q, r, W) for q, r in zip(p, (.020, .024, .022, .030))], "glow", 5, side=Y)


@piece("well.deep")
def well_deep(s, d):
    """The deep well's three arches."""
    for k in (-1, 0, 1):
        a = 62 * k
        foot = around(a, .440, 0)
        s.box(foot + (0, .20, 0), (.085, .42, .075), "stone", W, facing(a), taper=.8)
        s.box(foot + (0, .43, 0), (.115, .040, .100), "trim", W, facing(a))
    for k in (-1, 1):
        path = [around(62 * k * t, .440 - .02 * math.sin(math.pi * t), .43 + .15 * math.sin(math.pi * t)) for t in np.linspace(0, 1, 6)]
        s.tube([(p, (.040, .034), W) for p in path], "stone", 6, side=Y, square=.4)


@piece("mana")
def mana(s, d):
    """One Mana: as many of these float at a well as it gives."""
    s.lathe([(0, -.085), (.044, -.018), (.044, .018), (0, .085)], "glow", W, 6, soft=False)
    s.lathe([(.047, -.010), (.054, 0), (.047, .010)], "trim", W, 6, caps=(False, False), soft=False)


# ---------------------------------------------------------------- buildings

@piece("bastion")
def bastion(s, d):
    """A crescent of wall between two round turrets."""
    for row in range(3):
        blocks(s, .375, .470, .10 * row, .10 * row + .094, -78 + (3 if row % 2 else 0), 78 - (3 if row % 2 else 0), 9, "stone", 1.2, seed=row, taper=0)
    blocks(s, .372, .480, .295, .318, -78, 78, 6, "trim", .0)
    blocks(s, .385, .470, .318, .395, -74, 74, 7, "stone", 10.5, taper=.004)
    for a in (-84, 84):
        c = around(a, .425)
        lathe(s, c, [(.115, -.01), (.100, .04), (.092, .36), (.115, .385), (.115, .43), (.080, .43)], ["stone", "stone", "trim", "stone", "stone"], 9, soft=False)
        for k in range(5):
            s.box(c + turn(Y, 72 * k) @ v(0, .455, .095), (.050, .055, .034), "stone", W, turn(Y, 72 * k))
        lathe(s, c, [(.082, .43), (.075, .45), (0, .62)], ["cloth", "cloth"], 8)
        s.box(c * .80 + (0, .22, .012), (.030, .085, .030), "ink", W, facing(a))
    s.plate([(-.07, .10), (.07, .10), (.07, -.05), (0, -.11), (-.07, -.05)], .018, "team", W, None, (0, .215, -.360), edge="trim", bevel=.05)


@piece("palisade")
def palisade(s, d):
    """Sharpened trunks on a bank of earth, a gate tower of timber."""
    s.lathe([(.500, -.01), (.460, .060), (.360, .064), (.345, .02)], "moss", W, 18, caps=(False, False))
    for k in range(17):
        a = -96 + 12 * k
        tall = .34 + .035 * ((k * 7) % 5)
        c = around(a, .425)
        s.tube([(c, .036, W), (c + (0, tall, 0), .033, W), (c * .99 + (0, tall + .085, 0), .004, W)], "wood", 6, side=X)
    for y in (.16, .30):
        s.tube([(around(a, .388, y), .016, W) for a in np.linspace(-96, 96, 13)], "leather", 5, side=Y)
    for side in (-1, 1):
        s.box((side * .13, .32, -.40), (.045, .66, .045), "wood", W)
        s.box((side * .13, .32, -.52), (.045, .66, .045), "wood", W)
    s.box((0, .60, -.46), (.34, .030, .22), "wood", W)
    s.plate([(-.24, 0), (.24, 0), (0, .20)], .30, "cloth", W, None, (0, .72, -.46))
    s.plate([(0, 0), (.16, -.04), (0, -.10)], .014, "team", W, None, (.0, 1.02, -.46))
    s.tube([(v(0, .88, -.46), .010, W), (v(0, 1.04, -.46), .010, W)], "wood", 4, side=X)


def tower(s, at, r, tall, n=8, roof=True, windows=2):
    lathe(s, at, [(r * 1.35, -.01), (r * 1.18, .05), (r, .10), (r * .92, tall * .62), (r * 1.18, tall * .70), (r * 1.20, tall * .80), (r * .9, tall * .80)], ["stone", "stone", "stone", "trim", "stone", "stone"], n, soft=False)
    for k in range(n):
        s.box(np.asarray(at) + turn(Y, 360 * k / n + 180 / n) @ v(0, tall * .835, r * 1.03), (r * .46, tall * .07, r * .30), "stone", W, turn(Y, 360 * k / n + 180 / n))
    if roof:
        lathe(s, at, [(r * .84, tall * .80), (r * .84, tall * .90)], "dark", 7, soft=False)
        lathe(s, at, [(r * 1.34, tall * .885), (r * 1.20, tall * .93), (r * .35, tall * 1.22), (0, tall * 1.36)], ["trim", "cloth", "cloth"], n, soft=False)
    for k in range(windows):
        s.box(np.asarray(at) + (0, tall * (.28 + .22 * k), r * (.98 - .05 * k)), (r * .28, tall * .10, .024), "glow", W, soft=False)


@piece("watchtower")
def watchtower(s, d):
    """One tall tower with a lit lantern room, a stair and a low wall."""
    tower(s, (.0, 0, -.345), .135, .86)
    blocks(s, .385, .470, 0, .11, 34, 100, 4, "stone", 2, seed=8)
    blocks(s, .385, .470, 0, .11, -100, -34, 4, "stone", 2, seed=9)
    for k in range(4):
        s.box(around(-24 - 11 * k, .345 + .01 * k, .035 + .0), (.10, .05 + .045 * (3 - k), .085), "stone", W, facing(-24 - 11 * k))
    s.plate([(-.050, .10), (.050, .10), (.050, -.09), (0, -.14), (-.050, -.09)], .016, "team", W, None, (0, .47, -.205), edge="trim", bevel=.05)


@piece("arrowslit")
def arrowslit(s, d):
    """A thick block of wall with a slit and a bow's cross cut into it."""
    for row in range(4):
        blocks(s, .360, .480, .125 * row, .125 * row + .118, -52 + (4 if row % 2 else 0), 52 - (4 if row % 2 else 0), 4, "stone", 1.4, seed=20 + row)
    blocks(s, .350, .490, .50, .535, -54, 54, 3, "trim", 0)
    blocks(s, .365, .480, .535, .62, -50, 50, 4, "stone", 12)
    s.box((0, .28, -.352), (.034, .30, .020), "glow", W, soft=False)
    s.box((0, .31, -.352), (.150, .030, .020), "glow", W, soft=False)
    for side in (-1, 1):
        s.box((side * .345, .10, -.25), (.12, .20, .15), "stone", W, turn(Y, side * 30), taper=.7)
        s.box((side * .36, .215, -.25), (.10, .05, .12), "wood", W, turn(Y, side * 30))


@piece("spire")
def spire(s, d):
    """A needle of dark stone that catches lightning."""
    s.placed((0, 0, -.36))
    s.lathe([(.190, -.01), (.165, .07), (.095, .13), (.066, .60), (.090, .64), (.090, .67), (.040, .69), (.030, .82)], ["stone", "stone", "stone", "trim", "trim", "trim", "stone"], W, 6, soft=False)
    s.placed()
    s.ball((0, .93, -.36), (.090, .090, .090), "glow", W, 9, 6)
    for k in range(3):
        a = turn(Y, 120 * k + 60)
        s.tube([(v(0, 0, -.36) + a @ v(*p), r, W) for p, r in (((0, .66, .06), .018), ((0, .80, .14), .017), ((0, .97, .135), .013), ((0, 1.08, .06), .003))], "trim", 5, side=X)
    for k, a in enumerate((-70, 70, -112, 112)):
        c = around(a, .420)
        lathe(s, c, [(.060, -.01), (.044, .05), (.026, .26 - .05 * (k > 1)), (0, .36 - .05 * (k > 1))], ["stone", "stone", "glow"], 5, soft=False)
    for y in (.24, .38, .52):
        s.box((0, y, -.285 - (y - .24) * .035), (.030, .055, .018), "glow", W, soft=False)


@piece("foundry")
def foundry(s, d):
    """A brick furnace with a chimney, a bellows, an anvil that glows."""
    s.box((-.03, .17, -.385), (.40, .36, .22), "stone", W, taper=.86)
    s.box((-.03, .36, -.385), (.40, .040, .235), "trim", W)
    s.placed((-.03, .15, -.268), turn(X, 90))
    s.lathe([(.105, -.02), (.105, .014), (.080, .016)], "trim", W, 9, caps=(False, False), soft=False)
    s.placed()
    s.ball((-.03, .15, -.272), (.080, .080, .020), "glow", W, 9, 4)
    s.box((-.03, .055, -.255), (.16, .035, .07), "glow", W, soft=False)
    lathe(s, (.085, .36, -.41), [(.080, 0), (.062, .30), (.080, .32), (.080, .37), (.056, .37)], ["stone", "trim", "stone", "dark"], 7, soft=False)
    lathe(s, (.085, .725, -.41), [(.050, 0), (.0, .006)], "glow", 7, caps=(False, False))
    s.box((.345, .085, -.215), (.09, .16, .09), "wood", W, turn(Y, -40))
    s.plate([(-.11, .0), (.09, .0), (.12, .05), (-.05, .065), (-.14, .045)], .075, "steel", W, turn(Y, -40), (.345, .165, -.215))
    s.box((.345, .235, -.215), (.10, .018, .030), "glow", W, turn(Y, -10), soft=False)
    s.box((-.345, .12, -.23), (.12, .10, .18), "leather", W, turn(Y, 40), taper=.8)
    s.box((-.345, .185, -.23), (.14, .025, .20), "wood", W, turn(Y, 40) @ turn(X, -8))
    s.plate([(-.05, .08), (.05, .08), (.05, -.07), (0, -.11), (-.05, -.07)], .014, "team", W, None, (-.15, .30, -.262), edge="trim", bevel=.05)


@piece("kiln")
def kiln(s, d):
    """A kiln in the shape of a dragon's head, fire in its throat."""
    s.ball((0, .16, -.37), (.250, .230, .170), "stone", W, 11, 6)
    s.tube([(v(0, .20, -.30), (.170, .115), W), (v(0, .20, -.18), (.120, .080), W), (v(0, .185, -.09), (.090, .055), W)], "stone", 8, side=X, square=.25)
    s.tube([(v(0, .06, -.28), (.150, .040), W), (v(0, .045, -.15), (.105, .030), W), (v(0, .045, -.09), (.080, .024), W)], "stone", 8, side=X, square=.25)
    s.box((0, .105, -.22), (.21, .060, .17), "glow", W, soft=False)
    for side in (-1, 1):
        for z in (-.10, -.16, -.22):
            s.tube([(v(side * (.076 - (z + .10) * .35), .140, z), .016, W), (v(side * (.072 - (z + .10) * .35), .080, z + .004), .003, W)], "eye", 4, side=X)
        s.tube([(v(side * .14, .32, -.34), .046, W), (v(side * .21, .46, -.40), .034, W), (v(side * .20, .60, -.45), .006, W)], "trim", 6, side=X)
        s.ball((side * .115, .265, -.215), (.030, .026, .026), "glow", W, 6, 4)
        s.box((side * .110, .300, -.205), (.075, .024, .070), "stone", W, turn(Z, -side * 16))
    lathe(s, (0, .34, -.42), [(.070, 0), (.056, .20), (.070, .23), (.050, .23)], ["stone", "trim", "dark"], 7, soft=False)
    flame(s, (0, .56, -.42), .045, .14)
    blocks(s, .385, .465, 0, .10, 62, 116, 4, "stone", 2, seed=31)
    blocks(s, .385, .465, 0, .10, -116, -62, 4, "stone", 2, seed=32)


@piece("font")
def font(s, d):
    """A shell that pours light into a pool."""
    blocks(s, .395, .480, 0, .075, 60, 300, 12, "stone", 1.5, seed=40)
    s.lathe([(.392, .026), (0, .030)], "glow", W, 18, caps=(False, False))
    for k in range(7):
        a = -60 + 20 * k
        s.plate([(-.030, 0), (.030, 0), (.060, .30), (.034, .38), (-.034, .38), (-.060, .30)], .040, "stone" if k % 2 else "cloth", W, turn(Z, -a * .72) @ turn(X, -8), (math.sin(math.radians(a)) * .06, .10, -.385), edge="trim", bevel=.12)
    s.ball((0, .16, -.350), (.060, .060, .050), "glow", W, 8, 5)
    s.tube([(v(0, .165, -.33), (.050, .020), W), (v(0, .150, -.265), (.055, .018), W), (v(0, .035, -.235), (.065, .022), W)], "glow", 6, side=X)
    for a in (-105, 105):
        lathe(s, around(a, .43), [(.050, 0), (.034, .05), (.030, .20), (.052, .23), (.052, .26)], ["stone", "stone", "trim", "trim"], 7, soft=False)
        s.ball(around(a, .43, .30), .040, "glow", W, 7, 5)
    ivy(s, [around(a, .44, .085) for a in (72, 84, 130, -76, -128, -140)], .040, 6)


@piece("tent")
def tent(s, d):
    """A field tent with an open flap, a cot and a kettle."""
    ridge = [v(0, .52, -.18), v(0, .50, -.56)]
    for side in (-1, 1):
        grid = [[ridge[0] + (0, 0, 0), ridge[1]], [v(side * .19, .26, -.17), v(side * .19, .25, -.57)], [v(side * .30, .01, -.14), v(side * .30, .0, -.58)]]
        s.sheet(grid if side > 0 else [row[::-1] for row in grid], "cloth", [[W] * 2] * 3, .014, border="trim")
        s.sheet([[ridge[0] + (side * .012, -.03, .0), ridge[0] + (side * .03, -.03, .0)], [v(side * .16, .20, -.15), v(side * .20, .20, -.15)], [v(side * .24, .02, -.08), v(side * .31, .02, -.12)]][::1 if side > 0 else 1], "cloth", [[W] * 2] * 3, .012)
        s.tube([(v(side * .30, .02, -.14), .006, W), (v(side * .40, .01, -.06), .006, W)], "leather", 4, side=Y)
    s.box((0, .17, -.50), (.36, .32, .012), "dark", W, taper=.2)
    s.tube([(v(0, .0, -.18), .013, W), (v(0, .60, -.18), .012, W)], "wood", 5, side=X)
    s.plate([(0, 0), (.13, -.035), (0, -.08)], .012, "team", W, None, (0, .60, -.18))
    s.box((-.10, .07, -.33), (.11, .035, .26), "wood", W)
    s.box((-.10, .10, -.33), (.105, .030, .25), "eye", W)
    lathe(s, (.36, 0, -.02), [(.045, .05), (.055, .08), (.045, .12)], "steel", 7)
    s.ball((.36, .025, -.02), (.040, .024, .040), "glow", W, 6, 4)
    s.box((.10, .20, -.468), (.03, .10, .012), "glow", W, soft=False)
    s.box((.10, .20, -.466), (.10, .03, .012), "glow", W, soft=False)


@piece("chapel")
def chapel(s, d):
    """A small open apse: ribs, a rose window, candles."""
    s.box((0, .28, -.44), (.40, .56, .10), "stone", W)
    s.plate([(-.24, 0), (.24, 0), (0, .24)], .13, "stone", W, None, (0, .56, -.44), edge="trim")
    s.placed((0, .40, -.382), turn(X, 90))
    s.lathe([(.125, -.012), (.125, .014), (.100, .016)], "trim", W, 12, caps=(False, False), soft=False)
    s.placed()
    s.ball((0, .40, -.386), (.102, .102, .014), "glow", W, 12, 4)
    for k in range(6):
        s.box(v(0, .40, -.370) + turn(Z, 60 * k) @ v(0, .055, 0), (.012, .10, .010), "trim", W, turn(Z, 60 * k))
    for side in (-1, 1):
        s.box((side * .27, .24, -.34), (.075, .48, .085), "stone", W, turn(Y, side * 30), taper=.8)
        lathe(s, (side * .27, .48, -.34), [(.056, 0), (.050, .02), (0, .17)], ["trim", "cloth"], 6, soft=False)
        s.box((side * .385, .17, -.17), (.065, .34, .075), "stone", W, turn(Y, side * 62), taper=.8)
        lathe(s, (side * .385, .34, -.17), [(.050, 0), (.044, .02), (0, .14)], ["trim", "cloth"], 6, soft=False)
        lathe(s, (side * .15, 0, -.30), [(.026, 0), (.022, .10)], "eye", 6)
        lathe(s, (side * .15, .10, -.30), [(.014, 0), (.018, .02), (0, .06)], "glow", 5)
    s.box((0, .06, -.345), (.24, .12, .09), "stone", W)
    s.box((0, .125, -.345), (.27, .020, .11), "team", W)


@piece("sun")
def sun(s, d):
    """A gold sun with rays, on a roof's point: the sun chapel's."""
    c = v(0, .93, -.44)
    s.placed(c, turn(X, 90))
    s.lathe([(.085, -.016), (.085, .016), (.040, .028)], ["trim", "glow"], W, 12)
    s.placed()
    for k in range(10):
        long = .10 if k % 2 == 0 else .065
        s.plate([(-.020, .088), (.020, .088), (0, .088 + long)], .016, "glow", W, turn(Z, 36 * k), c)


@piece("yard")
def yard(s, d):
    """A drill yard: a rack of weapons, a straw man, ropes round the ring."""
    for a in (-104, -60, 60, 104):
        s.tube([(around(a, .44), .024, W), (around(a, .44, .25), .021, W)], "wood", 5, side=X)
        s.ball(around(a, .44, .262), .030, "trim", W, 6, 4)
    for lo, hi in ((-104, -60), (60, 104)):
        for y in (.12, .21):
            s.tube([(around(a, .44, y - .02 * math.sin(math.pi * (a - lo) / (hi - lo))), .009, W) for a in np.linspace(lo, hi, 5)], "leather", 4, side=Y)
    # The rack.
    for x in (-.17, .17):
        s.box((x, .16, -.42), (.030, .33, .035), "wood", W)
    for y in (.10, .28):
        s.box((0, y, -.42), (.40, .025, .030), "wood", W)
    for x, kind in ((-.11, "sword"), (-.02, "spear"), (.09, "axe")):
        if kind == "sword":
            s.plate([(-.018, 0), (.018, 0), (.018, .26), (0, .32), (-.018, .26)], .014, "steel", W, turn(X, -6), (x, .06, -.395), bevel=.3)
            s.box((x, .38, -.425), (.075, .018, .020), "trim", W)
        elif kind == "spear":
            s.tube([(v(x, .02, -.39), .010, W), (v(x, .56, -.43), .010, W)], "wood", 4, side=X)
            s.plate([(-.024, 0), (.024, 0), (0, .10)], .014, "steel", W, None, (x, .56, -.43), bevel=.3)
        else:
            s.tube([(v(x, .02, -.39), .011, W), (v(x, .42, -.42), .011, W)], "wood", 4, side=X)
            s.plate([(0, -.05), (.09, -.07), (.10, .05), (0, .04)], .018, "steel", W, None, (x, .38, -.41), bevel=.15)
    # The straw man.
    s.tube([(v(.30, 0, -.30), .018, W), (v(.30, .20, -.30), .018, W)], "wood", 5, side=X)
    s.tube([(v(.30, .16, -.30), .060, W), (v(.30, .28, -.30), .075, W), (v(.30, .36, -.30), .050, W)], "hair", 7, side=X)
    s.tube([(v(.17, .32, -.27), .024, W), (v(.43, .32, -.33), .024, W)], "hair", 5, side=Y)
    s.ball((.30, .43, -.30), (.056, .062, .056), "hair", W, 7, 5)
    s.placed((.30, .27, -.228), turn(X, 86) @ turn(Y, 0))
    s.lathe([(.050, -.006), (.050, .008), (.020, .012)], ["team", "trim"], W, 9)
    s.placed()
    s.plate([(0, 0), (.0, -.16), (.17, -.13), (.15, -.075), (.17, -.02)], .012, "team", W, None, (-.36, .62, -.30))
    s.tube([(v(-.36, 0, -.30), .014, W), (v(-.36, .65, -.30), .012, W)], "wood", 5, side=X)


@piece("college")
def college(s, d):
    """A colonnade with a great open book: the war college."""
    for k in range(3):
        s.box((0, .015 + .03 * k, -.42), (.62 - .06 * k, .03, .24 - .04 * k), "stone", W)
    for x in (-.22, -.075, .075, .22):
        lathe(s, (x, .09, -.41), [(.036, 0), (.028, .02), (.024, .30), (.038, .33)], ["trim", "stone", "trim"], 8, soft=False)
    s.box((0, .44, -.42), (.56, .045, .17), "stone", W)
    s.plate([(-.31, 0), (.31, 0), (0, .16)], .19, "cloth", W, None, (0, .46, -.42), edge="trim")
    for side in (-1, 1):
        s.box((side * .070, .20, -.325), (.130, .020, .110), "eye", W, turn(Z, side * 12) @ turn(X, 24))
        s.box((side * .072, .188, -.327), (.145, .014, .125), "team", W, turn(Z, side * 12) @ turn(X, 24))
        lathe(s, around(side * 100, .43), [(.055, 0), (.040, .04), (.034, .18), (.052, .21)], ["stone", "stone", "trim"], 7, soft=False)
        s.ball(around(side * 100, .43, .245), .038, "glow", W, 7, 5)
    s.box((0, .12, -.33), (.060, .14, .060), "stone", W)


@piece("beacon")
def beacon(s, d):
    """A signal fire on a tripod of trunks, seen from far away."""
    for k in range(3):
        a = turn(Y, 120 * k + 60)
        s.tube([(v(0, 0, -.33) + a @ v(0, 0, .20), .030, W), (v(0, .50, -.33) + a @ v(0, 0, .05), .024, W)], "wood", 6, side=X)
    for y, r in ((.18, .145), (.34, .092)):
        s.tube([(v(math.sin(t) * r, y, -.33 + math.cos(t) * r), .013, W) for t in np.linspace(math.pi / 3, math.pi / 3 + math.tau, 7)], "wood", 4, side=Y)
    lathe(s, (0, .47, -.33), [(.060, 0), (.140, .06), (.165, .13), (.140, .13)], ["steel", "steel", "trim"], 9, soft=False)
    flame(s, (0, .58, -.33), .100, .34)
    blocks(s, .395, .470, 0, .075, -118, -52, 5, "stone", 2, seed=51, jag=.012)
    blocks(s, .395, .470, 0, .075, 52, 118, 5, "stone", 2, seed=52, jag=.012)
    for k in range(4):
        s.tube([(v(.26 + .035 * (k % 2), .03 + .045 * (k // 2), -.36 + .05 * k), .026, W), (v(.40, .03 + .045 * (k // 2), -.24 + .05 * k), .026, W)], "wood", 6, side=Y)


@piece("garden")
def garden(s, d):
    """Iron thorns and iron roses along a fence."""
    for k in range(9):
        a = -100 + 25 * k
        c = around(a, .435)
        s.tube([(c, .017, W), (c + (0, .24, 0), .013, W)], "plate", 5, side=X)
        s.plate([(-.026, 0), (.026, 0), (0, .10)], .018, "steel", W, facing(a), c + (0, .235, 0), bevel=.25)
    for y in (.07, .18):
        s.tube([(around(a, .435, y), .009, W) for a in np.linspace(-100, 100, 13)], "plate", 4, side=Y)
    for k, (a, r, tall) in enumerate(((-34, .40, .46), (0, .42, .58), (34, .40, .44), (-66, .40, .34), (66, .40, .36))):
        c = around(a, r)
        path = [c, c + (.03 * (-1) ** k, tall * .4, .01), c + (-.02 * (-1) ** k, tall * .75, .02), c + (0, tall, .04)]
        s.tube([(p, q, W) for p, q in zip(path, (.022, .018, .015, .012))], "plate", 5, side=X)
        for i, p in enumerate(path[1:3]):
            for side in (-1, 1):
                s.tube([(p, .014, W), (p + (side * .075, .035, .02), .002, W)], "steel", 4, side=Y)
                s.plate([(0, -.02), (.026, .03), (0, .085), (-.026, .03)], .012, "moss", W, turn(Z, side * -58) @ turn(X, 20), p + (0, .05, .01), bevel=.2)
        head = path[3]
        for q in range(5):
            s.plate([(0, 0), (.036, .035), (0, .085), (-.036, .035)], .014, "team", W, turn(Y, 72 * q) @ turn(X, 42), head, bevel=.25)
        s.ball(head + (0, .034, 0), .026, "glow", W, 6, 4)


# ---------------------------------------------------------------- marks

@piece("hourglass")
def hourglass(s, d):
    """A summons in the making: sand of light between two gold plates."""
    for y in (.0, .50):
        lathe(s, (0, y, 0), [(.150, 0), (.165, .015), (.165, .040), (.140, .052)], "trim", 9, soft=False)
    s.lathe([(.108, .055), (.118, .12), (.080, .205), (.020, .275), (.080, .345), (.118, .43), (.108, .497)], "glow", W, 9)
    for k in range(3):
        a = turn(Y, 120 * k + 60)
        s.tube([(a @ v(0, y, .138), r, W) for y, r in ((.04, .018), (.16, .014), (.275, .021), (.39, .014), (.51, .018))], "trim", 5, side=X)


@piece("scaffold")
def scaffold(s, d):
    """Six standing stones that wait round the place where a great Unit will stand."""
    for k in range(6):
        a = 60 * k + 30
        s.box(around(a, .425, .085), (.080, .19, .055), "stone", W, facing(a) @ turn(X, 8), taper=.72)
        s.box(around(a, .392, .100), (.022, .085, .012), "glow", W, facing(a) @ turn(X, 8), soft=False)
    s.lathe([(.372, .012), (.352, .016), (.340, .012)], "glow", W, 24, caps=(False, False))
    s.lathe([(.250, .012), (.238, .016), (.228, .012)], "glow", W, 20, caps=(False, False))
    for k in range(3):
        s.box((0, .010, 0), (.026, .008, .50), "glow", W, turn(Y, 60 * k + 30), soft=False)


@piece("chest")
def chest(s, d):
    """An Item left on the ground."""
    s.box((0, .060, 0), (.220, .120, .150), "wood", W)
    s.placed((0, .118, 0), turn(Z, 90))
    s.lathe([(.078, -.112), (.078, .112)], "wood", W, 10, soft=False)
    s.placed()
    for x in (-.075, .075):
        s.placed((x, .118, 0), turn(Z, 90))
        s.lathe([(.082, -.016), (.082, .016)], "trim", W, 10, soft=False)
        s.placed()
        s.box((x, .060, 0), (.034, .125, .158), "trim", W)
    s.box((0, .118, .080), (.050, .056, .022), "glow", W, soft=False)


@piece("roots")
def roots(s, d):
    """Thorned roots that have closed round a figure's legs."""
    for k in range(6):
        a0 = 60 * k + 12 * (k % 2)
        path = [around(a0 + 66 * t, .355 - .16 * t ** 1.3, .02 + (.30 + .10 * (k % 3)) * t ** 1.1) for t in np.linspace(0, 1, 6)]
        s.tube([(p, r, W) for p, r in zip(path, (.040, .036, .031, .026, .019, .005))], "wood", 5, side=Y)
        for i, side in ((1, 1), (2, -1), (3, 1), (4, -1)):
            out = unit(path[i] * (1, 0, 1)) * side
            s.tube([(path[i], .015, W), (path[i] + out * .055 + (0, .040, 0), .002, W)], "moss", 4, side=Y)
        s.plate([(0, -.02), (.034, .03), (0, .095), (-.034, .03)], .012, "moss", W, turn(Y, a0) @ turn(X, -34), path[3], bevel=.2)
    s.lathe([(.365, .0), (.345, .045), (.320, .01)], "wood", W, 11, caps=(False, False))


@piece("ward")
def ward(s, d):
    """One plate of a shield of light. Several turn round whoever has one."""
    s.plate([(0, .115), (.085, .075), (.085, -.030), (0, -.125), (-.085, -.030), (-.085, .075)], .016, "glow", W, edge="trim", bevel=.12)
    s.plate([(0, .050), (.030, 0), (0, -.055), (-.030, 0)], .026, "trim", W)


@piece("arrow")
def arrow(s, d):
    s.tube([(v(0, 0, -.22), .012, W), (v(0, 0, .16), .012, W)], "wood", 5, side=Y)
    s.plate([(-.028, 0), (.028, 0), (0, .10)], .016, "steel", W, turn(X, 90), (0, 0, .15), bevel=.3)
    for spin in (0, 90):
        s.plate([(-.040, 0), (.040, 0), (.034, .09), (-.034, .09)], .006, "team", W, turn(Z, spin) @ turn(X, 90), (0, 0, -.24))


@piece("boulder")
def boulder(s, d):
    rng = np.random.default_rng(3)
    rows = []
    for k in range(5):
        t = math.pi * k / 4
        rows.append([s.vertex((0, -.075 if k == 0 else .075, 0), W)] if k in (0, 4) else [s.vertex(v(math.sin(t) * math.sin(math.tau * (i + .5 * k) / 7), -math.cos(t), math.sin(t) * math.cos(math.tau * (i + .5 * k) / 7)) * .078 * rng.uniform(.86, 1.12), W) for i in range(7)])
    for a, b in zip(rows, rows[1:]):
        for i in range(7):
            j = (i + 1) % 7
            s.face((a[0], b[j], b[i]) if len(a) == 1 else (a[i], a[j], b[0]) if len(b) == 1 else (a[i], a[j], b[j], b[i]), "stone", False)


# ---------------------------------------------------------------- the terrace

HEX = [(math.sin(math.radians(60 * k)) * EDGE, math.cos(math.radians(60 * k)) * EDGE) for k in range(6)]


@piece("hex")
def hexagon(s, d):
    """A hex's block: a chamfered cap whose top takes the ground picture, and the joint round it."""
    def ring(scale, y):
        return [s.vertex((x * scale, y, z * scale), W) for x, z in HEX]
    foot, waist, rim, top = ring(.990, -.20), ring(.990, -.036), ring(.965, -.006), ring(.930, .0)
    s.bridge(foot, waist, "dark", False)
    s.bridge(waist, rim, "stone", False)
    s.bridge(rim, top, "trim", False)
    s.face(top, "cloth", False)


def cliff(s, d, seed):
    """One side of the terrace's edge, seen from outside: a dressed course on broken rock that falls into the mist."""
    rng = np.random.default_rng(seed)
    half = EDGE / 2
    for k in range(3):
        x0, x1 = -half + EDGE * k / 3 + .006, -half + EDGE * (k + 1) / 3 - .006
        s.box(((x0 + x1) / 2, -.115, .015 + .012 * rng.random()), (x1 - x0, .19, .085), "stone", W, taper=1.0)
    s.box((0, -.018, .025), (EDGE + .012, .030, .085), "trim", W)
    # The rock: columns of uneven length with flat, broken faces.
    cols, rows = 5, 5
    P = [[v(-half + EDGE * c / (cols - 1), -.20 - .95 * (r / (rows - 1)) ** 1.15, .05 - .20 * (r / (rows - 1)) ** 1.4 + (rng.uniform(-.05, .065) if 0 < c < cols - 1 else -.015)) for c in range(cols)] for r in range(rows)]
    for r in range(rows - 1):
        for c in range(cols - 1):
            a, b, e, f = P[r][c], P[r + 1][c], P[r + 1][c + 1], P[r][c + 1]
            tri = ((a, b, e), (a, e, f)) if (r + c + seed) % 2 else ((a, b, f), (b, e, f))
            for t in tri:
                s.face([s.vertex(p, W) for p in t], "stone", False)


@piece("rim.plain")
def rim_plain(s, d):
    cliff(s, d, 3)


@piece("rim.ivy")
def rim_ivy(s, d):
    cliff(s, d, 8)
    rng = np.random.default_rng(12)
    for k in range(5):
        x = -.22 + .11 * k + rng.uniform(-.02, .02)
        long = rng.uniform(.26, .62)
        path = [v(x + .02 * math.sin(3 * t + k), -.01 - long * t, .085 + .030 * math.sin(math.pi * t) - .05 * t) for t in np.linspace(0, 1, 5)]
        s.tube([(p, .008, W) for p in path], "wood", 3, side=X)
        ivy(s, [p + rng.uniform(-.026, .026, 3) for p in path for _ in range(2)], .046, 30 + k)


@piece("rim.ledge")
def rim_ledge(s, d):
    """A step out from the terrace with a carved bracket under it."""
    cliff(s, d, 15)
    s.box((0, -.115, .12), (.34, .060, .20), "stone", W)
    s.box((0, -.075, .12), (.37, .024, .23), "trim", W)
    s.plate([(-.0, 0), (.17, 0), (.15, -.09), (.05, -.20), (0, -.24)], .20, "stone", W, turn(Y, -90), (0, -.145, .05))
    ivy(s, [(-.12, -.05, .16), (-.09, -.055, .21), (.13, -.05, .19), (.10, -.12, .235), (-.13, -.16, .23)], .046, 9)


@piece("lamp")
def lamp(s, d):
    """The gorge's lantern on its pillar."""
    s.box((0, -.30, 0), (.26, .72, .26), "stone", W, taper=.94)
    s.box((0, .080, 0), (.32, .050, .32), "trim", W)
    lathe(s, (0, .105, 0), [(.115, 0), (.100, .03), (.075, .045)], "plate", 6, soft=False)
    s.lathe([(.082, .150), (.104, .175), (.096, .36), (.060, .385)], "glow", W, 6, soft=False)
    for k in range(6):
        a = turn(Y, 60 * k)
        s.tube([(a @ v(0, .145, .092), .011, W), (a @ v(0, .180, .110), .011, W), (a @ v(0, .365, .100), .010, W)], "plate", 4, side=X)
    lathe(s, (0, .37, 0), [(.125, 0), (.110, .025), (.045, .11), (.020, .14), (.026, .165), (0, .19)], ["trim", "plate", "plate", "trim", "trim"], 6, soft=False)
    ivy(s, [(-.12, .03, .13), (-.10, -.05, .135), (-.13, -.14, .125), (.12, -.10, .13), (.13, -.22, .12)], .050, 14)


@piece("arch")
def arch(s, d):
    """A broken arch of the temple, overgrown: it stands behind the board."""
    for side, tall in ((-1, .82), (1, .82)):
        for k in range(4):
            s.box((side * .46, -.30 + .29 * k + .145, 0), (.20 - .012 * k, .275, .20 - .012 * k), "stone", W, turn(Y, 3 * (-1) ** k))
        s.box((side * .46, .885, 0), (.25, .06, .25), "trim", W)
        s.box((side * .46, -.36, 0), (.30, .16, .30), "stone", W, taper=.9)
    n = 9
    for k in range(n):
        if k in (6,):
            continue
        a = math.pi * (k + .5) / n
        c = v(-math.cos(a) * .46, .92 + math.sin(a) * .50, 0)
        s.box(c, (.17, .165, .19), "stone", W, turn(Z, -math.degrees(a) + 90) @ turn(Z, 90), taper=1.12)
    # A fan of tracery in the spandrel, as on the painted ones.
    for k in range(5):
        a = math.radians(24 + 33 * k)
        s.tube([(v(0, .95, 0), .014, W), (v(-math.cos(a) * .36, .95 + math.sin(a) * .38, 0), .018, W)], "trim", 4, side=Z)
    rng = np.random.default_rng(4)
    for k in range(9):
        a = math.pi * (k + .3) / 9
        root = v(-math.cos(a) * .50, .92 + math.sin(a) * .56, .10)
        long = rng.uniform(.10, .42)
        ivy(s, [root + (rng.uniform(-.03, .03), -long * t, .01) for t in np.linspace(0, 1, 5)], .062, 60 + k)
    ivy(s, [(-.52, .60 - .10 * k, .11) for k in range(6)], .062, 77)


@piece("tree")
def tree(s, d):
    """A crooked tree that has taken root in the wall."""
    path = [v(0, -.35, -.04), v(.02, .02, 0), v(-.06, .32, .02), v(.03, .60, .0), v(-.04, .84, .02)]
    s.tube([(p, r, W) for p, r in zip(path, (.095, .070, .056, .044, .026))], "wood", 7, side=X)
    for a, b in ((path[2], v(.26, .56, .06)), (path[3], v(-.28, .74, .02)), (path[1], v(-.20, .26, .10))):
        s.tube([(a, .032, W), (a * .4 + b * .6 + (0, .02, 0), .024, W), (b, .014, W)], "wood", 5, side=Y)
    rng = np.random.default_rng(21)
    for c, r in (((-.04, .98, .02), .25), ((.27, .66, .06), .20), ((-.29, .84, .02), .21), ((.12, .86, -.10), .20), ((-.20, .32, .10), .12), ((-.10, 1.12, -.02), .15)):
        for k in range(3):
            o = rng.uniform(-.42, .42, 3) * r
            s.ball(v(*c) + o * (1, .5, 1), (r * rng.uniform(.62, .80), r * .46, r * rng.uniform(.62, .80)), "moss", W, 7, 4, turn(Y, rng.uniform(0, 180)))


@piece("rocks")
def rocks(s, d):
    """Fallen stones with a tuft of leaves."""
    rng = np.random.default_rng(33)
    for k, (x, z, r) in enumerate(((0, 0, .17), (.20, .06, .11), (-.18, .05, .12), (.07, .16, .08))):
        s.box((x, r * .42 - .05, z), (r * 1.7, r * 1.5, r * 1.4), "stone", W, turn(Y, rng.uniform(0, 90)) @ turn(X, rng.uniform(-16, 16)) @ turn(Z, rng.uniform(-14, 14)), taper=.72)
    ivy(s, [(-.10, .05, .13), (-.04, .03, .17), (.13, .04, .16), (.26, .03, .12), (-.27, .03, .10), (.02, .18, .05), (-.05, .19, .02)], .058, 41)


# ---------------------------------------------------------------- the ground's four faces, painted in colour from above

GROUND = ("flags", "mossy", "meadow", "seal")
COLOURS = {
    "joint": (0x2B4247, "stone", dict(edge=.0)), "flag": (0x4C6A6E, "stone", dict(edge=.8, streak=.34)), "flag2": (0x456368, "stone", dict(edge=.8, streak=.34)), "flag3": (0x577470, "stone", dict(edge=.8, streak=.34)),
    "moss": (0x4A6A40, "leaf", dict(streak=.5)), "moss2": (0x365441, "leaf", dict(streak=.5)), "grass": (0x46694A, "leaf", dict(streak=.55)), "grass2": (0x2F5344, "leaf", dict(streak=.55)), "blade": (0x6D8F55, "leaf"), "blade2": (0x4F7A56, "leaf"),
    "gold": (0xB08C46, "metal", dict(sheen=.2)), "flower": (0xB9CFC0, "flat"), "flower2": (0xC9A052, "flat"), "pebble": (0x7F9690, "stone"),
}


def flagstones(s, seed, scale, share=1.0, tint=("flag", "flag2", "flag3"), lift=.02):
    """Irregular slabs: the cells of scattered points, drawn in from their joints and cut to the hex."""
    rng = np.random.default_rng(seed)
    pts = []
    for q in range(-6, 7):
        for r in range(-6, 7):
            pts.append(np.array([(q + r / 2) * scale, r * scale * .866]) + rng.uniform(-.27, .27, 2) * scale)
    pts = np.array(pts)
    sides = [(np.array([math.sin(math.radians(60 * k + 30)), math.cos(math.radians(60 * k + 30))]), .5) for k in range(6)]
    for i, p in enumerate(pts):
        if np.abs(p).max() > .85 or rng.random() > share:
            continue
        poly = [np.array(q) for q in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        cuts = [((q - p) / np.linalg.norm(q - p), float((q - p) @ (p + q) / 2 / np.linalg.norm(q - p)) - .011) for j, q in enumerate(pts) if j != i and np.linalg.norm(q - p) < scale * 3] + sides
        for n, limit in cuts:
            out = []
            for a, b in zip(poly, poly[1:] + poly[:1]):
                da, db = a @ n - limit, b @ n - limit
                if da <= 0:
                    out.append(a)
                if da * db < 0:
                    out.append(a + (b - a) * da / (da - db))
            poly = out
            if len(poly) < 3:
                break
        if len(poly) < 3:
            continue
        h = lift + rng.uniform(0, .014)
        tilt = rng.uniform(-.02, .02, 2)
        mid = sum(poly) / len(poly)
        ring = lambda k, y: [s.vertex((mid[0] + (q[0] - mid[0]) * k, y + (q - mid) @ tilt, mid[1] + (q[1] - mid[1]) * k), W) for q in poly]
        low, high, inner = ring(1, 0), ring(.985, h - .006), ring(.93, h)
        paint = tint[int(rng.integers(len(tint)))]
        s.bridge(high, low, paint)
        s.bridge(inner, high, paint)
        s.face(inner[::-1], paint)


def tufts(s, spots, rng, blades=7, size=.055, paints=("blade", "blade2")):
    for x, z in spots:
        for k in range(blades):
            a = rng.uniform(0, 360)
            long = size * rng.uniform(.7, 1.3)
            s.plate([(-.006, 0), (.006, 0), (.002, long)], .003, paints[k % len(paints)], W, turn(Y, a) @ turn(X, rng.uniform(38, 72)), (x + rng.uniform(-.012, .012), .03, z + rng.uniform(-.012, .012)))


def cushions(s, spots, rng, paints=("moss", "moss2"), size=(.035, .085), high=.30):
    for x, z in spots:
        for _ in range(4):
            r = rng.uniform(*size)
            s.ball((x + rng.uniform(-.05, .05), .018, z + rng.uniform(-.05, .05)), (r, r * high, r * rng.uniform(.7, 1.1)), paints[int(rng.integers(len(paints)))], W, 9, 4, turn(Y, rng.uniform(0, 180)))


def inside(rng, count, reach=.44, clear=0.0):
    out = []
    while len(out) < count:
        x, z = rng.uniform(-.56, .56, 2)
        if max(abs(x), abs(x) * .5 + abs(z) * .866) < reach and math.hypot(x, z) > clear:
            out.append((x, z))
    return out


def ground(kind):
    """One face of the ground as a shape to be looked at from above."""
    s = Shape()
    rng = np.random.default_rng({"flags": 1, "mossy": 2, "meadow": 3, "seal": 4}[kind])
    s.face([s.vertex((x * 1.2, -.004, z * 1.2), W) for x, z in HEX], "grass2" if kind == "meadow" else "joint")
    if kind == "flags":
        flagstones(s, 11, .235)
        cushions(s, inside(rng, 5, .47, .25), rng, size=(.02, .05))
    elif kind == "mossy":
        flagstones(s, 23, .205, .90)
        cushions(s, inside(rng, 15, .47, .12), rng)
        tufts(s, inside(rng, 9, .44, .18), rng)
    elif kind == "meadow":
        cushions(s, inside(rng, 60, .50), rng, ("grass", "grass2", "grass"), (.05, .12), .20)
        flagstones(s, 37, .25, .26, lift=.030)
        tufts(s, inside(rng, 60, .47), rng, 6, .060)
        for x, z in inside(rng, 13, .44, .1):
            for k in range(5):
                s.ball((x + .010 * math.sin(k * 1.257), .062, z + .010 * math.cos(k * 1.257)), (.0075, .004, .0075), "flower" if (x * 7) % 1 > .35 else "flower2", W, 6, 3)
    else:
        flagstones(s, 41, .30)
        for r0, r1 in ((.395, .415), (.265, .278)):
            s.lathe([(r0, .030), (r0 + .003, .040), (r1 - .003, .040), (r1, .030)], "gold", W, 48, caps=(False, False))
        for k in range(12):
            a = 30 * k
            c = around(a, .335, .036)
            s.box(c, (.010, .010, .075), "gold", W, facing(a))
            if k % 3 == 0:
                s.box(c, (.050, .010, .010), "gold", W, facing(a))
            elif k % 3 == 1:
                s.box(c + facing(a) @ v(.014, 0, .02), (.034, .010, .009), "gold", W, facing(a) @ turn(Y, 40))
        for k in range(6):
            s.plate([(-.018, .06), (.018, .06), (0, .25)], .010, "gold", W, turn(Y, 60 * k) @ turn(X, -90), (0, .036, 0))
        cushions(s, inside(rng, 7, .47, .33), rng, size=(.02, .055))
    return s


def paint_ground(edge, samples):
    """Renders the four faces from above into one picture, two by two; each hex fills its square from side to side."""
    import bpy
    SHAPES["fresh"]()
    SHAPES["use_paints"](COLOURS, height=.05, foot=.80, crease=.05)
    for k, kind in enumerate(GROUND):
        obj = ground(kind).object(kind)
        obj.location = ((k % 2) * 1.16 - .58, .58 - (k // 2) * 1.16, 0)
    scene = bpy.context.scene
    SHAPES["cycles"](samples)
    camera = bpy.data.objects.new("above", bpy.data.cameras.new("above"))
    camera.data.type, camera.data.ortho_scale = "ORTHO", 2.32
    camera.location = (0, 0, 3)
    scene.collection.objects.link(camera)
    scene.camera = camera
    scene.render.resolution_x = scene.render.resolution_y = edge
    scene.render.resolution_percentage = 100
    settings = scene.render.image_settings
    settings.file_format, settings.color_mode, settings.quality = "WEBP", "RGB", 82
    return scene
