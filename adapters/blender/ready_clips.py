"""Original draw, sheathe, combat idle and guard clips per weapon family, authored on the Ranger rig in Blender (#717: the
game draws and sheathes as an explicit mode, so every weapon family moves its item between a stow socket and the hand,
idles alive in the fight and holds a guard).

The declared input ``target`` is the composed Ranger GLB with its embedded clips. The recipe authors in-place clips,
every name in ``arguments["clips"]`` in one run (#425), from explicit hand frames solved with two-bone arm IK on top of
the ``Idle_Loop`` pose: its first pose for the draws and sheathes, the whole loop resampled to the clip for the combat
idles and guards. No source motion is copied beyond those base poses. Every clip keeps only the ``spine_01`` subtree, so
the game plays it over any lower body (#422).

- A family holds its item in one hand socket (``FAMILIES[...]["socket"]``: ``hand_r.weapon``, ``hand_r.staff`` or, for
  the bow, ``hand_l.bow``) and stows it on one socket (``stow``: ``hip_l.stowed``, ``hip_r.stowed``, ``back.stowed`` or
  ``back.bow.stowed``). A key names a hand's frame either explicitly (the grip ``g``, the item's +Y ``b`` and a hint
  for its +X ``x`` or +Z ``z``) or as the stow socket's frame (``stow``), moved ``pull`` metres along the way the item
  leaves it (``-Y`` out of a hip scabbard, ``+Z`` off the back). Between keys the grip follows a Hermite curve and the
  rotation turns at an eased rate; a hand whose key is ``None`` falls back to the idle's arm.
- A draw reaches the stow socket open-handed, closes on the item there and pulls it out into the family's ready pose; a
  sheathe is the reverse and lets go at the socket. ``swapSeconds`` is that frame: the hand socket's frame is the stow
  socket's (``swapGapMeters`` records how far apart their origins still are), so the game moves the item between the
  sockets there without a jump. Long items join the second hand on the shaft (``hand_l.staff``) once they are in front.
- The combat idles (``*_Idle_Loop``, 3 s) and guards (``*_Guard_Loop``, 2 s) hold the family's ready or guard pose over
  the breathing ``Idle_Loop``, with a sway, a bob and a slow turn of the weapon that close on themselves. A guard is
  tighter and higher than its idle. The draw ends in the family's idle pose and the sheathe starts there.

No randomness.
"""
import json
import math
import struct

import bpy
from mathutils import Matrix, Quaternion, Vector

FPS = 30
UPPER_ROOT = "spine_01"
STAND = "Idle_Loop"
ARMS = {"l": ("upperarm_l", "lowerarm_l", "hand_l"), "r": ("upperarm_r", "lowerarm_r", "hand_r")}
LEGS = {"l": ("thigh_l", "calf_l", "foot_l", "ball_l"), "r": ("thigh_r", "calf_r", "foot_r", "ball_r")}
SPINE = (("spine_01", .3), ("spine_02", .35), ("spine_03", .35))
X, Y, UP = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
C4 = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
DEG = 180 / math.pi
# #988: the arms' joint limits (``arguments["limits"]``, as the strike recipe's #918), which the two-handed families'
# (``LIMITED_FAMILIES``) back draws and sheathes solve their arms inside, the right arm also out of the trunk (``TRUNK``, as
# strike_clips.py's), with the strikes' arm block. The build only clamped their arms afterwards, which swung the right elbow
# into the chest (up to 11 cm) and moved the hand off the stow socket at the swap (up to 23 cm).
LIMITED = ("upperarm_l", "lowerarm_l", "hand_l", "upperarm_r", "lowerarm_r", "hand_r")
LIMITED_FAMILIES = ("staff", "spear", "two-hand")
TRUNK = {"sides": "r", "capsules": (("pelvis", "spine_03", .141), ("spine_03", "neck_01", .131)), "margin": .01, "weight": 10.0}
POLE = {"r": Vector((-.8, .35, -.5)), "l": Vector((.8, .35, -.5))}
# Over the shoulder (the back draws): the elbow rises out to the side.
OVER = {"r": Vector((-.6, .2, .9)), "l": Vector((.6, .2, .9))}
FINGERS = ("index", "middle", "ring", "pinky", "thumb")
SOCKETS = ("weapon", "offhand", "shield", "staff", "staffLeft", "bow", "hipL", "hipR", "back", "backBow")
SOCKET_IDS = {"weapon": "hand_r.weapon", "offhand": "hand_l.weapon", "shield": "hand_l.shield", "staff": "hand_r.staff",
              "staffLeft": "hand_l.staff", "bow": "hand_l.bow", "hipL": "hip_l.stowed", "hipR": "hip_r.stowed",
              "back": "back.stowed", "backBow": "back.bow.stowed"}
# The hand shapes (as the strike clips): degrees per finger joint toward the palm, and a spread per finger.
SHAPES = {
    "open": {"curl": {"index": (4, 6, 4), "middle": (5, 6, 4), "ring": (6, 8, 5), "pinky": (7, 9, 5), "thumb": (2, 4, 4)},
             "spread": {"pinky": 8, "index": -4}},
    "grip": {"curl": {"index": (50, 70, 45), "middle": (52, 72, 46), "ring": (54, 72, 46), "pinky": (56, 74, 48), "thumb": (25, 35, 30)},
             "spread": {}},
    "fist": {"curl": {"index": (80, 95, 60), "middle": (82, 95, 60), "ring": (84, 95, 60), "pinky": (86, 95, 60), "thumb": (30, 40, 35)},
             "spread": {}},
}
PALM = Vector((0, .05, .02))

# Blender armature axes: +X is the figure's left, -Y in front of it, +Z up; metres (the pelvis stands at about z 0.91,
# the shoulders at 1.43). A positive yaw turns the chest to the figure's left; a positive pitch bends it forward; a
# positive roll leans it to its left; a positive neck tips the head down.
#
# A hand key: ``s`` the hand socket (or ``palm_l``/``palm_r`` for an empty fist, ``shaft`` for the second hand on a
# long item), then ``g`` with ``b`` and ``x`` or ``z``, or ``stow`` (a socket name) with ``pull``; ``pole`` bends the
# elbow (``OVER`` above the shoulder); ``shape`` the hand (``grip`` by default, ``fist`` for a palm, ``open`` while it
# reaches).
SHIELD_GUARD = {"s": "shield", "g": (.1, -.36, 1.22), "b": (.05, 0, 1), "z": (-.15, -1, .05)}
FIST_L = {"s": "palm_l", "g": (.22, -.26, 1.14), "b": (-.3, -.6, .6), "x": (0, 0, -1), "shape": "fist"}
FIST_R = {"s": "palm_r", "g": (-.22, -.26, 1.14), "b": (.3, -.6, .6), "x": (0, 0, -1), "shape": "fist"}
DAGGER_R = {"s": "weapon", "g": (-.2, -.34, 1.06), "b": (.12, -.85, .5), "x": (0, 0, -1)}
DAGGER_L = {"s": "offhand", "g": (.17, -.32, 1.2), "b": (-.12, -.8, .6), "x": (0, 0, -1)}


# #738: each family's footing under its guard (as strike_clips.py's ``STANCES``, which its strikes start and end on):
# the pelvis turned (``hy``) and moved (``px``, ``py``, ``pz``), each foot's ball moved from where it stands in the idle
# (``lx``/``ly``/``lz``, ``rx``...), turned about the ball (``lw``/``rw``) and its heel lifted (``lh``/``rh``, degrees).
# The left foot leads. The hands move with the pelvis and the chest takes back its turn.
STANCES = {
    "spear": {"ly": -.14, "ry": .1, "rx": -.03, "rw": -24, "hy": -14, "py": .05, "pz": -.06},
    "two-hand": {"lx": .09, "rx": -.09, "ly": -.06, "ry": .06, "lw": 12, "rw": -18, "pz": -.09},
    "dagger": {"ry": -.05, "lh": 10, "rh": 16, "rw": 10, "pz": -.03},
    "staff": {"lx": .06, "rx": -.06, "ly": -.04, "ry": .04, "lw": 6, "rw": -6, "pz": -.04},
    "mace": {"ly": -.08, "ry": .06, "rw": -18, "hy": -8, "py": .02, "pz": -.04},
    "unarmed": {"ly": -.1, "ry": .07, "rw": -18, "rh": 14, "hy": -10, "pz": -.04},
    "bow": {"lx": .05, "rx": -.07, "ly": -.05, "ry": .06, "lw": 16, "rw": -20, "pz": -.03},
}


def fist(side, g, b, x=(0, 0, -1)):
    """An empty fist at ``g``, the forearm along ``b``, the elbow tucked down."""
    return {"s": f"palm_{side}", "g": g, "b": b, "x": x, "shape": "fist", "pole": (.3 if side == "l" else -.3, .1, -1)}


