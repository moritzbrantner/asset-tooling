"""Original crossbow clips authored on the Ranger rig in Blender (#419, the Redbrand Crossbowman's Crossbow Bolt).

The declared input ``target`` is the composed Ranger GLB with its embedded clips. The recipe authors in-place clips,
every name in ``arguments["clips"]`` in one run (#425), from explicit crossbow frames solved with two-bone arm IK on top
of the first ``Idle_Loop`` pose (no source motion is copied; Mixamo was only watched as reference):

- The crossbow rides the right hand through ``hand_r.crossbow`` (``arguments["sockets"]["crossbow"]``) for the whole
  of every clip but the reload's bolt window. Its frame follows ``ARCHERY_GRIP_CONTRACT.crossbow``: the stock along
  +Z (the bolt's flight), the groove on top (+Y), the origin at the stock's wrist.
- The left hand holds the fore-stock ``FORE`` ahead of the wrist from below: its ``hand_l.crossbow`` grip frame is the
  crossbow frame moved along the stock and turned over (180 degrees about the stock), so ``Grip_Crossbow_L`` closes
  the fist round it. On the reload it works the crank (``hand_l.weapon``, ``Grip_Crank_L``) and holds the crossbow
  alone while the right hand fetches a bolt from ``back.quiver`` on ``hand_r.arrow``.
- Every clip keeps only the ``spine_01`` subtree (the observations list the joints), so a consumer plays it over
  standing, walking or running legs. The chest turn is spread over ``spine_01``-``03``.

``Crossbow_Idle_Loop`` carries the crossbow low across the body over the whole ``Idle_Loop`` (resampled to 2 s).
``Crossbow_Aim_Loop`` sets the butt in the right shoulder with the groove under the right eye. ``Crossbow_Fire``
starts and ends in the aim pose and looses at ``releaseSeconds``. ``Crossbow_Reload`` starts and ends in the aim pose:
it lowers the crossbow muzzle down, winds the crank twice (spanned at ``spannedSeconds``), brings it level at the
waist, where the left hand holds it alone over ``leftHandSeconds`` while the right hand draws a bolt from the quiver
(``boltDrawnSeconds``) and lays it in the groove (``reloadedSeconds``), then raises it to the shoulder.

#754 adds the marksman's footwork, full body: ``Crossbow_Backpedal`` steps back holding the aim and
``Crossbow_Reload_Back`` runs the whole reload over steps back. The arms and chest are the upper clips' (the aim, or the
reload's frames carried with the chest), over legs that step straight back (``STEPS``): the weight moves over the
standing foot, the stepping heel peels, the foot reaches back low and lands on its ball, the heel settles and the
weight moves on; the knees stay soft, the hips turn with each step and the chest turns back against them, so the
crossbow stays on the target. A planted ball stays exactly where it landed once the travel is added back. They start
and end on the aim's footing (``Idle_Loop``'s), are in place (the travel is recorded as ``removedTravel``, glTF x, z) and
record a skirt and cape pose for the #391 chain joints (``secondaryPose``).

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
SPINE = (("spine_01", .3), ("spine_02", .35), ("spine_03", .35))
X, Y, UP = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
C4 = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
DEG = 180 / math.pi
# #918: the limited joints the recipe solves inside the rig's joint-limits table (``arguments["limits"]``).
LIMITED = ("upperarm_l", "lowerarm_l", "hand_l", "upperarm_r", "lowerarm_r", "hand_r")
POLE = {"r": Vector((-.7, .3, -.7)), "l": Vector((.5, .2, -1))}
LEGS = {"l": ("thigh_l", "calf_l", "foot_l", "ball_l"), "r": ("thigh_r", "calf_r", "foot_r", "ball_r")}
KNEE = Vector((0, -1, .3))
CLIPS = ("Crossbow_Idle_Loop", "Crossbow_Aim_Loop", "Crossbow_Fire", "Crossbow_Reload", "Crossbow_Backpedal", "Crossbow_Reload_Back")
SOCKETS = ("crossbow", "fore", "crank", "bolt", "quiver")

# Blender armature axes: +X is the figure's left, -Y in front of it, +Z up; metres. A crossbow pose names the wrist
# grip position (``g``), the stock's forward direction (``f``) and its top (``u``); the chest yaw (negative turns the
# right shoulder back) and pitch (positive bends forward).
# The fore-stock grip: along the stock ahead of the wrist and just under it.
FORE = {"along": .2, "below": .028}
# The low carry: the wrist before the right hip, the stock pointing forward, a little up and across to the left.
CARRY = {"g": (-.1, -.14, 1.08), "f": (.5, -1, .35), "u": (0, .3, 1), "yaw": 6.0, "pitch": 4.0}
IDLE = {"duration": 2.0, "sway": 2.0}
# The aim: the butt (``BUTT`` behind the wrist) in the right shoulder's pocket, the groove ``SIGHT`` under the right
# eye (``EYE`` from the Head joint), the head leaning onto the stock. The chest turns the right shoulder back.
AIM = {"yaw": -15.0, "pitch": 2.0, "headRoll": 9.0, "headPitch": 7.0}
EYE = Vector((-.035, -.085, .075))
SIGHT = .11
# The shoulder pocket the butt sits in, from the right clavicle joint: just in front of the collarbone.
POCKET = Vector((0, -.05, 0))
BUTT = .36
# The shot: the bolt looses on frame 2; the muzzle kicks up and the butt pushes back, then settles.
FIRE = {"duration": .4, "releaseFrame": 2, "kick": 7.0, "push": .035, "peak": .1}
# The reload, in fractions of its 1.6 s; the crossbow poses are relative to the stance at that moment.
RELOAD = {
    "duration": 1.6,
    # #918: muzzle down for the crank, the stock turned 45 degrees further left and canted 30 degrees back, so the right
    # wrist holds it inside its range (it needed 22 degrees more).
    "span": {"g": (-.08, -.36, 1.0), "f": (.6, -.46, -.65), "u": (-.37, .33, -.86), "yaw": -6.0, "pitch": 14.0},
    # #918: held level at the waist, the stock turned 30 degrees further left and canted 60 degrees over on to its
    # right side, so both wrists hold it inside their range (upright, the right one needed 59 degrees more and the
    # left 28): the left hand cradles the fore-stock and the right lays the bolt in from above.
    "load": {"g": (-.08, -.3, 1.1), "f": (.74, -.73, .02), "u": (-.6, -.62, .5), "yaw": 4.0, "pitch": 10.0},
    "lower": (0, .16), "toCrank": (.15, .2), "crank": (.2, .53), "fromCrank": (.53, .59), "level": (.53, .6),
    # #918: the bolt is laid on a frame (5/6 is frame 40 of 48), so at ``reloadedSeconds`` it is in the groove, not a
    # frame short of it.
    "free": (.6, .9), "quiver": (.6, .72), "groove": (.72, 5 / 6), "back": (5 / 6, .9), "raise": (.9, 1.0),
    "turns": 2, "crankRadius": .065,
    # The crank's axle sits on the left (+X) of the stock behind the wrist; the handle stands out of it along +X.
    "axle": (.06, .0, -.17), "handle": .05,
}
# The bolt in the groove: its nock just ahead of the nut, its shaft along the stock.
GROOVE = (0, .03, .04)
# #918: the bolt turned about its shaft as the right hand lays it in, so that wrist stays inside its range.
BOLT_ROLL = -150.0
# #754: the steps back, (foot, lifts, lands, metres back from the start), fractions of the clip. A foot lands on its
# ball (``land`` degrees of heel) and settles over ``settle``; its heel peels ``peel`` before it lifts; it swings
# ``lift`` high. The weight (``shift`` metres) sits over the standing foot through a step and moves over in the double
# support between; the knees sink ``sink`` and dip ``dip`` on each landing; the hips turn ``spin`` degrees with the
# stepping side and the chest turns ``counter`` of that back.
STEPS = {
    "Crossbow_Backpedal": {"upper": "aim", "duration": 1.0, "steps": (("r", .1, .34, .28), ("l", .42, .66, .56), ("r", .74, .92, .56))},
    "Crossbow_Reload_Back": {"upper": "reload", "duration": RELOAD["duration"],
                             "steps": (("r", .05, .19, .22), ("l", .26, .4, .44), ("r", .47, .61, .66), ("l", .68, .82, .78), ("r", .86, .94, .78))},
}
STEP = {"peel": .05, "heel": 8.0, "land": 12.0, "settle": .08, "lift": .06, "shift": .035, "sink": -.04, "dip": -.02,
        "spin": 4.0, "counter": .8}
# The #391 chain joints the full-body clips key (as adapters/blender/defend_clips.py).
CAPE = "cape_01"
SWING = {"share": .7, "front": 70.0, "sideShare": .8, "side": 75.0, "back": 20.0}
BACK = Vector((0, 1, 0))
PLUMB = ("skirt_f_03", "skirt_l_02", "skirt_r_02")


def validate(p, inputs):
    if type(p) is not dict or set(p) != {"schemaVersion", "clips", "sockets", "quiverLength", "limits"}:
        raise ValueError("crossbow clips require exactly schemaVersion, clips, sockets, quiverLength and limits")
    limits = p["limits"]
    if (type(limits) is not dict or set(limits) != {"joints"} or set(limits["joints"]) != set(LIMITED)
            or any(set(j) != {"x", "y", "z"} or any(len(j[a]) != 2 for a in "xyz") for j in limits["joints"].values())):
        raise ValueError(f"crossbow clips need the joint limits of {LIMITED} (x, y, z ranges)")
    clips = p["clips"]
    if p["schemaVersion"] != 1 or type(clips) is not list or not clips or len(set(clips)) != len(clips) or any(c not in CLIPS for c in clips):
        raise ValueError(f"crossbow clips must be distinct names from {CLIPS}")
    sockets = p["sockets"]
    if type(sockets) is not dict or set(sockets) != set(SOCKETS):
        raise ValueError(f"crossbow clips need the sockets {SOCKETS}")
    for name, socket in sockets.items():
        if set(socket) != {"joint", "translation", "rotation"} or len(socket["translation"]) != 3 or len(socket["rotation"]) != 4:
            raise ValueError(f"socket {name} needs joint, translation and rotation")
    if set(inputs) != {"target"}:
        raise ValueError("crossbow clips take exactly the declared input target")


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


def window(u, span):
    return smooth((u - span[0]) / (span[1] - span[0]))


class Rig:
    def __init__(self, rig, sockets, rest_gltf, limits=None):
        self.rig = rig
        self.bones = rig.pose.bones
        self.rest = {b.name: b.matrix_local.copy() for b in rig.data.bones}
        self.rest_gltf = rest_gltf
        limit_rig(self, rest_gltf, limits)
        # The socket frame in its joint's bone frame: the frame in armature space is the bone matrix times this.
        self.socket = {}
        for name, s in sockets.items():
            joint, r = s["joint"], s["rotation"]
            local = Matrix.LocRotScale(Vector(s["translation"]), Quaternion((r[3], r[0], r[1], r[2])), Vector((1, 1, 1)))
            self.socket[name] = (joint, self.rest[joint].inverted() @ C4 @ rest_gltf[joint] @ local)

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

    def hand_for(self, socket, frame):
        """The hand bone matrix that puts ``socket``'s grip frame on ``frame``."""
        return frame @ self.socket[socket][1].inverted()


