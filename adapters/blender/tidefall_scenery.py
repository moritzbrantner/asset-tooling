"""Tidefall's island (docs/tidefall-kit.md): what stands on it, what lies under foot and what flies through the air.

``arguments`` are the schema version and ``part``:

- ``props``: bridge, lanterns, banners, ruins, crates, fence, giant mushrooms, reeds, what is shot and what bursts out of the
  ground. Shapes with one painted atlas; what shines is a second material.
- ``nature``: a tree, a pine, a flowering bush and three rocks of the CC0 Stylized Nature MegaKit by Quaternius, thinned for
  a camera 27 m up, with smaller textures.
- ``ground``: four tiles that repeat every 4 m (grass, worn earth, paving, river bed) as squares with colour and normals.
- ``effects``: glowing shapes, coloured per vertex with their opacity, and three soft sprites. The game moves and tints them.

The output has one node a piece.
"""
import math
import os
import shutil
import tempfile

import bmesh
import bpy
import numpy as np

RECIPE = "tidefall-scenery-v1"
S = {}
X, Y, Z = np.eye(3)
PARTS = ("props", "nature", "ground", "effects")
NATURE = {  # piece: (file, share of the leaf cards, share of the wood's triangles)
    "tree": ("CommonTree_1", .42, .45), "pine": ("Pine_1", .60, .45), "bush": ("Bush_Common_Flowers", .75, 1), "rock-1": ("Rock_Medium_1", 1, 1), "rock-2": ("Rock_Medium_2", 1, 1), "rock-3": ("Rock_Medium_3", 1, .7),
}
NATURE_INPUTS = sorted([f"{file}.{end}" for file, _, _ in NATURE.values() for end in ("gltf", "bin")] + ["Bark_NormalTree.png", "Bark_NormalTree_Normal.png", "Leaves_NormalTree_C.png", "Leaf_Pine_C.png", "Flowers.png", "Rocks_Diffuse.png"])


def use(shapes):
    S.update(shapes)
    globals().update({name: shapes[name] for name in ("Shape", "v", "unit", "turn", "smooth", "to_blender", "srgb")})


# ---------------------------------------------------------------- props

PROP_PAINTS = {
    "stone": (0xc9c3b4, "stone"), "stone2": (0xa9aeb2, "stone"), "dark": (0x7c8790, "stone"), "moss": (0x7fae4a, "leaf"), "wood": (0xa8713f, "wood"), "plank": (0xc08a50, "wood"), "bark": (0x6e4a34, "wood"), "iron": (0x5a6070, "metal"),
    "gold": (0xf0bd55, "metal"), "tide": (0x2f8fe0, "cloth"), "tide.trim": (0x35d8d0, "metal", dict(sheen=.14)), "ember": (0xd63a2c, "cloth"), "ember.trim": (0xffa53a, "metal", dict(sheen=.14)), "basalt": (0x5d4a54, "stone"), "basalt2": (0x73606a, "stone"),
    "cap": (0xe2553d, "leaf", dict(edge=.4)), "cap2": (0x5a78e0, "leaf", dict(edge=.4)), "spot": (0xfff1d6, "flat"), "stalk": (0xf0e2c4, "skin"), "reed": (0x86b84a, "leaf"), "reed2": (0x5f9a46, "leaf"), "cattail": (0x8a5630, "wood"),
    "steel": (0xdfeaf0, "metal"), "shaft": (0xd8b98a, "wood"), "ice": (0x8fd8f0, "metal", dict(sheen=.2)), "lava": (0x6a4048, "stone"), "rope": (0xd8b27a, "leather"), "lily": (0x4fa06a, "leaf"), "petal": (0xffd7e6, "leaf"),
}


def bridge(s, d, g):
    """A low stone bridge along X: 7 m long, its deck 4.4 m wide at height 0.05."""
    n = 14
    top = [.0, .035, .05, .06, .065, .07, .07, .07, .07, .065, .06, .05, .035, .0]
    grid = [[v(-3.5 + 7 * c / (n - 1), top[c], z) for c in range(n)] for z in (-2.15, -.72, .72, 2.15)]
    s.sheet(grid, "stone", [["b"] * n] * 4, .30)
    rng = np.random.RandomState(3)
    for row in range(6):
        x = -3.15 + (row % 2) * .2
        while x < 2.75:
            w = .55 + rng.rand() * .45
            deck = float(np.interp(x + w / 2, np.linspace(-3.5, 3.5, n), top))
            d.box((x + w / 2, deck - .012, -1.78 + row * .71), (w * .93, .05, .655), ("stone", "stone2", "stone", "stone2", "dark")[rng.randint(0, 5)], "b", turn(X, 0))
            x += w
    for side in (-1, 1):
        for i in range(6):
            x = -2.75 + i * 1.1
            s.box((x, .17, side * 2.18), (1.02, .30, .34), "stone2" if i % 2 else "stone", "b", turn(Y, (i * 37 % 5 - 2) * 1.2), taper=.86)
        for x in (-3.35, 3.35):
            s.placed((x, -.35, side * 2.18))
            s.lathe([(.30, 0), (.27, .45), (.24, .78), (.33, .84), (.33, .96), (.16, 1.06), (0, 1.12)], ["dark", "stone", "stone2", "stone2", "stone", "stone"], "b", 6, soft=False)
            s.placed()
    for x in (-1.2, 1.2):
        s.box((x, -.45, 0), (.7, .75, 4.0), "dark", "b", taper=.9)


def lantern(team):
    def build(s, d, g):
        if team == "tide":
            s.lathe([(.30, 0), (.27, .12), (.15, .22), (.11, .95), (.17, 1.02)], ["stone2", "stone2", "stone", "gold"], "b", 8)
            for i in range(3):
                a = math.radians(i * 120 + 30)
                p = lambda r, y: v(math.sin(a) * r, y, math.cos(a) * r)
                s.tube([(p(.10, 1.00), (.07, .05), "b"), (p(.25, 1.16), (.06, .045), "b"), (p(.22, 1.42), (.045, .035), "b"), (p(.05, 1.56), (.01, .01), "b")], ["tide", "tide", "tide.trim"], 5, side=np.cross(Y, p(1, 0)))
            g.ball((0, 1.24, 0), .145, "glow", "b", 8, 6)
        else:
            s.lathe([(.32, 0), (.28, .12), (.17, .20), (.12, .85), (.22, .98), (.26, 1.10), (.20, 1.10)], ["basalt2", "basalt2", "basalt", "iron", "ember.trim", "basalt"], "b", 6, soft=False)
            for i in range(3):
                a = math.radians(i * 120 + 30)
                p = lambda r, y: v(math.sin(a) * r, y, math.cos(a) * r)
                s.tube([(p(.22, 1.02), (.06, .05), "b"), (p(.36, 1.20), (.04, .035), "b"), (p(.34, 1.42), (.005, .005), "b")], ["iron", "ember"], 5, side=np.cross(Y, p(1, 0)))
            g.lathe([(.16, 1.04), (.19, 1.14), (.11, 1.32), (0, 1.58)], "glow", "b", 6)
    return build


