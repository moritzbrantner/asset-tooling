"""The shared quadruped (#1324, #961, docs/kit-standard.md#creatures-and-characters): one deform skeleton, its layer of stock
Blender constraints, the bake of clips onto it with their checks, and a game mesh built along its bones.

A recipe declares this file as the Python input ``rig`` and binds ``inputs.load_source("rig")``. The animal faces +X, +Y is
its left and +Z up, in metres. The recipe owns the proportions, the paint and the choreography; this file owns the rest:

1. ``build_rig`` makes the 26 deform joints (``JOINTS``) from the animal's joint positions: one root, no bone scale.
2. ``add_controls`` adds the control bones and constraints. A clip keys only the body, the head's aim, the tail, the jaw and
   the four feet (``Pose``); inverse kinematics with a pole target solves each leg, a Damped Track aims the head, the
   shoulders and hips follow their foot through Transformation constraints and the tail's tip copies its base.
3. ``bake_clip`` keys the controls and runs Blender's Bake Action with visual keying, so a consumer gets plain joints.
   ``check_clip`` measures the result: a planted foot that slides, a joint that jumps, a loop that does not close or a body
   in the ground fails the build (``LIMITS``), as for the anatomical humans.
4. ``Shape`` builds one half of the mesh: ``trunk`` lofts the body from the rump to the snout, ``limb`` grows a leg out of a
   patch of it, both quad strips whose loops cross the bones, weighted smoothly by where they lie along the bones. ``join``
   mirrors it. Both halves share their texels: the mirrored half's UVs lie one unit aside while the coat is baked.
"""
import math

import bpy
from bpy_extras import anim_utils
from mathutils import Matrix, Quaternion, Vector

LEGS = ("FL", "FR", "HL", "HR")
JOINTS = (("Body", None), ("Spine", "Body"), ("Chest", "Spine"), ("Neck", "Chest"), ("Head", "Neck"), ("Jaw", "Head"), ("EarL", "Head"), ("EarR", "Head"),
          ("Tail", "Body"), ("Tail2", "Tail"),
          *((name + leg, parent + leg if parent != "trunk" else "Chest" if leg[0] == "F" else "Body")
            for leg in LEGS for name, parent in (("Shoulder", "trunk"), ("Leg", "Shoulder"), ("Shin", "Leg"), ("Paw", "Shin"))))
TRUNK = ("Body", "Spine", "Chest", "Neck", "Head")
X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
# The most of its length a standing leg stretches to: nearer to straight, the knee would snap as the foot leaves the ground.
REACH = 0.98
# What fails the build. A strike's joints may turn harder than a gait's.
LIMITS = {"slideMm": 1.0, "jumpDegrees": 30.0, "strikeDegrees": 60.0, "seamDegrees": 0.1, "sinkMm": 25.0}


def side(leg):
    return 1 if leg[1] == "L" else -1


def turn(axis, degrees):
    return Quaternion(axis, math.radians(degrees))


def smooth(a, b, x):
    t = min(max((x - a) / (b - a), 0.0), 1.0)
    return t * t * (3 - 2 * t)


def about(point, rotation, shift=Vector()):
    """The armature-space move that turns everything about ``point`` and then shifts it."""
    return Matrix.Translation(point + shift) @ rotation.to_matrix().to_4x4() @ Matrix.Translation(-point)


# ---------------------------------------------------------------- the skeleton

def mirrored(name):
    return name[:-1] + "R" if name.endswith("L") else name


def build_rig(name, joints, collection):
    """The deform armature from ``joints``: joint -> (head, tail) for the middle and the left side; the right mirrors it.
    Every bone's local X is the animal's left, so a turn about it is a pitch on every joint."""
    places = {}
    for joint, (head, tail) in joints.items():
        places[joint] = (Vector(head), Vector(tail))
        if joint[-1] == "L":
            places[mirrored(joint)] = tuple(Vector((p.x, -p.y, p.z)) for p in places[joint])
    if set(places) != {joint for joint, _ in JOINTS}:
        raise ValueError(f"{name}: joints {sorted(set(places) ^ {joint for joint, _ in JOINTS})} do not match the shared quadruped")
    data = bpy.data.armatures.new(name)
    armature = bpy.data.objects.new(name, data)
    collection.objects.link(armature)
    bpy.context.view_layer.objects.active = armature
    bpy.ops.object.mode_set(mode="EDIT")
    for joint, parent in JOINTS:
        bone = data.edit_bones.new(joint)
        bone.head, bone.tail = places[joint]
        bone.align_roll(Y.cross(bone.tail - bone.head))
        if parent:
            bone.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    for bone in armature.pose.bones:
        bone.rotation_mode = "QUATERNION"
    return armature


