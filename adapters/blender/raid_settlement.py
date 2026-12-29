"""The Raid Defense settlement (docs/raid-settlement.md): a frontier town of timber, stone and shingle on 1 m cells, its towers with
the parts that aim and fire, its building sites, damage and ruins, the raiders' gates, roads, shots and stock.

One run builds one GLB in which every piece is a node of its own at the origin. The pieces share one untextured material whose
colour is in the vertices; ``raid_settlement_shapes.py`` (the Python input ``shapes``) lays them. A piece's numbers for the game
(where a turret turns, where stock lies, where a shot starts) are its node's extras.

Frame: metres, glTF right-handed, +Y up, front +Z, the origin in the middle of the cell on the ground. A part that turns has its
origin where it turns. Whatever aims looks along +Z.

Settlers are blue and gold over warm timber, raiders red and black: that is how a player tells them apart from far away.
"""
import json
import math

import bpy
import numpy as np

S = None  # raid_settlement_shapes.py

TIMBER, TIMBER_LIGHT, TIMBER_DARK, CUT = 0xA06E40, 0xC58F55, 0x70492D, 0xE9C893
BARK = 0x7A5435
STONE, STONE_LIGHT, STONE_DARK = 0xA7A296, 0xC2BCAE, 0x817C74
PLASTER, STRAW = 0xEBDDBA, 0xD9A94E
BLUE, BLUE_DARK, SHINGLE, SHINGLE_DARK = 0x3A76AC, 0x28588A, 0xC9743C, 0x9A5530
IRON, IRON_LIGHT, BRONZE, GOLD = 0x4A5259, 0x8B959C, 0xB97B35, 0xE6B53F
RED, RED_DARK, BLACK, BONE = 0xC23A2C, 0x86241E, 0x2D2729, 0xE8DFC8
ROPE, CLOTH, EARTH, GRAVEL = 0xCDB284, 0xE9E2CF, 0x8C6B48, 0xB49A74
LAMP, FIRE, EMBER = 0xFFD27A, 0xFFB03A, 0xFF7A2A

PIECES = {}


def piece(name, hurt=None, **values):
    """Registers a builder. ``hurt`` also makes ``<name>-hurt``, the same thing after a fight."""
    def register(build):
        PIECES[name] = (build, values, None)
        if hurt is not None:
            PIECES[f"{name}-hurt"] = (build, values, hurt)
        return build
    return register


def corners(half):
    return [(x * half, z * half) for x, z in ((-1, -1), (1, -1), (1, 1), (-1, 1))]


# ---------------------------------------------------------------- shared furniture

def window(s, x, y, z, facing=0, wide=0.13, high=0.15, lit=True):
    """A small window with a frame and a sill; it glows at night."""
    r = S.turn("y", facing)
    o = np.array((x, y, z), float)
    s.box(o, (wide + 0.05, high + 0.05, 0.03), TIMBER_DARK, r, loose=False, skip="z")
    s.box(o + r @ S.v(0, 0, 0.014), (wide, high, 0.02), LAMP if lit else 0x3B4A55, r, loose=False, glow=1.0 if lit else 0.0, skip="z")
    s.box(o + r @ S.v(0, 0, 0.022), (0.018, high, 0.018), TIMBER_DARK, r, loose=False, skip="z")
    s.box(o + r @ S.v(0, -high / 2 - 0.03, 0.02), (wide + 0.09, 0.025, 0.05), TIMBER_LIGHT, r, loose=True)


def door(s, x, z, facing=0, wide=0.2, high=0.34, y=0.0, colour=BLUE_DARK):
    r = S.turn("y", facing)
    o = np.array((x, y, z), float)
    s.box(o + S.v(0, high / 2 + 0.01, 0), (wide + 0.07, high + 0.06, 0.035), TIMBER_DARK, r, loose=False, skip="z")
    s.box(o + r @ S.v(0, high / 2, 0.014), (wide, high, 0.03), colour, r, loose=False, skip="z")
    s.box(o + r @ S.v(wide * 0.3, high * 0.48, 0.033), (0.03, 0.03, 0.02), GOLD, r, loose=False, skip="z")
    s.box(o + r @ S.v(0, 0.015, 0.07), (wide + 0.1, 0.03, 0.12), STONE_LIGHT, r, bevel=0.008, loose=False)


def banner(s, x, y, z, facing=0, wide=0.17, long=0.34, colour=BLUE, sign=GOLD):
    """Cloth hanging from a bar, with a sign on it."""
    r = S.turn("y", facing)
    o = np.array((x, y, z), float)
    s.rod(o + r @ S.v(-wide * 0.68, 0, 0.02), o + r @ S.v(wide * 0.68, 0, 0.02), 0.012, TIMBER_DARK, 5, loose=False)
    s.slab([(-wide / 2, 0), (wide / 2, 0), (wide / 2, -long), (0, -long * 0.8), (-wide / 2, -long)], 0.014, colour, o + r @ S.v(0, 0, 0.02), r)
    s.slab([(0, 0.045), (0.04, 0), (0, -0.045), (-0.04, 0)], 0.01, sign, o + r @ S.v(0, -long * 0.38, 0.032), r)


def pole(s, x, z, low, high, colour=TIMBER_DARK):
    s.rod((x, low, z), (x, high, z), (0.017, 0.012), colour, 5, loose=False)
    s.ball((x, high, z), 0.026, GOLD, 5, 3, loose=False)


def crate(s, x, y, z, size=0.16, yaw=0.0, colour=TIMBER_LIGHT):
    r = S.turn("y", yaw)
    o = np.array((x, y + size / 2, z), float)
    s.box(o, (size, size, size), colour, r, bevel=size * 0.07, loose=True)
    for k in (-1, 1):
        s.box(o + S.v(0, k * size * 0.4, 0), (size * 1.06, size * 0.14, size * 1.06), TIMBER_DARK, r, loose=True)


def barrel(s, x, y, z, radius=0.075, high=0.18, colour=TIMBER):
    s.lathe([(radius * 0.82, y), (radius, y + high * 0.5), (radius * 0.82, y + high)], colour, 8, (x, 0, z), loose=True)
    for k in (0.24, 0.76):
        s.lathe([(radius * 0.99, y + high * k - 0.012), (radius * 0.99, y + high * k + 0.012)], IRON, 8, (x, 0, z), loose=True, cap=False)


def stones(s, places, colour=STONE):
    for i, (x, z, size) in enumerate(places):
        s.ball((x, size * 0.45, z), (size, size * 0.72, size * 0.9), colour, 6, 4, loose=True, dent=0.12)


def logs_row(s, centre, count, length, radius, along="z", rows=1, colour=BARK):
    """A stack of logs, one row lying in the hollows of the other."""
    x, y, z = centre
    for row in range(rows):
        for i in range(count - row):
            a = (i - (count - row - 1) / 2) * radius * 2.05
            h = y + radius + row * radius * 1.78
            grow = length / 2 + 0.012 * S.wobble(s.name, row, i, "log")
            if along == "z":
                s.rod((x + a, h, z - grow), (x + a, h, z + grow), radius, colour, 7, ends=CUT, loose=True)
            else:
                s.rod((x - grow, h, z + a), (x + grow, h, z + a), radius, colour, 7, ends=CUT, loose=True)


def posts(s, half_low, half_high, low, high, size, colour=TIMBER, spots=None):
    """Four corner posts that lean in."""
    for x, z in (spots or corners(1)):
        a, b = S.v(x * half_low, low, z * half_low), S.v(x * half_high, high, z * half_high)
        middle, along = (a + b) / 2, S.unit(b - a)
        side = S.unit(np.cross(along, S.v(0, 0, 1)))
        frame = np.stack([side, along, np.cross(side, along)], axis=1)
        s.box(middle, (size, np.linalg.norm(b - a), size), colour, frame, bevel=size * 0.16, loose=False)


