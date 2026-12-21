"""Village yard props (docs/village-garden.md#yard-props, asset-tooling#1187): what a worldgen settlement puts in its
yards and gardens by rule (worldgen docs/settlements.md): a woodpile and a chopping block against a house's back wall,
a handcart in a corner, a trough by a gate, a water butt by the house, barrels.

Pieces (``PIECES``), all oak from the garden's timber atlas:

- ``woodpile``: split logs stacked in a rick between two stakes, end grain out; it runs along +X and stretches, so a
  rule can fit it to a stretch of wall;
- ``chopping-block``: a sawn round of oak, an axe struck into its top;
- ``barrel``: a coopered barrel, its staves bulged, under four iron hoops;
- ``water-butt``: a taller open butt under three hoops, the water a little below its rim;
- ``trough``: a log hollowed into a trough on two sleepers, water in it;
- ``handcart``: a two-wheeled handcart, the bed boarded with low sides, the shafts resting on the ground;
- ``haystack``: a settled beehive stack of combed hay round its stack pole, greyed on top, damp at the foot (the
  straw cell of the timber atlas).

Frame: metres, glTF axes (+Y up), right-handed; the origin on the ground under the piece's centre (the woodpile's at
its pivot end, the run along +X, its back against a wall at -Z); the front faces +Z. Feet run ``SINK`` below the
ground so a piece on uneven ground stays seated.

``level`` is ``0``, ``1``, ``2`` (the coarse level that ends a LOD chain) or ``"source"``, as in village_garden.py,
whose atlases, swept members and sections this recipe builds with: it declares ``garden`` (village_garden.py) as an
input, its materials are the garden's (``village-garden-timber``), and its tint is the garden's ground tint.

Declared inputs: ``common``, ``garden``, ``wood``, ``stone``, ``stoneHeight`` (the garden's). Every variation is a
SHA-256 of fixed keys; nothing is random.
"""
import math

import bpy
import numpy as np

RECIPE = "village-yard-v1"
LEVELS = (0, 1, 2)
INPUTS = {"common", "garden", "wood", "stone", "stoneHeight"}
SINK = 0.04

COARSE_TOP = 11   # the coarse woodpile's ragged top: this many steps along the rick
WOODPILE = {"length": 1.6, "stretch": (0.75, 1.5), "depth": 0.42, "height": 1.05, "log": 0.13, "stake": 0.07}
BLOCK = {"radius": 0.24, "height": 0.48}
BARREL = {"radius": 0.27, "bulge": 0.045, "height": 0.82, "hoops": (0.08, 0.27, 0.73, 0.92), "staves": 14}
BUTT = {"radius": 0.34, "bulge": 0.03, "height": 1.0, "hoops": (0.1, 0.5, 0.9), "staves": 16, "water": 0.88}
TROUGH = {"length": 1.9, "width": 0.56, "height": 0.46, "wall": 0.07, "water": 0.36}
CART = {"bed": (1.15, 0.78), "bedY": 0.62, "side": 0.22, "wheel": 0.42, "track": 0.98, "shafts": 1.05, "spokes": 8}
# The haystack's outline (radius as a share of ``radius`` at a share of ``height``), bottom to top: a settled beehive.
HAYSTACK = {"radius": 1.05, "height": 2.25, "pole": 0.45,
            "outline": ((0.0, 0.9), (0.07, 1.0), (0.3, 1.0), (0.5, 0.92), (0.68, 0.75), (0.82, 0.52), (0.93, 0.27), (1.0, 0.05))}
# Faces round and up the stack by level; the source's grid is the game level's times ten, so both lay the straw cell
# over the same tiles (one tile a game face).
HAY_GRID = {"source": (140, 80), 0: (14, 8), 1: (10, 6), 2: (8, 3)}
TRIANGLE_BUDGET = {"woodpile": 1800, "chopping-block": 400, "barrel": 900, "water-butt": 1000, "trough": 500, "handcart": 1600,
                   "haystack": 600}
# Segments round a lathe by level.
ROUND = {"source": 32, 0: 14, 1: 10, 2: 6}

G = {}  # the garden recipe's module namespace (inputs.load_source("garden")); see setup
C = {}


def setup(garden, common):
    global G
    G = garden
    G["use_inputs"](common)
    C.clear()
    C.update(G["C"])


def rnd(*keys):
    return C["rnd"]("village-yard", *keys)


def between(lo, hi, *keys):
    return lo + (hi - lo) * rnd(*keys)


def v3(x, y, z):
    return np.array((x, y, z), dtype=float)


def level_of(p):
    return "source" if p.source else p.level


def oak(key):
    return G["oak"](key)