def add_controls(armature, swing):
    """The control layer: ``foot.*``, ``pole.*`` and ``look``, and the constraints that make the joints follow them.
    ``swing`` per leg pair ("F", "H") is how the shoulder or hip follows its foot: degrees per metre the foot goes
    forward and per metre it comes up toward the body."""
    data = armature.data
    rest = {bone.name: (bone.head_local.copy(), bone.tail_local.copy()) for bone in data.bones}
    bpy.context.view_layer.objects.active = armature
    bpy.ops.object.mode_set(mode="EDIT")
    controls = []

    def control(name, head, tail, parent=None, roll=None):
        bone = data.edit_bones.new(name)
        bone.head, bone.tail, bone.use_deform = head, tail, False
        bone.align_roll(roll or Y.cross(bone.tail - bone.head))
        if parent:
            bone.parent = data.edit_bones[parent]
        controls.append(name)

    for leg in LEGS:
        control(f"foot.{leg}", *rest[f"Paw{leg}"])
        knee = rest[f"Shin{leg}"][0]
        # the leg goes on bending the way it is bent at rest
        ahead = -1 if (rest[f"Leg{leg}"][0] + rest[f"Shin{leg}"][1]).x / 2 > knee.x else 1
        control(f"pole.{leg}", knee + X * 0.8 * ahead, knee + X * 0.8 * ahead + Z * 0.1, "Chest" if leg[0] == "F" else "Body")
    head, nose = rest["Head"]
    aim = (nose - head).normalized()
    control("look", head + aim * 2, head + aim * 2.1, "Body")
    bpy.ops.object.mode_set(mode="OBJECT")
    bones = armature.pose.bones
    for name in controls:
        bones[name].rotation_mode = "QUATERNION"

    def constrain(bone, kind, subtarget, **settings):
        made = bones[bone].constraints.new(kind)
        made.target, made.subtarget = armature, subtarget
        for key, value in settings.items():
            setattr(made, key, value)
        return made

    for leg in LEGS:
        trunk = "Chest" if leg[0] == "F" else "Body"
        forward, up = swing[leg[0]]
        # where the foot rests in the trunk bone's own space: its Y runs forward, its Z up
        at = data.bones[trunk].matrix_local.inverted() @ rest[f"Paw{leg}"][0]
        for axis, gain in (("y", -forward), ("z", up)):
            follow = constrain(f"Shoulder{leg}", "TRANSFORM", f"foot.{leg}", target_space="CUSTOM", owner_space="LOCAL", space_object=armature,
                               space_subtarget=trunk, map_from="LOCATION", map_to="ROTATION", use_motion_extrapolate=True, mix_mode_rot="ADD", map_to_x_from=axis.upper())
            setattr(follow, f"from_min_{axis}", getattr(at, axis) - 1)
            setattr(follow, f"from_max_{axis}", getattr(at, axis) + 1)
            follow.to_min_x_rot, follow.to_max_x_rot = math.radians(-gain), math.radians(gain)
        # the wrist and hock are hinges
        shin = bones[f"Shin{leg}"]
        shin.lock_ik_y = shin.lock_ik_z = True
        constrain(f"Shin{leg}", "IK", f"foot.{leg}", pole_target=armature, pole_subtarget=f"pole.{leg}", chain_count=2, use_stretch=False, iterations=500,
                  pole_angle=pole_angle(armature, leg))
        constrain(f"Paw{leg}", "COPY_ROTATION", f"foot.{leg}")
    constrain("Head", "DAMPED_TRACK", "look", track_axis="TRACK_Y")
    constrain("Tail2", "COPY_ROTATION", "Tail", target_space="LOCAL", owner_space="LOCAL")
    return controls


def pole_angle(armature, leg):
    """The pole angle at which the leg's inverse kinematics leaves the rest pose as it is."""
    base, tip = armature.data.bones[f"Leg{leg}"], armature.data.bones[f"Shin{leg}"]
    pole = armature.data.bones[f"pole.{leg}"].head_local
    normal = (tip.tail_local - base.head_local).cross(pole - base.head_local)
    projected = normal.cross(base.tail_local - base.head_local)
    x_axis = base.matrix_local.to_3x3().col[0]
    angle = x_axis.angle(projected)
    return -angle if x_axis.cross(projected).angle(base.tail_local - base.head_local) < 1 else angle


# ---------------------------------------------------------------- poses

class Foot:
    """Where a foot is: ``x``, ``y``, ``z`` from where it rests, turned ``pitch`` degrees about its toe (toe down positive).
    ``carry`` (0 to 1) hangs it on the body instead of the ground, ``cx``, ``cy``, ``cz`` from where it rests there.
    ``planted`` marks a frame in which it must not slide."""

    def __init__(self, x=0.0, y=0.0, z=0.0, pitch=0.0, carry=0.0, cx=0.0, cy=0.0, cz=0.0, cpitch=0.0, planted=None):
        self.x, self.y, self.z, self.pitch, self.carry = x, y, z, pitch, carry
        self.cx, self.cy, self.cz, self.cpitch = cx, cy, cz, cpitch
        self.planted = (z == 0 and carry == 0 and pitch == 0) if planted is None else planted


class Pose:
    """One frame of a clip: turns are (roll, pitch, yaw) degrees, positive to the right side down, nose down and to the left."""

    def __init__(self, move=(0, 0, 0), body=(0, 0, 0), spine=(0, 0, 0), head=(0, 0, 0), neck=0.45, jaw=0.0, ears=0.0, tail=(0, 0), feet=None, grounded=0.0, pivot=0.5):
        self.move, self.body, self.spine, self.head, self.neck = move, body, spine, head, neck
        self.jaw, self.ears, self.tail, self.feet = jaw, ears, tail, feet or {}
        self.grounded = grounded  # how far the body lies on the ground: its lowest point is then put there
        self.pivot = pivot  # where the body turns, from over the hind legs (0) to over the forelegs (1)
        self.lower = 0.0  # how far the bake sank the body, for its legs to reach or to lie on the ground