def brace(s, a, b, size, colour=TIMBER_DARK, loose=True):
    """A board from ``a`` to ``b``."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    along = S.unit(b - a)
    side = S.unit(np.cross(along, S.v(0, 1, 0) if abs(along[1]) < 0.95 else S.v(1, 0, 0)))
    s.box((a + b) / 2, (size, size * 1.5, np.linalg.norm(b - a)), colour, np.stack([side, np.cross(along, side), along], axis=1), loose=loose)


def crossed(s, half_low, half_high, low, high, size=0.035, sides=(0, 90, 180, 270)):
    """Crossed boards between the corner posts."""
    for facing in sides:
        r = S.turn("y", facing)
        for k in (-1, 1):
            brace(s, r @ S.v(-k * half_low, low, half_low + size * 0.7), r @ S.v(k * half_high, high, half_high + size * 0.7), size)


# ---------------------------------------------------------------- the town hall

HALL = {"footprint": [3, 3], "bars": 2.75, "flag": [0, 2.62, -0.02], "smoke": [-0.62, 1.95, -0.3], "door": [0, 0, 0.95], "fire": [1.12, 0.04, 1.12],
        "slots": [[-1.24, 0.034, 0.62], [-0.96, 0.034, 1.24], [-1.24, 0.034, 1.24], [-1.24, 0.034, 0.96], [-1.24, 0.184, 1.24], [-1.24, 0.184, 0.96], [-0.96, 0.184, 1.24], [-1.24, 0.184, 0.62]]}


@piece("town-hall", hurt=0.5, **HALL)
def town_hall(s):
    # A plaza of slabs that people walk over, low enough to stand on.
    for i in range(3):
        for k in range(3):
            if i == k == 1:
                continue
            x, z = (i - 1) * 0.96, (k - 1) * 0.96
            for a in (-0.235, 0.235):
                for b in (-0.235, 0.235):
                    s.box((x + a, 0.012, z + b), (0.455, 0.044, 0.455), GRAVEL if (i + k) % 2 else 0xBFA680, bevel=0.016, loose=False, skip="y")
    s.vary = 0.09
    s.masonry(0.82, 0.0, 0.26, STONE, 2, 4, 0.97)
    s.box((0, 0.13, 0), (1.5, 0.26, 1.5), STONE_DARK, loose=False, skip="y")
    # Walls of plaster in a timber frame.
    s.box((0, 0.62, 0), (1.46, 0.74, 1.46), PLASTER, loose=False, skip="yY")
    for x, z in corners(0.73):
        s.box((x, 0.62, z), (0.12, 0.76, 0.12), TIMBER, bevel=0.018, loose=False)
    for facing in (0, 90, 180, 270):
        r = S.turn("y", facing)
        for y in (0.29, 0.97):
            s.box(r @ S.v(0, y, 0.735), (1.42, 0.075, 0.07), TIMBER, r, loose=False)
        for x in (-0.34, 0.34):
            s.box(r @ S.v(x, 0.62, 0.732), (0.07, 0.62, 0.05), TIMBER, r, loose=True, skip="z")
        if facing:
            for x in (-0.54, 0.54):
                brace(s, r @ S.v(x - 0.13 * np.sign(x), 0.34, 0.737), r @ S.v(x + 0.11 * np.sign(x), 0.92, 0.737), 0.035, TIMBER)
            window(s, *(r @ S.v(0, 0.64, 0.738)), facing, 0.22, 0.24)
        else:
            for x in (-0.54, 0.54):
                window(s, x, 0.64, 0.738, 0, 0.17, 0.22)
    # The porch: steps, two posts and its own little roof.
    for k, (z, y) in enumerate(((1.0, 0.05), (0.89, 0.13))):
        s.box((0, y, z), (0.62, 0.1, 0.16), STONE_LIGHT, bevel=0.014, loose=False)
    door(s, 0, 0.745, 0, 0.3, 0.5, 0.2)
    for x in (-0.3, 0.3):
        s.rod((x, 0.1, 1.02), (x, 0.8, 1.02), 0.035, TIMBER_LIGHT, 7, loose=False)
    for side in (-1, 1):
        for k in range(3):
            y0, y1 = 0.78 + k * 0.075, 0.78 + (k + 1) * 0.075
            x0, x1 = side * (0.43 - k * 0.14), side * (0.43 - (k + 1) * 0.14)
            part, c = s.part(BLUE)
            out = S.unit(S.v(side * 0.5, 1, 0))
            q = [S.v(x0, y0 + 0.03, 0.72), S.v(x0, y0 + 0.03, 1.12), S.v(x1, y1 + 0.03, 1.12), S.v(x1, y1 + 0.03, 0.72)]
            s.put(part, q, [out] * 4, [c * 1.08, c * 1.08, c * 0.92, c * 0.92], [[0, 1, 2, 3] if side > 0 else [0, 3, 2, 1]])
            s.put(part, [S.v(x0, y0 - 0.005, 1.12), S.v(x0, y0 + 0.03, 1.12), S.v(x1, y1 + 0.03, 1.12), S.v(x1, y1 - 0.005, 1.12)], [S.v(0, 0, 1)] * 4, c * 0.8, [[0, 1, 2, 3][::-1] if side > 0 else [0, 1, 2, 3]])
    s.slab([(-0.36, 0.79), (0.36, 0.79), (0, 0.985)], 0.03, PLASTER, (0, 0, 1.06), loose=False)
    s.slab([(0, 0.95), (0.05, 0.87), (0, 0.8), (-0.05, 0.87)], 0.03, GOLD, (0, 0, 1.085), loose=False)
    # The great roof, a lantern tower on it and the chimney.
    s.vary = 0.08
    s.hip(0.86, 0.98, 1.78, BLUE, 6, 4, 0.045, tip=None)
    s.box((0, 1.72, 0), (0.5, 0.36, 0.5), PLASTER, loose=False, skip="yY")
    for x, z in corners(0.25):
        s.box((x, 1.74, z), (0.07, 0.4, 0.07), TIMBER, bevel=0.01, loose=False)
    for facing in (0, 90, 180, 270):
        r = S.turn("y", facing)
        window(s, *(r @ S.v(0, 1.76, 0.25)), facing, 0.2, 0.18)
    s.hip(0.31, 1.93, 2.4, BLUE, 4, 4, 0.035, tip=None)
    s.rod((0, 2.36, 0), (0, 2.78, 0), (0.02, 0.014), TIMBER_DARK, 6, loose=False)
    s.ball((0, 2.8, 0), 0.034, GOLD, 6, 4, loose=False)
    s.box((-0.62, 1.42, -0.3), (0.17, 0.86, 0.17), STONE, bevel=0.02, loose=False)
    s.box((-0.62, 1.87, -0.3), (0.23, 0.07, 0.23), STONE_DARK, bevel=0.015, loose=False)
    # What stands about: a bench, barrels and crates, all outside the way of who comes to the door.
    barrel(s, -1.26, 0.03, -1.22, 0.1, 0.24)
    barrel(s, -1.04, 0.03, -1.3, 0.09, 0.21)
    crate(s, 1.24, 0.03, -1.24, 0.24, 12)
    crate(s, 1.0, 0.03, -1.3, 0.18, -20)
    crate(s, 1.2, 0.27, -1.24, 0.15, 30)
    s.box((-1.24, 0.16, 0.0), (0.13, 0.035, 0.5), TIMBER_LIGHT, bevel=0.01, loose=True)
    for z in (-0.18, 0.18):
        s.box((-1.24, 0.085, z), (0.11, 0.12, 0.04), TIMBER_DARK, loose=True)


@piece("town-hall-ruin", footprint=[3, 3])
def town_hall_ruin(s):
    for i in range(3):
        for k in range(3):
            s.box(((i - 1) * 0.96, 0.012, (k - 1) * 0.96), (0.93, 0.044, 0.93), 0x8E7B60 if (i + k) % 2 else 0x99866A, bevel=0.016, loose=False, skip="y")
    s.masonry(0.82, 0.0, 0.26, STONE_DARK, 2, 4, 0.97)
    s.box((0, 0.13, 0), (1.5, 0.27, 1.5), 0x3A322C, loose=False, skip="y")
    for (x, z), high in zip(corners(0.73), (0.62, 0.34, 0.2, 0.5)):
        s.box((x, 0.2 + high / 2, z), (0.12, high, 0.12), 0x3B2C22, S.turn("z", 6 * S.wobble(x, z)), bevel=0.018, loose=False)
    s.box((-0.62, 0.62, -0.3), (0.19, 0.9, 0.19), STONE_DARK, bevel=0.02, loose=False)
    s.box((0.0, 0.42, -0.73), (0.9, 0.34, 0.07), 0xA8977A, S.turn("z", 3), loose=False)
    s.box((-0.73, 0.38, 0.12), (0.07, 0.28, 0.6), 0xA8977A, loose=False)
    for i in range(15):
        x, z = 0.62 * S.wobble("beam", i), 0.62 * S.wobble("beam", i, "z")
        r = S.turn("y", 180 * S.wobble("yaw", i)) @ S.turn("z", 24 * S.wobble("lean", i))
        s.box((x, 0.32 + 0.12 * abs(S.wobble("up", i)), z), (0.66, 0.075, 0.075), 0x42311F if i % 3 else TIMBER_DARK, r, loose=False)
    for i in range(16):
        r = S.turn("y", 180 * S.wobble("tile", i)) @ S.turn("x", 30 * S.wobble("tilt", i))
        s.box((0.95 * S.wobble("tx", i), 0.3 + 0.1 * S.wobble("ty", i) if i % 2 else 0.05, 0.95 * S.wobble("tz", i)), (0.2, 0.025, 0.15), BLUE_DARK if i % 3 else BLUE, r, loose=False)
    stones(s, [(1.0, 0.5, 0.1), (0.85, 0.9, 0.13), (-1.0, 0.7, 0.12), (-0.5, 1.05, 0.09), (0.2, 1.1, 0.11), (1.1, -0.6, 0.12), (-1.1, -0.5, 0.1)], STONE_DARK)


# ---------------------------------------------------------------- towers

def footing(s, half, level):
    """A tower's feet: stones that become a wall as the tower grows."""
    if level == 1:
        for x, z in corners(half):
            s.box((x, 0.05, z), (0.2, 0.12, 0.2), STONE, S.turn("y", 20 * S.wobble(x, z)), bevel=0.03, loose=False, skip="y")
    else:
        s.masonry(half + 0.06, 0.0, 0.2 if level == 2 else 0.34, STONE, 2 if level == 2 else 3, 4, 0.95)
        s.box((0, 0.1 if level == 2 else 0.17, 0), (half * 1.95, 0.2 if level == 2 else 0.34, half * 1.95), STONE_DARK, loose=False, skip="y")


