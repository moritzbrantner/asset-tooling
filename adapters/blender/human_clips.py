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
from mathutils.bvhtree import BVHTree
from mathutils import Matrix, Quaternion, Vector

import library_motion as lm
import limb_joints
import nedo_cloth
import hand_grips
import skirt_motion

FPS = lm.FPS
CLEARINGS = 6  # times the finished skirt is checked against the legs and moved out of them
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
    before, frame = None, None
    for i, p in enumerate(points):
        along = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
        # Carried on from ring to ring: a frame of its own at each bend would twist the tube flat.
        frame = before.rotation_difference(along) @ frame if frame else along.to_track_quat("Z", "Y")
        before = along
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
    away = .094  # room for a fist between the handle and the wall: a knuckle stands 45 mm off the bar it is closed round
    c = (0, away, -.066)
    return [lathe("cup", [(0, .004), (.043, 0), (.045, .01), (.04, .128), (.036, .128), (.036, .02), (0, .018)], wood(), centre=c),
            lathe("bands", [(.0448, .014), (.0462, .016), (.0455, .03), (.0438, .03)], iron(), centre=c),
            lathe("bands", [(.0415, .1), (.0428, .102), (.0422, .116), (.0405, .116)], iron(), centre=c),
            lathe("ale", [(0, .11), (.0365, .11)], paint("prop.ale", (.3, .12, .02), .2), centre=c),
            tube("handle", [(0, away - .04, .059), (0, .016, .059), (0, .004, .055), (0, -.001, .045), (0, -.002, .02), (0, -.002, -.02), (0, -.001, -.045), (0, .004, -.055), (0, .016, -.059), (0, away - .044, -.059)], .0065, wood())]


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
    """Carried by a wooden grip on a wire bail; the grip lies along Y."""
    parts = [tube("grip", [(0, -.052, 0), (0, .052, 0)], .0085, wood()),
             tube("bail", [(0, -.062, -.095), (0, -.068, -.04), (0, -.064, -.008), (0, -.052, 0), (0, .052, 0), (0, .064, -.008), (0, .068, -.04), (0, .062, -.095)], .0028, iron())]
    z = -.085
    parts.append(lathe("cap", [(0, z), (.012, z), (.03, z - .02), (.063, z - .035), (.063, z - .042), (0, z - .042)], iron(), 12))
    parts.append(lathe("base", [(0, z - .19), (.063, z - .19), (.063, z - .175), (.05, z - .17), (0, z - .17)], iron(), 12))
    parts.append(lathe("light", [(0, z - .165), (.022, z - .16), (.03, z - .12), (.02, z - .07), (0, z - .055)], paint("prop.light", (1, .5, .16), 1, 0, 7), 12))
    for k in range(6):
        a = math.tau * k / 6
        parts.append(tube("bar", [(.055 * math.cos(a), .055 * math.sin(a), z - .175), (.055 * math.cos(a), .055 * math.sin(a), z - .04)], .0032, iron(), 6))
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


def straw():
    return paint("prop.straw", (.42, .28, .1), .9)


def linen():
    return paint("prop.linen", (.55, .48, .37), .95)


# Long tools lie along +Z from the leading fist to the head; +Y is the side that faces the ground.

def broom():
    twigs, rng = [], np.random.RandomState(3)
    for k in range(26):
        a, r = math.tau * rng.rand(), .024 * rng.rand() ** .5
        x, y = r * math.cos(a), r * math.sin(a)
        end = 1.25 - .05 * rng.rand()
        twigs.append(tube("twig", [(x * .6, y * .6, .86), (x * 1.5, y * 1.2, 1.02), (x * 4.2, y * 1.9, end)], .0042, straw(), 5))
    ties = [tube("tie", [(.02 * math.cos(t), .02 * math.sin(t), z) for t in np.linspace(0, math.tau, 13)], .0045, paint("prop.cord", (.16, .1, .05), .9), 6) for z in (.89, .94)]
    return [tube("shaft", [(0, 0, -.28), (0, 0, .4), (0, 0, .95)], .0125, wood()), *twigs, *ties]


