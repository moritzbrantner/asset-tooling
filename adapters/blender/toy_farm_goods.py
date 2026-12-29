"""My Farm's small things (docs/toy-farm.md): the crops that have no models of their own yet, every good a farm makes, the tools, and the
furniture of the farmhouse. ``toy_farm.py`` declares this file as its Python input ``goods`` and calls ``bind(shapes)``.

Everything is laid with ``raid_settlement_shapes.py`` in glTF's frame: metres, +Y up, the front looks along +Z. A crop is the planting of
a whole Field Plot, a square a metre wide, and stands on the soil at y = 0. Furniture stands on the floor in the middle of its footprint;
a room's tile is 0.64 m wide, and a person there is about 1.05 m tall.
"""
import math

import numpy as np

S = None
PIECES = {}
TILE = 0.64

RED, WHITE, SLATE, GLASS, STONE, CREAM = 0xD8332A, 0xF8F3E7, 0x424A5C, 0xA9DBF0, 0xC9BFAE, 0xF6ECD3
WOOD, WOOD_LIGHT, WOOD_DARK = 0xB9834C, 0xDDB075, 0x8A5B36
LEAF, LEAF_LIGHT, LEAF_DARK, STRAW, GOLD = 0x5DA63C, 0x8CC751, 0x3E8135, 0xEBC45A, 0xF4BE3A
IRON, IRON_LIGHT, INK = 0x55606B, 0x9FAAB4, 0x2E3138
BLUE, TEAL, PINK, ORANGE, YELLOW = 0x4C93C9, 0x43978A, 0xF09AA0, 0xF08A2C, 0xF6CB45
CRUST, CRUST_DARK, CRUMB = 0xD8954A, 0xB06E30, 0xF6DDA6


def bind(shapes):
    global S
    S = shapes


def piece(name, **values):
    def register(build):
        PIECES[name] = (build, values)
        return build
    return register


def around(count, radius, start=0.0, y=0.0):
    return [(math.cos(start + math.tau * i / count) * radius, y, math.sin(start + math.tau * i / count) * radius) for i in range(count)]


def leaf(s, root, towards, long, wide, colour, droop=0.25, fold=0.25):
    """A broad leaf from ``root`` along ``towards``: folded along its rib, its tip hanging, seen from both sides."""
    part, c = s.part(colour)
    root, d = np.array(root, float), S.unit(towards)
    side = S.unit(np.cross(d, S.UP) if abs(d[1]) < 0.95 else S.v(1, 0, 0))
    up = np.cross(side, d)
    middle, tip = root + d * long * 0.5 + up * droop * long * 0.35, root + d * long - S.UP * droop * long * 0.5
    a, b = middle + side * wide / 2 + up * fold * wide, middle - side * wide / 2 + up * fold * wide
    p = [root, a, tip, b, middle]
    for sign in (1, -1):
        faces = [(0, 4, 1), (1, 4, 2), (2, 4, 3), (3, 4, 0)]
        if sign < 0:
            faces = [f[::-1] for f in faces]
        up_normal = np.cross(p[4] - p[0], p[1] - p[0])
        flip = up_normal @ up < 0
        # The two sides stand a hair apart: a renderer that traces rays would find one in the other.
        s.put(part, [q + up * sign * 0.0012 for q in p], [up * sign] * 5, [c * 0.85, c, c * 1.08, c, c * 0.92], [f[::-1] if flip else f for f in faces])


def tuft(s, at, count, long, wide, colour, rise=1.1, start=0.0, droop=0.3):
    for i in range(count):
        a = start + math.tau * i / count
        leaf(s, at, (math.cos(a), rise, math.sin(a)), long * (1 + 0.12 * S.wobble(s.name, at, i)), wide, colour, droop)


# ---------------------------------------------------------------- crops

SPOTS = {4: ((-0.17, -0.17), (0.17, -0.16), (-0.16, 0.17), (0.17, 0.17)), 5: ((-0.2, -0.19), (0.2, -0.2), (0.0, 0.0), (-0.19, 0.2), (0.2, 0.19)),
         6: ((-0.22, -0.16), (0.0, -0.17), (0.22, -0.15), (-0.21, 0.16), (0.01, 0.15), (0.22, 0.17))}


def plants(s, count):
    """The places of ``count`` plants, each a little off its row and turned."""
    for i, (x, z) in enumerate(SPOTS[count]):
        yield i, x + 0.02 * S.wobble(s.name, i, "x"), z + 0.02 * S.wobble(s.name, i, "z"), math.tau * (0.5 + 0.5 * S.wobble(s.name, i, "turn"))


@piece("crop-soybean-early")
def soybean_early(s):
    for i, x, z, a in plants(s, 6):
        s.rod((x, 0, z), (x, 0.08, z), 0.012, LEAF, 5, caps=(False, False))
        tuft(s, (x, 0.07, z), 4, 0.115, 0.075, LEAF_LIGHT, 0.8, a)


@piece("crop-soybean-mature")
def soybean_mature(s):
    for i, x, z, a in plants(s, 5):
        s.rod((x, 0, z), (x, 0.2, z), 0.016, LEAF_DARK, 5, caps=(False, False))
        s.ball((x, 0.17, z), (0.11, 0.1, 0.11), 0x52A03F, 7, 4, dent=0.1)
        tuft(s, (x, 0.14, z), 5, 0.17, 0.11, LEAF, 0.45, a)
        tuft(s, (x, 0.24, z), 4, 0.14, 0.1, LEAF_LIGHT, 1.2, a + 0.5)


@piece("crop-soybean-ready")
def soybean_ready(s):
    for i, x, z, a in plants(s, 5):
        s.rod((x, 0, z), (x, 0.24, z), 0.016, LEAF_DARK, 5, caps=(False, False))
        s.ball((x, 0.18, z), (0.115, 0.11, 0.115), 0x86A83B, 7, 4, dent=0.1)
        tuft(s, (x, 0.24, z), 4, 0.15, 0.1, 0xA9C24A, 1.1, a + 0.5)
        for k in range(5):  # fat pods all round
            t = a + math.tau * k / 5
            pod(s, (x + math.cos(t) * 0.115, 0.2 + 0.05 * (k % 2), z + math.sin(t) * 0.115), t, 0.8)


def pod(s, at, turn, k=1.0, colour=0xD6DB72, lean=0.25):
    """A pod with three beans that show."""
    x, y, z = at
    d = np.array((math.cos(turn) * lean, -1.0, math.sin(turn) * lean))
    d /= np.linalg.norm(d)
    for j in range(3):
        c = np.array((x, y, z)) + d * 0.042 * k * (j - 0.3)
        s.ball(tuple(c), (0.026 * k, 0.03 * k, 0.026 * k), colour, 6, 4)


def carrot_top(s, x, y, z, turn, tall, colour, count=6):
    for i in range(count):
        t = turn + math.tau * i / count
        lean = 0.35 + 0.25 * (i % 2)
        d = np.array((math.cos(t) * lean, 1.0, math.sin(t) * lean))
        d /= np.linalg.norm(d)
        root = np.array((x, y, z))
        s.rod(root, root + d * tall * 0.75, (0.009, 0.006), LEAF, 4, caps=(False, False))
        for k in (0.45, 0.72, 1.0):
            s.ball(root + d * tall * k, np.array((0.032, 0.038, 0.032)) * (1.25 - 0.45 * k) * tall / 0.25, colour, 5, 3, dent=0.15)


@piece("crop-carrot-early")
def carrot_early(s):
    for i, x, z, a in plants(s, 6):
        carrot_top(s, x, 0, z, a, 0.13, LEAF_LIGHT, 4)