def banner(team):
    def build(s, d, g):
        s.lathe([(.16, 0), (.12, .10), (.045, .14), (.04, 2.5), (.075, 2.54), (0, 2.68)], ["stone2" if team == "tide" else "basalt2", "iron", "wood", "gold", "gold"], "b", 7)
        s.tube([(v(-.08, 2.36, .02), .028, "b"), (v(.62, 2.36, .02), .028, "b")], "gold", 5)
        rows = (0, .3, .6, .88, 1)
        grid = [[v(.05 + .52 * c / 4, 2.35 - 1.45 * t + (.16 * (1 - abs(c / 2 - 1)) if t == 1 else 0) * (1 if team == "tide" else -1), .02 + .05 * math.sin(c * 1.5 + t * 4) * (.3 + t)) for c in range(5)] for t in rows]
        s.sheet(grid, team, [["b"] * 5] * len(rows), .018, border=f"{team}.trim")
        back = [[p * (-1, 1, -1) + (.62, 0, 0) for p in row] for row in grid]
        if team == "tide":
            for k in (0, 1):
                d.tube([(v(.10 + .07 * j, 1.92 - k * .16 + .035 * math.sin(j * 1.3), .055), (.022, .03), "b") for j in range(7)], "tide.trim", 5, side=Z)
        else:
            d.plate([(.18, 1.98), (.31, 1.52), (.44, 1.98), (.35, 1.86), (.31, 2.10), (.27, 1.86)], .09, "ember.trim", "b", None, (0, 0, .045))
    return build


def column(broken):
    def build(s, d, g):
        s.box((0, .10, 0), (.86, .20, .86), "stone2", "b")
        tall = 1.05 if broken else 2.35
        s.placed((0, .2, 0))
        s.lathe([(.36, 0), (.37, .09), (.29, .16), (.27, tall)], ["stone", "stone", "stone"], "b", 9, soft=True)
        for i in range(9):
            a = math.radians(i * 40 + 20)
            d.box((math.sin(a) * .285, tall * .5 + .06, math.cos(a) * .285), (.05, tall * .84, .02), "dark", "b", turn(Y, math.degrees(a)))
        if broken:
            s.ball((.04, tall, -.02), (.25, .12, .24), "stone2", "b", 7, 4)
            s.placed((.75, .22, .35), turn(Y, 40) @ turn(Z, 90))
            s.lathe([(.27, -.45), (.26, .40)], "stone", "b", 8)
            s.ball((0, .40, 0), (.24, .10, .24), "stone2", "b", 7, 4)
            s.placed((-.55, .10, .62), turn(Y, 25) @ turn(X, 20))
            s.box((0, 0, 0), (.34, .24, .30), "stone2", "b", taper=.8)
        else:
            s.lathe([(.27, tall), (.40, tall + .16), (.42, tall + .28)], "stone", "b", 9)
            s.box((0, tall + .35, 0), (.92, .16, .92), "stone2", "b")
        s.placed()
        s.ball((.10, .22, .30), (.24, .07, .18), "moss", "b", 7, 4)
        s.ball((-.32, .20, -.10), (.16, .06, .22), "moss", "b", 7, 4)
    return build


def arch(s, d, g):
    for x in (-1.25, 1.25):
        for i, (h, w) in enumerate(((.62, .74), (.58, .68), (.60, .70), (.42, .66))):
            y = sum((.62, .58, .60, .42)[:i]) + h / 2
            if x > 0 and i == 3:
                continue
            s.box((x + (.03 if i % 2 else -.02), y, 0), (w, h * .97, w * .92), "stone" if (i + (x > 0)) % 2 else "stone2", "b", turn(Y, (i * 31 % 7 - 3) * 1.5), taper=.97)
    for i, a in enumerate((-78, -52, -26, 0, 24)):
        t = math.radians(a)
        s.box((math.sin(t) * 1.22, 1.62 + math.cos(t) * .98, 0), (.62, .52, .60), "stone2" if i % 2 else "stone", "b", turn(Z, -a), taper=1.16)
    s.box((1.75, .22, .55), (.60, .44, .5), "stone", "b", turn(Y, 34) @ turn(Z, 14))
    s.box((.72, .16, .75), (.42, .32, .40), "stone2", "b", turn(Y, -20) @ turn(X, 12))
    s.ball((-1.15, 2.36, .0), (.42, .11, .36), "moss", "b", 8, 4)
    s.ball((-.2, 2.90, .05), (.44, .09, .30), "moss", "b", 8, 4)
    s.ball((1.30, 1.82, -.02), (.36, .08, .32), "moss", "b", 8, 4)
    for x, y in ((-1.25, 1.55), (-1.25, .95), (1.25, 1.5), (1.25, .9)):
        d.plate([(-.10, 0), (0, .14), (.10, 0), (0, -.14)], .06, "dark", "b", None, (x, y, .33))


def wall(s, d, g):
    rng = np.random.RandomState(11)
    for row, count in enumerate((5, 5, 3, 1)):
        for i in range(count):
            x = -1.2 + i * .56 + (row % 2) * .14 + (0 if row < 2 else .10 * rng.rand())
            s.box((x, .19 + row * .37, (rng.rand() - .5) * .06), (.54, .36, .46), ("stone", "stone2", "stone", "dark")[rng.randint(0, 4)], "b", turn(Y, (rng.rand() - .5) * 6), taper=.96)
    s.box((1.35, .15, .42), (.44, .30, .36), "stone", "b", turn(Y, 40) @ turn(Z, 16))
    s.box((.75, .13, .62), (.32, .26, .30), "stone2", "b", turn(Y, -24))
    s.ball((-.95, 1.10, .0), (.36, .08, .25), "moss", "b", 8, 4)
    s.ball((.60, .76, .02), (.34, .07, .25), "moss", "b", 8, 4)
    s.ball((-1.35, .06, .22), (.35, .12, .22), "moss", "b", 7, 4)


