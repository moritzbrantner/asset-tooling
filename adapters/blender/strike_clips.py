"""Original movement-state melee strikes authored on the Ranger rig in Blender (#709: the running and jumping strike per
weapon, and the standing strikes that complete the mace, staff and spear chains).

The declared input ``target`` is the composed Ranger GLB with its embedded clips. The recipe authors in-place clips,
every name in ``arguments["clips"]`` in one run (#425), from explicit weapon frames solved with two-bone arm IK on top of
a base pose: the first ``Idle_Loop`` pose for the standing strikes, each ``Jog_Fwd_Loop`` frame for the running strikes
and ``Jump_Loop`` and ``Jump_Start`` poses for the jumping strikes in the air. No source motion is copied beyond those
base poses; the CC0 UAL1 seeds were only watched as reference.

- The one-handed weapons ride ``hand_r.weapon`` (``arguments["sockets"]["weapon"]``): the sword with the shield on
  ``hand_l.shield`` (``shield``), the mace with a free left fist, the dagger with a second dagger on ``hand_l.weapon``
  (``offhand``). The staff and the spear ride ``hand_r.staff`` (``staff``) with the left hand on the shaft on
  ``hand_l.staff`` (``staffLeft``), the shaft sliding through it (``SHAFT_REACH``). A key names the right hand's grip
  (``g``) and the weapon's +Y (``b``); between keys they follow a Hermite curve through the keys, and a blade's edge
  (+X) turns along the tip's motion, so every cut leads with its edge. When the arm alone cannot reach its key, the
  clavicle rolls toward it (``reach``).
- Every strike has one contact: the frame the weapon's strike point (``WEAPONS[...]["tip"]`` up the item's +Y, or the
  clip's own ``tip``: the staff strikes with its foot or its head) reaches its target. The observations record
  ``contactSeconds``, the strike point there in the root frame (``tipAt``), its height band (``band``: ``low`` below
  ``BANDS[0]`` m, ``high`` above ``BANDS[1]``, else ``mid``) and its horizontal reach from the root (``reachMeters``).
- The running strikes are full body on ``Jog_Fwd_Loop``'s legs, one whole cycle long and starting at its first frame,
  so they blend in and out of the run without a stop. Every strike records a skirt and cape pose for the #391 chain
  joints (``secondaryPose``).
- #737 makes ``Sword_Regular_A``, ``TwoHand_Swing_A`` and ``Spear_Thrust_B`` the references of
  docs/combat-animation-standard.md: full body (``kind`` ``body``), from the family's guard and back to it, the feet
  planted or stepping, the pelvis turning, leaning and dropping and the legs reaching their feet by IK, so the hips and
  legs drive each strike (``BODY_FIELDS``). They record their phases (``windupEnd``, ``contactSeconds``,
  ``recoveryStart``) and the spans each foot stands planted (``footPlants``).
- #738 (phase 2) redoes ``Sword_Regular_B``/``C`` and ``Spear_Thrust_A`` as ``body`` strikes, the sword and spear running
  strikes from their family's guard back to it (``guard``) and their jumping strikes as ``leap``s that land in it. Two
  fixes hold every strike's hand still between frames: the forearm's share of the hand's twist is unwrapped against the
  last frame's (``place_grip``), and a blade keeps leading with the edge it led with (``weapon_frame``). The mace, maul
  and fist strikes follow: ``Mace_Swing_A``/``B``/``C``, ``TwoHand_Swing_B``/``C`` and ``Unarmed_Jab``/``Cross``/``Hook`` are
  ``body`` strikes, the jumps ``leap``s and the running strikes go from the guard back to it. Then the staff, dagger and
  bow: ``Staff_Strike_A``/``B``/``C`` (the jab and sweep moved from the cast clips) and ``Bow_Bash_A``/``B`` are ``body``
  strikes, and every running and jumping strike now goes from its guard or lands in it, so no strike is an upper-body
  layer any more. Last, the Rogue's dagger attacks (``Dagger_Stab_R``, ``Dagger_Slash_L`` with the left dagger,
  ``Dagger_Sinister``, ``Dagger_Poison``, ``Dagger_Gouge``) move here from dagger_clips.py as ``body`` strikes, and each
  family's ``body`` and ``leap`` strikes stand on its ``STANCES`` footing, as its guard does (ready_clips.py).
- #711 adds the bare-fist, two-handed maul and bow-in-melee sets on the same rules. The maul rides ``hand_r.weapon``
  with the left hand fixed on its ``grip.offhand``; the bow rides ``hand_l.bow`` (``bow``) and is the left hand's, the
  right a free fist; a bare fist strikes with its ``KNUCKLES`` from the hand the clip names (``hand``).
  ``Unarmed_Run_Strike`` barges with the right shoulder and records that joint as ``strikeJoint``.
- #711 also authors the hit reactions and deaths (``REACTS``), full body from the first ``Idle_Loop`` pose: the arms,
  chest and whole body turned about the pelvis through keys, the feet planted or riding the body, and no foot, knee or
  hand below the ground (``floor_feet``). They record ``hitSide``, ``peakSeconds`` and, for the deaths, ``landSeconds``
  and how they lie (``lies``), and no contact.
- #823 (the heavy running set): ``TwoHand_Run_Strike`` (the maul and the great hammer), ``TwoHand_Axe_Run_Strike`` and
  ``TwoHand_Sword_Run_Strike`` (``kind`` ``heavy``) run two strides of the heavy run (``Heavy_Run_Fwd_Loop``, gait_clips.py)
  on its stride, which this recipe carries as the same block (``HEAVY``, ``Stride``), the striking stride planting deep
  under the blow; ``TwoHand_Run_Loop`` and ``TwoHand_Sword_Run_Loop`` (``kind`` ``carry``) are the great weapons carried
  upright on it, the carry those strikes start and end in. They record the stride, its ground speed and the planted
  spans.

No randomness.
"""
import json
import math
import struct

import bpy
from mathutils import Matrix, Quaternion, Vector

FPS = 30
STAND, RUN, JUMP, TAKEOFF = "Idle_Loop", "Jog_Fwd_Loop", "Jump_Loop", "Jump_Start"
ARMS = {"l": ("upperarm_l", "lowerarm_l", "hand_l"), "r": ("upperarm_r", "lowerarm_r", "hand_r")}
LEGS = {"l": ("thigh_l", "calf_l", "foot_l", "ball_l"), "r": ("thigh_r", "calf_r", "foot_r", "ball_r")}
SPINE = (("spine_01", .3), ("spine_02", .35), ("spine_03", .35))
X, Y, UP = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
C4 = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
DEG = 180 / math.pi
# #918: the limited joints the recipe solves inside the rig's joint-limits table (``arguments["limits"]``).
LIMITED = ("upperarm_l", "lowerarm_l", "hand_l", "upperarm_r", "lowerarm_r", "hand_r")
POLE = {"r": Vector((-.8, .35, -.5)), "l": Vector((.8, .35, -.5))}
FINGERS = ("index", "middle", "ring", "pinky", "thumb")
SOCKETS = ("weapon", "offhand", "shield", "staff", "staffLeft", "bow")
# The hand shapes (as the gather clips): degrees per finger joint toward the palm, and a spread per finger.
SHAPES = {
    "rest": {"curl": {"index": (14, 18, 12), "middle": (16, 20, 12), "ring": (18, 22, 14), "pinky": (20, 24, 14), "thumb": (6, 10, 10)},
             "spread": {"pinky": 4}},
    "grip": {"curl": {"index": (50, 70, 45), "middle": (52, 72, 46), "ring": (54, 72, 46), "pinky": (56, 74, 48), "thumb": (25, 35, 30)},
             "spread": {}},
    "fist": {"curl": {"index": (80, 95, 60), "middle": (82, 95, 60), "ring": (84, 95, 60), "pinky": (86, 95, 60), "thumb": (30, 40, 35)},
             "spread": {}},
}
PALM = Vector((0, .05, .02))

# The weapons: the item, the right hand's socket, the strike point up the item's +Y (metres from the grip; the staff
# strikes with its foot, 0.8 m below) and what the left hand holds. On a staff or a spear the shaft slides through the left
# hand, as in a thrust: it holds the shaft where the shaft passes nearest ``SHAFT_REACH`` ahead of and below its shoulder,
# between ``range`` metres up it from the right hand.
WEAPONS = {
    "sword": {"item": "equipment.sword.arming", "socket": "weapon", "tip": .84, "left": "shield", "leftItem": "equipment.shield.heater"},
    "mace": {"item": "equipment.mace.flanged", "socket": "weapon", "tip": .5, "left": "fist"},
    "dagger": {"item": "equipment.dagger.blackened", "socket": "weapon", "tip": .41, "left": "offhand", "leftItem": "equipment.dagger.blackened"},
    # #738: the off-hand dagger striking (``Dagger_Slash_L``): the left hand's on ``hand_l.weapon``, the right holds the other.
    "dagger.l": {"item": "equipment.dagger.blackened", "socket": "offhand", "side": "l", "tip": .41, "left": "weapon",
                 "leftItem": "equipment.dagger.blackened"},
    "staff": {"item": "equipment.staff.quarter", "socket": "staff", "tip": -.8, "left": "shaft", "range": (.15, .7)},
    "spear": {"item": "equipment.spear.leaf", "socket": "staff", "tip": 1.46, "left": "shaft", "range": (.15, .6)},
    # #711: the maul's left hand stays on its ``grip.offhand`` frame, 0.22 m down the haft; the strike point is its
    # head. Bare fists strike with the knuckles (``KNUCKLES``) of the hand a clip names (``hand``), the other fist in
    # guard. The bow rides the left hand and strikes with its upper limb, the right a free fist.
    "maul": {"item": "equipment.warhammer.maul", "socket": "weapon", "tip": .68, "left": "shaft", "range": (-.22, -.22)},
    # #823: the great weapons hold as the maul does (the left hand on ``grip.offhand``, 0.22 m down the haft) and
    # strike with the hammer's and the axe's head, the greatsword 0.95 m up, its blade's percussion point.
    "hammer.great": {"item": "equipment.hammer.great", "socket": "weapon", "tip": .95, "left": "shaft", "range": (-.22, -.22), "single": True},
    "axe.great": {"item": "equipment.axe.great", "socket": "weapon", "tip": .9, "left": "shaft", "range": (-.22, -.22), "single": True},
    "sword.great": {"item": "equipment.sword.great", "socket": "weapon", "tip": .95, "left": "shaft", "range": (-.22, -.22)},
    "fist": {"socket": "fist", "left": "guard"},
    "bow": {"item": "equipment.bow.long", "socket": "bow", "side": "l", "tip": .62, "left": "fist"},
}
# A fist's strike point in the palm frame (+Y along the hand, +Z out of the palm): the front of the closed knuckles.
KNUCKLES = Vector((0, .1, .03))
# The free hands' default direction (+Y) and palm (+Z), right hand mirrored from the left; a guard fist's knuckles up.
FREE = {"l": ((-.3, -.6, .6), (-1, 0, 0)), "r": ((.3, -.6, .6), (1, 0, 0))}
GUARD = {"l": ((-.1, -.4, .9), (-1, 0, 0)), "r": ((.1, -.4, .9), (1, 0, 0))}
# The joint a shoulder strike lands with.
STRIKE_JOINTS = {"shoulder": "upperarm_r"}
SOCKET_IDS = {"weapon": "hand_r.weapon", "staff": "hand_r.staff", "shield": "hand_l.shield", "offhand": "hand_l.weapon", "shaft": "hand_l.staff",
              "bow": "hand_l.bow"}
SHAFT_REACH = (0, -.3, -.2)
# The height bands of a strike point above the ground (metres): low below the first, high above the second.
BANDS = (.7, 1.4)