@piece("crop-carrot-mature")
def carrot_mature(s):
    for i, x, z, a in plants(s, 5):
        carrot_top(s, x, 0, z, a, 0.25, LEAF, 6)


@piece("crop-carrot-ready")
def carrot_ready(s):
    for i, x, z, a in plants(s, 5):
        s.lathe([(0.062, -0.03), (0.078, 0.05), (0.07, 0.11), (0.03, 0.135)], ORANGE, 9, (x, 0, z))
        for y in (0.03, 0.075):
            s.lathe([(0.0765, y), (0.079, y + 0.006), (0.0765, y + 0.012)], 0xD9701C, 9, (x, 0, z), cap=False)
        carrot_top(s, x, 0.12, z, a, 0.27, LEAF, 6)


@piece("crop-potato-early")
def potato_early(s):
    for i, x, z, a in plants(s, 5):
        tuft(s, (x, 0.0, z), 5, 0.12, 0.085, LEAF, 0.9, a)


@piece("crop-potato-mature")
def potato_mature(s):
    for i, x, z, a in plants(s, 4):
        s.ball((x, 0.1, z), (0.14, 0.12, 0.14), 0x4C963A, 7, 4, dent=0.12)
        tuft(s, (x, 0.1, z), 6, 0.2, 0.13, LEAF, 0.35, a)
        tuft(s, (x, 0.18, z), 5, 0.15, 0.11, 0x6FB148, 1.0, a + 0.4)
        for k in (0, 1):
            t = a + 2.2 * k
            flower(s, (x + 0.07 * math.cos(t), 0.29, z + 0.07 * math.sin(t)), 0.035, 0xF3E9FF, YELLOW)


@piece("crop-potato-ready")
def potato_ready(s):
    for i, x, z, a in plants(s, 4):
        tuft(s, (x, 0.06, z), 5, 0.19, 0.12, 0xB9B24A, 0.35, a)
        tuft(s, (x, 0.12, z), 4, 0.14, 0.1, 0x9BB04A, 1.0, a + 0.4)
        for k in range(3):  # the hill gives way
            t = a + 0.6 + math.tau * k / 3
            potato(s, (x + 0.12 * math.cos(t), 0.045, z + 0.12 * math.sin(t)), 0.068, k + i)


def potato(s, at, r, key=0, colour=0xD9A766):
    s.ball(at, (r * 1.25, r * 0.85, r), colour, 8, 5, dent=0.08)
    for k in range(2):
        a = key * 1.7 + 2.4 * k
        s.ball((at[0] + math.cos(a) * r * 0.75, at[1] + r * 0.55, at[2] + math.sin(a) * r * 0.55), r * 0.12, 0xA87842, 4, 3)


def flower(s, at, r, colour, heart):
    for i in range(5):
        a = math.tau * i / 5
        s.ball((at[0] + math.cos(a) * r * 0.75, at[1], at[2] + math.sin(a) * r * 0.75), (r * 0.6, r * 0.3, r * 0.6), colour, 5, 3)
    s.ball((at[0], at[1] + r * 0.2, at[2]), (r * 0.42, r * 0.35, r * 0.42), heart, 5, 3)


def tomato_plant(s, x, z, turn, tall, fruit=None, count=0, blossom=False):
    s.rod((x + 0.02, 0, z), (x + 0.02, tall + 0.09, z), 0.013, WOOD_LIGHT, 5)
    s.rod((x, 0, z), (x + 0.01, tall, z), (0.016, 0.01), LEAF_DARK, 5, caps=(False, False))
    levels = max(2, round(tall / 0.11))
    for k in range(levels):
        y = tall * (k + 0.7) / levels
        size = 0.17 * (1.1 - 0.45 * k / levels)
        tuft(s, (x, y, z), 4, size, size * 0.62, LEAF if k % 2 else 0x4F9636, 0.35, turn + 0.8 * k)
    for k in range(count):
        t = turn + 2.4 * k
        y = tall * (0.3 + 0.55 * k / max(1, count - 1))
        r = 0.052 if fruit == 0xE0352B else 0.038
        place = (x + math.cos(t) * 0.09, y, z + math.sin(t) * 0.09)
        s.ball(place, (r, r * 0.9, r), fruit, 7, 5)
        s.ball((place[0], y + r * 0.82, place[2]), (r * 0.5, r * 0.2, r * 0.5), LEAF_DARK, 5, 3)
    if blossom:
        for k in range(3):
            t = turn + 1.0 + 2.1 * k
            s.ball((x + math.cos(t) * 0.1, tall * (0.5 + 0.17 * k), z + math.sin(t) * 0.1), 0.02, YELLOW, 5, 3)


@piece("crop-tomato-early")
def tomato_early(s):
    for i, x, z, a in plants(s, 4):
        tomato_plant(s, x, z, a, 0.15)


@piece("crop-tomato-mature")
def tomato_mature(s):
    for i, x, z, a in plants(s, 4):
        tomato_plant(s, x, z, a, 0.36, 0x9CBF4E, 3, True)


@piece("crop-tomato-ready")
def tomato_ready(s):
    for i, x, z, a in plants(s, 4):
        tomato_plant(s, x, z, a, 0.42, 0xE0352B, 5)


# ---------------------------------------------------------------- goods, a hand or two high

@piece("item-wheat")
def item_wheat(s):
    """A sheaf, tied with a red band."""
    for i in range(13):
        a, out = math.tau * i / 8 if i < 8 else math.tau * (i + 0.5) / 4, 1.0 if i < 8 else 0.45 if i < 12 else 0.0
        foot, neck, head = [np.array((math.cos(a) * r * out, y + lift * (1 - out), math.sin(a) * r * out)) for r, y, lift in ((0.066, 0.0, 0.0), (0.036, 0.12, 0.0), (0.082, 0.205, 0.035))]
        s.rod(foot, neck, 0.016, 0xE0B548, 5, caps=(True, False))
        s.rod(neck, head, 0.012, 0xE0B548, 5, caps=(False, False))
        d = S.unit(head - neck)
        for k in range(3):
            s.ball(head + d * 0.034 * k, (0.029 - 0.004 * k, 0.027, 0.029 - 0.004 * k), 0xF5CC55 if k % 2 else 0xEDBB3F, 6, 3)
    s.lathe([(0.055, 0.1), (0.063, 0.12), (0.055, 0.14)], RED, 9, cap=False)


@piece("item-corn")
def item_corn(s):
    """A cob in its husk, leaning."""
    s.at((0, 0.02, 0), S.turn("z", -24))
    s.lathe([(0.03, 0.0), (0.058, 0.06), (0.06, 0.15), (0.045, 0.24), (0.0, 0.285)], 0xF6C93A, 9, cap=False)
    for k in range(5):
        for i in range(8):
            a = math.tau * (i + 0.5 * (k % 2)) / 8
            r = (0.058, 0.061, 0.058, 0.051, 0.04)[k]
            s.ball((math.cos(a) * r, 0.085 + 0.04 * k, math.sin(a) * r), (0.017, 0.019, 0.017), 0xFFD95A if (i + k) % 3 else 0xF2B92C, 5, 3)
    for i in range(4):
        a = math.tau * i / 4 + 0.3
        leaf(s, (math.cos(a) * 0.028, 0.0, math.sin(a) * 0.028), (math.cos(a) * 0.52, 1, math.sin(a) * 0.52), 0.235, 0.1, LEAF_LIGHT if i % 2 else LEAF, -0.1, -0.2)
    s.rod((0, -0.05, 0), (0, 0.02, 0), 0.016, LEAF, 5)


