"""The animal animation kit's rig (docs/animal-animations.md): skeleton profiles, a layer of stock Blender constraints that
solves the legs, and the bake of a clip onto the deform joints.

A recipe declares this file as the Python input ``rig`` and binds ``inputs.load_source("rig")``. The animal faces +X, +Y is
its left and +Z up, in metres, at the size it ships in. ``quadruped.py`` is the wildlife kit's older rig with the same names
and leg constraints; this one adds a neck of three joints, a tail of three, single ears, birds, feet that turn and roll over
their toes, and sampling at 60 Hz with keys only where the motion needs them.

1. ``build_rig`` makes the deform joints of a profile (``PROFILES``) from the animal's joint positions.
2. ``add_controls`` adds a foot and a pole bone per leg and the constraints: inverse kinematics with a pole target solves
   the two middle bones of every leg, Copy Rotation lays the foot as its control lies.
3. A clip is a list of ``Pose``, one per sample. ``Performer.play`` places the trunk, neck, tail, ears and wings, swings each
   shoulder and hip after its foot, sinks the body where a standing leg would not reach, lets Blender solve the constraints
   and records every joint; ``write_action`` keeps the keys the motion needs.

A foot's place is given in the clip's own frame, in which the root stands still. What the clip promises about the ground
(planted feet, speed, closed loops, joints that bend the right way) is measured on the exported file by
``src/animal-animations.ts``, not here.
"""
import math

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
RATE = 60


def four(*legs):
    return tuple((part + leg, parent + leg if parent != "trunk" else "Chest" if leg[0] == "F" else "Body")
                 for leg in legs for part, parent in (("Shoulder", "trunk"), ("Leg", "Shoulder"), ("Shin", "Leg"), ("Paw", "Shin")))


QUADRUPED = (("Body", None), ("Spine", "Body"), ("Chest", "Spine"), ("Neck", "Chest"), ("Neck2", "Neck"), ("Neck3", "Neck2"), ("Head", "Neck3"),
             ("Jaw", "Head"), ("EarL", "Head"), ("EarR", "Head"), ("Tail", "Body"), ("Tail2", "Tail"), ("Tail3", "Tail2"), *four("FL", "FR", "HL", "HR"))
BIRD = (("Body", None), ("Neck", "Body"), ("Neck2", "Neck"), ("Neck3", "Neck2"), ("Head", "Neck3"), ("Jaw", "Head"), ("Tail", "Body"),
        *((part + s, parent + (s if parent != "Body" else "")) for s in "LR" for part, parent in (("Wing", "Body"), ("WingMid", "Wing"), ("WingTip", "WingMid"))),
        *((part + s, parent + (s if parent != "Body" else "")) for s in "LR" for part, parent in (("Shoulder", "Body"), ("Leg", "Shoulder"), ("Shin", "Leg"), ("Paw", "Shin"))))
# ``bend``: which way the leg's middle joint points, +1 forward. A hoofed forelimb's IK joint is the knee (carpus), which
# folds forward; a pawed forelimb's is the elbow, which points back. Every hind leg's is the hock, which points back.
PROFILES = {
    "hoofed-quadruped": {"joints": QUADRUPED, "legs": ("FL", "FR", "HL", "HR"), "bend": {"F": 1, "H": -1}},
    "pawed-quadruped": {"joints": QUADRUPED, "legs": ("FL", "FR", "HL", "HR"), "bend": {"F": -1, "H": -1}},
    "bird": {"joints": BIRD, "legs": ("L", "R"), "bend": {"L": -1, "R": -1}},
}
REACH = 0.985  # the most of its length a standing leg stretches to
SWING = 16  # degrees a shoulder or hip turns beyond its share to help a standing leg reach


def side(name):
    return 1 if name[-1] == "L" else -1


def turn(axis, degrees):
    return Quaternion(axis, math.radians(degrees))


def spun(rolled):
    """(roll, pitch, yaw) degrees: the right side down, the nose down, the nose to the left."""
    roll, pitch, yaw = rolled
    return turn(Z, yaw) @ turn(Y, pitch) @ turn(X, roll)


def about(point, rotation, shift=Vector()):
    return Matrix.Translation(point + shift) @ rotation.to_matrix().to_4x4() @ Matrix.Translation(-point)


