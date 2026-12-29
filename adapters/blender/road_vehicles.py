"""The road vehicles (docs/road-vehicles.md): cars, a van, a taxi, a lorry with its trailer, a bus and cyclists, seen from
above in numbers.

The motor vehicles are adapted from the CC0 "Free Low Poly Vehicles Pack" by Rgsdev, the bicycle from Quaternius' CC0
"LowPoly Public Transport"; the riders are made here. A source is turned into the kit's frame, brought to real
measures, and taken apart: ``.paint`` is what a game tints, ``.trim`` is glass, lamps, tyres and bumpers in their own
colours, and wheels are pieces of their own. ``.far`` is the whole vehicle as one coarse shape that is lofted over the
source and takes each face's colour from it.

Authored in glTF axes: metres, +Y up, +X ahead, +Z the right. The origin is on the ground under the middle of the
vehicle; a wheel's is its hub, a trailer's the ground under its coupling.

``arguments`` are ``piece`` and ``level``. The piece ``atlas`` is a card that holds the painted pages; every other piece
takes them back as the inputs ``colour`` and ``packed``. ``base`` is railway_kit.py, whose ``Part`` collects and shades
the faces.
"""

import math

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

RECIPE = "road-vehicles-v1"
MATERIAL = "road-vehicles"
EDGE, PATCH = 128, 16

# Paints: sRGB, roughness, metalness. ``paint`` and ``coat`` are white for a game's tint.
PAINTS = {
    "paint": (0xFFFFFF, 0.38, 0.0),
    "coat": (0xF4F4F4, 0.85, 0.0),
    "glass": (0x1D2730, 0.12, 0.0),
    "black": (0x1B1D1F, 0.62, 0.0),
    "tyre": (0x17181A, 0.9, 0.0),
    "rim": (0xB9BEC3, 0.35, 0.6),
    "chrome": (0xD5D9DC, 0.25, 0.7),
    "plate": (0xF1F1EC, 0.6, 0.0),
    "headlamp": (0xF3F1E4, 0.15, 0.0),
    "tail": (0xA3140F, 0.3, 0.0),
    "sign": (0xF2C62B, 0.5, 0.0),
    "bed": (0x4A4D50, 0.7, 0.2),
    "frame-black": (0x25282B, 0.4, 0.3),
    "frame-green": (0x2F5A45, 0.4, 0.3),
    "frame-blue": (0x35577F, 0.4, 0.3),
    "leather": (0x4A3324, 0.7, 0.0),
    "skin-light": (0xE2B294, 0.75, 0.0),
    "skin-brown": (0x9A6A4B, 0.75, 0.0),
    "hair-brown": (0x3B2A1E, 0.8, 0.0),
    "hair-grey": (0x9B9890, 0.8, 0.0),
    "helmet": (0xE9ECEE, 0.4, 0.0),
    "denim": (0x34455E, 0.9, 0.0),
    "canvas": (0x6C6250, 0.9, 0.0),
    "shoe": (0x2B2826, 0.7, 0.0),
    "bag": (0x8A3F2B, 0.8, 0.0),
}
CELLS, DECALS, GUTTER = {}, {}, 0

B = {}  # railway_kit.py
C = {}  # kit_common.py