def sample(rig, action, seconds):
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


def duration_of(action):
    return (action.frame_range[1] - action.frame_range[0]) / (bpy.context.scene.render.fps / bpy.context.scene.render.fps_base)


def rotate_world(rig, name, axis, degrees, pivot=None):
    pb = rig.bones[name]
    head = pb.matrix.translation.copy() if pivot is None else pivot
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


def place_hand(rig, side, want, pole):
    """Solve the arm so the hand bone takes ``want`` (armature space); half the hand's twist goes to the forearm.
    #918: with the joint limits (``Rig.limits``), ``arm_solve`` places the arm inside them instead, the hand exactly on
    ``want`` (never turned about itself: the crossbow, the crank and the bolt stay where the frames put them)."""
    upper, lower, hand = ARMS[side]
    if rig.limits:
        arm_solve(rig, side, want, Matrix.Identity(4), pole, rolls=False)
        return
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


def blend(a, b, w):
    """A frame between ``a`` and ``b``: positions lerped, rotations slerped."""
    if w <= 0:
        return a.copy()
    if w >= 1:
        return b.copy()
    m = a.to_quaternion().slerp(b.to_quaternion(), w).to_matrix().to_4x4()
    m.translation = a.translation.lerp(b.translation, w)
    return m


def crossbow_frame(g, f, u):
    """The crossbow's grip frame at ``g``: +Z along ``f``, +Y as close to ``u`` as it can be."""
    zz = Vector(f).normalized()
    yy = Vector(u) - zz * Vector(u).dot(zz)
    yy.normalize()
    m = Matrix((yy.cross(zz), yy, zz)).transposed().to_4x4()
    m.translation = Vector(g)
    return m


