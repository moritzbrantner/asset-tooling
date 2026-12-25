"""The Siege garrison kit (docs/siege-garrison.md): the people of a siege, both sides, the engine on a castle's tower,
and what besiegers shelter behind and a garrison mends with, on one atlas (siege_garrison_atlas.py).

Siege looks down on them from 15 m to 150 m. A figure is a tree of rigid limbs that turn at their joints; the clips are
glTF animations of those limbs, which the game bakes into a few poses and draws in dozens. The mesh tools, the strides
and the occlusion are the wasteland kit's (wasteland_kit.py, the input ``figures``): authored in glTF axes, metres, +Y up,
+X ahead, +Z to the right, the origin on the ground in the middle.

``arguments`` are ``piece`` and ``level`` (0 full detail, 1 ``lod1``, for people only). The piece ``atlas`` is a card that
holds the painted pages; every other piece takes them back as the inputs ``colour`` and ``packed``.
"""

import math

import bpy
from mathutils import Vector

RECIPE = "siege-garrison-v1"
MATERIAL = "siege-garrison"

F, C = {}, {}


def v(*p):
    return Vector(p[0] if len(p) == 1 else p)


# -- people -----------------------------------------------------------------------------------------------------------

HIP, KNEE, WAIST, NECK = 0.94, 0.50, 0.98, 1.50
SHOULDER, ELBOW, WRIST = 1.42, 1.13, 0.87
LEG, ARM = 0.105, 0.255  # sideways
LIMBS = ("hips", "thigh.l", "thigh.r", "shin.l", "shin.r", "chest", "arm.l", "arm.r", "hand.l", "hand.r", "head")
# coat, its badge, sleeves, legs, skin, hair, how far down the coat reaches
PEOPLE = {
    "archer": ("madder", "tower", "linen", "hose-brown", "skin-1", "hair-1", 0.66),
    "guard": ("madder", "tower", "mail", "mail", "skin-1", "hair-2", 0.56),
    "gunner": ("leather", None, "madder", "hose-grey", "skin-2", "hair-1", 0.62),
    "crew-1": ("woad", "bend", "linen", "hose-brown", "skin-1", "hair-2", 0.72),
    "crew-2": ("linen", None, "linen", "hose-grey", "skin-2", "hair-1", 0.70),
}