def crates(s, d, g):
    def crate(x, y, z, size, a):
        s.placed((x, y + size / 2, z), turn(Y, a))
        s.box((0, 0, 0), (size, size, size), "plank", "b")
        for q in range(4):
            d.placed((x, y + size / 2, z), turn(Y, a + q * 90))
            for k in (-1, 1):
                d.box((k * size * .43, 0, size / 2), (size * .14, size, .03), "wood", "b")
                d.box((0, k * size * .43, size / 2), (size, size * .14, .032), "wood", "b")
            d.box((0, 0, size / 2), (size * 1.02, size * .12, .026), "wood", "b", turn(Z, 45))
        d.placed((x, y + size, z), turn(Y, a))
        for k in (-1, 0, 1):
            d.box((k * size * .32, 0, 0), (size * .28, .02, size * .96), "plank" if k else "wood", "b")
        d.placed()
        s.placed()
    crate(-.35, 0, 0, .74, 8)
    crate(-.22, .74, .02, .56, 31)
    crate(.52, 0, .34, .50, -20)
    for x, z in ((.55, -.38), (-.62, .72)):
        s.placed((x, 0, z))
        s.lathe([(.22, 0), (.28, .20), (.29, .38), (.27, .55), (.22, .74), (.18, .73)], ["wood", "plank", "plank", "wood", "bark"], "b", 10)
        for y, r in ((.13, .262), (.58, .268)):
            s.lathe([(r, y - .025), (r + .015, y), (r, y + .025)], "iron", "b", 10, caps=(False, False))
        s.placed()


def fence(s, d, g):
    for x in (-1.0, 0, 1.0):
        s.box((x, .42, 0), (.15, .92, .15), "bark", "b", turn(Z, (x * 37 % 5 - 2) * 1.8), taper=.7)
    for y, lean in ((.34, 1.6), (.64, -1.2)):
        s.box((0, y, .085), (2.35, .12, .055), "plank", "b", turn(Z, lean))


def mushrooms(s, d, g):
    for i, (x, z, h, r, cap) in enumerate(((0, 0, 1.15, .62, "cap2"), (.62, .30, .62, .36, "cap"), (-.50, .42, .42, .26, "cap2"), (.22, -.50, .34, .22, "cap"))):
        lean = (.06 * (i % 3) - .05) * h
        s.tube([(v(x, 0, z), .15 * h ** .5, "b"), (v(x + lean, h * .55, z), .09 * h ** .5, "b"), (v(x + lean * 1.6, h, z), .10 * h ** .5, "b")], "stalk", 7, side=X)
        s.placed((x + lean * 1.6, h - .05, z), turn(Z, -8 + 5 * i))
        s.lathe([(.05 * r, .02), (r * .95, -.06 * r), (r, .10 * r), (r * .78, .42 * r), (r * .40, .62 * r), (0, .68 * r)], ["stalk", cap, cap, cap, cap], "b", 10)
        s.placed()
        d.placed((x + lean * 1.6, h - .05, z), turn(Z, -8 + 5 * i))
        for k in range(7):
            a, t = k * 2.4, .35 + .09 * k
            p = v(math.sin(a) * r * math.sin(t * 1.5), r * (.66 * math.cos(t * 1.45) + .02), math.cos(a) * r * math.sin(t * 1.5))
            d.ball(p, (r * .13, r * .10, r * .13), "spot", "b", 8, 5)
        d.placed()


def reeds(s, d, g):
    rng = np.random.RandomState(5)
    for i in range(17):
        a, r = rng.rand() * math.tau, .06 + .42 * rng.rand() ** .7
        h, lean = .55 + .55 * rng.rand(), .10 + .28 * rng.rand()
        base = v(math.sin(a) * r, 0, math.cos(a) * r)
        out = v(math.sin(a), 0, math.cos(a))
        side = np.cross(Y, out)
        w = .040 + .02 * rng.rand()
        p = [s.vertex(base + side * w * k, "b") for k in (-1, 1)]
        q = [s.vertex(base + out * lean * .35 + (0, h * .6, 0) + side * w * .9 * k, "b") for k in (-1, 1)]
        t = s.vertex(base + out * lean + (0, h, 0), "b")
        paint = "reed" if i % 3 else "reed2"
        s.face((p[0], p[1], q[1], q[0]), paint, False)
        s.face((q[0], q[1], t), paint, False)
        s.face((p[1], p[0], q[0], q[1]), paint, False)
        s.face((q[1], q[0], t), paint, False)
    for x, z, h in ((.06, .03, 1.22), (-.16, .13, 1.05), (.18, -.12, .95)):
        s.tube([(v(x, 0, z), .014, "b"), (v(x * 1.3, h * .72, z * 1.3), .012, "b")], "reed2", 4)
        s.tube([(v(x * 1.3, h * .70, z * 1.3), .035, "b"), (v(x * 1.45, h * .94, z * 1.45), .035, "b"), (v(x * 1.5, h, z * 1.5), .006, "b")], "cattail", 6)


def lilies(s, d, g):
    for x, z, r, a in ((0, 0, .36, 20), (.55, .22, .26, 140), (-.38, .42, .22, 260)):
        n = 9
        c = s.vertex((x, .012, z), "b")
        rim = [s.vertex((x + math.sin(math.radians(a + 24 + 312 * i / (n - 1))) * r, .02, z + math.cos(math.radians(a + 24 + 312 * i / (n - 1))) * r), "b") for i in range(n)]
        for i in range(n - 1):
            s.face((c, rim[i], rim[i + 1]), "lily", False)
    for k in range(7):
        t = math.tau * k / 7
        s.plate([(-.045, 0), (.045, 0), (.05, .10), (0, .19), (-.05, .10)], .014, "petal", "b", turn(Y, math.degrees(t)) @ turn(X, 48), v(math.sin(t) * .03, .03, math.cos(t) * .03), bevel=.1)
    s.ball((0, .07, 0), (.045, .04, .045), "gold", "b", 6, 4)