def clamp(x, a, b):
    return min(max(x, a), b)


# ---------------------------------------------------------------- the skeleton

def mirrored(name):
    return name[:-1] + "R" if name[-1] == "L" else name


def build_rig(name, profile, joints, collection):
    """The deform armature. ``joints``: joint -> (head, tail) for the middle and the left side; the right mirrors it. Every
    joint's local X is the animal's left, so a turn about it is a pitch on every joint."""
    places = {}
    for joint, (head, tail) in joints.items():
        places[joint] = (Vector(head), Vector(tail))
        if mirrored(joint) != joint:
            places[mirrored(joint)] = tuple(Vector((p.x, -p.y, p.z)) for p in places[joint])
    wanted = PROFILES[profile]["joints"]
    if set(places) != {joint for joint, _ in wanted}:
        raise ValueError(f"{name}: joints {sorted(set(places) ^ {joint for joint, _ in wanted})} do not match the {profile} profile")
    data = bpy.data.armatures.new(name)
    armature = bpy.data.objects.new(name, data)
    collection.objects.link(armature)
    bpy.context.view_layer.objects.active = armature
    bpy.ops.object.mode_set(mode="EDIT")
    for joint, parent in wanted:
        bone = data.edit_bones.new(joint)
        bone.head, bone.tail = places[joint]
        bone.align_roll(Y.cross(bone.tail - bone.head) if (bone.tail - bone.head).normalized().cross(Y).length > 0.2 else Z)
        if parent:
            bone.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    for bone in armature.pose.bones:
        bone.rotation_mode = "QUATERNION"
    return armature


def add_controls(armature, profile):
    """``foot.*`` and ``pole.*`` per leg, and the constraints that make the joints follow them."""
    data, spec = armature.data, PROFILES[profile]
    rest = {bone.name: (bone.head_local.copy(), bone.tail_local.copy()) for bone in data.bones}
    bpy.context.view_layer.objects.active = armature
    bpy.ops.object.mode_set(mode="EDIT")
    controls = []
    for leg in spec["legs"]:
        knee = rest[f"Shin{leg}"][0]
        size = (rest[f"Leg{leg}"][0] - rest[f"Paw{leg}"][0]).length
        pole = knee + X * size * spec["bend"][leg[0]]
        for name, head, tail in ((f"foot.{leg}", *rest[f"Paw{leg}"]), (f"pole.{leg}", pole, pole + Z * size * 0.1)):
            bone = data.edit_bones.new(name)
            bone.head, bone.tail, bone.use_deform = head, tail, False
            bone.align_roll(Y.cross(bone.tail - bone.head))
            controls.append(name)
    bpy.ops.object.mode_set(mode="OBJECT")
    bones = armature.pose.bones
    for name in controls:
        bones[name].rotation_mode = "QUATERNION"
    for leg in spec["legs"]:
        # the lower joint is a hinge
        shin = bones[f"Shin{leg}"]
        shin.lock_ik_y = shin.lock_ik_z = True
        solve = shin.constraints.new("IK")
        solve.target = solve.pole_target = armature
        solve.subtarget, solve.pole_subtarget = f"foot.{leg}", f"pole.{leg}"
        solve.chain_count, solve.use_stretch, solve.iterations = 2, False, 500
        solve.pole_angle = pole_angle(armature, leg)
        lay = bones[f"Paw{leg}"].constraints.new("COPY_ROTATION")
        lay.target, lay.subtarget = armature, f"foot.{leg}"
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
    """Where a foot is: its toe ``x``, ``y``, ``z`` metres from where it rests, turned ``pitch`` degrees about the toe (heel up
    positive) and ``yaw`` to the left. ``planted``: the toe must not leave its place on the ground. ``swing`` turns the
    shoulder or hip by so many degrees more than it follows by itself (forward negative); ``splay`` turns the knee outward.
    ``hang`` (0 to 1) hands the foot from the ground to the body: it then keeps its place against the trunk. ``at`` places the ankle itself
    instead of the toe, for legs that are folded under."""

    def __init__(self, x=0.0, y=0.0, z=0.0, pitch=0.0, yaw=0.0, planted=None, swing=0.0, splay=0.0, hang=0.0, at=None):
        self.x, self.y, self.z, self.pitch, self.yaw, self.swing, self.splay, self.hang = x, y, z, pitch, yaw, swing, splay, hang
        self.at = at
        self.planted = z == 0 and hang == 0 and at is None if planted is None else planted