def arrow_tower(level):
    def build(s):
        high = (0.98, 1.08, 1.2)[level - 1]
        footing(s, 0.34, level)
        posts(s, 0.36, 0.28, 0.06, high, 0.085)
        middle = 0.52 if level == 1 else high * 0.55
        half = 0.36 - 0.08 * middle / high
        if level == 1:
            crossed(s, 0.345, half, 0.12, middle - 0.03)
            crossed(s, half - 0.01, 0.275, middle + 0.05, high - 0.06, sides=(0, 90, 180, 270))
        else:
            # The lower storey is boarded up, with a door and slits.
            low = 0.18 if level == 2 else 0.32
            for facing in (0, 90, 180, 270):
                r = S.turn("y", facing)
                s.at(rotation=r)
                s.boards((-0.31, low, 0.3), (0.31, middle, 0.335), 5, TIMBER_LIGHT)
                s.at()
            door(s, 0, 0.345, 0, 0.17, 0.3, low - 0.14)
            crossed(s, half, 0.28, middle + 0.05, high - 0.06)
        for facing in (0, 90, 180, 270):
            r = S.turn("y", facing)
            s.box(r @ S.v(0, middle, half), (half * 2, 0.06, 0.06), TIMBER, r, loose=False)
        # The deck, its breastwork of boards with gaps to shoot through.
        s.boards((-0.42, high - 0.02, -0.42), (0.42, high + 0.035, 0.42), 6, TIMBER_LIGHT, loose=False)
        s.box((0, high - 0.05, 0), (0.72, 0.06, 0.72), TIMBER_DARK, loose=False)
        for facing in (0, 90, 180, 270):
            r = S.turn("y", facing)
            for x in (-0.3, 0.3):
                s.box(r @ S.v(x, high + 0.12, 0.405), (0.2, 0.2, 0.035), TIMBER, r, bevel=0.006, loose=True)
            s.box(r @ S.v(0, high + 0.075, 0.405), (0.42, 0.09, 0.03), TIMBER, r, loose=True)
        for x, z in corners(0.4):
            s.box((x, high + 0.14, z), (0.065, 0.28, 0.065), TIMBER_DARK, bevel=0.01, loose=False)
        # A ladder on the shady side.
        for x in (-0.07, 0.07):
            brace(s, (x, 0.0, -0.5), (x, high, -0.4), 0.022, TIMBER_LIGHT)
        for k in range(6 + level):
            t = (k + 0.7) / (6.6 + level)
            s.rod((-0.075, high * t, -0.5 + 0.1 * t), (0.075, high * t, -0.5 + 0.1 * t), 0.012, TIMBER_LIGHT, 4, loose=True)
        if level >= 2:
            banner(s, 0.0, high - 0.03, 0.43, 0, 0.18, 0.3)
            banner(s, 0.43, high - 0.03, 0.0, 90, 0.18, 0.3)
        if level >= 3:
            for x, z in corners(0.4):
                s.lathe([(0.055, high + 0.28), (0.0, high + 0.4)], GOLD, 4, (x, 0, z), loose=False, cap=False, start=0.5)
            for facing in (0, 90, 180, 270):
                r = S.turn("y", facing)
                s.box(r @ S.v(0, high - 0.055, 0.43), (0.88, 0.05, 0.03), GOLD, r, loose=False)
    return build


def cannon_tower(level):
    def build(s):
        high = (0.5, 0.58, 0.68)[level - 1]
        s.masonry(0.45, 0.0, high, STONE if level < 3 else STONE_LIGHT, 3 + (level > 1) + (level > 2), 10, 0.9)
        s.lathe([(0.43, 0.0), (0.4, high)], STONE_DARK, 10, loose=False, cap=False)
        # The ledge, the floor and the merlons.
        s.lathe([(0.4, high - 0.02), (0.475, high + 0.03), (0.475, high + 0.085)], STONE_DARK, 10, loose=False)
        s.lathe([(0.4, high + 0.088), (0.0, high + 0.09)], TIMBER, 10, loose=False, cap=False)
        for i in range(7):
            a = math.tau * (i + 0.5) / 7
            r = S.turn("y", math.degrees(-a) + 90)
            s.box((math.cos(a) * 0.415, high + 0.15, math.sin(a) * 0.415), (0.19, 0.15, 0.11), STONE if i % 2 else STONE_LIGHT, r, bevel=0.022, loose=True)
        door(s, 0, 0.435, 0, 0.18, 0.28)
        s.box((0.41, 0.3, 0), (0.04, 0.13, 0.045), BLACK, loose=False)
        s.box((-0.41, 0.3, 0), (0.04, 0.13, 0.045), BLACK, loose=False)
        if level >= 2:
            s.lathe([(0.452, 0.27), (0.452, 0.315)], IRON, 14, loose=False, cap=False)
            banner(s, 0.41, high - 0.02, 0.17, 68, 0.15, 0.26)
        if level >= 3:
            s.lathe([(0.482, high + 0.04), (0.482, high + 0.075)], GOLD, 14, loose=False, cap=False)
            for i in range(4):
                a = math.tau * (i + 0.5) / 4
                s.box((math.cos(a) * 0.44, 0.2, math.sin(a) * 0.44), (0.16, 0.42, 0.16), STONE, S.turn("y", math.degrees(-a)), bevel=0.02, taper=(0.55, 0.8), loose=False)
            banner(s, -0.17, high - 0.02, 0.41, -22, 0.15, 0.26)
        for x, z in ((0.17, -0.19), (0.24, -0.12), (0.2, -0.16)):
            s.ball((x, high + (0.13 if x != 0.2 else 0.2), z), 0.05, IRON, 6, 4, loose=True)
    return build


def precision_tower(level):
    def build(s):
        high = (1.12, 1.24, 1.38)[level - 1]
        s.masonry(0.36, 0.0, high * 0.52, STONE, 4 + level - 1, 4, 0.82)
        s.box((0, high * 0.26, 0), (0.62, high * 0.52, 0.62), STONE_DARK, taper=(0.86, 0.86), loose=False, skip="yY")
        posts(s, 0.29, 0.25, high * 0.5, high, 0.075)
        s.at()
        s.box((0, high * 0.76, 0), (0.46, high * 0.5, 0.46), TIMBER_LIGHT, loose=False, skip="yY")
        for facing in (0, 90, 180, 270):
            r = S.turn("y", facing)
            s.at(rotation=r)
            s.boards((-0.215, high * 0.53, 0.225), (0.215, high - 0.05, 0.25), 4, TIMBER_LIGHT)
            s.at()
            s.box(r @ S.v(0, high * 0.53, 0.27), (0.6, 0.06, 0.06), TIMBER_DARK, r, loose=False)
            for x in (-0.2, 0.2):
                brace(s, r @ S.v(x, high * 0.8, 0.27), r @ S.v(x, high - 0.03, 0.4), 0.035, TIMBER)
            s.box(r @ S.v(0, high * 0.76, 0.252), (0.05, 0.17, 0.02), BLACK, r, loose=False, skip="z")
        # A wide round deck: the bow is as wide as the cell.
        s.lathe([(0.38, high - 0.04), (0.44, high), (0.44, high + 0.04)], TIMBER, 8, loose=False, start=0.5)
        for i in range(8):
            a = math.tau * i / 8
            r = S.turn("y", math.degrees(-a) + 90)
            s.box((math.cos(a) * 0.4, high + 0.1, math.sin(a) * 0.4), (0.25, 0.12, 0.035), BLUE if i % 2 else TIMBER, r, bevel=0.008, loose=True)
        door(s, 0, 0.375, 0, 0.17, 0.3)
        if level >= 2:
            for facing in (45, 135, 225, 315):
                r = S.turn("y", facing)
                s.box(r @ S.v(0, 0.17, 0.47), (0.12, 0.36, 0.14), STONE_LIGHT, r, bevel=0.02, taper=(0.8, 0.35), loose=False)
            banner(s, 0.0, high * 0.92, 0.28, 0, 0.16, 0.32)
            banner(s, 0.28, high * 0.92, 0.0, 90, 0.16, 0.32)
        if level >= 3:
            s.lathe([(0.452, high + 0.005), (0.452, high + 0.035)], GOLD, 8, loose=False, cap=False, start=0.5)
            s.masonry(0.33, high * 0.52, high * 0.6, STONE_LIGHT, 1, 4, 0.98)
    return build


def siege_tower(level):
    def build(s):
        high = (0.24, 0.32, 0.4)[level - 1]
        s.masonry(0.47, 0.0, high - 0.03, STONE, 2 + (level > 2), 4, 0.96)
        s.box((0, high / 2 - 0.01, 0), (0.88, high, 0.88), STONE_DARK, loose=False, skip="yY")
        s.boards((-0.46, high - 0.03, -0.46), (0.46, high + 0.02, 0.46), 6, TIMBER_LIGHT, "z", loose=False)
        for x, z in corners(0.45):
            s.box((x, high * 0.5 + 0.09, z), (0.1, high + 0.22, 0.1), TIMBER_DARK, bevel=0.016, loose=False)
            if level >= 3:
                s.lathe([(0.075, high + 0.2), (0.0, high + 0.3)], GOLD, 4, (x, 0, z), loose=False, cap=False, start=0.5)
        # Gabions towards the outside, boulders in the corner, steps at the back.
        for facing in (90, 180, 270) if level >= 2 else (90, 270):
            r = S.turn("y", facing)
            s.box(r @ S.v(0, high + 0.09, 0.45), (0.8, 0.045, 0.035), TIMBER, r, loose=True)
        for x in (-0.31, -0.2, 0.2, 0.31):
            s.lathe([(0.055, high), (0.062, high + 0.12)], ROPE, 7, (x, 0, 0.42), loose=True)
            s.ball((x, high + 0.12, 0.42), (0.05, 0.02, 0.05), EARTH, 6, 3, loose=True)
        s.box((0, high * 0.3, -0.51), (0.26, high * 0.6, 0.1), STONE_LIGHT, bevel=0.012, loose=False)
        for x, z, y in ((0.36, -0.34, 0), (0.25, -0.38, 0), (0.32, -0.36, 0.08)):
            s.ball((x, high + 0.075 + y, z), 0.062, STONE_LIGHT, 6, 4, loose=True, dent=0.1)
        if level >= 2:
            banner(s, 0.0, high - 0.02, 0.49, 0, 0.2, 0.22)
            banner(s, 0.49, high - 0.02, 0.0, 90, 0.2, 0.22)
    return build