# The families: the hand socket that holds the item, the stow socket, the item, the hand that draws it, which way it
# leaves the stow socket and how far, the second hand on a long item (metres up the shaft from the first, as the strike
# clips' ``range``), and the poses: ``idle`` (where the draw ends) and ``guard``, each a right key ``r``, a left key
# ``l`` and the chest.
FAMILIES = {
    "sword": {"item": "equipment.sword.arming", "socket": "weapon", "stow": "hipL", "hand": "r", "pull": ("-y", .62),
              "idle": {"r": {"s": "weapon", "g": (-.18, -.3, 1.08), "b": (.18, -.6, .78), "x": (-.1, -.7, -.3)},
                       "l": SHIELD_GUARD, "pitch": 6}},
    "mace": {"item": "equipment.mace.flanged", "socket": "weapon", "stow": "hipR", "hand": "r", "pull": ("-y", .36),
             "idle": {"r": {"s": "weapon", "g": (-.22, -.26, 1.06), "b": (-.02, -.35, .94), "x": (-.3, -.7, -.2)},
                      "l": FIST_L, "pitch": 5},
             "guard": {"r": {"s": "weapon", "g": (-.15, -.36, 1.24), "b": (.42, -.2, .88), "x": (0, -1, 0)},
                       "l": fist("l", (.15, -.38, 1.3), (-.25, -.5, .8)), "pitch": 9, "yaw": -6, "neck": 4}},
    "dagger": {"item": "equipment.dagger.blackened", "socket": "weapon", "stow": "hipR", "hand": "r", "pull": ("-y", .26),
               "idle": {"r": DAGGER_R, "l": DAGGER_L, "pitch": 10},
               "guard": {"r": {"s": "weapon", "g": (-.13, -.4, 1.18), "b": (.15, -.9, .4), "x": (0, 0, -1)},
                         "l": {"s": "offhand", "g": (.1, -.3, 1.3), "b": (-.45, -.55, .7), "x": (0, -.4, -1)},
                         "pitch": 14, "yaw": -10, "neck": 6}},
    "staff": {"item": "equipment.staff.quarter", "socket": "staff", "stow": "back", "hand": "r", "pull": ("+z", .32),
              "shaft": (.15, .7),
              "idle": {"r": {"s": "staff", "g": (-.2, -.2, 1.0), "b": (.45, -.25, .86), "z": (-.4, -.6, .3)}, "l": "shaft", "pitch": 4},
              "guard": {"r": {"s": "staff", "g": (-.2, -.26, 1.06), "b": (.5, -.62, .6), "z": (-.4, -.6, .3)}, "l": "shaft",
                        "pitch": 10, "yaw": 8, "neck": 4}},
    "spear": {"item": "equipment.spear.leaf", "socket": "staff", "stow": "back", "hand": "r", "pull": ("+z", .32),
              "shaft": (.2, .6),
              "idle": {"r": {"s": "staff", "g": (-.18, -.14, 1.02), "b": (.12, -.6, .79), "z": (-.4, -.6, .3)}, "l": "shaft", "pitch": 4},
              "guard": {"r": {"s": "staff", "g": (-.15, .04, 1.1), "b": (.18, -.95, .22), "z": (-.4, -.6, .3)}, "l": "shaft",
                        "pitch": 10, "yaw": -12, "neck": 4}},
    # The maul's left hand stays on its ``grip.offhand``, 0.22 m down the haft (as the #711 maul strikes).
    "two-hand": {"item": "equipment.warhammer.maul", "socket": "weapon", "stow": "back", "hand": "r", "pull": ("+z", .32),
                 "shaft": (-.22, -.22),
                 "idle": {"r": {"s": "weapon", "g": (-.16, -.24, 1.18), "b": (-.06, .68, .73), "x": (0, -1, 0)}, "l": "shaft",
                          "pitch": 3},
                 "guard": {"r": {"s": "weapon", "g": (-.16, -.38, 1.02), "b": (.22, -.72, -.66), "x": (-.2, -.3, .9)}, "l": "shaft",
                          "pitch": 16, "yaw": -8, "neck": 6}},
    "bow": {"item": "equipment.bow.long", "socket": "bow", "stow": "backBow", "hand": "l", "pull": ("+z", .14),
            "idle": {"l": {"s": "bow", "g": (.24, -.2, 1.0), "b": (.12, -.35, .93), "z": (-.3, -.95, 0)}, "r": None, "pitch": 3},
            # #738: the melee guard (as the bow strikes): the bow upright before the left side of the chest like a short
            # staff, its lower limb tipped forward clear of the legs, the right fist up at the chin.
            "guard": {"l": {"s": "bow", "g": (.2, -.4, 1.22), "b": (.12, .08, .99), "z": (-.3, .8, 0)}, "r": fist("r", (-.12, -.3, 1.4), (.3, -.6, .6)),
                      "pitch": 8, "yaw": 4, "neck": 4}},
    "unarmed": {"item": None, "socket": None, "stow": None, "hand": None,
                "idle": {"r": fist("r", (-.17, -.3, 1.24), (.25, -.45, .86)), "l": fist("l", (.16, -.34, 1.3), (-.25, -.45, .86)),
                         "pitch": 6, "yaw": -6},
                "guard": {"r": fist("r", (-.11, -.3, 1.42), (.3, -.25, .92)), "l": fist("l", (.11, -.34, 1.46), (-.3, -.25, .92)),
                          "pitch": 10, "yaw": -4, "neck": 8}},
}
# The draws (about 0.7 s) and sheathes (about 0.8 s): (fraction, key) pairs over the drawing hand ``h``, the other
# hand ``o`` and the chest. ``"stow"`` is the stow socket's frame, ``("pull", d)`` that frame moved d of the family's
# pull out of it, ``"idle"`` the family's idle key; ``None`` lets the hand hang. ``swap`` is the key the item changes
# socket at; an ``over`` key passes the hand above the shoulder (``g``, ``b`` and ``z`` given per family below).
HIP_DRAW = [
    (0.0, {"h": None, "o": None}),
    (.3, {"h": ("stow", 0, "open"), "o": None, "yaw": 10, "pitch": 8}),
    (.38, {"h": ("stow", 0, "grip"), "swap": True}),
    (.58, {"h": ("pull", 1.0)}),
    (.84, {"h": "idle", "o": "idle"}),
    (1.0, {"h": "idle", "o": "idle"}),
]
HIP_SHEATHE = [
    (0.0, {"h": "idle", "o": "idle"}),
    (.32, {"h": ("pull", 1.0), "o": None, "yaw": 8, "pitch": 10}),
    (.56, {"h": ("stow", 0, "grip"), "yaw": 10, "pitch": 8, "swap": True}),
    (.64, {"h": ("stow", 0, "open")}),
    (1.0, {"h": None, "o": None}),
]
BACK_DRAW = [
    (0.0, {"h": None, "o": None}),
    (.32, {"h": ("stow", 0, "open"), "o": None, "yaw": 6, "pitch": -4, "neck": -2}),
    (.4, {"h": ("stow", 0, "grip"), "swap": True}),
    (.52, {"h": ("pull", 1.0)}),
    (.68, {"h": "over"}),
    (.86, {"h": "idle", "o": "idle"}),
    (1.0, {"h": "idle", "o": "idle"}),
]
BACK_SHEATHE = [
    (0.0, {"h": "idle", "o": "idle"}),
    (.26, {"h": "over", "o": None}),
    (.44, {"h": ("pull", 1.0), "yaw": 6, "pitch": -4, "neck": -2}),
    (.6, {"h": ("stow", 0, "grip"), "yaw": 6, "pitch": -4, "neck": -2, "swap": True}),
    (.68, {"h": ("stow", 0, "open")}),
    (1.0, {"h": None, "o": None}),
]
# The hand above its shoulder on the way to or from the back, the item's foot or blade still behind it.
OVER_KEY = {
    "staff": {"g": (-.3, -.06, 1.6), "b": (.55, -.35, .76), "z": (-.6, -.4, .3)},
    "spear": {"g": (-.3, -.06, 1.6), "b": (.2, -.75, .6), "z": (-.6, -.4, .3)},
    "two-hand": {"g": (-.3, -.04, 1.58), "b": (-.05, -.3, .95), "x": (-.2, -.9, .2)},
    "bow": {"g": (.22, -.1, 1.6), "b": (.3, -.35, .88), "z": (-.3, -.95, 0)},
}
ONE_SHOTS = {
    "Sword_Draw": ("sword", HIP_DRAW, .7), "Sword_Sheathe": ("sword", HIP_SHEATHE, .8),
    "Mace_Draw": ("mace", HIP_DRAW, .7), "Mace_Sheathe": ("mace", HIP_SHEATHE, .8),
    "Dagger_Draw": ("dagger", HIP_DRAW, .6), "Dagger_Sheathe": ("dagger", HIP_SHEATHE, .7),
    "Staff_Draw": ("staff", BACK_DRAW, .8), "Staff_Sheathe": ("staff", BACK_SHEATHE, .8),
    "Spear_Draw": ("spear", BACK_DRAW, .8), "Spear_Sheathe": ("spear", BACK_SHEATHE, .8),
    "TwoHand_Draw": ("two-hand", BACK_DRAW, .8), "TwoHand_Sheathe": ("two-hand", BACK_SHEATHE, .8),
    "Bow_Draw_Weapon": ("bow", BACK_DRAW, .7), "Bow_Stow": ("bow", BACK_SHEATHE, .7),
}
# The loops: the family, the pose, the length, and the motion that closes on itself: the chest's ``sway`` (yaw,
# degrees, once a loop) and ``breathe`` (pitch, twice), the hands' ``bob`` (metres up, twice, the off hand half a beat
# late) and ``turn`` (the item's tip circling, degrees, once).
LOOPS = {
    "Mace_Idle_Loop": ("mace", "idle", 3.0, {"sway": 4, "breathe": 1.5, "bob": .018, "turn": 6}),
    "Staff_Idle_Loop": ("staff", "idle", 3.0, {"sway": 4, "breathe": 1.5, "bob": .016, "turn": 4}),
    "Spear_Idle_Loop": ("spear", "idle", 3.0, {"sway": 4, "breathe": 1.5, "bob": .016, "turn": 3}),
    "TwoHand_Idle_Loop": ("two-hand", "idle", 3.0, {"sway": 4, "breathe": 1.5, "bob": .016, "turn": 4}),
    "Unarmed_Idle_Loop": ("unarmed", "idle", 3.0, {"sway": 5, "breathe": 2, "bob": .022, "turn": 0}),
    # #736: the bow's combat idle, the pose its draw ends in and its stow starts from.
    "Bow_Idle_Loop": ("bow", "idle", 3.0, {"sway": 4, "breathe": 1.5, "bob": .016, "turn": 3}),
    "Mace_Guard_Loop": ("mace", "guard", 2.0, {"sway": 2, "breathe": 1, "bob": .01, "turn": 3}),
    "Dagger_Guard_Loop": ("dagger", "guard", 2.0, {"sway": 3, "breathe": 1, "bob": .012, "turn": 5}),
    "Staff_Guard_Loop": ("staff", "guard", 2.0, {"sway": 2, "breathe": 1, "bob": .01, "turn": 2}),
    "Spear_Guard_Loop": ("spear", "guard", 2.0, {"sway": 2, "breathe": 1, "bob": .01, "turn": 2}),
    "TwoHand_Guard_Loop": ("two-hand", "guard", 2.0, {"sway": 2, "breathe": 1, "bob": .01, "turn": 2}),
    "Unarmed_Guard_Loop": ("unarmed", "guard", 2.0, {"sway": 3, "breathe": 1, "bob": .012, "turn": 0}),
    "Bow_Guard_Loop": ("bow", "guard", 2.0, {"sway": 3, "breathe": 1, "bob": .01, "turn": 2}),
}
CLIPS = (
    "Sword_Draw", "Sword_Sheathe", "Mace_Draw", "Mace_Sheathe", "Dagger_Draw", "Dagger_Sheathe", "Staff_Draw", "Staff_Sheathe",
    "Spear_Draw", "Spear_Sheathe", "TwoHand_Draw", "TwoHand_Sheathe", "Bow_Draw_Weapon", "Bow_Stow",
    "Mace_Idle_Loop", "Staff_Idle_Loop", "Spear_Idle_Loop", "TwoHand_Idle_Loop", "Unarmed_Idle_Loop", "Bow_Idle_Loop",
    "Mace_Guard_Loop", "Dagger_Guard_Loop", "Staff_Guard_Loop", "Spear_Guard_Loop", "TwoHand_Guard_Loop", "Unarmed_Guard_Loop", "Bow_Guard_Loop",
)