def turn_chest(rig, yaw=0.0, pitch=0.0, gaze=.5):
    """Spread a chest turn over spine_01-03; the neck and head take back ``gaze`` of the yaw and half the pitch."""
    for joint, share in SPINE:
        if yaw:
            rotate_world(rig, joint, UP, yaw * share)
        if pitch:
            rotate_world(rig, joint, X, pitch * share)
    if yaw:
        rotate_world(rig, "neck_01", UP, -yaw * gaze)
    if pitch:
        rotate_world(rig, "neck_01", X, -pitch * .5)


def fore_frame(crossbow):
    """The left hand's ``hand_l.crossbow`` grip frame on the fore-stock, ahead of the wrist and just under it."""
    return crossbow @ Matrix.Translation((0, -FORE["below"], FORE["along"]))


class Stance:
    """The chest turn (yaw, pitch) and head lean of a moment, applied over the seed pose."""

    def __init__(self, yaw=0.0, pitch=0.0, head_roll=0.0, head_pitch=0.0):
        self.yaw, self.pitch, self.head_roll, self.head_pitch = yaw, pitch, head_roll, head_pitch

    def mix(self, other, w):
        return Stance(*(a + (b - a) * w for a, b in zip(self.values(), other.values())))

    def values(self):
        return (self.yaw, self.pitch, self.head_roll, self.head_pitch)

    def apply(self, rig, seed):
        rig.apply(seed)
        self.turn(rig)

    def turn(self, rig, counter=0.0):
        """The chest turn and head lean on the rig as it stands; ``counter`` more degrees of chest yaw (#754)."""
        turn_chest(rig, self.yaw + counter, self.pitch, gaze=.9)
        if self.head_roll:
            rotate_world(rig, "Head", Y, self.head_roll)
        if self.head_pitch:
            rotate_world(rig, "Head", X, self.head_pitch)


