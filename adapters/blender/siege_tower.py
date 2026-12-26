"""The Siege tower kit (docs/siege-tower.md): a siege tower in the parts a game moves and breaks, the people who go over
its bridge, and what a garrison burns it with, on one atlas (siege_tower_atlas.py).

The figure, its limbs and its movements are the garrison kit's (siege_garrison.py, the input ``people``), the mesh tools
the wasteland kit's (wasteland_kit.py, ``figures``): glTF axes, metres, +Y up, +X ahead, +Z to the right.

``arguments`` are ``piece`` and ``level`` (0 full detail, 1 ``lod1``, for people only). The piece ``atlas`` is a card that
holds the painted pages; every other piece takes them back as the inputs ``colour`` and ``packed``.
"""

import math

import bpy
from mathutils import Vector

RECIPE = "siege-tower-v1"
MATERIAL = "siege-tower"

# The frame a game simulates: half its length and width, its wheels, its axles, the deck they carry, and the bridge.
LONG, WIDE = 2.1, 1.7
WHEEL, AXLES, TRACK, DECK = 0.5, 1.6, 1.55, 1.05
SPAN, ACROSS = 3.3, 1.1

F, C, K = {}, {}, {}


def v(*p):
    return Vector(p[0] if len(p) == 1 else p)


def rnd(low, high, *keys):
    return low + (high - low) * C["rnd"](*keys)


# -- the tower --------------------------------------------------------------------------------------------------------


def base(p):
    """The chassis: two sills on two axles, a deck, and the bars it is pushed at, behind and at the sides."""
    for z in (-1.28, 1.28):
        p.box((-LONG, 0.72, z - 0.13), (LONG, 1.0, z + 0.13), "oak", bottom=True, ends="fresh-cut", turn=True)
    for x in (-AXLES, AXLES):
        p.tube((x, WHEEL, -TRACK - 0.2), (x, WHEEL, TRACK + 0.2), 0.085, 8, "oak", caps=True)
        for z in (-1.28, 1.28):
            p.box((x - 0.16, 0.42, z - 0.10), (x + 0.16, 0.74, z + 0.10), "iron", bottom=True)
    for x in (-LONG + 0.12, 0.0, LONG - 0.12):
        p.box((x - 0.12, 0.76, -WIDE), (x + 0.12, 0.98, WIDE), "oak", bottom=True, turn=True)
    n = 9
    for i in range(n):
        x0, x1 = -LONG + 2 * LONG * i / n, -LONG + 2 * LONG * (i + 1) / n
        p.box((x0 + 0.01, 0.98, -WIDE), (x1 - 0.01, DECK - 0.012 * C["rnd"]("deck", i), WIDE), "planks", bottom=True, turn=False)
    # A push bar across the back, on two arms, and one along each side.
    for z in (-1.1, 1.1):
        p.beam((-LONG + 0.1, 0.9, z), (-LONG - 0.75, 1.08, z), 0.12, 0.12, "oak")
    p.beam((-LONG - 0.75, 1.1, -1.65), (-LONG - 0.75, 1.1, 1.65), 0.10, 0.10, "ash-wood")


def wheel(p):
    """A wheel of planks about its middle, turning about Z: battens and iron on both faces show it turn."""
    half = 0.11
    p.lathe((0, 0, -half), (0, 0, half), [(0, WHEEL - 0.02), (0.03, WHEEL), (0.19, WHEEL), (2 * half, WHEEL - 0.02)], 16, "iron")
    for side in (-1, 1):
        disc = [(math.cos(2 * math.pi * i / 16) * (WHEEL - 0.02), math.sin(2 * math.pi * i / 16) * (WHEEL - 0.02), side * half) for i in range(16)]
        p.poly(disc if side > 0 else disc[::-1], "planks")
        for y in (-0.2, 0.2):
            p.slab((0, y, side * (half + 0.02)), (0.76, 0.11, 0.045), "ash-wood")
        p.lathe((0, 0, side * half), (0, 0, side * (half + 0.12)), [(0, 0.13), (0.09, 0.11), (0.12, 0.06)], 8, "iron", last=True)