def validate(p, inputs):
    if type(p) is not dict or set(p) != {"schemaVersion", "clips", "sockets", "limits"}:
        raise ValueError("ready clips require exactly schemaVersion, clips, sockets and limits")
    limits = p["limits"]
    if (type(limits) is not dict or set(limits) != {"joints"} or set(limits["joints"]) != set(LIMITED)
            or any(set(j) != {"x", "y", "z"} or any(len(j[a]) != 2 for a in "xyz") for j in limits["joints"].values())):
        raise ValueError(f"ready clips need the joint limits of {LIMITED} (x, y, z ranges)")
    clips = p["clips"]
    if p["schemaVersion"] != 1 or type(clips) is not list or not clips or len(set(clips)) != len(clips) or any(c not in CLIPS for c in clips):
        raise ValueError(f"ready clips must be distinct names from {CLIPS}")
    sockets = p["sockets"]
    if type(sockets) is not dict or set(sockets) != set(SOCKETS):
        raise ValueError(f"ready clips need the sockets {SOCKETS}")
    for name, socket in sockets.items():
        if set(socket) != {"joint", "translation", "rotation"} or len(socket["translation"]) != 3 or len(socket["rotation"]) != 4:
            raise ValueError(f"socket {name} needs joint, translation and rotation")
    if set(inputs) != {"target"}:
        raise ValueError("ready clips take exactly the declared input target")


def gltf_rest_worlds(path):
    """World matrices (glTF axes) of every named node of the declared target, at rest."""
    data = open(path, "rb").read()
    doc = json.loads(data[20:20 + struct.unpack_from("<I", data, 12)[0]] if data[:4] == b"glTF" else data)
    nodes, worlds = doc["nodes"], {}

    def local(node):
        if "matrix" in node:
            m = node["matrix"]
            return Matrix([m[0:4], m[4:8], m[8:12], m[12:16]]).transposed()
        r = node.get("rotation", [0, 0, 0, 1])
        return Matrix.LocRotScale(Vector(node.get("translation", [0, 0, 0])), Quaternion((r[3], r[0], r[1], r[2])),
                                  Vector(node.get("scale", [1, 1, 1])))

    def walk(index, parent):
        world = parent @ local(nodes[index])
        if "name" in nodes[index]:
            worlds[nodes[index]["name"]] = world
        for child in nodes[index].get("children", []):
            walk(child, world)

    for root in doc["scenes"][doc.get("scene", 0)]["nodes"]:
        walk(root, Matrix.Identity(4))
    return worlds


def action_curves(action):
    curves = list(getattr(action, "fcurves", None) or [])
    for layer in getattr(action, "layers", []):
        for strip in layer.strips:
            for bag in strip.channelbags:
                curves.extend(bag.fcurves)
    return curves


def smooth(u):
    u = min(1.0, max(0.0, u))
    return u * u * (3 - 2 * u)


def v(t):
    return Vector(t)


def frame_of(position, y_axis, z_hint):
    """A frame at ``position`` whose +Y is ``y_axis`` and +Z as close to ``z_hint`` as it can be."""
    yy = y_axis.normalized()
    zz = z_hint - yy * z_hint.dot(yy)
    if zz.length < 1e-4:
        zz = (Vector((1, 0, 0)) if abs(yy.x) < .9 else Vector((0, 0, 1))).cross(yy)
    zz.normalize()
    m = Matrix((yy.cross(zz), yy, zz)).transposed().to_4x4()
    m.translation = position
    return m


def item_frame(position, y_axis, x_hint):
    """A frame at ``position`` whose +Y is ``y_axis`` and +X as close to ``x_hint`` as it can be."""
    yy = y_axis.normalized()
    xx = x_hint - yy * x_hint.dot(yy)
    if xx.length < 1e-4:
        xx = (Vector((0, 0, 1)) if abs(yy.z) < .9 else Vector((1, 0, 0))).cross(yy)
    xx.normalize()
    m = Matrix((xx, yy, xx.cross(yy))).transposed().to_4x4()
    m.translation = position
    return m