# Blender armature axes: +X is the figure's left, -Y in front of it, +Z up; metres (the pelvis stands at about z 0.91,
# the shoulders at 1.43, the ground at 0). A positive yaw turns the chest to the figure's left; a positive pitch bends
# it forward; a positive roll leans it to its left; a positive neck tips the head down.
#
# A strike: ``kind`` (``body``, ``run`` or ``leap``, below), ``duration`` (a running strike lasts one ``Jog_Fwd_Loop``),
# ``contact`` (the fraction of the contact key) and ``keys`` (fraction, key): the right grip ``g``, the weapon's +Y
# ``b`` and the chest's ``yaw``, ``pitch``, ``roll`` and ``neck`` (0 when absent); the left hand's key ``l`` holds the
# shield (``g``, face ``f``, top ``t``), the off-hand dagger (``g``, blade ``b``) or the fist (``g``) and is held between
# the keys that name it. A staff key may also turn the staff's +Z (``z``).
SHIELD_GUARD = {"g": (.1, -.36, 1.22), "f": (-.15, -1, .05), "t": (.05, 0, 1)}
# #738: the dagger guard (as ``Dagger_Guard_Loop``): light and forward, the right dagger low ahead, point out, and the
# left up before the face, the chest bent over them.
DAGGER_GUARD = {"g": (-.13, -.4, 1.18), "b": (.15, -.9, .4), "yaw": -10, "pitch": 14, "neck": 6, "l": {"g": (.1, -.3, 1.3), "b": (-.45, -.55, .7)}}
# The same guard for a strike with the left dagger (``dagger.l``), which keys the right dagger as ``r``.
DAGGER_GUARD_L = {**DAGGER_GUARD["l"], "yaw": -10, "pitch": 14, "neck": 6, "r": {"g": DAGGER_GUARD["g"], "b": DAGGER_GUARD["b"]}}
# #815: on the run the chest leans forward over the guard, so the left dagger is held further out and lower, its point
# forward rather than up at the face, clear of the chest and hood.
DAGGER_RUN_GUARD = {**DAGGER_GUARD, "l": {"g": (.16, -.44, 1.24), "b": (-.35, -.8, .5)}}
# #711: a fist key may also turn the striking palm (``z``) and lift its elbow (``e``, the arm's pole); a left-handed strike
# (``hand: "l"``) keys the right hand as ``r``.
# #738: the mace guard (as ``Mace_Guard_Loop``): the head up and across before the chest, the left fist up beside it.
MACE_GUARD = {"g": (-.15, -.36, 1.24), "b": (.42, -.2, .88), "yaw": -6, "pitch": 9, "neck": 4, "l": {"g": (.15, -.38, 1.3)}}
# On the run the head leans forward over the guard, so the mace is held lower and further out from the face.
MACE_RUN_GUARD = {**MACE_GUARD, "g": (-.16, -.46, 1.16), "b": (.5, -.42, .76), "pitch": 6}
# The maul guard (as ``TwoHand_Guard_Loop`` and the keys that start and end ``TwoHand_Swing_A``).
MAUL_GUARD = {"g": (-.16, -.38, 1.02), "b": (.22, -.72, -.66), "yaw": -8, "pitch": 16, "neck": 6}
MAUL_RUN_GUARD = {**MAUL_GUARD, "g": (-.16, -.44, 1.06), "b": (.25, -.85, -.45), "pitch": 10}
# #823: the heavy run carries a great weapon upright before the right side of the chest, its head up over the right
# shoulder and the butt low before the belly, clear of the leaning chest and the driving knees.
HEAVY_RUN_GUARD = {"g": (-.22, -.46, 1.12), "b": (-.25, .05, .97), "yaw": -6, "pitch": 8, "neck": 4, "e": (-.8, .35, -.5)}
HEAVY_SWORD_GUARD = {"g": (-.26, -.6, 1.1), "b": (-.25, -.4, .88), "yaw": -6, "pitch": 8, "neck": 4, "e": (-.8, .35, -.5), "pl": (.8, .35, -.5)}
# #988: the trunk the two-handed families' right arm stays out of (``arm_solve``), as mmorpg's hurt skeleton draws it and
# src/combat-clip-checks.ts measures it (``TRUNK_CAPSULES``): the abdomen from the pelvis to spine_03 and the chest from
# there to the neck, with a centimetre to spare. A centimetre inside counts as only one degree past a joint limit, so the arm
# swings clear where the limits allow it and takes little of a limit for it (what the build then clamps would turn the
# weapon off its path).
TRUNK = {"sides": "r", "capsules": (("pelvis", "spine_03", .141), ("spine_03", "neck_01", .131)), "margin": .01, "weight": 1.0}
TRUNK_CLEAR = ("Spear_", "Staff_", "TwoHand_")
# The spear's leap keeps its arm as it was: the overhand plunge has no clear arm at the top of its wind-up, and weighing the
# trunk there only pushed the arm deeper elsewhere (reported, src/ranger-clips.ts `RANGER_ARM_REPORTED_CLIPS`).
TRUNK_SKIP = ("Spear_Jump_Strike",)
# The fists' guard (as ``Unarmed_Guard_Loop``): both fists up at the chin, knuckles up, the chest bent over them. A
# left-handed strike keys the left fist and holds the right as ``r``; a right-handed one the other way round.
FISTS = {"l": {"g": (.08, -.38, 1.55), "b": (-.3, -.25, .92), "z": (-1, 0, 0)}, "r": {"g": (-.08, -.34, 1.51), "b": (.3, -.25, .92), "z": (1, 0, 0)}}
FISTS_CHEST = {"yaw": -4, "pitch": 10, "neck": 8}
FISTS_L = {**FISTS["l"], "e": POLE["l"], **FISTS_CHEST, "r": FISTS["r"]}
FISTS_R = {**FISTS["r"], "e": POLE["r"], **FISTS_CHEST, "l": FISTS["l"]}
# The staff guard (as ``Staff_Guard_Loop``): the staff on a diagonal before the body, its head up toward the target over
# the left hand and its foot back and low beside the right hip.
STAFF_GUARD = {"g": (-.2, -.26, 1.06), "b": (.5, -.62, .6), "yaw": 8, "pitch": 10, "neck": 4}
# The bow guard (as ``Bow_Guard_Loop``): the bow upright before the left side of the chest like a short staff, its
# lower limb tipped forward clear of the legs, the right fist up at the chin.
BOW_GUARD = {"g": (.2, -.4, 1.22), "b": (.12, .08, .99), "yaw": 4, "pitch": 8, "neck": 4, "r": {"g": (-.12, -.3, 1.4)}}
STRIKES = {
    # #737 reference for the fast one-handed attacks: from the sword-and-shield guard the hips and chest coil right on
    # to the rear foot while the blade is cocked over the right shoulder and the shield pushed out; then the lead foot
    # steps in, the hips turn left ahead of the chest and the arm, and the blade cuts down across on a clean diagonal,
    # landing as the lead foot plants; it follows through low and wide of the left leg and returns to the guard.
    "Sword_Regular_A": {"weapon": "sword", "kind": "body", "duration": .9, "windup": .3, "contact": .44, "recovery": .6,
                        "plants": {"l": [(0, .3), (.44, .6), (.92, 1)], "r": [(0, 1)]}, "keys": [
        (0, {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6, "pz": -.02, "l": SHIELD_GUARD}),
        (.3, {"g": (-.3, .02, 1.5), "b": (-.2, .5, .84), "yaw": -25, "pitch": -2, "hy": -20, "py": .04, "pz": -.04,
              "l": {"g": (.14, -.42, 1.28), "f": (-.2, -1, .1), "t": (.05, 0, 1)}}),
        (.37, {"g": (-.2, -.3, 1.56), "b": (-.15, -.5, .85), "yaw": -5, "pitch": 4, "hy": 5, "py": -.04, "pz": -.05,
               "ly": -.12, "lz": .06}),
        (.44, {"g": (-.02, -.52, 1.4), "b": (.4, -.8, -.45), "yaw": 15, "pitch": 10, "hy": 25, "py": -.12, "pz": -.07,
               "ly": -.26, "lz": 0, "rh": 15, "rw": 15, "l": {"g": (.28, -.42, 1.16), "f": (-.2, -.98, 0), "t": (0, 0, 1)}}),
        (.55, {"g": (.12, -.38, .94), "b": (.62, -.4, -.65), "yaw": 22, "pitch": 14, "hy": 32, "py": -.13, "pz": -.08}),
        (.6, {"g": (.12, -.36, .94), "b": (.6, -.45, -.62), "yaw": 22, "pitch": 14, "hy": 32, "py": -.13, "pz": -.08}),
        (.8, {"g": (-.14, -.32, 1.1), "b": (.15, -.75, .6), "yaw": -2, "pitch": 6, "hy": 4, "py": -.03, "pz": -.03,
              "ly": -.08, "lz": .04, "rh": 4, "rw": 4, "l": SHIELD_GUARD}),
        (.92, {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6, "hy": 0, "py": 0, "pz": -.02,
               "ly": 0, "lz": 0, "rh": 0, "rw": 0}),
        (1, {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6}),
    ]},
    # #738: the counter is a flat backhand that answers the forehand. The blade comes up and across to chamber over the
    # left shoulder while the hips turn left and the shield drops out of its way; then the right heel turns out, the
    # hips drive right ahead of the chest and the blade sweeps flat across at head height, edge first. It carries on
    # wide of the right side and comes back over the top into the guard.
    "Sword_Regular_B": {"weapon": "sword", "kind": "body", "duration": .8, "windup": .3, "contact": .42, "recovery": .58,
                        "plants": {"l": [(0, 1)], "r": [(0, 1)]}, "keys": [
        (0, {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6, "pz": -.02, "l": SHIELD_GUARD}),
        (.16, {"g": (-.06, -.4, 1.36), "b": (.3, -.45, .84), "yaw": 6, "pitch": 4, "hy": 8, "pz": -.04,
               "l": {"g": (.24, -.3, 1.04), "f": (.2, -1, 0), "t": (0, 0, 1)}}),
        (.3, {"g": (.06, -.34, 1.46), "b": (.7, .45, .55), "yaw": 22, "pitch": 0, "neck": -2, "hy": 20, "px": .03, "py": .02, "pz": -.06,
              "l": {"g": (.3, -.22, .98), "f": (.45, -.9, 0), "t": (0, 0, 1)}}),
        (.36, {"g": (-.02, -.46, 1.44), "b": (.55, -.6, .58), "yaw": 6, "pitch": 4, "neck": -1, "hy": 4, "px": .01, "py": -.04, "pz": -.07,
               "rh": 10, "rw": -10}),
        (.42, {"g": (-.12, -.56, 1.36), "b": (-.2, -.97, .08), "yaw": -16, "pitch": 8, "neck": 0, "hy": -20, "px": -.03, "py": -.08, "pz": -.08,
               "rh": 18, "rw": -22, "l": {"g": (.34, -.2, 1.1), "f": (.6, -.8, 0), "t": (0, 0, 1)}}),
        (.52, {"g": (-.36, -.32, 1.3), "b": (-.9, -.38, .1), "yaw": -28, "pitch": 8, "hy": -30, "px": -.04, "py": -.07, "pz": -.09,
               "rh": 20, "rw": -28}),
        (.58, {"g": (-.38, -.28, 1.3), "b": (-.92, -.3, .14), "yaw": -29, "pitch": 8, "hy": -31, "px": -.04, "py": -.07, "pz": -.09}),
        (.76, {"g": (-.3, -.24, 1.36), "b": (-.3, -.4, .87), "yaw": -14, "pitch": 6, "hy": -10, "px": -.01, "py": -.02, "pz": -.04,
               "rh": 6, "rw": -6, "l": SHIELD_GUARD}),
        (.9, {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6, "hy": 0, "px": 0, "py": 0, "pz": -.02, "rh": 0, "rw": 0}),
        (1, {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6}),
    ]},
    # #738: the heavy strike is a stepping vertical chop. The weight sinks back on to the rear leg and the blade goes up
    # and back over the head, held a beat at the top with the shield high; then the lead foot drives a long step, the
    # body drops into it and the blade comes straight down the centre line, landing as the foot plants. It follows
    # through low outside the right leg, the body stays down a moment under it, then heaves back into the guard.
    "Sword_Regular_C": {"weapon": "sword", "kind": "body", "duration": 1.2, "windup": .4, "contact": .5, "recovery": .66,
                        "plants": {"l": [(0, .4), (.5, .72), (.94, 1)], "r": [(0, 1)]}, "keys": [
        (0, {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6, "pz": -.02, "l": SHIELD_GUARD}),
        (.2, {"g": (-.26, -.06, 1.58), "b": (-.15, .25, .96), "yaw": -14, "pitch": -4, "neck": -3, "hy": -10, "py": .05, "pz": -.05,
              "l": {"g": (.14, -.44, 1.3), "f": (-.2, -1, .15), "t": (.05, 0, 1)}}),
        (.34, {"g": (-.24, .02, 1.76), "b": (-.06, .82, .56), "yaw": -16, "pitch": -10, "neck": -6, "hy": -14, "hp": -5, "py": .09, "pz": -.08}),
        (.4, {"g": (-.23, .04, 1.77), "b": (-.06, .85, .52), "yaw": -16, "pitch": -11, "neck": -6, "hy": -15, "hp": -6, "py": .1, "pz": -.08}),
        (.45, {"g": (-.2, -.36, 1.74), "b": (-.02, -.3, .95), "yaw": -6, "pitch": 0, "neck": -3, "hy": -4, "hp": 2, "py": -.06, "pz": -.08,
               "ly": -.2, "lz": .07, "rh": 10}),
        (.5, {"g": (-.14, -.66, 1.2), "b": (.0, -.92, -.4), "yaw": 4, "pitch": 12, "neck": 2, "hy": 8, "hp": 12, "py": -.22, "pz": -.17,
              "ly": -.4, "lz": 0, "rh": 26, "l": {"g": (.48, -.4, 1.0), "f": (.75, -.65, 0), "t": (0, 0, 1)}}),
        (.6, {"g": (-.24, -.34, .98), "b": (-.4, -.3, -.87), "yaw": 6, "pitch": 24, "neck": 4, "hy": 12, "hp": 16, "py": -.23, "pz": -.2, "rh": 28}),
        (.72, {"g": (-.25, -.32, .98), "b": (-.42, -.28, -.86), "yaw": 6, "pitch": 23, "neck": 4, "hy": 12, "hp": 15, "py": -.23, "pz": -.2, "rh": 28}),
        (.86, {"g": (-.2, -.3, 1.14), "b": (-.05, -.65, .76), "yaw": -2, "pitch": 10, "neck": 2, "hy": 3, "hp": 4, "py": -.08, "pz": -.06,
               "ly": -.14, "lz": .05, "rh": 8, "l": {"g": (.36, -.4, 1.12), "f": (.45, -.9, 0), "t": (0, 0, 1)}}),
        (.94, {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6, "neck": 0, "hy": 0, "hp": 0, "py": 0, "pz": -.02,
               "ly": 0, "lz": 0, "rh": 0, "l": SHIELD_GUARD}),
        (1, {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6}),
    ]},
    # A forehand diagonal cut on the run: the blade cocked back over the right shoulder, held, then driven down across
    # the body at chest height as the right foot strikes the ground. #738: the clip starts at once from a low carry,
    # not the run's raised blade, and the shield swings out to the left as the blade drives across, the arms working
    # against each other, so the shield never hides the cut from behind.
    "Sword_Run_Strike": {"weapon": "sword", "kind": "run", "guard": "Sword_Idle", "windup": .42, "contact": .55, "recovery": .68, "keys": [
        (0, {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6, "l": SHIELD_GUARD}),
        (.16, {"g": (-.3, -.1, 1.36), "b": (-.3, .2, .93), "yaw": -20, "pitch": 2}),
        (.42, {"g": (-.36, .04, 1.54), "b": (-.35, .55, .76), "yaw": -34, "pitch": -4, "l": {"g": (.14, -.42, 1.28), "f": (-.2, -1, .1), "t": (.05, 0, 1)}}),
        (.49, {"g": (-.28, -.38, 1.44), "b": (-.15, -.45, .88), "yaw": -10, "pitch": 4}),
        (.55, {"g": (-.06, -.5, 1.2), "b": (.36, -.9, -.22), "yaw": 16, "pitch": 12, "l": {"g": (.42, -.12, 1.22), "f": (.8, -.55, .1), "t": (0, 0, 1)}}),
        (.68, {"g": (.04, -.4, 1.0), "b": (.5, -.6, -.6), "yaw": 26, "pitch": 14, "l": {"g": (.42, -.2, 1.12), "f": (.75, -.65, .1), "t": (0, 0, 1)}}),
        (.84, {"g": (-.14, -.32, 1.08), "b": (.15, -.75, .6), "yaw": 0, "pitch": 6, "l": SHIELD_GUARD}),
        (.94, {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6}),
        (1, {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6}),
    ]},
    # #738: the sword's leap is a slash. In the air the body coils right and the blade is cocked high over the right
    # shoulder, the shield out ahead; the feet reach down, and as they touch the hips and chest unwind and the blade cuts
    # down across on the diagonal, landing a frame after the feet. The knees take the landing (0.2 m), the blade
    # follows through low past the left leg, and the body rises straight back into the sword-and-shield guard.
    "Sword_Jump_Strike": {"weapon": "sword", "kind": "leap", "duration": 1.0, "tuck": .22, "touch": .42, "windup": .32,
                          "contact": .45, "recovery": .6, "guard": "Sword_Idle", "keys": [
        (0, {"g": (-.22, -.2, 1.42), "b": (-.1, -.3, .95), "yaw": -8, "pitch": 0, "l": SHIELD_GUARD, "lz": .28, "rz": .24, "ly": .02}),
        (.32, {"g": (-.32, .04, 1.62), "b": (-.3, .48, .82), "yaw": -30, "pitch": -6, "neck": -6, "hy": -12,
               "l": {"g": (.14, -.44, 1.3), "f": (-.2, -1, .1), "t": (.05, 0, 1)}}),
        (.38, {"g": (-.24, -.24, 1.62), "b": (-.18, -.4, .9), "yaw": -10, "pitch": 2, "neck": -2, "hy": -4}),
        (.42, {"g": (-.1, -.46, 1.44), "b": (.22, -.9, .2), "yaw": 6, "pitch": 8, "hy": 10, "pz": .02, "lz": 0, "rz": 0, "ly": 0}),
        (.45, {"g": (-.02, -.52, 1.32), "b": (.42, -.8, -.42), "yaw": 16, "pitch": 14, "hy": 22, "hp": 6, "pz": -.12, "rh": 8,
               "l": {"g": (.32, -.36, 1.12), "f": (.4, -.92, 0), "t": (0, 0, 1)}}),
        (.53, {"g": (.12, -.36, .96), "b": (.6, -.42, -.66), "yaw": 24, "pitch": 20, "hy": 30, "hp": 12, "pz": -.2, "rh": 12}),
        (.6, {"g": (.12, -.35, .97), "b": (.6, -.44, -.65), "yaw": 23, "pitch": 19, "hy": 29, "hp": 11, "pz": -.19}),
        (.78, {"g": (-.14, -.32, 1.1), "b": (.15, -.75, .6), "yaw": -2, "pitch": 7, "hy": 4, "hp": 2, "pz": -.05, "rh": 2, "l": SHIELD_GUARD}),
        (.9, {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6, "hy": 0, "hp": 0, "pz": -.02, "rh": 0}),
        (1, {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6}),
    ]},
    # #738: the mace's overhand blow. From the mace guard the knees load and the hips coil right on to the rear leg while
    # the mace goes up behind the right shoulder, its head hanging back, the left fist out ahead; a beat at the top, then
    # the lead foot steps in, the hips fire left ahead of the chest, the left fist pulls back to the hip against the
    # swing and the head comes over and down on to the target at chest height. Its weight carries it on low past the
    # left knee, the body sinking with it, and the recovery lifts back into the guard.
    "Mace_Swing_A": {"weapon": "mace", "kind": "body", "duration": .9, "windup": .33, "contact": .444, "recovery": .64,
                     "plants": {"l": [(0, .33), (.444, .66), (.94, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**MACE_GUARD, "pz": -.02}),
        (.12, {"g": (-.3, -.3, 1.34), "b": (-.5, -.4, .77), "yaw": -14, "pitch": 4, "neck": 3, "hy": -10, "py": .02, "pz": -.04}),
        (.26, {"g": (-.3, .06, 1.56), "b": (-.15, .6, .78), "yaw": -26, "pitch": -3, "neck": 2, "hy": -22, "py": .05, "pz": -.06,
               "l": {"g": (.18, -.46, 1.3)}}),
        (.33, {"g": (-.3, .08, 1.58), "b": (-.15, .62, .77), "yaw": -28, "pitch": -4, "neck": 2, "hy": -24, "py": .05, "pz": -.07}),
        (.4, {"g": (-.22, -.26, 1.62), "b": (-.05, -.4, .9), "yaw": -8, "pitch": 4, "neck": 3, "hy": 2, "py": -.05, "pz": -.08,
              "ly": -.14, "lz": .06}),
        (.444, {"g": (-.08, -.56, 1.24), "b": (.15, -.85, -.5), "yaw": 14, "pitch": 14, "neck": 4, "hy": 24, "hp": 6, "py": -.14, "pz": -.12,
               "ly": -.28, "lz": 0, "rh": 16, "rw": 16, "l": {"g": (.24, -.1, 1.08)}}),
        (.56, {"g": (.04, -.5, .94), "b": (.3, -.42, -.86), "yaw": 22, "pitch": 20, "hy": 30, "hp": 9, "py": -.15, "pz": -.14}),
        (.64, {"g": (.04, -.49, .95), "b": (.3, -.43, -.85), "yaw": 22, "pitch": 19, "hy": 30, "hp": 9, "py": -.15, "pz": -.14}),
        (.84, {"g": (-.15, -.36, 1.18), "b": (.3, -.3, .9), "yaw": -2, "pitch": 9, "hy": 4, "hp": 2, "py": -.03, "pz": -.04,
               "ly": -.08, "lz": .04, "rh": 4, "rw": 4, "l": MACE_GUARD["l"]}),
        (.94, {**MACE_GUARD, "hy": 0, "hp": 0, "py": 0, "pz": -.02, "ly": 0, "lz": 0, "rh": 0, "rw": 0}),
        (1, MACE_GUARD),
    ]},
    # #738: the backhand answers the overhand. The mace lifts before the chest and goes across to chamber over the left
    # shoulder while the hips turn left and the left fist tucks in, held a beat; then the right heel turns out, the hips
    # drive right ahead of the chest and the head sweeps across at head height and on, wide of the right side, dragging
    # the chest round after it; the recovery comes back over the top into the guard.
    "Mace_Swing_B": {"weapon": "mace", "kind": "body", "duration": .9, "windup": .38, "contact": .5, "recovery": .66,
                     "plants": {"l": [(0, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**MACE_GUARD, "pz": -.02}),
        (.18, {"g": (-.04, -.42, 1.38), "b": (.4, -.3, .86), "yaw": 6, "pitch": 5, "neck": 3, "hy": 8, "pz": -.04, "l": {"g": (.2, -.3, 1.16)}}),
        (.33, {"g": (.08, -.32, 1.48), "b": (.7, .5, .5), "yaw": 24, "pitch": 0, "neck": 0, "hy": 22, "px": .03, "py": .02, "pz": -.07,
               "l": {"g": (.18, -.22, 1.1)}}),
        (.38, {"g": (.09, -.3, 1.5), "b": (.7, .52, .48), "yaw": 25, "pitch": 0, "neck": 0, "hy": 23, "px": .03, "py": .02, "pz": -.07}),
        (.44, {"g": (-.02, -.48, 1.44), "b": (.55, -.6, .58), "yaw": 6, "pitch": 4, "neck": 1, "hy": 4, "px": .01, "py": -.04, "pz": -.08,
               "rh": 10, "rw": -10}),
        (.5, {"g": (-.16, -.56, 1.34), "b": (-.3, -.95, -.05), "yaw": -16, "pitch": 8, "neck": 2, "hy": -22, "px": -.03, "py": -.08, "pz": -.1,
              "rh": 18, "rw": -24, "l": {"g": (.26, -.04, 1.12)}}),
        (.6, {"g": (-.38, -.3, 1.2), "b": (-.9, -.3, -.3), "yaw": -30, "pitch": 10, "hy": -32, "px": -.04, "py": -.07, "pz": -.11,
              "rh": 20, "rw": -28}),
        (.66, {"g": (-.39, -.28, 1.2), "b": (-.9, -.28, -.32), "yaw": -31, "pitch": 10, "hy": -33, "px": -.04, "py": -.07, "pz": -.11}),
        (.84, {"g": (-.26, -.3, 1.28), "b": (0, -.4, .92), "yaw": -14, "pitch": 7, "neck": 3, "hy": -10, "px": -.01, "py": -.02, "pz": -.05,
               "rh": 6, "rw": -6, "l": MACE_GUARD["l"]}),
        (.94, {**MACE_GUARD, "hy": 0, "px": 0, "py": 0, "pz": -.02, "rh": 0, "rw": 0}),
        (1, MACE_GUARD),
    ]},
    # #738: an overhand smash on the run from the mace guard and back to it: the mace swung up behind the right shoulder
    # on the stride, the left fist reaching ahead, then brought over and down at chest height as the right foot lands,
    # the fist pulled back against it, the head's weight carrying it low before it comes back up to the guard.
    "Mace_Run_Strike": {"weapon": "mace", "kind": "run", "guard": "Mace_Guard_Loop", "windup": .42, "contact": .55, "recovery": .68, "keys": [
        (0, MACE_RUN_GUARD),
        (.16, {"g": (-.28, -.06, 1.42), "b": (-.55, -.05, .83), "yaw": -18, "pitch": 3}),
        (.42, {"g": (-.3, .06, 1.58), "b": (-.12, .62, .77), "yaw": -32, "pitch": -4, "l": {"g": (.2, -.46, 1.28)}}),
        (.49, {"g": (-.28, -.3, 1.58), "b": (-.04, -.42, .9), "yaw": -10, "pitch": 4}),
        (.55, {"g": (-.08, -.56, 1.22), "b": (.15, -.85, -.5), "yaw": 14, "pitch": 14, "l": {"g": (.26, -.06, 1.1)}}),
        (.68, {"g": (.02, -.42, .96), "b": (.3, -.42, -.86), "yaw": 24, "pitch": 18}),
        (.84, {"g": (-.18, -.42, 1.16), "b": (.3, -.4, .87), "yaw": -2, "pitch": 9, "l": MACE_GUARD["l"]}),
        (.94, MACE_RUN_GUARD),
        (1, MACE_RUN_GUARD),
    ]},
    # #738: the mace's leap is a hammer slam. In the air the mace goes up behind the head in the fist, the left fist out
    # ahead; as the feet touch the body drops on to the blow and the head is slammed down low ahead, the knees taking
    # 0.3 m and the chest over it; a beat down there, then the body heaves up into the mace guard.
    "Mace_Jump_Strike": {"weapon": "mace", "kind": "leap", "duration": 1.0, "tuck": .22, "touch": .42, "windup": .36,
                         "contact": .46, "recovery": .62, "guard": "Mace_Guard_Loop", "keys": [
        (0, {"g": (-.2, -.1, 1.5), "b": (.1, .2, .97), "yaw": -6, "pitch": -2, "l": {"g": (.18, -.36, 1.36)}, "lz": .28, "rz": .24, "ly": .02}),
        (.32, {"g": (-.2, .1, 1.78), "b": (-.02, .7, .71), "yaw": -10, "pitch": -12, "neck": -8, "hy": -6, "l": {"g": (.2, -.42, 1.5)}}),
        (.36, {"g": (-.19, .06, 1.8), "b": (-.02, .6, .8), "yaw": -9, "pitch": -11, "neck": -8, "hy": -5}),
        (.42, {"g": (-.14, -.36, 1.62), "b": (0, -.5, .87), "yaw": -2, "pitch": 4, "neck": -4, "hy": 0, "pz": .02, "lz": 0, "rz": 0, "ly": 0}),
        (.46, {"g": (-.08, -.52, 1.0), "b": (.04, -.62, -.78), "yaw": 6, "pitch": 24, "neck": -4, "hy": 6, "hp": 12, "pz": -.2, "rh": 8,
               "l": {"g": (.26, -.08, 1.08)}}),
        (.54, {"g": (-.08, -.48, .8), "b": (.04, -.4, -.92), "yaw": 6, "pitch": 32, "neck": -8, "hy": 8, "hp": 18, "pz": -.3, "rh": 12}),
        (.62, {"g": (-.08, -.48, .81), "b": (.04, -.41, -.91), "yaw": 6, "pitch": 31, "neck": -8, "hy": 8, "hp": 17, "pz": -.29, "rh": 12}),
        (.8, {"g": (-.15, -.38, 1.16), "b": (.35, -.25, .9), "yaw": -4, "pitch": 11, "neck": 2, "hy": 0, "hp": 3, "pz": -.06, "rh": 2,
              "l": MACE_GUARD["l"]}),
        (.92, {**MACE_GUARD, "hp": 0, "pz": -.02, "rh": 0}),
        (1, MACE_GUARD),
    ]},
    # #738: the Rogue's dagger attacks (were adapters/blender/dagger_clips.py's upper-body arm swings from
    # ``Dagger_Idle_Loop``) are full body from the dagger guard back to it: short quick steps, the hips driving each
    # blade over a short range and the other dagger working against it. The stab: the right dagger drawn back to the
    # hip as the weight sinks on to the rear leg, then the lead foot slips in, the hips snap left and the point goes
    # straight in at the chest, the left dagger pulled back across the body; out again as fast.
    "Dagger_Stab_R": {"weapon": "dagger", "kind": "body", "duration": .5, "windup": .3, "contact": .44, "recovery": .6,
                      "plants": {"l": [(0, .3), (.44, .6), (.92, 1)], "r": [(0, 1)]}, "keys": [
        (0, DAGGER_GUARD),
        (.3, {"g": (-.24, -.12, 1.1), "b": (.06, -.92, .4), "yaw": -16, "pitch": 12, "hy": -10, "py": .03, "pz": -.03,
              "l": {"g": (.12, -.36, 1.32), "b": (-.4, -.6, .7)}}),
        (.44, {"g": (-.08, -.66, 1.24), "b": (.03, -1, .06), "yaw": 16, "pitch": 16, "hy": 14, "py": -.09, "pz": -.05, "ly": -.15,
               "rh": 12, "rw": 12, "l": {"g": (.15, -.2, 1.24), "b": (-.3, -.5, .8)}}),
        (.6, {"g": (-.1, -.62, 1.2), "b": (.04, -1, .1), "yaw": 15, "pitch": 16, "hy": 13, "py": -.09, "pz": -.05}),
        (.8, {"g": (-.13, -.46, 1.18), "b": (.14, -.92, .36), "yaw": -6, "pitch": 14, "hy": 2, "py": -.02, "pz": -.03, "ly": -.04,
              "rh": 3, "rw": 3, "l": DAGGER_GUARD["l"]}),
        (.92, {**DAGGER_GUARD, "hy": 0, "py": 0, "pz": 0, "ly": 0, "rh": 0, "rw": 0}),
        (1, DAGGER_GUARD),
    ]},
    # #738: the off-hand slash: the left dagger wound up high over the left shoulder as the hips coil left, then the
    # right heel turns out, the hips drive right ahead of the chest and the blade cuts down across the front on a short
    # diagonal, edge first, the right dagger tucked back at the hip; it carries on low to the right and snaps back up.
    "Dagger_Slash_L": {"weapon": "dagger.l", "kind": "body", "duration": .5, "windup": .3, "contact": .44, "recovery": .6,
                       "plants": {"l": [(0, .3), (.44, .6), (.92, 1)], "r": [(0, 1)]}, "keys": [
        (0, DAGGER_GUARD_L),
        (.3, {"g": (.32, -.12, 1.46), "b": (.45, -.35, .82), "yaw": 20, "pitch": 8, "hy": 14, "py": .02, "pz": -.03,
              "r": {"g": (-.2, -.28, 1.1), "b": (.1, -.92, .36)}}),
        (.44, {"g": (.02, -.56, 1.26), "b": (-.72, -.68, .12), "yaw": -14, "pitch": 14, "hy": -14, "py": -.08, "pz": -.05, "ly": -.1,
               "rh": 12, "rw": -14}),
        (.56, {"g": (-.18, -.4, 1.06), "b": (-.62, .12, -.78), "yaw": -24, "pitch": 16, "hy": -22, "py": -.08, "pz": -.06}),
        (.6, {"g": (-.18, -.4, 1.07), "b": (-.62, .1, -.78), "yaw": -24, "pitch": 16, "hy": -22, "py": -.08, "pz": -.06}),
        (.8, {"g": (.08, -.36, 1.24), "b": (-.4, -.6, .7), "yaw": -8, "pitch": 14, "hy": -4, "py": -.02, "pz": -.02, "ly": -.03,
              "rh": 3, "rw": -3, "r": DAGGER_GUARD_L["r"]}),
        (.92, {**DAGGER_GUARD_L, "hy": 0, "py": 0, "pz": 0, "ly": 0, "rh": 0, "rw": 0}),
        (1, DAGGER_GUARD_L),
    ]},
    # #738: the double stab: the right dagger in at the chest on a short step, pulled back to the hip as the left one
    # cocks, then the left in on a second, longer step, the hips snapping back the other way; back out into the guard.
    "Dagger_Sinister": {"weapon": "dagger", "kind": "body", "duration": .7, "windup": .18, "contact": .32, "recovery": .72,
                        "plants": {"l": [(0, .18), (.32, .44), (.58, .72), (.94, 1)], "r": [(0, 1)]}, "keys": [
        (0, DAGGER_GUARD),
        (.18, {"g": (-.24, -.12, 1.12), "b": (.06, -.92, .4), "yaw": -14, "pitch": 12, "hy": -8, "py": .02, "pz": -.03,
               "l": {"g": (.12, -.36, 1.32), "b": (-.4, -.6, .7)}}),
        (.32, {"g": (-.08, -.64, 1.24), "b": (.03, -1, .06), "yaw": 16, "pitch": 16, "hy": 12, "py": -.07, "pz": -.04, "ly": -.1,
               "rh": 10, "rw": 10, "l": {"g": (.16, -.2, 1.24), "b": (-.3, -.5, .8)}}),
        (.44, {"g": (-.22, -.22, 1.12), "b": (.08, -.94, .34), "yaw": 2, "pitch": 14, "hy": 0, "py": -.06, "pz": -.04, "ly": -.1,
               "rh": 6, "rw": 6, "l": {"g": (.24, -.12, 1.22), "b": (-.06, -.92, .4)}}),
        (.58, {"g": (-.2, -.3, 1.12), "b": (.1, -.92, .36), "yaw": -18, "pitch": 18, "hy": -14, "py": -.11, "pz": -.06, "ly": -.16,
               "rh": 14, "rw": -8, "l": {"g": (.08, -.66, 1.24), "b": (-.03, -1, .06)}}),
        (.72, {"g": (-.2, -.3, 1.13), "b": (.1, -.92, .36), "yaw": -16, "pitch": 17, "hy": -12, "py": -.1, "pz": -.06,
               "l": {"g": (.09, -.62, 1.24), "b": (-.04, -1, .1)}}),
        (.88, {"g": (-.14, -.42, 1.17), "b": (.14, -.92, .38), "yaw": -10, "pitch": 15, "hy": -2, "py": -.02, "pz": -.02, "ly": -.04,
               "rh": 3, "rw": -2, "l": DAGGER_GUARD["l"]}),
        (.94, {**DAGGER_GUARD, "hy": 0, "py": 0, "pz": 0, "ly": 0, "rh": 0, "rw": 0}),
        (1, DAGGER_GUARD),
    ]},
    # #738: the coat: the left dagger turned up before the chest as the vial, the right blade laid across it and drawn
    # back to the right, then cocked high over the right shoulder with the hips coiled, a short step and the hips firing
    # left as it slashes down across, carried on low past the left hip; back up into the guard.
    "Dagger_Poison": {"weapon": "dagger", "kind": "body", "duration": .9, "windup": .5, "contact": .62, "recovery": .8,
                      "plants": {"l": [(0, .5), (.62, .8), (.97, 1)], "r": [(0, 1)]}, "keys": [
        (0, DAGGER_GUARD),
        (.15, {"g": (-.03, -.38, 1.27), "b": (.95, -.2, .2), "yaw": -2, "pitch": 14, "pz": -.02,
               "l": {"g": (.06, -.34, 1.18), "b": (-.15, -.35, .92), "e": (0, -1, 0)}}),
        (.33, {"g": (-.2, -.36, 1.26), "b": (.95, -.2, .2), "yaw": -4, "pitch": 14, "pz": -.02}),
        # Out round the right side, so the point never passes the face on its way up.
        (.42, {"g": (-.34, -.26, 1.3), "b": (-.8, -.25, .55), "yaw": -12, "pitch": 10, "hy": -8, "py": .02, "pz": -.03}),
        (.5, {"g": (-.32, -.04, 1.42), "b": (-.55, .35, .76), "yaw": -18, "pitch": 6, "hy": -14, "py": .03, "pz": -.04,
              "l": {"g": (.18, -.34, 1.26), "b": (-.4, -.6, .7)}}),
        (.62, {"g": (-.02, -.58, 1.2), "b": (.7, -.7, .1), "yaw": 18, "pitch": 16, "hy": 16, "py": -.09, "pz": -.06, "ly": -.13,
               "rh": 12, "rw": 14, "l": {"g": (.2, -.16, 1.18), "b": (-.3, -.5, .8)}}),
        (.74, {"g": (.18, -.38, 1.02), "b": (.55, .1, -.83), "yaw": 26, "pitch": 18, "hy": 22, "py": -.1, "pz": -.07}),
        (.8, {"g": (.18, -.38, 1.03), "b": (.55, .08, -.83), "yaw": 26, "pitch": 18, "hy": 22, "py": -.1, "pz": -.07}),
        (.92, {"g": (-.1, -.42, 1.16), "b": (.2, -.9, .38), "yaw": -6, "pitch": 15, "hy": 2, "py": -.02, "pz": -.02, "ly": -.03,
               "rh": 2, "rw": 2, "l": DAGGER_GUARD["l"]}),
        (.97, {**DAGGER_GUARD, "hy": 0, "py": 0, "pz": 0, "ly": 0, "rh": 0, "rw": 0}),
        (1, DAGGER_GUARD),
    ]},
    # #738: the gouge: the right dagger turned point down so the pommel leads, drawn back by the ear on a sink, then a
    # short step and the hips snapping left drive the pommel up into the face; straight back into the guard.
    "Dagger_Gouge": {"weapon": "dagger", "tip": -.08, "kind": "body", "duration": .6, "windup": .3, "contact": .42, "recovery": .58,
                     "plants": {"l": [(0, .3), (.42, .58), (.92, 1)], "r": [(0, 1)]}, "keys": [
        (0, DAGGER_GUARD),
        (.15, {"g": (-.22, -.3, 1.24), "b": (.2, -.3, -.93), "yaw": -8, "pitch": 10, "pz": -.02}),
        (.3, {"g": (-.26, -.1, 1.34), "b": (.08, .4, -.91), "yaw": -16, "pitch": 6, "hy": -10, "py": .03, "pz": -.03,
               "l": {"g": (.12, -.36, 1.32), "b": (-.4, -.6, .7)}}),
        (.42, {"g": (-.06, -.6, 1.5), "b": (0, .35, -.94), "yaw": 20, "pitch": 6, "neck": -2, "hy": 14, "py": -.08, "pz": -.03, "ly": -.13,
               "rh": 12, "rw": 12, "l": {"g": (.15, -.2, 1.26), "b": (-.3, -.5, .8)}}),
        (.58, {"g": (-.08, -.56, 1.46), "b": (0, .32, -.95), "yaw": 18, "pitch": 6, "neck": -2, "hy": 12, "py": -.08, "pz": -.03}),
        (.72, {"g": (-.2, -.36, 1.22), "b": (.2, -.3, -.93), "yaw": -4, "pitch": 12, "neck": 2, "hy": 2, "py": -.02, "pz": -.02,
               "ly": -.04, "rh": 3, "rw": 3, "l": DAGGER_GUARD["l"]}),
        (.92, {**DAGGER_GUARD, "hy": 0, "py": 0, "pz": 0, "ly": 0, "rh": 0, "rw": 0}),
        (1, DAGGER_GUARD),
    ]},
    # #738: a quick in-and-out stab on the run from the dagger guard and back to it: the right dagger drawn back to the
    # hip on the stride while the left comes up before the face, then snapped out at the belly as the right foot
    # strikes, the left pulled back against it, and straight back into the guard. #815: the left dagger stays out
    # ahead of the leaning chest (``DAGGER_RUN_GUARD``), so it never passes into the chest or the hood.
    "Dagger_Run_Strike": {"weapon": "dagger", "kind": "run", "guard": "Dagger_Guard_Loop", "windup": .42, "contact": .55, "recovery": .64,
                          "keys": [
        (0, DAGGER_RUN_GUARD),
        (.2, {"g": (-.2, -.28, 1.12), "b": (.1, -.92, .36), "yaw": -16, "pitch": 12}),
        (.42, {"g": (-.26, -.06, 1.08), "b": (.05, -.96, .26), "yaw": -28, "pitch": 10, "l": {"g": (.08, -.36, 1.36), "b": (-.4, -.6, .7)}}),
        (.55, {"g": (-.08, -.62, 1.14), "b": (.04, -1, .04), "yaw": 18, "pitch": 18, "l": {"g": (.2, -.32, 1.16), "b": (-.3, -.8, .5)}}),
        (.64, {"g": (-.08, -.6, 1.14), "b": (.04, -1, .04), "yaw": 17, "pitch": 18}),
        (.82, {"g": (-.14, -.42, 1.17), "b": (.14, -.92, .36), "yaw": -6, "pitch": 15, "l": DAGGER_RUN_GUARD["l"]}),
        (.92, DAGGER_RUN_GUARD),
        (1, DAGGER_RUN_GUARD),
    ]},
    # #738: the daggers' leap is a stab. In the air both daggers go up over the shoulders, points back; as the feet
    # touch they are driven down together into a target before the knees, the knees taking a short 0.18 m, and the
    # body springs straight back up into the light dagger guard.
    "Dagger_Jump_Strike": {"weapon": "dagger", "kind": "leap", "duration": .9, "tuck": .24, "touch": .48, "windup": .41, "contact": .52,
                           "recovery": .6, "guard": "Dagger_Guard_Loop", "keys": [
        (0, {"g": (-.2, -.3, 1.36), "b": (.05, -.6, .8), "yaw": -6, "pitch": 4, "l": {"g": (.2, -.3, 1.36), "b": (-.05, -.6, .8)},
             "lz": .28, "rz": .24, "ly": .02}),
        (.36, {"g": (-.24, -.08, 1.7), "b": (-.1, .3, .95), "yaw": -4, "pitch": -8, "neck": -6, "l": {"g": (.24, -.08, 1.7), "b": (.1, .3, .95)}}),
        (.41, {"g": (-.24, -.07, 1.71), "b": (-.1, .32, .94), "yaw": -4, "pitch": -8, "neck": -6}),
        (.48, {"g": (-.2, -.4, 1.42), "b": (0, -.9, .44), "yaw": 0, "pitch": 6, "neck": -2, "pz": .02, "lz": 0, "rz": 0, "ly": 0,
               "l": {"g": (.2, -.4, 1.42), "b": (0, -.9, .44)}}),
        (.52, {"g": (-.13, -.5, 1.0), "b": (0, -.55, -.83), "yaw": 4, "pitch": 22, "neck": 2, "hp": 10, "pz": -.15, "rh": 6,
               "l": {"g": (.13, -.5, 1.0), "b": (0, -.55, -.83)}}),
        (.58, {"g": (-.13, -.48, .94), "b": (0, -.5, -.86), "yaw": 4, "pitch": 26, "neck": 0, "hp": 12, "pz": -.18, "rh": 8}),
        (.62, {"g": (-.13, -.48, .95), "b": (0, -.5, -.86), "yaw": 4, "pitch": 25, "neck": 0, "hp": 11, "pz": -.17, "rh": 8}),
        (.8, {"g": (-.13, -.42, 1.14), "b": (.14, -.9, .4), "yaw": -6, "pitch": 16, "neck": 4, "hp": 3, "pz": -.04, "rh": 2,
              "l": DAGGER_GUARD["l"]}),
        (.9, {**DAGGER_GUARD, "hp": 0, "pz": -.02, "rh": 0}),
        (1, DAGGER_GUARD),
    ]},
    # #738: a rotational swing on the run from the staff guard and back to it: the hips and chest wind right as the head
    # swings back past the right shoulder on the stride, then the right hand pushes and the left pulls, sweeping the head
    # round flat at the ribs as the right foot strikes, and the staff comes back over into the guard.
    "Staff_Run_Strike": {"weapon": "staff", "tip": .95, "kind": "run", "guard": "Staff_Guard_Loop", "windup": .42, "contact": .55,
                         "recovery": .68, "keys": [
        (0, STAFF_GUARD),
        (.2, {"g": (-.26, -.32, 1.2), "b": (-.6, .5, .62), "yaw": -18, "pitch": 6}),
        (.42, {"g": (-.26, -.3, 1.2), "b": (-.75, .5, .43), "yaw": -32, "pitch": 4}),
        # #918: the sweep rises: the staff comes round steep with the right hand further out and ahead, so its foot passes
        # low before the right knee instead of through the hips.
        (.49, {"g": (-.4, -.52, 1.18), "b": (-.6, -.3, .74), "yaw": -6, "pitch": 6}),
        (.55, {"g": (-.4, -.54, 1.1), "b": (.35, -.93, .12), "yaw": 14, "pitch": 10}),
        (.68, {"g": (-.24, -.5, 1.06), "b": (.85, -.5, .2), "yaw": 26, "pitch": 10}),
        (.84, {"g": (-.16, -.3, 1.08), "b": (.6, -.5, .62), "yaw": 12, "pitch": 10}),
        (.94, STAFF_GUARD),
        (1, STAFF_GUARD),
    ]},
    # #738: the staff's leap is an overhead slam. In the air the right hand drops to the belly and the left lifts, rocking
    # the head up and back over the head; as the feet touch the hands lever it over and the body drops on to it, the head
    # driven into the ground ahead, the knees taking 0.28 m, then the body rises into the staff guard.
    "Staff_Jump_Strike": {"weapon": "staff", "tip": .95, "kind": "leap", "duration": 1.0, "tuck": .22, "touch": .433, "windup": .37,
                          "contact": .467, "recovery": .64, "guard": "Staff_Guard_Loop", "keys": [
        (0, {"g": (-.26, -.3, 1.4), "b": (.9, -.2, .38), "yaw": -4, "pitch": 0, "lz": .28, "rz": .24, "ly": .02}),
        # #918: the staff comes up before the face first, so its head rocks back past the head, not through it.
        (.18, {"g": (-.26, -.5, 1.32), "b": (.5, -.1, .86), "yaw": -9, "pitch": -3, "neck": -3}),
        (.32, {"g": (-.24, -.36, 1.25), "b": (-.2, .62, .76), "yaw": -14, "pitch": -8, "neck": -6, "hy": -8}),
        (.37, {"g": (-.24, -.36, 1.25), "b": (-.2, .63, .75), "yaw": -14, "pitch": -8, "neck": -6, "hy": -8}),
        (.433, {"g": (-.34, -.4, 1.3), "b": (.1, -.3, .95), "yaw": -4, "pitch": 4, "neck": -2, "hy": 0, "pz": .02, "lz": 0, "rz": 0, "ly": 0}),
        # #918: the hands land the slam 6 cm further out and ahead, so the foot swings up clear of the head.
        (.467, {"g": (-.36, -.52, 1.08), "b": (.2, -.64, -.74), "yaw": 6, "pitch": 18, "neck": -2, "hy": 6, "hp": 12, "pz": -.2, "rh": 8}),
        (.56, {"g": (-.24, -.44, .92), "b": (.1, -.58, -.81), "yaw": 8, "pitch": 26, "neck": -6, "hy": 8, "hp": 16, "pz": -.28, "rh": 12}),
        (.64, {"g": (-.24, -.44, .93), "b": (.1, -.58, -.81), "yaw": 8, "pitch": 25, "neck": -6, "hy": 8, "hp": 15, "pz": -.27, "rh": 12}),
        (.82, {"g": (-.2, -.3, 1.06), "b": (.42, -.6, .68), "yaw": 6, "pitch": 12, "neck": 2, "hy": 0, "hp": 3, "pz": -.06, "rh": 2}),
        (.93, {**STAFF_GUARD, "hp": 0, "pz": -.02, "rh": 0}),
        (1, STAFF_GUARD),
    ]},
    # A lunging spear thrust on the run: the spear level at the hip, drawn back, then driven out at chest height.
    # #738: a thrust on the run from the spear's guard and back to it, over the run's legs: the spear draws back on the
    # stride, then the right shoulder drives a long thrust out at chest height as the foot strikes, held a beat at
    # full reach before it comes back level.
    "Spear_Run_Strike": {"weapon": "spear", "kind": "run", "guard": "Spear_Guard_Loop", "windup": .42, "contact": .55, "recovery": .66, "keys": [
        (0, {"g": (-.2, -.12, 1.1), "b": (.14, -.96, .22), "yaw": -12, "pitch": 4, "neck": 4}),
        (.2, {"g": (-.22, .02, 1.07), "b": (.15, -.96, .2), "yaw": -15, "pitch": 3, "neck": 4}),
        (.42, {"g": (-.26, .14, 1.04), "b": (.14, -.96, .2), "yaw": -22, "pitch": -2, "neck": 4}),
        (.49, {"g": (-.19, -.16, 1.1), "b": (.12, -.98, .14), "yaw": -2, "pitch": 6, "neck": 4}),
        # #918: on the stride the right hand drives the butt only to the chest, 30 cm short of a straight arm, which
        # no wrist can hold along the shaft; the thrust reaches 1.78 m (was 1.97).
        (.55, {"g": (-.16, -.36, 1.18), "b": (.08, -.99, .08), "yaw": 10, "pitch": 14, "neck": 4}),
        (.66, {"g": (-.16, -.34, 1.17), "b": (.08, -.99, .08), "yaw": 9, "pitch": 13, "neck": 4}),
        (.86, {"g": (-.2, -.1, 1.1), "b": (.14, -.96, .22), "yaw": -11, "pitch": 5, "neck": 4}),
        (1, {"g": (-.2, -.12, 1.1), "b": (.14, -.96, .22), "yaw": -12, "pitch": 4, "neck": 4}),
    ]},
    # #738: the spear's leap is a plunge. In the air the spear rises overhand, the right hand above the shoulder and the
    # point aimed down ahead; as the feet touch the body drops on to the spear and both arms drive the point down into
    # a target on the ground 1.3 m out. The knees take the full weight (0.27 m) with the chest over the shaft, the spear
    # is wrenched back out and the body rises into the spear's guard.
    "Spear_Jump_Strike": {"weapon": "spear", "kind": "leap", "duration": 1.0, "tuck": .22, "touch": .44, "windup": .34,
                          "contact": .47, "recovery": .62, "guard": "Spear_Guard_Loop", "keys": [
        (0, {"g": (-.2, .02, 1.2), "b": (.18, -.96, .2), "yaw": -8, "pitch": -2, "lz": .28, "rz": .24, "ly": .02}),
        (.34, {"g": (-.24, .18, 1.68), "b": (.08, -.9, -.42), "yaw": -14, "pitch": -12, "neck": -8, "hy": -8}),
        (.44, {"g": (-.2, -.04, 1.42), "b": (.06, -.84, -.54), "yaw": -6, "pitch": 6, "neck": -6, "hy": -2, "pz": .02, "lz": 0, "rz": 0, "ly": 0}),
        (.47, {"g": (-.2, -.26, 1.0), "b": (.05, -.72, -.69), "yaw": 4, "pitch": 22, "neck": -4, "hy": 6, "hp": 12, "pz": -.16, "rh": 8}),
        (.56, {"g": (-.2, -.27, .9), "b": (.05, -.7, -.71), "yaw": 4, "pitch": 30, "neck": -8, "hy": 8, "hp": 18, "pz": -.27, "rh": 12}),
        (.62, {"g": (-.2, -.27, .91), "b": (.05, -.7, -.71), "yaw": 4, "pitch": 29, "neck": -8, "hy": 8, "hp": 17, "pz": -.26, "rh": 12}),
        (.8, {"g": (-.17, -.02, 1.08), "b": (.15, -.97, .14), "yaw": -10, "pitch": 9, "neck": 2, "hy": 0, "hp": 2, "pz": -.06, "rh": 2}),
        (.92, {"g": (-.15, .04, 1.1), "b": (.18, -.95, .22), "yaw": -12, "pitch": 10, "neck": 4, "hy": 0, "hp": 0, "pz": -.02, "rh": 0}),
        (1, {"g": (-.15, .04, 1.1), "b": (.18, -.95, .22), "yaw": -12, "pitch": 10, "neck": 4}),
    ]},
    # #738: the mace chain's finisher is a stepping vertical smash. The weight sinks back and the mace goes high over the
    # head, held a beat with the left fist up before the face; then the lead foot drives a long step, the body drops
    # into it and the head comes straight down the centre line as the foot plants, the fist pulled back to the hip. The
    # knees take it deep and the body stays down a moment under the weight before it heaves back into the guard.
    "Mace_Swing_C": {"weapon": "mace", "kind": "body", "duration": 1.2, "windup": .4, "contact": .5, "recovery": .72,
                     "plants": {"l": [(0, .4), (.5, .72), (.95, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**MACE_GUARD, "pz": -.02}),
        (.2, {"g": (-.24, -.04, 1.6), "b": (-.1, .4, .9), "yaw": -14, "pitch": -4, "neck": -3, "hy": -10, "py": .05, "pz": -.05,
              "l": {"g": (.16, -.44, 1.36)}}),
        (.34, {"g": (-.2, .04, 1.8), "b": (-.04, .75, .66), "yaw": -16, "pitch": -10, "neck": -6, "hy": -14, "hp": -5, "py": .09, "pz": -.08}),
        (.4, {"g": (-.19, .06, 1.81), "b": (-.04, .78, .62), "yaw": -16, "pitch": -11, "neck": -6, "hy": -15, "hp": -6, "py": .1, "pz": -.08}),
        (.45, {"g": (-.16, -.34, 1.76), "b": (0, -.3, .95), "yaw": -6, "pitch": 0, "neck": -3, "hy": -4, "hp": 2, "py": -.06, "pz": -.09,
               "ly": -.2, "lz": .07, "rh": 10}),
        (.5, {"g": (-.1, -.62, 1.16), "b": (.02, -.85, -.52), "yaw": 4, "pitch": 14, "neck": 2, "hy": 8, "hp": 12, "py": -.22, "pz": -.2,
              "ly": -.4, "lz": 0, "rh": 26, "l": {"g": (.24, -.12, 1.08)}}),
        (.6, {"g": (-.12, -.56, .9), "b": (-.1, -.52, -.85), "yaw": 6, "pitch": 26, "neck": 4, "hy": 12, "hp": 17, "py": -.23, "pz": -.24, "rh": 28}),
        (.72, {"g": (-.12, -.55, .91), "b": (-.1, -.53, -.84), "yaw": 6, "pitch": 25, "neck": 4, "hy": 12, "hp": 16, "py": -.23, "pz": -.24, "rh": 28}),
        (.86, {"g": (-.17, -.34, 1.18), "b": (.3, -.3, .9), "yaw": -3, "pitch": 10, "neck": 3, "hy": 3, "hp": 4, "py": -.08, "pz": -.07,
               "ly": -.14, "lz": .05, "rh": 8, "l": MACE_GUARD["l"]}),
        (.95, {**MACE_GUARD, "hy": 0, "hp": 0, "py": 0, "pz": -.02, "ly": 0, "lz": 0, "rh": 0}),
        (1, MACE_GUARD),
    ]},
    # #738: the staff chain's third strike is a stepping overhead blow with the head. The right hand drops and the left
    # lifts, rocking the head up and back over the head while the weight sinks back and the hips coil right, a beat;
    # then the lead foot steps in, the hips fire ahead of the chest and the hands drive in opposition, the right up and
    # forward and the left down to the belly, levering the head over and down on to a head-height target.
    "Staff_Strike_C": {"weapon": "staff", "tip": .95, "kind": "body", "duration": 1.0, "windup": .36, "contact": .46, "recovery": .62,
                       "plants": {"l": [(0, .36), (.46, .62), (.92, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**STAFF_GUARD, "pz": -.02}),
        (.18, {"g": (-.2, -.3, 1.1), "b": (.25, -.2, .95), "yaw": -6, "pitch": 4, "neck": 0, "hy": -10, "py": .03, "pz": -.05}),
        (.3, {"g": (-.24, -.32, .98), "b": (-.22, .48, .85), "yaw": -18, "pitch": -2, "neck": -4, "hy": -20, "py": .06, "pz": -.07}),
        (.36, {"g": (-.24, -.32, .97), "b": (-.23, .5, .84), "yaw": -19, "pitch": -2, "neck": -4, "hy": -21, "py": .06, "pz": -.07}),
        (.41, {"g": (-.2, -.42, 1.3), "b": (.02, -.3, .95), "yaw": 2, "pitch": 4, "neck": -2, "hy": -4, "py": -.04, "pz": -.08,
               "ly": -.16, "lz": .06, "rh": 10}),
        (.46, {"g": (-.2, -.42, 1.3), "b": (.1, -.92, -.36), "yaw": 10, "pitch": 12, "neck": 2, "hy": 14, "hp": 6, "py": -.14, "pz": -.12,
               "ly": -.3, "lz": 0, "rh": 22, "rw": 14}),
        (.56, {"g": (-.28, -.42, 1.2), "b": (.04, -.8, -.6), "yaw": 14, "pitch": 16, "neck": 3, "hy": 18, "hp": 8, "py": -.15, "pz": -.13}),
        (.62, {"g": (-.28, -.41, 1.2), "b": (.04, -.8, -.6), "yaw": 14, "pitch": 16, "neck": 3, "hy": 18, "hp": 8, "py": -.15, "pz": -.13}),
        (.8, {"g": (-.21, -.3, 1.1), "b": (.4, -.6, .7), "yaw": 4, "pitch": 10, "neck": 4, "hy": 4, "hp": 2, "py": -.04, "pz": -.04,
              "ly": -.1, "lz": .04, "rh": 4, "rw": 4}),
        (.92, {**STAFF_GUARD, "hy": 0, "hp": 0, "py": 0, "pz": -.02, "ly": 0, "lz": 0, "rh": 0, "rw": 0}),
        (1, STAFF_GUARD),
    ]},
    # #738: the staff chain's jab, moved from the cast clips. From the staff guard the right hand draws back to the hip
    # on a small sink into the rear leg; then the rear heel lifts, the lead foot slides out and the hips snap square
    # while the right hand drives the head up the line at the face, the left hand steering it; a brief hold, then back
    # out of range into the guard.
    "Staff_Strike_A": {"weapon": "staff", "tip": .95, "kind": "body", "duration": .7, "windup": .3, "contact": .43, "recovery": .56,
                       "plants": {"l": [(0, .3), (.43, .56), (.86, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**STAFF_GUARD, "pz": -.02}),
        (.24, {"g": (-.26, -.14, 1.0), "b": (.36, -.76, .54), "yaw": -6, "pitch": 6, "neck": 4, "hy": -12, "py": .05, "pz": -.05}),
        (.3, {"g": (-.26, -.13, 1.0), "b": (.36, -.76, .54), "yaw": -7, "pitch": 6, "neck": 4, "hy": -13, "py": .05, "pz": -.05}),
        (.37, {"g": (-.22, -.36, 1.08), "b": (.28, -.84, .46), "yaw": 2, "pitch": 8, "neck": 4, "hy": 0, "hp": 2, "py": -.06, "pz": -.06,
               "ly": -.12, "lz": .05, "rh": 14}),
        (.43, {"g": (-.14, -.54, 1.2), "b": (.16, -.9, .4), "yaw": 12, "pitch": 11, "neck": 4, "hy": 16, "hp": 6, "py": -.22, "pz": -.09,
               "ly": -.26, "lz": 0, "rh": 26}),
        (.56, {"g": (-.14, -.53, 1.2), "b": (.16, -.9, .4), "yaw": 12, "pitch": 11, "neck": 4, "hy": 16, "hp": 6, "py": -.22, "pz": -.09,
               "ly": -.26, "rh": 26}),
        (.74, {"g": (-.19, -.36, 1.1), "b": (.4, -.7, .58), "yaw": 9, "pitch": 10, "neck": 4, "hy": 3, "hp": 2, "py": -.05, "pz": -.04,
               "ly": -.1, "lz": .04, "rh": 6}),
        (.86, {**STAFF_GUARD, "hy": 0, "hp": 0, "py": 0, "pz": -.02, "ly": 0, "lz": 0, "rh": 0}),
        (1, STAFF_GUARD),
    ]},
    # #738: the sweep, moved from the cast clips, takes the legs with the foot. The hips and chest coil right and the
    # knees load as the foot swings back low beside the right leg, the head high before the left shoulder; then the right
    # heel turns, the hips drive left ahead of the chest and the hands work against each other, the head going up and
    # back over the right shoulder as the foot sweeps across at shin height and on past the left leg.
    "Staff_Strike_B": {"weapon": "staff", "kind": "body", "duration": .9, "windup": .37, "contact": .5, "recovery": .66,
                       "plants": {"l": [(0, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**STAFF_GUARD, "pz": -.02}),
        (.2, {"g": (-.28, -.26, 1.08), "b": (.52, -.5, .69), "yaw": -14, "pitch": 8, "neck": 4, "hy": -12, "pz": -.06}),
        (.33, {"g": (-.32, -.24, 1.06), "b": (.56, -.42, .71), "yaw": -26, "pitch": 10, "neck": 4, "hy": -24, "px": -.03, "py": .02, "pz": -.12}),
        (.37, {"g": (-.32, -.24, 1.06), "b": (.56, -.42, .71), "yaw": -27, "pitch": 10, "neck": 4, "hy": -25, "px": -.03, "py": .02, "pz": -.12}),
        (.44, {"g": (-.26, -.4, 1.08), "b": (.25, -.05, .97), "yaw": -10, "pitch": 14, "neck": 6, "hy": -4, "px": -.01, "py": -.03, "pz": -.16,
               "rh": 10, "rw": 10}),
        (.5, {"g": (-.16, -.44, 1.04), "b": (-.3, .48, .82), "yaw": 10, "pitch": 18, "neck": 8, "hy": 18, "px": .02, "py": -.06, "pz": -.18,
              "rh": 20, "rw": 24}),
        (.6, {"g": (-.02, -.4, 1.0), "b": (-.6, .15, .79), "yaw": 22, "pitch": 18, "neck": 8, "hy": 28, "px": .04, "py": -.06, "pz": -.18,
              "rh": 24, "rw": 30}),
        (.66, {"g": (-.02, -.4, 1.0), "b": (-.6, .15, .79), "yaw": 22, "pitch": 18, "neck": 8, "hy": 28, "px": .04, "py": -.06, "pz": -.18}),
        (.8, {"g": (-.12, -.5, 1.1), "b": (.05, -.35, .94), "yaw": 14, "pitch": 13, "neck": 6, "hy": 14, "px": .02, "py": -.04, "pz": -.1}),
        (.95, {**STAFF_GUARD, "hy": 0, "px": 0, "py": 0, "pz": -.02, "rh": 0, "rw": 0}),
        (1, STAFF_GUARD),
    ]},
    # #738: the quick jab is a short lunge from the spear's guard. The spear draws back a hand on a small sink into the
    # rear leg; then the rear heel lifts and the leg pushes, the lead foot slides a short step out, the hips square and
    # the point drives along one line at the belly. A brief hold at full reach, then the lead foot draws back and the
    # spear returns to the guard, out of range.
    "Spear_Thrust_A": {"weapon": "spear", "kind": "body", "duration": .7, "windup": .3, "contact": .43, "recovery": .54,
                       "plants": {"l": [(0, .3), (.43, .56), (.86, 1)], "r": [(0, 1)]}, "keys": [
        (0, {"g": (-.15, .04, 1.1), "b": (.18, -.95, .22), "yaw": -12, "pitch": 10, "neck": 4, "pz": -.02}),
        (.24, {"g": (-.2, .17, 1.02), "b": (.12, -.97, .2), "yaw": -17, "pitch": 6, "neck": 4, "hy": -12, "py": .05, "pz": -.05}),
        (.3, {"g": (-.2, .19, 1.01), "b": (.12, -.97, .2), "yaw": -18, "pitch": 6, "neck": 4, "hy": -13, "py": .05, "pz": -.05}),
        (.37, {"g": (-.19, -.18, 1.06), "b": (.1, -.98, .16), "yaw": -6, "pitch": 8, "neck": 4, "hy": 0, "hp": 2, "py": -.07, "pz": -.06,
               "ly": -.12, "lz": .05, "rh": 14}),
        # #918: the lunge goes 10 cm deeper and the right hand stays 10 cm further back, so the elbow stays bent and the
        # wrist holds the shaft across the fist (a straight arm along the shaft is past any wrist); 10 cm less reach.
        (.43, {"g": (-.17, -.54, 1.12), "b": (.1, -.98, .14), "yaw": 4, "pitch": 11, "neck": 4, "hy": 12, "hp": 7, "py": -.3, "pz": -.09,
               "ly": -.36, "lz": 0, "rh": 26}),
        (.54, {"g": (-.17, -.56, 1.12), "b": (.1, -.98, .14), "yaw": 4, "pitch": 11, "neck": 4, "hy": 12, "hp": 7, "py": -.3, "pz": -.09,
               "ly": -.36, "rh": 26}),
        (.72, {"g": (-.16, -.06, 1.1), "b": (.16, -.96, .2), "yaw": -8, "pitch": 9, "neck": 4, "hy": -1, "hp": 2, "py": -.05, "pz": -.04,
               "ly": -.1, "lz": .04, "rh": 6}),
        (.86, {"g": (-.15, .04, 1.1), "b": (.18, -.95, .22), "yaw": -12, "pitch": 10, "neck": 4, "hy": 0, "hp": 0, "py": 0, "pz": -.02,
               "ly": 0, "lz": 0, "rh": 0}),
        (1, {"g": (-.15, .04, 1.1), "b": (.18, -.95, .22), "yaw": -12, "pitch": 10, "neck": 4}),
    ]},
    # #737 reference lunge: from the spear guard the weight sinks on to the coiled rear leg and the spear is drawn back
    # to the shoulder; the rear foot pushes (heel up, leg straightening), the lead foot steps out and the hips square up
    # while the right shoulder drives the point along one straight line at the face; the front knee catches the body,
    # the arms stay long a beat, then the lead foot recovers and the spear comes back to the guard.
    "Spear_Thrust_B": {"weapon": "spear", "kind": "body", "duration": .9, "windup": .37, "contact": .52, "recovery": .63,
                       "plants": {"l": [(0, .37), (.52, .63), (.86, 1)], "r": [(0, 1)]}, "keys": [
        (0, {"g": (-.15, .04, 1.1), "b": (.18, -.95, .22), "yaw": -12, "pitch": 10, "neck": 4, "pz": -.02}),
        (.3, {"g": (-.24, .22, .92), "b": (.06, -.96, .27), "yaw": -20, "pitch": 0, "hy": -26, "hp": -4, "py": .1, "pz": -.07}),
        (.37, {"g": (-.24, .26, .9), "b": (.06, -.96, .27), "yaw": -22, "pitch": -1, "hy": -28, "hp": -4, "py": .11, "pz": -.08}),
        (.45, {"g": (-.21, -.23, 1.03), "b": (.06, -.96, .27), "yaw": -4, "pitch": 6, "hy": 0, "hp": 3, "py": -.14, "pz": -.09,
               "ly": -.28, "lz": .06, "rh": 22}),
        # #918: the lunge goes 10 cm deeper and the right hand stays 10 cm further back, so the elbow stays bent and the
        # wrist holds the shaft across the fist (a straight arm along the shaft is past any wrist); 10 cm less reach.
        (.52, {"g": (-.17, -.75, 1.21), "b": (.06, -.96, .27), "yaw": 8, "pitch": 12, "hy": 18, "hp": 10, "py": -.44, "pz": -.13,
               "ly": -.6, "lz": 0, "rh": 35}),
        (.63, {"g": (-.17, -.8, 1.22), "b": (.06, -.96, .27), "yaw": 8, "pitch": 13, "hy": 18, "hp": 11, "py": -.44, "pz": -.14,
               "ly": -.6, "rh": 35}),
        (.78, {"g": (-.17, -.12, 1.18), "b": (.14, -.97, .2), "yaw": -6, "pitch": 9, "hy": -2, "hp": 2, "py": -.1, "pz": -.06,
               "ly": -.2, "lz": .04, "rh": 8}),
        (.86, {"g": (-.15, .04, 1.1), "b": (.18, -.95, .22), "yaw": -12, "pitch": 10, "hy": 0, "py": 0, "pz": -.02,
               "ly": 0, "lz": 0, "rh": 0}),
        (1, {"g": (-.15, .04, 1.1), "b": (.18, -.95, .22), "yaw": -12, "pitch": 10, "neck": 4}),
    ]},
    # --- #711: bare fists. The jab and hook are the left's, the cross the right's; the other fist guards the chin.
    # #738: the three are full body from the fists' guard (``Unarmed_Guard_Loop``) back to it, and each throws its own
    # way. The jab snaps straight out of the guard on a short slide of the lead foot, the left shoulder turning in.
    "Unarmed_Jab": {"weapon": "fist", "hand": "l", "kind": "body", "duration": .5, "windup": .2, "contact": .4, "recovery": .533,
                    "plants": {"l": [(0, .2), (.4, .6), (.87, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**FISTS_L, "pz": -.02}),
        (.2, {"g": (.09, -.33, 1.5), "b": FISTS["l"]["b"], "yaw": 4, "pitch": 10, "neck": 8, "hy": 2, "pz": -.04}),
        (.4, {"g": (.04, -.78, 1.46), "b": (-.05, -1, .05), "z": (0, 0, -1), "yaw": -24, "pitch": 6, "neck": 6, "hy": -10, "py": -.05, "pz": -.04,
              "ly": -.08}),
        (.533, {"g": (.05, -.76, 1.46), "b": (-.05, -1, .05), "yaw": -23, "pitch": 6, "neck": 6, "hy": -9, "py": -.05}),
        (.8, {"g": (.07, -.42, 1.53), "b": FISTS["l"]["b"], "z": FISTS["l"]["z"], "yaw": -8, "pitch": 9, "neck": 7, "hy": -3, "py": -.02, "pz": -.03,
              "ly": -.03}),
        (.93, {**FISTS_L, "hy": 0, "py": 0, "pz": -.02, "ly": 0}),
        (1, FISTS_L),
    ]},
    # #738: the cross drives off the hips. The weight sinks back on to the rear leg with the hips and chest coiled right,
    # a beat; then the rear heel turns out, the hips fire left ahead of the chest and the right fist drives straight
    # through at the face, the right shoulder following it in and the left fist kept at the chin.
    "Unarmed_Cross": {"weapon": "fist", "kind": "body", "duration": .7, "windup": .333, "contact": .476, "recovery": .619,
                      "plants": {"l": [(0, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**FISTS_R, "pz": -.02}),
        (.25, {"g": (-.12, -.27, 1.48), "b": FISTS["r"]["b"], "yaw": -12, "pitch": 8, "neck": 8, "hy": -12, "py": .03, "pz": -.05}),
        (.333, {"g": (-.13, -.25, 1.47), "b": FISTS["r"]["b"], "yaw": -14, "pitch": 8, "neck": 8, "hy": -14, "py": .03, "pz": -.06}),
        (.476, {"g": (-.02, -.8, 1.46), "b": (.08, -1, .04), "z": (0, 0, -1), "yaw": 30, "pitch": 10, "neck": 6, "hy": 24, "py": -.06, "pz": -.07,
                "rh": 22, "rw": 25, "l": {"g": (.06, -.36, 1.53)}}),
        (.619, {"g": (-.01, -.78, 1.45), "b": (.08, -1, .04), "yaw": 28, "neck": 6, "pitch": 10, "hy": 22, "py": -.06, "pz": -.07}),
        (.85, {"g": (-.07, -.4, 1.5), "b": FISTS["r"]["b"], "z": FISTS["r"]["z"], "yaw": 0, "pitch": 9, "neck": 7, "hy": 2, "py": -.01, "pz": -.03,
               "rh": 4, "rw": 4, "l": FISTS["l"]}),
        (.94, {**FISTS_R, "hy": 0, "py": 0, "pz": -.02, "rh": 0, "rw": 0}),
        (1, FISTS_R),
    ]},
    # #738: the hook swings on a lateral arc. The chest and hips coil left as the left fist goes out wide with the elbow
    # up, a beat; then the lead heel turns in and the hips snap right, swinging the fist round level at head height with
    # the forearm across, and it carries on past the centre before it comes back to the chin.
    "Unarmed_Hook": {"weapon": "fist", "hand": "l", "kind": "body", "duration": .7, "windup": .333, "contact": .476, "recovery": .619,
                     "plants": {"l": [(0, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**FISTS_L, "pz": -.02}),
        (.25, {"g": (.3, -.3, 1.46), "b": (.2, -.8, .4), "z": (-.8, 0, -.5), "e": (1, .3, .2), "yaw": 12, "pitch": 7, "hy": 10, "px": .02, "pz": -.05}),
        (.333, {"g": (.34, -.27, 1.46), "b": (.15, -.75, .3), "yaw": 16, "pitch": 7, "hy": 14, "px": .02, "pz": -.06}),
        (.42, {"g": (.24, -.56, 1.5), "b": (-.5, -.85, 0), "z": (0, 0, -1), "e": (1, -.1, .4), "yaw": -4, "pitch": 8, "hy": -4, "px": 0, "pz": -.07,
               "lh": 10, "lw": -10}),
        (.476, {"g": (-.04, -.56, 1.52), "b": (-.95, -.3, 0), "z": (0, 0, -1), "e": (1, -.2, .4), "yaw": -28, "pitch": 9, "hy": -22, "px": -.03,
                "pz": -.07, "lh": 18, "lw": -24}),
        (.619, {"g": (-.08, -.5, 1.5), "b": (-.95, -.1, 0), "yaw": -32, "pitch": 9, "hy": -26, "px": -.03, "pz": -.07}),
        (.85, {"g": (.06, -.42, 1.53), "b": FISTS["l"]["b"], "z": FISTS["l"]["z"], "e": POLE["l"], "yaw": -8, "pitch": 9, "hy": -5, "px": 0,
               "pz": -.03, "lh": 4, "lw": -4}),
        (.94, {**FISTS_L, "hy": 0, "px": 0, "pz": -.02, "lh": 0, "lw": 0}),
        (1, FISTS_L),
    ]},
    # #738: a shoulder barge on the run from the fists' guard and back to it: the fists come in to the chest and the
    # right shoulder is drawn back on the stride, then driven down and through as the right foot lands.
    "Unarmed_Run_Strike": {"weapon": "fist", "kind": "run", "point": "shoulder", "guard": "Unarmed_Guard_Loop", "windup": .5, "contact": .55,
                           "recovery": .68, "keys": [
        (0, FISTS_R),
        (.16, {"g": (-.12, -.22, 1.28), "b": (.4, -.4, .8), "z": (1, 0, 0), "yaw": -24, "pitch": 6, "l": {"g": (.16, -.28, 1.3)}}),
        (.5, {"g": (-.14, -.18, 1.26), "b": (.4, -.4, .8), "yaw": -26, "pitch": 4, "l": {"g": (.18, -.28, 1.28)}}),
        (.55, {"g": (.02, -.2, 1.2), "b": (.6, -.2, .7), "yaw": 48, "pitch": 28, "roll": -18, "l": {"g": (.2, -.12, 1.18)}}),
        (.68, {"g": (.02, -.2, 1.18), "b": (.6, -.2, .7), "yaw": 38, "pitch": 22, "roll": -15}),
        (.86, {"g": (-.08, -.34, 1.44), "b": FISTS["r"]["b"], "z": FISTS["r"]["z"], "yaw": 0, "pitch": 9, "roll": 0, "l": FISTS["l"]}),
        (.94, FISTS_R),
        (1, FISTS_R),
    ]},
    # #738: the fists' leap ends in an overhand right. In the air the right fist is cocked high behind the shoulder, the
    # left reaching ahead; as the feet touch the hips and chest turn through and the right comes over and down at a
    # target in front of the knees, the knees taking 0.26 m, before the body rises into the guard.
    "Unarmed_Jump_Strike": {"weapon": "fist", "kind": "leap", "duration": 1.0, "tuck": .22, "touch": .433, "windup": .37, "contact": .467,
                            "recovery": .64, "guard": "Unarmed_Guard_Loop", "keys": [
        (0, {"g": (-.14, -.24, 1.46), "b": FISTS["r"]["b"], "z": (1, 0, 0), "yaw": -6, "pitch": 4, "l": FISTS["l"], "lz": .28, "rz": .24, "ly": .02}),
        (.32, {"g": (-.28, .1, 1.68), "b": (-.2, .3, .93), "z": (1, 0, 0), "e": (-1, .3, .3), "yaw": -24, "pitch": -6, "neck": -4, "hy": -10,
               "l": {"g": (.12, -.46, 1.5)}}),
        (.37, {"g": (-.28, .11, 1.69), "b": (-.2, .3, .93), "yaw": -25, "neck": -4, "pitch": -6, "hy": -11}),
        (.433, {"g": (-.18, -.24, 1.6), "b": (.1, -.7, .7), "e": POLE["r"], "yaw": -6, "pitch": 4, "neck": 0, "hy": -2, "pz": .02, "lz": 0, "rz": 0,
                "ly": 0}),
        (.467, {"g": (-.03, -.74, 1.12), "b": (.1, -.8, -.55), "z": (0, 0, -1), "yaw": 24, "pitch": 18, "neck": 4, "hy": 18, "hp": 8, "pz": -.2,
                "rh": 10, "rw": 12, "l": {"g": (.08, -.32, 1.42)}}),
        (.56, {"g": (-.01, -.7, 1.02), "b": (.1, -.8, -.55), "yaw": 26, "neck": 4, "pitch": 22, "hy": 20, "hp": 10, "pz": -.26, "rh": 12}),
        (.64, {"g": (-.01, -.7, 1.03), "b": (.1, -.8, -.55), "yaw": 25, "neck": 4, "pitch": 21, "hy": 19, "hp": 10, "pz": -.25}),
        (.82, {"g": (-.09, -.38, 1.44), "b": FISTS["r"]["b"], "z": FISTS["r"]["z"], "e": POLE["r"], "yaw": 0, "pitch": 11, "neck": 7, "hy": 2,
               "hp": 2, "pz": -.06, "rh": 2, "rw": 2, "l": FISTS["l"]}),
        (.93, {**FISTS_R, "hy": 0, "hp": 0, "pz": -.02, "rh": 0, "rw": 0}),
        (1, FISTS_R),
    ]},
    # --- #711: the two-handed maul, the left hand on its grip.offhand. Slow: a long held wind-up, a strike of three or
    # four frames and a follow-through the head's weight drags on.
    # A (#737 reference for weight): from the maul guard the knees bend and the hips coil right on to the rear leg while
    # the maul is hauled up over the right shoulder, its head hanging out behind, and held; then the lead foot stamps
    # forward, the hips fire left ahead of the chest and the body drops, so the head accelerates down across to the
    # left; it drags the body on into a deep follow-through, and the recovery heaves it back up into the guard.
    "TwoHand_Swing_A": {"weapon": "maul", "kind": "body", "duration": 1.5, "windup": .33, "contact": .45, "recovery": .61,
                        "plants": {"l": [(0, .33), (.45, .8), (.97, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**MAUL_GUARD, "pz": -.02}),
        (.13, {"g": (-.3, -.26, 1.18), "b": (-.6, .3, -.74), "yaw": -16, "pitch": 6, "neck": 4, "hy": -14, "py": .03, "pz": -.06}),
        (.26, {"g": (-.29, .08, 1.53), "b": (-.45, .75, .45), "yaw": -26, "pitch": -4, "hy": -30, "hp": -2, "py": .06, "pz": -.09, "lh": 12}),
        (.33, {"g": (-.3, .1, 1.55), "b": (-.47, .76, .42), "yaw": -28, "pitch": -5, "hy": -34, "hp": -3, "py": .06, "pz": -.1, "lh": 12}),
        (.39, {"g": (-.22, -.2, 1.55), "b": (-.2, -.35, .92), "yaw": -12, "pitch": 4, "hy": -8, "hp": 2, "py": -.06, "pz": -.11,
               "lh": 0, "ly": -.16, "lz": .06}),
        (.45, {"g": (0, -.58, 1.08), "b": (.5, -.62, -.6), "yaw": 16, "pitch": 20, "hy": 28, "hp": 8, "py": -.16, "pz": -.16,
               "ly": -.32, "lz": 0, "rh": 22, "rw": 25}),
        # #918: held low with the hands a little higher and the head nearer the centre line, the chest turned back, so
        # the right wrist holds the haft inside its range (it needed 25 degrees more).
        (.54, {"g": (.26, -.58, .82), "b": (.42, -.31, -.85), "yaw": 14, "pitch": 24, "hy": 38, "hp": 10, "py": -.18, "pz": -.18}),
        (.61, {"g": (.27, -.56, .81), "b": (.43, -.29, -.86), "yaw": 14, "pitch": 24, "hy": 38, "hp": 10, "py": -.18, "pz": -.18}),
        (.8, {"g": (.14, -.55, .86), "b": (.55, -.45, .1), "yaw": 14, "pitch": 18, "hy": 24, "hp": 7, "py": -.14, "pz": -.15}),
        (.9, {"g": (-.04, -.44, 1.02), "b": (.25, -.5, .83), "yaw": 0, "pitch": 12, "hy": 6, "hp": 3, "py": -.05, "pz": -.08,
              "ly": -.12, "lz": .04, "rh": 5, "rw": 5}),
        (.97, {**MAUL_GUARD, "neck": 0, "hy": 0, "hp": 0, "py": 0, "pz": -.02,
               "ly": 0, "lz": 0, "rh": 0, "rw": 0}),
        (1, MAUL_GUARD),
    ]},
    # #738: B, the backhand, answers A. The maul comes across the front and is wound back past the left shoulder, its head
    # out behind, the hips and chest coiled left over the lead leg and held; then the right heel turns out, the hips
    # unwind right ahead of the chest and the head sweeps flat across at the waist, carrying on round to the right and
    # dragging the chest after it, before the body heaves it back up into the guard.
    "TwoHand_Swing_B": {"weapon": "maul", "kind": "body", "duration": 1.3, "windup": .41, "contact": .51, "recovery": .67,
                        "plants": {"l": [(0, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**MAUL_GUARD, "pz": -.02}),
        (.15, {"g": (0, -.42, 1.2), "b": (.4, -.4, .82), "yaw": 4, "pitch": 10, "neck": 4, "hy": 6, "pz": -.05}),
        (.33, {"g": (.2, -.12, 1.22), "b": (.6, .7, .38), "yaw": 34, "pitch": 4, "neck": 2, "hy": 30, "px": .04, "py": .04, "pz": -.13}),
        (.41, {"g": (.21, -.1, 1.22), "b": (.6, .72, .35), "yaw": 36, "pitch": 4, "neck": 2, "hy": 32, "px": .04, "py": .04, "pz": -.14}),
        (.46, {"g": (.1, -.58, 1.14), "b": (.85, -.5, .15), "yaw": 16, "pitch": 6, "neck": 3, "hy": 12, "px": .01, "py": -.03, "pz": -.16,
               "rh": 10, "rw": -10}),
        (.51, {"g": (-.1, -.62, 1.1), "b": (-.9, -.42, .05), "yaw": -4, "pitch": 10, "neck": 4, "hy": -20, "px": -.03, "py": -.08, "pz": -.19,
               "rh": 20, "rw": -26}),
        (.6, {"g": (-.36, -.36, 1.06), "b": (-.92, .15, .05), "yaw": -8, "pitch": 12, "hy": -38, "px": -.05, "py": -.07, "pz": -.2,
              "rh": 22, "rw": -32}),
        (.67, {"g": (-.31, -.34, 1.06), "b": (-.9, .22, .05), "yaw": -9, "pitch": 12, "hy": -39, "px": -.05, "py": -.07, "pz": -.2}),
        (.85, {"g": (-.2, -.4, 1.12), "b": (-.2, -.4, .9), "yaw": -16, "pitch": 10, "hy": -12, "px": -.01, "py": -.02, "pz": -.06,
               "rh": 6, "rw": -6}),
        (.95, {**MAUL_GUARD, "hy": 0, "px": 0, "py": 0, "pz": -.02, "rh": 0, "rw": 0}),
        (1, MAUL_GUARD),
    ]},
    # #738: C, the finisher, is a stepping overhead smash. The maul is hauled up overhead, its head back over the
    # shoulders, the body rising on the rear leg, and held; then the lead foot drives a long step, the body drops on to
    # the blow and the head comes straight down the centre line into the ground ahead as the foot plants. The knees go
    # deep under the weight and stay there a beat before the body heaves the maul back up into the guard.
    "TwoHand_Swing_C": {"weapon": "maul", "kind": "body", "duration": 1.5, "windup": .4, "contact": .511, "recovery": .69,
                        "plants": {"l": [(0, .4), (.511, .69), (.95, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**MAUL_GUARD, "pz": -.02}),
        (.18, {"g": (-.16, -.2, 1.5), "b": (-.1, .3, .95), "yaw": -10, "pitch": 2, "neck": -2, "hy": -8, "py": .04, "pz": -.05}),
        (.33, {"g": (-.22, 0, 1.84), "b": (0, .62, .78), "yaw": -12, "pitch": -8, "neck": -6, "hy": -12, "hp": -5, "py": .09, "pz": -.06}),
        (.4, {"g": (-.22, .02, 1.85), "b": (0, .66, .75), "yaw": -12, "pitch": -9, "neck": -6, "hy": -13, "hp": -6, "py": .1, "pz": -.06}),
        (.46, {"g": (-.2, -.36, 1.72), "b": (0, -.25, .97), "yaw": -4, "pitch": 2, "neck": -3, "hy": -2, "hp": 3, "py": -.06, "pz": -.1,
               "ly": -.2, "lz": .07, "rh": 10}),
        (.511, {"g": (-.18, -.62, 1.04), "b": (.06, -.8, -.6), "yaw": 2, "pitch": 14, "neck": 2, "hy": 4, "hp": 14, "py": -.22, "pz": -.24,
                "ly": -.38, "lz": 0, "rh": 26}),
        (.6, {"g": (-.22, -.62, .78), "b": (.1, -.62, -.78), "yaw": 4, "pitch": 12, "neck": 4, "hy": 8, "hp": 8, "py": -.24, "pz": -.32, "rh": 28}),
        (.69, {"g": (-.22, -.61, .79), "b": (.1, -.63, -.77), "yaw": 4, "pitch": 12, "neck": 4, "hy": 8, "hp": 8, "py": -.24, "pz": -.31, "rh": 28}),
        (.84, {"g": (-.1, -.44, 1.06), "b": (.1, -.45, .89), "yaw": -4, "pitch": 14, "neck": 4, "hy": 2, "hp": 5, "py": -.08, "pz": -.09,
               "ly": -.14, "lz": .05, "rh": 8}),
        (.95, {**MAUL_GUARD, "hy": 0, "hp": 0, "py": 0, "pz": -.02, "ly": 0, "lz": 0, "rh": 0}),
        (1, MAUL_GUARD),
    ]},
    # #823: the heavy running strikes (``kind`` ``heavy``) run two heavy strides from the heavy run guard back to it,
    # and the third footfall is the striking stride: the left foot reaches long and plants deep (``footfall``: reach,
    # push, drop), the hips coiled right on the wind-up drive round to the left ahead of the chest into the blow, and
    # the body sinks under it (``sink``). The hammers (the maul and the great hammer) slam straight down the centre line
    # from overhead, the head held up behind the head a beat at the top; the head's weight carries it on low ahead, held
    # a moment, before the arms haul it back up into the guard on the last stride.
    "TwoHand_Run_Strike": {"weapon": "maul", "kind": "heavy", "guard": "TwoHand_Guard_Loop", "windup": .42, "contact": .55, "recovery": .72,
                           "footfall": (.52, .48, .05), "single": True, "poleLeft": (.4, .2, -1), "keys": [
        (0, HEAVY_RUN_GUARD),
        (.18, {"g": (-.26, -.34, 1.38), "b": (-.22, .3, .93), "yaw": -10, "pitch": 4, "hy": -8}),
        (.32, {"g": (-.4, -.12, 1.66), "b": (-.25, .5, .83), "yaw": -14, "pitch": -4, "neck": -4, "hy": -16}),
        (.42, {"g": (-.3, .02, 1.8), "b": (-.15, .8, -.4), "yaw": -12, "pitch": -8, "neck": -6, "hy": -22}),
        (.48, {"g": (-.3, -.5, 1.7), "b": (-.05, -.4, .92), "yaw": -6, "pitch": 0, "neck": -2, "hy": -6}),
        (.51, {"g": (-.2, -.62, 1.5), "b": (-.05, -.45, .89), "yaw": -2, "pitch": 6, "neck": 2, "hy": 4, "sink": .02}),
        (.55, {"g": (-.08, -.74, 1.5), "b": (.05, -.75, -.66), "yaw": 6, "pitch": 18, "neck": 4, "hy": 16, "sink": .07}),
        (.62, {"g": (-.1, -.8, 1.12), "b": (.06, -.7, -.71), "yaw": 6, "pitch": 14, "neck": 4, "hy": 20, "sink": .09}),
        # #918: the head carried on low and a little to the left, then swung out less far, so the right wrist turns the
        # haft inside its range as the arms haul it round (it needed 4 to 15 degrees more).
        (.72, {"g": (-.02, -.76, 1.08), "b": (.34, -.64, -.69), "yaw": 6, "pitch": 12, "neck": 4, "hy": 18, "sink": .08, "e": (-1, .1, .3)}),
        (.765, {"g": (0, -.62, .98), "b": (.73, -.64, .1), "yaw": 2, "pitch": 10, "neck": 4, "hy": 14, "sink": .06}),
        (.82, {"g": (-.06, -.6, 1.04), "b": (.45, -.65, .6), "yaw": 0, "pitch": 10, "neck": 4, "hy": 10, "sink": .05}),
        (.86, {"g": (-.16, -.56, 1.14), "b": (-.05, -.45, .89), "yaw": -4, "pitch": 12, "neck": 6, "hy": 6, "sink": .02}),
        (.96, {**HEAVY_RUN_GUARD, "hy": 0, "sink": 0}),
        (1, HEAVY_RUN_GUARD),
    ]},
    # #823: the great axe chops on a diagonal: wound up high over the right shoulder, the head back, the hips coiled
    # hard right; then the hips drive round as the left foot plants and the head comes down across the body from high
    # right to low left, edge first, carrying on low and wide of the left leg, held there by its weight before the arms
    # bring it back up to the guard.
    "TwoHand_Axe_Run_Strike": {"weapon": "axe.great", "kind": "heavy", "guard": "TwoHand_Guard_Loop", "windup": .42, "contact": .55,
                               "recovery": .72, "footfall": (.52, .48, .05), "keys": [
        (0, HEAVY_RUN_GUARD),
        (.18, {"g": (-.26, -.34, 1.38), "b": (-.22, .3, .93), "yaw": -10, "pitch": 4, "hy": -8}),
        (.32, {"g": (-.46, -.1, 1.66), "b": (-.25, .5, .83), "yaw": -14, "pitch": -4, "neck": -4, "hy": -16}),
        (.42, {"g": (-.36, .02, 1.8), "b": (-.15, .8, -.4), "yaw": -12, "pitch": -8, "neck": -6, "hy": -22}),
        (.48, {"g": (-.34, -.52, 1.7), "b": (-.1, -.4, .91), "yaw": -6, "pitch": 0, "neck": -2, "hy": -6}),
        (.51, {"g": (-.2, -.62, 1.5), "b": (-.05, -.45, .89), "yaw": -2, "pitch": 6, "neck": 2, "hy": 4, "sink": .02, "e": (-1, .1, .3)}),
        (.53, {"g": (-.1, -.78, 1.45), "b": (.15, -.7, .7), "yaw": 2, "pitch": 10, "neck": 3, "hy": 10, "sink": .04, "e": (-1, .1, .3)}),
        (.55, {"g": (-.04, -.8, 1.36), "b": (.5, -.75, -.43), "yaw": 8, "pitch": 16, "neck": 4, "hy": 18, "sink": .07, "e": (-1, .1, .3)}),
        (.64, {"g": (.12, -.66, 1.06), "b": (.62, -.35, -.7), "yaw": 14, "pitch": 20, "neck": 6, "hy": 24, "sink": .09}),
        (.72, {"g": (.12, -.64, 1.06), "b": (.6, -.37, -.71), "yaw": 14, "pitch": 18, "neck": 6, "hy": 22, "sink": .08}),
        (.79, {"g": (-.06, -.76, 1.0), "b": (.2, -.9, .3), "yaw": 6, "pitch": 16, "neck": 6, "hy": 14, "sink": .05}),
        (.86, {"g": (-.12, -.58, 1.14), "b": (-.05, -.45, .89), "yaw": 0, "pitch": 12, "neck": 6, "hy": 6, "sink": .02}),
        (.96, {**HEAVY_RUN_GUARD, "hy": 0, "sink": 0}),
        (1, HEAVY_RUN_GUARD),
    ]},
    # #823: the greatsword sweeps flat: the blade swung back over the right shoulder on the wind-up, the hips coiled
    # right; then the hips drive round as the left foot plants and the blade comes round level at chest height from
    # right to left, edge leading, the arms long so the pommel stays off the chest, carried on wide of the left side and
    # held there before it comes back up to its upright carry (``HEAVY_SWORD_GUARD``: further out than the hammers', so
    # the long blade and wide quillons clear the head).
    "TwoHand_Sword_Run_Strike": {"weapon": "sword.great", "kind": "heavy", "guard": "TwoHand_Guard_Loop", "windup": .42, "contact": .55,
                                 "recovery": .72, "footfall": (.52, .48, .05), "keys": [
        (0, HEAVY_SWORD_GUARD),
        (.18, {"g": (-.42, -.34, 1.42), "b": (-.5, .2, .85), "yaw": -12, "pitch": 4, "hy": -10, "pl": (.8, .6, -.2)}),
        (.3, {"g": (-.58, -.2, 1.64), "b": (-.35, .75, .56), "yaw": -10, "pitch": -8, "neck": -6, "hy": -16}),
        (.42, {"g": (-.6, -.02, 1.86), "b": (-.25, .92, .3), "yaw": -6, "pitch": -10, "neck": -6, "hy": -20, "pl": (.6, .6, -.3)}),
        (.49, {"g": (-.56, -.5, 1.45), "b": (-.88, .18, .44), "yaw": -12, "pitch": -6, "neck": -4, "hy": -12, "pl": (.8, .35, -.5)}),
        (.53, {"g": (-.24, -.72, 1.5), "b": (-.35, -.65, .68), "yaw": 0, "pitch": 2, "neck": -4, "hy": 6, "sink": .03, "pl": (.3, .2, -1)}),
        (.55, {"g": (-.05, -.74, 1.42), "b": (.25, -.97, 0), "yaw": 6, "pitch": 4, "neck": -4, "hy": 14, "sink": .06}),
        (.62, {"g": (.36, -.62, 1.32), "b": (.8, .4, -.1), "yaw": 12, "pitch": 8, "neck": 4, "hy": 24, "sink": .08, "pl": (.8, .35, -.5)}),
        (.72, {"g": (.34, -.58, 1.42), "b": (.55, .3, .78), "yaw": 14, "pitch": 8, "neck": 4, "hy": 26, "sink": .08}),
        (.86, {"g": (0, -.62, 1.2), "b": (.3, -.6, .74), "yaw": 0, "pitch": 12, "neck": 4, "hy": 8, "sink": .02}),
        (.96, {**HEAVY_SWORD_GUARD, "hy": 0, "sink": 0}),
        (1, HEAVY_SWORD_GUARD),
    ]},
    # #823: the great weapons carried on the heavy run (``kind`` ``carry``), one heavy stride long: upright before the
    # right side of the chest in the heavy running strikes' own carry, so the strikes start and end on these loops' first
    # frame. The hammers and the great axe share ``HEAVY_RUN_GUARD``; the greatsword is held further out.
    "TwoHand_Run_Loop": {"weapon": "maul", "kind": "carry", "single": True, "keys": [(0, HEAVY_RUN_GUARD), (1, HEAVY_RUN_GUARD)]},
    "TwoHand_Sword_Run_Loop": {"weapon": "sword.great", "kind": "carry", "keys": [(0, HEAVY_SWORD_GUARD), (1, HEAVY_SWORD_GUARD)]},
    # #738: the maul's leap is a ground slam. In the air the maul is hauled up overhead with both hands, its head back;
    # as the feet touch it comes over the top and the body drops with it, the head slammed into the ground ahead, the
    # knees taking 0.34 m and the chest over the haft. It stays down a beat, then the body heaves up into the guard.
    "TwoHand_Jump_Strike": {"weapon": "maul", "kind": "leap", "duration": 1.0, "tuck": .22, "touch": .433, "windup": .37,
                            "contact": .467, "recovery": .66, "guard": "TwoHand_Guard_Loop", "keys": [
        (0, {"g": (-.2, -.2, 1.46), "b": (-.1, .2, .97), "yaw": -4, "pitch": -2, "lz": .28, "rz": .24, "ly": .02}),
        (.32, {"g": (-.2, .04, 1.84), "b": (0, .72, .69), "yaw": -6, "pitch": -12, "neck": -8, "hy": -4}),
        (.37, {"g": (-.2, .02, 1.85), "b": (0, .65, .76), "yaw": -6, "pitch": -11, "neck": -8, "hy": -4}),
        (.433, {"g": (-.2, -.46, 1.62), "b": (0, -.4, .92), "yaw": 0, "pitch": 4, "neck": -4, "hy": 0, "pz": .02, "lz": 0, "rz": 0, "ly": 0}),
        (.467, {"g": (-.18, -.62, .98), "b": (.06, -.75, -.66), "yaw": 2, "pitch": 18, "neck": -2, "hy": 4, "hp": 14, "pz": -.24, "rh": 8}),
        (.56, {"g": (-.22, -.62, .76), "b": (.1, -.6, -.8), "yaw": 4, "pitch": 20, "neck": -6, "hy": 8, "hp": 12, "pz": -.34, "rh": 12}),
        (.66, {"g": (-.22, -.61, .77), "b": (.1, -.61, -.79), "yaw": 4, "pitch": 19, "neck": -6, "hy": 8, "hp": 11, "pz": -.33, "rh": 12}),
        (.82, {"g": (-.1, -.42, 1.06), "b": (.1, -.45, .89), "yaw": -4, "pitch": 13, "neck": 2, "hy": 0, "hp": 4, "pz": -.08, "rh": 2}),
        (.93, {**MAUL_GUARD, "hp": 0, "pz": -.02, "rh": 0}),
        (1, MAUL_GUARD),
    ]},
    # --- #711: the bow in melee, in the left hand (it strikes with its upper limb), the right a fist.
    # #738: every bow strike goes from the bow guard (``Bow_Guard_Loop``) back to it, and the bow stays near upright, its
    # lower limb tipped forward, so the limb passes before the legs and the chest, never through them.
    # A: the bow drawn across before the right shoulder as the hips coil right, a beat; then the lead foot steps in, the
    # hips drive left ahead of the chest and the left arm whips the upper limb out across at the head, backhanded, the
    # right fist pulled back to the chin.
    "Bow_Bash_A": {"weapon": "bow", "kind": "body", "duration": .8, "windup": .34, "contact": .46, "recovery": .6,
                   "plants": {"l": [(0, .34), (.46, .62), (.9, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**BOW_GUARD, "pz": -.02}),
        (.22, {"g": (-.12, -.44, 1.32), "b": (-.42, .05, .9), "yaw": -22, "pitch": 6, "neck": 2, "hy": -16, "py": .03, "pz": -.05,
               "r": {"g": (-.22, -.2, 1.28)}}),
        (.34, {"g": (-.14, -.44, 1.34), "b": (-.46, .06, .89), "yaw": -26, "pitch": 6, "neck": 2, "hy": -20, "py": .04, "pz": -.06}),
        (.41, {"g": (.08, -.52, 1.32), "b": (0, -.05, 1), "yaw": -6, "pitch": 8, "hy": -2, "py": -.04, "pz": -.07, "ly": -.14, "lz": .05,
               "rh": 10}),
        (.46, {"g": (.24, -.54, 1.3), "b": (.45, -.1, .89), "yaw": 16, "pitch": 10, "hy": 18, "hp": 4, "py": -.12, "pz": -.08, "ly": -.26,
               "lz": 0, "rh": 20, "rw": 18, "r": {"g": (-.14, -.3, 1.4)}}),
        (.54, {"g": (.38, -.42, 1.26), "b": (.65, 0, .76), "yaw": 26, "pitch": 10, "hy": 26, "hp": 5, "py": -.13, "pz": -.08}),
        (.62, {"g": (.38, -.41, 1.26), "b": (.65, 0, .76), "yaw": 26, "pitch": 10, "hy": 26, "hp": 5, "py": -.13, "pz": -.08}),
        (.8, {"g": (.24, -.42, 1.22), "b": (.15, .04, .99), "yaw": 6, "pitch": 7, "hy": 4, "hp": 1, "py": -.03, "pz": -.03, "ly": -.08,
              "lz": .04, "rh": 4, "rw": 4, "r": BOW_GUARD["r"]}),
        (.9, {**BOW_GUARD, "hy": 0, "hp": 0, "py": 0, "pz": -.02, "ly": 0, "lz": 0, "rh": 0, "rw": 0}),
        (1, BOW_GUARD),
    ]},
    # B: the forehand that answers A (it was a push kick). The bow goes out wide to the left as the hips and chest coil
    # left and the right fist drops back to the hip, a beat; then the right heel turns out, the hips drive right ahead of
    # the chest and the left arm swings the upper limb in across the front at the head, carrying on past the right
    # shoulder.
    "Bow_Bash_B": {"weapon": "bow", "kind": "body", "duration": .8, "windup": .36, "contact": .48, "recovery": .62,
                   "plants": {"l": [(0, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**BOW_GUARD, "pz": -.02}),
        (.24, {"g": (.42, -.34, 1.3), "b": (.45, .12, .88), "yaw": 18, "pitch": 6, "neck": 2, "hy": 14, "px": .02, "pz": -.06,
               "r": {"g": (-.24, -.12, 1.16)}}),
        (.36, {"g": (.45, -.32, 1.3), "b": (.5, .14, .86), "yaw": 22, "pitch": 6, "neck": 2, "hy": 18, "px": .03, "pz": -.07}),
        (.43, {"g": (.24, -.56, 1.32), "b": (.05, -.05, 1), "yaw": 4, "pitch": 8, "hy": 2, "px": 0, "pz": -.08, "rh": 10, "rw": -10}),
        (.48, {"g": (-.02, -.56, 1.32), "b": (-.42, -.1, .9), "yaw": -16, "pitch": 10, "hy": -18, "px": -.03, "py": -.03, "pz": -.09, "rh": 20,
               "rw": -24}),
        (.56, {"g": (-.16, -.46, 1.28), "b": (-.62, 0, .78), "yaw": -24, "pitch": 10, "hy": -26, "px": -.04, "py": -.03, "pz": -.09, "rh": 22,
               "rw": -28}),
        (.62, {"g": (-.16, -.45, 1.28), "b": (-.62, 0, .78), "yaw": -24, "pitch": 10, "hy": -26, "px": -.04, "py": -.03, "pz": -.09}),
        (.8, {"g": (.12, -.44, 1.24), "b": (-.05, .05, 1), "yaw": -6, "pitch": 8, "hy": -6, "px": -.01, "py": -.01, "pz": -.04, "rh": 6, "rw": -6,
              "r": BOW_GUARD["r"]}),
        (.9, {**BOW_GUARD, "hy": 0, "px": 0, "py": 0, "pz": -.02, "rh": 0, "rw": 0}),
        (1, BOW_GUARD),
    ]},
    # On the run from the bow guard and back to it: the bow drawn across before the right shoulder on the stride, then
    # whipped out across at the head as the right foot lands, the right fist pulled back to the chin. #821: on the way
    # back the left thigh swings forward under the bow, so the recovery key holds it a little further ahead with the
    # lower limb tipped forward, clear of the thigh and a robe's skirt, before it settles into the guard.
    "Bow_Run_Strike": {"weapon": "bow", "kind": "run", "guard": "Bow_Guard_Loop", "windup": .42, "contact": .55, "recovery": .66, "keys": [
        (0, BOW_GUARD),
        (.2, {"g": (.06, -.56, 1.3), "b": (-.2, .05, .98), "yaw": -14, "pitch": 6, "r": {"g": (-.22, -.22, 1.28)}}),
        (.42, {"g": (-.02, -.6, 1.32), "b": (-.3, .02, .95), "yaw": -26, "pitch": 6}),
        (.49, {"g": (.08, -.62, 1.36), "b": (0, .02, 1), "yaw": -6, "pitch": 8}),
        (.55, {"g": (.24, -.58, 1.4), "b": (.45, .05, .89), "yaw": 16, "pitch": 10, "r": {"g": (-.14, -.3, 1.4)}}),
        (.66, {"g": (.36, -.5, 1.38), "b": (.63, .12, .77), "yaw": 24, "pitch": 10}),
        (.84, {"g": (.22, -.54, 1.32), "b": (.15, .3, .94), "yaw": 6, "pitch": 7, "r": BOW_GUARD["r"]}),
        (.94, BOW_GUARD),
        (1, BOW_GUARD),
    ]},
    # #738: the bow's leap is a spike with the lower limb. In the air the bow is raised high and upright, the right fist
    # out ahead; as the feet touch the body drops on to it and the left arm drives the lower limb's tip down into a
    # target before the knees, the knees taking 0.22 m, then the body rises into the bow guard.
    "Bow_Jump_Strike": {"weapon": "bow", "tip": -.62, "kind": "leap", "duration": 1.0, "tuck": .22, "touch": .433, "windup": .37,
                        "contact": .467, "recovery": .62, "guard": "Bow_Guard_Loop", "keys": [
        (0, {"g": (.2, -.4, 1.4), "b": (.1, .05, .99), "yaw": -4, "pitch": 2, "r": BOW_GUARD["r"], "lz": .28, "rz": .24, "ly": .02}),
        (.32, {"g": (.22, -.3, 1.76), "b": (.08, .25, .96), "yaw": 6, "pitch": -10, "neck": -8, "hy": 4, "r": {"g": (-.16, -.42, 1.36)}}),
        (.37, {"g": (.22, -.3, 1.77), "b": (.08, .26, .96), "yaw": 6, "pitch": -10, "neck": -8, "hy": 4}),
        (.433, {"g": (.2, -.5, 1.5), "b": (.06, .3, .95), "yaw": 2, "pitch": 4, "neck": -2, "hy": 0, "pz": .02, "lz": 0, "rz": 0, "ly": 0}),
        (.467, {"g": (.18, -.6, 1.12), "b": (.05, .36, .93), "yaw": -4, "pitch": 18, "neck": 0, "hy": -4, "hp": 10, "pz": -.16, "rh": 6,
                "r": {"g": (-.16, -.24, 1.3)}}),
        (.54, {"g": (.18, -.6, 1.02), "b": (.05, .38, .92), "yaw": -4, "pitch": 22, "neck": -2, "hy": -4, "hp": 12, "pz": -.22, "rh": 8}),
        (.62, {"g": (.18, -.59, 1.03), "b": (.05, .38, .92), "yaw": -4, "pitch": 21, "neck": -2, "hy": -4, "hp": 11, "pz": -.21, "rh": 8}),
        (.8, {"g": (.2, -.44, 1.2), "b": (.1, .12, .99), "yaw": 0, "pitch": 9, "neck": 2, "hy": 0, "hp": 3, "pz": -.05, "rh": 2,
              "r": BOW_GUARD["r"]}),
        (.92, {**BOW_GUARD, "hp": 0, "pz": -.02, "rh": 0}),
        (1, BOW_GUARD),
    ]},
}