@piece("item-soybean")
def item_soybean(s):
    for turn, dx, y in ((0.5, -0.045, 0.05), (2.6, 0.05, 0.055), (1.6, 0.0, 0.105)):
        d = np.array((math.cos(turn), 0.12, math.sin(turn)))
        for j in range(-1, 2):
            c = np.array((dx, y, 0)) + d * 0.066 * j
            s.ball(c, (0.045, 0.04, 0.045), 0x9DC44B if j else 0xAFD25C, 7, 5)
            s.ball(c + (0.0, 0.026, 0.0), (0.024, 0.02, 0.024), 0xE3E9A0, 6, 3)
        s.rod(np.array((dx, y, 0)) + d * 0.1, np.array((dx, y + 0.02, 0)) + d * 0.135, 0.008, LEAF_DARK, 4)


@piece("item-carrot")
def item_carrot(s):
    for k, (x, lean) in enumerate(((-0.05, 16), (0.052, -14))):
        s.at((x, 0.0, 0.03 * k), S.turn("z", lean))
        s.lathe([(0.0, 0.0), (0.028, 0.06), (0.047, 0.14), (0.05, 0.185), (0.02, 0.205)], ORANGE, 8)
        for y in (0.07, 0.115, 0.155):
            s.lathe([(0.032 + (y - 0.07) * 0.18, y), (0.0345 + (y - 0.07) * 0.18, y + 0.005), (0.033 + (y - 0.07) * 0.18, y + 0.01)], 0xD9701C, 8, cap=False)
        for i in range(4):
            a = math.tau * i / 4 + k
            leaf(s, (0, 0.195, 0), (math.cos(a) * 0.35, 1, math.sin(a) * 0.35), 0.11, 0.05, LEAF if i % 2 else LEAF_LIGHT, 0.2)


@piece("item-potato")
def item_potato(s):
    for i, (x, y, z) in enumerate(((-0.068, 0.056, 0.02), (0.07, 0.054, 0.03), (0.0, 0.056, -0.07), (0.0, 0.128, 0.0))):
        potato(s, (x, y, z), 0.064, i, (0xD9A766, 0xCF9A57, 0xD2A05E, 0xE0B071)[i])


@piece("item-tomato")
def item_tomato(s):
    for x, y, z, r in ((-0.066, 0.06, 0.02, 0.066), (0.07, 0.058, 0.03, 0.064), (0.0, 0.06, -0.075, 0.064), (0.0, 0.142, -0.004, 0.066)):
        s.ball((x, y, z), (r, r * 0.88, r), 0xE0352B, 9, 6)
        for i in range(5):
            a = math.tau * i / 5
            leaf(s, (x, y + r * 0.84, z), (math.cos(a), 0.12, math.sin(a)), r * 0.62, r * 0.3, LEAF_DARK, 0.3)
        s.rod((x, y + r * 0.8, z), (x + 0.006, y + r * 1.15, z), 0.007, LEAF_DARK, 4)


def feed_sack(s, colour, mark):
    s.lathe([(0.082, 0.0), (0.1, 0.03), (0.105, 0.1), (0.09, 0.175), (0.062, 0.205)], 0xE8D2A0, 9)
    s.lathe([(0.058, 0.2), (0.075, 0.232)], 0xD9BE86, 9, cap=False)
    s.lathe([(0.0, 0.245), (0.06, 0.225), (0.07, 0.212)][::-1], colour, 9, cap=False)
    s.lathe([(0.066, 0.192), (0.07, 0.2), (0.066, 0.208)], mark, 9, cap=False)
    for i in range(6):
        a = math.tau * i / 6
        s.ball((math.cos(a) * 0.035, 0.238, math.sin(a) * 0.035), 0.014, colour, 5, 3)


@piece("item-chicken_feed")
def item_chicken_feed(s):
    feed_sack(s, 0xF2BE3C, RED)
    # A hen's head on the sack.
    s.ball((0, 0.105, 0.098), (0.036, 0.036, 0.014), WHITE, 8, 4)
    s.ball((0, 0.146, 0.096), (0.018, 0.014, 0.01), RED, 6, 3)
    s.ball((0, 0.1, 0.116), (0.011, 0.009, 0.014), ORANGE, 5, 3)
    for x in (-0.015, 0.015):
        s.ball((x, 0.115, 0.111), 0.0055, INK, 5, 3)


@piece("item-cow_feed")
def item_cow_feed(s):
    feed_sack(s, 0x8DBB4A, BLUE)
    s.ball((0, 0.108, 0.098), (0.036, 0.036, 0.014), WHITE, 8, 4)
    s.ball((0, 0.088, 0.106), (0.027, 0.017, 0.012), PINK, 7, 3)
    for x in (-1, 1):
        s.ball((x * 0.016, 0.119, 0.111), 0.0055, INK, 5, 3)
        s.ball((x * 0.04, 0.13, 0.097), (0.016, 0.009, 0.007), INK, 5, 3)


@piece("item-egg")
def item_egg(s):
    """Three eggs in a little nest of straw."""
    s.lathe([(0.075, 0.0), (0.11, 0.03), (0.1, 0.055), (0.07, 0.04), (0.0, 0.03)], STRAW, 10, cap=False)
    for i in range(12):
        a = math.tau * i / 12
        s.rod((math.cos(a) * 0.1, 0.035, math.sin(a) * 0.1), (math.cos(a + 0.7) * 0.112, 0.06, math.sin(a + 0.7) * 0.112), 0.006, 0xD9A83E if i % 2 else 0xF3D27A, 4)
    for i, (x, z, c) in enumerate(((-0.036, 0.02, 0xFFF6E6), (0.038, 0.022, 0xF3D3AE), (0.0, -0.04, 0xFFFAF0))):
        s.ball((x, 0.083, z), (0.036, 0.047, 0.036), c, 8, 6)


@piece("item-milk")
def item_milk(s):
    """A bottle with a blue cap and a label."""
    s.lathe([(0.055, 0.0), (0.064, 0.015), (0.064, 0.13), (0.05, 0.17), (0.028, 0.195), (0.028, 0.225)], 0xFBFDFF, 10)
    s.lathe([(0.034, 0.218), (0.036, 0.226), (0.034, 0.25)], BLUE, 10)
    s.lathe([(0.0655, 0.05), (0.0665, 0.055), (0.0665, 0.108), (0.0655, 0.113)], 0x8FC4E8, 10, cap=False)
    s.ball((0, 0.082, 0.062), (0.022, 0.018, 0.008), WHITE, 7, 3)
    s.ball((0.012, 0.09, 0.067), (0.009, 0.007, 0.004), INK, 5, 3)


def loaf(s, colour, top, long=0.13, high=0.085, cuts=3, seed=None):
    s.ball((0, high * 0.62, 0), (long, high * 0.75, 0.075), colour, 10, 6)
    s.ball((0, 0.025, 0), (long * 0.94, 0.03, 0.068), top, 10, 4)
    for i in range(cuts):
        x = long * 1.1 * ((i + 0.5) / cuts - 0.5)
        r = S.turn("y", 24)
        s.box((x, high * (1.27 - 1.4 * (x / long) ** 2 * 0.35), 0), (0.018, 0.02, 0.078), CRUMB, r, bevel=0.007)
    if seed:
        for i in range(9):
            a = i * 2.4
            x, z = math.cos(a) * long * 0.6 * math.sqrt((i + 1) / 9), math.sin(a) * 0.045 * math.sqrt((i + 1) / 9)
            s.ball((x, high * 1.33 - 1.6 * x * x - 5 * z * z, z), (0.008, 0.005, 0.006), seed, 4, 3)