def carry_stance():
    return Stance(CARRY["yaw"], CARRY["pitch"])


def aim_stance():
    return Stance(AIM["yaw"], AIM["pitch"], AIM["headRoll"], AIM["headPitch"])


def aim_crossbow(rig):
    """The aim frame for the current (aim) stance: the groove under the right eye, the butt in the shoulder, level."""
    eye = rig.head("Head") + EYE
    pocket = rig.head("clavicle_r") + POCKET
    forward = Vector((0, -1, 0))
    grip = Vector((eye.x, pocket.y, eye.z - SIGHT)) + forward * BUTT
    return crossbow_frame(grip, forward, UP)


def pose_crossbow(rig, seed, stance, crossbow, left=None, right=None):
    """Pose the stance, the right hand on the crossbow (or on ``right``, a hand matrix) and the left on the fore-stock
    (or ``left``)."""
    stance.apply(rig, seed)
    hold_crossbow(rig, crossbow, left, right)
    return rig.capture()


# #918: the grips that may turn in the hand about their socket frame's +Y: the crank's handle.
TURNING_GRIPS = ("crank",)


def hold_crossbow(rig, crossbow, left=None, right=None):
    """The right hand on the crossbow (or on ``right``), the left on the fore-stock (or on ``left``): a hand matrix, or a
    ``(socket, frame)`` grip that may turn in the hand (``TURNING_GRIPS``)."""
    for side, held, default in (("r", right, ("crossbow", crossbow)), ("l", left, ("fore", fore_frame(crossbow)))):
        socket, frame = held if isinstance(held, tuple) else (None, held) if held is not None else default
        if socket in TURNING_GRIPS and rig.limits:
            arm_solve(rig, side, frame, rig.socket[socket][1], POLE[side], rolls=True)
        else:
            place_hand(rig, side, rig.hand_for(socket, frame) if socket else frame, POLE[side])