# #1062 (mmorpg#1802, arcade cleave): the Warden's sword strikes authored to the game's strike table, each cut in the
# direction the table declares for it (the tip's travel over the active frames, 4 ticks before the contact to 2 after, on
# the figure's frontal plane: 0° flat toward its left, -90° straight down). Arcade timing: a short wind-up that shows the
# cut (raised for an overhead, drawn back to the side for a flat cut) and holds a beat, a strike over two or three frames,
# a long follow-through that carries the blade through and wide past the target line, then a quick return to the sword
# guard, the blade brought forward round the outside so its pommel never swings into the body. The chain
# (``Sword_Arc_A``, ``_B``, ``_Finisher``) and the nine directed cuts (``Sword_Arc_<High|Mid|Low>_<L|C|R>``, by the
# mouse's aim) are full-body ``body`` strikes, the run a ``run`` strike over the jog's legs and the jump a ``leap``.
ARC_GUARD = {"g": (-.2, -.28, 1.12), "b": (.1, -.75, .65), "yaw": -6, "pitch": 6, "neck": 0, "roll": 0}
# Every body field back at the guard's footing.
ARC_SETTLE = {**ARC_GUARD, **{name: 0 for name in ("hy", "hp", "hr", "px", "py", "lx", "ly", "lz", "lw", "lh", "rx", "ry", "rz", "rw", "rh")},
              "pz": -.02}