for tower_level in (1, 2, 3):
    piece(f"arrow-{tower_level}", hurt=0.3, head=[0, (0.98, 1.08, 1.2)[tower_level - 1] + 0.035, 0], bars=(1.62, 1.72, 1.84)[tower_level - 1])(arrow_tower(tower_level))
    piece(f"cannon-{tower_level}", hurt=0.34, head=[0, (0.5, 0.58, 0.68)[tower_level - 1] + 0.09, 0], bars=(1.12, 1.2, 1.3)[tower_level - 1])(cannon_tower(tower_level))
    piece(f"precision-{tower_level}", hurt=0.3, head=[0, (1.12, 1.24, 1.38)[tower_level - 1] + 0.04, 0], bars=(1.7, 1.82, 1.96)[tower_level - 1])(precision_tower(tower_level))
    piece(f"siege-{tower_level}", hurt=0.32, head=[0, (0.24, 0.32, 0.4)[tower_level - 1] + 0.02, 0], bars=(1.12, 1.2, 1.28)[tower_level - 1],
          crew=[[-0.33, (0.24, 0.32, 0.4)[tower_level - 1] + 0.02, -0.08], [0.33, (0.24, 0.32, 0.4)[tower_level - 1] + 0.02, -0.02]])(siege_tower(tower_level))


# -- what aims. The origin is where it turns.

@piece("arrow-head", tilt=[0, 0.2, 0])
def arrow_head(s):
    s.lathe([(0.12, 0.0), (0.1, 0.05), (0.045, 0.07), (0.04, 0.17)], TIMBER_DARK, 8, loose=False)
    for x in (-0.07, 0.07):
        s.box((x, 0.17, 0), (0.03, 0.12, 0.09), IRON, bevel=0.006, loose=False)


@piece("arrow-bow", muzzle=[0, 0.03, 0.36])
def arrow_bow(s):
    # A repeating crossbow: a stock, a box of arrows on it, two short bows and a painted shield.
    s.box((0, 0, 0.02), (0.085, 0.07, 0.66), TIMBER_LIGHT, bevel=0.012, loose=False)
    s.box((0, 0.1, -0.02), (0.11, 0.15, 0.24), BLUE, bevel=0.014, loose=False)
    s.box((0, 0.18, -0.02), (0.13, 0.025, 0.26), GOLD, bevel=0.005, loose=False)
    for y in (0.0, 0.055):
        for side in (-1, 1):
            a, b, c = S.v(0, y, 0.27), S.v(side * 0.17, y, 0.23), S.v(side * 0.29, y, 0.12)
            s.rod(a, b, (0.022, 0.018), IRON_LIGHT, 5, loose=False)
            s.rod(b, c, (0.018, 0.01), IRON_LIGHT, 5, loose=False)
            s.rod(c, (0, y, -0.02), 0.005, CLOTH, 3, loose=False, caps=(False, False))
    for x in (-0.024, 0.024):
        s.rod((x, 0.045, 0.02), (x, 0.045, 0.35), 0.01, TIMBER_DARK, 4, loose=False)
        s.rod((x, 0.045, 0.35), (x, 0.045, 0.41), (0.02, 0.0), IRON, 4, loose=False)
    s.box((0, -0.02, -0.33), (0.2, 0.035, 0.035), TIMBER_DARK, loose=False)
    for side in (-1, 1):
        s.box((side * 0.17, 0.04, 0.17), (0.17, 0.2, 0.022), TIMBER, S.turn("y", side * 14), bevel=0.006, loose=False)


@piece("cannon-head", tilt=[0, 0.17, 0.02])
def cannon_head(s):
    s.lathe([(0.2, 0.0), (0.18, 0.045)], TIMBER_DARK, 8, loose=False, start=0.5)
    for x in (-0.13, 0.13):
        s.box((x, 0.13, 0.0), (0.05, 0.17, 0.32), TIMBER, bevel=0.012, taper=(1, 0.55), loose=False)
        s.rod((x * 1.25, 0.075, 0.13), (x * 1.6, 0.075, 0.13), 0.065, TIMBER_LIGHT, 8, loose=False)
        s.rod((x * 1.25, 0.06, -0.13), (x * 1.6, 0.06, -0.13), 0.05, TIMBER_LIGHT, 8, loose=False)


@piece("cannon-barrel", muzzle=[0, 0, 0.5])
def cannon_barrel(s):
    r = S.turn("x", 90)
    s.at(rotation=r)
    s.lathe([(0.0, -0.27), (0.05, -0.25), (0.055, -0.21), (0.115, -0.2), (0.118, -0.05), (0.1, 0.1), (0.085, 0.38), (0.115, 0.42), (0.112, 0.49), (0.075, 0.5)], IRON, 12, loose=False, cap=False)
    s.lathe([(0.075, 0.5), (0.065, 0.36), (0.0, 0.36)], BLACK, 12, loose=False, cap=False)
    for y in (-0.05, 0.1, 0.4):
        s.lathe([(0.124 if y < 0.3 else 0.12, y), (0.124 if y < 0.3 else 0.12, y + 0.04)], BRONZE, 12, loose=False, cap=False)
    s.at()
    s.rod((-0.16, 0, 0.0), (0.16, 0, 0.0), 0.035, BRONZE, 7, loose=False)


@piece("precision-head", tilt=[0, 0.24, 0])
def precision_head(s):
    s.lathe([(0.17, 0.0), (0.15, 0.05), (0.07, 0.08), (0.06, 0.2)], TIMBER_DARK, 8, loose=False)
    for x in (-0.09, 0.09):
        s.box((x, 0.2, 0), (0.035, 0.14, 0.12), IRON, bevel=0.008, loose=False)


@piece("precision-bow", muzzle=[0, 0.05, 0.62], arm=[0.09, 0.02, 0.36], bolt=[0, 0.052, 0.1], string=0.44)
def precision_bow(s):
    s.box((0, 0, 0.06), (0.11, 0.08, 1.0), TIMBER_LIGHT, bevel=0.016, loose=False)
    s.box((0, 0.045, 0.06), (0.045, 0.02, 0.98), TIMBER_DARK, loose=False)
    s.box((0, 0.02, 0.36), (0.24, 0.17, 0.09), IRON, bevel=0.016, loose=False)
    s.box((0, 0.02, 0.41), (0.18, 0.11, 0.03), GOLD, bevel=0.01, loose=False)
    # The windlass that draws it.
    s.rod((-0.15, -0.0, -0.36), (0.15, 0.0, -0.36), 0.03, TIMBER, 7, loose=False)
    for side in (-1, 1):
        for a in (0, 60, 120):
            s.box((side * 0.16, 0, -0.36), (0.016, 0.21, 0.022), TIMBER_DARK, S.turn("x", a), loose=False)
    s.box((0, 0.1, -0.2), (0.05, 0.09, 0.05), IRON_LIGHT, bevel=0.008, loose=False)


@piece("precision-arm", tip=[0.38, 0, -0.1])
def precision_arm(s):
    # One arm of the bow, for the right side; the left is its mirror. It bends about its root.
    a, b, c = S.v(0, 0, 0), S.v(0.22, 0, -0.03), S.v(0.38, 0, -0.1)
    s.rod(a, b, (0.042, 0.034), BLUE, 6, loose=False)
    s.rod(b, c, (0.034, 0.016), BLUE, 6, loose=False)
    s.rod(a + S.v(0.05, 0, -0.005), a + S.v(0.1, 0, -0.012), 0.048, GOLD, 6, loose=False)
    s.ball(c, 0.024, GOLD, 5, 3, loose=False)


@piece("string")
def string(s):
    """A bowstring one metre long; the game stretches it between two points."""
    s.rod((0, 0, 0), (0, 0, 1), 0.007, CLOTH, 4, loose=False, caps=(False, False))


@piece("precision-bolt")
def precision_bolt(s):
    bolt(s, 0.0, 0.66, 0.018)


def bolt(s, z, length, radius):
    """An arrow of any size, its point forward."""
    a, b = z - length / 2, z + length / 2
    s.rod((0, 0, a), (0, 0, b - length * 0.12), radius, TIMBER_LIGHT, 5, loose=False)
    s.rod((0, 0, b - length * 0.18), (0, 0, b), (radius * 2.3, 0.0), IRON_LIGHT, 4, loose=False)
    for turned in (0, 60, 120):
        r = S.turn("z", turned)
        s.slab([(-radius * 3.2, 0), (radius * 3.2, 0), (radius * 3.2, length * 0.17), (radius, length * 0.24), (-radius, length * 0.24), (-radius * 3.2, length * 0.17)],
               0.006, CLOTH if turned else BLUE, r @ S.v(0, 0, a), r @ S.turn("x", 90), loose=False)


@piece("siege-head", tilt=[0, 0.24, 0.05], sling=0.5)
def siege_head(s):
    # The frame of a catapult on its turntable.
    s.lathe([(0.25, 0.0), (0.24, 0.035)], IRON, 10, loose=False)
    for x in (-0.15, 0.15):
        s.box((x, 0.08, -0.02), (0.06, 0.08, 0.74), TIMBER, bevel=0.012, loose=False)
        brace(s, (x, 0.1, -0.24), (x, 0.42, 0.13), 0.04, TIMBER_DARK, loose=False)
        brace(s, (x, 0.1, 0.32), (x, 0.42, 0.13), 0.04, TIMBER_DARK, loose=False)
        for z in (-0.27, 0.25):
            s.rod((x * 1.22, 0.075, z), (x * 1.6, 0.075, z), 0.075, TIMBER_LIGHT, 9, loose=False)
            s.rod((x * 1.55, 0.075, z), (x * 1.7, 0.075, z), 0.03, IRON, 6, loose=False)
    for z in (-0.32, 0.3):
        s.box((0, 0.08, z), (0.32, 0.06, 0.06), TIMBER_DARK, bevel=0.01, loose=False)
    # The padded bar that stops the arm, and the twisted rope that drives it.
    s.rod((-0.19, 0.42, 0.13), (0.19, 0.42, 0.13), 0.035, TIMBER, 7, loose=False)
    s.rod((-0.09, 0.42, 0.115), (0.09, 0.42, 0.115), 0.052, BLUE, 7, loose=False)
    s.rod((-0.13, 0.24, 0.05), (0.13, 0.24, 0.05), 0.055, ROPE, 7, loose=False)