def ladder(p, cell="ash-wood"):
    """Inside, at the back, from floor to floor."""
    for z in (-0.95, -0.45):
        p.beam((-1.45, 0.0, z), (-1.05, 1.0, z), 0.06, 0.07, cell)
    for i in range(4):
        y = 0.13 + 0.25 * i
        p.beam((-1.45 + 0.4 * y, y, -0.95), (-1.45 + 0.4 * y, y, -0.45), 0.045, 0.04, cell, caps=False)


def storey(p, state):
    """One storey, 1 m high: a game stretches it to the height it wants. Boarded ahead and at the sides, open behind."""
    burnt, staved, holed = (state == name for name in ("burnt", "staved", "holed"))
    timber, board = ("charred", "charred") if burnt else ("oak", "planks")
    cut = "ember" if burnt else "fresh-cut"
    x1, z1 = LONG - 0.11, WIDE - 0.11
    for i, (x, z) in enumerate(((x1, z1), (x1, -z1), (-x1, z1), (-x1, -z1))):
        if staved and i == 0:
            # A post broken through: its stump, and the upper end hanging inwards.
            p.beam((x, 0, z), (x + 0.03, 0.34, z), 0.2, 0.2, timber, up=(1, 0, 0))
            p.beam((x - 0.03, 0.34, z), (x + 0.02, 0.47, z - 0.04), 0.13, 0.10, cut, up=(1, 0, 0))
            p.beam((x - 0.42, 0.42, z - 0.2), (x, 0.98, z), 0.18, 0.18, timber, up=(1, 0, 0))
            continue
        p.box((x - 0.1, 0, z - 0.1), (x + 0.1, 1.0, z + 0.1), timber, bottom=False)
    # The floor over it, a hatch left where the ladder comes up.
    for i in range(7):
        x0 = -LONG + 2 * LONG * i / 7
        if burnt and i in (2, 4) or staved and i == 5:
            continue
        low, high = 0.94, 1.0 - 0.008 * C["rnd"]("floor", i)
        from_z = -0.38 if i in (1, 2) else -WIDE + 0.05
        if staved and i > 3:
            # Fallen in on one side, still up on the other.
            tilt = 5 * (i - 3)
            p.slab((x0 + 0.3, 0.97 - (WIDE - 0.1) * math.sin(math.radians(tilt)), 0), (0.58, 0.05, 2 * WIDE - 0.2), board, roll=tilt)
        else:
            p.box((x0 + 0.01, low, from_z), (x0 + 0.59, high, WIDE - 0.05), board, bottom=True)
    for z in (-WIDE + 0.09, WIDE - 0.09):
        p.box((-LONG, 0.80, z - 0.07), (LONG, 0.94, z + 0.07), timber, bottom=True, turn=True)
    if not (staved or burnt):
        ladder(p)
    # Boards ahead.
    gone = {"whole": (), "holed": (4, 5), "staved": (2, 3, 4, 5, 6), "burnt": (1, 4, 6)}[state]
    n = 9
    for i in range(n):
        z0 = -WIDE + 2 * WIDE * i / n
        z = z0 + WIDE / n
        if i in gone:
            if burnt:
                p.box((LONG - 0.05, 0, z0 + 0.03), (LONG, rnd(0.15, 0.4, "stub", i), z0 + 0.32), board, top="ember")
                continue
            # What is left of a board: a jagged foot, and its top.
            foot, head = rnd(0.10, 0.30, "foot", i), rnd(0.66, 0.86, "head", i)
            for low, high, tip in ((0.0, foot, 1), (head, 1.0, -1)):
                p.box((LONG - 0.05, low, z0 + 0.008), (LONG, high, z0 + 0.37), board, bottom=tip < 0)
                y = high if tip > 0 else low
                for k in range(3):
                    a = z0 + 0.03 + 0.115 * k
                    long = rnd(0.05, 0.15, "splinter", i, k, tip)
                    p.poly([(LONG - 0.012, y, a + 0.11), (LONG - 0.012, y, a), (LONG - 0.012, y + tip * long, a + 0.055)][::tip], cut)
            continue
        low = rnd(0.0, 0.3, "gone", i) if burnt else 0.0
        p.box((LONG - 0.05, low, z0 + 0.008), (LONG, 1.0, z0 + 0.37), board, bottom=burnt)
        if staved and i in (1, 7):
            p.slab((LONG + 0.16, 0.42, z), (0.05, 0.8, 0.3), board, pitch=20, roll=12 if i == 1 else -14)
    p.box((LONG, 0.02, -WIDE), (LONG + 0.06, 0.13, WIDE), timber, bottom=True) if not staved else None
    # And at the sides, a slit to look out of between the middle ones; braces over them.
    for side in (-1, 1):
        z = side * (WIDE - 0.03)
        for i in range(9):
            x0 = -LONG + 2 * LONG * i / 9
            low, high = (0.0, 1.0)
            if i == 4:
                low, high = 0.0, 0.38
            if burnt:
                if (i + (side > 0)) % 3 == 1:
                    continue
                low, high = rnd(0, 0.25, "low", side, i), high - rnd(0, 0.3, "high", side, i)
            if (holed or staved) and side > 0 and i in ((7,) if holed else (6, 7, 8)):
                high = rnd(0.2, 0.45, "side", i)
            p.box((x0 + 0.008, low, min(z, z + side * 0.05)), (x0 + 0.455, high, max(z, z + side * 0.05)), board, bottom=burnt, top=cut if high < 0.99 else None)
        if not (staved and side > 0):
            out = z + side * 0.09
            p.beam((-LONG + 0.15, 0.06, out), (LONG - 0.15, 0.94, out), 0.06, 0.13, timber)
            if not burnt:
                p.beam((LONG - 0.15, 0.06, out + side * 0.005), (-LONG + 0.15, 0.94, out + side * 0.005), 0.05, 0.12, timber)