class Rig:
    def __init__(self, rig, sockets, rest_gltf, limits=None):
        self.rig = rig
        self.bones = rig.pose.bones
        self.rest = {b.name: b.matrix_local.copy() for b in rig.data.bones}
        self.rest_gltf = rest_gltf
        # #988: whether ``place_grip`` solves inside the joint limits (``arm_solve``), and the trunk it keeps clear of.
        self.solving, self.trunk = False, None
        limit_rig(self, rest_gltf, limits)
        # The socket frame in its joint's bone frame: the frame in armature space is the bone matrix times this.
        self.socket = {}
        for name, s in sockets.items():
            joint, r = s["joint"], s["rotation"]
            local = Matrix.LocRotScale(Vector(s["translation"]), Quaternion((r[3], r[0], r[1], r[2])), Vector((1, 1, 1)))
            self.socket[name] = (joint, self.rest[joint].inverted() @ C4 @ rest_gltf[joint] @ local)
        # The palms: at the wrist, +Y along the hand toward the fingers, +Z out of the palm (down in the rest T-pose),
        # offset to the middle of the palm so a fist key names where the fist is.
        for side in "lr":
            joint = f"hand_{side}"
            rest = self.rest[joint]
            palm = rest.inverted() @ frame_of(rest.translation, rest.to_3x3() @ Y, Vector((0, 0, -1)))
            self.socket[f"palm_{side}"] = (joint, palm @ Matrix.Translation(PALM))

    def capture(self):
        return {pb.name: pb.matrix_basis.copy() for pb in self.bones}

    def apply(self, pose):
        for name, basis in pose.items():
            self.bones[name].matrix_basis = basis
        bpy.context.view_layer.update()

    def head(self, name):
        return self.bones[name].head.copy()

    def length(self, a, b):
        return (self.rest[b].translation - self.rest[a].translation).length

    def grip(self, name):
        joint, local = self.socket[name]
        return self.bones[joint].matrix @ local


def sample(rig, action, seconds):
    """The pose of ``action`` at ``seconds`` from its start."""
    data = rig.rig.animation_data
    data.action = action
    if hasattr(data, "action_slot") and action.slots:
        data.action_slot = action.slots[0]
    fps = bpy.context.scene.render.fps / bpy.context.scene.render.fps_base
    frame = action.frame_range[0] + seconds * fps
    bpy.context.scene.frame_set(int(math.floor(frame)), subframe=frame - math.floor(frame))
    bpy.context.view_layer.update()
    pose = rig.capture()
    data.action = None
    return pose


def action_seconds(action):
    fps = bpy.context.scene.render.fps / bpy.context.scene.render.fps_base
    return (action.frame_range[1] - action.frame_range[0]) / fps


def rotate_world(rig, name, axis, degrees, pivot=None):
    pb = rig.bones[name]
    head = (pivot if pivot is not None else pb.matrix.translation).copy()
    pb.matrix = Matrix.Translation(head) @ Matrix.Rotation(math.radians(degrees), 4, axis) @ Matrix.Translation(-head) @ pb.matrix
    bpy.context.view_layer.update()


def aim(rig, name, direction):
    pb = rig.bones[name]
    current = (pb.matrix.to_3x3() @ Vector((0, 1, 0))).normalized()
    turn = current.rotation_difference(direction.normalized()).to_matrix()
    m = (turn @ pb.matrix.to_3x3()).to_4x4()
    m.translation = pb.head.copy()
    pb.matrix = m
    bpy.context.view_layer.update()


def two_bone(rig, a, b, c, target, pole):
    root = rig.head(a)
    l1, l2 = rig.length(a, b), rig.length(b, c)
    reach = target - root
    d = max(min(reach.length, (l1 + l2) * .999), abs(l1 - l2) + 1e-3)
    u = reach.normalized()
    x = (l1 * l1 - l2 * l2 + d * d) / (2 * d)
    h = math.sqrt(max(l1 * l1 - x * x, 0.0))
    side = pole - u * pole.dot(u)
    side = side.normalized() if side.length > 1e-6 else Vector((0, 0, -1))
    middle = root + u * x + side * h
    aim(rig, a, middle - root)
    aim(rig, b, (root + u * d) - middle)


# --- #918: the arms inside the joint limits; the same block in strike_clips.py, crossbow_clips.py and ready_clips.py (test/arm-solve.test.ts). ---


def limit_rig(rig, rest_gltf, limits):
    """Give ``rig`` (the recipe's ``Rig``: ``rig``, ``bones``) the arms' joint limits (``arguments["limits"]``) and what
    measuring them needs: each joint's frame as the glTF rig has it (``correction``: a bone's armature-space rotation to
    that frame) and its rest rotation under its parent (``rest_local``); ``record`` (the first pass) or ``plan`` and
    ``cursor`` (the second) hold each arm's placements (``arm_solve``)."""
    rig.limits = limits
    rig.parent = {b.name: b.parent.name if b.parent else None for b in rig.rig.data.bones}
    rig.correction = {}
    for b in rig.rig.data.bones:
        if b.name in rest_gltf:
            world = rest_gltf[b.name].to_3x3().normalized()
            rig.correction[b.name] = (C4.to_3x3() @ world).inverted() @ b.matrix_local.to_3x3().normalized()
    rig.rest_local = {}
    for name in (limits or {}).get("joints", {}):
        world = rest_gltf[name].to_3x3().normalized().to_quaternion()
        above = rest_gltf[rig.parent[name]].to_3x3().normalized().to_quaternion()
        rig.rest_local[name] = (above.inverted() @ world).normalized()
    rig.record, rig.plan, rig.cursor = {"l": [], "r": []}, None, {"l": 0, "r": 0}


def joint_world(rig, name, rotation=None):
    """The world rotation (glTF axes) of joint ``name``'s glTF frame, posed as the bone is (or as ``rotation``, an
    armature-space 3x3 of the bone, would pose it)."""
    m = rig.bones[name].matrix.to_3x3().normalized() if rotation is None else rotation
    return (C4.to_3x3().inverted() @ m @ rig.correction[name].inverted()).to_quaternion().normalized()


def bone_rotation(rig, name, rotation):
    """The bone's armature-space 3x3 whose glTF frame has the world rotation ``rotation`` (glTF axes)."""
    return C4.to_3x3() @ rotation.to_matrix() @ rig.correction[name]


def joint_angles(rest, q):
    """``q`` (a joint's local rotation) as degrees about its rest frame's axes, ``(x, y, z)``: ``x`` and ``z`` the swing,
    ``y`` the twist about the bone (as src/humanoid-joint-limits.ts measures them)."""
    d = (rest.inverted() @ q).normalized()
    if d.w < 0:
        d.negate()
    half = math.atan2(d.y, d.w)
    swing = d @ Quaternion((math.cos(half), 0, -math.sin(half), 0))
    w = min(1.0, max(-1.0, swing.w))
    s = math.sqrt(max(0.0, 1 - w * w))
    scale = 2.0 if s < 1e-9 else 2 * math.acos(w) / s
    return swing.x * scale * DEG, 2 * half * DEG, swing.z * scale * DEG


def excess(rig, name, q):
    """How far (degrees, summed over the axes) joint ``name``'s local rotation ``q`` lies outside its limits."""
    limit = rig.limits["joints"][name]
    return sum(max(0.0, lo - a, a - hi) for a, (lo, hi) in zip(joint_angles(rig.rest_local[name], q), (limit["x"], limit["y"], limit["z"])))


def swivel(axis, degrees):
    return Quaternion(axis, math.radians(degrees))


def segments_apart(a, b, c, d):
    """#988: the closest the segments ``a``-``b`` and ``c``-``d`` come."""
    u, w, r = b - a, d - c, a - c
    uu, ww, uw, ur, wr = u.dot(u), w.dot(w), u.dot(w), u.dot(r), w.dot(r)
    denominator = uu * ww - uw * uw
    s = min(1.0, max(0.0, (uw * wr - ww * ur) / denominator)) if denominator > 1e-12 else 0.0
    t = (uw * s + wr) / ww if ww > 1e-12 else 0.0
    if t < 0 or t > 1:
        t = min(1.0, max(0.0, t))
        s = min(1.0, max(0.0, (uw * t - ur) / uu)) if uu > 1e-12 else 0.0
    return ((a + u * s) - (c + w * t)).length


def arm_cost(excess_degrees, angles):
    """What an arm answer ``[psi, tau, roll, theta]`` costs on its own: its excess over the joint limits above all, then a
    roll (the item turned about itself), then the elbow swung or the upper arm turned away from the plain two-bone pose."""
    return 10 * excess_degrees + .02 * abs(angles[2]) + .002 * (abs(angles[0]) + abs(math.remainder(angles[3], 180.0)))


def arm_step(a, b):
    """What moving an arm between two placements costs, from the three joints' rotations ``a`` to ``b`` (the upper arm, the
    forearm and the hand, each under its parent): square in each joint's turn, so a change spread over several frames
    costs less than a jump, which a game interpolating between the frames would swing through."""
    turns = [math.degrees(2 * math.acos(min(1.0, abs(x.dot(y))))) for x, y in zip(a, b)]
    return sum(.005 * t * t + .01 * t for t in turns)