# The shield: pushed out ahead on a forehand's wind-up, pulled back and up out of a forehand's path, dropped low to the
# left out of a backhand's chamber, swung out to the left against a backhand, and up at the side over a low cut.
ARC_SHIELD_OUT = {"g": (.14, -.44, 1.28), "f": (-.2, -1, .1), "t": (.05, 0, 1)}
ARC_SHIELD_BACK = {"g": (.3, -.04, 1.32), "f": (.6, -.8, 0), "t": (0, 0, 1)}
ARC_SHIELD_LOW = {"g": (.3, -.22, .98), "f": (.45, -.9, 0), "t": (0, 0, 1)}
ARC_SHIELD_DROP = {"g": (.24, -.3, 1.04), "f": (.2, -1, 0), "t": (0, 0, 1)}
ARC_SHIELD_SWING = {"g": (.36, -.18, 1.1), "f": (.65, -.75, 0), "t": (0, 0, 1)}
ARC_SHIELD_HIGH = {"g": (.34, -.2, 1.3), "f": (.6, -.8, .1), "t": (0, 0, 1)}
# The chain's light strikes (0.8 s): the wind-up ends at 0.2 s, the blade lands at 0.267 s (the game fits the wind-up to
# its 12-tick contact), the follow-through carries on to 0.533 s and the guard is back at 0.733 s.
ARC_LIGHT = {"weapon": "sword", "kind": "body", "duration": .8, "windup": .25, "contact": .333, "recovery": .667}
# A directed cut (0.8 s): the wind-up ends at 0.233 s, the blade lands at 0.333 s (the table's 15-tick startup and the
# active window's 4 ticks before the contact), the follow-through carries on to 0.6 s and the guard is back at 0.767 s.
ARC_DIRECTED = {"weapon": "sword", "kind": "body", "duration": .8, "windup": .2917, "contact": .4167, "recovery": .75}
ARC_STEP = {"l": [(0, .12), (.4167, .75), (.958, 1)], "r": [(0, 1)]}
ARC_PIVOT = {"l": [(0, 1)], "r": [(0, 1)]}


