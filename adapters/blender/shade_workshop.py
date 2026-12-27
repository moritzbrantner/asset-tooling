"""Shade workshop kit (docs/shade-workshop.md): what stands in the plaster-cast store of Shade, where the shadows of
things are the ground a 2D player runs on, and the jointed lay figure that is that player.

``PARTS`` states what the game's rules need of a piece, in metres: its solid boxes, the few convex pieces its shadow is
projected from (``casts``), and where its lamp burns (``light``). The same numbers build the mesh, so what collides, what
casts and what is drawn have one source; test/blender/shade-workshop checks that a piece fills its hull and stays in it.

Built high to low (docs/kit-standard.md#high-to-low) with the solids, surfaces and bake of ``siege_castle.py``, which is
an input here: that module's tables of parts, groups and sizes are replaced by this kit's, and its meshes, bake and atlas
are used as they are. One material, one atlas; four groups share it, a quarter each.

``arguments`` are ``edge`` (the atlas's edge in texels) and ``source`` (null, or a piece's name: export that piece's
detailed source instead, for the review). The output GLB has one node per piece, each about its own origin.

Frame: metres, glTF axes (+Y up), right-handed. A thing stands on its origin; a part of the figure hangs from its joint,
the figure looking along +Z; boards, frames and leaves say where theirs is in ``PLACED``.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

RECIPE = "shade-workshop-v1"
ATLAS = "workshop"
MATERIAL = "shade-workshop"

# ---------------------------------------------------------------- what the game's rules need (metres)


def ring(radius, y, count=12, squash=1):
    return [[round(radius * math.cos(math.tau * (i + 0.5) / count), 4), y, round(squash * radius * math.sin(math.tau * (i + 0.5) / count), 4)] for i in range(count)]


def corners(x0, x1, y0, y1, z0, z1):
    return [[x, y, z] for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]


def corbel(side):
    """The wedge under the arch's lintel."""
    return [[side * x, y, z] for x, y in ((0.9, 1.1), (0.9, 1.6), (0.4, 1.6)) for z in (-0.2, 0.2)]


def tread(i):
    return (round(-0.8 + 0.4 * i, 4), 0.8, round(0.4 * i, 4), round(0.4 * (i + 1), 4), -0.35, 0.35)


def flat(outline, half):
    """A plate: a convex outline in x and y, as thick as ``half`` to either side."""
    return [[x, y, z] for x, y in outline for z in (-half, half)]


def mirrored(outline):
    return outline + [(-x, y) for x, y in outline if x]


# A wing's outline, from its root on the socle up to its tip: its upper edge is a ramp of 27 degrees.
WING = [(-0.25, 0.5), (0.3, 0.5), (1.3, 1.5), (1.2, 1.72), (-0.25, 1.0)]
# What carries a cast that moves: how far it reaches to either side, and how high its top is.
CART, CRADLE, TABLE = (0.75, 0.55, 0.24), (0.75, 0.55, 0.10), (0.72, 0.24)
HAND = [(-0.4, 0.4, 0, 0.9, -0.3, 0.3), (-0.38, 0.34, 0.9, 1.42, -0.24, 0.24), (0.34, 1.3, 1.24, 1.4, -0.08, 0.08)]
# A suit of armour in four pieces about its stand: the legs stand on its foot, the breastplate 0.76 m above that, the helm 0.64 m
# above the breastplate, the shield beside them. Its pieces are plain, for their outlines are what is walked on.
LEGS = [(x0, x1, y0, y1, z0, z1) for x0, x1 in ((-0.21, -0.05), (0.05, 0.21)) for y0, y1, z0, z1 in ((0, 0.76, -0.09, 0.09), (0, 0.1, -0.09, 0.24))]
BREAST, OVAL = [(0.26, 0), (0.2, 0.2), (0.25, 0.46), (0.12, 0.66)], 0.68
PAULDRON, HEATER = [(0.2, 0.34), (0.36, 0.38), (0.36, 0.52), (0.26, 0.62)], [(0.0, 0.08), (0.27, 0.36), (0.42, 0.72), (0.42, 1.15)]
# name -> boxes (x0, x1, y0, y1, z0, z1), the convex pieces of its shadow, where its lamp is
PARTS = {
    "crate": dict(boxes=[(-0.5, 0.5, 0, 1, -0.5, 0.5)]),
    "drum": dict(boxes=[(-0.42, 0.42, 0, 0.8, -0.42, 0.42)], casts=[ring(0.45, 0) + ring(0.45, 0.8)]),
    "steps": dict(boxes=[tread(i) for i in range(4)]),
    "hand": dict(boxes=HAND),
    "arch": dict(boxes=[(-1.2, -0.9, 0, 1.5, -0.2, 0.2), (0.9, 1.2, 0, 1.5, -0.2, 0.2), (-1.2, 1.2, 1.5, 1.9, -0.2, 0.2)],
                 casts=[corners(-1.2, -0.9, 0, 1.9, -0.2, 0.2), corners(0.9, 1.2, 0, 1.9, -0.2, 0.2), corners(-1.2, 1.2, 1.6, 1.9, -0.2, 0.2), corbel(1), corbel(-1)]),
    "amphora": dict(boxes=[(-0.18, 0.18, 0, 0.62, -0.18, 0.18)], casts=[ring(0.07, 0) + ring(0.2, 0.3) + ring(0.2, 0.38) + ring(0.09, 0.5), ring(0.08, 0.45) + ring(0.1, 0.62)]),
    "frieze": dict(boxes=[(-0.55, 0.55, 0, 0.12, -0.24, 0.24), (-1.1, 1.1, 0.12, 1.0, -0.11, 0.11)]),
    "wing": dict(boxes=[(-0.3, 0.3, 0, 0.5, -0.3, 0.3), (-0.25, 0.45, 0.5, 1.15, -0.09, 0.09), (0.45, 1.25, 0.8, 1.6, -0.09, 0.09)],
                 casts=[corners(-0.3, 0.3, 0, 0.5, -0.3, 0.3), flat(WING, 0.09)]),
    "armour.stand": dict(boxes=[(-0.28, 0.28, 0, 0.06, -0.22, 0.22), (-0.035, 0.035, 0.06, 1.5, -0.035, 0.035), (-0.2, 0.2, 1.3, 1.36, -0.03, 0.03)]),
    "armour.legs": dict(boxes=LEGS),
    "armour.breast": dict(boxes=[(-0.24, 0.24, 0, 0.66, -0.16, 0.16), (-0.36, 0.36, 0.38, 0.6, -0.13, 0.13)],
                          casts=[sum((ring(r, y, squash=OVAL) for r, y in BREAST[:2]), []), sum((ring(r, y, squash=OVAL) for r, y in BREAST[1:]), []), flat(mirrored(PAULDRON), 0.13)]),
    "armour.helm": dict(boxes=[(-0.15, 0.15, 0, 0.36, -0.15, 0.15)], casts=[ring(0.15, 0) + ring(0.17, 0.1) + ring(0.17, 0.25) + ring(0.08, 0.36)]),
    "armour.shield": dict(boxes=[(-0.22, 0.22, 0, 0.1, -0.2, 0.2), (-0.28, 0.28, 0.1, 0.68, -0.05, 0.05), (-0.42, 0.42, 0.68, 1.15, -0.05, 0.05)],
                          casts=[corners(-0.22, 0.22, 0, 0.1, -0.2, 0.2), flat(mirrored(HEATER), 0.05)]),
    "cart": dict(boxes=[(-CART[0], CART[0], 0, CART[2], -CART[1], CART[1])]),
    "cradle": dict(boxes=[(-CRADLE[0], CRADLE[0], 0, CRADLE[2], -CRADLE[1], CRADLE[1])]),
    "table": dict(boxes=[(-0.62, 0.62, 0, TABLE[1], -0.62, 0.62)], casts=[ring(0.62, 0) + ring(0.62, 0.14), ring(TABLE[0], 0.14) + ring(TABLE[0], TABLE[1])]),
    "lamp.stand": dict(boxes=[(-0.22, 0.22, 0, 1.0, -0.22, 0.22)], casts=[], light=[0, 1.6, 0]),
    "lamp.low": dict(boxes=[(-0.2, 0.2, 0, 0.5, -0.2, 0.2)], casts=[], light=[0, 0.6, 0]),
    "lamp.lantern": dict(boxes=[(-0.13, 0.13, 0, 0.36, -0.13, 0.13)], casts=[], light=[0, 0.2, 0]),
    "crank": dict(boxes=[(-0.16, 0.16, 0, 1.1, -0.16, 0.16)], casts=[]),
    "clockwork": dict(boxes=[(-0.18, 0.18, 0, 1.0, -0.16, 0.16)], casts=[]),
}
# The rest is drawn and has no body: rooms are cut to any size, so the game lays these out and scales boards and bars.
PLACED = {
    "lamp.head": "Hangs on a mast or a rail; its bulb is at the origin.",
    "lamp.pole": "A mast 1 m high, scaled along Y.",
    "rail.bar": "A rail 1 m long along X, scaled.",
    "rail.hanger": "Holds a rail: the rail runs through the origin along X, the rod goes 1 m up.",
    "rail.stop": "The buffer at a rail's end: the rail runs through the origin along X.",
    "trolley.lamp": "A lamp on its trolley, the flame at the origin: the rail runs 0.17 m above it along X, the wheels stand on it.",
    "clockwork.key": "The key of the clockwork; it turns about Z, and sits at (0, 0.72, 0.17) of the clockwork.",
    "hoist.pulley": "Hangs from the ceiling at the origin: the lamp's cord runs down from it at x = 0, the counterweight's at x = 0.42.",
    "hoist.cord": "A cord 1 m long up from the origin, scaled.",
    "hoist.guide": "The rod behind a hoist's lamp, 1 m up from the origin, scaled: as far as it goes, the lamp goes.",
    "hoist.stop": "The collar at the lower end of that rod, at the origin.",
    "hoist.lamp": "The hoist's lamp, the flame at the origin: the cord takes hold 0.17 m above it, a fork runs on the rod 0.12 m behind it.",
    "hoist.weight": "The hoist's counterweight, hanging from the origin.",
    "pendulum.pivot": "Hangs from the ceiling 0.2 m above the origin, about which the rod swings along X.",
    "pendulum.rod": "The rod, 1 m down from the origin, scaled.",
    "pendulum.lamp": "The pendulum's lamp, the flame at the origin, the rod's end 0.17 m above it.",
    "lantern.housing": "A lantern with one open side, along +Z, the flame at the origin; it turns about Y and hangs 0.27 m above it.",
    "beam": "A joist where the ceiling would be, 1 m along X, scaled: its underside is at y = 0, and what hangs, hangs from it.",
    "track.bar": "The two rails of a cart's track, 1 m along X from the origin, scaled; they lie on the floor.",
    "track.sleeper": "What the rails lie on, one every 0.6 m.",
    "track.stop": "The buffer at a track's end; the cart comes from +X and its end touches the origin.",
    "cradle.frame": "Under the beam, its rollers at y = 0: a rope runs down from each corner, at 0.70 m along X and 0.50 m along Z.",
    "cradle.rope": "A rope 1 m long up from the origin, scaled.",
    "table.base": "The ring a turning table stands in, with a mark for each eighth of a turn; it stays where it is.",
    "turntable": "Lies under a thing that turns on the spot.",
    "floor.board": "2 m along X, 0.24 m wide, its top at y = 0.",
    "ledge.bracket": "Carries a ledge: its corner is at the origin, the wall behind it, the arm 0.8 m along +Z.",
    "door.frame": "Around an opening 0.95 m wide and 1.85 m high on the ground, its back on the wall.",
    "window.frame": "Around an opening 1 m wide and 1 m high from the origin, scaled.",
    "window.leaf": "Half of that opening: 0.5 m by 1 m from its hinge at the origin.",
    "window.pull": "The lever that works the shutters, 1 m high.",
    "dress.tools": "Modelling tools on a board, against a wall.",
    "dress.mask": "A plaster mask, against a wall.",
    "dress.shelf": "Small casts on a shelf, against a wall.",
}
FIGURE = ("hips", "chest", "head", "hat", "scarf", "tail", "arm", "forearm", "thigh", "shin")
# The figure's joints when it stands.
JOINTS = {"hip": 0.70, "hipAside": 0.075, "knee": 0.37, "neck": 1.12, "shoulder": 1.045, "shoulderAside": 0.155, "elbow": 0.225, "sole": 0.37}