def spun(rolled):
    roll, pitch, yaw = rolled
    return turn(Z, yaw) @ turn(Y, pitch) @ turn(X, roll)


def key(armature, controls, frame, pose):
    data, bones = armature.data, armature.pose.bones
    head_of = lambda name: data.bones[name].head_local
    turned = {"Body": spun(pose.body)}
    half = tuple(v / 2 for v in pose.spine)
    turned["Spine"] = turned["Chest"] = spun(half)
    turned["Neck"] = spun(tuple(v * pose.neck for v in pose.head))
    turned["Jaw"] = turn(Y, pose.jaw)
    turned["EarL"], turned["EarR"] = turn(Y, -pose.ears), turn(Y, -pose.ears)
    turned["Tail"] = turn(Z, pose.tail[1]) @ turn(Y, pose.tail[0])
    move = Vector(pose.move) - Z * pose.lower
    hind, fore = head_of("LegHL").x, head_of("LegFL").x
    body = about(Vector((hind + (fore - hind) * pose.pivot, 0, head_of("Body").z)), turned["Body"], move)
    placed = {"Body": body}
    # the look target: where the head's own aim points from where the neck carries it, in the body's rest frame
    neck = Matrix()
    for name in ("Spine", "Chest", "Neck"):
        neck = neck @ about(head_of(name), turned[name])
    skull = head_of("Head")
    aim = (data.bones["Head"].tail_local - skull).normalized()
    trunk = (turned["Spine"] @ turned["Chest"])
    placed["look"] = Matrix.Translation(neck @ skull + trunk @ spun(pose.head) @ aim * 2 - (skull + aim * 2))
    turned["Head"] = spun((pose.head[0] * (1 - pose.neck), 0, 0))
    for leg in LEGS:
        foot = pose.feet.get(leg) or Foot()
        ankle, toe = data.bones[f"Paw{leg}"].head_local, data.bones[f"Paw{leg}"].tail_local
        toe = Vector((toe.x, toe.y, 0))
        stand = about(toe, turn(Y, foot.pitch), Vector((foot.x, foot.y * side(leg), foot.z)))
        if foot.carry:
            hung = body @ about(ankle, turn(Y, foot.cpitch), Vector((foot.cx, foot.cy * side(leg), foot.cz)))
            at = (stand @ ankle).lerp(hung @ ankle, foot.carry)
            q = stand.to_quaternion().slerp(hung.to_quaternion(), foot.carry)
            stand = about(ankle, q, at - ankle)
        placed[f"foot.{leg}"] = stand
    for name in [joint for joint, _ in JOINTS] + controls:
        bone, rest = bones[name], data.bones[name].matrix_local
        if name in placed:
            basis = rest.inverted() @ placed[name] @ rest
            bone.location, bone.rotation_quaternion = basis.to_translation(), basis.to_quaternion()
        else:
            q = rest.to_quaternion()
            bone.location, bone.rotation_quaternion = (0, 0, 0), q.inverted() @ turned.get(name, Quaternion()) @ q
        bone.keyframe_insert("location", frame=frame)
        bone.keyframe_insert("rotation_quaternion", frame=frame)


def fcurves(action):
    return [curve for layer in action.layers for strip in layer.strips for bag in strip.channelbags for curve in bag.fcurves]


def activate(armature, action):
    animation = armature.animation_data or armature.animation_data_create()
    animation.action = action
    if action and animation.action_suitable_slots:
        animation.action_slot = animation.action_suitable_slots[0]


def lowest(meshes):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    low = math.inf
    for obj in meshes:
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        low = min(low, min((evaluated.matrix_world @ v.co).z for v in mesh.vertices))
        evaluated.to_mesh_clear()
    return low


def missed(armature, pose):
    """How far the farthest planted foot is out of its leg's reach (``REACH`` of the leg's length) in the current frame."""
    bones, away = armature.pose.bones, 0.0
    for leg in LEGS:
        if (pose.feet.get(leg) or Foot()).planted:
            upper, lower = bones[f"Leg{leg}"], bones[f"Shin{leg}"]
            away = max(away, (bones[f"foot.{leg}"].head - upper.head).length - REACH * (upper.bone.length + lower.bone.length))
    return away


def sink_to_reach(armature, controls, poses, loop, slope):
    """Lower the body where a planted foot would otherwise be pulled off its place, ``slope`` metres a frame at most, so
    that it sinks and rises smoothly around such a frame."""
    scene = bpy.context.scene
    needs = [0.0] * len(poses)
    for frame, pose in enumerate(poses):
        for _ in range(12):
            scene.frame_set(frame)
            miss = missed(armature, pose)
            if miss < 2e-4 or pose.grounded:
                break
            needs[frame] += miss * 1.2 + 5e-4
            pose.lower = needs[frame]
            key(armature, controls, frame, pose)
    count = len(poses) - 1
    for frame, pose in enumerate(poses):
        if not pose.grounded:
            away = lambda other: min(abs(frame - other), count - abs(frame - other)) if loop else abs(frame - other)
            pose.lower = max(0.0, *(need - slope * away(other) for other, need in enumerate(needs)))
    if any(pose.grounded for pose in poses):  # going down and getting up, without a jolt as the body meets the ground
        lowers = [pose.lower for pose in poses]
        for frame, pose in enumerate(poses[1:-1], 1):
            eased = (lowers[frame - 1] + 2 * lowers[frame] + lowers[frame + 1]) / 4
            pose.lower = eased if pose.grounded else max(eased, needs[frame])
    for frame, pose in enumerate(poses):
        key(armature, controls, frame, pose)