def arc_hold(key, **change):
    """The wind-up's top held a beat: the same key, nudged."""
    return {**key, **change}


# The cocked forehand: blade up and back over the right shoulder, hips coiled right, the lead foot lifting to step.
ARC_COCK_FORE = {"g": (-.32, .02, 1.56), "b": (-.32, .5, .8), "yaw": -32, "pitch": -2, "neck": -2, "hy": -24, "py": .05, "pz": -.05,
                 "ly": -.04, "lz": .03, "l": ARC_SHIELD_OUT}
# The chambered backhand: blade over the left shoulder, hips turned left, the shield dropped out of its way.
ARC_COCK_BACK = {"g": (.08, -.3, 1.44), "b": (.74, .42, .52), "yaw": 26, "pitch": 0, "neck": -2, "hy": 24, "px": .03, "py": .02, "pz": -.06,
                 "lh": 6, "l": ARC_SHIELD_LOW}
# The return from a forehand's follow-through low on the left: the grip comes forward and the blade rises before it
# swings back to the right into the guard.
ARC_BACK_FROM_LEFT = {"g": (.04, -.6, 1.1), "b": (.5, -.66, .56), "yaw": 16, "pitch": 9, "hy": 20, "py": -.08, "pz": -.06, "rh": 10, "rw": 12}
# The return from a backhand's follow-through on the right: up over the top into the guard.
ARC_BACK_FROM_RIGHT = {"g": (-.3, -.24, 1.36), "b": (-.3, -.4, .87), "yaw": -16, "pitch": 6, "hy": -12, "px": -.01, "py": -.02, "pz": -.04,
                       "rh": 6, "rw": -8, "l": SHIELD_GUARD}
ARC_NEAR_GUARD = {"g": (-.14, -.32, 1.12), "b": (.2, -.74, .64), "yaw": 0, "pitch": 7, "hy": 4, "py": -.02, "pz": -.03, "rh": 3, "rw": 3,
                  "l": SHIELD_GUARD}