def carry_frame(seed_offset=Vector()):
    return crossbow_frame(Vector(CARRY["g"]) + seed_offset, CARRY["f"], CARRY["u"])


def idle_loop(rig, stand_action):
    """The low carry over the whole ``Idle_Loop`` resampled to the clip: the crossbow rides the breathing chest."""
    source = duration_of(stand_action)
    frames = int(round(IDLE["duration"] * FPS))
    rig.apply(sample(rig, stand_action, 0.0))
    chest0 = rig.head("spine_03")
    poses = []
    for k in range(frames + 1):
        phase = 2 * math.pi * (k % frames) / frames
        seed = sample(rig, stand_action, (k % frames) / frames * source)
        rig.apply(seed)
        breathe = rig.head("spine_03") - chest0
        stance = Stance(CARRY["yaw"] + IDLE["sway"] * math.sin(phase), CARRY["pitch"])
        poses.append(pose_crossbow(rig, seed, stance, carry_frame(breathe)))
    return poses, {"seedSeconds": round(source, 4)}


def aim_loop(rig, stand_action):
    """The aim held over the whole ``Idle_Loop`` resampled to 2 s: the breathing moves the chest and head, the
    crossbow follows the eye."""
    source = duration_of(stand_action)
    frames = int(round(IDLE["duration"] * FPS))
    poses = []
    for k in range(frames + 1):
        seed = sample(rig, stand_action, (k % frames) / frames * source)
        aim_stance().apply(rig, seed)
        poses.append(pose_crossbow(rig, seed, aim_stance(), aim_crossbow(rig)))
    return poses, {"seedSeconds": round(source, 4)}


def fire(rig, seed):
    """From the aim pose: loose at the release frame, the muzzle kicks up about the butt and the stock pushes back."""
    frames = int(round(FIRE["duration"] * FPS))
    poses = []
    for k in range(frames + 1):
        t = k / FPS
        aim_stance().apply(rig, seed)
        frame = aim_crossbow(rig)
        r = FIRE["releaseFrame"] / FPS
        if t > r:
            s = t - r
            rise = math.sin(min(1.0, s / (FIRE["peak"] - r)) * math.pi / 2) if s < FIRE["peak"] - r else 1 - smooth((s - (FIRE["peak"] - r)) / (FIRE["duration"] - FIRE["peak"]))
            butt = frame @ Vector((0, 0, -BUTT))
            kick = Matrix.Translation(butt) @ Matrix.Rotation(math.radians(-FIRE["kick"] * rise), 4, frame.col[0].xyz) @ Matrix.Translation(-butt)
            frame = Matrix.Translation(frame.col[2].xyz * -FIRE["push"] * rise) @ kick @ frame
            stance = Stance(AIM["yaw"] - 3 * rise, AIM["pitch"] - 3 * rise, AIM["headRoll"], AIM["headPitch"] - 2 * rise)
        else:
            stance = aim_stance()
        poses.append(pose_crossbow(rig, seed, stance, frame))
    return poses, {"releaseSeconds": round(FIRE["releaseFrame"] / FPS, 4)}


def crank_frame(crossbow, phase):
    """The crank handle's grip frame (``hand_l.weapon``): on a circle about the axle (the stock's X), standing out to +X."""
    spec = RELOAD
    axle = crossbow @ Vector(spec["axle"])
    xs, ys, zs = (crossbow.col[i].xyz.normalized() for i in range(3))
    arm = ys * math.cos(phase) + zs * math.sin(phase)
    position = axle + arm * spec["crankRadius"] + xs * spec["handle"] * .5
    # The handle (the item's +Y) along the axle; the item's +X toward the axle's centre.
    yy = xs
    xx = -arm
    m = Matrix((xx, yy, xx.cross(yy))).transposed().to_4x4()
    m.translation = position
    return m


def bolt_frames(rig, crossbow):
    """The bolt (``hand_r.arrow``: nock at the origin, shaft along +Z) drawn from the quiver and laid in the groove."""
    quiver = rig.grip("quiver")
    opening = quiver @ Vector((0, rig.quiver_length / 2 + .08, 0))
    down = -(quiver.to_3x3() @ Y).normalized()
    drawn = crossbow_frame(opening, down, Vector((1, 0, 0)).cross(down) if abs(down.x) < .9 else Y)
    laid = crossbow @ Matrix.Translation(GROOVE) @ Matrix.Rotation(math.radians(BOLT_ROLL), 4, "Z")
    return drawn, laid