def rake():
    head = 1.36
    parts = [tube("shaft", [(0, 0, -.28), (0, 0, .5), (0, 0, head)], .013, wood()), box("bar", (-.24, -.014, head - .016), (.24, .014, head + .016), wood())]
    parts += [tube("tine", [(-.21 + .06 * k, .0, head), (-.21 + .06 * k, .085, head + .006)], .0055, wood(), 6) for k in range(8)]
    parts += [tube("brace", [(0, 0, head - .28), (s * .13, 0, head)], .007, wood(), 6) for s in (-1, 1)]
    return parts


def axe():
    z = .5
    section = [(-.028, .017), (.03, .016), (.075, .011), (.115, .0015)]
    flare = [.034, .036, .046, .07]
    verts, faces = [], []
    for (y, half), tall in zip(section, flare):
        verts += [(-half, y, z - tall), (half, y, z - tall), (half, y, z + tall * .8), (-half, y, z + tall * .8)]
    for k in range(3):
        faces += [(k * 4 + i, k * 4 + (i + 1) % 4, k * 4 + 4 + (i + 1) % 4, k * 4 + 4 + i) for i in range(4)]
    faces += [(3, 2, 1, 0), (12, 13, 14, 15)]
    return [tube("haft", [(0, .0, -.27), (0, -.006, 0), (0, .0, .3), (0, 0, z + .045)], .0145, wood()), solid("head", verts, faces, iron(), False)]


def block():
    """A chopping block with a log stood on it; its origin is the ground."""
    bark, end = paint("prop.bark", (.1, .062, .036), .95), paint("prop.endgrain", (.4, .26, .13), .85)
    return [lathe("block", [(.25, 0), (.235, .05), (.23, .36), (.225, .38)], bark, 20), lathe("top", [(0, .38), (.225, .38)], end, 20),
            lathe("log", [(.085, .38), (.08, .5), (.082, .69)], bark, 14), lathe("log.top", [(0, .69), (.082, .69)], end, 14)]


def knife():
    return [tube("handle", [(0, 0, -.055), (0, 0, .045)], .0115, wood()), box("guard", (-.006, -.014, .044), (.006, .016, .052), iron()),
            solid("blade", [(-.0012, -.012, .05), (.0012, -.012, .05), (0, .018, .05), (-.0012, -.012, .2), (.0012, -.012, .2), (0, .014, .2), (0, -.004, .245)],
                  [(0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0), (3, 6, 4), (4, 6, 5), (5, 6, 3), (0, 1, 2)], paint("prop.steel", (.5, .5, .52), .3, .95), False)]


def table():
    """A kitchen table with a board and a loaf being cut on it. Its origin is the middle of the loaf's top; it stands on
    legs long enough for any person and is let into the floor by the difference."""
    top, parts = -.115, []
    parts.append(box("board", (-.62, -.36, top - .035), (.5, .3, top), wood()))
    parts += [box("leg", (x - .035, y - .035, top - 1.1), (x + .035, y + .035, top - .035), wood()) for x in (-.55, .43) for y in (-.29, .23)]
    parts.append(box("cutting", (-.24, -.13, top), (.2, .13, top + .018), paint("prop.board", (.34, .2, .09), .8)))
    big = loaf()
    for o in big:
        o.data.transform(Matrix.Translation((.02, 0, top + .062)) @ Matrix.Rotation(math.radians(90), 4, "Y") @ Matrix.Diagonal((1.25, 1.45, 1.45, 1)) @ Matrix.Translation((0, 0, .014)))
    parts += big
    for k in range(3):
        o = lathe("slice", [(0, 0), (.05, 0), (.052, .006), (.05, .012), (0, .012)], paint("prop.crumb", (.78, .6, .36), .95), 16)
        o.data.transform(Matrix.Translation((-.17 - .012 * k, .015 * k - .03, top + .019 + .012 * k)) @ Matrix.Rotation(math.radians(8 * k), 4, "Y"))
        parts.append(o)
    return parts