GROUPS = {
    "cast": ["drum", "steps", "hand", "arch", "amphora", "dress.mask", "dress.shelf", "frieze", "wing"],
    "wood": ["crate", "floor.board", "ledge.bracket", "door.frame", "window.frame", "window.leaf", "dress.tools", "cart", "cradle", "beam", "track.sleeper", "cradle.frame"],
    "metal": ["lamp.stand", "lamp.low", "lamp.lantern", "lamp.head", "lamp.pole", "crank", "rail.bar", "rail.hanger", "turntable", "window.pull",
              "rail.stop", "trolley.lamp", "clockwork", "clockwork.key", "hoist.pulley", "hoist.cord", "hoist.guide", "hoist.stop", "hoist.lamp", "hoist.weight",
              "pendulum.pivot", "pendulum.rod", "pendulum.lamp", "lantern.housing",
              "table", "table.base", "track.bar", "track.stop", "cradle.rope",
              "armour.stand", "armour.legs", "armour.breast", "armour.helm", "armour.shield"],
    "figure": [f"figure.{part}" for part in FIGURE],
}
VARIANTS = {"floor.board": 4, "crate": 1}
EDGES = {"cast": 0.013, "wood": 0.013, "metal": 0.008, "figure": 0.005}

# ---------------------------------------------------------------- colours (sRGB)

GYPSUM = dict(base=(0.80, 0.765, 0.695), light=(0.90, 0.875, 0.82), dark=(0.56, 0.50, 0.42))
BRASS = ((0.36, 0.235, 0.09), (0.78, 0.58, 0.27))
BLACKENED = ((0.085, 0.082, 0.085), (0.21, 0.195, 0.185))
WORN = ((0.30, 0.285, 0.27), (0.66, 0.63, 0.59))
STEEL = ((0.36, 0.37, 0.39), (0.70, 0.71, 0.73))
FELT, BAND = ((0.27, 0.045, 0.04), (0.47, 0.095, 0.075)), (0.10, 0.075, 0.06)
WOOL = ((0.56, 0.31, 0.055), (0.86, 0.58, 0.17))
WOODS = {"honey": ((0.46, 0.29, 0.145), (0.76, 0.555, 0.325)), "walnut": ((0.205, 0.125, 0.075), (0.42, 0.275, 0.17)), "pine": ((0.42, 0.29, 0.165), (0.70, 0.53, 0.335))}

M, C, H = {}, {}, {}


def use_modules(common, high_to_low, lod_bake, castle):
    """Bind the modules, and give siege_castle.py's builder this kit's tables."""
    C.update(common)
    H.update(high_to_low)
    castle["use_modules"](common, high_to_low, lod_bake)
    source_of = castle["source_of"]
    castle.update(
        PARTS={}, AFTER={}, GROUPS=GROUPS, VARIANTS=VARIANTS, ATLASES={ATLAS: tuple(GROUPS)}, MATERIALS={ATLAS: MATERIAL}, EDGE={**castle["EDGE"], ATLAS: 0.013},
        CAGE=0.010, REACH=0.035, GAP=0.4, piece_names=piece_names, solids_of=lambda group, part, variant: solids_of(part, variant), layout=layout, info=info,
        source_of=lambda solid, name, collection, edge: source_of(solid, name, collection, solid.edge or edge))
    castle["WOOD"].update(WOODS)
    M.update(castle)


def piece_names(group):
    return [(f"{part}.{v}" if part in VARIANTS and VARIANTS[part] > 1 else part, part, v) for part in GROUPS[group] for v in range(VARIANTS.get(part, 1))]


def layout(pieces, group):
    """Where each piece stands while its group is baked: in rows, clear of each other."""
    places, x, z, deep = [], 0.0, 0.0, 0.0
    for _, part, variant in pieces:
        points = [solid.frame @ v.co for solid in solids_of(part, variant) for v in solid.bm.verts]
        lo, hi = [min(p[k] for p in points) for k in range(3)], [max(p[k] for p in points) for k in range(3)]
        if x > 7:
            x, z, deep = 0.0, z + deep + M["GAP"], 0.0
        places.append(Vector((x - lo[0], 0, z - lo[2])))
        x, deep = x + hi[0] - lo[0] + M["GAP"], max(deep, hi[2] - lo[2])
    return places


# ---------------------------------------------------------------- surfaces

def seeded(*key):
    return int(C["rnd"](*key, "seed") * 1e6)


def plaster_surface(key, amplitude=0.0035, flutes=0, seam=None):
    """Cast gypsum: smooth, pitted by air, chipped at its edges, dusty in its hollows. ``flutes`` cuts a column's grooves;
    ``seam`` (an axis) is the fin the mould's halves left."""
    seed = seeded("plaster", key)
    mix, smooth, fbm = M["mix"], M["smooth"], H["fbm"]

    def surface(p, n, convex):
        broad, middle, fine = fbm(p, 2.4, 3, seed), fbm(p, 9.0, 3, seed + 1), fbm(p, 55.0, 2, seed + 2)
        d = amplitude * (0.8 * middle + 0.35 * fine)
        colour = mix(GYPSUM["base"], GYPSUM["light"], np.clip(0.30 + 0.9 * broad + 0.25 * fine, 0, 1))
        f1, _, ids = H["cells"](p, 0.030, seed + 3)
        pit = (ids < 0.22) * np.clip(1 - (f1 / (0.003 + 0.007 * ids / 0.22)) ** 2, 0, 1)
        d, colour = d - 0.004 * pit, mix(colour, GYPSUM["dark"], 0.6 * pit)
        chip = smooth(0.001, 0.005, convex) * smooth(0.10, 0.32, middle)
        d, colour = d - 0.007 * chip, mix(colour, GYPSUM["light"], 0.6 * chip)
        if flutes:
            turn = np.arctan2(p[:, 2], p[:, 0]) / math.tau * flutes
            groove = np.sqrt(np.clip(1 - (2 * np.abs(turn - np.round(turn)) / 0.84) ** 2, 0, 1)) * smooth(0.115, 0.145, p[:, 1]) * (1 - smooth(0.655, 0.685, p[:, 1]))
            d, colour = d - 0.022 * groove, mix(colour, GYPSUM["dark"], 0.34 * groove)
        if seam is not None:
            fin = np.exp(-(p[:, seam] / 0.004) ** 2)
            d, colour = d + 0.002 * fin, mix(colour, GYPSUM["light"], 0.4 * fin)
        stain = smooth(0.12, 0.45, fbm(p * np.array((1.0, 0.35, 1.0)), 3.2, 3, seed + 5))
        colour = mix(colour, GYPSUM["dark"], 0.30 * stain)
        colour = mix(colour, GYPSUM["dark"], 0.5 * smooth(0.0005, 0.004, -convex))
        colour = mix(colour, (0.88, 0.86, 0.82), 0.35 * np.clip(n[:, 1], 0, 1) ** 3)  # dust lies on what looks up
        return d, colour * (1 + 0.05 * (C["rnd"]("tone", key) - 0.5)), 0.80 + 0.10 * middle, np.zeros(len(p))
    return surface


def metal_surface(key, tones, rough, shine):
    seed = seeded("metal", key)

    def surface(p, n, convex):
        broad, fine = H["fbm"](p, 9.0, 3, seed), H["fbm"](p, 60.0, 2, seed + 1)
        worn = M["smooth"](0.0005, 0.004, convex)
        colour = M["mix"](tones[0], tones[1], np.clip(0.42 + 0.8 * broad + 0.25 * fine + 0.6 * worn, 0, 1))
        return 0.0006 * fine, colour, np.clip(rough + 0.22 * broad + 0.05 * fine - 0.12 * worn, 0.1, 1), np.full(len(p), shine)
    return surface


def brass(key):
    return metal_surface(f"brass-{key}", BRASS, 0.42, 0.9)


def iron(key):
    return metal_surface(f"iron-{key}", BLACKENED, 0.55, 0.55)


def worn(key):
    """Iron that wheels have run bright: it has to be seen across a dark floor."""
    return metal_surface(f"worn-{key}", WORN, 0.45, 0.6)


def steel(key):
    return metal_surface(f"steel-{key}", STEEL, 0.38, 0.85)


def felt_surface(p, n, convex):
    fine, broad = H["fbm"](p, 80.0, 2, 71), H["fbm"](p, 12.0, 3, 72)
    colour = M["mix"](FELT[0], FELT[1], np.clip(0.45 + 0.6 * broad + 0.45 * fine + 20 * convex, 0, 1))
    return 0.0011 * fine + 0.002 * broad, colour, np.full(len(p), 0.96), np.zeros(len(p))


def knit_surface(vertical):
    """Knitted wool: ribs of small V stitches along the cloth."""
    def surface(p, n, convex):
        across = p[:, 0] if vertical else np.arctan2(p[:, 0], p[:, 2]) * 0.09
        rib = np.abs(((across / 0.013) % 1) * 2 - 1)
        row = np.abs((((p[:, 1] + 0.35 * np.abs(((across / 0.013) % 1) - 0.5) * 0.02) / 0.010) % 1) * 2 - 1)
        stitch = np.clip(1.25 * rib ** 0.7 - 0.45 * row, 0, 1)
        colour = M["mix"](WOOL[0], WOOL[1], 0.15 + 0.85 * stitch)
        if vertical:  # two dark bars near the end
            colour = M["mix"](colour, (0.20, 0.07, 0.045), ((np.abs(p[:, 1] + 0.30) < 0.012) | (np.abs(p[:, 1] + 0.345) < 0.012)).astype(float))
        return 0.0028 * (stitch - 0.5), colour, np.full(len(p), 0.95), np.zeros(len(p))
    return surface


def turned_wood(key, wood="honey"):
    """Wood turned on a lathe, its grain along the turned axis (Y)."""
    timber = M["timber_surface"](wood, key, amplitude=0.0008)

    def surface(p, n, convex):
        return timber(p[:, (1, 0, 2)], n[:, (1, 0, 2)], convex)
    return surface


def waxed(surface, rough):
    def polished(p, n, convex):
        d, colour, _, metal = surface(p, n, convex)
        return d, colour, np.full(len(p), rough) + 0.1 * H["fbm"](p, 14.0, 2, 9), metal
    return polished


# ---------------------------------------------------------------- shapes

HERE = Matrix.Identity(4)


def lathe(profile, sides, squash=1.0, bend=None):
    """A body turned about +Y: ``profile`` is [(radius, height)] from below. ``squash`` flattens it along Z."""
    bm = bmesh.new()
    rings = []
    for radius, y in profile:
        if radius < 1e-6:
            rings.append([bm.verts.new((0, y, 0))])
        else:
            rings.append([bm.verts.new((radius * math.sin(math.tau * (i + 0.5) / sides), y, squash * radius * math.cos(math.tau * (i + 0.5) / sides))) for i in range(sides)])
    for lower, upper in zip(rings, rings[1:]):
        for i in range(sides):
            j = (i + 1) % sides
            loop = [lower[i % len(lower)], lower[j % len(lower)], upper[j % len(upper)], upper[i % len(upper)]]
            loop = [v for k, v in enumerate(loop) if v not in loop[:k]]
            if len(loop) > 2:
                bm.faces.new(loop)
    if len(rings[0]) > 1:
        bm.faces.new(rings[0][::-1])
    if len(rings[-1]) > 1:
        bm.faces.new(rings[-1])
    if bend:
        for v in bm.verts:
            v.co = Vector(bend(v.co))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return bm


def solid(bm, surface, frame=HERE, edge=None, **more):
    return M["Solid"](bm, frame, surface, edge=edge, **more)


def slab(lo, hi, surface, key, edge=(0.003, 0.010), chips=0, frame=HERE, fine=None):
    centre, size = [(a + b) / 2 for a, b in zip(lo, hi)], [b - a for a, b in zip(lo, hi)]
    bm = M["wear"](M["hull"](M["box_points"](size, centre)), key, edge, tilt=0.04, chips=chips, chip=(0.012, 0.035))
    return solid(bm, surface, frame, fine)