@piece("item-bread")
def item_bread(s):
    loaf(s, CRUST, CRUST_DARK)


@piece("item-corn_bread")
def item_corn_bread(s):
    """A yellow block cut in squares, with a piece on top."""
    for x in (-1, 0, 1):
        for z in (-1, 0):
            s.box((x * 0.078, 0.04, z * 0.078 + 0.04), (0.074, 0.072, 0.074), 0xF4C23C, bevel=0.012, top=0xD9902E)
    s.box((0.02, 0.112, 0.0), (0.078, 0.07, 0.078), 0xF7CC4C, S.turn("y", 28), bevel=0.012, top=0xDE9A36)
    for i in range(4):
        s.ball((0.02 + 0.02 * math.cos(i * 1.6), 0.149, 0.02 * math.sin(i * 1.6)), 0.0075, 0xFFE58A, 4, 3)


@piece("item-potato_bread")
def item_potato_bread(s):
    """A round loaf with a cross cut in it, dusted with flour."""
    s.lathe([(0.075, 0.0), (0.112, 0.03), (0.108, 0.07), (0.07, 0.11), (0.0, 0.125)], 0xC98B48, 12, cap=False)
    s.ball((0, 0.1, 0), (0.07, 0.032, 0.07), 0xF7E7C6, 9, 4)
    for turn in (20, 110):
        s.box((0, 0.13, 0), (0.115, 0.012, 0.016), 0xB06E30, S.turn("y", turn), bevel=0.004)


@piece("item-carrot_cake")
def item_carrot_cake(s):
    """A slice's worth of cake with white icing and a small carrot."""
    s.lathe([(0.112, 0.0), (0.114, 0.045)], 0xC97B3C, 14, cap=False)
    s.lathe([(0.115, 0.045), (0.115, 0.058)], WHITE, 14, cap=False)
    s.lathe([(0.114, 0.058), (0.112, 0.1)], 0xC97B3C, 14, cap=False)
    s.lathe([(0.118, 0.098), (0.12, 0.112), (0.1, 0.128)], 0xFFF9EC, 14)
    for i in range(8):
        a = math.tau * i / 8
        s.ball((math.cos(a) * 0.092, 0.132, math.sin(a) * 0.092), (0.017, 0.013, 0.017), WHITE if i % 2 else 0xFFE3C4, 5, 3)
        if i % 2:
            s.ball((math.cos(a) * 0.117, 0.09, math.sin(a) * 0.117), (0.012, 0.02, 0.012), 0xFFF9EC, 5, 3)
    s.at((0, 0.14, 0), S.turn("z", 78))
    s.lathe([(0.0, -0.055), (0.02, 0.0), (0.017, 0.03), (0.0, 0.036)], ORANGE, 7, cap=False)
    for a in (0.4, 2.4, 4.4):
        leaf(s, (0, 0.03, 0), (math.cos(a) * 0.4, 1, math.sin(a) * 0.4), 0.05, 0.025, LEAF)


@piece("item-tomato_tart")
def item_tomato_tart(s):
    s.lathe([(0.09, 0.0), (0.122, 0.05), (0.128, 0.064), (0.112, 0.066), (0.104, 0.05)], CRUST, 14, cap=False)
    s.lathe([(0.0, 0.051), (0.106, 0.05)][::-1], 0xF0B04A, 14, cap=False)
    for i in range(14):
        a = math.tau * i / 14
        s.ball((math.cos(a) * 0.12, 0.063, math.sin(a) * 0.12), (0.019, 0.014, 0.019), 0xE0A052 if i % 2 else CRUST, 5, 3)
    for i, (x, _, z) in enumerate([*around(6, 0.065), (0, 0, 0)]):
        s.ball((x, 0.055, z), (0.033, 0.014, 0.033), 0xE0352B, 8, 4)
        s.ball((x, 0.067, z), (0.02, 0.006, 0.02), 0xF27A5C, 6, 3)
    for a in (0.5, 2.6, 4.7):
        leaf(s, (math.cos(a) * 0.02, 0.07, math.sin(a) * 0.02), (math.cos(a), 0.15, math.sin(a)), 0.05, 0.028, LEAF)


@piece("item-coin")
def item_coin(s):
    """Two coins, one leaning on the other."""
    for at, turned in (((0, 0.018, 0.0), np.eye(3)), ((-0.01, 0.13, -0.01), S.turn("x", 66) @ S.turn("y", 0))):
        s.at(at, turned)
        s.lathe([(0.098, -0.016), (0.106, -0.01), (0.106, 0.01), (0.098, 0.016)], GOLD, 16)
        s.lathe([(0.078, 0.016), (0.078, 0.021), (0.066, 0.021), (0.066, 0.016)], 0xFFDB72, 16, cap=False)
        s.box((0, 0.02, 0), (0.024, 0.01, 0.07), 0xFFDB72, bevel=0.004)


@piece("item-star")
def item_star(s):
    points = []
    for i in range(10):
        a = math.tau * i / 10 + math.pi / 2
        r = 0.13 if i % 2 == 0 else 0.062
        points.append((math.cos(a) * r, math.sin(a) * r + 0.13))
    # Two shallow cones over a star: it catches the light on every ray.
    for sign in (1, -1):
        part, c = s.part(0xFFC93C)
        middle = (0, 0.13, 0.05 * sign)
        for i in range(10):
            a, b = points[i], points[(i + 1) % 10]
            tri = [np.array((*a, 0.0)), np.array((*b, 0.0)), np.array(middle)]
            n = S.unit(np.cross(tri[1] - tri[0], tri[2] - tri[0]))
            n = n if n[2] * sign > 0 else -n
            order = [0, 1, 2] if np.cross(tri[1] - tri[0], tri[2] - tri[0])[2] * sign > 0 else [0, 2, 1]
            s.put(part, tri, [n] * 3, c * (1.12 if i % 2 else 0.9), [order])


# ---------------------------------------------------------------- tools, their grip at the origin, the handle along +Y

def handle(s, low, high, r=0.014, colour=WOOD_LIGHT):
    s.rod((0, low, 0), (0, high, 0), r, colour, 7, ends=0xF0D3A2)


@piece("tool-hoe")
def tool_hoe(s):
    handle(s, -0.35, 0.36)
    s.rod((0, 0.33, 0), (0, 0.38, 0), 0.02, IRON, 7)
    s.box((0, 0.355, 0.05), (0.13, 0.014, 0.1), IRON_LIGHT, S.turn("x", 24), bevel=0.005)


@piece("tool-sickle")
def tool_sickle(s):
    handle(s, -0.09, 0.05, 0.019, RED)
    last = None
    for i in range(8):
        a = math.radians(-70 + 215 * i / 7)
        p = np.array((0.0, 0.17 + math.sin(a) * 0.11, 0.085 - math.cos(a) * 0.11))
        if last is not None:
            d = p - last
            s.box((p + last) / 2, (0.01, np.linalg.norm(d) * 1.2, 0.05 * (1.15 - 0.11 * i)), IRON_LIGHT, S.turn("x", math.degrees(math.atan2(d[2], d[1]))), bevel=0.003)
        last = p


@piece("tool-mixing_bowl")
def tool_mixing_bowl(s):
    s.lathe([(0.05, 0.0), (0.1, 0.05), (0.13, 0.105), (0.136, 0.115), (0.12, 0.112), (0.09, 0.07), (0.0, 0.06)], BLUE, 12, cap=False)
    s.lathe([(0.118, 0.068), (0.126, 0.09)], WHITE, 12, cap=False)
    s.ball((0, 0.075, 0), (0.095, 0.03, 0.095), CRUMB, 9, 4)
    s.at((0.03, 0.08, 0), S.turn("z", -38))
    s.rod((0, 0, 0), (0, 0.2, 0), 0.011, WOOD_LIGHT, 6)


