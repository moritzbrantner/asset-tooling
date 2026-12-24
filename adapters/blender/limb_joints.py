"""The joints MPFB's ``game_engine`` rig leaves out of the arm, from its full rig: a forearm and an upper arm that roll
along their length, and the bones of the palm.

A forearm turns the palm over by two bones crossing, so the skin rolls evenly from elbow to wrist. With one joint the
whole roll falls on two rings, one at the elbow and one at the wrist, and pinches both. The full rig (``default``, CC0)
has the arm in halves and four metacarpals, with weights painted for them. Here each of the ``game_engine`` rig's
weights is split in the full rig's proportions, so nothing moves until a new joint does. The names are Unreal's, which
engines and handhold know as helpers.
"""
import json
import math
import os

from mathutils import Quaternion, Vector

SIDES = ("l", "r")
PALM = {"index": 1, "middle": 2, "ring": 3, "pinky": 4}
# joint: (its parent, the joint whose weights it shares, its groups in the full rig, the groups that stay)
SPLIT = {
    "upperarm_twist_01": ("upperarm", ("upperarm01",), ("upperarm02",)),
    "lowerarm_twist_01": ("lowerarm", ("lowerarm02",), ("lowerarm01",)),
    **{f"{finger}_metacarpal": ("hand", (f"metacarpal{k}",), ("wrist",)) for finger, k in PALM.items()},
}


def names():
    return [f"{joint}_{side}" for joint in SPLIT for side in SIDES]


def places(bones, side):
    """Each new joint's head and tail at rest."""
    at = lambda j: bones[f"{j}_{side}"].head
    out = {"upperarm_twist_01": (at("upperarm"), (at("upperarm") + at("lowerarm")) / 2),
           "lowerarm_twist_01": ((at("lowerarm") + at("hand")) / 2, at("hand"))}
    # The palm fans out from two places among the small bones of the wrist.
    inner, outer = at("hand").lerp((at("index_01") + at("middle_01")) / 2, .31), at("hand").lerp((at("ring_01") + at("pinky_01")) / 2, .42)
    for finger in PALM:
        out[f"{finger}_metacarpal"] = (inner if finger in ("index", "middle") else outer, at(f"{finger}_01"))
    return {j: (a.copy(), b.copy()) for j, (a, b) in out.items()}


def add(body, rig, directory):
    """Gives ``rig`` the joints and ``body``, still MakeHuman's whole mesh, their weights. ``directory`` holds MPFB's rigs."""
    import bpy
    with open(os.path.join(directory, "weights.default.json")) as file:
        painted = {name: dict(pairs) for name, pairs in json.load(file)["weights"].items()}
    for side in SIDES:
        S = side.upper()
        shares = {}  # joint shared -> {vertex: {new joint: part}}
        for joint, (parent, own, stay) in SPLIT.items():
            for name in own:
                for v, w in painted[f"{name}.{S}"].items():
                    shares.setdefault(parent, {}).setdefault(v, {})[joint] = w
        for parent, parts in shares.items():
            stay = {n for j, (p, _, names_) in SPLIT.items() if p == parent for n in names_}
            source = body.vertex_groups[f"{parent}_{side}"]
            groups = {j: body.vertex_groups.new(name=f"{j}_{side}") for j, (p, _, _) in SPLIT.items() if p == parent}
            weight = {v.index: g.weight for v in body.data.vertices for g in v.groups if g.group == source.index}
            for v, given in parts.items():
                if not weight.get(v):
                    continue
                total = sum(given.values()) + sum(painted[f"{n}.{S}"].get(v, 0) for n in stay)
                for joint, w in given.items():
                    groups[joint].add([v], weight[v] * w / total, "REPLACE")
                source.add([v], weight[v] * (1 - sum(given.values()) / total), "REPLACE")
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")
    bones = rig.data.edit_bones
    for side in SIDES:
        for joint, (head, tail) in places(bones, side).items():
            parent = bones[f"{SPLIT[joint][0]}_{side}"]
            bone = bones.new(f"{joint}_{side}")
            bone.head, bone.tail, bone.parent, bone.use_connect, bone.use_deform = head, tail, parent, False, True
            bone.align_roll(parent.z_axis)
    bpy.ops.object.mode_set(mode="OBJECT")


def roll(turn, axis=Vector((0, 1, 0))):
    """How far ``turn`` goes round ``axis``, in radians, and what is left of it without that."""
    along = Vector((turn.x, turn.y, turn.z)).dot(axis)
    angle = 2 * math.atan2(along, turn.w)
    angle = (angle + math.pi) % (2 * math.pi) - math.pi
    return angle, turn @ Quaternion(axis, -angle)


def key(rig, frames):
    """Keys the arm's rolling joints from the turns its action already has over ``frames``.

    The forearm's own joint keeps only the elbow's bend; its lower half takes half of all the roll between elbow and hand,
    and the hand, whose place and turn do not change, the rest. The upper arm's upper half gives back half of the roll."""
    pose, before = rig.pose.bones, {}
    if f"lowerarm_twist_01_{SIDES[0]}" not in pose:
        return
    import bpy
    read = []
    for i in range(frames):
        bpy.context.scene.frame_set(i)
        read.append({f"{j}_{s}": pose[f"{j}_{s}"].matrix_basis.to_quaternion() for j in ("upperarm", "lowerarm", "hand") for s in SIDES})
    for i, turns in enumerate(read):
        for side in SIDES:
            fore, hand, upper = (f"{j}_{side}" for j in ("lowerarm", "hand", "upperarm"))
            axis = Vector((0, 1, 0))
            own, bend = roll(turns[fore])
            bones = rig.data.bones
            rest = (bones[fore].matrix_local.inverted() @ bones[hand].matrix_local).to_quaternion()
            seen = rest @ turns[hand] @ rest.inverted()  # the hand's turn as the forearm sees it
            rest_roll, _ = roll(seen)
            half = (own + rest_roll) / 2
            whole = own + rest_roll
            if fore in before:  # past half a turn it goes on, not back
                whole += round((before[fore] - whole) / (2 * math.pi)) * 2 * math.pi
                half = whole / 2
            before[fore] = whole
            new = {fore: bend, f"lowerarm_twist_01_{side}": Quaternion(axis, half), hand: rest.inverted() @ Quaternion(axis, own) @ rest @ turns[hand],
                   f"upperarm_twist_01_{side}": Quaternion(axis, -roll(turns[upper])[0] / 2)}
            for name, q in new.items():
                target = pose[name]
                target.rotation_mode = "QUATERNION"
                if (name, "q") in before and before[name, "q"].dot(q) < 0:
                    q = -q
                before[name, "q"] = q
                target.rotation_quaternion = q
                target.keyframe_insert("rotation_quaternion", frame=i)