def bar(a, b, ra, rb, sides, surface, edge=None):
    bm, frame = M["bar_mesh"](a, b, ra, rb, sides)
    return solid(bm, surface, frame, edge)


def plank(a, b, width, depth, key, up=(0, 1, 0), wood="honey", edge=(0.002, 0.007)):
    """A sawn plank from ``a`` to ``b``, ``width`` across and ``depth`` along ``up``, its grain along it."""
    a, b = Vector(a), Vector(b)
    length = (b - a).length
    bm = M["wear"](M["hull"](M["box_points"]((length, depth, width), (length / 2, 0, 0))), key, edge, tilt=0.02)
    return solid(bm, M["timber_surface"](wood, key, amplitude=0.003), M["frame_along"](a, b, up))


def hoop(centre, radius, thick, normal, surface, count=20, **more):
    """A ring of round bar."""
    normal = Vector(normal).normalized()
    side = normal.orthogonal().normalized()
    other = normal.cross(side)
    bm = bmesh.new()
    rings = []
    for i in range(count):
        out = side * math.cos(math.tau * i / count) + other * math.sin(math.tau * i / count)
        rings.append([bm.verts.new(Vector(centre) + out * (radius + thick * math.cos(math.tau * k / 6)) + normal * thick * math.sin(math.tau * k / 6)) for k in range(6)])
    for i in range(count):
        for k in range(6):
            bm.faces.new((rings[i][k], rings[(i + 1) % count][k], rings[(i + 1) % count][(k + 1) % 6], rings[i][(k + 1) % 6]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return solid(bm, surface, **more)


def ball(centre, radius, surface, squash=(1, 1, 1), edge=None, fine=2, **more):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=fine, radius=radius)
    for v in bm.verts:
        v.co = Vector([c * s for c, s in zip(v.co, squash)])
    return solid(bm, surface, Matrix.Translation(centre), edge, **more)


def carved(centre, radius, surface, squash):
    """A ball of a relief that repeats it many times: round in the source, a few faces in the game mesh."""
    return [ball(centre, radius, surface, squash, low=False), ball(centre, radius * 1.03, surface, squash, fine=1, high=False)]


# ---------------------------------------------------------------- plaster casts

def drum():
    """The stump of a fluted column between its fillets."""
    profile = [(0.425, 0.0), (0.45, 0.018), (0.45, 0.070), (0.432, 0.092), (0.415, 0.112), (0.415, 0.688), (0.432, 0.708), (0.45, 0.73), (0.45, 0.782), (0.43, 0.80)]
    return [solid(lathe(profile, 36), plaster_surface("drum", flutes=18))]


def steps():
    solids = []
    for i in range(4):
        x0, x1, y0, y1, z0, z1 = tread(i)
        solids.append(slab((x0 + 0.022, y0, z0 + 0.018), (x1 - 0.004, y1 - 0.07, z1 - 0.018), plaster_surface(f"riser-{i}"), f"riser-{i}", chips=1))
        nose = M["hull"]([Vector((x, y, z)) for z in (z0, z1) for x, y in ((x0 + 0.018, y1 - 0.072), (x0, y1 - 0.050), (x0, y1 - 0.018), (x0 + 0.018, y1), (x1, y1), (x1, y1 - 0.072))])
        solids.append(solid(M["wear"](nose, f"nose-{i}", (0.002, 0.007), tilt=0.03, chips=2, chip=(0.010, 0.030)), plaster_surface(f"nose-{i}")))
    return solids


def finger(points, radii, key, sides=10):
    """A finger of plaster through its joints, with a rounded tip."""
    points = [Vector(p) for p in points]
    solids = []
    for k, (a, b) in enumerate(zip(points, points[1:])):
        solids.append(bar(a, b, radii[k], radii[k + 1], sides, plaster_surface(f"{key}-{k}"), 0.010))
    for k, (point, radius) in enumerate(zip(points, radii)):
        solids.append(ball(point, radius * 1.02, plaster_surface(f"{key}-joint-{k}"), edge=0.010))
    return solids


def hand():
    """A cast of a pointing hand on its plinth."""
    def plinth(y0, y1, x, z, key):
        return slab((-x, y0, -z), (x, y1, z), plaster_surface(key), key, chips=1)
    solids = [plinth(0.0, 0.10, 0.40, 0.30, "foot"), plinth(0.10, 0.145, 0.365, 0.265, "foot-2"), plinth(0.145, 0.775, 0.335, 0.235, "die"), plinth(0.775, 0.815, 0.365, 0.265, "cap"), plinth(0.815, 0.90, 0.40, 0.30, "cap-2")]
    smooth = plaster_surface("palm", seam=2)
    cuff = lathe([(0.150, 0.0), (0.175, 0.012), (0.175, 0.045), (0.150, 0.060), (0.140, 0.12), (0.150, 0.24)], 20, 0.86)
    solids.append(solid(cuff, plaster_surface("cuff"), Matrix.Translation((-0.17, 0.89, 0)) @ Matrix.Rotation(-0.10, 4, "Z")))
    palm = bmesh.new()
    bmesh.ops.create_icosphere(palm, subdivisions=3, radius=1)
    for v in palm.verts:
        x, y, z = v.co
        v.co = Vector((x * 0.275 * (1 + 0.10 * y), y * 0.205, z * 0.165 * (1 - 0.18 * x)))
    solids.append(solid(palm, smooth, Matrix.Translation((-0.015, 1.215, 0)) @ Matrix.Rotation(0.24, 4, "Z"), 0.010))
    solids += finger([(0.10, 1.335, 0.03), (0.46, 1.335, 0.03), (0.86, 1.330, 0.025), (1.245, 1.312, 0.02)], [0.074, 0.070, 0.062, 0.050], "index")
    for k, (y, z) in enumerate(((1.255, -0.045), (1.165, -0.085), (1.085, -0.10))):
        r = 0.062 - 0.004 * k
        reach = 0.265 - 0.03 * k
        solids += finger([(0.08, y, z), (reach, y + 0.012, z), (reach + 0.005, y - 0.075, z + 0.02), (0.13, y - 0.08, z + 0.03)], [r, r, r * 0.95, r * 0.86], f"curled-{k}")
    solids += finger([(-0.08, 1.20, 0.13), (0.06, 1.265, 0.185), (0.235, 1.245, 0.165)], [0.072, 0.062, 0.052], "thumb")
    return solids


def arch():
    solids = []
    for side in (-1, 1):
        lo, hi = sorted((side * 0.9, side * 1.2))
        def block(y0, y1, inset, key, chips=0):
            return slab((lo + inset, y0, -0.2 + inset), (hi - inset, y1, 0.2 - inset), plaster_surface(f"{key}{side}"), f"{key}{side}", chips=chips)
        solids += [block(0, 0.12, 0, "base", 1), block(0.12, 0.17, 0.018, "base2"), block(0.17, 1.0, 0.032, "shaft", 1), block(1.0, 1.045, 0.016, "neck"), block(1.045, 1.105, 0, "impost", 1)]
        solids.append(slab((lo + 0.006, 1.105, -0.19), (hi - 0.006, 1.87, 0.19), plaster_surface(f"pier{side}"), f"pier{side}", chips=1))
        wedge = [Vector((side * x, y, z)) for x, y in ((0.93, 1.09), (0.93, 1.62), (0.4, 1.62), (0.4, 1.595)) for z in (-0.19, 0.19)]
        solids.append(solid(M["wear"](M["hull"](wedge), f"corbel{side}", (0.002, 0.006), tilt=0.02), plaster_surface(f"corbel{side}")))
        solids.append(ball((side * 0.66, 1.475, 0.19), 0.058, plaster_surface(f"boss{side}"), (1, 1, 0.30)))
        solids.append(ball((side * 0.66, 1.475, -0.19), 0.058, plaster_surface(f"boss-back{side}"), (1, 1, 0.30)))
    solids.append(slab((-0.91, 1.6, -0.19), (0.91, 1.835, 0.19), plaster_surface("lintel"), "lintel"))
    solids.append(slab((-1.2, 1.835, -0.2), (1.2, 1.9, 0.2), plaster_surface("cornice"), "cornice", chips=2))
    key = [Vector((x, y, z)) for y, wide in ((1.60, 0.075), (1.84, 0.115)) for x in (-wide, wide) for z in (-0.2, 0.2)]
    solids.append(solid(M["wear"](M["hull"](key), "keystone", (0.003, 0.008)), plaster_surface("keystone")))
    return solids


def amphora(scale=1.0, key="amphora", at=(0, 0, 0), handles=True):
    profile = [(0.050, 0.0), (0.075, 0.008), (0.070, 0.030), (0.10, 0.075), (0.165, 0.19), (0.198, 0.29), (0.20, 0.345), (0.178, 0.405), (0.115, 0.465), (0.080, 0.50), (0.072, 0.555), (0.098, 0.60), (0.098, 0.62)]
    place = Matrix.Translation(at) @ Matrix.Scale(scale, 4)
    solids = [solid(lathe(profile, 24), plaster_surface(key, seam=0), place, 0.010)]
    if handles:
        for side in (-1, 1):
            path = [(side * 0.078, 0.575, 0), (side * 0.110, 0.562, 0), (side * 0.117, 0.50, 0), (side * 0.124, 0.43, 0)]
            for k, (a, b) in enumerate(zip(path, path[1:])):
                solids.append(bar(a, b, 0.016, 0.016, 7, plaster_surface(f"handle{side}{k}"), 0.008))
    return solids


def mask():
    """A quiet face in relief on a round plate."""
    plate = lathe([(0.0, 0.0), (0.225, 0.0), (0.240, 0.012), (0.240, 0.028), (0.222, 0.040), (0.0, 0.040)], 28)
    solids = [solid(plate, plaster_surface("plate"), Matrix.Rotation(math.pi / 2, 4, "X"), 0.010)]
    white = plaster_surface("mask", amplitude=0.0015)
    face = bmesh.new()
    bmesh.ops.create_icosphere(face, subdivisions=4, radius=1)
    for v in face.verts:
        x, y, z = v.co
        depth = max(z, -0.05) * 0.085
        gauss = lambda cx, cy, wx, wy: math.exp(-(((x - cx) / wx) ** 2) - ((y - cy) / wy) ** 2)
        if z > 0:
            depth += 0.030 * gauss(0, -0.05, 0.13, 0.26) + 0.018 * gauss(0, -0.20, 0.17, 0.11)  # the nose
            depth -= 0.018 * (gauss(-0.36, 0.13, 0.21, 0.12) + gauss(0.36, 0.13, 0.21, 0.12))  # the eyes' hollows
            depth += 0.010 * (gauss(-0.36, 0.11, 0.13, 0.065) + gauss(0.36, 0.11, 0.13, 0.065))  # their lids
            depth += 0.012 * gauss(0, -0.46, 0.24, 0.055) + 0.011 * gauss(0, -0.57, 0.20, 0.055) - 0.007 * gauss(0, -0.515, 0.28, 0.022)  # the lips
            depth += 0.012 * gauss(0, -0.80, 0.2, 0.13)  # the chin
        v.co = Vector((x * 0.135 * (1 - 0.16 * max(-y, 0) ** 2), y * 0.185, depth))
    solids.append(solid(face, white, Matrix.Translation((0, 0, 0.034)), 0.006))
    return solids


def shelf():
    """A plank on two brackets with what was cast last: a small urn, a cone, a ball and a block."""
    solids = [plank((-0.55, 0.0, 0.13), (0.55, 0.0, 0.13), 0.24, 0.03, "shelf", wood="walnut")]
    for x in (-0.42, 0.42):
        solids.append(plank((x, -0.20, 0.022), (x, -0.012, 0.022), 0.035, 0.035, f"cleat{x}", up=(0, 0, 1), wood="walnut"))
        solids.append(plank((x, -0.17, 0.035), (x, -0.02, 0.20), 0.030, 0.030, f"strut{x}", wood="walnut"))
    solids += amphora(0.52, "urn", (-0.34, 0.015, 0.13))
    solids.append(solid(lathe([(0.082, 0.0), (0.082, 0.014), (0.0, 0.25)], 18), plaster_surface("cone"), Matrix.Translation((-0.06, 0.015, 0.12)), 0.010))
    solids.append(ball((0.17, 0.095, 0.14), 0.080, plaster_surface("ball"), edge=0.010))
    solids.append(slab((0.31, 0.015, 0.06), (0.46, 0.165, 0.21), plaster_surface("block"), "block", frame=HERE, fine=0.010))
    return solids


# ---------------------------------------------------------------- wood

def crate():
    """A slatted crate in its frame, a brace across each side, iron at its corners."""
    solids = []
    quarter = [Matrix.Rotation(k * math.pi / 2, 4, "Y") for k in range(4)]
    boards = M["timber_surface"]("pine", "crate-boards", planks=(1, 0.146), amplitude=0.004)
    solids.append(solid(M["hull"](M["box_points"]((0.93, 0.94, 0.93), (0, 0.5, 0))), boards))
    for k, turn in enumerate(quarter):
        def framed(a, b, width, depth, key, up=(0, 0, 1)):
            one = plank(a, b, width, depth, f"crate-{key}-{k}", up)
            one.frame = turn @ one.frame
            return one
        solids.append(framed((-0.5, 0.055, 0.455), (0.39, 0.055, 0.455), 0.11, 0.09, "low"))
        solids.append(framed((-0.5, 0.945, 0.455), (0.39, 0.945, 0.455), 0.11, 0.09, "high"))
        solids.append(framed((-0.445, 0.11, 0.455), (-0.445, 0.89, 0.455), 0.11, 0.088, "post"))
        solids.append(framed((-0.37, 0.16, 0.474), (0.37, 0.84, 0.474), 0.095, 0.03, "brace"))
        for y in (0.055, 0.945):
            strap = slab((-0.5, y - 0.032, 0.496), (-0.36, y + 0.032, 0.502), iron(f"strap{k}{y}"), f"strap{k}{y}", (0.0005, 0.001), frame=turn, fine=0.008)
            strap.low = False
            solids.append(strap)
            for x in (-0.465, -0.395):
                nail = ball((x, y, 0.500), 0.011, iron(f"nail{k}{y}{x}"), (1, 1, 0.5), 0.005)
                nail.low, nail.frame = False, turn @ nail.frame
                solids.append(nail)
    return solids


def board(variant):
    return [plank((-1, -0.025, 0), (1, -0.025, 0), 0.236, 0.05, f"board-{variant}", wood="walnut", edge=(0.001, 0.004))]


def bracket():
    solids = [plank((0, -0.62, 0.045), (0, 0, 0.045), 0.09, 0.09, "wall-post", up=(0, 0, 1), wood="walnut"), plank((0, -0.05, 0.0), (0, -0.05, 0.80), 0.09, 0.10, "arm", wood="walnut"),
              plank((0, -0.54, 0.07), (0, -0.09, 0.64), 0.075, 0.08, "strut", wood="walnut")]
    for y in (-0.52, -0.10):
        solids.append(bar((0, y, 0.085), (0, y, 0.10), 0.016, 0.012, 8, iron(f"bolt{y}"), 0.006))
    return solids


def door_frame():
    half, tall = 0.475, 1.85
    solids = []
    for side in (-1, 1):
        solids.append(plank((side * (half + 0.05), 0.16, 0.035), (side * (half + 0.05), tall, 0.035), 0.10, 0.07, f"jamb{side}", up=(0, 0, 1), wood="walnut"))
        solids.append(slab((side * (half + 0.05) - 0.062, 0, 0), (side * (half + 0.05) + 0.062, 0.16, 0.085), M["timber_surface"]("walnut", f"plinth{side}"), f"plinth{side}"))
    solids.append(plank((-half - 0.12, tall + 0.055, 0.04), (half + 0.12, tall + 0.055, 0.04), 0.11, 0.08, "head", up=(0, 0, 1), wood="walnut"))
    solids.append(plank((-half - 0.16, tall + 0.13, 0.055), (half + 0.16, tall + 0.13, 0.055), 0.04, 0.11, "drip", up=(0, 0, 1), wood="walnut"))
    solids.append(plank((-half, 0.012, 0.05), (half, 0.012, 0.05), 0.12, 0.024, "sill", wood="walnut"))
    return solids


def window_frame():
    solids = [plank((-0.08, -0.04, 0.02), (1.08, -0.04, 0.02), 0.20, 0.08, "sill", wood="walnut"), plank((-0.08, 1.04, 0.0), (1.08, 1.04, 0.0), 0.14, 0.08, "lintel", wood="walnut")]
    for x in (-0.04, 1.04):
        solids.append(plank((x, 0, -0.01), (x, 1, -0.01), 0.08, 0.12, f"jamb{x}", up=(0, 0, 1), wood="walnut"))
    return solids


def window_leaf():
    solids = [plank((0.03, 0.005, 0), (0.03, 0.995, 0), 0.055, 0.036, "stile", up=(0, 0, 1), wood="pine"), plank((0.468, 0.005, 0), (0.468, 0.995, 0), 0.055, 0.036, "stile2", up=(0, 0, 1), wood="pine")]
    for k in range(10):
        y = 0.055 + k * 0.099
        solids.append(plank((0.05, y, 0), (0.45, y, 0), 0.055, 0.010, f"louvre{k}", up=(0, 0.75, 0.66), wood="pine"))
    for y in (0.16, 0.84):
        solids.append(slab((0.0, y - 0.018, 0.017), (0.13, y + 0.018, 0.022), iron(f"hinge{y}"), f"hinge{y}", (0.0005, 0.001), fine=0.008))
    return solids


def tools():
    """Rasps, loops, a mallet and calipers on a board."""
    solids = [plank((-0.42, 0.0, 0.012), (0.42, 0.0, 0.012), 0.46, 0.022, "tool-board", up=(0, 0, 1), wood="walnut"), plank((-0.40, 0.155, 0.034), (0.40, 0.155, 0.034), 0.03, 0.03, "rack", up=(0, 0, 1), wood="pine")]
    for k, (x, long, kind) in enumerate(((-0.34, 0.30, "loop"), (-0.25, 0.26, "rasp"), (-0.17, 0.32, "loop"), (-0.08, 0.28, "blade"), (0.02, 0.30, "rasp"))):
        top = 0.185
        handle = [(0.006, 0.0), (0.012, 0.01), (0.014, 0.05), (0.009, 0.10), (0.011, 0.125), (0.0, 0.13)]
        solids.append(solid(lathe(handle, 8), turned_wood(f"handle{k}", "honey"), Matrix.Translation((x, top - 0.12, 0.052)), 0.006))
        tip = top - long
        if kind == "loop":
            solids.append(bar((x, top - 0.12, 0.052), (x, tip + 0.03, 0.052), 0.004, 0.004, 6, iron(f"shank{k}"), 0.006))
            solids.append(hoop((x, tip + 0.012, 0.052), 0.020, 0.0035, (0, 0, 1), iron(f"loop{k}"), 12))
        else:
            wide = 0.011 if kind == "rasp" else 0.017
            solids.append(slab((x - wide, tip, 0.048), (x + wide, top - 0.12, 0.056), iron(f"blade{k}"), f"blade{k}", (0.0005, 0.002), fine=0.006))
    solids.append(solid(lathe([(0.013, 0), (0.017, 0.10), (0.013, 0.20)], 10), turned_wood("mallet-handle"), Matrix.Translation((0.17, -0.12, 0.06)), 0.008))
    solids.append(solid(lathe([(0.040, 0.0), (0.050, 0.008), (0.056, 0.10), (0.046, 0.115)], 14), turned_wood("mallet", "pine"), Matrix.Translation((0.17, 0.07, 0.065)), 0.008))
    for side in (-1, 1):
        points = [(0.32, 0.165, 0.050), (0.32 + side * 0.062, 0.02, 0.050), (0.32 + side * 0.012, -0.135, 0.050)]
        for k, (a, b) in enumerate(zip(points, points[1:])):
            solids.append(bar(a, b, 0.007, 0.005 if k else 0.007, 6, brass(f"caliper{side}{k}"), 0.006))
    solids.append(ball((0.32, 0.165, 0.054), 0.013, brass("pivot"), (1, 1, 0.6), 0.005))
    return solids


# ---------------------------------------------------------------- lamps and their gear

def shade(y, key, wide=0.115, metal=brass):
    """A small dished reflector and its socket, under a bulb at ``y``."""
    return [solid(lathe([(0.014, y - 0.150), (0.026, y - 0.140), (0.030, y - 0.090), (0.024, y - 0.078), (0.028, y - 0.066), (0.028, y - 0.058)], 14), metal(f"{key}-socket"), edge=0.005),
            solid(lathe([(0.028, y - 0.100), (wide * 0.75, y - 0.088), (wide, y - 0.066), (wide, y - 0.060), (wide * 0.72, y - 0.078), (0.028, y - 0.090)], 22), metal(f"{key}-dish"), edge=0.007)]


def stand(height):
    """A lamp on a cast foot. Its bulb is the game's; nothing here may stand in its light, so the lamp is slim."""
    key = f"stand{height}"
    foot = [(0.20, 0.0), (0.21, 0.008), (0.21, 0.020), (0.185, 0.032), (0.10, 0.046), (0.055, 0.062), (0.036, 0.085), (0.030, 0.12)]
    solids = [solid(lathe(foot, 28), iron(f"{key}-foot"))]
    for k in range(3):
        turn = math.tau * (k + 0.5) / 3
        solids.append(ball((0.165 * math.sin(turn), 0.018, 0.165 * math.cos(turn)), 0.026, brass(f"{key}-toe{k}"), (1, 0.7, 1), 0.006))
    solids.append(bar((0, 0.10, 0), (0, height - 0.13, 0), 0.017, 0.013, 10, iron(f"{key}-pole")))
    knots = [0.22, height * 0.56] if height > 1 else [0.20]
    for y in knots:
        solids.append(solid(lathe([(0.018, -0.030), (0.030, -0.018), (0.034, 0.0), (0.030, 0.018), (0.018, 0.030)], 12), brass(f"{key}-knot{y:.2f}"), Matrix.Translation((0, y, 0)), 0.005))
    if height > 1:  # the grip by which it is dragged
        solids.append(hoop((0, 1.0, 0.0), 0.075, 0.009, (0, 1, 0), brass(f"{key}-grip"), 18))
        for turn in range(3):
            out = Vector((math.sin(turn * math.tau / 3), 0, math.cos(turn * math.tau / 3)))
            solids.append(bar(Vector((0, 1.0, 0)), Vector((0, 1.0, 0)) + out * 0.075, 0.006, 0.006, 6, brass(f"{key}-spoke{turn}"), 0.006))
    return solids + shade(height, key)


def lantern():
    solids = [solid(lathe([(0.105, 0.0), (0.122, 0.006), (0.122, 0.022), (0.105, 0.034), (0.050, 0.040), (0.036, 0.075), (0.024, 0.085), (0.0, 0.085)], 20), brass("lantern-base"), edge=0.006),
              solid(lathe([(0.112, 0.285), (0.122, 0.291), (0.118, 0.300), (0.062, 0.330), (0.050, 0.350), (0.0, 0.358)], 20), brass("lantern-cap"), edge=0.006)]
    for k in range(4):
        turn = math.tau * (k + 0.5) / 4
        x, z = 0.108 * math.sin(turn), 0.108 * math.cos(turn)
        solids.append(bar((x, 0.02, z), (x, 0.296, z), 0.0055, 0.0055, 6, brass(f"lantern-rod{k}"), 0.006))
    solids.append(hoop((0, 0.372, 0), 0.055, 0.0055, (0, 0, 1), iron("lantern-ring"), 16))
    return solids


def lamp_head():
    """Hung over its bulb: the reflector throws its light down and out."""
    cap = [(0.172, 0.030), (0.178, 0.036), (0.165, 0.066), (0.120, 0.112), (0.062, 0.140), (0.030, 0.150), (0.026, 0.190), (0.0, 0.196)]
    return [solid(lathe(cap, 24), brass("head"), edge=0.007), solid(lathe([(0.0, 0.060), (0.020, 0.062), (0.022, 0.140)], 12), iron("head-socket"), edge=0.006)]


def crank():
    """The box whose wheel moves a lamp on its mast or rail."""
    boards = M["timber_surface"]("walnut", "crank-box", planks=(2, 0.093), amplitude=0.003)
    upright = Matrix(((0, -1, 0, 0), (1, 0, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1)))
    solids = [solid(M["wear"](M["hull"](M["box_points"]((0.92, 0.27, 0.27), (0.50, 0, 0))), "crank-box", (0.003, 0.008)), boards, upright),
              slab((-0.16, 0, -0.16), (0.16, 0.05, 0.16), iron("crank-foot"), "crank-foot", (0.002, 0.005)), slab((-0.155, 0.955, -0.155), (0.155, 0.995, 0.155), iron("crank-top"), "crank-top", (0.002, 0.006))]
    axle = Vector((0, 0.76, 0))
    solids.append(bar(axle + Vector((0, 0, 0.12)), axle + Vector((0, 0, 0.235)), 0.022, 0.018, 10, iron("crank-axle"), 0.006))
    solids.append(hoop(axle + Vector((0, 0, 0.205)), 0.165, 0.013, (0, 0, 1), brass("crank-wheel"), 28))
    for k in range(5):
        out = Vector((math.sin(k * math.tau / 5), math.cos(k * math.tau / 5), 0))
        solids.append(bar(axle + Vector((0, 0, 0.205)), axle + Vector((0, 0, 0.205)) + out * 0.163, 0.011, 0.008, 6, brass(f"crank-spoke{k}"), 0.007))
    knob = axle + Vector((0.117, 0.117, 0.205))
    solids.append(bar(knob, knob + Vector((0, 0, 0.075)), 0.013, 0.017, 10, turned_wood("knob"), 0.006))
    solids.append(solid(lathe([(0.016, 0.0), (0.020, 0.01), (0.010, 0.05), (0.022, 0.085), (0.0, 0.105)], 10), brass("crank-finial"), Matrix.Translation((0, 0.995, 0)), 0.006))
    return solids


def pole():
    return [bar((0, 0, 0), (0, 1, 0), 0.026, 0.026, 12, iron("pole"))]


def rail_bar():
    return [bar((0, 0, 0), (1, 0, 0), 0.021, 0.021, 10, iron("rail"))]


def hanger():
    """Thick enough to be read as what holds the rail, from across the room."""
    return [bar((0, 0.02, 0), (0, 1, 0), 0.020, 0.020, 10, iron("rod")), hoop((0, 0, 0), 0.034, 0.013, (1, 0, 0), brass("eye"), 14)]


# ---------------------------------------------------------------- lamps that move by themselves
# Each shows how it goes: wheels on a rail between two buffers, a lamp and its counterweight on one cord, a rod on a knife
# edge, a drum with one window. Whatever moves is a piece of its own.

HANGS = 0.17


def rail_stop():
    """A turned buffer with a leather face, clamped on the rail."""
    along = Matrix.Rotation(-math.pi / 2, 4, "Z")
    solids = [solid(lathe([(0.030, -0.028), (0.036, -0.022), (0.036, 0.022), (0.030, 0.028)], 14), brass("stop-clamp"), along, 0.005)]
    solids.append(slab((-0.018, 0.0, -0.012), (0.018, 0.075, 0.012), iron("stop-ear"), "stop-ear", (0.001, 0.003), fine=0.006))
    solids.append(ball((0, 0.082, 0), 0.020, brass("stop-knob"), edge=0.005))
    return solids


def hung_lamp(key):
    """The reflector over a flame at the origin, its stem up to where it hangs."""
    cap = [(0.172, 0.022), (0.178, 0.028), (0.166, 0.054), (0.122, 0.092), (0.060, 0.116), (0.030, 0.124), (0.024, 0.150), (0.0, 0.152)]
    return [solid(lathe(cap, 24), brass(f"{key}-cap"), edge=0.007), solid(lathe([(0.0, 0.056), (0.020, 0.058), (0.022, 0.118)], 12), iron(f"{key}-socket"), edge=0.006)]


def trolley_lamp():
    """Two wheels on the rail between cheeks, the lamp hanging under it."""
    solids = hung_lamp("trolley")
    wheel = [(0.030, -0.016), (0.052, -0.014), (0.052, -0.010), (0.040, -0.007), (0.040, 0.007), (0.052, 0.010), (0.052, 0.014), (0.030, 0.016)]
    across = Matrix.Rotation(math.pi / 2, 4, "X")
    axles = HANGS + 0.021 + 0.040
    for x in (-0.095, 0.095):
        solids.append(solid(lathe(wheel, 20), brass(f"trolley-wheel{x}"), Matrix.Translation((x, axles, 0)) @ across, 0.005))
        solids.append(bar((x, axles, -0.040), (x, axles, 0.040), 0.010, 0.010, 8, iron(f"trolley-axle{x}"), 0.005))
    for z in (-0.031, 0.031):
        cheek = M["hull"]([Vector((x, y, z + dz)) for dz in (-0.005, 0.005) for x, y in ((-0.125, axles + 0.018), (0.125, axles + 0.018), (-0.125, axles - 0.018), (0.125, axles - 0.018), (-0.030, 0.128), (0.030, 0.128))])
        solids.append(solid(M["wear"](cheek, f"cheek{z}", (0.0008, 0.002), tilt=0.0), iron(f"trolley-cheek{z}"), edge=0.006))
    solids.append(slab((-0.035, 0.122, -0.036), (0.035, 0.142, 0.036), iron("trolley-yoke"), "trolley-yoke", (0.001, 0.003), fine=0.006))
    return solids


def clockwork():
    """A tall case with a dial, behind it the spring that moves a lamp. The key is a piece of its own."""
    boards = M["timber_surface"]("walnut", "clockwork-case", planks=(2, 0.105), amplitude=0.003)
    upright = Matrix(((0, -1, 0, 0), (1, 0, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1)))
    case = M["wear"](M["hull"](M["box_points"]((0.86, 0.29, 0.25), (0.49, 0, 0))), "clockwork-case", (0.003, 0.008))
    solids = [solid(case, boards, upright)]
    timber = lambda key: M["timber_surface"]("walnut", key)
    solids.append(slab((-0.18, 0, -0.16), (0.18, 0.07, 0.16), timber("clock-foot"), "clock-foot", (0.003, 0.008)))
    solids.append(slab((-0.165, 0.07, -0.145), (0.165, 0.095, 0.145), timber("clock-foot2"), "clock-foot2", (0.003, 0.006)))
    solids.append(slab((-0.18, 0.915, -0.16), (0.18, 0.95, 0.16), timber("clock-head"), "clock-head", (0.003, 0.008)))
    solids.append(slab((-0.155, 0.95, -0.135), (0.155, 0.995, 0.135), timber("clock-top"), "clock-top", (0.004, 0.010)))
    front = Matrix.Rotation(math.pi / 2, 4, "X")
    dial = Matrix.Translation((0, 0.72, 0.122))
    solids.append(solid(lathe([(0.0, 0.0), (0.118, 0.0), (0.118, 0.010), (0.112, 0.016), (0.104, 0.016), (0.100, 0.010), (0.0, 0.010)], 32), brass("dial"), dial @ front, 0.006))
    for k in range(12):  # an iron mark for each hour
        out = Vector((math.sin(k * math.tau / 12), math.cos(k * math.tau / 12), 0))
        solids.append(bar(Vector((0, 0.72, 0.134)) + out * 0.076, Vector((0, 0.72, 0.134)) + out * (0.096 if k % 3 else 0.100), 0.0035 if k % 3 else 0.006, 0.0035 if k % 3 else 0.006, 6, iron(f"dial{k}"), 0.005))
    solids.append(bar((0, 0.72, 0.12), (0, 0.72, 0.148), 0.020, 0.016, 12, iron("dial-square"), 0.005))
    # The barrel's plate below, with its screws.
    solids.append(slab((-0.085, 0.24, 0.120), (0.085, 0.50, 0.130), brass("plate"), "plate", (0.001, 0.003), fine=0.006))
    for x in (-0.068, 0.068):
        for y in (0.257, 0.483):
            solids.append(ball((x, y, 0.131), 0.009, iron(f"screw{x}{y}"), (1, 1, 0.5), 0.004))
    for side in (-1, 1):  # what it is carried by
        solids.append(bar((side * 0.150, 0.60, -0.05), (side * 0.150, 0.60, 0.05), 0.010, 0.010, 8, iron(f"clock-handle{side}"), 0.006))
    return solids


def clockwork_key():
    """A winged key as large as a hand, so that one sees it turn."""
    solids = [bar((0, 0, -0.045), (0, 0, 0.050), 0.013, 0.013, 10, iron("key-shaft"), 0.005), solid(lathe([(0.018, -0.012), (0.024, 0.0), (0.018, 0.012)], 12), brass("key-hub"), Matrix.Translation((0, 0, 0.050)) @ Matrix.Rotation(math.pi / 2, 4, "X"), 0.005)]
    for side in (-1, 1):
        solids.append(hoop((side * 0.068, 0, 0.050), 0.042, 0.010, (0, 0, 1), brass(f"key-wing{side}"), 20))
        solids.append(bar((side * 0.015, 0, 0.050), (side * 0.032, 0, 0.050), 0.010, 0.010, 8, brass(f"key-neck{side}"), 0.005))
    return solids


def hoist_pulley():
    """A beam with two sheaves, the cord over both."""
    solids = [slab((-0.10, -0.045, -0.035), (0.52, 0.0, 0.035), M["timber_surface"]("walnut", "hoist-beam"), "hoist-beam", (0.002, 0.006))]
    sheave = [(0.030, -0.016), (0.072, -0.014), (0.076, -0.010), (0.062, 0.0), (0.076, 0.010), (0.072, 0.014), (0.030, 0.016)]
    across = Matrix.Rotation(math.pi / 2, 4, "X")
    for x, inwards in ((0.0, 1), (0.42, -1)):
        middle = x + inwards * 0.066
        solids.append(solid(lathe(sheave, 24), brass(f"sheave{x}"), Matrix.Translation((middle, -0.125, 0)) @ across, 0.005))
        solids.append(bar((middle, -0.125, -0.030), (middle, -0.125, 0.030), 0.010, 0.010, 8, iron(f"sheave-pin{x}"), 0.005))
        for z in (-0.026, 0.026):
            solids.append(slab((middle - 0.018, -0.150, z - 0.004), (middle + 0.018, -0.040, z + 0.004), iron(f"sheave-cheek{x}{z}"), f"cheek{x}{z}", (0.0006, 0.002), fine=0.006))
    solids.append(bar((0.066, -0.060, 0), (0.354, -0.060, 0), 0.006, 0.006, 6, rope("hoist-over"), 0.006))
    return solids


def rope(key):
    """Hemp, laid in three strands; along whatever axis it is longest the twist is only a tint."""
    def surface(p, n, convex):
        fine = H["fbm"](p, 120.0, 2, seeded("rope", key))
        twist = 0.5 + 0.5 * np.sin((p[:, 1] + p[:, 0]) * 380.0 + 3 * np.arctan2(n[:, 2], n[:, 0] + n[:, 1]))
        return 0.0006 * twist, M["mix"]((0.33, 0.24, 0.14), (0.62, 0.49, 0.31), np.clip(0.2 + 0.6 * twist + 0.4 * fine, 0, 1)), np.full(len(p), 0.95), np.zeros(len(p))
    return surface


def hoist_lamp():
    solids = hung_lamp("hoist")
    solids.append(hoop((0, HANGS - 0.004, 0), 0.016, 0.005, (0, 0, 1), iron("hoist-eye"), 14))
    # The fork that keeps it from turning on its cord.
    solids.append(bar((0, 0.135, 0), (0, 0.135, -0.105), 0.009, 0.008, 8, iron("hoist-arm"), 0.005))
    solids.append(hoop((0, 0.135, -0.12), 0.018, 0.006, (0, 1, 0), brass("hoist-ring"), 14))
    return solids


def hoist_weight():
    """A cast iron weight, as heavy as the lamp."""
    body = [(0.0, -0.30), (0.062, -0.298), (0.072, -0.288), (0.072, -0.110), (0.060, -0.085), (0.026, -0.068), (0.018, -0.040), (0.0, -0.038)]
    return [solid(lathe(body, 20), iron("weight")), solid(lathe([(0.072, -0.225), (0.0755, -0.221), (0.0755, -0.177), (0.072, -0.173)], 20), brass("weight-band"), edge=0.005), hoop((0, -0.018, 0), 0.018, 0.006, (0, 0, 1), iron("weight-eye"), 14)]


def hoist_stop():
    return [solid(lathe([(0.020, -0.020), (0.034, -0.014), (0.036, 0.0), (0.030, 0.014), (0.016, 0.020)], 16), brass("hoist-stop"), edge=0.005), ball((0, -0.030, 0), 0.017, brass("hoist-stop-knob"), edge=0.005)]


def pendulum_pivot():
    """A bracket from the ceiling, two cheeks and the pin the rod swings on."""
    solids = [slab((-0.10, 0.165, -0.08), (0.10, 0.20, 0.08), iron("pivot-plate"), "pivot-plate", (0.002, 0.005))]
    for z in (-0.045, 0.045):
        cheek = M["hull"]([Vector((x, y, z + dz)) for dz in (-0.007, 0.007) for x, y in ((-0.060, 0.17), (0.060, 0.17), (-0.026, -0.018), (0.026, -0.018), (0, -0.032))])
        solids.append(solid(M["wear"](cheek, f"pivot-cheek{z}", (0.001, 0.003), tilt=0.0), iron(f"pivot-cheek{z}"), edge=0.006))
    solids.append(bar((0, 0, -0.068), (0, 0, 0.068), 0.014, 0.014, 12, brass("pivot-pin"), 0.005))
    for z in (-0.068, 0.068):
        solids.append(ball((0, 0, z), 0.020, brass(f"pivot-nut{z}"), (1, 1, 0.7), 0.005))
    return solids


def pendulum_lamp():
    """A heavy ring about the lamp's stem, as a pendulum's bob."""
    solids = hung_lamp("pendulum")
    solids.append(solid(lathe([(0.020, 0.112), (0.074, 0.118), (0.086, 0.136), (0.074, 0.154), (0.020, 0.160)], 24), brass("bob"), edge=0.006))
    solids.append(bar((0, 0.150, 0), (0, HANGS + 0.03, 0), 0.018, 0.013, 10, iron("bob-neck"), 0.005))
    return solids


def lantern_housing():
    """A drum of sheet iron with one window; inside it is brass, so its open side is seen from afar."""
    half = 0.95  # what the window is wide to either side (radians)
    solids = []
    def wall(radius, thick, y0, y1, surface, key, edge):
        bm, rows, count = bmesh.new(), [], 24
        for i in range(count + 1):
            turn = half + (math.tau - 2 * half) * i / count
            rows.append([bm.verts.new((r * math.sin(turn), y, r * math.cos(turn))) for r, y in ((radius, y0), (radius, y1), (radius - thick, y1), (radius - thick, y0))])
        for a, b in zip(rows, rows[1:]):
            for k in range(4):
                bm.faces.new((a[k], b[k], b[(k + 1) % 4], a[(k + 1) % 4]))
        bm.faces.new(rows[0][::-1])
        bm.faces.new(rows[-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        return solid(bm, surface, edge=edge)
    solids.append(wall(0.150, 0.006, -0.165, 0.165, iron("housing"), "housing", 0.005))
    solids.append(wall(0.143, 0.005, -0.160, 0.160, brass("housing-inside"), "housing-inside", 0.005))
    for side in (-1, 1):  # the window's posts
        x, z = 0.148 * math.sin(side * half), 0.148 * math.cos(half)
        solids.append(bar((x, -0.17, z), (x, 0.17, z), 0.010, 0.010, 8, brass(f"housing-post{side}"), 0.005))
    solids.append(solid(lathe([(0.0, -0.205), (0.060, -0.200), (0.160, -0.182), (0.166, -0.174), (0.160, -0.164), (0.0, -0.164)], 28), brass("housing-floor"), edge=0.006))
    solids.append(solid(lathe([(0.0, 0.164), (0.160, 0.164), (0.172, 0.172), (0.160, 0.184), (0.085, 0.215), (0.050, 0.222), (0.046, 0.236), (0.022, 0.244), (0.016, 0.275), (0.0, 0.277)], 28), brass("housing-roof"), edge=0.006))
    solids.append(solid(lathe([(0.0, -0.165), (0.045, -0.160), (0.040, -0.120), (0.020, -0.105), (0.012, -0.065), (0.0, -0.062)], 14), iron("housing-burner"), edge=0.005))
    return solids


# ---------------------------------------------------------------- things that move by themselves
# What moves a cast shows how: wheels on a track between two buffers, a wheel head in a ring of marks, a board on four ropes.
# The casts stand on the deck; the clockwork that drives it is the lamps'.

def frieze():
    """A slab of frieze on its foot: a scroll between two fillets, the same on both sides."""
    solids = [slab((-0.55, 0.0, -0.24), (0.55, 0.075, 0.24), plaster_surface("frieze-foot"), "frieze-foot", chips=1), slab((-0.52, 0.075, -0.19), (0.52, 0.13, 0.19), plaster_surface("frieze-foot2"), "frieze-foot2")]
    solids.append(slab((-1.085, 0.12, -0.075), (1.085, 0.985, 0.075), plaster_surface("frieze-slab"), "frieze-slab", chips=1))
    for y0, y1, key in ((0.12, 0.215, "low"), (0.885, 1.0, "high")):
        solids.append(slab((-1.1, y0, -0.11), (1.1, y1, 0.11), plaster_surface(f"frieze-{key}"), f"frieze-{key}", chips=2))
    for side in (-1, 1):
        for k in range(4):  # a running scroll: a coil, a bud in its eye, a leaf to the next
            x, turn = -0.81 + 0.54 * k, 1 if k % 2 else -1
            face = side * 0.078
            coil = plaster_surface(f"coil{side}{k}")
            solids += [hoop((x, 0.55, face), 0.175, 0.026, (0, 0, 1), coil, 28, low=False), hoop((x, 0.55, face), 0.177, 0.026, (0, 0, 1), coil, 16, high=False)]
            solids += carved((x, 0.55, face), 0.085, plaster_surface(f"bud{side}{k}"), (1, 1, 0.34))
            for petal in range(5):
                a = math.tau * petal / 5
                solids.append(ball((x + 0.108 * math.sin(a), 0.55 + 0.108 * math.cos(a), face), 0.036, plaster_surface(f"petal{side}{k}{petal}"), (1, 1, 0.5), low=False))
            if k < 3:
                solids += carved((x + 0.27, 0.55 + turn * 0.175, face), 0.10, plaster_surface(f"leaf{side}{k}"), (0.75, 1.0, 0.26))
                solids.append(ball((x + 0.27, 0.55 - turn * 0.19, face), 0.06, plaster_surface(f"leaflet{side}{k}"), (0.8, 1.0, 0.35), low=False))
    return solids


def wing():
    """A cast of a wing, spread, on a socle: three rows of feathers under a strong upper edge."""
    solids = [slab((-0.30, 0.0, -0.30), (0.30, 0.10, 0.30), plaster_surface("wing-foot"), "wing-foot", chips=1), slab((-0.255, 0.10, -0.255), (0.255, 0.40, 0.255), plaster_surface("wing-die"), "wing-die", chips=1),
              slab((-0.30, 0.40, -0.30), (0.30, 0.50, 0.30), plaster_surface("wing-cap"), "wing-cap", chips=1)]
    core = M["hull"]([Vector((x, y, z)) for x, y in ((-0.24, 0.49), (0.295, 0.495), (1.292, 1.492), (1.196, 1.70), (-0.24, 0.98)) for z in (-0.045, 0.045)])
    solids.append(solid(M["wear"](core, "wing-core", (0.004, 0.012), tilt=0.02), plaster_surface("wing-core")))
    # The upper edge: a rounded bone from root to tip.
    solids.append(bar((-0.205, 0.955, 0), (1.165, 1.655, 0), 0.062, 0.045, 14, plaster_surface("wing-bone")))
    solids += [ball((-0.19, 0.93, 0), 0.066, plaster_surface("wing-shoulder")), ball((1.17, 1.652, 0), 0.047, plaster_surface("wing-tip"))]
    # Feathers hang from the edge down to the lower outline, longest at the tip.
    def edges(x):
        upper = 0.94 + (x + 0.25) / 1.45 * 0.72
        lower = 0.51 if x < 0.29 else 0.51 + (x - 0.29)
        return upper, lower
    for side in (-1, 1):
        for row, (start, stop, count, off) in enumerate(((0.62, 1.0, 11, 0.050), (0.34, 0.72, 10, 0.060), (0.08, 0.44, 9, 0.068))):
            for k in range(count):
                x = -0.17 + 1.36 * (k + 0.5) / count
                upper, lower = edges(x)
                tall = upper - lower
                if tall < 0.12:
                    continue
                y0, y1 = upper - stop * tall, upper - start * tall
                wide = 0.62 * 1.36 / count
                solids += carved((x, (y0 + y1) / 2, side * off), 1.0, plaster_surface(f"quill{side}{row}{k}"), (wide, (y1 - y0) / 2 + 0.012, 0.020))
    return solids


def cart():
    """A low flat waggon for casts: planks on a frame, four flanged wheels between its beams, iron straps at the corners."""
    x, z, top = CART
    solids = []
    for k in range(7):  # the planks lie across
        a = -x + 0.012 + k * (2 * x - 0.024) / 7
        b = a + (2 * x - 0.024) / 7 - 0.006
        solids.append(slab((a, top - 0.045, -z), (b, top, z), M["timber_surface"]("honey", f"cart-plank{k}"), f"cart-plank{k}", (0.002, 0.006)))
    for side in (-1, 1):
        solids.append(plank((-x, 0.135, side * (z - 0.035)), (x, 0.135, side * (z - 0.035)), 0.07, 0.12, f"cart-beam{side}", wood="walnut"))
        solids.append(slab((side * (x - 0.035) - 0.035, 0.075, -z + 0.07), (side * (x - 0.035) + 0.035, 0.195, z - 0.07), M["timber_surface"]("walnut", f"cart-end{side}"), f"cart-end{side}", (0.003, 0.007)))
        solids.append(slab((side * (x - 0.004) - 0.004, 0.10, -0.16), (side * (x - 0.004) + 0.004, 0.17, 0.16), brass(f"cart-buffer{side}"), f"cart-buffer{side}", (0.001, 0.002), fine=0.006))
        for end in (-1, 1):
            axle = Matrix.Translation((end * 0.48, 0.095, side * 0.36)) @ Matrix.Rotation(math.pi / 2, 4, "X")
            wheel = [(0.020, -0.030), (0.094, -0.028), (0.094, -0.018), (0.076, -0.012), (0.076, 0.024), (0.030, 0.030)] if side > 0 else [(0.030, -0.030), (0.076, -0.024), (0.076, 0.012), (0.094, 0.018), (0.094, 0.028), (0.020, 0.030)]
            solids.append(solid(lathe(wheel, 24), iron(f"cart-wheel{side}{end}"), axle, 0.008))
            # The journal through the beam, where a passer-by sees the wheel is.
            solids.append(solid(lathe([(0.0, -0.012), (0.048, -0.012), (0.052, -0.004), (0.030, 0.006), (0.0, 0.010)], 16), brass(f"cart-hub{side}{end}"), Matrix.Translation((end * 0.48, 0.115, side * (z - 0.004))) @ Matrix.Rotation(side * math.pi / 2, 4, "X"), 0.006))
            solids.append(slab((end * (x - 0.075) - 0.075, 0.08, side * (z - 0.001) - 0.003), (end * (x - 0.075) + 0.075, 0.19, side * (z - 0.001) + 0.003), iron(f"cart-strap{side}{end}"), f"cart-strap{side}{end}", (0.0008, 0.002), fine=0.008))
    return solids


def cradle():
    """A board on four ropes: planks on two bearers, an iron eye at each corner."""
    x, z, top = CRADLE
    solids = []
    for k in range(5):
        a = -z + k * 2 * z / 5
        solids.append(plank((-x, top - 0.022, a + z / 5), (x, top - 0.022, a + z / 5), 2 * z / 5 - 0.006, 0.044, f"cradle-plank{k}", wood="honey"))
    for side in (-1, 1):
        solids.append(slab((side * 0.62 - 0.05, 0.0, -z), (side * 0.62 + 0.05, top - 0.044, z), M["timber_surface"]("walnut", f"cradle-bearer{side}"), f"cradle-bearer{side}", (0.003, 0.007)))
        for end in (-1, 1):
            solids.append(hoop((side * 0.70, top - 0.003, end * 0.50), 0.020, 0.008, (1, 0, 0), iron(f"cradle-eye{side}{end}"), 14))
            solids.append(slab((side * 0.70 - 0.04, top - 0.002, end * 0.50 - 0.035), (side * 0.70 + 0.04, top + 0.006, end * 0.50 + 0.035), iron(f"cradle-plate{side}{end}"), f"cradle-plate{side}{end}", (0.0008, 0.002), fine=0.008))
    return solids


def cradle_frame():
    """What the four ropes run over: two rollers between two cheeks."""
    solids = []
    for side in (-1, 1):
        solids.append(plank((-0.80, 0.075, side * 0.58), (0.80, 0.075, side * 0.58), 0.05, 0.15, f"frame-cheek{side}", wood="walnut"))
        solids.append(bar((side * 0.655, 0.03, -0.60), (side * 0.655, 0.03, 0.60), 0.042, 0.042, 16, turned_wood(f"roller{side}", "honey"), 0.010))
        for end in (-1, 1):
            solids.append(solid(lathe([(0.030, -0.014), (0.060, -0.012), (0.060, -0.006), (0.047, 0.0), (0.060, 0.006), (0.060, 0.012), (0.030, 0.014)], 18), brass(f"groove{side}{end}"), Matrix.Translation((side * 0.655, 0.03, end * 0.50)) @ Matrix.Rotation(math.pi / 2, 4, "X"), 0.006))
    return solids


def beam():
    return [plank((0, 0.09, 0), (1, 0.09, 0), 0.14, 0.18, "joist", wood="walnut", edge=(0.001, 0.006))]


def table():
    """A sculptor's wheel: a heavy foot, a head that runs in it, and a brass pointer on its edge that shows how it stands."""
    radius, top = TABLE
    solids = [solid(lathe([(0.60, 0.0), (0.62, 0.010), (0.62, 0.045), (0.595, 0.060), (0.595, 0.118), (0.62, 0.130), (0.62, 0.145)], 40), iron("table-foot"))]
    solids.append(solid(lathe([(0.60, 0.140), (0.705, 0.148), (0.72, 0.160), (0.72, 0.226), (0.708, 0.240), (0.0, 0.240)], 48), M["timber_surface"]("honey", "table-top", planks=(2, 0.18), amplitude=0.002), edge=0.013))
    solids.append(solid(lathe([(0.715, 0.176), (0.7265, 0.180), (0.7265, 0.206), (0.715, 0.210)], 48), brass("table-band"), edge=0.010))
    for k in range(8):
        turn = math.tau * k / 8
        solids.append(ball((0.612 * math.sin(turn), 0.088, 0.612 * math.cos(turn)), 0.022, brass(f"table-stud{k}"), (1, 1, 1), 0.007))
    point = M["hull"]([Vector(p) for p in ((-0.05, 0.236, 0.56), (0.05, 0.236, 0.56), (0.0, 0.236, 0.715), (-0.05, 0.248, 0.56), (0.05, 0.248, 0.56), (0.0, 0.248, 0.715))])
    solids.append(solid(point, brass("table-pointer"), edge=0.006))
    return solids


def table_base():
    """A ring in the floor about the wheel's foot; every eighth of a turn has its mark, the first a long one."""
    bm, rows, count = bmesh.new(), [], 64
    for i in range(count):
        a = math.tau * i / count
        rows.append([bm.verts.new((r * math.sin(a), y, r * math.cos(a))) for r, y in ((0.76, 0.0), (0.76, 0.012), (0.98, 0.012), (0.99, 0.0))])
    for i in range(count):
        for k in range(4):
            bm.faces.new((rows[i][k], rows[(i + 1) % count][k], rows[(i + 1) % count][(k + 1) % 4], rows[i][(k + 1) % 4]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    solids = [solid(bm, iron("table-ring"))]
    for k in range(8):
        place = Matrix.Rotation(math.tau * k / 8, 4, "Y")
        long, wide = (0.18, 0.030) if k == 0 else (0.12, 0.016)
        solids.append(slab((-wide, 0.010, 0.965 - long), (wide, 0.020, 0.965), brass(f"table-mark{k}"), f"table-mark{k}", (0.001, 0.002), frame=place, fine=0.006))
    return solids


def track_bar():
    return [slab((0, 0.012, z - 0.020), (1, 0.040, z + 0.020), worn(f"track{z}"), f"track{z}", (0.001, 0.003)) for z in (-0.36, 0.36)]


def sleeper():
    return [plank((0, 0.008, -0.50), (0, 0.008, 0.50), 0.13, 0.016, "sleeper", wood="honey", edge=(0.001, 0.004))]


def track_stop():
    """A low buffer across the rails, sprung in the middle, where the cart's own plate meets it."""
    solids = [slab((-0.16, 0.0, -0.44), (-0.08, 0.13, 0.44), M["timber_surface"]("walnut", "stop-timber"), "stop-timber", (0.003, 0.008))]
    solids.append(solid(lathe([(0.030, -0.09), (0.030, -0.030), (0.062, -0.022), (0.066, -0.006), (0.050, 0.0), (0.0, 0.0)], 18), brass("stop-pad"), Matrix.Translation((0, 0.105, 0)) @ Matrix.Rotation(-math.pi / 2, 4, "Z"), 0.006))
    for z in (-0.36, 0.36):
        solids.append(slab((-0.175, 0.0, z - 0.035), (-0.065, 0.142, z + 0.035), iron(f"stop-shoe{z}"), f"stop-shoe{z}", (0.001, 0.003), fine=0.008))
    return solids


def turntable():
    plate = [(1.06, 0.0), (1.10, 0.006), (1.10, 0.022), (1.07, 0.030), (0.0, 0.030)]
    solids = [solid(lathe(plate, 48), iron("turntable"))]
    solids.append(hoop((0, 0.028, 0), 0.96, 0.009, (0, 1, 0), brass("track"), 48))
    for k in range(8):  # a notch for each place it stops at
        turn = k * math.tau / 8
        solids.append(ball((1.02 * math.sin(turn), 0.030, 1.02 * math.cos(turn)), 0.022, brass(f"notch{k}"), (1, 0.45, 1), 0.007))
    return solids


def pull():
    solids = [solid(lathe([(0.105, 0.0), (0.11, 0.010), (0.10, 0.022), (0.045, 0.040), (0.034, 0.075)], 20), iron("pull-foot"), edge=0.008), bar((0, 0.05, 0), (0, 0.93, 0), 0.017, 0.013, 10, iron("pull-rod"))]
    solids.append(bar((-0.13, 0.94, 0), (0.13, 0.94, 0), 0.014, 0.014, 8, turned_wood("pull-grip-core"), 0.006))
    solids.append(solid(lathe([(0.012, -0.13), (0.020, -0.12), (0.016, 0.0), (0.020, 0.12), (0.012, 0.13)], 10), turned_wood("pull-grip"), Matrix.Translation((0, 0.94, 0)) @ Matrix.Rotation(math.pi / 2, 4, "Z"), 0.006))
    solids.append(ball((0, 0.94, 0), 0.028, brass("pull-knob"), edge=0.006))
    return solids


# ---------------------------------------------------------------- the armour, plain

def armour_stand():
    timber = lambda key: M["timber_surface"]("walnut", key)
    return [slab((-0.28, 0.0, -0.22), (0.28, 0.06, 0.22), timber("armour-foot"), "armour-foot", (0.003, 0.008)), bar((0, 0.05, 0), (0, 1.5, 0), 0.032, 0.026, 12, turned_wood("armour-post", "walnut")),
            bar((-0.2, 1.33, 0), (0.2, 1.33, 0), 0.027, 0.027, 10, turned_wood("armour-arms", "walnut"))]


def armour_legs():
    solids = []
    for side in (-1, 1):
        at, key = Matrix.Translation((side * 0.13, 0, 0)), f"leg{side}"
        solids.append(solid(lathe([(0.055, 0.06), (0.052, 0.12), (0.078, 0.28), (0.062, 0.40), (0.064, 0.46), (0.080, 0.62), (0.080, 0.755), (0.066, 0.760)], 18), steel(key), at))
        solids.append(ball((side * 0.13, 0.43, 0.012), 0.073, steel(f"{key}-knee"), (1, 0.85, 1)))
        solids.append(bar((side * 0.13 - 0.078, 0.43, 0), (side * 0.13 + 0.078, 0.43, 0), 0.020, 0.020, 10, brass(f"{key}-pin")))
        shoe = M["hull"]([Vector((side * 0.13 + x * wide, y, z)) for y, z, wide in ((0, -0.085, 0.045), (0, 0.10, 0.070), (0, 0.235, 0.030), (0.04, 0.235, 0.025), (0.098, 0.05, 0.050), (0.098, -0.06, 0.045)) for x in (-1, 1)])
        solids.append(solid(M["wear"](shoe, f"{key}-shoe", (0.002, 0.006), tilt=0.0), steel(f"{key}-shoe")))
    return solids


def armour_breast():
    lames = [(0.256, 0.0), (0.260, 0.010), (0.236, 0.075), (0.242, 0.080), (0.216, 0.140), (0.222, 0.145), (0.200, 0.200)]
    chest = [(0.198, 0.195), (0.212, 0.260), (0.244, 0.400), (0.250, 0.460), (0.222, 0.540), (0.130, 0.620), (0.120, 0.660)]
    solids = [solid(lathe(lames, 28, OVAL), steel("fauld")), solid(lathe(chest, 28, OVAL), steel("breast")), solid(lathe([(0.200, 0.186), (0.208, 0.192), (0.208, 0.210), (0.200, 0.216)], 28, OVAL), brass("waist"))]
    solids.append(solid(lathe([(0.121, 0.630), (0.130, 0.636), (0.130, 0.652), (0.119, 0.658)], 20, OVAL), brass("collar")))
    for side in (-1, 1):
        solids += [ball((side * 0.265, 0.485, 0), 0.10, steel(f"pauldron{side}"), (0.93, 1.25, 1.26)), ball((side * 0.29, 0.405, 0), 0.07, steel(f"pauldron-low{side}"), (0.95, 0.85, 1.45))]
    return solids


def armour_helm():
    solids = [solid(lathe([(0.146, 0.0), (0.152, 0.006), (0.168, 0.100), (0.170, 0.250), (0.140, 0.315), (0.080, 0.356), (0.0, 0.360)], 24), steel("helm"))]
    dark = lambda p, n, convex: (np.zeros(len(p)), np.tile((0.02, 0.02, 0.022), (len(p), 1)), np.full(len(p), 0.9), np.zeros(len(p)))
    for side in (-1, 1):  # the slit one would look out of, and the ridge between
        solids.append(bar((side * 0.012, 0.212, 0.170), (side * 0.122, 0.212, 0.117), 0.015, 0.015, 8, dark, 0.004))
    solids += [bar((0, 0.02, 0.150), (0, 0.27, 0.169), 0.009, 0.009, 8, brass("ridge"), 0.004), hoop((0, 0.262, 0), 0.164, 0.007, (0, 1, 0), brass("brow"), 28), hoop((0, 0.010, 0), 0.147, 0.007, (0, 1, 0), brass("helm-rim"), 28)]
    return solids


def armour_shield():
    outline = [(0.0, 0.11), (0.245, 0.365), (0.388, 0.72), (0.388, 1.118)]
    plate = M["hull"]([Vector((x, y, z)) for x, y in mirrored(outline) for z in (-0.030, 0.030)])
    solids = [slab((-0.22, 0.0, -0.20), (0.22, 0.10, 0.20), M["timber_surface"]("walnut", "shield-foot"), "shield-foot", (0.003, 0.008)), solid(M["wear"](plate, "shield-plate", (0.002, 0.006), tilt=0.0), steel("shield"))]
    round_about = outline + [(-x, y) for x, y in outline[:0:-1]]
    for k, (a, b) in enumerate(zip(round_about, round_about[1:] + round_about[:1])):
        solids.append(bar((*a, 0), (*b, 0), 0.038, 0.038, 8, iron(f"shield-rim{k}")))
    for side in (-1, 1):
        for k, (x0, x1, y0, y1) in enumerate(((-0.035, 0.035, 0.20, 1.075), (-0.345, -0.036, 0.80, 0.87), (0.036, 0.345, 0.80, 0.87))):
            solids.append(slab((x0, y0, side * 0.036 - 0.009), (x1, y1, side * 0.036 + 0.009), brass(f"shield-cross{side}{k}"), f"shield-cross{side}{k}", (0.001, 0.003)))
    return solids


# ---------------------------------------------------------------- the lay figure

def limb(length, thick, thin, key):
    """A turned limb hanging from a ball at the origin."""
    joint = [(0.0, -thick), (thick * 0.62, -thick * 0.80), (thick * 0.95, -thick * 0.30), (thick * 0.95, thick * 0.30), (thick * 0.62, thick * 0.80), (0.0, thick)]
    body = [(thin * 0.80, -length), (thin, -length + 0.012), (thick * 0.88, -length * 0.45), (thick * 0.94, -length * 0.25), (thick * 0.66, -thick * 0.72)]
    return [solid(lathe(joint, 12), waxed(turned_wood(f"{key}-ball", "walnut"), 0.45), edge=0.005), solid(lathe(body, 14), waxed(turned_wood(key), 0.48), edge=0.005)]


def figure(part):
    wood = lambda key: waxed(turned_wood(key), 0.48)
    if part == "hips":
        return [solid(lathe([(0.030, -0.082), (0.080, -0.062), (0.112, -0.020), (0.116, 0.020), (0.098, 0.060), (0.062, 0.088), (0.046, 0.10)], 18, 0.74), wood("hips"), edge=0.006),
                ball((0, 0.105, 0), 0.050, waxed(turned_wood("waist", "walnut"), 0.45), edge=0.005)]
    if part == "chest":
        return [solid(lathe([(0.050, 0.095), (0.082, 0.112), (0.100, 0.175), (0.128, 0.265), (0.146, 0.325), (0.138, 0.365), (0.090, 0.392), (0.040, 0.400), (0.036, 0.432)], 20, 0.68), wood("chest"), edge=0.006)]
    if part == "head":
        bend = lambda v: (v.x, v.y, v.z * (1.06 if v.z < 0 else 1.0) + 0.006 * math.sin(max(v.y, 0) * 14))
        head = [(0.030, -0.030), (0.031, 0.028), (0.052, 0.036), (0.078, 0.070), (0.092, 0.118), (0.091, 0.155), (0.074, 0.198), (0.040, 0.222), (0.0, 0.228)]
        nose = M["hull"]([Vector(p) for p in ((-0.011, 0.090, 0.078), (0.011, 0.090, 0.078), (0.0, 0.092, 0.112), (0.0, 0.135, 0.090), (-0.006, 0.135, 0.080), (0.006, 0.135, 0.080))])
        return [solid(lathe(head, 20, 0.96, bend), wood("head"), edge=0.005), solid(nose, wood("nose"), edge=0.004)]
    if part == "hat":
        tip = Matrix.Translation((0, 0.17, 0)) @ Matrix.Rotation(0.10, 4, "X")
        def sag(v):  # the brim dips before and behind, the crown is pinched in front
            r = math.hypot(v.x, v.z)
            down = 0.024 * max(r - 0.115, 0) / 0.11 * math.cos(2 * math.atan2(v.x, v.z)) if r > 0.115 else 0
            pinch = 1 - 0.20 * M["smooth"](0.09, 0.18, v.y) * max(v.z, 0) / 0.11
            return (v.x * pinch, v.y - down - 0.020 * M["smooth"](0.15, 0.185, v.y) * math.exp(-(v.x / 0.03) ** 2), v.z)
        brim = [(0.112, -0.004), (0.226, -0.002), (0.232, 0.005), (0.226, 0.012), (0.112, 0.016)]
        crown = [(0.114, 0.0), (0.113, 0.055), (0.108, 0.115), (0.098, 0.162), (0.076, 0.184), (0.040, 0.186), (0.0, 0.180)]
        band = lambda p, n, convex: (0.0005 * H["fbm"](p, 90.0, 2, 5), np.tile(BAND, (len(p), 1)) * (1 + 0.3 * H["fbm"](p, 30.0, 2, 6))[:, None], np.full(len(p), 0.7), np.zeros(len(p)))
        return [solid(lathe(brim, 28, 1.0, sag), felt_surface, tip, 0.006), solid(lathe(crown, 24, 0.94, sag), felt_surface, tip, 0.006),
                solid(lathe([(0.1135, 0.014), (0.1175, 0.018), (0.1165, 0.050), (0.1125, 0.054)], 24, 0.94, sag), band, tip, 0.006)]
    if part == "scarf":
        wrap = [(0.046, -0.058), (0.080, -0.052), (0.098, -0.030), (0.092, -0.006), (0.098, 0.014), (0.078, 0.036), (0.046, 0.040)]
        lean = lambda v: (v.x, v.y - 0.10 * v.z, v.z)
        return [solid(lathe(wrap, 20, 0.94, lean), knit_surface(False), edge=0.005)]
    if part == "tail":
        bm = bmesh.new()
        rows = []
        for y, wide, z in ((0.02, 0.034, 0.0), (-0.10, 0.041, -0.004), (-0.22, 0.046, -0.014), (-0.34, 0.050, -0.030), (-0.46, 0.054, -0.050)):
            rows.append([bm.verts.new((x * wide, y, z + dz)) for x, dz in ((-1, -0.004), (-1, 0.004), (0, 0.011), (1, 0.004), (1, -0.004), (0, -0.009))])
        for upper, lower in zip(rows, rows[1:]):
            for i in range(6):
                bm.faces.new((upper[i], upper[(i + 1) % 6], lower[(i + 1) % 6], lower[i]))
        bm.faces.new(rows[0])
        bm.faces.new(rows[-1][::-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        return [solid(bm, knit_surface(True), edge=0.004)]
    if part == "arm":
        return limb(0.198, 0.044, 0.027, "arm")
    if part == "forearm":
        hand = lathe([(0.0, -0.272), (0.020, -0.264), (0.034, -0.236), (0.030, -0.208), (0.017, -0.188)], 12, 0.55)
        return [*limb(0.182, 0.035, 0.021, "forearm"), solid(hand, wood("hand"), edge=0.005)]
    if part == "thigh":
        return limb(0.300, 0.060, 0.036, "thigh")
    foot = M["hull"]([Vector((x * wide, y, z)) for y, z, wide in ((-0.37, -0.052, 0.034), (-0.37, 0.10, 0.046), (-0.37, 0.142, 0.026), (-0.335, 0.146, 0.022), (-0.318, 0.095, 0.036), (-0.292, 0.0, 0.026), (-0.31, -0.052, 0.028)) for x in (-1, 1)])
    return [*limb(0.318, 0.047, 0.027, "shin"), solid(M["wear"](foot, "foot", (0.004, 0.007), tilt=0.0), waxed(M["timber_surface"]("walnut", "foot", amplitude=0.0008), 0.45), edge=0.005)]


BUILD = {
    "drum": drum, "steps": steps, "hand": hand, "arch": arch, "amphora": amphora, "dress.mask": mask, "dress.shelf": shelf, "crate": crate, "ledge.bracket": bracket, "door.frame": door_frame,
    "window.frame": window_frame, "window.leaf": window_leaf, "window.pull": pull, "dress.tools": tools, "lamp.lantern": lantern, "lamp.head": lamp_head, "lamp.pole": pole, "crank": crank,
    "rail.stop": rail_stop, "trolley.lamp": trolley_lamp, "clockwork": clockwork, "clockwork.key": clockwork_key, "hoist.pulley": hoist_pulley, "hoist.lamp": hoist_lamp, "hoist.weight": hoist_weight, "hoist.stop": hoist_stop,
    "hoist.cord": lambda: [bar((0, 0, 0), (0, 1, 0), 0.007, 0.007, 8, rope("cord"))], "hoist.guide": lambda: [bar((0, 0, 0), (0, 1, 0), 0.010, 0.010, 8, iron("guide"))],
    "pendulum.pivot": pendulum_pivot, "pendulum.rod": lambda: [bar((0, 0, 0), (0, -1, 0), 0.013, 0.011, 8, iron("pendulum-rod"))], "pendulum.lamp": pendulum_lamp, "lantern.housing": lantern_housing,
    "frieze": frieze, "wing": wing, "cart": cart, "cradle": cradle, "cradle.frame": cradle_frame, "beam": beam, "table": table, "table.base": table_base, "track.bar": track_bar, "track.sleeper": sleeper, "track.stop": track_stop,
    "cradle.rope": lambda: [bar((0, 0, 0), (0, 1, 0), 0.014, 0.014, 10, rope("cradle-rope"))],
    "armour.stand": armour_stand, "armour.legs": armour_legs, "armour.breast": armour_breast, "armour.helm": armour_helm, "armour.shield": armour_shield,
    "rail.bar": rail_bar, "rail.hanger": hanger, "turntable": turntable, "lamp.stand": lambda: stand(1.6), "lamp.low": lambda: stand(0.6),
}


def solids_of(part, variant):
    solids = board(variant) if part == "floor.board" else figure(part.split(".")[1]) if part.startswith("figure.") else BUILD[part]()
    group = next(group for group, parts in GROUPS.items() if part in parts)
    for each in solids:
        each.edge = each.edge or EDGES[group]
    return solids


def info(name, group, part, variant, data):
    """What the descriptor says of a piece."""
    entry = {"name": name, "part": part, "variant": variant, "group": group, "triangles": len(data.polygons)}
    spec = PARTS.get(part)
    if spec is None:
        entry["collision"] = "none"
        entry["placement"] = "Hangs from its joint; the figure looks along +Z." if part.startswith("figure.") else PLACED[part]
        return entry
    boxes = spec["boxes"]
    entry["collisionProxies"] = [C["proxy"](f"{part}-{k}", "solid", box[::2], box[1::2]) for k, box in enumerate(boxes)]
    # A lamp's own stand casts nothing: it is slim, and stands under its light.
    entry["shadowHull"] = spec["casts"] if "casts" in spec else [corners(*box) for box in boxes]
    if "light" in spec:
        entry["light"] = spec["light"]
    return entry


# ---------------------------------------------------------------- the recipe

def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) != {"schemaVersion", "edge", "source"}:
        raise ValueError("shade-workshop arguments must be {schemaVersion: 1, edge, source}")
    if arguments["edge"] not in (256, 512, 1024, 2048):
        raise ValueError("shade-workshop edge must be 256, 512, 1024 or 2048")
    if arguments["source"] is not None and arguments["source"] not in [name for group in GROUPS for name, _, _ in piece_names(group)]:
        raise ValueError("shade-workshop source must be null or a piece")
    if set(inputs) != {"common", "highlow", "lodbake", "castle"}:
        raise ValueError("shade-workshop takes exactly the inputs 'common' (kit_common.py), 'highlow' (high_to_low.py), 'lodbake' (lod_bake.py) and 'castle' (siege_castle.py)")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use_modules(*(inputs.load_source(name) for name in ("common", "highlow", "lodbake", "castle")))
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    collection = bpy.context.scene.collection
    if arguments["source"] is not None:
        group, (name, part, variant) = next((g, piece) for g in GROUPS for piece in piece_names(g) if piece[0] == arguments["source"])
        _, objects = M["build_piece"](name, group, part, variant, 0, Vector((0, 0, 0)), collection, ATLAS, want_low=False)
        infos, bakes = [], []
    else:
        objects, infos, bakes = M["build_atlas"](ATLAS, arguments["edge"], collection)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True, export_normals=True, export_tangents=False,
        export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_image_format="AUTO",
        export_animations=False, export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": RECIPE, "material": MATERIAL, "unit": "meter", "axes": "right-handed-y-up", "joints": JOINTS, "pieces": infos, "bakes": bakes,
            "triangleCount": sum(len(obj.data.polygons) for obj in objects)}