def reload_plan(rig, seed):
    """Per frame of the reload, its stance, crossbow frame and the left and right hand matrices (``None``: on the
    crossbow), all over ``seed``; and its marks."""
    spec = RELOAD
    duration = spec["duration"]
    frames = int(round(duration * FPS))
    plans = []
    span_stance = Stance(spec["span"]["yaw"], spec["span"]["pitch"])
    load_stance = Stance(spec["load"]["yaw"], spec["load"]["pitch"])
    for k in range(frames + 1):
        u = k / frames
        # The stance and the crossbow frame: aim -> span (lower) -> load (level) -> aim (raise).
        w_lower, w_level, w_raise = window(u, spec["lower"]), window(u, spec["level"]), window(u, spec["raise"])
        stance = aim_stance().mix(span_stance, w_lower).mix(load_stance, w_level).mix(aim_stance(), w_raise)
        aim_stance().apply(rig, seed)
        aimed = aim_crossbow(rig)
        stance.apply(rig, seed)
        span = crossbow_frame(spec["span"]["g"], spec["span"]["f"], spec["span"]["u"])
        load = crossbow_frame(spec["load"]["g"], spec["load"]["f"], spec["load"]["u"])
        frame = blend(blend(blend(aimed, span, w_lower), load, w_level), aimed, w_raise)
        # The left hand: fore-stock -> crank (two turns) -> fore-stock.
        on_crank = window(u, spec["toCrank"]) * (1 - window(u, spec["fromCrank"]))
        phase = 2 * math.pi * spec["turns"] * window(u, spec["crank"])
        fore = rig.hand_for("fore", fore_frame(frame))
        crank = crank_frame(frame, phase)
        # #918: on the crank the left hand holds its grip frame (``("crank", frame)``), so the handle may turn in it.
        left = ("crank", crank) if on_crank >= 1 else blend(fore, rig.hand_for("crank", crank), on_crank)
        # The right hand: on the wrist, except in the free window: to the quiver, the bolt to the groove, back.
        right = None
        free = spec["free"]
        if free[0] < u < free[1]:
            drawn, laid = bolt_frames(rig, frame)
            wrist = rig.hand_for("crossbow", frame)
            to_quiver, to_groove, back = window(u, spec["quiver"]), window(u, spec["groove"]), window(u, spec["back"])
            bolt = blend(drawn, laid, to_groove)
            right = blend(blend(wrist, rig.hand_for("bolt", bolt), to_quiver), wrist, back)
        plans.append((stance, frame, left, right))
    d = duration
    return plans, {
        "spannedSeconds": round(spec["crank"][1] * d, 4), "leftHandSeconds": [round(spec["free"][0] * d, 4), round(spec["free"][1] * d, 4)],
        "boltDrawnSeconds": round(spec["quiver"][1] * d, 4), "reloadedSeconds": round(spec["groove"][1] * d, 4),
        "crankSeconds": [round(spec["crank"][0] * d, 4), round(spec["crank"][1] * d, 4)], "turns": spec["turns"],
    }


def reload(rig, seed):
    plans, observations = reload_plan(rig, seed)
    return [pose_crossbow(rig, seed, stance, frame, left=left, right=right) for stance, frame, left, right in plans], observations


# --- #754: the full-body footwork --------------------------------------------------------------------------------------


def monotone(keys, u):
    """A curve through ``keys`` that never overshoots them (as defend_clips.py's): flat at a key that is a turn or a hold,
    else the harmonic mean of the slopes beside it, so two equal keys hold the value exactly between them."""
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