def timber(p, centres, sect, key, hint, top, caps=("end", "end"), flat=False, wobble=0.0, cell=None):
    p.mat = 0
    G["member"](p, [np.array(c, dtype=float) for c in centres], sect, cell or oak(key), key, hint=hint, caps=caps, top=top, flat=flat, wobble=wobble)


def sawn(w, d, key, p):
    return G["section"]("sawn", w, d, key, p.source)


def tint(y, top, key):
    return G["ground_tint"](y, top, key)


# ---------------------------------------------------------------- lathes (barrels, the block, wheels' hubs)

def lathe(p, profile, key, *, cell_of, segments=None, outward=1.0, v_scale=1.0, top=None, close_top=None, close_bottom=None):
    """A surface of revolution about +Y through the origin: ``profile`` is [(radius, y)], bottom to top. Each segment is
    one stave: ``cell_of(i)`` its atlas cell, u across it, v up the grain. ``outward`` -1 turns faces inward (a
    butt's inside). ``close_top``/``close_bottom`` name the cell of a disc closing that end (end grain, water)."""
    p.mat = 0
    n = segments or ROUND[level_of(p)]
    top = top if top is not None else profile[-1][1]
    along = G["TIMBER_METRES"]["oak-a"][1]
    rings = []
    for r, y in profile:
        rings.append([p.vertex(v3(r * math.cos(math.tau * i / n), y, r * math.sin(math.tau * i / n))) for i in range(n)])
    for j in range(len(profile) - 1):
        (r0, y0), (r1, y1) = profile[j], profile[j + 1]
        for i in range(n):
            ii = (i + 1) % n
            cell = cell_of(i)
            mid = math.tau * (i + 0.5) / n
            normal = v3(math.cos(mid), (r0 - r1) / max(1e-6, y1 - y0) * 0.5, math.sin(mid)) * outward
            corners = [(j, i), (j, ii), (j + 1, ii), (j + 1, i)]
            ys = [profile[a][1] for a, _ in corners]
            us = [0.05, 0.95, 0.95, 0.05]
            uvs = [G["timber_uv"](cell, us[k], (ys[k] * v_scale) / along + rnd(key, "v", i)) for k in range(4)]
            p.face([rings[a][b] for a, b in corners], uvs, [tint(y, top, (key, i)) for y in ys], True, normal)
    for end, cell in ((len(profile) - 1, close_top), (0, close_bottom)):
        if cell is None:
            continue
        r, y = profile[end]
        if cell == "end":
            uvs = [G["timber_uv"]("end", 0.5 + 0.48 * math.cos(math.tau * i / n), 0.5 + 0.48 * math.sin(math.tau * i / n)) for i in range(n)]
        else:
            uvs = [G["timber_uv"](cell, 0.5 + 0.4 * math.cos(math.tau * i / n), 0.5 + 0.4 * math.sin(math.tau * i / n)) for i in range(n)]
        up = 1.0 if end else -1.0
        p.face(list(rings[end]), uvs, [tint(y, top, (key, "cap"))] * n, False, v3(0, up, 0))


def staves(i, key):
    return oak((key, "stave", i))


def hoops(p, radius_at, ys, key, width=0.035, proud=0.008):
    """Iron hoops: bands standing ``proud`` of the staves at heights ``ys`` (none on the coarse level)."""
    if level_of(p) == 2:
        return
    for k, y in enumerate(ys):
        profile = [(radius_at(y - width / 2) + proud, y - width / 2), (radius_at(y + width / 2) + proud, y + width / 2)]
        lathe(p, profile, (key, "hoop", k), cell_of=lambda i: "iron")


def bulged(radius, bulge, height):
    """A cask's profile: the radius swells by ``bulge`` at mid height (a parabola), and its sample heights."""
    def at(y):
        t = y / height * 2 - 1
        return radius + bulge * (1 - t * t)
    count = {"source": 16, 0: 6, 1: 4, 2: 2}
    return at, count


def cask(p, spec, key, open_top=False):
    level = level_of(p)
    at, count = bulged(spec["radius"], spec["bulge"], spec["height"])
    n = count[level]
    ys = [-SINK + (spec["height"] + SINK) * j / n for j in range(n + 1)]
    profile = [(at(max(y, 0.0)), y) for y in ys]
    lathe(p, profile, key, cell_of=lambda i: staves(i, key), segments=spec["staves"] if level != 2 else 6,
          close_top=None if open_top else "end", top=spec["height"])
    hoops(p, at, [h * spec["height"] for h in spec["hoops"]], key)
    if open_top:
        # The inside of the staves down to the water, and the water.
        rim, water = spec["height"], spec["water"] * spec["height"]
        inner = [(at(water) - 0.025, water), (at(rim) - 0.025, rim)]
        lathe(p, inner, (key, "inside"), cell_of=lambda i: staves(i, key), segments=spec["staves"] if level != 2 else 6, outward=-1.0,
              close_bottom=None, top=rim)
        # The rim: the staves' end grain between outside and inside.
        lathe(p, [(at(rim) - 0.025, rim), (at(rim), rim + 0.0001)], (key, "rim"), cell_of=lambda i: "end", segments=spec["staves"] if level != 2 else 6)
        water_disc(p, at(water) - 0.025, water, (key, "water"), spec["staves"] if level != 2 else 6)