ARC_STRIKES = {
    # First: a diagonal forehand (-55°). The blade snaps up and back over the right shoulder as the hips coil right and
    # the shield pushes out, a beat, then the lead foot skips in, the hips fire left ahead of the chest and the blade
    # cuts down across from high right to low left, landing as the foot plants; it carries on low and wide past the left
    # hip, the chest and hips wound round after it, and comes forward and up into the guard.
    "Sword_Arc_A": {**ARC_LIGHT, "plants": {"l": [(0, .12), (.333, .667), (.917, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**ARC_SETTLE, "l": SHIELD_GUARD}),
        (.1, {"g": (-.28, -.14, 1.4), "b": (-.3, .1, .95), "yaw": -18, "pitch": 2, "hy": -12, "py": .03, "pz": -.04}),
        (.21, ARC_COCK_FORE),
        (.25, arc_hold(ARC_COCK_FORE, g=(-.33, .04, 1.57), yaw=-34, hy=-26, ly=-.06, lz=.04)),
        (.29, {"g": (-.24, -.3, 1.6), "b": (-.12, -.5, .86), "yaw": -10, "pitch": 4, "neck": 0, "hy": 4, "py": -.04, "pz": -.06,
               "ly": -.18, "lz": .05}),
        (.333, {"g": (-.04, -.56, 1.38), "b": (.45, -.8, -.4), "yaw": 16, "pitch": 10, "hy": 26, "py": -.12, "pz": -.08,
                "ly": -.28, "lz": 0, "rh": 16, "rw": 16, "l": ARC_SHIELD_BACK}),
        (.42, {"g": (.14, -.42, 1.0), "b": (.66, -.42, -.62), "yaw": 30, "pitch": 15, "hy": 36, "py": -.14, "pz": -.09, "rh": 20, "rw": 22}),
        (.56, {"g": (.2, -.26, .98), "b": (.74, .1, -.66), "yaw": 36, "pitch": 16, "hy": 40, "py": -.14, "pz": -.1, "rh": 22, "rw": 24}),
        (.667, {"g": (.19, -.26, .99), "b": (.74, .08, -.67), "yaw": 35, "pitch": 15, "hy": 39, "py": -.14, "pz": -.1}),
        (.76, ARC_BACK_FROM_LEFT),
        (.84, {**ARC_NEAR_GUARD, "ly": -.08, "lz": .03}),
        (.917, ARC_SETTLE),
        (1, ARC_GUARD),
    ]},
    # Second: a flat backhand at the chest (-155°). The blade chambers over the left shoulder as the hips turn left and
    # the shield drops out of its way, a beat; then the rear heel turns out, the hips drive right ahead of the chest and
    # the blade sweeps flat across, edge first, on round wide past the right side as the shield swings out against it,
    # and comes up over the top into the guard.
    "Sword_Arc_B": {**ARC_LIGHT, "plants": ARC_PIVOT, "keys": [
        (0, {**ARC_SETTLE, "l": SHIELD_GUARD}),
        (.1, {"g": (-.04, -.4, 1.38), "b": (.4, -.4, .82), "yaw": 8, "pitch": 4, "hy": 8, "pz": -.04, "l": ARC_SHIELD_DROP}),
        (.21, ARC_COCK_BACK),
        (.25, arc_hold(ARC_COCK_BACK, g=(.09, -.28, 1.45), yaw=28, hy=26)),
        (.29, {"g": (.02, -.5, 1.42), "b": (.62, -.68, .38), "yaw": 10, "pitch": 4, "neck": 0, "hy": 6, "px": .01, "py": -.03, "pz": -.07,
               "lh": 0, "rh": 10, "rw": -10}),
        (.333, {"g": (-.12, -.58, 1.36), "b": (-.22, -.97, -.06), "yaw": -14, "pitch": 8, "hy": -20, "px": -.03, "py": -.08, "pz": -.08,
                "rh": 18, "rw": -22, "l": ARC_SHIELD_SWING}),
        (.42, {"g": (-.36, -.38, 1.3), "b": (-.9, -.42, -.06), "yaw": -32, "pitch": 8, "hy": -36, "px": -.05, "py": -.08, "pz": -.09,
               "rh": 22, "rw": -30}),
        (.56, {"g": (-.44, -.1, 1.3), "b": (-.78, .6, .02), "yaw": -42, "pitch": 6, "hy": -44, "px": -.05, "py": -.06, "pz": -.09,
               "rh": 24, "rw": -34}),
        (.667, {"g": (-.44, -.08, 1.31), "b": (-.76, .62, .04), "yaw": -42, "pitch": 6, "hy": -44, "px": -.05, "py": -.06, "pz": -.09}),
        (.8, ARC_BACK_FROM_RIGHT),
        (.917, ARC_SETTLE),
        (1, ARC_GUARD),
    ]},
    # Finisher: an overhead cleave down the centre line (-90°). The blade goes up and back over the head as the body
    # rises on the rear leg and the lead foot lifts, held a beat at the top; then a long lead step, the body dropping on
    # to it, and the blade comes over the top and straight down through the target into the ground ahead, the knees deep
    # a beat under it before the heave back into the guard.
    "Sword_Arc_Finisher": {"weapon": "sword", "kind": "body", "duration": 1.1, "windup": .212, "contact": .303, "recovery": .667,
                           "plants": {"l": [(0, .06), (.303, .667), (.94, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**ARC_SETTLE, "l": SHIELD_GUARD}),
        (.08, {"g": (-.26, -.16, 1.48), "b": (-.2, -.05, .98), "yaw": -10, "pitch": 0, "hy": -6, "py": .03, "pz": -.04, "l": ARC_SHIELD_OUT}),
        (.152, {"g": (-.2, .02, 1.78), "b": (-.12, .58, .8), "yaw": -14, "pitch": -12, "neck": -6, "hy": -12, "hp": -6, "py": .08, "pz": 0,
                "rh": 10, "ly": -.12, "lz": .07}),
        (.212, {"g": (-.19, .04, 1.8), "b": (-.12, .6, .79), "yaw": -14, "pitch": -13, "neck": -6, "hy": -13, "hp": -7, "py": .09, "pz": .01,
                "rh": 12, "ly": -.24, "lz": .08}),
        (.258, {"g": (-.16, -.44, 1.86), "b": (-.03, -.28, .96), "yaw": -6, "pitch": -2, "neck": -3, "hy": -4, "hp": 2, "py": -.04, "pz": -.05,
                "ly": -.36, "lz": .05}),
        (.303, {"g": (-.12, -.76, 1.26), "b": (-.02, -.9, -.42), "yaw": 4, "pitch": 14, "neck": 2, "hy": 8, "hp": 12, "py": -.2, "pz": -.18,
                "ly": -.44, "lz": 0, "rh": 28, "l": {"g": (.46, -.36, 1.0), "f": (.75, -.65, 0), "t": (0, 0, 1)}}),
        (.38, {"g": (-.18, -.62, .88), "b": (-.22, -.62, -.75), "yaw": 6, "pitch": 26, "neck": 4, "hy": 12, "hp": 18, "py": -.28, "pz": -.25, "rh": 30}),
        (.55, {"g": (-.26, -.44, .92), "b": (-.45, -.32, -.83), "yaw": 6, "pitch": 26, "hy": 12, "hp": 18, "py": -.28, "pz": -.25}),
        (.667, {"g": (-.26, -.43, .94), "b": (-.45, -.33, -.83), "yaw": 6, "pitch": 25, "hy": 12, "hp": 17, "py": -.27, "pz": -.24}),
        (.82, {"g": (-.2, -.34, 1.14), "b": (-.05, -.65, .76), "yaw": -2, "pitch": 10, "neck": 2, "hy": 3, "hp": 4, "py": -.1, "pz": -.07,
               "ly": -.18, "lz": .05, "rh": 8, "l": SHIELD_GUARD}),
        (.94, ARC_SETTLE),
        (1, ARC_GUARD),
    ]},
    # Running: the forehand diagonal (-55°) on the stride, the chest lunging forward over it; from the sword guard over
    # the jog's legs back to it, the shield swinging out to the left against the cut.
    "Sword_Arc_Run": {"weapon": "sword", "kind": "run", "guard": "Sword_Idle", "windup": .42, "contact": .55, "recovery": .82, "keys": [
        (0, {**ARC_GUARD, "l": SHIELD_GUARD}),
        (.2, {"g": (-.28, -.12, 1.4), "b": (-.3, .1, .95), "yaw": -20, "pitch": 4}),
        (.38, {"g": (-.34, .02, 1.56), "b": (-.34, .52, .78), "yaw": -34, "pitch": 0, "l": ARC_SHIELD_OUT}),
        (.42, {"g": (-.35, .04, 1.57), "b": (-.35, .53, .77), "yaw": -36, "pitch": 0}),
        (.49, {"g": (-.32, -.46, 1.58), "b": (-.16, -.5, .85), "yaw": -12, "pitch": 8}),
        (.55, {"g": (-.04, -.66, 1.32), "b": (.48, -.78, -.4), "yaw": 18, "pitch": 16,
               "l": {"g": (.42, -.12, 1.22), "f": (.8, -.55, .1), "t": (0, 0, 1)}}),
        (.66, {"g": (.16, -.44, 1.04), "b": (.8, -.36, -.48), "yaw": 30, "pitch": 18}),
        (.82, {"g": (.2, -.34, 1.04), "b": (.84, -.06, -.54), "yaw": 32, "pitch": 16, "l": {"g": (.42, -.2, 1.12), "f": (.75, -.65, .1), "t": (0, 0, 1)}}),
        (.88, {"g": (.02, -.52, 1.12), "b": (.5, -.66, .56), "yaw": 14, "pitch": 10}),
        (.94, {"g": (-.16, -.32, 1.12), "b": (.15, -.75, .62), "yaw": -2, "pitch": 7, "l": SHIELD_GUARD}),
        (1, ARC_GUARD),
    ]},
    # Jumping: an overhead slam (-90°). Up in the air the blade goes high over the head and back, the shield out ahead;
    # as the feet touch it comes over the top and straight down into a target on the ground ahead, the knees taking the
    # landing (0.27 m) with the chest bent over the blow, held, then the body rises into the guard.
    "Sword_Arc_Jump": {"weapon": "sword", "kind": "leap", "duration": 1.0, "tuck": .22, "touch": .433, "windup": .32,
                       "contact": .467, "recovery": .867, "guard": "Sword_Idle", "keys": [
        (0, {"g": (-.22, -.2, 1.42), "b": (-.1, -.3, .95), "yaw": -8, "pitch": 0, "l": SHIELD_GUARD, "lz": .28, "rz": .24, "ly": .02}),
        (.2, {"g": (-.2, -.02, 1.8), "b": (-.1, .45, .89), "yaw": -12, "pitch": -8, "neck": -5, "l": ARC_SHIELD_OUT}),
        (.32, {"g": (-.19, .04, 1.84), "b": (-.1, .55, .83), "yaw": -14, "pitch": -12, "neck": -6, "hy": -8}),
        (.4, {"g": (-.16, -.4, 1.86), "b": (-.03, -.3, .95), "yaw": -6, "pitch": 0, "neck": -2, "hy": -2}),
        (.433, {"g": (-.13, -.64, 1.5), "b": (-.02, -.97, .2), "yaw": 0, "pitch": 8, "neck": 0, "hy": 2, "pz": .02, "lz": 0, "rz": 0, "ly": 0}),
        (.467, {"g": (-.12, -.66, 1.12), "b": (-.03, -.85, -.52), "yaw": 4, "pitch": 18, "hy": 6, "hp": 10, "pz": -.16, "rh": 8,
                "l": {"g": (.4, -.3, 1.06), "f": (.7, -.7, 0), "t": (0, 0, 1)}}),
        (.55, {"g": (-.16, -.56, .86), "b": (-.15, -.6, -.79), "yaw": 6, "pitch": 28, "hy": 8, "hp": 16, "pz": -.27, "rh": 12}),
        (.7, {"g": (-.17, -.55, .88), "b": (-.16, -.6, -.78), "yaw": 6, "pitch": 27, "hy": 8, "hp": 15, "pz": -.26, "rh": 12}),
        (.867, {"g": (-.18, -.36, 1.08), "b": (0, -.7, .7), "yaw": -2, "pitch": 9, "hy": 2, "hp": 3, "pz": -.06, "rh": 3, "l": SHIELD_GUARD}),
        (.96, {**ARC_GUARD, "hy": 0, "hp": 0, "pz": -.02, "rh": 0}),
        (1, ARC_GUARD),
    ]},
    # The directed cuts. High_L: the diagonal forehand (-55°) cut at head height, stepping in.
    "Sword_Arc_High_L": {**ARC_DIRECTED, "plants": ARC_STEP, "keys": [
        (0, {**ARC_SETTLE, "l": SHIELD_GUARD}),
        (.12, {"g": (-.28, -.12, 1.44), "b": (-.3, .15, .94), "yaw": -18, "pitch": 2, "hy": -12, "py": .03, "pz": -.04}),
        (.25, {**ARC_COCK_FORE, "g": (-.34, .04, 1.62), "b": (-.36, .55, .75), "yaw": -34, "pitch": -4, "neck": -3, "hy": -26}),
        (.2917, {**ARC_COCK_FORE, "g": (-.35, .06, 1.63), "b": (-.36, .56, .74), "yaw": -36, "pitch": -4, "neck": -3, "hy": -28, "ly": -.06, "lz": .04}),
        (.36, {"g": (-.26, -.32, 1.76), "b": (-.2, -.45, .87), "yaw": -12, "pitch": 0, "neck": 0, "hy": 2, "py": -.03, "pz": -.05,
               "ly": -.18, "lz": .05}),
        (.4167, {"g": (-.06, -.58, 1.72), "b": (.55, -.8, -.2), "yaw": 14, "pitch": 6, "hy": 24, "py": -.1, "pz": -.07, "ly": -.26, "lz": 0,
                 "rh": 14, "rw": 14, "l": ARC_SHIELD_BACK}),
        (.5, {"g": (.14, -.46, 1.24), "b": (.74, -.4, -.54), "yaw": 28, "pitch": 10, "hy": 34, "py": -.12, "pz": -.08, "rh": 18, "rw": 20}),
        (.68, {"g": (.2, -.26, 1.0), "b": (.74, .12, -.66), "yaw": 36, "pitch": 14, "hy": 40, "py": -.13, "pz": -.09, "rh": 20, "rw": 22}),
        (.75, {"g": (.19, -.26, 1.01), "b": (.74, .1, -.67), "yaw": 35, "pitch": 14, "hy": 39, "py": -.13, "pz": -.09}),
        (.82, ARC_BACK_FROM_LEFT),
        (.89, {**ARC_NEAR_GUARD, "ly": -.08, "lz": .03}),
        (.958, ARC_SETTLE),
        (1, ARC_GUARD),
    ]},
    # High_C: the overhead (-90°): raised high over the head and back on a short lead step, held, then straight down the
    # centre line through head height and on down low before the lead foot.
    "Sword_Arc_High_C": {**ARC_DIRECTED, "plants": ARC_STEP, "keys": [
        (0, {**ARC_SETTLE, "l": SHIELD_GUARD}),
        (.12, {"g": (-.26, -.12, 1.56), "b": (-.2, .1, .97), "yaw": -10, "pitch": -2, "hy": -6, "py": .03, "pz": -.03, "l": ARC_SHIELD_OUT}),
        (.25, {"g": (-.19, .04, 1.82), "b": (-.12, .58, .8), "yaw": -14, "pitch": -12, "neck": -6, "hy": -12, "hp": -6, "py": .08, "pz": 0,
               "rh": 10, "ly": -.06, "lz": .04}),
        (.2917, {"g": (-.19, .05, 1.83), "b": (-.12, .6, .79), "yaw": -15, "pitch": -13, "neck": -6, "hy": -13, "hp": -7, "py": .09, "pz": 0,
                 "rh": 11, "ly": -.08, "lz": .05}),
        (.36, {"g": (-.16, -.4, 1.88), "b": (-.03, -.22, .97), "yaw": -6, "pitch": -2, "neck": -3, "hy": -4, "hp": 2, "py": -.03, "pz": -.04,
               "ly": -.18, "lz": .05}),
        (.4167, {"g": (-.12, -.74, 1.72), "b": (-.02, -.98, -.12), "yaw": 4, "pitch": 8, "neck": 0, "hy": 6, "hp": 6, "py": -.12, "pz": -.09,
                 "ly": -.28, "lz": 0, "rh": 18, "l": {"g": (.4, -.34, 1.04), "f": (.7, -.7, 0), "t": (0, 0, 1)}}),
        (.5, {"g": (-.16, -.66, 1.1), "b": (-.12, -.7, -.7), "yaw": 6, "pitch": 22, "hy": 10, "hp": 14, "py": -.2, "pz": -.16, "rh": 22}),
        (.68, {"g": (-.24, -.44, .96), "b": (-.42, -.34, -.84), "yaw": 6, "pitch": 22, "hy": 10, "hp": 14, "py": -.2, "pz": -.16}),
        (.75, {"g": (-.24, -.43, .97), "b": (-.42, -.35, -.84), "yaw": 6, "pitch": 21, "hy": 10, "hp": 13, "py": -.19, "pz": -.15}),
        (.87, {"g": (-.2, -.32, 1.14), "b": (-.05, -.65, .76), "yaw": -2, "pitch": 9, "neck": 2, "hy": 3, "hp": 4, "py": -.06, "pz": -.06,
               "ly": -.12, "lz": .04, "rh": 6, "l": SHIELD_GUARD}),
        (.958, ARC_SETTLE),
        (1, ARC_GUARD),
    ]},
    # High_R: the diagonal backhand (-125°): chambered high over the left shoulder with the hips turned left, held, cut
    # down across from high left to low right on the rear heel's turn, wide past the right side.
    "Sword_Arc_High_R": {**ARC_DIRECTED, "plants": ARC_PIVOT, "keys": [
        (0, {**ARC_SETTLE, "l": SHIELD_GUARD}),
        (.12, {"g": (-.04, -.4, 1.42), "b": (.4, -.35, .85), "yaw": 8, "pitch": 2, "hy": 8, "pz": -.04, "l": ARC_SHIELD_DROP}),
        (.25, {"g": (.1, -.22, 1.66), "b": (.6, .5, .62), "yaw": 28, "pitch": -4, "neck": -3, "hy": 24, "px": .03, "py": .03, "pz": -.05,
               "lh": 6, "l": ARC_SHIELD_LOW}),
        (.2917, {"g": (.11, -.2, 1.67), "b": (.6, .52, .61), "yaw": 30, "pitch": -4, "neck": -3, "hy": 26, "px": .03, "py": .03, "pz": -.05}),
        (.36, {"g": (-.04, -.48, 1.76), "b": (.2, -.62, .76), "yaw": 12, "pitch": 2, "neck": 0, "hy": 6, "px": .01, "py": -.03, "pz": -.06,
               "lh": 0, "rh": 8, "rw": -8}),
        (.4167, {"g": (-.14, -.6, 1.68), "b": (-.45, -.82, -.32), "yaw": -14, "pitch": 8, "hy": -20, "px": -.03, "py": -.08, "pz": -.08,
                 "rh": 18, "rw": -22, "l": ARC_SHIELD_SWING}),
        (.5, {"g": (-.34, -.42, 1.26), "b": (-.86, -.32, -.4), "yaw": -30, "pitch": 10, "hy": -34, "px": -.05, "py": -.09, "pz": -.09,
              "rh": 22, "rw": -30}),
        (.68, {"g": (-.42, -.16, 1.12), "b": (-.72, .45, -.52), "yaw": -40, "pitch": 10, "hy": -42, "px": -.05, "py": -.08, "pz": -.09,
               "rh": 24, "rw": -34}),
        (.75, {"g": (-.42, -.15, 1.13), "b": (-.72, .46, -.51), "yaw": -40, "pitch": 10, "hy": -42, "px": -.05, "py": -.08, "pz": -.09}),
        (.87, {**ARC_BACK_FROM_RIGHT, "g": (-.3, -.26, 1.28), "b": (-.25, -.5, .83), "yaw": -14, "hy": -10}),
        (.958, ARC_SETTLE),
        (1, ARC_GUARD),
    ]},
    # Mid_L: the flat forehand at the chest (-25°): drawn back flat to the right side with the hips coiled right, held,
    # swept across from right to left on a lead step, the shield lifted back out of its way, and on round past the left.
    "Sword_Arc_Mid_L": {**ARC_DIRECTED, "plants": ARC_STEP, "keys": [
        (0, {**ARC_SETTLE, "l": SHIELD_GUARD}),
        (.12, {"g": (-.32, -.16, 1.24), "b": (-.5, .3, .81), "yaw": -18, "pitch": 4, "hy": -12, "py": .03, "pz": -.04}),
        (.25, {"g": (-.4, 0, 1.3), "b": (-.62, .76, .18), "yaw": -38, "pitch": 4, "hy": -30, "py": .05, "pz": -.06, "rh": 6,
               "ly": -.04, "lz": .03, "l": ARC_SHIELD_OUT}),
        (.2917, {"g": (-.41, .02, 1.31), "b": (-.62, .77, .17), "yaw": -40, "pitch": 4, "hy": -32, "py": .05, "pz": -.06, "rh": 6,
                 "ly": -.06, "lz": .04}),
        (.36, {"g": (-.32, -.42, 1.38), "b": (-.7, -.68, .24), "yaw": -16, "pitch": 6, "hy": -6, "py": -.03, "pz": -.06, "rh": 8,
               "ly": -.16, "lz": .05}),
        (.4167, {"g": (-.06, -.62, 1.28), "b": (.3, -.95, -.15), "yaw": 10, "pitch": 8, "hy": 18, "py": -.1, "pz": -.07, "ly": -.24, "lz": 0,
                 "rh": 14, "rw": 16, "l": ARC_SHIELD_BACK}),
        (.5, {"g": (.24, -.46, 1.18), "b": (.94, -.18, -.28), "yaw": 32, "pitch": 10, "hy": 36, "py": -.12, "pz": -.08, "rh": 18, "rw": 22}),
        (.68, {"g": (.3, -.2, 1.12), "b": (.72, .6, -.34), "yaw": 44, "pitch": 10, "hy": 44, "py": -.12, "pz": -.08, "rh": 22, "rw": 26}),
        (.75, {"g": (.3, -.19, 1.12), "b": (.71, .61, -.34), "yaw": 43, "pitch": 10, "hy": 43, "py": -.12, "pz": -.08}),
        (.82, {**ARC_BACK_FROM_LEFT, "g": (.1, -.54, 1.2), "b": (.6, -.5, .62)}),
        (.89, {**ARC_NEAR_GUARD, "ly": -.08, "lz": .03}),
        (.958, ARC_SETTLE),
        (1, ARC_GUARD),
    ]},
    # Mid_C: the thrust. Drawn back to the right hip with the point forward and the hips coiled, held; then the rear heel
    # lifts, the rear leg drives, the lead foot slides out and the point goes straight in along one line at the chest,
    # driven on past it at full stretch before the body comes back into the guard.
    "Sword_Arc_Mid_C": {**ARC_DIRECTED, "plants": {"l": [(0, .2917), (.4167, .75), (.958, 1)], "r": [(0, 1)]}, "keys": [
        (0, {**ARC_SETTLE, "l": SHIELD_GUARD}),
        (.12, {"g": (-.26, -.08, 1.2), "b": (-.05, -.99, .1), "yaw": -16, "pitch": 2, "hy": -10, "py": .03, "pz": -.04}),
        (.25, {"g": (-.28, .1, 1.18), "b": (-.02, -1, .04), "yaw": -34, "pitch": 0, "hy": -24, "py": .07, "pz": -.07, "l": ARC_SHIELD_OUT}),
        (.2917, {"g": (-.28, .12, 1.18), "b": (-.02, -1, .04), "yaw": -35, "pitch": 0, "hy": -25, "py": .08, "pz": -.07}),
        (.36, {"g": (-.2, -.24, 1.21), "b": (.02, -1, .02), "yaw": -14, "pitch": 4, "hy": -6, "py": -.08, "pz": -.07, "ly": -.22, "lz": .05,
               "rh": 14}),
        (.4167, {"g": (-.13, -.64, 1.25), "b": (.05, -1, 0), "yaw": 8, "pitch": 10, "hy": 16, "py": -.24, "pz": -.1, "ly": -.4, "lz": 0,
                 "rh": 26, "rw": 10, "l": {"g": (.3, -.1, 1.12), "f": (.5, -.85, 0), "t": (0, 0, 1)}}),
        (.5, {"g": (-.1, -.8, 1.24), "b": (.06, -1, -.02), "yaw": 12, "pitch": 12, "hy": 18, "py": -.3, "pz": -.12, "rh": 30}),
        (.68, {"g": (-.11, -.78, 1.22), "b": (.05, -1, -.04), "yaw": 12, "pitch": 12, "hy": 18, "py": -.3, "pz": -.12, "rh": 30}),
        (.75, {"g": (-.11, -.77, 1.22), "b": (.05, -1, -.04), "yaw": 12, "pitch": 11, "hy": 17, "py": -.29, "pz": -.12, "rh": 29}),
        (.87, {"g": (-.2, -.4, 1.14), "b": (.1, -.8, .55), "yaw": 0, "pitch": 7, "hy": 6, "py": -.08, "pz": -.05, "ly": -.16, "lz": .04,
               "rh": 6, "rw": 2, "l": SHIELD_GUARD}),
        (.958, ARC_SETTLE),
        (1, ARC_GUARD),
    ]},
    # Mid_R: the flat backhand at the chest (-155°), as the chain's second strike on the directed timing.
    "Sword_Arc_Mid_R": {**ARC_DIRECTED, "plants": ARC_PIVOT, "keys": [
        (0, {**ARC_SETTLE, "l": SHIELD_GUARD}),
        (.12, {"g": (-.04, -.4, 1.38), "b": (.4, -.4, .82), "yaw": 8, "pitch": 4, "hy": 8, "pz": -.04, "l": ARC_SHIELD_DROP}),
        (.25, ARC_COCK_BACK),
        (.2917, arc_hold(ARC_COCK_BACK, g=(.09, -.28, 1.45), yaw=28, hy=26)),
        (.36, {"g": (.02, -.5, 1.42), "b": (.62, -.68, .38), "yaw": 10, "pitch": 4, "neck": 0, "hy": 6, "px": .01, "py": -.03, "pz": -.07,
               "lh": 0, "rh": 10, "rw": -10}),
        (.4167, {"g": (-.12, -.58, 1.36), "b": (-.22, -.97, -.06), "yaw": -14, "pitch": 8, "hy": -20, "px": -.03, "py": -.08, "pz": -.08,
                 "rh": 18, "rw": -22, "l": ARC_SHIELD_SWING}),
        (.5, {"g": (-.36, -.38, 1.3), "b": (-.9, -.42, -.06), "yaw": -32, "pitch": 8, "hy": -36, "px": -.05, "py": -.08, "pz": -.09,
              "rh": 22, "rw": -30}),
        (.68, {"g": (-.44, -.1, 1.3), "b": (-.78, .6, .02), "yaw": -42, "pitch": 6, "hy": -44, "px": -.05, "py": -.06, "pz": -.09,
               "rh": 24, "rw": -34}),
        (.75, {"g": (-.44, -.08, 1.31), "b": (-.76, .62, .04), "yaw": -42, "pitch": 6, "hy": -44, "px": -.05, "py": -.06, "pz": -.09}),
        (.87, ARC_BACK_FROM_RIGHT),
        (.958, ARC_SETTLE),
        (1, ARC_GUARD),
    ]},
    # Low_L: the low diagonal forehand (-60°): cocked at the right shoulder, held, then a deep lead step with the body
    # dropping and the blade cut down across to the knee on the left, carried on low and wide past the lead leg.
    "Sword_Arc_Low_L": {**ARC_DIRECTED, "plants": ARC_STEP, "keys": [
        (0, {**ARC_SETTLE, "l": SHIELD_GUARD}),
        (.12, {"g": (-.28, -.12, 1.36), "b": (-.3, .1, .95), "yaw": -18, "pitch": 2, "hy": -12, "py": .03, "pz": -.05}),
        (.25, {"g": (-.36, 0, 1.44), "b": (-.42, .45, .79), "yaw": -32, "pitch": 0, "neck": 0, "hy": -24, "py": .05, "pz": -.08,
               "ly": -.04, "lz": .03, "l": ARC_SHIELD_OUT}),
        (.2917, {"g": (-.37, .02, 1.45), "b": (-.42, .46, .78), "yaw": -34, "pitch": 0, "neck": 0, "hy": -26, "py": .05, "pz": -.09,
                 "ly": -.06, "lz": .04}),
        (.36, {"g": (-.3, -.44, 1.16), "b": (-.38, -.86, .34), "yaw": -10, "pitch": 10, "neck": 2, "hy": 0, "hp": 6, "py": -.08, "pz": -.14,
               "ly": -.2, "lz": .05}),
        (.4167, {"g": (-.06, -.62, .86), "b": (.3, -.72, -.62), "yaw": 14, "pitch": 20, "neck": 4, "hy": 22, "hp": 12, "py": -.18, "pz": -.2,
                 "ly": -.32, "lz": 0, "rh": 20, "rw": 16, "l": ARC_SHIELD_HIGH}),
        (.5, {"g": (.2, -.6, .8), "b": (.72, -.44, -.54), "yaw": 28, "pitch": 24, "hy": 34, "hp": 14, "py": -.2, "pz": -.22, "rh": 24, "rw": 22}),
        (.68, {"g": (.3, -.42, .86), "b": (.8, .2, -.56), "yaw": 36, "pitch": 22, "hy": 40, "hp": 14, "py": -.2, "pz": -.22, "rh": 24, "rw": 24}),
        (.75, {"g": (.29, -.42, .88), "b": (.8, .19, -.56), "yaw": 35, "pitch": 21, "hy": 39, "hp": 13, "py": -.19, "pz": -.21}),
        (.82, {**ARC_BACK_FROM_LEFT, "g": (.06, -.54, 1.02), "b": (.55, -.6, .58), "pitch": 12, "hp": 6, "py": -.12, "pz": -.12}),
        (.89, {**ARC_NEAR_GUARD, "pitch": 8, "hp": 2, "ly": -.08, "lz": .03}),
        (.958, ARC_SETTLE),
        (1, ARC_GUARD),
    ]},
    # Low_C: the low flat sweep at the knee (-5°): drawn back low to the right side as the body sinks, held, swept flat
    # across from right to left on a deep lead step with the chest bent over it, and round past the lead leg.
    "Sword_Arc_Low_C": {**ARC_DIRECTED, "plants": ARC_STEP, "keys": [
        (0, {**ARC_SETTLE, "l": SHIELD_GUARD}),
        (.12, {"g": (-.32, -.14, 1.12), "b": (-.5, .2, .84), "yaw": -18, "pitch": 6, "hy": -12, "hp": 4, "py": .03, "pz": -.07}),
        (.25, {"g": (-.42, .02, .96), "b": (-.6, .75, -.2), "yaw": -36, "pitch": 12, "hy": -28, "hp": 8, "py": .04, "pz": -.14, "rh": 4,
               "ly": -.04, "lz": .03, "l": {"g": (.2, -.42, 1.3), "f": (-.1, -1, .1), "t": (.05, 0, 1)}}),
        (.2917, {"g": (-.43, .04, .96), "b": (-.6, .76, -.2), "yaw": -38, "pitch": 12, "hy": -30, "hp": 8, "py": .04, "pz": -.15, "rh": 4,
                 "ly": -.06, "lz": .04}),
        (.36, {"g": (-.36, -.42, .82), "b": (-.66, -.72, -.2), "yaw": -14, "pitch": 18, "hy": -4, "hp": 12, "py": -.08, "pz": -.2, "rh": 10,
               "ly": -.2, "lz": .05}),
        (.4167, {"g": (-.06, -.68, .72), "b": (.22, -.96, -.12), "yaw": 6, "pitch": 26, "neck": 6, "hy": 20, "hp": 16, "py": -.2, "pz": -.28,
                 "ly": -.34, "lz": 0, "rh": 24, "rw": 16, "l": ARC_SHIELD_HIGH}),
        (.5, {"g": (.26, -.64, .74), "b": (.96, -.22, -.16), "yaw": 30, "pitch": 26, "hy": 36, "hp": 16, "py": -.2, "pz": -.28, "rh": 26, "rw": 22}),
        (.68, {"g": (.32, -.26, .76), "b": (.8, .56, -.18), "yaw": 40, "pitch": 24, "hy": 42, "hp": 14, "py": -.2, "pz": -.27, "rh": 26, "rw": 24}),
        (.75, {"g": (.31, -.26, .78), "b": (.8, .55, -.18), "yaw": 39, "pitch": 23, "hy": 41, "hp": 13, "py": -.19, "pz": -.26}),
        (.82, {**ARC_BACK_FROM_LEFT, "g": (.1, -.56, .98), "b": (.6, -.55, .58), "pitch": 14, "hp": 8, "py": -.14, "pz": -.16}),
        (.89, {**ARC_NEAR_GUARD, "pitch": 9, "hp": 3, "pz": -.06, "ly": -.08, "lz": .03}),
        (.958, ARC_SETTLE),
        (1, ARC_GUARD),
    ]},
    # Low_R: the low diagonal backhand (-120°): chambered by the left shoulder with the hips turned left, held, then the
    # rear heel turns out and the body sinks as the blade cuts down across to the knee on the right and on low past the
    # right leg.
    "Sword_Arc_Low_R": {**ARC_DIRECTED, "plants": ARC_PIVOT, "keys": [
        (0, {**ARC_SETTLE, "l": SHIELD_GUARD}),
        (.12, {"g": (-.04, -.4, 1.36), "b": (.4, -.4, .82), "yaw": 8, "pitch": 2, "hy": 8, "pz": -.04, "l": ARC_SHIELD_DROP}),
        (.25, {"g": (.1, -.24, 1.4), "b": (.75, .4, .52), "yaw": 28, "pitch": 2, "hy": 24, "px": .03, "py": .02, "pz": -.08, "lh": 6,
               "l": {"g": (.3, -.4, 1.3), "f": (.3, -.95, .1), "t": (0, 0, 1)}}),
        (.2917, {"g": (.11, -.22, 1.41), "b": (.75, .42, .51), "yaw": 30, "pitch": 2, "hy": 26, "px": .03, "py": .02, "pz": -.09, "lh": 6}),
        (.36, {"g": (0, -.5, 1.16), "b": (.35, -.8, .48), "yaw": 10, "pitch": 10, "hy": 4, "hp": 6, "px": .01, "py": -.06, "pz": -.14,
               "lh": 0, "rh": 10, "rw": -10}),
        (.4167, {"g": (-.14, -.62, .84), "b": (-.26, -.8, -.54), "yaw": -14, "pitch": 20, "neck": 4, "hy": -18, "hp": 12, "px": -.02, "py": -.16,
                 "pz": -.2, "rh": 20, "rw": -22, "l": {"g": (.34, -.24, 1.24), "f": (.6, -.8, .1), "t": (0, 0, 1)}}),
        (.5, {"g": (-.32, -.46, .72), "b": (-.78, -.44, -.44), "yaw": -30, "pitch": 22, "hy": -32, "hp": 14, "px": -.04, "py": -.17, "pz": -.22,
              "rh": 24, "rw": -30}),
        (.68, {"g": (-.4, -.22, .76), "b": (-.7, .5, -.5), "yaw": -38, "pitch": 22, "hy": -40, "hp": 14, "px": -.04, "py": -.16, "pz": -.22,
               "rh": 24, "rw": -32}),
        (.75, {"g": (-.4, -.21, .78), "b": (-.7, .5, -.5), "yaw": -37, "pitch": 21, "hy": -39, "hp": 13, "px": -.04, "py": -.15, "pz": -.21}),
        (.87, {"g": (-.28, -.26, 1.2), "b": (-.2, -.55, .81), "yaw": -12, "pitch": 8, "hy": -10, "hp": 4, "px": -.01, "py": -.04, "pz": -.06,
               "rh": 6, "rw": -8, "l": SHIELD_GUARD}),
        (.958, ARC_SETTLE),
        (1, ARC_GUARD),
    ]},
}
STRIKES.update(ARC_STRIKES)

# #737: the full-body standing strikes (``kind`` ``body``) drive the attack from the ground up. A key may also turn the
# pelvis about its head (``hy`` yaw, ``hp`` pitch, ``hr`` roll, signed as the chest's), move it (``px``, ``py``, ``pz``)
# and move each foot's ball from where it stands in the idle (``lx``/``ly``/``lz``, ``rx``...), turn the foot about
# its ball (``lw``/``rw``, positive toward the figure's left) and lift its heel about the ball (``lh``/``rh``,
# degrees). A field a key leaves out holds its last value, and the tracks never overshoot a key, so a foot keyed in one
# place stays there: the legs reach their feet with two-bone IK, the knees over the toes, and the toes stay flat on
# the ground. The phases are fractions of the clip: the wind-up ends at ``windup`` (the strike starts), the weapon
# lands at ``contact`` and the recovery starts at ``recovery``; ``plants`` lists, per foot, the spans it stands still.
# #738: a jumping strike of ``kind`` ``leap`` keys the same fields: tucked in the air by ``tuck``, the body fields take
# over from ``touch``, where both feet plant on the idle's footing, and it ends in the clip named by ``guard``. A running
# strike that names its ``guard`` holds its keys over the run's legs from the first frame to the last, and records its
# phases when it names them.
BODY_FIELDS = {"hy": 0, "hp": 0, "hr": 0, "px": 0, "py": 0, "pz": 0,
               "lx": 0, "ly": 0, "lz": 0, "lw": 0, "lh": 0, "rx": 0, "ry": 0, "rz": 0, "rw": 0, "rh": 0}
# #738: each family's footing under its guard (as ready_clips.py's ``STANCES``), added to every key of its ``body`` and
# ``leap`` strikes, so they start and end standing as the guard stands and a planted foot stays planted. The hands' keys
# move with the pelvis (``px``, ``py``, ``pz``) and the chest takes back the stance's hip turn (``hy``), so the upper body
# holds its keys over the new footing. The left foot leads.
STANCES = {
    # The spear keeps its distance: a long stance, the lead foot well out, the weight back on the bent rear leg.
    "spear": {"ly": -.14, "ry": .1, "rx": -.03, "rw": -24, "hy": -14, "py": .05, "pz": -.06},
    # The maul commits its weight: wide and low, both feet turned out.
    "maul": {"lx": .09, "rx": -.09, "ly": -.06, "ry": .06, "lw": 12, "rw": -18, "pz": -.09},
    # The daggers are light on the balls of the feet: a shorter stance than the idle's, both heels up, the knees soft.
    "dagger": {"ry": -.05, "lh": 10, "rh": 16, "rw": 10, "pz": -.03},
    "dagger.l": {"ry": -.05, "lh": 10, "rh": 16, "rw": 10, "pz": -.03},
    # The staff stands square on a two-handed base, the feet a little wider than the hips.
    "staff": {"lx": .06, "rx": -.06, "ly": -.04, "ry": .04, "lw": 6, "rw": -6, "pz": -.04},
    # The sword and shield guard is the library ``Sword_Idle``: its bladed footing, the shield side forward, the feet a
    # little wider than the idle's and the body sunk into the knees.
    "sword": {"lx": -.05, "ly": -.03, "rx": -.045, "ry": -.035, "pz": -.1},
    # The mace stands as the sword, a little squarer.
    "mace": {"ly": -.08, "ry": .06, "rw": -18, "hy": -8, "py": .02, "pz": -.04},
    # The fists: the lead foot ahead, the rear heel up and turned out.
    "fist": {"ly": -.1, "ry": .07, "rw": -18, "rh": 14, "hy": -10, "pz": -.04},
    # The bow stands open: the feet apart and turned out, the bow side forward.
    "bow": {"lx": .05, "rx": -.07, "ly": -.05, "ry": .06, "lw": 16, "rw": -20, "pz": -.03},
}

# #711: hit reactions and deaths, full body, played on the victim. A key (fraction, fields) holds every field it leaves
# out at the previous key's value: the chest's ``yaw``, ``pitch``, ``roll``, ``neck`` and ``look``; the whole body
# turned about the pelvis by ``tip`` (positive pitches it forward), ``lean`` (positive to its left) and ``spin``
# (positive to its left), in that order, and moved by ``px``, ``py``, ``pz`` (in its own frame before the spin); each
# arm swung forward (``lf``/``rf``), out (``lo``/``ro``) and its elbow bent (``le``/``re``); each ankle moved from where
# it stands in the idle by ``lx``/``ly``/``lz`` (``rx``...) and planted there ``lp``/``rp`` of the way (1: the feet stay
# planted while the body moves; 0: they ride the body). ``peak`` is the hit's moment; a death records when it hits
# the ground (``land``) and how it lies.
# The lowest an ankle and a ball of the foot may go (metres above the ground) while the body falls and lies.
FLOOR = (.07, .02)
REACT_FIELDS = {"yaw": 0, "pitch": 0, "roll": 0, "neck": 0, "look": 0, "tip": 0, "lean": 0, "spin": 0, "px": 0, "py": 0, "pz": 0,
                "lf": 0, "lo": 0, "le": 0, "rf": 0, "ro": 0, "re": 0, "lx": 0, "ly": 0, "lz": 0, "lp": 1, "rx": 0, "ry": 0, "rz": 0, "rp": 1}
REACTS = {
    # A small flinch from a hit on the left: the chest snaps away to the right and the left shoulder back, the weight
    # shifts on to the right foot, the right arm lifts for balance, then all eases back.
    "Hit_Light_L": {"duration": .4, "side": "left", "peak": .25, "keys": [
        (0, {}), (.25, {"roll": -9, "yaw": 12, "neck": 4, "look": -10, "px": -.04, "pz": -.015, "lo": 8, "le": 15, "ro": 14, "re": 10}),
        (.55, {"roll": -3, "yaw": 4, "neck": 1, "look": -3, "px": -.012, "pz": -.005, "lo": 3, "le": 5, "ro": 4, "re": 3}), (1, REACT_FIELDS)]},
    "Hit_Light_R": {"duration": .4, "side": "right", "peak": .25, "keys": [
        (0, {}), (.25, {"roll": 9, "yaw": -12, "neck": 4, "look": 10, "px": .04, "pz": -.015, "ro": 8, "re": 15, "lo": 14, "le": 10}),
        (.55, {"roll": 3, "yaw": -4, "neck": 1, "look": 3, "px": .012, "pz": -.005, "ro": 3, "re": 5, "lo": 4, "le": 3}), (1, REACT_FIELDS)]},
    # A heavy blow to the chest: the chest jolted back and the arms thrown forward, the right foot stepping back to
    # catch the weight, then a step back in and up into the idle.
    "Hit_Heavy_Front": {"duration": .7, "side": "front", "peak": .14, "keys": [
        (0, {}), (.14, {"pitch": -14, "neck": 12, "py": .06, "lf": 28, "rf": 28, "le": 30, "re": 30}),
        (.24, {"pitch": -10, "neck": 8, "py": .12, "pz": -.03, "ry": .14, "rz": .07, "lf": 22, "rf": 22}),
        (.36, {"pitch": -2, "neck": 2, "py": .16, "pz": -.07, "ry": .26, "rz": 0, "lf": 10, "rf": 10, "le": 20, "re": 20}),
        (.55, {"pitch": 6, "neck": 0, "py": .12, "pz": -.05, "ry": .26, "lf": 4, "rf": 4, "le": 12, "re": 12}),
        (.72, {"pitch": 3, "py": .04, "pz": -.02, "ry": .1, "rz": .05}), (1, REACT_FIELDS)]},
    # Thrown back: the arms flung up, the knees buckling, the body tipping over backwards on to its back, a small
    # bounce, and lying still with the arms out and the head rolled aside.
    "Death_Back": {"duration": 1.4, "side": "front", "peak": .1, "land": .7, "lies": "back", "keys": [
        (0, {}), (.1, {"pitch": -12, "neck": 10, "py": .06, "lf": 45, "rf": 45, "le": 30, "re": 30}),
        (.3, {"pitch": -6, "neck": 4, "tip": -12, "py": .1, "pz": -.22, "lf": 55, "rf": 50, "lo": 20, "ro": 20}),
        (.52, {"tip": -50, "py": .26, "pz": -.5, "lp": .3, "rp": .3, "lf": 40, "rf": 40, "lo": 45, "ro": 45, "neck": -8}),
        (.7, {"tip": -90, "py": .38, "pz": -.77, "lp": 0, "rp": 0, "lf": 6, "rf": 8, "lo": 70, "ro": 65, "le": 12, "re": 14, "neck": 8}),
        (.8, {"tip": -83, "pz": -.75, "neck": 4}),
        (1, {"tip": -87, "pz": -.78, "lf": -4, "rf": -2, "lo": 60, "ro": 52, "le": 6, "re": 8, "neck": 6, "look": 35})]},
    # Folding forward: doubled over, the knees giving way on to the ground, then pitching forward on to the front, the
    # arms out to the sides and the head turned on its cheek.
    "Death_Fwd": {"duration": 1.5, "side": "front", "peak": .1, "land": .74, "lies": "front", "keys": [
        (0, {}), (.1, {"pitch": 18, "neck": 10, "py": .04, "lf": 12, "rf": 12, "le": 50, "re": 50}),
        (.38, {"pitch": 24, "neck": 12, "tip": 8, "py": .12, "pz": -.42, "lf": 18, "rf": 18, "le": 45, "re": 45}),
        (.56, {"pitch": 14, "neck": 4, "tip": 40, "py": -.06, "pz": -.52, "lp": .5, "rp": .5, "lo": 25, "ro": 25, "le": 30, "re": 30}),
        (.74, {"pitch": 0, "neck": -6, "tip": 90, "py": -.4, "pz": -.76, "lp": 0, "rp": 0, "lo": 55, "ro": 50, "lf": 0, "rf": 0, "le": 20, "re": 20}),
        (.84, {"tip": 84, "pz": -.74, "look": 30}),
        (1, {"tip": 87, "pz": -.77, "neck": -10, "look": 70, "lf": -10, "rf": -10, "lo": 70, "ro": 65, "le": 10, "re": 10})]},
    # Spun round to its right by the blow, staggering, the arms flung wide, the knees giving way and toppling on to its
    # right side, lying curled with the left arm thrown over.
    "Death_Spin": {"duration": 1.6, "side": "left", "peak": .08, "land": .76, "lies": "side", "keys": [
        (0, {}), (.08, {"yaw": 20, "roll": -10, "spin": -20, "lp": .6, "rp": .6, "lo": 30, "ro": 40, "le": 20}),
        (.3, {"yaw": 30, "roll": -6, "spin": -110, "lp": .2, "rp": .2, "pz": -.08, "lo": 60, "ro": 55, "lf": 20}),
        (.52, {"yaw": 14, "roll": -14, "spin": -180, "lean": -20, "px": -.08, "pz": -.25, "lp": 0, "rp": 0, "lo": 45, "ro": 35, "le": 40}),
        (.76, {"yaw": 0, "roll": -4, "spin": -205, "lean": -88, "px": -.3, "pz": -.74, "lo": 20, "lf": 60, "rf": 60, "ro": 10, "le": 30, "re": 20, "neck": 6}),
        (.86, {"lean": -82, "pz": -.72}),
        (1, {"lean": -86, "pz": -.75, "pitch": 14, "lf": 60, "lo": 10, "le": 40, "rf": 80, "ro": 0, "re": 30, "neck": 10, "look": -15})]},
}