def bake_clip(armature, controls, meshes, name, poses, loop=False, slope=0.01):
    """``poses``: one ``Pose`` per frame. Key the controls and bake what the joints do to a plain action."""
    scene = bpy.context.scene
    keyed = bpy.data.actions.new(f"{name}.controls")
    activate(armature, keyed)
    for frame, pose in enumerate(poses):
        key(armature, controls, frame, pose)
    resting = [frame for frame, pose in enumerate(poses) if pose.grounded]
    for _ in range(3):  # a lying body rests on whatever lies lowest; its legs shift a little as it is lowered
        for frame in resting:
            scene.frame_set(frame)
            poses[frame].lower += lowest(meshes) * poses[frame].grounded
            key(armature, controls, frame, poses[frame])
    sink_to_reach(armature, controls, poses, loop, slope)
    bpy.context.view_layer.objects.active = armature
    armature.select_set(True)
    bpy.ops.object.mode_set(mode="POSE")
    options = anim_utils.BakeOptions(only_selected=False, do_pose=True, do_object=False, do_visual_keying=True, do_constraint_clear=False, do_parents_clear=False,
                                     do_clean=False, do_location=True, do_rotation=True, do_scale=False, do_bbone=False, do_custom_props=False)
    action = anim_utils.bake_action(armature, action=None, frames=range(len(poses)), bake_options=options)
    bpy.ops.object.mode_set(mode="OBJECT")
    activate(armature, None)
    bpy.data.actions.remove(keyed)
    action.name = name
    action.use_fake_user = True
    for layer in action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                for curve in list(bag.fcurves):
                    bone = curve.data_path.split('"')[1]
                    if bone in controls or (curve.data_path.endswith("location") and bone != "Body"):
                        bag.fcurves.remove(curve)
                    else:
                        for point in curve.keyframe_points:
                            point.interpolation = "LINEAR"
    return action


def drop_controls(armature, controls):
    """Leave the deform joints only: the clips are baked."""
    for bone in armature.pose.bones:
        for constraint in list(bone.constraints):
            bone.constraints.remove(constraint)
        bone.lock_ik_y = bone.lock_ik_z = False
    bpy.context.view_layer.objects.active = armature
    bpy.ops.object.mode_set(mode="EDIT")
    for name in controls:
        armature.data.edit_bones.remove(armature.data.edit_bones[name])
    bpy.ops.object.mode_set(mode="OBJECT")
    for bone in armature.pose.bones:
        bone.matrix_basis = Matrix()


def check_clip(armature, meshes, action, poses, loop, speed=0.0, strike=()):
    """Measure a baked clip and name what a viewer would notice. ``speed`` (m/s) is how fast the consumer moves the root:
    a planted foot then runs backward at exactly that speed. ``strike``: the frames around a blow, where joints snap."""
    scene = bpy.context.scene
    activate(armature, action)
    fps = scene.render.fps
    turns, soles, sink = [], [], 0.0
    for frame in range(len(poses)):
        scene.frame_set(frame)
        turns.append({bone.name: (bone.parent.matrix.inverted() @ bone.matrix if bone.parent else bone.matrix).to_quaternion() for bone in armature.pose.bones})
        soles.append({leg: [armature.pose.bones[f"Paw{leg}"].head.copy(), armature.pose.bones[f"Paw{leg}"].tail.copy()] for leg in LEGS})
        sink = max(sink, -lowest(meshes))
    slide, slid = 0.0, None
    for leg in LEGS:
        start = None
        for frame, pose in enumerate(poses):
            if not (pose.feet.get(leg) or Foot()).planted:
                start = None
                continue
            start = frame if start is None else start
            carried = X * speed * (frame - start) / fps
            for a, b in zip(soles[start][leg], soles[frame][leg]):
                if (b + carried - a).length > slide:
                    slide, slid = (b + carried - a).length, (leg, frame)
    angle = lambda a, b: math.degrees(a.rotation_difference(b).angle)
    jump, strikes, jumped, struck = 0.0, 0.0, None, None
    count = len(poses) - 1
    for frame in range(0 if loop else 1, count):
        before, now, after = turns[(frame - 1) % count], turns[frame], turns[frame + 1]
        for name in now:
            change = angle(before[name].rotation_difference(now[name]), now[name].rotation_difference(after[name]))
            change = min(change, 360 - change)
            if frame in strike:
                if change > strikes:
                    strikes, struck = change, (name, frame)
            elif change > jump:
                jump, jumped = change, (name, frame)
    seam = max(min(angle(turns[0][name], turns[-1][name]), 360 - angle(turns[0][name], turns[-1][name])) for name in turns[0]) if loop else 0.0
    found = {"slideMm": round(slide * 1000, 3), "jumpDegrees": round(jump, 1), "strikeDegrees": round(strikes, 1), "seamDegrees": round(seam, 3), "sinkMm": round(sink * 1000, 1)}
    where = {"slideMm": slid, "jumpDegrees": jumped, "strikeDegrees": struck}
    return found, [f"{action.name}: {name} {value} over {LIMITS[name]} at {where.get(name)}" for name, value in found.items() if value > LIMITS[name]]