def stump(s, d, g):
    s.lathe([(.44, 0), (.33, .10), (.28, .30), (.29, .42)], ["bark", "bark", "bark"], "b", 9, caps=(False, False))
    s.placed((0, .42, 0), turn(X, 4))
    s.lathe([(.29, 0), (.27, .015)], "plank", "b", 9, caps=(False, True))
    s.placed()
    for i in range(4):
        a = math.radians(i * 90 + 25)
        s.tube([(v(math.sin(a) * .22, .10, math.cos(a) * .22), (.10, .09), "b"), (v(math.sin(a) * .55, .015, math.cos(a) * .55), (.03, .02), "b")], "bark", 5)
    d.placed((0, .435, 0), turn(X, 4))
    for r in (.06, .13, .20):
        d.lathe([(r, -.01), (r + .018, .004), (r + .036, -.01)], "wood", "b", 18, caps=(False, False))
    d.placed()
    s.ball((-.20, .22, .20), (.14, .16, .10), "moss", "b", 7, 4)


def arrow(team):
    """Flies along +Z, its middle at the origin."""
    def build(s, d, g):
        s.placed((0, 0, 0), turn(X, 90))
        s.lathe([(.020, -.62), (.020, .42)], "shaft", "b", 5)
        for spin in (0, 60, 120):
            s.plate([(-.105, -.66), (.105, -.66), (.10, -.42), (0, -.32), (-.10, -.42)], .012, f"{team}.trim", "b", turn(Y, spin))
        s.placed()
        g.placed((0, 0, 0), turn(X, 90))
        g.lathe([(0, .30), (.085, .42), (0, .84)], "glow", "b", 5)
        g.placed()
    return build


def bolt(team):
    def build(s, d, g):
        s.placed((0, 0, 0), turn(X, 90))
        s.lathe([(.026, -.26), (.026, .16)], "shaft", "b", 4)
        s.plate([(-.07, -.28), (.07, -.28), (.05, -.10), (-.05, -.10)], .012, f"{team}.trim", "b")
        s.placed()
        g.placed((0, 0, 0), turn(X, 90))
        g.lathe([(0, .10), (.055, .18), (0, .42)], "glow", "b", 4)
        g.placed()
    return build


def shot(team):
    """What a tower throws: a drop of the sea, or a coal."""
    def build(s, d, g):
        if team == "tide":
            g.placed((0, 0, 0), turn(X, 90))
            g.lathe([(0, .28), (.17, .16), (.23, 0), (.18, -.16), (.08, -.42), (0, -.72)], "glow", "b", 8)
            g.placed()
            for i in range(3):
                a = i * 120
                s.placed((0, 0, 0), turn(Z, a))
                s.tube([(v(.20, 0, .10), .06, "b"), (v(.27, 0, -.12), .05, "b"), (v(.20, 0, -.42), .006, "b")], ["tide", "tide.trim"], 5)
            s.placed()
        else:
            s.ball((0, 0, .02), (.19, .20, .21), "lava", "b", 6, 4)
            g.ball((0, 0, -.02), (.165, .165, .235), "glow", "b", 6, 4)
            for i in range(5):
                g.placed((0, 0, 0), turn(Z, i * 72))
                g.tube([(v(.13, 0, -.02), .085, "b"), (v(.13, 0, -.28), .05, "b"), (v(.06, 0, -.66 + .08 * (i % 2)), .005, "b")], "glow", 4)
            g.placed()
    return build


def shard(team):
    """What Rupture drives up: a sheaf of ice or of glowing rock, leaning towards +Z."""
    def build(s, d, g):
        for i, (x, z, h, w, lean) in enumerate(((0, 0, 1.45, .26, 16), (.26, -.10, .95, .19, 30), (-.27, -.06, 1.05, .20, 6), (.05, .26, .70, .16, 38), (-.10, -.28, .62, .15, -8))):
            s.placed((x, -.1, z), turn(Y, i * 41) @ turn(X, lean * .8))
            s.lathe([(w * .85, 0), (w, h * .30), (w * .62, h * .78), (0, h)], ["ice", "steel" if team == "tide" else "lava", "ice"] if team == "tide" else ["lava", "basalt", "ember"], "b", 5, soft=False)
        s.placed()
        for i in range(4):
            a = i * 90 + 20
            g.placed((math.sin(math.radians(a)) * .30, 0, math.cos(math.radians(a)) * .30), turn(Y, a) @ turn(X, 34))
            g.lathe([(.075, -.05), (.055, .22), (0, .46)], "glow", "b", 4)
        g.placed()
    return build


def star(s, d, g):
    """Falls along -Y in Starfall: a point of light with short rays."""
    g.lathe([(0, -.55), (.20, -.08), (.13, .10), (0, .30)], "glow", "b", 6)
    for i in range(3):
        g.placed((0, -.06, 0), turn(Y, i * 60) @ turn(Z, 90))
        g.lathe([(0, -.42), (.075, 0), (0, .42)], "glow", "b", 4)
    g.placed()


PROPS = {
    "bridge": (bridge, None), "lantern.tide": (lantern("tide"), "tide"), "lantern.ember": (lantern("ember"), "ember"), "banner.tide": (banner("tide"), None), "banner.ember": (banner("ember"), None),
    "ruin.column": (column(False), None), "ruin.broken": (column(True), None), "ruin.arch": (arch, None), "ruin.wall": (wall, None), "crates": (crates, None), "fence": (fence, None), "mushrooms": (mushrooms, None),
    "reeds": (reeds, None), "lilies": (lilies, None), "stump": (stump, None),
    "arrow.tide": (arrow("tide"), "tide"), "arrow.ember": (arrow("ember"), "ember"), "bolt.tide": (bolt("tide"), "tide"), "bolt.ember": (bolt("ember"), "ember"), "shot.tide": (shot("tide"), "tide"), "shot.ember": (shot("ember"), "ember"),
    "shard.tide": (shard("tide"), "tide"), "shard.ember": (shard("ember"), "ember"), "star": (star, "star"),
}
GLOW = {"tide": 0x4fe9ff, "ember": 0xff7a1f, "star": 0xfff0b0}
# How many times as much of the atlas as its size asks for: small things seen close, large ones seen from afar.
TEXELS = {"bridge": .55, "ruin.arch": .7, "arrow": .7, "bolt": .7, "shot": .8, "reeds": .5, "fence": .7}


