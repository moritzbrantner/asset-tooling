"""Moves recorded library motion onto a rig with other proportions, and layers it.

A clip is data (``adapters/blender/anatomical-humans/clips.json``): a ``base`` library clip, optional ``layers`` that
replace joint chains with another clip's, a ``grip`` per hand, and the ``props`` it holds. No pose is typed in by hand.

How a joint is carried over: each joint gets an anatomical frame at rest on both rigs (the direction to its child and
its hinge: the knee's side axis, the elbow's bend, the line across the knuckles). The motion's world turn is applied to
the target's frame, so an A-pose rig and a T-pose library agree. The hips travel in proportion to leg length and each
leg is solved to the library's own ankle path, scaled the same way, so a planted foot stays planted.
"""
import math

import bpy
from mathutils import Matrix, Quaternion, Vector

FPS = 30
SIDES = ("l", "r")
FINGERS = ("index", "middle", "ring", "pinky", "thumb")
ARM = ("clavicle", "upperarm", "lowerarm", "hand")
LEG = ("thigh", "calf", "foot", "ball")
SPINE = ("spine_01", "spine_02", "spine_03", "neck_01", "head")


def parents():
    up = {"pelvis": None}
    for a, b in zip(("pelvis",) + SPINE, SPINE):
        up[b] = a
    for s in SIDES:
        for a, b in zip(("spine_03",) + tuple(f"{j}_{s}" for j in ARM), (f"{j}_{s}" for j in ARM)):
            up[b] = a
        for a, b in zip(("pelvis",) + tuple(f"{j}_{s}" for j in LEG), (f"{j}_{s}" for j in LEG)):
            up[b] = a
        for f in FINGERS:
            for k in (1, 2, 3):
                up[f"{f}_0{k}_{s}"] = f"hand_{s}" if k == 1 else f"{f}_0{k - 1}_{s}"
    return up


PARENT = parents()
JOINTS = tuple(PARENT)
CHAINS = {
    "legs": ("pelvis",) + tuple(f"{j}_{s}" for s in SIDES for j in LEG),
    "spine": SPINE[:3], "head": SPINE[3:],
    **{f"fingers.{s}": tuple(f"{f}_0{k}_{s}" for f in FINGERS for k in (1, 2, 3)) for s in SIDES},
    **{f"arm.{s}":tuple(f"{j}_{s}" for j in ARM) + tuple(f"{f}_0{k}_{s}" for f in FINGERS for k in (1, 2, 3)) for s in SIDES},
}

# The Universal Animation Library's first volume names its joints as Rigify does.
RIGIFY = {"pelvis": "DEF-hips", "spine_01": "DEF-spine.001", "spine_02": "DEF-spine.002", "spine_03": "DEF-spine.003",
          "neck_01": "DEF-neck", "head": "DEF-head"}
for _s in SIDES:
    for _a, _b in (("clavicle", "shoulder"), ("upperarm", "upper_arm"), ("lowerarm", "forearm"), ("hand", "hand"),
                   ("thigh", "thigh"), ("calf", "shin"), ("foot", "foot"), ("ball", "toe")):
        RIGIFY[f"{_a}_{_s}"] = f"DEF-{_b}.{_s.upper()}"
    for _f in FINGERS:
        for _k in (1, 2, 3):
            RIGIFY[f"{_f}_0{_k}_{_s}"] = f"DEF-{'thumb' if _f == 'thumb' else 'f_' + _f}.0{_k}.{_s.upper()}"


# The CMU motion capture database, as the cgspeed BVH release names it. It has no finger joints.
CMU = {"pelvis": "Hips", "spine_01": "LowerBack", "spine_02": "Spine", "spine_03": "Spine1", "neck_01": "Neck", "head": "Head"}
for _s, _side in zip(SIDES, ("Left", "Right")):
    for _a, _b in (("clavicle", "Shoulder"), ("upperarm", "Arm"), ("lowerarm", "ForeArm"), ("hand", "Hand"),
                   ("thigh", "UpLeg"), ("calf", "Leg"), ("foot", "Foot"), ("ball", "ToeBase")):
        CMU[f"{_a}_{_s}"] = _side + _b
