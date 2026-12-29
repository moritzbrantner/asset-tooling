"""My Farm's toy farm (docs/toy-farm.md): its buildings and machines with the parts that move and the states the game knows, fences, trees,
the road and its cars, and through ``toy_farm_goods.py`` the crops, goods, tools and furniture.

One run builds one GLB in which every piece is a node of its own at the origin. The pieces share one untextured material whose colour is
in the vertices. The declared Python inputs are ``shapes`` (raid_settlement_shapes.py, which lays boxes, rods, turned shapes and roofs and
shades them), ``goods`` (toy_farm_goods.py) and ``structures`` (farm_structures.py: the farmhouse and the silo as My Farm knows them, taken
over unchanged onto the kit's material). A piece's numbers for the game (where a door hangs, where eggs lie) are its node's extras.

Frame: metres, one tile is 1 m, glTF right-handed, +Y up, front +Z, the origin in the middle of the footprint on the ground. A part that
turns has its origin where it turns. People are 0.8 m tall here (toy people at half size). The camera looks from +X +Y +Z.

``generate`` with ``icons`` also renders the goods' pictures for the game's lists (Cycles on the processor, the same bytes every time).
"""
import base64
import json
import math
import os

import bpy
import numpy as np
from mathutils import Matrix, Vector

S = G = F = None
MATERIAL = "toy-farm"

RED, RED_DARK, WHITE, SLATE, SLATE_LIGHT, GLASS = 0xD8332A, 0xA9251F, 0xF8F3E7, 0x424A5C, 0x8F9DAE, 0xA9DBF0
STONE, STONE_LIGHT, STONE_DARK = 0xC9BFAE, 0xDDD5C6, 0x9F968A
WOOD, WOOD_LIGHT, WOOD_DARK, CUT = 0xB9834C, 0xDDB075, 0x8A5B36, 0xF0D3A2
LEAF, LEAF_LIGHT, LEAF_DARK, STRAW, GOLD = 0x5DA63C, 0x8CC751, 0x3E8135, 0xEBC45A, 0xF4BE3A
IRON, IRON_LIGHT, INK, DARK = 0x55606B, 0x9FAAB4, 0x2E3138, 0x3A2A26
BLUE, BLUE_DARK, TEAL, TEAL_DARK, YELLOW, ORANGE, CREAM = 0x4C93C9, 0x35709F, 0x43978A, 0x2F7268, 0xF6CB45, 0xF08A2C, 0xF6ECD3
EARTH, EARTH_LIGHT, GRASS, GRASS_DARK = 0xC08B55, 0xD3A46C, 0x86BE58, 0x6FA94A
WATER, WATER_LIGHT = 0x5FB4DB, 0x9AD7EE

PIECES = {}


def piece(name, **values):
    def register(build):
        PIECES[name] = (build, values)
        return build
    return register


# ---------------------------------------------------------------- what buildings are made of

def window(s, x, y, z, facing=0, wide=0.2, high=0.22, box=None):
    r, o = S.turn("y", facing), np.array((x, y, z), float)
    s.box(o + r @ S.v(0, 0, 0.012), (wide + 0.07, high + 0.07, 0.035), WHITE, r, bevel=0.008)
    s.box(o + r @ S.v(0, 0, 0.026), (wide, high, 0.014), GLASS, r)
    s.box(o + r @ S.v(0, 0, 0.034), (0.018, high, 0.012), WHITE, r)
    s.box(o + r @ S.v(0, 0, 0.034), (wide, 0.018, 0.012), WHITE, r)
    s.box(o + r @ S.v(0, -high / 2 - 0.045, 0.035), (wide + 0.11, 0.03, 0.07), WHITE, r, bevel=0.007)
    if box is not None:  # a flower box
        s.box(o + r @ S.v(0, -high / 2 - 0.075, 0.06), (wide + 0.06, 0.055, 0.07), WOOD, r, bevel=0.008)
        for i in range(4):
            p = o + r @ S.v((i - 1.5) * wide / 3.4, -high / 2 - 0.028, 0.062)
            s.ball(p, (0.028, 0.026, 0.028), LEAF, 5, 3)
            s.ball(p + r @ S.v(0.004, 0.024, 0.012), 0.017, box if i % 2 else WHITE, 5, 3)


def cross_door(s, x, y, z, wide, high, facing=0, colour=RED, trim=WHITE):
    """A barn door: planks in a white frame with a cross."""
    r, o = S.turn("y", facing), np.array((x, y, z), float)
    s.box(o + r @ S.v(0, high / 2, 0), (wide, high, 0.03), colour, r, bevel=0.006)
    t = 0.032
    for dx in (-1, 1):
        s.box(o + r @ S.v(dx * (wide - t) / 2, high / 2, 0.018), (t, high, 0.02), trim, r)
    for dy in (t / 2, high / 2, high - t / 2):
        s.box(o + r @ S.v(0, dy, 0.018), (wide, t, 0.02), trim, r)
    for k in (0, 1):
        lean = math.degrees(math.atan2(wide - t, high / 2 - t))
        long = math.hypot(wide - t, high / 2 - t)
        s.box(o + r @ S.v(0, high * (0.25 + 0.5 * k), 0.016), (t * 0.8, long, 0.016), trim, r @ S.turn("z", lean if k else -lean))


def gambrel(s, wide, deep, eaves, knee, ridge, colour, over=0.09, thick=0.045, trim=WHITE):
    """A barn's roof with two slopes a side, its ridge front to back, with seams as a tin roof has. ``knee`` is (half width, height).
    Returns the outline's height at an x."""
    half = wide / 2
    k, ky = knee
    slope0 = (ky - eaves) / (half - k)
    e = half + over * 0.8
    ey = eaves - over * 0.8 * slope0
    for side in (-1, 1):
        for (x0, y0), (x1, y1) in (((e, ey), (k, ky)), ((k, ky), (0.0, ridge))):
            a, b = np.array((side * x0, y0, 0.0)), np.array((side * x1, y1, 0.0))
            d = b - a
            long, lean = np.linalg.norm(d), math.degrees(math.atan2(d[1], d[0]))
            r = S.turn("z", lean)
            out = r @ S.v(0, 1, 0) if side < 0 else -(r @ S.v(0, 1, 0))
            out = out if out[1] > 0 else -out
            s.box((a + b) / 2 + out * thick / 2, (long + thick * 0.35, thick, deep + 2 * over), colour, r, bevel=0.01)
            for i in range(6):
                z = (i / 5 - 0.5) * (deep + 2 * over - 0.05)
                s.box((a + b) / 2 + out * (thick + 0.006) + S.v(0, 0, z), (long, 0.016, 0.022), S_light(colour, 16), r)
            for z in (-1, 1):  # the trim along the gable
                s.box((a + b) / 2 - out * 0.012 + S.v(0, 0, z * (deep / 2 + over - 0.02)), (long + 0.03, 0.075, 0.04), trim, r, bevel=0.008)
    s.box((0, ridge + thick * 0.85, 0), (0.09, 0.035, deep + 2 * over + 0.02), S_light(colour, 16), bevel=0.01)

    def top(x):
        x = abs(x)
        return eaves + (half - x) * slope0 if x > k else ky + (k - x) * (ridge - ky) / k
    return top


def S_light(colour, by=14):
    return sum(max(0, min(255, ((colour >> k) & 255) + by)) << k for k in (16, 8, 0))


def plank_gable(s, wide, base, top, z, count, colour, gap=0.008, thick=0.03, hole=None):
    """Upright planks from ``base`` up to a roof line ``top(x)``. ``hole`` (x0, x1, y0, y1) stays open."""
    step = wide / count
    facing = 1 if z > 0 else -1
    for i in range(count):
        x0, x1 = -wide / 2 + step * i + gap / 2, -wide / 2 + step * (i + 1) - gap / 2
        spans = [(base, None)]
        if hole and x1 > hole[0] + 0.01 and x0 < hole[1] - 0.01:
            spans = ([(base, hole[2])] if hole[2] > base + 0.02 else []) + [(hole[3], None)]
        for y0, y1 in spans:
            if y1 is None:
                points = [(x0, y0), (x1, y0), (x1, top(x1))]
                if x0 * x1 < 0:
                    points.append((0, top(0)))
                points.append((x0, top(x0)))
            else:
                points = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
            s.slab(points, thick, colour, (0, 0, z + facing * thick / 2))


def picket(s, a, b, high=0.24, colour=WHITE, step=0.13):
    """A picket fence from ``a`` to ``b`` (x, z)."""
    a, b = np.array((a[0], 0, a[1]), float), np.array((b[0], 0, b[1]), float)
    d = b - a
    long = np.linalg.norm(d)
    r = S.turn("y", -math.degrees(math.atan2(d[2], d[0])))
    for y in (high * 0.32, high * 0.72):
        s.box((a + b) / 2 + S.v(0, y, 0), (long, 0.028, 0.018), S_light(colour, -14), r)
    count = max(2, round(long / step))
    for i in range(count + 1):
        p = a + d * i / count
        s.slab([(-0.032, 0), (0.032, 0), (0.032, high), (0, high + 0.045), (-0.032, high)], 0.022, colour, p, r)


def rails(s, a, b, high=0.42, posts=None, colour=WOOD, light=WOOD_LIGHT):
    """A post-and-rail fence from ``a`` to ``b`` (x, z)."""
    a, b = np.array((a[0], 0, a[1]), float), np.array((b[0], 0, b[1]), float)
    d = b - a
    long = np.linalg.norm(d)
    count = posts or max(1, round(long / 0.9))
    r = S.turn("y", -math.degrees(math.atan2(d[2], d[0])))
    for y in (high * 0.46, high * 0.84):
        for i in range(count):
            m = a + d * (i + 0.5) / count
            s.box(m + S.v(0, y + 0.008 * S.wobble(s.name, i, y), 0), (long / count + 0.03, 0.055, 0.03), light, r @ S.turn("z", 1.6 * S.wobble(s.name, i, y, "lean")), bevel=0.01)
    for i in range(count + 1):
        p = a + d * i / count
        s.box(p + S.v(0, high / 2, 0), (0.075, high, 0.075), colour, r, bevel=0.014, top=CUT)


def tussock(s, x, z, size=1.0, colour=GRASS_DARK):
    for i in range(4):
        a = math.tau * i / 4 + x * 7
        G.leaf(s, (x, 0.0, z), (math.cos(a) * 0.55, 1, math.sin(a) * 0.55), 0.11 * size, 0.035 * size, colour, 0.35)