def person(p, who):
    """Somebody standing with hanging arms."""
    coat, badge, sleeve, hose, skin, hair, low = PEOPLE[who]
    few, limb = p.at(10, 6), p.at(7, 4)
    turn = 0.0
    p.arm = ARM
    p.nodes = {"hips": (None, v(0, HIP, 0))}
    p.on("hips", None, (0, HIP, 0))
    # The coat's skirt, belted.
    p.loft([(low, 0, 0, 0.19, 0.235), (0.86, 0, 0, 0.155, 0.20), (1.02, 0, 0, 0.125, 0.172)], few, coat, phase=turn)
    if p.level < 1:
        p.loft([(low + 0.001, 0, 0, 0.09, 0.12), (low, 0, 0, 0.19, 0.235)], few, "black", phase=turn)
    p.loft([(0.955, 0, 0, 0.146, 0.192), (1.01, 0, 0, 0.138, 0.184)], few, "strap", phase=turn)
    for name, side in (("l", -1), ("r", 1)):
        z = side * LEG
        p.on(f"thigh.{name}", "hips", (0, HIP, z))
        p.loft([(KNEE - 0.03, 0.01, z, 0.062, 0.062), (0.72, 0, z, 0.08, 0.078), (HIP, 0, z * 0.95, 0.09, 0.085)][::p.at(1, 2)], limb, hose)
        p.on(f"shin.{name}", f"thigh.{name}", (0, KNEE, z))
        p.loft([(0.26, -0.01, z, 0.055, 0.055), (0.40, -0.01, z, 0.066, 0.064), (KNEE + 0.03, 0, z, 0.06, 0.06)][::p.at(1, 2)], limb, hose)
        if p.level < 1:
            p.loft([(0.0, 0.045, z, 0.135, 0.06), (0.07, 0.045, z, 0.125, 0.058), (0.13, 0.0, z, 0.075, 0.06), (0.28, -0.01, z, 0.066, 0.064)], limb, "boot", first=True)
        else:
            p.box((-0.07, 0, z - 0.06), (0.16, 0.12, z + 0.06), "boot")
            p.loft([(0.08, 0, z, 0.066, 0.064), (0.28, -0.01, z, 0.062, 0.06)], limb, "boot")
    p.on("chest", "hips", (0, WAIST, 0))
    p.loft([(0.97, 0, 0, 0.122, 0.17), (1.12, 0.005, 0, 0.138, 0.19), (1.28, 0.012, 0, 0.152, 0.225), (1.41, 0, 0, 0.128, 0.215), (1.49, -0.005, 0, 0.07, 0.10)][::p.at(1, 2)], few, coat, phase=turn)
    if p.level < 1:
        p.loft([(1.46, 0, 0, 0.055, 0.055), (1.56, 0.01, 0, 0.052, 0.052)], limb, skin)
        if badge:
            p.picture([(0.172, 1.10, 0.10), (0.172, 1.10, -0.10), (0.160, 1.36, -0.10), (0.160, 1.36, 0.10)], badge)
            p.picture([(-0.142, 1.10, -0.10), (-0.142, 1.10, 0.10), (-0.145, 1.36, 0.10), (-0.145, 1.36, -0.10)], badge)
    # Arms.
    glove = "strap" if who in ("guard", "gunner") else skin
    for name, side in (("l", -1), ("r", 1)):
        z = side * ARM
        p.on(f"arm.{name}", "chest", (0, SHOULDER, z))
        p.loft([(ELBOW - 0.02, 0, z, 0.053, 0.053), (1.30, 0, z, 0.068, 0.064), (SHOULDER + 0.04, 0, z * 0.93, 0.062, 0.06)][::p.at(1, 2)], limb, sleeve, last=True)
        if who == "guard":
            # A steel cop on every shoulder, bright from above.
            p.loft([(1.33, 0, z * 1.05, 0.10, 0.08), (1.42, 0, z * 1.04, 0.088, 0.072), (1.48, 0, z * 0.98, 0.04, 0.04)][::p.at(1, 2)], limb, "steel", last=True)
        p.on(f"hand.{name}", f"arm.{name}", (0, ELBOW, z))
        # Besiegers have their sleeves rolled up.
        low_sleeve = skin if who.startswith("crew") else sleeve
        p.loft([(WRIST, 0.01, z, 0.038, 0.038), (ELBOW + 0.03, 0, z, 0.049, 0.049)], limb, low_sleeve)
        p.loft([(0.755, 0.02, z, 0.024, 0.02), (0.80, 0.015, z, 0.048, 0.031), (WRIST + 0.01, 0.01, z, 0.038, 0.033)][p.at(0, 1):], p.at(6, 4), glove, first=True)
    # The head.
    p.on("head", "chest", (0, NECK, 0))
    p.loft([(1.535, 0.015, 0, 0.06, 0.055), (1.575, 0.02, 0, 0.092, 0.077), (1.65, 0.01, 0, 0.104, 0.087), (1.73, 0.0, 0, 0.102, 0.086), (1.785, -0.005, 0, 0.06, 0.055)][::p.at(1, 2)], few, skin, first=p.level < 1, last=True)
    if p.level < 1:
        p.picture([(0.115, 1.56, 0.062), (0.115, 1.56, -0.062), (0.112, 1.70, -0.062), (0.112, 1.70, 0.062)], "face")
        p.box((0.092, 1.60, -0.014), (0.138, 1.655, 0.014), skin)
        p.loft([(1.535, 0.055, 0, 0.07, 0.072), (1.60, 0.03, 0, 0.09, 0.088)], few, hair, first=True)
    GEAR[who](p, few, limb)
    bandage(p, few)
    if who in ("guard", "crew-1", "crew-2"):
        timber_on_the_shoulder(p)
    return {"height": 1.8, "limbs": list(LIMBS), "stride": STRIDE, "shownWhen": SHOWN,
            "clips": {name: {"seconds": round(clip[0], 4), "loops": clip[1]} for name, clip in CLIPS.items()}}


# The nodes a game leaves out unless this is so.
SHOWN = {"hurt.head": "wounded", "hurt.arm": "wounded", "nock": "draw", "timber": "carry"}


def bandage(p, few):
    """What says from above that somebody is hurt: clean linen round the head and the arm."""
    p.on("hurt.head", "head", (0, NECK, 0))
    p.loft([(1.665, 0.0, 0, 0.158, 0.142), (1.76, -0.005, 0, 0.158, 0.142), (1.86, -0.01, 0, 0.12, 0.11)], few, "white", first=True, last=True)
    p.on("hurt.arm", "arm.l", (0, SHOULDER, -ARM))
    p.loft([(1.17, 0, -ARM, 0.082, 0.082), (1.34, 0, -ARM, 0.088, 0.086)], p.at(7, 4), "white", first=True, last=True)


def timber_on_the_shoulder(p):
    p.on("timber", "chest", (0, WAIST, 0))
    p.beam((-1.15, 1.56, 0.20), (1.35, 1.50, 0.20), 0.15, 0.13, "oak")


def bow(p):
    """Upright in the left hand when the arm is raised ahead: along the limb's X while it hangs."""
    p.on("bow", "hand.l", (0.03, 0.80, -ARM))
    z, y = -ARM, 0.775
    n = p.at(4, 2)
    curve = lambda t: (0.92 * t, y + 0.02 + 0.24 * t * t)
    for end in (-1, 1):
        for i in range(n):
            (xa, ya), (xb, yb) = curve(i / n), curve((i + 1) / n)
            thick = 0.034 * (1 - 0.6 * i / n)
            p.beam((end * xa, ya, z), (end * xb, yb, z), thick, thick, "yew", up=(0, 0, 1), caps=i == n - 1)
    x, top = curve(1)
    if p.level < 1:
        p.beam((-x, top, z), (x, top, z), 0.008, 0.008, "white", up=(0, 0, 1), caps=False)
    p.on("nock", "hand.l", (0.03, 0.80, -ARM))
    p.beam((0, y - 0.06, z + 0.02), (0, y + 0.70, z + 0.02), 0.013, 0.013, "ash-wood", up=(0, 0, 1))
    p.box((-0.035, y + 0.58, z + 0.018), (0.035, y + 0.70, z + 0.024), "white", bottom=True)