@piece("tool-oven_mitt")
def tool_oven_mitt(s):
    s.ball((0, 0.1, 0), (0.062, 0.095, 0.034), RED, 9, 6)
    s.ball((0.062, 0.075, 0), (0.026, 0.045, 0.026), RED, 7, 4)
    s.lathe([(0.052, 0.0), (0.06, 0.012), (0.06, 0.035), (0.05, 0.045)], WHITE, 9)
    s.ball((0, 0.115, 0.03), (0.02, 0.02, 0.01), YELLOW, 6, 3)


def bucket(s, colour, band, full, high=0.15, r=0.075):
    s.lathe([(r * 0.78, 0.0), (r, high), (r * 1.06, high), (r * 0.98, high - 0.012), (r * 0.94, high - 0.03)], colour, 11, cap=False)
    s.lathe([(r * 0.86, high * 0.32), (r * 0.9, high * 0.4), (r * 0.9, high * 0.55)], band, 11, cap=False)
    s.lathe([(r * 0.93, high - 0.028), (0.0, high - 0.02)], full, 11, cap=False)
    last = None
    for i in range(9):
        a = math.pi * i / 8
        p = (math.cos(a) * r * 1.02, high + math.sin(a) * 0.075, 0.0)
        if last:
            s.rod(last, p, 0.005, IRON, 4, caps=(False, False))
        last = p


@piece("tool-feed_bucket")
def tool_feed_bucket(s):
    bucket(s, 0xE2B24A, WHITE, 0xD9A03C)
    for i in range(7):
        a = i * 2.4
        s.ball((math.cos(a) * 0.045, 0.133, math.sin(a) * 0.045), 0.012, 0xF7D774, 4, 3)


@piece("tool-collection_pail")
def tool_collection_pail(s):
    bucket(s, 0xB9C7D2, BLUE, WHITE)


@piece("tool-wrench")
def tool_wrench(s):
    s.box((0, 0.0, 0), (0.026, 0.2, 0.014), IRON_LIGHT, bevel=0.005)
    for x in (-1, 1):
        s.box((x * 0.024, 0.128, 0), (0.02, 0.06, 0.016), IRON_LIGHT, S.turn("z", -x * 14), bevel=0.005)
    s.box((0, 0.1, 0), (0.06, 0.026, 0.016), IRON_LIGHT, bevel=0.005)
    s.box((0, -0.07, 0), (0.032, 0.07, 0.02), RED, bevel=0.006)


@piece("seed-pouch")
def seed_pouch(s):
    s.lathe([(0.045, 0.0), (0.068, 0.025), (0.066, 0.075), (0.036, 0.1), (0.05, 0.122)], 0xD9B071, 9, cap=False)
    s.lathe([(0.046, 0.118), (0.0, 0.112)], 0x8A5B36, 9, cap=False)
    s.lathe([(0.037, 0.094), (0.041, 0.1), (0.037, 0.106)], RED, 9, cap=False)


@piece("basket")
def basket(s):
    s.lathe([(0.082, 0.0), (0.1, 0.05), (0.112, 0.1), (0.118, 0.106), (0.106, 0.104), (0.09, 0.05), (0.0, 0.03)], WOOD_LIGHT, 11, cap=False)
    for y, r in ((0.03, 0.096), (0.065, 0.107)):
        s.lathe([(r, y), (r + 0.004, y + 0.008), (r, y + 0.016)], WOOD, 11, cap=False)
    last = None
    for i in range(9):
        a = math.pi * i / 8
        p = (math.cos(a) * 0.112, 0.1 + math.sin(a) * 0.11, 0.0)
        if last:
            s.rod(last, p, 0.009, WOOD, 5, caps=(False, False))
        last = p


@piece("crate")
def crate(s):
    """An open box of slats, for goods to stand in."""
    w, d, h = 0.26, 0.2, 0.13
    s.box((0, 0.012, 0), (w, 0.02, d), WOOD_DARK)
    for z in (-d / 2, d / 2):
        for y in (0.045, 0.1):
            s.box((0, y, z), (w, 0.044, 0.016), WOOD_LIGHT, bevel=0.004)
    for x in (-w / 2, w / 2):
        for y in (0.045, 0.1):
            s.box((x, y, 0), (0.016, 0.044, d - 0.016), WOOD, bevel=0.004)
        for z in (-d / 2 + 0.014, d / 2 - 0.014):
            s.box((x * 0.94, h / 2, z), (0.024, h, 0.024), WOOD_DARK)


@piece("tray")
def tray(s):
    """An oven tray, held in both hands."""
    s.box((0, 0.008, 0), (0.3, 0.012, 0.2), IRON_LIGHT, bevel=0.004)
    for z in (-0.1, 0.1):
        s.box((0, 0.018, z), (0.31, 0.024, 0.012), IRON, bevel=0.004)
    for x in (-0.15, 0.15):
        s.box((x, 0.018, 0), (0.012, 0.024, 0.2), IRON, bevel=0.004)


# ---------------------------------------------------------------- furniture

def legs4(s, wide, deep, high, thick, colour, inset=0.05):
    for x in (-1, 1):
        for z in (-1, 1):
            s.box((x * (wide / 2 - inset), high / 2, z * (deep / 2 - inset)), (thick, high, thick), colour, bevel=thick * 0.2)


def cushion(s, centre, size, colour, turned=None, bevel=0.035):
    s.box(centre, size, colour, turned, bevel=bevel)


@piece("home-bed", footprint=[3, 2])
def bed(s):
    """Head to the left, along the three tiles; a patchwork cover."""
    w, d = 3 * TILE - 0.1, 2 * TILE - 0.14
    s.box((-w / 2 + 0.05, 0.4, 0), (0.09, 0.8, d), WOOD, bevel=0.03)
    s.box((-w / 2 + 0.105, 0.52, 0), (0.03, 0.32, d - 0.24), WOOD_LIGHT, bevel=0.012)
    s.box((w / 2 - 0.05, 0.26, 0), (0.09, 0.52, d), WOOD, bevel=0.03)
    for z in (-1, 1):
        s.box((0, 0.22, z * (d / 2 - 0.05)), (w - 0.12, 0.14, 0.07), WOOD, bevel=0.018)
        for x in (-1, 1):
            s.ball((x * (w / 2 - 0.05), 0.83 if x < 0 else 0.55, z * (d / 2 - 0.07)), 0.055, WOOD_LIGHT, 7, 5)
    s.box((0, 0.3, 0), (w - 0.16, 0.17, d - 0.14), WHITE, bevel=0.05)
    for z in (-0.27, 0.27):
        s.ball((-w / 2 + 0.31, 0.44, z), (0.16, 0.085, 0.23), 0xFDFBF4, 9, 5)
    colours = (0xE86A5C, 0xF6CB62, 0x74B7D9, 0xF3EAD6, 0x86BF72)
    for i in range(4):
        for k in range(4):
            x, z = 0.0 - 0.18 + (i + 0.5) * 0.27, (k - 1.5) * 0.275
            s.box((x, 0.405, z), (0.262, 0.07, 0.268), colours[(i * 2 + k * 3) % 5], bevel=0.024)
    s.box((-0.235, 0.415, 0), (0.12, 0.08, d - 0.1), WHITE, bevel=0.03)


