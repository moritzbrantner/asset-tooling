"""Toy animals for My Farm (docs/toy-farm.md): a cow, a calf, a hen, a chick, a dog and a cat as round, bright toys that go with the
toy people, on the skeletons of the animal animation kit and with its clips.

The declared Python inputs are that kit's own modules: ``rig`` (animal_rig.py: the skeleton profiles, the leg constraints, the bake),
``clips`` (animal_clips.py), ``behaviours`` (animal_behaviours.py) and ``birds`` (animal_birds.py: how a wing folds); ``gaits`` is
animal-gaits.json. So a toy walks by the same footfall tables as the kit's cow, planned for its own short legs, and its feet stay
where they are planted. The build measures that on the finished file (src/animal-animations.ts).

A toy is a table (``TOYS``): the places of its joints, its ``looks`` (one skinned mesh each on the one skeleton, such as a pied and a
brown cow) and its temperament for the clips. The mesh is made here, original work: smooth tubes of rings along the bones, with three
rings round each knee, whose ends lie inside the trunk as a jointed doll's do. The colour is in the vertices, one flat colour per face;
the rings give way so that a patch in the coat has a round edge. There is no texture and no material but the kit's one.

Everything here faces +X with its left at +Y and stands on z = 0, in metres; the file faces +Z.
"""
import json
import math
from types import SimpleNamespace

import bpy
import numpy as np
from mathutils import Vector

R = C = BIRDS = None
MATERIAL = "toy-farm"
HOOFED, PAWED = "hoofed-quadruped", "pawed-quadruped"

CREAM, WHITE, INK, PINK, PINK_DARK = 0xF7EFDF, 0xFFFDF6, 0x2B2527, 0xF2A9A0, 0xC96F6B
HORN, HOOF = 0xE9D9AF, 0x4A3B35