def gear_archer(p, few, limb):
    # An iron cap with a brim over a red hood.
    p.loft([(1.50, -0.02, 0, 0.12, 0.13), (1.60, -0.03, 0, 0.112, 0.108), (1.70, -0.02, 0, 0.11, 0.10)][::p.at(1, 2)], few, "hood")
    p.loft([(1.695, 0, 0, 0.165, 0.15), (1.71, 0, 0, 0.165, 0.15), (1.74, 0, 0, 0.112, 0.10), (1.82, -0.005, 0, 0.075, 0.068)][::p.at(1, 1)], few, "dark-steel", first=True, last=True)
    # A quiver across the back, full.
    p.on("chest")
    p.lathe((-0.15, 1.02, -0.10), (-0.20, 1.50, 0.13), [(0, 0.055), (0.50, 0.065)], p.at(7, 4), "leather", first=True, last="black")
    if p.level < 1:
        for i, (dy, dz) in enumerate(((0.0, 0.0), (0.02, 0.03), (0.01, -0.03))):
            a = v(-0.20 - 0.012 * i, 1.46, 0.12 + dz)
            p.beam(a, a + v(-0.012, 0.17 + dy, 0.05), 0.045, 0.012, "white" if i else "madder", up=(1, 0, 0))
        p.beam((0.16, 1.10, 0.14), (0.10, 1.46, -0.13), 0.04, 0.012, "strap", up=(1, 0, 0))
    bow(p)


def gear_guard(p, few, limb):
    # A kettle hat: the widest and brightest thing on the wall, over a coif of mail.
    p.loft([(1.49, -0.01, 0, 0.13, 0.14), (1.60, -0.025, 0, 0.115, 0.112), (1.72, -0.01, 0, 0.115, 0.10)][::p.at(1, 2)], few, "mail")
    p.loft([(1.70, 0, 0, 0.225, 0.21), (1.715, 0, 0, 0.225, 0.21), (1.75, 0, 0, 0.125, 0.112), (1.84, -0.005, 0, 0.095, 0.085), (1.875, -0.005, 0, 0.03, 0.03)][::p.at(1, 1)], few, "steel", first=True, last=True)
    p.on("hips")
    # A sword at the left.
    p.beam((0.10, 1.02, -0.215), (-0.30, 0.42, -0.25), 0.022, 0.05, "leather", up=(0, 0, 1))
    if p.level < 1:
        p.beam((0.10, 1.02, -0.215), (0.19, 1.155, -0.21), 0.028, 0.028, "strap", up=(0, 0, 1))
        p.beam((0.03, 1.065, -0.215), (0.17, 0.975, -0.215), 0.03, 0.03, "steel", up=(0, 0, 1))


def gear_gunner(p, few, limb):
    # A leather cap with flaps, and a coil of rope over the shoulder.
    p.loft([(1.56, -0.02, 0, 0.108, 0.105), (1.68, -0.012, 0, 0.116, 0.102), (1.77, -0.008, 0, 0.094, 0.084), (1.815, -0.01, 0, 0.03, 0.03)][::p.at(1, 1)], few, "leather", last=True)
    p.on("chest")
    n = p.at(9, 5)
    ring = [v(0.02 + 0.17 * math.cos(2 * math.pi * i / n) - 0.02, 1.24 + 0.25 * math.sin(2 * math.pi * i / n), 0.05 + 0.20 * math.sin(2 * math.pi * i / n) + 0.02) for i in range(n)]
    for a, b in zip(ring, ring[1:] + ring[:1]):
        p.beam(a, b, 0.05, 0.05, "rope", caps=False)


def gear_crew_1(p, few, limb):
    # A blue hood with its cape, thrown back from the brow.
    p.loft([(1.38, -0.01, 0, 0.175, 0.235), (1.49, -0.02, 0, 0.12, 0.135), (1.60, -0.045, 0, 0.115, 0.108), (1.72, -0.035, 0, 0.112, 0.10), (1.80, -0.055, 0, 0.075, 0.07)][::p.at(1, 2)], few, "blue-hood", last=True)


def gear_crew_2(p, few, limb):
    # A straw hat, for a crew that works in the sun, and a blue sash.
    p.loft([(1.725, 0, 0, 0.255, 0.245), (1.74, 0, 0, 0.255, 0.245), (1.765, 0, 0, 0.125, 0.115), (1.85, 0, 0, 0.095, 0.088)], few, "straw", first=True, last=True)
    p.loft([(1.768, 0, 0, 0.130, 0.120), (1.80, 0, 0, 0.120, 0.111)], few, "woad")
    p.on("chest")
    p.beam((0.165, 1.40, -0.14), (0.15, 1.02, 0.15), 0.09, 0.02, "woad", up=(1, 0, 0))
    p.beam((-0.145, 1.42, -0.14), (-0.135, 1.02, 0.15), 0.09, 0.02, "woad", up=(1, 0, 0))