def bale(s, x, y, z, turned=0, long=0.34, wide=0.2, high=0.19):
    r = S.turn("y", turned)
    s.box((x, y + high / 2, z), (long, high, wide), STRAW, r, bevel=0.02)
    for k in (-0.24, 0.24):
        s.box(np.array((x, y + high / 2, z)) + r @ S.v(k * long, 0, 0), (0.014, high + 0.008, wide + 0.008), 0xC98F3B, r)


def trough(s, x, z, long, fill, turned=0, colour=WOOD, wide=0.17, high=0.13):
    r = S.turn("y", turned)
    o = np.array((x, 0, z), float)
    for dz in (-1, 1):
        s.box(o + r @ S.v(0, high * 0.62, dz * wide / 2), (long, high * 0.75, 0.024), colour, r @ S.turn("x", dz * 12), bevel=0.006)
    for dx in (-1, 1):
        s.box(o + r @ S.v(dx * long / 2, high * 0.5, 0), (0.028, high, wide + 0.02), S_light(colour, -18), r, bevel=0.006)
    s.box(o + r @ S.v(0, high * 0.42, 0), (long - 0.02, high * 0.5, wide - 0.02), fill, r)


# ---------------------------------------------------------------- the barn

def barn(tier):
    """Tier 0 is a small red barn; each storage upgrade adds to it: a hay loft with its hoist, a lean-to for crates, a lantern on the roof."""
    def build(s):
        w, d, eaves = 1.62, 1.5, 0.74
        z = d / 2 - 0.05
        s.box((0, 0.045, -0.04), (w + 0.1, 0.09, d + 0.02), STONE, bevel=0.02)
        s.box((0, 0.42, -0.06), (w - 0.06, 0.7, d - 0.12), DARK)
        s.boards((-w / 2, 0.09, -d / 2 - 0.04), (-w / 2 + 0.03, eaves, d / 2 - 0.05), 8, RED, "z", 0.008)
        s.boards((w / 2 - 0.03, 0.09, -d / 2 - 0.04), (w / 2, eaves, d / 2 - 0.05), 8, RED, "z", 0.008)
        top = gambrel(s, w, d - 0.04, eaves, (0.5, 1.16), 1.42, SLATE_LIGHT)
        plank_gable(s, w, 0.09, top, z, 10, RED, hole=(-0.32, 0.32, 0.09, 0.67))
        plank_gable(s, w, 0.09, top, -d / 2, 10, RED)
        # Corner posts, the band under the loft, the door frame.
        for x in (-1, 1):
            s.box((x * (w / 2 - 0.02), eaves / 2 + 0.05, z + 0.035), (0.09, eaves - 0.08, 0.05), WHITE, bevel=0.01)
            s.box((x * (w / 2 + 0.012), eaves / 2 + 0.05, -d / 2 - 0.01), (0.05, eaves - 0.08, 0.09), WHITE, bevel=0.01)
            s.box((x * 0.345, 0.38, z + 0.035), (0.055, 0.6, 0.05), WHITE, bevel=0.01)
        s.box((0, 0.7, z + 0.035), (0.75, 0.055, 0.05), WHITE, bevel=0.01)
        s.box((0, 0.1, z + 0.09), (0.74, 0.04, 0.2), STONE_LIGHT, bevel=0.012)
        # Straw spills from the dark.
        for i in range(5):
            s.ball((-0.2 + 0.1 * i, 0.12, z - 0.02 + 0.02 * (i % 2)), (0.09, 0.045, 0.06), STRAW, 6, 3)
        window(s, w / 2 + 0.002, 0.47, 0.25, 90, 0.19, 0.2)
        window(s, w / 2 + 0.002, 0.47, -0.4, 90, 0.19, 0.2)
        if tier < 1:
            window(s, 0, 1.0, z + 0.03, 0, 0.2, 0.2)
        else:  # the loft stands open, hay in it, a beam with a hook over it
            s.box((0, 1.0, z + 0.035), (0.44, 0.34, 0.04), WHITE, bevel=0.01)
            s.box((0, 1.0, z + 0.05), (0.36, 0.27, 0.03), DARK)
            bale(s, -0.03, 0.87, z + 0.02, 6, 0.3, 0.16, 0.16)
            s.ball((0.06, 1.05, z + 0.03), (0.11, 0.05, 0.07), STRAW, 6, 3)
            for x in (-1, 1):
                s.box((x * 0.285, 1.0, z + 0.055), (0.13, 0.28, 0.025), RED, S.turn("y", -x * 16), bevel=0.006)
            s.box((0, 1.27, z + 0.16), (0.05, 0.05, 0.32), WOOD, bevel=0.008)
            s.rod((0, 1.25, z + 0.27), (0, 1.1, z + 0.27), 0.007, WOOD_LIGHT, 4)
            s.ball((0, 1.085, z + 0.27), 0.022, IRON, 6, 4)
        if tier >= 2:  # a lean-to on the right, open to the front
            x0, x1 = w / 2 + 0.02, w / 2 + 0.4
            for zz in (-0.62, -0.02, 0.56):
                s.box((x1 - 0.03, 0.24, zz), (0.055, 0.48, 0.055), WOOD, bevel=0.01)
            long, lean = math.hypot(x1 - x0 + 0.1, 0.2), math.degrees(math.atan2(-0.2, x1 - x0 + 0.1))
            s.box(((x0 + x1) / 2 + 0.03, 0.56, -0.03), (long, 0.035, 1.34), SLATE_LIGHT, S.turn("z", lean), bevel=0.01)
            for i in range(5):
                s.box(((x0 + x1) / 2 + 0.035, 0.582, -0.03 + (i - 2) * 0.32), (long, 0.014, 0.022), S_light(SLATE_LIGHT, 16), S.turn("z", lean))
            for k, (dx, dz, dy) in enumerate(((0.17, 0.36, 0), (0.19, 0.08, 0), (0.17, 0.22, 0.17), (0.18, -0.24, 0))):
                s.box((x0 + dx, 0.09 + dy, dz), (0.2, 0.16, 0.22), WOOD_LIGHT if k % 2 else WOOD, S.turn("y", 8 * (k - 1)), bevel=0.012)
        if tier >= 3:  # a lantern on the ridge with a golden cock
            s.box((0, 1.55, -0.1), (0.3, 0.24, 0.3), WHITE, bevel=0.014)
            for a in (0, 90):
                r = S.turn("y", a)
                s.box(S.v(0, 1.56, -0.1) + r @ S.v(0, 0, 0.153), (0.16, 0.15, 0.012), DARK, r)
                for k in range(3):
                    s.box(S.v(0, 1.52 + 0.045 * k, -0.1) + r @ S.v(0, 0, 0.158), (0.17, 0.016, 0.02), WHITE, r)
            s.at((0, 0, -0.1), S.turn("y", 45))
            s.lathe([(0.25, 1.66), (0.0, 1.86)], SLATE_LIGHT, 4, cap=False)
            s.lathe([(0.25, 1.6601), (0.0, 1.68)], WHITE, 4, cap=False)
            s.at((0, 0, -0.1))
            s.rod((0, 1.8, 0), (0, 2.08, 0), 0.01, IRON, 5)
            s.rod((-0.1, 1.94, 0), (0.1, 1.94, 0), 0.007, IRON, 4)
            s.ball((0, 2.1, 0), (0.07, 0.045, 0.014), GOLD, 7, 4)
            s.ball((0.06, 2.14, 0), (0.026, 0.028, 0.012), GOLD, 6, 4)
            s.slab([(-0.04, 0), (-0.13, 0.07), (-0.09, -0.03)], 0.014, GOLD, (0, 2.1, 0))
            s.ball((0.062, 2.17, 0), (0.014, 0.012, 0.007), RED, 5, 3)
    return build


for t in range(4):
    # ``doors``: where the two leaves hang; ``slots``: where goods stand when the barn has some, in the order to fill them.
    piece(f"barn-{t}", doors=[[-0.32, 0.12, 0.735], [0.32, 0.12, 0.735]], slots=[[0.62, 0.0, 0.98], [-0.62, 0.0, 0.96], [-0.86, 0.0, 0.94], [0.62, 0.15, 0.98]], top=1.5 if t < 3 else 2.2)(barn(t))


@piece("barn-door")
def barn_door(s):
    """The left leaf, hinged at x = 0; the right one is the same turned half round, seen from its back."""
    cross_door(s, 0.158, 0, 0, 0.306, 0.54)
    for y in (0.13, 0.42):
        s.box((0.03, y, 0.03), (0.07, 0.03, 0.012), IRON)


# ---------------------------------------------------------------- what grows the silo

@piece("silo-bin", top=1.25)
def silo_bin(s):
    """A small grain bin; every upgrade of the silo puts one more round it."""
    s.lathe([(0.3, 0.0), (0.3, 0.07), (0.27, 0.09)], STONE, 14)
    s.lathe([(0.262, 0.08), (0.262, 0.3), (0.275, 0.31), (0.275, 0.34), (0.262, 0.35), (0.262, 0.58), (0.275, 0.59), (0.275, 0.62), (0.262, 0.63), (0.262, 0.84)], 0xF4EBD3, 14, cap=False,
            colours=[0xF4EBD3, 0xA8C2D6, 0xA8C2D6, 0xA8C2D6, 0xF4EBD3, 0xA8C2D6, 0xA8C2D6, 0xA8C2D6, 0xF4EBD3])
    s.lathe([(0.29, 0.83), (0.29, 0.86), (0.16, 1.02), (0.05, 1.08)], 0xDFE4E8, 14)
    s.lathe([(0.055, 1.07), (0.055, 1.12), (0.0, 1.15)], RED, 9, cap=False)
    s.box((0, 0.24, 0.265), (0.15, 0.17, 0.03), RED, bevel=0.01)
    s.box((0, 0.24, 0.258), (0.2, 0.22, 0.03), WHITE, bevel=0.01)


# ---------------------------------------------------------------- the feed mill