def swaddle():
    """A sleeping baby wrapped in linen, along +Z from the crook of the elbow, its face to +Y."""
    rings, n, verts, faces = [(-.125, .05), (-.115, .066), (-.06, .08), (.02, .084), (.11, .074), (.19, .055), (.24, .028), (.25, .004)], 20, [], []
    for k, (z, r) in enumerate(rings):
        for i in range(n):
            a = math.tau * i / n
            wrap = 1 + .035 * math.sin(3 * a + z * 26)
            verts.append((r * 1.05 * wrap * math.cos(a), r * .9 * wrap * math.sin(a), z))
    for k in range(len(rings) - 1):
        faces += [(k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i) for i in range(n)]
    skin, lash, lips = paint("prop.baby", (.62, .36, .27), .6), paint("prop.lash", (.12, .06, .04), .8), paint("prop.lips", (.5, .2, .17), .6)
    middle = Vector((0, .018, -.175))
    head = lathe("head", [(0, -.066), (.03, -.06), (.052, -.036), (.06, -.004), (.056, .028), (.04, .052), (.02, .063), (0, .066)], skin, 20)
    head.data.transform(Matrix.Translation(middle))
    # A linen cap over the crown and the back of the head.
    cap = lathe("cap", [(0, -.073), (.034, -.066), (.057, -.041), (.0655, -.008), (.064, .018)], linen(), 20)
    cap.data.transform(Matrix.Translation(middle + Vector((0, -.004, -.001))) @ Matrix.Rotation(math.radians(38), 4, "X"))

    def on(x, z, out=0):  # A point on the face, which looks along +Y.
        return middle + Vector((x, math.sqrt(max(.0605 ** 2 - x * x - (z * .92) ** 2, 0)) + out, z))
    bits = [tube("lid", [on(s * .012, .002), on(s * .021, .0055), on(s * .03, .002)], .0014, lash, 5) for s in (-1, 1)]
    bits += [tube("mouth", [on(-.008, .034), on(0, .0325, .001), on(.008, .034)], .002, lips, 6)]
    nose = lathe("nose", [(0, -.007), (.006, -.003), (.007, .002), (0, .007)], skin, 10)
    nose.data.transform(Matrix.Translation(on(0, .017, .001)))
    cheeks = []
    for s in (-1, 1):
        cheek = lathe("cheek", [(0, -.013), (.01, -.008), (.0135, 0), (.01, .008), (0, .013)], skin, 12)
        cheek.data.transform(Matrix.Translation(on(s * .027, .022, -.008)))
        cheeks.append(cheek)
    return [solid("wrap", verts, faces, linen()), head, cap, nose, *bits, *cheeks]