def arm_candidates(pose, previous, rolls=True):
    """The candidate answers of one placement, cheapest first, as ``(angles, cost)``: each of the last placement's
    candidates carried on (refined near where it was) and a search of the swing, each with alternating sweeps of the
    two twists (as the build's limb solve searches, src/humanoid-joint-limits.ts), refined; then, where they leave the
    joints outside, the same with the roll (unless ``rolls`` is off: an item that may not turn about itself)."""
    def cost(angles):
        return arm_cost(pose(*angles)[0], angles)

    def refine(best, dims, anchor=None):
        def score(angles):
            return cost(angles) + (.02 * sum(abs(math.remainder(x - y, 360.0)) for x, y in zip(angles, anchor)) if anchor else 0.0)
        value = score(best)
        step = 8.0
        while step > .5:
            improved = False
            for i in dims:
                for sign in (1, -1):
                    candidate = list(best)
                    candidate[i] = math.remainder(candidate[i] + sign * step, 360.0)
                    s = score(candidate)
                    if s < value - 1e-9:
                        best, value, improved = candidate, s, True
            if not improved:
                step /= 2
        return best

    found = []
    for p in previous:
        carried = refine(list(p), (0, 1, 3, 2) if rolls else (0, 1, 3), anchor=p)
        found.append(carried)
        if rolls and pose(*carried)[0] > .05:
            # A branch the hand has run out of: also carried on with the hand turned about the item.
            for roll in range(-150, 180, 30):
                found.append(refine([carried[0], carried[1], math.remainder(carried[2] + roll, 360.0), carried[3]], (0, 1, 2, 3), anchor=p))
    for psi in range(-180, 180, 20):
        candidate = [float(psi), 0.0, 0.0, 0.0]
        current = cost(candidate)
        for _ in range(2):
            for dim in (1, 3):
                for turn in range(-180, 180, 15):
                    trial = list(candidate)
                    trial[dim] = float(turn)
                    s = cost(trial)
                    if s < current:
                        candidate, current = trial, s
        found.append(refine(candidate, (0, 1, 3)))
    if rolls and min(pose(*angles)[0] for angles in found) > .05:
        best = min(found, key=cost)
        for roll in range(-180, 180, 30):
            found.append(refine([best[0], best[1], float(roll), best[3]], (0, 1, 2, 3)))
    kept = []
    for angles in sorted(found, key=cost):
        if all(max(abs(math.remainder(x - y, 360.0)) for x, y in zip(angles, other)) > 4 for other, _, _ in kept):
            kept.append((angles, cost(angles), pose(*angles)[6]))
        if len(kept) == 16:
            break
    return kept


def plan_arm(placements):
    """The answer per placement (a list of candidate lists, in the order the clip placed them) with the least total
    cost: each answer's own and each step's from the one before (Viterbi)."""
    if not placements:
        return []
    totals = [c for _, c, _ in placements[0]]
    back = []
    for before, now in zip(placements, placements[1:]):
        step, choice = [], []
        for _, c, joints in now:
            k = min(range(len(before)), key=lambda i: totals[i] + arm_step(before[i][2], joints))
            step.append(totals[k] + arm_step(before[k][2], joints) + c)
            choice.append(k)
        totals = step
        back.append(choice)
    k = min(range(len(totals)), key=lambda i: totals[i])
    path = [k]
    for choice in reversed(back):
        k = choice[k]
        path.append(k)
    path.reverse()
    return [placements[i][k][0] for i, k in enumerate(path)]


def author_planned(rig, run):
    """Author a clip with ``run`` (from a cleared pose; it returns the clip's poses and observations), and with the joint
    limits a second time on the plan of each arm's placements the first run recorded (``arm_solve``)."""
    result = run()
    if rig.limits:
        rig.plan = {side: plan_arm(placements) for side, placements in rig.record.items()}
        rig.cursor = {"l": 0, "r": 0}
        result = run()
        if any(rig.cursor[side] != len(rig.plan[side]) for side in "lr"):
            raise RuntimeError("the second pass placed the arms differently from the first")
    return result


def arm_solve(rig, side, frame, local, pole, rolls=True):
    """#918: the arm that holds the socket frame ``frame`` (``local`` in the hand's bone frame) inside the joint limits.
    The elbow swings round the shoulder-wrist line from where ``pole`` puts it (``psi``), the upper arm turns so the
    elbow bends about its hinge and the forearm turns about itself (``tau``); only where nothing else brings the wrist
    in, the hand turns round the held item's own line through the grip (``roll``, unless ``rolls`` is off), so the item
    stays exactly where the key puts it and only turns about itself (a fist about the hand's line). A clip is authored
    twice (``author_planned``): the first pass records every placement's candidates (``arm_candidates``), the plan picks
    the sequence with the least excess, roll and turning between placements (``plan_arm``), and the second pass places
    those. So the shoulder, the elbow and the forearm carry the weapon's angle and the arm moves smoothly from frame to
    frame. #988: with ``rig.trunk`` set for this side (``sides``), how deep the upper arm and the forearm reach into the
    trunk's ``capsules`` (joint, joint, radius) and its ``margin`` counts as excess, ``weight`` degrees a centimetre, so
    the elbow swings clear of the chest wherever the limits allow it. Sets the three bones and returns the excess left."""
    upper, lower, hand = ARMS[side]
    clavicle = rig.parent[upper]
    shoulder = rig.head(upper)
    l1, l2 = rig.length(upper, lower), rig.length(lower, hand)
    to_gltf = C4.to_3x3().inverted()
    base = joint_world(rig, clavicle)
    rest_u, rest_l = rig.rest_local[upper], rig.rest_local[lower]
    hinge = rest_l @ X
    inverse = local.inverted()
    geometry = {}
    trunk = getattr(rig, "trunk", None)
    if trunk and side not in trunk["sides"]:
        trunk = None
    capsules = [(to_gltf @ (rig.head(a) - shoulder), to_gltf @ (rig.head(b) - shoulder), r) for a, b, r in trunk["capsules"]] if trunk else []

    def inside(elbow, wrist):
        """#988: how deep (as degrees of excess) the upper arm (from the shoulder, the origin) and the forearm reach into
        the trunk's margin."""
        deepest = 0.0
        for a, b, r in capsules:
            deepest = max(deepest, r + trunk["margin"] - segments_apart(Vector(), elbow, a, b), r + trunk["margin"] - segments_apart(elbow, wrist, a, b))
        return deepest * 100 * trunk["weight"]

    def reach_for(roll):
        """Where the hand goes for a roll: the wrist the two-bone solve reaches, the elbow the pole puts and the hand's
        world rotation (glTF axes)."""
        if roll not in geometry:
            want = frame @ Matrix.Rotation(math.radians(roll), 4, "Y") @ inverse if roll else frame @ inverse
            reach = want.translation - shoulder
            d = max(min(reach.length, (l1 + l2) * .999), abs(l1 - l2) + 1e-3)
            u = reach.normalized()
            x = (l1 * l1 - l2 * l2 + d * d) / (2 * d)
            h = math.sqrt(max(l1 * l1 - x * x, 0.0))
            out = pole - u * pole.dot(u)
            out = out.normalized() if out.length > 1e-6 else Vector((0, 0, -1))
            geometry[roll] = (to_gltf @ u, to_gltf @ (u * x + out * h), to_gltf @ (u * d), to_gltf @ out,
                              joint_world(rig, hand, want.to_3x3().normalized()))
        return geometry[roll]

    def pose(psi, tau, roll, theta=0.0):
        axis, elbow0, reach_l, out, palm = reach_for(roll)
        elbow = swivel(axis, psi) @ elbow0
        du, df = elbow.normalized(), (reach_l - elbow).normalized()
        start = base @ rest_u
        start = (start @ Y).rotation_difference(du) @ start
        bend = du.cross(df)
        if bend.length < 1e-5:
            bend = du.cross(out)
        # The upper arm turned about itself so the elbow's hinge lies across the arm's plane, and ``theta`` more (half a
        # turn bends the elbow the other way; a nearly straight arm shares the hand's twist with the shoulder).
        a = start @ hinge
        a = a - du * a.dot(du)
        n = bend.normalized()
        turn = math.atan2(a.cross(n).dot(du), a.dot(n)) if a.length > 1e-9 else 0.0
        arm = Quaternion(du, turn + math.radians(theta)) @ start
        fore = arm @ rest_l
        fore = Quaternion(df, math.radians(tau)) @ (fore @ Y).rotation_difference(df) @ fore
        joints = (base.inverted() @ arm, arm.inverted() @ fore, fore.inverted() @ palm)
        e = sum(excess(rig, name, q) for name, q in zip((upper, lower, hand), joints)) + (inside(elbow, reach_l) if capsules else 0.0)
        return e, arm, fore, palm, elbow, reach_l, joints

    if rig.plan is not None:
        # The second pass: the answer the plan chose for this placement.
        best = rig.plan[side][rig.cursor[side]]
        rig.cursor[side] += 1
    else:
        # The first pass: this placement's candidates, recorded for the plan (``plan_arm``).
        candidates = arm_candidates(pose, [angles for angles, _, _ in rig.record[side][-1]] if rig.record[side] else [], rolls)
        rig.record[side].append(candidates)
        best = candidates[0][0]
    e, arm, fore, palm, elbow, wrist, _ = pose(*best)
    for name, rotation, at in ((upper, arm, shoulder), (lower, fore, shoulder + C4.to_3x3() @ elbow), (hand, palm, shoulder + C4.to_3x3() @ wrist)):
        m = bone_rotation(rig, name, rotation).to_4x4()
        m.translation = at
        rig.bones[name].matrix = m
        bpy.context.view_layer.update()
    return e