@piece("feed-mill", sails=[0.0, 0.94, 0.36], hopper=[0.0, 1.2, -0.12], spout=[0.34, 0.3, 0.2], slots=[[0.3, 0.0, 0.42], [0.05, 0.0, 0.47], [0.42, 0.0, 0.14]], top=1.45)
def feed_mill(s):
    """A little wind mill that fills sacks: a stone foot, a cream tower, a teal roof with the hopper through it."""
    s.lathe([(0.4, 0.0), (0.4, 0.06), (0.37, 0.09)], STONE, 8, start=0.5)
    s.masonry(0.345, 0.06, 0.36, STONE_LIGHT, 3, 8, 0.95, STONE_DARK, bevel=0.01)
    s.lathe([(0.325, 0.36), (0.255, 0.98)], CREAM, 8, cap=False, start=0.5)
    for i in range(8):  # timber at the corners
        a = math.tau * (i + 0.5) / 8
        s.rod((math.cos(a) * 0.33, 0.36, math.sin(a) * 0.33), (math.cos(a) * 0.258, 0.98, math.sin(a) * 0.258), 0.018, WOOD, 5, caps=(False, False))
    s.lathe([(0.335, 0.345), (0.345, 0.36), (0.335, 0.385)], WOOD, 8, cap=False, start=0.5)
    s.lathe([(0.345, 0.965), (0.345, 0.985), (0.0, 1.33)], TEAL, 8, cap=False, start=0.5)
    s.lathe([(0.345, 0.966), (0.2, 0.97)], WOOD_DARK, 8, cap=False, start=0.5)
    # The hopper stands out of the roof at the back, the door and a round window look ahead.
    s.lathe([(0.05, 1.08), (0.15, 1.3), (0.165, 1.31), (0.165, 1.34), (0.14, 1.335), (0.04, 1.2)], YELLOW, 9, (0.0, 0, -0.14), cap=False)
    for i in range(6):
        a = math.tau * i / 6
        s.ball((math.cos(a) * 0.06, 1.31, -0.14 + math.sin(a) * 0.06), (0.055, 0.03, 0.055), 0xF2B92C, 5, 3)
    s.box((0, 0.2, 0.345), (0.2, 0.32, 0.04), WHITE, bevel=0.01)
    s.box((0, 0.19, 0.362), (0.15, 0.27, 0.03), TEAL_DARK, bevel=0.008)
    s.ball((0.045, 0.19, 0.382), 0.013, GOLD, 5, 3)
    s.ball((0.0, 0.58, 0.29), (0.075, 0.075, 0.025), WHITE, 9, 4)
    s.ball((0.0, 0.58, 0.302), (0.055, 0.055, 0.02), GLASS, 9, 4)
    # The chute down the right side.
    r = S.turn("y", 45)
    s.box(r @ S.v(0.0, 0.47, 0.36), (0.12, 0.1, 0.13), WOOD_LIGHT, r @ S.turn("x", 38), bevel=0.008)
    s.box(r @ S.v(0.0, 0.38, 0.42), (0.1, 0.13, 0.075), WOOD, r @ S.turn("x", 14), bevel=0.008)
    # The sails' axle.
    s.rod((0, 0.94, 0.16), (0, 0.94, 0.35), 0.026, WOOD_DARK, 7)


@piece("feed-mill-sails")
def feed_mill_sails(s):
    """Turn about Z."""
    s.ball((0, 0, 0.012), (0.045, 0.045, 0.03), RED, 8, 5)
    for i in range(4):
        s.at((0, 0, 0), S.turn("z", 90 * i + 8))
        s.box((0, 0.2, 0), (0.024, 0.38, 0.02), WOOD, bevel=0.005)
        s.box((0.05, 0.24, 0.004), (0.094, 0.27, 0.012), WHITE, S.turn("y", -14), bevel=0.004)
        for y in (0.13, 0.24, 0.35):
            s.box((0.05, y, 0.012), (0.1, 0.014, 0.01), WOOD_LIGHT, S.turn("y", -14))


# ---------------------------------------------------------------- the coop

COOP_NESTS = [[-0.62, 0.43, -0.42], [-0.40, 0.43, -0.42], [-0.18, 0.43, -0.42]]


@piece("chicken-coop", ground=[[-0.74, -0.28], [0.74, 1.24]], nests=COOP_NESTS, brood=[0.58, 0.06, -0.86], feeder=[0.42, 0.0, 0.62], water=[-0.6, 0.0, 1.1], gate=[0.55, 0.0, 1.36], top=1.25)
def chicken_coop(s):
    """A yellow hen house on legs with a ramp and three nest boxes in front, in a white picket fence."""
    s.slab([(-0.9, -1.36), (0.9, -1.36), (0.9, 1.36), (-0.9, 1.36)], 0.012, EARTH_LIGHT, (0, 0.006, 0), S.turn("x", -90))
    for i, (x, z, r) in enumerate(((-0.2, 0.3, 0.3), (0.45, 0.9, 0.26), (-0.55, 0.85, 0.2), (0.5, -0.1, 0.22))):
        s.lathe([(r, 0.0125), (r * 0.96, 0.0145)], 0xE0B884 if i % 2 else 0xC8955C, 9, (x, 0, z))
    hx, hz, w, d, floor, eaves = -0.36, -0.86, 0.92, 0.68, 0.3, 0.76
    for x in (-1, 1):
        for z in (-1, 1):
            s.box((hx + x * (w / 2 - 0.07), floor / 2, hz + z * (d / 2 - 0.07)), (0.065, floor, 0.065), WOOD_DARK, bevel=0.01)
    s.box((hx, floor, hz), (w + 0.06, 0.05, d + 0.06), WOOD, bevel=0.012)
    s.box((hx, (floor + eaves) / 2, hz), (w - 0.04, eaves - floor, d - 0.04), 0xD9A02C)
    s.boards((hx - w / 2, floor + 0.02, hz + d / 2 - 0.02), (hx + w / 2, eaves, hz + d / 2 + 0.008), 8, YELLOW, "x", 0.007)
    s.boards((hx + w / 2 - 0.02, floor + 0.02, hz - d / 2), (hx + w / 2 + 0.008, eaves, hz + d / 2), 6, YELLOW, "z", 0.007)
    s.boards((hx - w / 2 - 0.008, floor + 0.02, hz - d / 2), (hx - w / 2 + 0.02, eaves, hz + d / 2), 6, YELLOW, "z", 0.007)
    for x in (-1, 1):
        s.box((hx + x * (w / 2), (floor + eaves) / 2, hz + d / 2), (0.05, eaves - floor, 0.05), WHITE, bevel=0.008)
    s.at((hx, 0, hz))
    s.roof(w, d, eaves, 1.13, BLUE, 4, 5, 0.032, 0.09, BLUE_DARK, YELLOW, 0.0)
    s.at()
    # A round window in the gable, a heart over the nests, the hole with its ramp to the right.
    s.at((hx + w / 2 + 0.006, 0.9, hz), S.turn("z", -90))
    s.lathe([(0.075, 0.0), (0.075, 0.02)], WHITE, 10)
    s.lathe([(0.052, 0.02), (0.052, 0.026)], GLASS, 10)
    s.at()
    x = hx + w / 2
    s.box((x + 0.012, floor + 0.15, hz + 0.02), (0.02, 0.29, 0.27), WHITE, bevel=0.006)
    s.box((x + 0.024, floor + 0.135, hz + 0.02), (0.014, 0.23, 0.2), DARK)
    a, b = np.array((x + 0.02, floor + 0.02, hz + 0.02)), np.array((x + 0.56, 0.03, hz + 0.02))
    lean = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
    s.box((a + b) / 2, (np.linalg.norm(b - a), 0.025, 0.2), WOOD_LIGHT, S.turn("z", lean), bevel=0.006)
    for i in range(5):
        s.box(a + (b - a) * (i + 0.7) / 5.4 + S.v(0, 0.02, 0), (0.022, 0.018, 0.19), WOOD, S.turn("z", lean))
    for i, (nx, ny, nz) in enumerate(COOP_NESTS):  # nest boxes
        s.box((nx, ny - 0.035, nz), (0.205, 0.03, 0.24), WOOD, bevel=0.006)
        for dx in (-0.105, 0.105):
            s.box((nx + dx, ny + 0.03, nz), (0.02, 0.16, 0.24), WOOD, bevel=0.005)
        s.box((nx, ny + 0.0, nz + 0.115), (0.2, 0.06, 0.02), WOOD_LIGHT, bevel=0.005)
        s.ball((nx, ny - 0.005, nz), (0.09, 0.035, 0.1), STRAW, 8, 4)
    s.box((hx - 0.04, 0.605, -0.43), (0.72, 0.022, 0.3), BLUE, S.turn("x", 14), bevel=0.006)
    # The yard: a feeder, a drinker, a dust bath with straw, tussocks.
    s.lathe([(0.17, 0.0), (0.185, 0.045), (0.165, 0.045), (0.15, 0.02)], RED, 11, (0.42, 0.012, 0.62), cap=False)
    s.lathe([(0.15, 0.02), (0.07, 0.03)], 0xE9B54A, 11, (0.42, 0.014, 0.62))
    s.lathe([(0.065, 0.02), (0.075, 0.18), (0.05, 0.21), (0.0, 0.22)], RED, 9, (0.42, 0.014, 0.62), cap=False)
    s.lathe([(0.13, 0.0), (0.14, 0.035), (0.122, 0.035), (0.115, 0.022)], IRON_LIGHT, 10, (-0.6, 0.012, 1.1), cap=False)
    s.lathe([(0.118, 0.024), (0.05, 0.026)], WATER, 10, (-0.6, 0.012, 1.1))
    s.lathe([(0.075, 0.02), (0.075, 0.15), (0.03, 0.19)], GLASS, 9, (-0.6, 0.012, 1.1))
    s.ball((0.58, 0.02, -0.86), (0.2, 0.05, 0.2), STRAW, 9, 4)
    for i in range(10):
        a = math.tau * i / 10
        s.rod((0.58 + math.cos(a) * 0.17, 0.04, -0.86 + math.sin(a) * 0.17), (0.58 + math.cos(a + 0.8) * 0.2, 0.06, -0.86 + math.sin(a + 0.8) * 0.2), 0.008, 0xD9A83E, 4)
    for x, z in ((-0.82, 0.3), (0.8, 0.2), (-0.8, -0.3), (0.1, 1.27), (0.8, -1.2)):
        tussock(s, x, z, 0.9)
    e, f = 0.92, 1.38
    picket(s, (-e, -f), (e, -f))
    picket(s, (-e, -f), (-e, f))
    picket(s, (e, -f), (e, f))
    picket(s, (-e, f), (0.32, f))
    picket(s, (0.8, f), (e, f))
    # The gate stands ajar.
    s.at((0.34, 0, f), S.turn("y", -34))
    picket(s, (0.0, 0.0), (0.42, 0.0), 0.22)
    s.at()
    for x in (0.32, 0.8):
        s.box((x, 0.18, f), (0.06, 0.36, 0.06), WHITE, bevel=0.012)
        s.ball((x, 0.385, f), 0.036, RED, 7, 4)


# ---------------------------------------------------------------- the pasture