def top(p, burnt):
    """Round the upper floor: breast high at the sides and behind, open ahead where the bridge stands."""
    timber, board = ("charred", "charred") if burnt else ("oak", "planks")
    for side in (-1, 1):
        z = side * (WIDE - 0.05)
        for i in range(8):
            x0 = -LONG + 2 * LONG * i / 8
            high = (1.12 if i % 2 else 0.84) - (rnd(0.1, 0.7, "burnt", side, i) if burnt else 0)
            p.box((x0 + 0.008, 0, z - 0.03), (x0 + 0.517, high, z + 0.03), board, top="ember" if burnt and i % 3 == 0 else None)
        for y in (0.16, 0.66):
            if not burnt or y < 0.5:
                p.box((-LONG, y - 0.05, z - side * 0.08 - 0.05), (LONG, y + 0.05, z - side * 0.08 + 0.05), timber, bottom=True, turn=True)
        # Posts the bridge's ropes run over.
        p.beam((LONG - 0.1, 0, side * (WIDE - 0.1)), (LONG - 0.1, 0.9 if burnt else 1.55, side * (WIDE - 0.1)), 0.17, 0.17, timber, up=(1, 0, 0))
        if not burnt:
            p.lathe((LONG - 0.1, 1.42, side * (WIDE - 0.1) - 0.13), (LONG - 0.1, 1.42, side * (WIDE - 0.1) + 0.13), [(0, 0.09), (0.26, 0.09)], 8, "iron", first=True, last=True)
    for i in range(6):
        z0 = -WIDE + 2 * WIDE * i / 6
        if i == 1:
            continue  # where the ladder comes up from outside
        high = 0.84 - (rnd(0.1, 0.6, "back", i) if burnt else 0)
        p.box((-LONG, 0, z0 + 0.008), (-LONG + 0.06, high, z0 + 0.559), board)


def bridge(p):
    """The bridge from its hinge along +X, its upper face at y = 0, claws at its end."""
    n = 6
    for i in range(n):
        z0 = -ACROSS + 2 * ACROSS * i / n
        end = SPAN - 0.10 * C["rnd"]("end", i)
        p.box((0.02, -0.06, z0 + 0.008), (end, 0.0, z0 + 2 * ACROSS / n - 0.008), "planks", bottom=True, ends="fresh-cut", turn=True)
    for x in (0.25, 1.15, 2.05, 2.95):
        p.box((x - 0.07, -0.15, -ACROSS), (x + 0.07, -0.06, ACROSS), "oak", bottom=True)
    # Treads, for those who climb it when it lies steep.
    for i in range(6):
        x = 0.45 + 0.48 * i
        p.box((x - 0.03, 0.0, -ACROSS + 0.12), (x + 0.03, 0.035, ACROSS - 0.12), "ash-wood")
    for z in (-0.95, 0.95):
        p.box((2.45, -0.02, z - 0.05), (SPAN + 0.02, 0.02, z + 0.05), "iron", bottom=True)
        p.beam((SPAN - 0.02, 0.0, z), (SPAN + 0.16, -0.24, z), 0.07, 0.05, "iron")
        p.beam((0, -0.03, z - 0.12), (0, -0.03, z + 0.12), 0.14, 0.14, "iron", up=(1, 0, 0))
        p.lathe((2.7, 0.0, z), (2.7, 0.09, z), [(0, 0.09), (0.09, 0.07)], 6, "rope", last=True)