@piece("home-table", footprint=[2, 2])
def table(s):
    w = 2 * TILE - 0.16
    s.lathe([(w / 2 - 0.02, 0.43), (w / 2, 0.445), (w / 2, 0.475), (w / 2 - 0.02, 0.49)], WOOD_LIGHT, 18)
    s.lathe([(w / 2 - 0.02, 0.4301), (0.05, 0.42)], WOOD, 18, cap=False)
    s.lathe([(0.24, 0.0), (0.24, 0.04), (0.08, 0.1), (0.065, 0.28), (0.12, 0.43)], WOOD, 10, cap=False)
    # A runner, a jug of flowers, a plate with bread.
    s.lathe([(0.3, 0.4905), (0.3, 0.4935)], 0xE86A5C, 12)
    s.lathe([(0.22, 0.494), (0.22, 0.496)], WHITE, 12)
    s.lathe([(0.045, 0.49), (0.066, 0.53), (0.05, 0.585), (0.06, 0.61)], BLUE, 9, (0.0, 0, 0.0), cap=False)
    for i, c in enumerate((YELLOW, 0xF27C8A, WHITE, YELLOW, 0xF27C8A)):
        a = math.tau * i / 5
        p = (math.cos(a) * 0.075, 0.7 + 0.03 * (i % 2), math.sin(a) * 0.075)
        s.rod((math.cos(a) * 0.02, 0.59, math.sin(a) * 0.02), p, 0.007, LEAF, 4, caps=(False, False))
        flower(s, p, 0.036, c, 0xE09A2C if c != YELLOW else 0x9C5A24)
    s.lathe([(0.06, 0.0), (0.105, 0.014), (0.11, 0.018)], WHITE, 12, (0.33, 0.492, 0.12))
    s.ball((0.33, 0.535, 0.12), (0.075, 0.035, 0.05), CRUST, 8, 5)


@piece("home-chair", footprint=[1, 1])
def chair(s):
    """The seat is 0.27 m high; the back stands behind."""
    w = 0.42
    legs4(s, w, w, 0.25, 0.045, WOOD, 0.035)
    s.box((0, 0.262, 0), (w, 0.045, w), WOOD_LIGHT, bevel=0.015)
    s.box((0, 0.297, 0.0), (w - 0.07, 0.045, w - 0.07), 0xE86A5C, bevel=0.02)
    for x in (-1, 1):
        s.box((x * (w / 2 - 0.03), 0.47, -w / 2 + 0.03), (0.045, 0.42, 0.045), WOOD, S.turn("x", -4), bevel=0.012)
    for y in (0.44, 0.55, 0.655):
        s.box((0, y, -w / 2 + 0.022 - (y - 0.4) * 0.05), (w - 0.06, 0.06 if y > 0.6 else 0.035, 0.03), WOOD_LIGHT, bevel=0.012)


@piece("home-sofa", footprint=[3, 1])
def sofa(s):
    w, d, c, light = 3 * TILE - 0.12, TILE - 0.04, 0x4FA07C, 0x63B490
    for x in (-1, 1):
        for z in (-1, 1):
            s.box((x * (w / 2 - 0.12), 0.04, z * (d / 2 - 0.09)), (0.06, 0.08, 0.06), WOOD_DARK)
    s.box((0, 0.16, 0), (w - 0.06, 0.17, d - 0.04), c, bevel=0.045)
    s.box((0, 0.4, -d / 2 + 0.1), (w - 0.1, 0.42, 0.17), c, S.turn("x", -6), bevel=0.06)
    for x in (-1, 1):
        s.box((x * (w / 2 - 0.085), 0.27, 0.02), (0.17, 0.32, d - 0.04), c, bevel=0.06)
        s.box((x * 0.37, 0.285, 0.06), (0.72, 0.12, d - 0.2), light, bevel=0.045)
    for x, colour, lean in ((-0.55, YELLOW, 14), (0.56, 0xF3EAD6, -12)):
        s.box((x, 0.44, -0.04), (0.27, 0.27, 0.1), colour, S.turn("x", -14) @ S.turn("z", lean), bevel=0.04)


@piece("home-rug", footprint=[3, 2])
def rug(s):
    w, d = 3 * TILE - 0.12, 2 * TILE - 0.12
    for k, (c, share) in enumerate(((0xD9654F, 1.0), (0xF6E7C8, 0.86), (0x4C93C9, 0.74), (0xF6E7C8, 0.5), (0xF1B94A, 0.36))):
        outline = [(math.copysign(abs(math.cos(a)) ** 0.5, math.cos(a)) * w / 2 * share, math.copysign(abs(math.sin(a)) ** 0.5, math.sin(a)) * d / 2 * share) for a in (math.tau * i / 24 for i in range(24))]
        s.slab(outline, 0.01, c, (0, 0.008 + 0.005 * k, 0), S.turn("x", -90))
    for x in (-1, 1):
        for i in range(9):
            s.box((x * (w / 2 + 0.018), 0.006, (i - 4) * d / 10), (0.05, 0.008, 0.022), 0xF6E7C8)


@piece("home-plant", footprint=[1, 1])
def plant(s):
    s.lathe([(0.11, 0.0), (0.15, 0.17), (0.17, 0.18), (0.17, 0.225), (0.14, 0.225), (0.0, 0.2)], 0xD4774A, 11, cap=False)
    s.lathe([(0.135, 0.205), (0.0, 0.212)], 0x5B3F29, 11, cap=False)
    for k, (count, y, long, rise) in enumerate(((6, 0.22, 0.36, 0.7), (5, 0.3, 0.36, 1.5), (4, 0.4, 0.3, 2.6))):
        tuft(s, (0, y, 0), count, long, long * 0.42, (LEAF_DARK, LEAF, LEAF_LIGHT)[k], rise, 0.5 * k, 0.45)


@piece("home-cabinet", footprint=[2, 1])
def cabinet(s):
    w, d, h = 2 * TILE - 0.1, TILE - 0.14, 0.95
    s.box((0, 0.05, 0), (w - 0.08, 0.1, d - 0.06), WOOD_DARK)
    s.box((0, h / 2 + 0.05, 0), (w, h - 0.06, d), WOOD, bevel=0.025)
    s.box((0, h + 0.05, 0.01), (w + 0.07, 0.06, d + 0.07), WOOD_LIGHT, bevel=0.02)
    for x in (-1, 1):
        s.box((x * w / 4, 0.62, d / 2 + 0.005), (w / 2 - 0.05, 0.52, 0.03), WOOD_LIGHT, bevel=0.012)
        s.box((x * w / 4, 0.62, d / 2 + 0.02), (w / 2 - 0.17, 0.38, 0.02), 0xEBC792, bevel=0.008)
        s.ball((x * 0.06, 0.62, d / 2 + 0.035), 0.023, GOLD, 6, 4)
        s.box((x * w / 4, 0.225, d / 2 + 0.005), (w / 2 - 0.05, 0.19, 0.03), WOOD_LIGHT, bevel=0.012)
        s.ball((x * w / 4, 0.225, d / 2 + 0.03), 0.023, GOLD, 6, 4)
    # Books and a clock on top.
    for i, c in enumerate((RED, BLUE, YELLOW, TEAL)):
        s.box((-0.4 + 0.055 * i, h + 0.08 + 0.09, 0), (0.046, 0.18 - 0.018 * (i % 2), 0.15), c, S.turn("z", -9 if i == 3 else 0), bevel=0.006)
    s.box((0.3, h + 0.17, 0), (0.19, 0.18, 0.1), 0xE86A5C, bevel=0.03)
    s.ball((0.3, h + 0.17, 0.05), (0.07, 0.07, 0.015), WHITE, 9, 4)
    s.box((0.3, h + 0.19, 0.067), (0.012, 0.05, 0.008), INK)
    s.box((0.315, h + 0.17, 0.067), (0.04, 0.012, 0.008), INK)