@piece("cow-pasture", ground=[[-1.1, -0.35], [1.15, 1.15]], shelter=[-0.62, 0.0, -0.78], feeder=[0.75, 0.0, -1.12], water=[-1.12, 0.0, 0.85], churns=[[1.02, 0.0, 1.62], [1.26, 0.0, 1.62]], gate=[0.85, 0.0, 1.38], top=1.25)
def cow_pasture(s):
    """A meadow in a rail fence with an open byre, a rack of hay and a tub of water."""
    e = 1.41
    s.slab([(-e, -e), (e, -e), (e, e), (-e, e)], 0.012, 0x93CB5F, (0, 0.006, 0), S.turn("x", -90))
    for i, (x, z, r) in enumerate(((0.3, 0.5, 0.5), (-0.7, 0.8, 0.36), (0.9, -0.3, 0.34), (-0.1, -0.2, 0.3))):
        s.lathe([(r, 0.0125), (r * 0.97, 0.0145)], 0xA2D66C if i % 2 else 0x84BD52, 10, (x, 0, z))
    for i in range(16):
        a = i * 2.4
        x, z = math.cos(a) * 1.25 * math.sqrt((i + 1) / 16), math.sin(a) * 1.25 * math.sqrt((i + 1) / 16)
        if i % 3 == 0:
            s.ball((x, 0.045, z), 0.022, WHITE if i % 2 else YELLOW, 5, 3)
            s.rod((x, 0, z), (x, 0.04, z), 0.006, LEAF, 4, caps=(False, False))
        else:
            tussock(s, x, z, 0.8, GRASS)
    # The byre at the back.
    bx, bz, w, d = -0.62, -0.86, 1.36, 0.86
    s.slab([(-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)], 0.014, 0xE3C071, (bx, 0.016, bz), S.turn("x", -90))
    s.boards((bx - w / 2, 0.0, bz - d / 2), (bx + w / 2, 0.72, bz - d / 2 + 0.03), 10, RED, "x", 0.008)
    for x in (-1, 1):
        s.boards((bx + x * w / 2 - 0.015, 0.0, bz - d / 2), (bx + x * w / 2 + 0.015, 0.42, bz + d / 2 - 0.3), 4, RED, "z", 0.008)
        for z in (-d / 2 + 0.03, d / 2 - 0.03):
            s.box((bx + x * (w / 2 - 0.0), 0.37, bz + z), (0.07, 0.74, 0.07), WHITE, bevel=0.012)
    s.box((bx, 0.72, bz + d / 2 - 0.03), (w + 0.04, 0.07, 0.06), WHITE, bevel=0.012)
    s.at((bx, 0, bz))
    s.roof(w, d, 0.75, 1.13, 0x6FA94A, 4, 7, 0.034, 0.1, 0x55883A, RED, 0.0)
    s.at()
    bale(s, bx - 0.42, 0.016, bz - 0.2, 12)
    bale(s, bx - 0.4, 0.206, bz - 0.22, -8)
    # The rack of hay, the tub, a salt lick.
    x, z = 0.75, -1.12
    for dx in (-0.42, 0.42):
        for dz, lean in ((-0.1, 16), (0.1, -16)):
            s.box((x + dx, 0.2, z + dz), (0.045, 0.42, 0.045), WOOD, S.turn("x", -lean), bevel=0.008)
    for dz in (-0.17, 0.17):
        s.box((x, 0.39, z + dz), (0.94, 0.045, 0.035), WOOD_LIGHT, bevel=0.008)
        for i in range(7):
            s.rod((x - 0.36 + 0.12 * i, 0.12, z + dz * 0.2), (x - 0.36 + 0.12 * i, 0.38, z + dz), 0.01, WOOD, 4, caps=(False, False))
    for i in range(5):
        s.ball((x - 0.32 + 0.16 * i, 0.35 + 0.03 * (i % 2), z), (0.13, 0.11, 0.14), STRAW if i % 2 else 0xD9C45A, 7, 4, dent=0.12)
    s.lathe([(0.2, 0.0), (0.22, 0.2), (0.235, 0.21), (0.215, 0.205), (0.205, 0.17)], IRON_LIGHT, 12, (-1.12, 0, 0.85), cap=False)
    s.lathe([(0.208, 0.172), (0.12, 0.175)], WATER, 12, (-1.12, 0, 0.85))
    s.lathe([(0.12, 0.1755), (0.07, 0.177)], WATER_LIGHT, 10, (-1.1, 0, 0.83))
    s.lathe([(0.216, 0.09), (0.222, 0.1), (0.218, 0.115)], IRON, 12, (-1.12, 0, 0.85), cap=False)
    # The fence, with a gate to the front right.
    rails(s, (-e, -e), (e, -e), 0.44, 3)
    rails(s, (-e, -e), (-e, e), 0.44, 3)
    rails(s, (e, -e), (e, e), 0.44, 3)
    rails(s, (-e, e), (0.5, e), 0.44, 2)
    s.box((1.2, 0.26, e), (0.08, 0.52, 0.08), WOOD, bevel=0.014, top=CUT)
    s.box((0.5, 0.26, e), (0.085, 0.52, 0.085), WOOD, bevel=0.014, top=CUT)
    s.at((0.55, 0, e), S.turn("y", 0))
    for y in (0.12, 0.25, 0.38):
        s.box((0.3, y, 0), (0.6, 0.042, 0.026), WHITE, bevel=0.007)
    s.box((0.3, 0.25, 0.004), (0.036, 0.62, 0.02), WHITE, S.turn("z", 64))
    for x in (0.02, 0.58):
        s.box((x, 0.25, 0), (0.042, 0.34, 0.034), WHITE, bevel=0.007)
    s.at()


@piece("milk-churn")
def milk_churn(s):
    s.lathe([(0.075, 0.0), (0.085, 0.02), (0.085, 0.17), (0.05, 0.225), (0.05, 0.25), (0.062, 0.265), (0.062, 0.28)], 0xC3CED8, 11)
    s.lathe([(0.066, 0.275), (0.066, 0.295), (0.02, 0.31)], IRON_LIGHT, 11)
    s.lathe([(0.0855, 0.085), (0.0875, 0.092), (0.0875, 0.122), (0.0855, 0.13)], BLUE, 11, cap=False)
    for x in (-1, 1):
        s.rod((x * 0.055, 0.22, 0), (x * 0.09, 0.2, 0), 0.009, IRON_LIGHT, 5)
        s.rod((x * 0.09, 0.2, 0), (x * 0.088, 0.15, 0), 0.009, IRON_LIGHT, 5)


# ---------------------------------------------------------------- the board, the shed, the shop

@piece("delivery-board", notes=[[-0.2, 0.62, 0.075], [0.03, 0.6, 0.077], [0.23, 0.63, 0.075]], crate=[0.32, 0.0, 0.3], top=1.15)
def delivery_board(s):
    """A notice board under its own little roof, and a hand cart that waits for what is ordered."""
    for x in (-0.38, 0.38):
        s.box((x, 0.44, 0), (0.075, 0.88, 0.075), WOOD, bevel=0.014)
        s.ball((x, 0.03, 0), (0.09, 0.045, 0.09), STONE, 7, 3)
    s.box((0, 0.6, 0.012), (0.74, 0.46, 0.05), WOOD_DARK, bevel=0.012)
    s.box((0, 0.6, 0.038), (0.64, 0.36, 0.02), 0xD9A86C)
    for y in (0.41, 0.79):
        s.box((0, y, 0.045), (0.72, 0.045, 0.035), WOOD_LIGHT, bevel=0.008)
    s.at((0, 0, 0))
    s.roof(0.82, 0.24, 0.9, 1.08, RED, 2, 5, 0.026, 0.06, RED_DARK, WOOD, 0.03)
    s.at()
    for x, y, c in ((-0.27, 0.72, YELLOW), (0.29, 0.5, BLUE)):  # always a note or two that nobody takes down
        s.box((x, y, 0.052), (0.075, 0.06, 0.006), c, S.turn("z", 8 if x < 0 else -7))
    # A letter box on the left post, flowers at the foot.
    s.box((-0.38, 0.34, 0.1), (0.13, 0.11, 0.15), BLUE, bevel=0.02)
    s.box((-0.38, 0.355, 0.178), (0.08, 0.014, 0.008), INK)
    s.box((-0.305, 0.4, 0.09), (0.012, 0.075, 0.03), RED)
    for i in range(4):
        x = -0.16 + 0.12 * i
        G.tuft(s, (x, 0, 0.06), 3, 0.08, 0.04, LEAF, 1.4, i)
        G.flower(s, (x, 0.1 + 0.02 * (i % 2), 0.07), 0.028, (0xF27C8A, WHITE, YELLOW, 0xF27C8A)[i], ORANGE)


@piece("note")
def note(s):
    """An order pinned to the board, its face z = 0."""
    s.box((0, 0, 0.003), (0.15, 0.19, 0.006), 0xFFFBEF)
    for i in range(3):
        s.box((0.015 * (i % 2) - 0.008, 0.03 - 0.038 * i, 0.007), (0.095 - 0.018 * i, 0.011, 0.003), 0x9A8F80)
    s.ball((0, 0.078, 0.012), 0.014, RED, 6, 4)