CMU_UNIT = .0254 / .45  # its unit in metres
CMU_RATE = 120

# NVIDIA's SOMA skeleton, as Kimodo writes its generated movements to BVH: in centimetres, each finger from its palm bone.
SOMA = {"pelvis": "Hips", "spine_01": "Spine1", "spine_02": "Spine2", "spine_03": "Chest", "neck_01": "Neck1", "head": "Head"}
for _s, _side in zip(SIDES, ("Left", "Right")):
    for _a, _b in (("clavicle", "Shoulder"), ("upperarm", "Arm"), ("lowerarm", "ForeArm"), ("hand", "Hand"),
                   ("thigh", "Leg"), ("calf", "Shin"), ("foot", "Foot"), ("ball", "ToeBase")):
        SOMA[f"{_a}_{_s}"] = _side + _b
    for _f in FINGERS:
        for _k in (1, 2, 3):
            SOMA[f"{_f}_0{_k}_{_s}"] = f"{_side}Hand{_f.capitalize()}{_k if _f == 'thumb' else _k + 1}"
SOMA_UNIT = .01


def joint_names(rig):
    names = {b.name for b in rig.data.bones}
    if RIGIFY["pelvis"] in names:
        table = RIGIFY
    elif CMU["spine_01"] in names:
        table = CMU
    elif SOMA["neck_01"] in names:
        table = SOMA
    else:
        table = {j: j if j in names else j.capitalize() for j in JOINTS}
    missing = [n for n in table.values() if n not in names]
    if missing:
        raise RuntimeError(f"{rig.name} has no joints {missing}")
    return table


def basis(primary, hint):
    """A right-handed frame along ``primary`` with ``hint`` squared up to it."""
    y = primary.normalized()
    z = y.cross(hint).normalized()
    if z.length < .5:
        raise RuntimeError("a joint's hinge runs along its bone")
    x = y.cross(z)
    return Matrix((x, y, z)).transposed().to_quaternion()


class Rest:
    """A rig's rest: joint positions, rotations and anatomical frames in world space."""

    def __init__(self, rig):
        self.rig, self.names = rig, joint_names(rig)
        world = rig.matrix_world
        self.matrix = {j: world @ rig.data.bones[n].matrix_local for j, n in self.names.items()}
        self.at = {j: m.to_translation() for j, m in self.matrix.items()}
        self.turn = {j: m.to_quaternion() for j, m in self.matrix.items()}
        self.frame = {j: self.anatomy(j) for j in self.names}

    def anatomy(self, j):
        at, side = self.at, j[-1] if j[-2:] in ("_l", "_r") else None
        across, up = Vector((1, 0, 0)), Vector((0, 0, 1))
        stem = j[:-2] if side else j
        if j == "pelvis":
            return basis(up, at["thigh_l"] - at["thigh_r"])
        if j in SPINE:
            return basis(up, across)
        if stem in ("thigh", "calf"):
            return basis(at[f"{'calf' if stem == 'thigh' else 'foot'}_{side}"] - at[j], across)
        if stem in ("foot", "ball"):
            # Both rigs stand flat at rest, so the sole is the reference, not the slope of the instep.
            toe = at[f"ball_{side}"] - at[f"foot_{side}"]
            return basis(Vector((toe.x, toe.y, 0)), up)
        if stem == "clavicle":
            # Where a rig hangs the shoulder from differs (breastbone or mid-chest), so its rest is the reference.
            return basis(across * (1 if side == "l" else -1), up)
        if stem in ("upperarm", "lowerarm"):
            upper, fore = at[f"lowerarm_{side}"] - at[f"upperarm_{side}"], at[f"hand_{side}"] - at[f"lowerarm_{side}"]
            hinge = upper.normalized().cross(fore.normalized())
            if hinge.length < .12:  # A straight arm: it would bend forwards.
                hinge = upper.cross(Vector((0, -1, 0)))
            return basis(upper if stem == "upperarm" else fore, hinge)
        if f"index_01_{side}" not in at:  # A rig without fingers rests in a T-pose, palms down.
            return basis(at[j] - at[f"lowerarm_{side}"], Vector((0, -1, 0)))
        knuckles = at[f"index_01_{side}"] - at[f"pinky_01_{side}"]
        if stem == "hand":
            return basis(at[f"middle_01_{side}"] - at[j], knuckles)
        finger, k = stem.rsplit("_0", 1)
        a, b = (int(k), int(k) + 1) if int(k) < 3 else (2, 3)
        along = at[f"{finger}_0{b}_{side}"] - at[f"{finger}_0{a}_{side}"]
        return basis(along, knuckles)

    def leg(self):
        return sum((self.at[f"thigh_{s}"] - self.at[f"calf_{s}"]).length + (self.at[f"calf_{s}"] - self.at[f"foot_{s}"]).length for s in SIDES) / 2