def props():
    S["use_paints"](PROP_PAINTS, height=.5, foot=.84, crease=.30)
    lows, details, glows = [], [], []
    shine = {team: S["glowing"](f"glow-{team}", GLOW[team]) for team in GLOW}
    for index, (name, (build, team)) in enumerate(PROPS.items()):
        s, d, g = Shape(), Shape(), Shape()
        build(s, d, g)
        for shape, bag, label in ((s, lows, name), (d, details, f"detail.{name}")):
            if not shape.F:
                continue
            obj = shape.object(label)
            obj.data.set_sharp_from_angle(angle=math.radians(40))
            # Apart, so that no piece lies in another's shade while it is baked.
            obj.location = (index * 9.0, 0, 0)
            bag.append(obj)
        if g.F:
            obj = g.object(f"{name}.glow", None, {"glow": shine[team]})
            obj.data.set_sharp_from_angle(angle=math.radians(40))
            obj.location = (index * 9.0, 0, 0)
            glows.append(obj)

    def grow(objects):
        for obj in objects:
            k = next((f for start, f in TEXELS.items() if obj.name.startswith(start)), 1.0)
            if k != 1.0:
                uv = obj.data.uv_layers.active.data
                for loop in uv:
                    loop.uv = loop.uv * k
    S["paint_bake"](lows, details, "tidefall-props", 1024, 512, extrusion=.03, grow=grow)
    for obj in lows + glows:
        obj.location = (0, 0, 0)
    return lows + glows


# ---------------------------------------------------------------- nature

def shrunk(image, size):
    if max(image.size) > size:
        k = size / max(image.size)
        image.scale(round(image.size[0] * k), round(image.size[1] * k))
    image.pack()


def nature(inputs):
    folder = tempfile.mkdtemp(prefix="tidefall-nature-")
    for name in NATURE_INPUTS:
        shutil.copyfile(inputs[name], os.path.join(folder, name))
    objects = []
    for piece, (file, leaves, wood) in NATURE.items():
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=os.path.join(folder, f"{file}.gltf"), merge_vertices=False)
        new = [o for o in bpy.data.objects if o not in before]
        obj = next(o for o in new if o.type == "MESH")
        S["select"]([obj], obj)
        obj.parent = None
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        for other in new:
            if other is not obj:
                bpy.data.objects.remove(other)
        obj.name = piece
        while len(obj.data.color_attributes):
            obj.data.color_attributes.remove(obj.data.color_attributes[0])
        rng = np.random.RandomState(4)
        leaf = [i for i, m in enumerate(obj.data.materials) if m.name.startswith(("Leaves", "Flowers"))]
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        if leaf and leaves < 1:
            # Whole cards go, and the ones that stay grow to close the crown.
            seen, drop = set(), []
            for face in bm.faces:
                if face.index in seen or face.material_index not in leaf:
                    continue
                island, todo = [], [face]
                seen.add(face.index)
                while todo:
                    f = todo.pop()
                    island.append(f)
                    for edge in f.edges:
                        for g in edge.link_faces:
                            if g.index not in seen and g.material_index == face.material_index:
                                seen.add(g.index)
                                todo.append(g)
                if rng.rand() > leaves:
                    drop += island
                else:
                    verts = {vert for f in island for vert in f.verts}
                    middle = sum((vert.co for vert in verts), next(iter(verts)).co * 0) / len(verts)
                    for vert in verts:
                        vert.co = middle + (vert.co - middle) * (leaves ** -.42)
            bmesh.ops.delete(bm, geom=drop, context="FACES")
        bm.to_mesh(obj.data)
        bm.free()
        if wood < 1:
            group = obj.vertex_groups.new(name="wood")
            solid = {i for p in obj.data.polygons if p.material_index not in leaf for i in p.vertices}
            group.add(list(solid), 1.0, "REPLACE")
            mod = obj.modifiers.new("thin", "DECIMATE")
            mod.vertex_group = "wood"
            count = len(obj.data.polygons)
            share = sum(p.material_index not in leaf for p in obj.data.polygons) / count
            mod.ratio = 1 - share * (1 - wood)
            S["select"]([obj], obj)
            bpy.ops.object.modifier_apply(modifier="thin")
            obj.vertex_groups.clear()
        objects.append(obj)
    limits = {"Leaves": 512, "Leaf": 512, "Bark": 256, "Flowers": 256, "Rocks": 512}
    names = {"Bark_NormalTree": "bark", "Leaves_NormalTree": "leaves", "Leaves_Pine": "needles", "Flowers": "flowers", "Rocks": "rock"}
    # Every file brought its own copy of the shared materials.
    first = {}
    for obj in objects:
        for slot in obj.material_slots:
            base = slot.material.name.split(".")[0]
            slot.material = first.setdefault(base, slot.material)
    for base, mat in first.items():
        mat.name = f"tidefall-{names[base]}"
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE":
                shrunk(node.image, next(size for start, size in limits.items() if node.image.name.startswith(start)))
    shutil.rmtree(folder)
    return objects


# ---------------------------------------------------------------- ground

TILE = 512


def periodic(n, cells, seed):
    grid = np.random.RandomState(seed).rand(cells, cells)
    t = np.arange(n) * cells / n
    i, f = np.floor(t).astype(int), t - np.floor(t)
    f = f * f * (3 - 2 * f)
    a, b = i % cells, (i + 1) % cells
    top = grid[np.ix_(a, a)] * (1 - f) + grid[np.ix_(a, b)] * f
    low = grid[np.ix_(b, a)] * (1 - f) + grid[np.ix_(b, b)] * f
    return top * (1 - f)[:, None] + low * f[:, None]


def clouds(n, base, octaves, seed):
    total, weight = np.zeros((n, n)), 0
    for o in range(octaves):
        total += periodic(n, base * 2 ** o, seed + o) * .5 ** o
        weight += .5 ** o
    return total / weight