@piece("siege-arm", cup=[0, 0.05, -0.5])
def siege_arm(s):
    # At rest it lies back, a little raised; the game swings it up against the bar.
    s.box((0, 0, -0.21), (0.05, 0.05, 0.5), TIMBER_LIGHT, bevel=0.01, loose=False)
    s.lathe([(0.03, -0.03), (0.095, 0.005), (0.11, 0.05), (0.08, 0.035), (0.0, 0.01)], TIMBER_DARK, 8, (0, 0, -0.5), loose=False, cap=False)
    s.rod((0, 0, -0.34), (0, 0, -0.38), 0.04, IRON, 6, loose=False)


# ---------------------------------------------------------------- sites and ruins

@piece("site", slots=[[-0.2, 0.07, 0.2], [-0.06, 0.07, 0.2], [0.08, 0.07, 0.2], [-0.13, 0.15, 0.2], [0.01, 0.15, 0.2]])
def site(s):
    # Dug ground, stakes with a rope round it.
    s.box((0, 0.012, 0), (0.86, 0.03, 0.86), EARTH, bevel=0.012, loose=False, skip="y")
    s.box((0, 0.018, 0), (0.66, 0.032, 0.66), 0x73563A, bevel=0.01, loose=False, skip="y")
    for x, z in corners(0.44):
        s.rod((x, 0, z), (x, 0.24, z), (0.022, 0.018), TIMBER_LIGHT, 5, ends=CUT, loose=False)
    for a, b in zip(corners(0.44), corners(0.44)[1:] + corners(0.44)[:1]):
        s.rod((a[0], 0.19, a[1]), (b[0], 0.19, b[1]), 0.008, ROPE, 3, loose=False, caps=(False, False))
    stones(s, [(0.3, -0.3, 0.07), (0.18, -0.33, 0.055), (0.33, -0.17, 0.05)], STONE_LIGHT)


@piece("scaffold", ground=[0.3, 0.3])
def scaffold(s):
    # Poles and planks round a building that grows: it stands at the cell's edge.
    for x, z in corners(0.47):
        s.rod((x, 0, z), (x, 1.02, z), 0.022, TIMBER_LIGHT, 5, ends=CUT, loose=False)
    for y in (0.42, 0.88):
        for facing in (0, 90, 180, 270):
            r = S.turn("y", facing)
            s.rod(r @ S.v(-0.51, y, 0.47), r @ S.v(0.51, y, 0.47), 0.016, TIMBER, 5, ends=CUT, loose=False)
        for z in (-0.475, 0.475):
            if y < 0.5 or z < 0:
                s.box((0, y + 0.028, z), (0.92, 0.022, 0.09), TIMBER_LIGHT, loose=False)
    for x in (-0.06, 0.06):
        brace(s, (0.47 + x * 0, 0.0, x + 0.2), (0.5, 0.9, x + 0.2), 0.018, TIMBER_LIGHT)
    for k in range(5):
        s.rod((0.485, 0.13 + k * 0.17, 0.13), (0.485, 0.13 + k * 0.17, 0.27), 0.01, TIMBER_LIGHT, 4, loose=False)


@piece("frame-timber")
def frame_timber(s):
    """Half of a wooden building: its posts and first boards."""
    footing(s, 0.32, 1)
    posts(s, 0.33, 0.29, 0.06, 0.74, 0.08)
    for facing in (0, 90, 180, 270):
        r = S.turn("y", facing)
        s.box(r @ S.v(0, 0.44, 0.31), (0.62, 0.055, 0.055), TIMBER, r, loose=False)
    s.at()
    s.boards((-0.3, 0.1, 0.3), (0.0, 0.42, 0.33), 3, TIMBER_LIGHT)
    s.boards((0.3, 0.1, -0.3), (0.33, 0.4, 0.1), 3, TIMBER_LIGHT, "z")


@piece("frame-stone")
def frame_stone(s):
    """Half of a stone building: two rings and what lies ready for the third."""
    s.masonry(0.42, 0.0, 0.32, STONE, 2, 10, 0.95)
    s.lathe([(0.38, 0.0), (0.35, 0.31)], STONE_DARK, 10, loose=False, cap=False)
    s.lathe([(0.37, 0.27), (0.0, 0.27)], EARTH, 10, loose=False, cap=False)
    for k, (x, z) in enumerate(((0.1, 0.1), (-0.12, 0.05), (0.0, -0.14))):
        s.box((x, 0.32, z), (0.15, 0.1, 0.11), STONE_LIGHT, S.turn("y", 40 * k), bevel=0.018, loose=False)


@piece("ruin-timber")
def ruin_timber(s):
    for (x, z), high in zip(corners(0.33), (0.42, 0.16, 0.26, 0.1)):
        s.box((x, high / 2, z), (0.09, high, 0.09), 0x3A2B21, S.turn("z", 9 * S.wobble(x, z)), bevel=0.014, loose=False)
    for i in range(9):
        r = S.turn("y", 180 * S.wobble("plank", i)) @ S.turn("z", 16 * S.wobble("rise", i))
        s.box((0.24 * S.wobble("x", i), 0.05 + 0.035 * (i % 3), 0.24 * S.wobble("z", i)), (0.46, 0.035, 0.09), (0x46331F, TIMBER_DARK, 0x5B4630)[i % 3], r, loose=False)
    stones(s, [(0.34, 0.1, 0.06), (-0.12, 0.38, 0.07), (-0.36, -0.08, 0.055)], STONE_DARK)


@piece("ruin-stone")
def ruin_stone(s):
    s.masonry(0.44, 0.0, 0.13, STONE_DARK, 1, 10, 0.98)
    s.lathe([(0.41, 0.0), (0.4, 0.1), (0.0, 0.14)], 0x5A5049, 10, loose=False, cap=False)
    for i in range(9):
        a = math.tau * i / 9
        d = 0.3 + 0.12 * S.wobble("ring", i)
        s.box((math.cos(a) * d, 0.12 + 0.05 * S.wobble("high", i), math.sin(a) * d), (0.17, 0.11, 0.12), STONE if i % 2 else STONE_DARK,
              S.turn("y", 90 * S.wobble("yaw", i)) @ S.turn("x", 30 * S.wobble("lean", i)), bevel=0.02, loose=False)
    for i in range(4):
        s.box((0.2 * S.wobble("bx", i), 0.2, 0.2 * S.wobble("bz", i)), (0.5, 0.05, 0.06), 0x3A2B21, S.turn("y", 180 * S.wobble("by", i)) @ S.turn("z", 18 * S.wobble("bl", i)), loose=False)


# ---------------------------------------------------------------- the economy

@piece("sawmill", hurt=0.32, blade=[0.02, 0.33, 0.2], bed=[0.02, 0.36, 0.2], travel=0.17, bars=1.12,
       slots=[[-0.36, 0.0, 0.02], [-0.36, 0.0, 0.14], [-0.36, 0.0, 0.26], [-0.36, 0.0, 0.38], [-0.36, 0.09, 0.08], [-0.36, 0.09, 0.2], [-0.36, 0.09, 0.32], [-0.36, 0.17, 0.2]])
def sawmill(s):
    # An open shed at the back, the saw bench in front of it where the camera sees the blade.
    s.box((0, 0.012, 0), (0.95, 0.03, 0.95), 0xB98F5E, bevel=0.012, loose=False, skip="y")
    for x in (-0.4, 0.42):
        for z, high in ((-0.42, 0.62), (0.02, 0.62)):
            s.box((x, high / 2, z), (0.075, high, 0.075), TIMBER, bevel=0.012, loose=False)
    s.boards((-0.4, 0.02, -0.45), (0.42, 0.6, -0.42), 6, TIMBER_LIGHT)
    s.boards((-0.43, 0.02, -0.42), (-0.4, 0.42, 0.0), 3, TIMBER_LIGHT, "z")
    s.at((0.01, 0, -0.2))
    s.roof(0.84, 0.44, 0.62, 0.9, SHINGLE, 3, 4, 0.032, 0.07, SHINGLE_DARK, gable=TIMBER_LIGHT, wall=0.0)
    s.at()
    # The bench: the slot for the blade runs along z.
    for x in (-0.13, 0.17):
        s.box((x, 0.3, 0.2), (0.17, 0.045, 0.5), TIMBER_LIGHT, bevel=0.008, loose=False)
        for z in (0.0, 0.4):
            s.box((x + 0.03 * np.sign(x), 0.14, z), (0.05, 0.28, 0.05), TIMBER_DARK, loose=False)
    s.box((0.36, 0.2, 0.2), (0.12, 0.32, 0.16), IRON, bevel=0.014, loose=False)
    s.rod((0.05, 0.33, 0.2), (0.36, 0.33, 0.2), 0.018, IRON_LIGHT, 6, loose=False)
    s.lathe([(0.12, 0.0), (0.06, 0.06), (0.0, 0.09)], CUT, 8, (0.02, 0.02, 0.24), loose=False, cap=False)
    window(s, 0.42, 0.36, -0.2, 90, 0.12, 0.13)