@piece("home-lamp", footprint=[1, 1])
def lamp(s):
    s.lathe([(0.14, 0.0), (0.15, 0.02), (0.11, 0.05), (0.022, 0.07)], WOOD_DARK, 11, cap=False)
    s.rod((0, 0.05, 0), (0, 0.9, 0), 0.02, WOOD_LIGHT, 7, caps=(False, False))
    s.ball((0, 0.46, 0), (0.035, 0.04, 0.035), WOOD, 7, 4)
    s.lathe([(0.2, 0.84), (0.115, 1.12)], 0xFFE08A, 12, cap=True, glow=0.55)
    s.lathe([(0.2, 0.8401), (0.0, 0.87)], 0xFFF1C2, 12, cap=False, glow=0.8)
    for r, y in ((0.202, 0.835), (0.118, 1.112)):
        s.lathe([(r, y), (r + 0.004, y + 0.008), (r, y + 0.016)], 0xE86A5C, 12, cap=False)


def cupboard(s, x, wide, d, h, front, doors=1):
    s.box((x, 0.04, 0), (wide - 0.02, 0.08, d - 0.08), 0x6E5B4A)
    s.box((x, h / 2 + 0.03, 0), (wide - 0.012, h - 0.08, d), front, bevel=0.012)
    for i in range(doors):
        w = wide / doors
        cx = x - wide / 2 + w * (i + 0.5)
        s.box((cx, h / 2, d / 2 + 0.006), (w - 0.06, h - 0.2, 0.026), lighter(front), bevel=0.01)
        s.ball((cx + (w / 2 - 0.07) * (1 if i % 2 == 0 else -1), h - 0.2, d / 2 + 0.03), 0.019, GOLD, 6, 4)


def lighter(colour):
    return sum(min(255, int(((colour >> k) & 255) * 1.0 + 14)) << k for k in (16, 8, 0))


@piece("home-kitchen_counter", footprint=[3, 1])
def counter(s):
    w, d, h = 3 * TILE - 0.02, TILE - 0.06, 0.52
    for i in range(3):
        cupboard(s, (i - 1) * TILE, TILE, d, h, 0x6FA9BF)
    s.box((0, h + 0.02, 0.01), (w + 0.02, 0.05, d + 0.05), 0xF2E3C2, bevel=0.014)
    # A sink with a tap, a board with a loaf, jars.
    s.box((0, h + 0.043, 0.02), (0.4, 0.012, 0.34), IRON_LIGHT, bevel=0.004)
    s.box((0, h + 0.05, 0.02), (0.33, 0.004, 0.27), 0x6F7E8A)
    s.rod((0, h + 0.04, -0.2), (0, h + 0.2, -0.2), 0.016, IRON_LIGHT, 7)
    s.rod((0, h + 0.19, -0.2), (0, h + 0.17, -0.06), 0.014, IRON_LIGHT, 7)
    for x in (-0.06, 0.06):
        s.ball((x, h + 0.075, -0.2), 0.022, BLUE if x < 0 else RED, 6, 4)
    s.box((TILE, h + 0.055, 0.03), (0.4, 0.024, 0.28), WOOD_LIGHT, bevel=0.008)
    s.ball((TILE - 0.03, h + 0.115, 0.03), (0.13, 0.058, 0.07), CRUST, 9, 5)
    s.box((TILE + 0.15, h + 0.075, 0.06), (0.03, 0.012, 0.17), IRON_LIGHT)
    for i, (c, r) in enumerate(((0xE9B54A, 0.058), (0xD8654F, 0.05), (0x86BF72, 0.05))):
        x = -TILE - 0.16 + 0.15 * i
        s.lathe([(r, 0.0), (r, 0.13 - 0.02 * i), (r * 0.8, 0.145 - 0.02 * i)], c, 9, (x, h + 0.045, -0.1))
        s.lathe([(r * 0.86, 0.143 - 0.02 * i), (r * 0.86, 0.165 - 0.02 * i)], WHITE, 9, (x, h + 0.045, -0.1))


@piece("home-oven", footprint=[2, 1], fire=[0.0, 0.33, 0.27], door=[0.0, 0.2, 0.29], shelf=[0.0, 0.35, 0.05])
def oven(s):
    """A brick bake oven with an arched mouth and a hood; the game puts a fire at ``fire`` and what bakes at ``shelf``."""
    w, d = 2 * TILE - 0.08, TILE - 0.06
    s.vary = 0.09
    # The body: courses of bricks round a dark mouth.
    s.box((0, 0.42, -0.05), (w - 0.04, 0.8, d - 0.12), 0x4A3029)
    course = 0.1
    for k in range(8):
        y = 0.05 + course * k
        shift = 0.5 * (k % 2)
        for i in range(-1, 7):
            x0, x1 = max(-w / 2, -w / 2 + (i + shift) * w / 6), min(w / 2, -w / 2 + (i + 1 + shift) * w / 6)
            if x1 - x0 < 0.03:
                continue
            half = 0.26 if y < 0.38 else math.sqrt(max(0.0, 0.26 ** 2 - (y - 0.36) ** 2))
            mouth = 0.18 < y < 0.62
            for a, b in ([(x0, x1)] if not mouth else [(x0, min(x1, -half)), (max(x0, half), x1)]):
                if b - a > 0.025:
                    s.box(((a + b) / 2, y, d / 2 - 0.055), (b - a - 0.012, course - 0.012, 0.09), 0xC96F4E, bevel=0.01)
        for x in (-1, 1):
            for i in range(3):
                s.box((x * (w / 2 - 0.02), y, -d / 2 + 0.1 + (i + 0.25 * (k % 2)) * 0.165), (0.05, course - 0.012, 0.153), 0xC96F4E, bevel=0.01)
    for i in range(7):  # the arch
        a = math.pi * (i + 0.5) / 7
        s.box((math.cos(a) * 0.29, 0.36 + math.sin(a) * 0.29, d / 2 - 0.02), (0.075, 0.12, 0.07), 0xE9D9BC, S.turn("z", math.degrees(a) - 90), bevel=0.012)
    s.box((0, 0.155, d / 2 - 0.0), (0.66, 0.05, 0.14), 0xE9D9BC, bevel=0.014)
    s.box((0, 0.84, -0.02), (w + 0.04, 0.06, d - 0.02), 0xE9D9BC, bevel=0.018)
    s.box((0, 1.02, -0.12), (0.62, 0.32, 0.32), 0xC96F4E, taper=(0.62, 0.7), bevel=0.02)
    s.box((0, 1.45, -0.14), (0.34, 0.6, 0.22), 0xB9623F, bevel=0.015)
    for x, c in ((-0.42, BLUE), (0.44, YELLOW)):
        s.lathe([(0.06, 0.0), (0.075, 0.05), (0.05, 0.11), (0.03, 0.12)], c, 9, (x, 0.87, 0.02))


@piece("home-oven-locked", footprint=[2, 1])
def oven_locked(s):
    """Where the oven will stand: a pile of bricks and a bag of mortar."""
    s.vary = 0.09
    s.slab([(-0.55, -0.24), (0.55, -0.24), (0.55, 0.24), (-0.55, 0.24)], 0.01, 0xD6CBB4, (0, 0.006, 0), S.turn("x", -90))
    for k in range(3):
        for i in range(4 - k):
            for z in (-0.1, 0.06):
                s.box((-0.36 + 0.15 * i + 0.075 * k, 0.05 + 0.075 * k, z), (0.14, 0.068, 0.145), 0xC96F4E, S.turn("y", 4 * S.wobble(k, i, z)), bevel=0.01)
    s.ball((0.35, 0.11, 0.0), (0.14, 0.12, 0.11), 0xE3D6BE, 8, 5, dent=0.05)
    s.box((0.35, 0.225, 0), (0.1, 0.04, 0.05), 0xC9B894)
    s.box((0.1, 0.03, 0.18), (0.2, 0.012, 0.07), IRON_LIGHT, S.turn("y", 30))