def cells(n, count, seed, jitter=.8):
    """Of every texel: which stone it is in, the way to its middle and how far the nearest seam is, wrapping round."""
    rng = np.random.RandomState(seed)
    k = count
    centres = np.stack([(np.repeat(np.arange(k), k) + .5 + (rng.rand(k * k) - .5) * jitter) / k, (np.tile(np.arange(k), k) + .5 + (rng.rand(k * k) - .5) * jitter) / k], 1)
    t = (np.arange(n) + .5) / n
    py, px = np.meshgrid(t, t, indexing="ij")
    best, second = np.full((n, n), 9.0), np.full((n, n), 9.0)
    which, off = np.zeros((n, n), int), np.zeros((n, n, 2))
    for i, (cy, cx) in enumerate(centres):
        dy, dx = (py - cy + .5) % 1 - .5, (px - cx + .5) % 1 - .5
        d = np.hypot(dy, dx)
        closer = d < best
        second = np.where(closer, best, np.minimum(second, d))
        which = np.where(closer, i, which)
        off[closer] = np.stack([dy, dx], -1)[closer]
        best = np.where(closer, d, best)
    return which, off, (second - best) * k, rng


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def colour(value):
    return np.array([((value >> s) & 255) / 255 for s in (16, 8, 0)])


def strokes(canvas, height, count, colours, long, wide, seed, lift=.5):
    """Tapered strokes of a brush, laid over one another and round the edges of the tile."""
    n, rng = canvas.shape[0], np.random.RandomState(seed)
    for _ in range(count):
        x, y = rng.rand(2) * n
        a = rng.normal(0, .55) - math.pi / 2
        l, w = long * (.6 + .8 * rng.rand()), wide * (.6 + .8 * rng.rand())
        c = colours[rng.randint(len(colours))] * (.92 + .16 * rng.rand())
        r = int(l) + 2
        ys, xs = np.mgrid[-r:r + 1, -r:r + 1]
        along = xs * math.cos(a) + ys * math.sin(a)
        across = -xs * math.sin(a) + ys * math.cos(a) + .0022 * along ** 2 * (1 if rng.rand() < .5 else -1)
        t = np.clip(along / l, 0, 1)
        width = w * (1 - t) ** .7
        cover = np.clip(width - np.abs(across) + .5, 0, 1) * (along >= 0) * (along <= l)
        iy, ix = (ys + int(y)) % n, (xs + int(x)) % n
        shade = (.74 + .40 * t)[..., None]
        canvas[iy, ix] = canvas[iy, ix] * (1 - cover[..., None]) + c * shade * cover[..., None]
        height[iy, ix] = np.maximum(height[iy, ix], cover * (.2 + lift * t))


def grass():
    n = TILE
    m = clouds(n, 4, 4, 21)[..., None]
    out = colour(0x4f8a34) * (1 - m) + colour(0x6fa840) * m
    h = np.zeros((n, n))
    strokes(out, h, 5200, [colour(c) for c in (0x5b9a39, 0x6cab42, 0x7fbb4c, 0x4f8d38, 0x8cc556)], 26, 2.7, 5)
    strokes(out, h, 90, [colour(c) for c in (0xb9d968, 0xa7d05c)], 22, 2.2, 6)
    return out, h, .55


def earth():
    n = TILE
    m, f = clouds(n, 3, 5, 31)[..., None], clouds(n, 12, 4, 37)
    out = colour(0xb48d5e) * (1 - m) + colour(0xd9b988) * m
    out = out * (.90 + .20 * f[..., None])
    h = f * .35
    which, off, seam, rng = cells(n, 17, 3)
    size = .10 + .30 * rng.rand(17 * 17)
    size[rng.rand(17 * 17) > .42] = 0
    d = np.hypot(off[..., 0], off[..., 1]) * 17
    inside = step(0, .10, size[which] - d) * (size[which] > 0)
    tone = np.array([colour(c) for c in (0xcfc3ab, 0xb9ac94, 0xe0d3b8)])[rng.randint(0, 3, 17 * 17)][which]
    light = 1.0 - (off[..., 0] + off[..., 1]) * 17 * .55
    out = out * (1 - inside[..., None]) + tone * light[..., None] * inside[..., None]
    ring = step(.10, 0, np.abs(d - size[which] - .05)) * (size[which] > 0) * (1 - inside)
    out *= (1 - .30 * ring)[..., None]
    h = h + inside * step(0, .3, size[which] - d + .1) * .7
    return out, h, 1.0


def paving():
    n, k = TILE, 6
    which, off, seam, rng = cells(n, k, 8, .72)
    wobble = clouds(n, 10, 4, 41) - .5
    stone = step(.05, .15, seam + wobble * .16)
    tone = np.array([colour(c) for c in (0xd8cbaf, 0xc6b99e, 0xe3d8be, 0xb9b3a6, 0xcfbd98)])[rng.randint(0, 5, k * k)][which]
    grain = clouds(n, 16, 4, 43)[..., None]
    light = 1.03 - (off[..., 0] + off[..., 1]) * k * .16
    worn = step(.40, .12, seam + wobble * .12) * stone
    out = tone * light[..., None] * (.88 + .24 * grain)
    out = out * (1 + .13 * worn[..., None])
    gap = colour(0x8a6f4c) * (.75 + .5 * clouds(n, 20, 3, 47)[..., None])
    grassy = step(.52, .66, clouds(n, 5, 3, 53))[..., None]
    gap = gap * (1 - grassy) + colour(0x7f9a4a) * grassy
    out = gap * (1 - stone[..., None]) + out * stone[..., None]
    return out, stone * (.85 + .15 * step(.05, .5, seam)) + grain[..., 0] * .08, 2.4


def bed():
    n, k = TILE, 9
    which, off, seam, rng = cells(n, k, 15, .9)
    stone = step(.06, .26, seam)
    tone = np.array([colour(c) for c in (0x9fb3a4, 0xb7bfa6, 0x86a09c, 0xc9c6a8, 0x7d9490)])[rng.randint(0, 5, k * k)][which]
    light = 1.02 - (off[..., 0] + off[..., 1]) * k * .30
    sand = colour(0xcdbb8c) * (.85 + .3 * clouds(n, 8, 4, 61)[..., None])
    out = sand * (1 - stone[..., None]) + tone * light[..., None] * (.9 + .2 * clouds(n, 20, 3, 67)[..., None]) * stone[..., None]
    return out, stone * step(.0, .9, seam), 1.5