def water_disc(p, radius, y, key, n):
    """Still water: a dark disc (the atlas's iron cell, darkened by its tint), facing up."""
    p.mat = 0
    ids = [p.vertex(v3(radius * math.cos(math.tau * i / n), y, radius * math.sin(math.tau * i / n))) for i in range(n)]
    uvs = [G["timber_uv"]("iron", 0.5 + 0.3 * math.cos(math.tau * i / n), 0.5 + 0.3 * math.sin(math.tau * i / n)) for i in range(n)]
    p.face(ids, uvs, [(0.35, 0.42, 0.45)] * n, False, v3(0, 1, 0))


def box(p, lo, hi, cell, key, shade=(1.0, 1.0, 1.0), bottom=False):
    """An axis-aligned box from ``lo`` to ``hi`` in one timber cell, each face mapped over the whole cell."""
    p.mat = 0
    (x0, y0, z0), (x1, y1, z1) = lo, hi
    faces = [((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1), (0, 0, 1)), ((x1, y0, z0), (x0, y0, z0), (x0, y1, z0), (x1, y1, z0), (0, 0, -1)),
             ((x0, y1, z0), (x0, y1, z1), (x1, y1, z1), (x1, y1, z0), (0, 1, 0)), ((x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0), (-1, 0, 0)),
             ((x1, y0, z1), (x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (1, 0, 0))]
    if bottom:
        faces.append(((x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1), (0, -1, 0)))
    for *corners, normal in faces:
        ids = [p.vertex(v3(*c)) for c in corners]
        uvs = [G["timber_uv"](cell, *uv) for uv in ((0.1, 0.05), (0.9, 0.05), (0.9, 0.95), (0.1, 0.95))]
        p.face(ids, uvs, [tuple(a * b for a, b in zip(tint(c[1], hi[1], key), shade)) for c in corners], False, v3(*normal))


def disc(p, centre, radius, n, key, top):
    """A wheel seen whole: an n-gon both ways round in the plane z, in end grain (the coarse level's wheel)."""
    p.mat = 0
    pts = [centre + v3(radius * math.cos(math.tau * i / n), radius * math.sin(math.tau * i / n), 0) for i in range(n)]
    uvs = [G["timber_uv"]("end", 0.5 + 0.45 * math.cos(math.tau * i / n), 0.5 + 0.45 * math.sin(math.tau * i / n)) for i in range(n)]
    tints = [tint(float(q[1]), top, key) for q in pts]
    for normal in ((0, 0, 1), (0, 0, -1)):
        ids = [p.vertex(q) for q in pts]
        p.face(ids, uvs, tints, False, v3(*normal))


# ---------------------------------------------------------------- pieces

def woodpile(p, length, key):
    """A rick of split logs between two stakes: rows of logs laid across the depth (end grain to the front and back),
    each row's logs a little uneven in size, lean and length, the top row ragged."""
    spec = WOODPILE
    level = level_of(p)
    depth, height, log = spec["depth"], spec["height"], spec["log"]
    stake = spec["stake"]
    for k, x in enumerate((stake / 2, length - stake / 2)):
        kk = (key, "stake", k)
        timber(p, [v3(x, -0.25, 0), v3(x, height + 0.08, 0)], G["section"]("round", stake, stake, kk, p.source), kk, (0, 0, 1), height + 0.08,
               caps=("end", "point"), cell="hazel")
    if level == 2:
        # The coarse level: the rick as one block under a ragged top (the top row's logs, some missing), its front and
        # back in end grain, its top in oak.
        x0, x1, z = stake, length - stake, depth / 2
        steps = COARSE_TOP
        xs = [x0 + (x1 - x0) * i / steps for i in range(steps + 1)]
        ys = [height - log * between(0.15, 0.9, key, "top", i) for i in range(steps + 1)]
        p.mat = 0
        cell = "end"
        def uv(x, y):
            return G["timber_uv"](cell, (x - x0) / (x1 - x0), y / height)
        for sign in (1, -1):
            ring = [(x0, 0.0)] + [(x1, 0.0)] + list(zip(xs, ys))[::-1]
            ids = [p.vertex(v3(x, y, sign * z)) for x, y in ring]
            p.face(ids, [uv(x, y) for x, y in ring], [tint(y, height, (key, "block")) for _, y in ring], False, v3(0, 0, sign))
        for i in range(steps):
            corners = [(xs[i], ys[i], -z), (xs[i], ys[i], z), (xs[i + 1], ys[i + 1], z), (xs[i + 1], ys[i + 1], -z)]
            ids = [p.vertex(v3(*c)) for c in corners]
            uvs = [G["timber_uv"]("oak-a", 0.1 + 0.8 * (c[2] + z) / (2 * z), (c[0] - x0) / 2) for c in corners]
            p.face(ids, uvs, [tint(c[1], height, (key, "block")) for c in corners], False, v3(0, 1, 0))
        for x, y in ((x0, ys[0]), (x1, ys[-1])):
            corners = [(x, 0.0, -z), (x, 0.0, z), (x, y, z), (x, y, -z)]
            ids = [p.vertex(v3(*c)) for c in corners]
            p.face(ids, [G["timber_uv"]("end", *q) for q in ((0, 0), (1, 0), (1, 1), (0, 1))], [tint(c[1], height, (key, "block")) for c in corners], False,
                   v3(-1 if x == x0 else 1, 0, 0))
        return
    # A dark core inside the rick: the gaps between the logs show split wood in shadow, never daylight, so every
    # level keeps the rick's solid outline.
    x0, x1, y1, z = stake, length - stake, height - log * 0.7, depth / 2 - 0.06
    box(p, (x0, 0.0, -z), (x1, y1, z), "end", (key, "core"), (0.45, 0.42, 0.4))
    span = length - 2 * stake
    columns = max(2, int(round(span / log)))
    rows = max(2, int(round(height / (log * 0.85))))
    pitch = span / columns
    for j in range(rows):
        y = log * 0.45 + j * (height - log * 0.9) / (rows - 1)
        shift = 0.5 * pitch * (j % 2)
        count = columns - (j % 2)
        if j == rows - 1:
            count = max(1, count - int(rnd(key, "top") * 3))
        for i in range(count):
            kk = (key, "log", j, i)
            x = stake + shift + pitch * (i + 0.5) + between(-0.012, 0.012, kk, "x")
            size = log * between(0.85, 1.12, kk, "s")
            za, zb = -depth / 2 + between(-0.03, 0.03, kk, "a"), depth / 2 + between(-0.04, 0.03, kk, "b")
            sect = G["section"]("arris" if rnd(kk, "k") < 0.85 else "riven", size, size * 0.8, kk, p.source)
            timber(p, [v3(x, y, za), v3(x, y + between(-0.01, 0.01, kk, "y"), zb)], sect, kk, (0, 1, 0), height)


def chopping_block(p, key):
    """A sawn round of oak on its end, its top end grain hacked, an axe struck into it."""
    level = level_of(p)
    r, h = BLOCK["radius"], BLOCK["height"]
    profile = [(r * 1.02, -SINK), (r, h * 0.5), (r * 0.98, h)] if level != 2 else [(r, -SINK), (r, h)]
    lathe(p, profile, key, cell_of=lambda i: oak((key, "bark", i // 3)), close_top="end", top=h, v_scale=4.0)
    if level == 2:
        return
    # The axe: an ash haft rising from the head, struck into the top at an angle; a wrought head.
    lean = 0.75
    head = v3(0.04, h + 0.02, 0.02)
    tip = head + v3(math.cos(lean) * 0.62, math.sin(lean) * 0.62, 0.05)
    timber(p, [head, (head + tip) / 2, tip] if level == "source" else [head, tip], sawn(0.032, 0.024, (key, "haft"), p), (key, "haft"), (0, 0, 1), h + 0.5)
    timber(p, [head + v3(-0.09, -0.06, 0), head + v3(0.06, 0.04, 0)], sawn(0.05, 0.022, (key, "head"), p), (key, "head"), (0, 0, 1), h,
           cell="iron")


def trough(p, key):
    """A log hollowed into a trough: squared outside, a rounded hollow with water in it, on two sleepers."""
    level = level_of(p)
    L, W, H, wall = TROUGH["length"], TROUGH["width"], TROUGH["height"], TROUGH["wall"]
    base = 0.09
    p.mat = 0
    cell = oak((key, "body"))
    along = G["TIMBER_METRES"][cell][1]
    def quad(points, normal, us=(0.05, 0.95), grain="x", c=None):
        c = c or cell
        ids = [p.vertex(q) for q in points]
        def v(q):
            return (q[0] if grain == "x" else q[1]) / along
        uvs = [G["timber_uv"](c, us[0], v(points[0])), G["timber_uv"](c, us[1], v(points[1])),
               G["timber_uv"](c, us[1], v(points[2])), G["timber_uv"](c, us[0], v(points[3]))]
        p.face(ids, uvs, [tint(q[1], H, key) for q in points], False, v3(*normal))
    x0, x1, z0, z1, y0, y1 = -L / 2, L / 2, -W / 2, W / 2, base, base + H
    # Outside: front, back, bottom; the ends in end grain.
    quad([v3(x0, y0, z1), v3(x1, y0, z1), v3(x1, y1, z1), v3(x0, y1, z1)], (0, 0, 1))
    quad([v3(x1, y0, z0), v3(x0, y0, z0), v3(x0, y1, z0), v3(x1, y1, z0)], (0, 0, -1))
    quad([v3(x0, y0, z0), v3(x1, y0, z0), v3(x1, y0, z1), v3(x0, y0, z1)], (0, -1, 0))
    for x, s in ((x0, -1), (x1, 1)):
        zs = (z1, z0) if s < 0 else (z0, z1)
        ids = [p.vertex(q) for q in (v3(x, y0, zs[0]), v3(x, y0, zs[1]), v3(x, y1, zs[1]), v3(x, y1, zs[0]))]
        p.face(ids, [G["timber_uv"]("end", *uv) for uv in ((0.05, 0.05), (0.95, 0.05), (0.95, 0.95), (0.05, 0.95))], [tint(y0, H, key)] * 4, False, v3(s, 0, 0))
    # The hollow: a half-round channel (rings across z), from rim to rim, inset by the wall at the ends.
    n = {"source": 16, 0: 6, 1: 4, 2: 2}[level]
    hx0, hx1 = x0 + wall * 1.4, x1 - wall * 1.4
    hw, hd = W / 2 - wall, H - wall
    cross = [(-hw * math.cos(math.pi * k / n), y1 - hd * math.sin(math.pi * k / n)) for k in range(n + 1)]
    for k in range(n):
        (za, ya), (zb, yb) = cross[k], cross[k + 1]
        mid = ((za + zb) / 2, (ya + yb) / 2)
        quad([v3(hx0, ya, za), v3(hx1, ya, za), v3(hx1, yb, zb), v3(hx0, yb, zb)], (0, y1 - mid[1], -mid[0]))
    # The hollow's ends: fans from the channel's rim down its curve.
    for x, s in ((hx0, 1), (hx1, -1)):
        ids = [p.vertex(v3(x, y, z)) for z, y in cross]
        uvs = [G["timber_uv"]("end", 0.5 + z / W, 0.5 + (y - y1) / H) for z, y in cross]
        p.face(ids, uvs, [tint(y, H, key) for _, y in cross], False, v3(s, 0, 0))
    # The rim: the top of the walls round the hollow.
    rim = [
        [v3(x0, y1, z1), v3(x1, y1, z1), v3(x1, y1, hw), v3(x0, y1, hw)],
        [v3(x0, y1, -hw), v3(x1, y1, -hw), v3(x1, y1, z0), v3(x0, y1, z0)],
        [v3(x0, y1, hw), v3(hx0, y1, hw), v3(hx0, y1, -hw), v3(x0, y1, -hw)],
        [v3(hx1, y1, hw), v3(x1, y1, hw), v3(x1, y1, -hw), v3(hx1, y1, -hw)],
    ]
    for points in rim:
        quad(points, (0, 1, 0))
    # Water.
    wy = base + TROUGH["water"]
    t = math.sqrt(max(0.0, 1 - ((y1 - wy) / hd) ** 2))
    ids = [p.vertex(q) for q in (v3(hx0, wy, -hw * t), v3(hx0, wy, hw * t), v3(hx1, wy, hw * t), v3(hx1, wy, -hw * t))]
    p.face(ids, [G["timber_uv"]("iron", *uv) for uv in ((0.2, 0.2), (0.8, 0.2), (0.8, 0.8), (0.2, 0.8))], [(0.35, 0.42, 0.45)] * 4, False, v3(0, 1, 0))
    # Sleepers.
    for k, x in enumerate((x0 + 0.3, x1 - 0.3)):
        kk = (key, "sleeper", k)
        timber(p, [v3(x, base / 2 - SINK / 2, -W / 2 - 0.06), v3(x, base / 2 - SINK / 2, W / 2 + 0.06)], sawn(0.12, base + SINK, kk, p), kk, (0, 1, 0), base)


def wheel(p, x, z, key, side):
    """A spoked wheel at (x, radius, z) in the plane z: a felloe ring, spokes, a hub."""
    level = level_of(p)
    R = CART["wheel"]
    centre = v3(x, R - SINK, z)   # the tyre a little into the ground
    if level == 2:
        disc(p, centre, R, 10, (key, "disc"), 2 * R)
        return
    n = {"source": 24, 0: 10, 1: 10}[level]
    felloe = 0.055
    # The felloe as a square-sectioned ring swept round the wheel.
    ring = [centre + v3(math.cos(math.tau * i / n) * (R - felloe / 2), math.sin(math.tau * i / n) * (R - felloe / 2), 0) for i in range(n + 1)]
    timber(p, ring, sawn(0.05, felloe, (key, "felloe"), p), (key, "felloe"), (0, 0, side), 2 * R, caps=(None, None))
    for k in range(CART["spokes"]):
        a = math.tau * (k + 0.5) / CART["spokes"]
        d = v3(math.cos(a), math.sin(a), 0)
        kk = (key, "spoke", k)
        # Spokes shaved square on the game levels; their ends hide in the hub and the felloe.
        sect = G["section"]("round", 0.032, 0.032, kk, True) if p.source else sawn(0.034, 0.03, kk, p)
        timber(p, [centre + d * 0.05, centre + d * (R - felloe * 0.5)], sect, kk, (0, 0, 1), 2 * R, caps=(None, None))
    timber(p, [centre + v3(0, 0, -0.09), centre + v3(0, 0, 0.09)], G["section"]("round", 0.12, 0.12, (key, "hub"), p.source), (key, "hub"), (0, 1, 0), 2 * R)


def handcart(p, key):
    """A two-wheeled handcart: an axle under a boarded bed with low sides, two shafts running on forward (+X) to the
    ground, a prop under the bed's back."""
    level = level_of(p)
    bl, bw = CART["bed"]
    by, side, R, track = CART["bedY"], CART["side"], CART["wheel"], CART["track"]
    # The bed tilts forward: its back at by, the shafts' ends on the ground at x = bl/2 + shafts.
    front = bl / 2 + CART["shafts"]
    def lift(x):
        return by + (x + bl / 2) * (-by / (front + bl / 2)) * 0.55
    for k, z in enumerate((-bw / 2 + 0.03, bw / 2 - 0.03)):
        kk = (key, "shaft", k)
        timber(p, [v3(-bl / 2 - 0.08, lift(-bl / 2) - 0.06, z), v3(bl / 2, lift(bl / 2) - 0.06, z), v3(front, 0.05, z * 0.75)],
               sawn(0.06, 0.07, kk, p), kk, (0, 1, 0), by)   # the shafts' ends rest on the ground
    if level == 2:
        # The coarse level: the bed and its sides as one box, level at the bed's mean height.
        y = lift(0.0)
        box(p, (-bl / 2, y - 0.03, -bw / 2), (bl / 2, y + side, bw / 2), "oak-a", (key, "bed"), bottom=True)
    boards = 0 if level == 2 else 5
    for i in range(boards):
        kk = (key, "board", i)
        z = -bw / 2 + bw * (i + 0.5) / boards
        timber(p, [v3(-bl / 2, lift(-bl / 2), z), v3(bl / 2, lift(bl / 2), z)], G["section"]("board", bw / boards - 0.01, 0.025, kk, p.source), kk, (0, 1, 0), by,
               flat=level == 2)
    if level != 2:
        for k, z in enumerate((-bw / 2, bw / 2)):
            kk = (key, "side", k)
            timber(p, [v3(-bl / 2, lift(-bl / 2) + side / 2, z), v3(bl / 2, lift(bl / 2) + side / 2, z)], G["section"]("board", side, 0.025, kk, p.source),
                   kk, (0, 0, 1), by + side)
        for k, x in enumerate((-bl / 2, bl / 2)):
            kk = (key, "end", k)
            timber(p, [v3(x, lift(x) + side / 2, -bw / 2), v3(x, lift(x) + side / 2, bw / 2)], G["section"]("board", side, 0.025, kk, p.source), kk, (1, 0, 0),
                   by + side)
    # The axle and the wheels on it.
    ax = -bl / 2 + bl * 0.45
    hub = R - SINK
    timber(p, [v3(ax, hub, -track / 2 - 0.05), v3(ax, hub, track / 2 + 0.05)], sawn(0.07, 0.07, (key, "axle"), p), (key, "axle"), (0, 1, 0), R)
    if level != 2:
        timber(p, [v3(ax, hub, 0), v3(ax, lift(ax) - 0.03, 0)], sawn(0.08, 0.08, (key, "bolster"), p), (key, "bolster"), (1, 0, 0), by)
    for k, z in enumerate((-track / 2, track / 2)):
        wheel(p, ax, z, (key, "wheel", k), -1 if z < 0 else 1)


# ---------------------------------------------------------------- the haystack

def hay_radius(t):
    """The outline's radius share at height share ``t`` (smoothstepped between the outline's points)."""
    pts = HAYSTACK["outline"]
    for (t0, r0), (t1, r1) in zip(pts, pts[1:]):
        if t <= t1:
            f = (t - t0) / (t1 - t0)
            return r0 + (r1 - r0) * f * f * (3 - 2 * f)
    return pts[-1][1]


def hay_point(a, y, source, key):
    """The stack's skin at angle ``a`` and height ``y``: the outline, settled a little to one side and lobed, and on the
    source the thatch's combed grooves and tiers, which the bake carries onto the game levels."""
    R, H = HAYSTACK["radius"], HAYSTACK["height"]
    t = min(max(y, 0.0), H) / H
    r = R * hay_radius(t) * (1 + 0.05 * math.cos(2 * a + 1.3) + 0.03 * math.sin(3 * a - 0.4) * t)
    if source:
        p0, p1, p2 = (math.tau * rnd(key, "phase", k) for k in range(3))
        # Combed thatch is loose, not ribbed: shallow grooves that wander, tiers that come and go, broad clumps.
        groove = 0.005 * math.sin(46 * a + 2.6 * math.sin(3 * y + p0)) + 0.004 * math.sin(97 * a + 5 * y + p1) + 0.003 * math.sin(173 * a - 7 * y)
        tier = 0.008 * math.sin(math.tau * y / 0.42 + 1.4 * math.sin(4 * a + p2)) * (0.5 + 0.5 * math.sin(3 * a - 1.1 * y + p1))
        clump = 0.022 * (math.sin(7 * a + 2.1 * y) * math.sin(5 * a - 3.3 * y + p0))
        r += (groove + tier + clump) * min(1.0, r / 0.25)
    lean = 0.06 * t * t
    return v3(lean + r * math.cos(a), y, r * math.sin(a))


def hay_tint(y, a, key):
    """Ground damp at the foot, weathered grey over the top and down the weather side (-X), and broad streaks of
    lighter and darker hay round the stack (the straw cell has none of its own)."""
    H = HAYSTACK["height"]
    base = tint(y, H, (key, "stack"))
    p0, p1 = (math.tau * rnd(key, "streak", k) for k in range(2))
    streak = 1 + 0.07 * math.sin(5 * a + 1.7 * y + p0) + 0.05 * math.sin(11 * a - 2.9 * y + p1)
    grey = min(1.0, smoothstep(0.5 * H, 0.95 * H, y) + 0.35 * max(0.0, -math.cos(a)) * smoothstep(0.2 * H, 0.7 * H, y))
    return tuple((c * streak) * (1 - 0.25 * grey) + 0.13 * grey for c in base)


def smoothstep(lo, hi, x):
    f = min(1.0, max(0.0, (x - lo) / (hi - lo)))
    return f * f * (3 - 2 * f)


def haystack(p, key):
    level = level_of(p)
    H = HAYSTACK["height"]
    n, m = HAY_GRID[level]
    tiles_n, tiles_m = HAY_GRID[0] if level in ("source", 0) else (n, m)
    ys = [-SINK + (H - 0.02 + SINK) * j / m for j in range(m + 1)]
    rings = [[p.vertex(hay_point(math.tau * i / n, y, p.source, key)) for i in range(n)] for y in ys]
    p.mat = 0
    for j in range(m):
        for i in range(n):
            ii = (i + 1) % n
            # The tile this face lies in and where in it: u round, v up, mirrored by the tile's hash.
            ti, tj = i * tiles_n // n, j * tiles_m // m
            def uv(a, b, ti=ti, tj=tj):
                # The straw cell tiles seamlessly, so neighbouring tiles meet with their stems continuous.
                return G["timber_uv"]("straw", (a * tiles_n / n) - ti, (b * tiles_m / m) - tj)
            corners = [(j, i), (j, i + 1), (j + 1, i + 1), (j + 1, i)]
            mid = math.tau * (i + 0.5) / n
            p.face([rings[a][b % n] for a, b in corners], [uv(b, a) for a, b in corners], [hay_tint(ys[a], math.tau * b / n, key) for a, b in corners], True,
                   v3(math.cos(mid), 0.4, math.sin(mid)))
    # The crown: the last ring closed round the pole.
    top = ys[-1]
    p.face(list(rings[-1]), [G["timber_uv"]("straw", 0.5 + 0.4 * math.cos(math.tau * i / n), 0.5 + 0.4 * math.sin(math.tau * i / n)) for i in range(n)],
           [hay_tint(top, math.tau * i / n, key) for i in range(n)], False, v3(0, 1, 0))
    if level != 2:
        kk = (key, "pole")
        timber(p, [v3(0.07, H - 0.3, 0.0), v3(0.1, H + HAYSTACK["pole"], 0.03)], G["section"]("round", 0.08, 0.08, kk, p.source), kk, (1, 0, 0),
               H + HAYSTACK["pole"], caps=(None, "end"), cell="hazel")


# ---------------------------------------------------------------- pieces: geometry and placement metadata

def proxy(name, lo, hi):
    return C["proxy"](name, "solid", lo, hi)


PLACEMENT = {
    "woodpile": "against a house's back wall, its back (-Z) to the wall, the run along +X from its pivot; stretch it to the wall's free length",
    "chopping-block": "in a yard near the woodpile, any heading",
    "barrel": "by a house or in a yard, any heading",
    "water-butt": "under a house's eaves, by a corner, any heading",
    "trough": "by a yard's or a pasture's gate, its long side (+-Z) along the fence",
    "handcart": "in a yard's corner, the shafts (+X) resting on the ground",
    "haystack": "in a farm yard or a paddock's corner, clear of the house, any heading",
}


def piece(name):
    def build(p):
        p.mat = 0
        key = ("yard", name)
        info = {"placement": {"origin": "the woodpile's pivot end on the ground" if name == "woodpile" else "the ground under the piece's centre",
                              "rule": PLACEMENT[name], "front": "+Z", "sink": SINK}}
        if name == "woodpile":
            length = WOODPILE["length"]
            woodpile(p, length, key)
            d = WOODPILE["depth"] / 2
            info["run"] = {"length": length, "axis": "+X", "pivot": "start",
                           "stretch": {"axis": "x", "min": WOODPILE["stretch"][0], "max": WOODPILE["stretch"][1], "rule": "scale along +X only"}}
            info["collisionProxies"] = [proxy("woodpile", (0.0, 0.0, -d), (length, WOODPILE["height"], d))]
        elif name == "chopping-block":
            chopping_block(p, key)
            r = BLOCK["radius"]
            info["collisionProxies"] = [proxy("block", (-r, 0.0, -r), (r, BLOCK["height"], r))]
        elif name in ("barrel", "water-butt"):
            spec = BARREL if name == "barrel" else BUTT
            cask(p, spec, key, open_top=name == "water-butt")
            r = spec["radius"] + spec["bulge"]
            info["collisionProxies"] = [proxy(name, (-r, 0.0, -r), (r, spec["height"], r))]
        elif name == "trough":
            trough(p, key)
            L, W = TROUGH["length"], TROUGH["width"]
            info["collisionProxies"] = [proxy("trough", (-L / 2, 0.0, -W / 2), (L / 2, TROUGH["height"] + 0.09, W / 2))]
        elif name == "haystack":
            haystack(p, key)
            r = HAYSTACK["radius"] * 0.9
            info["collisionProxies"] = [proxy("haystack", (-r, 0.0, -r), (r, HAYSTACK["height"], r))]
        else:
            handcart(p, key)
            bl, bw = CART["bed"]
            info["collisionProxies"] = [proxy("cart", (-bl / 2 - 0.1, 0.0, -CART["track"] / 2 - 0.1), (bl / 2 + CART["shafts"], CART["bedY"] + CART["side"], CART["track"] / 2 + 0.1))]
        return info
    return build


BUILDERS = {name: piece(name) for name in ("woodpile", "chopping-block", "barrel", "water-butt", "trough", "handcart", "haystack")}
PIECES = tuple(BUILDERS)


def build(name, collection, inputs_paths, level=0):
    materials = [G["timber_material"](inputs_paths["wood"]), G["stone_material"](inputs_paths["stone"], inputs_paths["stoneHeight"])]
    part = G["Part"](name, level)
    info = BUILDERS[name](part)
    obj = part.mesh(f"village-garden.yard.{name}", collection, materials)
    info["triangles"] = part.triangles()
    if level != "source" and info["triangles"] > TRIANGLE_BUDGET[name]:
        raise ValueError(f"village-yard {name}: {info['triangles']} triangles at level {level}, over its budget of {TRIANGLE_BUDGET[name]}")
    return obj, info


def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) != {"schemaVersion", "piece", "level"}:
        raise ValueError("village-yard arguments must be {schemaVersion: 1, piece, level}")
    if arguments["piece"] not in PIECES:
        raise ValueError(f"village-yard piece must be one of {', '.join(PIECES)}")
    if arguments["level"] != "source" and arguments["level"] not in LEVELS:
        raise ValueError("village-yard level is 0, 1, 2 or \"source\"")
    if set(inputs) != INPUTS:
        raise ValueError(f"village-yard takes exactly the inputs {sorted(INPUTS)}")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    setup(inputs.load_source("garden"), inputs.load_source("common"))
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    name, level = arguments["piece"], arguments["level"]
    obj, info = build(name, bpy.context.scene.collection, {k: inputs[k] for k in ("wood", "stone", "stoneHeight")}, level)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=False, export_vertex_color="ACTIVE", export_all_vertex_colors=False,
        export_image_format="AUTO", export_animations=False, export_skins=False, export_morph=False, export_cameras=False,
        export_lights=False, export_extras=False)
    return {"recipe": RECIPE, "piece": name, "level": level, "unit": "meter", "axes": "right-handed-y-up",
            "triangleCount": info.pop("triangles"), **info}