@piece("tool-shed", hooks=[[-0.24, 0.52, 0.27], [-0.12, 0.5, 0.27], [0.12, 0.5, 0.27], [0.24, 0.52, 0.27]], lean=[[0.44, 0.0, 0.16], [0.44, 0.0, 0.0]], top=1.15)
def tool_shed(s):
    """A teal shed with a peg board beside its door, a barrow and a watering can."""
    w, d, eaves = 0.74, 0.6, 0.66
    s.box((0, 0.035, -0.05), (w + 0.08, 0.07, d + 0.08), STONE, bevel=0.016)
    s.box((0, 0.36, -0.05), (w - 0.04, eaves - 0.06, d - 0.04), TEAL_DARK)
    s.boards((-w / 2, 0.07, d / 2 - 0.08), (w / 2, eaves, d / 2 - 0.045), 7, TEAL, "x", 0.007)
    for x in (-1, 1):
        s.boards((x * (w / 2) - 0.016, 0.07, -d / 2 - 0.05), (x * (w / 2) + 0.016, eaves, d / 2 - 0.05), 6, TEAL, "z", 0.007)
        s.box((x * w / 2, 0.36, d / 2 - 0.055), (0.055, 0.6, 0.055), WHITE, bevel=0.01)
    s.at((0, 0, -0.05), S.turn("y", 90))
    s.roof(d, w, eaves, 1.03, 0xE59A3E, 4, 4, 0.03, 0.075, 0xB96F24, TEAL, 0.0)
    s.at()
    s.box((0, 0.28, d / 2 - 0.035), (0.26, 0.45, 0.03), WHITE, bevel=0.01)
    s.box((0, 0.27, d / 2 - 0.018), (0.2, 0.39, 0.026), WOOD_LIGHT, bevel=0.008)
    s.ball((0.065, 0.26, d / 2 + 0.002), 0.014, GOLD, 5, 3)
    s.box((0, 0.6, d / 2 - 0.02), (0.62, 0.03, 0.05), WOOD_LIGHT, bevel=0.006)
    s.ball((0, 0.83, d / 2 - 0.03), (0.062, 0.062, 0.02), WHITE, 9, 4)
    s.ball((0, 0.83, d / 2 - 0.018), (0.044, 0.044, 0.014), GLASS, 9, 4)
    # A watering can and pots at the foot.
    s.lathe([(0.055, 0.0), (0.06, 0.09), (0.03, 0.105)], BLUE, 9, (-0.3, 0.0, 0.4))
    s.rod((-0.26, 0.04, 0.4), (-0.17, 0.12, 0.42), 0.011, BLUE, 5)
    s.ball((-0.165, 0.125, 0.421), (0.022, 0.016, 0.022), BLUE_DARK, 6, 3)
    s.rod((-0.35, 0.09, 0.4), (-0.385, 0.05, 0.4), 0.009, BLUE_DARK, 5)
    for x, r in ((0.27, 0.05), (0.36, 0.038)):
        s.lathe([(r * 0.7, 0.0), (r, 0.075), (r * 1.12, 0.08), (r * 1.12, 0.095), (r * 0.85, 0.09)], 0xD4774A, 8, (x, 0, 0.4))


@piece("farm-shop", slots=[[-0.52, 0.35, 0.16], [0.0, 0.35, 0.16], [0.52, 0.35, 0.16], [-0.26, 0.56, -0.24], [0.26, 0.56, -0.24]], customer=[0.0, 0.0, 0.72], seller=[0.0, 0.0, -0.18], top=1.35)
def farm_shop(s):
    """A road-side stall: a striped awning, a counter for crates, a shelf behind, a sign with an apple."""
    s.box((0, 0.025, -0.02), (1.78, 0.05, 0.84), WOOD, bevel=0.012)
    s.boards((-0.88, 0.045, -0.43), (0.88, 0.062, 0.39), 9, WOOD_LIGHT, "x", 0.008)
    # The counter.
    s.boards((-0.8, 0.06, 0.24), (0.8, 0.31, 0.27), 9, 0xE86A5C, "x", 0.007)
    for x in (-1, 1):
        s.box((x * 0.79, 0.185, 0.13), (0.03, 0.25, 0.26), 0xE86A5C)
    s.box((0, 0.325, 0.14), (1.7, 0.045, 0.36), WOOD_LIGHT, bevel=0.012)
    s.box((0, 0.2, 0.278), (1.62, 0.035, 0.02), WHITE)
    # The wall behind with its shelf.
    s.boards((-0.8, 0.06, -0.42), (0.8, 0.86, -0.39), 9, CREAM, "x", 0.007)
    s.box((0, 0.535, -0.29), (1.56, 0.035, 0.24), WOOD, bevel=0.008)
    for i, (c, r) in enumerate(((0xE9B54A, 0.045), (0xD8654F, 0.045), (0x86BF72, 0.045), (0xA06FB4, 0.045))):
        s.lathe([(r, 0.0), (r, 0.1), (r * 0.8, 0.115)], c, 8, (-0.68 + (0.1 * i if i < 2 else 1.06 + 0.1 * i), 0.553, -0.31))
        s.lathe([(r * 0.86, 0.113), (r * 0.86, 0.135)], WHITE, 8, (-0.68 + (0.1 * i if i < 2 else 1.06 + 0.1 * i), 0.553, -0.31))
    for x in (-0.84, 0.84):
        s.box((x, 0.47, -0.38), (0.065, 0.94, 0.065), WHITE, bevel=0.012)
        s.box((x, 0.42, 0.36), (0.055, 0.84, 0.055), WHITE, bevel=0.012)
    # The awning: a stripe at a time, with a scalloped edge.
    a, b = np.array((0, 1.06, -0.46)), np.array((0, 0.82, 0.52))
    lean = math.degrees(math.atan2(a[1] - b[1], b[2] - a[2]))
    for i in range(10):
        x, c = (i - 4.5) * 0.18, RED if i % 2 else WHITE
        s.box((a + b) / 2 + S.v(x, 0, 0), (0.18, 0.03, np.linalg.norm(b - a)), c, S.turn("x", lean), skip="xX")
        s.slab([(-0.09, 0), (0.09, 0), (0.09, -0.07), (0.045, -0.105), (-0.045, -0.105), (-0.09, -0.07)], 0.016, c, (x, 0.825, 0.522))
    # The sign: an apple.
    for x in (-0.22, 0.22):
        s.box((x, 1.08, -0.3), (0.035, 0.18, 0.035), WOOD)
    s.box((0, 1.22, -0.29), (0.62, 0.24, 0.045), WOOD, bevel=0.02)
    s.box((0, 1.22, -0.265), (0.55, 0.17, 0.02), CREAM, bevel=0.012)
    for x, c in ((-0.17, RED), (0.0, ORANGE), (0.17, LEAF)):
        s.ball((x, 1.215, -0.25), (0.052, 0.05, 0.02), c, 8, 4)
        s.ball((x + 0.012, 1.275, -0.25), (0.02, 0.011, 0.01), LEAF_DARK if x < 0.1 else ORANGE, 5, 3)
    # A tub of flowers at either end.
    for x in (-1, 1):
        s.lathe([(0.07, 0.0), (0.085, 0.1), (0.07, 0.1)], WOOD_DARK, 8, (x * 0.78, 0.0, 0.5))
        s.ball((x * 0.78, 0.12, 0.5), (0.085, 0.05, 0.085), LEAF, 7, 4)
        for i in range(4):
            q = math.tau * i / 4 + 0.4
            G.flower(s, (x * 0.78 + math.cos(q) * 0.05, 0.17, 0.5 + math.sin(q) * 0.05), 0.026, (0xF27C8A, WHITE, YELLOW, WHITE)[i], ORANGE)


# ---------------------------------------------------------------- the farm's ground, its fences, its road

@piece("rail-fence", long=2.0)
def rail_fence(s):
    """Two metres along X, a post at the left end; the next piece brings the next post."""
    for y in (0.2, 0.37):
        for k in (-0.5, 0.5):
            s.box((k, y, 0), (1.03, 0.055, 0.032), WOOD_LIGHT, S.turn("z", 1.2 * S.wobble(y, k)), bevel=0.01)
    for x in (-1.0, 0.0):
        s.box((x, 0.23, 0), (0.08, 0.46, 0.08), WOOD, bevel=0.015, top=CUT)
        tussock(s, x + 0.07, 0.05, 0.9, GRASS_DARK)


@piece("fence-post")
def fence_post(s):
    s.box((0, 0.23, 0), (0.08, 0.46, 0.08), WOOD, bevel=0.015, top=CUT)


@piece("farm-gate")
def farm_gate(s):
    """The arch over the way in: two posts, a board with a sun on it, and room for people between them."""
    for x in (-0.62, 0.62):
        s.box((x, 0.62, 0), (0.12, 1.24, 0.12), WOOD, bevel=0.02)
        s.ball((x, 0.03, 0), (0.15, 0.06, 0.15), STONE, 8, 4)
        s.ball((x, 1.28, 0), 0.075, RED, 8, 5)
    s.box((0, 1.12, 0), (1.4, 0.24, 0.06), WOOD_LIGHT, bevel=0.02)
    s.box((0, 1.12, 0.026), (1.26, 0.16, 0.03), CREAM, bevel=0.012)
    s.ball((0, 1.12, 0.042), (0.055, 0.055, 0.015), GOLD, 9, 4)
    for i in range(8):
        a = math.tau * i / 8
        s.box((math.cos(a) * 0.075, 1.12 + math.sin(a) * 0.075, 0.044), (0.022, 0.012, 0.01), GOLD, S.turn("z", math.degrees(a)))
    for x in (-1, 1):
        for k in range(3):
            s.ball((x * (0.24 + 0.12 * k), 1.12, 0.042), (0.034, 0.03, 0.012), (RED, ORANGE, LEAF)[k], 7, 3)


@piece("path", long=1.0)
def path(s):
    """A metre of trodden earth along Z with a few flat stones."""
    s.vary = 0.03
    points = [(-0.36, -0.5), (0.36, -0.5), (0.39, -0.25), (0.35, 0.0), (0.38, 0.25), (0.36, 0.5), (-0.36, 0.5), (-0.38, 0.25), (-0.34, 0.0), (-0.39, -0.25)]
    s.slab(points, 0.012, 0xD9AC74, (0, 0.006, 0), S.turn("x", -90)).flat = True
    s.slab([(-0.24, -0.5), (0.24, -0.5), (0.26, 0.0), (0.24, 0.5), (-0.24, 0.5), (-0.26, 0.0)], 0.006, 0xE6BF8B, (0, 0.013, 0), S.turn("x", -90)).flat = True
    for i, (x, z, r) in enumerate(((-0.13, -0.3, 0.12), (0.13, -0.05, 0.13), (-0.1, 0.24, 0.125), (0.2, 0.36, 0.07), (0.17, -0.4, 0.06))):
        s.ball((x, 0.014, z), (r, 0.022, r * 0.8), STONE_LIGHT if i % 2 else STONE, 8, 4, dent=0.08)


@piece("road", long=4.0, lanes=[-0.36, 0.36])
def road(s):
    """Four metres along X, a metre and a half wide, with a kerb and a dashed line."""
    s.vary = 0.0
    for part in (s.box((0, -0.03, 0), (4.0, 0.06, 1.5), 0x6B747C, skip="xXy"), *(s.box((0, 0.002, z * 0.79), (4.0, 0.05, 0.09), 0xD8D0C2, skip="xXy") for z in (-1, 1))):
        part.flat = True
    for x in (-1.5, -0.5, 0.5, 1.5):
        s.box((x, 0.003, 0), (0.5, 0.004, 0.06), 0xF7E3A1).flat = True


# ---------------------------------------------------------------- trees and what grows wild