CLIPS = (*STRIKES, *REACTS)
# The #391 chain joints the full-body clips key, and how far the panels follow the thighs (as the social clips).
CAPE = "cape_01"
SWING = {"share": .7, "front": 70.0, "sideShare": .8, "side": 75.0, "back": 20.0}
BACK = Vector((0, 1, 0))
PLUMB = ("skirt_f_03", "skirt_l_02", "skirt_r_02")


def validate(p, inputs):
    if type(p) is not dict or set(p) != {"schemaVersion", "clips", "sockets", "limits"}:
        raise ValueError("strike clips require exactly schemaVersion, clips, sockets and limits")
    limits = p["limits"]
    if (type(limits) is not dict or set(limits) != {"joints"} or set(limits["joints"]) != set(LIMITED)
            or any(set(j) != {"x", "y", "z"} or any(len(j[a]) != 2 for a in "xyz") for j in limits["joints"].values())):
        raise ValueError(f"strike clips need the joint limits of {LIMITED} (x, y, z ranges)")
    clips = p["clips"]
    if p["schemaVersion"] != 1 or type(clips) is not list or not clips or len(set(clips)) != len(clips) or any(c not in CLIPS for c in clips):
        raise ValueError(f"strike clips must be distinct names from {CLIPS}")
    sockets = p["sockets"]
    if type(sockets) is not dict or set(sockets) != set(SOCKETS):
        raise ValueError(f"strike clips need the sockets {SOCKETS}")
    for name, socket in sockets.items():
        if set(socket) != {"joint", "translation", "rotation"} or len(socket["translation"]) != 3 or len(socket["rotation"]) != 4:
            raise ValueError(f"socket {name} needs joint, translation and rotation")
    if set(inputs) != {"target"}:
        raise ValueError("strike clips take exactly the declared input target")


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


def window(u, start, end):
    return smooth((u - start) / (end - start))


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


def palm_frame(point, y_axis, z_hint, offset=PALM):
    """The palm (wrist) frame whose ``offset`` point lands on ``point``."""
    m = frame_of(Vector(), y_axis, z_hint)
    m.translation = point - m.to_3x3() @ offset
    return m


class Rig:
    def __init__(self, rig, sockets, rest_gltf, limits=None):
        self.rig = rig
        self.bones = rig.pose.bones
        self.rest = {b.name: b.matrix_local.copy() for b in rig.data.bones}
        # The last forearm twist per side (``place_grip``), radians.
        self.twist = {}
        self.rest_gltf = rest_gltf
        limit_rig(self, rest_gltf, limits)
        # The socket frame in its joint's bone frame: the frame in armature space is the bone matrix times this.
        self.socket = {}
        for name, s in sockets.items():
            joint, r = s["joint"], s["rotation"]
            local = Matrix.LocRotScale(Vector(s["translation"]), Quaternion((r[3], r[0], r[1], r[2])), Vector((1, 1, 1)))
            self.socket[name] = (joint, self.rest[joint].inverted() @ C4 @ rest_gltf[joint] @ local)
        # The palms: at the wrist, +Y along the hand toward the fingers, +Z out of the palm (down in the rest T-pose).
        for side in "lr":
            joint = f"hand_{side}"
            rest = self.rest[joint]
            self.socket[f"palm_{side}"] = (joint, rest.inverted() @ frame_of(rest.translation, rest.to_3x3() @ Y, Vector((0, 0, -1))))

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
    #918: with the joint limits (``Rig.limits``), ``arm_solve`` places the arm inside them instead."""
    joint, local = rig.socket[socket]
    side = joint[-1]
    upper, lower, hand = ARMS[side]
    if rig.limits:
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
        # #738: the twist about the forearm, unwrapped to the turn nearest the last frame's, so the forearm never
        # flips half a turn between frames when the hand's twist passes 180 degrees.
        angle = 2 * math.atan2(projected.dot(axis), relative.w)
        last = rig.twist.get(side)
        if last is None:
            angle = math.remainder(angle, 2 * math.pi)
        else:
            angle += 2 * math.pi * round((last - angle) / (2 * math.pi))
        rig.twist[side] = angle
        m = (Quaternion(axis, angle * .5).to_matrix() @ fore.matrix.to_3x3()).to_4x4()
        m.translation = fore.head.copy()
        fore.matrix = m
        bpy.context.view_layer.update()
    m = rotation.to_4x4()
    m.translation = rig.bones[hand].head.copy()
    rig.bones[hand].matrix = m
    bpy.context.view_layer.update()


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
        out = {}
        for name in self.joints[side]:
            la, ra, _ = self.shapes[side][a][name].decompose()
            lb, rb, _ = self.shapes[side][b][name].decompose()
            if ra.dot(rb) < 0:
                rb.negate()
            out[name] = Matrix.Translation(la.lerp(lb, u)) @ ra.slerp(rb, u).to_matrix().to_4x4()
        return out


def secondary(rig, follow=0.0):
    """The #391 chain pose of this frame (as adapters/blender/social_clips.py): per chain joint it keys, its local
    rotation (glTF xyzw) under its parent (``pelvis``, ``spine_03`` for ``cape_01``, the joint above for the plumb
    joints). The front panel rides the higher thigh, each side panel follows its own thigh out and forward, and past the
    knee both hang plumb over the shin; the back panel and the cape hang but never pass into the legs or the back."""
    down = Vector((0, 0, -1))
    thigh = {s: (rig.bones[LEGS[s][1]].head - rig.bones[LEGS[s][0]].head).normalized() for s in "lr"}
    lift = {s: math.degrees(math.atan2(max(0.0, -thigh[s].y), max(1e-6, -thigh[s].z))) if thigh[s].z < 0 else 90.0 for s in "lr"}
    reach = max(0.0, *(math.degrees(math.asin(max(0.0, min(1.0, thigh[s].y)))) for s in "lr"))
    turn = lambda degrees: Matrix.Rotation(math.radians(degrees), 3, Vector((1, 0, 0))) @ down

    def toward(direction, share, limit):
        angle = min(limit, share * math.degrees(down.angle(direction)))
        axis = down.cross(direction)
        return Matrix.Rotation(math.radians(angle), 3, axis.normalized()) @ down if axis.length > 1e-6 else down

    directions = {
        "skirt_f_01": turn(-min(SWING["front"], SWING["share"] * max(lift.values()))),
        "skirt_b_01": turn(min(SWING["back"], SWING["share"] * reach)),
        "skirt_l_01": toward(thigh["l"], SWING["sideShare"], SWING["side"]),
        "skirt_r_01": toward(thigh["r"], SWING["sideShare"], SWING["side"]),
    }
    spine = rig.bones["spine_03"].matrix.to_3x3()
    back = (spine @ rig.rest["spine_03"].to_3x3().inverted() @ BACK).normalized()
    cape = down.copy()
    if cape.dot(back) < .1:
        cape = (cape + back * (.1 - cape.dot(back))).normalized()
    directions[CAPE] = cape
    gltf = lambda m: C4.to_3x3().inverted() @ m @ C4.to_3x3()
    out, swings = {}, {}
    for joint, direction in directions.items():
        parent = "spine_03" if joint == CAPE else "pelvis"
        delta = (rig.bones[parent].matrix.to_3x3() @ rig.rest[parent].to_3x3().inverted())
        parent_world = gltf(delta) @ rig.rest_gltf[parent].to_3x3()
        swings[joint] = gltf(down.rotation_difference(direction).to_matrix())
        out[joint] = (parent_world.inverted() @ swings[joint]).to_quaternion()
    # The chain joints rest with no rotation in the world, so a joint hanging plumb under a turned first joint (the
    # joints between keep its turn) takes its inverse turn: the front panel from its third joint, past the knee.
    for joint in PLUMB:
        out[joint] = swings[joint[:-2] + "01"].inverted().to_quaternion()
    return {joint: [round(q.x, 5), round(q.y, 5), round(q.z, 5), round(q.w, 5)] for joint, q in out.items()}


def record_chains(rig, poses):
    chains = {}
    for pose in poses:
        rig.apply(pose)
        for joint, rotation in secondary(rig).items():
            chains.setdefault(joint, []).append(rotation)
    return {"sampleRate": FPS, "joints": chains}



def root_point(p):
    """An armature-space point in the root's glTF axes (+Y up, +Z facing), rounded."""
    g = C4.inverted() @ p
    return [round(g.x, 4), round(g.y, 4), round(g.z, 4)]


def frames_of(duration):
    return int(round(duration * FPS))


def turn_chest(rig, yaw=0.0, pitch=0.0, roll=0.0, neck=0.0, gaze=.5, look=0.0):
    """Spread a chest turn over spine_01-03; the neck and head take back ``gaze`` of the yaw and half the pitch, then
    tip by ``neck`` (negative looks up) and turn ``look`` degrees more to the figure's left."""
    for joint, share in SPINE:
        if yaw:
            rotate_world(rig, joint, UP, yaw * share)
        if pitch:
            rotate_world(rig, joint, X, pitch * share)
        if roll:
            rotate_world(rig, joint, Y, -roll * share)
    if yaw * gaze - look:
        rotate_world(rig, "neck_01", UP, -yaw * gaze + look)
    if pitch - 2 * neck:
        rotate_world(rig, "neck_01", X, -pitch * .5 + neck)


def blend(a, b, w):
    la, ra, _ = a.decompose()
    lb, rb, _ = b.decompose()
    return Matrix.LocRotScale(la.lerp(lb, w), ra.slerp(rb, w), Vector((1, 1, 1)))


def one_shot(duration, frame):
    count = frames_of(duration)
    return [frame(k / count) for k in range(count + 1)]


def blend_poses(a, b, w):
    return {name: blend(a[name], b[name], w) for name in a}


def item_frame(position, y_axis, x_hint):
    """A grip frame at ``position`` whose +Y is ``y_axis`` and +X (the edge) as close to ``x_hint`` as it can be."""
    yy = y_axis.normalized()
    xx = x_hint - yy * x_hint.dot(yy)
    if xx.length < 1e-4:
        xx = (Vector((0, 0, 1)) if abs(yy.z) < .9 else Vector((1, 0, 0))).cross(yy)
    xx.normalize()
    m = Matrix((xx, yy, xx.cross(yy))).transposed().to_4x4()
    m.translation = position
    return m


def shield_frame(g, face, top):
    """The shield grip frame: its face (+Z) towards ``face`` and its top (+Y) towards ``top``."""
    zz = face.normalized()
    yy = (top - zz * top.dot(zz)).normalized()
    m = Matrix((yy.cross(zz), yy, zz)).transposed().to_4x4()
    m.translation = g
    return m


def reach(rig, socket, frame, limit=20.0):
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


