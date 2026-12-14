"""Greyhaven wildlife: a stag, a doe, a fox, a rabbit, a wild boar, a crow, a duck, a heron and a songbird for
Greyhaven's woods, meadows and river, and the hostile Timber Wolf, Young Boar, Grain Rat, brown bear, giant cave spider
and marsh lurker with combat clips, and a forest lynx and a marsh adder with their own clip sets.

The stag, doe, fox and wolf come from CC0 Quaternius *Ultimate Animated Animals* (``Stag.glb``, ``Deer.glb``,
``Fox.glb``, ``Wolf.glb``) and the rat from CC0 Quaternius *Easy Enemy* (``Rat.glb``), each the declared ``source``
input; the recipe keeps their skinned mesh, armature and the clips in ``SOURCE_CLIPS`` (``Eating`` ships as ``Eat``).
The stag's antlers are parented to its head bone in the source, so they are bound to that bone as a second skinned
mesh. No CC0 Quaternius rabbit, boar or bird exists, so those six are original: low-poly rigid parts on a small
armature, every vertex weighted fully to one bone, with scripted ``Idle``, ``Walk`` and ``Eat`` loops, and a ``Fly``
wingbeat loop on the four birds.

The wolf, boar and rat also fight (#715): a looping in-place ``Run`` and the one-shot ``Attack_A``, ``Attack_B``,
``Hit``, ``Death`` and ``Alert``. The boar's are scripted on its rig like its loops. The wolf's and rat's reuse their
authored source clips where one fits (``Gallop``, ``Death``, ``Rat_Run``, ``Rat_Death``) and otherwise are ``LAYERED``:
a source clip, re-timed by a piecewise-linear warp, with a scripted additive pose baked on every frame (a bite's shake,
a leap, a swipe, a snarl). ``CONTACT_FRAMES`` names the frame each attack lands.

The brown bear, giant cave spider and marsh lurker (#722) are hostile only and original too, since no catalogued CC0
source has them; they are built like the boar, with the full combat set scripted on their rigs. The spider's eight
legs are placed each frame by a two-bone solve (``spider_feet``) so its feet stay planted while the body rears, lunges
or leaps.

The forest lynx and marsh adder (#778) are hostile and original too (the only catalogued CC0 cat is a house cat with
an idle and a walk, and there is no snake). Each has its own clip set: the lynx stalks and pounces in three chained clips
(``Pounce_Windup``, ``Pounce_Lunge``, ``Pounce_Recover``) with every leg solved to its paw each frame (``lynx_assemble``);
the adder is one smooth tube on a fourteen-bone spine posed from joint positions (``adder_assemble``), resting coiled,
slithering along a fixed path, rearing to warn and striking. ``root_motion`` names how far a consumer moves the root under
their travelling clips.

The territorial badger, giant river crayfish and bog toad (#783) are original too and carry the combat set: the badger's
legs are solved to their feet with level paws, the crayfish's eight walking legs by the spider's solve (``solve_feet``) and
its two differentiated claws open by their outer finger, and the toad's legs are solved to its hands and ankles while its
throat pouch, the one scaled bone, pumps and swells before it spits.

The giant cave bat (#784) is original and hostile with its own clip set: it hangs at its roost (``Perch``), launches,
hovers, flies, dives in three chained clips (``Dive_Windup``, ``Dive_Contact``, ``Dive_Recover``) and lands back. Its
leather membranes are weighted between the wing bones, with helper bones (``BAT_MEMBRANE``) posed every frame inside the
widest one so it folds with the wing. Its origin is its centre, not the ground, and ``bat_flight`` measures where it
hangs and lies for the consumer.

The boar and bear were redesigned (#961): each is one smooth furred surface sculpted from metaballs (``Sculpt``,
``fur``, ``reduce``), painted with its own coat over a box unwrap (``unwrap``, ``paint``, ``occlusion``) and skinned
smoothly to its old bones (``skin_weights``), with eyes, teeth, tusks, claws and hooves as rigid parts set on the surface
(``on_surface``). Their gaits, eating, reactions and several attacks plant their feet with a leg solve that follows the
body's every rotation (``plant_legs``, ``sink_to_reach``, ``gait_feet``).

The farm-animals recipe (``farm_animals.py``) is a declared Python input named ``farm``; this recipe reuses its rig
builder, clip keying and measuring helpers and its conventions (docs/greyhaven-farm-animals.md): a root node
``greyhaven.wild.<animal>`` scales the animal to its Greyhaven height in metres (measured at the first Idle frame), turns
its head to glTF +Z and puts the centre of its footprint on the ground at the origin. Every clip loops in place. There is
no randomness.

``prepare(animal, source_path)`` also runs in a live Blender session after ``use_farm(module dict of farm_animals.py)``
(``source_path`` is ``None`` for the authored animals).
"""
import bisect
import math

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree

FPS = 24
SHARED = ("Rig", "key_pose", "wave", "slot_for", "bounds", "principled_from_diffuse")
UAA_CLIPS = {"Idle": "Idle", "Walk": "Walk", "Eat": "Eating"}
# Shipped clip -> source clip (the source's action name after its "<armature>|" prefix), kept as authored.
SOURCE_CLIPS = {
    "stag": {**UAA_CLIPS, "Run": "Gallop"}, "doe": UAA_CLIPS, "fox": UAA_CLIPS,
    "wolf": {**UAA_CLIPS, "Run": "Gallop", "Death": "Death"},
    "rat": {"Idle": "Rat_Idle", "Walk": "Rat_Walk", "Run": "Rat_Run", "Death": "Rat_Death"},
}
# height: metres at the top of the idle pose, antlers and ears included. turn: degrees about Blender +Z to face glTF +Z.
ANIMALS = {
    "stag": {"format": "glb", "turn": 0.0, "height": 2.0},
    "doe": {"format": "glb", "turn": 0.0, "height": 1.45},
    "fox": {"format": "glb", "turn": 0.0, "height": 0.5},
    "wolf": {"format": "glb", "turn": 0.0, "height": 0.9},
    "rat": {"format": "glb", "turn": 0.0, "height": 0.3},
    "rabbit": {"format": "authored", "turn": -90.0, "height": 0.3},
    "boar": {"format": "authored", "turn": -90.0, "height": 0.95},
    "crow": {"format": "authored", "turn": -90.0, "height": 0.3},
    "duck": {"format": "authored", "turn": -90.0, "height": 0.36},
    "heron": {"format": "authored", "turn": -90.0, "height": 0.95},
    "songbird": {"format": "authored", "turn": -90.0, "height": 0.17},
    "bear": {"format": "authored", "turn": -90.0, "height": 1.3},
    "spider": {"format": "authored", "turn": -90.0, "height": 0.45},
    "marsh-lurker": {"format": "authored", "turn": -90.0, "height": 0.3},
    "lynx": {"format": "authored", "turn": -90.0, "height": 0.8},
    # Authored at life size (scale 1); it rests coiled and moves by Slither_Loop.
    "marsh-adder": {"format": "authored", "turn": -90.0, "height": None, "rest": "Idle_Coil_Loop", "move": "Slither_Loop"},
    "highland-ram": {"format": "authored", "turn": -90.0, "height": 1.0},
    "badger": {"format": "authored", "turn": -90.0, "height": 0.35},
    "river-crayfish": {"format": "authored", "turn": -90.0, "height": 0.32},
    "bog-toad": {"format": "authored", "turn": -90.0, "height": 0.35},
    # Authored at life size (scale 1) with its origin at its centre, not on the ground: it flies (#784).
    "cave-bat": {"format": "authored", "turn": -90.0, "height": None, "rest": "Idle", "move": "Fly", "origin": "body"},
}
BIRDS = ("crow", "duck", "heron", "songbird")
HOSTILE = ("wolf", "boar", "rat", "bear", "spider", "marsh-lurker", "lynx", "marsh-adder", "river-crayfish", "bog-toad", "cave-bat")
# The hit reactions mmorpg's zone plays (#945, mmorpg #1627): a flinch from a blow on the beast's left or right, a stagger
# from a critical blow and a knockback that throws it down and lets it scramble back up. The names are mmorpg's; the glTF
# export orders clips by name ignoring case, so these sit between Hit and Idle, and consumers look clips up by name.
REACTIONS = ("hit_flinch_left", "hit_flinch_right", "hit_stagger", "hit_knockback")
# Frames (24 fps) of each beast's flinch, stagger and knockback: the bear is heavy and slow, the rat and spider quick.
REACTION_FRAMES = {"wolf": (14, 22, 30), "rat": (12, 20, 26), "boar": (14, 22, 30), "bear": (16, 26, 34), "spider": (12, 20, 28),
                   "marsh-lurker": (14, 22, 30)}
# One-shot clips; every other clip loops.
ONE_SHOT = ("Attack_A", "Attack_B", "Hit", "Death", "Alert", "Pounce_Windup", "Pounce_Lunge", "Pounce_Recover", "Strike", "Strike_Recover",
            "Launch", "Land", "Dive_Windup", "Dive_Contact", "Dive_Recover", *REACTIONS)


def reaction_frames(animal):
    """``animal``'s reaction clips -> frames, for ``CLIP_FRAMES`` and ``LAYERED``."""
    flinch, stagger, knockback = REACTION_FRAMES[animal]
    return {"hit_flinch_left": flinch, "hit_flinch_right": flinch, "hit_stagger": stagger, "hit_knockback": knockback}


def use_farm(farm):
    """Bind the farm-animals recipe's shared helpers (its module dict) into this module."""
    globals().update({name: farm[name] for name in SHARED})


def validate(p, inputs):
    if type(p) is not dict or set(p) != {"schemaVersion", "animal"} or p["schemaVersion"] != 1 or p["animal"] not in ANIMALS:
        raise ValueError(f"wildlife takes schemaVersion 1 and an animal of {sorted(ANIMALS)}")
    expected = {"farm"} | (set() if ANIMALS[p["animal"]]["format"] == "authored" else {"source"})
    if set(inputs) != expected:
        raise ValueError(f"wildlife animal {p['animal']} takes exactly the inputs {sorted(expected)}")


# ---------------------------------------------------------------- sourced animals

def load_source(animal, source_path):
    before_objects, before_actions = set(bpy.data.objects), set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=source_path)
    loaded = [obj for obj in bpy.data.objects if obj not in before_objects]
    armature = next(obj for obj in loaded if obj.type == "ARMATURE")
    # Bind meshes parented to a single bone (the stag's antlers) as skinned meshes weighted fully to that bone.
    for obj in [o for o in loaded if o.type == "MESH" and o.parent == armature and o.parent_type == "BONE"]:
        world = obj.matrix_world.copy()
        bone = obj.parent_bone
        obj.parent_type = "OBJECT"
        obj.matrix_world = world
        group = obj.vertex_groups.new(name=bone)
        group.add([v.index for v in obj.data.vertices], 1.0, "REPLACE")
        obj.modifiers.new("Armature", "ARMATURE").object = armature
    bpy.context.view_layer.update()
    meshes = sorted((obj for obj in loaded if obj.type == "MESH" and obj.find_armature() == armature), key=lambda o: o.name)
    if not meshes:
        raise ValueError(f"{animal}: no mesh is skinned to {armature.name}")
    keep = set(meshes) | {armature}
    parent = armature.parent
    while parent:
        keep.add(parent)
        parent = parent.parent
    for obj in loaded:
        if obj not in keep:
            bpy.data.objects.remove(obj)
    sources = {a.name.split("|")[-1]: a for a in bpy.data.actions if a not in before_actions}
    actions = {name: sources[source] for name, source in SOURCE_CLIPS[animal].items()}
    if animal in LAYERED:
        actions.update(layer_clips(animal, armature, sources))
    for action in [a for a in sources.values() if a not in actions.values()]:
        bpy.data.actions.remove(action)
    for material in {slot.material for mesh in meshes for slot in mesh.material_slots if slot.material}:
        principled_from_diffuse(material)
    return armature, meshes, actions


# ---------------------------------------------------------------- layered source clips (#715)

# Source rigs (Quaternius glTF imports) in armature space: up is -Y and the head faces -Z. Rotations name an axis:
# "P" pitches (positive tips a forward-pointing bone nose-down, a hanging leg backward), "W" yaws, "R" rolls. "loc"
# moves a bone by (forward, up, lateral) in rig heights (the spread of the rest bone heads along up).
SOURCE_AXES = {"P": (1, 0, 0), "W": (0, -1, 0), "R": (0, 0, -1)}
FORWARD, UP, LATERAL = Vector((0, 0, -1)), Vector((0, -1, 0)), Vector((1, 0, 0))
# Shipped clip -> (source clip, warp: ((frame, source frame), ...) piecewise linear from 0 to the clip's last frame). A warp
# key may name its own source clip, (frame, source frame, source clip); between keys of two clips the base pose blends
# from one to the other (#782).
LAYERED = {
    "wolf": {
        "Attack_A": ("Attack", ((0, 0), (10, 10), (15, 20), (21, 32))),
        "Attack_B": ("Attack", ((0, 0), (9, 5), (14, 9), (17, 20), (25, 32))),
        "Hit": ("Idle_HitReact_Left", ((0, 0), (8, 16))),
        "Alert": ("Idle", ((0, 0), (20, 20))),
        # Hit reactions (#945): the source's flinches, the snap to the peak sharpened (its "_Right" recoils to the wolf's right,
        # so it answers a blow from the left); the stagger over the idle; the knockback is the source's death up to where the
        # wolf lies on its side, held, then blended back into the idle stance as it scrambles up. Keyed after the older clips
        # (layer_clips), which therefore stay as they were.
        "hit_flinch_left": ("Idle_HitReact_Right", ((0, 0), (2, 4), (14, 16))),
        "hit_flinch_right": ("Idle_HitReact_Left", ((0, 0), (2, 4), (14, 16))),
        "hit_stagger": ("Idle", ((0, 0), (22, 22))),
        "hit_knockback": ("Death", ((0, 0, "Death"), (9, 13, "Death"), (13, 15, "Death"), (23, 0, "Idle"), (30, 0, "Idle"))),
    },
    "stag": {
        "Attack_A": ("Idle", ((0, 0, "Idle"), (7, 7, "Idle"), (8, 0, "Gallop"), (14, 10, "Gallop"), (15, 0, "Idle"), (32, 17, "Idle"))),
        "Attack_B": ("Idle", ((0, 0), (26, 26))),
        "Hit": ("Idle_HitReact_Left", ((0, 0), (12, 11))),
        "Alert": ("Idle", ((0, 0), (24, 24))),
        "Death": ("Death", ((0, 0), (26, 26))),
    },
    "rat": {
        "Eat": ("Rat_Idle", ((0, 0), (48, 57))),
        "Attack_A": ("Rat_Attack", ((0, 0), (10, 10), (18, 16))),
        "Attack_B": ("Rat_Idle", ((0, 0), (24, 24))),
        "Hit": ("Rat_Idle", ((0, 0), (8, 8))),
        "Alert": ("Rat_Idle", ((0, 0), (20, 20))),
        # Hit reactions (#945), keyed after the older clips like the wolf's.
        "hit_flinch_left": ("Rat_Idle", ((0, 0), (12, 12))),
        "hit_flinch_right": ("Rat_Idle", ((0, 0), (12, 12))),
        "hit_stagger": ("Rat_Idle", ((0, 0), (20, 20))),
        "hit_knockback": ("Rat_Death", ((0, 0, "Rat_Death"), (7, 15, "Rat_Death"), (11, 17, "Rat_Death"), (20, 0, "Rat_Idle"), (26, 0, "Rat_Idle"))),
    },
}
# The frame each attack lands (the bite closes, the swipe or the tusks connect), for the zone's creature melee.
CONTACT_FRAMES = {
    "wolf": {"Attack_A": 9, "Attack_B": 14},
    "rat": {"Attack_A": 10, "Attack_B": 12},
    "stag": {"Attack_A": 15, "Attack_B": 13},
    "highland-ram": {"Attack_A": 11, "Attack_B": 13},
    "boar": {"Attack_A": 9, "Attack_B": 15},
    "bear": {"Attack_A": 11, "Attack_B": 20},
    "spider": {"Attack_A": 9, "Attack_B": 14},
    "marsh-lurker": {"Attack_A": 8, "Attack_B": 14},
    "lynx": {"Pounce_Lunge": 8},
    "marsh-adder": {"Strike": 5},
    "badger": {"Attack_A": 7, "Attack_B": 11},
    "river-crayfish": {"Attack_A": 18, "Attack_B": 12},
    "bog-toad": {"Attack_A": 13, "Attack_B": 14},
    "cave-bat": {"Dive_Contact": 8},
}


def curve(x, *keys):
    """Smoothstep through ``keys`` ((x, value), ...); constant outside them."""
    if x <= keys[0][0]:
        return keys[0][1]
    for (x0, v0), (x1, v1) in zip(keys, keys[1:]):
        if x <= x1:
            s = (x - x0) / (x1 - x0)
            return v0 + (v1 - v0) * s * s * (3 - 2 * s)
    return keys[-1][1]


def warped(warp, frame):
    for (t0, s0), (t1, s1) in zip(warp, warp[1:]):
        if frame <= t1:
            return s0 + (s1 - s0) * (frame - t0) / (t1 - t0)
    return warp[-1][1]


# ---------------------------------------------------------------- hit reactions (#945)

# Every beast's reactions are keyed on one canonical timeline (frames at 24 fps), stretched to its own REACTION_FRAMES:
# the flinch snaps to its peak in two frames and settles by 14; the stagger is thrown back at 2, stumbles and sways, finds
# its feet by 17 and settles by 22; the knockback is thrown at 2, down on its side from 7 to 14, scrambling up from 14 and
# standing by 21, shakes itself off and settles by 30. Each one ends on the beast's rest (idle) stance.
REACTION_CANON = {"hit_flinch_left": 14, "hit_flinch_right": 14, "hit_stagger": 22, "hit_knockback": 30}


def reaction_time(animal, clip, frame_or_u, unit=False):
    """The canonical reaction frame of ``frame_or_u`` (a frame of ``animal``'s clip, or with ``unit`` its 0..1 phase)."""
    u = frame_or_u if unit else frame_or_u / reaction_frames(animal)[clip]
    return u * REACTION_CANON[clip]


def flinch_side(clip):
    """Which way a flinch recoils, away from the blow: +1 to the beast's left (struck on its right), -1 to its right."""
    return -1 if clip == "hit_flinch_left" else 1


def flinch_curves(c):
    """A flinch's body ``jolt`` (snaps to its peak at 2, a small rebound past rest, settles by 14) and the head's ``whip``,
    which trails the body by a frame."""
    jolt = curve(c, (0, 0), (2, 1), (4, 0.7), (9, -0.15), (12, 0.03), (14, 0))
    whip = curve(c, (0, 0), (1, 0.25), (3, 1), (6, 0.3), (10, -0.12), (14, 0))
    return jolt, whip


def stepping(c, moves):
    """A foot's (offset, lift) stepping through ``moves`` ((start, end, offset reached, lift height), ...) in order."""
    at = 0.0
    for start, end, to, lift in moves:
        if c >= end:
            at = to
            continue
        if c > start:
            s = (c - start) / (end - start)
            return at + (to - at) * s * s * (3 - 2 * s), lift * math.sin(math.pi * s)
        break
    return at, 0.0


def wolf_reaction(clip, t):
    """The wolf's hit reactions over its source clips (LAYERED), in the source rig's axes: "R" positive tips its back to its
    right, "W" positive turns its head to its left, the lateral move is to its left."""
    c = reaction_time("wolf", clip, t)
    ears = lambda v: {"Ear1.L": [("P", v)], "Ear1.R": [("P", v)]}
    if clip in ("hit_flinch_left", "hit_flinch_right"):
        # The source flinch, given the whole body: the trunk is knocked sideways off its planted feet and leans away, the
        # ears pin back and the tail tucks.
        s = flinch_side(clip)
        jolt, whip = flinch_curves(c)
        return {"Body": [("loc", (-0.04 * jolt, -0.03 * jolt, s * 0.1 * jolt)), ("R", -s * 14 * jolt), ("W", s * 10 * jolt)],
                "Neck1": [("W", s * 14 * whip)], "Head": [("W", s * 16 * whip), ("P", -12 * whip)],
                "Tail1": [("P", -25 * jolt), ("W", -s * 20 * whip)], **ears(curve(c, (0, 0), (2, -50), (9, -30), (14, 0)))}
    if clip == "hit_stagger":
        # A critical blow to the face: the head snaps up and back, the wolf rears off its forefeet and is driven back a step,
        # lands heavily, sways with its head shaking as if dazed, and steps back up to where it stood.
        impact = curve(c, (0, 0), (2, 1), (6, 0.85), (12, 0.25), (17, 0))
        rear = curve(c, (0, 0), (2, 1), (5, 0.75), (8, 0))
        slam = curve(c, (7, 0), (8.5, 1), (12, 0))
        sway = math.sin(2 * math.pi * (c - 3) / 8) * curve(c, (2, 0), (5, 1), (14, 0.5), (19, 0))
        daze = math.sin(2 * math.pi * (c - 4) / 6) * curve(c, (4, 0), (7, 1), (14, 1), (19, 0))
        back = curve(c, (0, 0), (3, -0.1), (12, -0.1), (18, 0))
        pose = {"Body": [("loc", (back, 0.05 * rear - 0.035 * slam, 0.03 * sway)), ("P", -16 * rear + 7 * slam), ("R", 9 * sway)],
                "Neck1": [("P", -16 * impact)], "Head": [("P", -16 * impact + 10 * slam), ("W", 14 * daze), ("R", 12 * daze)],
                "Tail1": [("P", -30 * impact)], **ears(-55 * impact)}
        for foot, moves in (("IKFrontLeg.L", ((1, 7, -0.1, 0.16), (13, 17, 0, 0.05))), ("IKFrontLeg.R", ((1.5, 7.5, -0.1, 0.14), (14, 18, 0, 0.05))),
                            ("IKBackLeg.L", ((2, 6, -0.1, 0.06), (12, 16, 0, 0.05))), ("IKBackLeg.R", ((3, 7, -0.1, 0.05), (13.5, 17.5, 0, 0.05)))):
            at, lift = stepping(c, moves)
            pose[foot] = [("loc", (at, lift, 0))]
        return pose
    # Knockback: the source's death throws the wolf onto its side and its get-up blends back to the idle; on top, the blow
    # snaps the head back, the head comes up first as the forelegs push, and once up it shakes itself off nose to tail.
    hit = curve(c, (0, 0), (1.5, 1), (4, 0))
    push = curve(c, (13, 0), (16, 1), (20, 1), (23, 0))
    shake = math.sin(2 * math.pi * (c - 23) / 2.5) * curve(c, (23, 0), (24, 1), (27, 1), (30, 0))
    return {"Body": [("R", 7 * shake), ("loc", (0, 0.04 * push, 0))], "Torso": [("R", -6 * shake)], "Neck1": [("P", -14 * push), ("R", -8 * shake)],
            "Head": [("P", -24 * hit - 10 * push), ("R", 16 * shake)], "Tail1": [("W", 22 * shake)],
            **ears(-50 * hit + 25 * shake)}


def rat_reaction(clip, t):
    """The rat's hit reactions over its idle and death (LAYERED), in the source rig's axes like the wolf's."""
    c = reaction_time("rat", clip, t)
    if clip in ("hit_flinch_left", "hit_flinch_right"):
        # A startled jump away from the blow (#953): the trunk is flung sideways and up off its feet and rolls away, the
        # feet skid after it, the struck side's forefoot comes up, the head whips away and the tail lashes.
        s = flinch_side(clip)
        jolt, whip = flinch_curves(c)
        hop = curve(c, (0, 0), (1.5, 1), (4, 0.25), (8, 0))
        pose = {"Body": [("loc", (-0.1 * jolt, 0.12 * hop, s * 0.34 * jolt)), ("R", -s * 30 * jolt), ("W", s * 20 * jolt), ("P", -8 * hop)],
                "Shoulders": [("R", -s * 10 * whip)], "Neck": [("W", s * 22 * whip), ("P", -8 * whip)],
                "Head": [("W", s * 32 * whip), ("P", -24 * whip)],
                "Tail1": [("W", -s * 40 * whip), ("P", 22 * jolt)], "Tail2": [("W", -s * 22 * whip)]}
        struck = ".R" if s > 0 else ".L"
        for foot in ("FrontFoot.L", "FrontFoot.R", "BackFoot.L", "BackFoot.R"):
            lift = 0.3 * max(0.0, jolt) if foot == "FrontFoot" + struck else 0.06 * hop
            pose[foot] = [("loc", (-0.05 * jolt, lift, s * 0.2 * jolt))]
        return pose
    if clip == "hit_stagger":
        # Bowled up onto its haunches, forepaws flung up, it drops back down, sways and shakes its head.
        rear = curve(c, (0, 0), (2, 1), (6, 0.8), (10, 0))
        sway = math.sin(2 * math.pi * (c - 3) / 7) * curve(c, (2, 0), (5, 1), (14, 0.4), (19, 0))
        daze = math.sin(2 * math.pi * (c - 6) / 5) * curve(c, (6, 0), (9, 1), (15, 1), (20, 0))
        slam = curve(c, (9, 0), (10.5, 1), (14, 0))
        back = curve(c, (0, 0), (3, -0.12), (12, -0.12), (19, 0))
        pose = {"root": [("loc", (back, 0, 0))], "Body": [("P", -30 * rear + 8 * slam), ("R", 10 * sway), ("loc", (0, 0.04 * rear - 0.03 * slam, 0))],
                "Head": [("P", 22 * rear - 10 * slam), ("W", 16 * daze)], "Tail1": [("P", 60 * rear), ("W", 20 * sway)], "Tail2": [("P", 15 * rear)]}
        for foot in ("FrontFoot.L", "FrontFoot.R"):
            pose[foot] = [("loc", (-0.05 * rear, 0.3 * rear + 0.04 * max(0.0, -sway), 0))]
        return pose
    # Knockback: the source's death flips the rat onto its side, held, then blended back to the idle as it rights itself.
    hit = curve(c, (0, 0), (1.5, 1), (4, 0))
    push = curve(c, (13, 0), (16, 1), (20, 1), (23, 0))
    shake = math.sin(2 * math.pi * (c - 22) / 2.5) * curve(c, (22, 0), (23, 1), (27, 1), (30, 0))
    return {"Body": [("R", 9 * shake), ("loc", (0, 0.04 * push, 0))], "Head": [("P", -20 * hit - 12 * push), ("R", 18 * shake)],
            "Tail1": [("W", 28 * shake)]}


def wolf_layer(clip, t):
    feet = ("IKFrontLeg.L", "IKFrontLeg.R", "IKBackLeg.L", "IKBackLeg.R")
    if clip in REACTIONS:
        return wolf_reaction(clip, t)
    if clip == "Attack_A":
        # The source lunges and bites low; the jaws close at 9 and the head shakes the prey from side to side.
        shake = curve(t, (9, 0), (10, 1), (14, 1), (16, 0)) * math.sin(math.pi * (t - 9) / 1.6)
        ears = curve(t, (0, 0), (4, -35), (16, -35), (21, 0))
        return {"Head": [("R", 24 * shake), ("W", 12 * shake)], "Neck3": [("R", 10 * shake)], "Neck1": [("P", curve(t, (0, 0), (5, -10), (8, 0)))],
                "Ear1.L": [("P", ears)], "Ear1.R": [("P", ears)]}
    if clip == "Attack_B":
        # A deeper crouch, a leap that lifts the whole body and feet, forelegs reaching, the bite on landing at 14.
        air = curve(t, (0, 0), (9, 0), (11.5, 1), (14, 0), (25, 0))
        crouch = curve(t, (0, 0), (8, 1), (10, 0))
        ears = curve(t, (0, 0), (5, -40), (18, -40), (25, 0))
        pose = {"Body": [("loc", (0, 0.32 * air - 0.05 * crouch, 0)), ("P", curve(t, (0, 0), (8, 6), (11, -8), (13, 8), (16, 0)))],
                "Ear1.L": [("P", ears)], "Ear1.R": [("P", ears)]}
        for foot in feet:
            front = "Front" in foot
            pose[foot] = [("loc", (0.22 * air if front else -0.12 * air, 0.32 * air + (0.12 if front else 0.05) * air, 0))]
        return pose
    if clip == "Hit":
        return {"Head": [("P", curve(t, (0, 0), (2, -12), (8, 0)))], "Ear1.L": [("P", curve(t, (0, 0), (2, -30), (8, 0)))],
                "Ear1.R": [("P", curve(t, (0, 0), (2, -30), (8, 0)))]}
    # Alert: lowers the head, flattens the ears, bares the muzzle and gives two snapping snarls.
    snarl = curve(t, (0, 0), (5, 1), (16, 1), (20, 0))
    snap = curve(t, (6, 0), (7, 1), (9, 0), (11, 0), (12, 1), (14, 0))
    return {"Torso": [("P", 6 * snarl)], "Neck1": [("P", 14 * snarl + 6 * snap)], "Head": [("P", -16 * snarl - 6 * snap)],
            "Ear1.L": [("P", -45 * snarl)], "Ear1.R": [("P", -45 * snarl)], "Tail1": [("P", 15 * snarl)],
            "Body": [("loc", (0.03 * snap, 0, 0))]}


def rat_layer(clip, t):
    if clip in REACTIONS:
        return rat_reaction(clip, t)
    if clip == "Eat":
        chew = wave(t / 48, 8)
        return {"Body": [("P", 8)], "Neck": [("P", 30)], "Head": [("P", 22 + 5 * chew)]}
    if clip == "Attack_A":
        return {}
    if clip == "Attack_B":
        # Rears onto its haunches, then rakes down with the right forepaw at 12 and the left after it.
        rear = curve(t, (0, 0), (6, 1), (16, 1), (24, 0))
        right = curve(t, (0, 0), (6, -1), (9, -1), (12, 1), (15, 0))
        left = curve(t, (0, 0), (9, 0), (12, -1), (15, 1), (18, 0))
        return {"Body": [("P", -32 * rear)], "Head": [("P", 18 * rear)], "Tail1": [("P", 40 * rear)], "root": [("loc", (0, 0.03 * rear, 0))],
                "FrontFoot.R": [("loc", (0.25 * right, 0.25 * rear + 0.15 * max(0.0, -right) - 0.1 * max(0.0, right), 0))],
                "FrontFoot.L": [("loc", (0.25 * left, 0.25 * rear + 0.15 * max(0.0, -left) - 0.1 * max(0.0, left), 0))]}
    if clip == "Hit":
        jolt = curve(t, (0, 0), (2, 1), (8, 0))
        return {"Body": [("P", -10 * jolt), ("R", 8 * jolt)], "Head": [("P", -15 * jolt)], "root": [("loc", (-0.06 * jolt, 0, 0))]}
    # Alert: up on the haunches, head high and thrust forward in two hisses.
    up = curve(t, (0, 0), (5, 1), (16, 1), (20, 0))
    hiss = curve(t, (6, 0), (8, 1), (10, 0.3), (12, 1), (15, 0))
    return {"Body": [("P", -18 * up)], "Neck": [("P", 10 * up)], "Head": [("P", -10 * up + 8 * hiss)],
            "Tail1": [("P", 22 * up), ("W", 12 * hiss)], "root": [("loc", (0.03 * hiss, 0.02 * up, 0))]}


def stag_stance(s):
    """The stag's alert combat stance (#804), which its attacks, Alert and Hit recover into: weight a little back and down,
    the neck raised and the antlers presented forward at the threat, the tail flagged."""
    return {"Body": [("loc", (-0.012 * s, -0.012 * s, 0))], "Neck1": [("P", -8 * s)], "Head": [("P", 14 * s)], "Tail1": [("P", -25 * s)]}


def stag_rear(pitch):
    """Body pitch (degrees, nose up positive) about the hind hips instead of the body bone's head, as (rotation, move)."""
    a = math.radians(pitch)
    f, u = STAG_HIP
    return ("P", -pitch), ("loc", (f - (f * math.cos(a) - u * math.sin(a)), u - (f * math.sin(a) + u * math.cos(a)), 0))


def stag_merge(*poses):
    merged = {}
    for pose in poses:
        for bone, ops in pose.items():
            merged.setdefault(bone, []).extend(ops)
    return merged


def stag_layer(clip, t):
    """The stag's fights (#782, reworked in #804). Its hooves are the source rig's root-level IK bones, so the body and
    feet move freely and ``STAG_LEGS`` re-solves each leg onto its hoof every frame: planted hooves stay planted while the
    body drives."""
    if clip == "Attack_A":
        # Lowered-antler charge. Wind-up (0-7): the weight rocks back and down onto the haunches, the antlers drop at the
        # threat and the right forefoot paws twice. Charge (8-15): a lowered-head gallop the consumer moves the root
        # through. Strike: the hind legs drive out behind, the body lunges forward and down and the antlers ram in at the
        # contact (15/32) on braced forefeet. Follow-through: a hard upward hook as the body rides up over the planted
        # hooves. Recovery: the hooves step back under the body, a head shake, and the alert stance.
        sink = curve(t, (0, 0), (5, 1), (7, 1), (8.5, 0))
        low = curve(t, (0, 0), (4, 1), (15, 1), (17, 0.2), (21, 0))
        thrust = curve(t, (12, 0), (15, 1), (17, 0.8), (21, 0))
        hook = curve(t, (15, 0), (17, 1), (20, 0.25), (24, 0))
        scrape = curve(t, (1, 0), (2.5, 1), (4, 0), (4.5, 0), (6, 1), (7.5, 0))
        drive = curve(t, (12, 0), (15, 1), (22, 1), (26, 0))
        brace = curve(t, (12, 0), (15, 1), (21, 1), (25, 0))
        hind_lift = curve(t, (22, 0), (24, 1), (26, 0))
        fore_lift = curve(t, (21, 0), (23, 1), (25, 0))
        shake = math.sin(2 * math.pi * (t - 22) / 4) * curve(t, (21, 0), (23, 1), (26, 1), (28, 0))
        stance = curve(t, (21, 0), (28, 1))
        pose = {"Body": [("loc", (-0.075 * sink + 0.06 * thrust + 0.02 * hook, -0.055 * sink - 0.025 * thrust + 0.02 * hook, 0)),
                         ("P", -7 * sink + 7 * thrust - 5 * hook)],
                "Torso": [("P", 4 * thrust)],
                "Neck1": [("P", 34 * low + 6 * thrust - 16 * hook)], "Neck3": [("P", 10 * low)],
                "Head": [("P", 60 * low + 8 * thrust - 30 * hook), ("R", 14 * shake), ("W", 8 * shake)],
                "Tail1": [("P", curve(t, (0, 0), (3, -40), (24, -40), (28, 0)))],
                "IKFrontLeg.R": [("loc", (0.06 * scrape, 0.04 * scrape, 0))]}
        for foot in ("IKBackLeg.L", "IKBackLeg.R"):
            pose[foot] = [("loc", (-0.035 * drive, 0.04 * hind_lift, 0))]
        for foot in ("IKFrontLeg.L", "IKFrontLeg.R"):
            pose.setdefault(foot, []).append(("loc", (0.07 * brace, 0.04 * fore_lift, 0)))
        return stag_merge(pose, stag_stance(stance))
    if clip == "Attack_B":
        # Rearing antler swipe. Gather (0-4): the weight sinks onto the haunches and the head cocks right with the antlers
        # tipped. Rear (4-9): the forehand rises about the hips, forelegs tucked. Strike (9-13): the stag drops and twists
        # left, raking the antlers down and across the front, the contact (13/26) as the forefeet land. Follow-through to
        # 17, then the forefeet step back under it and it settles into the alert stance.
        gather = curve(t, (0, 0), (4, 1), (7, 0))
        rear = curve(t, (2, 0), (8, 1), (10, 0.85), (13, 0))
        sweep = curve(t, (0, 0), (4, -0.7), (9, -1), (13, 0.75), (16, 1.05), (20, 0.3), (24, 0))
        tuck = curve(t, (3, 0), (7, 1), (11, 0.4), (13, 0))
        land = curve(t, (10, 0), (13, 1), (19, 1), (23, 0))
        step = curve(t, (19, 0), (21, 1), (23, 0))
        stance = curve(t, (17, 0), (24, 1))
        pitch, move = stag_rear(40 * rear)
        reach = curve(t, (9, 0), (13, 1), (15, 1.15), (19, 0.4), (23, 0))
        pose = {"Body": [move, ("loc", (-0.04 * gather + 0.04 * reach, -0.03 * gather - 0.025 * reach, 0.03 * sweep)), pitch,
                         ("W", 8 * sweep), ("R", -5 * sweep)],
                "Torso": [("W", 6 * sweep)], "Torso3": [("W", 6 * sweep)],
                "Neck1": [("W", 22 * sweep), ("P", -6 * rear + 22 * reach)], "Neck3": [("W", 14 * sweep)],
                "Head": [("W", 14 * sweep), ("R", 14 * sweep), ("P", 14 * rear + 42 * reach)],
                "Tail1": [("P", curve(t, (0, 0), (3, -35), (20, -35), (24, 0)))]}
        # The forefeet ride up with the chest about the hips, tucked back and up, then land braced ahead and to the left.
        a = math.radians(40 * rear)
        f, u = STAG_FORE_HOOF[0] - STAG_HIP[0], STAG_FORE_HOOF[1] - STAG_HIP[1]
        ride = (f * math.cos(a) - u * math.sin(a) - f, f * math.sin(a) + u * math.cos(a) - u)
        for foot in ("IKFrontLeg.L", "IKFrontLeg.R"):
            pose[foot] = [("loc", (ride[0] - 0.2 * tuck + 0.07 * land, ride[1] + 0.03 * tuck + 0.05 * step, 0.03 * land))]
        return stag_merge(pose, stag_stance(stance))
    if clip == "Death":
        # The source collapse onto its side, with the head turned as it lands so the antlers lie along the ground
        # instead of spearing into it, and the body and hooves raised out of the ground the source sinks them into.
        fall = curve(t, (7, 0), (15, 1))
        # The neck gives a little as the head lands so the antler tips touch down rather than dig in (#804).
        land = curve(t, (11, 0), (15, 1), (19, 0.6), (24, 0))
        pose = {"Body": [("loc", (0, 0.064 * curve(t, (5, 0), (12, 1)), 0))], "Neck1": [("R", 9 * land)], "Neck3": [("R", STAG_DEATH_ROLL * 0.4 * fall)],
                "Head": [("R", STAG_DEATH_ROLL * fall)]}
        for foot in ("IKFrontLeg.L", "IKFrontLeg.R", "IKBackLeg.L", "IKBackLeg.R"):
            pose[foot] = [("loc", (0, 0.045 * curve(t, (0, 0), (12, 1)), 0))]
        return pose
    if clip == "Hit":
        # Struck: the whole body jolts back and away with the head and antlers snapping up and aside, the right hind hoof
        # steps back to catch the weight, and it squares up into the alert stance.
        jolt = curve(t, (0, 0), (1.5, 1), (5, 0.3), (9, 0))
        catch = curve(t, (1, 0), (4, 1), (12, 1))
        lift = curve(t, (1, 0), (2.5, 1), (4, 0))
        stance = curve(t, (5, 0), (11, 1))
        return stag_merge({"Body": [("loc", (-0.045 * jolt - 0.015 * catch, 0.01 * jolt, 0.02 * jolt)), ("R", 6 * jolt), ("W", -5 * jolt)],
                           "Neck1": [("P", -12 * jolt)], "Head": [("P", -18 * jolt), ("R", -14 * jolt)], "Tail1": [("P", -35 * jolt)],
                           "IKBackLeg.R": [("loc", (-0.04 * catch, 0.04 * lift, 0))]}, stag_stance(stance))
    # Alert: the head snaps up high in alarm and the tail flags, the right forefoot stamps hard twice, the weight shifting
    # onto it each time, then a snorting head toss and the alert stance, antlers presented.
    up = curve(t, (0, 0), (2.5, 1), (15, 1), (19, 0))
    stamps = curve(t, (4, 0), (6, 1), (7, 0), (10, 0), (12, 1), (13, 0))
    slam = curve(t, (6, 0), (7, 1), (9, 0), (12, 0), (13, 1), (15, 0))
    toss = curve(t, (15, 0), (16.5, 1), (18.5, -0.4), (20, 0))
    stance = curve(t, (17, 0), (22, 1))
    return stag_merge({"Body": [("loc", (0.012 * slam, 0.015 * up - 0.012 * slam, -0.015 * slam)), ("R", 3 * slam)],
                       "Neck1": [("P", -22 * up + 6 * slam)], "Head": [("P", -12 * up + 8 * slam + 16 * toss), ("R", 8 * toss)],
                       "Tail1": [("P", -45 * up)],
                       "IKFrontLeg.R": [("loc", (0.03 * stamps, 0.1 * stamps, 0))]}, stag_stance(stance))


STAG_DEATH_ROLL = 30.0
# The stag's hind hips and fore hooves at rest, (forward, up) from the body bone in rig heights (#804): the rear pivots about the hips.
STAG_HIP = (-0.27, 0.52)
STAG_FORE_HOOF = (0.293, -0.113)
# The stag's legs (#782): the two bones solved onto each IK hoof, upper and lower. The hind legs keep their thigh.
STAG_LEGS = (("FrontUpperLeg.L", "FrontLowerLeg.L", "IKFrontLeg.L"), ("FrontUpperLeg.R", "FrontLowerLeg.R", "IKFrontLeg.R"),
             ("BackUpperLeg.L", "BackLowerLeg.L", "IKBackLeg.L"), ("BackUpperLeg.R", "BackLowerLeg.R", "IKBackLeg.R"))
LAYERS = {"wolf": (wolf_layer, ()), "rat": (rat_layer, ()), "stag": (stag_layer, STAG_LEGS)}
# Beasts whose hit reactions sample their sources over the idle stance the older clips leave (`older` in layer_clips), so a
# bone a source leaves unkeyed reads that stance rather than the last sample of another clip (#953): the rat's idle keys
# neither its hips, shoulders and head nor its feet, so its knockback kept its death pose in them and ended crouched.
IDLE_STANCE_REACTIONS = ("rat",)


def sample_pose(armature, frame, reset=None):
    """The pose at ``frame`` of the slotted clip. With ``reset`` (a pose), bones the clip leaves unkeyed read that pose
    instead of whatever was sampled or keyed before (#804: the stag's Idle leaves its IK hooves unkeyed)."""
    if reset:
        for pb in armature.pose.bones:
            pb.location, pb.rotation_quaternion, pb.scale = reset[pb.name]
    whole = math.floor(frame)
    bpy.context.scene.frame_set(whole, subframe=frame - whole)
    return {pb.name: (pb.location.copy(), pb.rotation_quaternion.copy(), pb.scale.copy()) for pb in armature.pose.bones}


def blend_pose(a, b, s):
    return {name: (a[name][0].lerp(b[name][0], s), a[name][1].slerp(b[name][1], s), a[name][2].lerp(b[name][2], s)) for name in a}


def layered_bases(armature, sources, source, warp, reset=None):
    """The source pose under each frame of a layered clip: one clip re-timed, or several blended key to key."""
    count = warp[-1][0]
    if len(warp[0]) == 2:
        slot_for(armature, sources[source])
        return [sample_pose(armature, warped(warp, t), reset) for t in range(count + 1)]

    def at(clip, frame):
        slot_for(armature, sources[clip])
        return sample_pose(armature, frame, reset)

    bases = []
    for t in range(count + 1):
        (t0, f0, c0), (t1, f1, c1) = next(pair for pair in zip(warp, warp[1:]) if t <= pair[1][0])
        s = (t - t0) / (t1 - t0)
        if c0 == c1:
            bases.append(at(c0, f0 + (f1 - f0) * s))
        else:
            bases.append(blend_pose(at(c0, f0), at(c1, f1), s * s * (3 - 2 * s)))
    return bases


def solve_legs(armature, legs):
    """Turn each leg's upper and lower bone so the lower one ends on its hoof bone, keeping the knee's side (#782)."""
    rest = armature.data.bones
    for upper, lower, foot in legs:
        u, l, f = (armature.pose.bones[name] for name in (upper, lower, foot))
        a = (rest[lower].head_local - rest[upper].head_local).length
        b = (rest[foot].head_local - rest[lower].head_local).length
        hip, knee, target = u.head.copy(), l.head.copy(), f.head.copy()
        reach = target - hip
        d = min(max(reach.length, abs(a - b) + 1e-6), a + b - 1e-6)
        normal = (knee - hip).cross(reach)
        if normal.length < 1e-9:
            continue
        along = reach.normalized()
        side = normal.normalized().cross(along)
        if side.dot(knee - hip) < 0:
            side = -side
        x = (a * a - b * b + d * d) / (2 * d)
        bent = hip + along * x + side * math.sqrt(max(a * a - x * x, 0.0))
        turn = (knee - hip).rotation_difference(bent - hip).to_matrix().to_4x4()
        u.matrix = Matrix.Translation(hip) @ turn @ Matrix.Translation(-hip) @ u.matrix
        bpy.context.view_layer.update()
        knee = l.head.copy()
        end = l.matrix @ (rest[lower].matrix_local.inverted() @ rest[foot].head_local)
        turn = (end - knee).rotation_difference(target - knee).to_matrix().to_4x4()
        l.matrix = Matrix.Translation(knee) @ turn @ Matrix.Translation(-knee) @ l.matrix
        bpy.context.view_layer.update()


def key_layered(armature, frame, base, pose, unit, legs=()):
    """Key ``base`` (a sampled source pose) with ``pose`` added: rotations about rig axes at rest, moves in rig heights.
    With ``legs``, each leg is solved onto its hoof before keying."""
    if legs:
        action = armature.animation_data.action
        armature.animation_data.action = None
    for pb in armature.pose.bones:
        location, rotation, scale = base[pb.name]
        rest = pb.bone.matrix_local.to_quaternion()
        q, offset = Quaternion(), Vector()
        for axis, value in pose.get(pb.name, ()):
            if axis == "loc":
                offset += (FORWARD * value[0] + UP * value[1] + LATERAL * value[2]) * unit
            else:
                q = Quaternion(Vector(SOURCE_AXES[axis]), math.radians(value)) @ q
        pb.rotation_quaternion = rest.inverted() @ q @ rest @ rotation
        pb.location = location + rest.inverted() @ offset
        pb.scale = scale
        if not legs:
            for path in ("location", "rotation_quaternion", "scale"):
                pb.keyframe_insert(path, frame=frame)
    if legs:
        bpy.context.view_layer.update()
        solve_legs(armature, legs)
        slot_for(armature, action)
        for pb in armature.pose.bones:
            for path in ("location", "rotation_quaternion", "scale"):
                pb.keyframe_insert(path, frame=frame)


def layer_clips(animal, armature, sources):
    heads = [-bone.head_local.y for bone in armature.data.bones]
    unit = max(heads) - min(heads)
    layer, legs = LAYERS[animal]
    before = {pb.name: (pb.location.copy(), pb.rotation_quaternion.copy(), pb.scale.copy()) for pb in armature.pose.bones}
    # The stag samples its sources over the rest pose, so a bone its source leaves unkeyed rests there (#804).
    rest = {pb.name: (Vector(), Quaternion(), Vector((1, 1, 1))) for pb in armature.pose.bones}
    actions = {}
    for clip, (source, warp) in LAYERED[animal].items():
        reset = rest if legs else older if clip in REACTIONS and animal in IDLE_STANCE_REACTIONS else None
        bases = layered_bases(armature, sources, source, warp, reset)
        action = bpy.data.actions.new(clip)
        slot_for(armature, action)
        for t, base in enumerate(bases):
            key_layered(armature, t, base, layer(clip, t), unit, legs)
        actions[clip] = action
        if clip not in REACTIONS:
            older = {pb.name: (pb.location.copy(), pb.rotation_quaternion.copy(), pb.scale.copy()) for pb in armature.pose.bones}
    if not legs and any(clip in REACTIONS for clip in LAYERED[animal]):
        # The hit reactions (#945) are keyed last; leave the bones as the older clips left them, since bones the idle does not
        # key keep that pose into the measured idle and the exported rest nodes.
        for pb in armature.pose.bones:
            pb.location, pb.rotation_quaternion, pb.scale = older[pb.name]
    if legs:
        # Bones a source clip leaves unkeyed would otherwise keep the last layered pose when the idle is measured.
        for pb in armature.pose.bones:
            pb.location, pb.rotation_quaternion, pb.scale = before[pb.name]
    return actions


# ---------------------------------------------------------------- authored quadrupeds (Blender axes: +X forward, +Z up)

RABBIT_PALETTE = {"fur": (0.52, 0.42, 0.32), "pale": (0.9, 0.87, 0.82), "pink": (0.8, 0.58, 0.56), "dark": (0.06, 0.05, 0.05)}


def build_rabbit(collection):
    bones = [("Body", (-0.12, 0, 0.13), (0.1, 0, 0.15), None), ("Head", (0.1, 0, 0.17), (0.2, 0, 0.19), "Body"),
             ("EarL", (0.12, 0.025, 0.24), (0.08, 0.04, 0.36), "Head"), ("EarR", (0.12, -0.025, 0.24), (0.08, -0.04, 0.36), "Head"),
             ("HindL", (-0.07, 0.06, 0.1), (-0.03, 0.06, 0.0), "Body"), ("HindR", (-0.07, -0.06, 0.1), (-0.03, -0.06, 0.0), "Body"),
             ("ForeL", (0.07, 0.04, 0.1), (0.09, 0.04, 0.0), "Body"), ("ForeR", (0.07, -0.04, 0.1), (0.09, -0.04, 0.0), "Body")]
    r = Rig("Rabbit", RABBIT_PALETTE, bones)
    r.ellipsoid("Body", "fur", (-0.02, 0, 0.13), (0.13, 0.075, 0.085), rotation=(0, 0.25, 0), segments=10, rings=6)
    r.ellipsoid("Body", "pale", (0.03, 0, 0.1), (0.07, 0.05, 0.05), segments=7, rings=4)
    r.ellipsoid("Body", "pale", (-0.15, 0, 0.13), (0.03, 0.03, 0.03), segments=6, rings=4)
    r.ellipsoid("Head", "fur", (0.14, 0, 0.2), (0.065, 0.048, 0.052), rotation=(0, 0.2, 0), segments=8, rings=5)
    r.ellipsoid("Head", "pink", (0.2, 0, 0.19), (0.012, 0.012, 0.01), segments=5, rings=3)
    for s, ear in ((1, "EarL"), (-1, "EarR")):
        r.ellipsoid(ear, "fur", (0.1, s * 0.033, 0.3), (0.022, 0.012, 0.065), rotation=(s * -0.15, -0.3, 0), segments=6, rings=4)
        r.ellipsoid(ear, "pink", (0.105, s * 0.036, 0.3), (0.014, 0.006, 0.05), rotation=(s * -0.15, -0.3, 0), segments=5, rings=3)
        r.ellipsoid("Head", "dark", (0.17, s * 0.038, 0.215), (0.011, 0.007, 0.011), segments=5, rings=3)
    for s, hind, fore in ((1, "HindL", "ForeL"), (-1, "HindR", "ForeR")):
        r.ellipsoid(hind, "fur", (-0.07, s * 0.06, 0.08), (0.06, 0.03, 0.055), rotation=(0, 0.3, 0), segments=7, rings=4)
        r.ellipsoid(hind, "fur", (-0.03, s * 0.06, 0.014), (0.065, 0.02, 0.014), segments=6, rings=3)
        r.tube(fore, "fur", (0.07, s * 0.04, 0.1), (0.09, s * 0.04, 0.01), 0.016, 0.012, 5)
        r.ellipsoid(fore, "pale", (0.1, s * 0.04, 0.008), (0.02, 0.014, 0.008), segments=5, rings=3)
    return r.finish(collection)


# ---------------------------------------------------------------- sculpted furred bodies (#961)

# The boar and bear (#961) are each one smooth furred surface instead of rigid ellipsoids and tubes: metaball primitives
# blended into a body (``Sculpt``), pushed out into clumps of fur that lie the way the hair grows (``fur``), reduced to
# their triangle budget by a symmetric collapse (``reduce``), unwrapped and painted with their own coat (``paint``: colour
# zones, grizzled tips, streaks along the hair and baked ambient occlusion, all computed at each texel's point on the
# body) and skinned smoothly to the same bones as before (``skin_weights``). Eyes, nose, teeth, tusks, claws and hooves
# stay rigid parts on one bone, set onto the sculpted surface by ray casts (``on_surface``).
SCULPTED = ("boar", "bear")
SCULPT_THRESHOLD = 0.6
SCULPT_LINE = 32 / 35  # the integral of (1 - u^2)^3 over [-1, 1]
PAINT_SIZE = 512


def sculpt_surface(stiffness):
    """A lone metaball's surface radius over its element radius."""
    return math.sqrt(1 - (SCULPT_THRESHOLD / stiffness) ** (1 / 3))


class Sculpt:
    """Metaball elements blended into one surface, in the rig's coordinates."""

    def __init__(self, name, resolution):
        self.name, self.resolution, self.elements = name, resolution, []

    def ellipsoid(self, centre, radii, rotation=(0, 0, 0), stiffness=2.0, negative=False):
        r = max(radii)
        self.elements.append(("ELLIPSOID", tuple(centre), r / sculpt_surface(stiffness), tuple(v / r for v in radii),
                              tuple(Euler(rotation).to_quaternion()), stiffness, negative))

    def limb(self, points, k=2.0, spacing=0.3):
        """A tube through ``points`` ((x, y, z, radius), ...): balls close enough to blend into an even surface, each so
        stiff that the line of them meets the threshold at the interpolated radius."""
        for i, (a, b) in enumerate(zip(points, points[1:])):
            a, b = Vector(a), Vector(b)
            length = (b.xyz - a.xyz).length
            n = max(1, math.ceil(length / (spacing * min(a.w, b.w))))
            for j in range(n + (1 if i == len(points) - 2 else 0)):
                p = a.lerp(b, j / n)
                radius = k * p.w
                stiffness = SCULPT_THRESHOLD * (length / n) / (radius * SCULPT_LINE * (1 - 1 / k ** 2) ** 3.5)
                self.elements.append(("BALL", tuple(p.xyz), radius, (1, 1, 1), (1, 0, 0, 0), stiffness, False))

    def mesh(self, collection):
        data = bpy.data.metaballs.new(self.name)
        data.resolution = data.render_resolution = self.resolution
        data.threshold = SCULPT_THRESHOLD
        obj = bpy.data.objects.new(self.name, data)
        collection.objects.link(obj)
        for kind, centre, radius, size, rotation, stiffness, negative in self.elements:
            e = data.elements.new(type=kind)
            e.co, e.radius, e.rotation, e.stiffness, e.use_negative = centre, radius, rotation, stiffness, negative
            e.size_x, e.size_y, e.size_z = size
        mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        bpy.data.objects.remove(obj)
        bpy.data.metaballs.remove(data)
        return mesh


def mesh_arrays(mesh):
    co = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get("co", co)
    normals = np.empty(len(mesh.vertices) * 3)
    mesh.vertex_normals.foreach_get("vector", normals)
    return co.reshape(-1, 3), normals.reshape(-1, 3)


def hash_noise(cells, seed):
    """A value in [0, 1) for each integer lattice point of ``cells`` (n, 3)."""
    h = (cells[:, 0] * 73856093) ^ (cells[:, 1] * 19349663) ^ (cells[:, 2] * 83492791) ^ (seed * 2654435761)
    h = h & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 0x5BD1E995) & 0xFFFFFFFF
    h = h ^ (h >> 15)
    return (h & 0xFFFFFF) / float(0x1000000)


def value_noise(p, seed):
    base = np.floor(p).astype(np.int64)
    f = p - base
    u = f * f * (3 - 2 * f)
    total = np.zeros(len(p))
    for corner in ((0, 0, 0), (1, 0, 0), (0, 1, 0), (1, 1, 0), (0, 0, 1), (1, 0, 1), (0, 1, 1), (1, 1, 1)):
        c = np.array(corner)
        total += np.prod(np.where(c == 1, u, 1 - u), axis=1) * hash_noise(base + c, seed)
    return total


def fbm(p, seed, octaves=3):
    total, norm = np.zeros(len(p)), 0.0
    for o in range(octaves):
        total += 0.5 ** o * value_noise(p * 2 ** o, seed + 17 * o)
        norm += 0.5 ** o
    return total / norm


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-9)


def along(p, flow, frequency, stretch):
    """``p`` scaled by ``frequency`` and drawn out ``stretch`` times along each point's ``flow``: noise over it makes
    streaks and locks that lie the way the hair grows."""
    q = p * frequency
    return q - flow * np.sum(q * flow, axis=1, keepdims=True) * (1 - 1 / stretch)


def ramp(a, b, v):
    s = np.clip((v - a) / (b - a), 0.0, 1.0)
    return s * s * (3 - 2 * s)


def fur(mesh, coat, seed):
    """Push ``mesh`` out into locks of fur: ``coat(co, normals)`` gives each vertex its fur depth, the direction the hair
    lies and the locks' frequency and stretch; a lock pushes out along the normal and draws out along the hair, so the
    belly, ruff and leg backs fringe and the silhouette reads as fur."""
    co, normals = mesh_arrays(mesh)
    depth, flow, frequency, stretch, spike = coat(co, normals)
    flow = unit(flow - normals * np.sum(flow * normals, axis=1, keepdims=True))
    locks = fbm(along(co, flow, frequency[:, None], stretch[:, None]), seed)
    tuft = ramp(0.35, 0.8, locks) ** (1 + spike)
    fine = fbm(along(co, flow, 2.7 * frequency[:, None], stretch[:, None]), seed + 5, 2)
    push = depth * (0.3 + 0.7 * tuft + 0.3 * (fine - 0.5))
    co = co + normals * push[:, None] + flow * (0.7 * push)[:, None]
    mesh.vertices.foreach_set("co", co.ravel())
    mesh.update()
    return mesh


def reduce(mesh, collection, triangles):
    """``mesh`` collapsed to about ``triangles`` triangles, symmetric about the rig's XZ plane."""
    obj = bpy.data.objects.new("reduce", mesh)
    collection.objects.link(obj)
    count = sum(len(p.vertices) - 2 for p in mesh.polygons)
    modifier = obj.modifiers.new("Decimate", "DECIMATE")
    modifier.decimate_type = "COLLAPSE"
    modifier.ratio = min(1.0, triangles / count)
    modifier.use_symmetry, modifier.symmetry_axis = True, "Y"
    modifier.use_collapse_triangulate = True
    reduced = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(obj)
    bpy.data.meshes.remove(mesh)
    return reduced


def join(meshes):
    """One mesh of ``meshes``' surfaces, and the vertex count of each in order."""
    bm = bmesh.new()
    counts = []
    for mesh in meshes:
        bm.from_mesh(mesh)
        counts.append(len(mesh.vertices))
        bpy.data.meshes.remove(mesh)
    joined = bpy.data.meshes.new("joined")
    bm.to_mesh(joined)
    bm.free()
    return joined, counts


def unwrap(mesh, collection):
    """A box unwrap by smoothed face normals, packed: each face is projected along the axis its neighbourhood faces, so
    the lumpy fur falls into a few large islands. The coat is painted from each texel's point on the body, so stretch
    costs little, while every seam is an edge the levels of detail cannot collapse across (#960)."""
    co, _ = mesh_arrays(mesh)
    faces = [tuple(p.vertices) for p in mesh.polygons]
    normals = np.array([tuple(p.normal) for p in mesh.polygons])
    neighbours = {}
    for f, verts in enumerate(faces):
        for v in verts:
            neighbours.setdefault(v, []).append(f)
    around = [sorted({g for v in verts for g in neighbours[v]}) for verts in faces]
    for _ in range(12):
        normals = unit(np.array([normals[ring].sum(axis=0) for ring in around]))
    axis = np.argmax(np.abs(normals), axis=1)
    sign = np.sign(normals[np.arange(len(faces)), axis])
    layer = mesh.uv_layers.new(name="UVMap")
    for poly, a, s in zip(mesh.polygons, axis, sign):
        u_axis, v_axis = [k for k in range(3) if k != a]
        for i in poly.loop_indices:
            p = co[mesh.loops[i].vertex_index]
            layer.data[i].uv = (s * p[u_axis] if a != 2 else p[u_axis], p[v_axis] if a != 2 else s * p[v_axis])
    obj = bpy.data.objects.new("unwrap", mesh)
    collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, margin=0.008)
    bpy.ops.object.mode_set(mode="OBJECT")
    bpy.data.objects.remove(obj)


def skin_weights(co, influences, power=6, keep=4):
    """Smooth weights (n, bones) from each bone's ``influences`` (bone, a, b, radius at a, radius at b): a vertex leans
    towards the bones whose segment it lies closest to relative to the body's thickness there, the four nearest kept."""
    weights = np.zeros((len(co), len(influences)))
    for i, (_, a, b, ra, rb) in enumerate(influences):
        a, b = np.array(a), np.array(b)
        d = b - a
        t = np.clip(np.sum((co - a) * d, axis=1) / np.dot(d, d), 0.0, 1.0)
        distance = np.linalg.norm(co - (a + t[:, None] * d), axis=1)
        weights[:, i] = np.maximum(distance / (ra + t * (rb - ra)), 0.05) ** -power
    if keep < len(influences):
        cut = np.sort(weights, axis=1)[:, -keep][:, None]
        weights = np.where(weights >= cut, weights, 0.0)
    weights /= weights.sum(axis=1, keepdims=True)
    weights = np.where(weights < 0.01, 0.0, weights)
    return weights / weights.sum(axis=1, keepdims=True)


def occlusion(mesh, reach, rays=24):
    """Per vertex, how much of the sky its hemisphere sees blocked by the body within ``reach`` (0 open, 1 shut)."""
    co, normals = mesh_arrays(mesh)
    tree = BVHTree.FromPolygons([tuple(v) for v in co], [tuple(p.vertices) for p in mesh.polygons])
    golden = math.pi * (3 - math.sqrt(5))
    directions = []
    for k in range(rays):  # a cosine-weighted spiral over the hemisphere, the same every run
        z = math.sqrt(1 - (k + 0.5) / rays)
        r = math.sqrt(1 - z * z)
        directions.append((r * math.cos(golden * k), r * math.sin(golden * k), z))
    shut = np.zeros(len(co))
    for i, (p, n) in enumerate(zip(co, normals)):
        n = Vector(n)
        frame = n.to_track_quat("Z", "Y").to_matrix()
        origin = Vector(p) + n * (0.002 + 0.01 * reach)
        shut[i] = sum(tree.ray_cast(origin, frame @ Vector(d), reach)[0] is not None for d in directions) / rays
    return shut


def paint(mesh, name, colour, attributes, size=PAINT_SIZE):
    """An sRGB image over ``mesh``'s UVs: each texel takes ``colour(points, normals, attributes)`` (linear RGB) at its
    point on the rest surface, ``attributes`` (name -> per-vertex values) interpolated there; seams are padded."""
    mesh.calc_loop_triangles()
    co, normals = mesh_arrays(mesh)
    uv = np.empty(len(mesh.loops) * 2)
    mesh.uv_layers.active.data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2) * size - 0.5
    tris = np.empty(len(mesh.loop_triangles) * 3, dtype=np.int64)
    mesh.loop_triangles.foreach_get("loops", tris)
    tris = tris.reshape(-1, 3)
    loop_vertex = np.empty(len(mesh.loops), dtype=np.int64)
    mesh.loops.foreach_get("vertex_index", loop_vertex)
    texel, owner, weight = [], [], []
    for t, loops in enumerate(tris):
        p = uv[loops]
        lo, hi = np.floor(p.min(axis=0)).astype(int), np.ceil(p.max(axis=0)).astype(int)
        lo, hi = np.maximum(lo, 0), np.minimum(hi, size - 1)
        xs, ys = np.meshgrid(np.arange(lo[0], hi[0] + 1), np.arange(lo[1], hi[1] + 1))
        q = np.stack([xs.ravel(), ys.ravel()], axis=1).astype(float)
        e1, e2 = p[1] - p[0], p[2] - p[0]
        det = e1[0] * e2[1] - e1[1] * e2[0]
        if abs(det) < 1e-12:
            continue
        rel = q - p[0]
        b1 = (rel[:, 0] * e2[1] - rel[:, 1] * e2[0]) / det
        b2 = (e1[0] * rel[:, 1] - e1[1] * rel[:, 0]) / det
        b0 = 1 - b1 - b2
        inside = (b0 >= -0.02) & (b1 >= -0.02) & (b2 >= -0.02)
        if not inside.any():
            continue
        texel.append((q[inside, 1] * size + q[inside, 0]).astype(np.int64))
        owner.append(np.full(inside.sum(), t))
        weight.append(np.stack([b0[inside], b1[inside], b2[inside]], axis=1).clip(0, 1))
    texel, owner, weight = np.concatenate(texel), np.concatenate(owner), np.concatenate(weight)
    weight /= weight.sum(axis=1, keepdims=True)
    corners = loop_vertex[tris[owner]]
    mix = lambda values: np.einsum("ij,ij...->i...", weight, values[corners])
    rgb = np.clip(colour(mix(co), unit(mix(normals)), {k: mix(v) for k, v in attributes.items()}), 0.0, 1.0)
    image = np.zeros((size * size, 3))
    filled = np.zeros(size * size, dtype=bool)
    image[texel], filled[texel] = rgb, True
    image, filled = image.reshape(size, size, 3), filled.reshape(size, size)
    for _ in range(8):  # pad each island so filtering and mipmaps never reach the empty texture
        total, count = np.zeros_like(image), np.zeros((size, size))
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            shifted = np.roll(np.roll(filled, dy, 0), dx, 1)
            total += np.roll(np.roll(image, dy, 0), dx, 1) * shifted[..., None]
            count += shifted
        grow = ~filled & (count > 0)
        image[grow] = total[grow] / count[grow][:, None]
        filled |= grow
    srgb = np.where(image <= 0.0031308, 12.92 * image, 1.055 * np.power(image, 1 / 2.4) - 0.055)
    pixels = np.concatenate([np.round(srgb * 255) / 255, np.ones((size, size, 1))], axis=2)
    texture = bpy.data.images.new(name, size, size, alpha=False)
    texture.pixels.foreach_set(pixels.astype(np.float32).ravel())
    texture.pack()
    return texture


def on_surface(tree, origin, direction):
    """Where a ray from ``origin`` along ``direction`` first meets the sculpted surface, and its normal there."""
    hit, normal, _, _ = tree.ray_cast(Vector(origin), Vector(direction).normalized(), 5.0)
    if hit is None:
        raise ValueError(f"no surface from {origin} along {direction}")
    return hit, normal


def add_surface(r, mesh, material, influences, weights):
    """Add ``mesh`` to the rig's bmesh with its smooth ``weights`` and its painted UVs (kept in the "Paint" layer until
    ``finish_painted`` makes them the shipped UVs)."""
    bm, deform = r.bm, r.deform
    layer = bm.loops.layers.uv.get("Paint") or bm.loops.layers.uv.new("Paint")
    groups = [r.groups.index(bone) for bone, *_ in influences]
    verts = []
    for i, v in enumerate(mesh.vertices):
        made = bm.verts.new(v.co)
        for g, w in zip(groups, weights[i]):
            if w > 0:
                made[deform][g] = float(w)
        verts.append(made)
    uv = mesh.uv_layers.active.data
    for poly in mesh.polygons:
        face = bm.faces.new([verts[k] for k in poly.vertices])
        face.material_index = r.index[material]
        for loop, index in zip(face.loops, poly.loop_indices):
            loop[layer].uv = uv[index].uv


def finish_painted(r, collection, texture, material="coat"):
    armature, obj = r.finish(collection)
    mesh = obj.data
    painted = r.index[material]
    source, target = mesh.uv_layers["Paint"].data, mesh.uv_layers["UVMap"].data
    for poly in mesh.polygons:
        if poly.material_index == painted:
            for i in poly.loop_indices:
                target[i].uv = source[i].uv
    mesh.uv_layers.remove(mesh.uv_layers["Paint"])
    mesh.uv_layers.active = mesh.uv_layers["UVMap"]
    mesh.uv_layers["UVMap"].active_render = True
    tree = r.materials[painted].node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    node = tree.nodes.new("ShaderNodeTexImage")
    node.image = texture
    tree.links.new(node.outputs["Color"], shader.inputs["Base Color"])
    return armature, obj


def shaped(r, bone, material, matrix, kind="cone", **kw):
    """A rigid part through ``matrix`` (scale included), on one bone: a cone (``radius1``, ``radius2``, ``segments``)
    from z -0.5 to 0.5, or a uv sphere."""
    if kind == "cone":
        made = bmesh.ops.create_cone(r.bm, cap_ends=True, cap_tris=False, segments=kw.get("segments", 6), radius1=kw["radius1"],
                                     radius2=kw["radius2"], depth=1.0, matrix=matrix)["verts"]
    else:
        made = bmesh.ops.create_uvsphere(r.bm, u_segments=kw.get("segments", 8), v_segments=kw.get("rings", 5), radius=1.0, matrix=matrix)["verts"]
    r._own(made, bone, material)


def horn(r, bone, material, points, segments=6):
    """A curved horn, tusk or claw through ``points`` ((x, y, z, radius), ...), one tapered tube per span."""
    for a, b in zip(points, points[1:]):
        r.tube(bone, material, a[:3], b[:3], a[3], b[3], segments)


def sculpted_body(r, collection, parts, influences, coat, colour, name, reach):
    """The furred surface of ``parts`` ((sculpt, triangles, seed, component weights or None), ...) on rig ``r``: each
    sculpt meshed, furred and reduced, all of them joined, skinned, unwrapped and painted together. Returns the surface's
    ray-cast tree for placing the rigid parts on it."""
    meshes = [reduce(fur(sculpt.mesh(collection), coat, seed), collection, triangles) for sculpt, triangles, seed, _ in parts]
    mesh, counts = join(meshes)
    co, _ = mesh_arrays(mesh)
    weights = skin_weights(co, influences)
    start = 0
    for (_, _, _, override), count in zip(parts, counts):
        if override is not None:
            weights[start:start + count] = override(co[start:start + count])
        start += count
    unwrap(mesh, collection)
    bones = [bone for bone, *_ in influences]
    groups = {bone: weights[:, [i for i, b in enumerate(bones) if b == bone]].sum(axis=1) for bone in set(bones)}
    attributes = {"occlusion": occlusion(mesh, reach), **groups}
    texture = paint(mesh, name, colour, attributes)
    add_surface(r, mesh, "coat", influences, weights)
    tree = BVHTree.FromPolygons([tuple(v) for v in co], [tuple(p.vertices) for p in mesh.polygons])
    bpy.data.meshes.remove(mesh)
    return tree, texture


BOAR_PALETTE = {"coat": (1.0, 1.0, 1.0), "bristle": (0.11, 0.09, 0.075), "snout": (0.4, 0.3, 0.28),
                "tusk": (0.92, 0.88, 0.78), "hoof": (0.09, 0.08, 0.07), "eye": (0.04, 0.03, 0.03)}
BOAR_LEGS = (("FL", 0.3, 1), ("FR", 0.3, -1), ("HL", -0.32, 1), ("HR", -0.32, -1))


def boar_coat(co, normals):
    """The boar's bristles: short and close on the legs and face, coarse and shaggy on the body, and a crest of long
    bristles standing up along the spine from the nape to the loins."""
    x, y, z = co.T
    crest = ramp(0.25, 0.7, normals[:, 2]) * ramp(0.07, 0.02, np.abs(y)) * ramp(-0.3, -0.1, x) * ramp(0.62, 0.48, x) * ramp(0.62, 0.7, z)
    legs = ramp(0.36, 0.24, z)
    head = ramp(0.42, 0.52, x)
    snout = ramp(0.74, 0.84, x)
    depth = 0.012 * (1 - legs) * (1 - 0.6 * head) * (1 - snout) + 0.005 * legs * (1 - snout) + 0.05 * crest
    back = np.tile([-1.0, 0.0, -0.35], (len(co), 1))
    flow = back * (1 - legs)[:, None] + np.array([0.0, 0.0, -1.0]) * legs[:, None]
    flow = flow * (1 - crest)[:, None] + np.array([-0.5, 0.0, 1.0]) * crest[:, None]
    frequency = 22 + 18 * crest
    stretch = 3.0 + 3.0 * crest
    return depth, flow, frequency, stretch, 2.0 * crest


def boar_colour(p, n, a):
    """Dark grey-brown bristles grizzled with pale tips, a near-black crest and legs, a paler grizzled cheek band and a
    grey-pink snout, all darkened in the creases."""
    x, y, z = p.T
    flow = unit(np.tile([-1.0, 0.0, -0.4], (len(p), 1)))
    legs = np.clip(sum(a[f"{part}{leg}"] for part in ("Leg", "Shin") for leg, *_ in BOAR_LEGS), 0, 1) * ramp(0.4, 0.25, z)
    head = a["Head"]
    base = np.array([0.068, 0.052, 0.04]) * (0.8 + 0.4 * fbm(p * 3.0, 401))[:, None]
    tips = ramp(0.55, 0.85, value_noise(along(p, flow, 170.0, 5.0), 402)) * (0.6 + 0.8 * fbm(p * 9.0, 404, 2))
    grizzle = np.array([0.2, 0.165, 0.125])
    c = base + (grizzle - base) * np.clip(0.5 * tips * (1 - 0.6 * legs), 0, 1)[:, None]
    crest = ramp(0.3, 0.7, n[:, 2]) * ramp(0.08, 0.03, np.abs(y)) * ramp(0.6, 0.72, z)
    c = c + (np.array([0.022, 0.018, 0.015]) - c) * (0.8 * crest)[:, None]
    cheek = head * ramp(0.5, 0.58, x) * ramp(0.8, 0.72, x) * ramp(0.04, 0.08, np.abs(y)) * ramp(0.58, 0.48, z)
    c = c + (np.array([0.2, 0.18, 0.15]) * (0.7 + 0.6 * tips)[:, None] - c) * (0.6 * cheek)[:, None]
    c = c + (np.array([0.028, 0.023, 0.019]) - c) * (0.85 * legs)[:, None]
    snout = head * ramp(0.8, 0.88, x)
    c = c + (np.array([0.13, 0.09, 0.08]) - c) * snout[:, None]
    belly = ramp(-0.2, -0.7, n[:, 2]) * (1 - legs)
    c = c * (1 - 0.25 * belly)[:, None]
    streak = fbm(along(p, flow, 60.0, 5.0), 403, 2)
    c = c * (0.75 + 0.5 * streak)[:, None]
    return c * (1 - 0.6 * a["occlusion"])[:, None]


def build_boar(collection):
    """A wild boar (#961): a deep, narrow, front-heavy body high at the withers under a crest of bristles and falling
    to small hams, a long wedge of a head with a flat snout disc and curved tusks, upright pointed ears, and short thin
    legs on small cloven hooves."""
    hip, knee = 0.42, 0.2
    bones = [("Body", (-0.45, 0, 0.55), (0.35, 0, 0.6), None), ("Head", (0.42, 0, 0.62), (0.82, 0, 0.36), "Body"),
             ("Tail", (-0.5, 0, 0.6), (-0.56, 0, 0.45), "Body")]
    for leg, x, s in BOAR_LEGS:
        bones += [(f"Leg{leg}", (x, s * 0.12, hip), (x, s * 0.12, knee), "Body"), (f"Shin{leg}", (x, s * 0.12, knee), (x, s * 0.12, 0.0), f"Leg{leg}")]
    r = Rig("Boar", BOAR_PALETTE, bones)
    s = Sculpt("BoarSculpt", 0.011)
    s.ellipsoid((-0.06, 0, 0.55), (0.4, 0.14, 0.19))  # barrel, narrow
    s.ellipsoid((0.17, 0, 0.58), (0.27, 0.16, 0.27))  # deep forequarters
    s.ellipsoid((0.12, 0, 0.76), (0.28, 0.085, 0.11), rotation=(0, 0.15, 0))  # high withers
    s.ellipsoid((-0.36, 0, 0.53), (0.16, 0.13, 0.16))  # hams, lower: the back slopes to the tail
    s.ellipsoid((0.02, 0, 0.42), (0.3, 0.115, 0.11))  # belly
    s.ellipsoid((0.42, 0, 0.58), (0.15, 0.14, 0.2))  # thick neck and deep jowls
    s.limb([(0.5, 0, 0.6, 0.135), (0.64, 0, 0.5, 0.095), (0.78, 0, 0.41, 0.064), (0.88, 0, 0.358, 0.05)])  # the head's wedge
    s.ellipsoid((0.55, 0, 0.65), (0.1, 0.08, 0.06), rotation=(0, 0.5, 0))  # brow
    for side in (1, -1):
        s.ellipsoid((0.53, side * 0.065, 0.48), (0.12, 0.065, 0.09))  # jowls
    for leg, x, side in BOAR_LEGS:
        y = side * 0.12
        if leg[0] == "F":
            s.ellipsoid((x - 0.02, y * 0.85, 0.46), (0.09, 0.06, 0.13))  # shoulder and forearm
            s.limb([(x, y, 0.42, 0.06), (x, y, 0.22, 0.04), (x + 0.008, y, 0.09, 0.03), (x + 0.012, y, 0.055, 0.028)])
        else:
            s.ellipsoid((x - 0.01, y * 0.85, 0.48), (0.14, 0.07, 0.16))  # ham
            s.limb([(x, y, 0.42, 0.07), (x - 0.04, y, 0.22, 0.04), (x - 0.01, y, 0.09, 0.03), (x - 0.005, y, 0.055, 0.028)])
    s.limb([(-0.47, 0, 0.62, 0.035), (-0.51, 0, 0.6, 0.03)])  # tail root
    influences = [("Body", (-0.5, 0, 0.56), (0.3, 0, 0.6), 0.2, 0.25), ("Head", (0.44, 0, 0.6), (0.92, 0, 0.35), 0.17, 0.06),
                  ("Tail", (-0.5, 0, 0.61), (-0.56, 0, 0.45), 0.03, 0.02)]
    for leg, x, side in BOAR_LEGS:
        y = side * 0.12
        influences += [(f"Leg{leg}", (x, y, hip), (x, y, knee), 0.08, 0.045), (f"Shin{leg}", (x, y, knee), (x, y, 0.0), 0.042, 0.03)]
    tree, texture = sculpted_body(r, collection, [(s, 6200, 61, None)], influences, boar_coat, boar_colour, "boar-coat", 0.25)

    # The snout disc, nostrils and eyes, set on the sculpted head.
    tip, _ = on_surface(tree, (1.2, 0, 0.355), (-1, 0, 0))
    r.tube("Head", "snout", (tip.x - 0.03, 0, 0.355), (tip.x + 0.012, 0, 0.352), 0.05, 0.05, 12)
    for side in (1, -1):
        r.ellipsoid("Head", "hoof", (tip.x + 0.011, side * 0.018, 0.354), (0.004, 0.011, 0.014), segments=6, rings=4)  # nostril
        eye, normal = on_surface(tree, (0.6, side * 0.5, 0.57), (0, -side, 0))
        r.ellipsoid("Head", "eye", tuple(eye - normal * 0.006), (0.014, 0.011, 0.012), segments=8, rings=5)
        # Lower tusks curve up and back out of the lip; the upper ones flare above them.
        horn(r, "Head", "tusk", [(0.8, side * 0.045, 0.335, 0.012), (0.835, side * 0.07, 0.38, 0.01), (0.83, side * 0.085, 0.425, 0.007),
                                 (0.8, side * 0.09, 0.455, 0.003)], 6)
        horn(r, "Head", "tusk", [(0.79, side * 0.045, 0.37, 0.008), (0.805, side * 0.065, 0.4, 0.005), (0.8, side * 0.072, 0.418, 0.002)], 5)
        # Upright, pointed ears, cupped forward, standing from the top of the head behind the brow.
        top, _ = on_surface(tree, (0.5, side * 0.065, 1.2), (0, 0, -1))
        base = top - Vector((0, 0, 0.015))
        tilt = Euler((side * -0.3, -0.2, side * 0.35)).to_matrix().to_4x4()
        shaped(r, "Head", "bristle", Matrix.Translation(base + tilt.to_3x3() @ Vector((0, 0, 0.06))) @ tilt @ Matrix.Diagonal((1.0, 0.38, 0.12, 1.0)),
               radius1=0.05, radius2=0.004, segments=8)
    # The tail: a thin rope ending in a tuft.
    horn(r, "Tail", "bristle", [(-0.5, 0, 0.6, 0.016), (-0.53, 0, 0.53, 0.011), (-0.55, 0, 0.47, 0.008)], 6)
    r.ellipsoid("Tail", "bristle", (-0.556, 0, 0.445), (0.016, 0.014, 0.035), segments=6, rings=4)
    # Small cloven hooves with dew claws behind.
    for leg, x, side in BOAR_LEGS:
        y = side * 0.12
        for toe in (1, -1):
            r.ellipsoid(f"Shin{leg}", "hoof", (x + 0.016, y + toe * 0.0135, 0.024), (0.03, 0.0135, 0.026), rotation=(0, 0.35, 0), segments=7, rings=4)
            r.ellipsoid(f"Shin{leg}", "hoof", (x - 0.026, y + toe * 0.02, 0.05), (0.01, 0.007, 0.012), segments=5, rings=3)
    return finish_painted(r, collection, texture)


# ---------------------------------------------------------------- authored hostile creatures (#722)

BEAR_PALETTE = {"coat": (1.0, 1.0, 1.0), "nose": (0.06, 0.05, 0.05), "claw": (0.3, 0.26, 0.22), "tooth": (0.88, 0.84, 0.74),
                "mouth": (0.42, 0.14, 0.14), "eye": (0.03, 0.02, 0.02)}
BEAR_LEGS = (("FL", 0.36, 1), ("FR", 0.36, -1), ("HL", -0.48, 1), ("HR", -0.48, -1))


def bear_coat(co, normals):
    """The bear's fur: long and shaggy over the shoulder hump, the nape and the flanks, hanging in a fringe along the
    belly and the backs of the forelegs, shorter on the legs and face, close on the muzzle and paws."""
    x, y, z = co.T
    nz = normals[:, 2]
    legs = ramp(0.62, 0.38, z) * (1 - ramp(-0.15, -0.6, nz) * ramp(0.4, 0.55, z))
    head = ramp(0.55, 0.68, x)
    muzzle = ramp(0.86, 0.96, x)
    hump = ramp(-0.05, 0.12, x) * ramp(0.62, 0.42, x) * ramp(0.0, 0.5, nz)
    belly = ramp(-0.2, -0.75, nz) * ramp(0.38, 0.5, z)
    paws = ramp(0.16, 0.06, z)
    depth = (0.022 * (1 - legs) + 0.012 * legs) * (1 - 0.6 * head) * (1 - muzzle) * (1 - paws)
    depth = depth + 0.012 * hump + 0.03 * belly * (1 - head) + 0.02 * legs * ramp(-0.2, -0.7, normals[:, 0]) * (1 - paws)
    flow = np.tile([-1.0, 0.0, -0.55], (len(co), 1)) * (1 - legs)[:, None] + np.array([-0.15, 0.0, -1.0]) * legs[:, None]
    flow = flow + np.array([0.0, 0.0, -1.2]) * belly[:, None]
    frequency = 11 + 8 * head
    stretch = 4.0 + 1.5 * belly
    return depth, flow, frequency, stretch, 0.6 * belly


def bear_colour(p, n, a):
    """A brown bear's coat: warm brown, the legs, paws and belly darker, grizzled pale tips over the hump, nape and
    shoulders, a paler muzzle with a darker bridge and dark ear rims, streaked along the hair and darkened in the creases."""
    x, y, z = p.T
    flow = unit(np.tile([-1.0, 0.0, -0.5], (len(p), 1)))
    legs = np.clip(sum(a[f"{part}{leg}"] for part in ("Leg", "Shin") for leg, *_ in BEAR_LEGS), 0, 1)
    head = np.clip(a["Head"] + a["Jaw"], 0, 1)
    base = np.array([0.105, 0.056, 0.028]) * (0.82 + 0.36 * fbm(p * 2.0, 501))[:, None]
    dark = np.array([0.036, 0.022, 0.014])
    c = base + (dark - base) * np.clip(legs * ramp(0.7, 0.35, z) + 0.6 * ramp(-0.3, -0.8, n[:, 2]) * (1 - head), 0, 1)[:, None]
    tips = ramp(0.55, 0.85, value_noise(along(p, flow, 120.0, 5.0), 502)) * (0.5 + fbm(p * 6.0, 503, 2))
    grizzle = ramp(0.0, 0.6, n[:, 2]) * ramp(-0.35, 0.05, x) * ramp(0.75, 0.45, x) * (1 - legs)
    c = c + (np.array([0.3, 0.2, 0.11]) - c) * np.clip(0.5 * grizzle * tips + 0.1 * tips * (1 - legs), 0, 1)[:, None]
    face = head * ramp(0.62, 0.72, x)
    c = c + (np.array([0.15, 0.09, 0.05]) - c) * (0.45 * face)[:, None]
    muzzle = head * ramp(0.9, 0.98, x) * ramp(0.07, 0.03, np.abs(y) - 0.02 * (z - 0.8)) ** 0.5
    c = c + (np.array([0.27, 0.18, 0.11]) - c) * (0.7 * muzzle)[:, None]
    bridge = head * ramp(0.88, 0.95, x) * ramp(0.035, 0.0, np.abs(y)) * ramp(0.0, 0.5, n[:, 2])
    c = c + (np.array([0.07, 0.042, 0.026]) - c) * (0.6 * bridge)[:, None]
    ears = head * ramp(0.98, 1.05, z) * ramp(0.76, 0.7, x)
    c = c + (dark - c) * (0.5 * ears)[:, None]
    streak = fbm(along(p, flow, 45.0, 5.0), 504, 2)
    c = c * (0.72 + 0.56 * streak)[:, None]
    return c * (1 - 0.65 * a["occlusion"])[:, None]


def build_bear(collection):
    """A brown bear (#961): a heavy barrel body under a high shoulder hump, the rump lower, a broad dished face with a
    tapering muzzle and small round ears, thick pillar legs on big paws with long front claws, and a shaggy coat."""
    hip, knee = 0.78, 0.42
    bones = [("Body", (-0.62, 0, 0.85), (0.42, 0, 0.95), None), ("Head", (0.5, 0, 0.95), (1.0, 0, 0.82), "Body"),
             ("Jaw", (0.8, 0, 0.78), (1.04, 0, 0.72), "Head"), ("Tail", (-0.78, 0, 0.86), (-0.86, 0, 0.78), "Body")]
    for leg, x, s in BEAR_LEGS:
        bones += [(f"Leg{leg}", (x, s * 0.2, hip), (x, s * 0.2, knee), "Body"), (f"Shin{leg}", (x, s * 0.2, knee), (x, s * 0.2, 0.0), f"Leg{leg}")]
    r = Rig("Bear", BEAR_PALETTE, bones)
    s = Sculpt("BearSculpt", 0.017)
    s.ellipsoid((-0.12, 0, 0.82), (0.56, 0.3, 0.28))  # barrel
    s.ellipsoid((0.26, 0, 0.86), (0.33, 0.3, 0.33))  # chest and shoulders
    s.ellipsoid((0.18, 0, 1.08), (0.28, 0.18, 0.15), rotation=(0, 0.12, 0))  # the shoulder hump
    s.ellipsoid((-0.54, 0, 0.82), (0.27, 0.27, 0.27))  # rump, lower than the hump
    s.ellipsoid((-0.08, 0, 0.62), (0.42, 0.23, 0.12))  # belly
    s.limb([(0.4, 0, 0.94, 0.24), (0.62, 0, 0.9, 0.2)])  # neck
    s.ellipsoid((0.75, 0, 0.9), (0.19, 0.2, 0.17))  # broad skull
    s.ellipsoid((0.8, 0, 0.99), (0.11, 0.13, 0.065), rotation=(0, 0.35, 0))  # forehead, rising steeply from the muzzle
    for side in (1, -1):
        s.ellipsoid((0.77, side * 0.12, 0.85), (0.12, 0.09, 0.1))  # cheeks
        s.ellipsoid((0.67, side * 0.165, 1.07), (0.04, 0.065, 0.065), rotation=(side * 0.4, 0, 0))  # small round ears
    s.limb([(0.86, 0, 0.88, 0.115), (0.97, 0, 0.86, 0.095), (1.07, 0, 0.845, 0.075)])  # blunt upper muzzle
    for leg, x, side in BEAR_LEGS:
        y = side * 0.2
        if leg[0] == "F":
            s.ellipsoid((x - 0.02, y * 0.92, 0.72), (0.17, 0.11, 0.2))  # upper arm
            s.limb([(x + 0.02, y, 0.72, 0.15), (x - 0.03, y, 0.44, 0.13), (x, y, 0.17, 0.11), (x + 0.04, y, 0.08, 0.1)])
            s.ellipsoid((x + 0.07, y, 0.055), (0.13, 0.1, 0.055))  # forepaw
        else:
            s.ellipsoid((x - 0.02, y * 0.88, 0.72), (0.22, 0.12, 0.26))  # haunch
            s.limb([(x + 0.01, y, 0.7, 0.16), (x + 0.05, y, 0.42, 0.125), (x - 0.04, y, 0.16, 0.1), (x - 0.02, y, 0.07, 0.09)])
            s.ellipsoid((x + 0.06, y, 0.05), (0.15, 0.085, 0.05))  # long hind foot
    s.ellipsoid((-0.84, 0, 0.92), (0.06, 0.06, 0.06))  # stub tail
    jaw = Sculpt("BearJawSculpt", 0.012)
    jaw.limb([(0.8, 0, 0.78, 0.075), (0.92, 0, 0.765, 0.065), (1.03, 0, 0.765, 0.05)])
    jaw.ellipsoid((0.8, 0, 0.775), (0.1, 0.09, 0.055))  # chin and jowls
    influences = [("Body", (-0.72, 0, 0.86), (0.32, 0, 0.93), 0.32, 0.36), ("Head", (0.5, 0, 0.93), (1.1, 0, 0.84), 0.25, 0.11),
                  ("Jaw", (0.8, 0, 0.78), (1.04, 0, 0.76), 0.07, 0.05), ("Tail", (-0.8, 0, 0.9), (-0.9, 0, 0.9), 0.06, 0.05)]
    for leg, x, side in BEAR_LEGS:
        y = side * 0.2
        influences += [(f"Leg{leg}", (x, y, hip), (x, y, knee), 0.17, 0.13), (f"Shin{leg}", (x, y, knee), (x + 0.06, y, 0.03), 0.12, 0.1)]
    names = [bone for bone, *_ in influences]

    def jaw_weights(co):
        # The lower jaw follows its bone but at the hinge, where it blends into the head so the cheek stretches open.
        weights = np.zeros((len(co), len(influences)))
        hinge = ramp(0.76, 0.86, co[:, 0])
        weights[:, names.index("Jaw")] = hinge
        weights[:, names.index("Head")] = 1 - hinge
        return weights

    tree, texture = sculpted_body(r, collection, [(s, 9000, 71, None), (jaw, 700, 72, jaw_weights)], influences, bear_coat, bear_colour,
                                  "bear-coat", 0.4)

    tip, _ = on_surface(tree, (1.4, 0, 0.85), (-1, 0, 0))
    r.ellipsoid("Head", "nose", (tip.x - 0.012, 0, 0.865), (0.038, 0.058, 0.038), segments=10, rings=6)
    r.ellipsoid("Head", "mouth", (0.93, 0, 0.785), (0.11, 0.055, 0.022), segments=8, rings=4)  # the mouth's roof, seen when it roars
    r.ellipsoid("Jaw", "mouth", (0.92, 0, 0.785), (0.1, 0.045, 0.02), segments=8, rings=4)  # the tongue
    for side in (1, -1):
        eye, normal = on_surface(tree, (0.86, side * 0.6, 0.94), (0, -side, -0.1))
        r.ellipsoid("Head", "eye", tuple(eye - normal * 0.008), (0.016, 0.013, 0.016), segments=8, rings=5)
        # Canines, hidden behind the lips until the jaw drops.
        r.tube("Head", "tooth", (tip.x - 0.07, side * 0.04, 0.81), (tip.x - 0.07, side * 0.04, 0.778), 0.012, 0.003, 5)
        r.tube("Jaw", "tooth", (tip.x - 0.09, side * 0.032, 0.77), (tip.x - 0.09, side * 0.032, 0.8), 0.011, 0.003, 5)
    for leg, x, side in BEAR_LEGS:
        y = side * 0.2
        claws = (0.07, 0.035, 0.0, -0.035, -0.07)
        for o in claws:
            spread = o * (1.0 if leg[0] == "F" else 0.85)
            front = (x + 0.07 + 0.13 - 0.25 * o * o) if leg[0] == "F" else (x + 0.06 + 0.15 - 0.25 * o * o)
            if leg[0] == "F":  # the long, pale-tipped digging claws of the forepaws
                horn(r, f"Shin{leg}", "claw", [(front - 0.02, y + spread, 0.05, 0.011), (front + 0.03, y + spread, 0.035, 0.008),
                                               (front + 0.06, y + spread * 1.1, 0.008, 0.003)], 4)
            else:
                horn(r, f"Shin{leg}", "claw", [(front - 0.02, y + spread, 0.04, 0.009), (front + 0.025, y + spread, 0.012, 0.003)], 4)
    return finish_painted(r, collection, texture)


SPIDER_PALETTE = {"body": (0.17, 0.13, 0.1), "dark": (0.07, 0.06, 0.05), "band": (0.42, 0.33, 0.22), "mark": (0.62, 0.5, 0.32),
                  "eye": (0.7, 0.1, 0.07), "fang": (0.1, 0.08, 0.07)}
# Per leg pair, front to back: degrees from forward, attachment x, horizontal reach to the foot, knee height. The first and
# last pairs are the longest and reach fore and aft, so the spider stays longer than it is wide.
SPIDER_LEGS = ((25, 0.13, 0.7, 0.42), (55, 0.07, 0.42, 0.36), (115, 0.01, 0.42, 0.36), (152, -0.05, 0.66, 0.4))
SPIDER_HEAD = Vector((-0.08, 0, 0.22))  # the Body bone's head, its pivot


def spider_rest():
    """Leg name (L1..L4, R1..R4) -> (unit direction, attachment, knee, foot) at rest."""
    legs = {}
    for i, (angle, x, reach, knee) in enumerate(SPIDER_LEGS, 1):
        a = math.radians(angle)
        for side, s in (("L", 1), ("R", -1)):
            d = Vector((math.cos(a), s * math.sin(a), 0))
            attach = Vector((x, s * 0.07, 0.2))
            legs[f"{side}{i}"] = (d, attach, attach + d * reach * 0.4 + Vector((0, 0, knee - 0.2)), Vector((x, s * 0.07, 0)) + d * reach)
    return legs


SPIDER_REST = spider_rest()


def build_spider(collection):
    bones = [("Body", tuple(SPIDER_HEAD), (0.18, 0, 0.22), None), ("Abdomen", (-0.08, 0, 0.24), (-0.46, 0, 0.3), "Body"),
             ("FangL", (0.17, 0.035, 0.17), (0.19, 0.035, 0.07), "Body"), ("FangR", (0.17, -0.035, 0.17), (0.19, -0.035, 0.07), "Body")]
    for leg, (_, attach, knee, foot) in SPIDER_REST.items():
        bones += [(f"Leg{leg}", tuple(attach), tuple(knee), "Body"), (f"Shin{leg}", tuple(knee), tuple(foot), f"Leg{leg}")]
    r = Rig("Spider", SPIDER_PALETTE, bones)
    r.ellipsoid("Body", "body", (0.05, 0, 0.2), (0.14, 0.11, 0.075), segments=10, rings=6)  # cephalothorax
    r.ellipsoid("Abdomen", "body", (-0.27, 0, 0.27), (0.2, 0.16, 0.15), rotation=(0, 0.15, 0), segments=12, rings=7)
    r.ellipsoid("Abdomen", "mark", (-0.22, 0, 0.41), (0.13, 0.035, 0.02), rotation=(0, 0.15, 0), segments=6, rings=3)
    for x, z in ((-0.15, 0.4), (-0.25, 0.415), (-0.35, 0.39)):
        for s in (1, -1):
            r.ellipsoid("Abdomen", "mark", (x, s * 0.07, z - 0.015), (0.035, 0.022, 0.018), rotation=(0, 0.15, s * 0.5), segments=5, rings=3)
    for s in (1, -1):
        r.ellipsoid("Body", "eye", (0.17, s * 0.032, 0.245), (0.02, 0.018, 0.018), segments=6, rings=3)
        r.ellipsoid("Body", "eye", (0.14, s * 0.06, 0.262), (0.012, 0.011, 0.011), segments=5, rings=3)
        r.ellipsoid("Body", "dark", (0.17, s * 0.035, 0.17), (0.035, 0.028, 0.04), segments=6, rings=3)  # chelicera
        r.tube("Body", "band", (0.16, s * 0.065, 0.17), (0.24, s * 0.085, 0.09), 0.014, 0.01, 5)  # pedipalp
        fang = "FangL" if s > 0 else "FangR"
        r.tube(fang, "fang", (0.175, s * 0.035, 0.15), (0.195, s * 0.03, 0.07), 0.022, 0.004, 5)
    for leg, (_, attach, knee, foot) in SPIDER_REST.items():
        r.tube(f"Leg{leg}", "body", tuple(attach), tuple(knee), 0.032, 0.025, 5)
        r.ellipsoid(f"Shin{leg}", "band", tuple(knee), (0.032, 0.032, 0.032), segments=6, rings=3)
        r.tube(f"Shin{leg}", "dark", tuple(knee), tuple(foot), 0.025, 0.009, 5)
        r.tube(f"Shin{leg}", "band", tuple(knee.lerp(foot, 0.45)), tuple(knee.lerp(foot, 0.55)), 0.024, 0.021, 5)
    return r.finish(collection)


LURKER_PALETTE = {"back": (0.25, 0.3, 0.17), "dark": (0.12, 0.15, 0.09), "belly": (0.78, 0.45, 0.16), "eye": (0.86, 0.74, 0.2),
                  "pupil": (0.02, 0.02, 0.02), "mouth": (0.62, 0.27, 0.26), "tooth": (0.9, 0.88, 0.8)}
# Per sprawled leg: shoulder or hip x, elbow or knee x, foot x, side.
LURKER_LEGS = (("FL", 0.18, 0.2, 0.24, 1), ("FR", 0.18, 0.2, 0.24, -1), ("HL", -0.17, -0.2, -0.24, 1), ("HR", -0.17, -0.2, -0.24, -1))


def build_lurker(collection):
    bones = [("Body", (-0.22, 0, 0.2), (0.22, 0, 0.2), None), ("Head", (0.28, 0, 0.21), (0.62, 0, 0.19), "Body"),
             ("Jaw", (0.34, 0, 0.16), (0.6, 0, 0.13), "Head"), ("Tail1", (-0.24, 0, 0.2), (-0.46, 0, 0.18), "Body"),
             ("Tail2", (-0.46, 0, 0.18), (-0.66, 0, 0.15), "Tail1"), ("Tail3", (-0.66, 0, 0.15), (-0.86, 0, 0.12), "Tail2")]
    for leg, x0, x1, x2, s in LURKER_LEGS:
        bones += [(f"Leg{leg}", (x0, s * 0.12, 0.17), (x1, s * 0.3, 0.15), "Body"), (f"Shin{leg}", (x1, s * 0.3, 0.15), (x2, s * 0.32, 0.0), f"Leg{leg}")]
    r = Rig("MarshLurker", LURKER_PALETTE, bones)
    r.ellipsoid("Body", "back", (0, 0, 0.185), (0.3, 0.15, 0.085), segments=12, rings=7)
    r.ellipsoid("Body", "belly", (0, 0, 0.14), (0.27, 0.13, 0.055), segments=10, rings=5)
    r.ellipsoid("Body", "back", (0.2, 0, 0.18), (0.13, 0.13, 0.075), segments=8, rings=5)
    r.ellipsoid("Body", "dark", (-0.05, 0, 0.265), (0.3, 0.02, 0.03), segments=8, rings=3)  # dorsal crest
    for x, y in ((0.1, 0.07), (-0.08, -0.08), (-0.15, 0.06), (0.02, -0.05)):
        r.ellipsoid("Body", "dark", (x, y, 0.255), (0.035, 0.025, 0.012), segments=5, rings=3)
    r.ellipsoid("Head", "back", (0.45, 0, 0.21), (0.18, 0.13, 0.055), segments=10, rings=5)
    r.ellipsoid("Head", "mouth", (0.47, 0, 0.17), (0.14, 0.1, 0.02), segments=8, rings=3)
    r.ellipsoid("Jaw", "back", (0.47, 0, 0.145), (0.15, 0.115, 0.032), segments=10, rings=4)
    r.ellipsoid("Jaw", "belly", (0.42, 0, 0.128), (0.11, 0.09, 0.018), segments=8, rings=3)  # pale throat
    for s in (1, -1):
        r.ellipsoid("Head", "eye", (0.4, s * 0.085, 0.255), (0.035, 0.03, 0.035), segments=6, rings=4)
        r.ellipsoid("Head", "pupil", (0.43, s * 0.095, 0.27), (0.012, 0.01, 0.016), segments=5, rings=3)
        for x in (0.52, 0.58):
            r.tube("Head", "tooth", (x, s * 0.07 * (1.6 - x * 1.4), 0.175), (x, s * 0.07 * (1.6 - x * 1.4), 0.15), 0.008, 0.002, 4)
            r.tube("Jaw", "tooth", (x - 0.02, s * 0.065 * (1.6 - x * 1.4), 0.15), (x - 0.02, s * 0.065 * (1.6 - x * 1.4), 0.172), 0.007, 0.002, 4)
    for bone, centre, radii in (("Tail1", (-0.35, 0, 0.19), (0.14, 0.075, 0.075)), ("Tail2", (-0.56, 0, 0.165), (0.12, 0.05, 0.065)),
                                ("Tail3", (-0.77, 0, 0.135), (0.12, 0.028, 0.05))):
        r.ellipsoid(bone, "back", centre, radii, segments=8, rings=5)
        r.ellipsoid(bone, "dark", (centre[0], 0, centre[2] + radii[2] * 0.85), (radii[0] * 0.9, 0.012, radii[2] * 0.45), segments=6, rings=3)  # fin
    for leg, x0, x1, x2, s in LURKER_LEGS:
        r.tube(f"Leg{leg}", "back", (x0, s * 0.1, 0.17), (x1, s * 0.3, 0.15), 0.04, 0.03, 6)
        r.tube(f"Shin{leg}", "back", (x1, s * 0.3, 0.15), (x2, s * 0.32, 0.012), 0.03, 0.024, 6)
        r.ellipsoid(f"Shin{leg}", "dark", (x2 + 0.03, s * 0.33, 0.012), (0.055, 0.045, 0.012), segments=6, rings=3)
    return r.finish(collection)


# ---------------------------------------------------------------- authored birds

BIRD_SPECS = {
    # body: centre z, radii, pitch (rad; positive lifts the breast). Distances in metres before the height normalisation.
    "crow": {
        "palette": {"body": (0.09, 0.09, 0.11), "back": (0.06, 0.06, 0.08), "head": (0.09, 0.09, 0.11), "beak": (0.12, 0.12, 0.13), "leg": (0.1, 0.1, 0.11), "eye": (0.02, 0.02, 0.02)},
        "body": (0.15, (0.12, 0.065, 0.07), -0.35), "hip": 0.12, "neck": ((0.08, 0.19), (0.11, 0.24), 0.04), "head": ((0.12, 0.25), 0.045),
        "beak": (0.065, 0.017, 0.15), "tail": ((-0.1, 0.13), (-0.24, 0.1), 0.045), "wing": (0.06, 0.05, 0.19, 0.28, 0.08), "feet": 0.03,
    },
    "songbird": {
        "palette": {"body": (0.5, 0.4, 0.3), "back": (0.4, 0.3, 0.2), "head": (0.42, 0.31, 0.21), "beak": (0.2, 0.17, 0.13), "leg": (0.35, 0.28, 0.22), "eye": (0.02, 0.02, 0.02), "chest": (0.88, 0.45, 0.2)},
        "body": (0.075, (0.055, 0.04, 0.045), -0.25), "hip": 0.06, "neck": ((0.035, 0.095), (0.045, 0.115), 0.028), "head": ((0.05, 0.12), 0.03),
        "beak": (0.022, 0.007, 0.1), "tail": ((-0.04, 0.07), (-0.11, 0.07), 0.025), "wing": (0.025, 0.033, 0.088, 0.11, 0.04), "feet": 0.012,
    },
    "duck": {
        "palette": {"body": (0.62, 0.6, 0.56), "back": (0.4, 0.33, 0.25), "head": (0.12, 0.33, 0.18), "beak": (0.85, 0.72, 0.2), "leg": (0.9, 0.5, 0.15), "eye": (0.02, 0.02, 0.02),
                    "chest": (0.4, 0.2, 0.12), "ring": (0.92, 0.92, 0.9)},
        "body": (0.15, (0.17, 0.09, 0.095), -0.05), "hip": 0.1, "neck": ((0.11, 0.2), (0.14, 0.29), 0.04), "head": ((0.15, 0.3), 0.05),
        "beak": (0.06, 0.02, 0.15), "tail": ((-0.14, 0.17), (-0.21, 0.19), 0.05), "wing": (0.06, 0.07, 0.2, 0.27, 0.085), "feet": 0.04,
    },
    "heron": {
        "palette": {"body": (0.66, 0.67, 0.69), "back": (0.46, 0.48, 0.51), "head": (0.9, 0.9, 0.88), "beak": (0.85, 0.7, 0.3), "leg": (0.55, 0.47, 0.32), "eye": (0.9, 0.8, 0.2),
                    "crest": (0.08, 0.08, 0.1)},
        "body": (0.6, (0.21, 0.08, 0.095), -0.3), "hip": 0.57, "neck": ((0.13, 0.64), (0.18, 0.86), 0.03), "head": ((0.2, 0.88), 0.034),
        "beak": (0.15, 0.014, 0.08), "tail": ((-0.17, 0.56), (-0.29, 0.51), 0.05), "wing": (0.1, 0.05, 0.665, 0.42, 0.12), "feet": 0.07,
    },
}


def build_bird(animal, collection):
    spec = BIRD_SPECS[animal]
    bz, (rx, ry, rz), pitch = spec["body"]
    (n0x, n0z), (n1x, n1z), nr = spec["neck"]
    (hx, hz), hr = spec["head"]
    bl, br, droop = spec["beak"]
    (t0x, t0z), (t1x, t1z), tw = spec["tail"]
    wx, wy, wz, wl, wc = spec["wing"]
    hip, feet = spec["hip"], spec["feet"]
    legy = ry * 0.45
    bones = [("Body", (-rx, 0, bz), (rx, 0, bz), None), ("Neck", (n0x, 0, n0z), (n1x, 0, n1z), "Body"),
             ("Head", (n1x, 0, n1z), (hx + hr, 0, hz), "Neck"), ("Tail", (t0x, 0, t0z), (t1x, 0, t1z), "Body"),
             ("WingL", (wx, wy, wz), (wx - wl, wy, wz), "Body"), ("WingR", (wx, -wy, wz), (wx - wl, -wy, wz), "Body"),
             ("LegL", (0.0, legy, hip), (0.0, legy, 0.0), "Body"), ("LegR", (0.0, -legy, hip), (0.0, -legy, 0.0), "Body")]
    r = Rig(animal.capitalize(), spec["palette"], bones)
    p = spec["palette"]
    r.ellipsoid("Body", "body", (0, 0, bz), (rx, ry, rz), rotation=(0, pitch, 0), segments=10, rings=6)
    if "chest" in p:
        r.ellipsoid("Body", "chest", (rx * 0.55, 0, bz + rz * 0.15), (rx * 0.45, ry * 0.85, rz * 0.8), segments=8, rings=5)
    r.tube("Neck", "body" if animal == "heron" else "head", (n0x, 0, n0z), (n1x, 0, n1z), nr * 1.15, nr, 6)
    if "ring" in p:
        r.tube("Neck", "ring", (n0x + (n1x - n0x) * 0.3, 0, n0z + (n1z - n0z) * 0.3), (n0x + (n1x - n0x) * 0.42, 0, n0z + (n1z - n0z) * 0.42), nr * 1.12, nr * 1.08, 6)
    r.ellipsoid("Head", "head", (hx, 0, hz), (hr * 1.15, hr * 0.85, hr), segments=8, rings=5)
    if "crest" in p:
        r.tube("Head", "crest", (hx - hr * 0.2, 0, hz + hr * 0.6), (hx - hr * 3.2, 0, hz + hr * 0.1), 0.008, 0.002, 4)
    tip = Vector((hx + hr + bl * math.cos(droop), 0, hz - hr * 0.15 - bl * math.sin(droop)))
    if animal == "duck":
        r.ellipsoid("Head", "beak", ((hx + hr * 0.8 + tip.x) / 2, 0, hz - hr * 0.3), (bl / 2 + hr * 0.1, br * 1.4, br * 0.55), rotation=(0, droop, 0), segments=6, rings=3)
    else:
        r.tube("Head", "beak", (hx + hr * 0.8, 0, hz - hr * 0.15), tuple(tip), br, br * 0.15, 5)
    for s in (1, -1):
        r.ellipsoid("Head", "eye", (hx + hr * 0.55, s * hr * 0.6, hz + hr * 0.2), (hr * 0.17, hr * 0.12, hr * 0.17), segments=5, rings=3)
    # A flat fan from the rump to the tip (an ellipsoid's +X end dips by sin of a positive Y turn, hence the minus).
    r.ellipsoid("Tail", "back", ((t0x + t1x) / 2, 0, (t0z + t1z) / 2), (abs(t1x - t0x) / 2 + 0.01, tw, tw * 0.3),
                rotation=(0, -math.atan2(t0z - t1z, t0x - t1x), 0), segments=6, rings=3)
    for s, wing in ((1, "WingL"), (-1, "WingR")):
        # Folded wings lie along the back at the body's pitch, rolled down over the flank; Fly unrolls them flat and
        # sweeps them out. ``along`` places a point that far behind the shoulder on the pitched line.
        along = lambda d: wz + d * math.sin(pitch)
        r.ellipsoid(wing, "back", (wx - wl * 0.42, s * wy, along(wl * 0.42)), (wl * 0.48, wc / 2, wc * 0.12), rotation=(-s * 0.6, pitch, 0), segments=8, rings=4)
        r.ellipsoid(wing, "back", (wx - wl * 0.82, s * wy * 0.9, along(wl * 0.82) - wc * 0.05), (wl * 0.25, wc * 0.3, wc * 0.08), rotation=(-s * 0.6, pitch, 0), segments=6, rings=3)
    for s, leg in ((1, "LegL"), (-1, "LegR")):
        y = s * legy
        r.tube(leg, "leg", (0.0, y, hip), (0.0, y, 0.005), max(feet * 0.14, 0.004), max(feet * 0.1, 0.003), 5)
        if animal == "duck":
            r.ellipsoid(leg, "leg", (feet * 0.6, y, 0.006), (feet * 0.7, feet * 0.55, 0.006), segments=6, rings=3)
        else:
            for a in (-0.45, 0.0, 0.45):
                r.tube(leg, "leg", (0.0, y, 0.006), (feet * math.cos(a), y + feet * math.sin(a), 0.004), max(feet * 0.1, 0.003), max(feet * 0.06, 0.002), 4)
            r.tube(leg, "leg", (0.0, y, 0.006), (-feet * 0.6, y, 0.004), max(feet * 0.1, 0.003), max(feet * 0.06, 0.002), 4)
    return r.finish(collection)


# ---------------------------------------------------------------- authored clips

X, Y, Z = (1, 0, 0), (0, 1, 0), (0, 0, 1)


def rabbit_pose(clip, u):
    if clip == "Idle":
        twitch = 1.0 if (u % 0.25) < 0.06 else 0.0
        return {"Body": [("loc", (0, 0, 0.002 * wave(u, 2)))], "Head": [(Z, 18 * wave(u, 1, 0.1)), (Y, 4 * twitch)],
                "EarL": [(X, 8 * wave(u, 3)), (Y, -6 * twitch)], "EarR": [(X, -8 * wave(u, 3, 0.2)), (Y, -6 * twitch)]}
    if clip == "Walk":
        # One hop: push off with the hind feet, land on the fore paws.
        lift = max(0.0, wave(u, 1)) ** 1.5
        return {"Body": [("loc", (0, 0, 0.05 * lift)), (Y, -10 * wave(u, 1, 0.1))], "Head": [(Y, 8 * wave(u, 1, 0.15))],
                "HindL": [(Y, 45 * lift)], "HindR": [(Y, 45 * lift)], "ForeL": [(Y, -35 * lift)], "ForeR": [(Y, -35 * lift)],
                "EarL": [(Y, -12 * lift)], "EarR": [(Y, -12 * lift)]}
    chew = wave(u, 8)
    return {"Body": [(Y, 12)], "Head": [(Y, 35 + 3 * chew)], "ForeL": [(Y, -12)], "ForeR": [(Y, -12)],
            "EarL": [(Y, -10), (X, 6 * wave(u, 2))], "EarR": [(Y, -10), (X, -6 * wave(u, 2, 0.3))]}


def quad_gait(pose, u, legs, swing_deg, knee_deg, prefix=("Leg", "Shin")):
    for leg, phase in zip(legs, (0.0, 0.25, 0.5, 0.75)):
        pose[f"{prefix[0]}{leg}"] = [(Y, -swing_deg * wave(u, 1, phase))]
        pose[f"{prefix[1]}{leg}"] = [(Y, knee_deg * max(0.0, wave(u, 1, phase + 0.25)))]
    return pose


BOAR_PIVOT, BOAR_HIP, BOAR_THIGH, BOAR_SHIN = (-0.45, 0.55), 0.42, 0.22, 0.2  # the Body bone's head (x, z); the leg bones
# The boar's and bear's stance for ``plant_legs`` (#961): the legs, the Body's pivot (x, z), the hip height, the hips'
# half spread and the leg bones.
# ``paw``: how far the foot reaches behind and ahead of the leg's end, its heel and toes. ``bend``: which way each pair's
# middle joint folds, -1 forward and 1 back: the boar's wrist forward and hock back, the plantigrade bear's elbow back and
# knee forward.
BOAR_STANCE = {"legs": BOAR_LEGS, "pivot": BOAR_PIVOT, "hip": BOAR_HIP, "width": 0.12, "bones": (BOAR_THIGH, BOAR_SHIN), "paw": (0.03, 0.05),
               "bend": {"F": -1, "H": 1}}
BEAR_STANCE = {"legs": BEAR_LEGS, "pivot": (-0.62, 0.85), "hip": 0.78, "width": 0.2, "bones": (0.36, 0.42), "paw": (0.08, 0.22),
               "bend": {"F": 1, "H": 1}}


def body_hips(loc, pitch, pivot, hip, legs):
    """Where each hip (x, z) is once the Body moves by ``loc`` (x, z) and pitches ``pitch`` degrees about its head."""
    a = math.radians(pitch)
    px, pz = pivot
    hips = {}
    for leg, x, _ in legs:
        dx, dz = x - px, hip - pz
        hips[leg] = (px + loc[0] + dx * math.cos(a) + dz * math.sin(a), pz + loc[1] - dx * math.sin(a) + dz * math.cos(a))
    return hips


def two_bone_legs(pose, hips, pitch, feet, thigh_length, shin_length):
    """Two-bone legs from each hip to its foot (x, z on the ground plane's side view), the knee forward of the line,
    as ``Leg``/``Shin`` rotations about Y under the Body's ``pitch``. A foot out of reach ends a straight leg."""
    def towards(dx, dz):  # the angle about Y that turns a leg hanging straight down onto (dx, dz)
        return math.degrees(math.atan2(-dx, -dz))

    for leg, (fx, fz) in feet.items():
        hx, hz = hips[leg]
        d = min(max(math.hypot(fx - hx, fz - hz), 0.05), thigh_length + shin_length - 1e-4)
        bend = math.degrees(math.acos((thigh_length ** 2 + d ** 2 - shin_length ** 2) / (2 * thigh_length * d)))
        thigh = towards(fx - hx, fz - hz) - bend
        t = math.radians(thigh)
        kx, kz = hx - thigh_length * math.sin(t), hz - thigh_length * math.cos(t)
        pose[f"Leg{leg}"] = [(Y, thigh - pitch)]
        pose[f"Shin{leg}"] = [(Y, towards(fx - kx, fz - kz) - thigh)]
    return pose


def body_frame(items):
    """The Body's offset and rotation from its pose ``items``, composed as ``key_pose`` composes them."""
    loc, q = Vector(), Quaternion()
    for item in items:
        if item[0] == "loc":
            loc += Vector(item[1])
        else:
            q = Quaternion(Vector(item[0]), math.radians(item[1])) @ q
    return loc, q


def plant_legs(pose, spec, feet):
    """Solve each leg in ``feet`` (leg -> rig-space foot (x, y, z)) from its hip wherever the Body's offset and rotations
    in ``pose`` carry it (#961): a turn about X puts the leg's plane through the foot, then the two bones reach it in that
    plane, the foreleg's joint (the wrist) forward and the hind leg's (the hock) back. A foot out of reach ends a straight
    leg. Unlike ``two_bone_legs`` it follows a rolling or yawing body, so a flinch or a stagger keeps its feet planted."""
    loc, q = body_frame(pose.get("Body", ()))
    pivot, inverse = Vector((spec["pivot"][0], 0.0, spec["pivot"][1])), q.inverted()
    thigh, shin = spec["bones"]
    towards = lambda dx, dz: math.degrees(math.atan2(-dx, -dz))

    def solve(leg, hip, target):
        d = inverse @ (target - hip)
        down = math.hypot(d.y, d.z)
        reach = min(max(math.hypot(d.x, down), 0.05), thigh + shin - 1e-4)
        bend = math.degrees(math.acos((thigh ** 2 + reach ** 2 - shin ** 2) / (2 * thigh * reach)))
        upper = towards(d.x, -down) + spec["bend"][leg[0]] * bend
        t = math.radians(upper)
        lower = (d.x + thigh * math.sin(t), -down + thigh * math.cos(t))
        abduct = math.degrees(math.atan2(d.y, -d.z))
        # How far the hip-to-foot line leans in the rig (about Y): the paw at its end tips about as much.
        line = q @ (Quaternion(Vector(X), math.radians(abduct)) @ Vector((d.x, 0.0, -down)))
        return upper, towards(*lower) - upper, abduct, math.radians(towards(line.x, line.z))

    heel, toe = spec.get("paw", (0.0, 0.0))
    for leg, x, side in spec["legs"]:
        if leg not in feet:
            continue
        hip = pivot + loc + q @ (Vector((x, side * spec["width"], spec["hip"])) - pivot)
        upper, knee, abduct, slant = solve(leg, hip, Vector(feet[leg]))
        if toe:
            # The ankle rises by as much as the tipped paw's toes (or heel) would sink: a toe-off or a heel strike (#961).
            lift = max(toe * math.sin(slant), -heel * math.sin(slant), 0.0)
            upper, knee, abduct, _ = solve(leg, hip, Vector(feet[leg]) + Vector((0.0, 0.0, lift)))
        pose[f"Leg{leg}"] = [(Y, upper), (X, abduct)]
        pose[f"Shin{leg}"] = [(Y, knee)]
    return pose


def sink_to_reach(pose, spec, feet, slack=1.0):
    """Lower the Body (never raise it) just enough that every foot in ``feet`` stays within ``slack`` of its leg's full
    reach, so planted feet never float and a spread stance sinks the body between them (#961)."""
    loc, _ = body_frame(pose.get("Body", ()))
    full = slack * sum(spec["bones"])
    drop = 0.0
    for leg, x, side in spec["legs"]:
        if leg in feet:
            fx, fy, fz = feet[leg]
            lateral = (fx - x - loc.x) ** 2 + (fy - side * spec["width"] - loc.y) ** 2
            drop = min(drop, fz + math.sqrt(max(full ** 2 - lateral, 0.0)) - (spec["hip"] + loc.z))
    if drop < 0:
        pose.setdefault("Body", []).insert(0, ("loc", (0.0, 0.0, drop)))
    return pose


def blend_legs(pose, other, w, legs):
    """Mix ``other``'s leg rotations into ``pose``'s by ``w``, axis by axis, for ``legs``."""
    for leg in legs:
        for bone in (f"Leg{leg}", f"Shin{leg}"):
            a, b = dict(pose.get(bone, ())), dict(other.get(bone, ()))
            pose[bone] = [(axis, (1 - w) * a.get(axis, 0.0) + w * b.get(axis, 0.0)) for axis in (Y, X, Z) if axis in a or axis in b]
    return pose


def gait_feet(u, spec, stride, lift, duty, phases, cycles=1):
    """Feet of an in-place gait: each planted foot slides back under the passing body for ``duty`` of its cycle, then
    lifts by ``lift`` and swings forward ``stride``; ``phases`` (leg -> fraction) set the footfall order."""
    feet = {}
    for leg, x, side in spec["legs"]:
        t = (u * cycles + phases[leg]) % 1.0
        if t < duty:
            fx, fz = x + stride * (0.5 - t / duty), 0.0
        else:
            s = (t - duty) / (1 - duty)
            fx, fz = x + stride * (s * s * (3 - 2 * s) - 0.5), lift * math.sin(math.pi * s) * (1.15 - 0.3 * s)
        feet[leg] = (fx, side * spec["width"], fz)
    return feet


def boar_hips(loc, pitch):
    return body_hips(loc, pitch, BOAR_PIVOT, BOAR_HIP, BOAR_LEGS)


def boar_legs(pose, hips, pitch, feet):
    return two_bone_legs(pose, hips, pitch, feet, BOAR_THIGH, BOAR_SHIN)


def boar_pose(clip, u):
    if clip in REACTIONS:
        return quad_reaction("boar", clip, u)
    if clip == "Idle":
        return {"Body": [("loc", (0, 0, 0.004 * wave(u, 2)))], "Head": [(Z, 10 * wave(u, 1, 0.1)), (Y, 4 * wave(u, 2))],
                "Tail": [(X, 30 * wave(u, 4))]}
    if clip == "Walk":
        # A brisk four-beat walk (#961): each hoof planted until it lifts, the body sinking between spread feet and
        # swaying over the hoof that carries it.
        pose = {"Body": [(X, 2.5 * wave(u, 1)), (Z, 1.5 * wave(u, 1, 0.25))], "Head": [(Y, 4 * wave(u, 2, 0.25)), (Z, 3 * wave(u, 1))],
                "Tail": [(X, 20 * wave(u, 2))]}
        feet = gait_feet(u, BOAR_STANCE, 0.3, 0.07, 0.62, {"HL": 0.0, "FL": 0.25, "HR": 0.5, "FR": 0.75})
        return plant_legs(sink_to_reach(pose, BOAR_STANCE, feet, 0.97), BOAR_STANCE, feet)
    if clip == "Eat":
        # Rooting, snout ploughing the ground in short shoves (#961: the snout disc skims the soil rather than burying
        # itself and the tusks).
        shove = max(0.0, wave(u, 3)) ** 2
        pose = {"Body": [(Y, 6), ("loc", (0, 0, -0.02))], "Head": [(Y, 19 + 6 * shove), (Z, 6 * wave(u, 1.5))], "Tail": [(X, 25 * wave(u, 6))]}
        # The hooves stay planted, the forefeet braced a little ahead, while the forequarters lean into the soil (they
        # used to sink through the ground under the pitched body).
        feet = {leg: (x + (0.04 if leg[0] == "F" else 0.0), side * BOAR_STANCE["width"], 0.0) for leg, x, side in BOAR_LEGS}
        return plant_legs(sink_to_reach(pose, BOAR_STANCE, feet, 0.98), BOAR_STANCE, feet)
    return boar_combat(clip, u)


def boar_combat(clip, u):
    if clip == "Run":
        # A bounding gallop (#961): the hind pair drives, the fore pair catches, the back flexing and rocking over them,
        # every planted hoof still on the ground and the body airborne between the pairs.
        pose = {"Body": [("loc", (0, 0, 0.035 * max(0.0, wave(u, 1, 0.1)))), (Y, 6 * wave(u, 1))], "Head": [(Y, -6 * wave(u, 1, 0.25))],
                "Tail": [(Y, -40), (X, 15 * wave(u, 2))]}
        feet = gait_feet(u, BOAR_STANCE, 0.42, 0.11, 0.38, {"HL": 0.0, "HR": 0.08, "FL": 0.5, "FR": 0.58})
        return plant_legs(sink_to_reach(pose, BOAR_STANCE, feet, 0.97), BOAR_STANCE, feet)
    if clip == "Attack_A":
        # Tusk gore (#736): the head drops and the weight sinks back onto the haunches, then the boar drives off its
        # planted hind feet and rears, forelegs tucked under the chest, as the head rips upward (lands at 9/20); the
        # forefeet come down a stride ahead and step back under the shoulders. The legs are solved to their feet.
        k = lambda *keys: curve(u, (0, 0), *keys, (1, 0))
        loc = (k((0.3, -0.05), (0.45, 0.06), (0.6, 0.05)), k((0.3, -0.03), (0.45, -0.04), (0.6, -0.03)))
        # #961: the rip comes more from the rearing forequarters and less from the head, so the thick neck lifts with
        # the shoulders instead of stretching.
        pitch = k((0.3, 6), (0.45, -18), (0.6, -9))
        pose = {"Body": [("loc", (loc[0], 0, loc[1])), (Y, pitch)],
                "Head": [(Y, k((0.3, 24), (0.45, -22), (0.6, -16))), (X, k((0.45, 12), (0.6, 8)))],
                "Tail": [(Y, k((0.2, -50), (0.7, -50)))]}
        hips = boar_hips(loc, pitch)
        rear = curve(u, (0.28, 0), (0.4, 1), (0.6, 1), (0.72, 0))
        step = curve(u, (0.3, 0), (0.62, 0.1), (0.78, 0.1), (0.94, 0))
        lift = 0.05 * curve(u, (0.78, 0), (0.86, 1), (0.94, 0))
        feet = {}
        for leg, x, _ in BOAR_LEGS:
            if leg[0] == "H":
                feet[leg] = (x, 0.0)
            else:
                # Tucked: the forefoot drawn up and back under the rising shoulder, the knee forward.
                hx, hz = hips[leg]
                planted = (x + step, lift)
                feet[leg] = (planted[0] + (hx - 0.04 - planted[0]) * rear, planted[1] + (hz - 0.27 - planted[1]) * rear)
        return boar_legs(pose, hips, pitch, feet)
    if clip == "Attack_B":
        # Charge and toss: head down, a stamp of the forefoot, a short charge, then a full toss of the head (15/24).
        k = lambda *keys: curve(u, (0, 0), *keys, (1, 0))
        # #961: every hoof stays planted but in its steps (two stamps, two quick strides of the charge, the step back after
        # the toss), and the toss lifts the forequarters off the forefeet rather than stretching the neck.
        pose = {"Body": [("loc", (k((0.3, -0.06), (0.55, 0.16), (0.65, 0.2), (0.8, 0.12)), 0, k((0.55, 0.0), (0.65, 0.06), (0.75, 0.02)))),
                         (Y, k((0.55, 4), (0.65, -20), (0.8, -8)))],
                "Head": [(Y, k((0.25, 34), (0.55, 36), (0.65, -30), (0.8, -18))), (X, k((0.65, -14), (0.8, -6)))],
                "Tail": [(Y, k((0.2, -55), (0.85, -55)))]}
        moves = {"FR": ((0.05, 0.12, 0, 0.06), (0.17, 0.24, 0, 0.06), (0.33, 0.43, 0.11, 0.07), (0.5, 0.6, 0.22, 0.07), (0.82, 0.95, 0, 0.05)),
                 "FL": ((0.37, 0.47, 0.11, 0.07), (0.54, 0.64, 0.22, 0.07), (0.84, 0.97, 0, 0.05)),
                 "HR": ((0.4, 0.5, 0.11, 0.06), (0.56, 0.66, 0.2, 0.06), (0.86, 0.98, 0, 0.04)),
                 "HL": ((0.35, 0.45, 0.11, 0.06), (0.52, 0.62, 0.2, 0.06), (0.83, 0.96, 0, 0.04))}
        feet = {}
        for leg, x, side in BOAR_LEGS:
            at, lift = stepping(u, moves[leg])
            feet[leg] = (x + at, side * BOAR_STANCE["width"], lift)
        return plant_legs(sink_to_reach(pose, BOAR_STANCE, feet), BOAR_STANCE, feet)
    if clip == "Hit":
        jolt = curve(u, (0, 0), (0.25, 1), (1, 0))
        return {"Body": [("loc", (-0.05 * jolt, 0, 0.015 * jolt)), (X, 7 * jolt)], "Head": [(Y, -18 * jolt), (Z, 12 * jolt)], "Tail": [(Y, -30 * jolt)]}
    if clip == "Death":
        # Stagger, the forelegs buckle, a heavy roll onto the right side; ends lying still with the legs out.
        fall = curve(u, (0.25, 0), (0.6, 1))
        settle = curve(u, (0.6, 0), (0.68, 1), (0.76, 0))
        buckle = curve(u, (0.1, 0), (0.35, 1), (0.6, 0.3))
        # The body rolls about its spine, 0.55 m up: sink it by the lower of its hooves and its flank, so neither dips.
        roll = math.radians(90 * fall)
        lowest = min(0.55 - 0.12 * math.sin(roll) - 0.55 * math.cos(roll), 0.55 - math.hypot(0.18 * math.sin(roll), 0.27 * math.cos(roll)))
        pose = {"Body": [("loc", (0, 0, -lowest + 0.02 * settle)), (X, 90 * fall - 4 * settle)],
                "Head": [(Y, curve(u, (0, 0), (0.15, -25), (0.5, 10), (0.8, 25))), (Z, curve(u, (0.1, 0), (0.25, 15), (0.5, 0)))],
                "Tail": [(Y, curve(u, (0, 0), (0.6, -10), (1, 0)))]}
        for leg in ("FL", "FR"):
            pose[f"Leg{leg}"] = [(Y, 35 * buckle)]
            pose[f"Shin{leg}"] = [(Y, -40 * buckle + 20 * fall)]
        for leg in ("HL", "HR"):
            pose[f"Leg{leg}"] = [(Y, -15 * fall)]
            pose[f"Shin{leg}"] = [(Y, 15 * fall)]
        return pose
    # Alert: head up with a huff and a shake of the tusks, a stamp of the forefoot, bristles up.
    up = curve(u, (0, 0), (0.2, 1), (0.8, 1), (1, 0))
    shake = math.sin(2 * math.pi * 3 * u) * curve(u, (0.2, 0), (0.3, 1), (0.55, 1), (0.65, 0))
    stamp = curve(u, (0.55, 0), (0.65, 1), (0.75, 0))
    return {"Body": [("loc", (0, 0, 0.012 * up)), (Y, -3 * up)], "Head": [(Y, -18 * up), (Z, 16 * shake)],
            "LegFR": [(Y, -30 * stamp)], "ShinFR": [(Y, 45 * stamp)], "Tail": [(Y, -60 * up)]}


def bear_pose(clip, u):
    if clip in REACTIONS:
        return quad_reaction("bear", clip, u)
    t = u * CLIP_FRAMES["bear"][clip]
    if clip == "Idle":
        sniff = curve(u, (0.5, 0), (0.58, 1), (0.75, 1), (0.83, 0))
        return {"Body": [("loc", (0, 0, 0.006 * wave(u, 2)))], "Head": [(Z, 12 * wave(u, 1, 0.1) * (1 - sniff)), (Y, -14 * sniff + 3 * wave(u, 2))],
                "Jaw": [(Y, 3 * sniff * max(0.0, wave(u, 16)))]}
    if clip == "Walk":
        # A heavy, rolling four-beat walk (#961): big paws planted until they lift, the body sinking between spread legs and
        # rolling over the paw that carries it, the head swinging low against the shoulders.
        pose = {"Body": [(X, 4 * wave(u, 1)), (Z, 2 * wave(u, 1, 0.25))], "Head": [(Z, -6 * wave(u, 1)), (Y, 4 * wave(u, 2, 0.25))]}
        feet = gait_feet(u, BEAR_STANCE, 0.5, 0.13, 0.65, {"HL": 0.0, "FL": 0.25, "HR": 0.5, "FR": 0.75})
        return plant_legs(sink_to_reach(pose, BEAR_STANCE, feet, 0.97), BEAR_STANCE, feet)
    if clip == "Eat":
        # Forages: snout down, one forepaw raking the ground, the jaw working.
        rake = max(0.0, wave(u, 2))
        pose = {"Body": [(Y, 2), ("loc", (0, 0, -0.01))], "Head": [(Y, 33 + 5 * wave(u, 4)), (Z, 8 * wave(u, 1))],
                "Jaw": [(Y, 8 * max(0.0, wave(u, 4)))]}
        # #961: the paws stay planted under the leaning body; the right forepaw reaches ahead, hooks into the soil and drags
        # it back.
        feet = {leg: (x + (0.05 if leg[0] == "F" else 0.0), side * BEAR_STANCE["width"], 0.0) for leg, x, side in BEAR_LEGS}
        reach = curve(u % 0.5, (0.0, 0.0), (0.12, 1.0), (0.2, 1.0), (0.42, 0.0))
        lift = curve(u % 0.5, (0.0, 0.0), (0.06, 1.0), (0.12, 0.0), (0.42, 0.0), (0.46, 0.6), (0.5, 0.0))
        feet["FR"] = (BEAR_LEGS[1][1] + 0.05 + 0.22 * reach, -BEAR_STANCE["width"], 0.07 * lift)
        return plant_legs(sink_to_reach(pose, BEAR_STANCE, {leg: f for leg, f in feet.items() if leg != "FR"}, 0.98), BEAR_STANCE, feet)
    if clip == "Run":
        # A heavy bounding gallop (#961), the hump rolling over the forelegs: the hind paws drive, the forepaws catch the
        # weight, each planted paw still on the ground and the back flexing between the pairs.
        pose = {"Body": [("loc", (0, 0, 0.05 * max(0.0, wave(u, 1, 0.1)))), (Y, 8 * wave(u, 1))], "Head": [(Y, -8 * wave(u, 1, 0.25))]}
        feet = gait_feet(u, BEAR_STANCE, 0.75, 0.2, 0.4, {"HL": 0.0, "HR": 0.1, "FL": 0.5, "FR": 0.6})
        return plant_legs(sink_to_reach(pose, BEAR_STANCE, feet, 0.97), BEAR_STANCE, feet)
    if clip == "Attack_A":
        # Paw swipe: the weight rocks back and right while the right forepaw rises and cocks out, then the paw rakes across
        # and down as the body twists in (lands at 11/22), the jaw open in a roar.
        k = lambda *keys: curve(t, (0, 0), *keys, (22, 0))
        return {"Body": [("loc", (k((7, -0.06), (11, 0.12), (14, 0.1)), 0, k((7, 0.03), (11, -0.02)))), (Z, k((7, -10), (11, 12), (14, 9))), (Y, k((7, -9), (11, 0)))],
                # #961: the head turns a little away from the cocked paw, which is held further out, so the paw clears
                # the broad face on the wind-up before it rakes across.
                "Head": [(Z, k((7, 6), (11, 16), (14, 12))), (Y, k((7, -6), (11, 10), (14, 6)))], "Jaw": [(Y, k((5, 10), (9, 30), (13, 28), (16, 0)))],
                "LegFR": [(Y, k((7, -95), (11, -55), (13, -30), (16, -5))), (X, k((7, -52), (11, 18), (13, 25), (16, 0)))],
                "ShinFR": [(Y, k((7, 55), (10, -15), (13, 10), (16, 0)))],
                "LegFL": [(Y, k((7, 8), (11, -10))), (X, k((11, 6)))], "LegHL": [(Y, k((7, 10), (11, -12)))], "LegHR": [(Y, k((7, 10), (11, -12)))]}
    if clip == "Attack_B":
        # Rear-up double slam: a dip, the bear rears onto its hind legs and roars with its forepaws up, then slams both down
        # together as it lunges (lands at 20/34). The hind legs stay upright under the rearing body.
        k = lambda *keys: curve(t, (0, 0), *keys, (34, 0))
        pitch = k((3, 0), (11, -50), (15, -54), (19, 2), (20, 2), (24, 1))
        x = k((15, 0), (20, 0.26), (24, 0.24))
        sink = 0.14 * math.sin(math.radians(max(0.0, -pitch)))
        pose = {"Body": [("loc", (x, 0, k((3, -0.04), (8, 0)) - sink - 0.02 * curve(t, (18, 0), (20, 1), (24, 0)))), (Y, pitch)],
                "Head": [(Y, k((11, 32), (15, 36), (18, 8), (20, 6), (24, 0)))], "Jaw": [(Y, k((8, 0), (11, 34), (15, 34), (18, 8), (20, 24), (24, 0)))],
                "Tail": [(Y, k((11, -30)))]}
        for leg in ("FL", "FR"):
            pose[f"Leg{leg}"] = [(Y, k((3, 0), (11, -40), (15, -48), (18, -30), (20, -6), (24, 0)))]
            pose[f"Shin{leg}"] = [(Y, k((4, 0), (11, 70), (15, 80), (18, 20), (20, -6), (23, 0)))]
        # The hind paws stay planted under the rearing body (#961: the slanted legs used to tip them into the ground), and
        # the forepaws stay planted through the dip until they leave the ground to rear.
        hind = {}
        for leg, fx, side in BEAR_LEGS:
            if leg[0] == "H":  # the hind paws drive the lunge and step up after it, then back as it recovers
                at, lift = stepping(t, ((16, 21, 0.2, 0.06), (28, 33, 0.0, 0.05)) if leg == "HL" else ((17, 22, 0.2, 0.06), (29, 34, 0.0, 0.05)))
                hind[leg] = (fx + at, side * BEAR_STANCE["width"], lift)
        plant_legs(pose, BEAR_STANCE, hind)
        if t < 9:
            planted = plant_legs({"Body": pose["Body"]}, BEAR_STANCE, {leg: (fx, side * BEAR_STANCE["width"], 0.0) for leg, fx, side in BEAR_LEGS if leg[0] == "F"})
            blend_legs(pose, planted, 1 - curve(t, (3, 0), (9, 1)), ("FL", "FR"))
        if t >= 19.5:
            # #961: from the slam on, the forepaws stay planted where they struck, a stride ahead, and step back under the
            # shoulders as the bear recovers, instead of digging in.
            feet = {}
            for leg, fx, side in BEAR_LEGS:
                if leg[0] == "F":
                    at, lift = stepping(t, ((25, 31, -0.26, 0.08),) if leg == "FL" else ((27, 33, -0.26, 0.08),))
                    feet[leg] = (fx + 0.26 + at, side * BEAR_STANCE["width"], lift)
            plant_legs(pose, BEAR_STANCE, feet)
        return pose
    if clip == "Hit":
        jolt = curve(t, (0, 0), (2, 1), (8, 0))
        return {"Body": [("loc", (-0.06 * jolt, 0, 0.02 * jolt)), (X, 5 * jolt), (Y, -4 * jolt)], "Head": [(Y, -20 * jolt), (Z, 14 * jolt)],
                "Jaw": [(Y, 18 * jolt)]}
    if clip == "Death":
        # Rears in pain, staggers, the forelegs buckle and the bear crashes onto its right side; ends lying still.
        fall = curve(t, (12, 0), (24, 1))
        settle = curve(t, (24, 0), (27, 1), (30, 0))
        rear = curve(t, (0, 0), (5, 1), (10, 0))
        buckle = curve(t, (8, 0), (14, 1), (24, 0.3))
        roll = math.radians(88 * fall)
        lowest = min(0.85 - 0.2 * math.sin(roll) - 0.85 * math.cos(roll), 0.85 - math.hypot(0.37 * math.sin(roll), 0.36 * math.cos(roll)))
        pose = {"Body": [("loc", (0, 0, -lowest + 0.09 * math.sin(2 * roll) + 0.02 * settle)), (Y, -18 * rear + 3 * buckle * (1 - fall)), (X, 88 * fall - 3 * settle)],
                "Head": [(Y, curve(t, (0, 0), (5, -30), (12, 12), (24, 25), (36, 20))), (Z, curve(t, (6, 0), (12, 18), (20, 0)))],
                "Jaw": [(Y, curve(t, (0, 0), (5, 32), (12, 10), (24, 6)))]}
        for leg in ("FL", "FR"):
            pose[f"Leg{leg}"] = [(Y, -30 * rear + 40 * buckle)]
            pose[f"Shin{leg}"] = [(Y, 40 * rear - 50 * buckle + 25 * fall)]
        for leg in ("HL", "HR"):
            pose[f"Leg{leg}"] = [(Y, 18 * rear - 15 * fall)]
            pose[f"Shin{leg}"] = [(Y, 15 * fall)]
        return pose
    # Alert: head up to sniff, then a low head and a bluff: two jaw-popping huffs with both forepaws slapping the ground.
    sniff = curve(t, (0, 0), (3, 1), (7, 1), (9, 0))
    low = curve(t, (7, 0), (10, 1), (20, 1), (24, 0))
    slap = curve(t, (9, 0), (11, 1), (12.5, 0), (14, 0), (16, 1), (17.5, 0))
    pop = curve(t, (11, 0), (12, 1), (13.5, 0), (16, 0), (17, 1), (18.5, 0))
    pose = {"Body": [("loc", (0.05 * slap, 0, 0.04 * slap)), (Y, -6 * slap)], "Head": [(Y, -22 * sniff + 18 * low), (Z, 10 * wave(t / 24, 2) * low)],
            "Jaw": [(Y, 4 * sniff * max(0.0, wave(t / 24, 20)) + 26 * pop)]}
    for leg in ("FL", "FR"):
        pose[f"Leg{leg}"] = [(Y, -35 * slap)]
        pose[f"Shin{leg}"] = [(Y, 40 * slap)]
    return pose


def spider_feet(pose, feet):
    """Plant each foot at its rest spot plus ``feet[leg]`` (metres) by a two-bone solve through the posed body, knees up."""
    return solve_feet(pose, feet, SPIDER_REST, SPIDER_HEAD)


def solve_feet(pose, feet, rest, pivot, names=("Leg", "Shin"), flat=None, lean=0.3):
    """Plant each leg of ``rest`` (leg -> (unit direction, attachment, knee, foot)) at its rest foot plus ``feet[leg]`` by a
    two-bone solve through the posed Body (pivoting on ``pivot``), each knee bent up and out along its direction, ``lean``
    weighing out against up. ``flat`` names a third bone (the toad's hind foot) turned back so it lies as at rest."""
    q, offset = Quaternion(), Vector()
    for axis, value in pose.get("Body", ()):
        if axis == "loc":
            offset += Vector(value)
        else:
            q = Quaternion(Vector(axis), math.radians(value)) @ q
    for leg, (d, attach, knee, foot) in rest.items():
        hip = q @ (attach - pivot) + pivot + offset
        l1, l2 = (knee - attach).length, (foot - knee).length
        reach = foot + Vector(feet.get(leg, (0, 0, 0))) - hip
        dist = min(reach.length, (l1 + l2) * 0.999)
        along = reach.normalized()
        a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist)
        pole = Vector((0, 0, 1)) + d * lean
        pole = (pole - along * pole.dot(along)).normalized()
        bend = hip + along * a + pole * math.sqrt(max(0.0, l1 * l1 - a * a))
        q1 = (knee - attach).rotation_difference(q.inverted() @ (bend - hip))
        q2 = (foot - knee).rotation_difference((q @ q1).inverted() @ (hip + along * dist - bend))
        for bone, rotation in ((f"{names[0]}{leg}", q1), (f"{names[1]}{leg}", q2), *(((f"{flat}{leg}", (q @ q1 @ q2).inverted()),) if flat else ())):
            axis, angle = rotation.to_axis_angle()
            pose[bone] = [(tuple(axis), math.degrees(angle))]
    return pose


def spider_gait(u, stride, lift, cycles=1):
    """Alternating tetrapod: L1, R2, L3 and R4 step together, then the other four."""
    feet = {}
    for leg in SPIDER_REST:
        theta = 2 * math.pi * (cycles * u + (0.0 if (leg[0] == "L") == (int(leg[1]) % 2 == 1) else 0.5))
        feet[leg] = (-stride * math.cos(theta), 0, lift * max(0.0, math.sin(theta)))
    return feet


def fangs(spread, strike):
    """Fangs out to the sides by ``spread`` degrees and swung forward under the head by ``strike``."""
    return {"FangL": [(X, spread), (Y, -strike)], "FangR": [(X, -spread), (Y, -strike)]}


def spider_pose(clip, u):
    if clip in REACTIONS:
        return spider_reaction(clip, u)
    t = u * CLIP_FRAMES["spider"][clip]
    if clip == "Idle":
        tap = max(0.0, wave(u, 3)) ** 3
        pose = {"Body": [("loc", (0, 0, 0.006 * wave(u, 2))), (Z, 4 * wave(u, 1))], "Abdomen": [(Y, 4 * wave(u, 1, 0.3))], **fangs(6 * max(0.0, wave(u, 4)), 0)}
        return spider_feet(pose, {"L1": (0, 0, 0.05 * tap), "R1": (0, 0, 0.05 * max(0.0, wave(u, 3, 0.5)) ** 3)})
    if clip in ("Walk", "Run"):
        run = clip == "Run"
        pose = {"Body": [("loc", (0, 0, (-0.03 if run else 0) + 0.008 * wave(u, 2))), (X, 2 * wave(u, 1))], "Abdomen": [(Y, 5 * wave(u, 2, 0.2))]}
        return spider_feet(pose, spider_gait(u, 0.11 if run else 0.07, 0.08 if run else 0.06))
    if clip == "Eat":
        # Hunched over a kill: the forelegs hold it under the head, the fangs work in turn, the abdomen pulses.
        pose = {"Body": [("loc", (0, 0, -0.03)), (Y, 6)], "Abdomen": [(Y, 10 + 4 * wave(u, 2))],
                "FangL": [(Y, -18 * max(0.0, wave(u, 4)))], "FangR": [(Y, -18 * max(0.0, wave(u, 4, 0.5)))]}
        hold = {f"{side}1": (Vector((0.36, s * 0.07, 0.05)) - SPIDER_REST[f"{side}1"][3]).to_tuple() for side, s in (("L", 1), ("R", -1))}
        return spider_feet(pose, hold)
    if clip == "Attack_A":
        # Fang strike: rears with the forelegs high and the fangs spread, then drops and lunges, forelegs hooking down and
        # in, fangs driving under the head (lands at 9/18).
        k = lambda *keys: curve(t, (0, 0), *keys, (18, 0))
        pose = {"Body": [("loc", (k((6, -0.05), (9, 0.14), (11, 0.12)), 0, k((6, 0.06), (9, -0.04)))), (Y, k((6, -36), (9, 12), (11, 9)))],
                "Abdomen": [(Y, k((6, 16), (9, -8)))], **fangs(k((5, 32), (8, 32), (9, -4), (12, 0)), k((5, -22), (8, -10), (9, 38), (12, 28)))}
        feet = {}
        for side, s in (("L", 1), ("R", -1)):
            feet[f"{side}1"] = (k((6, -0.3), (9, 0.16), (11, 0.14)), s * k((6, 0.1), (9, -0.1), (11, -0.08)), k((6, 0.55), (8, 0.4), (9, 0.0)))
            feet[f"{side}2"] = (k((6, -0.08), (9, 0.08)), 0, k((6, 0.2), (9, 0.0)))
        return spider_feet(pose, feet)
    if clip == "Attack_B":
        # Leap: a deep crouch, a jump forward with the forelegs reaching, a landing that stabs down with the forelegs and
        # fangs (lands at 14/24), then a skitter back to the start.
        k = lambda *keys: curve(t, (0, 0), *keys, (24, 0))
        x = k((7, -0.04), (12, 0.3), (14, 0.32), (17, 0.3))
        z = k((5, -0.08), (8, -0.08), (11, 0.24), (14, -0.03), (16, 0))
        pose = {"Body": [("loc", (x, 0, z)), (Y, k((8, 6), (10, -14), (13, 10), (16, 0)))], "Abdomen": [(Y, k((8, -6), (11, 18), (14, -6), (17, 0)))],
                **fangs(k((9, 30), (13, 30), (14, -4), (17, 0)), k((9, -20), (13, -10), (14, 36), (18, 0)))}
        follow, air = curve(t, (8, 0), (10, 1)), max(0.0, z) * 0.85
        feet = {}
        for leg in SPIDER_REST:
            step = 0.045 * max(0.0, math.sin(2 * math.pi * ((t - 15) / 4 + (0.25 if leg in ("L1", "R2", "L3", "R4") else 0.75)))) if 15 <= t <= 23 else 0
            feet[leg] = (x * follow, 0, air + step)
            if leg[1] == "1":
                feet[leg] = (x * follow + k((9, 0), (11, 0.16), (14, 0.04), (17, 0)), 0, air + step + k((9, 0), (11, 0.14), (13, 0.06), (14, 0)))
        return spider_feet(pose, feet)
    if clip == "Hit":
        jolt = curve(t, (0, 0), (2, 1), (8, 0))
        pose = {"Body": [("loc", (-0.05 * jolt, 0, 0.02 * jolt)), (Y, -10 * jolt), (X, 6 * jolt)], "Abdomen": [(Y, 14 * jolt)], **fangs(24 * jolt, 0)}
        return spider_feet(pose, {f"{side}1": (-0.03 * jolt, 0, 0.12 * jolt) for side in "LR"})
    if clip == "Death":
        # Twitches, curls every leg in tight under itself, rolls onto its back and lies still, the curled legs up.
        raise_, curl = curve(t, (2, 0), (7, 1)), curve(t, (5, 0), (12, 1))
        flip = curve(t, (9, 0), (20, 1))
        settle = curve(t, (20, 0), (23, 1), (26, 0))
        twitch = math.sin(2 * math.pi * t / 3) * curve(t, (0, 0), (2, 1), (8, 0))
        roll = math.radians(180 * flip)
        pose = {"Body": [("loc", (0, 0, 0.1 * curl * (1 - flip) + 0.14 * math.sin(roll) - 0.05 * flip + 0.015 * settle)), (Y, 8 * twitch), (X, 180 * flip)],
                "Abdomen": [(Y, -12 * curl)], **fangs(10 * twitch + 15 * curl, 20 * curl)}
        for leg, (d, *_rest) in SPIDER_REST.items():
            lift = Vector(d).cross(Vector((0, 0, 1))).to_tuple()  # positive about this axis raises the leg
            pose[f"Leg{leg}"] = [(lift, 20 * abs(twitch) + 40 * raise_ - 125 * flip)]
            pose[f"Shin{leg}"] = [(lift, -45 * curl + 8 * settle)]
        return pose
    # Alert: rears into a threat display, forelegs raised high and spread, fangs flared, abdomen up, swaying.
    up = curve(t, (0, 0), (5, 1), (16, 1), (20, 0))
    sway = wave(t / 20, 2) * up
    pose = {"Body": [("loc", (0, 0, 0.03 * up)), (Y, -22 * up), (Z, 6 * sway)], "Abdomen": [(Y, 14 * up)], **fangs(30 * up, -10 * up)}
    feet = {}
    for side, s in (("L", 1), ("R", -1)):
        feet[f"{side}1"] = (-0.12 * up, s * 0.12 * up, (0.42 + 0.05 * sway * s) * up)
        feet[f"{side}2"] = (0, s * 0.04 * up, (0.14 + 0.04 * wave(t / 20, 3, 0.25 * s)) * up)
    return spider_feet(pose, feet)


def lurker_legs(pose, u, sweep, lift, cycles=1):
    """Sprawling diagonal gait: the upper leg sweeps about the vertical and lifts outward, the shin flexes with it."""
    for leg, phase in (("FL", 0.0), ("HR", 0.0), ("FR", 0.5), ("HL", 0.5)):
        s = 1 if leg[1] == "L" else -1
        theta = 2 * math.pi * (cycles * u + phase)
        up = max(0.0, math.sin(theta))
        pose[f"Leg{leg}"] = [(Z, s * sweep * math.cos(theta)), (X, s * lift * up)]
        pose[f"Shin{leg}"] = [(X, s * lift * 0.6 * up)]
    return pose


def lurker_spine(pose, u, bend, cycles=1):
    """A travelling side-to-side wave from the head down the tail."""
    pose.setdefault("Body", []).append((Z, bend * wave(u, cycles)))
    pose.setdefault("Head", []).append((Z, -1.2 * bend * wave(u, cycles)))
    for i, bone in enumerate(("Tail1", "Tail2", "Tail3"), 1):
        pose.setdefault(bone, []).append((Z, -bend * (1 + 0.3 * i) * wave(u, cycles, 0.1 * i)))
    return pose


def lurker_pose(clip, u):
    if clip in REACTIONS:
        return lurker_reaction(clip, u)
    t = u * CLIP_FRAMES["marsh-lurker"][clip]
    if clip == "Idle":
        look = curve(u, (0.3, 0), (0.4, 1), (0.6, 1), (0.7, 0))
        pose = {"Body": [("loc", (0, 0, 0.004 * wave(u, 2)))], "Head": [(Z, 14 * look), (Y, -3 * look)], "Jaw": [(Y, 3 * max(0.0, wave(u, 6)))]}
        return lurker_spine(pose, u, 3)
    if clip in ("Walk", "Run"):
        run = clip == "Run"
        pose = {"Body": [("loc", (0, 0, 0.006 * abs(wave(u, 2))))], "Head": [(Y, -4 if run else 0)]}
        return lurker_legs(lurker_spine(pose, u, 12 if run else 8), u, 32 if run else 24, 26 if run else 18)
    if clip == "Eat":
        # Snapping up small prey from the mud: the head dips, the jaw gulps.
        gulp = max(0.0, wave(u, 3)) ** 2
        pose = {"Body": [(Y, 2)], "Head": [(Y, 6 + 6 * gulp), (Z, 6 * wave(u, 1))], "Jaw": [(Y, 22 * gulp)]}
        return lurker_spine(pose, u, 2)
    if clip == "Attack_A":
        # Snapping bite: the head draws back and up with the jaw gaping, then the lurker lunges and the jaw slams shut
        # (lands at 8/18) with a shake of the head.
        k = lambda *keys: curve(t, (0, 0), *keys, (18, 0))
        shake = math.sin(2 * math.pi * (t - 8) / 3) * curve(t, (8, 0), (9, 1), (11, 1), (12.5, 0))
        reach = k((5, -1), (8, 1), (11, 0.8))
        return {"Body": [("loc", (k((5, -0.06), (8, 0.16), (11, 0.13)), 0, k((5, 0.02), (8, 0.0)))), (Y, k((5, -10), (8, 1), (11, 0)))],
                "Head": [(Y, k((5, -24), (8, 4), (11, 2))), (X, 16 * shake)], "Jaw": [(Y, k((3, 30), (6, 46), (7.2, 40), (8, 0)))],
                "Tail1": [(Z, k((5, 14), (8, -8))), (Y, k((5, 10)))], "Tail2": [(Z, k((5, 12), (9, -10)))],
                "LegFL": [(Z, -22 * reach)], "LegFR": [(Z, 22 * reach)], "LegHL": [(Z, 10 * reach)], "LegHR": [(Z, -10 * reach)]}
    if clip == "Attack_B":
        # Tail lash: coils, tail cocked right, then whips the body round so the tail cracks across to the front-left
        # (lands at 14/26), and unwinds.
        k = lambda *keys: curve(t, (0, 0), *keys, (26, 0))
        pose = {"Body": [(Z, k((8, 22), (11, -12), (14, -52), (17, -44))), ("loc", (0, 0, k((8, 0.02), (14, 0.01))))],
                "Head": [(Z, k((8, -16), (14, 40), (17, 34))), (Y, k((14, -8)))], "Jaw": [(Y, k((10, 0), (13, 24), (17, 0)))]}
        for i, bone in enumerate(("Tail1", "Tail2", "Tail3")):
            pose[bone] = [(Z, k((8, 22), (11 + i * 0.7, 10), (12.5 + i * 0.7, -48 - 8 * i), (17 + i, -32), (21, -8))), (Y, k((8, 8 + 4 * i), (14, 4)))]
        pose["LegFL"] = [(Z, k((8, 12), (14, -16))), (X, k((14, -6)))]
        pose["LegFR"] = [(Z, k((8, -10), (14, 18)))]
        return pose
    if clip == "Hit":
        jolt = curve(t, (0, 0), (2, 1), (8, 0))
        return {"Body": [("loc", (-0.05 * jolt, 0, 0.025 * jolt)), (X, -6 * jolt)], "Head": [(Y, -16 * jolt), (Z, -14 * jolt)], "Jaw": [(Y, 14 * jolt)],
                "Tail1": [(Z, 20 * jolt)], "Tail2": [(Z, 18 * jolt)]}
    if clip == "Death":
        # Thrashes, then rolls belly-up and goes limp, jaw slack and tail curled.
        thrash = math.sin(2 * math.pi * t / 4) * curve(t, (0, 0), (2, 1), (8, 1), (11, 0))
        flip = curve(t, (8, 0), (20, 1))
        settle = curve(t, (20, 0), (23, 1), (26, 0))
        roll = math.radians(175 * flip)
        pose = {"Body": [("loc", (0, 0, 0.26 * math.sin(roll) - 0.095 * flip + 0.012 * settle)), (Z, 14 * thrash), (X, -175 * flip)],
                "Head": [(Z, -18 * thrash), (Y, -10 * flip)], "Jaw": [(Y, curve(t, (0, 0), (4, 30), (10, 18), (20, 22)))]}
        for i, bone in enumerate(("Tail1", "Tail2", "Tail3"), 1):
            pose[bone] = [(Z, -20 * thrash * i * 0.6 + 14 * flip * i)]
        for leg in ("FL", "FR", "HL", "HR"):
            s = 1 if leg[1] == "L" else -1
            pose[f"Leg{leg}"] = [(X, s * (22 * flip - 15 * settle * 0.3)), (Z, s * 10 * thrash)]
            pose[f"Shin{leg}"] = [(X, -s * 30 * flip)]
        return pose
    # Alert: rises on its forelegs, head up, jaw gaping in a trembling hiss, tail raised and lashing.
    up = curve(t, (0, 0), (5, 1), (16, 1), (20, 0))
    tremble = math.sin(2 * math.pi * t / 2) * up
    pose = {"Body": [(Y, -12 * up), ("loc", (0, 0, 0.03 * up))], "Head": [(Y, -14 * up)], "Jaw": [(Y, 34 * up + 3 * tremble)],
            "Tail1": [(Y, 14 * up)], "Tail2": [(Y, 10 * up), (Z, 22 * wave(t / 20, 2) * up)], "Tail3": [(Z, 26 * wave(t / 20, 2, 0.15) * up)],
            "LegFL": [(X, -10 * up)], "LegFR": [(X, 10 * up)]}
    return pose


# ---------------------------------------------------------------- authored hit reactions (#945)

# The boar's and bear's side view for their reactions: the Body bone's head (x, z), the hip height, the thigh and shin
# lengths, how much bigger the animal is than the boar, and what a roll onto the right side brings nearest the ground (the
# spine's height, the lower hooves' offset from it, the leg's reach, the flank's half width and half height), as their
# deaths measure it.
QUAD_REACTION = {
    "boar": {**BOAR_STANCE, "size": 1.0, "spine": 0.55, "hoof": 0.12, "reach": 0.55, "flank": (0.19, 0.27)},
    "bear": {**BEAR_STANCE, "size": 1.5, "spine": 0.85, "hoof": 0.2, "reach": 0.85, "flank": (0.37, 0.36)},
}


def quad_reaction(animal, clip, u):
    """The boar's and bear's flinches, stagger and knockback, the feet planted by the two-bone solve wherever they stand."""
    q = QUAD_REACTION[animal]
    c, m = reaction_time(animal, clip, u, unit=True), q["size"]
    jaw = animal == "bear"
    hips_of = lambda loc, pitch: body_hips(loc, pitch, q["pivot"], q["hip"], q["legs"])
    legs_to = lambda pose, hips, pitch, feet: two_bone_legs(pose, hips, pitch, feet, *q["bones"])
    if clip in ("hit_flinch_left", "hit_flinch_right"):
        # Knocked sideways: the body is shoved off its feet toward the far side and rolls away from the blow, the head whips
        # away and tosses, the foreleg on the struck side buckles and comes up, the tail clamps down.
        s = flinch_side(clip)
        jolt, whip = flinch_curves(c)
        pose = {"Body": [("loc", (-0.04 * m * jolt, s * 0.11 * m * jolt, -0.025 * m * jolt)), (Z, s * 11 * jolt), (X, -s * 16 * jolt)],
                "Head": [(Z, s * 34 * whip), (Y, -20 * whip), (X, -s * 14 * whip)], "Tail": [(Y, -45 * jolt), (X, -s * 35 * whip)]}
        if jaw:
            pose["Jaw"] = [(Y, 30 * max(0.0, whip))]
        # The other three feet stay planted where they stood while the body is shoved off them (#961: they used to swing
        # with the body and sink); the struck foreleg is knocked up and drawn under the chest.
        up = max(0.0, jolt)
        feet = {leg: (x - (0.05 * m * up if side == -s and leg[0] == "F" else 0.0), side * q["width"],
                      0.11 * m * up if side == -s and leg[0] == "F" else 0.0) for leg, x, side in q["legs"]}
        return plant_legs(sink_to_reach(pose, q, feet), q, feet)
    if clip == "hit_stagger":
        # A critical blow to the head: it rears off its forefeet and is driven back a step, slams down onto them, sways with
        # its head shaking, and steps forward again to where it stood.
        impact = curve(c, (0, 0), (2, 1), (6, 0.85), (12, 0.25), (17, 0))
        rear = curve(c, (0, 0), (2, 1), (5, 0.75), (8, 0))
        slam = curve(c, (7, 0), (8.5, 1), (12, 0))
        sway = math.sin(2 * math.pi * (c - 3) / 8) * curve(c, (2, 0), (5, 1), (14, 0.5), (19, 0))
        daze = math.sin(2 * math.pi * (c - 5) / 6) * curve(c, (5, 0), (8, 1), (15, 1), (20, 0))
        back = m * curve(c, (0, 0), (3, -0.1), (12, -0.1), (18, 0))
        loc = (back, m * (0.03 * rear - 0.035 * slam))
        pitch = -14 * rear + 6 * slam
        pose = {"Body": [("loc", (loc[0], m * 0.03 * sway, loc[1])), (Y, pitch), (X, -9 * sway)],
                "Head": [(Y, -34 * impact + 12 * slam), (Z, 16 * daze), (X, 8 * daze)], "Tail": [(Y, -50 * impact)]}
        if jaw:
            pose["Jaw"] = [(Y, 30 * impact)]
        feet = {}
        for leg, x, side in q["legs"]:
            moves = {"FL": ((1, 7, -0.1, 0.16), (13, 17, 0, 0.05)), "FR": ((1.5, 7.5, -0.1, 0.14), (14, 18, 0, 0.05)),
                     "HL": ((2, 6, -0.1, 0.06), (12, 16, 0, 0.05)), "HR": ((3, 7, -0.1, 0.05), (13.5, 17.5, 0, 0.05))}[leg]
            at, lift = stepping(c, moves)
            feet[leg] = (x + m * at, side * q["width"], m * lift)
        # Solved with the sway's roll and the lateral shove (#961), so the planted feet stay on the ground.
        return plant_legs(sink_to_reach(pose, q, feet), q, feet)
    # Knockback: the blow lifts the forequarters and throws the beast onto its right side; it lands with a bounce, legs
    # flung out and paddling, the head down; then it rolls back, forelegs first, scrambles up with the front rising first,
    # and shakes itself off.
    hit = curve(c, (0, 0), (2, 1), (5, 0))
    down = curve(c, (2, 0), (7, 1), (14, 1), (21, 0))
    land = curve(c, (7, 0), (8, 1), (11, 0))
    push = curve(c, (13, 0), (16, 1), (19, 1), (22, 0))
    paddle = curve(c, (8, 0), (10, 1), (13, 1), (15, 0))
    gather = curve(c, (13, 0), (16, 1), (21, 0))
    shake = math.sin(2 * math.pi * (c - 21) / 3) * curve(c, (21, 0), (22, 1), (26, 1), (29, 0))
    roll = math.radians(84 * down)
    fx, fz = q["flank"]
    lowest = min(q["spine"] - q["hoof"] * math.sin(roll) - q["reach"] * math.cos(roll), q["spine"] - math.hypot(fx * math.sin(roll), fz * math.cos(roll)))
    pitch = -12 * hit - 10 * push
    pose = {"Body": [("loc", (-0.08 * m * hit * (1 - down), m * 0.02 * shake, -lowest + m * (0.07 * hit - 0.02 * land))), (Y, pitch),
                     (X, 84 * down + 6 * land + 5 * shake)],
            "Head": [(Y, curve(c, (0, 0), (2, -38), (6, -10), (9, 18), (13, 12), (17, -22), (21, -8), (24, 0))), (Z, 22 * shake)],
            "Tail": [(Y, -45 * hit + 30 * down), (X, 25 * shake)]}
    if jaw:
        pose["Jaw"] = [(Y, curve(c, (0, 0), (2, 30), (6, 10), (9, 24), (14, 8), (17, 20), (22, 0)))]
    for i, (leg, _, side) in enumerate(q["legs"]):
        fore = leg[0] == "F"
        kick = 20 * math.sin(2 * math.pi * (c / 4 + i * 0.25)) * paddle
        pose[f"Leg{leg}"] = [(Y, (-30 if fore else 25) * down + kick + (-14 * push if fore else 0) + 10 * gather)]
        if side < 0:  # #961: the legs it lies on are flung out level with the ground, not through it
            pose[f"Leg{leg}"].append((X, 14 * down))
        pose[f"Shin{leg}"] = [(Y, (20 if fore else -15) * down + 45 * gather + 0.6 * abs(kick))]
    return pose


def spider_reaction(clip, u):
    """The spider's flinches and stagger with its feet planted by the solve; its knockback flips it over with its legs flailing."""
    c = reaction_time("spider", clip, u, unit=True)
    if clip in ("hit_flinch_left", "hit_flinch_right"):
        # Knocked aside: the body lurches off its planted feet and tips away, the abdomen swings the other way, the legs on
        # the struck side snap up off the ground and the fangs flare.
        s = flinch_side(clip)
        jolt, whip = flinch_curves(c)
        pose = {"Body": [("loc", (-0.03 * jolt, s * 0.09 * jolt, 0.04 * jolt)), (Z, s * 14 * jolt), (X, -s * 19 * jolt)],
                "Abdomen": [(Z, -s * 26 * whip), (Y, -14 * jolt)], **fangs(30 * max(0.0, whip), -8 * jolt)}
        feet = {}
        for leg in SPIDER_REST:
            if (leg[0] == "L") == (s < 0):  # the struck side
                feet[leg] = (0, s * 0.04 * max(0.0, jolt), 0.12 * max(0.0, jolt) * (1.4 if leg[1] in "12" else 1))
        return spider_feet(pose, feet)
    if clip == "hit_stagger":
        # Rocked back onto its hind legs, forelegs flung high, it skitters back two steps, sways, and skitters forward again.
        impact = curve(c, (0, 0), (2, 1), (6, 0.8), (11, 0.2), (16, 0))
        sway = math.sin(2 * math.pi * (c - 3) / 7) * curve(c, (2, 0), (5, 1), (14, 0.4), (19, 0))
        back = curve(c, (0, 0), (4, -0.1), (12, -0.1), (18, 0))
        pose = {"Body": [("loc", (back, 0.02 * sway, 0.05 * impact)), (Y, -28 * impact), (X, -10 * sway)],
                "Abdomen": [(Y, 22 * impact), (Z, -14 * sway)], **fangs(34 * impact, -14 * impact)}
        feet = {}
        for leg in SPIDER_REST:  # the alternating tetrapods: L1, R2, L3 and R4 in two short steps, the others in one
            at, lift = stepping(c, ((1, 4, -0.05, 0.06), (4, 7, -0.1, 0.05), (12, 15, -0.03, 0.05), (16, 19, 0, 0.04))
                                if leg in ("L1", "R2", "L3", "R4") else ((2.5, 5.5, -0.1, 0.06), (14, 17.5, 0, 0.05)))
            feet[leg] = (at, 0, lift)
        for side, sgn in (("L", 1), ("R", -1)):
            fore = feet[f"{side}1"]
            feet[f"{side}1"] = (fore[0] - 0.22 * impact, sgn * 0.08 * impact, fore[2] + 0.45 * impact)
        return spider_feet(pose, feet)
    # Knockback: flipped clean over onto its back, every leg curling up and flailing, it lies kicking, then rolls back the
    # way it came and lands on its feet with a crouch and a shiver.
    hit = curve(c, (0, 0), (2, 1), (5, 0))
    flip = curve(c, (1, 0), (7, 1), (14, 1), (20, 0))
    raise_, curl = curve(c, (0, 0), (3, 1), (17, 1), (20, 0)), curve(c, (2, 0), (6, 1), (15, 1), (19, 0))
    if c >= 20:
        crouch = curve(c, (20, 0), (21.5, 1), (25, 0))
        shiver = math.sin(2 * math.pi * c / 2) * curve(c, (21, 0), (23, 1), (27, 0))
        pose = {"Body": [("loc", (0, 0, -0.05 * crouch)), (X, 4 * shiver), (Y, 5 * crouch)], "Abdomen": [(Y, -10 * crouch + 5 * shiver)],
                **fangs(12 * crouch, 0)}
        return spider_feet(pose, {})
    roll = math.radians(176 * flip)
    flail = curve(c, (5, 0), (8, 1), (14, 1), (17, 0))
    pose = {"Body": [("loc", (-0.06 * hit, 0, 0.1 * raise_ * (1 - flip) + 0.08 * hit + 0.14 * math.sin(roll) - 0.05 * flip)), (Y, -18 * hit), (X, 176 * flip)],
            "Abdomen": [(Y, -14 * curl + 10 * flail * math.sin(2 * math.pi * c / 3))], **fangs(30 * flail * max(0.0, math.sin(2 * math.pi * c / 2.5)) + 12 * curl, 10 * curl)}
    for i, (leg, (d, *_rest)) in enumerate(SPIDER_REST.items()):
        lift = Vector(d).cross(Vector((0, 0, 1))).to_tuple()
        kick = math.sin(2 * math.pi * (c / 2.5 + i * 0.37))
        pose[f"Leg{leg}"] = [(lift, 40 * raise_ - 115 * flip + 22 * kick * flail)]
        pose[f"Shin{leg}"] = [(lift, -40 * curl + 25 * kick * flail)]
    return pose


def lurker_reaction(clip, u):
    """The marsh lurker's flinches and stagger, its sprawl bracing, and its knockback, flipped belly-up and back."""
    c = reaction_time("marsh-lurker", clip, u, unit=True)
    if clip in ("hit_flinch_left", "hit_flinch_right"):
        # Its whole length bends away from the blow like a struck whip: the body shoved aside and rolled, the head and tail
        # swinging away, the jaw snapping open, the legs on the struck side lifting.
        s = flinch_side(clip)
        jolt, whip = flinch_curves(c)
        pose = {"Body": [("loc", (-0.03 * jolt, s * 0.09 * jolt, 0.03 * jolt)), (Z, -s * 14 * jolt), (X, -s * 22 * jolt)],
                "Head": [(Z, s * 40 * whip), (Y, -18 * whip)], "Jaw": [(Y, 40 * max(0.0, whip))]}
        for i, bone in enumerate(("Tail1", "Tail2", "Tail3")):
            pose[bone] = [(Z, s * (18 + 8 * i) * curve(c, (0, 0), (2 + i, 1), (5 + i, 0.3), (10 + i * 0.5, -0.15), (14, 0)))]
        for leg in ("FL", "FR", "HL", "HR"):
            side = 1 if leg[1] == "L" else -1
            pose[f"Leg{leg}"] = [(X, side * 24 * max(0.0, jolt) if side == -s else -side * 8 * jolt)]
        return pose
    if clip == "hit_stagger":
        # Reared up off its forelegs with the jaw gaping, thrown back, it slaps down, thrashes its head as if dazed and the
        # tail lashes, then settles flat.
        impact = curve(c, (0, 0), (2, 1), (6, 0.8), (11, 0.2), (16, 0))
        slam = curve(c, (6, 0), (7.5, 1), (11, 0))
        daze = math.sin(2 * math.pi * (c - 6) / 5) * curve(c, (6, 0), (9, 1), (15, 1), (20, 0))
        lash = math.sin(2 * math.pi * (c - 2) / 6) * curve(c, (2, 0), (5, 1), (15, 0.6), (21, 0))
        pose = {"Body": [("loc", (curve(c, (0, 0), (3, -0.1), (12, -0.1), (18, 0)), 0, 0.05 * impact - 0.015 * slam)), (Y, -22 * impact + 5 * slam),
                         (Z, 8 * lash)],
                "Head": [(Y, -26 * impact + 8 * slam), (Z, 22 * daze)], "Jaw": [(Y, 44 * impact + 10 * max(0.0, daze))],
                "Tail1": [(Y, 18 * impact), (Z, -14 * lash)], "Tail2": [(Z, -22 * lash)], "Tail3": [(Z, -30 * lash)]}
        for leg in ("FL", "FR"):
            side = 1 if leg[1] == "L" else -1
            pose[f"Leg{leg}"] = [(X, side * 30 * impact), (Y, -20 * impact)]
            pose[f"Shin{leg}"] = [(X, side * 20 * impact)]
        return pose
    # Knockback: flipped belly-up, it thrashes on its back, jaw gaping and tail lashing, rolls back over with a twist and
    # shakes itself off.
    hit = curve(c, (0, 0), (2, 1), (5, 0))
    flip = curve(c, (1, 0), (7, 1), (14, 1), (20, 0))
    thrash = math.sin(2 * math.pi * c / 4) * curve(c, (6, 0), (8, 1), (14, 1), (17, 0))
    shake = math.sin(2 * math.pi * (c - 21) / 3) * curve(c, (21, 0), (22, 1), (26, 1), (29, 0))
    roll = math.radians(172 * flip)
    pose = {"Body": [("loc", (-0.06 * hit, 0, 0.26 * math.sin(roll) - 0.095 * flip + 0.05 * hit)), (Y, -16 * hit), (Z, 14 * thrash + 10 * shake),
                     (X, -172 * flip)],
            "Head": [(Y, -20 * hit - 10 * flip), (Z, -18 * thrash - 16 * shake)], "Jaw": [(Y, curve(c, (0, 0), (2, 40), (6, 20), (9, 36), (15, 30), (19, 0)))]}
    for i, bone in enumerate(("Tail1", "Tail2", "Tail3"), 1):
        pose[bone] = [(Z, -20 * thrash * i * 0.6 + 18 * shake * i * 0.5 + 10 * flip * i)]
    for leg in ("FL", "FR", "HL", "HR"):
        side = 1 if leg[1] == "L" else -1
        kick = math.sin(2 * math.pi * (c / 3 + (0.5 if leg in ("FR", "HL") else 0)))
        pose[f"Leg{leg}"] = [(X, side * (24 * flip + 20 * kick * thrash)), (Z, side * 12 * thrash)]
        pose[f"Shin{leg}"] = [(X, -side * 30 * flip)]
    return pose


# ---------------------------------------------------------------- forest lynx and marsh adder (#778)

LYNX_PALETTE = {"coat": (0.6, 0.5, 0.37), "pale": (0.87, 0.82, 0.72), "spot": (0.27, 0.2, 0.14), "dark": (0.06, 0.05, 0.05),
                "eye": (0.8, 0.64, 0.2), "mouth": (0.5, 0.16, 0.16), "tooth": (0.92, 0.89, 0.8)}
# The lynx's legs, in the side view (x forward, z up). Per kind (F fore, H hind): the shoulder or hip joint at rest, the
# upper and lower bone lengths, the ball of the foot's home x, the wrist or hock above the ball, and which way the joint
# bends (+1 the elbow behind the line, -1 the stifle ahead of it). Every leg is placed each frame by a two-bone solve to
# its foot, so a planted paw stays exactly where it is while the body moves over it.
LYNX_PIVOT, LYNX_CHEST = (-0.28, 0.54), (0.0, 0.55)  # the Hips bone's head and the Chest bone's head
LYNX_JOINT = {"F": (0.2, 0.47), "H": (-0.24, 0.5)}
LYNX_BONES = {"F": (0.2, 0.22), "H": (0.2, 0.2)}
LYNX_HOME = {"F": 0.24, "H": -0.21}
LYNX_ANKLE = {"F": (-0.02, 0.07), "H": (-0.03, 0.15)}
LYNX_BEND = {"F": 1, "H": -1}
LYNX_SIDE = {"F": 0.085, "H": 0.09}
LYNX_LEGS = (("FL", "F", 1), ("FR", "F", -1), ("HL", "H", 1), ("HR", "H", -1))


def ry(v, degrees):
    """(x, z) rotated about Blender +Y: positive tips a forward vector down and a hanging one back."""
    a = math.radians(degrees)
    return (v[0] * math.cos(a) + v[1] * math.sin(a), -v[0] * math.sin(a) + v[1] * math.cos(a))


def towards(dx, dz):
    """The angle about +Y that turns a bone hanging straight down onto (dx, dz)."""
    return math.degrees(math.atan2(-dx, -dz))


def lynx_joints(body):
    """Shoulder and hip joints (x, z) once the body is ``(x, z, hip pitch, chest pitch)``."""
    x, z, hip, chest = body
    px, pz = LYNX_PIVOT
    hx, hz = ry((LYNX_JOINT["H"][0] - px, LYNX_JOINT["H"][1] - pz), hip)
    cx, cz = ry((LYNX_CHEST[0] - px, LYNX_CHEST[1] - pz), hip)
    fx, fz = ry((LYNX_JOINT["F"][0] - LYNX_CHEST[0], LYNX_JOINT["F"][1] - LYNX_CHEST[1]), hip + chest)
    return {"H": (px + x + hx, pz + z + hz), "F": (px + x + cx + fx, pz + z + cz + fz)}


def lynx_solve(kind, joint, ball, tilt):
    """Thigh and shin angles (about +Y, from hanging) that reach the wrist or hock over ``ball`` with the paw tilted."""
    a, b = LYNX_BONES[kind]
    ax, az = ry(LYNX_ANKLE[kind], tilt)
    ankle = (ball[0] + ax, ball[1] + az)
    dx, dz = ankle[0] - joint[0], ankle[1] - joint[1]
    d = min(max(math.hypot(dx, dz), 0.05), a + b - 1e-4)
    bend = math.degrees(math.acos((a * a + d * d - b * b) / (2 * a * d)))
    thigh = towards(dx, dz) + LYNX_BEND[kind] * bend
    t = math.radians(thigh)
    knee = (joint[0] - a * math.sin(t), joint[1] - a * math.cos(t))
    return thigh, towards(ankle[0] - knee[0], ankle[1] - knee[1]), knee, ankle


def lynx_rest():
    """Leg name -> (joint, knee, ankle, ball, thigh, shin) at rest."""
    joints = lynx_joints((0, 0, 0, 0))
    rest = {}
    for leg, kind, _ in LYNX_LEGS:
        ball = (LYNX_HOME[kind], 0.0)
        thigh, shin, knee, ankle = lynx_solve(kind, joints[kind], ball, 0)
        rest[leg] = (joints[kind], knee, ankle, ball, thigh, shin)
    return rest


LYNX_REST = lynx_rest()


def build_lynx(collection):
    bones = [("Hips", (*LYNX_PIVOT[:1], 0, LYNX_PIVOT[1]), (0.0, 0, 0.55), None), ("Chest", (0.0, 0, 0.55), (0.24, 0, 0.56), "Hips"),
             ("Neck", (0.22, 0, 0.57), (0.31, 0, 0.66), "Chest"), ("Head", (0.31, 0, 0.66), (0.47, 0, 0.63), "Neck"),
             ("Jaw", (0.37, 0, 0.615), (0.46, 0, 0.6), "Head"), ("EarL", (0.35, 0.05, 0.71), (0.34, 0.06, 0.8), "Head"),
             ("EarR", (0.35, -0.05, 0.71), (0.34, -0.06, 0.8), "Head"), ("Tail", (-0.36, 0, 0.58), (-0.45, 0, 0.47), "Hips")]
    for leg, kind, s in LYNX_LEGS:
        (jx, jz), (kx, kz), (ax, az), (bx, bz), _, _ = LYNX_REST[leg]
        y = s * LYNX_SIDE[kind]
        bones += [(f"Leg{leg}", (jx, y, jz), (kx, y, kz), "Hips" if kind == "H" else "Chest"),
                  (f"Shin{leg}", (kx, y, kz), (ax, y, az), f"Leg{leg}"), (f"Paw{leg}", (ax, y, az), (bx + 0.04, y, bz), f"Shin{leg}")]
    r = Rig("Lynx", LYNX_PALETTE, bones)
    # Torso: haunch and chest overlap at the Chest bone's head, so the spine can flex without a gap.
    r.ellipsoid("Hips", "coat", (-0.16, 0, 0.53), (0.21, 0.115, 0.13), segments=12, rings=7)
    r.ellipsoid("Chest", "coat", (0.1, 0, 0.53), (0.2, 0.12, 0.14), segments=12, rings=7)
    r.ellipsoid("Chest", "pale", (0.1, 0, 0.45), (0.17, 0.085, 0.07), segments=8, rings=4)  # pale chest and belly
    r.ellipsoid("Hips", "pale", (-0.12, 0, 0.45), (0.15, 0.08, 0.06), segments=8, rings=4)
    # Spots: a fixed golden-angle scatter over the flanks and haunches, half sunk into the coat.
    for i in range(26):
        a = 2.39996 * i
        x = -0.32 + 0.6 * ((i * 0.618034) % 1.0)
        bone, (cx, rx) = ("Hips", (-0.16, 0.21)) if x < -0.02 else ("Chest", (0.1, 0.2))
        e = max(0.0, 1 - ((x - cx) / rx) ** 2)
        theta = -0.45 + 1.3 * ((i * 0.754878) % 1.0)  # up from the flank's equator
        side = 1 if math.sin(a) >= 0 else -1
        y, z = side * 0.112 * math.sqrt(e) * math.cos(theta), 0.53 + 0.128 * math.sqrt(e) * math.sin(theta)
        r.ellipsoid(bone, "spot", (x, y, z), (0.026, 0.02, 0.022), segments=5, rings=3)
    r.tube("Neck", "coat", (0.17, 0, 0.55), (0.33, 0, 0.66), 0.085, 0.065, 8)
    r.ellipsoid("Neck", "pale", (0.27, 0, 0.56), (0.08, 0.06, 0.06), segments=7, rings=4)  # throat
    r.ellipsoid("Head", "coat", (0.37, 0, 0.665), (0.085, 0.078, 0.072), segments=10, rings=6)
    r.ellipsoid("Head", "pale", (0.44, 0, 0.635), (0.05, 0.048, 0.035), segments=8, rings=4)  # muzzle
    r.ellipsoid("Head", "dark", (0.485, 0, 0.645), (0.014, 0.018, 0.012), segments=5, rings=3)  # nose
    r.ellipsoid("Head", "mouth", (0.43, 0, 0.61), (0.045, 0.035, 0.012), segments=6, rings=3)
    r.ellipsoid("Jaw", "pale", (0.42, 0, 0.6), (0.05, 0.036, 0.016), segments=7, rings=3)
    for s in (1, -1):
        r.ellipsoid("Head", "pale", (0.34, s * 0.075, 0.625), (0.05, 0.035, 0.065), rotation=(s * 0.35, 0.3, 0), segments=7, rings=4)  # ruff
        r.ellipsoid("Head", "dark", (0.33, s * 0.095, 0.62), (0.035, 0.012, 0.012), rotation=(0, 0.6, 0), segments=5, rings=3)  # ruff stripe
        r.ellipsoid("Head", "eye", (0.435, s * 0.042, 0.685), (0.016, 0.014, 0.013), segments=6, rings=3)
        r.ellipsoid("Head", "dark", (0.448, s * 0.043, 0.686), (0.006, 0.008, 0.009), segments=4, rings=3)
        r.tube("Head", "tooth", (0.47, s * 0.018, 0.618), (0.47, s * 0.018, 0.596), 0.006, 0.0015, 4)  # fangs
        ear = "EarL" if s > 0 else "EarR"
        r.ellipsoid(ear, "coat", (0.35, s * 0.055, 0.755), (0.026, 0.012, 0.05), rotation=(s * -0.12, -0.08, 0), segments=6, rings=4)
        r.ellipsoid(ear, "dark", (0.345, s * 0.058, 0.79), (0.02, 0.013, 0.02), segments=5, rings=3)  # dark back of the tip
        r.tube(ear, "dark", (0.343, s * 0.058, 0.795), (0.338, s * 0.064, 0.87), 0.008, 0.0015, 4)  # tuft
    r.tube("Tail", "coat", (-0.34, 0, 0.59), (-0.43, 0, 0.49), 0.045, 0.038, 7)
    r.ellipsoid("Tail", "dark", (-0.445, 0, 0.475), (0.036, 0.034, 0.036), segments=6, rings=4)  # black tip
    for leg, kind, s in LYNX_LEGS:
        (jx, jz), (kx, kz), (ax, az), (bx, bz), _, _ = LYNX_REST[leg]
        y = s * LYNX_SIDE[kind]
        hind = kind == "H"
        r.tube(f"Leg{leg}", "coat", (jx, y, jz + 0.06), (kx, y, kz), 0.075 if hind else 0.06, 0.045 if hind else 0.042, 7)
        # A rounded shoulder or haunch closes the leg's top inside the body (#736).
        r.ellipsoid(f"Leg{leg}", "coat", (jx, y * 0.95, jz + 0.02), (0.1 if hind else 0.08, 0.075, 0.12 if hind else 0.1), segments=8, rings=5)
        r.ellipsoid(f"Shin{leg}", "coat", (kx, y, kz), (0.045, 0.042, 0.045), segments=6, rings=4)  # knee or elbow
        r.tube(f"Shin{leg}", "coat", (kx, y, kz), (ax, y, az), 0.04, 0.03, 6)
        r.tube(f"Paw{leg}", "coat", (ax, y, az), (bx, y, bz + 0.02), 0.03, 0.03, 6)
        r.ellipsoid(f"Paw{leg}", "pale", (bx + 0.02, y, 0.022), (0.05, 0.036, 0.022), segments=7, rings=4)  # the broad paw
        if not hind:
            r.ellipsoid(f"Shin{leg}", "spot", (kx - 0.01, y + s * 0.035, kz - 0.06), (0.016, 0.012, 0.016), segments=5, rings=3)
    return r.finish(collection)


def lynx_feet(u, duty, stride, lift, phases, home=None):
    """A gait's paw targets (x, z, paw tilt) at ``u``: each paw slides back at an even speed while planted, so with the
    root moving at ``stride / (duty × clip seconds)`` it stays still on the ground, then swings forward in an arc."""
    feet = {}
    for leg, kind, _ in LYNX_LEGS:
        h = (home or LYNX_HOME)[kind]
        c = (u - phases[leg]) % 1.0
        if c < duty:
            feet[leg] = (h + stride / 2 - stride * c / duty, 0.0, 0.0)
        else:
            s = (c - duty) / (1 - duty)
            e = s * s * (3 - 2 * s)
            feet[leg] = (h - stride / 2 + stride * e, lift * math.sin(math.pi * s), 45 * math.sin(math.pi * s))
    return feet


def lynx_assemble(body, feet, roll=0.0, neck=0.0, head=None, yaw=0.0, jaw=0.0, ears=0.0, tail=(0.0, 0.0), relax=None, relaxed=0.0):
    """The lynx's pose: the body, every leg solved to its paw, and the head kept at world pitch ``head`` (degrees, nose
    down positive) when given. ``relax`` blends the solved legs towards loose angles by ``relaxed`` (the death roll)."""
    x, z, hip, chest = body
    pose = {"Hips": [("loc", (x, 0, z)), (Y, hip), (X, roll)], "Chest": [(Y, chest)], "Neck": [(Y, neck)],
            "Head": [(Y, (head - hip - chest - neck) if head is not None else 0.0), (Z, yaw)], "Jaw": [(Y, jaw)],
            "EarL": [(Y, ears)], "EarR": [(Y, ears)], "Tail": [(Y, tail[0]), (Z, tail[1])]}
    joints = lynx_joints(body)
    for leg, kind, _ in LYNX_LEGS:
        bx, bz, tilt = feet[leg]
        thigh, shin, _, _ = lynx_solve(kind, joints[kind], (bx, bz), tilt)
        rest_thigh, rest_shin = LYNX_REST[leg][4:]
        parent = hip + (chest if kind == "F" else 0.0)
        angles = (thigh - rest_thigh - parent, shin - rest_shin - (thigh - rest_thigh), tilt - (shin - rest_shin))
        if relax:
            angles = tuple(a + (b - a) * relaxed for a, b in zip(angles, relax.get(leg, relax[kind])))
        pose[f"Leg{leg}"], pose[f"Shin{leg}"], pose[f"Paw{leg}"] = ([(Y, a)] for a in angles)
        # Undo the body's roll in the leg so a planted paw stays put while the hips sway (not while it falls over).
        counter = roll * (1 - relaxed)
        if counter:
            pose[f"Leg{leg}"] = [(Y, parent + angles[0]), (X, -counter), (Y, -parent)]
    return pose


# Per looping gait: frames, duty factor, stride (m), paw lift (m), each paw's phase. Walk and stalk are a cat's lateral
# sequence; the run is a rotary gallop with a gathered suspension.
LYNX_GAITS = {
    "Walk": (24, 0.62, 0.4, 0.08, {"HL": 0.0, "FL": 0.25, "HR": 0.5, "FR": 0.75}),
    "Crouch_Stalk_Loop": (36, 0.76, 0.26, 0.07, {"HL": 0.0, "FL": 0.25, "HR": 0.5, "FR": 0.75}),
    "Run": (10, 0.3, 0.4, 0.15, {"HL": 0.0, "HR": 0.1, "FR": 0.42, "FL": 0.52}),
}
LYNX_CROUCH = (-0.07, -0.17, 5, 6)  # the loaded pounce crouch: weight back, chest low
LYNX_POUNCE = {"takeoff": 3, "land": 8, "distance": 1.5}  # Pounce_Lunge's flight, when the consumer moves the root


def lynx_pose(clip, u):
    t = u * CLIP_FRAMES["lynx"][clip]
    home = {leg: (LYNX_HOME[kind], 0.0, 0.0) for leg, kind, _ in LYNX_LEGS}
    if clip == "Idle":
        look = curve(u, (0.2, 0), (0.28, 26), (0.45, 26), (0.52, 0), (0.7, 0), (0.76, -18), (0.88, -18), (0.94, 0))
        flick = curve(u, (0.6, 0), (0.62, -25), (0.66, 0))
        body = (0.008 * wave(u, 1), 0.003 * wave(u, 4), 0, 0.8 * wave(u, 4))
        return lynx_assemble(body, home, neck=-4, head=-2, yaw=look, ears=flick,
                             tail=(-8 + 10 * curve(u, (0.3, 0), (0.33, 1), (0.37, 0), (0.8, 0), (0.83, 1), (0.87, 0)), 8 * wave(u, 2)))
    if clip in LYNX_GAITS:
        frames, duty, stride, lift, phases = LYNX_GAITS[clip]
        if clip == "Walk":
            body = (0, -0.012 + 0.007 * math.cos(4 * math.pi * u), 1.5 * wave(u, 2), -1.5 * wave(u, 2))
            return lynx_assemble(body, lynx_feet(u, duty, stride, lift, phases), roll=2 * wave(u, 1), neck=2, head=2,
                                 yaw=3 * wave(u, 1), tail=(-12, 8 * wave(u, 1, 0.2)))
        if clip == "Crouch_Stalk_Loop":
            body = (-0.02, -0.14 + 0.004 * math.cos(4 * math.pi * u), 3, 5)
            return lynx_assemble(body, lynx_feet(u, duty, stride, lift, phases, {"F": 0.25, "H": -0.2}), roll=1.5 * wave(u, 1),
                                 neck=24, head=-2, ears=14, tail=(-22, 12 * wave(u, 2)))
        flex = math.cos(2 * math.pi * u)  # gathered at the hind footfall, stretched at the fore footfall
        air = curve((u - 0.8) % 1.0, (0.0, 0), (0.1, 1), (0.22, 0))  # the gathered suspension, across the loop seam
        body = (0.02 * flex, -0.035 + 0.06 * air, -9 * flex, 18 * flex)
        return lynx_assemble(body, lynx_feet(u, duty, stride, lift, phases, {"F": 0.25, "H": -0.24}), neck=-6, head=0,
                             ears=-25, tail=(-20 + 12 * flex, 0))
    if clip == "Pounce_Windup":
        # A readable crouch: the lynx sinks back onto its haunches, chest low, eyes fixed ahead, treads its hind paws
        # under itself and wiggles its rump before the spring. Ends loaded, in Pounce_Lunge's first pose.
        sink = curve(t, (0, 0), (6, 1))
        body = tuple(v * sink for v in LYNX_CROUCH)
        feet = dict(home)
        for leg, start, end in (("HL", 1, 4), ("HR", 3.5, 6.5)):
            s = curve(t, (start, 0), (end, 1))
            feet[leg] = (LYNX_HOME["H"] + 0.05 * s, 0.05 * math.sin(math.pi * s), 30 * math.sin(math.pi * s))
        for leg, at in (("HL", 7), ("HR", 8.5), ("HL", 10)):
            tread = curve(t, (at - 0.75, 0), (at, 1), (at + 0.75, 0))
            x, z, tilt = feet[leg]
            feet[leg] = (x, z + 0.018 * tread, tilt + 12 * tread)
        wiggle = math.sin(2 * math.pi * (t - 6) / 2.5) * curve(t, (6, 0), (7, 1), (10.5, 1), (11.5, 0))
        return lynx_assemble(body, feet, roll=5 * wiggle, neck=-4 + 16 * sink, head=-2 - 2 * sink, ears=16 * sink,
                             tail=(-8 - 14 * sink, 20 * wiggle))
    if clip == "Pounce_Lunge":
        # Takes off at 3 off the planted hind paws, flies with the forelegs reaching (the consumer moves the root
        # LYNX_POUNCE["distance"] metres from 3 to 8), strikes down with both forepaws and the bite at 8, and lands the
        # hind paws far back, stretched low over its catch.
        k = lambda *keys: curve(t, *keys)
        body = (k((0, LYNX_CROUCH[0]), (3, 0.08), (8, 0.0), (12, -0.06)), k((0, LYNX_CROUCH[1]), (3, -0.02), (5.5, 0.08), (8, -0.08), (12, -0.12)),
                k((0, LYNX_CROUCH[2]), (3, -16), (5.5, -8), (8, 12), (12, 8)), k((0, LYNX_CROUCH[3]), (3, -8), (5.5, -10), (8, 4), (12, 2)))
        joints = lynx_joints(body)
        feet = {}
        for leg, kind, s in LYNX_LEGS:
            jx, jz = joints[kind]
            if kind == "H":
                planted = (LYNX_HOME["H"] + 0.05, 0.0)
                trail = (jx - 0.36, jz - 0.24)
                landed = (-0.36, 0.0)
                a, b = curve(t, (3, 0), (4.5, 1)), curve(t, (8, 0), (11, 1))
                x = planted[0] + (trail[0] - planted[0]) * a + (landed[0] - trail[0]) * b
                z = planted[1] + (trail[1] - planted[1]) * a + (landed[1] - trail[1]) * b
                feet[leg] = (x, max(0.0, z), 55 * a * (1 - b))
            else:
                tuck = (jx + 0.05, jz - 0.27)
                reach = (jx + 0.3, jz - 0.32)
                strike = (0.26 + (0.015 if s > 0 else -0.015), 0.0)
                a, b, c = curve(t, (0, 0), (2.5, 1)), curve(t, (3, 0), (6, 1)), curve(t, (6, 0), (8, 1))
                x = home[leg][0] + (tuck[0] - home[leg][0]) * a + (reach[0] - tuck[0]) * b + (strike[0] - reach[0]) * c
                z = (tuck[1]) * a + (reach[1] - tuck[1]) * b + (strike[1] - reach[1]) * c
                feet[leg] = (x, max(0.0, z), 60 * a - 95 * b + 35 * c)
        return lynx_assemble(body, feet, neck=k((0, 12), (3, -4), (8, 24), (12, 30)), head=k((0, -4), (3, -10), (6, -6), (8, 40), (12, 48)),
                             jaw=k((0, 0), (3, 22), (6, 38), (7.3, 34), (8, 2), (12, 4)), ears=k((0, 16), (3, -35), (12, -30)),
                             tail=(k((0, -22), (3, 10), (8, 0), (12, -20)), 0))
    if clip == "Pounce_Recover":
        # Exposed: it stays stretched low over the catch with its head down, shaking it, broadside and slow; then it
        # gathers its hind paws forward one at a time, rises and settles back into the idle stance.
        start = (-0.06, -0.12, 8, 2)
        rise = curve(t, (7, 0), (19, 1))
        body = tuple(a + (0 - a) * rise for a in start)
        feet = {}
        for leg, kind, s in LYNX_LEGS:
            if kind == "H":
                a, b = (8, 12) if s > 0 else (11, 15)
                p = curve(t, (a, 0), (b, 1))
                feet[leg] = (-0.36 + (LYNX_HOME["H"] + 0.36) * p, 0.06 * math.sin(math.pi * p), 40 * math.sin(math.pi * p))
            else:
                a, b = (14, 16.5) if s > 0 else (16, 18.5)
                p = curve(t, (a, 0), (b, 1))
                x0 = 0.26 + (0.015 if s > 0 else -0.015)
                feet[leg] = (x0 + (LYNX_HOME["F"] - x0) * p, 0.035 * math.sin(math.pi * p), 30 * math.sin(math.pi * p))
        shake = math.sin(2 * math.pi * t / 3) * curve(t, (0, 0), (1, 1), (6, 1), (7.5, 0))
        return lynx_assemble(body, feet, neck=30 * (1 - rise) - 4 * rise, head=48 + (-2 - 48) * rise, yaw=14 * shake, jaw=4 * (1 - rise),
                             ears=-30 * (1 - curve(t, (10, 0), (18, 1))), tail=(-20 * (1 - rise) - 8 * rise, 6 * shake))
    if clip == "Hit":
        jolt = curve(t, (0, 0), (2, 1), (8, 0))
        return lynx_assemble((-0.04 * jolt, 0.015 * jolt, -5 * jolt, -4 * jolt), home, roll=7 * jolt, neck=-8 * jolt, head=-20 * jolt,
                             yaw=16 * jolt, jaw=18 * jolt, ears=-35 * jolt, tail=(15 * jolt, 0))
    # Death: flinches up with a snarl, the hind legs buckle, then it rolls onto its right side and lies still.
    flinch = curve(t, (0, 0), (3, 1), (8, 0))
    buckle = curve(t, (5, 0), (12, 1))
    fall = curve(t, (10, 0), (22, 1))
    settle = curve(t, (22, 0), (24.5, 1), (27, 0))
    roll = 86 * fall - 3 * settle
    # The body rides up over its folding legs mid-roll so nothing digs into the ground.
    body = (-0.03 * flinch, 0.02 * flinch - 0.16 * buckle * (1 - fall) - 0.39 * fall + 0.24 * math.sin(math.pi * fall) ** 1.5 + 0.012 * settle, -6 * flinch - 12 * buckle * (1 - fall), -4 * flinch)
    feet = {leg: (LYNX_HOME[kind], 0.0, 0.0) for leg, kind, _ in LYNX_LEGS}
    relax = {"F": (30, -38, 25), "H": (-25, 35, 30), "FR": (45, -85, 40), "HR": (-50, 95, 40)}  # the lower legs fold in
    return lynx_assemble(body, feet, roll=roll, neck=-14 * flinch + 8 * fall, head=None, yaw=10 * flinch, jaw=30 * flinch + 10 * fall,
                         ears=-35 * flinch - 10 * fall, tail=(10 * flinch - 12 * fall, 0), relax=relax, relaxed=fall)


ADDER_PALETTE = {"scale": (0.47, 0.43, 0.33), "zig": (0.07, 0.06, 0.05), "belly": (0.2, 0.2, 0.2), "eye": (0.72, 0.2, 0.1),
                 "mouth": (0.78, 0.5, 0.5), "tongue": (0.12, 0.05, 0.06), "fang": (0.92, 0.9, 0.82)}
# The adder's spine: ADDER_SEGMENTS equal bones running back from the neck joint at ADDER_NECK_X, with the head forward
# of it. The body's radius along its length (metres from the neck); it lies slightly flattened on the ground.
ADDER_SEGMENTS, ADDER_SEG, ADDER_NECK_X, ADDER_FLAT = 14, 0.093, 0.62, 0.85
ADDER_LENGTH = ADDER_SEGMENTS * ADDER_SEG


def adder_radius(s):
    return curve(s, (0.0, 0.021), (0.12, 0.024), (0.45, 0.037), (0.85, 0.036), (1.06, 0.026), (ADDER_LENGTH, 0.004))


def adder_rest():
    """Spine joints (neck first) at rest: lying straight back along -X."""
    return [Vector((ADDER_NECK_X - i * ADDER_SEG, 0, ADDER_FLAT * adder_radius(i * ADDER_SEG))) for i in range(ADDER_SEGMENTS + 1)]


ADDER_REST = adder_rest()


def adder_body(r, rings=82, around=14):
    """The body as one smooth tube along the rest spine, each ring weighted between the two nearest spine bones, with
    the dark dorsal zigzag, the lateral spots and the belly as face materials."""
    bm, deform = r.bm, r.deform
    group = {name: r.groups.index(name) for name in r.groups}
    ring_verts = []
    for k in range(rings + 1):
        s = ADDER_LENGTH * k / rings
        rad = adder_radius(s)
        centre = Vector((ADDER_NECK_X - s, 0, ADDER_FLAT * rad))
        c = s / ADDER_SEG - 0.5  # position in bone-centre units
        i0 = min(max(int(math.floor(c)), 0), ADDER_SEGMENTS - 1)
        i1 = min(i0 + 1, ADDER_SEGMENTS - 1)
        w1 = min(max(c - i0, 0.0), 1.0) if i1 != i0 else 0.0
        ring = []
        for j in range(around):
            a = 2 * math.pi * j / around
            v = bm.verts.new(centre + Vector((0, rad * math.sin(a), ADDER_FLAT * rad * math.cos(a))))
            v[deform][group[f"Spine{i0 + 1}"]] = 1 - w1
            if w1 > 0:
                v[deform][group[f"Spine{i1 + 1}"]] = w1
            ring.append(v)
        ring_verts.append(ring)
    period = 0.075
    for k in range(rings):
        s = ADDER_LENGTH * (k + 0.5) / rings
        zig = 0.55 * (1 - 4 * abs((s / period) % 1.0 - 0.5))  # triangle wave, radians either side of the spine
        for j in range(around):
            a = 2 * math.pi * (j + 0.5) / around
            a = (a + math.pi) % (2 * math.pi) - math.pi  # 0 on top, +-pi underneath
            face = bm.faces.new((ring_verts[k][j], ring_verts[k][(j + 1) % around], ring_verts[k + 1][(j + 1) % around], ring_verts[k + 1][j]))
            if abs(a) > 2.3:
                key = "belly"
            elif s > 0.03 and abs(a - zig) < 0.36:
                key = "zig"
            elif 0.06 < s < 1.2 and abs(abs(a) - 1.45) < 0.2 and (s / period + (0.5 if a > 0 else 0.0)) % 1.0 < 0.4:
                key = "zig"  # flank spots between the zigzag's points
            else:
                key = "scale"
            face.material_index = r.index[key]
    for k, (end, s) in enumerate(((ring_verts[0], 0.0), (ring_verts[-1], ADDER_LENGTH))):
        tip = bm.verts.new(Vector((ADDER_NECK_X - s - (0.012 if k else 0.0), 0, ADDER_FLAT * adder_radius(s))))
        tip[deform][group["Spine1" if k == 0 else f"Spine{ADDER_SEGMENTS}"]] = 1.0
        for j in range(around):
            a, b = end[j], end[(j + 1) % around]
            face = bm.faces.new((a, tip, b) if k == 0 else (b, tip, a))
            face.material_index = r.index["scale"]


def build_adder(collection):
    rest = ADDER_REST
    n, h = rest[0], ADDER_FLAT * adder_radius(0.0)
    bones = [(f"Spine{i + 1}", tuple(rest[i]), tuple(rest[i + 1]), f"Spine{i}" if i else None) for i in range(ADDER_SEGMENTS)]
    bones += [("Head", tuple(n), (n.x + 0.06, 0, h), "Spine1"), ("Jaw", (n.x + 0.005, 0, h - 0.008), (n.x + 0.06, 0, h - 0.012), "Head"),
              ("Tongue", (n.x + 0.03, 0, h - 0.004), (n.x + 0.07, 0, h - 0.004), "Head")]
    r = Rig("Adder", ADDER_PALETTE, bones)
    adder_body(r)
    x = n.x
    # A broad, flat, slightly triangular viper head over the neck, with the dark crown mark and eye stripe.
    r.ellipsoid("Head", "scale", (x + 0.03, 0, h + 0.004), (0.045, 0.03, 0.017), segments=10, rings=5)
    r.ellipsoid("Head", "scale", (x + 0.062, 0, h + 0.0), (0.018, 0.019, 0.012), segments=7, rings=4)  # snout
    r.ellipsoid("Head", "mouth", (x + 0.035, 0, h - 0.008), (0.035, 0.022, 0.005), segments=7, rings=3)
    r.ellipsoid("Jaw", "belly", (x + 0.033, 0, h - 0.013), (0.038, 0.022, 0.006), segments=8, rings=3)
    for s in (1, -1):
        r.ellipsoid("Head", "zig", (x + 0.02, s * 0.012, h + 0.019), (0.022, 0.006, 0.003), rotation=(0, 0, s * 0.5), segments=5, rings=3)  # crown V
        r.ellipsoid("Head", "zig", (x + 0.012, s * 0.026, h + 0.004), (0.03, 0.006, 0.006), rotation=(0, 0, s * -0.2), segments=5, rings=3)  # eye stripe
        r.ellipsoid("Head", "eye", (x + 0.045, s * 0.022, h + 0.01), (0.008, 0.006, 0.007), segments=5, rings=3)
        r.tube("Head", "fang", (x + 0.06, s * 0.009, h - 0.006), (x + 0.064, s * 0.009, h - 0.02), 0.0025, 0.0006, 4)
        r.tube("Tongue", "tongue", (x + 0.06, 0, h - 0.004), (x + 0.075, s * 0.006, h - 0.004), 0.0018, 0.0008, 4)  # fork
    r.tube("Tongue", "tongue", (x + 0.025, 0, h - 0.004), (x + 0.06, 0, h - 0.004), 0.0025, 0.0018, 4)
    return r.finish(collection)


def frame_of(direction, up):
    d = direction.normalized()
    side = up.cross(d)
    side = side.normalized() if side.length > 1e-6 else Vector((0, 1, 0))
    return Matrix((d, side, d.cross(side))).transposed()  # columns: along, side, up


def adder_assemble(points, head=None, roll=0.0, twist=0.0, jaw=0.0, tongue=0.0, flick=0.0):
    """The adder's pose from its spine joints (neck first, armature space): the neck bone set by a look-at frame (rolled
    ``roll`` degrees, then ``twist`` more spread down the body), every later bone by parallel transport, so a coil or a
    roll never flips the pattern. ``head`` is the snout's world direction (default: along the neck)."""
    pose = {"Spine1": [("loc", tuple(points[0] - ADDER_REST[0]))]}
    world, parent = [], None
    for i in range(ADDER_SEGMENTS):
        rest_dir = ADDER_REST[i + 1] - ADDER_REST[i]
        new_dir = points[i + 1] - points[i]
        if parent is None:
            spin = Quaternion(new_dir.normalized(), math.radians(roll))
            w = (spin.to_matrix() @ frame_of(new_dir, Vector((0, 0, 1))) @ frame_of(rest_dir, Vector((0, 0, 1))).inverted()).to_quaternion()
        else:
            moved = parent @ rest_dir
            w = moved.rotation_difference(new_dir) @ parent
            if twist:
                w = Quaternion(new_dir.normalized(), math.radians(twist / ADDER_SEGMENTS)) @ w
        local = (parent.inverted() @ w) if parent is not None else w
        axis, angle = local.to_axis_angle()
        pose.setdefault(f"Spine{i + 1}", []).append((tuple(axis), math.degrees(angle)))
        world.append(w)
        parent = w
    neck = world[0]
    snout = neck @ Vector((1, 0, 0)) if head is None else Vector(head)
    rest_head = Vector((1, 0, 0))
    w_head = (neck @ rest_head).rotation_difference(snout) @ neck
    axis, angle = (neck.inverted() @ w_head).to_axis_angle()
    pose["Head"] = [(tuple(axis), math.degrees(angle))]
    pose["Jaw"] = [(Y, jaw)]
    pose["Tongue"] = [("loc", (tongue, 0, 0)), (Z, flick)]
    return pose


def adder_ground(points):
    """Rest each joint on the ground at its body radius."""
    return [Vector((p.x, p.y, ADDER_FLAT * adder_radius(i * ADDER_SEG))) for i, p in enumerate(points)]


def adder_turtle(start, heading, turns):
    """Joints on the ground from the neck back: each bone ADDER_SEG long, its heading (degrees about +Z, 180 = straight
    back) turned by ``turns[i]``."""
    points, h = [Vector(start)], heading
    for i in range(ADDER_SEGMENTS):
        h += turns[i]
        a = math.radians(h)
        points.append(points[-1] + ADDER_SEG * Vector((math.cos(a), math.sin(a), 0)))
    return points


def adder_raise(points, heights, anchor):
    """Raise joints ``0 .. anchor - 1`` by ``heights`` (neck first) above the ground, working forward from the joint
    ``anchor``, which stays put: each bone keeps its length, so a raised neck draws the head back along the body."""
    out = [Vector(p) for p in points]
    for i in range(anchor - 1, -1, -1):
        z = ADDER_FLAT * adder_radius(i * ADDER_SEG) + (heights[i] if i < len(heights) else 0.0)
        flat = (points[i] - points[i + 1]).to_2d()
        dz = z - out[i + 1].z
        run = math.sqrt(max(ADDER_SEG * ADDER_SEG - dz * dz, 1e-6))
        step = flat.normalized() * run
        out[i] = Vector((out[i + 1].x + step.x, out[i + 1].y + step.y, z))
    return out


ADDER_SLITHER = {"wavelength": 0.46, "amplitude": 0.065}


def adder_slither(u):
    """Lateral undulation: the joints lie on one fixed sine path in the world and slide along it, so with the root
    moving forward a wavelength per loop every part of the body follows the path the head took."""
    lam, amp, ds = ADDER_SLITHER["wavelength"], ADDER_SLITHER["amplitude"], 0.002
    top = ADDER_NECK_X + lam + 0.1
    pts = [Vector((top - i * ds, amp * math.sin(2 * math.pi * (top - i * ds) / lam), 0)) for i in range(int((lam + 1.9) / ds))]
    arc = [0.0]
    for a, b in zip(pts, pts[1:]):
        arc.append(arc[-1] + (a - b).length)
    neck_index, one_wave = round((lam + 0.1) / ds), round(0.1 / ds)
    per = arc[neck_index] - arc[one_wave]
    joints = []
    for i in range(ADDER_SEGMENTS + 1):
        target = arc[neck_index] - per * u + i * ADDER_SEG
        j = min(bisect.bisect_right(arc, target) - 1, len(arc) - 2)
        p = pts[j].lerp(pts[j + 1], (target - arc[j]) / (arc[j + 1] - arc[j]))
        joints.append(Vector((p.x - lam * u, p.y, 0)))
    return adder_ground(joints)


def adder_coil():
    """The resting coil: the body spirals out flat on the ground, rings a body's width apart, and the neck rises from
    the inner ring to hold the head over the coil, facing forward."""
    turns, radius = [0.0, 40.0], 0.11
    for _ in range(2, ADDER_SEGMENTS):
        turns.append(math.degrees(ADDER_SEG / radius))
        radius += 0.096 * ADDER_SEG / (2 * math.pi * radius)
    pts = adder_ground(adder_turtle(Vector((0.1, -0.1, 0.0)), 180.0, turns))
    return adder_raise(pts, [0.15, 0.085, 0.025], 3)


# The warning posture's horizontal bends (degrees per bone, neck first). Joint ADDER_ANCHOR and everything behind it
# stay where they are through the warning, the strike and the recovery.
ADDER_BEND = (0.0, 18.0, 22.0, 14.0, -30.0, -40.0, -38.0, -20.0, 22.0, 30.0, 24.0, 12.0, 0.0, 0.0)
ADDER_ANCHOR = 8
ADDER_WARN = adder_ground(adder_turtle(Vector((0.12, 0.0, 0.0)), 180.0, ADDER_BEND))


def adder_warn(sway=0.0, coil=0.0, strike=0.0):
    """The forebody raised in an S, head level and forward, the rest lying in a horizontal S behind. ``coil`` raises it
    and draws the head back (the strike's cock); ``strike`` (0..1) straightens the forebody forward and down along the
    ground from the anchored joint; ``sway`` (degrees) swings the raised part side to side."""
    a = ADDER_ANCHOR
    heading = 180.0 + sum(ADDER_BEND[:a + 1])
    total = sum(ADDER_BEND[1:a + 1])
    turns = [(1 - strike) * ADDER_BEND[i] + strike * total / a for i in range(a + 1)]
    turns[1] += sway
    turns[3] -= sway
    pts = [Vector(p) for p in ADDER_WARN]
    for i in range(a - 1, -1, -1):
        heading -= turns[i + 1]
        h = math.radians(heading)
        pts[i] = pts[i + 1] - ADDER_SEG * Vector((math.cos(h), math.sin(h), 0))
    lift = (0.2 + 0.04 * coil, 0.25 + 0.04 * coil, 0.17 + 0.02 * coil, 0.075, 0.018)
    heights = [v * (1 - strike) for v in lift]
    heights[0] += 0.035 * strike  # the struck head stays just off the ground
    return adder_raise(adder_ground(pts), heights, a)
def adder_pose(clip, u):
    t = u * CLIP_FRAMES["marsh-adder"][clip]
    if clip == "Idle_Coil_Loop":
        flicks = sum(curve(u, (c - 0.02, 0), (c, 1), (c + 0.02, 0)) for c in (0.3, 0.35, 0.4, 0.76, 0.81))
        pts = adder_coil()
        pts[0] = pts[0] + Vector((0.004 * wave(u, 1), 0.01 * wave(u, 1, 0.25), 0.003 * wave(u, 2)))
        look = curve(u, (0.45, 0), (0.52, 1), (0.66, 1), (0.72, 0))
        return adder_assemble(pts, head=(math.cos(math.radians(25 * look)), math.sin(math.radians(25 * look)), -0.05), tongue=0.03 * flicks,
                              flick=10 * wave(u, 24) * flicks)
    if clip == "Slither_Loop":
        pts = adder_slither(u)
        direction = (pts[0] - pts[2]).normalized().lerp(Vector((1, 0, 0)), 0.5)
        direction.z = -0.05
        flick = curve(u, (0.5, 0), (0.55, 1), (0.62, 0))
        return adder_assemble(pts, head=tuple(direction), tongue=0.03 * flick, flick=12 * wave(u, 12) * flick)
    if clip == "Warn_Hiss_Loop":
        sway = 7 * wave(u, 1)
        hiss = max(0.0, wave(u, 2, -0.1)) ** 0.7
        pts = adder_warn(sway=sway, coil=0.25 + 0.15 * hiss)
        return adder_assemble(pts, head=(1, 0.1 * wave(u, 1), -0.08), jaw=8 + 34 * hiss, tongue=0.035 * (1 - hiss) * max(0.0, wave(u, 4)),
                              flick=10 * wave(u, 16))
    if clip == "Strike":
        # Cocks back for two frames, then the S whips straight: the head shoots forward and down, the jaw gaping to the
        # bite at 5 (contact), and the body ends stretched along the ground.
        coil = curve(t, (0, 0.25), (2, 1), (3, 1), (4, 0))
        strike = curve(t, (2, 0), (5, 1))
        pts = adder_warn(coil=coil, strike=strike)
        jaw = curve(t, (0, 8), (2, 30), (4, 70), (4.7, 70), (5.2, 10), (10, 6))
        return adder_assemble(pts, head=(1, 0, -0.08 - 0.12 * strike), jaw=jaw)
    if clip == "Strike_Recover":
        # Exposed: lies stretched out with its head down for a beat, then slowly gathers the S back up into the warning
        # posture it started from.
        back = curve(t, (6, 0), (19, 1))
        pts = adder_warn(coil=0.25 * back, strike=1 - back)
        return adder_assemble(pts, head=(1, 0, -0.2 + 0.12 * back), jaw=6 + 2 * back)
    if clip == "Hit":
        jolt = curve(t, (0, 0), (2, 1), (8, 0))
        pts = adder_warn(sway=-14 * jolt, coil=0.25 + 0.6 * jolt)
        return adder_assemble(pts, head=(1, -0.3 * jolt, -0.08 + 0.3 * jolt), jaw=8 + 40 * jolt, roll=12 * jolt)
    # Death: writhes, rolls belly-up along its length and goes limp, stretched out.
    thrash = curve(t, (0, 0), (2, 1), (12, 1), (18, 0))
    writhe = math.sin(2 * math.pi * t / 6) * thrash
    fall = curve(t, (4, 0), (20, 1))
    pts = adder_warn(sway=22 * writhe, coil=0.25 * (1 - fall), strike=fall * 0.85)
    for i, p in enumerate(pts):
        p.y += 0.05 * writhe * math.sin(i * 0.9) * (1 - fall)
        ground = ADDER_FLAT * adder_radius(i * ADDER_SEG)
        # Rolled, the wider side is down; mid-roll the body rides up a little over its own turning flank.
        p.z = max(p.z * (1 - fall) + ground * fall, ground) + 0.15 * ground * fall + 0.006 * fall + 0.02 * math.sin(math.pi * fall) + 0.014 * thrash
    return adder_assemble(pts, head=(1, 0.2 * writhe, -0.06 + 0.06 * fall), jaw=20 * (1 - fall) + 6, roll=150 * fall, twist=40 * fall)


# ---------------------------------------------------------------- highland ram (#782)

# A blackface hill ram: the farm goat's rig and part shapes (farm_animals.build_goat) as its source, rebuilt stout and low
# with a shaggy cream fleece hanging in a fringe, a black face and legs and heavy horns curling back, down and forward
# around the ears.
RAM_PALETTE = {"wool": (0.8, 0.74, 0.62), "fringe": (0.64, 0.58, 0.47), "face": (0.11, 0.09, 0.08), "muzzle": (0.46, 0.42, 0.38),
               "horn": (0.6, 0.54, 0.43), "hoof": (0.1, 0.08, 0.07), "eye": (0.72, 0.56, 0.22)}
RAM_LEGS = (("FL", 0.24, 1), ("FR", 0.24, -1), ("HL", -0.27, 1), ("HR", -0.27, -1))
RAM_PIVOT, RAM_HIP, RAM_THIGH, RAM_SHIN = (-0.36, 0.6), 0.44, 0.22, 0.22  # the Body bone's head (x, z); the leg bones
RAM_HORN = (0.43, 0.78)  # the horns' curl centre (x, z) beside the head


def ram_horn(s, f):
    """A point on the horn curling round the ear on side ``s`` at ``f`` (0 at the skull, 1 at the tip), and its radius:
    up and back from the poll, swinging out clear of the neck, down behind the ear and forward past the cheek."""
    phi = math.radians(75 + 345 * f)
    r = 0.075 + 0.06 * f
    return Vector((RAM_HORN[0] + r * math.cos(phi), s * (0.06 + 0.15 * (1 - (1 - f) ** 2)), RAM_HORN[1] + r * math.sin(phi))), 0.052 - 0.04 * f


def build_ram(collection):
    hip, knee = RAM_HIP, RAM_HIP - RAM_THIGH
    bones = [("Body", (*RAM_PIVOT[:1], 0, RAM_PIVOT[1]), (0.3, 0, 0.64), None), ("Neck", (0.26, 0, 0.66), (0.42, 0, 0.8), "Body"),
             ("Head", (0.42, 0, 0.8), (0.62, 0, 0.66), "Neck"), ("Tail", (-0.42, 0, 0.64), (-0.48, 0, 0.52), "Body")]
    for leg, x, s in RAM_LEGS:
        bones += [(f"Leg{leg}", (x, s * 0.12, hip), (x, s * 0.12, knee), "Body"), (f"Shin{leg}", (x, s * 0.12, knee), (x, s * 0.12, 0.0), f"Leg{leg}")]
    r = Rig("Ram", RAM_PALETTE, bones)
    r.ellipsoid("Body", "wool", (-0.03, 0, 0.6), (0.45, 0.27, 0.27), segments=12, rings=7)
    r.ellipsoid("Body", "wool", (0.2, 0, 0.6), (0.26, 0.26, 0.27), segments=10, rings=6)
    # The shaggy fringe hanging off the flanks and the tufted back and rump.
    for i in range(9):
        x = -0.38 + i * 0.085
        for s in (1, -1):
            # Two staggered, overlapping rows of uneven locks, so the fringe hangs ragged rather than in a row of beads.
            for row, (dx, dy, z) in enumerate(((0.0, 0.215, 0.44), (0.043, 0.235, 0.49))):
                if row and i == 8:
                    continue
                jitter = math.sin(i * 2.9 + s + 1.3 * row)
                r.ellipsoid("Body", "fringe", (x + dx + 0.012 * jitter, s * (dy + 0.01 * jitter), z + 0.025 * math.sin(i * 1.7 + s + row)),
                            (0.062 + 0.012 * jitter, 0.05, 0.1 + 0.025 * jitter), rotation=(s * 0.3, 0.25 * math.sin(i * 2.3 + row), 0.2 * jitter),
                            segments=6, rings=4)
            if i % 2 == 0:
                wobble = math.sin(i * 1.9 + 2 * s)
                r.ellipsoid("Body", "wool", (x + 0.03 + 0.02 * wobble, s * (0.13 + 0.02 * wobble), 0.8 + 0.01 * wobble), (0.1 + 0.015 * wobble, 0.08, 0.05),
                            rotation=(s * 0.45, 0.2 * wobble, 0.3 * wobble), segments=6, rings=4)
    r.ellipsoid("Body", "fringe", (-0.42, 0, 0.5), (0.1, 0.2, 0.14), segments=7, rings=4)
    r.tube("Neck", "wool", (0.22, 0, 0.62), (0.44, 0, 0.8), 0.16, 0.085, 8)
    r.ellipsoid("Neck", "fringe", (0.32, 0, 0.57), (0.14, 0.15, 0.12), segments=7, rings=4)  # the ruff under the throat
    # The black face, the pale muzzle and the forelock.
    r.ellipsoid("Head", "face", (0.5, 0, 0.79), (0.135, 0.085, 0.09), rotation=(0, 0.55, 0), segments=8, rings=5)
    r.tube("Head", "face", (0.52, 0, 0.765), (0.655, 0, 0.655), 0.07, 0.05, 7)
    r.ellipsoid("Head", "muzzle", (0.66, 0, 0.645), (0.04, 0.046, 0.04), segments=6, rings=4)
    r.ellipsoid("Head", "wool", (0.45, 0, 0.89), (0.075, 0.07, 0.04), segments=6, rings=3)
    for s in (1, -1):
        r.ellipsoid("Head", "eye", (0.565, s * 0.072, 0.8), (0.017, 0.013, 0.015), segments=5, rings=3)
        r.ellipsoid("Head", "face", (0.45, s * 0.12, 0.74), (0.05, 0.02, 0.022), rotation=(s * 0.3, 0, -s * 0.6), segments=6, rings=3)
        # Each horn: tapered segments along the curl, a knuckle at each joint so the bends stay closed.
        steps = 14
        for k in range(steps):
            (a, ra), (b, rb) = ram_horn(s, k / steps), ram_horn(s, (k + 1) / steps)
            r.tube("Head", "horn", tuple(a), tuple(b), ra, rb, 7)
            if k:
                r.ellipsoid("Head", "horn", tuple(a), (ra * 0.97,) * 3, segments=7, rings=3)
    r.ellipsoid("Tail", "wool", (-0.46, 0, 0.58), (0.05, 0.05, 0.09), segments=6, rings=3)
    for leg, x, s in RAM_LEGS:
        y = s * 0.12
        r.tube(f"Leg{leg}", "wool", (x, y, hip + 0.06), (x, y, knee - 0.01), 0.075, 0.055, 7)
        r.ellipsoid(f"Leg{leg}", "wool", (x, y * 0.9, hip + 0.04), (0.12, 0.09, 0.13), segments=8, rings=5)
        r.tube(f"Shin{leg}", "face", (x, y, knee + 0.02), (x, y, 0.045), 0.031, 0.026, 6)
        r.tube(f"Shin{leg}", "hoof", (x, y, 0.05), (x, y, 0.0), 0.029, 0.036, 6)
    armature, mesh = r.finish(collection)
    # Smooth-shaded, so the fleece reads as soft locks instead of faceted stone; the hooves stay crisp.
    hoof = list(RAM_PALETTE).index("hoof")
    for poly in mesh.data.polygons:
        poly.use_smooth = poly.material_index != hoof
    return armature, mesh


def ram_hips(loc, pitch):
    return body_hips(loc, pitch, RAM_PIVOT, RAM_HIP, RAM_LEGS)


def ram_legs(pose, hips, pitch, feet):
    return two_bone_legs(pose, hips, pitch, feet, RAM_THIGH, RAM_SHIN)


def ram_gallop(pose, u, amount=1.0):
    """A bounding gallop: the hind pair then the fore pair."""
    for leg, phase in (("HL", 0.0), ("HR", 0.07), ("FL", 0.5), ("FR", 0.57)):
        pose.setdefault(f"Leg{leg}", []).append((Y, -40 * amount * wave(u, 1, phase)))
        pose.setdefault(f"Shin{leg}", []).append((Y, 55 * amount * max(0.0, wave(u, 1, phase + 0.25))))
    return pose


# The stag's and ram's charges (#782) and the toad's hop (#783): (first frame, contact frame, metres) the consumer moves the root in a straight line
# while the clip gallops or hops in place.
CHARGES = {("stag", "Attack_A"): (8, 15, 2.0), ("highland-ram", "Attack_B"): (6, 13, 1.6), ("bog-toad", "Attack_B"): (6, 14, 0.6),
           ("cave-bat", "Dive_Contact"): (0, 8, 2.4)}


def ram_pose(clip, u):
    t = u * CLIP_FRAMES["highland-ram"][clip]
    if clip == "Idle":
        # Chews the cud, looks slowly round, flicks its tail.
        return {"Body": [("loc", (0, 0, 0.004 * wave(u, 2)))], "Neck": [(Z, 14 * wave(u, 1, 0.1)), (Y, -4 * wave(u, 1))],
                "Head": [(Y, 2.5 * wave(u, 16)), (X, 3 * wave(u, 2, 0.3))], "Tail": [(X, 25 * wave(u, 6) * max(0.0, wave(u, 1)))]}
    if clip == "Walk":
        pose = {"Body": [("loc", (0, 0, 0.012 * abs(wave(u, 1)))), (X, 2 * wave(u, 1))], "Neck": [(Y, 4 * wave(u, 2, 0.25))], "Tail": [(X, 10 * wave(u, 2))]}
        return quad_gait(pose, u, ("HL", "FL", "HR", "FR"), 22, 30)
    if clip == "Eat":
        # Grazes: the forefeet a little forward, the shoulders down and the head in the grass, cropping in short tugs.
        tug = max(0.0, wave(u, 3)) ** 2
        pose = {"Body": [("loc", (0, 0, -0.03)), (Y, 8)], "Neck": [(Y, 70 + 3 * wave(u, 1.5))], "Head": [(Y, 18 - 10 * tug), (Z, 6 * wave(u, 1))],
                "Tail": [(X, 15 * wave(u, 4))]}
        return ram_legs(pose, ram_hips((0, -0.03), 8), 8, {leg: (x + (0.05 if leg[0] == "F" else 0.0), 0.0) for leg, x, _ in RAM_LEGS})
    if clip == "Run":
        pose = {"Body": [("loc", (0, 0, 0.05 * max(0.0, wave(u, 1, 0.1)))), (Y, 6 * wave(u, 1))], "Neck": [(Y, -5 * wave(u, 1, 0.25))], "Tail": [(Y, -20)]}
        return ram_gallop(pose, u)
    if clip == "Alert":
        # The warning: the head drops to present the horns, the weight rocks back, the right forefoot stamps twice and the
        # left once, and a snort shakes the head.
        low = curve(t, (0, 0), (5, 1), (20, 1), (24, 0))
        stamps = {"FR": curve(t, (6, 0), (8, 1), (9.5, 0), (12, 0), (14, 1), (15.5, 0)), "FL": curve(t, (15.5, 0), (17, 1), (18.5, 0))}
        snort = math.sin(2 * math.pi * (t - 18) / 3) * curve(t, (17, 0), (18, 1), (21, 1), (22, 0))
        loc, pitch = (-0.04 * low, -0.025 * low), 4 * low
        pose = {"Body": [("loc", (loc[0], 0, loc[1])), (Y, pitch)], "Neck": [(Y, 28 * low)],
                "Head": [(Y, 38 * low), (Z, 10 * snort), (X, 6 * snort)], "Tail": [(Y, -25 * low)]}
        feet = {leg: (x + 0.05 * stamps.get(leg, 0.0), 0.11 * stamps.get(leg, 0.0)) for leg, x, _ in RAM_LEGS}
        return ram_legs(pose, ram_hips(loc, pitch), pitch, feet)
    if clip == "Attack_A":
        # Rear and butt: the ram rocks back and rears onto its hind legs, forelegs tucked and the head drawn back, then
        # throws its whole weight forward and down so the horns smash in at 11/22, forefeet landing braced a stride ahead,
        # hind legs driving straight behind; it shakes it off and steps back.
        k = lambda *keys: curve(t, (0, 0), *keys, (22, 0))
        rear = curve(t, (0, 0), (2, 0.1), (6.5, 1), (8, 1), (10.5, 0))
        pitch = k((2, 3), (6.5, -36), (8, -36), (10.5, 6), (11, 10), (13, 6), (17, 0))
        loc = (k((2, 0.03), (6.5, -0.08), (8, -0.07), (11, 0.13), (13, 0.11), (18, 0.03)), k((2, -0.02), (6.5, -0.11), (8, -0.11), (11, -0.045), (13, -0.03), (17, 0)))
        pose = {"Body": [("loc", (loc[0], 0, loc[1])), (Y, pitch)],
                "Neck": [(Y, k((2, 6), (6.5, -18), (8, -14), (10.5, 30), (11, 36), (14, 26), (19, 4)))],
                "Head": [(Y, k((6.5, -14), (10.5, 34), (11, 42), (14, 30), (19, 4))), (Z, 10 * math.sin(2 * math.pi * (t - 14) / 3) * curve(t, (13, 0), (14, 1), (17, 1), (18, 0)))],
                "Tail": [(Y, k((3, -40), (16, -40)))]}
        hips = ram_hips(loc, pitch)
        reach = curve(t, (8, 0), (10.5, 1), (15, 1), (19, 0))
        lift = 0.05 * curve(t, (15, 0), (17, 1), (19, 0))
        feet = {}
        for leg, x, _ in RAM_LEGS:
            if leg[0] == "H":
                feet[leg] = (x, 0.0)
            else:
                hx, hz = hips[leg]
                planted = (x + 0.15 * reach, lift)
                feet[leg] = (planted[0] + (hx + 0.02 - planted[0]) * rear, planted[1] + (hz - 0.3 - planted[1]) * rear)
        return ram_legs(pose, hips, pitch, feet)
    if clip == "Attack_B":
        # The short charge: head lowered and a forefoot scrape, a bounding rush with the horns level (the consumer moves the
        # root from 6 to 13), the head driven in at the contact (13/30) with the forelegs braced and the hind legs thrust
        # out, a recoil, and an exposed, dazed head-shaking recovery.
        k = lambda *keys: curve(t, (0, 0), *keys, (30, 0))
        low = curve(t, (0, 0), (4, 1), (13, 1), (16, 0.3), (24, 0))
        rush = curve(t, (5, 0), (6.5, 1), (11.5, 1), (12.5, 0))
        brace = curve(t, (11.5, 0), (13, 1), (16, 1), (20, 0))
        scrape = curve(t, (0.5, 0), (2, 1), (3.5, 0))
        daze = math.sin(2 * math.pi * (t - 17) / 4) * curve(t, (16, 0), (18, 1), (24, 1), (27, 0))
        bound = 0.045 * rush * max(0.0, wave((t - 6) / 7, 1, 0.1))
        loc = (k((4, -0.05), (6, -0.04), (12, 0.03), (13, 0.12), (16, -0.04), (21, 0)), k((4, -0.03), (6, -0.01), (13, -0.02), (16, 0)) + bound)
        pitch = k((4, 4), (12, 5), (13, 9), (16, -4), (21, 0)) + 5 * rush * wave((t - 6) / 7, 1)
        pose = {"Body": [("loc", (loc[0], 0, loc[1])), (Y, pitch), (X, 4 * daze)],
                "Neck": [(Y, 26 * low + 10 * brace - k((15, 0), (16, 12), (20, 0)))],
                "Head": [(Y, 36 * low + 8 * brace - k((15, 0), (16, 16), (20, 0))), (Z, 16 * daze), (X, 8 * daze)],
                "Tail": [(Y, k((2, -35), (22, -35)))]}
        # Feet: planted, the right forefoot scraping, a bounding gallop through the rush, then braced: forefeet a stride
        # ahead, hind feet thrust back.
        feet = {}
        for leg, x, _ in RAM_LEGS:
            phase = {"HL": 0.0, "HR": 0.07, "FL": 0.5, "FR": 0.57}[leg]
            p = ((t - 6) / 7 + phase) % 1
            stride, lift = (0.14 - 0.28 * p / 0.4, 0.0) if p < 0.4 else (-0.14 + 0.28 * (p - 0.4) / 0.6, 0.12 * math.sin(math.pi * (p - 0.4) / 0.6))
            braced = (0.12 if leg[0] == "F" else -0.1) * brace + (-0.04 if leg[0] == "H" else 0.0) * curve(t, (2, 0), (4, 1), (6, 0))
            feet[leg] = (x + loc[0] * rush + stride * rush + braced + (0.06 * scrape if leg == "FR" else 0.0),
                         lift * rush + (0.06 * scrape if leg == "FR" else 0.0))
        return ram_legs(pose, ram_hips(loc, pitch), pitch, feet)
    if clip == "Hit":
        jolt = curve(t, (0, 0), (2, 1), (8, 0))
        return {"Body": [("loc", (-0.05 * jolt, 0, 0.015 * jolt)), (X, 7 * jolt)], "Neck": [(Y, -14 * jolt)], "Head": [(Y, -14 * jolt), (Z, 12 * jolt)],
                "Tail": [(Y, -30 * jolt)]}
    # Death: staggers, the forelegs buckle onto the knees, then a heavy roll onto the right side; lies still.
    fall = curve(t, (10, 0), (21, 1))
    settle = curve(t, (21, 0), (24, 1), (27, 0))
    buckle = curve(t, (3, 0), (10, 1), (21, 0.3))
    roll = math.radians(90 * fall)
    # The spine rolls 0.6 m up: sink it by the lower of its hooves and the fringe hanging off its flank.
    lowest = min(0.6 - 0.12 * math.sin(roll) - 0.6 * math.cos(roll), 0.6 - max(0.3 * math.sin(roll) + 0.2 * math.cos(roll), 0.27))
    pose = {"Body": [("loc", (0, 0, -lowest - 0.02 * buckle * (1 - fall) + 0.02 * settle)), (Y, 4 * buckle * (1 - fall)), (X, 90 * fall - 4 * settle)],
            "Neck": [(Y, curve(t, (0, 0), (4, -20), (12, 20), (24, 10)))], "Head": [(Y, curve(t, (0, 0), (4, -15), (12, 10), (24, 20))), (Z, curve(t, (2, 0), (6, 14), (12, 0)))],
            "Tail": [(Y, curve(t, (0, 0), (24, -10)))]}
    for leg in ("FL", "FR"):
        pose[f"Leg{leg}"] = [(Y, 30 * buckle)]
        pose[f"Shin{leg}"] = [(Y, -60 * buckle + 20 * fall)]
    for leg in ("HL", "HR"):
        pose[f"Leg{leg}"] = [(Y, -15 * fall)]
        pose[f"Shin{leg}"] = [(Y, 15 * fall)]
    return pose


# ---------------------------------------------------------------- badger, river crayfish and bog toad (#783)

# A territorial European badger: low and broad, a grizzled grey coat over black legs and belly, and a white head with a
# black stripe from each ear over the eye to the nose. Its legs are placed by the boar's two-bone solve to their feet.
BADGER_PALETTE = {"fur": (0.34, 0.32, 0.3), "dark": (0.05, 0.045, 0.04), "white": (0.84, 0.82, 0.77), "nose": (0.04, 0.035, 0.035),
                  "claw": (0.7, 0.64, 0.53), "mouth": (0.45, 0.15, 0.14)}
BADGER_LEGS = (("FL", 0.16, 1), ("FR", 0.16, -1), ("HL", -0.2, 1), ("HR", -0.2, -1))
BADGER_PIVOT, BADGER_HIP, BADGER_THIGH, BADGER_SHIN = (-0.3, 0.2), 0.17, 0.085, 0.085  # the Body bone's head (x, z); the leg bones


def build_badger(collection):
    hip, knee = BADGER_HIP, BADGER_HIP - BADGER_THIGH
    bones = [("Body", (BADGER_PIVOT[0], 0, BADGER_PIVOT[1]), (0.18, 0, 0.21), None), ("Head", (0.2, 0, 0.215), (0.44, 0, 0.145), "Body"),
             ("Jaw", (0.3, 0, 0.15), (0.43, 0, 0.125), "Head"), ("Tail", (-0.33, 0, 0.22), (-0.42, 0, 0.2), "Body")]
    for leg, x, s in BADGER_LEGS:
        bones += [(f"Leg{leg}", (x, s * 0.085, hip), (x, s * 0.085, knee), "Body"), (f"Shin{leg}", (x, s * 0.085, knee), (x, s * 0.085, 0.03), f"Leg{leg}"),
                  (f"Paw{leg}", (x, s * 0.085, 0.03), (x + 0.06, s * 0.085, 0.03), f"Shin{leg}")]
    r = Rig("Badger", BADGER_PALETTE, bones)
    r.ellipsoid("Body", "fur", (-0.05, 0, 0.2), (0.31, 0.15, 0.115), segments=12, rings=7)
    r.ellipsoid("Body", "fur", (-0.2, 0, 0.19), (0.16, 0.16, 0.12), segments=10, rings=6)  # the broad rump
    r.ellipsoid("Body", "fur", (0.1, 0, 0.2), (0.14, 0.13, 0.105), segments=10, rings=6)
    r.ellipsoid("Body", "dark", (-0.04, 0, 0.13), (0.28, 0.13, 0.065), segments=10, rings=5)  # black belly and flanks
    for s in (1, -1):
        # Long guard hair hanging low off each flank, so the body reads as a broad, flat wedge close to the ground.
        r.ellipsoid("Body", "fur", (-0.06, s * 0.08, 0.14), (0.29, 0.085, 0.075), rotation=(s * 0.25, 0, 0), segments=10, rings=5)
    r.tube("Head", "white", (0.2, 0, 0.215), (0.43, 0, 0.145), 0.085, 0.028, 8)
    r.ellipsoid("Head", "white", (0.25, 0, 0.2), (0.07, 0.08, 0.068), segments=8, rings=5)  # the cheeks
    r.ellipsoid("Head", "nose", (0.437, 0, 0.143), (0.022, 0.03, 0.02), segments=6, rings=3)
    r.ellipsoid("Head", "mouth", (0.37, 0, 0.128), (0.06, 0.03, 0.012), segments=6, rings=3)
    r.tube("Jaw", "white", (0.3, 0, 0.138), (0.42, 0, 0.122), 0.038, 0.018, 7)
    for s in (1, -1):
        # The stripe runs from behind the ear over the eye down the side of the snout.
        r.tube("Head", "dark", (0.2, s * 0.045, 0.29), (0.32, s * 0.035, 0.235), 0.026, 0.02, 6)
        r.tube("Head", "dark", (0.32, s * 0.035, 0.235), (0.42, s * 0.018, 0.168), 0.02, 0.012, 6)
        r.ellipsoid("Head", "dark", (0.215, s * 0.078, 0.268), (0.02, 0.028, 0.024), segments=6, rings=3)  # ear
        r.ellipsoid("Head", "white", (0.212, s * 0.088, 0.287), (0.016, 0.02, 0.01), segments=5, rings=3)  # its white rim
        r.tube("Head", "claw", (0.41, s * 0.018, 0.135), (0.41, s * 0.018, 0.115), 0.006, 0.002, 4)  # upper canines
        r.tube("Jaw", "claw", (0.4, s * 0.016, 0.12), (0.4, s * 0.016, 0.138), 0.005, 0.002, 4)
    r.ellipsoid("Tail", "fur", (-0.38, 0, 0.21), (0.07, 0.045, 0.035), rotation=(0, 0.35, 0), segments=6, rings=4)
    for leg, x, s in BADGER_LEGS:
        y = s * 0.085
        r.tube(f"Leg{leg}", "dark", (x, y, hip + 0.04), (x, y, knee - 0.005), 0.05, 0.04, 7)
        r.ellipsoid(f"Leg{leg}", "dark", (x, y * 0.9, hip + 0.02), (0.075, 0.055, 0.075), segments=7, rings=4)
        r.tube(f"Shin{leg}", "dark", (x, y, knee + 0.01), (x, y, 0.025), 0.038, 0.032, 6)
        r.ellipsoid(f"Paw{leg}", "dark", (x + 0.022, y, 0.018), (0.045, 0.033, 0.018), segments=6, rings=3)
        # Long digging claws on the forepaws, short ones behind.
        for o in (-0.022, -0.007, 0.008, 0.022):
            length = 0.045 if leg[0] == "F" else 0.022
            r.tube(f"Paw{leg}", "claw", (x + 0.05, y + o, 0.014), (x + 0.05 + length, y + 1.2 * o, 0.004), 0.007, 0.002, 4)
    return r.finish(collection)


def badger_planted(pose, loc, pitch, feet=None, lift=None):
    """Solve every leg to its rest foot plus ``feet[leg]`` (x, z), under the Body moved by ``loc`` (x, z) and pitched."""
    hips = body_hips(loc, pitch, BADGER_PIVOT, BADGER_HIP, BADGER_LEGS)
    targets = {leg: (x + (feet or {}).get(leg, (0.0, 0.0))[0], (feet or {}).get(leg, (0.0, 0.0))[1]) for leg, x, _ in BADGER_LEGS}
    return two_bone_legs(pose, hips, pitch, targets, BADGER_THIGH, BADGER_SHIN)


def badger_pose(clip, u):
    """The clip's pose with every paw kept level (turned back by its leg's whole pitch), so the long claws never dig in;
    the dying badger's paws go limp with its legs."""
    pose = badger_clip(clip, u)
    if clip != "Death":
        body = sum(value for axis, value in pose.get("Body", ()) if axis == Y)
        for leg, _, _ in BADGER_LEGS:
            pitch = body + sum(value for axis, value in pose.get(f"Leg{leg}", []) + pose.get(f"Shin{leg}", []) if axis == Y)
            pose[f"Paw{leg}"] = [(Y, -pitch)]
    return pose


def badger_clip(clip, u):
    t = u * CLIP_FRAMES["badger"][clip]
    if clip == "Idle":
        # Snuffles: the striped head swings low from side to side, the nose working.
        sniff = curve(u, (0.35, 0), (0.45, 1), (0.7, 1), (0.8, 0))
        return {"Body": [("loc", (0, 0, 0.003 * wave(u, 2)))], "Head": [(Z, 16 * wave(u, 1, 0.1) * (1 - sniff) + 6 * sniff * wave(u, 6)), (Y, 16 * sniff + 3 * wave(u, 2))],
                "Jaw": [(Y, 3 * sniff * max(0.0, wave(u, 12)))], "Tail": [(Y, -8 + 6 * wave(u, 2))]}
    if clip == "Walk":
        # A rolling, pigeon-toed waddle, head low.
        pose = {"Body": [("loc", (0, 0, 0.006 * abs(wave(u, 2)))), (X, 4 * wave(u, 1))], "Head": [(Z, -5 * wave(u, 1)), (Y, 6 + 3 * wave(u, 2, 0.25))],
                "Tail": [(Z, 12 * wave(u, 1))]}
        return quad_gait(pose, u, ("HL", "FL", "HR", "FR"), 26, 40)
    if clip == "Eat":
        # Digs: snout down at the earth while the forepaws scrape it back under the belly in turn.
        loc, pitch = (0.0, -0.01), 5
        pose = {"Body": [("loc", (0, 0, loc[1])), (Y, pitch)], "Head": [(Y, 8 + 4 * wave(u, 6)), (Z, 8 * wave(u, 1))], "Jaw": [(Y, 5 * max(0.0, wave(u, 6)))],
                "Tail": [(Y, -18)]}
        feet = {}
        for leg, phase in (("FL", 0.0), ("FR", 0.5)):
            theta = 2 * math.pi * (4 * u + phase)
            feet[leg] = (0.03 - 0.05 * math.cos(theta), 0.035 * max(0.0, math.sin(theta)))
        return badger_planted(pose, loc, pitch, feet)
    if clip == "Run":
        # A scurrying bound, the hind pair then the fore pair, the low back rocking over them.
        # The Body pivots at the rump, so a nose-down pitch lifts the body by the forelegs' drop.
        pitch = 6 * wave(u, 1)
        pose = {"Body": [("loc", (0, 0, 0.025 * max(0.0, wave(u, 1, 0.1)) + 0.46 * math.sin(math.radians(max(0.0, pitch))))), (Y, pitch)],
                "Head": [(Y, -5 * wave(u, 1, 0.25))], "Tail": [(Y, -20)]}
        for leg, phase in (("HL", 0.0), ("HR", 0.07), ("FL", 0.5), ("FR", 0.57)):
            pose[f"Leg{leg}"] = [(Y, -42 * wave(u, 1, phase))]
            pose[f"Shin{leg}"] = [(Y, 55 * max(0.0, wave(u, 1, phase + 0.25)))]
        return pose
    if clip == "Alert":
        # The defensive crouch: it drops low on its haunches with the striped head low and forward, the back hunched and
        # bristling, growling with the jaw open; twice it bluffs forward and stamps both forepaws, then holds its ground.
        low = curve(t, (0, 0), (4, 1), (20, 1), (24, 0))
        bluff = curve(t, (7, 0), (9, 1), (11, 0), (13, 0), (15, 1), (17, 0))
        stamp = curve(t, (7, 0), (8, 1), (9, 0), (13, 0), (14, 1), (15, 0))
        growl = low * (0.6 + 0.4 * math.sin(2 * math.pi * t / 2.5))
        loc = (-0.025 * low + 0.05 * bluff, -0.03 * low + 0.015 * bluff)
        pitch = 4 * low - 3 * bluff
        pose = {"Body": [("loc", (loc[0], 0, loc[1])), (Y, pitch)], "Head": [(Y, 2 * low - 8 * bluff), (Z, 12 * wave(t / 24, 1.5) * low)],
                "Jaw": [(Y, 12 * growl + 10 * bluff)], "Tail": [(Y, -40 * low)]}
        return badger_planted(pose, loc, pitch, {"FL": (0.05 * bluff, 0.04 * stamp), "FR": (0.05 * bluff, 0.04 * stamp)})
    if clip == "Attack_A":
        # Quick bite: it gathers back with the jaw opening, then darts in low and the jaw snaps shut at 7/16, with a
        # worrying shake of the head before it backs off.
        k = lambda *keys: curve(t, (0, 0), *keys, (16, 0))
        shake = math.sin(2 * math.pi * (t - 7) / 2.5) * curve(t, (7, 0), (8, 1), (10, 1), (11.5, 0))
        loc = (k((4, -0.06), (7, 0.14), (10, 0.12), (13, 0.03)), k((4, -0.02), (6, 0.01), (7, -0.005), (10, -0.01)))
        pitch = k((4, -10), (7, 4), (10, 3))
        pose = {"Body": [("loc", (loc[0], 0, loc[1])), (Y, pitch), (Z, k((4, -8), (7, 5)))],
                "Head": [(Y, k((4, -28), (7, 10), (10, 6))), (Z, 18 * shake)], "Jaw": [(Y, k((2, 10), (5, 38), (6.3, 40), (7, 0), (10, 0)))],
                "Tail": [(Y, k((3, -35), (12, -35)))]}
        step = curve(t, (4, 0), (7, 1), (11, 1), (14, 0))
        lift = 0.035 * (curve(t, (4, 0), (5.5, 1), (7, 0)) + curve(t, (11, 0), (12.5, 1), (14, 0)))
        hind = curve(t, (4.5, 0), (7, 1), (11, 1), (14, 0))
        return badger_planted(pose, loc, pitch, {"FL": (0.16 * step, lift), "FR": (0.15 * step, lift), "HL": (0.09 * hind, 0.03 * curve(t, (4.5, 0), (5.8, 1), (7, 0))),
                                                 "HR": (0.09 * hind, 0.03 * curve(t, (5, 0), (6.3, 1), (7.5, 0)))})
    if clip == "Attack_B":
        # Claw rake: it rocks back and rears off its forepaws, the right paw cocked out wide, then drives down and forward,
        # the right claws raking in across the front at 11/22 as the body twists behind them, the left paw slamming down
        # after and the jaw snapping; it settles back.
        k = lambda *keys: curve(t, (0, 0), *keys, (22, 0))
        pitch = k((3, 3), (7, -32), (9, -34), (11, 6), (14, 4), (18, 0))
        loc = (k((3, 0.02), (7, -0.05), (9, -0.05), (11, 0.07), (14, 0.06), (19, 0.01)), k((3, -0.02), (7, 0.0), (11, -0.01), (14, -0.01)))
        pose = {"Body": [("loc", (loc[0], 0, loc[1])), (Y, pitch), (Z, k((7, -8), (11, 10), (14, 8)))],
                "Head": [(Y, k((7, -10), (11, 4), (13, 6), (17, 2))), (Z, k((7, 8), (11, -10), (14, -6)))],
                "Jaw": [(Y, k((5, 20), (9, 30), (11, 18), (13, 24), (14.5, 0)))], "Tail": [(Y, k((3, -40), (16, -40)))]}
        hips = body_hips(loc, pitch, BADGER_PIVOT, BADGER_HIP, BADGER_LEGS)
        feet = {}
        for leg, x, _ in BADGER_LEGS:
            if leg[0] == "H":
                feet[leg] = (0.0, 0.0)
                continue
            land = 11 if leg == "FR" else 13
            tuck = curve(t, (1, 0), (6, 1), (land - 2, 1), (land, 0))
            hx, hz = hips[leg]
            planted = (0.11 * curve(t, (land - 2, 0), (land, 1), (16, 1), (20, 0)), 0.03 * curve(t, (16, 0), (18, 1), (20, 0)))
            feet[leg] = (planted[0] + (hx - x + 0.03 - planted[0]) * tuck, planted[1] + (hz - 0.09 - planted[1]) * tuck)
        pose = badger_planted(pose, loc, pitch, feet)
        pose["LegFR"].append((X, k((7, -45), (9, -50), (11, 0), (12, 14), (15, 0))))
        return pose
    if clip == "Hit":
        jolt = curve(t, (0, 0), (2, 1), (8, 0))
        pose = {"Body": [("loc", (-0.04 * jolt, 0, 0.01 * jolt)), (X, 6 * jolt)], "Head": [(Y, -16 * jolt), (Z, 14 * jolt)], "Jaw": [(Y, 20 * jolt)],
                "Tail": [(Y, -30 * jolt)]}
        return badger_planted(pose, (-0.04 * jolt, 0.01 * jolt), 0)
    # Death: a last snarl, the legs buckle and it rolls heavily onto its right side; lies still.
    fall = curve(t, (9, 0), (21, 1))
    settle = curve(t, (21, 0), (24, 1), (27, 0))
    buckle = curve(t, (2, 0), (9, 1), (21, 0.3))
    flinch = curve(t, (0, 0), (2, 1), (7, 0))
    roll = math.radians(90 * fall)
    lowest = min(0.2 - 0.085 * math.sin(roll) - 0.2 * math.cos(roll), 0.2 - math.hypot(0.16 * math.sin(roll), 0.135 * math.cos(roll)))
    pose = {"Body": [("loc", (0, 0, -lowest + 0.012 * settle)), (Y, 5 * buckle * (1 - fall) - 8 * flinch), (X, 90 * fall - 4 * settle)],
            "Head": [(Y, curve(t, (0, 0), (3, -25), (10, 0), (24, 8))), (Z, curve(t, (2, 0), (6, 16), (12, 0)))],
            "Jaw": [(Y, curve(t, (0, 0), (3, 32), (10, 12), (24, 8)))], "Tail": [(Y, curve(t, (0, 0), (24, -10)))]}
    for leg in ("FL", "FR"):
        pose[f"Leg{leg}"] = [(Y, 30 * buckle)]
        pose[f"Shin{leg}"] = [(Y, -60 * buckle + 20 * fall)]
    for leg in ("HL", "HR"):
        pose[f"Leg{leg}"] = [(Y, -15 * fall)]
        pose[f"Shin{leg}"] = [(Y, 15 * fall)]
    return pose


# A giant river crayfish: a broad, dull olive-brown carapace, a five-part segmented tail ending in the fan, long whip
# antennae, two differentiated claws (the right a heavy crusher, the left a slimmer cutter) whose outer finger opens, and
# four pairs of walking legs placed each frame by the spider's two-bone solve, so planted feet stay planted.
CRAYFISH_PALETTE = {"shell": (0.3, 0.25, 0.17), "dark": (0.12, 0.1, 0.075), "claw": (0.4, 0.22, 0.13), "tip": (0.72, 0.58, 0.4),
                    "belly": (0.58, 0.48, 0.34), "eye": (0.03, 0.03, 0.03)}
# Per walking-leg pair, front to back: degrees from forward, attachment x, horizontal reach to the foot, knee height.
CRAYFISH_LEGS = ((60, 0.1, 0.19, 0.16), (80, 0.05, 0.2, 0.17), (100, 0.0, 0.19, 0.17), (120, -0.05, 0.17, 0.15))
CRAYFISH_PIVOT = Vector((-0.1, 0, 0.15))  # the Body bone's head
CRAYFISH_CLAWS = {"L": (1, 1.1), "R": (-1, 1.6)}  # side and size: the right is the heavy crusher
CRAYFISH_HAND_Y = 0.13  # the claws are held forward, this far out from the midline


def crayfish_hand(size):
    """A claw of ``size``: the palm's radii, where its fingers start and where they end (x). The crusher is broad and short
    fingered, the cutter slimmer with longer fingers."""
    palm = (0.08 + 0.02 * size, 0.035 * size, 0.025 * size)
    fingers = 0.31 + 1.5 * palm[0]
    return palm, fingers, fingers + 0.2 - 0.03 * size


def crayfish_rest():
    legs = {}
    for i, (angle, x, reach, knee) in enumerate(CRAYFISH_LEGS, 1):
        a = math.radians(angle)
        for side, s in (("L", 1), ("R", -1)):
            d = Vector((math.cos(a), s * math.sin(a), 0))
            attach = Vector((x, s * 0.06, 0.1))
            legs[f"{side}{i}"] = (d, attach, attach + d * reach * 0.45 + Vector((0, 0, knee - 0.1)), Vector((x, s * 0.06, 0)) + d * reach)
    return legs


CRAYFISH_REST = crayfish_rest()


def build_crayfish(collection):
    bones = [("Body", tuple(CRAYFISH_PIVOT), (0.22, 0, 0.16), None),
             ("Tail1", (-0.12, 0, 0.15), (-0.23, 0, 0.14), "Body"), ("Tail2", (-0.23, 0, 0.14), (-0.33, 0, 0.12), "Tail1"),
             ("Tail3", (-0.33, 0, 0.12), (-0.42, 0, 0.1), "Tail2"), ("Fan", (-0.42, 0, 0.1), (-0.52, 0, 0.08), "Tail3")]
    for side, (s, size) in CRAYFISH_CLAWS.items():
        palm, fingers, tip = crayfish_hand(size)
        bones += [(f"Antenna{side}", (0.22, s * 0.035, 0.19), (0.4, s * 0.12, 0.23), "Body"),
                  (f"Arm{side}", (0.17, s * 0.07, 0.13), (0.31, s * CRAYFISH_HAND_Y, 0.15), "Body"),
                  (f"Hand{side}", (0.31, s * CRAYFISH_HAND_Y, 0.15), (tip, s * CRAYFISH_HAND_Y, 0.15), f"Arm{side}"),
                  (f"Finger{side}", (fingers, s * (CRAYFISH_HAND_Y + 0.6 * palm[1]), 0.15), (tip, s * (CRAYFISH_HAND_Y + 0.01), 0.15), f"Hand{side}")]
    for leg, (_, attach, knee, foot) in CRAYFISH_REST.items():
        bones += [(f"Leg{leg}", tuple(attach), tuple(knee), "Body"), (f"Shin{leg}", tuple(knee), tuple(foot), f"Leg{leg}")]
    r = Rig("Crayfish", CRAYFISH_PALETTE, bones)
    r.ellipsoid("Body", "shell", (0.06, 0, 0.16), (0.17, 0.105, 0.085), segments=12, rings=7)  # carapace
    r.ellipsoid("Body", "shell", (0.19, 0, 0.165), (0.075, 0.07, 0.06), segments=10, rings=6)
    r.ellipsoid("Body", "dark", (0.1, 0, 0.2), (0.014, 0.1, 0.065), segments=10, rings=4)  # the cervical groove
    r.ellipsoid("Body", "dark", (0.03, 0, 0.243), (0.13, 0.012, 0.008), segments=6, rings=3)  # the median ridge
    r.tube("Body", "shell", (0.24, 0, 0.19), (0.32, 0, 0.18), 0.026, 0.004, 6)  # rostrum
    r.ellipsoid("Body", "belly", (0.05, 0, 0.1), (0.15, 0.085, 0.04), segments=8, rings=4)
    for x in (0.215, 0.235):
        r.ellipsoid("Body", "dark", (x, 0, 0.11), (0.02, 0.04, 0.025), segments=6, rings=3)  # mouthparts
    for s in (1, -1):
        r.tube("Body", "dark", (0.22, s * 0.04, 0.2), (0.255, s * 0.062, 0.215), 0.011, 0.009, 5)  # eye stalk
        r.ellipsoid("Body", "eye", (0.26, s * 0.066, 0.218), (0.017, 0.016, 0.016), segments=6, rings=3)
        r.tube("Body", "claw", (0.24, s * 0.02, 0.18), (0.33, s * 0.05, 0.2), 0.006, 0.003, 4)  # antennule
        for k, x in enumerate((0.12, 0.0, -0.06)):
            r.ellipsoid("Body", "shell", (x, s * 0.09, 0.115 + 0.01 * k), (0.06, 0.03, 0.04), rotation=(s * 0.4, 0, 0), segments=6, rings=3)  # gill flanks
    for bone, centre, radii in (("Tail1", (-0.175, 0, 0.148), (0.065, 0.095, 0.066)), ("Tail2", (-0.28, 0, 0.13), (0.06, 0.085, 0.058)),
                                ("Tail3", (-0.375, 0, 0.11), (0.055, 0.07, 0.05))):
        r.ellipsoid(bone, "shell", centre, radii, segments=10, rings=5)
        r.ellipsoid(bone, "dark", (centre[0] - radii[0] * 0.8, 0, centre[2]), (0.012, radii[1] * 0.97, radii[2] * 0.97), segments=10, rings=4)  # joint
        for s in (1, -1):
            r.ellipsoid(bone, "shell", (centre[0], s * radii[1] * 0.8, centre[2] - radii[2] * 0.55), (radii[0] * 0.8, 0.03, 0.03), rotation=(s * 0.5, 0, 0),
                        segments=6, rings=3)  # the side plate
    r.ellipsoid("Fan", "shell", (-0.47, 0, 0.088), (0.065, 0.038, 0.012), segments=8, rings=3)  # telson
    for s in (1, -1):
        r.ellipsoid("Fan", "shell", (-0.465, s * 0.05, 0.09), (0.06, 0.028, 0.01), rotation=(0, 0, s * 0.45), segments=8, rings=3)
        r.ellipsoid("Fan", "dark", (-0.51, s * 0.07, 0.09), (0.022, 0.02, 0.008), rotation=(0, 0, s * 0.45), segments=6, rings=3)
    for side, (s, size) in CRAYFISH_CLAWS.items():
        palm, fingers, tip = crayfish_hand(size)
        y = CRAYFISH_HAND_Y
        r.tube(f"Antenna{side}", "claw", (0.22, s * 0.035, 0.19), (0.4, s * 0.12, 0.23), 0.01, 0.006, 5)
        r.tube(f"Antenna{side}", "claw", (0.4, s * 0.12, 0.23), (0.62, s * 0.2, 0.2), 0.006, 0.002, 4)
        r.tube(f"Arm{side}", "claw", (0.17, s * 0.07, 0.13), (0.31, s * y, 0.15), 0.026 * size, 0.032 * size, 6)
        r.ellipsoid(f"Arm{side}", "claw", (0.31, s * y, 0.15), (0.04 * size, 0.034 * size, 0.03 * size), segments=7, rings=4)  # carpus
        centre = 0.31 + 0.95 * palm[0]
        r.ellipsoid(f"Hand{side}", "claw", (centre, s * y, 0.15), palm, segments=10, rings=5)  # palm
        for dx, dy in ((-0.3, 0.45), (0.1, 0.35), (-0.15, -0.45), (0.3, -0.3)):
            r.ellipsoid(f"Hand{side}", "dark", (centre + dx * palm[0], s * (y + dy * palm[1]), 0.15 + 0.85 * palm[2]), (0.012, 0.01, 0.008), segments=5, rings=3)  # tubercles
        inner, outer = s * (y - 0.4 * palm[1]), s * (y + 0.6 * palm[1])
        r.tube(f"Hand{side}", "claw", (fingers, inner, 0.15), (tip - 0.03, s * (y - 0.002), 0.15), 0.5 * palm[1], 0.008, 6)  # fixed finger
        r.tube(f"Hand{side}", "tip", (tip - 0.03, s * (y - 0.002), 0.15), (tip, s * (y + 0.004), 0.15), 0.008, 0.003, 5)
        r.tube(f"Finger{side}", "claw", (fingers, outer, 0.15), (tip - 0.03, s * (y + 0.014), 0.15), 0.42 * palm[1], 0.007, 6)  # the dactyl
        r.tube(f"Finger{side}", "tip", (tip - 0.03, s * (y + 0.014), 0.15), (tip, s * (y + 0.008), 0.15), 0.007, 0.003, 5)
    for leg, (_, attach, knee, foot) in CRAYFISH_REST.items():
        r.tube(f"Leg{leg}", "claw", tuple(attach), tuple(knee), 0.016, 0.013, 5)
        r.ellipsoid(f"Shin{leg}", "claw", tuple(knee), (0.016, 0.016, 0.016), segments=5, rings=3)
        r.tube(f"Shin{leg}", "claw", tuple(knee), tuple(foot), 0.013, 0.004, 5)
    return r.finish(collection)


def crayfish_feet(pose, feet):
    return solve_feet(pose, feet, CRAYFISH_REST, CRAYFISH_PIVOT)


def crayfish_claws(left, right):
    """Each claw (lift, spread, bend, gape) in degrees: the arm raised and swung out, the hand bent in, the dactyl open."""
    pose = {}
    for side, (lift, spread, bend, gape) in (("L", left), ("R", right)):
        s = CRAYFISH_CLAWS[side][0]
        pose[f"Arm{side}"] = [(Z, s * spread), (Y, -lift)]
        pose[f"Hand{side}"] = [(Z, -s * bend)]
        pose[f"Finger{side}"] = [(Z, s * gape)]
    return pose


def crayfish_gait(u, stride, lift, out, cycles=1):
    """Alternating legs, each foot swung forward and out to the side as it lifts."""
    feet = {}
    for leg, (d, *_rest) in CRAYFISH_REST.items():
        theta = 2 * math.pi * (cycles * u + (0.0 if (leg[0] == "L") == (int(leg[1]) % 2 == 1) else 0.5))
        up = max(0.0, math.sin(theta))
        feet[leg] = (-stride * math.cos(theta) + out * up * d.x, out * up * d.y, lift * up)
    return feet


def crayfish_pose(clip, u):
    t = u * CLIP_FRAMES["river-crayfish"][clip]
    if clip == "Idle":
        open_l, open_r = 6 + 10 * max(0.0, wave(u, 2)), 4 + 8 * max(0.0, wave(u, 2, 0.4))
        pose = {"Body": [("loc", (0, 0, 0.004 * wave(u, 2)))], "Tail1": [(Y, 2 * wave(u, 1))], "Tail2": [(Y, 3 * wave(u, 1, 0.1))], "Fan": [(Y, 6 * wave(u, 2))],
                "AntennaL": [(Z, 16 * wave(u, 1)), (Y, -6 * wave(u, 2))], "AntennaR": [(Z, -16 * wave(u, 1, 0.3)), (Y, -6 * wave(u, 2, 0.2))],
                **crayfish_claws((10 + 3 * wave(u, 1), 4, 8, open_l), (8 + 2 * wave(u, 1, 0.5), 2, 10, open_r))}
        return crayfish_feet(pose, {})
    if clip in ("Walk", "Run"):
        run = clip == "Run"
        pose = {"Body": [("loc", (0, 0, (-0.02 if run else 0) + 0.005 * wave(u, 2))), (X, 2.5 * wave(u, 1))], "Fan": [(Y, 4 * wave(u, 2))],
                "AntennaL": [(Z, (-14 if run else 0) + 8 * wave(u, 1)), (Y, 8 if run else 0)], "AntennaR": [(Z, (14 if run else 0) - 8 * wave(u, 1, 0.2)), (Y, 8 if run else 0)],
                **(crayfish_claws((18, -12, 25, 2), (16, -12, 25, 2)) if run else crayfish_claws((12, 2, 8, 6), (10, 2, 10, 4)))}
        return crayfish_feet(pose, crayfish_gait(u, 0.07 if run else 0.045, 0.06 if run else 0.045, 0.03))
    if clip == "Eat":
        # Picks at the riverbed, each claw in turn tearing a morsel and lifting it in to the mouthparts.
        pick_l, pick_r = max(0.0, wave(u, 2)) ** 1.5, max(0.0, wave(u, 2, 0.5)) ** 1.5
        pose = {"Body": [(Y, 4), ("loc", (0, 0, -0.01))], "AntennaL": [(Z, 10 * wave(u, 1))], "AntennaR": [(Z, -10 * wave(u, 1, 0.3))],
                **crayfish_claws((-4 + 24 * pick_l, -18 * pick_l, 10 + 50 * pick_l, 14 * (1 - pick_l)), (-4 + 22 * pick_r, -16 * pick_r, 10 + 45 * pick_r, 10 * (1 - pick_r)))}
        return crayfish_feet(pose, {})
    if clip == "Alert":
        # The warning: both claws lift high and wide with the fingers gaping, the body rears up on its legs, the tail
        # curls under and the antennae sweep at the threat; the raised claws tremble.
        up = curve(t, (0, 0), (5, 1), (19, 1), (24, 0))
        tremble = math.sin(2 * math.pi * t / 3) * up
        pose = {"Body": [("loc", (-0.02 * up, 0, 0.055 * up)), (Y, -5 * up)], "Tail1": [(Y, -3 * up)], "Tail2": [(Y, -5 * up)], "Tail3": [(Y, -5 * up)],
                "Fan": [(Y, -4 * up)], "AntennaL": [(Z, -10 * up + 10 * wave(t / 24, 2)), (Y, -10 * up)], "AntennaR": [(Z, 10 * up - 10 * wave(t / 24, 2, 0.2)), (Y, -10 * up)],
                **crayfish_claws((48 * up + 3 * tremble, 26 * up, -10 * up, 6 + 30 * up), (44 * up + 3 * tremble, 30 * up, -8 * up, 4 + 28 * up))}
        return crayfish_feet(pose, {})
    if clip == "Attack_A":
        # The committed pinch: a slow warning lift of both claws, the fingers gaping, held trembling; then the crayfish
        # lunges and the heavy right claw drives down and in, slamming shut at 18/30, and yanks before it lets go.
        k = lambda *keys: curve(t, (0, 0), *keys, (30, 0))
        raise_ = curve(t, (0, 0), (10, 1), (15, 1), (18, 0.2), (22, 0.15), (28, 0))
        lunge = curve(t, (14, 0), (18, 1), (21, 1), (27, 0))
        snap = curve(t, (16.5, 0), (18, 1), (23, 1), (25, 0))
        tremble = math.sin(2 * math.pi * t / 2.5) * curve(t, (9, 0), (10, 1), (14, 1), (15, 0))
        yank = math.sin(2 * math.pi * (t - 18) / 3) * curve(t, (18, 0), (19, 1), (21, 1), (22, 0))
        gape = curve(t, (2, 0), (10, 1), (17, 1))
        loc = (-0.04 * raise_ + 0.13 * lunge, 0.035 * raise_ - 0.012 * lunge)
        pose = {"Body": [("loc", (loc[0], 0, loc[1])), (Y, -9 * raise_ + 7 * lunge), (Z, -8 * yank)],
                "Tail1": [(Y, k((10, 6), (18, -4), (24, -2)))], "Tail2": [(Y, k((10, 6), (18, -5), (24, -2)))], "Fan": [(Y, k((10, 8), (18, -6)))],
                "AntennaL": [(Z, -12 * raise_), (Y, -8 * raise_)], "AntennaR": [(Z, 12 * raise_), (Y, -8 * raise_)],
                **crayfish_claws((40 * raise_ + 6 * lunge + 2 * tremble, 22 * raise_ - 4 * lunge, -6 * raise_ + 18 * lunge, 6 + 26 * gape * (1 - snap)),
                                 (54 * raise_ - 10 * lunge + 3 * tremble, 30 * raise_ - 20 * lunge + 6 * yank, -10 * raise_ + 12 * lunge, 4 + 40 * gape * (1 - snap)))}
        step = curve(t, (14, 0), (17, 1), (22, 1), (27, 0))
        feet = {}
        for leg in CRAYFISH_REST:
            first = (leg[0] == "L") == (int(leg[1]) % 2 == 1)
            lift = 0.03 * (curve(t, (14, 0), (15.5, 1), (17, 0)) if first else curve(t, (15, 0), (16.5, 1), (18, 0)))
            lift += 0.025 * (curve(t, (22, 0), (23.5, 1), (25, 0)) if first else curve(t, (24, 0), (25.5, 1), (27, 0)))
            feet[leg] = (0.08 * step, 0, lift)
        return crayfish_feet(pose, feet)
    if clip == "Attack_B":
        # Scissor clamp: both claws swing out wide with the fingers open, then sweep in together and clamp shut across the
        # front at 12/24 as the body surges forward and twists.
        k = lambda *keys: curve(t, (0, 0), *keys, (24, 0))
        wide = curve(t, (0, 0), (7, 1), (9, 1), (12, 0))
        clamp = curve(t, (9, 0), (12, 1), (15, 1), (20, 0))
        loc = (k((7, -0.04), (12, 0.07), (15, 0.06)), k((7, 0.02), (12, -0.008)))
        pose = {"Body": [("loc", (loc[0], 0, loc[1])), (Y, k((7, -7), (12, 5), (15, 4))), (Z, k((7, 5), (12, -4), (15, -3)))],
                "Tail1": [(Y, k((7, 6), (12, -3)))], "Tail2": [(Y, k((7, 6), (12, -4)))], "Fan": [(Y, k((12, -5)))],
                **crayfish_claws((20 * wide + 6 * clamp, 50 * wide - 18 * clamp, -16 * wide + 30 * clamp, 6 + 30 * wide * (1 - clamp)),
                                 (18 * wide + 4 * clamp, 54 * wide - 20 * clamp, -16 * wide + 28 * clamp, 4 + 34 * wide * (1 - clamp)))}
        step = curve(t, (9, 0), (12, 1), (16, 1), (21, 0))
        return crayfish_feet(pose, {leg: (0.05 * step, 0, 0.025 * curve(t, (9, 0), (10.5, 1), (12, 0)) if leg[1] in "13" else 0.0) for leg in CRAYFISH_REST})
    if clip == "Hit":
        jolt = curve(t, (0, 0), (2, 1), (8, 0))
        pose = {"Body": [("loc", (-0.05 * jolt, 0, 0.02 * jolt)), (Y, -6 * jolt), (X, 5 * jolt)], "Tail1": [(Y, 8 * jolt)], "Tail2": [(Y, 10 * jolt)],
                "Fan": [(Y, 10 * jolt)], "AntennaL": [(Y, -14 * jolt)], "AntennaR": [(Y, -14 * jolt)],
                **crayfish_claws((10 + 24 * jolt, 4 + 14 * jolt, 8 - 10 * jolt, 6 + 20 * jolt), (8 + 26 * jolt, 2 + 14 * jolt, 10 - 10 * jolt, 4 + 20 * jolt))}
        return crayfish_feet(pose, {leg: (-0.03 * jolt, 0, 0.0) for leg in CRAYFISH_REST})
    # Death: the claws flail, every leg curls in and it rolls onto its back, claws splayed; lies still.
    flail = math.sin(2 * math.pi * t / 4) * curve(t, (0, 0), (2, 1), (9, 1), (12, 0))
    curl = curve(t, (4, 0), (14, 1))
    flip = curve(t, (8, 0), (20, 1))
    settle = curve(t, (20, 0), (23, 1), (26, 0))
    roll = math.radians(180 * flip)
    pose = {"Body": [("loc", (0, 0, 0.37 * math.sin(roll) - 0.04 * flip + 0.012 * settle)), (Y, 6 * flail), (X, 180 * flip)],
            "Tail1": [(Y, -12 * curl)], "Tail2": [(Y, -16 * curl)], "Tail3": [(Y, -14 * curl)], "Fan": [(Y, -10 * curl)],
            "AntennaL": [(Z, 20 * curl), (Y, 10 * flail)], "AntennaR": [(Z, -20 * curl), (Y, -10 * flail)],
            **crayfish_claws((20 * flail + 10 * (1 - flip), 30 * curl + 10 * flail, -20 * curl, 30 * curl), (-20 * flail + 10 * (1 - flip), 34 * curl - 10 * flail, -20 * curl, 34 * curl))}
    for leg, (d, *_rest) in CRAYFISH_REST.items():
        lift = d.cross(Vector((0, 0, 1))).to_tuple()  # positive about this axis raises the leg
        pose[f"Leg{leg}"] = [(lift, 15 * abs(flail) + 20 * curl - 30 * flip)]
        pose[f"Shin{leg}"] = [(lift, -60 * curl + 8 * settle)]
    return pose


# A bog toad: a broad, squat, warty olive-brown amphibian with dark blotches, raised parotoid glands, a cream belly, copper
# eyes and a pale yellow throat pouch that pumps as it breathes and swells before it spits. Its four legs are solved to
# their hands and ankles each frame (the hind feet kept flat on the ground), and the pouch is the one scaled bone.
TOAD_PALETTE = {"skin": (0.36, 0.3, 0.18), "dark": (0.2, 0.16, 0.09), "belly": (0.72, 0.65, 0.48), "throat": (0.78, 0.68, 0.38),
                "eye": (0.72, 0.46, 0.14), "pupil": (0.02, 0.02, 0.02), "mouth": (0.55, 0.26, 0.22)}
TOAD_PIVOT = Vector((-0.22, 0, 0.15))  # the Body bone's head


def toad_rest():
    """Front legs (Arm, Hand to the ground) and hind legs (Thigh, Shin to the ankle), each (direction, attachment, knee, end)."""
    front, hind = {}, {}
    for side, s in (("L", 1), ("R", -1)):
        front[f"F{side}"] = (Vector((-0.8, s * 0.6, 0)), Vector((0.1, s * 0.09, 0.12)), Vector((0.15, s * 0.12, 0.06)), Vector((0.19, s * 0.125, 0.0)))
        hind[f"H{side}"] = (Vector((0.9, s * 0.44, 0)), Vector((-0.14, s * 0.09, 0.12)), Vector((-0.02, s * 0.14, 0.09)), Vector((-0.17, s * 0.13, 0.025)))
    return front, hind


TOAD_FRONT, TOAD_HIND = toad_rest()


def build_toad(collection):
    bones = [("Body", tuple(TOAD_PIVOT), (0.12, 0, 0.19), None), ("Head", (0.12, 0, 0.19), (0.33, 0, 0.16), "Body"),
             ("Jaw", (0.12, 0, 0.13), (0.32, 0, 0.115), "Head"), ("Throat", (0.13, 0, 0.11), (0.25, 0, 0.09), "Jaw")]
    for leg, (_, attach, knee, end) in TOAD_FRONT.items():
        bones += [(f"Arm{leg}", tuple(attach), tuple(knee), "Body"), (f"Hand{leg}", tuple(knee), tuple(end), f"Arm{leg}")]
    for leg, (_, attach, knee, end) in TOAD_HIND.items():
        s = 1 if leg[1] == "L" else -1
        bones += [(f"Thigh{leg}", tuple(attach), tuple(knee), "Body"), (f"Shin{leg}", tuple(knee), tuple(end), f"Thigh{leg}"),
                  (f"Foot{leg}", tuple(end), (-0.05, s * 0.155, 0.0), f"Shin{leg}")]
    r = Rig("Toad", TOAD_PALETTE, bones)
    r.ellipsoid("Body", "skin", (-0.04, 0, 0.15), (0.22, 0.14, 0.105), segments=12, rings=7)
    r.ellipsoid("Body", "skin", (-0.16, 0, 0.14), (0.09, 0.12, 0.09), segments=10, rings=5)  # the rump
    r.ellipsoid("Body", "belly", (0.0, 0, 0.1), (0.19, 0.12, 0.05), segments=10, rings=5)
    # Dark blotches and raised warts over the back and flanks, each set on the body's surface.
    on_back = lambda x, y: 0.15 + 0.105 * math.sqrt(max(0.0, 1 - ((x + 0.04) / 0.22) ** 2 - (y / 0.14) ** 2))
    for x, y, size in ((0.0, 0.05, 0.03), (-0.08, -0.06, 0.026), (-0.14, 0.04, 0.024), (0.06, -0.04, 0.022), (-0.05, 0.1, 0.02),
                       (-0.1, -0.1, 0.022), (0.04, 0.1, 0.018), (0.02, -0.1, 0.019)):
        r.ellipsoid("Body", "dark", (x, y, on_back(x, y) - 0.004), (size * 1.3, size, size * 0.35), rotation=(y * 4, -x, x * 5), segments=8, rings=4)
    for i in range(18):
        x, y = -0.2 + 0.25 * lattice(i, 0, 31), 0.12 * (2 * lattice(i, 1, 31) - 1)
        r.ellipsoid("Body", "skin", (x, y, on_back(x, y)), (0.011 + 0.006 * lattice(i, 2, 31),) * 2 + (0.008,), segments=6, rings=3)
    for s in (1, -1):
        r.ellipsoid("Body", "skin", (0.1, s * 0.085, 0.228), (0.06, 0.03, 0.028), rotation=(0, 0, s * 0.3), segments=7, rings=4)  # parotoid gland
        r.ellipsoid("Body", "dark", (0.1, s * 0.105, 0.22), (0.045, 0.012, 0.02), rotation=(0, 0, s * 0.3), segments=6, rings=3)
    r.ellipsoid("Head", "skin", (0.21, 0, 0.175), (0.12, 0.125, 0.055), segments=10, rings=5)
    r.ellipsoid("Head", "skin", (0.3, 0, 0.162), (0.06, 0.08, 0.036), segments=8, rings=4)  # the snout
    r.ellipsoid("Head", "mouth", (0.23, 0, 0.138), (0.1, 0.11, 0.012), segments=8, rings=3)
    for s in (1, -1):
        r.ellipsoid("Head", "eye", (0.2, s * 0.085, 0.215), (0.032, 0.03, 0.03), segments=8, rings=4)
        r.ellipsoid("Head", "pupil", (0.21, s * 0.1, 0.236), (0.016, 0.008, 0.006), rotation=(s * 0.6, 0, 0), segments=6, rings=3)
        r.ellipsoid("Head", "skin", (0.19, s * 0.08, 0.235), (0.03, 0.022, 0.01), segments=6, rings=3)  # the brow over the eye
    r.ellipsoid("Jaw", "skin", (0.22, 0, 0.125), (0.11, 0.12, 0.025), segments=10, rings=4)
    r.ellipsoid("Jaw", "belly", (0.2, 0, 0.112), (0.1, 0.1, 0.018), segments=8, rings=3)
    r.ellipsoid("Throat", "throat", (0.18, 0, 0.1), (0.075, 0.08, 0.03), segments=10, rings=5)
    for leg, (_, attach, knee, end) in TOAD_FRONT.items():
        s = 1 if leg[1] == "L" else -1
        r.tube(f"Arm{leg}", "skin", tuple(attach), tuple(knee), 0.03, 0.022, 6)
        r.tube(f"Hand{leg}", "skin", tuple(knee), tuple(end + Vector((0, 0, 0.012))), 0.021, 0.015, 6)
        for a in (-0.5, 0.0, 0.5):
            d = Vector((math.cos(a), s * math.sin(a), 0))
            r.tube(f"Hand{leg}", "skin", tuple(end + Vector((0, 0, 0.008))), tuple(end + d * 0.04 + Vector((0, 0, 0.004))), 0.007, 0.004, 4)
    for leg, (_, attach, knee, end) in TOAD_HIND.items():
        s = 1 if leg[1] == "L" else -1
        r.ellipsoid(f"Thigh{leg}", "skin", tuple(attach.lerp(knee, 0.5)), (0.08, 0.035, 0.045), rotation=(0, 0.3, s * 0.4), segments=8, rings=4)
        r.ellipsoid(f"Thigh{leg}", "dark", tuple(attach.lerp(knee, 0.55) + Vector((0, s * 0.03, 0.03))), (0.03, 0.012, 0.012), rotation=(0, 0, s * 0.4), segments=5, rings=3)  # a bar
        r.tube(f"Shin{leg}", "skin", tuple(knee), tuple(end), 0.03, 0.02, 6)
        r.ellipsoid(f"Foot{leg}", "skin", (-0.11, s * 0.145, 0.012), (0.07, 0.03, 0.012), rotation=(0, 0, s * 0.2), segments=7, rings=3)
        for a in (-0.2, 0.05, 0.3, 0.55):
            d = Vector((math.cos(a), s * math.sin(a), 0))
            r.tube(f"Foot{leg}", "skin", (-0.06, s * 0.155, 0.008), tuple(Vector((-0.06, s * 0.155, 0.004)) + d * 0.05), 0.007, 0.004, 4)
    return r.finish(collection)


def toad_solve(pose, front=None, hind=None):
    """Plant the hands and ankles at rest plus their offsets, the hind feet flat on the ground."""
    solve_feet(pose, front or {}, TOAD_FRONT, TOAD_PIVOT, ("Arm", "Hand"), lean=0.6)
    return solve_feet(pose, hind or {}, TOAD_HIND, TOAD_PIVOT, ("Thigh", "Shin"), flat="Foot", lean=3.0)


def toad_hop(p, height, reach=0.0):
    """One hop at phase ``p``: a crouch, the push off the hind legs, the flight and the landing on the forelegs. Returns
    the body's (x, z) and pitch, and the hands' and ankles' (x, z) offsets."""
    crouch = curve(p, (0, 0), (0.2, 1), (0.3, 1), (0.38, 0)) - 0.6 * curve(p, (0.72, 0), (0.8, 1), (0.95, 0))
    air = math.sin(math.pi * min(max((p - 0.3) / 0.45, 0.0), 1.0))
    z = -0.03 * crouch + height * air
    x = reach * curve(p, (0.3, 0), (0.75, 1)) - 0.015 * crouch
    pitch = -14 * curve(p, (0.25, 0), (0.38, 1), (0.55, 0)) + 8 * curve(p, (0.55, 0), (0.72, 1), (0.85, 0))
    takeoff, landing = curve(p, (0.32, 0), (0.42, 1)), curve(p, (0.68, 0), (0.75, 1))
    hands = (x * landing + (x + 0.06) * (1 - landing) * curve(p, (0.32, 0), (0.45, 1)), max(0.0, z - 0.005) * (1 - landing))
    ankles = (x * landing + (x - 0.1) * takeoff * (1 - landing), max(0.0, z + 0.02) * takeoff * (1 - landing))
    return (x, z), pitch, hands, ankles


def toad_pose(clip, u):
    pose = toad_clip(clip, u)
    pose.setdefault("Scale", {"Throat": 1.0})
    return pose


def toad_clip(clip, u):
    t = u * CLIP_FRAMES["bog-toad"][clip]
    if clip == "Idle":
        # Sits breathing, the throat pumping, and turns its head a little.
        look = curve(u, (0.5, 0), (0.6, 1), (0.8, 1), (0.9, 0))
        pose = {"Body": [("loc", (0, 0, 0.003 * wave(u, 3)))], "Head": [(Z, 10 * look), (Y, -3 * look)], "Scale": {"Throat": 1.0 + 0.2 * max(0.0, wave(u, 12)) ** 2}}
        return toad_solve(pose)
    if clip == "Walk":
        # A toad's crawl: diagonal pairs, the hind feet shoved back, the body swinging side to side.
        pose = {"Body": [("loc", (0, 0, 0.008 * abs(wave(u, 2)))), (Z, 5 * wave(u, 1)), (X, 3 * wave(u, 1, 0.25))], "Head": [(Z, -3 * wave(u, 1))],
                "Scale": {"Throat": 1.0 + 0.1 * max(0.0, wave(u, 4)) ** 2}}
        front, hind = {}, {}
        for leg, phase in (("FL", 0.0), ("HR", 0.0), ("FR", 0.5), ("HL", 0.5)):
            theta = 2 * math.pi * (u + phase)
            stride, lift = (0.05, 0.035) if leg[0] == "F" else (0.045, 0.03)
            (front if leg[0] == "F" else hind)[leg] = (-stride * math.cos(theta), 0, lift * max(0.0, math.sin(theta)))
        return toad_solve(pose, front, hind)
    if clip == "Eat":
        # Watches, then snaps at a fly on the ground and gulps it down, the eyes pressing in as it swallows.
        snap = curve(u, (0.3, 0), (0.36, 1), (0.42, 0))
        gulp = curve(u, (0.45, 0), (0.55, 1), (0.7, 0))
        pose = {"Body": [(Y, 4 * snap + 2 * gulp), ("loc", (0.03 * snap, 0, -0.005 * gulp))], "Head": [(Y, 6 * snap + 4 * gulp), (Z, 8 * curve(u, (0.1, 0), (0.25, 1), (0.85, 1), (1, 0)))],
                "Jaw": [(Y, 22 * curve(u, (0.3, 0), (0.34, 1), (0.38, 1), (0.42, 0)))], "Scale": {"Throat": 1.0 + 0.3 * gulp}}
        return toad_solve(pose)
    if clip == "Run":
        # Hops, one per loop, in place.
        (x, z), pitch, hands, ankles = toad_hop(u, 0.09)
        pose = {"Body": [("loc", (x, 0, z)), (Y, pitch)], "Head": [(Y, 0.4 * pitch)], "Scale": {"Throat": 1.0}}
        return toad_solve(pose, {leg: (hands[0], 0, hands[1]) for leg in TOAD_FRONT}, {leg: (ankles[0], 0, ankles[1]) for leg in TOAD_HIND})
    if clip == "Alert":
        # The defensive puff: it rises stiff-legged, tips forward to present the swollen glands behind its eyes, the throat
        # inflated, and sways side to side at the threat.
        up = curve(t, (0, 0), (5, 1), (19, 1), (24, 0))
        sway = wave(t / 24, 1.5) * up
        pose = {"Body": [("loc", (0.01 * up, 0, 0.04 * up)), (Y, 8 * up), (X, 8 * sway)], "Head": [(Y, 0), (Z, -8 * sway)],
                "Jaw": [(Y, 4 * up)], "Scale": {"Throat": 1.0 + 0.5 * up}}
        return toad_solve(pose)
    if clip == "Attack_A":
        # The spit: it draws back on its haunches, head tipped up, the throat swelling; then it snaps forward and up, the
        # jaw gaping wide as the glob leaves at 13/24 and the throat empties.
        draw = curve(t, (0, 0), (9, 1), (11, 1), (13, 0))
        spit = curve(t, (11, 0), (13, 1), (16, 1), (21, 0))
        pump = 0.1 * max(0.0, math.sin(2 * math.pi * t / 3)) * curve(t, (2, 0), (4, 1), (9, 1), (11, 0))
        pose = {"Body": [("loc", (-0.04 * draw + 0.05 * spit, 0, -0.015 * draw + 0.03 * spit)), (Y, -14 * draw + 2 * spit)],
                "Head": [(Y, -12 * draw - 10 * spit)], "Jaw": [(Y, 6 * draw + 34 * curve(t, (11.5, 0), (13, 1), (15, 1), (18, 0)))],
                "Scale": {"Throat": 1.0 + 0.6 * draw + pump - 0.2 * curve(t, (12, 0), (13, 1), (16, 1), (20, 0))}}
        return toad_solve(pose)
    if clip == "Attack_B":
        # The hop-bite: a crouch, a short hop forward (the consumer moves the root from 6 to 14) and the jaw snapping on
        # the landing at 14/24, then it settles.
        p = min(t / 16, 1.0)
        (x, z), pitch, hands, ankles = toad_hop(p, 0.11)
        bite = curve(t, (10, 0), (12.5, 1), (13.5, 1), (14, 0))
        pose = {"Body": [("loc", (x, 0, z)), (Y, pitch + 3 * curve(t, (13, 0), (14, 1), (18, 0)))], "Head": [(Y, 0.4 * pitch - 16 * bite)],
                "Jaw": [(Y, 20 * bite)], "Scale": {"Throat": 1.0 + 0.15 * bite}}
        return toad_solve(pose, {leg: (hands[0], 0, hands[1]) for leg in TOAD_FRONT}, {leg: (ankles[0], 0, ankles[1]) for leg in TOAD_HIND})
    if clip == "Hit":
        jolt = curve(t, (0, 0), (2, 1), (8, 0))
        pose = {"Body": [("loc", (-0.04 * jolt, 0, 0.015 * jolt)), (Y, -10 * jolt), (X, 6 * jolt)], "Head": [(Y, -10 * jolt)], "Jaw": [(Y, 16 * jolt)],
                "Scale": {"Throat": 1.0 - 0.15 * jolt}}
        return toad_solve(pose)
    # Death: it puffs up, convulses, rolls belly-up and goes limp with its legs splayed.
    puff = curve(t, (0, 0), (4, 1), (12, 1), (18, 0.6))
    twitch = math.sin(2 * math.pi * t / 3) * curve(t, (2, 0), (4, 1), (9, 1), (12, 0))
    flip = curve(t, (9, 0), (21, 1))
    settle = curve(t, (21, 0), (24, 1), (27, 0))
    roll = math.radians(178 * flip)
    pose = {"Body": [("loc", (0, 0, 0.06 * math.sin(roll) - 0.04 * flip + 0.03 * puff * (1 - flip) + 0.01 * settle)), (Y, 6 * twitch), (X, -178 * flip)],
            "Head": [(Y, -14 * flip)], "Jaw": [(Y, curve(t, (0, 0), (4, 20), (12, 8), (24, 14)))], "Scale": {"Throat": 1.0 + 0.4 * puff}}
    for leg in TOAD_FRONT:
        s = 1 if leg[1] == "L" else -1
        pose[f"Arm{leg}"] = [(X, s * (30 * flip + 10 * twitch))]
        pose[f"Hand{leg}"] = [(X, -s * 20 * flip)]
    for leg in TOAD_HIND:
        s = 1 if leg[1] == "L" else -1
        pose[f"Thigh{leg}"] = [(Z, -s * 50 * flip), (X, s * 20 * twitch)]
        pose[f"Shin{leg}"] = [(Z, s * 30 * flip)]
    return pose


# ---------------------------------------------------------------- cave bat (#784)

# A giant cave bat for the Greyfang Cave, life-size at scale 1: a small furred body with a broad chest, big ears and a
# snub, nose-leafed face, and two broad leather wings 1.3 m across when spread. Each wing is an arm, a forearm and three
# digits; its membrane is one sheet per panel (between the digits, from the fifth digit back to the ankle, in front of
# the elbow, and the tail membrane between the legs), every vertex weighted between the bones whose points it lies
# between, so the sheet stretches open and folds away with the wing. The origin is the bat's centre (the Body bone's
# head), not the ground under it, because the game moves it through the air: Perch hangs from a grip point
# ``gripHeight`` above the origin and the dead bat lies with the origin ``groundHeight`` above the ground (``flight``).
BAT_PALETTE = {"fur": (0.33, 0.23, 0.16), "pale": (0.47, 0.36, 0.26), "dark": (0.12, 0.085, 0.07), "membrane": (0.27, 0.16, 0.13),
               "mouth": (0.52, 0.22, 0.2), "tooth": (0.88, 0.85, 0.78), "eye": (0.02, 0.02, 0.02)}
# The left wing's joints and digit tips at rest, spread flat (x forward, y out, z up); the right wing mirrors it.
BAT_WING = {"shoulder": Vector((0.035, 0.045, 0.012)), "elbow": Vector((-0.005, 0.175, 0.012)), "wrist": Vector((0.05, 0.37, 0.012)),
            "Dig3": Vector((0.0, 0.66, 0.012)), "Dig4": Vector((-0.17, 0.56, 0.012)), "Dig5": Vector((-0.2, 0.4, 0.012))}
BAT_HIP, BAT_ANKLE = Vector((-0.07, 0.03, -0.01)), Vector((-0.15, 0.075, -0.012))
BAT_TAIL = (Vector((-0.085, 0, -0.008)), Vector((-0.2, 0, -0.012)))
BAT_DIGITS = ("Dig3", "Dig4", "Dig5")
BAT_DEATH_LAND = 14  # the frame the falling dead bat reaches the ground
# The left wing folded (fold 1), per bone its direction in the body's axes, with the membrane's outer face turned out
# against the flank: the arm back and down from the shoulder, the forearm forward along the side to the wrist beside the
# head, and the digits laid back along the forearm, a little fanned.
BAT_FOLDED = {"Arm": Vector((-0.82, 0.12, -0.56)), "Fore": Vector((0.97, 0.05, 0.22)), "Dig3": Vector((-0.985, 0.03, -0.17)),
              "Dig4": Vector((-0.99, 0.05, -0.1)), "Dig5": Vector((-0.99, 0.07, -0.03))}


def bat_fold_rotations():
    """Each wing bone's own rotation (in its parent's rest axes, as key_pose takes it) from spread flat to folded."""
    def frame(direction, normal):
        x = direction.normalized()
        z = (normal - x * normal.dot(x)).normalized()
        return Matrix((x, z.cross(x), z)).transposed()

    w, out = BAT_WING, {}
    rest = {"Arm": w["elbow"] - w["shoulder"], "Fore": w["wrist"] - w["elbow"], **{d: w[d] - w["wrist"] for d in BAT_DIGITS}}
    world = {}
    for bone, parent in (("Arm", None), ("Fore", "Arm"), *((d, "Fore") for d in BAT_DIGITS)):
        world[bone] = (frame(BAT_FOLDED[bone], Vector((0, 1, 0))) @ frame(rest[bone], Vector((0, 0, 1))).transposed()).to_quaternion()
        out[bone] = (world[parent].inverted() @ world[bone]) if parent else world[bone]
    return out


BAT_FOLD = bat_fold_rotations()


def bat_mirror(p, s):
    return Vector((p.x, s * p.y, p.z))


def build_bat(collection):
    w = BAT_WING
    bones = [("Body", (0, 0, 0), (0.08, 0, 0), None), ("Head", (0.07, 0, 0.005), (0.15, 0, 0.0), "Body"),
             ("Jaw", (0.115, 0, -0.012), (0.155, 0, -0.02), "Head"), ("Tail", tuple(BAT_TAIL[0]), tuple(BAT_TAIL[1]), "Body")]
    for side, s in (("L", 1), ("R", -1)):
        m = lambda p: tuple(bat_mirror(p, s))
        bones += [(f"Ear{side}", (0.095, s * 0.025, 0.035), (0.09, s * 0.04, 0.1), "Head"),
                  (f"Arm{side}", m(w["shoulder"]), m(w["elbow"]), "Body"), (f"Fore{side}", m(w["elbow"]), m(w["wrist"]), f"Arm{side}"),
                  *((f"{d}{side}", m(w["wrist"]), m(w[d]), f"Fore{side}") for d in BAT_DIGITS),
                  (f"Leg{side}", m(BAT_HIP), m(BAT_ANKLE), "Body"),
                  *((f"Mem{k}{side}", tuple(bat_plagio(bat_anchors(s), u, v)), tuple(bat_plagio(bat_anchors(s), u, v) + Vector((0.02, 0, 0))), "Body")
                    for k, u, v in BAT_MEMBRANE)]
    r = Rig("Bat", BAT_PALETTE, bones)
    r.ellipsoid("Body", "fur", (-0.005, 0, 0.0), (0.085, 0.048, 0.045), segments=12, rings=7)
    r.ellipsoid("Body", "fur", (0.045, 0, 0.0), (0.05, 0.056, 0.048), segments=10, rings=6)  # the broad chest
    r.ellipsoid("Body", "pale", (0.0, 0, -0.02), (0.075, 0.036, 0.03), segments=10, rings=5)  # belly
    r.ellipsoid("Body", "dark", (0.062, 0, 0.02), (0.034, 0.05, 0.032), segments=8, rings=5)  # dark mantle over the shoulders
    r.ellipsoid("Head", "dark", (0.1, 0, 0.012), (0.038, 0.034, 0.032), segments=10, rings=6)
    r.tube("Head", "dark", (0.115, 0, 0.004), (0.158, 0, -0.006), 0.022, 0.013, 7)  # snub muzzle
    r.ellipsoid("Head", "mouth", (0.135, 0, -0.012), (0.022, 0.013, 0.005), segments=6, rings=3)
    r.tube("Head", "membrane", (0.155, 0, -0.002), (0.16, 0, 0.022), 0.01, 0.004, 5)  # nose-leaf
    r.tube("Jaw", "dark", (0.112, 0, -0.016), (0.153, 0, -0.022), 0.016, 0.009, 6)
    r.tube("Tail", "dark", tuple(BAT_TAIL[0]), tuple(BAT_TAIL[1]), 0.006, 0.002, 4)
    for side, s in (("L", 1), ("R", -1)):
        m = lambda p: tuple(bat_mirror(p, s))
        r.ellipsoid("Head", "eye", (0.132, s * 0.02, 0.017), (0.006, 0.005, 0.006), segments=5, rings=3)
        r.tube("Head", "tooth", (0.15, s * 0.008, -0.009), (0.151, s * 0.008, -0.026), 0.0032, 0.0007, 4)  # fangs
        r.tube("Jaw", "tooth", (0.145, s * 0.007, -0.02), (0.146, s * 0.007, -0.008), 0.0025, 0.0006, 4)
        # Big ears, tipped out, their inner faces pink.
        r.ellipsoid(f"Ear{side}", "membrane", (0.092, s * 0.036, 0.068), (0.022, 0.006, 0.042), rotation=(-s * 0.4, 0.15, 0), segments=8, rings=5)
        r.ellipsoid(f"Ear{side}", "mouth", (0.096, s * 0.034, 0.064), (0.015, 0.004, 0.03), rotation=(-s * 0.4, 0.15, 0), segments=6, rings=4)
        r.tube(f"Arm{side}", "dark", m(w["shoulder"]), m(w["elbow"]), 0.013, 0.01, 6)
        r.ellipsoid(f"Arm{side}", "fur", m(w["shoulder"] + Vector((-0.008, 0.03, 0))), (0.022, 0.035, 0.016), rotation=(0, 0, s * 0.3), segments=7, rings=4)
        r.tube(f"Fore{side}", "dark", m(w["elbow"]), m(w["wrist"]), 0.011, 0.008, 6)
        r.ellipsoid(f"Fore{side}", "dark", m(w["wrist"]), (0.012, 0.011, 0.01), segments=6, rings=4)
        r.tube(f"Fore{side}", "dark", m(w["wrist"]), m(w["wrist"] + Vector((0.03, -0.004, 0.004))), 0.005, 0.0012, 4)  # thumb claw
        for d in BAT_DIGITS:
            r.tube(f"{d}{side}", "dark", m(w["wrist"]), m(w[d]), 0.0055, 0.002, 4)
        r.ellipsoid(f"Leg{side}", "fur", m(BAT_HIP + Vector((-0.01, 0.005, 0))), (0.022, 0.016, 0.014), segments=6, rings=4)
        r.tube(f"Leg{side}", "dark", m(BAT_HIP), m(BAT_ANKLE), 0.009, 0.006, 5)
        along = (BAT_ANKLE - BAT_HIP).normalized()
        for k in range(5):
            toe = BAT_ANKLE + Vector((0, (k - 2) * 0.004, 0))
            r.tube(f"Leg{side}", "dark", m(toe), m(toe + along * 0.012 + Vector((0, 0, -0.009))), 0.0028, 0.0008, 4)  # hooked toes
    bat_membrane(r)
    return r.finish(collection)


def bat_polyline(points, u):
    """The point a fraction ``u`` along ``points`` by length, and the index of its segment."""
    lengths = [(b - a).length for a, b in zip(points, points[1:])]
    target = u * sum(lengths)
    for i, length in enumerate(lengths):
        if target <= length or i == len(lengths) - 1:
            return points[i].lerp(points[i + 1], min(target / length, 1.0)), i
        target -= length


def bat_anchors(s, rotations=None):
    """The points one side's plagiopatagium hangs from, in the body's axes: shoulder, elbow, wrist, the fifth digit's tip
    and the ankle, at rest or turned by ``rotations`` (bone -> its rotation in the body's axes, from ``bat_wing_fk``)."""
    w, m = BAT_WING, lambda p: bat_mirror(p, s)
    if rotations is None:
        return {"shoulder": m(w["shoulder"]), "elbow": m(w["elbow"]), "wrist": m(w["wrist"]), "tip": m(w["Dig5"]), "ankle": m(BAT_ANKLE)}
    elbow = m(w["shoulder"]) + rotations["Arm"] @ (m(w["elbow"]) - m(w["shoulder"]))
    wrist = elbow + rotations["Fore"] @ (m(w["wrist"]) - m(w["elbow"]))
    return {"shoulder": m(w["shoulder"]), "elbow": elbow, "wrist": wrist, "tip": wrist + rotations["Dig5"] @ (m(w["Dig5"]) - m(w["wrist"])),
            "ankle": m(BAT_HIP) + rotations["Leg"] @ (m(BAT_ANKLE) - m(BAT_HIP))}


def bat_plagio(anchors, u, v):
    """A point of the plagiopatagium: ``u`` along the arm and forearm (and along the trailing edge from the ankle to the
    fifth digit's tip, which sags inward), ``v`` back from the leading edge to the trailing edge. The sag shrinks with
    the chord as the wing folds."""
    lead = bat_polyline([anchors["shoulder"], anchors["elbow"], anchors["wrist"]], u)[0]
    line = anchors["ankle"].lerp(anchors["tip"], u)
    rest = bat_anchors(1)
    chord = (lead - line).length / max((bat_polyline([rest["shoulder"], rest["elbow"], rest["wrist"]], u)[0] - rest["ankle"].lerp(rest["tip"], u)).length, 1e-6)
    inward = (lead - line).normalized() if (lead - line).length > 1e-6 else Vector()
    return lead.lerp(line + inward * 0.055 * math.sin(math.pi * u) * min(chord, 1.0), v)


# The plagiopatagium's helper bones per side, where they sit in it (u, v); each is posed every frame to follow the wing.
BAT_MEMBRANE = ((1, 1 / 3, 0.5), (2, 2 / 3, 0.5), (3, 1 / 3, 1.0), (4, 2 / 3, 1.0))


def bat_wing_fk(pose, side):
    """Each wing bone's and the leg's rotation in the body's axes, chained from ``pose`` as key_pose turns them."""
    def turn(items):
        q = Quaternion()
        for axis, degrees in items:
            q = Quaternion(Vector(axis), math.radians(degrees)) @ q
        return q

    arm = turn(pose[f"Arm{side}"])
    fore = arm @ turn(pose[f"Fore{side}"])
    return {"Arm": arm, "Fore": fore, "Dig5": fore @ turn(pose[f"Dig5{side}"]), "Leg": turn(pose[f"Leg{side}"])}


def bat_membrane(r):
    """The wing and tail membranes, one grid sheet per panel over (u, v) in the unit square. ``place(u, v)`` gives a
    vertex's rest position and ``weigh(u, v)`` its bone weights; ``pinch`` folds an edge column (u = 0 or 1) to one point."""
    bm, deform = r.bm, r.deform
    group = {name: r.groups.index(name) for name in r.groups}
    membrane = r.index["membrane"]

    def sheet(place, weigh, nu, nv, pinch=()):
        grid = []
        for i in range(nu + 1):
            u = i / nu
            if u in pinch:
                v = bm.verts.new(place(u, 0.0))
                for bone, weight in weigh(u, 0.0).items():
                    v[deform][group[bone]] = weight
                grid.append([v] * (nv + 1))
                continue
            row = []
            for j in range(nv + 1):
                v = bm.verts.new(place(u, j / nv))
                for bone, weight in weigh(u, j / nv).items():
                    if weight > 1e-4:
                        v[deform][group[bone]] = weight
                row.append(v)
            grid.append(row)
        for i in range(nu):
            for j in range(nv):
                quad = []
                for v in (grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]):
                    if v not in quad:
                        quad.append(v)
                if len(quad) < 3:
                    continue
                face = bm.faces.new(quad)
                face.normal_update()
                if face.normal.z < 0:
                    face.normal_flip()
                face.material_index = membrane

    def mix(*pairs):
        out = {}
        for weight, weights in pairs:
            for bone, w in weights.items():
                out[bone] = out.get(bone, 0.0) + weight * w
        return out

    w = BAT_WING
    for side, s in (("L", 1), ("R", -1)):
        m = lambda p: bat_mirror(p, s)
        lead = [m(w["shoulder"]), m(w["elbow"]), m(w["wrist"])]
        lead_bone = lambda u: f"Arm{side}" if bat_polyline(lead, u)[1] == 0 else f"Fore{side}"
        wrist, ankle = m(w["wrist"]), m(BAT_ANKLE)

        # The plagiopatagium, from the arm and forearm back to the trailing edge between the ankle and the fifth digit
        # (``bat_plagio``). Its leading edge rides the arm and forearm, its outer column the fifth digit, its inner one
        # the flank and ankle; inside, the weights blend over a lattice of helper bones (``BAT_MEMBRANE``) that follow
        # the posed bones, so the sheet folds with the wing instead of swinging rigidly with the arm or the leg.
        rest = bat_anchors(s)
        columns = {0.5: ["Body", *(f"Mem{k}{side}" for k in (1, 2)), f"Dig5{side}"], 1.0: [f"Leg{side}", *(f"Mem{k}{side}" for k in (3, 4)), f"Dig5{side}"]}

        def row(v, u):
            bones = columns[v]
            x = u * (len(bones) - 1)
            i = min(int(x), len(bones) - 2)
            return mix((1 - (x - i), {bones[i]: 1.0}), (x - i, {bones[i + 1]: 1.0}))

        def plagio_weigh(u, v):
            if v <= 0.5:
                return mix((1 - v / 0.5, {lead_bone(u): 1.0}), (v / 0.5, row(0.5, u)))
            return mix((1 - (v - 0.5) / 0.5, row(0.5, u)), ((v - 0.5) / 0.5, row(1.0, u)))

        sheet(lambda u, v: bat_plagio(rest, u, v), plagio_weigh, 9, 6)
        # The chiropatagium between the digits, fanned from the wrist, its trailing edge scalloped between the tips.
        for a, b, sag in (("Dig3", "Dig4", 0.22), ("Dig4", "Dig5", 0.16)):
            ta, tb = m(w[a]), m(w[b])
            sheet(lambda u, v, ta=ta, tb=tb, sag=sag: wrist + (ta.lerp(tb, v) - wrist) * u * (1 - sag * math.sin(math.pi * v)),
                  lambda u, v, a=a, b=b: {f"{a}{side}": 1 - v, f"{b}{side}": v}, 6, 4, pinch=(0.0,))
        # The propatagium in front of the elbow, from the shoulder straight to the wrist.
        sheet(lambda u, v: m(w["shoulder"]).lerp(wrist, u).lerp(bat_polyline(lead, u)[0], v) + Vector((0.012 * math.sin(math.pi * u) * (1 - v), 0, 0)),
              lambda u, v: mix((1 - v, {f"Arm{side}": 1 - u, f"Fore{side}": u}), (v, {lead_bone(u): 1.0})), 10, 2, pinch=(0.0, 1.0))
        # The tail membrane, from the leg to the tail, its trailing edge scalloped forward.
        hip = m(BAT_HIP)
        sheet(lambda u, v: hip.lerp(ankle, u).lerp(BAT_TAIL[0].lerp(BAT_TAIL[1], u), v) + Vector((0.025 * u * math.sin(math.pi * v), 0, 0)),
              lambda u, v: {f"Leg{side}": 1 - v, "Tail": v}, 4, 3)


# A pose state: the body's offset (x, z) and turns (pitch nose-down, roll left wing up, yaw), the head's pitch, yaw and
# tilt, the jaw's gape, the ears laid back, each wing's raise, sweep back, twist and fold, the legs' swing (feet up +) and
# spread, and the tail. Clips blend between states.
BAT_NEUTRAL = {"x": 0.0, "z": 0.0, "pitch": 0.0, "roll": 0.0, "yaw": 0.0, "head": 0.0, "look": 0.0, "tilt": 0.0, "jaw": 0.0, "ears": 0.0,
               **{f"{key}{side}": 0.0 for key in ("raise", "back", "twist", "fold") for side in "LR"}, "legs": 0.0, "spread": 0.0, "tail": 0.0}


def bat_state(base=None, **changes):
    state = dict(base or BAT_NEUTRAL)
    for key, value in changes.items():
        if key in ("raise", "back", "twist", "fold"):
            state[f"{key}L"] = state[f"{key}R"] = value
        else:
            state[key] = value
    return state


def bat_mix(a, b, s):
    return {key: a[key] + (b[key] - a[key]) * s for key in a}


def bat_fly(p, amplitude=50.0, base=10.0, flex=0.38):
    """The flight wingbeat at phase ``p`` (0 at the top of the upstroke): the extended wings sweep down and forward, then
    flex at the elbow and wrist and rise up and back; the body lifts on each downstroke."""
    a = 2 * math.pi * p
    return bat_state(z=-0.02 * math.cos(a), pitch=-3 * math.sin(a), head=3 * math.sin(a), ears=25, legs=10 + 6 * math.sin(a + 1),
                     tail=5 * math.sin(a + 1), **{"raise": base + amplitude * math.cos(a), "back": 4 - 8 * math.sin(a), "twist": 8 * math.sin(a),
                                                  "fold": 0.05 + flex * (0.5 + 0.5 * math.sin(a - math.pi))})


def bat_perch(u):
    """Hanging head down from its feet, wings folded and wrapped round the body, the tail tucked under; the head lifted to
    look out, the ears flicking, and once a loop the left wing half opens in a stretch."""
    stretch = curve(u, (0.5, 0), (0.58, 1), (0.66, 1), (0.74, 0))
    state = bat_state(pitch=90, roll=2 * wave(u, 1), z=0.002 * wave(u, 4), head=62 + 4 * wave(u, 2), tilt=24 * wave(u, 1, 0.1),
                      ears=8 * max(0.0, wave(u, 3, 0.2)) ** 4, fold=1.0, legs=0, spread=14, tail=-80)
    state.update(raiseL=-25 + 30 * stretch, foldL=1 - 0.5 * stretch, backL=-15 * stretch, raiseR=-25)
    return state


def bat_assemble(state):
    q = state
    pose = {"Body": [("loc", (q["x"], 0, q["z"])), (X, q["roll"]), (Y, q["pitch"]), (Z, q["yaw"])],
            "Head": [(Z, q["look"]), (Y, q["head"]), (X, q["tilt"])], "Jaw": [(Y, q["jaw"])], "Tail": [(Y, q["tail"])]}
    for side, s in (("L", 1), ("R", -1)):
        folds = {}
        for bone, rotation in BAT_FOLD.items():
            # Part of the way to folded; the right wing's rotation mirrored across the body's midplane.
            axis, angle = Quaternion().slerp(rotation, q[f"fold{side}"]).to_axis_angle()
            folds[bone] = (tuple(axis) if s > 0 else (-axis.x, axis.y, -axis.z), math.degrees(angle))
        pose[f"Ear{side}"] = [(Y, -q["ears"])]
        pose[f"Arm{side}"] = [folds["Arm"], (Y, q[f"twist{side}"]), (Z, s * q[f"back{side}"]), (X, s * q[f"raise{side}"])]
        for bone in ("Fore", *BAT_DIGITS):
            pose[f"{bone}{side}"] = [folds[bone]]
        pose[f"Leg{side}"] = [(Z, -s * q["spread"]), (Y, q["legs"])]
        # The plagiopatagium's helpers sit where the posed wing puts their spot of the sheet, turned between the bones round it.
        turns, rest = bat_wing_fk(pose, side), bat_anchors(s)
        posed = bat_anchors(s, turns)
        for k, u, v in BAT_MEMBRANE:
            lead = turns["Arm"] if bat_polyline([rest["shoulder"], rest["elbow"], rest["wrist"]], u)[1] == 0 else turns["Fore"]
            axis, angle = lead.slerp(turns["Leg"].slerp(turns["Dig5"], u), v).to_axis_angle()
            pose[f"Mem{k}{side}"] = [("loc", tuple(bat_plagio(posed, u, v) - bat_plagio(rest, u, v))), (tuple(axis), math.degrees(angle))]
    return pose


def bat_pose(clip, u):
    return bat_assemble(bat_clip(clip, u))


def bat_clip(clip, u):
    t = u * CLIP_FRAMES["cave-bat"][clip]
    if clip == "Perch":
        return bat_perch(u)
    if clip == "Fly":
        return bat_fly(u)
    if clip == "Idle":
        # Hovering on the spot: body tipped up, the wings sculling forward and back, the head level and looking round.
        state = bat_fly(2 * u, amplitude=38, base=14, flex=0.3)
        a = 2 * math.pi * 2 * u
        state.update(pitch=-35 - 3 * math.sin(a), head=30 + 3 * math.sin(a), look=25 * wave(u, 1), legs=-25, backL=4 - 22 * math.sin(a), backR=4 - 22 * math.sin(a))
        return state
    if clip == "Launch":
        # Lets go: the head comes up, the feet release and it drops head first, the wings snap open as it swings out of
        # the drop into level flight with one hard downstroke, then rises into the flight wingbeat's first pose.
        start, end = bat_perch(0.0), bat_fly(0.0)
        state = bat_mix(start, end, curve(t, (2, 0), (12, 1)))
        state["pitch"] = 90 * (1 - curve(t, (3, 0), (10, 1))) - 12 * curve(t, (7, 0), (10, 1), (14, 0))
        state["head"] = curve(t, (0, 62), (4, 20), (10, -10), (16, end["head"]))
        open_ = curve(t, (3, 0), (6, 1))
        stroke = curve(t, (3, 0), (6, 60), (10, -45), (16, end["raiseL"]))
        for side in "LR":
            state[f"fold{side}"] = curve(t, (0, 1.0), (3, 0.9), (6, 0.04), (10, 0.06), (16, end["foldL"]))
            state[f"raise{side}"] = start[f"raise{side}"] + (stroke - start[f"raise{side}"]) * open_
            state[f"back{side}"] = curve(t, (3, 0), (6, -10), (10, -12), (16, end["backL"]))
        return state
    if clip == "Land":
        # Flares nose-up, brakes with the wings thrown forward, swings its feet up to the roost in a backward half
        # cartwheel and folds its wings round itself, hanging.
        start, end = bat_fly(0.0), bat_perch(0.0)
        state = bat_mix(start, end, curve(t, (6, 0), (16, 1)))
        state["pitch"] = curve(t, (0, 0), (5, -95), (11, -270), (16, -270))
        state["head"] = curve(t, (0, start["head"]), (5, 40), (11, 70), (16, end["head"]))
        for side in "LR":
            state[f"raise{side}"] = curve(t, (0, start[f"raise{side}"]), (3, 45), (6, -20), (9, 30), (12, -10), (16, end[f"raise{side}"]))
            state[f"back{side}"] = curve(t, (0, start[f"back{side}"]), (4, -28), (8, -10), (12, 0), (16, end[f"back{side}"]))
            state[f"fold{side}"] = curve(t, (0, start[f"fold{side}"]), (3, 0.06), (8, 0.15), (12, 0.75), (16, 1.0))
        state["legs"] = curve(t, (0, start["legs"]), (6, 20), (11, 0), (16, end["legs"]))
        return state
    if clip == "Dive_Windup":
        # The telegraph: one big flaring stroke up into an upright hover facing the target, the wings spread wide and
        # forward round it, the ears pinned and the jaw gaping in a trembling hiss; then it tips nose-down and half-folds
        # the wings back, loaded.
        fly = bat_fly(0.0)
        flare = bat_state(fly, pitch=-48, head=44, jaw=50, ears=45, legs=-30, z=0.04, **{"raise": 36, "back": -24, "twist": -15, "fold": 0.0})
        cocked = bat_dive_states()[0]
        state = bat_mix(fly, flare, curve(t, (0, 0), (3, 1)))
        state = bat_mix(state, cocked, curve(t, (8, 0), (12, 1)))
        tremble = math.sin(2 * math.pi * t / 2) * curve(t, (2, 0), (3, 1), (8, 1), (9, 0))
        for side in "LR":
            state[f"raise{side}"] += 5 * tremble
        state["jaw"] += 8 * tremble
        state["look"] = 6 * tremble
        return state
    if clip == "Dive_Contact":
        # The stoop: one hard downstroke drives it off, then the wings sweep back tight and the head stretches out as it
        # plunges, steepening; at 8/12 the wings fling open forward round the target, the body pitches up and the feet
        # rake forward as the jaw snaps shut; then one braking downstroke.
        cocked, plunge, strike, brake = bat_dive_states()
        state = bat_mix(cocked, plunge, curve(t, (0, 0), (5, 1)))
        state = bat_mix(state, strike, curve(t, (6.5, 0), (8, 1)))
        state = bat_mix(state, brake, curve(t, (8, 0), (12, 1)))
        state["jaw"] = curve(t, (0, 30), (4, 40), (7, 50), (8, 0), (9.5, 0), (12, 12))
        state["pitch"] += curve(t, (2, 0), (5, 0), (6.5, 8), (8, 0))
        for side in "LR":
            state[f"raise{side}"] += curve(t, (0, 0), (2, -40), (4, 0)) + 3 * math.sin(2 * math.pi * t / 2) * curve(t, (3, 0), (4, 1), (6, 1), (6.5, 0))
            state[f"fold{side}"] += curve(t, (0, 0), (2, -0.4), (4, 0))
        return state
    if clip == "Dive_Recover":
        # Exposed: two heavy, labouring wingbeats, sinking on the first, shaking its head after the bite, before it
        # climbs back into the flight wingbeat.
        brake = bat_dive_states()[3]
        settle = curve(t, (12, 0), (20, 1))
        flap = bat_fly(0.5 + 1.5 * t / 20, amplitude=62 - 12 * settle, flex=0.55 - 0.17 * settle)
        # Nose-up and stalling at first, levelling into the wingbeat's own pitch by the end.
        flap["pitch"] = curve(t, (0, -35), (4, -24), (14, -8), (20, 0)) + flap["pitch"] * settle
        state = bat_mix(brake, flap, curve(t, (0, 0), (4, 1)))
        state["z"] += -0.06 * curve(t, (0, 0), (6, 1), (14, 0.5), (20, 0))
        state["look"] = 22 * math.sin(2 * math.pi * t / 3) * curve(t, (1, 0), (2, 1), (8, 1), (10, 0))
        state["jaw"] = curve(t, (0, 12), (4, 22), (9, 0))
        state["ears"] = curve(t, (0, 50), (12, 25))
        return state
    if clip == "Hit":
        jolt = curve(t, (0, 0), (2, 1), (8, 0))
        state = bat_mix(bat_fly(0.0), bat_state(bat_fly(0.0), pitch=-20, roll=25, head=-20, look=15, jaw=35, ears=45, x=-0.04, z=0.03,
                                                **{"raise": 70, "fold": 0.45, "back": 10}), jolt)
        state["raiseR"] -= 20 * jolt
        return state
    # Death: a jolt and a shriek, the wings crumple and flail as it tumbles over once, then it lands belly-down with the
    # wings spread askew, bounces, a last twitch of the left wing, and lies still.
    fall, land = curve(t, (3, 0), (BAT_DEATH_LAND, 1)), curve(t, (BAT_DEATH_LAND - 2, 0), (BAT_DEATH_LAND + 2, 1))
    jolt = bat_state(bat_fly(0.0), pitch=-20, roll=-20, head=-25, jaw=55, ears=45, **{"raise": 75, "fold": 0.35})
    tumble = bat_state(pitch=25, head=-10, jaw=40, ears=40, legs=-30, raiseL=55, foldL=0.75, raiseR=-15, foldR=0.4, backL=20, backR=10)
    dead = bat_state(head=22, look=28, jaw=18, ears=30, legs=-15, spread=10, z=0.0, raiseL=10, foldL=0.22, backL=12, raiseR=34, foldR=0.4,
                     backR=25, twistL=8, twistR=24)
    state = bat_mix(bat_fly(0.0), jolt, curve(t, (0, 0), (3, 1)))
    state = bat_mix(state, tumble, curve(t, (3, 0), (6, 1)))
    state = bat_mix(state, dead, land)
    state["roll"] = 380 * fall - 20 * curve(t, (13, 0), (16, 1))
    state["raiseR"] += 25 * math.sin(2 * math.pi * t / 5) * curve(t, (4, 0), (6, 1), (11, 1), (13, 0))
    state["z"] += 0.015 * curve(t, (14, 0), (16, 1), (19, 0))
    state["raiseL"] += 7 * math.sin(2 * math.pi * (t - 20) / 4) * curve(t, (20, 0), (21, 1), (23, 1), (24, 0))
    return state


def bat_dive_states():
    """Dive_Contact's key states: cocked (Dive_Windup's end), the plunge, the strike at the contact and the brake."""
    fly = bat_fly(0.0)
    cocked = bat_state(fly, pitch=25, head=0, jaw=30, ears=55, legs=-40, z=0.0, **{"raise": 38, "back": 32, "twist": 10, "fold": 0.5})
    plunge = bat_state(fly, pitch=40, head=-8, jaw=40, ears=60, legs=-40, z=0.0, **{"raise": 20, "back": 50, "twist": 4, "fold": 0.68})
    strike = bat_state(fly, pitch=-35, head=35, jaw=0, ears=50, legs=-140, z=0.03, **{"raise": 8, "back": -35, "twist": -15, "fold": 0.0})
    brake = bat_state(fly, pitch=-35, head=25, jaw=12, ears=50, legs=-80, z=0.05, **{"raise": -40, "back": -20, "twist": -5, "fold": 0.05})
    return cocked, plunge, strike, brake


# Per bird: wingbeat degrees, walk style ("hop" or "step"), how far the neck dips to feed.
BIRD_MOTION = {"crow": (55, "step", 70), "songbird": (60, "hop", 60), "duck": (50, "step", 55), "heron": (40, "step", 60)}


def bird_pose(animal, clip, u):
    flap, gait, dip = BIRD_MOTION[animal]
    if clip == "Idle":
        look = 35 * wave(u, 1) if (u % 0.5) < 0.38 else 0
        return {"Body": [("loc", (0, 0, 0.002 * wave(u, 2)))], "Neck": [(Z, look), (Y, 5 * wave(u, 3))], "Head": [(Y, 6 * wave(u, 2, 0.2))],
                "Tail": [(Y, 6 * wave(u, 4))], "WingL": [(X, 2 * wave(u, 2))], "WingR": [(X, -2 * wave(u, 2))]}
    if clip == "Walk":
        if gait == "hop":
            lift = max(0.0, wave(u, 1))
            return {"Body": [("loc", (0, 0, 0.03 * lift))], "Neck": [(Y, 8 * wave(u, 1, 0.2))], "Tail": [(Y, -12 * lift)],
                    "LegL": [(Y, 25 * lift)], "LegR": [(Y, 25 * lift)]}
        return {"Body": [("loc", (0, 0, 0.004 * abs(wave(u, 1)))), (X, 5 * wave(u, 1))], "Neck": [(Y, 10 * wave(u, 2))],
                "Head": [(Y, -6 * wave(u, 2))], "LegL": [(Y, -26 * wave(u, 1))], "LegR": [(Y, 26 * wave(u, 1))],
                "Tail": [(Z, 8 * wave(u, 1))]}
    if clip == "Eat":
        peck = max(0.0, wave(u, 2)) ** 2
        return {"Body": [(Y, 22 + 5 * peck)], "Neck": [(Y, dip * 0.55 + dip * 0.45 * peck)], "Head": [(Y, 15 * peck)], "Tail": [(Y, -14)],
                "LegL": [(Y, -14)], "LegR": [(Y, -14)]}
    # Fly: wings unrolled flat and swept out, beating; legs tucked back; the body rises and falls against each stroke.
    beat = wave(u, 1)
    pose = {"Body": [("loc", (0, 0, -0.01 * beat))], "Neck": [(Y, -25 if animal == "heron" else 8)], "Tail": [(Y, -6 * beat)],
            "LegL": [(Y, 80)], "LegR": [(Y, 80)]}
    for s, wing in ((1, "WingL"), (-1, "WingR")):
        pose[wing] = [(Y, -math.degrees(BIRD_SPECS[animal]["body"][2])), (X, s * 34), (Z, -s * 88), (X, s * flap * beat)]
    return pose


CLIP_FRAMES = {
    "rabbit": {"Idle": 72, "Walk": 14, "Eat": 48},
    "boar": {"Idle": 96, "Walk": 28, "Eat": 72, "Run": 16, "Attack_A": 20, "Attack_B": 24, "Hit": 8, "Death": 32, "Alert": 20, **reaction_frames("boar")},
    "crow": {"Idle": 72, "Walk": 16, "Eat": 48, "Fly": 16}, "songbird": {"Idle": 48, "Walk": 10, "Eat": 32, "Fly": 8},
    "duck": {"Idle": 72, "Walk": 18, "Eat": 56, "Fly": 10}, "heron": {"Idle": 96, "Walk": 36, "Eat": 64, "Fly": 28},
    "bear": {"Idle": 96, "Walk": 32, "Eat": 72, "Run": 18, "Attack_A": 22, "Attack_B": 34, "Hit": 8, "Death": 36, "Alert": 24, **reaction_frames("bear")},
    "spider": {"Idle": 48, "Walk": 12, "Eat": 48, "Run": 10, "Attack_A": 18, "Attack_B": 24, "Hit": 8, "Death": 28, "Alert": 20, **reaction_frames("spider")},
    "marsh-lurker": {"Idle": 72, "Walk": 24, "Eat": 48, "Run": 14, "Attack_A": 18, "Attack_B": 26, "Hit": 8, "Death": 30, "Alert": 20, **reaction_frames("marsh-lurker")},
    "lynx": {"Idle": 96, "Walk": 24, "Run": 10, "Crouch_Stalk_Loop": 36, "Pounce_Windup": 12, "Pounce_Lunge": 12, "Pounce_Recover": 20,
             "Hit": 8, "Death": 32},
    "marsh-adder": {"Idle_Coil_Loop": 96, "Slither_Loop": 24, "Warn_Hiss_Loop": 32, "Strike": 10, "Strike_Recover": 20, "Hit": 8, "Death": 30},
    "highland-ram": {"Idle": 96, "Walk": 28, "Eat": 72, "Run": 14, "Attack_A": 22, "Attack_B": 30, "Hit": 8, "Death": 32, "Alert": 24},
    "badger": {"Idle": 72, "Walk": 24, "Eat": 48, "Run": 12, "Attack_A": 16, "Attack_B": 22, "Hit": 8, "Death": 32, "Alert": 24},
    "river-crayfish": {"Idle": 48, "Walk": 24, "Eat": 48, "Run": 12, "Attack_A": 30, "Attack_B": 24, "Hit": 8, "Death": 30, "Alert": 24},
    "bog-toad": {"Idle": 72, "Walk": 28, "Eat": 48, "Run": 14, "Attack_A": 24, "Attack_B": 24, "Hit": 8, "Death": 30, "Alert": 24},
    "cave-bat": {"Perch": 96, "Launch": 16, "Idle": 24, "Fly": 10, "Dive_Windup": 12, "Dive_Contact": 12, "Dive_Recover": 20, "Land": 16,
                 "Hit": 8, "Death": 30},
}


def build_authored(animal, collection):
    if animal in BIRDS:
        armature, mesh = build_bird(animal, collection)
        pose_of = lambda clip, u: bird_pose(animal, clip, u)
    else:
        armature, mesh = {"rabbit": build_rabbit, "boar": build_boar, "bear": build_bear, "spider": build_spider, "marsh-lurker": build_lurker,
                          "lynx": build_lynx, "marsh-adder": build_adder, "highland-ram": build_ram, "badger": build_badger,
                          "river-crayfish": build_crayfish, "bog-toad": build_toad, "cave-bat": build_bat}[animal](collection)
        pose_of = {"rabbit": rabbit_pose, "boar": boar_pose, "bear": bear_pose, "spider": spider_pose, "marsh-lurker": lurker_pose,
                   "lynx": lynx_pose, "marsh-adder": adder_pose, "highland-ram": ram_pose, "badger": badger_pose,
                   "river-crayfish": crayfish_pose, "bog-toad": toad_pose, "cave-bat": bat_pose}[animal]
    actions = {}
    for clip, count in CLIP_FRAMES[animal].items():
        action = bpy.data.actions.new(clip)
        slot_for(armature, action)
        # The lynx, adder, crayfish and toad key every frame: their planted feet and path-following body are solved per frame;
        # the bat its fast wingbeats.
        every = count <= 16 or clip in ONE_SHOT or animal in ("lynx", "marsh-adder", "river-crayfish", "bog-toad", "cave-bat")
        for frame in range(0, count + 1, 1 if every else 2):
            pose = pose_of(clip, frame / count)
            key_pose(armature, frame, pose)
            # The toad's throat pouch swells by scale (#783); key_pose skips the "Scale" entry, which names no bone.
            for bone, size in pose.get("Scale", {}).items():
                armature.pose.bones[bone].scale = (size,) * 3
                armature.pose.bones[bone].keyframe_insert("scale", frame=frame)
        actions[clip] = action
    for action in actions.values():
        for fcurve in getattr(action, "fcurves", ()):
            for point in fcurve.keyframe_points:
                point.interpolation = "LINEAR"
    return armature, [mesh], actions


# ---------------------------------------------------------------- organic surface (#782, #779)

# Material -> (detail, metres per texture repeat, roughness); detail None keeps a plain colour. Every animal lists every
# material and every material ships nonmetallic: the Quaternius GLBs author metallic 0.4 and roughness 0.415, which a PBR
# renderer draws as dull metal. Each detailed material multiplies its colour by a small tileable greyscale detail texture
# (glTF baseColorTexture times baseColorFactor), so coats read as hair or wool, the lurker as warty hide, the spider as
# bristled chitin, the adder as scales and the birds as feathers at the game camera rather than smooth plastic or metal.
# The textures are shared by kind, so the bundle carries each once.
EYE = (None, 0, 0.3)
PAINTED = ("painted", 0, 0.92)
COAT =lambda tile=0.3, roughness=0.9: ("hair", tile, roughness)
FEATHERS = lambda palette, animal: {f"{animal.capitalize()}-{key}": (("feather", 0.05 if animal == "songbird" else 0.1, 0.9) if key not in ("beak", "leg", "eye")
                                                                       else EYE if key == "eye" else ("skin", 0.04, 0.7) if key == "leg" else (None, 0, 0.55))
                                    for key in palette}
ORGANIC = {
    "stag": {"Material.002": COAT(), "Material.003": COAT(), "Material.010": COAT(), "Material.001": ("antler", 0.2, 0.7), "Material.011": EYE},
    "doe": {"Main": COAT(), "Main_Light": COAT(), "Main_Dark": COAT(), "Hooves": (None, 0, 0.7), "Eye_Lighter": EYE, "Eye_Black": EYE, "Eye_White": EYE},
    "fox": {"Main": COAT(0.16), "Main_Light": COAT(0.16), "Grey": COAT(0.16), "Black": COAT(0.16), "Eyes": EYE},
    "wolf": {"Main": COAT(0.22), "Main_Light": COAT(0.22), "Eyes_Black": EYE, "Nose": (None, 0, 0.5)},
    "rat": {"Grey": COAT(0.1), "Pink": ("skin", 0.06, 0.7)},
    "rabbit": {"Rabbit-fur": COAT(0.1), "Rabbit-pale": COAT(0.1), "Rabbit-pink": ("skin", 0.06, 0.7), "Rabbit-dark": EYE},
    # #961: the boar's and bear's coats are painted over their own unwrap (``paint``); "painted" keeps those UVs and textures.
    "boar": {"Boar-coat": PAINTED, "Boar-bristle": COAT(0.1, 0.95), "Boar-snout": ("skin", 0.06, 0.6),
             "Boar-tusk": ("horn", 0.05, 0.45), "Boar-hoof": ("horn", 0.04, 0.6), "Boar-eye": EYE},
    "bear": {"Bear-coat": PAINTED, "Bear-nose": ("skin", 0.03, 0.4), "Bear-claw": ("horn", 0.05, 0.5), "Bear-tooth": (None, 0, 0.45),
             "Bear-mouth": ("skin", 0.06, 0.5), "Bear-eye": EYE},
    "spider": {"Spider-body": ("chitin", 0.16, 0.6), "Spider-dark": ("chitin", 0.16, 0.6), "Spider-band": ("chitin", 0.16, 0.6),
               "Spider-mark": ("chitin", 0.16, 0.6), "Spider-eye": (None, 0, 0.2), "Spider-fang": ("horn", 0.04, 0.45)},
    "marsh-lurker": {"MarshLurker-back": ("hide", 0.14, 0.6), "MarshLurker-dark": ("hide", 0.14, 0.6), "MarshLurker-belly": ("skin", 0.1, 0.55),
                     "MarshLurker-eye": (None, 0, 0.25), "MarshLurker-pupil": EYE, "MarshLurker-mouth": ("skin", 0.06, 0.5),
                     "MarshLurker-tooth": (None, 0, 0.5)},
    "lynx": {"Lynx-coat": COAT(0.16), "Lynx-pale": COAT(0.16), "Lynx-spot": COAT(0.16), "Lynx-dark": COAT(0.16), "Lynx-eye": EYE,
             "Lynx-mouth": ("skin", 0.06, 0.6), "Lynx-tooth": (None, 0, 0.5)},
    "marsh-adder": {"Adder-scale": ("scales", 0.08, 0.6), "Adder-zig": ("scales", 0.08, 0.6), "Adder-belly": ("scales", 0.08, 0.55),
                    "Adder-eye": (None, 0, 0.25), "Adder-mouth": ("skin", 0.04, 0.5), "Adder-tongue": (None, 0, 0.5), "Adder-fang": (None, 0, 0.45)},
    "highland-ram": {"Ram-wool": ("wool", 0.24, 0.95), "Ram-fringe": ("wool", 0.2, 0.95), "Ram-face": ("hair", 0.16, 0.8),
                     "Ram-muzzle": ("hair", 0.16, 0.8), "Ram-horn": ("horn", 0.08, 0.6), "Ram-hoof": (None, 0, 0.8), "Ram-eye": (None, 0, 0.8)},
    # #783: a coarse grizzled coat, a dull stone-like crayfish shell and the toad's wet-matte warty hide.
    "badger": {"Badger-fur": COAT(0.14, 0.92), "Badger-dark": COAT(0.14, 0.92), "Badger-white": COAT(0.1, 0.85), "Badger-nose": (None, 0, 0.45),
               "Badger-claw": ("horn", 0.04, 0.55), "Badger-mouth": ("skin", 0.06, 0.6)},
    "river-crayfish": {"Crayfish-shell": ("chitin", 0.14, 0.8), "Crayfish-dark": ("chitin", 0.14, 0.8), "Crayfish-claw": ("chitin", 0.1, 0.75),
                       "Crayfish-tip": ("horn", 0.05, 0.7), "Crayfish-belly": ("chitin", 0.12, 0.75), "Crayfish-eye": EYE},
    "bog-toad": {"Toad-skin": ("hide", 0.1, 0.6), "Toad-dark": ("hide", 0.1, 0.6), "Toad-belly": ("skin", 0.08, 0.55), "Toad-throat": ("skin", 0.06, 0.5),
                 "Toad-eye": (None, 0, 0.25), "Toad-pupil": EYE, "Toad-mouth": ("skin", 0.05, 0.5)},
    # #784: a soft, dense coat and dull leather wings and ears, finely wrinkled and veined.
    "cave-bat": {"Bat-fur": COAT(0.08, 0.92), "Bat-pale": COAT(0.08, 0.92), "Bat-dark": ("skin", 0.05, 0.75), "Bat-membrane": ("membrane", 0.16, 0.78),
                 "Bat-mouth": ("skin", 0.04, 0.55), "Bat-tooth": (None, 0, 0.45), "Bat-eye": EYE},
    **{bird: FEATHERS(BIRD_SPECS[bird]["palette"], bird) for bird in BIRDS},
}
# The authored animals built from rigid parts shade smooth within SMOOTH_ANGLE and keep sharp creases (tube caps) beyond
# it, so their ellipsoids read as rounded bodies rather than faceted, polished solids. The ram sets its own smoothing.
SMOOTH_ANGLE = 75.0
DETAIL_SIZE = 128
HORN_RINGS = 20  # growth rings along a whole curl of the ram's horn


def lattice(ix, iy, seed):
    h = (ix * 374761393 + iy * 668265263 + seed * 982451653) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((h ^ (h >> 16)) & 0xFFFF) / 65535.0


def tile_noise(x, y, cells_x, cells_y, seed):
    """Smooth value noise over the unit square that tiles: ``cells_x`` by ``cells_y`` lattice cells."""
    fx, fy = x * cells_x, y * cells_y
    ix, iy = math.floor(fx), math.floor(fy)
    sx, sy = fx - ix, fy - iy
    sx, sy = sx * sx * (3 - 2 * sx), sy * sy * (3 - 2 * sy)
    at = lambda a, b: lattice(a % cells_x, b % cells_y, seed)
    top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx
    bottom = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx
    return top + (bottom - top) * sy


def detail_texel(kind, x, y):
    """The linear multiplier (r, g, b) of a detail texture at (x, y) in the unit square; about 0.9 on average."""
    if kind == "hair":  # streaked tufts of short strands along v over a soft mottle, coarse enough to read at the game camera
        n = 0.45 * tile_noise(x, y, 24, 4, 1) + 0.35 * tile_noise(x, y, 48, 8, 2) + 0.2 * tile_noise(x, y, 96, 16, 3)
        b = (0.88 + 0.65 * (n - 0.5)) * (0.88 + 0.22 * tile_noise(x, y, 6, 6, 4))
        return b, b, b * 0.97
    if kind == "wool":  # clumped locks, darker and warmer in the creases between them
        c = 0.5 * tile_noise(x, y, 16, 16, 5) + 0.3 * tile_noise(x, y, 32, 32, 6) + 0.2 * tile_noise(x, y, 64, 64, 7)
        s = min(max((c - 0.25) / 0.5, 0.0), 1.0)
        b = 0.68 + 0.34 * s * s * (3 - 2 * s)
        return b, b * (0.95 + 0.05 * b), b * (0.86 + 0.14 * b)
    if kind == "horn":  # growth rings across v, a little uneven, with fine grain
        ring = 0.5 + 0.5 * math.cos(2 * math.pi * (8 * y + 0.3 * tile_noise(x, y, 4, 8, 8)))
        b = 0.8 + 0.16 * ring + 0.22 * (tile_noise(x, y, 32, 16, 9) - 0.5)
        return b, b * 0.98, b * 0.93
    if kind == "antler":  # grooves along v and a rough burr
        b = 0.66 + 0.4 * tile_noise(x, y, 24, 3, 10) + 0.14 * (tile_noise(x, y, 64, 64, 11) - 0.5)
        return b, b, b * 0.98
    if kind == "skin":  # soft blotches, ruddier where darker, with a fine pore grain
        m = tile_noise(x, y, 6, 6, 12)
        b = 0.9 + 0.16 * (m - 0.5) + 0.08 * (tile_noise(x, y, 48, 48, 13) - 0.5)
        return b * (1.0 + 0.04 * (0.5 - m)), b, b * (0.97 + 0.06 * m)
    if kind == "feather":  # overlapping rows of round-tipped feathers, darker at each tip's rim, with barbs along v
        row = math.floor(y * 8)
        fx = x * 6 + 0.5 * (row % 2)
        cx, cy = fx - math.floor(fx) - 0.5, y * 8 - row
        rim = smoothstep(0.7, 0.95, cy + 1.2 * cx * cx)
        b = (0.98 - 0.3 * rim + 0.1 * (tile_noise(x, y, 48, 6, 14) - 0.5)) * (0.9 + 0.16 * tile_noise(x, y, 4, 4, 15))
        return b, b * 0.98, b * 0.95
    if kind == "hide":  # the lurker's warty amphibian hide: raised pale-topped warts with dark rims over large mottling
        w = 0.65 * tile_noise(x, y, 14, 14, 16) + 0.35 * tile_noise(x, y, 28, 28, 17)
        wart, rim = smoothstep(0.58, 0.7, w), smoothstep(0.5, 0.58, w) - smoothstep(0.58, 0.66, w)
        b = (0.92 + 0.22 * wart - 0.22 * rim) * (0.78 + 0.34 * tile_noise(x, y, 3, 3, 18))
        return b * (1.0 - 0.04 * wart), b, b * (0.92 + 0.06 * wart)
    if kind == "chitin":  # the spider's segmented plates with dark seams across v, a dull sheen mottle and fine bristles
        seam = smoothstep(0.82, 0.97, 0.5 + 0.5 * math.cos(2 * math.pi * (6 * y + 0.25 * tile_noise(x, y, 3, 6, 19))))
        bristle = 0.5 * tile_noise(x, y, 64, 8, 20) + 0.5 * tile_noise(x, y, 128, 16, 21)
        b = (0.95 - 0.45 * seam + 0.42 * (bristle - 0.5)) * (0.86 + 0.26 * tile_noise(x, y, 4, 4, 22))
        return b, b * 0.97, b * 0.92
    if kind == "membrane":  # the bat's wing leather: fine elastin wrinkles across x, a faint network of veins and a soft mottle
        wrinkle = 0.5 + 0.5 * math.cos(2 * math.pi * (12 * x + 0.8 * tile_noise(x, y, 3, 6, 24)))
        vein = 1 - smoothstep(0.0, 0.04, abs(tile_noise(x, y, 5, 5, 25) - 0.5))
        b = (0.95 - 0.12 * wrinkle - 0.2 * vein + 0.08 * (tile_noise(x, y, 64, 64, 26) - 0.5)) * (0.86 + 0.24 * tile_noise(x, y, 3, 3, 27))
        return b * (1.0 + 0.05 * vein), b * (0.97 - 0.04 * vein), b * (0.95 - 0.04 * vein)
    # scales: staggered rows of keeled oval scales across v, each darker at its rim, with a slight per-scale tint
    row = math.floor(y * 10)
    fx = x * 8 + 0.5 * (row % 2)
    cell = math.floor(fx)
    cx, cy = fx - cell - 0.5, y * 10 - row - 0.5
    rim = smoothstep(0.32, 0.5, math.hypot(cx * 1.15, cy))
    tint = lattice(cell % 8, row % 10, 23)
    b = (1.0 - 0.36 * rim + 0.12 * (0.5 - abs(cx)) - 0.06) * (0.9 + 0.14 * tint)
    return b, b * 0.98, b * 0.93


def smoothstep(a, b, v):
    s = min(max((v - a) / (b - a), 0.0), 1.0)
    return s * s * (3 - 2 * s)


def detail_image(name, kind):
    image = bpy.data.images.new(name, DETAIL_SIZE, DETAIL_SIZE, alpha=False)
    srgb = lambda v: 12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055
    pixels = []
    for j in range(DETAIL_SIZE):
        for i in range(DETAIL_SIZE):
            pixels += [round(srgb(min(c, 1.0)) * 255) / 255 for c in detail_texel(kind, i / DETAIL_SIZE, j / DETAIL_SIZE)] + [1.0]
    image.pixels = pixels
    image.pack()
    return image


def organic_surface(animal, meshes):
    """UV-map ``meshes`` (box-projected at the shipped size; the ram's horns along their curl), give every material its
    ``ORGANIC`` roughness, metallic 0 and detail texture, and smooth the authored animals' rigid parts."""
    spec = ORGANIC[animal]
    missing = sorted({s.material.name for obj in meshes for s in obj.material_slots if s.material} - set(spec))
    if missing:
        raise ValueError(f"{animal}: ORGANIC lists no surface for {missing}")
    zs = [(obj.matrix_world @ v.co).z for obj in meshes for v in obj.data.vertices]
    height = ANIMALS[animal]["height"]
    metre = height / (max(zs) - min(zs)) if height else 1.0  # metres per world unit once shipped
    for obj in meshes:
        mesh = obj.data
        if ANIMALS[animal]["format"] == "authored" and animal != "highland-ram":
            mesh.shade_smooth()
            # The sculpted furred bodies (#961) shade smooth throughout: a sharp crease on a tuft would split its normals
            # into a seam the levels of detail cannot collapse across.
            if animal not in SCULPTED:
                mesh.set_sharp_from_angle(angle=math.radians(SMOOTH_ANGLE))
        layer = mesh.uv_layers.get("UVMap") or mesh.uv_layers.new(name="UVMap")
        normals = obj.matrix_world.to_3x3().inverted().transposed()
        for poly in mesh.polygons:
            material = obj.material_slots[poly.material_index].material if obj.material_slots else None
            kind, tile, _ = spec.get(material.name if material else "", ("hair", 0.3, 0.8))
            if kind == "painted":  # its own unwrap, painted to it (#961)
                continue
            tile = tile or 0.3
            points = [obj.matrix_world @ mesh.vertices[mesh.loops[i].vertex_index].co for i in poly.loop_indices]
            if kind == "horn" and animal == "highland-ram":
                # Rings follow the angle round the curl's centre, unwrapped about the face's own angle.
                centre = sum(points, Vector((0, 0, 0))) / len(points)
                mid = math.atan2(centre.z - RAM_HORN[1], centre.x - RAM_HORN[0])
                for i, p in zip(poly.loop_indices, points):
                    phi = math.atan2(p.z - RAM_HORN[1], p.x - RAM_HORN[0])
                    phi = mid + (phi - mid + math.pi) % (2 * math.pi) - math.pi
                    layer.data[i].uv = ((abs(p.y) + math.hypot(p.x - RAM_HORN[0], p.z - RAM_HORN[1])) * metre / tile, phi * HORN_RINGS / (16 * math.pi))
                continue
            n = normals @ poly.normal
            axis = max(range(3), key=lambda k: abs(n[k]))
            for i, p in zip(poly.loop_indices, points):
                a, b = (p[k] for k in range(3) if k != axis)
                layer.data[i].uv = (a * metre / tile, b * metre / tile)
    images = {}
    materials = {slot.material.name: slot.material for obj in meshes for slot in obj.material_slots if slot.material}
    for name in sorted(materials):
        kind, _, roughness = spec[name]
        tree = materials[name].node_tree
        shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
        shader.inputs["Roughness"].default_value = roughness
        shader.inputs["Metallic"].default_value = 0.0
        if kind is None or kind == "painted":
            continue
        if kind not in images:
            images[kind] = detail_image(f"{animal}-{kind}", kind)
        texture = tree.nodes.new("ShaderNodeTexImage")
        texture.image = images[kind]
        mix = tree.nodes.new("ShaderNodeMix")
        mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        mix.inputs[7].default_value = shader.inputs["Base Color"].default_value
        tree.links.new(texture.outputs["Color"], mix.inputs[6])
        tree.links.new(mix.outputs[2], shader.inputs["Base Color"])


# ---------------------------------------------------------------- shared

def root_motion(animal, clip, scale):
    """How a consumer moves the root under the lynx's and adder's travelling clips, in metres at the shipped scale: a
    gait's even ``travelSpeed`` keeps every planted paw (or the adder's body on its path) still on the ground, and the
    pounce's ``rootTravel`` carries the lynx through its flight in a straight line."""
    if animal == "lynx" and clip in LYNX_GAITS:
        frames, duty, stride = LYNX_GAITS[clip][:3]
        return {"travelSpeed": round(scale * stride / (duty * frames / FPS), 4)}
    if animal == "lynx" and clip == "Pounce_Lunge":
        return {"rootTravel": {"metres": round(scale * LYNX_POUNCE["distance"], 4), "startSeconds": round(LYNX_POUNCE["takeoff"] / FPS, 5),
                               "endSeconds": round(LYNX_POUNCE["land"] / FPS, 5)}}
    if (animal, clip) in CHARGES:
        start, end, metres = CHARGES[animal, clip]
        return {"rootTravel": {"metres": metres, "startSeconds": round(start / FPS, 5), "endSeconds": round(end / FPS, 5)}}
    if animal == "marsh-adder" and clip == "Slither_Loop":
        return {"travelSpeed": round(scale * ADDER_SLITHER["wavelength"] / (CLIP_FRAMES[animal][clip] / FPS), 4)}
    return {}


def prepare(animal, source_path):
    """Load or build ``animal`` into the current scene, normalised; return its root and measurements."""
    spec = ANIMALS[animal]
    collection = bpy.context.scene.collection
    if spec["format"] == "authored":
        armature, meshes, actions = build_authored(animal, collection)
    else:
        armature, meshes, actions = load_source(animal, source_path)
    if animal in ORGANIC:
        organic_surface(animal, meshes)
    for name, action in actions.items():
        action.name = name
        action.use_fake_user = True

    root = bpy.data.objects.new(f"greyhaven.wild.{animal}", None)
    collection.objects.link(root)
    top = armature
    while top.parent:
        top = top.parent
    top.parent = root
    root.rotation_euler = (0.0, 0.0, math.radians(spec["turn"]))
    rest, move = spec.get("rest", "Idle"), spec.get("move", "Walk")
    slot_for(armature, actions[rest])
    scene = bpy.context.scene
    scene.frame_set(int(actions[rest].frame_range[0]))
    bpy.context.view_layer.update()
    low, high = bounds(meshes)
    root.scale = ((spec["height"] / (high.z - low.z)) if spec["height"] else 1.0,) * 3
    bpy.context.view_layer.update()
    low, high = bounds(meshes)
    if spec.get("origin") != "body":  # the bat keeps its origin at its centre (#784)
        root.location = Vector((-(low.x + high.x) / 2, -(low.y + high.y) / 2, -low.z))
    bpy.context.view_layer.update()
    low, high = bounds(meshes)

    # In-place check: the walk's horizontal travel of the mesh centre over the clip, in metres.
    slot_for(armature, actions[move])
    start, end = (int(round(v)) for v in actions[move].frame_range)
    centres = []
    for frame in (start, end):
        scene.frame_set(frame)
        bpy.context.view_layer.update()
        a, b = bounds(meshes)
        centres.append(((a.x + b.x) / 2, (a.y + b.y) / 2))
    travel = math.dist(centres[0], centres[1])
    flight = bat_flight(armature, meshes, actions) if spec.get("origin") == "body" else None
    slot_for(armature, actions[rest])
    scene.frame_set(int(actions[rest].frame_range[0]))
    return root, armature, meshes, actions, {
        "low": low, "high": high, "travel": travel, "flight": flight,
        "frames": {name: [int(round(v)) for v in action.frame_range] for name, action in actions.items()},
    }


def bat_flight(armature, meshes, actions):
    """Where the bat's centre origin sits for the consumer (#784): the grip point it hangs from in Perch, the height of the
    origin above the ground once the dead bat lies still, when it lands, and the span of its spread wings in Fly."""
    def measure(clip, frames):
        slot_for(armature, actions[clip])
        for frame in frames:
            bpy.context.scene.frame_set(frame)
            bpy.context.view_layer.update()
            yield bounds(meshes)

    _, perch = next(measure("Perch", [0]))
    dead, _ = next(measure("Death", [CLIP_FRAMES["cave-bat"]["Death"]]))
    span = max(b.x - a.x for a, b in measure("Fly", range(CLIP_FRAMES["cave-bat"]["Fly"])))
    return {"origin": "body", "gripHeight": round(perch.z, 4), "groundHeight": round(-dead.z, 4),
            "landSeconds": round(BAT_DEATH_LAND / FPS, 5), "wingspan": round(span, 4)}


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use_farm(inputs.load_source("farm"))
    animal = arguments["animal"]
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)
    scene = bpy.context.scene
    scene.render.fps, scene.render.fps_base = FPS, 1.0
    root, armature, meshes, actions, measured = prepare(animal, inputs.get("source"))
    bpy.ops.object.select_all(action="DESELECT")
    for obj in [root, *root.children_recursive]:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True,
        export_yup=True, export_texcoords=True, export_normals=True, export_tangents=False,
        export_animations=True, export_animation_mode="ACTIONS", export_force_sampling=True, export_frame_step=1,
        export_optimize_animation_size=False, export_optimize_animation_keep_anim_armature=True,
        export_skins=True, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    low, high = measured["low"], measured["high"]
    gltf = lambda v: [round(v.x, 5), round(v.z, 5), round(-v.y, 5)]  # glTF axes
    return {
        "recipe": "wildlife-v1", "animal": animal, "root": root.name, "armature": armature.name,
        "joints": len(armature.data.bones), "meshes": sorted(m.name for m in meshes),
        "materials": sorted({s.material.name for m in meshes for s in m.material_slots if s.material}),
        "idleBounds": {"min": gltf(Vector((low.x, high.y, low.z))), "max": gltf(Vector((high.x, low.y, high.z)))},
        "scale": round(root.scale.x, 6), "turnDegrees": ANIMALS[animal]["turn"],
        "clips": {name: {"frames": frames, "fps": scene.render.fps, "loop": name not in ONE_SHOT,
                         **({"contactSeconds": round(CONTACT_FRAMES[animal][name] / FPS, 5)} if name in CONTACT_FRAMES.get(animal, {}) else {}),
                         **root_motion(animal, name, root.scale.x)}
                  for name, frames in measured["frames"].items()},
        "walkTravel": round(measured["travel"], 4),
        "restClip": ANIMALS[animal].get("rest", "Idle"), "moveClip": ANIMALS[animal].get("move", "Walk"),
        **({"length": round(ADDER_LENGTH + 0.092, 4)} if animal == "marsh-adder" else {}),
        **({"flight": measured["flight"]} if measured["flight"] else {}),
    }