def trunk(s, high, r, colour=0x9A6B45, bend=0.05):
    s.rod((0, -0.03, 0), (bend * 0.4, high * 0.5, 0), (r * 1.35, r), colour, 7, caps=(False, False))
    s.rod((bend * 0.4, high * 0.5, 0), (bend, high, 0), (r, r * 0.8), colour, 7, caps=(False, False))


def crown(s, puffs, colours):
    for i, (x, y, z, r) in enumerate(puffs):
        s.ball((x, y, z), (r, r * 0.92, r), colours[i % len(colours)], 9, 6, dent=0.05)


@piece("tree-round", high=1.9)
def tree_round(s):
    trunk(s, 0.8, 0.075)
    crown(s, ((0.02, 1.15, 0.0, 0.5), (0.3, 1.0, 0.16, 0.32), (-0.3, 1.02, 0.1, 0.33), (0.05, 1.5, -0.03, 0.36), (0.02, 0.98, 0.32, 0.3)), (0x5FA843, 0x6DB64C, 0x57A03E, 0x7CC257, 0x6DB64C))


@piece("tree-apple", high=1.7)
def tree_apple(s):
    trunk(s, 0.7, 0.085, bend=0.03)
    puffs = ((0.0, 1.0, 0.0, 0.5), (0.34, 0.92, 0.12, 0.33), (-0.34, 0.93, 0.1, 0.33), (0.03, 1.3, 0.0, 0.36), (0.04, 0.88, 0.34, 0.3))
    crown(s, puffs, (0x6CB446, 0x79C050, 0x64AB40, 0x86CA5B, 0x79C050))
    for x, y, z in ((0.32, 0.8, 0.42), (0.1, 1.1, 0.47), (0.52, 1.05, 0.3), (-0.2, 0.95, 0.42), (0.36, 1.28, 0.22), (-0.42, 0.78, 0.34), (0.02, 0.72, 0.6), (-0.08, 1.45, 0.26), (0.6, 0.82, 0.1), (0.3, 1.0, 0.45)):
        s.ball((x, y, z), 0.055, RED, 7, 5)


@piece("tree-poplar", high=2.6)
def tree_poplar(s):
    trunk(s, 0.5, 0.07, bend=0.0)
    s.lathe([(0.12, 0.35), (0.3, 0.7), (0.34, 1.2), (0.26, 1.8), (0.13, 2.3), (0.0, 2.55)], 0x5A9E3F, 9, cap=False)
    for i in range(9):
        a = i * 2.4
        y = 0.65 + 0.2 * i
        r = 0.3 * (1 - max(0, (y - 1.2)) / 1.7)
        s.ball((math.cos(a) * r, y, math.sin(a) * r), (0.14, 0.2, 0.14), 0x6DB04B if i % 2 else 0x64A744, 7, 4)


@piece("tree-pine", high=2.0)
def tree_pine(s):
    trunk(s, 0.4, 0.07, 0x86583A, 0.0)
    for k, (r, y, top) in enumerate(((0.52, 0.3, 0.98), (0.42, 0.68, 1.36), (0.31, 1.06, 1.7), (0.2, 1.42, 2.02))):
        s.lathe([(r * 0.6, y - 0.03), (r, y), (r * 0.62, y + (top - y) * 0.42), (0.0, top)], (0x3A7F50, 0x41895A, 0x489463, 0x519E6B)[k], 9, cap=False, start=0.4 * k)


@piece("bush")
def bush(s):
    crown(s, ((0.0, 0.17, 0.0, 0.22), (0.2, 0.13, 0.06, 0.16), (-0.19, 0.13, 0.04, 0.17), (0.03, 0.13, 0.17, 0.15)), (0x5FA843, 0x6DB64C, 0x57A03E, 0x7CC257))


@piece("bush-roses")
def bush_roses(s):
    crown(s, ((0.0, 0.18, 0.0, 0.23), (0.2, 0.13, 0.06, 0.17), (-0.2, 0.14, 0.04, 0.17), (0.02, 0.13, 0.18, 0.16)), (0x4F9440, 0x5DA34A, 0x4F9440, 0x65AC51))
    for i, (x, y, z) in enumerate(((0.1, 0.33, 0.16), (-0.12, 0.31, 0.16), (0.28, 0.23, 0.14), (0.05, 0.22, 0.32), (-0.28, 0.24, 0.13), (0.0, 0.4, 0.0), (0.18, 0.13, 0.27), (-0.15, 0.17, 0.27))):
        s.ball((x, y, z), 0.042, (0xF27C8A, 0xFFF1F2, 0xE9546B)[i % 3], 6, 4)


@piece("flowers-daisy")
def flowers_daisy(s):
    for i in range(6):
        a = i * 2.4
        x, z, h = math.cos(a) * 0.05 * i ** 0.8, math.sin(a) * 0.05 * i ** 0.8, 0.1 + 0.025 * (i % 3)
        s.rod((x, 0, z), (x, h, z), 0.007, LEAF, 4, caps=(False, False))
        G.flower(s, (x, h, z), 0.036, WHITE, YELLOW)
    tussock(s, 0.02, 0.02, 0.9, GRASS_DARK)


@piece("flowers-tulip")
def flowers_tulip(s):
    for i in range(6):
        a = i * 2.4 + 1
        x, z, h = math.cos(a) * 0.055 * i ** 0.8, math.sin(a) * 0.055 * i ** 0.8, 0.13 + 0.03 * (i % 3)
        s.rod((x, 0, z), (x, h, z), 0.008, LEAF, 4, caps=(False, False))
        s.lathe([(0.014, h - 0.01), (0.034, h + 0.02), (0.026, h + 0.06), (0.0, h + 0.045)], (RED, YELLOW, 0xF27C8A)[i % 3], 6, (x, 0, z), cap=False)
        G.leaf(s, (x, 0, z), (math.cos(a) * 0.4, 1, math.sin(a) * 0.4), 0.11, 0.035, LEAF, 0.2)


@piece("sunflowers", high=0.95)
def sunflowers(s):
    for i, (x, z, h) in enumerate(((-0.17, 0.0, 0.78), (0.05, 0.06, 0.92), (0.24, -0.02, 0.7))):
        s.rod((x, 0, z), (x, h, z), 0.017, LEAF_DARK, 5, caps=(False, False))
        for k in range(3):
            a = 2.2 * k + i
            G.leaf(s, (x, h * (0.3 + 0.2 * k), z), (math.cos(a), 0.4, math.sin(a)), 0.18, 0.1, LEAF, 0.4)
        s.at((x, h, z + 0.02), S.turn("y", 30 + 10 * i) @ S.turn("x", 62))
        for k in range(11):
            r = S.turn("y", 360 * k / 11)
            s.ball(r @ S.v(0.115, 0.0, 0), (0.05, 0.014, 0.03) if k % 2 else (0.045, 0.014, 0.03), YELLOW, 5, 3)
        s.lathe([(0.115, -0.012), (0.115, 0.012)], YELLOW, 11)
        s.ball((0, 0.012, 0), (0.075, 0.022, 0.075), 0x8A5327, 9, 4)
        s.at()


@piece("grass-tuft")
def grass_tuft(s):
    for x, z, k in ((0, 0, 1.2), (0.08, 0.05, 0.9), (-0.07, 0.04, 0.85)):
        tussock(s, x, z, k, GRASS_DARK)


@piece("rocks")
def rocks(s):
    for i, (x, z, r) in enumerate(((0, 0, 0.17), (0.2, 0.07, 0.11), (-0.17, 0.1, 0.09))):
        s.ball((x, r * 0.42, z), (r, r * 0.72, r * 0.86), STONE if i % 2 else 0xB6B4AD, 8, 5, dent=0.12)


@piece("hay-roll")
def hay_roll(s):
    s.at((0, 0.24, 0), S.turn("x", 90))
    s.lathe([(0.21, -0.18), (0.24, -0.165), (0.24, 0.165), (0.21, 0.18)], STRAW, 12)
    s.lathe([(0.21, -0.18), (0.0, -0.182)], 0xD9AE48, 12, cap=False)
    for r in (0.07, 0.14):
        s.lathe([(r, 0.18), (r, 0.186), (r - 0.018, 0.186)], 0xC9973A, 11, cap=False)
    for y in (-0.08, 0.08):
        s.lathe([(0.2405, y - 0.01), (0.244, y), (0.2405, y + 0.01)], 0xC98F3B, 12, cap=False)


@piece("scarecrow", high=1.1)
def scarecrow(s):
    s.rod((0, 0, 0), (0, 0.85, 0), 0.026, WOOD, 6)
    s.rod((-0.36, 0.66, 0), (0.36, 0.66, 0), 0.022, WOOD, 6)
    s.lathe([(0.15, 0.32), (0.125, 0.5), (0.11, 0.7), (0.05, 0.76)], BLUE, 9)
    for x in (-1, 1):
        s.rod((x * 0.08, 0.68, 0), (x * 0.3, 0.655, 0), (0.062, 0.055), RED, 7)
        for k in range(4):
            a = math.tau * k / 4
            s.rod((x * 0.3, 0.655 + 0.02 * math.sin(a), 0.02 * math.cos(a)), (x * 0.4, 0.645 + 0.05 * math.sin(a), 0.05 * math.cos(a)), 0.008, STRAW, 4)
    for x in (-0.05, 0.05):
        s.box((x, 0.6, 0.115), (0.03, 0.2, 0.012), BLUE_DARK, S.turn("x", -7))
    s.ball((0, 0.87, 0), (0.105, 0.11, 0.1), 0xE8CE98, 9, 6)
    for x in (-1, 1):
        s.ball((x * 0.036, 0.885, 0.092), (0.012, 0.015, 0.008), INK, 5, 3)
    s.ball((0, 0.86, 0.1), (0.014, 0.012, 0.02), ORANGE, 5, 3)
    s.box((0, 0.822, 0.09), (0.06, 0.008, 0.01), INK)
    s.lathe([(0.2, 0.93), (0.21, 0.94), (0.11, 0.965), (0.085, 1.07), (0.0, 1.09)], STRAW, 10, cap=False)
    s.lathe([(0.2, 0.93), (0.06, 0.93)], 0xC9973A, 10, cap=False)
    s.lathe([(0.111, 0.965), (0.114, 0.975), (0.108, 0.995)], RED, 10, cap=False)