def linear(value):
    c = np.array([((value >> s) & 255) / 255 for s in (16, 8, 0)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def smooth(a, b, x):
    t = min(max((x - a) / (b - a), 0.0), 1.0)
    return t * t * (3 - 2 * t)


class Skin:
    """The mesh of one look while it is laid: points with their weights, faces with a colour each."""

    def __init__(self):
        self.points, self.weights, self.faces, self.colours = [], [], [], []
        self.grown = None  # (centre, factor): what is laid is that much larger about the centre

    def loft(self, rings, colour, weights, caps=(True, True), patch=None, mirror=False, fine=1):
        """A closed tube through ``rings`` (lists of as many points each; a list of one point is a tip). ``weights`` is a joint's name,
        a dict or a function of the point. ``patch`` is (function of the point, colour): where it is above 0 the other colour lies,
        and the nearest ring points move onto its edge. ``fine`` lays that many rings for one, on a smooth way through them."""
        rings = finer(rings, fine)
        for hand in ((1, -1) if mirror else (1,)):
            base, index = len(self.points), []
            for ring in rings:
                index.append(list(range(len(self.points), len(self.points) + len(ring))))
                for p in ring:
                    p = Vector(p)
                    if self.grown:
                        p = self.grown[0] + (p - self.grown[0]) * self.grown[1]
                    held = weights(p) if callable(weights) else {weights: 1.0} if isinstance(weights, str) else weights
                    self.points.append(Vector((p.x, p.y * hand, p.z)))
                    self.weights.append({(R.mirrored(joint) if hand < 0 else joint): w for joint, w in held.items()})
            faces = []
            for a, b in zip(index, index[1:]):
                n = max(len(a), len(b))
                for i in range(n):
                    corners = list(dict.fromkeys((a[i % len(a)], a[(i + 1) % len(a)], b[(i + 1) % len(b)], b[i % len(b)])))
                    faces.append(corners)
            for cap, row in zip(caps, (index[0][::-1], index[-1])):
                if cap and len(row) > 2:
                    middle = len(self.points)
                    self.points.append(sum((self.points[i] for i in row), Vector()) / len(row))
                    joint = {}
                    for i in row:
                        for name, w in self.weights[i].items():
                            joint[name] = joint.get(name, 0.0) + w / len(row)
                    self.weights.append(joint)
                    faces += [[row[i], row[(i + 1) % len(row)], middle] for i in range(len(row))]
            # Outward, whichever way round the rings came.
            volume = sum(self.points[f[0]].cross(self.points[f[k]]).dot(self.points[f[k + 1]]) for f in faces for k in range(1, len(f) - 1))
            if volume < 0:
                faces = [f[::-1] for f in faces]
            field = None
            if patch:
                field = {i: patch[0](self.points[i]) for f in faces for i in f}
                self.snap(faces, field, patch[0])
            for f in faces:
                inside = patch and sum(field[i] for i in f) > 0
                self.faces.append(f)
                self.colours.append(patch[1] if inside else colour)

    def snap(self, faces, field, patch):
        """Moves the point nearer to a patch's edge onto it along the mesh, so that the edge runs through points."""
        moves = {}
        for f in faces:
            for a, b in zip(f, f[1:] + f[:1]):
                fa, fb = field[a], field[b]
                if fa * fb < 0:
                    t = fa / (fa - fb)
                    near, share = (a, t) if t <= 0.5 else (b, 1 - t)
                    far = b if near == a else a
                    if near not in moves or share < moves[near][0]:
                        moves[near] = (share, self.points[near].lerp(self.points[far], share))
        for i, (_, place) in moves.items():
            self.points[i], field[i] = place, 0.0

    def ball(self, centre, radii, colour, weights, sides=8, rows=5, mirror=False, patch=None, tilt=0.0):
        """An egg about ``centre`` with half sizes (ahead, aside, up), pitched ``tilt`` degrees nose-down."""
        centre, turned = Vector(centre), R.turn(R.Y, tilt)
        rings = []
        for k in range(rows + 1):
            t = math.pi * k / rows
            ring = [centre + turned @ Vector((-math.cos(t) * radii[0], math.sin(t) * math.cos(a) * radii[1], math.sin(t) * math.sin(a) * radii[2]))
                    for a in (2 * math.pi * (i + 0.5) / sides for i in range(sides))]
            rings.append([ring[0]] if k in (0, rows) else ring)
        self.loft(rings, colour, weights, (False, False), patch, mirror)

    def object(self, name, collection, mat):
        # The sky is above: undersides a little darker, as the kit's occlusion would have them.
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([tuple(p) for p in self.points], [], self.faces)
        mesh.polygons.foreach_set("use_smooth", [True] * len(self.faces))
        mesh.update()
        layer = mesh.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
        colours = []
        for polygon, colour in zip(mesh.polygons, self.colours):
            for v in polygon.vertices:
                up = mesh.vertices[v].normal.z
                colours.append((*(linear(colour) * (0.8 + 0.2 * smooth(-0.9, 0.5, up))), 1.0))
        layer.data.foreach_set("color", np.array(colours).ravel())
        mesh.materials.append(mat)
        obj = bpy.data.objects.new(name, mesh)
        collection.objects.link(obj)
        names = list(dict.fromkeys(joint for held in self.weights for joint in held))
        groups = {joint: obj.vertex_groups.new(name=joint) for joint in names}
        for i, held in enumerate(self.weights):
            top = sorted(((w, j) for j, w in held.items() if w > 0.02), reverse=True)[:4]
            total = sum(w for w, _ in top)
            for w, j in top:
                groups[j].add([i], w / total, "REPLACE")
        return obj


# ---------------------------------------------------------------- laying tubes

def finer(rings, count):
    """``count`` rings for every one, on a Catmull-Rom curve through each row of points."""
    if count == 1:
        return rings
    out = []
    for i in range(len(rings) - 1):
        a, b, c, d = rings[max(i - 1, 0)], rings[i], rings[i + 1], rings[min(i + 2, len(rings) - 1)]
        for k in range(count):
            t = k / count
            out.append([0.5 * (2 * q + (r - p) * t + (2 * p - 5 * q + 4 * r - s) * t * t + (3 * q - p - 3 * r + s) * t ** 3) for p, q, r, s in zip(a, b, c, d)])
    return [*out, rings[-1]]


def ring(centre, along, wide, deep, sides, up=Vector((0, 0, 1)), start=0.5):
    """Points round ``centre`` across ``along``: ``wide`` to the sides, ``deep`` up and down (or a pair: up, down)."""
    along = Vector(along).normalized()
    out = up.cross(along)
    out = out.normalized() if out.length > 1e-4 else Vector((0, 1, 0))
    top = along.cross(out).normalized()
    rise, fall = deep if isinstance(deep, tuple) else (deep, deep)
    points = []
    for i in range(sides):
        a = 2 * math.pi * (i + start) / sides
        s = math.sin(a)
        points.append(Vector(centre) + out * wide * math.cos(a) + top * (rise if s > 0 else fall) * s)
    return points


def tube(points, radii, sides, up=Vector((0, 0, 1))):
    """Rings along ``points``; a radius of 0 closes to a tip, a pair is (aside, up and down)."""
    points = [Vector(p) for p in points]
    rings = []
    for i, (p, r) in enumerate(zip(points, radii)):
        along = points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]
        wide, deep = r if isinstance(r, tuple) else (r, r)
        rings.append(ring(p, along, wide, deep, sides, up) if wide else [p])
    return rings


def chain(places, joints, blend=0.35):
    """Weights along a row of joints: each hands over to the next round the point where they meet."""
    path = [places[joints[0]][0], *(places[j][0] for j in joints[1:]), places[joints[-1]][1]]
    lengths = [(b - a).length for a, b in zip(path, path[1:])]
    starts = [sum(lengths[:i]) for i in range(len(lengths))]

    def held(p):
        best = min(range(len(lengths)), key=lambda i: (p - nearest(path[i], path[i + 1], p)[0]).length)
        at = starts[best] + nearest(path[best], path[best + 1], p)[1] * lengths[best]
        rises = [1.0] + [smooth(starts[i] - blend * min(lengths[i - 1], lengths[i]), starts[i] + blend * min(lengths[i - 1], lengths[i]), at) for i in range(1, len(lengths))] + [0.0]
        return {joint: rises[i] - rises[i + 1] for i, joint in enumerate(joints) if rises[i] - rises[i + 1] > 0.01}
    return held


def nearest(a, b, p):
    t = min(max((p - a).dot(b - a) / max((b - a).length_squared, 1e-9), 0.0), 1.0)
    return a.lerp(b, t), t


def blobs(*spots):
    """A field above 0 inside any of the eggs (centre, half sizes)."""
    return lambda p: max(1 - math.sqrt(sum(((p[i] - c[i]) / r[i]) ** 2 for i in range(3))) for c, r in spots)


def leg(s, places, name, radii, coat, foot, foot_radius, foot_long, sides=8, sock=None):
    """A leg from inside the trunk to the ground, with three rings round its middle joint and a hoof or a paw. ``radii``: at the
    shoulder or hip, the upper joint, the middle joint and above the foot."""
    hip, upper, middle, ankle = (places[part + name][0] for part in ("Shoulder", "Leg", "Shin", "Paw"))
    toe = places["Paw" + name][1]
    first, second = (middle - upper).normalized(), (ankle - middle).normalized()
    near = 0.45 * min((middle - upper).length, (ankle - middle).length)
    points = [hip, upper, middle - first * near, middle, middle + second * near, ankle + (middle - ankle).normalized() * 0.3 * foot_radius]
    r = [radii[0], radii[1], radii[1] + (radii[2] - radii[1]) * 0.7, radii[2], radii[2] + (radii[3] - radii[2]) * 0.6, radii[3]]
    front = "Chest" if name[0] == "F" else "Body"

    def held(p):
        if (p - upper).length < 1.25 * max(radii[1], 0.01) and (p - hip).length > (p - upper).length:
            return {f"Shoulder{name}": 0.45, f"Leg{name}": 0.55}
        if (p - hip).length < (p - upper).length:
            return {front: 0.35, f"Shoulder{name}": 0.65}
        along = (p - middle).dot((first + second).normalized())
        t = smooth(-near * 0.9, near * 0.9, along)
        return {f"Leg{name}": 1 - t, f"Shin{name}": t}
    ahead = Vector((1, 0, 0))
    s.loft([ring(p, (points[min(i + 1, 5)] - points[max(i - 1, 0)]), r[i], r[i], sides, ahead) for i, p in enumerate(points)], coat, held, (False, False),
           None if sock is None else (lambda p: sock[0] - p.z, sock[1]), mirror=True)
    # The foot is one piece on the ground, wider than the leg.
    x0, x1 = toe.x - foot_long, toe.x
    y = toe.y
    middle_x = (x0 + x1) / 2
    half = (x1 - x0) / 2
    egg = lambda z, k: [Vector((middle_x + math.cos(a) * half * k, y + math.sin(a) * foot_radius * k, z)) for a in (2 * math.pi * (i + 0.5) / sides for i in range(sides))]
    top = ankle.z + 0.25 * foot_radius
    s.loft([egg(0.0, 0.9), egg(0.3 * top, 1.0), egg(0.75 * top, 0.9), egg(top, 0.55)], foot, f"Paw{name}", (True, True), mirror=True)


def eyes(s, at, size, facing=(0.62, 0.78, 0.12), lid=None):
    """A white eye with a dark pupil that looks ahead and aside, and a glint."""
    centre, out = Vector(at), Vector(facing).normalized()
    side = Vector((0, 0, 1)).cross(out).normalized()
    up = out.cross(side)

    def disc(middle, rise, wide, high, colour, weights="Head"):
        rim = [middle + side * wide * math.cos(a) + up * high * math.sin(a) for a in (2 * math.pi * i / 8 for i in range(8))]
        s.loft([rim, [middle + out * rise]], colour, weights, (False, False), mirror=True)
    disc(centre, 0.42 * size, size, 1.18 * size, WHITE)
    ahead = Vector((0.18, -0.05, 0)) * size
    disc(centre + out * 0.2 * size + ahead, 0.36 * size, 0.62 * size, 0.78 * size, INK)
    disc(centre + out * 0.46 * size + ahead + up * 0.26 * size - side * 0.1 * size, 0.12 * size, 0.2 * size, 0.2 * size, WHITE)
    if lid:
        rim = [centre + side * 1.2 * size * math.cos(a) + up * (0.7 + 0.6 * math.sin(a)) * size - out * 0.1 * size for a in (math.pi * i / 4 for i in range(5))]
        s.loft([rim, [centre + up * 0.95 * size + out * 0.45 * size]], lid, "Head", (False, False), mirror=True)


# ---------------------------------------------------------------- the cow and the calf

def cattle(s, places, look, calf):
    coat, spot, muzzle = look["coat"], look.get("spot"), look.get("muzzle", PINK)
    neck = chain(places, ("Body", "Spine", "Chest", "Neck", "Neck2", "Neck3"))
    v = lambda *p: Vector(p)
    k = 0.72 if calf else 1.0
    if calf:
        rings = [(-0.47, 0.70, 0.08, 0.08, 0.075), (-0.44, 0.70, 0.17, 0.17, 0.16), (-0.33, 0.70, 0.225, 0.225, 0.21), (-0.12, 0.69, 0.235, 0.235, 0.225), (0.08, 0.69, 0.235, 0.24, 0.22),
                 (0.23, 0.72, 0.21, 0.23, 0.195), (0.33, 0.78, 0.17, 0.19, 0.155), (0.41, 0.88, 0.14, 0.14, 0.125), (0.48, 0.98, 0.12, 0.12, 0.115)]
        tilt = [0, 0, 0, 0, 0, -18, -42, -52, -46]
    else:
        rings = [(-0.76, 0.90, 0.12, 0.13, 0.12), (-0.72, 0.89, 0.25, 0.27, 0.25), (-0.58, 0.88, 0.335, 0.35, 0.335), (-0.34, 0.86, 0.36, 0.385, 0.375), (-0.08, 0.86, 0.355, 0.39, 0.38), (0.15, 0.87, 0.35, 0.385, 0.355),
                 (0.33, 0.90, 0.32, 0.36, 0.30), (0.46, 0.97, 0.255, 0.29, 0.225), (0.56, 1.06, 0.20, 0.21, 0.175), (0.66, 1.15, 0.17, 0.17, 0.16)]
        tilt = [0, 0, 0, 0, 0, 0, -16, -36, -44, -40]
    patch = None
    if spot is not None:
        patch = (blobs(*look["patches"]), spot)
    s.loft([ring(v(x, 0, z), R.turn(R.Y, t) @ v(1, 0, 0), wide, (up, down), 16) for (x, z, up, down, wide), t in zip(rings, tilt)], coat, neck, (True, True), patch, fine=2)
    # The head: a big round skull with a broad pink muzzle.
    hx, hz = places["Head"][0].x, places["Head"][0].z
    head = v(hx + 0.10 * k, 0, hz + 0.03 * k)
    face = look.get("face", coat)
    blaze = look.get("blaze")
    s.grown = (head - v(0.3 * k * 0.25, 0, 0.12 * k), 1.24 if calf else 1.2)
    if calf:
        s.ball(head, (0.20, 0.175, 0.18), face, "Head", 10, 7, patch=(lambda p: 0.045 - abs(p.y) if p.x > head.x - 0.02 else -1, blaze) if blaze else None)
        snout, half = head + v(0.165, 0, -0.065), (0.105, 0.125, 0.09)
    else:
        s.ball(head, (0.25, 0.215, 0.225), face, "Head", 10, 7, patch=(lambda p: 0.06 - abs(p.y) if p.x > head.x - 0.05 else -1, blaze) if blaze else None)
        snout, half = head + v(0.225, 0, -0.095), (0.135, 0.17, 0.115)
    s.ball(snout, half, muzzle, "Head", 10, 6)
    s.ball(snout + v(-0.01, 0, -0.62 * half[2]), (0.8 * half[0], 0.78 * half[1], 0.45 * half[2]), look.get("chin", muzzle), "Jaw", 8, 4)
    s.ball(snout + v(0.80 * half[0], 0.46 * half[1], 0.32 * half[2]), (0.02 * k, 0.026 * k, 0.03 * k), PINK_DARK, "Head", 6, 4, mirror=True)
    size = 0.052 if calf else 0.056
    eyes(s, head + (v(0.115, 0.122, 0.055) if calf else v(0.135, 0.148, 0.07)), size, (0.72, 0.68, 0.14))
    # Ears out to the sides, a little drooping, and a tuft between the horns.
    root = places["EarL"][0]
    long = 0.20 if calf else 0.24
    s.loft([[root + v(0.0, -0.03, 0)], ring(root + v(0, 0.06, 0.005), (0, 1, 0.05), 0.045, 0.025, 6, v(1, 0, 0)), ring(root + v(-0.01, 0.55 * long, 0.0), (0, 1, -0.2), 0.028, 0.062, 6), [root + v(-0.02, long, -0.055)]],
           spot if look.get("ears") == "spot" else coat, "EarL", (False, False), mirror=True)
    s.ball(head + v(-0.03, 0, 0.19 if calf else 0.235), (0.07 * k, 0.08 * k, 0.05 * k), look.get("tuft", face), "Head", 7, 4)
    if not calf:
        base = head + v(-0.06, 0.115, 0.17)
        s.loft(tube([base, base + v(-0.01, 0.075, 0.05), base + v(0.02, 0.115, 0.135), base + v(0.045, 0.105, 0.20)], [0.04, 0.036, 0.024, 0], 6, v(1, 0, 0)), HORN, "Head", (False, False), mirror=True)
        s.grown = None
        s.ball((-0.30, 0, 0.535), (0.17, 0.15, 0.10), PINK, "Body", 8, 5)
        for x in (-0.36, -0.23):
            s.loft(tube([(x, 0.07, 0.47), (x, 0.075, 0.43), (x, 0.075, 0.415)], [0.027, 0.022, 0], 5, v(1, 0, 0)), PINK_DARK, "Body", (False, False), mirror=True)
    s.grown = None
    # Short thick legs with dark hooves.
    fat = 0.76 if calf else 1.0
    legs = look.get("legs", coat)
    leg(s, places, "FL", (0.15 * fat, 0.125 * fat, 0.09 * fat, 0.085 * fat), legs, HOOF, 0.095 * fat, 0.185 * fat)
    leg(s, places, "HL", (0.18 * fat, 0.14 * fat, 0.095 * fat, 0.085 * fat), legs, HOOF, 0.095 * fat, 0.185 * fat)
    tail = [places["Tail"][0], places["Tail2"][0], places["Tail3"][0], places["Tail3"][1]]
    hangs = chain(places, ("Tail", "Tail2", "Tail3"))
    s.loft(tube([tail[0] + v(0.08 * k, 0, -0.02), *tail], [0.045 * k, 0.034 * k, 0.026 * k, 0.022 * k, 0.02 * k], 6, v(1, 0, 0)), coat, hangs, (False, True))
    s.ball(tail[3] + v(0, 0, -0.03 * k), (0.045 * k, 0.045 * k, 0.09 * k), look.get("tuft", spot or coat), "Tail3", 7, 5)


COW = {
    "Body": ((-0.50, 0, 0.88), (-0.16, 0, 0.88)), "Spine": ((-0.16, 0, 0.88), (0.10, 0, 0.88)), "Chest": ((0.10, 0, 0.88), (0.38, 0, 0.92)),
    "Neck": ((0.38, 0, 0.92), (0.50, 0, 1.01)), "Neck2": ((0.50, 0, 1.01), (0.60, 0, 1.09)), "Neck3": ((0.60, 0, 1.09), (0.69, 0, 1.17)), "Head": ((0.69, 0, 1.17), (1.12, 0, 1.09)),
    "Jaw": ((0.86, 0, 1.06), (1.10, 0, 1.03)), "EarL": ((0.72, 0.18, 1.29), (0.70, 0.42, 1.26)),
    "Tail": ((-0.74, 0, 1.02), (-0.82, 0, 0.84)), "Tail2": ((-0.82, 0, 0.84), (-0.83, 0, 0.64)), "Tail3": ((-0.83, 0, 0.64), (-0.83, 0, 0.44)),
    "ShoulderFL": ((0.26, 0.19, 0.86), (0.28, 0.21, 0.63)), "LegFL": ((0.28, 0.21, 0.63), (0.315, 0.215, 0.35)), "ShinFL": ((0.315, 0.215, 0.35), (0.28, 0.215, 0.10)), "PawFL": ((0.28, 0.215, 0.10), (0.375, 0.215, 0.0)),
    "ShoulderHL": ((-0.50, 0.18, 0.80), (-0.43, 0.21, 0.58)), "LegHL": ((-0.43, 0.21, 0.58), (-0.57, 0.215, 0.34)), "ShinHL": ((-0.57, 0.215, 0.34), (-0.53, 0.215, 0.10)), "PawHL": ((-0.53, 0.215, 0.10), (-0.435, 0.215, 0.0)),
}
CALF = {
    "Body": ((-0.29, 0, 0.70), (-0.08, 0, 0.70)), "Spine": ((-0.08, 0, 0.70), (0.08, 0, 0.70)), "Chest": ((0.08, 0, 0.70), (0.27, 0, 0.74)),
    "Neck": ((0.27, 0, 0.74), (0.35, 0, 0.83)), "Neck2": ((0.35, 0, 0.83), (0.42, 0, 0.91)), "Neck3": ((0.42, 0, 0.91), (0.49, 0, 0.99)), "Head": ((0.49, 0, 0.99), (0.83, 0, 0.93)),
    "Jaw": ((0.64, 0, 0.90), (0.82, 0, 0.88)), "EarL": ((0.53, 0.145, 1.09), (0.51, 0.34, 1.06)),
    "Tail": ((-0.45, 0, 0.79), (-0.51, 0, 0.66)), "Tail2": ((-0.51, 0, 0.66), (-0.52, 0, 0.53)), "Tail3": ((-0.52, 0, 0.53), (-0.52, 0, 0.42)),
    "ShoulderFL": ((0.17, 0.12, 0.70), (0.185, 0.135, 0.52)), "LegFL": ((0.185, 0.135, 0.52), (0.215, 0.14, 0.29)), "ShinFL": ((0.215, 0.14, 0.29), (0.185, 0.14, 0.08)), "PawFL": ((0.185, 0.14, 0.08), (0.255, 0.14, 0.0)),
    "ShoulderHL": ((-0.31, 0.115, 0.655), (-0.26, 0.135, 0.485)), "LegHL": ((-0.26, 0.135, 0.485), (-0.365, 0.14, 0.285)), "ShinHL": ((-0.365, 0.14, 0.285), (-0.335, 0.14, 0.08)), "PawHL": ((-0.335, 0.14, 0.08), (-0.265, 0.14, 0.0)),
}
COW_PATCHES = (((-0.52, 0.30, 1.05), (0.24, 0.26, 0.27)), ((-0.02, -0.28, 1.05), (0.25, 0.28, 0.30)), ((0.16, 0.36, 0.82), (0.17, 0.2, 0.19)), ((-0.60, -0.32, 0.78), (0.15, 0.2, 0.18)), ((-0.18, 0.12, 1.30), (0.17, 0.2, 0.15)))
CALF_PATCHES = (((-0.34, 0.20, 0.82), (0.17, 0.18, 0.18)), ((0.02, -0.2, 0.82), (0.16, 0.18, 0.2)), ((0.12, 0.23, 0.66), (0.11, 0.13, 0.12)))


# ---------------------------------------------------------------- the dog and the cat

def pet(s, places, look, cat):
    coat, belly = look["coat"], look["belly"]
    v = lambda *p: Vector(p)
    body = chain(places, ("Body", "Spine", "Chest", "Neck", "Neck2", "Neck3"))
    if cat:
        rings = [(-0.245, 0.245, 0.03, 0.03, 0.03), (-0.225, 0.243, 0.07, 0.07, 0.065), (-0.165, 0.238, 0.09, 0.09, 0.085), (-0.07, 0.232, 0.088, 0.09, 0.088), (0.02, 0.235, 0.085, 0.09, 0.083),
                 (0.085, 0.255, 0.078, 0.085, 0.074), (0.125, 0.295, 0.066, 0.07, 0.062), (0.155, 0.335, 0.056, 0.058, 0.055)]
        tilt = [0, 0, 0, 0, -4, -28, -48, -50]
    else:
        rings = [(-0.315, 0.345, 0.04, 0.04, 0.04), (-0.295, 0.343, 0.09, 0.095, 0.085), (-0.22, 0.338, 0.115, 0.12, 0.11), (-0.10, 0.333, 0.113, 0.12, 0.113), (0.02, 0.338, 0.118, 0.128, 0.115),
                 (0.11, 0.365, 0.11, 0.125, 0.105), (0.17, 0.42, 0.09, 0.098, 0.086), (0.215, 0.48, 0.078, 0.08, 0.077)]
        tilt = [0, 0, 0, 0, -4, -28, -48, -50]
    lay = [ring(v(x, 0, z), R.turn(R.Y, t) @ v(1, 0, 0), wide, (up, down), 14) for (x, z, up, down, wide), t in zip(rings, tilt)]
    front = places["Chest"][0].x
    if cat:
        stripes = look.get("stripe")
        # Bands over the back, or the white bib where there are none.
        if stripes is not None:
            s.loft(lay, coat, body, (True, True), (lambda p: math.cos(2 * math.pi * p.x / 0.095) * 0.05 - 0.008 if p.z > 0.235 and p.x < 0.12 else -0.02, stripes), fine=4)
        else:
            s.loft(lay, coat, body, (True, True), (lambda p: (0.05 + 0.5 * (p.x - front)) - (p.z - 0.20) if p.x > front - 0.06 else 0.165 - p.z, belly), fine=2)
    else:
        s.loft(lay, coat, body, (True, True), (lambda p: (0.09 + 0.75 * (p.x - front)) - (p.z - 0.27) if p.x > front - 0.1 else 0.245 - p.z, belly) if look.get("saddle") is None else (lambda p: (p.z - 0.375) if p.x < 0.12 else -0.02, look["saddle"]), fine=2)
    hx, hz = places["Head"][0].x, places["Head"][0].z
    if cat:
        head = v(hx + 0.045, 0, hz + 0.02)
        s.grown = (head - v(0.03, 0, 0.05), 1.18)
        s.ball(head, (0.092, 0.1, 0.086), coat, "Head", 10, 7, patch=(lambda p: head.z - 0.022 - p.z + 0.35 * (p.x - head.x - 0.03), belly))
        snout = head + v(0.076, 0, -0.026)
        s.ball(snout, (0.032, 0.046, 0.027), belly, "Head", 8, 5)
        s.ball(snout + v(0.0, 0, -0.019), (0.026, 0.03, 0.014), belly, "Jaw", 7, 4)
        s.ball(snout + v(0.029, 0, 0.012), (0.009, 0.013, 0.009), PINK_DARK, "Head", 6, 4)
        eyes(s, head + v(0.066, 0.049, 0.018), 0.024, (0.86, 0.5, 0.12))
        root = places["EarL"][0]
        s.loft([ring(root + v(0, 0, -0.012), (0, 0.15, 1), 0.036, 0.02, 6, v(1, 0, 0)), ring(root + v(-0.002, 0.007, 0.034), (0, 0.15, 1), 0.02, 0.012, 6, v(1, 0, 0)), [root + v(-0.004, 0.012, 0.068)]], coat, "EarL", (False, False), mirror=True)
    else:
        head = v(hx + 0.055, 0, hz + 0.025)
        s.grown = (head - v(0.04, 0, 0.06), 1.16)
        s.ball(head, (0.125, 0.12, 0.112), coat, "Head", 10, 7, patch=(lambda p: 0.024 - abs(p.y) if p.x > head.x else -0.05, belly))
        snout = head + v(0.115, 0, -0.04)
        s.ball(snout, (0.075, 0.064, 0.048), belly, "Head", 8, 6)
        s.ball(snout + v(-0.006, 0, -0.036), (0.058, 0.044, 0.022), belly, "Jaw", 7, 4)
        s.ball(snout + v(0.06, 0, 0.026), (0.02, 0.026, 0.019), INK, "Head", 6, 4)
        eyes(s, head + v(0.084, 0.058, 0.03), 0.033, (0.8, 0.58, 0.16))
        # Ears that hang.
        root, ear = places["EarL"][0], look.get("ear", look.get("saddle", coat))
        s.loft([ring(root + v(0, -0.012, 0.004), (0, 1, 0.1), 0.03, 0.018, 6, v(1, 0, 0)), ring(root + v(0.004, 0.028, -0.004), (0, 0.6, -1), 0.04, 0.016, 6, v(1, 0, 0)), ring(root + v(0.01, 0.045, -0.06), (0, 0.1, -1), 0.04, 0.014, 6, v(1, 0, 0)), [root + v(0.014, 0.043, -0.112)]],
               ear, "EarL", (True, False), mirror=True)
    s.grown = None
    collar = look.get("collar")
    if collar is not None:
        a, b = places["Neck2"][0], places["Neck3"][0]
        along, wide = (b - a).normalized(), 0.068 if cat else 0.095
        middle = a.lerp(b, 0.3)
        s.loft([ring(middle + along * d, along, wide * w, wide * w * 1.02, 12) for d, w in ((-0.012, 0.86), (-0.011, 1.0), (0.011, 0.98), (0.012, 0.84))], collar, {"Neck2": 0.7, "Neck3": 0.3}, (False, False))
        s.ball(middle + along * 0.0 + along.cross(v(0, 1, 0)).normalized() * -wide * 1.1 * (1 if along.cross(v(0, 1, 0)).z > 0 else -1), (0.014, 0.014, 0.014), 0xF2C14A, "Neck2", 6, 4)
    # Little round legs with pale paws.
    legs, paws = look.get("legs", coat), look.get("paws", belly)
    if cat:
        leg(s, places, "FL", (0.045, 0.036, 0.027, 0.026), legs, paws, 0.031, 0.07, 7, (0.055, paws))
        leg(s, places, "HL", (0.062, 0.05, 0.028, 0.026), legs, paws, 0.032, 0.078, 7, (0.05, paws))
        up, thick = v(1, 0, 0), (0.024, 0.024, 0.024, 0.022, 0)
    else:
        leg(s, places, "FL", (0.062, 0.052, 0.038, 0.036), legs, paws, 0.044, 0.095, 7, (0.08, paws))
        leg(s, places, "HL", (0.085, 0.07, 0.038, 0.036), legs, paws, 0.045, 0.105, 7, (0.075, paws))
        up, thick = v(1, 0, 0), (0.03, 0.034, 0.036, 0.03, 0)
    tail = [places["Tail"][0], places["Tail2"][0], places["Tail3"][0], places["Tail3"][1]]
    tip = tail[2].lerp(tail[3], 0.45)
    hangs = chain(places, ("Tail", "Tail2", "Tail3"))
    tip_field = lambda p: 0.0 if (p - tail[3]).length > 1.5 * (tail[3] - tail[2]).length else (p - tail[2]).dot((tail[3] - tail[2]).normalized()) - 0.45 * (tail[3] - tail[2]).length
    s.loft(tube([tail[0] + (tail[0] - tail[1]) * 0.35, tail[0], tail[1], tail[2], tip, tail[3] + (tail[3] - tail[2]) * 0.2], [thick[0] * 0.8, thick[0], thick[1], thick[2], thick[3], 0], 7, up), coat, hangs, (False, False), (tip_field, belly))


DOG = {
    "Body": ((-0.20, 0, 0.335), (-0.05, 0, 0.335)), "Spine": ((-0.05, 0, 0.335), (0.06, 0, 0.34)), "Chest": ((0.06, 0, 0.34), (0.13, 0, 0.37)),
    "Neck": ((0.13, 0, 0.37), (0.17, 0, 0.425)), "Neck2": ((0.17, 0, 0.425), (0.205, 0, 0.47)), "Neck3": ((0.205, 0, 0.47), (0.235, 0, 0.515)), "Head": ((0.235, 0, 0.515), (0.46, 0, 0.49)),
    "Jaw": ((0.34, 0, 0.475), (0.45, 0, 0.462)), "EarL": ((0.27, 0.098, 0.61), (0.275, 0.14, 0.51)),
    "Tail": ((-0.30, 0, 0.385), (-0.355, 0, 0.445)), "Tail2": ((-0.355, 0, 0.445), (-0.375, 0, 0.52)), "Tail3": ((-0.375, 0, 0.52), (-0.355, 0, 0.595)),
    "ShoulderFL": ((0.085, 0.062, 0.335), (0.10, 0.075, 0.255)), "LegFL": ((0.10, 0.075, 0.255), (0.072, 0.078, 0.15)), "ShinFL": ((0.072, 0.078, 0.15), (0.09, 0.078, 0.042)), "PawFL": ((0.09, 0.078, 0.042), (0.15, 0.078, 0.0)),
    "ShoulderHL": ((-0.205, 0.06, 0.315), (-0.155, 0.078, 0.225)), "LegHL": ((-0.155, 0.078, 0.225), (-0.275, 0.08, 0.125)), "ShinHL": ((-0.275, 0.08, 0.125), (-0.245, 0.08, 0.042)), "PawHL": ((-0.245, 0.08, 0.042), (-0.175, 0.08, 0.0)),
}
CAT = {
    "Body": ((-0.155, 0, 0.235), (-0.05, 0, 0.235)), "Spine": ((-0.05, 0, 0.235), (0.03, 0, 0.24)), "Chest": ((0.03, 0, 0.24), (0.09, 0, 0.265)),
    "Neck": ((0.09, 0, 0.265), (0.12, 0, 0.295)), "Neck2": ((0.12, 0, 0.295), (0.145, 0, 0.325)), "Neck3": ((0.145, 0, 0.325), (0.165, 0, 0.35)), "Head": ((0.165, 0, 0.35), (0.325, 0, 0.335)),
    "Jaw": ((0.245, 0, 0.325), (0.315, 0, 0.318)), "EarL": ((0.195, 0.056, 0.438), (0.192, 0.066, 0.505)),
    "Tail": ((-0.235, 0, 0.27), (-0.275, 0, 0.335)), "Tail2": ((-0.275, 0, 0.335), (-0.29, 0, 0.415)), "Tail3": ((-0.29, 0, 0.415), (-0.275, 0, 0.50)),
    "ShoulderFL": ((0.055, 0.042, 0.235), (0.066, 0.05, 0.18)), "LegFL": ((0.066, 0.05, 0.18), (0.047, 0.052, 0.107)), "ShinFL": ((0.047, 0.052, 0.107), (0.057, 0.052, 0.031)), "PawFL": ((0.057, 0.052, 0.031), (0.10, 0.052, 0.0)),
    "ShoulderHL": ((-0.16, 0.042, 0.22), (-0.125, 0.052, 0.158)), "LegHL": ((-0.125, 0.052, 0.158), (-0.205, 0.054, 0.09)), "ShinHL": ((-0.205, 0.054, 0.09), (-0.183, 0.054, 0.031)), "PawHL": ((-0.183, 0.054, 0.031), (-0.132, 0.054, 0.0)),
}


# ---------------------------------------------------------------- the hen and the chick

def fowl(s, places, look, chick):
    coat, dark, bill = look["coat"], look["wing"], look.get("bill", 0xF2A03D)
    v = lambda *p: Vector(p)
    body = chain(places, ("Body", "Neck", "Neck2", "Neck3"), 0.45)
    if chick:
        rings = [(-0.044, 0.060, 0.005, 0.005, 0.005), (-0.040, 0.059, 0.017, 0.018, 0.017), (-0.022, 0.055, 0.031, 0.031, 0.031), (0.0, 0.053, 0.035, 0.034, 0.035), (0.016, 0.058, 0.031, 0.031, 0.031), (0.022, 0.070, 0.026, 0.026, 0.026), (0.024, 0.082, 0.021, 0.021, 0.021)]
        tilt = [14, 14, 8, 0, -22, -55, -75]
    else:
        rings = [(-0.165, 0.30, 0.02, 0.02, 0.02), (-0.152, 0.292, 0.062, 0.062, 0.055), (-0.105, 0.265, 0.103, 0.105, 0.098), (-0.03, 0.242, 0.122, 0.126, 0.124), (0.045, 0.245, 0.118, 0.124, 0.12), (0.098, 0.272, 0.094, 0.102, 0.096),
                 (0.122, 0.318, 0.07, 0.074, 0.07), (0.134, 0.362, 0.053, 0.054, 0.053), (0.142, 0.402, 0.047, 0.047, 0.047)]
        tilt = [30, 28, 18, 4, -12, -40, -64, -74, -70]
    neck = look.get("neck")
    s.loft([ring(v(x, 0, z), R.turn(R.Y, t) @ v(1, 0, 0), wide, (up, down), 12) for (x, z, up, down, wide), t in zip(rings, tilt)], coat, body, (True, True), (lambda p: p.z - 0.315, neck) if neck and not chick else None)
    hx, hz = places["Head"][0].x, places["Head"][0].z
    if chick:
        head = v(hx + 0.006, 0, hz + 0.011)
        s.ball(head, (0.027, 0.0265, 0.0265), coat, "Head", 9, 6)
        s.loft([ring(head + v(0.022, 0, -0.002), (1, 0, -0.1), 0.0085, 0.006, 5), [head + v(0.040, 0, -0.005)]], bill, "Head", (False, False))
        s.loft([ring(head + v(0.021, 0, -0.006), (1, 0, -0.1), 0.007, 0.004, 5), [head + v(0.035, 0, -0.008)]], 0xD9822B, "Jaw", (False, False))
        eyes(s, head + v(0.0155, 0.0185, 0.004), 0.0062, (0.6, 0.8, 0.08))
        s.ball(head + v(-0.004, 0, 0.027), (0.007, 0.006, 0.007), coat, "Head", 5, 3)
    else:
        head = v(hx + 0.012, 0, hz + 0.022)
        s.ball(head, (0.066, 0.06, 0.06), neck or coat, "Head", 9, 6)
        s.loft([ring(head + v(0.053, 0, -0.004), (1, 0, -0.15), 0.022, 0.016, 6), [head + v(0.104, 0, -0.018)]], bill, "Head", (False, False))
        s.loft([ring(head + v(0.05, 0, -0.016), (1, 0, -0.15), 0.018, 0.010, 6), [head + v(0.09, 0, -0.026)]], 0xD9822B, "Jaw", (False, False))
        eyes(s, head + v(0.036, 0.042, 0.012), 0.0155, (0.62, 0.78, 0.1))
        red = 0xDD3B32
        for x, z, r in ((0.034, 0.066, 0.021), (0.004, 0.078, 0.026), (-0.028, 0.068, 0.021)):
            s.ball(head + v(x, 0, z), (r, 0.0115, r), red, "Head", 6, 4)
        s.ball(head + v(0.048, 0.014, -0.044), (0.012, 0.0095, 0.021), red, "Jaw", 5, 4, mirror=True)
    # The tail stands up behind: three broad feathers.
    root, tip = places["Tail"]
    along = (tip - root).normalized()
    over = along.cross(v(0, 1, 0))
    over = over if over.z > 0 else -over
    long = (tip - root).length
    if chick:
        s.loft([ring(root, along, 0.009, 0.008, 6), [tip + along * 0.004]], coat, "Tail", (False, False))
    else:
        for lean, size, aside in ((0, 1.0, 0.0), (-24, 0.88, 0.022), (-24, 0.88, -0.022)):
            d = R.turn(R.Y, lean) @ along
            a = root + v(0, aside, 0) - d * 0.03
            s.loft([ring(a, d, 0.018, 0.034, 6), ring(a + d * long * 0.75 * size, d, 0.014, 0.05, 6), ring(a + d * long * 1.15 * size, d, 0.009, 0.03, 6), [a + d * long * 1.3 * size]], look.get("tail", dark), "Tail", (False, False))
    # A wing, modelled spread as the kit folds it: the leading edge ahead, the feathers behind.
    joint = places["WingL"][0]
    reach, chord = (0.036, 0.03) if chick else (0.165, 0.135)
    outline = lambda y, c, t: [joint + v(0.22 * c, y, 0), joint + v(-0.1 * c, y, t), joint + v(-0.72 * c, y, 0.5 * t), joint + v(-0.9 * c, y, 0), joint + v(-0.6 * c, y, -0.4 * t), joint + v(-0.05 * c, y, -0.4 * t)]
    thick = 0.1 * chord
    s.loft([outline(0.0, 0.8 * chord, thick), outline(0.4 * reach, 1.05 * chord, 1.3 * thick), outline(0.75 * reach, 0.92 * chord, 1.1 * thick), outline(reach, 0.5 * chord, 0.7 * thick)], dark, "WingL", (True, True), mirror=True)
    # Orange legs under a feathered thigh.
    hip, knee, heel, ankle = (places[part + "L"][0] for part in ("Shoulder", "Leg", "Shin", "Paw"))
    toe = places["PawL"][1]
    shank = 0.003 if chick else 0.0125
    thigh = 0.011 if chick else 0.05

    def thighs(p):
        t = (p - knee).dot((heel - knee).normalized()) / (heel - knee).length
        return {"LegL": 1.0} if t > 0.4 else {"LegL": 0.5, "ShoulderL": 0.5} if t > 0.0 else {"ShoulderL": 0.6, "Body": 0.4}
    down = heel - knee
    s.loft([ring(hip.lerp(knee, 0.5), knee - hip, thigh, thigh, 7, v(1, 0, 0)), ring(knee.lerp(heel, 0.05), down, 0.92 * thigh, 0.92 * thigh, 7, v(1, 0, 0)), ring(knee.lerp(heel, 0.75), down, 0.42 * thigh, 0.42 * thigh, 7, v(1, 0, 0))], coat, thighs, (True, True), mirror=True)
    run = ankle - heel
    s.loft([ring(heel.lerp(knee, 0.35), run, shank, shank, 5, v(1, 0, 0)), ring(heel, run, 1.2 * shank, 1.2 * shank, 5, v(1, 0, 0)), ring(ankle, run, shank, shank, 5, v(1, 0, 0))], bill, lambda p: {"LegL": 0.5, "ShinL": 0.5} if (p - heel).length < 2 * shank else {"LegL": 1.0} if p.z > heel.z else {"ShinL": 1.0}, (True, True), mirror=True)
    for angle, share in ((0, 1.0), (34, 0.85), (-34, 0.85), (180, 0.5)):
        d = R.turn(R.Z, angle) @ v(1, 0, 0)
        reach = (toe.x - ankle.x) * share
        low = v(ankle.x, ankle.y, 0)
        s.loft([[low + v(0, 0, 0.0) - d * shank], ring(low + v(0, 0, 0.7 * shank) + d * reach * 0.2, d, 1.1 * shank, 0.7 * shank, 5), ring(low + v(0, 0, 0.6 * shank) + d * reach * 0.8, d, 0.9 * shank, 0.6 * shank, 5), [low + d * reach + v(0, 0, 0.3 * shank)]], bill, "PawL", (False, False), mirror=True)


HEN = {
    "Body": ((-0.02, 0, 0.225), (0.09, 0, 0.27)), "Neck": ((0.09, 0, 0.27), (0.118, 0, 0.312)), "Neck2": ((0.118, 0, 0.312), (0.131, 0, 0.352)), "Neck3": ((0.131, 0, 0.352), (0.143, 0, 0.40)), "Head": ((0.143, 0, 0.40), (0.255, 0, 0.405)),
    "Jaw": ((0.185, 0, 0.402), (0.24, 0, 0.394)), "Tail": ((-0.13, 0, 0.315), (-0.205, 0, 0.425)),
    "WingL": ((0.055, 0.105, 0.225), (0.055, 0.175, 0.225)), "WingMidL": ((0.055, 0.175, 0.225), (0.055, 0.245, 0.225)), "WingTipL": ((0.055, 0.245, 0.225), (0.055, 0.31, 0.225)),
    "ShoulderL": ((-0.012, 0.052, 0.19), (0.03, 0.06, 0.142)), "LegL": ((0.03, 0.06, 0.142), (-0.024, 0.058, 0.086)), "ShinL": ((-0.024, 0.058, 0.086), (0.0, 0.058, 0.016)), "PawL": ((0.0, 0.058, 0.016), (0.062, 0.058, 0.0)),
}
CHICK = {
    "Body": ((0.0, 0, 0.047), (0.014, 0, 0.060)), "Neck": ((0.014, 0, 0.060), (0.020, 0, 0.070)), "Neck2": ((0.020, 0, 0.070), (0.0225, 0, 0.078)), "Neck3": ((0.0225, 0, 0.078), (0.0235, 0, 0.087)), "Head": ((0.0235, 0, 0.087), (0.064, 0, 0.094)),
    "Jaw": ((0.044, 0, 0.094), (0.060, 0, 0.090)), "Tail": ((-0.036, 0, 0.066), (-0.050, 0, 0.076)),
    "WingL": ((0.012, 0.031, 0.048), (0.012, 0.045, 0.048)), "WingMidL": ((0.012, 0.045, 0.048), (0.012, 0.060, 0.048)), "WingTipL": ((0.012, 0.060, 0.048), (0.012, 0.080, 0.048)),
    "ShoulderL": ((0.0, 0.0135, 0.036), (0.009, 0.0150, 0.027)), "LegL": ((0.009, 0.0150, 0.027), (-0.006, 0.0145, 0.018)), "ShinL": ((-0.006, 0.0145, 0.018), (0.001, 0.0145, 0.0038)), "PawL": ((0.001, 0.0145, 0.0038), (0.0165, 0.0145, 0.0)),
}

STANDING = ("Idle", "LookAround", "Eat", "Drink", "Walk", "Trot", "TurnLeft", "TurnRight", "LieDown", "Rest", "FallAsleep", "Sleep", "WakeUp", "GetUp", "Shake", "Groom", "Petted", "Call", "Startle", "EarFlick", "TailSwish")
PETS = (*STANDING, "Gallop", "Sniff", "SitDown", "Sit", "SitUp", "Scratch", "PlayBow", "TailWag", "Pounce")
FOWL = ("Idle", "LookAround", "Eat", "Drink", "Walk", "Run", "TurnLeft", "TurnRight", "LieDown", "Rest", "Brood", "Sleep", "GetUp", "Shake", "Preen", "Flap", "Call", "Startle", "ScratchGround")
# What the clips ask of an animal is explained in animal_species.py: heft, tempo, stride, graze, call and the rest.
TOYS = {
    "cow": {"profile": HOOFED, "height": 1.45, "mass": 600, "joints": COW, "clips": STANDING, "heft": 0.85, "walk": "Walk", "swish": 20, "stride": 0.95, "tempo": {"Walk": (0.9, 0.97)}, "attacks": ("Butt",), "call": (20, 15, 1.5),
            "graze": {"head": 44, "stagger": 0.14, "lean": 6, "sink": 0.05, "chew": 9}, "lay": lambda s, p, look: cattle(s, p, look, False),
            "looks": {"pied": {"coat": CREAM, "spot": 0x3A3134, "patches": COW_PATCHES, "ears": "spot", "face": 0x3A3134, "blaze": CREAM, "tuft": 0x3A3134},
                      "brown": {"coat": 0xB9713C, "legs": 0xB9713C, "face": 0xB9713C, "blaze": CREAM, "tuft": 0x7E4522, "muzzle": 0xF4C6B4},
                      "ginger": {"coat": CREAM, "spot": 0xC9722F, "patches": COW_PATCHES[::-1], "face": CREAM, "tuft": 0xC9722F, "ears": "spot"}}},
    "calf": {"profile": HOOFED, "height": 1.2, "mass": 60, "joints": CALF, "clips": STANDING, "heft": 0.2, "walk": "Walk", "swish": 26, "stride": 0.9, "attacks": ("Butt",), "call": (20, 15, 1.2), "idle": 5.0,
             "graze": {"head": 50, "stagger": 0.2, "lean": 8, "sink": 0.08, "chew": 9}, "lay": lambda s, p, look: cattle(s, p, look, True),
             "looks": {"pied": {"coat": CREAM, "spot": 0x3A3134, "patches": CALF_PATCHES, "ears": "spot", "face": 0x3A3134, "blaze": CREAM, "tuft": 0x3A3134},
                       "brown": {"coat": 0xC98146, "face": 0xC98146, "blaze": CREAM, "tuft": 0x8E5026, "muzzle": 0xF4C6B4}}},
    "dog": {"profile": PAWED, "height": 0.66, "mass": 14, "joints": DOG, "clips": PETS, "heft": 0.1, "barks": 2, "call": (12, 24, 0.2), "wag": 34, "walk": "Walk", "rotary": True, "swish": 26, "graze": {"head": 30, "stagger": 0.12}, "tail_lift": 0.4,
            "lay": lambda s, p, look: pet(s, p, look, False), "looks": {"collie": {"coat": 0xD08B45, "belly": 0xFBF3E2, "collar": 0xD33B33, "ear": 0x8C5426}}},
    "cat": {"profile": PAWED, "height": 0.5, "mass": 4.5, "joints": CAT, "clips": PETS, "heft": 0.0, "walk": "Walk", "rotary": True, "supple": 1.2, "call": (10, 15, 0.7), "swish": 24, "stride": 0.95, "graze": {"head": 24, "stagger": 0.08}, "tail_lift": 0.2, "tail_down": 75,
            "lay": lambda s, p, look: pet(s, p, look, True), "looks": {"tabby": {"coat": 0xF0A04B, "belly": 0xFFF4E0, "stripe": 0xCF7428, "collar": 0x3C8FB5}, "grey": {"coat": 0x7F8796, "belly": 0xFFFDF6, "collar": 0xD33B33}}},
    "hen": {"profile": "bird", "height": 0.5, "mass": 2.4, "joints": HEN, "clips": FOWL, "heft": 0.2, "breaths": 0.6, "walk": "Walk", "scratches": True, "call": (14, 18, 0.16, 4), "roof": 12.0,
            "lay": lambda s, p, look: fowl(s, p, look, False),
            "looks": {"white": {"coat": 0xFFFAEE, "wing": 0xEFE3CC, "tail": 0xF3E9D5}, "brown": {"coat": 0xC9793A, "wing": 0x9E5526, "tail": 0x5B3322, "neck": 0xDB9A52}, "grey": {"coat": 0x8C8F98, "wing": 0x686B76, "tail": 0x4E515C, "neck": 0xD9D9D4}}},
    "chick": {"profile": "bird", "height": 0.125, "mass": 0.06, "joints": CHICK, "clips": FOWL, "heft": 0.0, "breaths": 0.6, "walk": "Walk", "scratches": True, "call": (14, 18, 0.16, 4), "peck": {"lean": 22, "head": 40, "rise": 0.12}, "roof": 12.0,
              "lay": lambda s, p, look: fowl(s, p, look, True), "looks": {"yellow": {"coat": 0xFFD84A, "wing": 0xF4BE32}}},
}


# ---------------------------------------------------------------- one animal

def material():
    mat = bpy.data.materials.new(MATERIAL)
    mat.use_nodes = True
    mat.use_backface_culling = True
    tree = mat.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Roughness"].default_value = 0.82
    shader.inputs["Metallic"].default_value = 0.0
    colours = tree.nodes.new("ShaderNodeVertexColor")
    colours.layer_name = "Color"
    tree.links.new(colours.outputs["Color"], shader.inputs["Base Color"])
    return mat


def make(name, only=None):
    spec = TOYS[name]
    scene = bpy.context.scene
    scene.render.fps, scene.render.fps_base = R.RATE, 1.0
    places = {joint: (Vector(a), Vector(b)) for joint, (a, b) in spec["joints"].items()}
    armature = R.build_rig("AnimalArmature", spec["profile"], places, scene.collection)
    mat = material()
    looks = []
    for look, colours in spec["looks"].items():
        skin = Skin()
        spec["lay"](skin, places, colours)
        obj = skin.object(f"{name}.{look}", scene.collection, mat)
        obj.modifiers.new("Armature", "ARMATURE").object = armature
        obj.parent = armature
        looks.append(obj)
    controls = R.add_controls(armature, spec["profile"])
    performer = R.Performer(armature, spec["profile"], controls, looks[0], lambda side, *wing: BIRDS.fold(side, *wing, roof=spec.get("roof", 0.0)))
    performer.hang = spec.get("tail_hang", performer.hang)
    facts = {}
    for clip, poses, found in C.perform(spec, performer, only or spec["clips"]):
        played = performer.play(poses, found["loop"])
        R.write_action(armature, clip, played, found.get("joints"))
        found.update(sunk=round(float(played["sunk"]), 4), short=round(float(played["short"]), 4))
        for key in ("entry", "exit"):  # only what this file has
            if key in found:
                found[key] = [other for other in found[key] if other in spec["clips"]]
                if not found[key]:
                    del found[key]
        facts[clip] = found
    R.drop_controls(armature, controls)
    if facts:
        first = bpy.data.actions[next(iter(facts))]
        armature.animation_data_create().action = first
        armature.animation_data.action_slot = first.slots[0]
    root = bpy.data.objects.new(f"toy.{name}", None)
    scene.collection.objects.link(root)
    armature.parent = root
    root.rotation_euler = (0, 0, math.radians(-90))
    bpy.context.view_layer.update()
    gltf = lambda p: [round(p.y, 4), round(p.z, 4), round(p.x, 4)]
    profile = R.PROFILES[spec["profile"]]
    return {"animal": name, "profile": spec["profile"], "height": spec["height"], "massKg": spec["mass"], "hipHeight": round(performer.size, 4), "clips": facts,
            "joints": [joint for joint, _ in profile["joints"]], "parents": dict(profile["joints"]),
            "feet": {leg: gltf(performer.tail[f"Paw{leg}"]) for leg in performer.legs}, "bends": {leg: profile["bend"][leg[0]] for leg in performer.legs},
            "sockets": {"muzzle": gltf(places["Head"][1]), "back": gltf(places["Spine"][0]) if "Spine" in places else gltf(places["Body"][0])},
            "looks": {obj.name.split(".")[1]: sum(len(p.vertices) - 2 for p in obj.data.polygons) for obj in looks}, "triangles": sum(len(p.vertices) - 2 for p in looks[0].data.polygons)}


def bind(modules, gaits):
    global R, C, BIRDS
    R, C, BIRDS = modules.rig, modules.clips, modules.birds
    modules.behaviours.bind(R, C)
    C.bind(R, gaits, modules.behaviours)
    BIRDS.bind(R, None, None)


def generate(output_path, arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) != {"schemaVersion", "animal"} or arguments["animal"] not in TOYS:
        raise ValueError(f"toy_animals takes schemaVersion 1 and an animal of {', '.join(TOYS)}")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    with open(inputs["gaits"], encoding="utf8") as file:
        gaits = json.load(file)
    bind(SimpleNamespace(**{name: SimpleNamespace(**inputs.load_source(name)) for name in ("rig", "clips", "behaviours", "birds")}), gaits)
    made = make(arguments["animal"])
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=False, export_normals=True, export_tangents=False,
        export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_animations=True, export_animation_mode="ACTIONS", export_force_sampling=False, export_optimize_animation_size=False,
        export_optimize_animation_keep_anim_armature=True, export_skins=True, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": "toy-animals-v1", "sampleRate": R.RATE, **made}