def swatch(name):
    index = list(PAINTS).index(name)
    return index % (EDGE // PATCH) * PATCH, index // (EDGE // PATCH) * PATCH, PATCH


def use(common, base):
    C.update({name: common[name] for name in common["NAMES"]})
    B.update(base)
    base["use_common"](common)
    base["use_atlas"]({"EDGE": EDGE, "GUTTER": GUTTER, "CELLS": CELLS, "DECALS": DECALS, "swatch": swatch})


def pages():
    colour, packed = np.ones((EDGE, EDGE, 3)) * 0.4, np.ones((EDGE, EDGE, 3)) * np.array([1.0, 0.8, 0.0])
    for name, (value, roughness, metal) in PAINTS.items():
        x, y, edge = swatch(name)
        colour[y:y + edge, x:x + edge] = [((value >> shift) & 255) / 255 for shift in (16, 8, 0)]
        packed[y:y + edge, x:x + edge] = (1.0, roughness, metal)
    return C["make_image"](f"{MATERIAL}-colour", colour, True), C["make_image"](f"{MATERIAL}-packed", packed, False)


# -- the sources ------------------------------------------------------------------------------------------------------

# What a source is brought to: length, width of the body (without mirrors) and height, in metres, and the diameter its
# wheels get.
MOTOR = {
    "small": {"source": "hatchback", "size": (3.95, 1.70, 1.50), "wheel": 0.60},
    "saloon": {"source": "sedan", "size": (4.70, 1.80, 1.44), "wheel": 0.64},
    "estate": {"source": "suv", "size": (4.75, 1.80, 1.52), "wheel": 0.64},
    "suv": {"source": "suv", "size": (4.55, 1.88, 1.74), "wheel": 0.72},
    "taxi": {"source": "taxi", "size": (4.75, 1.80, 1.64), "wheel": 0.64},
    "van": {"source": "van", "size": (5.70, 2.00, 2.55), "wheel": 0.70},
    "tractor": {"source": "truck", "size": (4.60, 2.50, 3.10), "wheel": 0.92},
    "trailer": {"source": "trailer", "size": (8.80, 2.50, 3.70), "wheel": 0.92},
    "bus": {"source": "bus", "size": (12.0, 2.55, 3.15), "wheel": 0.96},
}
# Where the trailer turns on the tractor: metres behind the tractor's middle and behind the trailer's front.
COUPLING, KINGPIN = 1.05, 1.1
SOURCES = ("hatchback", "sedan", "suv", "taxi", "van", "truck", "trailer", "bus")

PAINTED = {"body dark purple", "body yellow", "body grey", "body dark yellow", "body light blue", "body dark green", "body dark blue"}
SURFACES = {"body black": "black", "body white": "plate", "windows": "glass", "headlights": "headlamp", "rear lights": "tail", "wheels": "rim", "tires": "tyre"}


class Source:
    """A vehicle of the pack in the kit's frame: faces of (points, normals, paint) and its wheels' hubs."""

    def __init__(self, name, path):
        spec = MOTOR[name]
        before = set(bpy.data.objects)
        bpy.ops.import_scene.fbx(filepath=path)
        found = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
        # The pack's vehicles look along Blender's -Y, their left is +X.
        turn = Matrix(((0, -1, 0, 0), (0, 0, 1, 0), (-1, 0, 0, 0), (0, 0, 0, 1)))
        body, wheels = [], []
        for obj in found:
            place = turn @ obj.matrix_world
            around = place.to_3x3().inverted().transposed()
            mesh = obj.data
            faces = []
            normals = mesh.corner_normals
            for polygon in mesh.polygons:
                points = [place @ mesh.vertices[mesh.loops[i].vertex_index].co for i in polygon.loop_indices]
                shade = [(around @ normals[i].vector).normalized() for i in polygon.loop_indices]
                label = mesh.materials[polygon.material_index].name.split(".")[0]
                faces.append((points, shade, label))
            if " wheel " in obj.name:
                wheels.append(faces)
            else:
                body = faces
        for obj in found:
            bpy.data.objects.remove(obj)
        if name == "trailer":
            # The load carrier and its frame: whatever part of the mesh hangs together and starts behind the cab.
            body = [face for part in parts_of(body) if max(p.x for f in part for p in f[0]) < 4.6 and min(p.x for f in part for p in f[0]) < -2 for face in part]
            wheels = [faces for faces in wheels if middle_of(faces).x < 0]
        length, width, height = spec["size"]
        xs, ys = [p.x for f in body for p in f[0]], [p.y for f in body for p in f[0]]
        # Mirrors stand out: the body's width is that of its middle.
        belt = [abs(p.z) for f in body for p in f[0] if f[2] in PAINTED and p.x < sum((min(xs), max(xs))) / 2]
        low = 0.0
        scale = Vector((length / (max(xs) - min(xs)), height / (max(ys) - low), width / (2 * max(belt))))
        shift = -(max(xs) + min(xs)) / 2
        if name == "trailer":
            shift = -max(xs) + KINGPIN / scale.x
        back = Vector((1 / scale.x, 1 / scale.y, 1 / scale.z))

        def moved(point):
            return Vector(((point.x + shift) * scale.x, point.y * scale.y, point.z * scale.z))

        self.faces = [([moved(p) for p in points], [Vector((n.x * back.x, n.y * back.y, n.z * back.z)).normalized() for n in shade], label) for points, shade, label in body]
        radius = spec["wheel"] / 2
        self.hubs = []
        for faces in wheels:
            at = moved(middle_of(faces))
            self.hubs.append(Vector((at.x, radius, at.z)))
        self.hubs.sort(key=lambda hub: (-hub.x, hub.z))
        self.radius = radius
        self.wheel = wheels[0]

    def lamps(self):
        """The middles of the lamps at the back and in front, on the left and the right."""
        found = {}
        for role, label, ahead in (("tail", "rear lights", False), ("head", "headlights", True)):
            for side, sign in (("left", -1), ("right", 1)):
                points = [p for face in self.faces if face[2] == label for p in face[0] if p.z * sign > 0]
                if points:
                    x = (max if ahead else min)(p.x for p in points)
                    found[f"{role}-{side}"] = [x, sum(p.y for p in points) / len(points), sum(p.z for p in points) / len(points)]
        return found


def middle_of(faces):
    points = [p for face in faces for p in face[0]]
    return Vector([(min(p[k] for p in points) + max(p[k] for p in points)) / 2 for k in range(3)])


def parts_of(faces):
    """Faces that share corners, together."""
    owner = {}

    def root(key):
        while owner.setdefault(key, key) != key:
            owner[key] = owner[owner[key]]
            key = owner[key]
        return key

    keys = [[tuple(round(value, 3) for value in p) for p in points] for points, _, _ in faces]
    for corners in keys:
        for key in corners[1:]:
            owner[root(key)] = root(corners[0])
    groups = {}
    for corners, face in zip(keys, faces):
        groups.setdefault(root(corners[0]), []).append(face)
    return list(groups.values())


def paint_of(name, label):
    if label in PAINTED:
        return "paint"
    return SURFACES[label]


def put(p, points, normals, paint):
    p.add(points, normals, [p.patch(paint)] * len(points))


def body_piece(name, painted):
    def build(p, source):
        for points, normals, label in source.faces:
            paint = paint_of(name, label)
            if name == "taxi" and label == "body white" and min(q.y for q in points) > 1.38:
                paint = "sign"
            if (paint == "paint") == painted:
                put(p, points, normals, paint)
        if painted:
            return {}
        info = {"wheels": [{"at": [round(value, 4) for value in hub], "radius": source.radius, "steers": name in STEERED and hub.x > 0} for hub in source.hubs]}
        info["lamps"] = {role: [round(value, 4) for value in at] for role, at in source.lamps().items()}
        if name == "tractor":
            info["coupling"] = [-COUPLING, 0, 0]
        return info
    return build


STEERED = {name for name in MOTOR if name != "trailer"}


def far_boxes(p, name, source):
    """A bus, a tractor or a trailer: boxes, a band of windows and what the wheels show."""
    length, wide, high = MOTOR[name]["size"]
    half = wide / 2
    if name == "bus":
        x0, x1 = -length / 2, length / 2
        p.box((x0, 0.35, -half), (x1, high * 0.52, half), "paint")
        p.box((x0 + 0.05, high * 0.52, -half + 0.03), (x1 - 0.05, high * 0.80, half - 0.03), "glass")
        p.box((x0, high * 0.80, -half), (x1 - 0.1, high * 0.94, half), "paint")
    elif name == "tractor":
        p.box((-length / 2, 0.55, -half * 0.8), (0.2, 0.95, half * 0.8), "black")
        p.box((0.2, 0.4, -half), (length / 2, high * 0.55, half), "paint")
        p.box((0.2, high * 0.55, -half + 0.02), (length / 2 - 0.06, high * 0.85, half - 0.02), "paint", sides="glass")
        p.box((0.2, high * 0.85, -half + 0.05), (length / 2 - 0.25, high, half - 0.05), "paint")
    else:
        x0, x1 = KINGPIN - length, KINGPIN
        p.box((x0, 1.05, -half), (x1, high, half), "paint")
        p.box((x0 + 0.2, 0.6, -half * 0.8), (x1 - 3.0, 1.05, half * 0.8), "black")
    back = {"bus": -length / 2, "tractor": -length / 2, "trailer": KINGPIN - length}[name]
    for s in (1, -1):
        for x, cell, ahead in ((back - 0.02, "tail", -1), *(() if name == "trailer" else ((length / 2 + 0.02, "headlamp", 1),))):
            ring = [Vector((x, 0.75, s * half)), Vector((x, 0.75, s * half * 0.6)), Vector((x, 1.05, s * half * 0.6)), Vector((x, 1.05, s * half))]
            put_out(p, ring, [Vector((ahead, 0, 0))] * 4, cell)
        for hub in source.hubs:
            if hub.z * s > 0:
                r, z = source.radius, s * (half + 0.01)
                put_out(p, [Vector((hub.x - r, 0.02, z)), Vector((hub.x + r, 0.02, z)), Vector((hub.x + r * 0.7, 2 * r, z)), Vector((hub.x - r * 0.7, 2 * r, z))], [Vector((0, 0, s))] * 4, "tyre")
    return {}


def far_piece(name):
    """The vehicle as a loft: at stations along it the height of its roof and its widths, coloured by the source."""
    def build(p, source):
        if name in ("bus", "tractor", "trailer"):
            return far_boxes(p, name, source)
        points, polygons, paints = [], [], []
        for face, _, label in source.faces:
            polygons.append(tuple(range(len(points), len(points) + len(face))))
            points += face
            paints.append(paint_of(name, label))
        tree = BVHTree.FromPolygons(points, polygons)
        front, back, high = max(q.x for q in points), min(q.x for q in points), MOTOR["saloon" if name == "taxi" else name]["size"][2]
        foot = 0.22
        count = 7 if name == "van" else 10

        def height(x, z=0.0):
            hit = tree.ray_cast(Vector((x, 9, z)), Vector((0, -1, 0)))[0]
            return hit.y if hit else foot

        def width(x, y):
            # From outside inward and without the mirrors, which are thin along x.
            reach = []
            for off in (-0.12, 0.0, 0.12):
                hit = tree.ray_cast(Vector((x + off, y, 4)), Vector((0, 0, -1)))[0]
                reach.append(hit.z if hit else 0.0)
            return max(0.05, min(value for value in reach) if min(reach) > 0 else sorted(reach)[1])

        stations = []
        for i in range(count + 1):
            x = back + 0.04 + (front - back - 0.08) * i / count
            # A steep end is as high as what stands just behind it.
            top = height(x + (0.18 if i == 0 else -0.10 if i == count else 0.0), 0.35)
            belt = min(top, high * (0.55 if name == "van" else 0.62))
            wide = width(x, max(foot + 0.1, belt - 0.12))
            roof = min(wide, width(x, max(foot + 0.1, top - 0.10)))
            stations.append((x, top, belt, wide, roof))

        def colour(a, b, c, d):
            middle = (a + b + c + d) / 4
            normal = (b - a).cross(d - a)
            if normal.length < 1e-6:
                return "paint"
            normal.normalize()
            seen = [tree.ray_cast(middle + (corner - middle) * 0.45 + normal * 1.5, -normal, 3)[2] for corner in (a, b, c, d, middle)]
            return "glass" if sum(1 for face in seen if face is not None and paints[face] == "glass") >= 2 else "paint"

        def quad(a, b, c, d, paint=None):
            normal = (b - a).cross(d - a)
            if normal.length < 1e-6:
                normal = (c - b).cross(d - b)
            if normal.length < 1e-6:
                return
            put(p, [a, b, c, d], [normal.normalized()] * 4, paint or colour(a, b, c, d))

        v = Vector
        for (x0, t0, b0, w0, r0), (x1, t1, b1, w1, r1) in zip(stations, stations[1:]):
            for s in (1, -1):
                lower = [v((x0, foot, s * w0)), v((x1, foot, s * w1)), v((x1, b1, s * w1)), v((x0, b0, s * w0))]
                upper = [v((x0, b0, s * w0)), v((x1, b1, s * w1)), v((x1, t1, s * r1)), v((x0, t0, s * r0))]
                quad(*(lower if s > 0 else lower[::-1]), paint="paint")
                quad(*(upper if s > 0 else upper[::-1]))
            quad(v((x0, t0, r0)), v((x1, t1, r1)), v((x1, t1, -r1)), v((x0, t0, -r0)))
        for (x, top, belt, wide, roof), ahead in ((stations[0], -1), (stations[-1], 1)):
            lower = [v((x, foot, wide)), v((x, foot, -wide)), v((x, belt, -wide)), v((x, belt, wide))]
            upper = [v((x, belt, wide)), v((x, belt, -wide)), v((x, top, -roof)), v((x, top, roof))]
            for ring in (lower, upper):
                quad(*(ring if ahead > 0 else ring[::-1]), paint="paint")
            # Tail lamps and headlamps tell from afar which way it goes.
            for s in (1, -1):
                at = x + ahead * 0.03
                low, high = foot + (belt - foot) * 0.45, foot + (belt - foot) * 0.75
                lamp = [v((at, low, s * wide)), v((at, low, s * wide * 0.55)), v((at, high, s * wide * 0.55)), v((at, high, s * wide))]
                quad(*(lamp if s * ahead > 0 else lamp[::-1]), paint="headlamp" if ahead > 0 else "tail")
        for hub in source.hubs:
            r, s = source.radius, 1 if hub.z > 0 else -1
            z = s * (max(station[3] for station in stations) + 0.01)
            ring = [v((hub.x - r, 0.02, z)), v((hub.x + r, 0.02, z)), v((hub.x + r * 0.7, 2 * r, z)), v((hub.x - r * 0.7, 2 * r, z))]
            quad(*(ring if s > 0 else ring[::-1]), paint="tyre")
        return {}
    return build


def wheel_piece(diameter, wide):
    """A wheel of the pack about its hub, its outer face towards +Z; both sides are alike from outside."""
    def build(p, source):
        middle = middle_of(source.wheel)
        points = [q for face in source.wheel for q in face[0]]
        radius = max(q.y for q in points) - middle.y
        half = max(q.z for q in points) - middle.z
        flip = 1 if middle.z > 0 else -1
        for face, normals, label in source.wheel:
            here = [Vector(((q.x - middle.x) / radius * diameter / 2, (q.y - middle.y) / radius * diameter / 2, (q.z - middle.z) * flip / half * wide / 2)) for q in face]
            shade = [Vector((n.x, n.y, n.z * flip)).normalized() for n in normals]
            if flip < 0:
                here, shade = here[::-1], shade[::-1]
            put(p, here, shade, SURFACES[label])
        return {"radius": diameter / 2, "width": wide}
    return build


# -- cyclists ---------------------------------------------------------------------------------------------------------

WHEEL, AXLES = 0.34, (0.54, -0.52)  # a bicycle wheel's radius, and where its two hubs are along it
CRANK, BRACKET = 0.165, (-0.06, 0.30)  # how long the cranks are, and where they turn
HIP, SHOULDER, HAND = (-0.27, 0.99), (0.0, 1.47), (0.36, 1.06)
THIGH, SHIN = 0.45, 0.46
PHASES = 12


def bicycle(p, path):
    """Quaternius' bicycle: frame, fork, bars and saddle, without wheels and cranks."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=path)
    found = [o for o in bpy.data.objects if o not in before]
    # It looks along Blender's +Y; its hubs are 3.93 apart at a height of 0 and its wheels 0.95 in radius.
    hubs = {o.name.split(".")[0]: middle for o in found if o.type == "MESH" for middle in [sum((o.matrix_world @ Vector(c) for c in o.bound_box), Vector()) / 8]}
    rear, front = hubs["BackWheel"], hubs["FrontWheel"]
    along = (AXLES[0] - AXLES[1]) / (front.y - rear.y)
    tall = 0.74 / 2.2  # the bars come to a metre and eight
    for obj in found:
        if obj.type != "MESH" or "Wheel" in obj.name:
            continue
        mesh, name = obj.data, obj.name.split(".")[0]
        place = obj.matrix_world
        around = place.to_3x3().inverted().transposed()
        normals = mesh.corner_normals
        if p.level and name != "Saddle":
            continue
        for polygon in mesh.polygons:
            points, shade = [], []
            for i in polygon.loop_indices:
                q, n = place @ mesh.vertices[mesh.loops[i].vertex_index].co, around @ normals[i].vector
                points.append(Vector((AXLES[1] + (q.y - rear.y) * along, WHEEL + (q.z - rear.z) * tall, q.x * 0.36)))
                shade.append(Vector((n.y / along, n.z / tall, n.x / 0.36)).normalized())
            put(p, points, shade, "leather" if name == "Saddle" else FRAME[p.frame])
    for obj in found:
        bpy.data.objects.remove(obj)
    if p.level:
        cell = FRAME[p.frame]
        for a, b in (((AXLES[1], WHEEL), (-0.22, 0.86)), ((-0.22, 0.86), (0.36, 0.86)), (BRACKET, (0.36, 0.86)), (BRACKET, (-0.22, 0.9)), (AXLES[1:] + (WHEEL,), BRACKET), ((0.36, 1.05), (AXLES[0], WHEEL))):
            p.tube((*a, 0), (*b, 0), 0.028, 3, cell)
        p.tube((0.36, 1.06, -0.28), (0.36, 1.06, 0.28), 0.024, 3, "black")


FRAME = {"a": "frame-black", "b": "frame-green", "c": "frame-blue"}
RIDERS = {
    "a": {"skin": "skin-light", "hair": "hair-brown", "helmet": True, "bag": False, "wide": 1.0},
    "b": {"skin": "skin-light", "hair": "hair-grey", "helmet": False, "bag": False, "wide": 1.1},
    "c": {"skin": "skin-brown", "hair": "hair-brown", "helmet": False, "bag": True, "wide": 0.92},
}


def limb(p, points, radii, sides, cell):
    """A round limb through ``points``, smooth over its joints."""
    rings = []
    for i, (at, radius) in enumerate(zip(points, radii)):
        before, after = points[max(i - 1, 0)], points[min(i + 1, len(points) - 1)]
        way = (Vector(after) - Vector(before)).normalized()
        across = way.cross(Vector((0, 0, 1))).normalized()
        up = across.cross(way).normalized()
        ring = []
        for k in range(sides):
            yaw = 2 * math.pi * k / sides
            out = across * math.cos(yaw) + up * math.sin(yaw)
            ring.append((Vector(at) + out * radius, out))
        rings.append((ring, way))
    for (low, _), (high, _) in zip(rings, rings[1:]):
        for k in range(sides):
            n = (k + 1) % sides
            corners = [low[k], high[k], high[n], low[n]]
            put_out(p, [c[0] for c in corners], [c[1] for c in corners], cell)
    for (ring, way), sign in ((rings[0], -1), (rings[-1], 1)):
        put_out(p, [c[0] for c in ring], [way * sign] * sides, cell)


def put_out(p, points, normals, cell):
    """A face turned to look the way its normals do."""
    normal = Vector()
    for a, b in zip(points, points[1:] + points[:1]):
        normal += a.cross(b)
    if normal.dot(sum(normals, Vector())) < 0:
        points, normals = points[::-1], normals[::-1]
    put(p, points, normals, cell)


def torso(p, wide):
    """The coat: back and shoulders bent towards the bars, sleeves down to them."""
    sides = p.at(10, 6)
    hip, shoulder = Vector((*HIP, 0)), Vector((*SHOULDER, 0))
    way = (shoulder - hip).normalized()
    ahead = Vector((way.y, -way.x, 0))
    sections = [(-0.06, 0.145, 0.17), (0.12, 0.135, 0.165), (0.32, 0.14, 0.185), (0.48, 0.125, 0.205), (0.57, 0.08, 0.13), (0.60, 0.05, 0.06)]
    rings = []
    for along, deep, half in sections:
        at = hip + way * along + ahead * 0.02
        rings.append([(at + ahead * math.cos(yaw) * deep * wide + Vector((0, 0, 1)) * math.sin(yaw) * half * wide, (ahead * math.cos(yaw) / deep + Vector((0, 0, 1)) * math.sin(yaw) / half).normalized()) for yaw in (2 * math.pi * k / sides for k in range(sides))])
    for low, high in zip(rings, rings[1:]):
        for k in range(sides):
            n = (k + 1) % sides
            corners = [low[k], low[n], high[n], high[k]]
            put_out(p, [c[0] for c in corners], [c[1] for c in corners], "coat")
    put_out(p, [c[0] for c in rings[0]], [-way] * sides, "coat")
    for s in (1, -1):
        top = Vector((SHOULDER[0] + 0.0, SHOULDER[1] - 0.02, s * 0.185 * wide))
        hand = Vector((*HAND, s * 0.27))
        elbow = (top + hand) / 2 + Vector((-0.05, -0.07, s * 0.05))
        limb(p, [top, elbow, hand], [0.062 * wide, 0.05 * wide, 0.04], p.at(7, 4), "coat")


def head(p, look):
    at = Vector((SHOULDER[0] + 0.10, SHOULDER[1] + 0.24, 0))
    limb(p, [(SHOULDER[0] + 0.03, SHOULDER[1] + 0.03, 0), tuple(at)], [0.055, 0.05], p.at(6, 4), look["skin"])
    p.ball(tuple(at), (0.095, 0.12, 0.08), p.at(10, 6), p.at(6, 4), look["skin"])
    cover = "helmet" if look["helmet"] else look["hair"]
    size = (0.135, 0.105, 0.105) if look["helmet"] else (0.112, 0.105, 0.097)
    p.ball((at.x - 0.02, at.y + 0.045, 0), size, p.at(10, 6), p.at(6, 4), cover)
    if look["hair"] == "hair-brown" and look["bag"]:
        limb(p, [(at.x - 0.10, at.y + 0.02, 0), (at.x - 0.17, at.y - 0.08, 0), (at.x - 0.17, at.y - 0.2, 0)], [0.05, 0.045, 0.015], p.at(6, 4), look["hair"])
    for s in (1, -1):
        p.ball((HAND[0] + 0.01, HAND[1] + 0.015, s * 0.275), (0.05, 0.035, 0.04), p.at(6, 4), 3, look["skin"])
    if look["bag"]:
        way = (Vector(SHOULDER) - Vector(HIP)).normalized()
        middle = Vector(HIP) + way * 0.36 - Vector((way.y, -way.x)) * 0.17
        p.ball((middle.x, middle.y, 0), (0.115, 0.2, 0.14), p.at(8, 5), p.at(5, 3), "bag")


def knee(hip, foot):
    """Where the knee is between a hip and an ankle: ahead of them."""
    out = foot - hip
    far = min(out.length, THIGH + SHIN - 1e-4)
    along = (far * far + THIGH * THIGH - SHIN * SHIN) / (2 * far)
    way = out.normalized()
    return hip + way * along + Vector((-way.y, way.x, 0)) * math.sqrt(max(THIGH * THIGH - along * along, 0))


def legs(phase):
    """Hips, legs, shoes, cranks and pedals at one of the phases of a turn; the cranks turn towards the front."""
    def build(p, _):
        sides, cell = p.at(8, 5), "denim"
        p.ball((HIP[0], HIP[1] - 0.01, 0), (0.15, 0.12, 0.165), p.at(10, 6), p.at(5, 3), cell)
        for s in (1, -1):
            turn = -2 * math.pi * phase / PHASES + (0 if s > 0 else math.pi)
            pedal = Vector((BRACKET[0] + math.cos(turn) * CRANK, BRACKET[1] + math.sin(turn) * CRANK, s * 0.13))
            # The heel lifts a little at the bottom of the turn.
            ankle = pedal + Vector((-0.10, 0.10 + 0.025 * (1 - math.sin(turn)) / 2, s * -0.01))
            hip = Vector((HIP[0] + 0.02, HIP[1] - 0.02, s * 0.09))
            bend = knee(hip, ankle)
            limb(p, [hip, (hip + bend) / 2, bend, (bend + ankle) / 2 + Vector((-0.015, 0, 0)), ankle], [0.092, 0.08, 0.062, 0.058, 0.045], sides, cell)
            toe = pedal + Vector((0.075, 0.03, 0))
            limb(p, [ankle + Vector((-0.05, -0.05, 0)), ankle + Vector((0.03, -0.02, 0)), toe], [0.04, 0.05, 0.034], p.at(6, 4), "shoe")
            p.box((pedal.x - 0.05, pedal.y - 0.012, pedal.z - 0.045), (pedal.x + 0.05, pedal.y + 0.012, pedal.z + 0.045), "black")
            p.beam((*BRACKET, s * 0.07), (pedal.x, pedal.y, s * 0.07), 0.02, 0.03, "chrome")
        return {"phases": PHASES}
    return build


def cyclist_trim(letter):
    def build(p, sources):
        p.frame = letter
        bicycle(p, sources["bicycle"])
        head(p, RIDERS[letter])
        return {"wheels": [{"at": [x, WHEEL, 0], "radius": WHEEL, "steers": x > 0} for x in AXLES], "phases": PHASES,
                "lamps": {"tail": [AXLES[1] - 0.28, 0.72, 0], "head": [AXLES[0] + 0.02, 0.98, 0]}}
    return build


def cyclist_coat(p, _):
    torso(p, 1.0)
    return {}


def cyclist_far(p, _):
    """Coat, head, legs and the two wheels, a few faces each."""
    p.level = 1
    p.ball((-0.13, 1.24, 0), (0.24, 0.32, 0.24), 6, 4, "coat")
    p.ball((SHOULDER[0] + 0.09, SHOULDER[1] + 0.26, 0), (0.12, 0.14, 0.11), 5, 3, "hair-brown")
    p.ball((-0.12, 0.72, 0), (0.2, 0.36, 0.17), 5, 3, "denim")
    for s in (1, -1):
        p.beam((SHOULDER[0], 1.36, s * 0.2), (HAND[0], HAND[1], s * 0.26), 0.09, 0.09, "coat", caps=False)
        for x in AXLES:
            put_out(p, [Vector((x + math.cos(k * math.pi / 3) * WHEEL, WHEEL + math.sin(k * math.pi / 3) * WHEEL, s * 0.02)) for k in range(6)], [Vector((0, 0, s))] * 6, "frame-black")
    p.beam((AXLES[1], WHEEL, 0), (0.3, 0.86, 0), 0.06, 0.07, "frame-black", caps=False)
    return {}


def bicycle_wheel(p, _):
    """Tyre, rim and spokes about the hub, the axle along z."""
    around = p.at(16, 10)
    for radius, thick, cell in ((WHEEL - 0.018, 0.018, "tyre"), (WHEEL - 0.045, 0.01, "chrome")):
        ring = [(math.cos(2 * math.pi * k / around) * radius, math.sin(2 * math.pi * k / around) * radius) for k in range(around)]
        for (ax, ay), (bx, by) in zip(ring, ring[1:] + ring[:1]):
            for s in (1, -1):
                a, b = Vector((ax, ay, 0)), Vector((bx, by, 0))
                grow = 1 + thick / radius
                shrink = 1 - thick / radius
                put_out(p, [a * grow, b * grow, b * shrink + Vector((0, 0, s * thick)), a * shrink + Vector((0, 0, s * thick))], [(a.normalized() * 0.6 + Vector((0, 0, s))).normalized()] * 4, cell)
    for k in range(p.at(8, 4)):
        yaw = 2 * math.pi * k / p.at(8, 4)
        way = Vector((math.cos(yaw), math.sin(yaw), 0))
        flat = Vector((-way.y, way.x, 0)) * 0.006
        for s in (1, -1):
            hub = Vector((0, 0, s * 0.03))
            put_out(p, [hub - flat, hub + flat, way * (WHEEL - 0.05) + flat, way * (WHEEL - 0.05) - flat], [Vector((0, 0, s))] * 4, "chrome")
    p.lathe((0, 0, -0.045), (0, 0, 1), [(0, 0.022), (0.09, 0.022)], 6, "chrome", True, True)
    return {"radius": WHEEL, "width": 0.09}


def lamp(p, _):
    """What shines when a lamp is on: a flat lens a metre wide and high, to be scaled, about its middle, towards +X."""
    p.ball((0, 0, 0), (0.5, 0.5, 0.5), 8, 6, "plate")
    return {}


# -- the pieces -------------------------------------------------------------------------------------------------------

BUILDERS = {}
for _name in MOTOR:
    BUILDERS[f"{_name}.paint"] = (body_piece(_name, True), MOTOR[_name]["source"])
    BUILDERS[f"{_name}.trim"] = (body_piece(_name, False), MOTOR[_name]["source"])
    BUILDERS[f"{_name}.far"] = (far_piece(_name), MOTOR[_name]["source"])
BUILDERS["wheel.car"] = (wheel_piece(0.64, 0.22), "sedan")
BUILDERS["wheel.heavy"] = (wheel_piece(0.94, 0.30), "bus")
BUILDERS["wheel.bicycle"] = (bicycle_wheel, None)
for _letter in RIDERS:
    BUILDERS[f"cyclist.trim-{_letter}"] = (cyclist_trim(_letter), "bicycle")
BUILDERS["cyclist.coat"] = (cyclist_coat, None)
for _phase in range(PHASES):
    BUILDERS[f"cyclist.legs-{_phase:02d}"] = (legs(_phase), None)
BUILDERS["cyclist.far"] = (cyclist_far, None)
BUILDERS["lamp"] = (lamp, None)
PIECES = tuple(BUILDERS)


def material(images):
    made = B["material"](images)
    made.name = MATERIAL
    return made


def build(piece, collection, level, images, path, location=(0, 0, 0), yaw=0.0):
    """One piece as one mesh object at ``location`` (glTF axes)."""
    make, source = BUILDERS[piece]
    part = B["Part"](level)
    name = piece.split(".")[0]
    given = None
    if name in MOTOR or piece in ("wheel.car", "wheel.heavy"):
        given = Source({"wheel.car": "saloon", "wheel.heavy": "bus"}.get(piece, name), path)
    elif source:
        given = {source: path}
    info = make(part, given) or {}
    loose = name in ("wheel", "lamp")
    paint = bpy.data.materials.get(MATERIAL) or material(images)
    obj = part.mesh(f"road.{piece}", paint, collection, 1.2, None if loose else 0.0)
    obj.location = C["to_blender"](location)
    obj.rotation_euler = (0, 0, math.radians(yaw))
    return obj, info


def card(collection, images):
    part = B["Part"](0)
    part.add([Vector((0, 0, 0)), Vector((1, 0, 0)), Vector((1, 1, 0)), Vector((0, 1, 0))], [Vector((0, 0, 1))] * 4, [(0, 0), (1, 0), (1, 1), (0, 1)])
    return part.mesh("road.atlas", material(images), collection, 1.0, None)


def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) != {"schemaVersion", "piece", "level"}:
        raise ValueError("road-vehicles arguments must be {schemaVersion: 1, piece, level}")
    piece = arguments["piece"]
    if piece != "atlas" and piece not in PIECES:
        raise ValueError(f"road-vehicles piece must be atlas or one of {', '.join(PIECES)}")
    if arguments["level"] not in (0, 1):
        raise ValueError("road-vehicles level must be 0 or 1")
    wanted = {"common", "base"}
    if piece != "atlas":
        wanted |= {"colour", "packed"} | ({"source"} if BUILDERS[piece][1] else set())
    if set(inputs) != wanted:
        raise ValueError(f"road-vehicles piece {piece} takes the inputs {', '.join(sorted(wanted))}")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use(inputs.load_source("common"), inputs.load_source("base"))
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    piece, level = arguments["piece"], arguments["level"]
    collection, info = bpy.context.scene.collection, {}
    if piece == "atlas":
        obj = card(collection, pages())
    else:
        images = [bpy.data.images.load(str(inputs[name])) for name in ("colour", "packed")]
        images[0].name, images[1].name = f"{MATERIAL}-colour", f"{MATERIAL}-packed"
        images[1].colorspace_settings.name = "Non-Color"
        obj, info = build(piece, collection, level, images, str(inputs["source"]) if "source" in inputs else None)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=False, export_vertex_color="MATERIAL", export_image_format="AUTO",
        export_animations=False, export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": RECIPE, "piece": piece, "level": level, "unit": "meter", "axes": "right-handed-y-up",
            "triangleCount": sum(len(polygon.vertices) - 2 for polygon in obj.data.polygons), **info}