def ground():
    objects = []
    for index, (name, paint) in enumerate((("grass", grass), ("earth", earth), ("paving", paving), ("bed", bed))):
        pixels, height, strength = paint()
        half = height.reshape(TILE // 2, 2, TILE // 2, 2).mean((1, 3))
        dx, dy = (np.roll(half, -1, 1) - np.roll(half, 1, 1)) * strength, (np.roll(half, -1, 0) - np.roll(half, 1, 0)) * strength
        bump = np.stack([-dx, dy, np.ones_like(half)], -1)
        bump = bump / np.linalg.norm(bump, axis=-1, keepdims=True) * .5 + .5
        images = []
        for label, data, srgb_ in (("colour", pixels, True), ("normal", bump, False)):
            size = data.shape[0]
            image = S["image_of"](f"ground.{name}.{label}", size, srgb_)
            rgba = np.concatenate([np.clip(data, 0, 1), np.ones((size, size, 1))], -1).astype(np.float32)
            image.pixels.foreach_set(rgba[::-1].ravel())
            image.file_format = "PNG"
            image.pack()
            images.append(image)
        mat = bpy.data.materials.new(f"tidefall-ground-{name}")
        mat.use_nodes = True
        tree = mat.node_tree
        shader = next(node for node in tree.nodes if node.type == "BSDF_PRINCIPLED")
        shader.inputs["Roughness"].default_value = .9
        pic, relief, bend = tree.nodes.new("ShaderNodeTexImage"), tree.nodes.new("ShaderNodeTexImage"), tree.nodes.new("ShaderNodeNormalMap")
        pic.image, relief.image = images
        tree.links.new(pic.outputs[0], shader.inputs["Base Color"])
        tree.links.new(relief.outputs[0], bend.inputs["Color"])
        tree.links.new(bend.outputs[0], shader.inputs["Normal"])
        mesh = bpy.data.meshes.new(f"ground.{name}")
        mesh.from_pydata([(-2, -2, 0), (2, -2, 0), (2, 2, 0), (-2, 2, 0)], [], [(0, 1, 2, 3)])
        uv = mesh.uv_layers.new()
        for loop, at in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))):
            loop.uv = at
        mesh.materials.append(mat)
        obj = bpy.data.objects.new(f"ground.{name}", mesh)
        bpy.context.scene.collection.objects.link(obj)
        objects.append(obj)
    return objects


# ---------------------------------------------------------------- effects

class Light:
    """Faces with a colour and an opacity at each corner's vertex, near white for the game to tint."""

    def __init__(self):
        self.P, self.C, self.F = [], [], []

    def vertex(self, p, alpha, white=1.0):
        self.P.append(np.asarray(p, float))
        self.C.append((white, white, white, alpha))
        return len(self.P) - 1

    def strip(self, rows):
        """``rows`` of equally many (point, alpha[, white]) corners."""
        ids = [[self.vertex(*corner) for corner in row] for row in rows]
        for a, b in zip(ids, ids[1:]):
            for i in range(len(a) - 1):
                self.F.append((a[i], a[i + 1], b[i + 1], b[i]))

    def object(self, name, material):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(to_blender(np.array(self.P)).tolist(), [], self.F)
        layer = mesh.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
        layer.data.foreach_set("color", np.array(self.C, float).ravel())
        mesh.color_attributes.active_color = layer
        mesh.materials.append(material)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        return obj


def around(t, r, y=0.0):
    return v(math.sin(t) * r, y, math.cos(t) * r)


def annulus(profile, n=48, span=math.tau, fade=None):
    """Rings of (radius, alpha, white, height) over an arc that begins at +Z; ``fade(share)`` thins it along the way."""
    out = Light()
    turns = [span * i / n for i in range(n + 1)]
    out.strip([[(around(t, r, y), a * (fade(i / n) if fade else 1), w) for i, t in enumerate(turns)] for r, a, w, y in profile])
    return out


def crack():
    """A star of cracks of radius 1, wide in the middle."""
    out, rng = Light(), np.random.RandomState(9)
    for k in range(11):
        t = math.tau * k / 11 + rng.normal(0, .10)
        long = .72 + .28 * rng.rand()
        points, r = [], .04
        while r < long:
            points.append(around(t, r))
            r += .16
            t += rng.normal(0, .13)
        points.append(around(t, long))
        rows = []
        for i, p in enumerate(points):
            s = i / (len(points) - 1)
            side = np.cross(Y, unit(points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]))
            w = .075 * (1 - s) ** .8 + .004
            rows.append([(p - side * w, 0, 1), (p - side * w * .35, 1 - .4 * s, 1), (p + side * w * .35, 1 - .4 * s, 1), (p + side * w, 0, 1)])
        out.strip(rows)
    return out


def dome():
    """A shield of six-sided panes, radius 1, bright along the seams and towards the ground."""
    out = Light()
    mesh = bmesh.new()
    bmesh.ops.create_icosphere(mesh, subdivisions=3, radius=1.0)
    for vert in mesh.verts:
        p = unit(v(vert.co.x, vert.co.z, -vert.co.y))
        ring = []
        for face in vert.link_faces:
            c = face.calc_center_median()
            ring.append(unit(v(c.x, c.z, -c.y)))
        side = unit(np.cross(p, X if abs(p[0]) < .9 else Z))
        up = np.cross(p, side)
        ring.sort(key=lambda q: math.atan2((q - p) @ up, (q - p) @ side))
        if p[1] < -.12:
            continue
        rim = .34 + .50 * max(0.0, 1 - max(p[1], 0) * 1.35) ** 1.5
        middle = out.vertex(p, rim * .16, 1)
        inner = [out.vertex(unit(p + (q - p) * .82), rim * .30, 1) for q in ring]
        outer = [out.vertex(unit(p + (q - p) * .97), rim, 1) for q in ring]
        n = len(ring)
        for i in range(n):
            j = (i + 1) % n
            out.F.append((middle, inner[i], inner[j]))
            out.F.append((inner[i], outer[i], outer[j], inner[j]))
    mesh.free()
    return out