# --- #918: end of the arm block. ---


def place_grip(rig, socket, frame, pole):
    """Solve the arm holding ``socket`` so its frame lands on ``frame``; half the hand's twist goes to the forearm.
    #988: in a back draw or sheathe of ``LIMITED_FAMILIES`` (``Rig.solving``), ``arm_solve`` places the arm inside the joint
    limits and out of the trunk instead, as the strikes do."""
    joint, local = rig.socket[socket]
    side = joint[-1]
    upper, lower, hand = ARMS[side]
    if rig.solving:
        arm_solve(rig, side, frame, local, pole)
        return
    want = frame @ local.inverted()
    two_bone(rig, upper, lower, hand, want.translation, pole)
    rotation = want.to_3x3()
    fore = rig.bones[lower]
    axis = (fore.matrix.to_3x3() @ Vector((0, 1, 0))).normalized()
    relative = (rotation @ fore.matrix.to_3x3().inverted()).to_quaternion()
    projected = Vector((relative.x, relative.y, relative.z)).project(axis)
    if projected.length > 1e-9:
        twist = Quaternion((relative.w, *projected)).normalized()
        m = (Quaternion().slerp(twist, .5).to_matrix() @ fore.matrix.to_3x3()).to_4x4()
        m.translation = fore.head.copy()
        fore.matrix = m
        bpy.context.view_layer.update()
    m = rotation.to_4x4()
    m.translation = rig.bones[hand].head.copy()
    rig.bones[hand].matrix = m
    bpy.context.view_layer.update()


def reach(rig, socket, frame, limit=25.0):
    """Roll the shoulder toward ``frame`` when the arm alone cannot reach it: the clavicle turns about its root by at
    most ``limit`` degrees, as far as the shortfall needs."""
    joint, local = rig.socket[socket]
    side = joint[-1]
    upper, lower, hand = ARMS[side]
    clavicle = f"clavicle_{side}"
    root, shoulder = rig.head(clavicle), rig.head(upper)
    wrist = (frame @ local.inverted()).translation
    short = (wrist - shoulder).length - (rig.length(upper, lower) + rig.length(lower, hand)) * .98
    a, b = shoulder - root, wrist - root
    if short <= 0 or a.cross(b).length < 1e-6:
        return
    angle = min(math.radians(limit), a.angle(b), math.asin(min(1.0, short / a.length)))
    rotate_world(rig, clavicle, a.cross(b).normalized(), math.degrees(angle), pivot=root)


def turn_chest(rig, yaw=0.0, pitch=0.0, roll=0.0, neck=0.0, gaze=.5):
    """Spread a chest turn over spine_01-03; the neck and head take back ``gaze`` of the yaw and half the pitch, then
    tip by ``neck`` (negative looks up)."""
    for joint, share in SPINE:
        if yaw:
            rotate_world(rig, joint, UP, yaw * share)
        if pitch:
            rotate_world(rig, joint, X, pitch * share)
        if roll:
            rotate_world(rig, joint, Y, -roll * share)
    if yaw * gaze:
        rotate_world(rig, "neck_01", UP, -yaw * gaze)
    if pitch - 2 * neck:
        rotate_world(rig, "neck_01", X, -pitch * .5 + neck)


def stand_feet(rig):
    """Where the pose on the rig stands each foot: its ankle, its ball and how the foot and the toes are turned."""
    return {side: (rig.head(LEGS[side][2]), rig.head(LEGS[side][3]), rig.bones[LEGS[side][2]].matrix.to_3x3(),
                   rig.bones[LEGS[side][3]].matrix.to_3x3()) for side in "lr"}


def place_stance(rig, stance, feet):
    """#738 (as strike_clips.py's ``place_body``): turn and move the pelvis by the stance, then stand each leg on its
    foot, the ball moved from ``feet`` (the idle's), the foot turned about it and its heel lifted, the knee bending
    over the toes and the toes flat."""
    k = {name: float(stance.get(name, 0.0)) for name in ("hy", "px", "py", "pz", "lx", "ly", "lz", "lw", "lh", "rx", "ry", "rz", "rw", "rh")}
    head = rig.head("pelvis")
    rotate_world(rig, "pelvis", UP, k["hy"])
    pelvis = rig.bones["pelvis"]
    m = pelvis.matrix.copy()
    m.translation = head + Vector((k["px"], k["py"], k["pz"]))
    pelvis.matrix = m
    bpy.context.view_layer.update()
    for side in "lr":
        thigh, calf, foot, ball = LEGS[side]
        ankle0, ball0, foot0, toes0 = feet[side]
        at = ball0 + Vector((k[side + "x"], k[side + "y"], k[side + "z"]))
        yaw = Matrix.Rotation(math.radians(k[side + "w"]), 3, UP)
        back = yaw @ (ankle0 - ball0)
        heel = Matrix.Rotation(math.radians(k[side + "h"]), 3, back.cross(UP).normalized())
        outward = .25 if side == "l" else -.25
        two_bone(rig, thigh, calf, foot, at + heel @ back, yaw @ Vector((outward, -1, 0)))
        for joint, turn in ((foot, heel @ yaw @ foot0), (ball, yaw @ toes0)):
            f = turn.to_4x4()
            f.translation = rig.head(joint)
            rig.bones[joint].matrix = f
            bpy.context.view_layer.update()


def blend(a, b, w):
    la, ra, _ = a.decompose()
    lb, rb, _ = b.decompose()
    return Matrix.LocRotScale(la.lerp(lb, w), ra.slerp(rb, w), Vector((1, 1, 1)))


class Hands:
    """The finger poses: the seed's, and each hand shape keyed on top of the rest pose (local, so they hold in every
    arm pose)."""

    def __init__(self, rig, seed):
        self.joints = {side: [f"{f}_{k}_{side}" for f in FINGERS for k in ("01", "02", "03")] for side in "lr"}
        self.shapes = {side: {"seed": {n: seed[n].copy() for n in self.joints[side]}} for side in "lr"}
        rig.apply({name: Matrix.Identity(4) for name in rig.rest})
        palm = Vector((0, 0, -1))
        for side in "lr":
            for shape, spec in SHAPES.items():
                rig.apply({n: Matrix.Identity(4) for n in self.joints[side]})
                for finger in FINGERS:
                    chain = [f"{finger}_{k}_{side}" for k in ("01", "02", "03")]
                    along = (rig.bones[chain[1]].head - rig.bones[chain[0]].head).normalized()
                    hinge = along.cross(palm).normalized()
                    spread = spec["spread"].get(finger, 0.0)
                    if spread:
                        middle = (rig.bones[f"middle_02_{side}"].head - rig.bones[f"middle_01_{side}"].head).normalized()
                        away = 1.0 if along.cross(middle).dot(palm) > 0 else -1.0
                        rotate_world(rig, chain[0], palm, -away * spread)
                    for k, joint in enumerate(chain):
                        rotate_world(rig, joint, hinge, spec["curl"][finger][k])
                self.shapes[side][shape] = {n: rig.bones[n].matrix_basis.copy() for n in self.joints[side]}
        rig.apply(seed)

    def blend(self, side, a, b, u):
        return {name: blend(self.shapes[side][a][name], self.shapes[side][b][name], u) for name in self.joints[side]}


def upper_joints(rig):
    return [UPPER_ROOT, *(bone.name for bone in rig.rig.data.bones[UPPER_ROOT].children_recursive)]


def frames_of(duration):
    return int(round(duration * FPS))


def arm_bones(side):
    return (f"clavicle_{side}", *ARMS[side])


# --- Keys ------------------------------------------------------------------------------------------------------------