def hung(p, points, key):
    """A hide between top left, top right, and its uneven hem, seen from the side it bulges to."""
    p.poly(points, "hide")
    p.poly([v(q) for q in points[::-1]], "hide")


def hides(p, layers):
    """Hides over one storey, 1 m high like it. One layer covers the front and leaves gaps at the sides, two cover both,
    three lie doubled, folded over a pole."""
    out = LONG + 0.09 + 0.02 * layers
    count = {1: 4, 2: 4, 3: 5}[layers]
    for layer in range(1 if layers < 3 else 2):
        n = count - layer
        for i in range(n):
            z0, z1 = WIDE - 2 * WIDE * i / n, WIDE - 2 * WIDE * (i + 1) / n
            x = out + 0.05 * layer + 0.015 * (i % 2)
            top_y, low = (0.99, 0.02) if not layer else (0.99, 0.45)
            hem = [low + rnd(0, 0.12, "hem", layers, layer, i, k) for k in (0, 1, 2)]
            zm = (z0 + z1) / 2
            hung(p, [(x + 0.04, hem[0], z0 + 0.03), (x + 0.08, hem[1], zm), (x, top_y, zm), (x, top_y, z0 + 0.03)], i)
            hung(p, [(x + 0.08, hem[1], zm), (x + 0.03, hem[2], z1 - 0.03), (x, top_y, z1 - 0.03), (x, top_y, zm)], i)
    p.beam((out, 0.97, -WIDE - 0.1), (out, 0.97, WIDE + 0.1), 0.08, 0.08, "ash-wood")
    for side in (-1, 1):
        z = side * (WIDE + 0.13 + 0.015 * layers)
        n = 5
        for i in range(n):
            if layers == 1 and i % 2 == 0:
                continue
            x0, x1 = -LONG + 2 * LONG * i / n + 0.01, -LONG + 2 * LONG * (i + 1) / n - 0.01
            hem = [0.02 + rnd(0, 0.16, "aside", side, layers, i, k) for k in (0, 1)]
            quad = [(x0, hem[0], z + side * 0.05), (x1, hem[1], z + side * 0.03), (x1, 0.99, z), (x0, 0.99, z)]
            hung(p, quad if side > 0 else quad[::-1], i)
            if layers == 3:
                quad = [(x0 + 0.2, 0.5 + hem[0], z + side * 0.09), (x1 + 0.1, 0.5 + hem[1], z + side * 0.08), (x1 + 0.1, 0.995, z + side * 0.03), (x0 + 0.2, 0.995, z + side * 0.03)]
                hung(p, quad if side > 0 else quad[::-1], i)
        p.beam((-LONG - 0.05, 0.97, z), (LONG + 0.05, 0.97, z), 0.07, 0.07, "ash-wood")


def curtain(p, layers):
    """What hangs over those who push: from rails beside the chassis and behind it, lower with every layer."""
    high = DECK + 0.95
    low = max(DECK + 0.1 - 0.35 * layers, DECK - 0.85)
    back, z1 = -LONG - 1.45, WIDE + 0.75
    front = LONG - 0.1
    for side in (-1, 1):
        z = side * z1
        p.beam((back, high, z), (front, high, z), 0.09, 0.09, "ash-wood")
        for x in (-LONG + 0.12, 0.0, LONG - 0.14):
            p.beam((x, high + 0.12, side * (WIDE - 0.1)), (x, high, z + side * 0.06), 0.08, 0.08, "oak")
        n = 7
        for i in range(n):
            x0, x1 = back + (front - back) * i / n + 0.01, back + (front - back) * (i + 1) / n - 0.01
            hem = [low + rnd(-0.03, 0.12, "curtain", side, layers, i, k) for k in (0, 1)]
            quad = [(x0, hem[0], z + side * 0.07), (x1, hem[1], z + side * 0.05), (x1, high, z), (x0, high, z)]
            hung(p, quad if side > 0 else quad[::-1], i)
    p.beam((back, high, -z1), (back, high, z1), 0.09, 0.09, "ash-wood")
    for i in range(5):
        a, b = -z1 + 2 * z1 * i / 5 + 0.01, -z1 + 2 * z1 * (i + 1) / 5 - 0.01
        hem = [low + rnd(0.05, 0.2, "behind", layers, i, k) for k in (0, 1)]
        hung(p, [(back - 0.06, hem[0], a), (back - 0.05, hem[1], b), (back, high, b), (back, high, a)], i)