class Library:
    """The clips of one or more GLB libraries, sampled as world joint turns and positions."""

    def __init__(self, files):
        self.clips, self.rests = {}, []
        for file in files:
            objects, actions = set(bpy.data.objects), set(bpy.data.actions)
            if file.endswith(".bvh"):
                self.add_take(file)
                continue
            bpy.ops.import_scene.gltf(filepath=file)
            added = [o for o in bpy.data.objects if o not in objects]
            rig = next(o for o in added if o.type == "ARMATURE")
            for o in added:
                o.hide_render = o.hide_viewport = o is not rig
                if o is rig:
                    o.hide_render = True
            rig.animation_data_create()
            for track in list(rig.animation_data.nla_tracks):
                rig.animation_data.nla_tracks.remove(track)
            rig.animation_data.action = None
            rest = Rest(rig)
            for action in (a for a in bpy.data.actions if a not in actions):
                self.clips.setdefault(action.name.split("_Armature")[0], (rest, action, bpy.context.scene.render.fps / bpy.context.scene.render.fps_base))

    def add_take(self, file):
        """A CMU take, whose first frame is the T-pose the BVH release adds and a clip leaves out, or a generated one."""
        actions = set(bpy.data.actions)
        with open(file) as text:
            head = text.read()
        soma = f"JOINT {SOMA['neck_01']}\n" in head.replace("\r", "").replace(" \n", "\n")
        rate = round(1 / float(head.split("Frame Time:")[1].split()[0])) if soma else CMU_RATE
        bpy.ops.import_anim.bvh(filepath=file, global_scale=SOMA_UNIT if soma else CMU_UNIT, axis_forward="-Z", axis_up="Y", rotate_mode="NATIVE")
        rig = bpy.context.object
        rig.hide_render = True
        action = next(a for a in bpy.data.actions if a not in actions)
        rig.animation_data.action = None
        self.clips[file.replace("\\", "/").rsplit("/", 1)[-1][:-4]] = (Rest(rig), action, rate)

    def sample(self, name, start=None, end=None):
        """``name`` at ``FPS``: a list of ``(turns, positions)`` per frame, with its rest; ``start`` and ``end`` in
        seconds take a part of it."""
        if name not in self.clips:
            raise RuntimeError(f"no library clip {name}; there are {sorted(self.clips)}")
        rest, action, rate = self.clips[name]
        window = (start, end)
        data = rest.rig.animation_data
        data.action = action
        if action.slots:
            data.action_slot = action.slots[0]
        start, end = action.frame_range
        scene = bpy.context.scene
        if rest.names is CMU:
            start += 1
        first = start
        start = first + (window[0] or 0) * rate
        end = min(end, first + window[1] * rate) if window[1] else end
        count = max(1, round((end - start) / rate * FPS))
        frames = []
        for i in range(count + 1):
            at = start + (end - start) * i / count
            scene.frame_set(int(math.floor(at)), subframe=at - math.floor(at))
            world = rest.rig.matrix_world
            posed = {j: world @ rest.rig.pose.bones[n].matrix for j, n in rest.names.items()}
            frames.append(({j: m.to_quaternion() for j, m in posed.items()}, {j: m.to_translation() for j, m in posed.items()}))
        data.action = None
        return rest, frames