class Pose:
    """One sample of a clip. ``move`` shifts the body, ``body`` turns it (roll, pitch, yaw) about the point ``pivot`` of the way
    from the hips to the shoulders. ``spine`` bends it from the hips to the chest. ``neck`` and ``head`` aim the neck and the
    head against the horizon, taking over ``follow`` of the trunk's own turn (1: carried along, as when it lies). ``neck`` may
    give how much of the bend sits in the first two joints as a fourth and fifth number. ``ears`` are (back, out) degrees for
    both or per side; ``tail`` is a (lift, sway) per joint. ``wings`` are per side or for both: (raise, sweep, twist, fold).
    ``ground`` (0 to 1) lays the trunk on the ground by its lowest point."""

    def __init__(self, move=(0, 0, 0), body=(0, 0, 0), spine=(0, 0, 0), neck=(0, 0, 0), head=(0, 0, 0), follow=0.35, jaw=0.0, ears=(0, 0), tail=((0, 0),) * 3,
                 feet=None, wings=None, pivot=0.5, ground=0.0):
        self.move, self.body, self.spine, self.neck, self.head, self.follow, self.jaw = move, body, spine, neck, head, follow, jaw
        self.ears = ears if isinstance(ears[0], tuple) else (ears, ears)
        self.tail = tail if isinstance(tail[0], tuple) else (tail,) * 3
        self.wings = wings if wings is None or isinstance(wings[0], tuple) else (wings, wings)
        self.feet, self.pivot, self.ground = feet or {}, pivot, ground
        self.lower = 0.0