def effects():
    material = bpy.data.materials.new("tidefall-light")
    material.use_nodes = True
    tree = material.node_tree
    shader = next(node for node in tree.nodes if node.type == "BSDF_PRINCIPLED")
    paint = tree.nodes.new("ShaderNodeVertexColor")
    paint.layer_name = "Color"
    tree.links.new(paint.outputs["Color"], shader.inputs["Base Color"])
    tree.links.new(paint.outputs["Alpha"], shader.inputs["Alpha"])
    material.surface_render_method = "BLENDED"
    full = 40
    made = {
        # A wave over the ground, radius 1: sharp outside, soft inwards.
        "wave": annulus(((.60, 0, 1, 0), (.84, .22, 1, 0), (.93, .95, 1, 0), (.965, .95, 1, 0), (1.0, 0, 1, 0)), 56),
        # The area a spell takes, radius 1: a faint floor and a clear edge.
        "area": annulus(((.02, .10, 1, 0), (.80, .16, 1, 0), (.92, .28, 1, 0), (.945, .95, 1, 0), (.975, .95, 1, 0), (1.0, 0, 1, 0)), 56),
        # Half a turn of a blade, radius 1, from its bright end back to nothing.
        "sweep": annulus(((.30, 0, 1, 0), (.62, .28, 1, 0), (.88, .80, 1, 0), (.96, 1, 1, 0), (1.0, 0, 1, 0)), full, math.radians(200), lambda s: (1 - s) ** 1.4),
        # Light that stands on the ground, radius 1 and 1 high.
        "column": annulus(((1.0, .85, 1, 0), (.98, .55, 1, .18), (.94, .20, 1, .55), (.90, 0, 1, 1)), full),
        "crack": crack(), "dome": dome(),
    }
    # A tail behind what flies along +Z: 1 long, from its head back, two blades across each other.
    tail = Light()
    for side in (X, Y):
        tail.strip([[(side * w * k + Z * -z, a * (k == 0 or .0), 1) for k in (-1, 0, 1)] for z, w, a in ((0, .5, .95), (.15, .46, .85), (.5, .28, .45), (1, .03, 0))])
    made["tail"] = tail
    # The way of Pierce: 1 long along +Z and 1 to each side.
    lane = Light()
    across = ((-1.0, 0), (-.96, .95), (-.90, .95), (-.85, .26), (0, .12), (.85, .26), (.90, .95), (.96, .95), (1.0, 0))
    lane.strip([[(v(x, 0, z), a * k, 1) for x, a in across] for z, k in ((0, .25), (.08, .7), (.9, 1), (1, 1))])
    made["lane"] = lane
    # A blow against something: rays from a middle.
    burst, rng = Light(), np.random.RandomState(2)
    for i in range(12):
        a = unit(rng.normal(0, 1, 3) + (0, .3, 0))
        side = unit(np.cross(a, rng.normal(0, 1, 3)))
        long = .65 + .35 * rng.rand()
        burst.strip([[(a * r + side * w * k, alpha * (k == 0 or .35), 1) for k in (-1, 0, 1)] for r, w, alpha in ((.05, .05, 1), (long * .5, .085, .9), (long, .004, 0))])
    made["burst"] = burst
    objects = [shape.object(name, material) for name, shape in made.items()]
    # Sprites for the game's particles.
    t = (np.arange(64) + .5) / 32 - 1
    yy, xx = np.meshgrid(t, t, indexing="ij")
    r = np.hypot(xx, yy)
    noise = clouds(64, 4, 3, 71)
    soft = np.clip(1 - r, 0, 1) ** 2.2
    puff = step(1.0, .35, r + (noise - .5) * .9) * .9
    flake = step(.10, 0, np.abs(xx) * 1.0 + np.abs(yy) * .42 - .34)
    for name, alpha, shade in (("light", soft + step(.35, .05, r) * .5, np.ones_like(r)), ("puff", puff, .82 + .18 * step(.8, -.6, yy + xx * .5) * (.7 + .6 * noise)), ("flake", flake, .8 + .2 * (xx > 0))):
        image = bpy.data.images.new(f"sprite.{name}", 64, 64, alpha=True)
        image.colorspace_settings.name = "sRGB"
        image.alpha_mode = "CHANNEL_PACKED"
        rgba = np.stack([shade, shade, shade, np.clip(alpha, 0, 1)], -1).astype(np.float32)
        image.pixels.foreach_set(rgba[::-1].ravel())
        image.file_format = "PNG"
        image.pack()
        mat = bpy.data.materials.new(f"tidefall-sprite-{name}")
        mat.use_nodes = True
        tree = mat.node_tree
        shader = next(node for node in tree.nodes if node.type == "BSDF_PRINCIPLED")
        pic = tree.nodes.new("ShaderNodeTexImage")
        pic.image = image
        tree.links.new(pic.outputs["Color"], shader.inputs["Base Color"])
        tree.links.new(pic.outputs["Alpha"], shader.inputs["Alpha"])
        mat.surface_render_method = "BLENDED"
        mesh = bpy.data.meshes.new(f"sprite.{name}")
        mesh.from_pydata([(-.5, 0, -.5), (.5, 0, -.5), (.5, 0, .5), (-.5, 0, .5)], [], [(0, 1, 2, 3)])
        uv = mesh.uv_layers.new()
        for loop, at in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))):
            loop.uv = at
        mesh.materials.append(mat)
        obj = bpy.data.objects.new(f"sprite.{name}", mesh)
        bpy.context.scene.collection.objects.link(obj)
        objects.append(obj)
    return objects


# ---------------------------------------------------------------- the recipe

def validate(arguments, inputs):
    if set(arguments) != {"schemaVersion", "part"} or arguments["schemaVersion"] != 1 or arguments["part"] not in PARTS:
        raise ValueError(f"tidefall-scenery arguments must be {{schemaVersion: 1, part: {PARTS}}}")
    wanted = {"shapes", *(NATURE_INPUTS if arguments["part"] == "nature" else ())}
    if set(inputs) != wanted:
        raise ValueError(f"tidefall-scenery {arguments['part']} takes the inputs {sorted(wanted)}")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use(inputs.load_source("shapes"))
    S["fresh"]()
    part = arguments["part"]
    objects = {"props": props, "ground": ground, "effects": effects, "nature": lambda: nature(inputs)}[part]()
    S["select"](objects, objects[0])
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True, export_normals=True, export_tangents=part != "effects",
        export_vertex_color="ACTIVE" if part == "effects" else "NONE", export_all_vertex_colors=False, export_image_format="AUTO", export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False)
    pieces = [{"name": obj.name, "triangles": S["triangles"](obj)} for obj in objects]
    return {"recipe": RECIPE, "unit": "meter", "axes": "right-handed-y-up", "part": part, "pieces": pieces, "triangleCount": sum(p["triangles"] for p in pieces)}
