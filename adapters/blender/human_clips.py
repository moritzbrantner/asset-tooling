"""Everyday clips for the anatomical humans: recorded motion, layered, with something in the hands.

``adapters/blender/anatomical-humans/clips.json`` lists the clips. A clip has a ``base`` that carries the legs (standing,
walking, sitting), ``layers`` of recorded takes or library poses over it, a finger ``grip`` per hand taken from the
library's own gripping clips, and the ``props`` held. Adding a clip is adding an entry.

Contacts are solved, not assumed: where the actor's hand came to the face, ``mouth`` brings the prop's own lip (the rim, the
bitten end, the spoon's bowl) to this person's mouth; ``level`` turns the wrist so a drink stays upright between sips;
a prop ``between`` the hands is carried by the chest and both hands stay on it.
"""
import math
import os

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

import library_motion as lm
import nedo_cloth
import skirt_motion

FPS = lm.FPS
CLEARINGS = 3  # times the finished skirt is checked against the legs and moved out of them
FISTS = ("middle", "ring")


# --- props ----------------------------------------------------------------------------------------------------------
# Every prop is modelled round its grip: the origin is where the fist closes, +Z leaves it on the index finger's side
# and +Y points out of the palm.

def lathe(name, profile, material, segments=20, centre=(0, 0, 0)):
    verts, faces = [], []
    for r, z in profile:
        verts += [(centre[0] + r * math.cos(math.tau * i / segments), centre[1] + r * math.sin(math.tau * i / segments), centre[2] + z) for i in range(segments)]
    for k in range(len(profile) - 1):
        for i in range(segments):
            a, b = k * segments + i, k * segments + (i + 1) % segments
            faces.append((a, b, b + segments, a + segments))
    return solid(name, verts, faces, material)


def solid(name, verts, faces, material, smooth=True):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(v) for v in verts], [], faces)
    mesh.update()
    for p in mesh.polygons:
        p.use_smooth = smooth
    mesh.materials.append(material)
    o = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(o)
    return o


def box(name, low, high, material):
    v = [(x, y, z) for x in (low[0], high[0]) for y in (low[1], high[1]) for z in (low[2], high[2])]
    return solid(name, v, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)], material, False)


def tube(name, points, radius, material, segments=8):
    points = [Vector(p) for p in points]
    verts, faces = [], []
    for i, p in enumerate(points):
        along = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
        frame = along.to_track_quat("Z", "Y")
        verts += [p + frame @ Vector((radius * math.cos(math.tau * k / segments), radius * math.sin(math.tau * k / segments), 0)) for k in range(segments)]
    for i in range(len(points) - 1):
        for k in range(segments):
            a, b = i * segments + k, i * segments + (k + 1) % segments
            faces.append((a, b, b + segments, a + segments))
    faces += [tuple(range(segments))[::-1], tuple(range(len(verts) - segments, len(verts)))]
    return solid(name, verts, faces, material)


def paint(name, colour, rough=.7, metal=0.0, glow=0.0):
    found = bpy.data.materials.get(name)
    if found:
        return found
    m = bpy.data.materials.new(name)
    s = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    s.inputs["Base Color"].default_value = (*colour, 1)
    s.inputs["Roughness"].default_value = rough
    s.inputs["Metallic"].default_value = metal
    if glow:
        s.inputs["Emission Color"].default_value = (*colour, 1)
        s.inputs["Emission Strength"].default_value = glow
    return m


def wood():
    return paint("prop.wood", (.19, .095, .042), .75)


def iron():
    return paint("prop.iron", (.12, .12, .125), .45, .9)


def tankard():
    away = .062
    c = (0, away, -.055)
    return [lathe("cup", [(0, .004), (.043, 0), (.045, .01), (.04, .11), (.036, .11), (.036, .02), (0, .018)], wood(), centre=c),
            lathe("bands", [(.0448, .014), (.0462, .016), (.0455, .03), (.0438, .03)], iron(), centre=c),
            lathe("bands", [(.0415, .088), (.043, .09), (.0422, .102), (.0405, .102)], iron(), centre=c),
            lathe("ale", [(0, .094), (.0365, .094)], paint("prop.ale", (.3, .12, .02), .2), centre=c),
            tube("handle", [(0, away - .04, .042), (0, .008, .04), (0, -.002, .02), (0, -.002, -.02), (0, .008, -.036), (0, away - .042, -.04)], .0075, wood())]