@piece("home-door", wide=0.62, high=0.98)
def home_door(s):
    """Hinged at the left edge at x = 0, so the game can swing it; it opens towards -Z."""
    w, h = 0.6, 0.96
    s.box((w / 2, h / 2, 0), (w, h, 0.05), 0xA9683B, bevel=0.012)
    for y, tall in ((0.27, 0.34), (0.68, 0.38)):
        for z in (-1, 1):
            s.box((w / 2, y, z * 0.026), (w - 0.18, tall, 0.012), 0xC4854F, bevel=0.005)
    for z in (-1, 1):
        s.ball((w - 0.08, 0.47, z * 0.05), 0.026, GOLD, 7, 5)


@piece("home-door-frame", wide=0.72, high=1.06)
def door_frame(s):
    for x in (-1, 1):
        s.box((x * 0.345, 0.52, 0), (0.08, 1.04, 0.16), WHITE, bevel=0.014)
    s.box((0, 1.05, 0), (0.82, 0.09, 0.18), WHITE, bevel=0.016)


@piece("home-window")
def home_window(s):
    """Hangs on a wall whose face is z = 0, its middle at the origin: the sky, a cross, a sill with a pot and curtains."""
    s.box((0, 0, 0.0), (0.56, 0.6, 0.03), 0xBCE4F5)
    s.ball((-0.1, 0.06, 0.014), (0.09, 0.05, 0.006), WHITE, 7, 3)
    for x in (-0.285, 0.0, 0.285):
        s.box((x, 0, 0.02), (0.035 if x == 0 else 0.055, 0.66, 0.045), WHITE, bevel=0.008)
    for y in (-0.31, 0.03, 0.31):
        s.box((0, y, 0.02), (0.6, 0.032 if y == 0.03 else 0.055, 0.045), WHITE, bevel=0.008)
    s.box((0, -0.36, 0.06), (0.72, 0.045, 0.15), WHITE, bevel=0.012)
    s.rod((-0.42, 0.4, 0.05), (0.42, 0.4, 0.05), 0.014, WOOD_DARK, 6)
    for side in (-1, 1):
        for k in range(3):
            s.box((side * (0.36 - 0.05 * k), 0.06 + 0.01 * k, 0.055 + 0.008 * (k % 2)), (0.055, 0.68 - 0.02 * k, 0.03), 0xF07F70 if k % 2 else 0xE86A5C, S.turn("z", side * 3), bevel=0.012)
    s.lathe([(0.04, 0.0), (0.055, 0.07)], 0xD4774A, 8, (0.12, -0.338, 0.08))
    tuft(s, (0.12, -0.27, 0.08), 5, 0.09, 0.05, LEAF, 1.2)


@piece("home-picture")
def home_picture(s):
    """A framed picture of the farm for a wall whose face is z = 0."""
    s.box((0, 0, 0.015), (0.46, 0.36, 0.03), WOOD_LIGHT, bevel=0.012)
    s.box((0, 0, 0.032), (0.38, 0.28, 0.006), 0xBFE3F2)
    s.box((0, -0.09, 0.0365), (0.38, 0.1, 0.004), 0x8CC751)
    s.box((0.05, -0.02, 0.04), (0.1, 0.08, 0.005), RED)
    s.slab([(-0.065, 0), (0.065, 0), (0, 0.06)], 0.006, SLATE, (0.05, 0.02, 0.0405))
    s.ball((-0.12, 0.08, 0.037), (0.028, 0.028, 0.005), YELLOW, 8, 3)


@piece("home-floor-wood", footprint=[1, 1])
def floor_wood(s):
    s.vary = 0.05
    for i in range(4):
        for k in ((0,), (-1, 1))[i % 2]:
            half = TILE if k == 0 else TILE / 2
            s.box((k * TILE / 4, -0.02, (i - 1.5) * TILE / 4), (half - 0.006, 0.04, TILE / 4 - 0.006), 0xD9A566, bevel=0.004, skip="y")


@piece("home-floor-tile", footprint=[1, 1])
def floor_tile(s):
    s.vary = 0.02
    for i in range(2):
        for k in range(2):
            s.box(((i - 0.5) * TILE / 2, -0.02, (k - 0.5) * TILE / 2), (TILE / 2 - 0.01, 0.04, TILE / 2 - 0.01), 0xF1ECDD if (i + k) % 2 else 0xA9C9CF, bevel=0.006, skip="y")


@piece("home-floor-carpet", footprint=[1, 1])
def floor_carpet(s):
    s.vary = 0.0
    s.box((0, -0.02, 0), (TILE, 0.04, TILE), 0xC4A9D6, skip="y")
    for x, z in ((-0.16, -0.16), (0.16, 0.16)):
        s.slab([(0, 0.05), (0.05, 0), (0, -0.05), (-0.05, 0)], 0.004, 0xD8C4E6, (x, 0.001, z), S.turn("x", -90))


def wall(name, plain, stripe, panel):
    @piece(name, footprint=[1, 1], high=1.8)
    def build(s):
        """One tile of wall whose face is z = 0, looking along +Z, on the floor."""
        s.vary = 0.0
        s.box((0, 0.9, -0.08), (TILE, 1.8, 0.16), plain, skip="xX")
        for i in range(2):
            s.box(((i - 0.5) * TILE / 2, 1.16, 0.002), (TILE / 5, 1.2, 0.004), stripe, skip="z")
        s.box((0, 0.27, 0.012), (TILE, 0.54, 0.024), panel, skip="zxX")
        for x in (-0.16, 0.16):
            s.box((x, 0.29, 0.026), (0.25, 0.34, 0.014), lighter(panel), bevel=0.005)
        s.box((0, 0.55, 0.026), (TILE, 0.04, 0.052), WHITE, skip="xX")
        s.box((0, 0.05, 0.026), (TILE, 0.1, 0.052), WHITE, skip="xXy")
        s.box((0, 1.79, 0.0), (TILE, 0.06, 0.24), WHITE, skip="xX")
    return build


wall("home-wall-living", 0xF6DFAE, 0xF9E9C6, 0xE6C78C)
wall("home-wall-kitchen", 0xD5EBEC, 0xE4F4F3, 0x9CC5CC)
wall("home-wall-bedroom", 0xF1D9E2, 0xF8E8EE, 0xD6B2CC)


@piece("home-stairs", high=1.28)
def stairs(s):
    """Eight steps that climb towards -Z, 0.8 m wide."""
    for i in range(8):
        y = 0.16 * (i + 1)
        s.box((0, y - 0.02, -0.2 * i), (0.8, 0.045, 0.24), WOOD_LIGHT, bevel=0.012)
        s.box((0, y - 0.1, -0.2 * i - 0.09), (0.76, 0.12, 0.03), WHITE)
    for x in (-0.4, 0.4):
        s.box((x, 0.6, -0.72), (0.05, 0.16, 1.96), WHITE, S.turn("x", 38.7), bevel=0.012)
    for i in (0, 2, 4, 6, 7):
        s.box((0.4, 0.16 * (i + 1) + 0.2, -0.2 * i), (0.035, 0.44, 0.035), WHITE)
    s.box((0.4, 1.12, -0.72), (0.06, 0.05, 1.86), WOOD, S.turn("x", 38.7), bevel=0.012)