GEAR = {"archer": gear_archer, "guard": gear_guard, "gunner": gear_gunner, "crew-1": gear_crew_1, "crew-2": gear_crew_2}

# -- movements --------------------------------------------------------------------------------------------------------

STRIDE = {"walk": 1.35, "run": 2.2, "carry": 1.3}  # metres in one loop of the clip


def still(**pose):
    return {name.replace("_", "."): value for name, value in pose.items()}


# Turns in degrees about Z (a hanging limb swings ahead, an upright trunk leans back), Y and X.
STAND = still(arm_l=(4, 0, -6), arm_r=(4, 0, 6), hand_l=(16, 0, 0), hand_r=(16, 0, 0), thigh_l=(3, 0, -3), thigh_r=(-3, 0, 3), shin_l=(-3, 0, 0), shin_r=(-1, 0, 0))
BREATHE = {**STAND, "chest": (-2, 4, 0), "head": (1, 24, 0), "arm.l": (6, 0, -7), "arm.r": (6, 0, 7), "root": (0, -0.008, 0)}
# Side on, the bow arm straight at the mark, the string hand at the jaw, the elbow high behind it.
DRAWN = still(hips=(0, -38, 0), chest=(2, -34, 0), head=(-2, 66, 0), arm_l=(88, 66, 0), hand_l=(2, 0, 0), arm_r=(84, 24, 0), hand_r=(138, 0, 0), thigh_l=(14, 0, -10), shin_l=(-8, 0, 0), thigh_r=(-12, 0, 12), shin_r=(-6, 0, 0), root=(0, -0.03, 0))
NOCKING = {**DRAWN, "arm.l": (52, 58, 0), "hand.l": (18, 0, 0), "arm.r": (34, 30, 0), "hand.r": (78, 0, 0), "head": (-16, 50, 0), "chest": (-4, -24, 0)}
LET_GO = {**DRAWN, "arm.r": (66, -34, 20), "hand.r": (96, 0, 0), "chest": (5, -36, 0)}
# Behind a merlon, down on one knee, the arms over the head.
DUCKED = still(chest=(-50, 0, 0), head=(-12, 0, 0), arm_l=(128, 0, 16), hand_l=(112, 0, 0), arm_r=(128, 0, -16), hand_r=(112, 0, 0), thigh_l=(104, 0, -6), shin_l=(-122, 0, 0), thigh_r=(44, 0, 6), shin_r=(-128, 0, 0), root=(-0.06, -0.46, 0))
COWER = {**DUCKED, "chest": (-56, 5, 0), "head": (-18, 0, 0)}
# A mallet's swing, or whatever is being knocked fast.
RAISED = still(chest=(4, -10, 0), head=(-10, 0, 0), arm_r=(146, 0, 8), hand_r=(50, 0, 0), arm_l=(112, 0, 10), hand_l=(62, 0, 0), thigh_l=(26, 0, -6), shin_l=(-22, 0, 0), thigh_r=(-14, 0, 6), shin_r=(-14, 0, 0), root=(0, -0.05, 0))
STRUCK = still(chest=(-34, 6, 0), head=(14, 0, 0), arm_r=(72, 0, 4), hand_r=(10, 0, 0), arm_l=(66, 0, 10), hand_l=(28, 0, 0), thigh_l=(40, 0, -6), shin_l=(-38, 0, 0), thigh_r=(-12, 0, 6), shin_r=(-24, 0, 0), root=(-0.05, -0.11, 0))
# On a windlass' bar: down with the whole weight, and up again.
BAR_UP = still(chest=(-6, 0, 0), head=(-4, 0, 0), arm_l=(112, 0, 4), hand_l=(18, 0, 0), arm_r=(112, 0, -4), hand_r=(18, 0, 0), thigh_l=(18, 0, -6), shin_l=(-12, 0, 0), thigh_r=(-12, 0, 6), shin_r=(-6, 0, 0), root=(0, -0.02, 0))
BAR_DOWN = still(chest=(-52, 0, 0), head=(20, 0, 0), arm_l=(66, 0, 4), hand_l=(8, 0, 0), arm_r=(66, 0, -4), hand_r=(8, 0, 0), thigh_l=(52, 0, -8), shin_l=(-62, 0, 0), thigh_r=(14, 0, 8), shin_r=(-46, 0, 0), root=(-0.10, -0.20, 0))
# Hands on the ram's beam or its frame.
LEAN = {"chest": (-34, 0, 0), "head": (22, 0, 0), "arm.l": (96, 0, 4), "hand.l": (22, 0, 0), "arm.r": (96, 0, -4), "hand.r": (22, 0, 0)}
BACKSWING = still(chest=(10, 0, 0), head=(-8, 0, 0), arm_l=(38, 0, 8), hand_l=(52, 0, 0), arm_r=(38, 0, -8), hand_r=(52, 0, 0), thigh_l=(38, 0, -5), shin_l=(-46, 0, 0), thigh_r=(-14, 0, 5), shin_r=(-20, 0, 0), root=(-0.18, -0.10, 0))
SWUNG = still(chest=(-28, 0, 0), head=(16, 0, 0), arm_l=(82, 0, 8), hand_l=(10, 0, 0), arm_r=(82, 0, -8), hand_r=(10, 0, 0), thigh_l=(44, 0, -5), shin_l=(-36, 0, 0), thigh_r=(-30, 0, 5), shin_r=(-8, 0, 0), root=(0.18, -0.10, 0))
# On hands and knees, getting up.
STUNNED = still(hips=(-58, 0, 0), chest=(-8, 0, 0), head=(30, 0, 0), arm_l=(74, 0, -6), hand_l=(10, 0, 0), arm_r=(74, 0, 6), hand_r=(10, 0, 0), thigh_l=(62, 0, -6), shin_l=(-90, 0, 0), thigh_r=(48, 0, 6), shin_r=(-86, 0, 0), root=(-0.10, -0.47, 0))
SHAKEN = {**STUNNED, "head": (4, 18, 0), "chest": (-14, 4, 0)}
# Through the air, arms and legs apart.
FLUNG = still(chest=(12, 14, 0), head=(16, 0, 0), arm_l=(120, 0, -58), hand_l=(28, 0, 0), arm_r=(70, 0, 74), hand_r=(24, 0, 0), thigh_l=(58, 0, -18), shin_l=(-52, 0, 0), thigh_r=(-22, 0, 20), shin_r=(-60, 0, 0))
FLAILING = {**FLUNG, "arm.l": (60, 0, -76), "arm.r": (134, 0, 52), "thigh.l": (10, 0, -20), "thigh.r": (44, 0, 16), "chest": (6, -14, 0)}
# On the back, still.
LAID = still(hips=(88, 0, 0), chest=(-2, 0, 6), head=(6, 38, 0), arm_l=(12, 0, -62), hand_l=(18, 0, 0), arm_r=(38, 0, 50), hand_r=(30, 0, 0), thigh_l=(6, 0, -12), shin_l=(-10, 0, 0), thigh_r=(26, 0, 12), shin_r=(-44, 0, 0), root=(-0.25, -0.81, 0))
# Empty hands over the head.
GIVEN_UP = still(chest=(-3, 0, 0), head=(10, 0, 0), arm_l=(168, 0, -22), hand_l=(24, 0, 0), arm_r=(168, 0, 22), hand_r=(24, 0, 0), thigh_l=(2, 0, -4), thigh_r=(-2, 0, 4))
SWAYING = {**GIVEN_UP, "arm.l": (160, 0, -30), "arm.r": (160, 0, 30), "head": (2, 12, 0)}
LADEN = {"chest": (-8, 0, 0), "head": (6, 0, 0), "arm.r": (62, 0, 4), "hand.r": (104, 0, 0), "arm.l": (30, 0, -8), "hand.l": (40, 0, 0)}