def hermite(keys, u):
    """A curve through ``keys`` ((fraction, value) pairs, values floats or Vectors): the slope at an inner key is its
    neighbours' difference over their spacing, the ends ease in and out, and it holds past the ends."""
    if u <= keys[0][0]:
        return keys[0][1]
    if u >= keys[-1][0]:
        return keys[-1][1]
    i = max(k for k in range(len(keys) - 1) if keys[k][0] <= u)
    (t0, p0), (t1, p1) = keys[i], keys[i + 1]

    def slope(k):
        if k == 0 or k == len(keys) - 1:
            return p0 * 0
        return (keys[k + 1][1] - keys[k - 1][1]) / (keys[k + 1][0] - keys[k - 1][0])

    h = t1 - t0
    s = (u - t0) / h
    s2, s3 = s * s, s * s * s
    return (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * h * slope(i) + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * h * slope(i + 1)


def monotone(keys, u):
    """A scalar curve through ``keys`` that never overshoots them (#737): flat at a key that is a turn or a hold, else
    the harmonic mean of the slopes beside it, so two equal keys hold the value exactly between them."""
    if u <= keys[0][0]:
        return keys[0][1]
    if u >= keys[-1][0]:
        return keys[-1][1]
    i = max(k for k in range(len(keys) - 1) if keys[k][0] <= u)
    (t0, p0), (t1, p1) = keys[i], keys[i + 1]

    def slope(k):
        if k == 0 or k == len(keys) - 1:
            return 0.0
        a = (keys[k][1] - keys[k - 1][1]) / (keys[k][0] - keys[k - 1][0])
        b = (keys[k + 1][1] - keys[k][1]) / (keys[k + 1][0] - keys[k][0])
        return 0.0 if a * b <= 0 else 2 * a * b / (a + b)

    h = t1 - t0
    s = (u - t0) / h
    s2, s3 = s * s, s * s * s
    return (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * h * slope(i) + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * h * slope(i + 1)


def body_tracks(keys, stance=None):
    """The #737 body fields' keys, each key holding what it leaves out at the previous key's value, on the family's
    stance (#738)."""
    held, tracks = dict(BODY_FIELDS), {name: [] for name in BODY_FIELDS}
    stance = stance or {}
    for u, key in keys:
        held.update({name: key[name] for name in BODY_FIELDS if name in key})
        for name in BODY_FIELDS:
            tracks[name].append((u, float(held[name]) + stance.get(name, 0.0)))
    return tracks


class Motion:
    """A strike's keys as curves: the right grip and weapon direction, the chest scalars and the left hand's key."""

    def __init__(self, spec, off="l"):
        keys = spec["keys"]
        self.grip = [(u, v(k["g"])) for u, k in keys]
        self.blade = [(u, v(k["b"]).normalized()) for u, k in keys]
        self.chest = {name: [(u, float(k.get(name, 0.0))) for u, k in keys] for name in ("yaw", "pitch", "roll", "neck")}
        # The striking palm (or a staff's +Z) and the elbow pole, each through the keys that name it.
        self.extra = {name: [(u, v(k[name])) for u, k in keys if name in k] for name in ("z", "e", "pl")}
        self.left = {}
        for u, k in keys:
            for name, value in k.get(off, {}).items():
                self.left.setdefault(name, []).append((u, v(value)))
        # A key that leaves the left hand out holds it where the last named it.
        named = [u for u, k in keys if off in k]
        for name, track in self.left.items():
            if named and track[-1][0] < keys[-1][0]:
                track.append((keys[-1][0], track[-1][1]))

    def at(self, u):
        g, b = hermite(self.grip, u), hermite(self.blade, u).normalized()
        return g, b, {name: hermite(track, u) for name, track in self.chest.items()}

    def left_at(self, u):
        return {name: hermite(track, u) for name, track in self.left.items()}

    def extra_at(self, u):
        return {name: hermite(track, u) for name, track in self.extra.items() if track}


class Striker:
    """The clip-independent state of one strike: the rig, its weapon, the striking hand, the finger shapes and the
    motion."""

    def __init__(self, rig, seed, clip):
        self.rig, self.seed, self.clip = rig, seed, clip
        self.spec = STRIKES[clip]
        self.weapon = WEAPONS[self.spec["weapon"]]
        self.side = self.spec.get("hand", self.weapon.get("side", "r"))
        self.off = "l" if self.side == "r" else "r"
        self.motion = Motion(self.spec, self.off)
        self.hands = Hands(rig, seed)
        self.fist = self.weapon["socket"] == "fist"
        self.socket = f"palm_{self.side}" if self.fist else self.weapon["socket"]
        # #738: a clip may strike with another point up the item (``tip``), as a staff with its head.
        self.reach = self.spec.get("tip", self.weapon.get("tip"))
        self.tip = KNUCKLES if self.fist else Vector((0, self.reach, 0))
        self.stance = STANCES.get(self.spec["weapon"], {}) if self.spec["kind"] in ("body", "leap") else {}
        self.shift = Vector(tuple(self.stance.get(name, 0.0) for name in ("px", "py", "pz")))
        self.body = body_tracks(self.spec["keys"], self.stance) if self.spec["kind"] in ("body", "leap") else None
        self.edge = None
        if self.body:
            # Where the idle stands each foot: its ankle, its ball and how the foot and the toes are turned.
            rig.apply(seed)
            self.feet = {side: (rig.head(LEGS[side][2]), rig.head(LEGS[side][3]), rig.bones[LEGS[side][2]].matrix.to_3x3(),
                                rig.bones[LEGS[side][3]].matrix.to_3x3()) for side in "lr"}

    def place_body(self, u):
        """#737: turn and move the pelvis, then stand each leg on its foot's key: the ball where the key puts it, the
        foot turned about it and its heel lifted, the knee bending over the toes and the toes flat."""
        rig = self.rig
        k = {name: monotone(track, u) for name, track in self.body.items()}
        head = rig.head("pelvis")
        rotate_world(rig, "pelvis", UP, k["hy"])
        rotate_world(rig, "pelvis", X, k["hp"])
        rotate_world(rig, "pelvis", Y, -k["hr"])
        pelvis = rig.bones["pelvis"]
        m = pelvis.matrix.copy()
        m.translation = head + Vector((k["px"], k["py"], k["pz"]))
        pelvis.matrix = m
        bpy.context.view_layer.update()
        for side in "lr":
            thigh, calf, foot, ball = LEGS[side]
            ankle0, ball0, foot0, toes0 = self.feet[side]
            at = ball0 + Vector((k[side + "x"], k[side + "y"], k[side + "z"]))
            yaw = Matrix.Rotation(math.radians(k[side + "w"]), 3, UP)
            back = yaw @ (ankle0 - ball0)
            # The heel rises about the ball: the ball-to-ankle line turns up by the heel's angle.
            heel = Matrix.Rotation(math.radians(k[side + "h"]), 3, back.cross(UP).normalized())
            outward = .25 if side == "l" else -.25
            two_bone(rig, thigh, calf, foot, at + heel @ back, yaw @ Vector((outward, -1, 0)))
            for joint, turn in ((foot, heel @ yaw @ foot0), (ball, yaw @ toes0)):
                f = turn.to_4x4()
                f.translation = rig.head(joint)
                rig.bones[joint].matrix = f
                bpy.context.view_layer.update()
        return k

    def weapon_frame(self, u, du=.01):
        """The striking hand's socket frame at ``u``: the grip and direction of the keys, the edge (+X) turned along the
        strike point's motion (half a turn toward it when it barely moves). A fist turns its palm (+Z) toward the key's
        ``z``, the bow its string (+Z) back toward the body."""
        g, b, chest = self.motion.at(u)
        extra = self.motion.extra_at(u)
        if self.fist:
            hint = extra.get("z", Vector((0, 0, -1)))
            return palm_frame(g, b, hint, offset=KNUCKLES), chest
        if self.weapon["socket"] == "bow":
            return frame_of(g, b, extra.get("z", Vector((-.3, .8, 0)))), chest
        a, b0, _ = self.motion.at(max(0.0, u - du))
        c, b1, _ = self.motion.at(min(1.0, u + du))
        reach = self.reach
        velocity = (c + b1 * reach) - (a + b0 * reach)
        sideways = velocity - b * velocity.dot(b)
        hint = Vector((-.2, -.3, .9)) if self.weapon["socket"] in ("weapon", "offhand") else Vector((-.4, -.6, .3))
        w = min(1.0, sideways.length / .06)
        edge = hint.normalized().lerp(sideways.normalized() if sideways.length > 1e-6 else hint.normalized(), w)
        if self.weapon["socket"] == "staff":
            return frame_of(g, b, extra.get("z", Vector((-.4, -.6, .3)))), chest
        # #738: every one-handed item is symmetric about its blade, so either edge may lead: keep the one nearest the
        # last frame's, and the hand never rolls half a turn between frames when the swing reverses.
        edge = edge - b * edge.dot(b)
        # #823: a one-sided head (the great axe's edge, the great hammer's face: ``single``, or a clip played with one)
        # always leads with +X.
        if self.edge is not None and edge.dot(self.edge) < 0 and not (self.weapon.get("single") or self.spec.get("single")):
            edge = -edge
        self.edge = edge
        return item_frame(g, b, edge), chest

    def place(self, u, body=True, hands=True, chest_turn=True):
        """Turn the chest and put both hands on their keys, on whatever body the rig holds. #918: ``hands`` off poses
        the body and chest only; ``chest_turn`` off places the hands on the body and chest the rig already holds."""
        rig = self.rig
        frame, chest = self.weapon_frame(u)
        extra = self.motion.extra_at(u)
        # #738: the hands ride the stance's pelvis offset and the chest takes back its hip turn.
        frame = Matrix.Translation(self.shift) @ frame

        def hold(socket, target, pole):
            reach(rig, socket, target)
            place_grip(rig, socket, target, pole)

        if chest_turn and self.body and body:
            # The head stays on the target while the hips and chest turn and lean under it.
            k = self.place_body(u)
            turn_chest(rig, chest["yaw"] - self.stance.get("hy", 0.0), chest["pitch"], chest["roll"], chest["neck"] - .6 * k["hp"], gaze=.7,
                       look=-.8 * (k["hy"] - self.stance.get("hy", 0.0)))
        elif chest_turn:
            turn_chest(rig, chest["yaw"], chest["pitch"], chest["roll"], chest["neck"])
        if not hands:
            return frame
        hold(self.socket, frame, extra.get("e", POLE[self.side]))
        left = self.weapon["left"]
        keys = self.motion.left_at(u)
        if "g" in keys:
            keys["g"] = keys["g"] + self.shift
        off = self.off
        if left == "shaft":
            shaft = frame.to_3x3().col[1].normalized()
            back = frame.to_3x3().col[2]
            want = rig.head("upperarm_l") + v(SHAFT_REACH)
            low, high = self.weapon["range"]
            z = Vector((-back.x, back.y, back.z))
            on = min(high, max(low, (want - frame.translation).dot(shaft)))
            # #738: where that point is beyond the arm's reach (a fast swing or a full lunge), the hand takes the
            # nearest point of its range it can reach, so it never comes off the shaft.
            _, local = rig.socket["staffLeft"]
            shoulder = rig.head("upperarm_l")
            arm = (rig.length("upperarm_l", "lowerarm_l") + rig.length("lowerarm_l", "hand_l")) * .98
            steps = max(1, int(round((high - low) / .01)))
            spots = [low + (high - low) * i / steps for i in range(steps + 1)]
            wrist = lambda s: ((frame_of(frame.translation + shaft * s, shaft, z) @ local.inverted()).translation - shoulder).length
            if wrist(on) > arm:
                reachable = [s for s in spots if wrist(s) <= arm]
                on = min(reachable, key=lambda s: abs(s - on)) if reachable else min(spots, key=wrist)
            self.on_shaft = on
            # #823: a heavy strike may drop the left elbow (``poleLeft``, or keyed as ``pl``), so the forearm comes up to
            # the haft from below rather than along it and a long haft's butt clears it.
            hold("staffLeft", frame_of(frame.translation + shaft * on, shaft, z), extra.get("pl", v(self.spec.get("poleLeft", POLE["l"]))))
        elif left == "shield":
            hold("shield", shield_frame(keys["g"], keys["f"], keys["t"]), POLE["l"])
        elif left == "offhand":
            hold("offhand", item_frame(keys["g"], keys["b"], keys.get("e", Vector((.2, -.3, .9)))), POLE["l"])
        elif left == "weapon":
            hold("weapon", item_frame(keys["g"], keys["b"], keys.get("e", Vector((-.2, -.3, .9)))), POLE["r"])
        elif left == "guard":
            direction, palm = GUARD[off]
            hold(f"palm_{off}", palm_frame(keys["g"], keys.get("b", v(direction)), keys.get("z", v(palm)), offset=KNUCKLES), POLE[off])
        else:
            direction, palm = FREE[off]
            hold(f"palm_{off}", palm_frame(keys["g"], v(direction), v(palm)), POLE[off])
        strike = "fist" if self.fist else "grip"
        rest = "fist" if left in ("fist", "guard") else "grip"
        for side, shape in ((self.side, strike), (off, rest)):
            rig.apply(self.hands.blend(side, shape, shape, 1.0))
        return frame

    def pose(self, base, u, w, body=True, hands=True):
        """The base pose with the strike laid over it ``w`` of the way (the #737 body too unless ``body`` is off; the
        hands unless ``hands`` is off)."""
        rig = self.rig
        rig.apply(base)
        self.place(u, body, hands)
        struck = rig.capture()
        return blend_poses(base, struck, w) if w < 1 else struck

    def contact(self, base, u):
        """Where the solved body puts the strike point at the contact frame, in the root frame, its band and reach: the
        weapon's strike point, the knuckles or the barging shoulder."""
        rig = self.rig
        rig.apply(base)
        self.place(u)
        point = self.spec.get("point")
        tip = rig.head(STRIKE_JOINTS[point]) if point else rig.grip(self.socket) @ self.tip
        at = root_point(tip)
        reach = round(math.hypot(at[0], at[2]), 4)
        band = "low" if at[1] < BANDS[0] else "high" if at[1] > BANDS[1] else "mid"
        if self.fist:
            weapon = {"joint": f"hand_{self.side}"}
        else:
            weapon = {"item": self.weapon["item"], "socket": SOCKET_IDS[self.weapon["socket"]], "strikePoint": [0, self.reach, 0]}
        left = self.weapon["left"]
        held = {"item": self.weapon["leftItem"], "socket": SOCKET_IDS[left]} if "leftItem" in self.weapon else None
        if left == "shaft":
            held = {"socket": SOCKET_IDS["shaft"], "onShaftMeters": round(self.on_shaft, 4)}
        return {"weapon": weapon, **({"offhand": held} if held else {}), **({"strikeJoint": STRIKE_JOINTS[point]} if point else {}),
                "tipAt": at, "band": band, "reachMeters": reach}


def contact_frame(spec, count):
    return int(round(spec["contact"] * count))


# --- The strikes -----------------------------------------------------------------------------------------------------


# --- The heavy stride (#823) -----------------------------------------------------------------------------------------
# Kept identical in gait_clips.py and strike_clips.py (test/heavy-stride.test.ts compares the two blocks): the heavy
# run's legs, which ``Heavy_Run_Fwd_Loop`` loops and the heavy running strikes stand on, deep plant and all.
#
# The heavy run is the #804 run (the balls on explicit in-place tracks, planted at exactly the ground speed) with a
# heavier body: a shorter stride (1.68 m a step at the game's 6.3 m/s, against the run's 1.89, so a quicker cadence), a
# longer ground contact and a low, flat flight, the hips `stance` of the leg's length above the ankle at mid-stance (the
# run's .93), the feet on wider lines (`track`) and a low swing: the heel kicks up less and the knee drives less high.
# Each footfall is (side, touchdown seconds, reach, push, drop): the ball lands `reach` ahead of the hip line, is
# planted until it is `push` behind it and the hips sink a further `drop` metres over its mid-stance; a heavy strike's
# striking footfall reaches further and drops deeper. Distances are for a `legLength` leg and scale with the figure's.
# The upper body under the arms is the source sprint's spine drive at the stride's phase, leant `lean` degrees further
# forward than the run's (-22), the head `nod` back up to look ahead.
HEAVY = {"period": 16 / 30, "speed": 6.3, "reach": .4, "push": .44, "heelFrom": .4, "toeOff": 40.0,
         "swing": ((.25, -.4, .26, 50.0), (.45, -.15, .3, 36.0), (.65, .22, .26, 18.0), (.85, .36, .14, 6.0)),
         "legLength": .86, "stance": .88, "bob": .014, "track": .09, "source": "Sprint_Loop", "lean": -12.0, "nod": 12.0}


def stride_turn(rig, name, axis, degrees):
    """Rotate a bone about an armature-space axis through its head; its children follow."""
    pb = rig.bones[name]
    head = pb.matrix.translation.copy()
    pb.matrix = Matrix.Translation(head) @ Matrix.Rotation(math.radians(degrees), 4, axis) @ Matrix.Translation(-head) @ pb.matrix
    bpy.context.view_layer.update()


def stride_hermite(keys, s):
    """Cubic Hermite through ``keys`` = [(s, value Vector, tangent Vector or None)]; a missing tangent is the
    neighbours' slope."""
    for i in range(len(keys) - 1):
        if keys[i][0] <= s <= keys[i + 1][0]:
            break
    tangents = []
    for j in (i, i + 1):
        s_j, _, given = keys[j]
        if given is not None:
            tangents.append(given)
        else:
            before, after = keys[max(j - 1, 0)], keys[min(j + 1, len(keys) - 1)]
            tangents.append((after[1] - before[1]) / (after[0] - before[0]))
    (s0, p0, _), (s1, p1, _) = keys[i], keys[i + 1]
    h = s1 - s0
    u = (s - s0) / h
    return (p0 * (2 * u ** 3 - 3 * u ** 2 + 1) + tangents[0] * h * (u ** 3 - 2 * u ** 2 + u)
            + p1 * (-2 * u ** 3 + 3 * u ** 2) + tangents[1] * h * (u ** 3 - u ** 2))


def stride_aim(rig, name, direction):
    """Point a bone (its local +Y) along ``direction`` in armature space by the minimal turn from its rest."""
    pb = rig.bones[name]
    rest = rig.rest[name]
    rest_y = (rest.to_3x3() @ Vector((0, 1, 0))).normalized()
    m = (rest_y.rotation_difference(direction.normalized()).to_matrix() @ rest.to_3x3()).to_4x4()
    m.translation = pb.head.copy()
    pb.matrix = m
    bpy.context.view_layer.update()


def stride_leg(rig, side, ankle, pitch):
    """Solve the leg so its ankle lands on ``ankle``, the knee forward, the foot at rest pitched heel-up ``pitch``."""
    thigh, calf, foot, ball = STRIDE_LEGS[side]
    hip = rig.bones[thigh].head.copy()
    l1, l2 = rig.length(thigh, calf), rig.length(calf, foot)
    reach = ankle - hip
    d = min(reach.length, (l1 + l2) * .999)
    u = reach.normalized()
    a = (l1 * l1 - l2 * l2 + d * d) / (2 * d)
    h = math.sqrt(max(l1 * l1 - a * a, 0.0))
    forward = Vector((0, -1, 0))
    knee = hip + u * a + (forward - u * forward.dot(u)).normalized() * h
    stride_aim(rig, thigh, knee - hip)
    stride_aim(rig, calf, (hip + u * d) - knee)
    pb = rig.bones[foot]
    m = (Matrix.Rotation(math.radians(pitch), 4, Vector((1, 0, 0))) @ rig.rest[foot].to_3x3().to_4x4())
    m.translation = pb.head.copy()
    pb.matrix = m
    rig.bones[ball].matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()


STRIDE_LEGS = {"l": ("thigh_l", "calf_l", "foot_l", "ball_l"), "r": ("thigh_r", "calf_r", "foot_r", "ball_r")}


class Stride:
    """The heavy run's legs over explicit footfalls (``HEAVY``), measured on the rig at rest."""

    def __init__(self, rig, footfalls):
        self.rig = rig
        rest_pose = {name: Matrix.Identity(4) for name in rig.rest}
        rig.apply(rest_pose)
        self.rest_hips = rig.bones["pelvis"].head.copy()
        self.hip_offset = {k: rig.bones[STRIDE_LEGS[k][0]].head - self.rest_hips for k in STRIDE_LEGS}
        self.to_ball = {k: rig.bones[STRIDE_LEGS[k][3]].head - rig.bones[STRIDE_LEGS[k][2]].head for k in STRIDE_LEGS}
        ground = {k: rig.bones[STRIDE_LEGS[k][3]].head.z for k in STRIDE_LEGS}
        self.leg = {k: rig.length(STRIDE_LEGS[k][0], STRIDE_LEGS[k][1]) + rig.length(STRIDE_LEGS[k][1], STRIDE_LEGS[k][2])
                    for k in STRIDE_LEGS}
        self.scale = (self.leg["l"] + self.leg["r"]) / 2 / HEAVY["legLength"]
        self.speed = HEAVY["speed"]
        self.lowest = min(rig.bones[STRIDE_LEGS[k][2]].head.z + HEAVY["stance"] * self.leg[k] - self.hip_offset[k].z for k in STRIDE_LEGS)
        track = HEAVY["track"] * self.scale
        self.line = {k: Vector((self.rest_hips.x + math.copysign(track, self.hip_offset[k].x), self.rest_hips.y, ground[k]))
                     for k in STRIDE_LEGS}
        # Each foot's stances in time order: (touchdown, toe-off, reach, push, drop), distances scaled.
        self.stances = {k: [] for k in STRIDE_LEGS}
        for side, touch, reach, push, drop in footfalls:
            reach, push = reach * self.scale, push * self.scale
            self.stances[side].append((touch, touch + (reach + push) / self.speed, reach, push, drop * self.scale))
        for k in STRIDE_LEGS:
            self.stances[k].sort()

    def base(self, source, t):
        """``source``'s pose at the stride's phase at ``t`` seconds (the root still), leant to the heavy run's lean;
        the arms keep their swing about the hips rather than rising with the chest."""
        rig = self.rig
        data = rig.rig.animation_data
        data.action = source
        if hasattr(data, "action_slot") and source.slots:
            data.action_slot = source.slots[0]
        start, end = source.frame_range
        frame = start + (t / HEAVY["period"]) % 1.0 * (end - start)
        bpy.context.scene.frame_set(int(math.floor(frame)), subframe=frame - math.floor(frame))
        bpy.context.view_layer.update()
        pose = {pb.name: (Matrix.Identity(4) if pb.name == "root" else pb.matrix_basis.copy()) for pb in rig.bones}
        data.action = None
        rig.apply(pose)
        stride_turn(rig, "spine_01", Vector((1, 0, 0)), HEAVY["lean"])
        stride_turn(rig, "neck_01", Vector((1, 0, 0)), HEAVY["nod"])
        for arm in ("upperarm_l", "upperarm_r"):
            stride_turn(rig, arm, Vector((1, 0, 0)), -HEAVY["lean"])

    def ball(self, k, ahead):
        return self.line[k] + Vector((0, -ahead, 0))

    def ankle(self, k, ball, pitch):
        return ball - Matrix.Rotation(math.radians(pitch), 3, Vector((1, 0, 0))) @ self.to_ball[k]

    def foot(self, k, t):
        """The ankle target and heel pitch of foot ``k`` at ``t`` seconds, and whether its ball is planted."""
        stances = self.stances[k]
        for touch, off, reach, push, _ in stances:
            if touch <= t <= off:
                u = (t - touch) / (off - touch)
                pitch = HEAVY["toeOff"] * smooth((u - HEAVY["heelFrom"]) / (1 - HEAVY["heelFrom"]))
                return self.ankle(k, self.ball(k, reach - self.speed * (t - touch)), pitch), pitch, True
        before = max((s for s in stances if s[1] < t), key=lambda s: s[1])
        after = min((s for s in stances if s[0] > t), key=lambda s: s[0])
        swing = after[0] - before[1]
        off = self.ankle(k, self.ball(k, -before[3]), HEAVY["toeOff"])
        land = self.ankle(k, self.ball(k, after[2]), 0.0)
        o = Vector((-(off - self.line[k]).y, off.z, HEAVY["toeOff"]))
        l = Vector((-(land - self.line[k]).y, land.z, 0.0))
        keys = [(0.0, o, Vector((-.5 * self.speed * swing, 1.2 * self.scale, 0)))]
        keys += [(f, Vector((a * self.scale, z * self.scale, pitch)), None) for f, a, z, pitch in HEAVY["swing"]]
        keys.append((1.0, l, Vector((-.3 * self.speed * swing, -.6 * self.scale, 0))))
        a, z, pitch = stride_hermite(keys, (t - before[1]) / swing)
        return self.line[k] + Vector((0, -a, z - self.line[k].z)), pitch, False

    def height(self, t, sink=0.0):
        """The pelvis height at ``t``: lowest at each mid-stance, ``bob`` higher in the flight, a footfall's ``drop``
        sunk over its stance, ``sink`` lower still, never higher than the legs reach."""
        mids = sorted(((touch + off) / 2, off - touch, drop) for k in STRIDE_LEGS for touch, off, _, _, drop in self.stances[k])
        mid, length, _ = min(mids, key=lambda m: abs(m[0] - t))
        step = HEAVY["period"] / 2
        h = self.lowest + HEAVY["bob"] * self.scale * (1 - math.cos(2 * math.pi * (t - mid) / step)) - sink
        for m, length, drop in mids:
            if drop:
                w = max(0.0, 1 - abs(t - m) / (length / 2 + step * .75))
                h -= drop * smooth(w)
        return h

    def place(self, t, yaw=0.0, sink=0.0):
        """Put the pelvis (turned ``yaw`` degrees to the figure's left) and both legs on the stride at ``t`` seconds;
        returns {side: planted}."""
        rig = self.rig
        targets = {k: self.foot(k, t) for k in STRIDE_LEGS}
        turn = Matrix.Rotation(math.radians(yaw), 3, UP)
        height = self.height(t, sink)
        for k in STRIDE_LEGS:
            ankle = targets[k][0]
            hip = turn @ self.hip_offset[k]
            flat = (Vector((self.rest_hips.x + hip.x, self.rest_hips.y + hip.y, 0)) - Vector((ankle.x, ankle.y, 0))).length
            height = min(height, ankle.z - hip.z + math.sqrt(max((self.leg[k] * .985) ** 2 - flat ** 2, 0.0)))
        pelvis = rig.bones["pelvis"]
        m = pelvis.matrix.copy()
        m.translation = Vector((self.rest_hips.x, self.rest_hips.y, height))
        pelvis.matrix = m
        bpy.context.view_layer.update()
        if yaw:
            m = pelvis.matrix.copy()
            pelvis.matrix = Matrix.Translation(m.translation) @ Matrix.Rotation(math.radians(yaw), 4, UP) @ Matrix.Translation(-m.translation) @ m
            bpy.context.view_layer.update()
        for k in STRIDE_LEGS:
            ankle, pitch, _ = targets[k]
            stride_leg(rig, k, ankle, pitch)
        return {k: targets[k][2] for k in STRIDE_LEGS}

    def plants(self, start, end):
        """The planted spans of each foot within [start, end], in seconds on 30 fps frames."""
        out = {}
        for k in STRIDE_LEGS:
            spans = []
            for touch, off, *_ in self.stances[k]:
                a, b = max(touch, start), min(off, end)
                if a <= b:
                    spans.append([round(math.ceil(round((a - start) * 30, 6)) / 30, 4), round(math.floor(round((b - start) * 30, 6)) / 30, 4)])
            out[k] = spans
        return out


def heavy_footfalls(cycles, strike=None):
    """The heavy run's footfalls over ``cycles`` periods, the left foot touching down at 0, with a cycle either side so
    every swing has a stance before and after it. ``strike`` = (index, reach, push, drop) overrides one footfall (the
    first of the clip is 0)."""
    period = HEAVY["period"]
    out = []
    for i in range(-2, 2 * cycles + 2):
        footfall = ["l" if i % 2 == 0 else "r", i * period / 2, HEAVY["reach"], HEAVY["push"], 0.0]
        if strike and strike[0] == i:
            footfall[2:] = strike[1:]
        out.append(tuple(footfall))
    return out
# --- end of the heavy stride ------------------------------------------------------------------------------------------


def run_strike(striker, actions):
    """A running strike over one whole ``Jog_Fwd_Loop`` cycle: the legs run on and (#738) the upper body holds the
    keys from the family's guard back to it, over the run's legs."""
    spec, rig = striker.spec, striker.rig
    run = actions[RUN]
    duration = action_seconds(run)
    count = frames_of(duration)
    hit = contact_frame(spec, count)
    bases = [sample(rig, run, k / count * duration) for k in range(count + 1)]
    poses = [striker.pose(bases[k], k / count, 1.0) for k in range(count + 1)]
    at = lambda u: round(int(round(u * count)) / FPS, 4)
    phases = {"windupEnd": at(spec["windup"]), "recoveryStart": at(spec["recovery"])}
    return poses, {"source": RUN, "durationSeconds": round(duration, 4), "contactSeconds": round(hit / FPS, 4), **phases,
                   **striker.contact(bases[hit], hit / count)}


HEAVY_FIELDS = ("hy", "sink")


def heavy_strike(striker, actions):
    """#823: a heavy weapon's running strike over two ``Heavy_Run_Fwd_Loop`` cycles, starting and ending at its first
    frame, on the heavy stride at the game's run speed. The third footfall (the left, at the second cycle's start)
    is the striking stride: it reaches ``footfall`` further and plants deeper, the hips sinking into it. Over the legs
    the pelvis turns (``hy``, degrees to the figure's left) and sinks (``sink``, metres) through the keys, so the hips
    coil on the wind-up and drive round ahead of the chest into the blow; the hands ride the pelvis's height. Records
    the phases, the planted spans (``footPlants``) and the ground speed they hold still at."""
    spec, rig = striker.spec, striker.rig
    period = HEAVY["period"]
    duration = 2 * period
    count = frames_of(duration)
    hit = contact_frame(spec, count)
    stride = Stride(rig, heavy_footfalls(2, (2, *spec["footfall"])))
    held, tracks = {name: 0.0 for name in HEAVY_FIELDS}, {name: [] for name in HEAVY_FIELDS}
    for u, key in spec["keys"]:
        held.update({name: key[name] for name in HEAVY_FIELDS if name in key})
        for name in HEAVY_FIELDS:
            tracks[name].append((u, float(held[name])))
    sprint = actions[HEAVY["source"]]

    def frame(k):
        u, t = k / count, k / count * duration
        stride.base(sprint, t)
        stride.place(t, monotone(tracks["hy"], u), monotone(tracks["sink"], u))
        striker.shift = Vector((0, 0, rig.head("pelvis").z - stride.lowest))
        striker.place(u, body=False)
        return rig.capture()

    poses = [frame(k) for k in range(count + 1)]
    at = lambda u: round(int(round(u * count)) / FPS, 4)
    # The contact as the poses have it: the solved body at the contact frame.
    frame(hit)
    point = rig.grip(striker.socket) @ striker.tip
    tip = root_point(point)
    held_item = {"socket": SOCKET_IDS["shaft"], "onShaftMeters": round(striker.on_shaft, 4)}
    contact = {"weapon": {"item": striker.weapon["item"], "socket": SOCKET_IDS[striker.weapon["socket"]], "strikePoint": [0, striker.reach, 0]},
               "offhand": held_item, "tipAt": tip, "band": "low" if tip[1] < BANDS[0] else "high" if tip[1] > BANDS[1] else "mid",
               "reachMeters": round(math.hypot(tip[0], tip[2]), 4)}
    return poses, {"source": HEAVY["source"], "stride": "Heavy_Run_Fwd_Loop", "durationSeconds": round(duration, 4),
                   "groundSpeedMetersPerSecond": stride.speed, "footPlants": stride.plants(0.0, duration - .5 / FPS),
                   "contactSeconds": round(hit / FPS, 4), "windupEnd": at(spec["windup"]), "recoveryStart": at(spec["recovery"]), **contact}


def heavy_loop(striker, actions):
    """#823: a great weapon carried on the heavy run, one ``Heavy_Run_Fwd_Loop`` cycle: the heavy stride under the
    upright carry its heavy running strikes start and end in, the hands riding the pelvis. Records no contact."""
    spec, rig = striker.spec, striker.rig
    period = HEAVY["period"]
    count = frames_of(period)
    stride = Stride(rig, heavy_footfalls(1))
    sprint = actions[HEAVY["source"]]

    def frame(k):
        t = (k % count) / count * period
        stride.base(sprint, t)
        stride.place(t)
        striker.shift = Vector((0, 0, rig.head("pelvis").z - stride.lowest))
        striker.place(t / period, body=False)
        return rig.capture()

    poses = [frame(k) for k in range(count + 1)]
    weapon = {"item": striker.weapon["item"], "socket": SOCKET_IDS[striker.weapon["socket"]]}
    return poses, {"source": HEAVY["source"], "stride": "Heavy_Run_Fwd_Loop", "durationSeconds": round(period, 4),
                   "groundSpeedMetersPerSecond": stride.speed, "footPlants": stride.plants(0.0, period - .5 / FPS), "carry": weapon}


def highest_feet(rig, action):
    """The time ``action`` lifts its feet highest (the tuck in the air), on its own frames."""
    fps = bpy.context.scene.render.fps / bpy.context.scene.render.fps_base
    first, last = (int(round(f)) for f in action.frame_range)
    best = None
    for f in range(first, last + 1):
        seconds = (f - first) / fps
        rig.apply(sample(rig, action, seconds))
        z = rig.bones["foot_l"].head.z + rig.bones["foot_r"].head.z
        if best is None or z > best[0]:
            best = (z, seconds)
    return best[1]


def body_strike(striker, actions):
    """#737: a full-body standing strike from the family's guard through its keys and back to it. Records the phase
    boundaries and the spans each foot is planted, in seconds on the clip's frames."""
    spec = striker.spec
    count = frames_of(spec["duration"])
    hit = contact_frame(spec, count)
    at = lambda u: round(int(round(u * count)) / FPS, 4)
    poses = one_shot(spec["duration"], lambda u: striker.pose(striker.seed, u, 1.0))
    plants = {side: [[at(a), at(b)] for a, b in spans] for side, spans in spec["plants"].items()}
    return poses, {"contactSeconds": round(hit / FPS, 4), "windupEnd": at(spec["windup"]), "recoveryStart": at(spec["recovery"]),
                   "footPlants": plants, **striker.contact(striker.seed, hit / count)}


def leap_strike(striker, actions):
    """#738: a jumping strike that lands in its family's guard. The air starts in ``Jump_Loop``'s first
    pose, tucked as ``Jump_Start`` is at its highest by ``tuck``); from there the legs reach down for the idle's
    footing by IK and touch it at ``touch``, where the body keys take over: the feet stay planted, the pelvis sinks as
    deep as the weapon's landing needs and rises back into the guard, the weapon striking on the way. Records the
    phases, the landing and the planted feet as ``body_strike`` does, and the guard it ends in (``to``)."""
    spec, rig = striker.spec, striker.rig
    tuck_at = highest_feet(rig, actions[TAKEOFF])
    air = sample(rig, actions[JUMP], 0.0)
    tuck = sample(rig, actions[TAKEOFF], tuck_at)

    def frame(u):
        if u >= spec["touch"]:
            return striker.pose(striker.seed, u, 1.0)
        base = blend_poses(air, tuck, smooth(u / spec["tuck"]))
        reach_down = window(u, spec["tuck"], spec["touch"])
        if reach_down <= 0:
            return striker.pose(base, u, 1.0, body=False)
        # #918: the body in the air and the body reaching for the ground are blended first and the hands placed once on
        # the blend, so they stay on their keys and the arms never average two different solutions.
        flying = striker.pose(base, u, 1.0, body=False, hands=False)
        rig.apply(blend_poses(flying, striker.pose(striker.seed, u, 1.0, hands=False), reach_down))
        striker.place(u, chest_turn=False)
        return rig.capture()

    count = frames_of(spec["duration"])
    hit = contact_frame(spec, count)
    at = lambda u: round(int(round(u * count)) / FPS, 4)
    poses = one_shot(spec["duration"], frame)
    plants = {side: [[at(spec["touch"]), at(1.0)]] for side in "lr"}
    return poses, {"source": JUMP, "contactSeconds": round(hit / FPS, 4), "landSeconds": at(spec["touch"]), "from": JUMP,
                   "to": {"clip": spec["guard"], "seconds": 0.0}, "windupEnd": at(spec["windup"]), "recoveryStart": at(spec["recovery"]),
                   "footPlants": plants, **striker.contact(striker.seed, hit / count)}


AUTHORS = {"run": run_strike, "body": body_strike, "leap": leap_strike, "heavy": heavy_strike, "carry": heavy_loop}


# --- The reactions ---------------------------------------------------------------------------------------------------


def react_track(spec):
    """Every field's keys, each key holding what it leaves out at the previous key's value."""
    held, tracks = dict(REACT_FIELDS), {name: [] for name in REACT_FIELDS}
    for u, key in spec["keys"]:
        held.update(key)
        for name in REACT_FIELDS:
            tracks[name].append((u, float(held[name])))
    return tracks


def react_pose(rig, seed, idle, k):
    """The idle with the arms swung, the chest turned, the whole body turned and moved about the pelvis and the
    feet planted ``lp``/``rp`` of the way back on their keys."""
    rig.apply(seed)
    for side in "lr":
        upper, lower, _ = ARMS[side]
        rotate_world(rig, upper, X, -k[side + "f"])
        rotate_world(rig, upper, Y, -k[side + "o"] if side == "l" else k[side + "o"])
        rotate_world(rig, lower, X, -k[side + "e"])
    turn_chest(rig, k["yaw"], k["pitch"], k["roll"], k["neck"], look=k["look"])
    head = rig.head("pelvis")
    rotate_world(rig, "pelvis", X, k["tip"])
    rotate_world(rig, "pelvis", Y, k["lean"])
    rotate_world(rig, "pelvis", UP, k["spin"])
    spin = Matrix.Rotation(math.radians(k["spin"]), 3, UP)
    pelvis = rig.bones["pelvis"]
    m = pelvis.matrix.copy()
    m.translation = head + spin @ Vector((k["px"], k["py"], k["pz"]))
    pelvis.matrix = m
    bpy.context.view_layer.update()
    for side in "lr":
        planted = min(1.0, k[side + "p"])
        if planted <= 0:
            continue
        thigh, calf, foot, _ = LEGS[side]
        hip, knee, ankle = rig.head(thigh), rig.head(calf), rig.head(foot)
        line = (ankle - hip).normalized()
        bend = (knee - hip) - line * (knee - hip).dot(line)
        pole = bend.normalized() if bend.length > 1e-5 else spin @ Vector((0, -1, 0))
        rest_ankle, rest_turn = idle[side]
        target = ankle.lerp(rest_ankle + Vector((k[side + "x"], k[side + "y"], k[side + "z"])), planted)
        turn = rig.bones[foot].matrix.to_quaternion().slerp(rest_turn, planted)
        two_bone(rig, thigh, calf, foot, target, pole)
        f = turn.to_matrix().to_4x4()
        f.translation = rig.head(foot)
        rig.bones[foot].matrix = f
        bpy.context.view_layer.update()
    floor_feet(rig, spin @ Vector((0, -1, 0)))
    return rig.capture()


def lift(rig, root, joints, floor):
    """Swing ``root`` up about its head until the lowest of ``joints`` is no lower than ``floor``."""
    for _ in range(4):
        z, low = min((rig.head(name).z, name) for name in joints)
        if z >= floor - 1e-3:
            return
        arm = rig.head(low) - rig.head(root)
        flat = Vector((arm.x, arm.y, 0))
        if flat.length < 1e-3:
            return
        rotate_world(rig, root, flat.normalized().cross(UP), math.degrees(min(.6, (floor - z) / max(flat.length, .1))))


def floor_feet(rig, ahead):
    """Keep a falling or lying body's feet out of the ground: an ankle below ``FLOOR[0]`` is lifted on to it (the
    knee toward where it bends, or ``ahead``) and a ball below ``FLOOR[1]`` is turned up about the ankle. A knee, hand
    or finger in the ground first swings its whole leg or arm up about the hip or shoulder."""
    for side in "lr":
        lift(rig, LEGS[side][0], [LEGS[side][1]], FLOOR[0])
        fingers = [f"{f}_{k}_{side}" for f in FINGERS for k in ("01", "02", "03")]
        lift(rig, ARMS[side][0], [ARMS[side][1], ARMS[side][2], *fingers], FLOOR[1])
    for side in "lr":
        thigh, calf, foot, ball = LEGS[side]
        hip, knee, ankle = rig.head(thigh), rig.head(calf), rig.head(foot)
        if ankle.z < FLOOR[0]:
            line = (ankle - hip).normalized()
            bend = (knee - hip) - line * (knee - hip).dot(line)
            turn = rig.bones[foot].matrix.to_3x3()
            two_bone(rig, thigh, calf, foot, Vector((ankle.x, ankle.y, FLOOR[0])), bend.normalized() if bend.length > 1e-5 else ahead)
            f = turn.to_4x4()
            f.translation = rig.head(foot)
            rig.bones[foot].matrix = f
            bpy.context.view_layer.update()
        ankle, toe = rig.head(foot), rig.head(ball)
        along = toe - ankle
        flat = Vector((along.x, along.y, 0))
        if toe.z < FLOOR[1] and flat.length > 1e-5:
            rise = FLOOR[1] - ankle.z
            if abs(rise) < along.length:
                want = flat.normalized() * math.sqrt(along.length ** 2 - rise ** 2) + Vector((0, 0, rise))
                pb = rig.bones[foot]
                m = (along.rotation_difference(want).to_matrix() @ pb.matrix.to_3x3()).to_4x4()
                m.translation = pb.head.copy()
                pb.matrix = m
                bpy.context.view_layer.update()


def react(rig, seed, spec):
    """A hit reaction or death, full body, from the idle through its keys."""
    rig.apply(seed)
    idle = {side: (rig.head(LEGS[side][2]), rig.bones[LEGS[side][2]].matrix.to_quaternion()) for side in "lr"}
    tracks = react_track(spec)
    poses = one_shot(spec["duration"], lambda u: react_pose(rig, seed, idle, {name: hermite(track, u) for name, track in tracks.items()}))
    observations = {"hitSide": spec["side"], "peakSeconds": round(spec["peak"] * spec["duration"], 4)}
    if "land" in spec:
        observations.update({"landSeconds": round(spec["land"] * spec["duration"], 4), "lies": spec["lies"]})
    return poses, observations


def author(rig, clip, actions):
    """The clip's poses (one per frame at FPS) and its observations."""
    if rig.rig.animation_data is None:
        rig.rig.animation_data_create()
    rig.apply({name: Matrix.Identity(4) for name in rig.rest})
    seed = sample(rig, actions[STAND], 0.0)
    if clip in REACTS:
        poses, observations = react(rig, seed, REACTS[clip])
        return poses, {"source": STAND, "durationSeconds": round((len(poses) - 1) / FPS, 4), **observations,
                       "secondaryPose": record_chains(rig, poses)}

    def run():
        rig.apply({name: Matrix.Identity(4) for name in rig.rest})
        striker = Striker(rig, seed, clip)
        return AUTHORS[striker.spec["kind"]](striker, actions)

    # #918: twice with the joint limits, the second time on the plan of each arm's placements. #988: the two-handed
    # families' right arm is also kept out of the trunk.
    rig.trunk = TRUNK if clip.startswith(TRUNK_CLEAR) and clip not in TRUNK_SKIP else None
    poses, observations = author_planned(rig, run)
    observations["secondaryPose"] = record_chains(rig, poses)
    return poses, {"source": STAND, "durationSeconds": round((len(poses) - 1) / FPS, 4), **observations}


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
    actions = {}
    for name in (STAND, RUN, JUMP, TAKEOFF, HEAVY["source"]):
        found = bpy.data.actions.get(name)
        if found is None:
            raise ValueError(f"the target GLB has no {name} clip")
        actions[name] = found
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
    return {"recipe": "strike-clip-v1", "fps": FPS,
            "clips": {clip: {"frames": len(poses), **observations} for clip, (poses, observations) in authored.items()}}