class Pose:
    """One frame on the target: world turns per joint and the hips' place."""

    def __init__(self, rest, turns, hips):
        self.rest, self.turns, self.hips = rest, turns, hips

    def solve(self):
        """World positions from the turns down the chain."""
        at = {"pelvis": self.hips.copy()}
        for j in JOINTS:
            up = PARENT[j]
            if up:
                bone = self.rest.turn[up].inverted() @ (self.rest.at[j] - self.rest.at[up])
                at[j] = at[up] + self.turns[up] @ bone
        self.at = at
        return at

    def reach(self, upper, lower, end, goal):
        """Two-bone solve: ``end`` to ``goal``, the middle joint staying in its present plane; ``end`` keeps its turn."""
        at = self.solve()
        root, mid, tip = at[upper], at[lower], at[end]
        a, b = (mid - root).length, (tip - mid).length
        line = goal - root
        far = min(max(line.length, abs(a - b) + 1e-4), (a + b) * .9995)
        line = line.normalized()
        # The bend direction: the middle joint's side of the present root-to-tip line, carried to the new line.
        old = (tip - root).normalized()
        side = (mid - root) - old * (mid - root).dot(old)
        side = old.rotation_difference(line) @ side
        side = (side - line * side.dot(line)).normalized()
        along = (a * a - b * b + far * far) / (2 * far)
        middle = root + line * along + side * math.sqrt(max(a * a - along * along, 0))
        turn = (mid - root).rotation_difference(middle - root)
        self.turns[upper] = turn @ self.turns[upper]
        at = self.solve()
        turn = (at[end] - at[lower]).rotation_difference(root + line * far - at[lower])
        self.turns[lower] = turn @ self.turns[lower]
        self.solve()


def smooth(t):
    t = min(max(t, 0), 1)
    return t * t * (3 - 2 * t)