CLIPS = {}


def movements():
    """name: seconds, loops, poses at shares of the time. One for everything a person of the simulation does."""
    gait = F["gait"]
    over = lambda frames, pose: [(at, {**known, **pose}) for at, known in frames]
    CLIPS.update({
        "watch": (4.0, True, [(0, STAND), (0.4, BREATHE), (0.6, BREATHE), (1, STAND)]),
        "walk": (1.0, True, gait(27, 46, 5, 24, 0.035)),
        "run": (0.6667, True, gait(42, 78, 16, 44, 0.06, elbow=74, elbow_swing=16)),
        "carry": (0.8, True, over(gait(34, 56, 0, 0, 0.045), LADEN)),
        "draw": (1.0, False, [(0, NOCKING), (0.35, NOCKING), (0.7, DRAWN), (1, DRAWN)]),
        "loose": (0.5, False, [(0, DRAWN), (0.15, LET_GO), (0.6, LET_GO), (1, NOCKING)]),
        "duck": (1.6, True, [(0, DUCKED), (0.5, COWER), (1, DUCKED)]),
        "work": (1.0, True, [(0, RAISED), (0.3, RAISED), (0.5, STRUCK), (0.68, STRUCK), (1, RAISED)]),
        "wind": (1.4, True, [(0, BAR_UP), (0.5, BAR_DOWN), (0.65, BAR_DOWN), (1, BAR_UP)]),
        "push": (1.3, True, over(gait(26, 40, 0, 0, 0.03), LEAN)),
        "heave": (2.2, True, [(0, BACKSWING), (0.25, BACKSWING), (0.6, SWUNG), (0.75, SWUNG), (1, BACKSWING)]),
        "reel": (1.6, True, [(0, STUNNED), (0.5, SHAKEN), (1, STUNNED)]),
        "fall": (0.8, True, [(0, FLUNG), (0.5, FLAILING), (1, FLUNG)]),
        "lie": (1.0, True, [(0, LAID), (1, LAID)]),
        "yield": (2.4, True, [(0, GIVEN_UP), (0.5, SWAYING), (1, GIVEN_UP)]),
    })