# ---------------------------------------------------------------- the mesh

def segment_distance(p, a, b):
    d = b - a
    t = min(max((p - a).dot(d) / max(d.length_squared, 1e-12), 0), 1)
    return (p - (a + d * t)).length


def along(path, point):
    """How far along the polyline ``path`` the nearest place to ``point`` is."""
    best, travelled, at = math.inf, 0.0, 0.0
    for a, b in zip(path, path[1:]):
        d = b - a
        t = (point - a).dot(d) / max(d.length_squared, 1e-12)
        t = max(t, 0) if b is path[-1] else min(t, 1) if a is path[0] else min(max(t, 0), 1)
        away = (point - (a + d * t)).length
        if away < best - 1e-9:
            best, at = away, travelled + t * d.length
        travelled += d.length
    return at


def chain_weights(at, starts, blend):
    """Weights at ``at`` along a chain of bones that begin at ``starts`` (name, distance): each hands over to the next
    across ``blend`` metres on either side of the joint."""
    rises = [1.0] + [smooth(start - blend, start + blend, at) for _, start in starts[1:]] + [0.0]
    return {name: rises[i] - rises[i + 1] for i, (name, _) in enumerate(starts) if rises[i] - rises[i + 1] > 1e-4}


def blended(*parts):
    out = {}
    for share, weights in parts:
        for name, value in weights.items():
            out[name] = out.get(name, 0.0) + share * value
    total = sum(out.values())
    return {name: value / total for name, value in out.items()}