# -- against it -------------------------------------------------------------------------------------------------------


def fire_arrow(p):
    """Larger than life, like the garrison's: burning tow behind the point."""
    K["PIECES"]["arrow"](p)
    p.lathe((0.18, 0, 0), (0.50, 0, 0), [(0, 0.03), (0.08, 0.075), (0.22, 0.085), (0.32, 0.03)], 6, "ember", first=True, last=True)
    for i, (y, z) in enumerate(((0.05, 0.02), (-0.02, 0.05), (0.02, -0.05))):
        p.lathe((0.34, y, z), (-0.10 - 0.06 * i, y * 2.2, z * 2.0), [(0, 0.06), (0.44, 0.0)], 4, "flame")


def pot(p):
    """A clay pot of burning pitch about its middle, to be thrown down."""
    p.lathe((0, -0.17, 0), (0, 0.17, 0), [(0, 0.09), (0.09, 0.165), (0.19, 0.17), (0.28, 0.11), (0.34, 0.125)], 9, "clay", first=True)
    p.lathe((0, 0.13, 0), (0, 0.14, 0), [(0, 0.115), (0.01, 0.0)], 9, "pitch")
    p.beam((-0.18, 0.02, 0), (-0.13, 0.13, 0), 0.03, 0.05, "clay", up=(1, 0, 0))
    for i in range(4):
        a = i * math.pi / 2 + 0.4
        p.lathe((0.05 * math.cos(a), 0.12, 0.05 * math.sin(a)), (0.09 * math.cos(a + 0.8), 0.34 + 0.05 * (i % 2), 0.09 * math.sin(a + 0.8)), [(0, 0.06), (0.10, 0.05), (0.24, 0.0)], 5, "flame" if i % 2 else "ember")


# -- the party --------------------------------------------------------------------------------------------------------


def gear_stormer(p, few, limb):
    """Who goes over the bridge: a round blue shield with a white bend, a dark cap over mail, an axe."""
    p.loft([(1.42, -0.01, 0, 0.17, 0.21), (1.50, -0.01, 0, 0.125, 0.135), (1.60, -0.025, 0, 0.115, 0.112), (1.70, -0.012, 0, 0.115, 0.10)][::p.at(1, 2)], few, "mail")
    p.loft([(1.68, 0, 0, 0.128, 0.114), (1.76, -0.004, 0, 0.116, 0.102), (1.84, -0.005, 0, 0.07, 0.062), (1.90, -0.005, 0, 0.012, 0.012)][::p.at(1, 1)], few, "dark-steel", first=True, last=True)
    # The shield is strapped to the outside of the left forearm.
    p.on("shield", "hand.l", (0.0, 0.98, -K["ARM"] - 0.07))
    z, y, r = -K["ARM"] - 0.09, 0.98, 0.34
    sides = p.at(12, 8)
    p.lathe((0, y, z + 0.02), (0, y, z - 0.04), [(0, r), (0.06, r * 0.97)], sides, "strap", first="oak")
    p.round_picture((0, y, z - 0.041), r * 0.97, sides, "shield", (0, 0, -1))
    if p.level < 1:
        p.lathe((0, y, z - 0.04), (0, y, z - 0.10), [(0, 0.085), (0.06, 0.03)], 8, "steel", last=True)
    # An axe, upright in the right hand when the arm hangs bent.
    p.on("axe", "hand.r", (0.03, 0.80, K["ARM"]))
    z = K["ARM"]
    p.beam((-0.22, 0.785, z), (0.50, 0.785, z), 0.034, 0.034, "ash-wood", up=(0, 0, 1))
    p.box((0.38, 0.70, z - 0.018), (0.49, 0.80, z + 0.018), "steel", bottom=True)
    p.poly([(0.36, 0.62, z + 0.012), (0.52, 0.60, z + 0.012), (0.49, 0.72, z + 0.018), (0.38, 0.72, z + 0.018)], "steel")
    p.poly([(0.38, 0.72, z - 0.018), (0.49, 0.72, z - 0.018), (0.52, 0.60, z - 0.012), (0.36, 0.62, z - 0.012)], "steel")