def transfer(target, source, frames, stance=1.0):
    """``frames`` of ``source`` on ``target``'s proportions. ``stance`` under 1 brings standing feet together and forward, and
    straightens the legs by as much: the library stands like a fighter."""
    scale = target.leg() / source.leg()
    carry = {j: source.turn[j].inverted() @ source.frame[j] @ target.frame[j].inverted() @ target.turn[j] for j in source.names}
    poses = []
    ankle = sum(source.at[f"foot_{s}"].z for s in SIDES) / 2
    if source.names in (CMU, SOMA):  # A take's rest hangs from the hips at the origin; its floor is where the feet stand.
        ankle = sum(sorted(at[f"foot_{s}"].z for _, at in frames for s in SIDES)[:max(1, len(frames) // 5)]) / max(1, len(frames) // 5)
    for i, (turns, at) in enumerate(frames):
        near = stance if isinstance(stance, (int, float)) else stance[0] + (stance[1] - stance[0]) * smooth(i / (len(frames) - 1))
        made = {}
        for j in JOINTS:  # A finger the source lacks keeps its rest in the hand.
            made[j] = turns[j] @ carry[j] if j in turns else made[PARENT[j]] @ target.turn[PARENT[j]].inverted() @ target.turn[j]
        pose = Pose(target, made, None)
        # The hips' place keeps the hip joints, not the pelvis bone's own origin, at the scaled height.
        middle = (at["thigh_l"] + at["thigh_r"]) / 2
        if near != 1:
            stood = (at["foot_l"] + at["foot_r"]) / 2
            feet = {s: Vector((*(stood + (at[f"foot_{s}"] - stood) * near).xy, at[f"foot_{s}"].z)) for s in SIDES}
            rise = min(math.sqrt(max((at[f"thigh_{s}"] - at[f"foot_{s}"]).length_squared - (at[f"thigh_{s}"] - feet[s]).xy.length_squared, 0))
                       - (at[f"thigh_{s}"].z - at[f"foot_{s}"].z) for s in SIDES)
            middle = middle + Vector((0, 0, rise))
        own = sum(target.at[f"foot_{s}"].z for s in SIDES) / 2
        hip = Vector((middle.x * scale, middle.y * scale, own + (middle.z - ankle) * scale))
        offset = target.turn["pelvis"].inverted() @ ((target.at["thigh_l"] + target.at["thigh_r"]) / 2 - target.at["pelvis"])
        pose.hips = hip - pose.turns["pelvis"] @ offset
        for s in SIDES:
            foot = feet[s] if near != 1 else at[f"foot_{s}"]
            goal = Vector((foot.x * scale, foot.y * scale, own + (foot.z - ankle) * scale))
            if near != 1:
                ahead = pose.turns[f"foot_{s}"] @ target.turn[f"foot_{s}"].inverted() @ Vector((0, -1, 0))
                turn = Quaternion((0, 0, 1), -(1 - near) * math.atan2(ahead.x, -ahead.y))
                for j in (f"foot_{s}", f"ball_{s}"):
                    pose.turns[j] = turn @ pose.turns[j]
            pose.reach(f"thigh_{s}", f"calf_{s}", f"foot_{s}", goal)
        pose.hand_to_head = {s: (at[f"hand_{s}"] - at["head"]).length for s in SIDES}
        poses.append(pose)
    return poses


def pick(poses, t):
    """The pose at phase ``t`` (0..1) of a sampled clip."""
    x = t * (len(poses) - 1)
    a, b = poses[int(math.floor(x))], poses[min(int(math.floor(x)) + 1, len(poses) - 1)]
    k = x - math.floor(x)
    return {j: a.turns[j].slerp(b.turns[j], k) for j in JOINTS}, a.hips.lerp(b.hips, k)


SWAP = {j: (j[:-1] + ("r" if j[-1] == "l" else "l")) if j[-2:] in ("_l", "_r") else j for j in JOINTS}


def mirror(rest, frames):
    """A sampled clip with left and right exchanged (both libraries rest symmetrically)."""
    def flip(q):
        return Quaternion((q.w, q.x, -q.y, -q.z))
    out = []
    for turns, at in frames:
        out.append(({j: flip(turns[SWAP[j]] @ rest.turn[SWAP[j]].inverted()) @ rest.turn[j] for j in turns},
                    {j: Vector((-at[SWAP[j]].x, at[SWAP[j]].y, at[SWAP[j]].z)) for j in at}))
    return out


def steady(poses, passes=2):
    """Takes the marker jitter out of a take without softening its timing."""
    for _ in range(passes):
        turns = [p.turns for p in poses]
        for i in range(1, len(poses) - 1):
            poses[i].turns = {j: turns[i][j].slerp(turns[i - 1][j].slerp(turns[i + 1][j], .5), .5) for j in JOINTS}
    return poses


def mix(a, b, w):
    """Between two poses, joint by joint from the hips."""
    made = {}
    for j in JOINTS:
        up = PARENT[j]
        if up:
            made[j] = made[up] @ (a.turns[up].inverted() @ a.turns[j]).slerp(b.turns[up].inverted() @ b.turns[j], w)
        else:
            made[j] = a.turns[j].slerp(b.turns[j], w)
    return Pose(a.rest, made, a.hips.lerp(b.hips, w))


def unlike(a, b):
    """How differently two poses stand, in radians over the joints that show it."""
    total = 0
    for j in CHAINS["spine"] + CHAINS["head"] + tuple(f"{k}_{s}" for s in SIDES for k in ARM) + tuple(f"{k}_{s}" for s in SIDES for k in LEG[:2]):
        angle = a.turns[j].rotation_difference(b.turns[j]).angle
        total += min(angle, math.tau - angle)
    return total


def cyclic(poses, seconds, fade=9):
    """The part of a repeated action that repeats best, at least ``seconds`` long, closed into a loop: its last frames
    run into the ones that led up to its first."""
    shortest = round(seconds * FPS)
    best = None
    for a in range(fade, len(poses) - shortest):
        for b in range(a + shortest, len(poses)):
            step = 1 if b + 1 < len(poses) else 0
            cost = unlike(poses[a], poses[b]) + 2 * unlike(poses[a + step], poses[b + step])
            if best is None or cost < best[0]:
                best = cost, a, b
    if best is None:
        raise RuntimeError(f"a take of {len(poses) / FPS:.1f} s has no loop of {seconds} s")
    _, a, b = best
    out = [Pose(p.rest, dict(p.turns), p.hips.copy()) for p in poses[a:b + 1]]
    for k in range(fade + 1):
        out[len(out) - 1 - fade + k] = mix(out[len(out) - 1 - fade + k], poses[a - fade + k], smooth(k / fade))
    return out


def plant(poses):
    """Holds both feet where they stand on average: a loop's blend would let them creep. The hips come down as far as the
    longest stretch needs, so no leg is asked for more than its length."""
    drop, spots = 0, {}
    for s in SIDES:
        places = [p.solve()[f"foot_{s}"] for p in poses]
        spots[s] = sum(places, Vector()) / len(places)
        for p in poses:
            hip = p.at[f"thigh_{s}"]
            leg = ((p.at[f"calf_{s}"] - hip).length + (p.at[f"foot_{s}"] - p.at[f"calf_{s}"]).length) * .997
            level = (hip - spots[s]).xy.length
            if level < leg:
                drop = max(drop, hip.z - spots[s].z - math.sqrt(leg * leg - level * level))
    for p in poses:
        p.hips = p.hips - Vector((0, 0, drop))
        for s in SIDES:
            for j in (f"foot_{s}", f"ball_{s}"):
                p.turns[j] = poses[0].turns[j].copy()
            p.reach(f"thigh_{s}", f"calf_{s}", f"foot_{s}", spots[s])
    return poses


def layer(base, over, chains, start=0.0, hold=None, weight=1.0, ease=8):
    """``over``'s joints of ``chains`` on ``base``, relative to the joint each chain hangs from. ``hold`` freezes one
    phase of ``over``; otherwise it plays once from frame ``start`` and eases in and out over ``ease`` frames.
    A playing layer hands its hand-to-head distances on, for `human_clips.nearness`."""
    out = []
    length = len(over) - 1
    for i, pose in enumerate(base):
        near = getattr(pose, "hand_to_head", None)
        if hold is not None:
            turns, w = pick(over, hold)[0], weight
        else:
            local = min(max(i - start, 0), length)
            turns = pick(over, local / length)[0]
            w = weight * smooth((i - start) / ease) * smooth((start + length - i) / ease)
            near = over[int(round(local))].hand_to_head if w > .5 else {s: 9 for s in SIDES}
        made = dict(pose.turns)
        for chain in chains:
            joints = CHAINS[chain]
            for j in joints:
                # Joint by joint from its parent: a fist's fingertip is over half a turn from an open hand's in the
                # world, where a blend would take the short way round, backwards.
                up = PARENT[j]
                if up:
                    made[j] = made[up] @ (pose.turns[up].inverted() @ pose.turns[j]).slerp(turns[up].inverted() @ turns[j], w)
                else:
                    made[j] = pose.turns[j].slerp(turns[j], w)
        out.append(Pose(pose.rest, made, pose.hips.copy()))
        out[-1].hand_to_head = near
    return out




def bake(rig, name, poses):
    """Keys ``poses`` on ``rig`` as the action ``name``."""
    rest = poses[0].rest
    rig.animation_data_create()
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    rig.animation_data.action = action
    inverse = rig.matrix_world.inverted()
    before = {}
    for i, pose in enumerate(poses):
        at = pose.solve()
        world = {j: Matrix.LocRotScale(at[j], pose.turns[j], None) for j in JOINTS}
        for j in JOINTS:
            bone = rig.data.bones[rest.names[j]]
            up = PARENT[j]
            posed = inverse @ world[j]
            if up:
                parent = inverse @ world[up]
                relative = rig.data.bones[rest.names[up]].matrix_local.inverted() @ bone.matrix_local
                local = relative.inverted() @ parent.inverted() @ posed
            else:
                local = bone.matrix_local.inverted() @ posed
            target = rig.pose.bones[bone.name]
            target.rotation_mode = "QUATERNION"
            q = local.to_quaternion()
            if j in before and before[j].dot(q) < 0:
                q.negate()
            before[j] = q
            target.rotation_quaternion = q
            target.keyframe_insert("rotation_quaternion", frame=i)
            if not up:
                target.location = local.to_translation()
                target.keyframe_insert("location", frame=i)
    return action