def key_frame(key):
    """An explicit hand key's frame."""
    if "x" in key:
        return item_frame(v(key["g"]), v(key["b"]), v(key["x"]))
    return frame_of(v(key["g"]), v(key["b"]), v(key["z"]))


class Ready:
    """One family on the rig: its keys resolved to frames, the shaft hand and the finger shapes."""

    def __init__(self, rig, seed, family):
        self.rig, self.seed, self.name = rig, seed, family
        self.spec = FAMILIES[family]
        self.hands = Hands(rig, seed)

    def stow_frame(self, chest, pull):
        """The stow socket's frame (with the chest turned as at its key), moved ``pull`` of the family's way out."""
        rig = self.rig
        rig.apply(self.seed)
        turn_chest(rig, *chest)
        m = rig.grip(self.spec["stow"]).copy()
        axis, length = self.spec["pull"]
        way = {"-y": -m.to_3x3().col[1], "+z": m.to_3x3().col[2]}[axis].normalized()
        m.translation = m.translation + way * length * pull
        rig.apply(self.seed)
        return m

    def side_key(self, side, key, chest):
        """A hand key as (socket, frame, pole, shape), ``"shaft"`` for the second hand on a long item, or None."""
        if key is None:
            return None
        if key == "shaft":
            return "shaft"
        pole = POLE[side]
        if isinstance(key, tuple):
            kind, amount = key[0], key[1]
            shape = key[2] if len(key) > 2 else "grip"
            if self.spec["stow"] in ("back", "backBow"):
                pole = OVER[side]
            return (self.spec["socket"], self.stow_frame(chest, amount if kind == "pull" else 0.0), pole, shape)
        if key == "over":
            return (self.spec["socket"], key_frame(OVER_KEY[self.name]), OVER[side], "grip")
        return (key["s"], key_frame(key), v(key["pole"]) if "pole" in key else pole, key.get("shape", "grip"))

    def pose_key(self, pose):
        """The family's idle or guard pose as hand keys."""
        spec = self.spec[pose]
        chest = tuple(float(spec.get(n, 0.0)) for n in ("yaw", "pitch", "roll", "neck"))
        return {side: self.side_key(side, spec.get(side), chest) for side in "rl"}, chest

    def place(self, base, keys, chest, shapes, stance=None):
        """The base pose with the chest turned and each keyed hand on its frame. ``keys`` maps a side to (socket,
        frame, pole, shape), ``"shaft"`` or None; ``shapes`` overrides a side's finger shape (a, b, u). A ``stance``
        (fields, feet) stands the legs first (#738); the chest and head take back its hip turn."""
        rig = self.rig
        rig.apply(base)
        if stance:
            fields, feet = stance
            place_stance(rig, fields, feet)
            hy = fields.get("hy", 0.0)
            turn_chest(rig, chest[0] - hy, *chest[1:])
            if hy:
                rotate_world(rig, "neck_01", UP, -.5 * hy)
        else:
            turn_chest(rig, *chest)
        main = None
        for side in "rl":
            key = keys.get(side)
            if key is None or key == "shaft":
                continue
            socket, frame, pole, _ = key
            reach(rig, socket, frame)
            place_grip(rig, socket, frame, pole)
            main = frame
        for side in "rl":
            if keys.get(side) == "shaft":
                shaft = main.to_3x3().col[1].normalized()
                back = main.to_3x3().col[2]
                want = rig.head(f"upperarm_{side}") + Vector((0, -.3, -.2))
                low, high = self.spec["shaft"]
                along = min(high, max(low, (want - main.translation).dot(shaft)))
                frame = frame_of(main.translation + shaft * along, shaft, Vector((-back.x, back.y, back.z)))
                socket = "staffLeft"
                reach(rig, socket, frame)
                place_grip(rig, socket, frame, POLE[side])
        for side in "rl":
            a, b, u = shapes[side]
            rig.apply(self.hands.blend(side, a, b, u))
        return rig.capture()


def shape_of(key):
    if key is None:
        return "seed"
    if key == "shaft":
        return "grip"
    return key[3]


def interpolate(track, u):
    """Position (Hermite through the keys, eased ends) and rotation (eased slerp per span) of (fraction, frame) keys."""
    if u <= track[0][0]:
        return track[0][1]
    if u >= track[-1][0]:
        return track[-1][1]
    i = max(k for k in range(len(track) - 1) if track[k][0] <= u)
    (t0, m0), (t1, m1) = track[i], track[i + 1]
    p = [m.translation for _, m in track]

    def slope(k):
        if k == 0 or k == len(track) - 1:
            return p[k] * 0
        return (p[k + 1] - p[k - 1]) / (track[k + 1][0] - track[k - 1][0])

    h = t1 - t0
    s = (u - t0) / h
    s2, s3 = s * s, s * s * s
    position = (2 * s3 - 3 * s2 + 1) * p[i] + (s3 - 2 * s2 + s) * h * slope(i) + (-2 * s3 + 3 * s2) * p[i + 1] + (s3 - s2) * h * slope(i + 1)
    q0, q1 = m0.to_quaternion(), m1.to_quaternion()
    if q0.dot(q1) < 0:
        q1.negate()
    m = q0.slerp(q1, smooth(s)).to_matrix().to_4x4()
    m.translation = position
    return m


def scalar(track, u):
    if u <= track[0][0]:
        return track[0][1]
    if u >= track[-1][0]:
        return track[-1][1]
    i = max(k for k in range(len(track) - 1) if track[k][0] <= u)
    (t0, a), (t1, b) = track[i], track[i + 1]
    return a + (b - a) * smooth((u - t0) / (t1 - t0))


# --- The clips -------------------------------------------------------------------------------------------------------


def one_shot(rig, seed, clip):
    """A draw or a sheathe: the drawing hand's keys (the stow socket, the pull, the idle), the other hand's, the chest."""
    family, keys, duration = ONE_SHOTS[clip]
    ready = Ready(rig, seed, family)
    hand = ready.spec["hand"]
    other = "l" if hand == "r" else "r"
    idle_keys, idle_chest = ready.pose_key("idle")
    chest_track = {n: [] for n in ("yaw", "pitch", "roll", "neck")}
    tracks = {"r": [], "l": []}
    weights = {"r": [], "l": []}
    shapes = {"r": [], "l": []}
    swap = None
    for u, key in keys:
        idle = key.get("h") == "idle"
        chest = tuple(float(key.get(n, idle_chest[k] if idle else 0.0)) for k, n in enumerate(("yaw", "pitch", "roll", "neck")))
        for k, n in enumerate(("yaw", "pitch", "roll", "neck")):
            chest_track[n].append((u, chest[k]))
        for side, slot in ((hand, "h"), (other, "o")):
            if slot not in key:
                continue
            value = key[slot]
            resolved = idle_keys[side] if value == "idle" else ready.side_key(side, value, chest)
            weights[side].append((u, 0.0 if resolved is None else 1.0))
            shapes[side].append((u, shape_of(resolved)))
            if resolved is not None and resolved != "shaft":
                tracks[side].append((u, resolved))
            elif resolved == "shaft":
                tracks[side].append((u, "shaft"))
        if key.get("swap"):
            swap = u
    count = frames_of(duration)
    poses = []
    for k in range(count + 1):
        u = k / count
        chest = tuple(scalar(chest_track[n], u) for n in ("yaw", "pitch", "roll", "neck"))
        placed, side_weight, shape_now = {}, {}, {}
        for side in "rl":
            side_weight[side] = scalar(weights[side], u) if weights[side] else 0.0
            track = tracks[side]
            if track and side_weight[side] > 0:
                if track[0][1] == "shaft":
                    placed[side] = "shaft"
                else:
                    frames = [(t, key[1]) for t, key in track]
                    nearest = min(track, key=lambda item: abs(item[0] - u))[1]
                    placed[side] = (nearest[0], interpolate(frames, u), nearest[2], nearest[3])
            else:
                placed[side] = None
            spans = shapes[side]
            i = max([j for j in range(len(spans)) if spans[j][0] <= u] or [0])
            j = min(i + 1, len(spans) - 1)
            span = spans[j][0] - spans[i][0]
            shape_now[side] = (spans[i][1], spans[j][1], smooth((u - spans[i][0]) / span) if span > 0 else 0.0)
        struck = ready.place(seed, placed, chest, shape_now)
        pose = dict(struck)
        for side in "rl":
            w = side_weight[side]
            if w < 1 and placed[side] is not None:
                for name in arm_bones(side):
                    pose[name] = blend(seed[name], struck[name], w)
        poses.append(pose)
    hit = int(round(swap * count))
    rig.apply(poses[hit])
    held = rig.grip(ready.spec["socket"]).translation
    stowed = ready.stow_frame(tuple(scalar(chest_track[n], swap) for n in ("yaw", "pitch", "roll", "neck")), 0.0).translation
    draw = clip.endswith("Draw") or clip == "Bow_Draw_Weapon"
    return poses, {"ready": {
        "family": family, "kind": "draw" if draw else "sheathe", **({"item": ready.spec["item"]} if ready.spec["item"] else {}),
        "socket": SOCKET_IDS[ready.spec["socket"]], "stowSocket": SOCKET_IDS[ready.spec["stow"]],
        "swapSeconds": round(hit / FPS, 4), "swapGapMeters": round((held - stowed).length, 4),
        "endsIn" if draw else "startsIn": f"{family}.ready",
    }}