@piece("saw-blade")
def saw_blade(s):
    # Turns about X.
    teeth = []
    for i in range(20):
        a = math.tau * i / 20
        r = 0.19 if i % 2 else 0.158
        teeth.append((math.cos(a) * r, math.sin(a) * r))
    s.slab(teeth, 0.014, IRON_LIGHT, rotation=S.turn("y", 90), loose=False, edge=0xD8DEE2)
    s.rod((-0.02, 0, 0), (0.02, 0, 0), 0.05, IRON, 7, loose=False)


@piece("saw-log")
def saw_log(s):
    s.rod((0, 0.045, -0.2), (0, 0.045, 0.2), 0.06, BARK, 8, ends=CUT, loose=False)


@piece("storage", hurt=0.32, bars=1.2,
       slots=[[-0.28, 0.05, 0.27], [0.0, 0.05, 0.27], [0.28, 0.05, 0.27], [-0.28, 0.05, -0.08], [0.0, 0.05, -0.08], [0.28, 0.05, -0.08],
              [-0.28, 0.21, 0.27], [0.0, 0.21, 0.27], [0.28, 0.21, 0.27], [-0.28, 0.21, -0.08], [0.0, 0.21, -0.08], [0.28, 0.21, -0.08],
              [-0.28, 0.37, 0.27], [0.0, 0.37, 0.27], [0.28, 0.37, 0.27]])
def storage(s):
    # A timber yard: the roof covers the back half only, so the camera sees how full the front is.
    s.boards((-0.48, 0.0, -0.48), (0.48, 0.05, 0.48), 6, TIMBER, "z", loose=False)
    for x in (-0.44, 0.44):
        s.box((x, 0.44, -0.44), (0.08, 0.88, 0.08), TIMBER_DARK, bevel=0.012, loose=False)
        s.box((x, 0.36, -0.02), (0.08, 0.72, 0.08), TIMBER_DARK, bevel=0.012, loose=False)
        s.box((x, 0.18, 0.44), (0.08, 0.36, 0.08), TIMBER_DARK, bevel=0.012, loose=False)
        for y in (0.15, 0.3):
            s.box((x, y, 0.21), (0.035, 0.07, 0.42), TIMBER_LIGHT, loose=True)
        s.boards((x - 0.015, 0.06, -0.41), (x + 0.015, 0.62, -0.05), 3, TIMBER_LIGHT, "z")
    s.boards((-0.42, 0.06, -0.46), (0.42, 0.76, -0.43), 6, TIMBER_LIGHT)
    for x in (-0.14, 0.14):
        s.rod((x, 0.05, 0.42), (x, 0.42, 0.42), 0.02, TIMBER_DARK, 5, loose=True)
    # One slope, falling to the front.
    s.vary = 0.09
    slope = S.turn("x", math.degrees(math.atan2(0.2, 0.52)))
    s.box((0, 0.84, -0.235), (1.0, 0.035, 0.6), TIMBER_DARK, slope, loose=False)
    for course in range(4):
        for i in range(5):
            x = (i - 2) * 0.2
            z = -0.235 + (course - 1.5) * 0.15
            s.box((x, 0.875 - (z + 0.235) * 0.385, z), (0.196, 0.026, 0.19), SHINGLE, S.turn("x", math.degrees(math.atan2(0.2, 0.52)) - 6), loose=True, skip="y")
    # The sign over the front says what is in it.
    s.box((0.44, 0.52, 0.44), (0.05, 0.36, 0.05), TIMBER_DARK, loose=False)
    s.slab([(-0.1, -0.075), (0.1, -0.075), (0.1, 0.075), (-0.1, 0.075)], 0.025, CLOTH, (0.44, 0.66, 0.475), loose=True)
    s.rod((0.39, 0.66, 0.492), (0.49, 0.66, 0.492), 0.026, BARK, 6, ends=CUT, loose=True)


@piece("house", hurt=0.3, smoke=[0.27, 1.12, -0.16], bars=1.35, door=[-0.18, 0, 0.42])
def house(s):
    s.masonry(0.41, 0.0, 0.1, STONE, 1, 4, 0.98)
    s.box((0, 0.3, 0), (0.74, 0.42, 0.66), PLASTER, loose=False, skip="yY")
    for x in (-0.37, 0.37):
        for z in (-0.33, 0.33):
            s.box((x, 0.3, z), (0.07, 0.44, 0.07), TIMBER, bevel=0.012, loose=False)
    for z in (-0.34, 0.34):
        for y in (0.12, 0.5):
            s.box((0, y, z), (0.72, 0.045, 0.04), TIMBER, loose=False)
        s.box((0.08, 0.3, z), (0.045, 0.36, 0.035), TIMBER, loose=True)
    for x in (-0.38, 0.38):
        s.box((x, 0.5, 0), (0.04, 0.045, 0.66), TIMBER, loose=False)
        brace(s, (x, 0.14, -0.27), (x, 0.47, -0.06), 0.028, TIMBER)
    s.at((0, 0, 0))
    s.vary = 0.09
    s.roof(0.74, 0.66, 0.5, 0.9, SHINGLE, 5, 5, 0.036, 0.08, SHINGLE_DARK, gable=PLASTER, wall=0.0)
    s.vary = 0.07
    door(s, -0.18, 0.34, 0, 0.17, 0.31, 0.02)
    window(s, 0.22, 0.32, 0.34, 0, 0.13, 0.14)
    window(s, 0.375, 0.32, 0.08, 90, 0.14, 0.14)
    window(s, 0.375, 0.64, 0.0, 90, 0.09, 0.1)
    s.box((0.22, 0.225, 0.385), (0.2, 0.05, 0.06), TIMBER_DARK, loose=True)
    for x in (0.16, 0.22, 0.28):
        s.ball((x, 0.265, 0.39), 0.03, 0xE05A6A if x != 0.22 else 0xF2C14E, 5, 3, loose=True)
    s.box((0.27, 0.86, -0.16), (0.13, 0.42, 0.13), STONE, bevel=0.016, loose=False)
    s.box((0.27, 1.08, -0.16), (0.17, 0.05, 0.17), STONE_DARK, bevel=0.012, loose=False)
    barrel(s, -0.4, 0.0, 0.4, 0.065, 0.16)


@piece("workshop", hurt=0.32, smoke=[0.24, 1.2, -0.24], bars=1.45, wheel=[-0.27, 0.19, 0.3], forge=[0.24, 0.23, 0.12],
       slots=[[0.02, 0.0, 0.36], [0.2, 0.0, 0.36], [0.38, 0.0, 0.36], [0.02, 0.13, 0.36], [0.2, 0.13, 0.36], [0.38, 0.13, 0.36]])
def workshop(s):
    # A smithy: stone forge with its chimney on the right, open front, a grindstone outside.
    s.box((0, 0.012, 0), (0.95, 0.03, 0.95), 0x8F8272, bevel=0.012, loose=False, skip="y")
    s.boards((-0.42, 0.02, -0.45), (0.42, 0.62, -0.42), 6, TIMBER_LIGHT)
    s.boards((-0.45, 0.02, -0.42), (-0.42, 0.62, 0.1), 4, TIMBER_LIGHT, "z")
    for x, z in ((-0.42, -0.42), (0.42, -0.42), (-0.42, 0.12), (0.42, 0.12)):
        s.box((x, 0.32, z), (0.08, 0.62, 0.08), TIMBER_DARK, bevel=0.012, loose=False)
    s.at((0, 0, -0.15))
    s.vary = 0.09
    s.roof(0.86, 0.56, 0.62, 0.95, 0x5E6B76, 4, 4, 0.034, 0.07, IRON, gable=TIMBER_LIGHT, wall=0.0)
    s.at()
    s.vary = 0.07
    s.box((0.24, 0.13, 0.0), (0.34, 0.24, 0.3), STONE, bevel=0.02, loose=False)
    s.box((0.24, 0.25, 0.03), (0.24, 0.02, 0.2), EMBER, loose=False, glow=1.0)
    for x, z in ((0.18, 0.02), (0.28, 0.06), (0.24, -0.02)):
        s.ball((x, 0.265, z), 0.035, BLACK, 5, 3, loose=False)
    s.box((0.24, 0.86, -0.24), (0.2, 0.66, 0.2), STONE, bevel=0.022, taper=(0.85, 0.85), loose=False)
    s.box((0.24, 1.17, -0.24), (0.22, 0.05, 0.22), STONE_DARK, bevel=0.012, loose=False)
    # The anvil on its block.
    s.rod((-0.08, 0.0, 0.1), (-0.08, 0.14, 0.1), 0.07, BARK, 8, ends=CUT, loose=False)
    s.box((-0.08, 0.175, 0.1), (0.07, 0.06, 0.07), IRON, loose=False)
    s.box((-0.08, 0.215, 0.1), (0.2, 0.045, 0.085), IRON_LIGHT, bevel=0.012, loose=False)
    for x in (-0.35, -0.19):
        s.box((x, 0.11, 0.3), (0.03, 0.22, 0.05), TIMBER_DARK, loose=False)
    s.box((-0.27, 0.05, 0.3), (0.2, 0.06, 0.2), TIMBER, bevel=0.01, loose=False)


@piece("grindstone")
def grindstone(s):
    s.rod((-0.03, 0, 0), (0.03, 0, 0), 0.115, STONE_LIGHT, 12, loose=False)
    s.rod((-0.09, 0, 0), (0.09, 0, 0), 0.016, IRON, 5, loose=False)
    s.box((0.09, 0.04, 0), (0.014, 0.1, 0.022), IRON, loose=False)


@piece("bundle")
def bundle(s):
    """A stack of sawn planks as storage holds it: 27 cm wide, 33 deep, 15 high."""
    for k in range(3):
        s.box((0, 0.028 + k * 0.05, 0), (0.24, 0.042, 0.32), CUT if k % 2 else TIMBER_LIGHT, S.turn("y", 1.5 * S.wobble("b", k)), bevel=0.006, loose=False)
    for x in (-0.04, 0.04):
        s.box((x, 0.08, 0.162), (0.006, 0.14, 0.004), TIMBER_DARK, loose=False)
    for z in (-0.09, 0.09):
        s.box((0, 0.078, z), (0.25, 0.15, 0.022), ROPE, loose=False)