# The point brought to the mouth, in the prop's grip frame. A round vessel's is anywhere on its ``rim``: centre and radius.
PROPS = {"tankard": (tankard, {"rim": (0, .08, .062), "radius": .038}), "loaf": (loaf, (0, 0, .054)), "bowl": (bowl, None), "spoon": (spoon, (0, .012, .128)),
         "torch": (torch, None), "lantern": (lantern, None), "crate": (crate, None), "broom": (broom, None), "rake": (rake, None), "axe": (axe, None),
         "block": (block, None), "knife": (knife, None), "table": (table, None), "swaddle": (swaddle, None)}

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

    def __init__(self, rig, library, clips, cloth=None, hands=None):
        """``cloth`` is a directory of NeDO results (``nedo_cloth``); without it skirts just hang from the hips."""
        self.clips, self.cloth, self.skirt_jump = clips, cloth, 0
        self.rig, self.library, self.rest, self.cache = rig, library, lm.Rest(rig), {}
        self.mouth = Vector(rig["mouth"]) - self.rest.at["head"]
        self.hands = hand_grips.Hands(rig, self.rest, *hands) if hands else None
        if hands:
            self.hands.prepare()

    def source(self, spec):
        stance = spec.get("stance", 1.0)
        key = (spec["clip"], spec.get("start"), spec.get("end"), spec.get("mirror", False), tuple(stance) if isinstance(stance, list) else stance, spec.get("loop"))
        if key not in self.cache:
            rest, frames = self.library.sample(*key[:3])
            if key[3]:
                frames = lm.mirror(rest, frames)
            poses = lm.transfer(self.rest, rest, frames, key[4])
            poses = lm.steady(poses) if rest.names is lm.CMU else poses
            self.cache[key] = lm.plant(lm.cyclic(poses, key[5])) if key[5] else poses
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
        self.lip = None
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
            if held.get("struck"):
                props.append(self.struck(poses, {**held, **held["struck"]}, props[-1]))
                continue
            special = next((k for k in ("haft", "lay", "cradle") if held.get(k)), None)
            if special:
                props.append(getattr(self, special)(poses, {**held, **(held[special] if isinstance(held[special], dict) else {})}))
                continue
            side, lip = held["hand"], PROPS[held["prop"]][1]
            # A prop sits in the hand the same way for the whole clip, so a game attaches it to the hand joint once.
            middle = poses[len(poses) // 2]
            seat = hand_matrix(middle, side).inverted() @ grip_frame(middle, side)
            if held.get("hang"):  # It swings free of the grip: upright under the fist, its ring square to the fingers.
                fist = grip_frame(middle, side)
                along = (fist.to_quaternion() @ Vector((0, 0, 1))).xy.to_3d().normalized()
                seat = hand_matrix(middle, side).inverted() @ Matrix.Translation(fist.to_translation()) @ basis_upright(along)
            if held["prop"] in hand_grips.BESIDE:  # Not before the knuckles but beside the palm.
                seat = seat @ Matrix.Rotation(math.radians(90 if side == "r" else -90), 4, "Z")
            if held.get("shift"):
                seat = seat @ Matrix.Translation(held["shift"])
            near = nearness(poses, side) if held.get("mouth") else [0] * len(poses)
            if isinstance(lip, dict):
                lip = self.nearest_lip(poses, side, seat, lip, near)
            if held.get("mouth"):
                self.lip = lip
            for i, pose in enumerate(poses):
                if held.get("aim"):  # A knife points where it cuts.
                    way = (hand_matrix(pose, side) @ seat).to_quaternion() @ Vector((0, 0, 1))
                    turn_hand(pose, side, limited(way.rotation_difference(Vector(held["aim"]).normalized()), 80))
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
        props = self.take_hold(poses, spec, props)
        if spec.get("seat"):
            self.clear_lap(poses)
        return poses, props, mouth

    def take_hold(self, poses, spec, props):
        """Fits both hands to what they hold (``hand_grips``). The props stay where the recording put them; what changes is
        their matrix in the hand."""
        if not self.hands:
            return props
        out, loop, busy = [], (poses[0].hips - poses[-1].hips).length < 1e-6, set()
        for held, (prop, joint, seat) in zip(spec.get("props", []), props):
            steady = held.get("lay", {}).get("steady")
            if steady:  # A hand that lies on what it cuts.
                side = held["lay"]["from"]
                busy.add(side)
                self.hands.hold(poses, prop, side, [seat] * len(poses), hold={"at": steady, "palm": (0, 0, -1)})
            elif joint and joint.startswith("hand_"):
                side = joint[-1]
                other = "l" if side == "r" else "r"
                places = self.carried(poses, side, held) if held.get("carry") else [hand_matrix(p, side) @ seat for p in poses]
                hold, second = hand_grips.HOLDS.get(prop), None
                if held.get("between"):  # On both palms, the fingers ahead under it.
                    half = held["width"] / 2 - .06
                    hold, second = ({"at": (half * s, .02, 0), "fingers": (-.25 * s, -1, 0), "thumb": (s, -.25, 0)} for s in ((-1, 1) if side == "r" else (1, -1)))
                spots = hand_grips.even([(m.inverted() @ self.fist(p, other)).z for m, p in zip(places, poses)], loop) if held.get("haft") else None
                seat = self.hands.hold(poses, prop, side, places, hold=hold, anchor=self.lip if held.get("mouth") else None, free=bool(held.get("mouth")) and prop != "tankard")
                busy.add(side)
                if spots is not None or second:
                    # Where the leading hand really brought it: its wrist may have had to give way.
                    places = [hand_matrix(p, side) @ seat for p in poses]
                    self.hands.hold(poses, prop, other, places, spots, second or hold)
                    busy.add(other)
            elif held.get("cradle"):
                joint, seat = self.cradled(poses, prop)
                busy.update(lm.SIDES)
            out.append((prop, joint, seat))
        for side in lm.SIDES:
            if side not in busy:
                self.hands.rest_hand(poses, side)
        return out

    def cradled(self, poses, prop):
        """A baby along the left forearm, its head in the crook of that arm, against the chest. One hand carries it from below,
        the other lies on it; it is rocked twice a clip. The arms are all solved: the actor had nothing to hold."""
        rest, chest = self.rest, self.front()
        shoulder = rest.at["upperarm_l"]
        lying = Vector((-.8, -.5, -.15)).normalized()             # from the crook to the feet
        up = Vector((0, -.3, 1))
        face = (up - lying * up.dot(lying)).normalized()
        turn = Matrix((face.cross(lying), face, lying)).transposed().to_quaternion()
        radius = .085
        middle = Vector((.02, 0, shoulder.z - .13))
        middle.y = chest(middle.x, middle.z) - radius - .012
        places = []
        for i, pose in enumerate(poses):
            at = pose.solve()
            ribs = pose.turns["spine_03"] @ rest.turn["spine_03"].inverted()
            sway = math.sin(math.tau * 2 * i / (len(poses) - 1))
            rock = Quaternion(Vector((0, -1, 0)), math.radians(3.5 * sway))
            places.append(Matrix.LocRotScale(at["spine_03"] + ribs @ (middle + Vector((.008 * sway, 0, .004 * sway)) - rest.at["spine_03"]), self.level(ribs) @ rock @ turn, None))
        # In its own frame: the face looks along +Y, the feet lie along +Z, and +X is the side away from the chest or towards it.
        away = 1 if (turn @ Vector((1, 0, 0))).y < 0 else -1
        below, over = Vector((away * .2, -1, 0)).normalized(), Vector((away * .9, .75, 0)).normalized()
        baby = (middle - lying * .13, middle + lying * .2, radius - .012)
        seat = self.hands.hold(poses, prop, "l", places, hold={"at": below * .07 + Vector((0, 0, .1)), "fingers": (0, 0, 1), "palm": tuple(-below)}, avoid=[baby])
        self.hands.hold(poses, prop, "r", places, hold={"at": over * .075 + Vector((0, 0, .02)), "palm": tuple(-over)})
        return "hand_l", seat

    @staticmethod
    def level(turn):
        """What of a turn is about the vertical: a drink and a baby stay level when their bearer bends."""
        side = turn @ Vector((1, 0, 0))
        return Quaternion((0, 0, 1), math.atan2(side.y, side.x))

    def front(self):
        """How far the clothed chest reaches forward at a place, at rest."""
        meshes = [o for o in self.rig.children if o.type == "MESH" and not o.name.startswith(("under", "sim"))]
        trees = [BVHTree.FromPolygons([v.co for v in o.data.vertices], [tuple(p.vertices) for p in o.data.polygons]) for o in meshes]

        def at(x, z):
            hits = [t.ray_cast(Vector((x, -1, z)), Vector((0, 1, 0)))[0] for t in trees]
            return min(h.y for h in hits if h)
        return at

    def carried(self, poses, side, held):
        """A prop simply held: upright before the body, the hand ``carry`` = (forward, up, outward) from the shoulder, as shares of
        the arm. It goes along with the ribs but dips less than they do; the recording's own arm,
        a fighter's, is left aside."""
        rest, sign = self.rest, 1 if side == "l" else -1
        shoulder, elbow, wrist = (rest.at[f"{j}_{side}"] for j in ("upperarm", "lowerarm", "hand"))
        arm = (elbow - shoulder).length + (wrist - elbow).length
        forward, up, outward = held["carry"]
        place = shoulder + Vector((sign * outward, -forward, up)) * arm
        # The fingers point ahead and a little inwards, as a forearm does.
        inward = math.radians(held.get("inward", 25)) * -sign
        ahead = Vector((math.sin(inward), -math.cos(inward), 0))
        own = Vector(hand_grips.HOLDS[held["prop"]].get("fingers", (0, 1, 0))) * (-1 if held["prop"] in hand_grips.BESIDE and side == "l" else 1)
        own = own if own.z == 0 else Vector((0, 1, 0))
        turn = own.rotation_difference(ahead)
        out = []
        for pose in poses:
            at = pose.solve()
            chest = pose.turns["spine_03"] @ rest.turn["spine_03"].inverted()
            out.append(Matrix.LocRotScale(at["spine_03"] + self.level(chest).slerp(chest, .5) @ (place - rest.at["spine_03"]), self.level(chest) @ turn, None))
        return out

    def clear_lap(self, poses, pad=.02):
        """Lifts hands that rest on the lap out of it: this person's thighs may be thicker than the actor's. ``pad`` is half a
        finger and the cloth."""
        hip, knee, ankle = self.rig["leg_radii"]
        for side in lm.SIDES:
            joints = [j for j in lm.JOINTS if j.endswith(f"_{side}") and (j.startswith("hand") or j[:-2].endswith(("_01", "_02", "_03")))]
            pushes = []
            for pose in poses:
                at, push = pose.solve(), Vector()
                for _ in range(3):
                    deepest, way = 0, Vector()
                    for leg in lm.SIDES:
                        for a, b, ra, rb in ((f"thigh_{leg}", f"calf_{leg}", hip, knee), (f"calf_{leg}", f"foot_{leg}", knee, ankle)):
                            along = at[b] - at[a]
                            for j in joints:
                                t = min(max((at[j] + push - at[a]).dot(along) / along.length_squared, 0), 1)
                                off = at[j] + push - at[a] - along * t
                                depth = ra + (rb - ra) * t + pad - off.length
                                if depth > deepest:
                                    deepest, way = depth, off.normalized()
                    push = push + way * deepest
                pushes.append(push)
            if not any(p.length for p in pushes):
                continue
            n, loop = len(pushes), poses[0].hips == poses[-1].hips
            for _ in range(2):  # Eased in and out, so a hand never jerks off the lap.
                if loop:
                    wide = [sum((pushes[(i + k) % (n - 1)] for k in range(-4, 5)), Vector()) / 9 for i in range(n - 1)]
                    pushes = wide + wide[:1]
                else:
                    pushes = [sum((pushes[min(max(i + k, 0), n - 1)] for k in range(-4, 5)), Vector()) / 9 for i in range(n)]
            for pose, push in zip(poses, pushes):
                pose.reach(f"upperarm_{side}", f"lowerarm_{side}", f"hand_{side}", pose.solve()[f"hand_{side}"] + push)

    def nearest_lip(self, poses, side, seat, vessel, near):
        """The place on a vessel's rim that lies towards the mouth when it gets there."""
        centre, reached = Vector(vessel["rim"]), max(range(len(poses)), key=lambda i: near[i])
        pose = poses[reached]
        head = pose.turns["head"] @ self.rest.turn["head"].inverted()
        mouth = (hand_matrix(pose, side) @ seat).inverted() @ (pose.solve()["head"] + head @ self.mouth)
        return centre + ((mouth - centre).xy.to_3d()).normalized() * vessel["radius"]

    def fist(self, pose, side):
        return grip_frame(pose, side).to_translation()

    def grasp(self, pose, side, centre, along, degrees=120):
        """Closes ``side``'s fist round a shaft: its centre at ``centre``, the index finger's side towards ``along``."""
        for _ in range(2):
            axis = grip_frame(pose, side).to_quaternion() @ Vector((0, 0, 1))
            turn_hand(pose, side, limited(axis.rotation_difference(along), degrees))
            wrist = pose.solve()[f"hand_{side}"]
            pose.reach(f"upperarm_{side}", f"lowerarm_{side}", f"hand_{side}", wrist + centre - self.fist(pose, side))

    def within(self, pose, side, start, along, wanted):
        """How far along a shaft from ``start`` the hand can take hold: ``wanted``, or as near to it as the arm reaches."""
        at = pose.solve()
        shoulder, elbow, wrist = at[f"upperarm_{side}"], at[f"lowerarm_{side}"], at[f"hand_{side}"]
        arm = ((elbow - shoulder).length + (wrist - elbow).length) * .985 + (self.fist(pose, side) - wrist).length * .45
        foot = (shoulder - start).dot(along)
        off = (start + along * foot - shoulder).length
        if off >= arm:
            return foot
        half = math.sqrt(arm * arm - off * off)
        return min(max(wanted, foot - half), foot + half)

    def haft(self, poses, held):
        """A long tool in both fists. The actor held nothing, so his fists are only near a shaft: the line comes from the
        action, and both fists are put on it.

        - ``ground``: the tool reaches ``length`` from the ``lead`` hand, past the other, to the ground (a broom, a rake).
        - otherwise it carries on the forearms' line, raised by ``lift`` degrees, with the other hand ``apart`` behind.

        ``lead`` is the hand the tool hangs from; its place in that hand is the same all clip long."""
        lead = held["lead"]
        other = "l" if lead == "r" else "r"
        firsts, lines, gaps = [], [], []
        for pose in poses:
            a, b = self.fist(pose, lead), self.fist(pose, other)
            if held.get("ground"):
                line = Vector(((b - a).x, (b - a).y, 0))
            else:
                at = pose.solve()
                line = sum(((at[f"hand_{s}"] - at[f"lowerarm_{s}"]).normalized() for s in lm.SIDES), Vector()).normalized()
                line = Quaternion(line.cross(Vector((0, 0, 1))).normalized(), math.radians(held.get("lift", 0))) @ line
            firsts.append(a)
            lines.append(line)
            gaps.append((b - a).length)
        loop = poses[0].hips == poses[-1].hips
        for _ in range(3):  # Two fists close together point anywhere; the tool's own weight does not.
            n = len(lines) - 1 if loop else len(lines)
            wide = [sum((lines[(i + k) % n if loop else min(max(i + k, 0), n - 1)] for k in range(-3, 4)), Vector()) / 7 for i in range(n)]
            lines = wide + wide[:1] if loop else wide
        apart = held.get("apart") or sorted(gaps)[len(gaps) // 2]
        seat = None
        middle = poses[int(held.get("edgeAt", .5) * (len(poses) - 1))]
        # Each fist holds the shaft the way up that suits it over the whole clip; deciding by the frame would flip it.
        up = {}
        for side in lm.SIDES:
            up[side] = 1 if sum((grip_frame(p, side).to_quaternion() @ Vector((0, 0, 1))).dot(line.normalized()) for p, line in zip(poses, lines)) >= 0 else -1
        for pose, a, line in zip(poses, firsts, lines):
            if held.get("ground"):
                level = line.normalized()
                drop = min(max(a.z - .02, 0), held["length"] * .98)
                line = level * math.sqrt(held["length"] ** 2 - drop ** 2) - Vector((0, 0, drop))
            along = line.normalized()
            if not held.get("ground"):  # Both fists give way alike.
                a = (a + self.fist(pose, other)) / 2 + along * apart / 2
            self.grasp(pose, lead, a, along * up[lead])
            hold = self.fist(pose, lead)
            self.grasp(pose, other, hold + along * self.within(pose, other, hold, along, apart if held.get("ground") else -apart), along * up[other])
            if pose is middle:
                edge = Vector((0, 0, -1))
                edge = (edge - along * edge.dot(along)).normalized()
                frame = Matrix((edge.cross(along), edge, along)).transposed().to_4x4()
                seat = hand_matrix(pose, lead).inverted() @ Matrix.Translation(self.fist(pose, lead)) @ frame
        return (held["prop"], f"hand_{lead}", seat)

    def struck(self, poses, held, tool):
        """What a tool hits, standing where its edge comes lowest: ``edge`` is that point on the tool, ``top`` the
        target's own height. It is let into the floor by the difference between people."""
        _, joint, seat = tool
        points = [hand_matrix(p, joint[-1]) @ seat @ Vector(held["edge"]) for p in poses]
        low = min(points, key=lambda v: v.z)
        return (held["prop"], None, Matrix.Translation((low.x, low.y, low.z + held.get("bite", .03) - held["top"])))

    def lay(self, poses, held):
        """Something that stands still, such as a table: ``from`` the middle of a hand's place over the clip, by ``shift``."""
        places = [self.fist(p, held["from"]) for p in poses]
        return (held["prop"], None, Matrix.Translation(sum(places, Vector()) / len(places) + Vector(held["shift"])))

    def cradle(self, poses, held):
        """A bundle along the ``hand``'s forearm, its head in the crook of that elbow; it rocks with the arm."""
        side = held["hand"]
        pose = poses[len(poses) // 2]
        at = pose.solve()
        elbow, wrist = at[f"lowerarm_{side}"], at[f"hand_{side}"]
        along = (wrist - elbow).normalized()
        up = Vector((0, 0, 1))
        up = (up - along * up.dot(along)).normalized()
        inward = Vector((at["spine_03"].x, at["spine_03"].y, 0)) - Vector((elbow.x, elbow.y, 0))
        frame = Matrix((up.cross(along), up, along)).transposed().to_4x4()
        place = elbow.lerp(wrist, .55) + up * held.get("over", .09) + inward.normalized() * held.get("inward", .02)
        arm = Matrix.LocRotScale(elbow, pose.turns[f"lowerarm_{side}"], None)
        return (held["prop"], f"lowerarm_{side}", arm.inverted() @ Matrix.Translation(place) @ frame)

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
        limb_joints.key(self.rig, len(poses))
        self.skirt_jump = 0
        if self.cloth and skirt_motion.spec(self.rig):
            nodes = nedo_cloth.nodes(os.path.join(self.cloth, name + ".cloth.npz"), self.rig, poses)
            closed = (poses[0].hips - poses[-1].hips).length < .002
            if closed:
                nodes = nedo_cloth.close_seam(nodes)
            skirt = next(o for o in bpy.data.objects if o.type == "MESH" and "skirt_down" in o.data.attributes and not o.name.startswith("sim."))
            best = None
            for _ in range(CLEARINGS + 1):
                skirt_motion.bake(self.rig, poses, nodes)
                moved, inside = skirt_motion.clear(self.rig, skirt, bpy.data.objects["sim.body"], nodes)
                if best is None or inside < best[0]:  # A push out of one leg can end in the other: not every one helps.
                    best = inside, nodes
                nodes = moved
                if closed:
                    nodes[-1] = nodes[0]
            self.skirt_jump = skirt_motion.bake(self.rig, poses, best[1])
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
    """Parents a new ``prop`` to ``joint`` at ``seat`` (the prop's matrix in the joint's own frame), or stands it at ``seat``."""
    o = join(prop, PROPS[prop][0]())
    if not joint:  # It stands in the world.
        o.matrix_world = seat
        return o
    bone = rig.data.bones[lm.joint_names(rig)[joint]]
    o.parent, o.parent_type, o.parent_bone = rig, "BONE", bone.name
    # Blender hangs a bone's child from its tail.
    o.matrix_parent_inverse = Matrix()
    o.matrix_basis = Matrix.Translation((0, -bone.length, 0)) @ seat
    return o