def moves():
    """What a storm adds to the garrison kit's movements; everyone of either kit has the limbs for them."""
    still = K["still"]
    # Hand over hand up a ladder that stands ahead.
    left = still(chest=(-8, 0, 0), head=(16, 0, 0), arm_l=(152, 0, 6), hand_l=(18, 0, 0), arm_r=(84, 0, -6), hand_r=(62, 0, 0), thigh_l=(18, 0, -8), shin_l=(-26, 0, 0), thigh_r=(82, 0, 10), shin_r=(-88, 0, 0), root=(0, -0.03, 0))
    right = still(chest=(-8, 0, 0), head=(16, 0, 0), arm_l=(84, 0, 6), hand_l=(62, 0, 0), arm_r=(152, 0, -6), hand_r=(18, 0, 0), thigh_l=(82, 0, -10), shin_l=(-88, 0, 0), thigh_r=(18, 0, 8), shin_r=(-26, 0, 0), root=(0, 0.03, 0))
    # Over the bridge: a low run behind the shield, the axe held back.
    guarded = {"chest": (-26, -14, 0), "head": (20, 12, 0), "arm.l": (44, -58, 0), "hand.l": (66, 0, 0), "arm.r": (-22, 0, 14), "hand.r": (78, 0, 0)}
    cross = [(at, {**pose, **guarded}) for at, pose in F["gait"](40, 74, 0, 0, 0.07)]
    # Blows: up behind the shield, down past it.
    wide = {"thigh_l": (30, 0, -8), "shin_l": (-26, 0, 0), "thigh_r": (-22, 0, 10), "shin_r": (-16, 0, 0)}
    lifted = still(chest=(4, -26, 0), head=(-4, 22, 0), arm_r=(158, 0, 18), hand_r=(66, 0, 0), arm_l=(40, -52, 0), hand_l=(66, 0, 0), root=(-0.04, -0.07, 0), **wide)
    struck = still(chest=(-26, 24, 0), head=(12, -18, 0), arm_r=(64, 10, 0), hand_r=(12, 0, 0), arm_l=(22, -58, 0), hand_l=(84, 0, 0), root=(0.10, -0.12, 0), **wide)
    behind = still(chest=(-18, -20, 0), head=(12, 18, 0), arm_r=(30, 0, 26), hand_r=(92, 0, 0), arm_l=(56, -48, 0), hand_l=(60, 0, 0), root=(0.0, -0.14, 0), **wide)
    return {
        "climb": (1.0, True, [(0, left), (0.4, left), (0.5, right), (0.9, right), (1, left)]),
        "cross": (0.6667, True, cross),
        "fight": (1.2, True, [(0, behind), (0.22, behind), (0.42, lifted), (0.52, lifted), (0.62, struck), (0.76, struck), (1, behind)]),
    }


CLIPS = {}
PIECES = {
    "person.stormer": None,
    "tower.base": base, "tower.wheel": wheel,
    **{f"tower.storey-{state}": (lambda p, state=state: storey(p, state)) for state in ("whole", "holed", "staved", "burnt")},
    "tower.top-whole": lambda p: top(p, False), "tower.top-burnt": lambda p: top(p, True),
    "tower.bridge": bridge,
    **{f"tower.hides-{layers}": (lambda p, layers=layers: hides(p, layers)) for layers in (1, 2, 3)},
    **{f"tower.curtain-{layers}": (lambda p, layers=layers: curtain(p, layers)) for layers in (1, 2, 3)},
    "arrow.fire": fire_arrow, "pot": pot,
}
# How far occlusion looks. What is stretched and stacked has no ground of its own.
REACH = {"person": 0.8, "tower": 1.6, "arrow": 0.3, "pot": 0.3}
STANDS = ("person.stormer", "tower.base", "tower.curtain-1", "tower.curtain-2", "tower.curtain-3")