class Shape:
    """Half an animal (y >= 0) as plain lists: vertices, their weights, faces with a tag, a UV chart and an outside."""

    def __init__(self, armature):
        self.bones = {bone.name: (bone.head_local.copy(), bone.tail_local.copy()) for bone in armature.data.bones if bone.use_deform}
        self.co, self.weights, self.faces, self.tags, self.uvs = [], [], [], [], []
        self.chart, self.charts, self.outward = 0, [], {}

    def vertex(self, co, weights):
        self.co.append(Vector(co))
        self.weights.append(weights)
        return len(self.co) - 1

    def new_chart(self):
        self.chart += 1
        return Vector((self.chart * 100.0, 0.0))  # charts far apart are separate islands; the packer moves them together

    def face(self, corners, uvs, tag, inside):
        """Add triangles for ``corners`` (3 or 4 vertices), split along the shorter diagonal. A chart's faces are all wound
        the same way; ``object`` turns the chart so that it faces away from its ``inside`` points."""
        pairs = list(zip(corners, uvs))
        if len(pairs) == 4:
            p = [self.co[c] for c in corners]
            pieces = [(0, 1, 2), (0, 2, 3)] if (p[0] - p[2]).length <= (p[1] - p[3]).length + 1e-6 else [(0, 1, 3), (1, 2, 3)]
        else:
            pieces = [(0, 1, 2)]
        for piece in pieces:
            chosen = [pairs[i] for i in piece]
            a, b, c = (self.co[v] for v, _ in chosen)
            normal = (b - a).cross(c - a)
            if normal.length < 1e-10:
                continue
            self.outward[self.chart] = self.outward.get(self.chart, 0.0) + normal.dot((a + b + c) / 3 - Vector(inside))
            self.charts.append(self.chart)
            self.faces.append(tuple(v for v, _ in chosen))
            self.uvs.append(tuple(tuple(uv) for _, uv in chosen))
            self.tags.append(tag)

    def trunk(self, stations, around, blend, hold, tag="coat", patches=(), bulges=(), shag=None):
        """Loft the body. ``stations``: (x, z, tilt, up, down, width, full) from the rump to the snout; ``tilt`` pitches the
        ring nose-down and ``full`` (about 0.7 to 1) squares its section. ``around`` faces make a half ring. ``hold`` is
        the reach of each leg's bones into the flank (name -> metres). ``patches`` ((s0, s1, k0, k1), ...) are left open,
        for ``limb``; returns each patch's rim, in order round it. ``bulges`` ((x, z, reach along x, reach along z, metres),
        ...) push the flank out or in: the shoulder, the haunch, the hollow before it. ``shag`` (station -> metres) moves every
        other vertex out and the rest in, so a long coat breaks the outline without a triangle more."""
        centres = [Vector((x, 0, z)) for x, z, *_ in stations]
        starts = [(name, along(centres, self.bones[name][0])) for name in TRUNK]
        starts[0] = ("Body", 0.0)
        travelled = [0.0]
        for a, b in zip(centres, centres[1:]):
            travelled.append(travelled[-1] + (b - a).length)
        grid, arcs = [], []
        for (x, z, tilt, up, down, width, full), centre, at in zip(stations, centres, travelled):
            level = turn(Y, tilt)
            spine = chain_weights(at, starts, blend)
            ring = []
            for k in range(around + 1):
                angle = math.pi * k / around
                c, s = math.cos(angle), math.sin(angle)
                out = Vector((0, width * abs(s) ** full, (up if c > 0 else down) * math.copysign(abs(c) ** full, c)))
                if k in (0, around):
                    out.y = 0.0
                if shag:
                    out += out.normalized() * shag(len(grid)) * (1 if (len(grid) + k) % 2 else -1)
                p = centre + level @ out
                for bx, bz, rx, rz, push in bulges:
                    near = 1 - math.hypot((p.x - bx) / rx, (p.z - bz) / rz)
                    if near > 0 and k not in (0, around):
                        p.y += push * smooth(0, 1, near) * s
                held = {}
                for name, reach in hold.items():
                    a, b = self.bones[name]
                    near = 1 - segment_distance(p, a, b) / reach
                    if near > 0:
                        held[name] = smooth(0, 1, near) * 1.6
                ring.append(self.vertex(p, blended((1, spine), (1, held))))
            grid.append(ring)
            arc = [0.0]
            for a, b in zip(ring, ring[1:]):
                arc.append(arc[-1] + (self.co[b] - self.co[a]).length)
            middle = arc[around // 2]
            arcs.append([v - middle for v in arc])
        base = self.new_chart()
        uv = lambda s, k: base + Vector((travelled[s], arcs[s][k]))
        for s in range(len(stations) - 1):
            inside = (centres[s] + centres[s + 1]) / 2
            for k in range(around):
                if any(s0 <= s < s1 and k0 <= k < k1 for s0, s1, k0, k1 in patches):
                    continue
                self.face((grid[s][k], grid[s + 1][k], grid[s + 1][k + 1], grid[s][k + 1]), (uv(s, k), uv(s + 1, k), uv(s + 1, k + 1), uv(s, k + 1)),
                          tag, inside)
        for s, step in ((0, 1), (len(stations) - 1, -1)):  # close the rump and the snout
            base = self.new_chart()
            ring = grid[s]
            middle = sum((self.co[v] for v in ring), Vector()) / len(ring)
            middle.y = 0
            hub = self.vertex(middle, dict(self.weights[ring[around // 2]]))
            flat = lambda v: base + Vector((self.co[v].y, self.co[v].z))
            for a, b in zip(ring, ring[1:]):
                self.face((hub, a, b), (flat(hub), flat(a), flat(b)), "snout" if step < 0 else tag, centres[s] + (centres[s + step] - centres[s]) * 0.5)
        rims = []
        for s0, s1, k0, k1 in patches:
            rims.append([grid[s][k0] for s in range(s1, s0, -1)] + [grid[s0][k] for k in range(k0, k1)] + [grid[s][k1] for s in range(s0, s1)]
                        + [grid[s1][k] for k in range(k1, k0, -1)])
        self.grid, self.centres = grid, centres
        return rims

    def limb(self, leg, rim, rings, blend, tags):
        """Grow a leg out of ``rim``. ``rings``: (x, y, z, fore, aft, wide) down to the ground, each as many vertices round
        as the rim; ``tags`` names the faces below each ring index."""
        names = [f"{part}{leg}" for part in ("Shoulder", "Leg", "Shin", "Paw")]
        count = len(rim)
        rim_centre = sum((self.co[v] for v in rim), Vector()) / count
        centres = [Vector(ring[:3]) for ring in rings]
        path = [self.bones[names[0]][0]] + [self.bones[name][0] for name in names[1:]] + [self.bones[names[-1]][1]]
        starts = [(name, along(path, self.bones[name][0])) for name in names]
        starts[0] = (names[0], 0.0)
        # A ring's vertices keep the directions of the rim's own, seen from above and scaled to a circle, and even out on
        # the way down; the first rings hang aslant like the rim, so no face folds back over the flank.
        offsets = [self.co[v] - rim_centre for v in rim]
        reach = [max(abs(offset[axis]) for offset in offsets) for axis in (0, 1)]
        own = [math.atan2(offset.y / reach[1], offset.x / reach[0]) for offset in offsets]
        way = 1 if sum(math.sin(b - a) for a, b in zip(own, own[1:])) > 0 else -1
        even = [own[0] + way * 2 * math.pi * i / count for i in range(count)]
        drift = sum(math.remainder(a - b, 2 * math.pi) for a, b in zip(own, even)) / count
        loops, travelled = [list(rim)], [0.0]
        for r, (ring, centre) in enumerate(zip(rings, centres)):
            _, _, _, fore, aft, wide = ring
            loop = []
            for i in range(count):
                angle = even[i] + drift + (math.remainder(own[i] - even[i] - drift, 2 * math.pi)) * max(1 - r / 3, 0)
                c, s = math.cos(angle), math.sin(angle)
                p = centre + Vector((c * (fore if c > 0 else aft), s * wide, offsets[i].z * (0.55, 0.25, 0.08, 0)[min(r, 3)]))
                loop.append(self.vertex(p, chain_weights(along(path, p), starts, blend)))
            previous = rim_centre if len(loops) == 1 else centres[len(loops) - 2]
            travelled.append(travelled[-1] + (centre - previous).length)
            loops.append(loop)
        # the first loops still belong partly to the body
        for depth, share in ((1, 0.45), (2, 0.15)):
            for i, v in enumerate(loops[depth]):
                self.weights[v] = blended((share, self.weights[rim[i]]), (1 - share, self.weights[v]))
        base = self.new_chart()
        seam = max(range(count), key=lambda i: (-round(self.co[loops[2][i]].y, 5), i))  # the chart is cut on the leg's inside
        order = [(seam + i) % count for i in range(count + 1)]
        arcs = []
        for loop in loops:
            arc = [0.0]
            for a, b in zip(order, order[1:]):
                arc.append(arc[-1] + (self.co[loop[b]] - self.co[loop[a]]).length)
            arcs.append([v - arc[-1] / 2 for v in arc])
        for r in range(len(loops) - 1):
            inside = ((rim_centre if r == 0 else centres[r - 1]) + centres[r]) / 2
            tag = [name for start, name in tags if r >= start][-1]
            for i, (a, b) in enumerate(zip(order, order[1:])):
                self.face((loops[r][a], loops[r][b], loops[r + 1][b], loops[r + 1][a]),
                          (base + Vector((arcs[r][i], travelled[r])), base + Vector((arcs[r][i + 1], travelled[r])),
                           base + Vector((arcs[r + 1][i + 1], travelled[r + 1])), base + Vector((arcs[r + 1][i], travelled[r + 1]))), tag, inside)
        base = self.new_chart()  # the sole
        flat = lambda v: base + Vector((self.co[v].x, self.co[v].y))
        hub = self.vertex(centres[-1], dict(self.weights[loops[-1][0]]))
        for a, b in zip(loops[-1], loops[-1][1:] + loops[-1][:1]):
            self.face((hub, a, b), (flat(hub), flat(a), flat(b)), tags[-1][1], centres[-1] + Z * 0.05)

    def piece(self, loops, tag, weights, close=(False, True), middle=False):
        """A separate part (an ear, a tusk, a claw, a jaw) lofted through ``loops`` of equally many points, or single
        points; ``weights`` is a dict or a function of the point. ``middle`` parts are half loops from y = 0 to y = 0."""
        weigh = weights if callable(weights) else lambda p: dict(weights)
        rows = [[self.vertex(p, weigh(Vector(p))) for p in loop] for loop in loops]
        centres = [sum((self.co[v] for v in row), Vector()) / len(row) for row in rows]
        if middle:
            for centre in centres:
                centre.y = 0
        base = self.new_chart()
        count = max(len(row) for row in rows)
        travelled = [0.0]
        for a, b in zip(centres, centres[1:]):
            travelled.append(travelled[-1] + (b - a).length)
        steps = count - 1 if middle else count

        def uv(r, i):
            row = rows[r]
            if len(row) == 1:
                return base + Vector((0, travelled[r]))
            arc = sum((self.co[row[(j + 1) % count]] - self.co[row[j]]).length for j in range(i))
            whole = sum((self.co[row[(j + 1) % count]] - self.co[row[j]]).length for j in range(steps))
            return base + Vector((arc - whole / 2, travelled[r]))

        whole = sum(centres, Vector()) / len(centres)
        for r in range(len(rows) - 1):
            inside = (centres[r] + centres[r + 1]) / 2 if len(rows) > 2 else whole
            if min(len(rows[r]), len(rows[r + 1])) == 1:
                inside = inside.lerp(centres[r] if len(rows[r]) > 1 else centres[r + 1], 0.6)
            for i in range(steps):
                at = lambda row, j: rows[row][0] if len(rows[row]) == 1 else rows[row][j % count]
                corners = [(at(r, i), uv(r, i)), (at(r, i + 1), uv(r, i + 1)), (at(r + 1, i + 1), uv(r + 1, i + 1)), (at(r + 1, i), uv(r + 1, i))]
                kept = []
                for corner in corners:
                    if corner[0] not in [c for c, _ in kept]:
                        kept.append(corner)
                if len(kept) > 2:
                    self.face([c for c, _ in kept], [u for _, u in kept], tag, inside)
        for closed, row, other in ((close[0], rows[0], centres[1]), (close[1], rows[-1], centres[-2])):
            if closed and len(row) > 1:
                base = self.new_chart()
                centre = sum((self.co[v] for v in row), Vector()) / len(row)
                if middle:
                    centre.y = 0
                hub = self.vertex(centre, weigh(centre))
                across = (self.co[row[count // 2]] - self.co[row[0]]).normalized()
                normal = across.cross(self.co[row[count // 4]] - self.co[row[0]]).normalized()
                other_way = normal.cross(across)
                flat = lambda v: base + Vector(((self.co[v] - self.co[hub]).dot(across), (self.co[v] - self.co[hub]).dot(other_way)))
                for i in range(steps):
                    a, b = row[i], row[(i + 1) % count]
                    self.face((hub, a, b), (flat(hub), flat(a), flat(b)), tag, other)

    def tuft(self, root, lean, length, width, thick, tag, weights):
        """A lock of the coat as a solid blade: rooted in the body at ``root``, ``length`` along ``lean``, its flat side
        ``width`` along the body's length and ``thick`` across. On the middle line it is half a blade."""
        root, lean = Vector(root), Vector(lean).normalized()
        run = (X - lean * X.dot(lean)).normalized() * width / 2
        across = lean.cross(run).normalized() * thick / 2
        if across.y < 0:
            across = -across
        tip, belly = root + lean * length, root + lean * length * 0.45 + X * width * 0.12
        if abs(root.y) < 1e-6:
            tip.y = belly.y = 0
            loops = [[root + run, root + across, root - run], [belly + run * 0.8, belly + across * 0.9, belly - run * 0.8], [tip]]
            self.piece(loops, tag, weights, close=(False, False), middle=True)
        else:
            loops = [[root + run, root + across, root - run, root - across], [belly + run * 0.8, belly + across * 0.9, belly - run * 0.8, belly - across * 0.9], [tip]]
            self.piece(loops, tag, weights, close=(False, False))

    def nearest_weights(self, point):
        best = min(range(len(self.co)), key=lambda i: (self.co[i] - point).length_squared)
        return dict(self.weights[best])

    def ease(self, rounds):
        """Smooth the weights over the surface, so no two neighbours differ much."""
        links = [set() for _ in self.co]
        for a, b, c in self.faces:
            links[a] |= {b, c}
            links[b] |= {a, c}
            links[c] |= {a, b}
        for _ in range(rounds):
            self.weights = [blended((0.5, weights), *((0.5 / len(near), self.weights[i]) for i in sorted(near))) if near else weights
                            for weights, near in zip(self.weights, links)]

    def object(self, name, tags):
        """The half as a mesh object: UVs in one layer, each face's tag as its index in ``tags``."""
        mesh = bpy.data.meshes.new(name)
        turned = lambda corners: [corners[::-1] if self.outward[chart] < 0 else corners for corners, chart in zip(corners, self.charts)]
        mesh.from_pydata([tuple(p) for p in self.co], [], turned(self.faces))
        layer = mesh.uv_layers.new(name="UVMap")
        for polygon, uvs in zip(mesh.polygons, turned(self.uvs)):
            for loop, uv in zip(polygon.loop_indices, uvs):
                layer.data[loop].uv = uv
        mesh.attributes.new("region", "INT", "FACE").data.foreach_set("value", [tags.index(tag) for tag in self.tags])
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        for joint, _ in JOINTS:
            obj.vertex_groups.new(name=joint)
        for i, weights in enumerate(self.weights):
            for joint, weight in weights.items():
                obj.vertex_groups[joint].add([i], weight, "REPLACE")
        return obj


def mirror(half):
    """Complete a half (y >= 0) with its mirror image, in place: the vertices on the middle line are shared, left and right
    joints swap, and the mirrored faces use the same texels, one unit aside until ``settle_uvs``."""
    mesh = half.data
    count = len(mesh.vertices)
    co = [v.co.copy() for v in mesh.vertices]
    names = [group.name for group in half.vertex_groups]
    weights = [{names[g.group]: g.weight for g in v.groups} for v in mesh.vertices]
    faces = [tuple(p.vertices) for p in mesh.polygons]
    layer = mesh.uv_layers[0].data
    uvs = [[layer[i].uv.copy() for i in p.loop_indices] for p in mesh.polygons]
    regions = [value.value for value in mesh.attributes["region"].data]
    other = {}
    swap = lambda joint: joint[:-1] + {"L": "R", "R": "L"}[joint[-1]] if joint[-1] in "LR" and joint not in TRUNK else joint
    for i in range(count):
        if abs(co[i].y) < 1e-6:
            other[i] = i
            both = blended((0.5, weights[i]), (0.5, {swap(j): w for j, w in weights[i].items()}))
            weights[i] = both
        else:
            other[i] = len(co)
            co.append(Vector((co[i].x, -co[i].y, co[i].z)))
            weights.append({swap(j): w for j, w in weights[i].items()})
    for k in range(len(faces)):
        faces.append(tuple(other[v] for v in reversed(faces[k])))
        uvs.append([uv + Vector((1, 0)) for uv in reversed(uvs[k])])
        regions.append(regions[k])
    whole = bpy.data.meshes.new(mesh.name)
    whole.from_pydata([tuple(p) for p in co], [], faces)
    layer = whole.uv_layers.new(name="UVMap")
    for polygon, corners in zip(whole.polygons, uvs):
        for loop, uv in zip(polygon.loop_indices, corners):
            layer.data[loop].uv = uv
    whole.attributes.new("region", "INT", "FACE").data.foreach_set("value", regions)
    half.data = whole
    bpy.data.meshes.remove(mesh)
    half.vertex_groups.clear()  # the groups were the old mesh's
    for joint, _ in JOINTS:
        half.vertex_groups.new(name=joint)
    for i, held in enumerate(weights):
        for joint, weight in held.items():
            half.vertex_groups[joint].add([i], weight, "REPLACE")
    return half


def settle_uvs(obj):
    """After the bake: lay the mirrored half's UVs over the half they repeat."""
    for corner in obj.data.uv_layers[0].data:
        if corner.uv.x >= 1:
            corner.uv.x -= 1