@piece("well", high=1.0)
def well(s):
    s.masonry(0.27, 0.0, 0.3, STONE_LIGHT, 3, 9, 1.0, STONE_DARK, bevel=0.01)
    s.lathe([(0.31, 0.3), (0.31, 0.345), (0.2, 0.345), (0.2, 0.24)], STONE, 11, cap=False)
    s.lathe([(0.205, 0.25), (0.0, 0.25)], WATER, 11, cap=False)
    for x in (-0.25, 0.25):
        s.box((x, 0.6, 0), (0.055, 0.56, 0.055), WOOD, bevel=0.01)
    s.rod((-0.3, 0.68, 0), (0.33, 0.68, 0), 0.026, WOOD_LIGHT, 7)
    s.rod((0, 0.67, 0), (0, 0.5, 0), 0.007, CUT, 4)
    s.lathe([(0.04, 0.4), (0.052, 0.49)], WOOD, 8)
    s.roof(0.62, 0.42, 0.86, 1.06, RED, 3, 4, 0.026, 0.05, RED_DARK, WOOD, 0.03)


@piece("pond", half=[1.5, 1.0])
def pond(s):
    """Water in a ring of stones and reeds, with two lily leaves."""
    s.vary = 0.03

    def shore(k):
        return [(math.cos(a) * 1.45 * k * (1 + 0.08 * math.sin(3 * a + 1)), math.sin(a) * 0.95 * k * (1 + 0.07 * math.sin(2 * a))) for a in (math.tau * i / 26 for i in range(26))]
    s.slab(shore(1.06), 0.014, 0xD9BD8A, (0, 0.007, 0), S.turn("x", -90))
    s.slab(shore(0.95), 0.008, WATER, (0, 0.014, 0), S.turn("x", -90))
    s.slab(shore(0.62), 0.006, 0x77C3E4, (0.1, 0.0195, 0.03), S.turn("x", -90))
    for i in range(15):
        a = math.tau * i / 15 + 0.1
        r = 0.09 + 0.03 * S.wobble("stone", i)
        s.ball((math.cos(a) * 1.5 * (1 + 0.08 * math.sin(-3 * a + 1)), 0.03, math.sin(a) * 0.98), (r, r * 0.6, r * 0.85), STONE if i % 3 else STONE_LIGHT, 7, 4, dent=0.1)
    for i in range(9):
        a = 3.4 + 0.18 * i
        x, z, h = math.cos(a) * 1.28, math.sin(a) * 0.82, 0.32 + 0.09 * (i % 3)
        s.rod((x, 0, z), (x + 0.02, h, z), 0.009, LEAF_DARK, 4, caps=(False, False))
        s.rod((x + 0.02, h - 0.1, z), (x + 0.022, h + 0.02, z), 0.02, 0x8A5327, 6)
        G.leaf(s, (x, 0, z), (0.3, 1, 0.1 * (i % 3)), 0.3, 0.035, LEAF, 0.3)
    for x, z, r in ((0.55, 0.28, 0.13), (0.3, 0.42, 0.1), (-0.5, -0.1, 0.11)):
        s.lathe([(r, 0.022), (r, 0.03)], 0x57A03E, 9, (x, 0, z))
    G.flower(s, (0.55, 0.055, 0.28), 0.06, 0xFFD5DE, YELLOW)


@piece("puff")
def puff(s):
    """Smoke and dust: a soft ball to scale, move and fade."""
    s.ball((0, 0, 0), 0.1, 0xF7F2E8, 8, 6, dent=0.05)


@piece("heart")
def heart(s):
    """What an animal shows that is cared for; its front is z = 0."""
    points = []
    for i in range(20):
        t = math.tau * i / 20
        points.append((0.0068 * 16 * math.sin(t) ** 3, 0.0068 * (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t))))
    s.slab(points, 0.05, 0xF0566B)
    s.slab([(x * 0.8, y * 0.8) for x, y in points], 0.066, 0xFF7C8B)


# ---------------------------------------------------------------- cars, 1.25 m long, that look along +X

def car_wheels():
    return [[0.36, 0.115, 0.235], [-0.36, 0.115, 0.235], [0.36, 0.115, -0.235], [-0.36, 0.115, -0.235]]


def lamps(s, front, back, y, half):
    for z in (-1, 1):
        s.ball((front, y, z * half), (0.02, 0.04, 0.045), 0xFFF3C2, 7, 4)
        s.ball((back, y, z * half), (0.018, 0.035, 0.04), 0xD0342C, 7, 4)


def hatchback(colour):
    def build(s):
        light = S_light(colour, 18)
        s.box((0, 0.21, 0), (1.14, 0.2, 0.52), colour, bevel=0.055)
        s.box((0.0, 0.12, 0), (1.04, 0.1, 0.47), INK, bevel=0.02)
        s.box((-0.08, 0.4, 0), (0.7, 0.24, 0.46), light, bevel=0.05, taper=(0.72, 0.84))
        s.box((-0.08, 0.392, 0), (0.722, 0.16, 0.4), GLASS, bevel=0.02, taper=(0.76, 0.86))
        s.box((-0.08, 0.392, 0), (0.56, 0.16, 0.478), GLASS, bevel=0.02, taper=(0.76, 0.86))
        s.box((-0.08, 0.4, 0), (0.05, 0.22, 0.484), light, taper=(1.0, 0.84))
        s.box((-0.08, 0.525, 0), (0.5, 0.03, 0.39), light, bevel=0.014)
        for x in (-0.58, 0.58):
            s.box((x, 0.15, 0), (0.05, 0.07, 0.5), 0xD9DEE2, bevel=0.016)
        lamps(s, 0.57, -0.57, 0.235, 0.18)
        s.box((0.578, 0.2, 0), (0.01, 0.05, 0.18), INK)
        for z in (-1, 1):
            s.box((-0.13, 0.27, z * 0.262), (0.07, 0.018, 0.01), 0xD9DEE2)
            s.ball((0.24, 0.35, z * 0.27), (0.03, 0.025, 0.025), light, 6, 4)
    return build


piece("car-red", wheels=car_wheels(), length=1.2)(hatchback(0xE2483D))
piece("car-yellow", wheels=car_wheels(), length=1.2)(hatchback(0xF4BE3A))


@piece("car-pickup", wheels=car_wheels(), length=1.25)
def car_pickup(s):
    """A blue pick-up with the market's crates."""
    c, light = 0x3F86BF, 0x5B9DD0
    s.box((0, 0.21, 0), (1.18, 0.17, 0.52), c, bevel=0.045)
    s.box((0.0, 0.12, 0), (1.08, 0.1, 0.47), INK, bevel=0.02)
    s.box((0.1, 0.42, 0), (0.42, 0.28, 0.46), light, bevel=0.05, taper=(0.74, 0.86))
    s.box((0.1, 0.415, 0), (0.44, 0.15, 0.4), GLASS, bevel=0.02, taper=(0.78, 0.88))
    s.box((0.1, 0.415, 0), (0.3, 0.15, 0.478), GLASS, bevel=0.02, taper=(0.78, 0.88))
    s.box((-0.36, 0.29, 0), (0.44, 0.03, 0.44), WOOD_LIGHT)
    for z in (-1, 1):
        s.box((-0.355, 0.345, z * 0.235), (0.47, 0.13, 0.035), c, bevel=0.01)
    s.box((-0.58, 0.345, 0), (0.035, 0.13, 0.5), c, bevel=0.01)
    for x, z, fill in ((-0.26, 0.1, 0xE0352B), (-0.26, -0.11, 0x8CC751), (-0.46, 0.0, ORANGE)):
        s.box((x, 0.36, z), (0.17, 0.11, 0.18), WOOD, bevel=0.008)
        for i in range(4):
            s.ball((x + 0.036 * (1 if i % 2 else -1), 0.425, z + 0.036 * (1 if i > 1 else -1)), 0.036, fill, 6, 4)
    for x in (-0.61, 0.6):
        s.box((x, 0.15, 0), (0.05, 0.07, 0.5), 0xD9DEE2, bevel=0.016)
    lamps(s, 0.59, -0.6, 0.235, 0.18)


@piece("car-van", wheels=car_wheels(), length=1.25)
def car_van(s):
    """The dairy's van."""
    s.box((0, 0.21, 0), (1.18, 0.2, 0.54), 0x7CC3E0, bevel=0.05)
    s.box((0.0, 0.12, 0), (1.08, 0.1, 0.48), INK, bevel=0.02)
    s.box((-0.12, 0.47, 0), (0.9, 0.4, 0.52), 0xFBF7EC, bevel=0.07)
    s.box((0.36, 0.41, 0), (0.24, 0.24, 0.48), 0xFBF7EC, bevel=0.05, taper=(0.5, 0.9))
    s.box((0.385, 0.42, 0), (0.22, 0.15, 0.42), GLASS, bevel=0.02, taper=(0.55, 0.9))
    s.box((0.27, 0.45, 0), (0.17, 0.16, 0.535), GLASS, bevel=0.02)
    for z in (-1, 1):  # a cow's head on its sides
        s.ball((-0.2, 0.48, z * 0.262), (0.09, 0.085, 0.012), INK, 9, 4)
        s.ball((-0.2, 0.44, z * 0.27), (0.062, 0.04, 0.012), 0xF2A9A0, 8, 4)
        for x in (-1, 1):
            s.ball((-0.2 + x * 0.035, 0.505, z * 0.273), (0.015, 0.018, 0.006), WHITE, 6, 3)
            s.ball((-0.2 + x * 0.1, 0.52, z * 0.262), (0.035, 0.02, 0.009), INK, 6, 3)
    for x in (-0.6, 0.6):
        s.box((x, 0.15, 0), (0.05, 0.07, 0.52), 0xD9DEE2, bevel=0.016)
    lamps(s, 0.59, -0.59, 0.235, 0.19)


@piece("car-wheel", radius=0.115)
def car_wheel(s):
    """Turns about Z; its outer face looks along +Z."""
    s.at((0, 0, 0), S.turn("x", 90))
    s.lathe([(0.085, -0.045), (0.115, -0.03), (0.115, 0.03), (0.085, 0.045)], 0x34383E, 12)
    s.lathe([(0.085, -0.0451), (0.0, -0.0452)], 0x34383E, 12, cap=False)
    s.lathe([(0.06, 0.045), (0.056, 0.053), (0.02, 0.05)], 0xE3E7EA, 9)
    for i in range(4):
        a = math.tau * i / 4
        s.ball((math.cos(a) * 0.035, 0.053, math.sin(a) * 0.035), 0.008, IRON, 4, 3)


# Pieces that do not stand on the ground, so that none of it darkens them.
GROUNDLESS = {"barn-door", "feed-mill-sails", "note", "puff", "heart", "car-wheel", "home-picture", "home-window", "road", "path", "home-floor-wood", "home-floor-tile", "home-floor-carpet",
              "tool-hoe", "tool-sickle", "tool-wrench"}