class Performer:
    """Plays poses on an armature: everything but the legs' middle joints is placed here, those by the constraints."""

    def __init__(self, armature, profile, controls, mesh, wing_fold=None):
        self.armature, self.profile, self.controls, self.spec = armature, profile, controls, PROFILES[profile]
        self.bones = {bone.name: bone for bone in armature.data.bones}
        self.rest = {name: bone.matrix_local.copy() for name, bone in self.bones.items()}
        self.head = {name: bone.head_local.copy() for name, bone in self.bones.items()}
        self.tail = {name: bone.tail_local.copy() for name, bone in self.bones.items()}
        self.parent = dict(self.spec["joints"])
        self.bird = profile == "bird"
        self.legs = self.spec["legs"]
        self.chest = "Body" if self.bird else "Chest"
        hind, fore = (self.head["LegL"].x,) * 2 if self.bird else (self.head["ShoulderHL"].x, self.head["ShoulderFL"].x)
        self.hips, self.shoulders = hind, fore
        self.size = self.head["ShoulderL" if self.bird else "ShoulderHL"].z  # the hip's height: every motion scales with it
        self.wing_fold = wing_fold
        self.hang = (0.0, 0.0, 0.0)  # how the tail hangs before a clip moves it, degrees up per joint
        self.span = {leg: ((self.head[f"Shin{leg}"] - self.head[f"Leg{leg}"]).length, (self.head[f"Paw{leg}"] - self.head[f"Shin{leg}"]).length) for leg in self.legs}
        # the trunk's skin, for laying it on the ground
        names = [group.name for group in mesh.vertex_groups]
        co = np.array([v.co for v in mesh.data.vertices])
        held = np.zeros((len(co), len(names)))
        for v in mesh.data.vertices:
            for group in v.groups:
                held[v.index, group.group] = group.weight
        limbs = [i for i, name in enumerate(names) if name[:3] in ("Leg", "Shi", "Paw", "Tai") or (name[:4] == "Wing" and not self.bird)]
        keep = held[:, limbs].sum(1) < 0.3
        # the body itself, without what hangs from it (an udder, a horn): its largest whole piece
        links = [set() for _ in co]
        for polygon in mesh.data.polygons:
            for v in polygon.vertices:
                links[v].update(polygon.vertices)
        island, seen = set(), set()
        for v in range(len(co)):
            if v not in seen:
                found, todo = {v}, [v]
                while todo:
                    fresh = links[todo.pop()] - found
                    found |= fresh
                    todo.extend(fresh)
                seen |= found
                island = found if len(found) > len(island) else island
        keep &= np.isin(np.arange(len(co)), list(island)) | self.bird
        self.skin, self.held, self.names = np.concatenate([co[keep], np.ones((keep.sum(), 1))], 1), held[keep], names
        self.girth = float(np.abs(co[keep][:, 1]).max())  # half the body's width
        on_tail = [names.index(name) for name in ("Tail", "Tail2", "Tail3") if name in names]
        brush = held[:, on_tail[1:]].sum(1) > 0.5  # without the root, which rests where the body does
        self.brush = np.concatenate([co[brush], np.ones((brush.sum(), 1))], 1), held[brush][:, on_tail] / np.maximum(held[brush][:, on_tail].sum(1, keepdims=True), 1e-9)
        # how thick the leg is round its middle joint
        self.thick = {}
        for leg in self.legs:
            middle = np.array(self.head[f"Shin{leg}"])
            near = co[(held[:, [names.index(f"Leg{leg}"), names.index(f"Shin{leg}")]].sum(1) > 0.6) & (np.linalg.norm(co - middle, axis=1) < 0.16 * self.size)]
            self.thick[leg] = float(np.median(np.linalg.norm(near - middle, axis=1))) if len(near) else 0.05 * self.size
        on_head = held[:, [names.index("Head"), names.index("Jaw")]].sum(1) > 0.6
        self.face = np.concatenate([co[on_head], np.ones((on_head.sum(), 1))], 1)

    # ---- forward kinematics of what is placed directly

    def trunk(self, pose):
        """Joint -> the armature-space move from its rest, for the trunk, neck, head, tail, ears and wings."""
        head = self.head
        body = spun(pose.body)
        x = self.hips + (self.shoulders - self.hips) * pose.pivot
        moved = {"Body": about(Vector((x, 0, head["Body"].z)), body, Vector(pose.move) - Z * pose.lower)}
        turned = {"Body": body}

        def place(name, absolute):
            above = self.parent[name]
            moved[name] = moved[above] @ about(head[name], turned[above].inverted() @ absolute)
            turned[name] = absolute

        if not self.bird:
            half = spun(tuple(v / 2 for v in pose.spine))
            place("Spine", turned["Body"] @ half)
            place("Chest", turned["Spine"] @ half)
        chest = turned[self.chest]
        carried = Quaternion().slerp(chest, pose.follow)
        first, second = pose.neck[3:5] if len(pose.neck) > 3 else (0.42, 0.74)
        aim = carried @ spun(pose.neck[:3])
        for name, share in (("Neck", first), ("Neck2", second), ("Neck3", 1.0)):
            place(name, chest.slerp(aim, share))
        place("Head", carried @ spun(pose.head))
        place("Jaw", turned["Head"] @ turn(Y, pose.jaw))
        if self.bird:
            place("Tail", turned["Body"] @ turn(Z, pose.tail[0][1]) @ turn(Y, pose.tail[0][0]))
            for s, wing in zip("LR", pose.wings or ((0, 0, 0, 1),) * 2):
                for name, local in self.wing_fold(s, *wing).items():
                    place(name, turned[self.parent[name]] @ local)
        else:
            for ear, (back, out) in zip("LR", pose.ears):
                s = side(ear)
                place(f"Ear{ear}", turned["Head"] @ turn(X, -s * out) @ turn(Y, -back) @ turn(Z, s * back * 0.4))
            for name, (lift, sway), hang in zip(("Tail", "Tail2", "Tail3"), pose.tail, self.hang):
                place(name, turned[self.parent[name]] @ turn(Z, sway) @ turn(Y, lift + hang))
        return moved, turned

    def foot(self, leg, foot, moved):
        """The foot control's move from rest. A foot may bring its own ``move``."""
        if hasattr(foot, "move"):
            return foot.move()
        toe = self.tail[f"Paw{leg}"]
        toe = Vector((toe.x, toe.y, 0))
        aim = turn(Z, foot.yaw) @ turn(Y, foot.pitch)
        if foot.at is not None:
            ankle = self.head[f"Paw{leg}"]
            stand = about(ankle, aim, Vector(foot.at) - ankle)
        else:
            stand = about(toe, aim, Vector((foot.x, foot.y * side(leg), foot.z)))
        if foot.hang:
            hung = moved[self.chest if leg[0] == "F" else "Body"] @ stand
            ankle = self.head[f"Paw{leg}"]
            at = (stand @ ankle).lerp(hung @ ankle, foot.hang)
            stand = about(ankle, stand.to_quaternion().slerp(hung.to_quaternion(), foot.hang), at - ankle)
        return stand

    def shoulder(self, leg, foot, stand, moved, turned):
        """How the shoulder or hip turns to follow its foot: (absolute rotation, how far the ankle stays out of reach)."""
        trunk = self.chest if leg[0] == "F" else "Body"
        hip_rest, knee_rest, ankle_rest = self.head[f"Shoulder{leg}"], self.head[f"Leg{leg}"], self.head[f"Paw{leg}"]
        base, hip, ankle = turned[trunk], moved[trunk] @ hip_rest, stand @ ankle_rest
        now, was = base.inverted() @ (ankle - hip), ankle_rest - hip_rest
        ahead = lambda v: math.degrees(math.atan2(v.x, -v.z))
        swung = -((ahead(now) - ahead(was) + 180) % 360 - 180)
        aside = clamp(math.degrees(math.atan2(now.y, math.hypot(now.x, now.z)) - math.atan2(was.y, math.hypot(was.x, was.z))), -40, 40)
        share = 0.55 if leg[0] == "F" else 0.62
        first = share * swung + foot.swing
        arm, (a, b) = knee_rest - hip_rest, self.span[leg]
        longest, shortest = REACH * (a + b), abs(a - b) * 1.02 + 0.06 * min(a, b)
        away = lambda angle: (ankle - hip - base @ (turn(X, aside) @ turn(Y, angle)) @ arm).length
        angle, missing = first, 0.0
        d = away(first)
        if not shortest <= d <= longest:
            goal = longest if d > longest else shortest
            best = None
            for step in range(1, 61):  # the nearest turn that brings the ankle into reach
                for way in (1, -1):
                    inside = shortest <= away(first + way * step) <= longest
                    if inside:
                        lo, hi = step - 1.0, float(step)
                        for _ in range(8):
                            mid = (lo + hi) / 2
                            lo, hi = (lo, mid) if shortest <= away(first + way * mid) <= longest else (mid, hi)
                        best = way * hi
                        break
                if best is not None:
                    break
            if best is None:
                angle = min((first + k for k in range(-60, 61, 3)), key=lambda v: abs(away(v) - goal))
                missing = away(angle) - goal
            else:
                angle = first + best
                if d > longest and abs(best) > SWING:  # a standing leg reaches by sinking the body, not by throwing the shoulder
                    missing = max(0.0, away(first + math.copysign(SWING, best)) - longest)
        return base @ (turn(X, aside) @ turn(Y, angle)), missing

    def chin(self, moved):
        """The height of the head's lowest skin."""
        matrix = np.array(moved["Head"])
        return float((self.face @ matrix[2]).min())

    def middle_joint(self, leg, foot, moved, turned):
        """Where the leg's middle joint (knee, elbow or hock) goes for a foot: what the constraints will find."""
        return self.joints(leg, foot, moved, turned)[1]

    def joints(self, leg, foot, moved, turned):
        """Where the joint under the shoulder or hip and the leg's middle joint go for a foot."""
        trunk = self.chest if leg[0] == "F" else "Body"
        stand = self.foot(leg, foot, moved)
        absolute, _ = self.shoulder(leg, foot, stand, moved, turned)
        top = moved[trunk] @ self.head[f"Shoulder{leg}"] + absolute @ (self.head[f"Leg{leg}"] - self.head[f"Shoulder{leg}"])
        ankle = stand @ self.head[f"Paw{leg}"]
        along, (a, b) = ankle - top, self.span[leg]
        d = clamp(along.length, abs(a - b) + 1e-5, a + b - 1e-5)
        along = along.normalized()
        forward = along.cross(absolute @ Y).normalized() * self.spec["bend"][leg[0]]
        reach = (a * a + d * d - b * b) / (2 * d)
        return top, top + along * reach + forward * math.sqrt(max(a * a - reach * reach, 0.0))

    def clear(self, pose):
        """Lift the tail's root and the neck until neither tail nor head is in the ground."""
        if self.bird:
            return
        (base, sway), *rest = pose.tail

        def tail(lift):
            pose.tail = ((base + lift, sway), *rest)
            moved, _ = self.trunk(pose)
            joints = np.array([np.array(moved[name])[2] for name in ("Tail", "Tail2", "Tail3")])
            return float(np.einsum("vj,jk,vk->v", self.brush[1], joints, self.brush[0]).min()) if len(self.brush[0]) else 1.0
        self.raised(tail, 175.0)
        roll, pitch, yaw, *shares = pose.neck

        def head(lift):
            pose.neck = (roll, pitch - lift, yaw, *shares)
            return self.chin(self.trunk(pose)[0])
        self.raised(head, 70.0)

    @staticmethod
    def raised(low, most):
        """Apply the least lift (degrees) with which ``low(lift)`` is not below the ground."""
        if low(0.0) >= -1e-4:
            return
        a, b = 0.0, most
        for _ in range(12):
            mid = (a + b) / 2
            a, b = (a, mid) if low(mid) >= 0 else (mid, b)
        low(b)

    def lowest(self, moved):
        """The height of the trunk's lowest skin."""
        matrices = np.array([np.array(moved.get(name, moved["Body"] if name[-2:-1] != "F" else moved[self.chest])) for name in self.names])
        z = np.einsum("vj,jk,vk->v", self.held, matrices[:, 2, :], self.skin)
        return float((z / np.maximum(self.held.sum(1), 1e-9)).min())

    def settle(self, poses, loop):
        """Lay lying bodies on the ground and sink standing ones into their legs' reach, smoothly over about a tenth of a second."""
        count, needs = len(poses), []
        for pose in poses:
            if pose.ground:
                moved, _ = self.trunk(pose)
                pose.move = (pose.move[0], pose.move[1], pose.move[2] - self.lowest(moved) * pose.ground)

        for pose in poses:
            pose.lower = 0.0
            self.clear(pose)
            for _ in range(6):
                moved, turned = self.trunk(pose)
                short = 0.0
                for leg in self.legs:
                    foot = pose.feet.get(leg) or Foot()
                    if foot.planted:
                        short = max(short, self.shoulder(leg, foot, self.foot(leg, foot, moved), moved, turned)[1])
                if short < 2e-4 or pose.lower > 0.3 * self.size:
                    break
                pose.lower += short * 1.15
            needs.append(pose.lower)
        if max(needs) > 0:
            needs = np.array(needs)
            reach = 5
            at = lambda i: needs[i % (count - 1)] if loop else needs[clamp(i, 0, count - 1)]
            widened = np.array([max(at(i + k) for k in range(-reach, reach + 1)) for i in range(count)])
            wide = lambda i: widened[i % (count - 1)] if loop else widened[clamp(i, 0, count - 1)]
            bell = [math.exp(-0.5 * (k / 2.2) ** 2) for k in range(-reach, reach + 1)]
            for i, pose in enumerate(poses):
                pose.lower = sum(b * wide(i + k) for b, k in zip(bell, range(-reach, reach + 1))) / sum(bell)
        return max(needs)

    def play(self, poses, loop=False):
        """Settle the poses, solve each with the constraints and record every joint's local turn, and the body's place."""
        sunk = self.settle(poses, loop)
        joints = [name for name, _ in self.spec["joints"]]
        pose_bones, view = self.armature.pose.bones, bpy.context.view_layer
        turns, places, short = np.zeros((len(poses), len(joints), 4)), np.zeros((len(poses), 3)), 0.0
        relative = {name: (self.rest[self.parent[name]].inverted() @ self.rest[name] if self.parent[name] else self.rest[name]).inverted() for name in joints}
        for i, pose in enumerate(poses):
            moved, turned = self.trunk(pose)
            local = {}
            for name in turned:
                above = self.parent[name]
                local[name] = (turned[above].inverted() @ turned[name]) if above else turned[name]
            for leg in self.legs:
                foot = pose.feet.get(leg) or Foot()
                stand = self.foot(leg, foot, moved)
                trunk = self.chest if leg[0] == "F" else "Body"
                absolute, missing = self.shoulder(leg, foot, stand, moved, turned)
                if foot.planted:
                    short = max(short, missing)
                local[f"Shoulder{leg}"] = turned[trunk].inverted() @ absolute
                knee = (moved[trunk] @ about(self.head[f"Shoulder{leg}"], local[f"Shoulder{leg}"])) @ self.head[f"Leg{leg}"]
                ankle = stand @ self.head[f"Paw{leg}"]
                along = (ankle - knee).normalized()
                forward = along.cross(absolute @ Y).normalized() * self.spec["bend"][leg[0]]
                if foot.splay:
                    forward = Quaternion(along, math.radians(-side(leg) * foot.splay * self.spec["bend"][leg[0]])) @ forward
                pole = (knee + ankle) / 2 + forward * sum(self.span[leg])
                for name, move in ((f"foot.{leg}", stand), (f"pole.{leg}", Matrix.Translation(pole - self.head[f"pole.{leg}"]))):
                    pose_bones[name].matrix_basis = self.rest[name].inverted() @ move @ self.rest[name]
            for name, q in local.items():
                r = self.rest[name].to_quaternion()
                pose_bones[name].matrix_basis = (r.inverted() @ q @ r).to_matrix().to_4x4()
            pose_bones["Body"].matrix_basis = self.rest["Body"].inverted() @ moved["Body"] @ self.rest["Body"]
            view.update()
            solved = {name: pose_bones[name].matrix.copy() for name in joints}
            for j, name in enumerate(joints):
                above = self.parent[name]
                basis = relative[name] @ (solved[above].inverted() @ solved[name] if above else solved[name])
                turns[i, j] = basis.to_quaternion()
                if not above:
                    places[i] = basis.to_translation()
        return {"joints": joints, "turns": turns, "places": places, "sunk": sunk, "short": short}