@piece("log")
def log(s):
    """One felled log lying along x, 24 cm long: what a sawmill's stock and a building site show."""
    s.rod((-0.12, 0.05, 0), (0.12, 0.05, 0), 0.055, BARK, 7, ends=CUT, loose=False)


@piece("load")
def load(s):
    """What a person carries on the arms: three logs with a rope, 45 cm wide at a person's own size."""
    for k, (y, z) in enumerate(((0.06, -0.065), (0.06, 0.065), (0.17, 0.0))):
        s.rod((-0.27, y, z), (0.27, y, z), 0.062, BARK, 7, ends=CUT, loose=False)
    for x in (-0.13, 0.13):
        s.box((x, 0.115, 0), (0.028, 0.245, 0.27), ROPE, loose=False)


@piece("ammunition")
def ammunition(s):
    """A crate of bolts."""
    s.box((0, 0.05, 0), (0.15, 0.1, 0.15), TIMBER_LIGHT, bevel=0.008, loose=False)
    s.box((0, 0.05, 0), (0.158, 0.03, 0.158), BLUE, loose=False)
    for x, z in ((-0.035, -0.03), (0.0, 0.02), (0.035, -0.025), (0.03, 0.04), (-0.035, 0.035)):
        s.rod((x, 0.09, z), (x * 1.25, 0.17, z * 1.25), 0.01, TIMBER_DARK, 4, loose=False)
        s.rod((x * 1.25, 0.165, z * 1.25), (x * 1.35, 0.2, z * 1.35), (0.018, 0.0), IRON_LIGHT, 4, loose=False)


@piece("ammunition-load")
def ammunition_load(s):
    """The same crate for a person's arms."""
    s.box((0, 0.1, 0), (0.42, 0.2, 0.26), TIMBER_LIGHT, bevel=0.014, loose=False)
    s.box((0, 0.1, 0), (0.44, 0.06, 0.28), BLUE, bevel=0.01, loose=False)
    for i in range(7):
        x = -0.15 + 0.05 * i
        z = 0.05 * (1 if i % 2 else -1)
        s.rod((x, 0.19, z), (x, 0.33, z), 0.018, TIMBER_DARK, 4, loose=False)
        s.rod((x, 0.32, z), (x, 0.4, z), (0.036, 0.0), IRON_LIGHT, 4, loose=False)


@piece("loot")
def loot(s):
    """Stolen wood on the ground, with a rope and a red rag so that it is seen."""
    logs_row(s, (0, 0, 0), 3, 0.56, 0.085, "x", 2)
    for x in (-0.14, 0.14):
        s.box((x, 0.16, 0), (0.035, 0.34, 0.42), ROPE, taper=(1, 0.55), loose=False)
    s.flag((0.14, 0.42, 0.0), 0.2, 0.13, RED, RED_DARK)
    s.rod((0.14, 0.3, 0.0), (0.14, 0.5, 0.0), 0.012, TIMBER_DARK, 4, loose=False)


# ---------------------------------------------------------------- gates, outposts, roads

@piece("gate", hurt=0.32, bars=1.5, hinges=[[-0.3, 0.0, 0.0], [0.3, 0.0, 0.0]], lamp=[0, 1.02, 0])
def gate(s):
    # The way leads along z; the two leaves turn on their posts.
    for x in (-0.39, 0.39):
        s.at((x, 0, 0))
        s.box((0, 0.07, 0), (0.22, 0.16, 0.36), STONE, bevel=0.03, loose=False, skip="y")
        s.at()
        for z in (-0.09, 0.09):
            s.rod((x, 0.1, z), (x, 1.0, z), (0.075, 0.068), TIMBER, 7, ends=CUT, loose=False)
            s.rod((x, 1.0, z), (x, 1.13, z), (0.068, 0.0), CUT, 7, loose=False, caps=(False, False))
        for y in (0.3, 0.68):
            s.box((x, y, 0), (0.17, 0.05, 0.34), IRON, bevel=0.012, loose=False)
    s.boards((-0.47, 0.88, -0.17), (0.47, 0.94, 0.17), 4, TIMBER_LIGHT, "z", loose=False)
    for z in (-0.175, 0.175):
        s.box((0, 0.99, z), (0.96, 0.1, 0.035), TIMBER, bevel=0.008, loose=True)
        s.box((0, 0.9, z), (0.62, 0.09, 0.05), TIMBER_DARK, bevel=0.01, loose=False)
        s.slab([(-0.08, 0.06), (0.08, 0.06), (0.08, -0.02), (0, -0.1), (-0.08, -0.02)], 0.03, BLUE, (0, 0.99, z * 1.13), S.turn("y", 0 if z > 0 else 180), loose=False)
        s.slab([(0, 0.035), (0.035, 0), (0, -0.045), (-0.035, 0)], 0.036, GOLD, (0, 0.99, z * 1.13), S.turn("y", 0 if z > 0 else 180), loose=False)


@piece("gate-leaf")
def gate_leaf(s):
    # One leaf, its hinge at the origin, reaching along +X. The other one is turned half round.
    s.boards((0.015, 0.03, -0.028), (0.295, 0.78, 0.028), 3, TIMBER_LIGHT, loose=False, bevel=0.008)
    for y in (0.2, 0.62):
        s.box((0.15, y, 0), (0.29, 0.06, 0.075), IRON, bevel=0.008, loose=False)
    brace(s, (0.04, 0.24, 0.0), (0.27, 0.58, 0.0), 0.045, TIMBER_DARK, loose=False)


@piece("outpost", hurt=0.32, bars=1.95, flag=[0.0, 1.72, 0.0], slots=[[0.26, 0.0, 0.12], [0.26, 0.0, 0.25], [0.26, 0.09, 0.185], [-0.26, 0.0, 0.12], [-0.26, 0.0, 0.25], [-0.26, 0.09, 0.185]], fire=[0.3, 0.0, 0.42])
def outpost(s):
    palisade(s)
    posts(s, 0.21, 0.17, 0.0, 1.08, 0.07)
    crossed(s, 0.2, 0.18, 0.4, 0.96, 0.03)
    s.boards((-0.27, 1.06, -0.27), (0.27, 1.11, 0.27), 4, TIMBER_LIGHT, loose=False)
    for facing in (0, 90, 180, 270):
        r = S.turn("y", facing)
        s.box(r @ S.v(0, 1.19, 0.255), (0.52, 0.12, 0.03), TIMBER, r, bevel=0.006, loose=True)
    for x, z in corners(0.23):
        s.box((x, 1.3, z), (0.045, 0.42, 0.045), TIMBER_DARK, loose=False)
    s.hip(0.27, 1.48, 1.76, SHINGLE, 3, 4, 0.03, tip=None)
    s.rod((0, 1.7, 0), (0, 2.18, 0), (0.018, 0.013), TIMBER_DARK, 6, loose=False)
    s.ball((0, 2.19, 0), 0.028, GOLD, 5, 3, loose=False)


def palisade(s):
    # Pointed logs round the cell, open to the front.
    n = 8
    for facing in (0, 90, 180, 270):
        r = S.turn("y", facing)
        for i in range(n):
            x = -0.44 + 0.88 * i / (n - 1) if facing == 0 else -0.44 + 0.88 * (i + 0.5) / n
            if facing == 0 and 2 <= i <= 5:
                continue
            high = 0.4 + 0.035 * S.wobble("pale", facing, i)
            a = r @ S.v(x, 0, 0.44)
            s.rod(a, a + S.v(0, high, 0), 0.055, BARK if i % 2 else TIMBER, 6, loose=True, caps=(False, False))
            s.rod(a + S.v(0, high, 0), a + S.v(0, high + 0.09, 0), (0.055, 0.0), CUT, 6, loose=True, caps=(False, False))
        if facing:
            s.box(r @ S.v(0, 0.24, 0.385), (0.86, 0.045, 0.03), TIMBER_DARK, r, loose=True)


piece("outpost-walls")(palisade)


@piece("raid-gate", fires=[[-0.42, 0.98, 0.0], [0.42, 0.98, 0.0]])
def raid_gate(s):
    # Where raiders come out of the wood: black stakes, a hide and horns. The way leads along z.
    for x in (-0.42, 0.42):
        lean = -0.05 * np.sign(x)
        s.rod((x, 0, 0), (x + lean, 0.86, 0), (0.07, 0.055), BLACK, 6, loose=False)
        for k, (dx, dz, high) in enumerate(((0.1, 0.1, 0.52), (0.08, -0.12, 0.6), (-0.02, 0.16, 0.38))):
            sx = x + dx * np.sign(x)
            s.rod((sx, 0, dz), (sx + 0.06 * np.sign(x), high, dz * 1.5), (0.045, 0.0), 0x4A3A33 if k % 2 else BLACK, 5, loose=False)
        s.lathe([(0.075, 0.86), (0.1, 0.94), (0.085, 0.95)], IRON, 7, (x + lean, 0, 0), loose=False)
        s.slab([(-0.075, 0), (0.075, 0), (0.06, -0.2), (0.075, -0.4), (0.01, -0.34), (-0.05, -0.43), (-0.06, -0.2)], 0.014, RED, (x + lean, 0.74, 0.085))
    s.rod((-0.52, 0.76, 0), (0.52, 0.8, 0), (0.05, 0.045), BLACK, 6, loose=False)
    for x in (-0.2, 0.2):
        s.rod((x, 0.79, -0.05), (x, 0.79, 0.05), 0.065, ROPE, 6, loose=False)
    # A skull with horns.
    s.ball((0, 0.83, 0.04), (0.085, 0.1, 0.075), BONE, 7, 5, loose=False)
    s.box((0, 0.745, 0.075), (0.075, 0.075, 0.07), BONE, bevel=0.014, taper=(1.25, 1.1), loose=False)
    for x in (-0.034, 0.034):
        s.ball((x, 0.83, 0.108), (0.02, 0.024, 0.012), BLACK, 5, 3, loose=False)
    for side in (-1, 1):
        a, b, c = S.v(side * 0.06, 0.88, 0.03), S.v(side * 0.18, 0.93, 0.03), S.v(side * 0.23, 1.05, 0.04)
        s.rod(a, b, (0.028, 0.022), 0xC9B892, 5, loose=False, caps=(False, False))
        s.rod(b, c, (0.022, 0.0), 0xC9B892, 5, loose=False, caps=(False, False))