def loaf():
    n, rings, half, down = 16, 11, .07, .014  # Held near its bitten end.
    verts, faces = [], []
    for k in range(rings):
        t = k / (rings - 1)
        r = .036 * math.sin(math.pi * (.06 + .88 * t)) ** .5
        verts += [(1.15 * r * math.cos(math.tau * i / n), r * math.sin(math.tau * i / n), -half - down + 2 * half * t) for i in range(n)]
    for k in range(rings - 1):
        faces += [(k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i) for i in range(n)]
    crumb = len(verts) - n
    crust = solid("loaf", verts, faces + [tuple(range(n))[::-1]], paint("prop.crust", (.42, .19, .055), .8))
    bitten = solid("crumb", [Vector(v) * 1.0 for v in verts[crumb:]] + [Vector((0, 0, half - down - .007))], [(i, (i + 1) % n, n) for i in range(n)], paint("prop.crumb", (.78, .6, .36), .95))
    return [crust, bitten]


def bowl():
    c = (0, .012, .0)
    return [lathe("bowl", [(0, .0), (.035, 0), (.062, .024), (.075, .055), (.071, .056), (.058, .028), (.03, .008), (0, .007)], wood(), 24, c),
            lathe("soup", [(0, .04), (.0655, .04)], paint("prop.soup", (.33, .12, .025), .25), 24, c)]


def spoon():
    out = tube("spoon", [(0, 0, -.06), (0, 0, .0), (0, .004, .07), (0, .01, .1)], .0042, wood())
    tip = lathe("spoon.bowl", [(0, -.007), (.013, -.004), (.019, .004), (.0165, .004), (.011, -.001), (0, -.003)], wood(), 14)
    tip.data.transform(Matrix.Translation((0, .014, .118)) @ Matrix.Rotation(math.radians(-90), 4, "X") @ Matrix.Diagonal((1, 1.35, 1, 1)))
    return [out, tip]


def torch():
    flame = lathe("flame", [(0, .28), (.03, .3), (.036, .34), (.022, .4), (.008, .46), (0, .48)], paint("prop.flame", (1, .35, .06), 1, 0, 9), 12)
    return [tube("shaft", [(0, 0, -.2), (0, 0, .05), (0, 0, .24)], .015, wood()),
            lathe("wrap", [(.016, .2), (.03, .21), (.034, .26), (.028, .31), (0, .315)], paint("prop.pitch", (.03, .022, .016), .95), 12), flame]


def lantern():
    parts = [tube("ring", [(.0, .035 * math.cos(a), -.035 + .035 * math.sin(a)) for a in np.linspace(math.pi / 2, math.pi / 2 + math.tau, 17)], .004, iron())]
    z = -.075
    parts.append(lathe("cap", [(0, z), (.012, z), (.03, z - .02), (.055, z - .035), (.055, z - .042), (0, z - .042)], iron(), 12))
    parts.append(lathe("base", [(0, z - .19), (.055, z - .19), (.055, z - .175), (.045, z - .17), (0, z - .17)], iron(), 12))
    parts.append(lathe("light", [(0, z - .165), (.022, z - .16), (.03, z - .12), (.02, z - .07), (0, z - .055)], paint("prop.light", (1, .5, .16), 1, 0, 7), 12))
    for k in range(6):
        a = math.tau * k / 6
        parts.append(tube("bar", [(.048 * math.cos(a), .048 * math.sin(a), z - .175), (.048 * math.cos(a), .048 * math.sin(a), z - .04)], .0032, iron(), 6))
    return parts