def step_tracks(spec):
    """The feet's (``ly``/``ry`` back, ``lz``/``rz`` up, ``lh``/``rh`` heel) and the hips' (``sx`` weight, ``pz`` sink,
    ``spin``) keys from the clip's steps: each a sorted list of (fraction, value)."""
    keys = {name: {0.0: 0.0} for name in ("ly", "lz", "lh", "ry", "rz", "rh", "sx", "pz", "spin")}
    at = {"l": 0.0, "r": 0.0}
    steps = spec["steps"]
    for index, (side, t0, t1, y) in enumerate(steps):
        last = index == len(steps) - 1
        mid = (t0 + t1) / 2
        keys[side + "y"].update({t0: at[side], t1: y})
        keys[side + "z"].update({t0: 0.0, mid: STEP["lift"], t1: 0.0})
        keys[side + "h"].update({max(0.0, t0 - STEP["peel"]): 0.0, t0: STEP["heel"], t1: STEP["land"], min(1.0, t1 + STEP["settle"]): 0.0})
        # The weight over the standing foot (+X is the figure's left); the last, closing step only half over.
        weight = STEP["shift"] * (.5 if last else 1) * (1 if side == "r" else -1)
        keys["sx"].update({t0: weight, t1: weight})
        keys["spin"][mid] = -STEP["spin"] if side == "r" else STEP["spin"]
        # The knees sink into the first step, dip on each landing and rise out of the last into the aim's footing.
        keys["pz"][t0] = STEP["sink"]
        if not last:
            keys["pz"][t1 + .03] = STEP["sink"] + STEP["dip"]
        at[side] = y
    ends = {"ly": at["l"], "ry": at["r"]}
    return {name: sorted({**track, 1.0: ends.get(name, 0.0)}.items()) for name, track in keys.items()}


def legs_pose(rig, seed, idle, k):
    """The seed with the hips turned (``spin``), moved over (``sx``) and sunk (``pz``), and each ankle on its key less
    the travel (``py``); a lifted heel turns the foot about its ball, so a planted ball stays where it landed."""
    rig.apply(seed)
    head = rig.head("pelvis")
    rotate_world(rig, "pelvis", UP, k["spin"])
    pelvis = rig.bones["pelvis"]
    m = pelvis.matrix.copy()
    m.translation = head + Vector((k["sx"], 0, k["pz"]))
    pelvis.matrix = m
    bpy.context.view_layer.update()
    for side in "lr":
        thigh, calf, foot, _ = LEGS[side]
        hip, knee, ankle = rig.head(thigh), rig.head(calf), rig.head(foot)
        rest_ankle, rest_turn, rest_ball = idle[side]
        heel = Matrix.Rotation(math.radians(k[side + "h"]), 3, X)
        target = rest_ball + heel @ (rest_ankle - rest_ball) + Vector((0, k[side + "y"] - k["py"], k[side + "z"]))
        # The knee keeps bending the way it bends (forward when the leg is near straight).
        line = (ankle - hip).normalized()
        bend = (knee - hip) - line * (knee - hip).dot(line)
        two_bone(rig, thigh, calf, foot, target, bend.normalized() if bend.length > .02 else KNEE)
        f = (heel @ rest_turn.to_matrix()).to_4x4()
        f.translation = rig.head(foot)
        rig.bones[foot].matrix = f
        bpy.context.view_layer.update()


def footwork(rig, seed, clip):
    """The aim, or the reload's frames carried with the chest, over the clip's steps back."""
    spec = STEPS[clip]
    count = int(round(spec["duration"] * FPS))
    rig.apply(seed)
    idle = {side: (rig.head(LEGS[side][2]), rig.bones[LEGS[side][2]].matrix.to_quaternion(), rig.head(LEGS[side][3])) for side in "lr"}
    if spec["upper"] == "reload":
        plans, observed = reload_plan(rig, seed)
    else:
        plans, observed = [(aim_stance(), None, None, None)] * (count + 1), {}
    if len(plans) != count + 1:
        raise ValueError(f"{clip}: the steps and the arms differ in length")
    tracks = step_tracks(spec)
    poses, drift = [], {"l": 0.0, "r": 0.0}
    for n, (stance, frame, left, right) in enumerate(plans):
        k = {name: monotone(track, n / count) for name, track in tracks.items()}
        k["py"] = (k["ly"] + k["ry"]) / 2
        stance.apply(rig, seed)
        chest = rig.head("spine_03")
        legs_pose(rig, seed, idle, k)
        # The chest turns back against the hips, so the crossbow stays on the target.
        stance.turn(rig, -STEP["counter"] * k["spin"])
        carry = Matrix.Translation(rig.head("spine_03") - chest)
        if frame is None:
            frame = aim_crossbow(rig)
        else:
            frame = carry @ frame
            left = None if left is None else (left[0], carry @ left[1]) if isinstance(left, tuple) else carry @ left
            right = None if right is None else (right[0], carry @ right[1]) if isinstance(right, tuple) else carry @ right
        hold_crossbow(rig, frame, left, right)
        poses.append(rig.capture())
        for side in "lr":
            # A planted ball (on the ground, its heel down or peeling) with the travel added back stays where it landed.
            if k[side + "z"] < 1e-6:
                ball = rig.head(LEGS[side][3]) + Vector((0, k["py"], 0))
                drift[side] = max(drift[side], (ball - idle[side][2] - Vector((0, k[side + "y"], 0))).length)
    back = tracks["ly"][-1][1] / 2 + tracks["ry"][-1][1] / 2
    # Blender +Y (behind the figure) is glTF -Z.
    observed.update({"removedTravel": [0.0, round(-back, 4) + 0.0], "from": "crossbow.aim", "to": "crossbow.aim", "direction": "back",
                     "plantDriftMeters": round(max(drift.values()), 4)})
    return poses, observed