# -- engines and timber -----------------------------------------------------------------------------------------------

PIVOT = 1.02  # the height the bolt thrower turns and tips at


def thrower_base(p):
    """The stand of the engine on a tower: a post on a cross of beams, braced."""
    for a, b in (((-0.85, 0.07, 0), (0.85, 0.07, 0)), ((0, 0.075, -0.62), (0, 0.075, 0.62))):
        p.beam(a, b, 0.16, 0.14, "oak")
    p.beam((0, 0.1, 0), (0, PIVOT - 0.10, 0), 0.2, 0.2, "oak", up=(1, 0, 0))
    for x, z in ((0.62, 0), (-0.62, 0), (0, 0.48), (0, -0.48)):
        p.beam((x, 0.12, z), (x * 0.12, PIVOT - 0.34, z * 0.12), 0.09, 0.09, "oak")
    p.lathe((0, PIVOT - 0.14, 0), (0, PIVOT, 0), [(0, 0.15), (0.10, 0.15)], 8, "iron", last=True)
    return {"pivot": [0, PIVOT, 0]}


def thrower_stock(p):
    """What turns on the stand: the trough, the spring frame with its two arms, the bow string and the windlass."""
    y = PIVOT + 0.10
    p.box((-1.05, y - 0.08, -0.10), (0.92, y + 0.07, 0.10), "oak", bottom=True, turn=True)
    for z in (-0.085, 0.085):
        p.box((-0.95, y + 0.07, z - 0.022), (0.95, y + 0.12, z + 0.022), "planks", turn=True)
    # The frame: two uprights to each side with a skein of rope between them.
    for side in (-1, 1):
        for z in (0.15, 0.47):
            p.box((0.50, y - 0.30, side * z - 0.045), (0.66, y + 0.42, side * z + 0.045), "oak", bottom=True)
        p.tube((0.58, y - 0.30, side * 0.31), (0.58, y + 0.42, side * 0.31), 0.085, 9, "rope")
        for h in (y - 0.32, y + 0.42):
            p.lathe((0.58, h, side * 0.31), (0.58, h + 0.05, side * 0.31), [(0, 0.12), (0.05, 0.12)], 9, "iron", first=True, last=True)
        # Drawn arms, back and outwards.
        p.beam((0.58, y + 0.09, side * 0.33), (0.08, y + 0.11, side * 0.86), 0.075, 0.085, "yew")
        p.beam((0.08, y + 0.11, side * 0.86), (-0.62, y + 0.11, side * 0.02), 0.02, 0.02, "rope", caps=False)
    for h in (y - 0.36, y + 0.46):
        p.box((0.48, h - 0.05, -0.54), (0.68, h + 0.05, 0.54), "oak", bottom=True)
    for z in (-0.545, 0.545):
        p.box((0.47, y - 0.40, z - 0.012), (0.69, y + 0.50, z + 0.012), "iron", bottom=True)
    # The windlass.
    p.tube((-0.92, y - 0.02, -0.26), (-0.92, y - 0.02, 0.26), 0.06, 8, "oak", caps="endgrain" if False else "fresh-cut")
    for side in (-1, 1):
        for turn in (0, 90):
            a = math.radians(turn + 20)
            d = v(math.cos(a) * 0.30, math.sin(a) * 0.30, 0)
            m = v(-0.92, y - 0.02, side * 0.24)
            p.beam(m - d, m + d, 0.035, 0.035, "ash-wood", up=(0, 0, 1))
    p.beam((-0.92, y + 0.09, 0), (-0.60, y + 0.12, 0), 0.03, 0.03, "rope")
    return {"pivot": [0, PIVOT, 0], "bolt": [0.15, round(y + 0.13, 3), 0]}


def shaft(p, long, thick, head, vane):
    """A bolt or an arrow, its point ahead of its middle."""
    p.beam((-long / 2, 0, 0), (long / 2, 0, 0), thick, thick, "ash-wood")
    p.lathe((long / 2 - 0.01, 0, 0), (long / 2 + head, 0, 0), [(0, thick * 1.1), (head, 0)], 4, "iron", first=True)
    for wide, high in ((vane, 0.008), (0.008, vane)):
        p.box((-long / 2 + 0.02, -high, -wide), (-long / 2 + long * 0.22, high, wide), "white", bottom=True)


def bolt(p):
    shaft(p, 1.15, 0.045, 0.16, 0.085)


def arrow(p):
    # Larger than life: from the game's camera an arrow is less than a pixel.
    shaft(p, 0.95, 0.03, 0.09, 0.055)


def rock(p):
    """A stone to drop, of radius 1."""
    p.lump((0, 0, 0), (1, 1, 1), 9, 6, "stone", "rock", rough=0.12, sink=-1)


