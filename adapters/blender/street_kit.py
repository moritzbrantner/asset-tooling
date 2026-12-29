"""The street kit (docs/street-kit.md): signals, lamps, signs, street furniture and trees of a German town, and the
surfaces its houses, roads and lawns are laid with.

The pieces share one atlas; the surfaces are pages of their own (street_surfaces.py), each on a quad that carries it.
Everything is made to be seen from above, from 60 m to a few kilometres.

Authored in glTF axes: metres, +Y up. The origin is on the ground at the foot of the piece; foundations and trunks reach
below it. +X is the way a signal, a sign and a lamp look; a signal's and a lamp's arm reaches along +Z, which is over the
road for somebody who comes towards the signal and has it on his right.

``arguments`` are ``piece`` and ``level``. The piece ``atlas`` is a card that holds the pieces' pages; every other piece
takes them back as the inputs ``colour`` and ``packed``, and a surface paints its own. ``base`` is railway_kit.py, whose
``Part`` collects and shades the faces, ``painter`` railway_atlas.py.
"""

import math

import bpy
import numpy as np
from mathutils import Vector

RECIPE = "street-kit-v1"
MATERIAL = "street"
EDGE, GUTTER = 1024, 8

# name: x, y, width, height in pixels from the top left, the metres it repeats at, roughness.
CELLS = {
    "leaf": (0, 0, 256, 256, 6.0, 0.95),
    "conifer": (256, 0, 256, 256, 6.0, 0.95),
    "bark": (512, 0, 128, 128, 4.0, 0.95),
    "leaf-light": (0, 256, 256, 256, 6.0, 0.95),
    "leaf-dark": (256, 256, 256, 256, 6.0, 0.95),
}
LIMITS = (20, 30, 40, 50, 60, 70, 80, 100, 120)
FACES = ("stop", "give-way", "priority", "crossing", "bus-stop", "cycle", *(f"limit-{limit}" for limit in LIMITS))
# name: x, y, width, height in pixels, roughness.
DECALS = {name: (index % 8 * 128, 512 + index // 8 * 128, 128, 128, 0.45) for index, name in enumerate(FACES)}
SWATCHES = (0, 896, 32, 32)  # x, y, patch edge, patches in a row
PAINTS = {
    "zinc": (0x9BA1A4, 0.45, 0.5),
    "zinc-dark": (0x5E6467, 0.5, 0.4),
    "signal-black": (0x1E2123, 0.6, 0.0),
    "signal-green": (0x35473F, 0.6, 0.0),
    "lens": (0x3A3D3F, 0.3, 0.0),
    "border": (0xE9E9E4, 0.6, 0.0),
    "lamp": (0xF4EFDC, 0.3, 0.0),
    "back": (0x8A9093, 0.6, 0.3),
    "wood": (0x8A6442, 0.8, 0.0),
    "iron": (0x3B4043, 0.55, 0.3),
    "bin": (0xC96A2B, 0.6, 0.0),
    "pane": (0x9FB2BA, 0.15, 0.0),
    "concrete": (0xB5B2AA, 0.9, 0.0),
    "hedge": (0x50663A, 0.95, 0.0),
    "white": (0xE9E9E4, 0.6, 0.0),
    "red": (0xB3261E, 0.5, 0.0),
}

B, C, S, P = {}, {}, {}, {}  # railway_kit.py, kit_common.py, street_surfaces.py, railway_atlas.py


def use(common, base, painter, surfaces):
    C.update({name: common[name] for name in common["NAMES"]})
    base["use_common"](common)
    base["use_atlas"]({"EDGE": EDGE, "GUTTER": GUTTER, "CELLS": CELLS, "DECALS": DECALS, "swatch": swatch})
    base["use_common"].__globals__["LOOSE"] = LOOSE
    surfaces["use"](common, painter)
    B.update(base)
    P.update(painter)
    S.update(surfaces)


# Leaves have no courses to continue: every facet takes a patch of its own.
LOOSE = ("leaf", "conifer", "leaf-light", "leaf-dark")


def swatch(name):
    index = (list(PAINTS) + list(CELLS)).index(name)
    x, y, edge, columns = SWATCHES
    return x + index % columns * edge, y + index // columns * edge, edge


# -- the atlas --------------------------------------------------------------------------------------------------------

LEAVES = {
    "leaf": ([0x4F6635, 0x5C743D, 0x698246, 0x778F52], 31),
    "leaf-light": ([0x71854A, 0x7F9354, 0x8DA05F, 0x9AAB6C], 47),
    "leaf-dark": ([0x3F5432, 0x4A613A, 0x566E43, 0x62794D], 53),
    "conifer": ([0x294332, 0x324F38, 0x3B5B3F, 0x446647], 61),
}

# A plain round hand: every figure as lines in a box one wide and two high, from its top left.
STROKES = {
    "0": [[(0.5, 0.0), (0.1, 0.35), (0.0, 1.0), (0.1, 1.65), (0.5, 2.0), (0.9, 1.65), (1.0, 1.0), (0.9, 0.35), (0.5, 0.0)]],
    "1": [[(0.15, 0.45), (0.6, 0.0), (0.6, 2.0)]],
    "2": [[(0.05, 0.45), (0.25, 0.08), (0.6, 0.0), (0.95, 0.3), (0.9, 0.75), (0.0, 2.0), (1.0, 2.0)]],
    "3": [[(0.05, 0.25), (0.45, 0.0), (0.9, 0.25), (0.85, 0.75), (0.4, 0.92), (0.95, 1.2), (0.95, 1.7), (0.5, 2.0), (0.0, 1.75)]],
    "4": [[(0.75, 2.0), (0.75, 0.0), (0.0, 1.35), (1.05, 1.35)]],
    "5": [[(0.9, 0.0), (0.15, 0.0), (0.08, 0.9), (0.55, 0.75), (0.95, 1.05), (0.95, 1.65), (0.5, 2.0), (0.0, 1.8)]],
    "6": [[(0.85, 0.05), (0.3, 0.45), (0.0, 1.2), (0.1, 1.75), (0.5, 2.0), (0.92, 1.75), (0.95, 1.25), (0.55, 0.95), (0.08, 1.2)]],
    "7": [[(0.0, 0.0), (1.0, 0.0), (0.35, 2.0)]],
    "8": [[(0.5, 0.92), (0.1, 0.6), (0.15, 0.15), (0.5, 0.0), (0.85, 0.15), (0.9, 0.6), (0.5, 0.92), (0.05, 1.3), (0.1, 1.8), (0.5, 2.0), (0.9, 1.8), (0.95, 1.3), (0.5, 0.92)]],
    "S": [[(0.95, 0.25), (0.5, 0.0), (0.05, 0.3), (0.1, 0.75), (0.9, 1.2), (0.95, 1.7), (0.5, 2.0), (0.02, 1.75)]],
    "T": [[(0.0, 0.0), (1.0, 0.0)], [(0.5, 0.0), (0.5, 2.0)]],
    "O": [[(0.5, 0.0), (0.05, 0.4), (0.0, 1.0), (0.05, 1.6), (0.5, 2.0), (0.95, 1.6), (1.0, 1.0), (0.95, 0.4), (0.5, 0.0)]],
    "P": [[(0.05, 2.0), (0.05, 0.0), (0.7, 0.0), (0.98, 0.3), (0.98, 0.75), (0.7, 1.05), (0.05, 1.05)]],
    "H": [[(0.05, 0.0), (0.05, 2.0)], [(0.95, 0.0), (0.95, 2.0)], [(0.05, 1.0), (0.95, 1.0)]],
}


def near(x, y, a, b):
    """How far pixels are from a line between two points."""
    ax, ay, bx, by = *a, *b
    length = (bx - ax) ** 2 + (by - ay) ** 2
    share = np.clip(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / max(length, 1e-9), 0, 1)
    return np.hypot(x - ax - share * (bx - ax), y - ay - share * (by - ay))


def write(image, x, y, text, tall, value, thick):
    """Puts a word in the middle of a face whose corners are at -1 and 1."""
    wide, gap = tall * 0.5, tall * 0.18
    left = -(len(text) * wide + (len(text) - 1) * gap) / 2
    for index, letter in enumerate(text):
        for line in STROKES[letter]:
            points = [(left + index * (wide + gap) + px * wide, -tall / 2 + py * tall / 2) for px, py in line]
            for a, b in zip(points, points[1:]):
                cover(image, np.clip((thick - near(x, y, a, b)) * 40, 0, 1), value)


def cover(image, share, value):
    image[:] = image * (1 - share[..., None]) + S["rgb"](value) * share[..., None]


def inside(x, y, corners):
    """How deep pixels lie within a convex outline that runs clockwise on the page."""
    depth = np.full_like(x, 9.0)
    for (ax, ay), (bx, by) in zip(corners, corners[1:] + corners[:1]):
        length = math.hypot(bx - ax, by - ay)
        depth = np.minimum(depth, ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / length)
    return depth


def face(name, size):
    """A sign's face; what lies outside its outline is never drawn."""
    t = (np.arange(size) + 0.5) / size * 2 - 1
    x, y = np.meshgrid(t, t)
    image = np.ones((size, size, 3)) * S["rgb"](0xF1F1EC)
    if name == "stop":
        cover(image, np.clip((inside(x, y, OCTAGON) + 0.02) * 60, 0, 1), 0xF1F1EC)
        cover(image, np.clip((inside(x, y, OCTAGON) - 0.07) * 60, 0, 1), 0xB3201A)
        write(image, x, y, "STOP", 0.62, 0xF1F1EC, 0.055)
    elif name == "give-way":
        cover(image, np.ones_like(x), 0xB3201A)
        cover(image, np.clip((inside(x, y, TRIANGLE) - 0.24) * 60, 0, 1), 0xF1F1EC)
    elif name == "priority":
        cover(image, np.clip((inside(x, y, DIAMOND) - 0.16) * 60, 0, 1), 0xF2B91E)
    elif name.startswith("limit-"):
        far = np.hypot(x, y)
        cover(image, np.clip((far - 0.72) * 60, 0, 1), 0xB3201A)
        cover(image, np.clip((far - 0.97) * 60, 0, 1), 0xF1F1EC)
        text = name.removeprefix("limit-")
        write(image, x, y, text, 0.86 if len(text) < 3 else 0.72, 0x17181A, 0.075 if len(text) < 3 else 0.06)
    elif name == "crossing":
        cover(image, np.clip((np.maximum(np.abs(x), np.abs(y)) < 0.93).astype(float), 0, 1), 0x1F4E96)
        cover(image, np.clip((inside(x, y, [(0.0, -0.72), (0.72, 0.62), (-0.72, 0.62)])) * 60, 0, 1), 0xF1F1EC)
        for line in ([(0.0, -0.18), (-0.04, 0.12)], [(-0.04, 0.12), (-0.24, 0.42)], [(-0.04, 0.12), (0.16, 0.42)], [(0.0, -0.1), (0.2, 0.08)], [(0.0, -0.1), (-0.2, 0.06)]):
            cover(image, np.clip((0.045 - near(x, y, *line)) * 40, 0, 1), 0x17181A)
        cover(image, np.clip((0.08 - np.hypot(x, y + 0.32)) * 40, 0, 1), 0x17181A)
        for bar in range(5):
            cover(image, ((np.abs(x - (bar - 2) * 0.24) < 0.07) & (y > 0.46) & (y < 0.58)).astype(float), 0x17181A)
    elif name == "bus-stop":
        far = np.hypot(x, y)
        cover(image, np.ones_like(x), 0x1E7A46)
        cover(image, np.clip((0.80 - far) * 60, 0, 1), 0xF2C62B)
        write(image, x, y, "H", 0.86, 0x1E7A46, 0.09)
    elif name == "cycle":
        cover(image, np.ones_like(x), 0x1F4E96)
        for middle in (-0.36, 0.36):
            cover(image, np.clip((0.045 - np.abs(np.hypot(x - middle, y - 0.18) - 0.26)) * 50, 0, 1), 0xF1F1EC)
        for line in ([(-0.36, 0.18), (-0.14, -0.22)], [(-0.14, -0.22), (0.26, -0.22)], [(0.26, -0.22), (0.02, 0.18)], [(0.02, 0.18), (-0.36, 0.18)], [(-0.2, -0.3), (0.02, 0.18)], [(0.22, -0.36), (0.36, 0.18)], [(0.14, -0.38), (0.32, -0.38)], [(-0.3, -0.32), (-0.1, -0.32)]):
            cover(image, np.clip((0.035 - near(x, y, *line)) * 50, 0, 1), 0xF1F1EC)
    return image


OCTAGON = [(math.cos(math.pi / 8 + k * math.pi / 4), math.sin(math.pi / 8 + k * math.pi / 4)) for k in range(8)]
TRIANGLE = [(-1.0, -0.82), (1.0, -0.82), (0.0, 0.91)]
DIAMOND = [(0.0, -1.0), (1.0, 0.0), (0.0, 1.0), (-1.0, 0.0)]
CIRCLE = [(math.cos(k * math.pi / 8), math.sin(k * math.pi / 8)) for k in range(16)]
SQUARE = [(-0.96, -0.96), (0.96, -0.96), (0.96, 0.96), (-0.96, 0.96)]


def pages():
    colour, packed = np.ones((EDGE, EDGE, 3)) * 0.4, np.ones((EDGE, EDGE, 3)) * np.array([1.0, 0.9, 0.0])
    for name, (x, y, width, height, _, roughness) in CELLS.items():
        size = width - 2 * GUTTER
        if name == "bark":
            inner = P["pick"]([0x4A3E33, 0x6B5B4A, 0x85745F], P["noise"](size, 6, 23, 3, (3, 1)))
        else:
            palette, seed = LEAVES[name]
            inner = P["leaves"](size, palette, seed)
        colour[y:y + height, x:x + width] = np.pad(inner, ((GUTTER, GUTTER), (GUTTER, GUTTER), (0, 0)), mode="wrap")
        packed[y:y + height, x:x + width, 1] = roughness
        sx, sy, edge = swatch(name)
        colour[sy:sy + edge, sx:sx + edge] = inner.mean((0, 1))
        packed[sy:sy + edge, sx:sx + edge, 1] = roughness
    for name, (x, y, width, height, roughness) in DECALS.items():
        colour[y:y + height, x:x + width] = np.pad(face(name, width - 2 * GUTTER), ((GUTTER, GUTTER), (GUTTER, GUTTER), (0, 0)), mode="edge")
        packed[y:y + height, x:x + width, 1] = roughness
    for name, (value, roughness, metal) in PAINTS.items():
        sx, sy, edge = swatch(name)
        colour[sy:sy + edge, sx:sx + edge] = S["rgb"](value)
        packed[sy:sy + edge, sx:sx + edge] = (1.0, roughness, metal)
    return C["make_image"](f"{MATERIAL}-colour", np.clip(colour, 0, 1), True), C["make_image"](f"{MATERIAL}-packed", packed[2::4, 2::4], False)


# -- signals, lamps and signs -----------------------------------------------------------------------------------------

LENS = 0.13
HEAD = 1.06


def signal_head(p, x, y, z):
    """Three lenses in a housing with a white border; its lowest edge at ``y``. Gives the lenses' middles, red first."""
    half = 0.19
    p.box((x - 0.16, y, z - half), (x + 0.10, y + HEAD, z + half), "signal-black", bottom=p.level < 1)
    if p.level < 1:
        # The board behind it, which makes the head stand out against the houses.
        p.box((x - 0.05, y - 0.09, z - half - 0.10), (x - 0.02, y + HEAD + 0.09, z + half + 0.10), "border", bottom=True)
        p.box((x - 0.018, y - 0.06, z - half - 0.07), (x - 0.012, y + HEAD + 0.06, z + half + 0.07), "signal-black")
    lenses = []
    for i in range(3):
        at = y + HEAD - 0.19 - i * 0.34
        lenses.append([round(x + 0.12, 4), round(at, 4), round(z, 4)])
        if p.level < 1:
            ring = [(x + 0.105, at + math.sin(-k * math.pi / 4) * LENS, z + math.cos(-k * math.pi / 4) * LENS) for k in range(8)]
            p.poly(ring if facing(ring) > 0 else ring[::-1], "lens")
            for a, b in (((at + 0.08, -0.155), (at + 0.165, -0.07)), ((at + 0.165, -0.07), (at + 0.165, 0.07)), ((at + 0.165, 0.07), (at + 0.08, 0.155))):
                hood = [(x + 0.10, a[0], z + a[1]), (x + 0.10, b[0], z + b[1]), (x + 0.27, b[0], z + b[1]), (x + 0.27, a[0], z + a[1])]
                p.poly(hood, "signal-black")
                p.poly(hood[::-1], "signal-black")
    return lenses


def facing(ring):
    a, b, c = (Vector(q) for q in ring[:3])
    return (b - a).cross(c - a).x


def signal_post(p):
    n = p.at(8, 4)
    p.lathe((0, -0.4, 0), (0, 9, 0), [(0, 0.10), (0.75, 0.10), (0.8, 0.06), (3.75, 0.055)], n, "zinc", last=True)
    lenses = signal_head(p, 0.16, 2.35, 0)
    if p.level < 1:
        # The button for people on foot.
        p.box((0.05, 0.85, -0.06), (0.14, 1.07, 0.06), "bin")
    return {"lenses": lenses}


REACH_OUT = 5.2


def signal_mast(p):
    """A head beside the road and one over it."""
    n = p.at(8, 4)
    p.lathe((0, -0.4, 0), (0, 9, 0), [(0, 0.16), (0.9, 0.15), (1.0, 0.10), (6.3, 0.08)], n, "zinc", last=True)
    p.tube((0, 5.75, 0), (0, 6.05, REACH_OUT), 0.06, p.at(6, 4), "zinc", True)
    if p.level < 1:
        p.tube((0, 4.9, 0), (0, 5.85, 1.6), 0.035, 5, "zinc")
    lenses = signal_head(p, 0.18, 2.35, 0)
    return {"lenses": lenses + signal_head(p, 0.12, 4.85, REACH_OUT - 0.35)}


def street_lamp(p):
    n = p.at(8, 4)
    p.lathe((0, -0.4, 0), (0, 9, 0), [(0, 0.11), (1.4, 0.10), (1.5, 0.075), (7.6, 0.05)], n, "zinc-dark")
    p.tube((0, 7.15, 0), (1.25, 7.5, 0), 0.04, p.at(5, 3), "zinc-dark")
    p.box((1.05, 7.44, -0.15), (1.95, 7.56, 0.15), "zinc-dark", bottom=False)
    p.poly([(1.1, 7.435, -0.12), (1.9, 7.435, -0.12), (1.9, 7.435, 0.12), (1.1, 7.435, 0.12)], "lamp")
    return {"light": [1.5, 7.43, 0]}


def path_lamp(p):
    p.lathe((0, -0.3, 0), (0, 9, 0), [(0, 0.08), (1.0, 0.07), (1.1, 0.045), (3.9, 0.04)], p.at(8, 4), "iron")
    p.lathe((0, 3.6, 0), (0, 9, 0), [(0, 0.10), (0.05, 0.16), (0.34, 0.20)], p.at(8, 5), "lamp")
    p.lathe((0, 3.94, 0), (0, 9, 0), [(0, 0.30), (0.12, 0.05), (0.16, 0.0)], p.at(8, 5), "iron", first=True)
    return {"light": [0, 3.8, 0]}


SIGNS = {
    "stop": (OCTAGON, 0.42, "stop"), "give-way": (TRIANGLE, 0.45, "give-way"), "priority": (DIAMOND, 0.42, "priority"),
    "crossing": (SQUARE, 0.32, "crossing"), "bus-stop": (CIRCLE, 0.32, "bus-stop"), "cycle": (CIRCLE, 0.30, "cycle"),
    **{f"limit-{limit}": (CIRCLE, 0.33, f"limit-{limit}") for limit in LIMITS},
}


def sign(name):
    outline, half, picture = SIGNS[name]

    def build(p):
        middle = 2.45
        p.lathe((-0.04, -0.3, 0), (-0.04, 9, 0), [(0, 0.032), (middle + half * 0.8 + 0.3, 0.032)], p.at(6, 3), "zinc", last=True)
        x, y, width, height, _ = DECALS[picture]
        corners = outline if p.level < 1 or len(outline) < 9 else outline[::2]
        front, back, uvs = [], [], []
        for u, w in corners:
            # Seen from +X the page's right is -Z.
            front.append(Vector((0.012, middle - w * half, -u * half)))
            back.append(Vector((-0.006, middle - w * half, -u * half)))
            inner = width - 2 * GUTTER
            uvs.append(((x + GUTTER + (u + 1) / 2 * inner) / EDGE, 1 - (y + GUTTER + (w + 1) / 2 * inner) / EDGE))
        if facing(front) < 0:
            front, uvs, back = front[::-1], uvs[::-1], back[::-1]
        p.add(front, [Vector((1, 0, 0))] * len(front), uvs)
        p.poly(back[::-1], "back")
        return {}
    return build


# -- furniture --------------------------------------------------------------------------------------------------------


def bench(p):
    """It looks to +X."""
    for i in range(p.at(3, 1)):
        wide = p.at(0.12, 0.42)
        p.box((-0.2 + i * 0.15, 0.42, -0.9), (-0.2 + i * 0.15 + wide, 0.46, 0.9), "wood")
    p.beam((-0.27, 0.55, 0), (-0.36, 0.9, 0), 1.8, 0.04, "wood")
    for z in (-0.7, 0.7):
        p.box((-0.24, -0.1, z - 0.03), (0.2, 0.42, z + 0.03), "iron")
    return {}


def bin_(p):
    p.lathe((0, 0, 0), (0, 1, 0), [(0, 0.2), (0.85, 0.24), (0.95, 0.2), (0.96, 0.0)], p.at(10, 5), "bin")
    return {}


def bollard(p):
    p.lathe((0, -0.2, 0), (0, 1, 0), [(0, 0.07), (1.0, 0.07), (1.05, 0.05), (1.06, 0.0)], p.at(8, 4), "white")
    if p.level < 1:
        p.lathe((0, 0.62, 0), (0, 1, 0), [(0, 0.073), (0.12, 0.073)], 8, "red")
    return {}


def shelter(p):
    """A bus stop's: open to +X, its panes behind and at the ends."""
    for z in (-2.0, 2.0):
        for x in (-0.6, 0.6):
            p.box((x - 0.04, -0.2, z - 0.04), (x + 0.04, 2.35, z + 0.04), "zinc-dark")
    p.box((-0.85, 2.35, -2.25), (0.95, 2.47, 2.25), "zinc", bottom=True)
    p.box((-0.61, 0.3, -1.95), (-0.59, 2.2, 1.95), "pane")
    for z in (-2.0, 2.0):
        p.box((-0.55, 0.3, z - 0.01), (0.55, 2.2, z + 0.01), "pane")
    p.box((-0.52, 0.42, -1.2), (-0.12, 0.48, 1.2), "wood")
    for z in (-1.0, 1.0):
        p.box((-0.35, 0.0, z - 0.03), (-0.28, 0.42, z + 0.03), "zinc-dark")
    return {}


def cycle_stand(p):
    """Hoops for bicycles in a row along Z, a metre apart."""
    for i in range(5):
        z = i - 2.0
        for a, b in (((-0.4, -0.1), (-0.4, 0.8)), ((-0.4, 0.8), (0.4, 0.8)), ((0.4, 0.8), (0.4, -0.1))):
            p.tube((*a, z), (*b, z), 0.025, p.at(5, 3), "zinc")
    return {}


# -- green ------------------------------------------------------------------------------------------------------------


def broadleaf(high, blobs, cell, key, trunk=0.32):
    """railway_kit.py's broad-leaved tree in a leaf of its own."""
    def build(p):
        if p.level < 2:
            p.lathe((0, -0.8, 0), (0, 30, 0), [(0, trunk * 1.5), (1.1, trunk), (high * 0.55, trunk * 0.7)], p.at(6, 4), "bark")
        crown = Vector((0, high * 0.5, 0))
        whole = [(0, high * 0.62, 0, max(abs(b[0]) + b[3] for b in blobs) * 0.92, high * 0.37)]
        for i, (x, y, z, r, tall) in enumerate(blobs if p.level < 1 else blobs[:3] if p.level < 2 else whole):
            grow = p.at(1.0, 1.14, 1.0)
            p.ball((x, y, z), (r * grow, tall * grow, r * grow), p.at(9, 6, 5), p.at(5, 3, 3), cell, (key, i), 0.12 if p.level < 2 else 0.0, crown=(x * 0.35, crown.y - 1, z * 0.35))
        return {"crown": [0, round(high * 0.62, 3), 0]}
    return build


def hedge(p):
    """Two metres along Z, clipped."""
    p.box((-0.38, -0.2, -1.0), (0.38, 1.15, 1.0), "hedge" if p.level else "leaf-dark")
    return {}


def bush(key, size):
    def build(p):
        p.ball((0, size * 0.34, 0), (size * 0.62, size * 0.55, size * 0.62), p.at(8, 5), p.at(4, 2), "leaf-dark" if key == "bush-1" else "leaf", (key, 0), 0.16, low=-0.7, crown=(0, 0, 0))
        if p.level < 1:
            p.ball((size * 0.45, size * 0.2, size * 0.2), (size * 0.42, size * 0.38, size * 0.42), 6, 3, "leaf-dark" if key == "bush-1" else "leaf", (key, 1), 0.16, low=-0.6, crown=(0, 0, 0))
        return {}
    return build


# -- surfaces ---------------------------------------------------------------------------------------------------------


def surface(name):
    """A quad a repeat wide, looking up, that carries a page."""
    def build(p):
        half = (S["BAYS"] * S["BAY"] if name == "facades" else S["TILES"][name][1]) / 2
        p.add([Vector((-half, 0, half)), Vector((half, 0, half)), Vector((half, 0, -half)), Vector((-half, 0, -half))], [Vector((0, 1, 0))] * 4, [(0, 0), (1, 0), (1, 1), (0, 1)])
        if name == "facades":
            return {"storey": S["STOREY"], "bay": S["BAY"], "bays": S["BAYS"], "rows": list(S["FACADES"])}
        return {"repeat": S["TILES"][name][1]}
    return build


def surface_pages(name):
    if name == "facades":
        colour, packed = S["facades"]()
        size = (colour.shape[1], colour.shape[0])
        assert size == (2048, 2048), size
        return C["make_image"](f"{MATERIAL}-facades-colour", colour, True), C["make_image"](f"{MATERIAL}-facades-packed", packed, False)
    return C["make_image"](f"{MATERIAL}-{name}-colour", np.clip(S["tile"](name), 0, 1), True), None


def surface_material(name, images):
    made = bpy.data.materials.new(f"{MATERIAL}-{name}")
    made.use_nodes = True
    made.use_backface_culling = True
    nodes, links = made.node_tree.nodes, made.node_tree.links
    shader = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
    page = nodes.new("ShaderNodeTexImage")
    page.image = images[0]
    links.new(page.outputs["Color"], shader.inputs["Base Color"])
    shader.inputs["Metallic"].default_value = 0.0
    if images[1]:
        packed = nodes.new("ShaderNodeTexImage")
        packed.image = images[1]
        split = nodes.new("ShaderNodeSeparateColor")
        links.new(packed.outputs["Color"], split.inputs["Color"])
        links.new(split.outputs["Green"], shader.inputs["Roughness"])
        links.new(split.outputs["Blue"], shader.inputs["Metallic"])
    else:
        shader.inputs["Roughness"].default_value = S["TILES"][name][2]
    return made


# -- the pieces -------------------------------------------------------------------------------------------------------

SURFACES = ("facades", "roof-tiles", "roof-flat", "asphalt", "paving", "setts", "grass")
BUILDERS = {
    "signal.post": signal_post, "signal.mast": signal_mast,
    "lamp.street": street_lamp, "lamp.path": path_lamp,
    **{f"sign.{name}": sign(name) for name in SIGNS},
    "bench": bench, "bin": bin_, "bollard": bollard, "shelter": shelter, "cycle-stand": cycle_stand,
    "tree.linden": broadleaf(13.0, [(0.2, 8.6, 0, 3.4, 4.0), (-2.1, 6.4, 1.1, 2.5, 2.5), (2.2, 6.8, -0.9, 2.5, 2.6), (0.3, 6.0, -2.2, 2.3, 2.2), (0.6, 6.2, 2.3, 2.2, 2.1)], "leaf", "linden"),
    "tree.maple": broadleaf(10.5, [(0, 6.6, 0.2, 3.8, 3.1), (2.4, 5.3, 1.3, 2.3, 1.9), (-2.4, 5.5, -1.0, 2.4, 2.0), (0.4, 5.1, -2.5, 2.1, 1.8)], "leaf-dark", "maple"),
    "tree.birch": broadleaf(12.0, [(0, 8.0, 0, 1.9, 3.8), (0.8, 6.0, 0.7, 1.7, 2.4), (-0.9, 5.6, -0.6, 1.6, 2.3)], "leaf-light", "birch", 0.18),
    "tree.young": broadleaf(6.5, [(0, 4.5, 0, 1.5, 1.8), (0.5, 3.9, 0.4, 1.1, 1.2), (-0.5, 3.8, -0.4, 1.1, 1.2)], "leaf-light", "young", 0.09),
    "bush-1": bush("bush-1", 1.7), "bush-2": bush("bush-2", 1.2), "hedge": hedge,
    **{f"surface.{name}": surface(name) for name in SURFACES},
}
CONIFERS = {"tree.pine": (14.5, 3.4, 4, "pine"), "tree.spruce": (11.0, 2.9, 3, "spruce")}
PIECES = (*BUILDERS, *CONIFERS)


def material(images):
    made = B["material"](images)
    made.name = MATERIAL
    return made


def build(piece, collection, level, images, location=(0, 0, 0), yaw=0.0):
    """One piece as one mesh object at ``location`` (glTF axes)."""
    part = B["Part"](level)
    make = B["conifer"](*CONIFERS[piece]) if piece in CONIFERS else BUILDERS[piece]
    info = make(part) or {}
    if piece.startswith("surface."):
        name = piece.removeprefix("surface.")
        paint = surface_material(name, surface_pages(name))
        obj = part.mesh(f"street.{piece}", paint, collection, 0.01, None)
    else:
        paint = bpy.data.materials.get(MATERIAL) or material(images)
        obj = part.mesh(f"street.{piece}", paint, collection, 5.0 if piece.startswith("tree") else 1.5, 0.0)
    obj.location = C["to_blender"](location)
    obj.rotation_euler = (0, 0, math.radians(yaw))
    return obj, info


def card(collection, images):
    part = B["Part"](0)
    part.add([Vector((0, 0, 0)), Vector((1, 0, 0)), Vector((1, 1, 0)), Vector((0, 1, 0))], [Vector((0, 0, 1))] * 4, [(0, 0), (1, 0), (1, 1), (0, 1)])
    return part.mesh("street.atlas", material(images), collection, 1.0, None)


def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) != {"schemaVersion", "piece", "level"}:
        raise ValueError("street-kit arguments must be {schemaVersion: 1, piece, level}")
    piece = arguments["piece"]
    if piece != "atlas" and piece not in PIECES:
        raise ValueError(f"street-kit piece must be atlas or one of {', '.join(PIECES)}")
    if arguments["level"] not in (0, 1, 2):
        raise ValueError("street-kit level must be 0, 1 or 2")
    wanted = {"common", "base", "painter", "surfaces"} | (set() if piece == "atlas" or piece.startswith("surface.") else {"colour", "packed"})
    if set(inputs) != wanted:
        raise ValueError(f"street-kit piece {piece} takes the inputs {', '.join(sorted(wanted))}")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use(*(inputs.load_source(name) for name in ("common", "base", "painter", "surfaces")))
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    piece, level = arguments["piece"], arguments["level"]
    collection, info = bpy.context.scene.collection, {}
    if piece == "atlas":
        obj = card(collection, pages())
    else:
        images = None
        if "colour" in inputs:
            images = [bpy.data.images.load(str(inputs[name])) for name in ("colour", "packed")]
            images[0].name, images[1].name = f"{MATERIAL}-colour", f"{MATERIAL}-packed"
            images[1].colorspace_settings.name = "Non-Color"
        obj, info = build(piece, collection, level, images)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=False, export_vertex_color="MATERIAL", export_image_format="AUTO",
        export_animations=False, export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": RECIPE, "piece": piece, "level": level, "unit": "meter", "axes": "right-handed-y-up",
            "triangleCount": sum(len(polygon.vertices) - 2 for polygon in obj.data.polygons), **info}