def stormer(p):
    info = K["person"](p, "stormer")
    clips = {name: {"seconds": round(clip[0], 4), "loops": clip[1]} for name, clip in CLIPS.items()}
    shown = {name: when for name, when in info["shownWhen"].items() if name in p.nodes}
    return {**info, "stride": {"cross": 2.0}, "shownWhen": shown, "clips": clips}


def build(piece, collection, level, images):
    """One piece; returns its root, its nodes and what the descriptor says of it."""
    part = F["Part"](level)
    info = PIECES[piece](part) or {}
    root, made = part.objects(f"siege-tower.{piece}", material(images), collection, REACH[piece.split(".")[0]], 0.0 if piece in STANDS else None)
    if piece.startswith("person") and level == 0:
        F["animate"](part, {name: made[name] for name in K["LIMBS"]}, CLIPS)
    return root, made, info


def material(images):
    made = F["material"](images)
    made.name = MATERIAL
    return made


def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) != {"schemaVersion", "piece", "level"}:
        raise ValueError("siege-tower arguments must be {schemaVersion: 1, piece, level}")
    piece, level = arguments["piece"], arguments["level"]
    if piece != "atlas" and piece not in PIECES:
        raise ValueError(f"siege-tower piece must be atlas or one of {', '.join(PIECES)}")
    if level not in ((0, 1) if piece.startswith("person") else (0,)):
        raise ValueError(f"siege-tower piece {piece} has no level {level}")
    wanted = {"common", "atlas", "garrison", "people", "figures", "painting"} | (set() if piece == "atlas" else {"colour", "packed"})
    if set(inputs) != wanted:
        raise ValueError(f"siege-tower piece {piece} takes the inputs {', '.join(sorted(wanted))}")


class Joined:
    """The garrison kit's recipe asks for its sources by name: it gets this kit's atlas."""

    def __init__(self, inputs, atlas):
        self.inputs, self.atlas = inputs, atlas

    def load_source(self, name):
        return self.atlas if name == "atlas" else self.inputs.load_source(name)


def load(inputs):
    """The shared tools, the garrison kit's people and this kit's atlas, joined."""
    painting, garrison, atlas, people = (inputs.load_source(name) for name in ("painting", "garrison", "atlas", "people"))
    painting["use_common"](inputs.load_source("common"))
    garrison["use_painting"](painting)
    atlas["use_garrison"](garrison)
    # Nothing is left for the atlas to take from the painting itself.
    atlas["use_painting"] = lambda _: None
    people["load"](Joined(inputs, atlas))
    C.update(people["C"])
    F.update(people["F"])
    K.update(people)
    K["PEOPLE"]["stormer"] = ("woad", "bend", "mail", "hose-brown", "skin-2", "hair-1", 0.60)
    K["GEAR"]["stormer"] = gear_stormer
    PIECES["person.stormer"] = stormer
    CLIPS.update(moves())
    return atlas


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    atlas = load(inputs)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    piece, level = arguments["piece"], arguments["level"]
    collection, info = bpy.context.scene.collection, {}
    if piece == "atlas":
        colour, packed = atlas["paint"]()
        images = [C["make_image"]("siege-tower-colour", colour, True), C["make_image"]("siege-tower-packed", packed, False)]
        card = F["Part"](0)
        card.add([v(0, 0, 0), v(1, 0, 0), v(1, 1, 0), v(0, 1, 0)], [v(0, 0, 1)] * 4, [(0, 0), (1, 0), (1, 1), (0, 1)])
        card.objects("siege-tower.atlas", material(images), collection, 1.0, None)
    else:
        images = [bpy.data.images.load(str(inputs[name])) for name in ("colour", "packed")]
        images[0].name, images[1].name = "siege-tower-colour", "siege-tower-packed"
        images[1].colorspace_settings.name = "Non-Color"
        _, _, info = build(piece, collection, level, images)
    animated = piece.startswith("person") and level == 0
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=False, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=False, export_vertex_color="MATERIAL", export_image_format="AUTO",
        export_animations=animated, export_animation_mode="NLA_TRACKS", export_force_sampling=True, export_optimize_animation_size=True, export_optimize_animation_keep_anim_object=True,
        export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    count = sum(len(polygon.vertices) - 2 for obj in collection.objects if obj.type == "MESH" for polygon in obj.data.polygons)
    return {"recipe": RECIPE, "piece": piece, "level": level, "unit": "meter", "axes": "right-handed-y-up", "triangleCount": count, **info}