def crate(width=.4, depth=.3, height=.24):
    """Carried from below: its origin is the middle of its underside."""
    w, d, h, t, parts = width / 2, depth / 2, height, .014, []
    parts.append(box("floor", (-w, -d, 0), (w, d, t), wood()))
    for k in range(3):
        a, b = h * k / 3 + .004, h * (k + 1) / 3 - .004
        parts += [box("slat", (-w, s * d - t / 2, a), (w, s * d + t / 2, b), wood()) for s in (-1, 1)]
        parts += [box("slat", (s * w - t / 2, -d, a), (s * w + t / 2, d, b), wood()) for s in (-1, 1)]
    parts += [box("post", (sx * w - .018, sy * d - .018, 0), (sx * w + .018, sy * d + .018, h + .008), wood()) for sx in (-1, 1) for sy in (-1, 1)]
    for k in range(14):
        rng = np.random.RandomState(k)
        r = .036 + .006 * rng.rand()
        apple = lathe("apple", [(0, -r * .85), (r * .7, -r * .7), (r, 0), (r * .8, r * .66), (r * .25, r * .8), (0, r * .62)],
                      paint(f"prop.apple.{k % 2}", ((.36, .035, .02), (.3, .26, .035))[k % 2], .35), 12)
        apple.location = ((k % 5 - 2) * .07 + .012 * rng.rand(), (k // 5 - 1) * .078, h - .035 + .02 * rng.rand())
        parts.append(apple)
    return parts


def stool():
    parts = [lathe("seat", [(0, 0), (.165, 0), (.172, -.008), (.172, -.03), (.16, -.036), (0, -.036)], wood(), 24)]
    return parts


# ``lip``: the point brought to the mouth, in the prop's grip frame. ``lipward`` is the direction it is entered from.
PROPS = {"tankard": (tankard, (0, .024, .052)), "loaf": (loaf, (0, 0, .054)), "bowl": (bowl, None), "spoon": (spoon, (0, .012, .128)),
         "torch": (torch, None), "lantern": (lantern, None), "crate": (crate, None)}


def join(name, parts):
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    o = bpy.context.object
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    o.name = o.data.name = name
    return o


# --- hands ----------------------------------------------------------------------------------------------------------

def grip_frame(pose, side):
    """Where a prop sits in ``side``'s fist: world matrix with +Z along the fist to the index, +Y out of the palm."""
    at = pose.solve()
    centre = sum((at[f"{f}_0{k}_{side}"] for f in FISTS for k in (1, 2, 3)), Vector()) / (3 * len(FISTS))
    z = (at[f"index_02_{side}"] - at[f"pinky_02_{side}"]).normalized()
    y = centre - at[f"hand_{side}"]
    y = (y - z * y.dot(z)).normalized()
    x = y.cross(z)
    return Matrix.Translation(centre) @ Matrix((x, y, z)).transposed().to_4x4()


def basis_upright(x):
    """A frame with +Z up and +X along the level direction ``x``."""
    up = Vector((0, 0, 1))
    return Matrix((x, up.cross(x), up)).transposed().to_4x4()


def hand_matrix(pose, side):
    return Matrix.LocRotScale(pose.solve()[f"hand_{side}"], pose.turns[f"hand_{side}"], None)


def turn_hand(pose, side, turn):
    """Turns the hand and its fingers about the wrist by the world rotation ``turn``."""
    for j in (f"hand_{side}",) + lm.CHAINS[f"fingers.{side}"]:
        pose.turns[j] = turn @ pose.turns[j]


def place_hand(pose, side, matrix):
    """The hand at ``matrix`` (world), the elbow following."""
    turn_hand(pose, side, matrix.to_quaternion() @ pose.turns[f"hand_{side}"].inverted())
    pose.reach(f"upperarm_{side}", f"lowerarm_{side}", f"hand_{side}", matrix.to_translation())


def limited(turn, degrees):
    return turn if turn.angle <= math.radians(degrees) else Quaternion(turn.axis, math.radians(degrees))


def nearness(poses, side, band=.13):
    """How far ``side`` is on its way to the face per pose: 1 at the take's own closest, 0 a ``band`` further out."""
    reached = min(p.hand_to_head[side] for p in poses)
    raw = [lm.smooth((reached + band - p.hand_to_head[side]) / (band * .75)) for p in poses]
    # Widen each visit before softening it, so the prop is fully there for as long as the actor's hand was.
    wide = [max(raw[max(i - 4, 0):i + 5]) for i in range(len(raw))]
    for _ in range(2):
        wide = [sum(wide[min(max(i + k, 0), len(wide) - 1)] for k in range(-4, 5)) / 9 for i in range(len(wide))]
    return wide


# --- clips ----------------------------------------------------------------------------------------------------------

class Studio:
    """Builds the clips of ``clips.json`` for one person."""

    def __init__(self, rig, library, clips, cloth=None):
        """``cloth`` is a directory of NeDO results (``nedo_cloth``); without it skirts just hang from the hips."""
        self.clips, self.cloth, self.skirt_jump = clips, cloth, 0
        self.rig, self.library, self.rest, self.cache = rig, library, lm.Rest(rig), {}
        self.mouth = Vector(rig["mouth"]) - self.rest.at["head"]

    def source(self, spec):
        stance = spec.get("stance", 1.0)
        key = (spec["clip"], spec.get("start"), spec.get("end"), spec.get("mirror", False), tuple(stance) if isinstance(stance, list) else stance)
        if key not in self.cache:
            rest, frames = self.library.sample(*key[:3])
            if key[3]:
                frames = lm.mirror(rest, frames)
            poses = lm.transfer(self.rest, rest, frames, key[4])
            self.cache[key] = lm.steady(poses) if rest.names is lm.CMU else poses
        return self.cache[key]

    def base(self, spec, seconds):
        poses = self.source(spec)
        loop = len(poses) - 1
        count = loop if not seconds else max(1, round(seconds * FPS / loop)) * loop
        out = []
        for i in range(count + 1):
            pose = poses[i % loop] if seconds else poses[i]
            out.append(lm.Pose(self.rest, dict(pose.turns), pose.hips.copy()))
            out[-1].hand_to_head = {s: 9 for s in lm.SIDES}
        return out

    def build(self, spec):
        """The clip's poses, its props' places in the hand and its mouth curve."""
        poses = self.base(spec["base"], spec.get("seconds"))
        for part in spec.get("layers", []):
            poses = lm.layer(poses, self.source(part), part["chains"], part.get("at", 0) * FPS, part.get("hold"),
                             part.get("weight", 1), part.get("ease", .7) * FPS)
        for side, grip in spec.get("grip", {}).items():
            poses = lm.layer(poses, self.source(grip), [f"fingers.{side}"], hold=grip.get("hold", 0), weight=grip.get("weight", 1))
        props, mouth = [], [0.0] * len(poses)
        for held in spec.get("props", []):
            if held.get("between"):
                props.append(self.carry(poses, held))
                continue
            side, lip = held["hand"], PROPS[held["prop"]][1]
            # A prop sits in the hand the same way for the whole clip, so a game attaches it to the hand joint once.
            middle = poses[len(poses) // 2]
            seat = hand_matrix(middle, side).inverted() @ grip_frame(middle, side)
            if held.get("hang"):  # It swings free of the grip: upright under the fist, its ring square to the fingers.
                fist = grip_frame(middle, side)
                along = (fist.to_quaternion() @ Vector((0, 0, 1))).xy.to_3d().normalized()
                seat = hand_matrix(middle, side).inverted() @ Matrix.Translation(fist.to_translation()) @ basis_upright(along)
            if held.get("shift"):
                seat = seat @ Matrix.Translation(held["shift"])
            near = nearness(poses, side) if held.get("mouth") else [0] * len(poses)
            for i, pose in enumerate(poses):
                if held.get("level"):
                    up = (hand_matrix(pose, side) @ seat).to_quaternion() @ Vector((0, 0, 1))
                    want = Vector((0, 0, 1))
                    if near[i] and held.get("tip"):
                        face = pose.turns["head"] @ self.rest.turn["head"].inverted() @ Vector((0, 1, 0))
                        want = Quaternion(face.cross(Vector((0, 0, 1))).normalized(), math.radians(-held["tip"] * near[i])) @ want
                    turn_hand(pose, side, limited(up.rotation_difference(want), held["level"]))
                if near[i]:
                    head = pose.turns["head"] @ self.rest.turn["head"].inverted()
                    goal = pose.solve()["head"] + head @ self.mouth
                    point = hand_matrix(pose, side) @ seat @ Vector(lip)
                    wrist = pose.at[f"hand_{side}"]
                    pose.reach(f"upperarm_{side}", f"lowerarm_{side}", f"hand_{side}", wrist.lerp(wrist + goal - point, near[i]))
            mouth = [max(a, b) for a, b in zip(mouth, near)]
            props.append((held["prop"], f"hand_{side}", seat))
            if held.get("other"):
                self.follow(poses, side, seat, held["other"])
        return poses, props, mouth

    def follow(self, poses, side, seat, spec):
        """The other hand keeps its middle-of-clip hold on the prop in ``side``."""
        other = "l" if side == "r" else "r"
        ref = poses[int(spec["hold"] * (len(poses) - 1))]
        hold = hand_matrix(ref, side).inverted() @ hand_matrix(ref, other)
        # Close the gap the actor's imaginary food left: the other fist's centre goes to ``point`` on the prop.
        there = (hand_matrix(ref, side) @ seat) @ Vector(spec["point"])
        slide = hand_matrix(ref, side).to_quaternion().inverted() @ (there - grip_frame(ref, other).to_translation())
        hold = Matrix.Translation(slide) @ hold
        for i, pose in enumerate(poses):
            t = i / FPS
            w = lm.smooth((t - spec["from"]) / .7) * lm.smooth((spec["to"] - t) / .7)
            if w > 0:
                now, goal = hand_matrix(pose, other), hand_matrix(pose, side) @ hold
                place_hand(pose, other, Matrix.LocRotScale(now.to_translation().lerp(goal.to_translation(), w), now.to_quaternion().slerp(goal.to_quaternion(), w), None))

    def carry(self, poses, held):
        """A load on both palms: it hangs from the chest, and both hands keep their first hold on it."""
        first = poses[0]
        at = first.solve()
        palms = {s: sum((at[f"{f}_01_{s}"] for f in FISTS), Vector()) / len(FISTS) * .6 + at[f"hand_{s}"] * .4 for s in lm.SIDES}
        middle = (palms["l"] + palms["r"]) / 2
        half = held["width"] / 2
        forward = min(middle.y, held.get("reach", -.34))
        load = Matrix.Translation((0, forward, middle.z + .03))
        chest = Matrix.LocRotScale(at["spine_02"], first.turns["spine_02"], None)
        own = chest.inverted() @ load
        holds = {}
        for s in lm.SIDES:
            sign = 1 if s == "l" else -1
            # Palm up under the edge, fingers pointing in and forward.
            goal = Vector((sign * (half - .05), forward + .02, middle.z + .012))
            here = first.at[f"hand_{s}"] - palms[s]
            holds[s] = own.inverted() @ chest.inverted() @ Matrix.LocRotScale(goal + here, first.turns[f"hand_{s}"], None)
        for pose in poses:
            at = pose.solve()
            world = Matrix.LocRotScale(at["spine_02"], pose.turns["spine_02"], None) @ own
            # The load stays level; the arms take up the chest's sway.
            level = Matrix.LocRotScale(world.to_translation(), Quaternion((0, 0, 1), world.to_euler().z), None)
            for s in lm.SIDES:
                place_hand(pose, s, level @ holds[s])
        seat = hand_matrix(first, "r").inverted() @ load
        return (held["prop"], "hand_r", seat)

    def seat(self, poses, spec):
        """The stool a sitting clip needs, ``(x, y, top, radius)``: under the hips where they sit lowest."""
        if not spec.get("seat"):
            return None
        low = min(((p.solve()["thigh_l"] + p.at["thigh_r"]) / 2 for p in poses), key=lambda v: v.z)
        return (low.x, low.y, low.z - self.rig["leg_radii"][0] - .02, .17)

    def bake(self, name, spec, meshes):
        poses, props, mouth = self.build(spec)
        action = lm.bake(self.rig, name, poses)
        self.skirt_jump = 0
        if self.cloth and skirt_motion.spec(self.rig):
            nodes = nedo_cloth.nodes(os.path.join(self.cloth, name + ".cloth.npz"), self.rig, poses)
            closed = (poses[0].hips - poses[-1].hips).length < .002
            if closed:
                nodes = nedo_cloth.close_seam(nodes)
            skirt = next(o for o in bpy.data.objects if o.type == "MESH" and "skirt_down" in o.data.attributes and not o.name.startswith("sim."))
            for _ in range(CLEARINGS):
                skirt_motion.bake(self.rig, poses, nodes)
                nodes, _ = skirt_motion.clear(self.rig, skirt, bpy.data.objects["sim.body"], nodes)
                if closed:
                    nodes[-1] = nodes[0]
            self.skirt_jump = skirt_motion.bake(self.rig, poses, nodes)
        self.mouth_curve = mouth
        faces = [m for m in meshes if m.data.shape_keys]
        chew = spec.get("chew", 0)
        curve = {"mouth.open": [], "blink": [], "smile": [spec.get("smile", .3)] * len(poses)}
        since = 9.0
        for i in range(len(poses)):
            ahead = mouth[min(i + 4, len(mouth) - 1)]
            since = 0 if mouth[i] > .5 else since + 1 / FPS
            grind = chew * max(0, math.sin(since * math.tau * 1.5)) * lm.smooth((2.6 - since) / .6) * lm.smooth(since / .25) if since < 9 else 0
            curve["mouth.open"].append(max(spec.get("mouthOpen", 0) * ahead, .22 * grind))
            t = (i / FPS + 1.1) % 3.4
            curve["blink"].append(max(0, 1 - abs(t - .1) / .1) if t < .2 else 0)
        for m in faces:
            keys = m.data.shape_keys
            keys.animation_data_create()
            keys.animation_data.action = bpy.data.actions.new(f"{name}.{m.name}")
            for morph, values in curve.items():
                for i, value in enumerate(values):
                    keys.key_blocks[morph].value = value
                    keys.key_blocks[morph].keyframe_insert("value", frame=i)
        return poses, props, action


def sequence(rig, name, steps, actions, fade=.35):
    """Plays baked ``actions`` one after another as a game's animation mixer does: every joint's own rotation is
    interpolated over ``fade`` seconds, nothing is solved again. ``steps`` are ``(clip, seconds)``; a clip shorter than its
    seconds loops. Returns the new action and the frame each step starts at."""
    data = rig.animation_data
    bones, tracks = list(rig.pose.bones), {}
    for clip in {c for c, _ in steps}:
        data.action = actions[clip]
        data.action_slot = actions[clip].slots[0]
        frames = []
        for i in range(int(actions[clip].frame_range[1]) + 1):
            bpy.context.scene.frame_set(i)
            frames.append(([b.rotation_quaternion.copy() for b in bones], [b.location.copy() for b in bones]))
        tracks[clip] = frames
    mixed, starts, overlap, out = bpy.data.actions.new(name), [], round(fade * FPS), []
    for clip, seconds in steps:
        track = tracks[clip]
        count = round(seconds * FPS) if seconds else len(track) - 1
        part = [track[i % (len(track) - 1)] if i >= len(track) else track[i] for i in range(count + 1)]
        starts.append(max(len(out) - overlap, 0))
        shared = min(overlap, len(out))
        for k in range(shared):
            w, (qa, la), (qb, lb) = lm.smooth((k + 1) / (shared + 1)), out[len(out) - shared + k], part[k]
            out[len(out) - shared + k] = ([a.slerp(b, w) for a, b in zip(qa, qb)], [a.lerp(b, w) for a, b in zip(la, lb)])
        out += part[shared:]
    data.action = mixed
    for i, (turns, places) in enumerate(out):
        for bone, q, at in zip(bones, turns, places):
            bone.rotation_quaternion = q
            bone.keyframe_insert("rotation_quaternion", frame=i)
            if at.length:
                bone.location = at
                bone.keyframe_insert("location", frame=i)
    return mixed, starts, out


def attach(rig, prop, joint, seat):
    """Parents a new ``prop`` to ``joint`` at ``seat`` (the prop's matrix in the joint's own frame)."""
    o = join(prop, PROPS[prop][0]())
    bone = rig.data.bones[lm.joint_names(rig)[joint]]
    o.parent, o.parent_type, o.parent_bone = rig, "BONE", bone.name
    # Blender hangs a bone's child from its tail.
    o.matrix_parent_inverse = Matrix()
    o.matrix_basis = Matrix.Translation((0, -bone.length, 0)) @ seat
    return o