# ---------------------------------------------------------------- keys

def kept(values, tolerance):
    """The samples a straight line between their neighbours does not give within ``tolerance``: greedy, first and last always."""
    keep, start, count = [0], 0, len(values)
    while start < count - 1:
        end, reach = start + 1, 1
        while end + 1 < count:
            f = (np.arange(1, end + 1 - start) / (end + 1 - start))[:, None]
            line = values[start] * (1 - f) + values[end + 1] * f
            if np.abs(line - values[start + 1:end + 1]).max() > tolerance:
                break
            end += 1
        keep.append(end)
        start = end
    return keep


def write_action(armature, name, played, only=None):
    """The played clip as a plain action: a quaternion curve per joint and the body's place, linear, with the keys it needs.
    ``only`` names the joints of a layer; the others are left out of it."""
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    slot = action.slots.new(id_type="OBJECT", name=armature.name)
    bag = action.layers.new("Layer").strips.new(type="KEYFRAME").channelbag(slot, ensure=True)

    def curves(path, values, tolerance):
        at = kept(values, tolerance)
        for axis in range(values.shape[1]):
            curve = bag.fcurves.new(path, index=axis)
            curve.keyframe_points.add(len(at))
            curve.keyframe_points.foreach_set("co", np.stack([np.array(at, float), values[at, axis]], 1).ravel())
            curve.keyframe_points.foreach_set("interpolation", [1] * len(at))
            curve.update()

    for j, joint in enumerate(played["joints"]):
        if only and joint not in only:
            continue
        turns = played["turns"][:, j].copy()
        for i in range(1, len(turns)):
            if turns[i] @ turns[i - 1] < 0:
                turns[i] *= -1
        leg = joint.rstrip("LRFH") in ("Shoulder", "Leg", "Shin", "Paw") or joint in ("Body", "Spine", "Chest")
        curves(f'pose.bones["{joint}"].rotation_quaternion', turns, 0.0004 if leg else 0.0012)
    if not only:
        curves('pose.bones["Body"].location', played["places"], 0.0004)
    return action


def drop_controls(armature, controls):
    """Leave the deform joints only: the clips are baked."""
    for bone in armature.pose.bones:
        for constraint in list(bone.constraints):
            bone.constraints.remove(constraint)
        bone.lock_ik_y = bone.lock_ik_z = False
        bone.matrix_basis = Matrix()
    bpy.context.view_layer.objects.active = armature
    bpy.ops.object.mode_set(mode="EDIT")
    for name in controls:
        armature.data.edit_bones.remove(armature.data.edit_bones[name])
    bpy.ops.object.mode_set(mode="OBJECT")