ROADS = {"road-single": "", "road-end": "n", "road-straight": "ns", "road-bend": "ne", "road-tee": "nes", "road-cross": "nesw"}


def road(open_sides):
    """A trodden road with stones along its edges. Letters name the sides it goes on: n is -z, e +x, s +z, w -x."""
    def build(s):
        s.vary = 0.0
        inner = 0.36
        s.box((0, 0.008, 0), (inner * 2, 0.024, inner * 2), GRAVEL, loose=False, skip="y").flat = True
        sides = {"n": (0, -1), "e": (1, 0), "s": (0, 1), "w": (-1, 0)}
        for letter, (x, z) in sides.items():
            across = S.v(z, 0, x) if x else S.v(1, 0, 0)
            if letter in open_sides:
                centre = S.v(x, 0, z) * (inner + 0.5) / 2 + S.v(0, 0.008, 0)
                size = (0.5 - inner, 0.024, inner * 2) if x else (inner * 2, 0.024, 0.5 - inner)
                s.box(centre, size, GRAVEL, loose=False, skip="y").flat = True
            else:
                for i in range(5):
                    p = S.v(x, 0, z) * (0.375 + 0.018 * S.wobble(letter, i, "in")) + across * ((i - 2) * 0.155)
                    s.box(p + S.v(0, 0.014, 0), (0.125, 0.045, 0.085) if z else (0.085, 0.045, 0.125), STONE if i % 2 else STONE_LIGHT,
                          S.turn("y", 8 * S.wobble(letter, i)), bevel=0.016, loose=False, skip="y")
        # The corners between two open sides.
        for a, b in (("n", "e"), ("e", "s"), ("s", "w"), ("w", "n")):
            (ax, az), (bx, bz) = sides[a], sides[b]
            if a in open_sides or b in open_sides:
                p = S.v(ax + bx, 0, az + bz) * 0.395
                s.box(p + S.v(0, 0.014, 0), (0.11, 0.05, 0.11), STONE, S.turn("y", 45 + 10 * S.wobble(a, b)), bevel=0.02, loose=False, skip="y")
            for letter, (x, z), other in ((a, (ax, az), (bx, bz)), (b, (bx, bz), (ax, az))):
                if letter in open_sides:
                    p = S.v(x, 0, z) * 0.46 + S.v(*other[:1], 0, other[1]) * 0.385
                    s.box(p + S.v(0, 0.014, 0), (0.075, 0.042, 0.1) if z else (0.1, 0.042, 0.075), STONE_LIGHT, bevel=0.014, loose=False, skip="y")
        # Ruts and a few flat stones.
        s.vary = 0.03
        for k in range(5):
            x, z = 0.26 * S.wobble("slab", open_sides, k), 0.26 * S.wobble("slab", open_sides, k, "z")
            s.box((x, 0.019, z), (0.13, 0.012, 0.1), 0xC4AC88 if k % 2 else 0xA58B66, S.turn("y", 90 * S.wobble(k, open_sides)), loose=False, skip="y")
    return build


for road_name, road_sides in ROADS.items():
    piece(road_name, opens=road_sides)(road(road_sides))


# ---------------------------------------------------------------- shots, fire, cloth, the wood around

@piece("shot-arrow")
def shot_arrow(s):
    bolt(s, 0.0, 0.34, 0.012)


@piece("shot-bolt")
def shot_bolt(s):
    bolt(s, 0.0, 0.72, 0.02)


@piece("shot-ball")
def shot_ball(s):
    s.ball((0, 0, 0), 0.085, IRON, 8, 5, loose=False)


@piece("shot-boulder")
def shot_boulder(s):
    s.ball((0, 0, 0), 0.13, STONE_LIGHT, 7, 5, loose=False, dent=0.1)


@piece("flag")
def flag(s):
    s.flag((0.015, -0.1, 0), 0.42, 0.24, BLUE, GOLD)


@piece("raid-flag")
def raid_flag(s):
    s.flag((0.015, -0.1, 0), 0.4, 0.26, RED, BLACK)


@piece("flame")
def flame(s):
    """A fire as a toy has it, a hand high; the game makes it flicker."""
    s.lathe([(0.0, 0.0), (0.075, 0.05), (0.06, 0.12), (0.0, 0.25)], EMBER, 6, loose=False, glow=1.0, cap=False)
    s.lathe([(0.0, 0.02), (0.045, 0.06), (0.035, 0.11), (0.0, 0.18)], LAMP, 6, (0.02, 0.0, 0.03), loose=False, glow=1.0, cap=False, start=0.5)


@piece("smoke")
def smoke(s):
    s.ball((0, 0, 0), 0.1, 0xD6D2C8, 7, 5, loose=False, dent=0.08)


@piece("campfire")
def campfire(s):
    for i in range(7):
        a = math.tau * i / 7
        s.ball((math.cos(a) * 0.13, 0.025, math.sin(a) * 0.13), 0.04, STONE if i % 2 else STONE_DARK, 5, 3, loose=False, dent=0.1)
    for i in range(3):
        r = S.turn("y", 60 * i)
        s.rod(r @ S.v(-0.11, 0.03, 0), r @ S.v(0.02, 0.12, 0), 0.022, TIMBER_DARK, 5, ends=CUT, loose=False)


def wild_tree(kind):
    """The wood round the clearing: darker and plainer than the trees people fell, and only ever outside the map."""
    def build(s):
        s.vary = 0.05
        if kind == "pine":
            s.rod((0, 0, 0), (0, 0.3, 0), 0.06, 0x5B4030, 5, loose=False, caps=(False, False))
            for k, (r, y, top) in enumerate(((0.42, 0.22, 0.75), (0.33, 0.55, 1.05), (0.23, 0.87, 1.38))):
                s.lathe([(r * 0.7, y - 0.03), (r, y), (0.0, top)], (0x2B5F43, 0x31694A, 0x3A7653)[k], 7, loose=False, cap=False, start=0.3 * k)
        else:
            s.rod((0, 0, 0), (0, 0.42, 0), (0.07, 0.05), 0x5B4030, 5, loose=False, caps=(False, False))
            s.ball((0, 0.72, 0), (0.42, 0.38, 0.42), 0x3E7440, 7, 5, loose=False, dent=0.06)
            s.ball((0.2, 0.95, 0.08), (0.26, 0.25, 0.26), 0x47814A, 6, 4, loose=False, dent=0.05)
    return build


piece("wild-pine")(wild_tree("pine"))
piece("wild-round")(wild_tree("round"))

GROUNDLESS = {"arrow-head", "arrow-bow", "cannon-head", "cannon-barrel", "precision-head", "precision-bow", "precision-arm", "precision-bolt", "siege-head", "siege-arm",
              "saw-blade", "saw-log", "grindstone", "string", "shot-arrow", "shot-bolt", "shot-ball", "shot-boulder", "flag", "raid-flag", "flame", "smoke", "load", "ammunition-load",
              "bundle", "log", "ammunition"}


def material():
    mat = bpy.data.materials.new("raid-settlement")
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


def build(name, collection, mat, rays=40):
    make, values, hurt = PIECES[name]
    s = S.Shape(name)
    # What is left of a part after a fight depends on its name, and that must not depend on the variant's.
    s.name = name.removesuffix("-hurt")
    s.loose = True
    make(s)
    if hurt is not None:
        s.hurt(hurt)
    s.name = name
    obj = s.object(collection, mat, ground=name not in GROUNDLESS, rays=rays)
    for key, value in values.items():
        obj[key] = json.dumps(value)
    return obj


def generate(output_path, arguments, inputs):
    global S
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) - {"schemaVersion", "pieces"}:
        raise ValueError("raid settlement arguments must be exactly {schemaVersion: 1} with an optional pieces list")
    S = _Module(inputs.load_source("shapes"))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat = material()
    names = arguments.get("pieces") or list(PIECES)
    pieces = {}
    for name in names:
        obj = build(name, bpy.context.scene.collection, mat)
        obj.select_set(True)
        points = [(p.co.x, p.co.z, -p.co.y) for p in obj.data.vertices]
        pieces[name] = {
            "triangles": len(obj.data.polygons), **{key: json.loads(value) for key, value in obj.items() if isinstance(value, str)},
            "bounds": {"min": [round(min(p[i] for p in points), 4) for i in range(3)], "max": [round(max(p[i] for p in points), 4) for i in range(3)]},
        }
        for key in list(obj.keys()):
            del obj[key]
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=False, export_normals=True, export_tangents=False,
        export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_animations=False, export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": "raid-settlement-v1", "unit": "meter", "axes": "right-handed-y-up", "facing": "+Z", "pieces": pieces}


class _Module:
    """The names of the declared input, as attributes."""

    def __init__(self, names):
        self.__dict__.update(names if isinstance(names, dict) else vars(names))