def mantlet(p, pierced):
    """A shield on two legs, its face ahead, 2.3 m wide and 1.9 m high about its middle."""
    half, high = 1.15, 0.95
    n = 7
    for i in range(n):
        z0, z1 = -half + 2 * half * i / n, -half + 2 * half * (i + 1) / n
        top = high - 0.05 * C["rnd"]("mantlet", i)
        if pierced and i in (2, 3):
            # Splintered where a bolt went through.
            p.box((-0.03, -high, z0 + 0.008), (0.03, -0.12 - 0.2 * (i % 2), z1 - 0.008), "planks", top="fresh-cut")
            p.box((-0.03, 0.30 + 0.12 * (i % 2), z0 + 0.008), (0.03, top, z1 - 0.008), "planks", top="fresh-cut", bottom=True)
            p.slab((0.10, 0.02, (z0 + z1) / 2), (0.05, 0.36, 0.09), "fresh-cut", yaw=20, pitch=34)
        else:
            p.box((-0.03, -high, z0 + 0.008), (0.03, top, z1 - 0.008), "planks", top="fresh-cut")
    for y in (-0.55, 0.62):
        p.box((-0.10, y - 0.06, -half + 0.05), (-0.03, y + 0.06, half - 0.05), "oak", bottom=True)
    # A wet hide nailed over the face, uneven below.
    if not pierced:
        hem = (-0.42, -0.62, -0.50, -0.70, -0.46)
        for i in range(4):
            z0, z1 = -1.0 + 0.5 * i, -0.5 + 0.5 * i
            p.poly([(0.045, hem[i + 1], z1), (0.045, hem[i], z0), (0.045, 0.90, z0), (0.045, 0.90, z1)], "hide")
            p.poly([(0.045, 0.90, z1), (0.045, 0.90, z0), (-0.04, 0.975, z0), (-0.04, 0.975, z1)], "hide")
    for z in (-0.72, 0.72):
        p.beam((-0.06, 0.55, z), (-0.92, -high + 0.02, z), 0.075, 0.075, "ash-wood")


def hides(p, steps):
    """Hides hung from the ram's eaves on all four sides, ``steps`` times 0.4 m down; the ram's house looks ahead."""
    top, low = 2.6, 2.6 - 0.4 * steps
    long, aside, end = 2.8, 1.5, max(2.6 - 1.0, low)
    n = 8
    for side in (-1, 1):
        z = side * aside
        for i in range(n):
            x0, x1 = -long + 2 * long * i / n, -long + 2 * long * (i + 1) / n
            hem = [low + 0.09 * C["rnd"]("hem", side, i + k) - 0.02 for k in (0, 1)]
            out = [side * 0.05 * C["rnd"]("out", side, i + k) for k in (0, 1)]
            quad = [(x0, hem[0], z + out[0]), (x1, hem[1], z + out[1]), (x1, top, z), (x0, top, z)]
            quad = quad if side > 0 else quad[::-1]
            p.poly(quad, "hide")
            p.poly(quad[::-1], "hide")
        p.beam((-long, top, z), (long, top, z), 0.07, 0.07, "ash-wood")
    for x in (-long, long):
        for i in range(4):
            z0, z1 = -aside + aside / 2 * i, -aside + aside / 2 * (i + 1)
            hem = [end + 0.10 * C["rnd"]("end", x > 0, i + k) for k in (0, 1)]
            quad = [(x, hem[1], z1), (x, hem[0], z0), (x, top, z0), (x, top, z1)]
            p.poly(quad, "hide")
            p.poly(quad[::-1], "hide")
        p.beam((x, top, -aside), (x, top, aside), 0.07, 0.07, "ash-wood")


def barricade(p):
    """Timbers across a gap, 3.2 m wide and 2 m high about the middle of its foot: a game stretches it to its height."""
    for i, z in enumerate((-1.45, -0.75, 0.0, 0.75, 1.45)):
        lean = 0.10 * (C["rnd"]("post", i) - 0.5)
        p.beam((0.02, 0, z), (0.02 + lean, 1.86 + 0.14 * C["rnd"]("top", i), z + 2 * lean), 0.17, 0.15, "oak", up=(1, 0, 0))
    for i, (y, tilt) in enumerate(((0.32, 0.05), (0.86, -0.07), (1.38, 0.09))):
        p.slab((0.15, y, 0.04 * (i - 1)), (0.09, 0.26, 3.15), "planks", roll=math.degrees(tilt), turn=True)
    p.beam((0.21, 0.12, -1.35), (0.21, 1.72, 1.30), 0.14, 0.08, "ash-wood", up=(1, 0, 0))
    for z in (-1.1, 1.1):
        p.beam((-0.10, 1.45, z), (-1.05, 0.03, z), 0.12, 0.12, "oak")
    for i, (x, z) in enumerate(((0.34, -0.8), (0.40, 0.3), (0.32, 1.05), (-0.35, -0.2))):
        size = 0.17 + 0.08 * C["rnd"]("heap", i)
        p.lump((x, size * 0.6, z), (size, size * 0.8, size), 6, 4, "stone", f"heap{i}")


def prop(p):
    """A timber wedged against the back of a door, whose face is ahead at x = 0: its foot 2 m behind."""
    p.beam((-2.05, 0.08, 0), (-0.03, 1.62, 0), 0.2, 0.2, "oak")
    p.box((-0.07, 1.36, -0.34), (-0.01, 1.84, 0.34), "planks", bottom=True)
    p.beam((-2.18, 0.04, -0.34), (-2.18, 0.04, 0.34), 0.14, 0.16, "ash-wood")
    for z in (-0.24, 0.24):
        p.beam((-2.24, 0.0, z), (-2.24, 0.30, z), 0.07, 0.07, "ash-wood", up=(1, 0, 0))