#: Pictures for the game's lists: icon -> (piece, turn about Y in degrees, how far the camera looks down).
ICONS = {**{f"item-{name}": (f"item-{name}", 0, 28) for name in ("wheat", "corn", "soybean", "carrot", "potato", "tomato", "chicken_feed", "cow_feed", "egg", "milk", "bread", "corn_bread", "potato_bread", "carrot_cake", "tomato_tart", "coin", "star")},
         **{f"tool-{name}": (f"tool-{name}", 35, 20) for name in ("hoe", "sickle", "mixing_bowl", "oven_mitt", "feed_bucket", "collection_pail", "wrench")},
         **{f"home-{name}": (f"home-{name}", 35, 30) for name in ("bed", "table", "chair", "sofa", "rug", "plant", "cabinet", "lamp", "kitchen_counter", "oven")},
         **{f"build-{name}": (piece_, 40, 30) for name, piece_ in (("silo", "silo"), ("barn", "barn-0"), ("farmhouse", "farmhouse"), ("feed_mill", "feed-mill"), ("chicken_coop", "chicken-coop"), ("cow_pasture", "cow-pasture"),
                                                                 ("delivery_board", "delivery-board"), ("tool_shed", "tool-shed"), ("farm_shop", "farm-shop"))}}
ICON_EDGE, ICON_COLUMNS = 128, 8


# ---------------------------------------------------------------- the farmhouse and the silo as they are

def structure(part):
    """farm_structures.py's model, its colours moved from ten materials into the vertices and shaded like the rest."""
    def make(name, collection, mat, rays):
        made, _ = F.build(part, collection)
        bpy.context.view_layer.update()
        obj = next(o for o in made.children_recursive if o.type == "MESH")
        mesh = obj.data
        colours = []
        for slot in mesh.materials:
            shader = next(n for n in slot.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
            colours.append(np.array(shader.inputs["Base Color"].default_value[:3]))
        mesh.calc_loop_triangles()
        turned = np.array(obj.matrix_world)
        points, normals, tones, triangles, known = [], [], [], [], {}
        for t in mesh.loop_triangles:
            corner = []
            for loop, v in zip(t.loops, t.vertices):
                p, n = turned[:3, :3] @ np.array(mesh.vertices[v].co) + turned[:3, 3], turned[:3, :3] @ np.array(mesh.corner_normals[loop].vector)
                key = (*np.round(p, 5), *np.round(n, 2), t.material_index)
                if key not in known:
                    known[key] = len(points)
                    points.append((p[0], p[2], -p[1]))
                    normals.append(S.unit((n[0], n[2], -n[1])))
                    tones.append(colours[t.material_index])
                corner.append(known[key])
            triangles.append(tuple(corner))
        for o in [*made.children_recursive, made]:
            bpy.data.objects.remove(o)
        s = S.Shape(name)
        part_ = S.Part(False, name)
        part_.points, part_.normals, part_.colours, part_.triangles = [np.array(p) for p in points], normals, tones, triangles
        s.parts = [part_]
        return s.object(collection, mat, rays=rays)
    return make


STRUCTURES = {"farmhouse": (structure("farmhouse"), {"chimney": [0.425, 2.16, -0.45], "door": [0.0, 0.0, 1.05], "top": 2.2}), "silo": (structure("silo"), {"bins": [[0.84, 0.0, 0.74], [-0.84, 0.0, 0.74], [0.84, 0.0, -0.74]], "slots": [[0.0, 0.0, 0.95], [0.27, 0.0, 0.9], [-0.27, 0.0, 0.9]], "top": 2.75})}


def material():
    mat = bpy.data.materials.new(MATERIAL)
    mat.use_nodes = True
    mat.use_backface_culling = True
    tree = mat.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Roughness"].default_value = 0.82
    shader.inputs["Metallic"].default_value = 0.0
    colours = tree.nodes.new("ShaderNodeVertexColor")
    colours.layer_name = "Color"
    tree.links.new(colours.outputs["Color"], shader.inputs["Base Color"])
    return mat


def names():
    return [*STRUCTURES, *PIECES, *G.PIECES]


def build(name, collection, mat, rays=40):
    if name in STRUCTURES:
        make, values = STRUCTURES[name]
        obj = make(name, collection, mat, rays)
    else:
        make, values = PIECES.get(name) or G.PIECES[name]
        s = S.Shape(name)
        s.vary = 0.03
        make(s)
        obj = s.object(collection, mat, ground=name not in GROUNDLESS, shade=0.62, rays=rays)
    obj["values"] = json.dumps(values)
    return obj


# ---------------------------------------------------------------- pictures

def icons(chosen, directory, mat):
    """One WebP sheet with a picture per icon on nothing, lit from the left, each piece filling its cell."""
    scene = bpy.data.scenes.new("icons")
    for energy, rotation in ((3.4, (0.7, -0.25, -0.5)), (1.0, (1.0, 0.4, 1.9))):
        light = bpy.data.lights.new("icon", "SUN")
        light.energy, light.angle = energy, 0.3
        obj = bpy.data.objects.new("icon", light)
        obj.rotation_euler = rotation
        scene.collection.objects.link(obj)
    world = bpy.data.worlds.new("icon")
    world.use_nodes = True
    ground = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    ground.inputs[0].default_value, ground.inputs[1].default_value = (0.86, 0.9, 1.0, 1.0), 0.75
    scene.world = world
    lens = bpy.data.cameras.new("icon")
    lens.type = "ORTHO"
    camera = bpy.data.objects.new("icon", lens)
    scene.collection.objects.link(camera)
    scene.camera = camera
    scene.render.engine = "CYCLES"
    scene.cycles.device, scene.cycles.samples, scene.cycles.seed = "CPU", 48, 0
    scene.cycles.use_adaptive_sampling = scene.cycles.use_denoising = False
    scene.render.threads_mode, scene.render.threads = "FIXED", 1
    scene.render.film_transparent = True
    scene.render.resolution_x = scene.render.resolution_y = ICON_EDGE
    scene.render.image_settings.file_format, scene.render.image_settings.color_mode, scene.render.image_settings.compression = "PNG", "RGBA", 100
    scene.view_settings.view_transform = "Standard"
    rows = -(-len(chosen) // ICON_COLUMNS)
    cells = {icon: [i % ICON_COLUMNS, i // ICON_COLUMNS] for i, icon in enumerate(chosen)}
    sheet = np.zeros((rows * ICON_EDGE, ICON_COLUMNS * ICON_EDGE, 4), np.float32)
    for icon in chosen:
        name, turned, down = ICONS[icon]
        source = bpy.data.objects.get(name) or build(name, bpy.context.scene.collection, mat, 24)
        obj = bpy.data.objects.new("subject", source.data)
        scene.collection.objects.link(obj)
        obj.rotation_euler = (0, 0, math.radians(turned))
        if name.startswith("tool-") and name[5:] in ("hoe", "sickle", "wrench"):  # long things lie across the picture
            obj.rotation_euler = (0, math.radians(-38), math.radians(turned - 90 if name == "tool-sickle" else turned))
        points = np.array([obj.rotation_euler.to_matrix() @ v.co for v in source.data.vertices])
        towards = Vector((0.0, -math.cos(math.radians(down)), math.sin(math.radians(down))))
        side, up = Vector((1, 0, 0)), Vector((0, math.sin(math.radians(down)), math.cos(math.radians(down))))
        a, b = points @ np.array(side), points @ np.array(up)
        middle = side * (a.min() + a.max()) / 2 + up * (b.min() + b.max()) / 2
        lens.ortho_scale = 1.06 * max(a.max() - a.min(), b.max() - b.min())
        camera.location = middle + towards * 20
        camera.rotation_euler = towards.to_track_quat("Z", "Y").to_euler()
        path = os.path.join(directory, f"{icon}.png")
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True, scene=scene.name)
        image = bpy.data.images.load(path)
        at = cells[icon]
        picture = np.empty(ICON_EDGE * ICON_EDGE * 4, np.float32)
        image.pixels.foreach_get(picture)
        top = (rows - 1 - at[1]) * ICON_EDGE
        sheet[top:top + ICON_EDGE, at[0] * ICON_EDGE:(at[0] + 1) * ICON_EDGE] = picture.reshape(ICON_EDGE, ICON_EDGE, 4)
        bpy.data.images.remove(image)
        os.remove(path)
        bpy.data.objects.remove(obj)
    atlas = bpy.data.images.new("icons", ICON_COLUMNS * ICON_EDGE, rows * ICON_EDGE, alpha=True)
    atlas.pixels.foreach_set(sheet.ravel())
    path = os.path.join(directory, "icons.webp")
    atlas.file_format, atlas.filepath_raw = "WEBP", path
    atlas.save(quality=90)
    with open(path, "rb") as handle:
        data = base64.b64encode(handle.read()).decode("ascii")
    os.remove(path)
    bpy.data.scenes.remove(scene)  # the exporter writes every scene there is
    return {"edge": ICON_EDGE, "columns": ICON_COLUMNS, "rows": rows, "cells": cells, "webp": data}


def bind(shapes, goods, structures):
    global S, G, F
    S, G, F = shapes, goods, structures
    G.bind(S)


def generate(output_path, arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) - {"schemaVersion", "pieces", "icons"}:
        raise ValueError("toy farm arguments must be {schemaVersion: 1} with an optional list of pieces and of icons")
    bind(*(_Module(inputs.load_source(name)) for name in ("shapes", "goods", "structures")))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat = material()
    pieces = {}
    for name in arguments.get("pieces") or names():
        obj = build(name, bpy.context.scene.collection, mat)
        points = [(p.co.x, p.co.z, -p.co.y) for p in obj.data.vertices]
        pieces[name] = {"triangles": len(obj.data.polygons), **json.loads(obj["values"]),
                        "bounds": {"min": [round(min(p[i] for p in points), 4) for i in range(3)], "max": [round(max(p[i] for p in points), 4) for i in range(3)]}}
        del obj["values"]
    pictures = icons(list(ICONS) if arguments.get("icons") is None else arguments["icons"], os.path.dirname(output_path), mat)
    bpy.ops.object.select_all(action="DESELECT")
    for name in pieces:
        bpy.data.objects[name].select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=False, export_normals=True, export_tangents=False,
        export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_animations=False, export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": "toy-farm-v1", "unit": "meter", "axes": "right-handed-y-up", "facing": "+Z", "pieces": pieces, "icons": pictures}


class _Module:
    """The names of a declared input, as attributes."""

    def __init__(self, loaded):
        self.__dict__.update(loaded if isinstance(loaded, dict) else vars(loaded))