def secondary(rig):
    """The #391 chain pose of this frame (as adapters/blender/defend_clips.py): per chain joint it keys, its local
    rotation (glTF xyzw) under its parent. The front panel rides the higher thigh, each side panel follows its own
    thigh, and past the knee both hang plumb; the back panel and the cape hang but never pass into the legs or back."""
    down = Vector((0, 0, -1))
    thigh = {s: (rig.bones[LEGS[s][1]].head - rig.bones[LEGS[s][0]].head).normalized() for s in "lr"}
    lift_of = {s: math.degrees(math.atan2(max(0.0, -thigh[s].y), max(1e-6, -thigh[s].z))) if thigh[s].z < 0 else 90.0 for s in "lr"}
    reach_of = max(0.0, *(math.degrees(math.asin(max(0.0, min(1.0, thigh[s].y)))) for s in "lr"))
    turn = lambda degrees: Matrix.Rotation(math.radians(degrees), 3, Vector((1, 0, 0))) @ down

    def toward(direction, share, limit):
        angle = min(limit, share * math.degrees(down.angle(direction)))
        axis = down.cross(direction)
        return Matrix.Rotation(math.radians(angle), 3, axis.normalized()) @ down if axis.length > 1e-6 else down

    directions = {
        "skirt_f_01": turn(-min(SWING["front"], SWING["share"] * max(lift_of.values()))),
        "skirt_b_01": turn(min(SWING["back"], SWING["share"] * reach_of)),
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


def upper_joints(rig):
    return [UPPER_ROOT, *(bone.name for bone in rig.rig.data.bones[UPPER_ROOT].children_recursive)]


def author(rig, clip, actions):
    """The clip's poses (one per frame at FPS; loops repeat the first pose last) and its observations."""
    if rig.rig.animation_data is None:
        rig.rig.animation_data_create()

    def run():
        rig.apply({name: Matrix.Identity(4) for name in rig.rest})
        stand = sample(rig, actions[STAND], 0.0)
        if clip in STEPS:
            return footwork(rig, stand, clip)
        if clip == "Crossbow_Idle_Loop":
            return idle_loop(rig, actions[STAND])
        if clip == "Crossbow_Aim_Loop":
            return aim_loop(rig, actions[STAND])
        if clip == "Crossbow_Fire":
            return fire(rig, stand)
        return reload(rig, stand)

    # #918: twice with the joint limits, the second time on the plan of each arm's placements.
    poses, observations = author_planned(rig, run)
    if clip in STEPS:
        observations["secondaryPose"] = record_chains(rig, poses)
        return poses, {"source": STAND, "durationSeconds": round((len(poses) - 1) / FPS, 4), **observations}
    return poses, {"source": STAND, "durationSeconds": round((len(poses) - 1) / FPS, 4), **observations,
                   "layer": UPPER_ROOT, "joints": upper_joints(rig)}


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
        rig = Rig(rig_object, arguments["sockets"], rest_gltf, arguments["limits"])
        rig.quiver_length = arguments["quiverLength"]
        authored[clip] = author(rig, clip, actions)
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
    return {"recipe": "crossbow-clip-v1", "fps": FPS,
            "clips": {clip: {"frames": len(poses), **observations} for clip, (poses, observations) in authored.items()}}