def timber(p):
    p.beam((-1.25, 0.08, 0), (1.25, 0.08, 0), 0.15, 0.15, "oak")


def wreck(p):
    """The engine after its fall, on the ground in the box it falls as."""
    p.moved(-0.1, -0.52, 0.1, yaw=14, roll=26)
    thrower_stock(p)
    p.still()
    p.beam((-0.7, -0.5, -0.5), (0.8, -0.42, 0.3), 0.16, 0.14, "oak")
    p.beam((0.1, -0.52, -0.7), (-0.4, 0.2, 0.5), 0.1, 0.1, "oak")


PIECES = {
    **{f"person.{who}": (lambda p, who=who: person(p, who)) for who in PEOPLE},
    "thrower.base": thrower_base, "thrower.stock": thrower_stock, "thrower.wreck": wreck,
    "bolt": bolt, "arrow": arrow, "rock": rock,
    "mantlet.whole": lambda p: mantlet(p, False), "mantlet.pierced": lambda p: mantlet(p, True),
    **{f"hides.{steps}": (lambda p, steps=steps: hides(p, steps)) for steps in (1, 2, 3, 4)},
    "barricade": barricade, "prop": prop, "timber": timber,
}
# How far occlusion looks and where the ground is, by what stands on it.
STANDS = {"person": (0.8, 0.0), "thrower": (0.8, 0.0), "mantlet": (0.9, -0.95), "hides": (1.6, 0.0), "barricade": (0.9, 0.0), "prop": (0.8, 0.0)}


def build(piece, collection, level, images):
    """One piece; returns its root, its nodes and what the descriptor says of it."""
    part = F["Part"](level)
    info = PIECES[piece](part) or {}
    reach, ground = STANDS.get(piece.split(".")[0], (0.6, None)) if piece != "thrower.wreck" else (0.8, -0.6)
    root, made = part.objects(f"siege-garrison.{piece}", material(images), collection, reach, ground)
    if piece.startswith("person") and level == 0:
        F["animate"](part, {name: made[name] for name in LIMBS}, CLIPS)
    return root, made, info


def material(images):
    made = F["material"](images)
    made.name = MATERIAL
    # Hides, feathers and the insides of coats are single sheets with a back of their own.
    return made


def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) != {"schemaVersion", "piece", "level"}:
        raise ValueError("siege-garrison arguments must be {schemaVersion: 1, piece, level}")
    piece, level = arguments["piece"], arguments["level"]
    if piece != "atlas" and piece not in PIECES:
        raise ValueError(f"siege-garrison piece must be atlas or one of {', '.join(PIECES)}")
    if level not in ((0, 1) if piece.startswith("person") else (0,)):
        raise ValueError(f"siege-garrison piece {piece} has no level {level}")
    wanted = {"common", "atlas", "figures", "painting"} | (set() if piece == "atlas" else {"colour", "packed"})
    if set(inputs) != wanted:
        raise ValueError(f"siege-garrison piece {piece} takes the inputs {', '.join(sorted(wanted))}")


def load(inputs):
    """The shared tools and this kit's atlas, joined."""
    common, painting, atlas, figures = (inputs.load_source(name) for name in ("common", "painting", "atlas", "figures"))
    painting["use_common"](common)
    atlas["use_painting"](painting)
    figures["use_common"](common)
    figures["use_atlas"](atlas)
    C.update({name: common[name] for name in common["NAMES"]})
    F.update(figures)
    movements()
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
        images = [C["make_image"]("siege-garrison-colour", colour, True), C["make_image"]("siege-garrison-packed", packed, False)]
        card = F["Part"](0)
        card.add([v(0, 0, 0), v(1, 0, 0), v(1, 1, 0), v(0, 1, 0)], [v(0, 0, 1)] * 4, [(0, 0), (1, 0), (1, 1), (0, 1)])
        card.objects("siege-garrison.atlas", material(images), collection, 1.0, None)
    else:
        images = [bpy.data.images.load(str(inputs[name])) for name in ("colour", "packed")]
        images[0].name, images[1].name = "siege-garrison-colour", "siege-garrison-packed"
        images[1].colorspace_settings.name = "Non-Color"
        _, _, info = build(piece, collection, level, images)
    moves = piece.startswith("person") and level == 0
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=False, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=False, export_vertex_color="MATERIAL", export_image_format="AUTO",
        export_animations=moves, export_animation_mode="NLA_TRACKS", export_force_sampling=True, export_optimize_animation_size=True, export_optimize_animation_keep_anim_object=True,
        export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    count = sum(len(polygon.vertices) - 2 for obj in collection.objects if obj.type == "MESH" for polygon in obj.data.polygons)
    return {"recipe": RECIPE, "piece": piece, "level": level, "unit": "meter", "axes": "right-handed-y-up", "triangleCount": count, **info}