def loop(rig, stand, clip):
    """A combat idle or guard: the family's pose over the whole ``Idle_Loop`` resampled to the clip, swaying, breathing
    and bobbing in cycles that close on themselves."""
    family, pose_name, duration, motion = LOOPS[clip]
    seed = sample(rig, stand, 0.0)
    ready = Ready(rig, seed, family)
    keys, chest0 = ready.pose_key(pose_name)
    source = action_seconds(stand)
    count = frames_of(duration)
    rig.apply(seed)
    chest_rest = rig.head("spine_03")
    # #738: a guard stands on its family's footing, the feet planted where the stance puts them on the idle's footing
    # and the hands carried with the pelvis.
    stance = (STANCES[family], stand_feet(rig)) if pose_name == "guard" else None
    shift = Vector(tuple(STANCES[family].get(n, 0.0) for n in ("px", "py", "pz"))) if stance else Vector()
    poses = []
    for k in range(count + 1):
        phase = 2 * math.pi * (k % count) / count
        base = sample(rig, stand, (k % count) / count * source)
        rig.apply(base)
        breathe = rig.head("spine_03") - chest_rest
        chest = (chest0[0] + motion["sway"] * math.sin(phase), chest0[1] + motion["breathe"] * math.sin(2 * phase), chest0[2], chest0[3])
        placed = {}
        for side in "rl":
            key = keys[side]
            if key is None or key == "shaft":
                placed[side] = key
                continue
            socket, frame, pole, shape = key
            late = 0.0 if side == "r" else math.pi / 2
            lift = Vector((0, 0, motion["bob"] * math.sin(2 * phase - late))) + breathe
            # The chest's sway carries the hands round the spine; the tip circles slowly about the grip.
            turn = Matrix.Rotation(math.radians(motion["sway"] * math.sin(phase)) * .6, 4, UP)
            spin = Matrix.Rotation(math.radians(motion["turn"] * math.sin(phase)), 4, X) @ Matrix.Rotation(math.radians(motion["turn"] * math.cos(phase)), 4, UP)
            pivot = rig.head("spine_01")
            moved = Matrix.Translation(pivot) @ turn @ Matrix.Translation(-pivot) @ frame
            m = (spin.to_3x3() @ moved.to_3x3()).to_4x4()
            m.translation = moved.translation + lift + shift
            placed[side] = (socket, m, pole, shape)
        shapes = {side: (shape_of(placed[side]),) * 2 + (1.0,) if placed[side] is not None else ("seed", "seed", 1.0) for side in "rl"}
        poses.append(ready.place(base, placed, chest, shapes, stance))
    return poses, {"ready": {"family": family, "kind": "idle" if pose_name == "idle" else "guard",
                             **({"socket": SOCKET_IDS[ready.spec["socket"]]} if ready.spec["socket"] else {})},
                   "seedSeconds": round(source, 4), **({"stance": True} if stance else {})}


def author(rig, clip, actions):
    """The clip's poses (one per frame at FPS; loops repeat the first pose last) and its observations."""
    if rig.rig.animation_data is None:
        rig.rig.animation_data_create()
    rig.apply({name: Matrix.Identity(4) for name in rig.rest})
    family = (LOOPS[clip] if clip in LOOPS else ONE_SHOTS[clip])[0]

    def run():
        rig.apply({name: Matrix.Identity(4) for name in rig.rest})
        if clip in LOOPS:
            return loop(rig, actions[STAND], clip)
        return one_shot(rig, sample(rig, actions[STAND], 0.0), clip)

    if family in LIMITED_FAMILIES and clip in ONE_SHOTS:
        # #988: a back draw or sheathe twice, inside the joint limits and out of the trunk, the second time on the plan of
        # the arms' placements. (The idles and guards keep the plain solve: the maul guard's wrist has no pose inside its
        # limits, and solving it there turned the haft 19 cm off the left hand once the build clamped it.)
        rig.solving, rig.trunk = True, TRUNK
        poses, observations = author_planned(rig, run)
    else:
        poses, observations = run()
    # #738: a guard stands on its own footing, so it is full body; the others stay upper-body layers.
    layered = {} if observations.pop("stance", False) else {"layer": UPPER_ROOT, "joints": upper_joints(rig)}
    return poses, {"source": STAND, "durationSeconds": round((len(poses) - 1) / FPS, 4), **observations, **layered}


def imported_state(rig_object):
    data = rig_object.animation_data
    scene = bpy.context.scene
    return {"action": data.action if data else None, "slot": getattr(data, "action_slot", None) if data else None,
            "pose": {pb.name: pb.matrix_basis.copy() for pb in rig_object.pose.bones},
            "frame": scene.frame_current, "fps": (scene.render.fps, scene.render.fps_base)}


def restore_state(rig_object, state):
    data = rig_object.animation_data
    if data is not None:
        data.action = state["action"]
        if state["action"] is not None and state["slot"] is not None and hasattr(data, "action_slot"):
            data.action_slot = state["slot"]
    scene = bpy.context.scene
    scene.render.fps, scene.render.fps_base = state["fps"]
    scene.frame_set(state["frame"])
    for name, basis in state["pose"].items():
        rig_object.pose.bones[name].matrix_basis = basis


def write_actions(rig_object, clips):
    """Replace every action with one LINEAR action per clip, keyed at FPS from frame 0."""
    data = rig_object.animation_data or rig_object.animation_data_create()
    data.action = None
    for other in list(bpy.data.actions):
        bpy.data.actions.remove(other)
    bpy.context.scene.render.fps, bpy.context.scene.render.fps_base = FPS, 1
    for clip, poses in clips.items():
        new = bpy.data.actions.new(clip)
        data.action = new
        for frame, pose in enumerate(poses):
            for name, basis in pose.items():
                pb = rig_object.pose.bones[name]
                pb.matrix_basis = basis
                pb.keyframe_insert("location", frame=frame)
                pb.keyframe_insert("rotation_quaternion", frame=frame)
        for curve in action_curves(new):
            for key in curve.keyframe_points:
                key.interpolation = "LINEAR"
        new.use_fake_user = True
        data.action = None
    bpy.context.scene.frame_start, bpy.context.scene.frame_end = 0, max(len(poses) for poses in clips.values()) - 1


def author_all(rig_object, arguments, target_path):
    """Author every requested clip on ``rig_object`` (each from the imported state); {clip: (poses, observations)}."""
    found = bpy.data.actions.get(STAND)
    if found is None:
        raise ValueError(f"the target GLB has no {STAND} clip")
    actions = {STAND: found}
    rest_gltf = gltf_rest_worlds(target_path)
    fresh = imported_state(rig_object)
    authored = {}
    for clip in arguments["clips"]:
        restore_state(rig_object, fresh)
        authored[clip] = author(Rig(rig_object, arguments["sockets"], rest_gltf, arguments["limits"]), clip, actions)
    restore_state(rig_object, fresh)
    return authored


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=inputs["target"], bone_heuristic="BLENDER", guess_original_bind_pose=False)
    target_objects = [o for o in bpy.context.scene.objects if o not in before]
    rigs = [o for o in target_objects if o.type == "ARMATURE"]
    if len(rigs) != 1:
        raise ValueError("the target GLB must have one armature")
    authored = author_all(rigs[0], arguments, inputs["target"])
    write_actions(rigs[0], {clip: poses for clip, (poses, _) in authored.items()})
    bpy.ops.object.select_all(action="DESELECT")
    for item in target_objects:
        if item.name in bpy.data.objects:
            item.select_set(True)
    bpy.context.view_layer.objects.active = rigs[0]
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True,
        export_yup=True, export_texcoords=False, export_normals=False, export_tangents=False, export_materials="NONE",
        export_animations=True, export_animation_mode="ACTIONS", export_force_sampling=True, export_frame_step=1,
        export_optimize_animation_size=False, export_optimize_animation_keep_anim_armature=True,
        export_skins=True, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": "ready-clip-v1", "fps": FPS,
            "clips": {clip: {"frames": len(poses), **observations} for clip, (poses, observations) in authored.items()}}
