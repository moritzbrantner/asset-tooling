"""The wasteland kit (docs/wasteland-kit.md): survivors, vehicles, base buildings, resource sites and scenery for
Dustline, on one shared atlas (wasteland_atlas.py).

Dustline is a strategy game seen from 14 m to 210 m above, mostly 45-60 m. Shape therefore goes into silhouettes, hats
and roofs, the atlas carries seams, rust and folds, and occlusion is worked out once and kept in the vertex colours.

Authored in glTF axes: metres, +Y up, +X ahead, +Z to the right, the origin on the ground in the middle. A piece is a
few nodes: moving parts (``wheel.*``, ``gun``, a figure's limbs) turn about their own origin, and every part may have a
child ``<part>.tribe``, near white, to be multiplied by a tribe's colour, and a child ``<part>.glow`` that shines. All
variation is a SHA-256 of fixed keys.

``arguments`` are ``piece`` and ``level`` (0 full detail, 1 and 2 ``lod1`` and ``lod2``). The piece ``atlas`` is a card
that holds the painted pages; every other piece takes them back as the inputs ``colour`` and ``packed``.
"""

import math

import bpy
import numpy as np
from mathutils import Euler, Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree

RECIPE = "wasteland-kit-v1"
MATERIAL = "wasteland"
FPS = 24
LOOSE = ("junk", "leaf", "soil", "rock")

C, A = {}, {}


def use_common(namespace):
    C.update({name: namespace[name] for name in namespace["NAMES"]})


def use_atlas(namespace):
    A.update(namespace)


def between(low, high, *keys):
    return low + (high - low) * C["rnd"](*keys)


def v(*p):
    return Vector(p[0] if len(p) == 1 else p)


UP = Vector((0, 1, 0))


class Part:
    """Collects faces: corners with a normal and atlas coordinates, on a node and one of its layers."""

    def __init__(self, level):
        self.level = level
        self.faces = []  # (points, normals, uvs, node, layer)
        self.nodes = {"body": (None, Vector((0, 0, 0)))}  # name: parent, pivot
        self.node, self.layer = "body", ""
        self.frame = None  # a matrix every point goes through
        self.arm, self.size = 0.0, 1.0  # a survivor's: how far aside the arms are, and how large they are of 1.8 m

    def at(self, *values):
        """The value for this level."""
        return values[min(self.level, len(values) - 1)]

    # -- where faces go -----------------------------------------------------------------------------------------------

    def on(self, node, parent=None, pivot=None):
        """Faces from now on belong to the moving part ``node``, which turns about ``pivot``."""
        if node not in self.nodes:
            self.nodes[node] = (parent, v(pivot))
        self.node, self.layer = node, ""
        return self

    def tribe(self):
        self.layer = "tribe"
        return self

    def glow(self):
        self.layer = "glow"
        return self

    def plain(self):
        self.layer = ""
        return self

    def moved(self, x=0, y=0, z=0, yaw=0, pitch=0, roll=0, scale=1.0):
        """Everything until ``still`` is turned (yaw about Y, pitch about Z, roll about X) and put there."""
        turn = Matrix.Rotation(math.radians(yaw), 4, "Y") @ Matrix.Rotation(math.radians(pitch), 4, "Z") @ Matrix.Rotation(math.radians(roll), 4, "X")
        self.frame = Matrix.Translation((x, y, z)) @ turn @ Matrix.Scale(scale, 4)
        return self

    def still(self):
        self.frame = None
        return self

    def resize(self, node, scale):
        """Makes everything, or a node about its pivot, that much larger."""
        pivot = self.nodes[node][1] if node else Vector((0, 0, 0))
        self.faces = [([pivot + (p - pivot) * scale for p in face[0]] if node in (None, face[3]) else face[0], *face[1:]) for face in self.faces]
        if node is None:
            self.nodes = {name: (parent, at * scale) for name, (parent, at) in self.nodes.items()}
            self.size *= scale
        return self

    # -- atlas --------------------------------------------------------------------------------------------------------

    def patch(self, name):
        x, y, edge = A["swatch"](name)
        return ((x + edge / 2) / A["EDGE"], 1 - (y + edge / 2) / A["EDGE"])

    def add(self, points, normals, uvs):
        if self.frame:
            turn = self.frame.to_3x3()
            points = [self.frame @ p for p in points]
            normals = [(turn @ n).normalized() for n in normals]
        self.faces.append((points, normals, uvs, self.node, self.layer))

    def poly(self, points, cell, normals=None, turn=False, up=None):
        """A flat polygon, counter-clockwise from outside. A repeating cell is cut at its repeats, a paint is not."""
        points = [v(p) for p in points]
        normal = Vector((0, 0, 0))
        for a, b in zip(points, points[1:] + points[:1]):
            normal += a.cross(b)
        if normal.length < 1e-9:
            return
        normal.normalize()
        normals = [v(n).normalized() for n in normals] if normals else [normal] * len(points)
        if cell not in A["CELLS"] or self.level > 0:
            self.add(points, normals, [self.patch(cell)] * len(points))
            return
        px, py, width, height, metres = A["CELLS"][cell][:5]
        gutter, edge = A["GUTTER"], A["EDGE"]
        above = v(up) if up else (Vector((0, 0, -1)) if abs(normal.y) > 0.97 else UP)
        y_axis = (above - normal * above.dot(normal)).normalized()
        x_axis = y_axis.cross(normal)
        if turn:
            x_axis, y_axis = y_axis, -x_axis
        corners = [(p.dot(x_axis) / metres, p.dot(y_axis) / metres, p, n) for p, n in zip(points, normals)]
        low = [min(c[k] for c in corners) for k in (0, 1)]
        span = [max(c[k] for c in corners) - low[k] for k in (0, 1)]
        if cell in LOOSE or max(span) < 0.5:
            # What has no courses to continue, and what is small, takes a patch of its own, uncut.
            size = 1 / max(1, *span)
            shift = [C["rnd"]("patch", k, *(round(value, 2) + 0.0 for value in points[0])) * (1 - span[k] * size) for k in (0, 1)]
            corners = [((c[0] - low[0]) * size + shift[0], (c[1] - low[1]) * size + shift[1], c[2], c[3]) for c in corners]
        for column in range(math.floor(min(c[0] for c in corners) + 1e-6), math.ceil(max(c[0] for c in corners) - 1e-6)):
            strip = cut(cut(corners, 0, column, 1), 0, column + 1, -1)
            for row in range(math.floor(min(c[1] for c in corners) + 1e-6), math.ceil(max(c[1] for c in corners) - 1e-6)):
                tile = cut(cut(strip, 1, row, 1), 1, row + 1, -1)
                if len(tile) < 3:
                    continue
                uvs = []
                for s, t, _, _ in tile:
                    s, t = min(max(s - column, 0), 1), min(max(t - row, 0), 1)
                    uvs.append(((px + gutter + s * (width - 2 * gutter)) / edge, 1 - (py + gutter + (1 - t) * (height - 2 * gutter)) / edge))
                self.add([c[2] for c in tile], [c[3].normalized() for c in tile], uvs)

    def picture(self, corners, name, normals=None):
        """A decal on the quad ``corners``: bottom left, bottom right, top right, top left from outside."""
        x, y, width, height, _ = A["DECALS"][name]
        gutter, edge = A["GUTTER"], A["EDGE"]
        left, right = (x + gutter) / edge, (x + width - gutter) / edge
        top, bottom = 1 - (y + gutter) / edge, 1 - (y + height - gutter) / edge
        points = [v(p) for p in corners]
        normal = (points[1] - points[0]).cross(points[3] - points[0]).normalized()
        self.add(points, normals or [normal] * 4, [(left, bottom), (right, bottom), (right, top), (left, top)])

    def round_picture(self, middle, radius, sides, name, toward):
        """The disc in the middle of a decal, looking ``toward``."""
        px, py, width, height, _ = A["DECALS"][name]
        middle, toward = v(middle), v(toward).normalized()
        side = (UP if abs(toward.y) < 0.9 else Vector((1, 0, 0))).cross(toward).normalized()
        above = toward.cross(side)
        ways = [(math.cos(2 * math.pi * i / sides), math.sin(2 * math.pi * i / sides)) for i in range(sides)]
        u, w, reach = (px + width / 2) / A["EDGE"], 1 - (py + height / 2) / A["EDGE"], (width / 2 - A["GUTTER"]) / A["EDGE"]
        self.add([middle + (side * c + above * s) * radius for c, s in ways], [toward] * sides, [(u + c * reach, w + s * reach) for c, s in ways])

    # -- solids -------------------------------------------------------------------------------------------------------

    def box(self, low, high, cell, top=None, bottom=False, ends=None, turn=False):
        """A box between two corners; ``top`` and ``ends`` (along x) may have cells of their own."""
        (x0, y0, z0), (x1, y1, z1) = low, high
        ends = ends or cell
        self.poly([(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)], cell, turn=turn)
        self.poly([(x1, y0, z0), (x0, y0, z0), (x0, y1, z0), (x1, y1, z0)], cell, turn=turn)
        self.poly([(x1, y0, z1), (x1, y0, z0), (x1, y1, z0), (x1, y1, z1)], ends, turn=turn)
        self.poly([(x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0)], ends, turn=turn)
        self.poly([(x0, y1, z1), (x1, y1, z1), (x1, y1, z0), (x0, y1, z0)], top or cell)
        if bottom:
            self.poly([(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)], cell)

    def slab(self, middle, size, cell, yaw=0, pitch=0, roll=0, top=None, turn=False):
        """A closed box about its middle, turned."""
        before = self.frame
        self.moved(*middle, yaw, pitch, roll)
        if before:
            self.frame = before @ self.frame
        x, y, z = (value / 2 for value in size)
        self.box((-x, -y, -z), (x, y, z), cell, top=top, bottom=self.level < 2, turn=turn)
        self.frame = before

    def prism(self, profile, z0, z1, cell, side=None, tops=None):
        """``profile`` (x, y), counter-clockwise seen from +Z, drawn out from z0 to z1. ``tops`` names cells by edge."""
        self.poly([(x, y, z1) for x, y in profile], side or cell)
        self.poly([(x, y, z0) for x, y in profile[::-1]], side or cell)
        for i, ((xa, ya), (xb, yb)) in enumerate(zip(profile, profile[1:] + profile[:1])):
            self.poly([(xa, ya, z1), (xa, ya, z0), (xb, yb, z0), (xb, yb, z1)], (tops or {}).get(i, cell))

    def beam(self, a, b, wide, high, cell, up=UP, caps=True):
        """A square bar from ``a`` to ``b``."""
        a, b = v(a), v(b)
        along = (b - a).normalized()
        side = along.cross(up)
        side = side.normalized() if side.length > 1e-3 else Vector((1, 0, 0))
        above = side.cross(along)
        s, t = side * wide / 2, above * high / 2
        ring = [-s - t, s - t, s + t, -s + t]
        for i in range(4):
            j = (i + 1) % 4
            self.poly([a + ring[j], a + ring[i], b + ring[i], b + ring[j]], cell, up=along)
        if caps:
            self.poly([a + r for r in ring], cell)
            self.poly([b + r for r in ring][::-1], cell)

    def lathe(self, a, b, profile, sides, cell, first=False, last=False, phase=0.0):
        """Rings along ``a`` to ``b``: ``profile`` is (metres along, radius) or (metres along, radius, cell)."""
        a, along = v(a), (v(b) - v(a)).normalized()
        side = along.cross(UP if abs(along.y) < 0.9 else Vector((1, 0, 0))).normalized()
        above = side.cross(along)
        ways = [side * math.cos(phase + 2 * math.pi * i / sides) + above * math.sin(phase + 2 * math.pi * i / sides) for i in range(sides)]
        for ring, after in zip(profile, profile[1:]):
            (t0, r0), (t1, r1) = ring[:2], after[:2]
            if abs(t1 - t0) < 1e-6 and abs(r1 - r0) < 1e-6:
                continue
            slope = along * (r0 - r1)
            use = after[2] if len(after) > 2 else cell
            for i in range(sides):
                j = (i + 1) % sides
                corners, normals = [], []
                for way, t, r in ((ways[i], t0, r0), (ways[j], t0, r0), (ways[j], t1, r1), (ways[i], t1, r1)):
                    corners.append(a + along * t + way * r)
                    normals.append(way * (t1 - t0) + slope)
                corners, normals = corners[::-1], normals[::-1]
                if r1 < 1e-6:
                    corners, normals = [corners[0], corners[2], corners[3]], [normals[0], normals[2], normals[3]]
                elif r0 < 1e-6:
                    corners, normals = corners[:3], normals[:3]
                self.poly(corners, use, normals if sides > 5 else None, up=along if abs(along.y) > 0.5 else None)
        for wanted, ring, turn in ((first, profile[0], True), (last, profile[-1], False)):
            if wanted and ring[1] > 1e-6:
                circle = [a + along * ring[0] + way * ring[1] for way in ways]
                self.poly(circle if turn else circle[::-1], wanted if isinstance(wanted, str) else (ring[2] if len(ring) > 2 else cell))

    def tube(self, a, b, radius, sides, cell, caps=False):
        length = (v(b) - v(a)).length
        self.lathe(a, b, [(0, radius), (length, radius)], sides, cell, first=caps, last=caps)

    def pipe(self, points, radius, cell, sides=(6, 4, 3)):
        for a, b in zip(points, points[1:]):
            self.tube(a, b, radius, self.at(*sides), cell)

    def loft(self, rings, sides, cell, first=False, last=False, phase=0.0):
        """Smooth skin over level ellipses from below to above: (y, x, z, half x, half z[, cell])."""
        ways = [(math.cos(phase + 2 * math.pi * i / sides), math.sin(phase + 2 * math.pi * i / sides)) for i in range(sides)]
        point = lambda ring, way: Vector((ring[1] + ring[3] * way[0], ring[0], ring[2] + ring[4] * way[1]))

        def normal(k, way):
            low, high = rings[max(k - 1, 0)], rings[min(k + 1, len(rings) - 1)]
            rise = high[0] - low[0]
            out = Vector((way[0] / max(rings[k][3], 1e-3), 0, way[1] / max(rings[k][4], 1e-3))).normalized()
            shrink = (point(low, way) - point(high, way)).dot(out)
            return (out * max(rise, 1e-4) + UP * shrink).normalized()

        for k, (low, high) in enumerate(zip(rings, rings[1:])):
            use = high[5] if len(high) > 5 else cell
            for i in range(sides):
                j = (i + 1) % sides
                a, b = ways[i], ways[j]
                corners = [(point(low, b), normal(k, b)), (point(low, a), normal(k, a)), (point(high, a), normal(k + 1, a)), (point(high, b), normal(k + 1, b))]
                kept = []
                for corner in corners:
                    if not kept or all((corner[0] - other[0]).length > 1e-5 for other in kept):
                        kept.append(corner)
                if len(kept) > 2:
                    self.poly([c[0] for c in kept], use, [c[1] for c in kept])
        for wanted, ring, turn in ((first, rings[0], False), (last, rings[-1], True)):
            if wanted:
                circle = [point(ring, way) for way in ways]
                self.poly(circle[::-1] if turn else circle, wanted if isinstance(wanted, str) else cell)

    def lump(self, middle, radii, sides, rings, cell, key, rough=0.2, sink=-0.35, flat=True):
        """A stone: an uneven ellipsoid whose foot is cut off ``sink`` of its height below the middle."""
        def corner(i, j):
            pitch = -math.pi / 2 + math.pi * j / rings
            yaw = 2 * math.pi * (i % sides + 0.5 * (j % 2)) / sides
            size = 1 + (between(-rough, rough, key, i % sides, j) if 0 < j < rings else between(-rough, 0, key, "pole", j))
            way = Vector((math.cos(pitch) * math.cos(yaw), math.sin(pitch), math.cos(pitch) * math.sin(yaw)))
            # Squarer than a ball: stones here break along planes.
            hard = max(abs(way.x), abs(way.y), abs(way.z))
            way = way * (0.72 + 0.28 / hard) * size
            way.y = max(way.y, sink)
            return v(middle) + Vector((way.x * radii[0], way.y * radii[1], way.z * radii[2]))

        for j in range(rings):
            for i in range(sides):
                a, b, c, d = corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)
                for face in (((a, b, c), (a, c, d)) if j % 2 else ((a, b, d), (b, c, d))):
                    if (face[1] - face[0]).cross(face[2] - face[0]).length < 1e-6:
                        continue
                    soft = None if flat else [(p - v(middle)).normalized() for p in face][::-1]
                    self.poly(face[::-1], cell, soft)

    def sheet(self, make, columns, rows, cell, thick=0.0):
        """A bent sheet: ``make(s, t)`` for s and t from 0 to 1, s to the right and t away from who sees its top."""
        grid = [[v(make(i / columns, j / rows)) for j in range(rows + 1)] for i in range(columns + 1)]
        for i in range(columns):
            for j in range(rows):
                a, b, c, d = grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]
                self.poly([a, b, c], cell)
                self.poly([a, c, d], cell)
                if thick:
                    down = Vector((0, -thick, 0))
                    self.poly([a + down, c + down, b + down], cell)
                    self.poly([a + down, d + down, c + down], cell)
        if thick:
            down = Vector((0, -thick, 0))
            rim = [grid[i][0] for i in range(columns + 1)] + [grid[columns][j] for j in range(1, rows + 1)] + [grid[i][rows] for i in range(columns - 1, -1, -1)] + [grid[0][j] for j in range(rows - 1, 0, -1)]
            for a, b in zip(rim, rim[1:] + rim[:1]):
                self.poly([a + down, b + down, b, a], cell)

    def onto(self, x, y, z, face, wide, high, name, off=0.04):
        """A door or window on a wall that looks to ``face``, its lower middle at x, y, z."""
        side = {"+z": (1, 0, 0), "-z": (-1, 0, 0), "+x": (0, 0, -1), "-x": (0, 0, 1)}[face]
        out = {"+z": (0, 0, 1), "-z": (0, 0, -1), "+x": (1, 0, 0), "-x": (-1, 0, 0)}[face]
        middle, side = v(x, y, z) + v(out) * off, v(side) * wide / 2
        corners = [middle - side, middle + side, middle + side + UP * high, middle - side + UP * high]
        if name in A["DECALS"]:
            self.picture(corners, name)
        else:
            self.poly(corners, name)

    # -- the meshes ---------------------------------------------------------------------------------------------------

    def occlusion(self, reach, ground):
        """How open each corner is to the sky, from fixed directions against the piece itself and the ground."""
        points, polygons = [], []
        for face, *_ in self.faces:
            polygons.append(tuple(range(len(points), len(points) + len(face))))
            points += face
        if ground is not None:
            first = len(points)
            points += [Vector((-90, ground, -90)), Vector((-90, ground, 90)), Vector((90, ground, 90)), Vector((90, ground, -90))]
            polygons.append((first, first + 1, first + 2, first + 3))
        tree = BVHTree.FromPolygons(points, polygons)
        count, golden = 24, math.pi * (3 - math.sqrt(5))
        known, open_to = {}, []
        near = min(0.05, reach * 0.02)
        for face, normals, _, _, layer in self.faces:
            if layer == "glow":
                open_to.append([1.0] * len(face))
                continue
            middle = sum(face, Vector()) / len(face)
            corners = []
            for point, normal in zip(face, normals):
                key = tuple(round(value, 2) for value in (*point, *normal, *(middle - point).normalized()))
                if key not in known:
                    inward = middle - point
                    start = point + normal * near + inward * min(0.35, 4 * near / max(inward.length, 1e-6))
                    if ground is not None:
                        start.y = max(start.y, ground + near)
                    side = normal.orthogonal().normalized()
                    other = normal.cross(side)
                    lit = 0.0
                    for i in range(count):
                        height = math.sqrt((i + 0.5) / count)
                        flat, yaw = math.sqrt(1 - height * height), golden * i
                        way = normal * height + (side * math.cos(yaw) + other * math.sin(yaw)) * flat
                        _, _, index, hit = tree.ray_cast(start, way, reach)
                        if hit is None:
                            lit += 1.0
                        else:
                            # Open ground throws light back; a wall close by does not.
                            back = 0.5 if index == len(self.faces) else 0.0
                            lit += back + (0.85 - back) * min(1.0, hit / reach)
                    known[key] = lit / count
                corners.append(known[key])
            open_to.append(corners)
        return open_to

    def objects(self, name, material, collection, reach, ground):
        """An object for every node and layer; returns the root."""
        shade = self.occlusion(reach, ground)
        root = bpy.data.objects.new(name, None)
        collection.objects.link(root)
        made = {}
        for node, (parent, pivot) in self.nodes.items():
            for layer in ("", "tribe", "glow"):
                chosen = [i for i, face in enumerate(self.faces) if face[3] == node and face[4] == layer]
                if not chosen and layer:
                    continue
                full = f"{node}.{layer}" if layer else node
                mesh = self.mesh(full, chosen, shade, pivot, material) if chosen else None
                obj = bpy.data.objects.new(full, mesh)
                obj.rotation_mode = "QUATERNION"
                collection.objects.link(obj)
                if layer:
                    obj.parent = made[node]
                else:
                    made[node] = obj
                    above = self.nodes[parent][1] if parent else Vector((0, 0, 0))
                    obj.parent = made[parent] if parent else root
                    obj.location = C["to_blender"](pivot - above)
        return root, made

    def mesh(self, name, chosen, shade, pivot, material):
        points, polygons, normals, uvs, colours, index, seen = [], [], [], [], [], {}, set()
        for i in chosen:
            face, around, places, _, layer = self.faces[i]
            corners = []
            for p in face:
                p = C["to_blender"](p - pivot)
                key = tuple(round(value, 5) for value in p)
                if key not in index:
                    index[key] = len(points)
                    points.append(p)
                corners.append(index[key])
            if len(set(corners)) < 3 or len(set(corners)) < len(corners):
                continue
            if frozenset(corners) in seen:
                # The back of a thin sheet needs corners of its own: on shared ones Blender turns it to the front.
                corners = list(range(len(points), len(points) + len(corners)))
                points += [points[index[tuple(round(value, 5) for value in C["to_blender"](p - pivot))]] for p in face]
            seen.add(frozenset(corners))
            polygons.append(tuple(corners))
            normals += [C["to_blender"](n) for n in around]
            uvs += places
            colours += [1.0 if layer == "glow" else 0.34 + 0.66 * light for light in shade[i]]
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(points, [], polygons)
        mesh.materials.append(material)
        layer = mesh.uv_layers.new(name="UVMap")
        layer.data.foreach_set("uv", np.array(uvs, np.float32).ravel())
        colour = mesh.color_attributes.new("Color", "BYTE_COLOR", "CORNER")
        linear = np.repeat(np.array(colours, np.float32)[:, None], 4, 1)
        linear[:, 3] = 1
        colour.data.foreach_set("color", linear.ravel())
        mesh.color_attributes.active_color = colour
        mesh.normals_split_custom_set([tuple(n) for n in normals])
        return mesh


def cut(corners, axis, at, side):
    """The part of a polygon of (s, t, point, normal) on one side of a line."""
    kept = []
    for index, here in enumerate(corners):
        after = corners[(index + 1) % len(corners)]
        inside, following = side * (here[axis] - at) >= -1e-7, side * (after[axis] - at) >= -1e-7
        if inside:
            kept.append(here)
        if inside != following and abs(after[axis] - here[axis]) > 1e-9:
            share = (at - here[axis]) / (after[axis] - here[axis])
            if 1e-6 < share < 1 - 1e-6:
                kept.append(tuple(a + (b - a) * share for a, b in zip(here, after)))
    return kept


# -- survivors --------------------------------------------------------------------------------------------------------

HIP, KNEE, ANKLE, WAIST, NECK = 0.94, 0.50, 0.09, 0.98, 1.50
SHOULDER, ELBOW, WRIST = 1.42, 1.13, 0.87
LEG = 0.105  # sideways

TRADES = ("hand", "soldier", "farmer", "driver", "mechanic", "medic", "scout")
SEXES = ("woman", "man")
# coat, legs, sleeves
CLOTHES = {
    "hand": ("cloth", "brown-cloth", "grey-cloth"),
    "soldier": ("slate-cloth", "slate-cloth", "slate-cloth"),
    "farmer": ("green-cloth", "brown-cloth", "pale-cloth"),
    "driver": ("leather", "slate-cloth", "leather"),
    "mechanic": ("ochre-cloth", "ochre-cloth", "grey-cloth"),
    "medic": ("pale-cloth", "grey-cloth", "pale-cloth"),
    "scout": ("sand", "olive", "brown-cloth"),
    "girl": ("madder-cloth", "skin-1", "pale-cloth"),
    "boy": ("ochre-cloth", "brown-cloth", "pale-cloth"),
}
# What tells a woman from a man from above, whatever they do: she has long hair and something wide from the waist down,
# he has broad shoulders, a beard and two legs. Shoulders, waist, hips, half the distance of the arms, height.
SHAPES = {
    "woman": (0.87, 0.86, 1.08, 0.208, 0.945), "man": (1.13, 1.06, 0.97, 0.262, 1.02),
    "girl": (0.86, 0.95, 1.0, 0.205, 1.0), "boy": (0.95, 1.0, 0.95, 0.225, 1.0),
}
# skin, hair
LOOKS = {
    ("woman", "hand"): ("skin-1", "hair-red"), ("man", "hand"): ("skin-2", "hair-1"),
    ("woman", "soldier"): ("skin-2", "hair-fair"), ("man", "soldier"): ("skin-1", "hair-1"),
    ("woman", "farmer"): ("skin-1", "hair-fair"), ("man", "farmer"): ("skin-1", "hair-2"),
    ("woman", "driver"): ("skin-1", "hair-fair"), ("man", "driver"): ("skin-2", "hair-1"),
    ("woman", "mechanic"): ("skin-2", "hair-red"), ("man", "mechanic"): ("skin-1", "hair-1"),
    ("woman", "medic"): ("skin-2", "hair-1"), ("man", "medic"): ("skin-1", "hair-2"),
    ("woman", "scout"): ("skin-1", "hair-red"), ("man", "scout"): ("skin-2", "hair-1"),
    ("girl", "child"): ("skin-1", "hair-fair"), ("boy", "child"): ("skin-2", "hair-1"),
    ("girl", "youth"): ("skin-2", "hair-red"), ("boy", "youth"): ("skin-1", "hair-1"),
}
# How far down a skirt or a coat reaches, and how wide it is there (ahead, sideways).
SKIRTS = {
    ("woman", "hand"): (0.40, 0.25, 0.30), ("woman", "farmer"): (0.34, 0.26, 0.31), ("woman", "medic"): (0.36, 0.25, 0.30),
    ("woman", "driver"): (0.42, 0.25, 0.31), ("woman", "mechanic"): (0.58, 0.22, 0.29), ("woman", "soldier"): (0.62, 0.21, 0.285),
    ("woman", "scout"): (0.52, 0.22, 0.28), ("man", "driver"): (0.80, 0.17, 0.215), ("man", "medic"): (0.80, 0.17, 0.21),
    ("girl", "child"): (0.44, 0.27, 0.31), ("girl", "youth"): (0.40, 0.24, 0.28),
}
SKIRT_CLOTH = {"hand": "madder-cloth", "mechanic": "leather", "soldier": "armour", "child": "madder-cloth", "youth": "madder-cloth"}
# Children: how tall they are, and how large their heads and how short their legs are for that.
AGES = {"child": (0.62, 1.42), "youth": (0.82, 1.18)}


def person(p, trade, sex):
    """Somebody standing with hanging arms; limbs are nodes that turn at their joints."""
    young = trade in AGES
    skin, hair = LOOKS[(sex, trade)]
    coat, trousers, sleeve = CLOTHES[sex if young else trade]
    wide, waist, hip, p.arm, tall = SHAPES[sex]
    few, limb = p.at(10, 6, 4), p.at(8, 4, 3)
    turn = math.pi / 4 if few == 4 else 0.0
    bare = skin if young else trousers
    p.nodes = {"hips": (None, v(0, HIP, 0))}
    p.on("hips", None, (0, HIP, 0))
    p.loft([(0.86, 0, 0, 0.115, 0.165 * hip), (0.95, 0, 0, 0.135 * waist, 0.185 * hip), (1.03, 0, 0, 0.12 * waist, 0.165 * waist)], few, trousers, first=p.level < 1, phase=turn)
    if (sex, trade) in SKIRTS:
        low, ahead, aside = SKIRTS[(sex, trade)]
        cloth = SKIRT_CLOTH.get(trade, coat)
        rings = [(low, -0.015, 0, ahead, aside), ((low + 1.0) / 2, -0.005, 0, (ahead + 0.14) / 2, (aside + 0.17) / 2 * 1.04), (1.04, 0, 0, 0.128 * waist, 0.178 * waist)]
        p.loft(rings if p.level < 2 else rings[::2], few, cloth, phase=turn)
        if p.level < 1:
            # Its inside, for who walks away from the camera lifts it.
            p.loft([(low + 0.001, -0.015, 0, ahead * 0.55, aside * 0.55), (low, -0.015, 0, ahead, aside)], few, "black", phase=turn)
    for name, side in (("l", -1), ("r", 1)):
        z = side * LEG
        p.on(f"thigh.{name}", "hips", (0, HIP, z))
        p.loft([(KNEE - 0.03, 0.01, z, 0.065, 0.065), (0.72, 0, z, 0.085, 0.082), (HIP + 0.02, 0, z * 0.95, 0.1, 0.09)] if p.level < 2
               else [(KNEE - 0.03, 0, z, 0.075, 0.075), (HIP, 0, z, 0.11, 0.1)], limb, trousers)
        if trade == "soldier" and p.level < 1:
            p.box((0.03, KNEE - 0.04, z - 0.06), (0.1, KNEE + 0.1, z + 0.06), "armour")
        p.on(f"shin.{name}", f"thigh.{name}", (0, KNEE, z))
        if p.level < 2:
            p.loft([(0.26, -0.01, z, 0.062, 0.062, bare if young else "boot"), (0.40, -0.01, z, 0.07, 0.068, bare if young else "boot"), (KNEE + 0.03, 0.0, z, 0.063, 0.063, bare)][::p.at(1, 2)], limb, bare)
            p.loft([(0.0, 0.045, z, 0.135, 0.062), (0.07, 0.045, z, 0.13, 0.06), (0.13, 0.0, z, 0.075, 0.06), (0.27, -0.01, z, 0.068, 0.066)][::p.at(1, 3)], limb, "boot", first=p.level < 1)
        else:
            p.box((-0.07, 0, z - 0.06), (0.15, 0.1, z + 0.06), "boot")
            p.loft([(0.05, 0, z, 0.07, 0.07), (KNEE, 0, z, 0.075, 0.075)], limb, bare if young else "boot")

    # The trunk.
    p.on("chest", "hips", (0, WAIST, 0))
    if p.level < 2:
        p.loft([(0.97, 0, 0, 0.115 * waist, 0.165 * waist), (1.12, 0.005, 0, 0.13 * waist, 0.18 * waist), (1.28, 0.012, 0, 0.145, 0.205 * wide),
                (1.41, 0, 0, 0.125, 0.20 * wide), (1.49, -0.005, 0, 0.07, 0.10)][::p.at(1, 2)], few, coat, phase=turn)
    if p.level < 1:
        p.loft([(1.46, 0, 0, 0.055, 0.055, skin), (1.56, 0.01, 0, 0.052, 0.052, skin)], limb, skin)
    if p.level > 1:
        p.loft([(0.97, 0, 0, 0.14, 0.19 * waist), (1.42, 0, 0, 0.16, 0.25 * wide), (1.52, 0, 0, 0.06, 0.08)], few, coat, phase=turn)
    # The colour of the tribe lies on the shoulders, where it is seen from above.
    if trade != "soldier":
        p.tribe()
        rim = (0.29 if trade == "driver" else 0.275) * wide
        p.loft([(1.335, 0, 0, 0.20, rim), (1.43, 0, 0, 0.155, 0.235 * wide), (1.50, 0, 0, 0.10, 0.125)] if p.level < 2 else [(1.34, 0, 0, 0.24, 0.33 * wide), (1.51, 0, 0, 0.1, 0.13)], few, "flag", phase=turn, last=p.level > 0)
        p.plain()
    if sex == "woman":
        # Only while she expects a child: a game leaves this node out otherwise.
        p.on("belly", "chest", (0.08, 1.08, 0))
        cloth = {"soldier": "slate-cloth"}.get(trade, coat)
        rings = [(0.90, 0.06, 0, 0.09, 0.10), (1.00, 0.10, 0, 0.165, 0.165), (1.10, 0.10, 0, 0.18, 0.175), (1.22, 0.07, 0, 0.12, 0.13), (1.28, 0.05, 0, 0.05, 0.07)]
        p.loft(rings if p.level < 1 else rings[::2], few, cloth, phase=turn)
        p.on("chest")

    # Arms.
    for name, side in (("l", -1), ("r", 1)):
        z = side * p.arm
        thick = 0.88 if sex != "man" else 1.12
        p.on(f"arm.{name}", "chest", (0, SHOULDER, z))
        p.loft([(ELBOW - 0.02, 0, z, 0.047 * thick, 0.047 * thick), (1.30, 0, z, 0.06 * thick, 0.058 * thick), (SHOULDER + 0.03, 0, z * 0.95, 0.058 * thick, 0.055 * thick)] if p.level < 2
               else [(ELBOW - 0.02, 0, z, 0.06, 0.06), (SHOULDER + 0.03, 0, z, 0.07, 0.07)], limb, sleeve, last=p.level < 1)
        if trade == "soldier":
            p.tribe()
            big = 1.18 if sex == "man" else 0.92
            p.loft([(1.30, 0, z * 1.12, 0.10 * big, 0.075 * big), (1.41, 0, z * 1.12, 0.095 * big, 0.075 * big), (1.485, 0, z * 1.0, 0.05, 0.05)] if p.level < 2
                   else [(1.29, 0, z * 1.1, 0.11, 0.09), (1.48, 0, z, 0.06, 0.05)], limb, "flag", last=True)
            p.plain()
        p.on(f"hand.{name}", f"arm.{name}", (0, ELBOW, z))
        glove = "boot" if trade in ("soldier", "driver", "mechanic") else skin
        if p.level < 2:
            p.loft([(WRIST, 0.01, z, 0.036, 0.036, sleeve), *([(0.99, 0.005, z, 0.046, 0.046)] if p.level < 1 else []), (ELBOW + 0.03, 0, z, 0.046, 0.046)], limb, sleeve)
            p.loft([(0.755, 0.02, z, 0.022, 0.018), (0.80, 0.015, z, 0.045, 0.028), (WRIST + 0.01, 0.01, z, 0.036, 0.03)][p.at(0, 1):], p.at(6, 3), glove, first=True)
        else:
            p.loft([(0.78, 0, z, 0.05, 0.05), (ELBOW, 0, z, 0.055, 0.055)], limb, sleeve)

    # The head.
    p.on("head", "chest", (0, NECK, 0))
    if p.level < 2:
        p.loft([(1.535, 0.015, 0, 0.06, 0.055), (1.575, 0.02, 0, 0.09, 0.075), (1.65, 0.01, 0, 0.102, 0.085), (1.73, 0.0, 0, 0.10, 0.084), (1.785, -0.005, 0, 0.06, 0.055)][::p.at(1, 2)], few, skin, first=p.level < 1, last=True)
        if p.level < 1:
            p.picture([(0.112, 1.56, 0.062), (0.112, 1.56, -0.062), (0.112, 1.70, -0.062), (0.112, 1.70, 0.062)], "face") if skin == "skin-1" else None
            p.box((0.09, 1.60, -0.014), (0.135, 1.655, 0.014), skin)
    else:
        # Everybody has hair or a hat over the crown.
        p.loft([(1.53, 0.01, 0, 0.08, 0.07), (1.79, 0, 0, 0.10, 0.085)], few, skin)
    if sex == "man":
        beard(p, few, hair, long=trade in ("hand", "farmer", "scout"))
    if sex in ("woman", "girl"):
        tresses(p, trade, hair)
    p.on("head")
    GEAR[trade](p, sex, few, limb, hair)
    if young:
        tall, large = AGES[trade]
        p.resize("head", large)
    p.resize(None, tall)
    clips = clips_of(trade)
    strides = {name: round(metres * tall, 4) for name, metres in STRIDE.items() if name in clips}
    info = {"height": round(1.8 * tall, 3), "stride": strides, "clips": {name: {"seconds": round(clip[0], 4), "loops": clip[1]} for name, clip in clips.items()}}
    return {**info, "expecting": ["belly"]} if sex == "woman" else info


def beard(p, few, hair, long=False):
    low = 1.44 if long else 1.52
    p.loft([(low, 0.085, 0, 0.03, 0.03), (1.56, 0.055, 0, 0.085, 0.082), (1.625, 0.03, 0, 0.092, 0.091)][::p.at(1, 1, 2)], few, hair, first=p.level < 2)


def tresses(p, trade, hair):
    """Long hair where it is seen from above and behind: a tail, two braids, or a knot over a pack."""
    sides = p.at(6, 4, 3)
    p.on("head")
    if trade in ("hand", "mechanic", "medic"):
        # Under a medic's cap it sits in the neck.
        p.lump((-0.105, 1.66 if trade == "medic" else 1.79, 0), (0.105, 0.10, 0.115), p.at(7, 5, 4), p.at(4, 3, 2), hair, "knot", rough=0.05, sink=-1, flat=p.level > 0)
        for side in (-1, 1) if p.level < 2 else ():
            p.lathe((-0.02, 1.60, side * 0.10), (-0.05, 1.36, side * 0.14), [(0, 0.035), (0.12, 0.032), (0.24, 0.01)][::p.at(1, 2)], sides, hair)
    elif trade in ("farmer", "child", "youth"):
        for side in (-1, 1):
            p.lathe((-0.05, 1.68, side * 0.09), (0.03 if trade == "farmer" else -0.10, 1.22, side * 0.20), [(0, 0.03), (0.10, 0.045), (0.36, 0.04), (0.48, 0.012)][::p.at(1, 3)], sides, hair)
    else:
        # A tail that stands off, over whatever is worn on the back.
        p.lathe((-0.07, 1.74, 0), (-0.27, 1.55, 0), [(0, 0.035), (0.12, 0.062), (0.276, 0.058)][::p.at(1, 2)], sides, hair, first=True)
        p.lathe((-0.265, 1.56, 0), (-0.32, 1.08, 0), [(0, 0.06), (0.28, 0.055), (0.48, 0.012)][::p.at(1, 2)], sides, hair)


def crop(p, few, hair, long=False):
    """Hair on a bare head."""
    p.loft([(1.60 if long else 1.655, -0.045, 0, 0.075, 0.092), (1.72, -0.018, 0, 0.105, 0.098), (1.79, -0.012, 0, 0.09, 0.08), (1.825, -0.015, 0, 0.03, 0.03)], few, hair, last=True)


def pack(p, x0, x1, y0, y1, half, cell):
    p.box((x0, y0, -half), (x1, y1, half), cell, bottom=p.level < 2)


def gear_hand(p, sex, few, limb, hair):
    if p.level < 2:
        crop(p, few, hair, long=sex == "woman")
    else:
        p.loft([(1.68, -0.02, 0, 0.11, 0.1), (1.83, -0.01, 0, 0.06, 0.06)], few, hair, last=True)
    # A carrying frame with a bedroll, and a bag at the hip.
    p.on("chest")
    if p.level < 1:
        for z in (-0.13, 0.13):
            p.beam((-0.17, 1.02, z), (-0.19, 1.56, z), 0.03, 0.03, "dark-steel")
        for y in (1.08, 1.30, 1.52):
            p.beam((-0.18, y, -0.15), (-0.18, y, 0.15), 0.025, 0.025, "dark-steel")
        p.tube((-0.25, 1.13, -0.21), (-0.25, 1.13, 0.21), 0.075, 8, "tarp", caps="olive")
        p.beam((0.13, 1.38, 0.13), (0.10, 1.02, -0.16), 0.045, 0.012, "leather", up=(1, 0, 0))
        p.box((-0.07, 0.86, 0.17), (0.09, 1.02, 0.25), "leather", bottom=True)
    else:
        p.box((-0.30, 1.05, -0.2), (-0.15, 1.5 if p.level < 2 else 1.4, 0.2), "olive")


def gear_soldier(p, sex, few, limb, hair):
    # A helmet of beaten plate with a lit visor.
    if p.level < 2:
        p.loft([(1.625, -0.02, 0, 0.128, 0.118), (1.70, -0.01, 0, 0.128, 0.115), (1.79, -0.01, 0, 0.105, 0.095), (1.845, -0.015, 0, 0.045, 0.04)], few, "dark-steel", last=True)
        p.box((0.02, 1.695, -0.118), (0.155, 1.72, 0.118), "iron", bottom=True)
        p.glow().box((0.10, 1.645, -0.075), (0.124, 1.685, 0.075), "lamp-cold")
        p.tribe().box((-0.137, 1.68, -0.03), (0.085, 1.852, 0.03), "flag-plain")
        p.plain()
    else:
        p.loft([(1.62, 0, 0, 0.13, 0.12), (1.85, 0, 0, 0.07, 0.06)], few, "dark-steel", last=True)
    p.on("chest")
    p.loft([(1.05, 0.005, 0, 0.15, 0.20), (1.24, 0.012, 0, 0.17, 0.225), (1.40, 0.0, 0, 0.14, 0.18)], few, "armour", last=True)
    if p.level < 1:
        p.picture([(0.186, 1.08, 0.12), (0.186, 1.08, -0.12), (0.176, 1.36, -0.12), (0.176, 1.36, 0.12)], "vest")
        for z in (-0.12, 0.0, 0.12):
            p.box((0.10, 0.98, z - 0.045), (0.17, 1.09, z + 0.045), "olive", bottom=True)
    # A cloth of the tribe down the back, and a small pack under it.
    p.box((-0.26, 1.06, -0.13), (-0.14, 1.36, 0.13), "slate-cloth", bottom=p.level < 1)
    p.tribe().poly([(-0.265, 0.92, -0.15), (-0.265, 0.92, 0.15), (-0.17, 1.44, 0.17), (-0.17, 1.44, -0.17)][::-1], "flag")
    p.poly([(-0.265, 0.92, -0.15), (-0.265, 0.92, 0.15), (-0.17, 1.44, 0.17), (-0.17, 1.44, -0.17)], "flag")
    p.plain()
    rifle(p)


def rifle(p):
    """Held in the right hand; the muzzle points down along the forearm, so that raised arms aim it."""
    p.on("rifle", "hand.r", (0.03, 0.80, p.arm))
    z, y = p.arm, 0.80
    if p.level < 2:
        p.box((-0.02, y - 0.16, z - 0.022), (0.075, y + 0.14, z + 0.022), "iron", bottom=True)
        p.box((-0.015, y + 0.12, z - 0.02), (0.055, y + 0.36, z + 0.02), "wood" if p.level else "rusty")
        p.tube((0.045, y - 0.14, z), (0.045, y - 0.62, z), 0.014, p.at(6, 3), "dark-steel", caps=True)
        p.box((-0.09, y - 0.09, z - 0.016), (-0.01, y - 0.02, z + 0.016), "black", bottom=True)
        if p.level < 1:
            p.tube((0.10, y - 0.10, z), (0.10, y + 0.08, z), 0.02, 6, "dark-steel", caps=True)
    else:
        p.box((-0.02, y - 0.55, z - 0.025), (0.06, y + 0.3, z + 0.025), "iron")


def gear_farmer(p, sex, few, limb, hair):
    # A wide hat, woven from stripped cable.
    if p.level < 1:
        crop(p, few, hair, long=True)
    n = p.at(14, 8, 5)
    p.loft([(1.715, 0, 0, 0.33, 0.33), (1.735, 0, 0, 0.33, 0.33), (1.775, 0, 0, 0.14, 0.13), (1.88, 0, 0, 0.10, 0.09), (1.90, 0, 0, 0.05, 0.045)] if p.level < 2
           else [(1.72, 0, 0, 0.33, 0.33), (1.88, 0, 0, 0.1, 0.1)], n, "straw", first="straw", last=True)
    if p.level < 2:
        p.tribe().loft([(1.772, 0, 0, 0.148, 0.138), (1.815, 0, 0, 0.132, 0.122)], n, "flag")
        p.plain()
    p.on("chest")
    if p.level < 1:
        # An apron and a seed bag.
        waist, low, out = (0.152, 0.56, 0.240) if sex == "woman" else (0.150, 0.74, 0.150)
        p.poly([(waist, 1.02, 0.13), (waist, 1.02, -0.13), (0.160, 1.26, -0.10), (0.160, 1.26, 0.10)], "tarp")
        p.poly([(out, low, 0.15), (out, low, -0.15), (waist, 1.02, -0.13), (waist, 1.02, 0.13)], "tarp")
        p.box((-0.10, 0.92, -0.27), (0.08, 1.06, -0.17), "pale-cloth", bottom=True)
        p.beam((0.12, 1.34, 0.12), (0.06, 1.04, -0.18), 0.04, 0.012, "leather", up=(1, 0, 0))
    hoe(p)


def hoe(p):
    p.on("tool", "hand.r", (0.03, 0.80, p.arm))
    z, y = p.arm, 0.80
    p.tube((0.03, y - 0.70, z), (0.03, y + 0.60, z), 0.016, p.at(5, 3, 3), "wood")
    p.box((0.03, y - 0.74, z - 0.075), (0.17, y - 0.70, z + 0.075), "steel", bottom=True)


def gear_driver(p, sex, few, limb, hair):
    # A leather cap, goggles pushed up, a long coat and a scarf in the wind.
    p.loft([(1.60, -0.03, 0, 0.10, 0.10), (1.70, -0.012, 0, 0.115, 0.102), (1.78, -0.008, 0, 0.09, 0.08), (1.82, -0.01, 0, 0.03, 0.03)] if p.level < 2
           else [(1.62, 0, 0, 0.12, 0.11), (1.82, 0, 0, 0.06, 0.06)], few, "leather", last=True)
    if p.level < 2:
        p.box((0.075, 1.715, -0.085), (0.122, 1.76, 0.085), "black", bottom=True)
        p.glow()
        for z in (-0.042, 0.042):
            p.box((0.12, 1.72, z - 0.03), (0.132, 1.757, z + 0.03), "lamp-warm")
        p.plain()
    p.on("chest")
    p.tribe()
    p.sheet(lambda s, t: (-0.12 - 0.20 * t - 0.03 * math.sin(4 * t), 1.47 - 0.50 * t, 0.12 - 0.22 * s), 1, p.at(4, 2, 1), "flag", thick=0.02)
    p.plain()


def gear_mechanic(p, sex, few, limb, hair):
    # A welding mask pushed up over the brow, a belt of tools and a pack with an arm and a lamp.
    if p.level < 2:
        p.loft([(1.655, -0.02, 0, 0.108, 0.10), (1.76, -0.01, 0, 0.10, 0.092), (1.81, -0.01, 0, 0.05, 0.045)], few, "grey-cloth", last=True)
        p.slab((0.085, 1.80, 0), (0.17, 0.05, 0.17), "yellow", pitch=24)
        if p.level < 1:
            p.slab((0.10, 1.83, 0), (0.05, 0.03, 0.11), "glass", pitch=24)
    else:
        p.loft([(1.66, 0, 0, 0.11, 0.1), (1.84, 0, 0, 0.1, 0.09)], few, "yellow", last=True)
    p.on("hips")
    if p.level < 2:
        p.loft([(0.965, 0, 0, 0.148, 0.198), (1.04, 0, 0, 0.142, 0.188)], few, "leather")
    if p.level < 1:
        for side in (-1, 1):
            z = side * 0.20
            corners = [(-0.10, 0.82, z), (0.10, 0.82, z), (0.10, 0.99, z), (-0.10, 0.99, z)]
            p.picture(corners if side > 0 else [corners[1], corners[0], corners[3], corners[2]], "toolbelt")
    p.on("chest")
    p.box((-0.34, 1.06, -0.17), (-0.14, 1.44, 0.17), "steel", bottom=p.level < 2)
    p.tribe().box((-0.355, 1.13, -0.12), (-0.335, 1.38, 0.12), "flag-plain")
    p.plain()
    if p.level < 2:
        p.pipe([(-0.24, 1.42, 0.12), (-0.25, 1.80, 0.17), (-0.06, 1.98, 0.17)], 0.018, "dark-steel", sides=(5, 3))
        p.box((-0.08, 1.93, 0.13), (0.02, 2.0, 0.21), "iron", bottom=True)
        p.glow().box((0.0, 1.92, 0.14), (0.03, 1.985, 0.20), "lamp-warm")
        p.plain()
    p.on("tool", "hand.r", (0.03, 0.80, p.arm))
    p.box((0.005, 0.44, p.arm - 0.016), (0.055, 0.84, p.arm + 0.016), "steel", bottom=True)
    if p.level < 2:
        p.box((-0.03, 0.38, p.arm - 0.02), (0.09, 0.47, p.arm + 0.02), "steel", bottom=True)


def gear_medic(p, sex, few, limb, hair):
    if p.level < 1:
        crop(p, few, hair, long=sex == "woman")
    # A flat cap and a white pack, both with the sign.
    p.loft([(1.735, 0, 0, 0.118, 0.105), (1.80, 0, 0, 0.13, 0.12), (1.835, 0, 0, 0.12, 0.11)] if p.level < 2 else [(1.70, 0, 0, 0.12, 0.11), (1.83, 0, 0, 0.13, 0.12)], few, "pale-cloth", last=p.level > 0)
    if p.level < 1:
        p.round_picture((0, 1.836, 0), 0.118, few, "cross", (0, 1, 0))
    p.on("chest")
    p.box((-0.34, 1.02, -0.18), (-0.14, 1.46, 0.18), "pale-cloth", bottom=p.level < 2)
    if p.level < 1:
        p.picture([(-0.345, 1.05, -0.17), (-0.345, 1.05, 0.17), (-0.345, 1.43, 0.17), (-0.345, 1.43, -0.17)], "cross")
        p.picture([(-0.33, 1.465, 0.17), (-0.15, 1.465, 0.17), (-0.15, 1.465, -0.17), (-0.33, 1.465, -0.17)], "cross")
        p.box((-0.08, 0.84, 0.21), (0.08, 0.98, 0.29), "medic-green", bottom=True)
        front = 0.175 if sex == "man" else 0.14
        p.tribe().beam((front, 1.36, -0.14), (front - 0.01, 0.99, 0.17), 0.07, 0.014, "flag-plain", up=(1, 0, 0))
        p.plain()
    elif p.level < 2:
        p.box((-0.35, 1.12, -0.05), (-0.34, 1.38, 0.05), "medic-green")
        p.box((-0.35, 1.20, -0.13), (-0.34, 1.30, 0.13), "medic-green")


def gear_scout(p, sex, few, limb, hair):
    """A ragged cloak the colour of the land, a hood, a staff taller than whoever leans on it, and field glasses."""
    if sex == "man":
        # Up, round and slack at the back.
        p.loft([(1.50, -0.05, 0, 0.13, 0.14), (1.64, -0.04, 0, 0.135, 0.125), (1.77, -0.045, 0, 0.13, 0.112), (1.825, -0.07, 0, 0.085, 0.075)][::p.at(1, 1, 3)], few, "sand", last=True)
        p.box((0.072, 1.60, -0.06), (0.105, 1.71, 0.06), LOOKS[(sex, "scout")][0], bottom=True)
    else:
        if p.level < 2:
            crop(p, few, hair, long=True)
            p.loft([(1.48, -0.07, 0, 0.17, 0.17), (1.55, -0.10, 0, 0.12, 0.14)], few, "sand", last=p.level > 0)
        else:
            p.loft([(1.68, -0.02, 0, 0.11, 0.1), (1.83, -0.01, 0, 0.06, 0.06)], few, hair, last=True)
    p.on("chest")
    # The cloak hangs from the shoulders, in rags at its hem.
    n = p.at(6, 3, 2)
    hem = lambda s: 0.66 + 0.09 * (round(s * n) % 2)
    p.sheet(lambda s, t: (-0.15 - 0.16 * t + 0.05 * abs(2 * s - 1), 1.45 + (hem(s) - 1.45) * t, (1 - 2 * s) * (0.20 + 0.12 * t)), n, p.at(3, 2, 1), "sand", thick=0.015)
    p.tribe()
    p.sheet(lambda s, t: (-0.172 - 0.15 * t, 1.44 - 0.52 * t, 0.07 - 0.14 * s), 1, p.at(2, 1), "flag", thick=0.012)
    p.plain()
    p.on("tool", "hand.r", (0.03, 0.80, p.arm))
    p.tube((0.03, 0.02, p.arm), (0.03, 2.0, p.arm), 0.017, p.at(5, 3, 3), "wood")
    if p.level < 2:
        p.tribe().poly([(0.03, 1.72, p.arm), (-0.17, 1.66, p.arm + 0.02), (-0.15, 1.86, p.arm + 0.03), (0.03, 1.94, p.arm)], "flag-plain")
        p.poly([(0.03, 1.72, p.arm), (-0.17, 1.66, p.arm + 0.02), (-0.15, 1.86, p.arm + 0.03), (0.03, 1.94, p.arm)][::-1], "flag-plain")
        p.plain()
        p.on("glasses", "hand.l", (0.03, 0.80, -p.arm))
        for z in (-0.036, 0.036):
            p.tube((0.02, 0.83, z - p.arm), (0.02, 0.64, z - p.arm), 0.031, p.at(6, 4), "black", caps=True)
            if p.level < 1:
                p.glow().tube((0.02, 0.641, z - p.arm), (0.02, 0.635, z - p.arm), 0.024, 6, "lamp-cold", caps=True)
                p.plain()


def gear_child(p, sex, few, limb, hair):
    if sex == "girl":
        crop(p, few, hair, long=True) if p.level < 2 else p.loft([(1.68, -0.02, 0, 0.11, 0.1), (1.83, -0.01, 0, 0.06, 0.06)], few, hair, last=True)
    else:
        # As it grows.
        p.loft([(1.66, -0.03, 0, 0.10, 0.105), (1.75, -0.012, 0, 0.12, 0.112), (1.83, 0.005, 0, 0.08, 0.075)][::p.at(1, 1, 2)], few, hair, last=True)


def gear_youth(p, sex, few, limb, hair):
    gear_child(p, sex, few, limb, hair)
    if p.level < 2:
        # Old enough to fetch and carry.
        p.on("chest")
        p.box((-0.07, 0.86, 0.17), (0.09, 1.02, 0.25), "leather", bottom=True)
        p.beam((0.13, 1.38, -0.12), (0.10, 1.00, 0.17), 0.045, 0.012, "leather", up=(1, 0, 0))


GEAR = {"child": gear_child, "youth": gear_youth, "scout": gear_scout, "hand": gear_hand, "soldier": gear_soldier, "farmer": gear_farmer, "driver": gear_driver, "mechanic": gear_mechanic, "medic": gear_medic}

# -- movements --------------------------------------------------------------------------------------------------------

STRIDE = {"walk": 1.35, "run": 2.2, "carry": 1.15}  # metres in one loop of the clip


def gait(swing, bend, lean, arms, bob, elbow=18, elbow_swing=14):
    """Poses of a stride at eight moments: legs in opposition, knees bent while they swing through, arms against legs."""
    frames = []
    for i in range(9):
        t = 2 * math.pi * i / 8
        pose = {"hips": (0, 6 * math.sin(t), 0), "chest": (-lean, -10 * math.sin(t), 0), "head": (lean * 0.7, 4 * math.sin(t), 0),
                "root": (0, bob * (abs(math.cos(t)) - 1), 0)}
        for name, phase in (("l", 0), ("r", math.pi)):
            s = t + phase
            pose[f"thigh.{name}"] = (swing * math.sin(s) + bend * 0.12, 0, 0)
            pose[f"shin.{name}"] = (-(6 + bend * max(0, math.cos(s)) ** 1.3), 0, 0)
            pose[f"arm.{name}"] = (-arms * math.sin(s), 0, 0)
            pose[f"hand.{name}"] = (elbow - elbow_swing * math.sin(s), 0, 0)
        frames.append((i / 8, pose))
    return frames


def still(**pose):
    return {name.replace("_", "."): value for name, value in pose.items()}


# Turns in degrees about Z (a hanging limb swings ahead, an upright trunk leans back), Y and X.
STAND = still(arm_l=(4, 0, -5), arm_r=(4, 0, 5), hand_l=(14, 0, 0), hand_r=(14, 0, 0), thigh_l=(2, 0, -2), thigh_r=(-2, 0, 2), shin_l=(-3, 0, 0), shin_r=(-1, 0, 0))
BREATHE = {**STAND, "chest": (-2, 3, 0), "head": (1, 14, 0), "arm.l": (6, 0, -6), "arm.r": (6, 0, 6), "root": (0, -0.008, 0)}
AIM = still(chest=(-8, 38, 0), head=(5, -36, 0), arm_r=(76, 0, 6), hand_r=(16, -14, 0), arm_l=(72, 34, 0), hand_l=(20, 20, 0), thigh_l=(20, 0, -4), shin_l=(-14, 0, 0), thigh_r=(-18, 0, 6), shin_r=(-8, 0, 0), root=(0, -0.035, 0))
RECOIL = {**AIM, "chest": (-3, 40, 0), "arm.r": (82, 0, 6), "arm.l": (78, 34, 0)}
UPSWING = still(chest=(4, -8, 0), head=(-14, 0, 0), arm_r=(150, 0, 8), hand_r=(46, 0, 0), arm_l=(128, 0, 14), hand_l=(58, 0, 0), thigh_l=(26, 0, -4), shin_l=(-22, 0, 0), thigh_r=(-14, 0, 4), shin_r=(-14, 0, 0), root=(0, -0.05, 0))
STRIKE = still(chest=(-46, 6, 0), head=(20, 0, 0), arm_r=(74, 0, 4), hand_r=(8, 0, 0), arm_l=(66, 0, 16), hand_l=(26, 0, 0), thigh_l=(44, 0, -4), shin_l=(-40, 0, 0), thigh_r=(-12, 0, 4), shin_r=(-24, 0, 0), hips=(-6, 0, 0), root=(-0.05, -0.12, 0))
TEND = still(chest=(-52, 0, 0), head=(18, 0, 0), arm_r=(80, 0, 0), hand_r=(22, 0, 0), arm_l=(70, 0, 0), hand_l=(40, 0, 0), thigh_l=(88, 0, -6), shin_l=(-104, 0, 0), thigh_r=(20, 0, 6), shin_r=(-112, 0, 0), root=(-0.05, -0.42, 0))
TENDING = {**TEND, "chest": (-58, 6, 0), "arm.r": (92, 0, 0), "hand.r": (10, 0, 0), "arm.l": (60, 0, 0), "hand.l": (60, 0, 0)}
SIT = still(chest=(4, 0, 0), arm_r=(52, 0, 0), hand_r=(34, 0, 0), arm_l=(52, 0, 0), hand_l=(34, 0, 0), thigh_l=(84, 0, -4), shin_l=(-74, 0, 0), thigh_r=(84, 0, 4), shin_r=(-74, 0, 0), root=(0, -0.30, 0))
# Lying: the whole body is turned at the hips.
ASLEEP = still(hips=(90, 0, 0), chest=(-3, 0, 0), head=(-8, 24, 0), arm_l=(24, 0, -12), hand_l=(70, 0, 0), arm_r=(6, 0, 14), hand_r=(16, 0, 0), thigh_l=(18, 0, -4), shin_l=(-30, 0, 0), thigh_r=(4, 0, 6), shin_r=(-6, 0, 0), root=(0.1, -0.80, 0))
SLEEPING = {**ASLEEP, "chest": (-6, 0, 0)}
HURT = still(hips=(82, 0, 28), chest=(-26, 0, 0), head=(-20, 0, 0), arm_l=(52, 0, 10), hand_l=(92, 0, 0), arm_r=(48, 0, -8), hand_r=(96, 0, 0), thigh_l=(66, 0, 0), shin_l=(-86, 0, 0), thigh_r=(28, 0, 6), shin_r=(-46, 0, 0), root=(0.1, -0.76, 0))
WRITHING = {**HURT, "chest": (-36, 0, 0), "thigh.l": (78, 0, 0), "thigh.r": (18, 0, 6), "head": (-8, 16, 0)}
HIT = still(chest=(16, 20, 0), head=(18, 0, 0), arm_l=(-20, 0, -40), arm_r=(20, 0, 46), hand_l=(30, 0, 0), hand_r=(30, 0, 0), thigh_l=(20, 0, 0), shin_l=(-50, 0, 0), thigh_r=(24, 0, 0), shin_r=(-60, 0, 0), root=(-0.08, -0.12, 0))
KNEEL = still(hips=(24, 0, 0), chest=(20, 10, 0), head=(20, 0, 0), arm_l=(-10, 0, -50), arm_r=(10, 0, 50), hand_l=(20, 0, 0), hand_r=(20, 0, 0), thigh_l=(14, 0, 0), shin_l=(-104, 0, 0), thigh_r=(10, 0, 0), shin_r=(-96, 0, 0), root=(-0.18, -0.46, 0))
DEAD = still(hips=(88, 0, 0), chest=(-2, 0, 6), head=(6, 40, 0), arm_l=(10, 0, -64), hand_l=(18, 0, 0), arm_r=(40, 0, 52), hand_r=(30, 0, 0), thigh_l=(6, 0, -12), shin_l=(-10, 0, 0), thigh_r=(26, 0, 12), shin_r=(-44, 0, 0), root=(-0.25, -0.81, 0))
# Port arms: how a soldier stands and walks.
PORT = still(arm_r=(18, 0, 6), hand_r=(74, -30, 0), arm_l=(40, 0, 10), hand_l=(64, 34, 0))
LOADED = still(chest=(-22, 0, 0), head=(14, 0, 0), arm_l=(46, 0, 8), hand_l=(92, 0, 0), arm_r=(46, 0, -8), hand_r=(92, 0, 0))


# A scout who looks into the distance: the glasses at the eyes, the staff in the other hand.
LOOKOUT = still(chest=(-4, 0, 0), head=(6, 0, 0), arm_l=(74, 34, 0), hand_l=(84, 26, 0), arm_r=(24, 0, 12), hand_r=(-10, 0, 0), thigh_l=(12, 0, -3), shin_l=(-8, 0, 0), thigh_r=(-8, 0, 4), shin_r=(-2, 0, 0))
LOOKOUTS = {**LOOKOUT, "chest": (-4, 22, 0)}


def carrying(frames, over):
    return [(at, {**pose, **{name: value for name, value in over.items()}}) for at, pose in frames]


WALK, RUN = gait(27, 46, 5, 24, 0.035), gait(42, 78, 16, 44, 0.06, elbow=74, elbow_swing=16)
# name: seconds, loops, poses at shares of the time.
CLIPS = {
    "idle": (3.0, True, [(0, STAND), (0.5, BREATHE), (1, STAND)]),
    "walk": (1.0, True, WALK),
    "run": (0.6667, True, RUN),
    "carry": (1.0, True, carrying(gait(24, 42, 0, 0, 0.03), LOADED)),
    "strike": (1.0, True, [(0, UPSWING), (0.35, {**UPSWING, "arm.r": (156, 0, 8)}), (0.55, STRIKE), (0.7, STRIKE), (1, UPSWING)]),
    "tend": (1.5, True, [(0, TEND), (0.5, TENDING), (1, TEND)]),
    "aim": (1.0, True, [(0, AIM), (1, AIM)]),
    "shoot": (0.3333, True, [(0, AIM), (0.25, RECOIL), (1, AIM)]),
    "ready": (3.0, True, [(0, {**STAND, **PORT}), (0.5, {**BREATHE, **PORT}), (1, {**STAND, **PORT})]),
    "patrol": (1.0, True, carrying(WALK, PORT)),
    "sit": (1.0, True, [(0, SIT), (1, SIT)]),
    "sleep": (3.0, True, [(0, ASLEEP), (0.5, SLEEPING), (1, ASLEEP)]),
    "wounded": (2.0, True, [(0, HURT), (0.5, WRITHING), (1, HURT)]),
    "die": (1.0, False, [(0, STAND), (0.2, HIT), (0.55, KNEEL), (0.85, DEAD), (1, DEAD)]),
}


# What a scout does more, and all a child does: none is made that shows one being hurt.
SCOUTING = {"look": (6.0, True, [(0, LOOKOUT), (0.4, LOOKOUTS), (0.6, LOOKOUTS), (1, LOOKOUT)])}
CHILDLIKE = ("idle", "walk", "run", "carry", "tend", "sit", "sleep")


def clips_of(trade):
    if trade in AGES:
        return {name: CLIPS[name] for name in CHILDLIKE}
    return {**CLIPS, **SCOUTING} if trade == "scout" else CLIPS


def turned(angles):
    """The glTF turn of (about Z, about Y, about X), as Blender's quaternion."""
    about_z, about_y, about_x = (math.radians(value) for value in angles)
    turn = Quaternion((0, 1, 0), about_y) @ Quaternion((0, 0, 1), about_z) @ Quaternion((1, 0, 0), about_x)
    axis = C["to_blender"](Vector((turn.x, turn.y, turn.z)))
    return Quaternion((turn.w, *axis))


def animate(part, made, clips):
    """A track of every clip on every limb; the exporter joins tracks of one name into one animation."""
    scene = bpy.context.scene
    scene.render.fps = FPS
    rest = {name: obj.location.copy() for name, obj in made.items()}
    for clip, (seconds, _, frames) in clips.items():
        for name, obj in made.items():
            if name in ("rifle", "tool", "glasses", "belly"):
                continue
            data = obj.animation_data_create()
            data.action = bpy.data.actions.new(f"{clip}.{name}")
            before = None
            for share, pose in frames:
                frame = share * seconds * FPS
                obj.rotation_quaternion = turned(pose.get(name, (0, 0, 0)))
                if before and before.dot(obj.rotation_quaternion) < 0:
                    obj.rotation_quaternion.negate()
                before = obj.rotation_quaternion.copy()
                obj.keyframe_insert("rotation_quaternion", frame=frame)
                if name == "hips":
                    obj.location = rest[name] + Vector(C["to_blender"](Vector(pose.get("root", (0, 0, 0))) * part.size))
                    obj.keyframe_insert("location", frame=frame)
            action, slot = data.action, data.action_slot
            data.action = None
            track = data.nla_tracks.new()
            track.name = clip
            strip = track.strips.new(clip, 0, action)
            strip.action_slot = slot
            track.mute = True
            obj.rotation_quaternion = (1, 0, 0, 0)
            obj.location = rest[name]


# -- vehicles ---------------------------------------------------------------------------------------------------------


def wheel(p, name, x, z, radius, wide, wrecked=False):
    """A wheel that turns about its middle."""
    p.on(name, "body", (x, radius, z))
    sides, out = p.at(16, 10, 6), math.copysign(1, z)
    inner, outer = z - out * wide / 2, z + out * wide / 2
    p.lathe((x, radius, inner), (x, radius, outer), [(0, radius * 0.9), (wide * 0.16, radius), (wide * 0.84, radius), (wide, radius * 0.9)] if p.level < 1
            else [(0, radius), (wide, radius)], sides, "rubber", first="black")
    if p.level < 2:
        p.round_picture((x, radius, outer + out * 0.001), radius * 0.9 if p.level < 1 else radius, sides, "tyre", (0, 0, out))
    else:
        p.poly([(x + math.cos(2 * math.pi * i / sides) * radius * out, radius + math.sin(2 * math.pi * i / sides) * radius, outer) for i in range(sides)], "iron")
    if p.level < 1:
        p.lathe((x, radius, outer), (x, radius, outer + out * 0.07), [(0, radius * 0.2), (0.06, radius * 0.14)], 6, "rusty", last=True)
    p.on("body")


def drum(p, x, y, z, radius, high, cell="orange", lid=True, along=None):
    """A barrel, standing or lying ``along`` an axis."""
    way = v(along).normalized() if along else UP
    a = v(x, y, z)
    n = p.at(10, 7, 5)
    rim = radius * 1.05
    profile = [(0, rim), (high * 0.05, radius), (high * 0.33, radius), (high * 0.36, rim), (high * 0.39, radius), (high * 0.64, radius), (high * 0.67, rim), (high * 0.7, radius), (high * 0.95, radius), (high, rim)] if p.level < 1 else [(0, radius), (high, radius)]
    p.lathe(a, a + way, profile, n, cell, first=along is not None, last=cell if not lid or p.level > 0 else False)
    if lid and p.level < 1:
        p.round_picture(a + way * (high - 0.012), radius, n, "drum-lid", way)


def truck(p):
    """A six-wheeled hauler made of three others: armoured cab ahead, an open bed behind."""
    for name, x in (("front", 1.80), ("middle", -0.95), ("rear", -2.05)):
        for side, z in (("l", -0.98), ("r", 0.98)):
            wheel(p, f"wheel.{name}.{side}", x, z, 0.56, 0.40)
    # The frame.
    for z in (-0.5, 0.5):
        p.beam((-2.65, 0.80, z), (2.35, 0.80, z), 0.16, 0.24, "rusty")
    if p.level < 1:
        for x in (1.80, -0.95, -2.05):
            p.tube((x, 0.56, -0.8), (x, 0.56, 0.8), 0.09, 6, "iron")
        p.box((0.05, 0.55, -1.0), (0.75, 0.95, -0.62), "sheet", bottom=True)
        p.tube((0.0, 0.75, 0.84), (0.95, 0.75, 0.84), 0.21, 10, "steel", caps=True)
    # Cab: the bonnet, the slanted screen, a flat roof.
    cab = [(0.62, 0.92), (2.62, 0.92), (2.66, 1.42), (1.92, 1.62), (1.62, 2.32), (0.66, 2.36)]
    p.prism(cab, -0.98, 0.98, "sheet", side="sheet", tops={1: "armour", 4: "armour"})
    if p.level < 2:
        p.picture([(2.665, 0.98, 0.72), (2.665, 0.98, -0.72), (2.685, 1.40, -0.72), (2.685, 1.40, 0.72)], "grille")
        low, high = v(1.905, 1.66, 0), v(1.645, 2.27, 0)
        out = v(0.03, 0.013, 0)
        p.picture([low + out + v(0, 0, 0.88), low + out + v(0, 0, -0.88), high + out + v(0, 0, -0.80), high + out + v(0, 0, 0.80)], "windscreen")
        for side in (-1, 1):
            z = side * 0.985
            corners = [(0.80, 1.66, z), (1.60, 1.66, z), (1.44, 2.20, z), (0.80, 2.20, z)]
            p.poly(corners if side > 0 else corners[::-1], "glass")
            p.tribe()
            corners = [(0.74, 1.0, z), (1.66, 1.0, z), (1.66, 1.58, z), (0.74, 1.58, z)]
            p.poly([(x, y, z + side * 0.01) for x, y, z in (corners if side > 0 else corners[::-1])], "flag")
            p.plain()
            # Mudguards of bent plate.
            for a, b in (((1.16, 0.98), (1.34, 1.26)), ((1.34, 1.26), (2.26, 1.26)), ((2.26, 1.26), (2.46, 0.98))):
                strip = [(*a, side * 0.78), (*a, side * 1.2), (*b, side * 1.2), (*b, side * 0.78)]
                p.poly(strip if side > 0 else strip[::-1], "rust")
    p.tribe().box((0.72, 2.36, -0.86), (1.56, 2.43, 0.86), "flag")
    p.plain()
    # The bull bar, and lamps on it.
    if p.level < 2:
        for y in (0.72, 1.22):
            p.tube((2.84, y, -0.95), (2.84, y, 0.95), 0.05, p.at(6, 4), "dark-steel", caps=True)
        for z in (-0.62, 0, 0.62):
            p.beam((2.84, 0.60, z), (2.84, 1.32, z), 0.07, 0.07, "dark-steel")
        for z in (-0.5, 0.5):
            p.beam((2.35, 0.80, z), (2.84, 0.80, z), 0.08, 0.1, "dark-steel")
    p.glow()
    for z in (-0.80, 0.80):
        p.box((2.60, 1.10, z - 0.12), (2.70, 1.28, z + 0.12), "lamp-warm")
    if p.level < 2:
        for z in (-0.6, -0.2, 0.2, 0.6):
            p.box((1.52, 2.44, z - 0.09), (1.66, 2.58, z + 0.09), "lamp-warm")
    p.plain()
    # A stack behind the cab, a spare wheel and rolled canvas on the roof.
    p.tube((0.48, 0.95, -0.82), (0.48, 2.75, -0.82), 0.075, p.at(8, 5, 3), "rusty")
    if p.level < 2:
        p.tube((0.48, 1.5, -0.82), (0.48, 2.2, -0.82), 0.115, p.at(8, 5), "dark-steel", caps=True)
    if p.level < 1:
        p.box((0.40, 0.95, 0.50), (0.60, 2.1, 0.94), "dark-steel")
        p.lathe((0.98, 2.43, 0.30), (0.98, 2.63, 0.30), [(0, 0.36), (0.05, 0.40), (0.15, 0.40), (0.2, 0.36)], 12, "rubber")
        p.round_picture((0.98, 2.631, 0.30), 0.36, 12, "tyre", (0, 1, 0))
        p.tube((1.34, 2.52, -0.80), (0.76, 2.52, -0.80), 0.10, 8, "tarp", caps="olive")
        for z in (-0.92, 0.92):
            p.pipe([(1.52, 2.36, z), (1.52, 2.60, z), (0.72, 2.60, z), (0.72, 2.36, z)], 0.025, "dark-steel", sides=(4,))
    # The bed: planks between uneven side boards.
    p.box((-2.72, 0.94, -1.08), (0.34, 1.08, 1.08), "rust", top="planks", bottom=p.level < 1)
    for side in (-1, 1):
        z0, z1 = sorted((side * 1.04, side * 1.11))
        for i, (x0, x1, high, cell) in enumerate(((-2.72, -1.72, 1.56, "container"), (-1.72, -0.70, 1.66, "sheet"), (-0.70, 0.34, 1.52, "rust"))):
            p.box((x0, 1.06, z0), (x1, high, z1), cell)
        if p.level < 2:
            for x in (-2.70, -1.72, -0.70, 0.32):
                p.box((x - 0.04, 0.95, min(z0, z0 + side * 0.05)), (x + 0.04, 1.72, max(z1, z1 + side * 0.05)), "dark-steel")
            p.tribe().box((-2.10, 1.14, min(z0, z0 + side * 0.03)), (-1.0, 1.46, max(z1, z1 + side * 0.03)), "flag")
            p.plain()
    p.box((-2.76, 1.06, -1.08), (-2.70, 1.54, 1.08), "sheet")
    p.box((0.34, 1.06, -1.02), (0.40, 1.92, 0.44), "grate", bottom=p.level < 1)
    p.glow()
    for z in (-0.86, 0.86):
        p.box((-2.80, 0.98, z - 0.13), (-2.75, 1.06, z + 0.13), "lamp-red")
    p.plain()
    return {"wheels": [name for name in p.nodes if name.startswith("wheel")],
            "seats": [[1.12, 1.12, -0.42], [1.12, 1.12, 0.42]], "bed": {"min": [-2.70, 1.08, -1.02], "max": [0.34, 1.55, 1.02]}, "exhaust": [0.48, 2.78, -0.82]}


def buggy(p):
    """A light runner: a cage of pipe around two seats, the engine bare behind them, a gun on a ring above."""
    for name, x, radius in (("front", 1.28, 0.46), ("rear", -1.22, 0.56)):
        for side, z in (("l", -0.92), ("r", 0.92)):
            wheel(p, f"wheel.{name}.{side}", x, z, radius, 0.36 if name == "front" else 0.46)
    r, few = 0.042, (6, 4, 3)
    p.prism([(-1.0, 0.46), (1.15, 0.46), (1.72, 0.66), (1.72, 0.80), (0.75, 0.98), (0.70, 0.62), (-0.95, 0.62)], -0.52, 0.52, "armour", tops={3: "sheet"})
    p.tribe().poly([(1.66, 0.83, 0.44), (1.66, 0.83, -0.44), (0.80, 0.995, -0.44), (0.80, 0.995, 0.44)], "flag")
    p.plain()
    for z in (-1, 1):
        w, n = z * 0.62, z * 0.50
        p.pipe([(1.70, 0.62, n * 0.9), (0.72, 1.02, w), (0.36, 1.66, n), (-0.62, 1.66, n), (-1.62, 0.92, n)], r, "rusty", sides=few)
        if p.level < 2:
            p.pipe([(0.72, 1.02, w), (-0.72, 0.92, w), (-1.62, 0.92, n)], r, "rusty", sides=few)
            p.pipe([(-0.62, 1.66, n), (-0.72, 0.60, w)], r, "rusty", sides=few)
            p.pipe([(0.60, 0.55, w * 1.02), (-0.70, 0.55, w * 1.02)], r * 1.2, "dark-steel", sides=few)
        if p.level < 1:
            # Arms and springs of the wheels.
            for x, y in ((1.28, 0.46), (-1.22, 0.56)):
                p.beam((x - 0.25, 0.55, z * 0.45), (x, y, z * 0.80), 0.06, 0.06, "dark-steel")
                p.beam((x + 0.25, 0.55, z * 0.45), (x, y, z * 0.80), 0.06, 0.06, "dark-steel")
                p.tube((x, 0.98 if x < 0 else 0.86, z * 0.46), (x, y + 0.05, z * 0.76), 0.055, 7, "yellow")
        # Mud guards.
        if p.level < 2:
            for x, y in ((1.28, 1.02), (-1.22, 1.24)):
                p.slab((x, y, z * 0.95), (0.66, 0.035, 0.42), "rust", pitch=-6 if x > 0 else 8)
    if p.level < 2:
        for x, y in ((0.36, 1.66), (-0.62, 1.66), (-1.62, 0.92), (1.70, 0.62)):
            p.tube((x, y, -0.5), (x, y, 0.5), r, p.at(*few), "rusty")
        for side in (-1, 1):
            p.slab((-0.02, 0.76, side * 0.26), (0.46, 0.14, 0.42), "leather")
            p.slab((-0.30, 1.04, side * 0.26), (0.13, 0.56, 0.40), "leather", pitch=12)
        p.beam((0.62, 1.0, -0.26), (0.40, 1.10, -0.26), 0.03, 0.03, "black")
        p.slab((0.38, 1.12, -0.26), (0.04, 0.26, 0.26), "black", pitch=-30)
    # A roof plate that holds the ring, in the colour of the tribe.
    p.tribe().box((-0.60, 1.695, -0.46), (0.34, 1.74, 0.46), "flag", bottom=p.level < 2)
    p.plain()
    # The engine.
    p.box((-1.52, 0.62, -0.32), (-0.82, 1.10, 0.32), "dark-steel", top="grate")
    if p.level < 2:
        for z in (-0.24, 0.24):
            p.pipe([(-1.10, 1.02, z), (-1.35, 1.32, z * 1.5), (-1.86, 1.40, z * 1.6)], 0.06, "copper", sides=(7, 4))
        p.tube((-1.15, 1.08, 0), (-1.15, 1.30, 0), 0.15, p.at(9, 5), "steel", caps=True)
    if p.level < 1:
        p.tube((-0.78, 0.80, 0.50), (-0.30, 0.80, 0.50), 0.13, 8, "red", caps=True)
        p.pipe([(1.62, 0.52, -0.42), (1.86, 0.62, -0.42), (1.86, 0.62, 0.42), (1.62, 0.52, 0.42)], 0.045, "dark-steel")
    p.glow()
    for z in (-0.30, 0.30):
        p.box((1.70, 0.68, z - 0.09), (1.78, 0.80, z + 0.09), "lamp-warm")
    if p.level < 2:
        for z in (-0.28, 0, 0.28):
            p.box((0.34, 1.72, z - 0.07), (0.44, 1.83, z + 0.07), "lamp-warm")
    p.plain()
    # The gun.
    pivot = (-0.12, 1.74, 0)
    p.on("gun", "body", pivot)
    x, y, _ = pivot
    p.lathe((x, y, 0), (x, y + 1, 0), [(0, 0.34), (0.07, 0.34), (0.07, 0.16), (0.24, 0.13)], p.at(12, 7, 4), "dark-steel", last=True)
    p.box((x - 0.34, y + 0.22, -0.11), (x + 0.36, y + 0.44, 0.11), "armour", bottom=p.level < 2)
    for z in ((-0.06, 0.06) if p.level < 2 else (0,)):
        p.tube((x + 0.36, y + 0.33, z), (x + 1.36, y + 0.33, z), 0.032, p.at(7, 4, 3), "iron", caps=True)
        if p.level < 1:
            p.tube((x + 0.40, y + 0.33, z), (x + 0.80, y + 0.33, z), 0.05, 7, "dark-steel", caps=True)
    p.slab((x + 0.30, y + 0.34, 0.30), (0.05, 0.42, 0.36), "sheet", pitch=12)
    p.slab((x + 0.30, y + 0.34, -0.30), (0.05, 0.42, 0.36), "sheet", pitch=12)
    if p.level < 2:
        p.box((x - 0.18, y + 0.12, 0.12), (x + 0.12, y + 0.36, 0.30), "olive", bottom=True)
    p.on("body")
    return {"wheels": [name for name in p.nodes if name.startswith("wheel")], "seats": [[-0.02, 0.84, -0.26], [-0.02, 0.84, 0.26]],
            "gun": {"pivot": [x, y, 0], "muzzle": [x + 1.4, y + 0.33, 0]}}


def wreck(p, of):
    """What is left of a vehicle: burnt, sunk on its rims, with parts missing."""
    long, wide = (5.4, 2.1) if of == "truck" else (3.6, 1.6)
    p.moved(y=-0.06, yaw=4, roll=7)
    if of == "truck":
        for z in (-0.5, 0.5):
            p.beam((-2.65, 0.62, z), (2.35, 0.62, z), 0.16, 0.24, "scorched")
        p.prism([(0.62, 0.62), (2.55, 0.62), (2.58, 1.12), (1.92, 1.30), (1.60, 1.86), (0.70, 1.96)], -0.96, 0.96, "scorched", side="rust", tops={3: "black", 1: "rust"})
        p.box((-2.72, 0.70, -1.05), (0.30, 0.84, 1.05), "rust", top="scorched")
        p.slab((-2.0, 1.05, 1.08), (1.3, 0.5, 0.07), "rust", roll=22)
        p.slab((-0.6, 1.0, -1.10), (1.2, 0.46, 0.07), "container", roll=-30)
        p.slab((2.1, 1.42, 0.2), (0.95, 0.05, 1.5), "rust", pitch=34, yaw=8)
        rims = ((1.8, 0.98), (-0.95, -0.98), (-2.05, 0.98))
    else:
        p.prism([(-1.0, 0.30), (1.15, 0.30), (1.70, 0.48), (1.70, 0.62), (0.75, 0.80), (0.70, 0.46), (-0.95, 0.46)], -0.52, 0.52, "scorched", side="rust")
        p.box((-1.52, 0.42, -0.32), (-0.82, 0.88, 0.32), "scorched")
        for z in (-0.5, 0.5):
            p.pipe([(0.72, 0.80, z), (0.45, 1.30 if z > 0 else 1.05, z), (-0.60, 1.16, z * 0.8), (-1.60, 0.66, z)], 0.045, "rusty")
        rims = ((1.28, 0.9), (-1.22, -0.9))
    for x, z in rims:
        p.lathe((x, 0.34, z - 0.14), (x, 0.34, z + 0.14), [(0, 0.34), (0.28, 0.34)], p.at(12, 7, 5), "rusty", first=True, last=True)
    p.still()
    if p.level < 2:
        p.lathe((long * 0.36, 0, -wide * 0.95), (long * 0.36, 1, -wide * 0.95), [(0, 0.5), (0.1, 0.55), (0.26, 0.55), (0.36, 0.5)], p.at(14, 8), "scorched", last="black")
        for i in range(p.at(7, 3)):
            x, z = between(-long / 2, long / 2, of, i, "x"), between(0.6, 0.95, of, i, "z") * wide * (1 if i % 2 else -1)
            p.slab((x, 0.06, z), (between(0.3, 0.8, of, i, "a"), 0.06, between(0.2, 0.5, of, i, "b")), "rust", yaw=between(0, 180, of, i, "t"), pitch=between(-12, 12, of, i, "p"))
    return {}


LOADS = ("water", "food", "fuel", "scrap")


def load(p, good):
    """What fills a truck's bed (its frame and floor), drawn over the empty truck."""
    y = 1.08
    if good in ("water", "fuel"):
        cell = "blue" if good == "water" else "orange"
        for i in range(4):
            for j in range(3):
                drum(p, -2.30 + i * 0.76, y, -0.66 + j * 0.66, 0.30, between(0.78, 0.86, good, i, j), cell, lid=good == "fuel")
        if p.level < 2:
            p.beam((-2.65, y + 0.9, -0.36), (0.25, y + 0.9, -0.30), 0.07, 0.02, "leather")
            p.beam((-2.65, y + 0.9, 0.36), (0.25, y + 0.9, 0.30), 0.07, 0.02, "leather")
    elif good == "food":
        for i in range(4):
            for j in range(3):
                x, z, high = -2.30 + i * 0.75, -0.66 + j * 0.66, between(0.44, 0.60, good, i, j)
                p.box((x - 0.34, y, z - 0.30), (x + 0.34, y + high, z + 0.30), "planks", top="leaf" if (i + j) % 2 else "straw")
                if p.level < 1 and (i + j) % 2:
                    for k in range(3):
                        p.lump((x - 0.2 + k * 0.2, y + high + 0.02, z + between(-0.15, 0.15, i, j, k)), (0.12, 0.12, 0.12), 6, 3, "fruit" if k % 2 else "stalk", (good, i, j, k), rough=0.1, sink=-0.5)
    else:
        heap(p, -2.6, 0.24, -0.96, 0.96, y, 0.75, "scrap-load")
        shards(p, 9, 2.4, 1.5, y + 0.35, "scrap-load", middle=-1.2)
    return {}


def heap(p, x0, x1, z0, z1, y, high, key, cell="junk", steps=(6, 4)):
    nx, nz = p.at(steps, (4, 3), (2, 2))

    def point(i, j):
        s, t = i / nx, j / nz
        rise = (math.sin(math.pi * s) * math.sin(math.pi * t)) ** 0.55 if 0 < i < nx and 0 < j < nz else 0
        # The square of the grid drawn to a disc: nothing falls into a heap with corners.
        a, b = 2 * s - 1, 2 * t - 1
        a, b = a * math.sqrt(1 - b * b * 0.42), b * math.sqrt(1 - a * a * 0.42)
        reach = between(0.92, 1.1, key, i, j, "reach")
        return ((x0 + x1) / 2 + (x1 - x0) / 2 * a * reach, y + high * rise * between(0.7, 1.15, key, i, j), (z0 + z1) / 2 + (z1 - z0) / 2 * b * reach)

    for i in range(nx):
        for j in range(nz):
            a, b, c, d = point(i, j), point(i, j + 1), point(i + 1, j + 1), point(i + 1, j)
            p.poly([a, b, c], cell)
            p.poly([a, c, d], cell)


def shards(p, count, long, wide, y, key, middle=0.0, size=1.0):
    """Sheets, pipes and beams that stick out of a heap."""
    for i in range(p.at(count, count // 2, count // 4)):
        x, z = middle + between(-long / 2, long / 2, key, i, "x"), between(-wide / 2, wide / 2, key, i, "z")
        yaw, pitch, roll = between(0, 180, key, i, "yaw"), between(-50, 50, key, i, "pitch"), between(-35, 35, key, i, "roll")
        kind = i % 4
        if kind == 0:
            p.slab((x, y, z), (size * between(0.6, 1.1, key, i, "a"), 0.05, size * 0.5), ("rust", "sheet", "container")[i // 4 % 3], yaw, pitch, roll)
        elif kind == 1:
            p.slab((x, y, z), (size * 1.2, 0.09, 0.09), "rusty", yaw, pitch, roll)
        elif kind == 2:
            p.slab((x, y, z), (size * 0.5, size * 0.3, size * 0.4), "armour", yaw, pitch, roll)
        else:
            p.slab((x, y, z), (size * 0.95, 0.12, 0.12), "steel", yaw, pitch, roll)


def bundle(p, good):
    """What somebody carries on the back: its middle is the origin."""
    if good in ("water", "fuel"):
        cell = "blue" if good == "water" else "orange"
        for z in (-0.12, 0.12):
            p.loft([(-0.25, 0, z, 0.10, 0.10), (-0.20, 0, z, 0.12, 0.115), (0.17, 0, z, 0.12, 0.115), (0.25, 0, z, 0.05, 0.05)] if p.level < 2 else [(-0.24, 0, z, 0.12, 0.11), (0.22, 0, z, 0.1, 0.1)], p.at(9, 6, 4), cell, first=True, last="black")
        if p.level < 2:
            p.beam((0, -0.05, -0.26), (0, -0.05, 0.26), 0.26, 0.05, "leather")
    elif good == "food":
        p.loft([(-0.27, 0, 0, 0.12, 0.17), (-0.12, 0, 0, 0.17, 0.23), (0.12, 0, 0, 0.16, 0.21), (0.24, 0, 0, 0.07, 0.09)], p.at(9, 6, 4), "straw", first=True, last="leaf")
        if p.level < 1:
            for i in range(5):
                p.lump((between(-0.06, 0.06, "sack", i), 0.27, between(-0.1, 0.1, "sack", i, "z")), (0.07, 0.08, 0.07), 5, 3, "fruit" if i % 2 else "leaf", ("sack", i), rough=0.1, sink=-0.6)
    else:
        p.box((-0.13, -0.26, -0.22), (0.13, 0.02, 0.22), "rust", bottom=True)
        shards(p, 8, 0.24, 0.36, 0.10, "bundle", size=0.45)
    return {}


# -- buildings --------------------------------------------------------------------------------------------------------

# Full size over the ground, as Dustline's `building.rs`.
SIZES = {
    "camp": (8.0, 3.8, 6.8), "shelter": (6.8, 2.6, 4.4), "greenhouse": (8.4, 2.4, 4.8), "condenser": (3.0, 5.2, 3.0), "workshop": (8.4, 4.0, 6.4),
    "storehouse": (6.8, 3.4, 5.2), "barracks": (8.4, 3.2, 5.2), "infirmary": (6.4, 2.8, 4.8), "guard-post": (2.6, 4.8, 2.6),
}
FOOT = -0.8  # foundations reach into uneven ground


def foundation(p, w, d, cell="concrete", top=0.12, over=0.2):
    p.box((-w / 2 - over, FOOT, -d / 2 - over), (w / 2 + over, top, d / 2 + over), cell)


def container(p, x0, x1, y0, z0, z1, high, cell="container", doors="+z"):
    """A cargo box with a frame, ribs by its cell, and doors at one end."""
    p.box((x0, y0, z0), (x1, y0 + high, z1), cell, bottom=False)
    if p.level < 2:
        t = 0.09
        for x in (x0, x1):
            for z in (z0, z1):
                p.box((x - t, y0, z - t), (x + t, y0 + high + 0.04, z + t), "dark-steel")
        if p.level < 1:
            for z in (z0, z1):
                p.box((x0, y0 + high - 0.08, z - 0.06), (x1, y0 + high + 0.05, z + 0.06), "dark-steel", bottom=True)
            for x in (x0, x1):
                p.box((x - 0.06, y0 + high - 0.08, z0), (x + 0.06, y0 + high + 0.05, z1), "dark-steel", bottom=True)


def lamp(p, x, y, z, size, cell="lamp-warm"):
    a, b, c = (value / 2 for value in size)
    p.glow().box((x - a, y - b, z - c), (x + a, y + b, z + c), cell, bottom=True)
    p.plain()


def solar(p, x, y, z, long, wide, pitch=0, roll=0, yaw=0):
    """A panel of solar film in its frame."""
    p.slab((x, y, z), (long, 0.07, wide), "dark-steel", yaw, pitch, roll, top="solar")


def flag(p, x, y, z, high, wide=1.7, tall=1.05):
    """A pole with the tribe's colours in the wind."""
    p.tube((x, y, z), (x, y + high, z), 0.06, p.at(7, 4, 3), "dark-steel")
    p.tribe()
    p.sheet(lambda s, t: (x + 0.05 + wide * s, y + high - 0.05 - tall * (1 - t) - 0.12 * s, z + 0.16 * math.sin(4.2 * s) * s), p.at(6, 3, 1), p.at(2, 1), "flag")
    p.sheet(lambda s, t: (x + 0.05 + wide * (1 - s), y + high - 0.05 - tall * (1 - t) - 0.12 * (1 - s), z + 0.16 * math.sin(4.2 * (1 - s)) * (1 - s)), p.at(6, 3, 1), p.at(2, 1), "flag")
    p.plain()


def crates(p, spots, key):
    for i, (x, z, size) in enumerate(spots):
        yaw = between(-20, 20, key, i)
        p.slab((x, size / 2, z), (size, size, size), "planks", yaw)


def sandbags(p, points, rows=2):
    """A low wall of filled sacks along a line."""
    if p.level > 1:
        for a, b in zip(points, points[1:]):
            p.beam((a[0], 0.22, a[1]), (b[0], 0.22, b[1]), 0.36, 0.5, "sand")
        return
    for a, b in zip(points, points[1:]):
        a, b = v(a[0], 0, a[1]), v(b[0], 0, b[1])
        long = (b - a).length
        yaw = math.degrees(math.atan2(-(b - a).z, (b - a).x))
        step = 0.52
        for row in range(rows):
            count = max(1, round(long / step))
            for i in range(count):
                at = a + (b - a) * ((i + 0.5 + 0.25 * (row % 2)) / count)
                if p.level < 1:
                    p.moved(at.x, 0.13 + row * 0.21, at.z, yaw + between(-6, 6, "bag", i, row, round(a.x, 1)))
                    p.loft([(-0.12, 0, 0, 0.22, 0.13), (-0.02, 0, 0, 0.29, 0.19), (0.06, 0, 0, 0.27, 0.17), (0.115, 0, 0, 0.17, 0.09)], 7, "sand", last=True)
                    p.still()
                else:
                    p.slab((at.x, 0.13 + row * 0.21, at.z), (0.52, 0.22, 0.34), "sand", yaw)


def camp(p, w, h, d):
    """The hull of a fallen freighter, stood on its keel and made into a hall: the heart of a base."""
    foundation(p, w, d)
    # The hull: an eight-cornered tube along x, plated, open ribs at its torn end.
    x0, x1 = -w / 2 + 0.2, w / 2 - 0.9
    half, top = d / 2 - 0.35, h * 0.80
    ring = [(-half, 0.1), (half, 0.1), (half, top * 0.55), (half * 0.62, top), (-half * 0.62, top), (-half, top * 0.55)]
    outline = lambda x: [(x, y, z) for z, y in ring]
    a, b = outline(x0), outline(x1)
    for i in range(1, len(ring)):
        j = (i + 1) % len(ring)
        if j == 1:
            continue
        p.poly([a[i], b[i], b[j], a[j]], ("sheet", "sheet", "white", "sheet", "sheet")[i - 1])
    p.poly(a, "armour")
    p.poly([b[1], b[0], b[5], b[4], b[3], b[2]], "armour")
    if p.level < 2:
        for x in (x0, x0 + 2.2, x0 + 4.4, x1, x1 + 0.7):
            pts = outline(x)
            for i in range(1, len(ring) - 1):
                p.beam(v(pts[i]) * 1.0 + v(0, 0.02, 0), v(pts[i + 1]) + v(0, 0.02, 0), 0.2, 0.16, "rusty" if x > x1 else "dark-steel", up=(1, 0, 0))
    # Shoulder tanks and a bridge on top.
    for side in (-1, 1):
        p.tube((x0 + 0.5, top * 0.62, side * (half + 0.10)), (x0 + 4.0, top * 0.62, side * (half + 0.10)), 0.34, p.at(10, 6, 4), "white", caps="rusty")
    p.prism([(-2.6, top), (0.3, top), (0.0, h), (-2.4, h)], -1.15, 1.15, "armour", side="armour", tops={2: "sheet"})
    if p.level < 2:
        p.picture([(0.18, top + 0.10, 1.0), (0.18, top + 0.10, -1.0), (0.0, h - 0.10, -1.0), (0.0, h - 0.10, 1.0)], "windscreen")
    # The tribe's colour: two broad bands over the back, seen from anywhere above.
    p.tribe()
    lift = 0.05
    for lo, hi in ((x0 + 0.35, x0 + 1.25), (x1 - 1.9, x1 - 0.5)):
        wide = half * 0.62
        p.poly([(lo, top + lift, wide), (hi, top + lift, wide), (hi, top + lift, -wide), (lo, top + lift, -wide)], "flag")
        for side in (-1, 1):
            quad = [(lo, top * 0.55, side * (half + lift)), (hi, top * 0.55, side * (half + lift)), (hi, top + lift, side * (wide + 0.02)), (lo, top + lift, side * (wide + 0.02))]
            p.poly(quad if side > 0 else quad[::-1], "flag")
    p.plain()
    # Doors on both long sides and the open front with its awning.
    if p.level < 2:
        for side, face in ((1, "+z"), (-1, "-z")):
            p.onto(0.7, 0.12, side * half, face, 1.5, 1.6, "hatch")
        p.onto(x1, 0.12, 0, "+x", 2.4, 1.9, "roller")
    p.sheet(lambda s, t: (x1 + 1.35 - 1.4 * t, 1.95 + 0.62 * t - 0.18 * math.sin(math.pi * s), 1.7 - 3.4 * s), p.at(4, 2, 1), p.at(2, 1), "tarp", thick=0.03)
    if p.level < 2:
        for z in (-1.6, 1.6):
            p.beam((x1 + 1.28, 0, z), (x1 + 1.28, 1.95, z), 0.08, 0.08, "wood")
    for side in (-1, 1):
        lamp(p, 0.7, 1.86, side * (half + 0.10), (1.2, 0.09, 0.08))
        if p.level < 1:
            for x in (-2.2, -1.2):
                lamp(p, x, 0.95, side * (half + 0.03), (0.45, 0.22, 0.05), "lamp-cold")
    # Antenna, dish and flag.
    if p.level < 2:
        p.pipe([(-1.9, h, -0.6), (-1.9, h + 2.6, -0.6)], 0.045, "dark-steel")
        for y in (0.9, 1.5, 2.1):
            p.beam((-2.35, h + y, -0.6), (-1.45, h + y, -0.6), 0.04, 0.04, "steel")
        p.lathe((-0.9, h + 0.35, 0.55), (-0.45, h + 0.75, 0.75), [(0, 0.12), (0.1, 0.40), (0.26, 0.62), (0.24, 0.56), (0.08, 0.1)], p.at(12, 7), "white")
        solar(p, 1.45, top + 0.42, 0, 1.0, 2.2, pitch=16)
    lamp(p, -1.9, h + 2.7, -0.6, (0.18, 0.18, 0.18), "lamp-red")
    flag(p, 2.35, top, -1.1, 3.4)
    if p.level < 1:
        crates(p, ((w / 2 - 0.5, 2.55, 0.7), (w / 2 - 0.4, -2.6, 0.62), (w / 2 - 1.25, -2.8, 0.5)), "camp")
        drum(p, -w / 2 + 0.5, 0.1, d / 2 - 0.25, 0.3, 0.85)
        drum(p, -w / 2 + 1.15, 0.1, d / 2 - 0.2, 0.3, 0.85, "blue", lid=False)
    return {"doors": [[0.7, 0, d / 2 + 0.6], [0.7, 0, -d / 2 - 0.6], [w / 2 + 0.6, 0, 0]], "smoke": [-1.2, h, 0]}


def shelter(p, w, h, d):
    """Three cargo boxes to sleep in, under one patched sail."""
    foundation(p, w, d, "dirt", 0.06)
    long = w / 3 - 0.16
    for i, (cell, high) in enumerate((("rust", 1.85), ("container", 2.0), ("sheet", 1.8))):
        x0 = -w / 2 + 0.1 + i * (w / 3)
        container(p, x0, x0 + long, 0.06, -d / 2 + 0.25, d / 2 - 0.25, high, cell)
        if p.level < 2:
            p.onto(x0 + long * 0.34, 0.08, d / 2 - 0.25, "+z", 0.85, 1.5, "hatch", off=0.10)
            p.onto(x0 + long * 0.80, 0.85, d / 2 - 0.25, "+z", 0.55, 0.55, "window", off=0.10)
            p.onto(x0 + long * 0.5, 0.75, -d / 2 + 0.25, "-z", 1.0, 0.65, "window", off=0.10)
        lamp(p, x0 + long * 0.34, 1.68, d / 2 - 0.12, (0.5, 0.08, 0.06))
    # The sail hangs between poles, lower at the edges.
    def sail(s, t):
        x, z = -w / 2 - 0.1 + (w + 0.2) * s, d / 2 + 0.45 - (d + 0.9) * t
        tent = 1 - abs(2 * t - 1)
        return (x, 1.92 + 0.68 * tent ** 0.8 - 0.16 * math.sin(math.pi * s * 3) ** 2 * tent, z)
    p.sheet(sail, p.at(12, 6, 2), p.at(6, 2, 2), "tarp", thick=0.03 if p.level < 2 else 0.0)
    p.tribe()
    p.sheet(lambda s, t: v(sail(0.36 + 0.28 * s, t)) + v(0, 0.035, 0), p.at(4, 2, 1), p.at(6, 2, 2), "flag")
    p.plain()
    if p.level < 2:
        for x in (-w / 2 + 0.05, w / 2 - 0.05):
            for z in (-d / 2 - 0.35, d / 2 + 0.35):
                p.beam((x, FOOT, z), (x, 1.98, z), 0.09, 0.09, "wood")
    if p.level < 1:
        # Washing on a line, bedding, a stove pipe.
        p.pipe([(w * 0.18, 1.8, -0.9), (w * 0.18, h + 0.45, -0.9)], 0.07, "rusty")
        for i in range(3):
            x = -w * 0.28 + i * 0.85
            p.box((x, 0.06, d / 2 + 0.05), (x + 0.6, 0.32, d / 2 + 0.42), ("tarp", "olive", "leather")[i])
    return {"doors": [[-w / 3 + 0.2, 0, d / 2 + 0.6], [0.2, 0, d / 2 + 0.6], [w / 3 + 0.2, 0, d / 2 + 0.6]]}


def greenhouse(p, w, h, d):
    """A tunnel of film over ribs, half rolled up, so that the rows of plants are seen from above."""
    foundation(p, w, d, "sheet", 0.30, over=0.0)
    p.poly([(-w / 2 + 0.12, 0.34, d / 2 - 0.12), (w / 2 - 0.12, 0.34, d / 2 - 0.12), (w / 2 - 0.12, 0.34, -d / 2 + 0.12), (-w / 2 + 0.12, 0.34, -d / 2 + 0.12)], "soil")
    ribs, steps = 7, p.at(8, 5, 3)
    arc = lambda x, a, lift=0.0: v(x, 0.30 + (h - 0.34 + lift) * math.sin(a), (d / 2 - 0.10 + lift) * math.cos(a))
    if p.level < 2:
        for i in range(ribs):
            x = -w / 2 + 0.1 + (w - 0.2) * i / (ribs - 1)
            for k in range(steps):
                p.beam(arc(x, math.pi * k / steps), arc(x, math.pi * (k + 1) / steps), 0.07, 0.07, "steel" if i % 3 else "white", caps=False)
        for a in (0.5, 1.0, math.pi / 2, math.pi - 1.0, math.pi - 0.5):
            p.beam(arc(-w / 2 + 0.1, a), arc(w / 2 - 0.1, a), 0.045, 0.045, "steel", caps=False)
    # Film over the two ends and the far flank; the rest is open to the light.
    def film(x0, x1, a0, a1, cell="film"):
        n = p.at(5, 3, 2)
        for k in range(n):
            a, b = a0 + (a1 - a0) * k / n, a0 + (a1 - a0) * (k + 1) / n
            out = lambda angle: v(0, math.sin(angle), math.cos(angle))
            p.poly([arc(x0, a, 0.04), arc(x1, a, 0.04), arc(x1, b, 0.04), arc(x0, b, 0.04)], cell, [out(a), out(a), out(b), out(b)])
            p.poly([arc(x1, a, 0.02), arc(x0, a, 0.02), arc(x0, b, 0.02), arc(x1, b, 0.02)], cell, [out(a), out(a), out(b), out(b)])
    film(-w / 2 + 0.1, -w / 2 + 1.45, 0.05, math.pi - 0.05)
    film(w / 2 - 1.45, w / 2 - 0.1, 0.05, math.pi - 0.05)
    film(-w / 2 + 1.45, w / 2 - 1.45, math.pi - 0.95, math.pi - 0.05)
    p.tribe()
    film(-w / 2 + 1.45, -w / 2 + 2.15, 0.05, math.pi - 0.05, "flag")
    p.plain()
    if p.level < 2:
        for side, x in (("+x", w / 2 - 0.1), ("-x", -w / 2 + 0.1)):
            p.onto(x, 0.12, 0, side, 1.2, 1.75, "hatch")
    # Rows of plants: low leaves, tall vines with fruit.
    rows = ((-1.65, "vine"), (-0.85, "leaf"), (0.0, "vine"), (0.85, "leaf"), (1.65, "vine"))
    if p.level < 2:
        for z, kind in rows:
            p.box((-w / 2 + 0.5, 0.30, z - 0.27), (w / 2 - 0.5, 0.46, z + 0.27), "planks", top="soil")
            count = p.at(12, 6)
            for i in range(count):
                x = -w / 2 + 0.85 + (w - 1.7) * i / (count - 1)
                tall = between(0.55, 0.8, z, i) if kind == "vine" else between(0.24, 0.34, z, i)
                p.lump((x, 0.46 + tall * 0.45, z), (between(0.24, 0.33, z, i, "r"), tall * 0.62, 0.27), p.at(6, 5), p.at(3, 2), "leaf", ("plant", z, i), rough=0.28, sink=-0.8)
                if kind == "vine" and p.level < 1 and i % 2:
                    p.lump((x + 0.1, 0.46 + tall * 0.8, z + 0.17), (0.09, 0.09, 0.09), 5, 3, "fruit", ("fruit", z, i), rough=0.0, sink=-1)
    else:
        for z, _ in rows:
            p.box((-w / 2 + 0.5, 0.30, z - 0.25), (w / 2 - 0.5, 0.85, z + 0.25), "leaf")
    for z in (-1.25, 1.25) if p.level < 2 else (0,):
        lamp(p, 0, 1.70, z * 0.75, (w * 0.62, 0.07, 0.12), "lamp-violet")
    if p.level < 1:
        p.tube((w / 2 - 0.25, 0.0, d / 2 + 0.35), (w / 2 - 0.25, 1.35, d / 2 + 0.35), 0.36, 10, "blue", caps=True)
        p.pipe([(w / 2 - 0.25, 1.2, d / 2 + 0.2), (w / 2 - 0.6, 1.2, d / 2 - 0.3), (w / 2 - 0.6, 0.5, d / 2 - 0.3)], 0.04, "rubber")
    return {"doors": [[w / 2 + 0.6, 0, 0], [-w / 2 - 0.6, 0, 0]], "work": [[x, 0.3, z] for z in (-1.25, 1.25) for x in (-2.4, 0, 2.4)]}


def condenser(p, w, h, d):
    """A tower that wrings water from the night air: a tank, a waist of fins and a crown of sails."""
    foundation(p, w, d, top=0.2, over=0.05)
    n = p.at(14, 8, 5)
    p.lathe((0, 0.1, 0), (0, 9, 0), [(0, 1.15), (0.12, 1.22), (1.45, 1.22), (1.75, 0.95), (1.9, 0.62)], n, "white")
    p.tribe().lathe((0, 0.1, 0), (0, 9, 0), [(0.72, 1.245), (1.12, 1.245)], n, "flag")
    p.plain()
    p.lathe((0, 0.1, 0), (0, 9, 0), [(1.7, 0.60), (3.5, 0.52), (3.9, 0.75)], p.at(10, 7, 4), "dark-steel")
    count = p.at(5, 3, 2)
    for i in range(count):
        y = 2.15 + 1.35 * i / max(count - 1, 1)
        p.lathe((0, y, 0), (0, 9, 0), [(0, 0.55), (0.03, 1.02 - 0.06 * i), (0.07, 1.02 - 0.06 * i), (0.10, 0.55)], n, "copper")
    # Six mesh sails that catch the mist, spread like a flower.
    sails = p.at(6, 6, 4)
    for i in range(sails):
        yaw = 360 / sails * i + 15
        p.moved(0, 0, 0, yaw)
        low, high = 3.75, h - 0.05
        blade = [(0.45, low, 0.18), (0.45, low, -0.18), (1.38, high, -0.52), (1.38, high, 0.52)]
        for side in (1, -1):
            quad = [(x, y, z) for x, y, z in blade][::side]
            if i % 2:
                p.tribe()
            p.poly(quad, "flag" if i % 2 else "film")
            p.plain()
        if p.level < 2:
            p.beam((0.42, low - 0.05, 0), (1.42, high + 0.02, 0), 0.06, 0.06, "dark-steel")
        p.still()
    p.lathe((0, 3.9, 0), (0, 9, 0), [(0, 0.35), (0.9, 0.12), (0.95, 0.0)], p.at(8, 5, 3), "steel")
    lamp(p, 0, h - 0.18, 0, (0.16, 0.2, 0.16), "lamp-blue")
    for i in range(p.at(4, 4, 2)):
        a = math.radians(45 + 90 * i)
        lamp(p, 1.23 * math.cos(a), 1.45, 1.23 * math.sin(a), (0.2, 0.2, 0.2), "lamp-blue")
    # Pipes and a basin to draw from.
    if p.level < 2:
        for i in range(3):
            a = math.radians(120 * i + 30)
            c, s = math.cos(a), math.sin(a)
            p.pipe([(0.55 * c, 3.4, 0.55 * s), (0.98 * c, 3.2, 0.98 * s), (0.98 * c, 1.5, 0.98 * s)], 0.05, "copper")
        p.box((0.75, 0.0, 0.85), (1.6, 0.62, 1.6), "sheet")
        p.picture([(0.80, 0.63, 1.55), (1.55, 0.63, 1.55), (1.55, 0.63, 0.90), (0.80, 0.63, 0.90)], "water")
        p.pipe([(0.85, 1.0, 0.85), (1.12, 1.05, 1.12), (1.12, 0.75, 1.12)], 0.045, "steel")
    if p.level < 1:
        p.picture([(-0.35, 0.55, 1.228), (0.35, 0.55, 1.228), (0.35, 0.80, 1.228), (-0.35, 0.80, 1.228)], "gauges")
        drum(p, -1.2, 0.2, 1.2, 0.26, 0.75, "blue", lid=False)
    return {"doors": [[1.9, 0, 1.9]]}


def workshop(p, w, h, d):
    """A saw-toothed shed open to the yard, with a crane over it and machines in pieces."""
    foundation(p, w, d)
    z0, z1 = -d / 2 + 0.1, d * 0.16
    eave = h * 0.70
    # Back, sides and the front with its wide mouth.
    p.box((-w / 2 + 0.1, 0.1, z0), (w / 2 - 0.1, eave, z0 + 0.14), "container")
    for x in (-w / 2 + 0.1, w / 2 - 0.24):
        p.box((x, 0.1, z0), (x + 0.14, eave, z1), "rust")
    p.box((-w / 2 + 0.1, eave - 0.55, z1 - 0.14), (w / 2 - 0.1, eave, z1), "sheet", bottom=True)
    p.box((-w / 2 + 0.1, 0.1, z1 - 0.14), (-w / 2 + 1.5, eave - 0.5, z1), "sheet")
    if p.level < 2:
        p.picture([(-w / 2 + 1.5, eave - 0.52, z1 + 0.02), (w / 2 - 0.1, eave - 0.52, z1 + 0.02), (w / 2 - 0.1, eave - 0.20, z1 + 0.02), (-w / 2 + 1.5, eave - 0.20, z1 + 0.02)], "stripes")
        p.onto(-w / 2 + 0.8, 0.12, z1, "+z", 0.95, 1.7, "hatch")
        p.onto(-w / 2 + 0.1, 0.9, (z0 + z1) / 2, "-x", 1.6, 1.0, "window")
        p.onto(w / 2 - 0.1, 0.9, (z0 + z1) / 2, "+x", 1.6, 1.0, "vent")
    # Three teeth: each a slope of sheet and an upright of glass.
    teeth = 3
    for i in range(teeth):
        a, b = -w / 2 + (w * i) / teeth, -w / 2 + w * (i + 1) / teeth
        ridge = h - 0.05
        p.poly([(a, eave, z1 + 0.15), (b, eave + 0.02, z1 + 0.15), (b, eave + 0.02, z0 - 0.15), (a, eave, z0 - 0.15)][::-1], "iron") if p.level < 1 else None
        cell = ("sheet", "rust", "container")[i]
        slope = [(a, ridge, z1 + 0.15), (b, eave, z1 + 0.15), (b, eave, z0 - 0.15), (a, ridge, z0 - 0.15)]
        p.poly(slope, cell)
        p.poly([(a, eave, z0 - 0.15), (a, eave, z1 + 0.15), (a, ridge, z1 + 0.15), (a, ridge, z0 - 0.15)], "solar" if i else "glass")
        p.poly([(a, eave, z1 + 0.15), (b, eave, z1 + 0.15), (a, ridge, z1 + 0.15)], "armour")
        p.poly([(b, eave, z0 - 0.15), (a, eave, z0 - 0.15), (a, ridge, z0 - 0.15)], "armour")
        if i == 1:
            p.tribe()
            lift = v(0.012, 0.03, 0)
            p.poly([v(q) + lift for q in ((a + 0.1, ridge - 0.04, z1 - 0.4), (b - 0.1, eave + 0.04, z1 - 0.4), (b - 0.1, eave + 0.04, z0 + 0.4), (a + 0.1, ridge - 0.04, z0 + 0.4))], "flag")
            p.plain()
    lamp(p, w * 0.06, eave - 0.62, z1 - 0.1, (w * 0.55, 0.08, 0.1))
    # The crane, in the tribe's colour.
    cx, cz, top = w / 2 - 0.55, d / 2 - 0.45, h + 1.15
    p.tribe()
    p.beam((cx, 0, cz), (cx, top, cz), 0.24, 0.24, "flag")
    p.beam((cx + 0.7, top - 0.05, cz + 0.05), (-w * 0.16, top + 0.05, cz - 0.7), 0.16, 0.22, "flag")
    p.plain()
    if p.level < 2:
        p.beam((cx, top - 0.9, cz), (cx - 1.3, top - 0.06, cz - 0.15), 0.1, 0.1, "dark-steel")
        p.beam((-w * 0.13, top, cz - 0.68), (-w * 0.13, 1.55, cz - 0.68), 0.03, 0.03, "black")
        # What hangs from it: an engine block over a gutted chassis.
        p.box((-w * 0.13 - 0.4, 1.0, cz - 0.95), (-w * 0.13 + 0.4, 1.55, cz - 0.42), "dark-steel", top="grate", bottom=True)
        p.box((-w * 0.13 - 1.3, 0.35, cz - 1.05), (-w * 0.13 + 1.2, 0.5, cz - 0.32), "rusty", bottom=True)
        for x in (-w * 0.13 - 0.9, -w * 0.13 + 0.85):
            for z in (cz - 1.2, cz - 0.16):
                p.lathe((x, 0.33, z - 0.1), (x, 0.33, z + 0.1), [(0, 0.33), (0.2, 0.33)], p.at(10, 6), "rubber", first=True, last=True)
    if p.level < 1:
        # Tyres, a bench and drums.
        for i in range(3):
            p.lathe((-w / 2 + 0.75, 0.12 + 0.24 * i, d / 2 - 0.6), (-w / 2 + 0.75, 9, d / 2 - 0.6), [(0, 0.40), (0.04, 0.46), (0.18, 0.46), (0.22, 0.40)], 12, "rubber", last="black")
        drum(p, -w / 2 + 1.6, 0.1, d / 2 - 0.5, 0.3, 0.85)
        p.box((0.6, 0.1, z0 + 0.3), (3.4, 0.95, z0 + 0.95), "planks")
        lamp(p, 1.4, 1.03, z0 + 0.6, (0.2, 0.12, 0.2))
    return {"doors": [[0.6, 0, d / 2 + 0.6], [-w / 2 + 0.8, 0, d / 2 + 0.6]], "work": [[-w * 0.13, 0, d / 2 - 0.2], [w * 0.2, 0, d * 0.3]], "sparks": [-w * 0.13, 1.0, cz - 0.68]}


def storehouse(p, w, h, d):
    """Tanks and a rack of cargo boxes around a loading floor."""
    foundation(p, w, d)
    n = p.at(14, 8, 6)
    high = h - 0.55
    for i, (x, cell) in enumerate(((-w * 0.33, "white"), (0.0, "sheet"), (w * 0.33, "white"))):
        z = -d * 0.18
        p.lathe((x, 0.1, z), (x, 9, z), [(0, 1.02), (high * 0.5, 1.02), (high - 0.25, 1.02), (high - 0.02, 0.86)], n, cell)
        p.tribe().lathe((x, 0.1, z), (x, 9, z), [(high - 0.02, 0.87), (high + 0.30, 0.30), (high + 0.34, 0.0)], n, "flag")
        p.plain()
        if p.level < 2:
            for y in (0.7, 1.7):
                p.lathe((x, 0.1 + y, z), (x, 9, z), [(0, 1.02), (0.02, 1.06), (0.10, 1.06), (0.12, 1.02)], n, "dark-steel")
        if p.level < 1:
            p.lathe((x, 0.1, z), (x, 9, z), [(high + 0.3, 0.16), (high + 0.5, 0.16)], 7, "dark-steel", last=True)
            for side in (-0.16, 0.16):
                p.beam((x + side, 0.1, z + 1.10), (x + side, high + 0.1, z + 1.10), 0.04, 0.04, "steel")
            for k in range(7):
                p.beam((x - 0.16, 0.45 + 0.34 * k, z + 1.10), (x + 0.16, 0.45 + 0.34 * k, z + 1.10), 0.03, 0.03, "steel", caps=False)
    if p.level < 2:
        p.pipe([(-w * 0.33, high * 0.92, -d * 0.18 - 1.12), (w * 0.33, high * 0.92, -d * 0.18 - 1.12)], 0.08, "orange")
        p.beam((-w * 0.33, high + 0.12, -d * 0.18 + 0.62), (w * 0.33, high + 0.12, -d * 0.18 + 0.62), 0.42, 0.05, "grate")
    # Boxes at the front, open racks between them.
    container(p, -w / 2 + 0.05, -w / 2 + 2.35, 0.12, d / 2 - 1.25, d / 2 - 0.05, 1.15, "container")
    container(p, w / 2 - 2.35, w / 2 - 0.05, 0.12, d / 2 - 1.25, d / 2 - 0.05, 1.15, "rust")
    p.sheet(lambda s, t: (-1.15 + 2.3 * s, 1.42 + 0.22 * t - 0.12 * math.sin(math.pi * s), d / 2 + 0.1 - 1.3 * t), p.at(4, 2, 1), p.at(2, 1), "tarp", thick=0.03)
    if p.level < 1:
        for x in (-0.75, 0.0, 0.75):
            p.slab((x, 0.40, d / 2 - 0.65), (0.6, 0.55, 0.6), "planks", between(-10, 10, "store", x))
        for i, x in enumerate((-w / 2 + 0.6, -w / 2 + 1.35)):
            drum(p, x, 1.3, d / 2 - 0.65, 0.26, 0.7, ("orange", "blue")[i], lid=i == 0)
        p.slab((w / 2 - 1.2, 1.5, d / 2 - 0.65), (0.8, 0.5, 0.6), "planks", 12)
    if p.level < 2:
        p.onto(-w / 2 + 1.2, 0.14, d / 2 - 0.05, "+z", 1.6, 1.05, "roller", off=0.10)
        p.onto(w / 2 - 1.2, 0.14, d / 2 - 0.05, "+z", 1.6, 1.05, "roller", off=0.10)
    lamp(p, 0, 1.62, d / 2 - 0.9, (2.0, 0.08, 0.08), "lamp-cold")
    return {"doors": [[0, 0, d / 2 + 0.6], [w / 2 + 0.6, 0, 0], [-w / 2 - 0.6, 0, 0]]}


def barracks(p, w, h, d):
    """A bunker with sloped armour, a lookout and a yard behind sandbags."""
    foundation(p, w, d)
    top, inset = h * 0.74, 0.85
    a = [(-w / 2 + 0.05, d / 2 - 0.05), (w / 2 - 0.05, d / 2 - 0.05), (w / 2 - 0.05, -d / 2 + 0.05), (-w / 2 + 0.05, -d / 2 + 0.05)]
    b = [(-w / 2 + inset, d / 2 - inset), (w / 2 - inset, d / 2 - inset), (w / 2 - inset, -d / 2 + inset), (-w / 2 + inset, -d / 2 + inset)]
    for i in range(4):
        j = (i + 1) % 4
        p.poly([(a[i][0], 0.1, a[i][1]), (a[j][0], 0.1, a[j][1]), (b[j][0], top, b[j][1]), (b[i][0], top, b[i][1])], "armour")
    p.poly([(x, top, z) for x, z in b], "concrete")
    if p.level < 2:
        # Ribs over the slopes, slits between them.
        for i in range(6):
            x = -w / 2 + 1.35 + (w - 2.7) * i / 5
            for side in (-1, 1):
                p.beam((x, 0.1, side * (d / 2 - 0.02)), (x, top + 0.06, side * (d / 2 - inset)), 0.16, 0.16, "dark-steel", up=(1, 0, 0))
        for x in (-2.3, -0.75, 2.3):
            for side in (-1, 1):
                y0, y1 = 1.25, 1.55
                at = lambda y: side * (d / 2 - 0.05 - (inset - 0.05) * (y - 0.1) / (top - 0.1) + 0.03)
                quad = [(x - 0.45, y0, at(y0)), (x + 0.45, y0, at(y0)), (x + 0.45, y1, at(y1)), (x - 0.45, y1, at(y1))]
                p.glow().poly(quad if side > 0 else quad[::-1], "lamp-red")
                p.plain()
    # The way in at both long sides: a porch.
    for side in (-1, 1):
        z0, z1 = sorted((side * (d / 2 - 0.9), side * (d / 2 + 0.05)))
        p.box((0.25, 0.1, z0), (1.85, 1.95, z1), "sheet")
        if p.level < 2:
            p.onto(1.05, 0.12, side * (d / 2 + 0.05), "+z" if side > 0 else "-z", 1.2, 1.65, "hatch")
    # The roof: a broad field of the tribe's colour, a lookout, a mast.
    p.tribe()
    p.box((-w / 2 + 1.25, top, -d / 2 + 1.25), (0.2, top + 0.06, d / 2 - 1.25), "flag")
    p.plain()
    p.lathe((1.75, top, 0), (1.75, 9, 0), [(0, 0.95), (h - top - 0.25, 0.85), (h - top - 0.05, 0.55)], p.at(8, 6, 4), "armour", last="dark-steel")
    lamp(p, 2.58, top + 0.38, 0, (0.10, 0.12, 0.9), "lamp-cold")
    if p.level < 2:
        p.tube((1.75, h - 0.05, 0), (1.75, h + 1.5, 0), 0.04, p.at(5, 3), "dark-steel")
        p.beam((1.4, h + 1.15, 0), (2.1, h + 1.15, 0), 0.03, 0.03, "steel")
        for z in (-0.95, 0.95):
            p.box((-2.9, top + 0.06, z - 0.32), (-2.2, top + 0.48, z + 0.32), "steel")
    lamp(p, 1.75, h + 1.52, 0, (0.13, 0.13, 0.13), "lamp-red")
    if p.level < 1:
        # Targets and a rack in the yard.
        sandbags(p, [(w / 2 - 0.35, d / 2 + 0.25), (w / 2 - 2.1, d / 2 + 0.25)])
        sandbags(p, [(-w / 2 + 0.4, d / 2 + 0.25), (-w / 2 + 2.6, d / 2 + 0.25)])
        crates(p, ((-w / 2 + 0.5, -d / 2 - 0.1, 0.55),), "barracks")
    return {"doors": [[1.05, 0, d / 2 + 0.7], [1.05, 0, -d / 2 - 0.7]], "work": [[-2.0, 0, d / 2 + 1.2], [2.6, 0, d / 2 + 1.2]]}


def infirmary(p, w, h, d):
    """A clean white module with a green cross on its roof, a ward of film beside it."""
    foundation(p, w, d)
    x0, x1 = -w / 2 + 0.1, w * 0.18
    top = h - 0.35
    bevel = 0.45
    p.prism([(x0, 0.1), (x1, 0.1), (x1, top - bevel), (x1 - bevel, top), (x0 + bevel, top), (x0, top - bevel)], -d / 2 + 0.15, d / 2 - 0.15, "white")
    middle = (x0 + x1) / 2
    p.box((middle - 1.25, top, -1.25), (middle + 1.25, top + 0.10, 1.25), "white")
    if p.level < 2:
        p.picture([(middle - 1.2, top + 0.11, 1.2), (middle + 1.2, top + 0.11, 1.2), (middle + 1.2, top + 0.11, -1.2), (middle - 1.2, top + 0.11, -1.2)], "cross")
    else:
        p.box((middle - 1.0, top + 0.1, -0.3), (middle + 1.0, top + 0.13, 0.3), "medic-green")
        p.box((middle - 0.3, top + 0.1, -1.0), (middle + 0.3, top + 0.135, 1.0), "medic-green")
    p.tribe()
    for z in (-d / 2 + 0.40, d / 2 - 0.40):
        p.box((x0 + bevel, top, z - 0.25), (x1 - bevel, top + 0.05, z + 0.25), "flag")
    for side in (-1, 1):
        p.onto(middle, 0.35, side * (d / 2 - 0.15), "+z" if side > 0 else "-z", x1 - x0 - 0.3, 0.32, "flag")
    p.plain()
    # The ward: ribs and film.
    n = p.at(7, 4, 3)
    r = d / 2 - 0.35
    arc = lambda x, a: v(x, 0.1 + (h - 0.75) * math.sin(a), r * math.cos(a))
    for k in range(n):
        a, b = math.pi * k / n, math.pi * (k + 1) / n
        out = lambda angle: v(0, math.sin(angle), math.cos(angle))
        p.poly([arc(x1, a), arc(w / 2 - 0.15, a), arc(w / 2 - 0.15, b), arc(x1, b)], "film", [out(a), out(a), out(b), out(b)])
    p.poly([arc(w / 2 - 0.15, math.pi - math.pi * k / n) for k in range(n + 1)], "film")
    if p.level < 2:
        for x in (x1 + 0.05, (x1 + w / 2) / 2, w / 2 - 0.12):
            for k in range(n):
                p.beam(arc(x, math.pi * k / n) * 1.0, arc(x, math.pi * (k + 1) / n), 0.09, 0.09, "steel", caps=False)
        for side, face in ((1, "+z"), (-1, "-z")):
            p.onto(middle - 0.9, 0.12, side * (d / 2 - 0.15), face, 1.1, 1.7, "hatch", off=0.06)
            p.onto(middle + 0.7, 0.9, side * (d / 2 - 0.15), face, 1.1, 0.7, "window", off=0.06)
        p.onto(w / 2 - 0.15, 0.1, 0, "+x", 1.1, 1.6, "tarp")
    for side in (-1, 1):
        lamp(p, middle - 0.9, 1.95, side * (d / 2 - 0.08), (1.0, 0.09, 0.07), "lamp-cold")
    lamp(p, (x1 + w / 2) / 2, h - 0.60, 0, (1.4, 0.06, 0.12), "lamp-warm")
    if p.level < 1:
        for z in (-0.4, 0.45):
            p.tube((x0 - 0.12, 0.1, z), (x0 - 0.12, 1.4, z), 0.19, 9, "steel", caps=True)
        # A stretcher at the door.
        p.box((middle - 0.6, 0.38, d / 2 + 0.06), (middle + 1.2, 0.44, d / 2 + 0.56), "pale-cloth", bottom=True)
        for z in (d / 2 + 0.08, d / 2 + 0.54):
            p.beam((middle - 0.8, 0.38, z), (middle + 1.4, 0.38, z), 0.05, 0.05, "wood")
    return {"doors": [[middle - 0.9, 0, d / 2 + 0.6], [middle - 0.9, 0, -d / 2 - 0.6], [w / 2 + 0.6, 0, 0]]}


def guard_post(p, w, h, d):
    """A tower on splayed legs with plates around its deck and a searchlight."""
    deck = h * 0.62
    foundation(p, w * 0.5, d * 0.5, over=0.0)
    legs = [(x, z) for x in (-1, 1) for z in (-1, 1)]
    for x, z in legs:
        p.beam((x * (w / 2 - 0.05), FOOT, z * (d / 2 - 0.05)), (x * 0.82, deck, z * 0.82), 0.16, 0.16, "rusty")
    if p.level < 2:
        for i, ((ax, az), (bx, bz)) in enumerate((((-1, -1), (1, -1)), ((1, -1), (1, 1)), ((1, 1), (-1, 1)), ((-1, 1), (-1, -1)))):
            for y0, y1 in ((0.3, 1.5), (1.5, 2.7)):
                s0, s1 = 1.25 - 0.14 * y0, 1.25 - 0.14 * y1
                p.beam((ax * s0, y0, az * s0), (bx * s1, y1, bz * s1), 0.06, 0.06, "dark-steel", caps=False)
    p.box((-1.08, deck, -1.08), (1.08, deck + 0.12, 1.08), "planks", bottom=True)
    # Breastwork of odd plates.
    for i, (face, cell, high) in enumerate((("+x", "armour", 0.95), ("+z", "sheet", 0.85), ("-x", "rust", 0.80), ("-z", "container", 0.90))):
        lo, hi = {"+x": ((1.02, -1.12), (1.12, 1.12)), "-x": ((-1.12, -1.12), (-1.02, 1.12)), "+z": ((-1.12, 1.02), (1.12, 1.12)), "-z": ((-1.12, -1.12), (1.12, -1.02))}[face]
        p.box((lo[0], deck - 0.08, lo[1]), (hi[0], deck + high, hi[1]), cell, bottom=True)
        if p.level < 2:
            p.tribe().onto(*{"+x": (1.12, deck + 0.1, 0), "-x": (-1.12, deck + 0.1, 0), "+z": (0, deck + 0.1, 1.12), "-z": (0, deck + 0.1, -1.12)}[face], face, 0.95, 0.6, "flag", off=0.02)
            p.plain()
    # The roof in the tribe's colour, on four posts.
    for x, z in legs:
        p.beam((x * 0.98, deck, z * 0.98), (x * 0.98, h - 0.1, z * 0.98), 0.08, 0.08, "dark-steel", caps=False)
    p.tribe()
    p.sheet(lambda s, t: (-1.3 + 2.6 * s, h - 0.12 + 0.26 * (1 - abs(2 * s - 1)) , 1.3 - 2.6 * t), p.at(4, 2, 2), 1, "flag", thick=0.05)
    p.plain()
    # The light and a gun on the rail.
    p.lathe((1.05, deck + 1.18, 0.55), (1.55, deck + 1.08, 0.55), [(0, 0.12), (0.12, 0.22), (0.34, 0.24)], p.at(10, 6, 4), "dark-steel", first=True)
    p.glow().lathe((1.05, deck + 1.18, 0.55), (1.55, deck + 1.08, 0.55), [(0.335, 0.215), (0.34, 0.0)], p.at(10, 6, 4), "lamp-warm")
    p.plain()
    if p.level < 2:
        p.box((0.75, deck + 0.98, -0.62), (1.25, deck + 1.14, -0.46), "iron", bottom=True)
        p.tube((1.25, deck + 1.06, -0.54), (1.95, deck + 1.06, -0.54), 0.03, p.at(6, 3), "iron", caps=True)
        for z in (-0.2, 0.2):
            p.beam((-1.45, 0, z), (-1.10, deck + 0.1, z), 0.05, 0.05, "wood")
    if p.level < 1:
        for k in range(8):
            y = 0.35 + 0.36 * k
            x = -1.45 + 0.35 * y / (deck + 0.1)
            p.beam((x, y, -0.2), (x, y, 0.2), 0.04, 0.04, "wood", caps=False)
        sandbags(p, [(1.55, -1.0), (1.55, 1.0)])
    return {"doors": [[-1.9, 0, 0]], "stand": [[0.45, deck + 0.12, 0]], "muzzle": [1.95, deck + 1.06, -0.54]}


BUILDINGS = {"camp": camp, "shelter": shelter, "greenhouse": greenhouse, "condenser": condenser, "workshop": workshop,
             "storehouse": storehouse, "barracks": barracks, "infirmary": infirmary, "guard-post": guard_post}
# What each is built of, for its frame and its ruin.
WALLS = {"camp": ("sheet", "armour"), "shelter": ("container", "rust"), "greenhouse": ("film", "sheet"), "condenser": ("white", "copper"), "workshop": ("container", "rust"),
         "storehouse": ("white", "sheet"), "barracks": ("armour", "concrete"), "infirmary": ("white", "film"), "guard-post": ("sheet", "rust")}


def frame(p, name, w, h, d):
    """A building half way up: posts and beams, some walls, scaffolding around it and the material beside it."""
    foundation(p, w, d)
    walls = WALLS[name]
    nx, nz = max(2, round(w / 2.4)), max(2, round(d / 2.4))
    xs = [-w / 2 + 0.15 + (w - 0.3) * i / nx for i in range(nx + 1)]
    zs = [-d / 2 + 0.15 + (d - 0.3) * i / nz for i in range(nz + 1)]
    high = h * 0.86
    edge = [(x, zs[0]) for x in xs] + [(xs[-1], z) for z in zs[1:]] + [(x, zs[-1]) for x in xs[-2::-1]] + [(xs[0], z) for z in zs[-2:0:-1]]
    for i, (x, z) in enumerate(edge):
        up = high * (1.0 if i % 3 else between(0.7, 0.95, name, "post", i))
        p.beam((x, 0.1, z), (x, up, z), 0.13, 0.13, "rusty")
        if p.level < 2 and i % 3 and (i + 1) % 3:
            x1, z1 = edge[(i + 1) % len(edge)]
            p.beam((x, high - 0.08, z), (x1, high - 0.08, z1), 0.10, 0.12, "rusty")
    # Panels as far as they have come.
    for i, (x, z) in enumerate(edge):
        x1, z1 = edge[(i + 1) % len(edge)]
        rise = high * between(0.0, 0.95, name, "wall", i)
        if rise < h * 0.28:
            continue
        a, b = v(x, 0.1, z), v(x1, 0.1, z1)
        p.beam(a + UP * rise / 2, b + UP * rise / 2, 0.08, rise, walls[i % 2])
    if p.level < 2:
        for x in xs[1:-1]:
            p.beam((x, high, -d / 2 + 0.15), (x, high, d / 2 - 0.15), 0.10, 0.14, "dark-steel")
    # Scaffolding on the long sides.
    for side in (-1, 1):
        z0, z1 = side * (d / 2 + 0.25), side * (d / 2 + 0.85)
        count = max(2, round(w / 2.2))
        for i in range(count + 1):
            x = -w / 2 + w * i / count
            for z in (z0, z1):
                p.beam((x, FOOT, z), (x, h * 0.98, z), 0.06, 0.06, "wood", caps=p.level < 1)
            if p.level < 1 and i < count:
                p.beam((x, 0.3, z1), (x + w / count, h * 0.5, z1), 0.05, 0.05, "wood", caps=False)
        for y in (h * 0.45, h * 0.88):
            lo, hi = sorted((z0, z1))
            p.box((-w / 2 - 0.1, y, lo), (w / 2 + 0.1, y + 0.06, hi), "planks", bottom=p.level < 2)
    # A strip of cloth says whose it will be.
    p.tribe()
    for side in (-1, 1):
        z = side * (d / 2 + 0.90)
        p.onto(-w * 0.2, h * 0.52, z, "+z" if side > 0 else "-z", min(1.8, w * 0.5), h * 0.34, "flag", off=0.0)
    p.box((-0.5, high + 0.07, -d / 2 + 0.1), (0.5, high + 0.10, d / 2 - 0.1), "flag")
    p.plain()
    if p.level < 1:
        # What is still to be put up.
        for i in range(4):
            p.slab((w * 0.18, 0.18 + 0.07 * i, -d * 0.12), (1.5, 0.05, 1.0), walls[i % 2], between(-8, 8, name, "stack", i))
        for i in range(3):
            p.beam((-w * 0.32, 0.18 + 0.1 * (i // 2), -0.5 + 0.13 * i), (-w * 0.32 + min(2.0, w * 0.4), 0.18 + 0.1 * (i // 2), -0.4 + 0.13 * i), 0.1, 0.1, "rusty")
        lamp(p, w / 2 + 0.05, h * 0.98 + 0.08, d / 2 + 0.55, (0.16, 0.16, 0.16))
    return {}


def broken_floor(p, w, d, key):
    """What is left of a foundation: bitten off all around, with sand blown over its edge."""
    n = p.at(22, 14, 9)
    rim = []
    for i in range(n):
        a = -2 * math.pi * i / n
        x, z = math.cos(a), math.sin(a)
        square = 1 / max(abs(x), abs(z))
        reach = (0.35 + 0.65 * square) * between(0.80, 1.04, key, "floor", i)
        rim.append((x * reach * w / 2, z * reach * d / 2))
    p.poly([(x, 0.08, z) for x, z in rim], "concrete")
    for i, (x, z) in enumerate(rim):
        a, b = rim[(i + 1) % n]
        p.poly([(x, 0.08, z), (x * 1.09, -0.12, z * 1.09), (a * 1.09, -0.12, b * 1.09), (a, 0.08, b)], "soil")


def ruin(p, name, w, h, d):
    """What fire and shells leave of a building."""
    broken_floor(p, w, d, name)
    walls = WALLS[name]
    nx, nz = max(2, round(w / 1.5)), max(2, round(d / 1.5))
    edge = [(-w / 2 + 0.1 + (w - 0.2) * i / nx, d / 2 - 0.1) for i in range(nx)] + [(w / 2 - 0.1, d / 2 - 0.1 - (d - 0.2) * i / nz) for i in range(nz)]
    edge += [(w / 2 - 0.1 - (w - 0.2) * i / nx, -d / 2 + 0.1) for i in range(nx)] + [(-w / 2 + 0.1, -d / 2 + 0.1 + (d - 0.2) * i / nz) for i in range(nz)]
    tall = [h * max(0.0, between(-0.25, 0.62, name, "ruin", i // 2) + between(-0.1, 0.1, name, "tooth", i)) for i in range(len(edge))]
    for i, (x, z) in enumerate(edge):
        j = (i + 1) % len(edge)
        a, b = (x, z), edge[j]
        lo, hi = tall[i], tall[j] if between(0, 1, name, "gap", i) > 0.25 else 0.1
        if max(lo, hi) < 0.25:
            continue
        cell = walls[0] if i % 3 else "scorched"
        out = v(b[1] - a[1], 0, a[0] - b[0]).normalized() * -0.09
        front = [v(a[0], 0, a[1]), v(b[0], 0, b[1]), v(b[0], hi + 0.05, b[1]), v(a[0], lo + 0.05, a[1])]
        back = [q + out for q in front]
        p.poly(front, "scorched")
        p.poly(back[::-1], cell)
        p.poly([front[3], front[2], back[2], back[3]], "rusty")
        if p.level < 1 and i % 2:
            p.beam((a[0], lo, a[1]), (a[0] + between(-0.2, 0.2, name, i, "rx"), lo + 0.7, a[1] + between(-0.2, 0.2, name, i, "rz")), 0.05, 0.05, "rusty")
    heap(p, -w * 0.38, w * 0.36, -d * 0.36, d * 0.34, 0.05, h * 0.26, (name, "heap"), cell="junk")
    # The roof came down.
    for i in range(p.at(5, 3, 2)):
        x, z = between(-w * 0.28, w * 0.28, name, "roof", i), between(-d * 0.25, d * 0.25, name, "roof", i, "z")
        size = (min(2.6, w * 0.42), 0.07, min(1.9, d * 0.4))
        p.slab((x, h * 0.24 + 0.1 * i, z), size, walls[i % 2] if i % 3 else "rust", between(0, 180, name, i, "yaw"), between(-28, 28, name, i, "pitch"), between(-24, 24, name, i, "roll"))
    shards(p, 8, w * 0.7, d * 0.7, h * 0.22, (name, "shards"), size=1.2)
    p.tribe().slab((w * 0.1, h * 0.36, d * 0.1), (1.2, 0.03, 0.8), "flag", 30, 14, -18)
    p.plain()
    if name == "condenser":
        p.lathe((-0.9, 0.55, -0.6), (1.6, 0.75, 0.9), [(0, 0.62), (1.6, 0.55), (2.3, 0.3)], p.at(10, 6, 4), "white", first="black", last="black")
    if name == "guard-post":
        p.beam((-1.1, 0.1, -1.0), (0.9, 1.9, 0.8), 0.16, 0.16, "rusty")
        p.beam((1.0, 0.1, -1.0), (-0.6, 1.4, 1.2), 0.16, 0.16, "rusty")
    return {}


# -- resource sites ---------------------------------------------------------------------------------------------------

STATES = ("full", "half", "low")


def deposit(p, good, state):
    """What can be taken at a site, about 4 m across: plenty, half gone, nearly used up."""
    left = {"full": 1.0, "half": 0.6, "low": 0.25}[state]
    if good == "water":
        # A burst main in a broken well: the level sinks and the mud around it dries.
        n = p.at(16, 9, 6)
        p.lathe((0, -0.6, 0), (0, 9, 0), [(0, 2.15), (0.95, 2.05), (1.0, 1.95), (1.0, 1.70), (0.6, 1.62)], n, "concrete")
        depth = {"full": 0.32, "half": 0.12, "low": -0.02}[state]
        reach = {"full": 1.72, "half": 1.66, "low": 0.85}[state]
        p.poly([(1.70 * math.cos(-2 * math.pi * i / n), -0.03, 1.70 * math.sin(-2 * math.pi * i / n)) for i in range(n)], "soil")
        p.round_picture((0, depth, 0) if state != "low" else (0.3, 0.02, 0.2), reach, n, "water", (0, 1, 0))
        # The pump with its long handle.
        p.tube((-1.55, 0, -1.15), (-1.55, 1.75, -1.15), 0.14, p.at(9, 6, 4), "blue", caps=True)
        if p.level < 2:
            p.pipe([(-1.55, 1.35, -1.15), (-0.95, 1.40, -0.72), (-0.95, 1.12, -0.72)], 0.08, "steel")
            p.beam((-2.35, 1.35, -1.72), (-1.45, 1.82, -1.08), 0.07, 0.07, "rusty")
            p.pipe([(2.3, 0.15, 1.1), (1.2, 0.55, 0.6)], 0.26, "rust", sides=(9, 6))
        if p.level < 1 and state != "low":
            for i in range(int(7 * left)):
                a = between(0, 6.28, "reed", i)
                p.lump((2.25 * math.cos(a), 0.2, 2.25 * math.sin(a)), (0.2, 0.42, 0.2), 5, 3, "leaf", ("reed", i), rough=0.3)
        if p.level < 1:
            for i in range(3):
                p.slab((1.9 * math.cos(i * 2.1 + 0.6), 0.12, 1.9 * math.sin(i * 2.1 + 0.6)), (0.6, 0.3, 0.45), "concrete", i * 50, 12, 8)
    elif good == "fuel":
        spots = [(-1.35 + 0.72 * i, -1.1 + 0.72 * j) for j in range(4) for i in range(4)]
        order = sorted(range(len(spots)), key=lambda i: C["rnd"]("drums", i))[:max(3, round(len(spots) * left))]
        for i in order:
            x, z = spots[i][0] + between(-0.08, 0.08, "d", i), spots[i][1] + between(-0.08, 0.08, "d", i, 1)
            if i % 7 == 3:
                a = between(0, 3.1, "roll", i)
                drum(p, x - 0.4 * math.cos(a), 0.31, z - 0.4 * math.sin(a), 0.31, 0.88, "rust" if i % 2 else "orange", along=(math.cos(a), 0, math.sin(a)))
            else:
                drum(p, x, 0, z, 0.31, 0.88, ("orange", "red", "orange", "rust")[i % 4])
        if state == "full" and p.level < 2:
            for x, z in ((-0.63, -0.4), (0.1, -0.4), (-0.25, 0.3)):
                drum(p, x, 0.9, z, 0.31, 0.88, "orange")
        # An oily patch, and the pump stand of an old station.
        p.poly([((1.9 + 0.35 * math.sin(3 * a)) * math.cos(-a), 0.03, (1.7 + 0.3 * math.cos(2 * a)) * math.sin(-a)) for a in [2 * math.pi * i / 14 for i in range(14)]], "scorched")
        p.box((1.55, 0, -0.35), (2.05, 1.65, 0.35), "sheet")
        if p.level < 2:
            p.onto(1.55, 0.9, 0, "-x", 0.6, 0.45, "gauges")
            p.pipe([(1.6, 1.3, 0.42), (1.35, 0.6, 0.6), (1.5, 0.95, 0.85)], 0.035, "rubber")
    elif good == "scrap":
        size = {"full": (2.2, 1.5), "half": (1.85, 0.85), "low": (1.3, 0.32)}[state]
        heap(p, -size[0], size[0], -size[0] * 0.9, size[0] * 0.9, 0.0, size[1], ("scrap", state))
        shards(p, {"full": 22, "half": 14, "low": 7}[state], size[0] * 2.3, size[0] * 2.0, size[1] * 0.55 + 0.08, ("scrap", state), size=1.15)
        if p.level < 2 and state != "low":
            # The flank of something big sticks out.
            p.slab((0.5, size[1] * 0.75, -0.3), (2.2, 0.12, 1.3), "container", 24, 28, 14)
            p.lathe((-1.1, size[1] * 0.7, 0.6), (-0.8, size[1] * 0.7 + 0.5, 1.2), [(0, 0.55), (0.26, 0.55)], p.at(12, 7), "rubber", first="rusty", last="rusty")
    else:
        # A buried store: crates and tins around a torn-open box.
        p.box((-1.9, -0.4, -1.25), (0.3, 0.75, 1.25), "container", top="iron")
        p.slab((-1.95, 0.85, 0.0), (0.08, 1.1, 2.3), "container", pitch=36)
        spots = [(0.95, -0.95), (1.7, -0.35), (0.85, 0.05), (1.6, 0.6), (0.95, 1.05), (2.0, 1.35), (-0.8, 1.75), (0.1, 1.85), (-0.7, -1.75), (0.35, -1.8)]
        count = max(2, round(len(spots) * left))
        for i, (x, z) in enumerate(spots[:count]):
            size, yaw = between(0.52, 0.68, "tin", i), between(-25, 25, "tin", i, 1)
            p.slab((x, size / 2, z), (size, size, size), "planks", yaw, top=("leaf", "straw", "planks")[i % 3])
            if state == "full" and i % 3 == 2:
                p.slab((x + 0.05, size + 0.22, z), (0.46, 0.44, 0.46), "olive", yaw + 20)
        for i in range(round(6 * left)):
            x, z = -1.5 + 0.55 * (i % 3), -0.7 + 0.8 * (i // 3)
            p.lump((x, 0.95, z), (0.32, 0.26, 0.24), p.at(7, 5, 4), p.at(4, 3, 2), "straw", ("sack", i), rough=0.12, sink=-0.8, flat=False)
        if p.level < 1:
            for i in range(round(8 * left)):
                p.tube((0.5 + between(0, 1.4, "can", i), 0, between(-1.6, 1.9, "can", i, 2)), (0.5 + between(0, 1.4, "can", i), 0.24, between(-1.6, 1.9, "can", i, 2)), 0.10, 7, "steel" if i % 2 else "red", caps=True)
    return {"reach": 2.2}


# -- scenery ----------------------------------------------------------------------------------------------------------


def rock(p, which):
    """A boulder inside a 2 m cube about its middle, to be scaled; its foot is sunk."""
    n, r = p.at((14, 7), (8, 5), (5, 3))
    p.lump((0, 0, 0), (0.98, 0.98, 0.98), n, r, "rock", ("rock", which), rough=(0.10, 0.17, 0.13)[which - 1], sink=-0.95)
    if p.level < 2:
        # A second block leans on it, so that it is no ball.
        x, z = ((0.45, 0.4), (-0.5, 0.35), (0.35, -0.5))[which - 1]
        p.lump((x, -0.35, z), (0.52, 0.55, 0.45), p.at(9, 6), p.at(5, 3), "rock", ("rock", which, "foot"), rough=0.18, sink=-0.95)
    return {}


def broken_wall(p, which):
    """Six metres of concrete wall that lost its top, 0.8 m thick and up to 3 m high."""
    count, w = 7, 6.0
    tall = [between(1.0, 3.0, "wall", which, i) for i in range(count + 1)]
    tall[0], tall[-1] = tall[0] * 0.55, tall[-1] * 0.7
    t = 0.32
    for i in range(count):
        x0, x1 = -w / 2 + w * i / count, -w / 2 + w * (i + 1) / count
        a, b = tall[i], tall[i + 1]
        window = i in (2, 5) and min(a, b) > 1.7
        for z, flip in ((t, False), (-t, True)):
            spans = [(FOOT, 0.8), (1.6, None)] if window else [(FOOT, None)]
            for low, high in spans:
                quad = [(x0, low, z), (x1, low, z), (x1, high or b, z), (x0, high or a, z)]
                p.poly(quad[::-1] if flip else quad, "concrete")
        if window:
            p.poly([(x0, 0.8, t), (x1, 0.8, t), (x1, 0.8, -t), (x0, 0.8, -t)], "concrete")
            for x, turn in ((x0, 1), (x1, -1)):
                p.poly([(x, 0.8, t), (x, 0.8, -t), (x, 1.6, -t), (x, 1.6, t)][::turn], "concrete")
        p.poly([(x0, a, t), (x1, b, t), (x1, b, -t), (x0, a, -t)], "rock")
        if p.level < 1:
            for k in range(2):
                x = x0 + (x1 - x0) * (0.3 + 0.4 * k)
                y = a + (b - a) * (0.3 + 0.4 * k)
                p.beam((x, y - 0.05, 0.12 - 0.24 * k), (x + between(-0.3, 0.3, "rod", which, i, k), y + between(0.3, 0.75, "rod", which, i, k, 1), 0.12 - 0.24 * k), 0.035, 0.035, "rusty")
    p.poly([(-w / 2, FOOT, -t), (-w / 2, FOOT, t), (-w / 2, tall[0], t), (-w / 2, tall[0], -t)], "concrete")
    p.poly([(w / 2, FOOT, t), (w / 2, FOOT, -t), (w / 2, tall[-1], -t), (w / 2, tall[-1], t)], "concrete")
    if p.level < 2:
        for i in range(p.at(9, 4)):
            side = 1 if i % 2 else -1
            x, z = between(-w / 2, w / 2, "rubble", which, i), side * between(0.5, 1.15, "rubble", which, i, 1)
            size = between(0.3, 0.75, "rubble", which, i, 2)
            p.slab((x, size * 0.18, z), (size, size * 0.6, size * 0.7), "concrete", between(0, 90, which, i), between(-20, 20, which, i, 1), between(-20, 20, which, i, 2))
    return {}


def hulk(p):
    """The shell of a walking machine from before, half sunk: 6.8 x 2.6 x 3.0."""
    p.moved(y=-0.15, roll=6, pitch=-2)
    body = [(-3.2, 0.0), (2.6, 0.0), (3.3, 0.75), (2.9, 1.35), (0.9, 1.75), (-2.6, 1.70), (-3.3, 1.0)]
    p.prism(body, -1.05, 1.05, "rust", side="rust", tops={3: "armour", 4: "armour"})
    for side in (-1, 1):
        # Track guards, half torn off, over sunk wheels.
        z0, z1 = sorted((side * 1.0, side * 1.45))
        p.box((-3.1, 0.55, z0), (0.6 if side > 0 else 2.7, 0.85, z1), "armour", bottom=p.level < 1)
        if p.level < 2:
            for x in (-2.6, -1.5, -0.4, 0.7, 1.8):
                p.lathe((x, 0.22, z0), (x, 0.22, z1), [(0, 0.42), (z1 - z0, 0.42)], p.at(10, 6), "rusty", first=True, last=True)
    p.lathe((-0.6, 1.70, 0), (-0.6, 9, 0), [(0, 1.15), (0.55, 0.95), (0.75, 0.60)], p.at(9, 7, 5), "rust", last="scorched")
    p.beam((0.2, 2.10, 0.1), (3.0, 1.75, 0.75), 0.18, 0.18, "dark-steel")
    if p.level < 1:
        p.tube((-0.9, 2.35, 0.2), (-0.9, 2.50, 0.2), 0.30, 9, "iron", caps="black")
        p.slab((-1.15, 2.62, 0.55), (0.6, 0.06, 0.6), "rust", roll=60)
        for x, z in ((-2.4, 0.4), (-2.0, -0.5), (1.6, 0.2)):
            p.box((x - 0.35, 1.5, z - 0.25), (x + 0.35, 1.80, z + 0.25), "armour")
    p.still()
    if p.level < 2:
        heap(p, -3.4, 0.2, -1.5, 1.5, -0.2, 0.55, "sand", cell="dirt")
    return {}


def scrub(p, which):
    """Dry thorn: nobody is stopped by it."""
    count = p.at(9, 5, 3)
    for i in range(count):
        a = 2 * math.pi * i / count + between(-0.3, 0.3, "scrub", which, i)
        reach, high = between(0.45, 0.95, "scrub", which, i, 1), between(0.4, 0.95, "scrub", which, i, 2)
        knee = v(reach * 0.45 * math.cos(a), high * 0.55, reach * 0.45 * math.sin(a))
        tip = v(reach * math.cos(a + 0.3), high, reach * math.sin(a + 0.3))
        p.beam((0, -0.1, 0), knee, 0.05, 0.05, "wood", caps=False)
        p.beam(knee, tip, 0.03, 0.03, "wood", caps=False)
        if p.level < 2 and i % 3:
            p.lump(tip, (0.17, 0.12, 0.17), 5, 3 if p.level < 1 else 2, "olive" if i % 2 else "stalk", ("tuft", which, i), rough=0.35, sink=-1)
    return {}


def road(p, which):
    """A broken length of old road, half under the sand: flat, to be driven over. Three slabs that
    still meet, 6.7 m long, with a crumbled edge and what is left of the line in the middle."""
    for i in range(3):
        x = -2.23 + 2.23 * i
        lift = between(-0.01, 0.05, "road", which, i)
        turn = between(-1.6, 1.6, "road", which, i, 2)
        p.slab((x, lift - 0.12, between(-0.12, 0.12, "road", which, i, 1)), (2.27, 0.3, (3.9, 4.2, 3.7)[i]), "asphalt", turn, between(-0.8, 0.8, "road", which, i, 3), between(-0.8, 0.8, "road", which, i, 4))
        for side in (-1, 1) if p.level == 0 else ():
            for part in range(2):
                wide = between(0.35, 0.95, "road", which, i, side, part)
                off = 1.95 + between(-0.1, 0.35, "road", which, i, side, part, 1)
                p.slab((x - 0.55 + 1.1 * part, lift - 0.15, side * off), (between(0.7, 1.15, "road", which, i, side, part, 2), 0.3, wide), "asphalt", between(-16, 16, "road", which, i, side, part, 3), 0, side * between(1, 5, "road", which, i, side, part, 4))
        if p.level < 2 and i != 2:
            p.slab((x + (0.35 if i else -0.2), lift + 0.034, 0), (1.5 if i else 0.9, 0.012, 0.15), "bone", turn)
    return {}


PIECES = {}
for _trade in TRADES:
    for _sex in SEXES:
        PIECES[f"person.{_trade}.{_sex}"] = lambda p, t=_trade, b=_sex: person(p, t, b)
for _age in AGES:
    for _sex in ("girl", "boy"):
        PIECES[f"person.{_age}.{_sex}"] = lambda p, t=_age, b=_sex: person(p, t, b)
PIECES.update({"vehicle.truck": truck, "vehicle.buggy": buggy, "wreck.truck": lambda p: wreck(p, "truck"), "wreck.buggy": lambda p: wreck(p, "buggy")})
for _good in LOADS:
    PIECES[f"load.{_good}"] = lambda p, g=_good: load(p, g)
    PIECES[f"pack.{_good}"] = lambda p, g=_good: bundle(p, g)
for _name, _size in SIZES.items():
    PIECES[f"building.{_name}"] = lambda p, n=_name, s=_size: BUILDINGS[n](p, *s)
    PIECES[f"frame.{_name}"] = lambda p, n=_name, s=_size: frame(p, n, *s)
    PIECES[f"ruin.{_name}"] = lambda p, n=_name, s=_size: ruin(p, n, *s)
for _good in LOADS:
    for _state in STATES:
        PIECES[f"deposit.{_good}.{_state}"] = lambda p, g=_good, s=_state: deposit(p, g, s)
for _i in (1, 2, 3):
    PIECES[f"scenery.rock-{_i}"] = lambda p, i=_i: rock(p, i)
    PIECES[f"scenery.wall-{_i}"] = lambda p, i=_i: broken_wall(p, i)
PIECES.update({"scenery.hulk": hulk, "scenery.scrub-1": lambda p: scrub(p, 1), "scenery.scrub-2": lambda p: scrub(p, 2), "scenery.road": lambda p: road(p, 1)})

# How far occlusion reaches, and the ground it counts.
REACH = {"person": (0.35, 0.0), "pack": (0.3, None), "load": (0.8, 1.08), "vehicle": (1.2, 0.0), "wreck": (1.2, 0.0)}


def material(images):
    known = bpy.data.materials.get(MATERIAL)
    if known:
        return known
    made = bpy.data.materials.new(MATERIAL)
    made.use_nodes = True
    made.use_backface_culling = True
    nodes, links = made.node_tree.nodes, made.node_tree.links
    shader = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
    colour, packed = (nodes.new("ShaderNodeTexImage") for _ in range(2))
    colour.image, packed.image = images
    light = nodes.new("ShaderNodeVertexColor")
    light.layer_name = "Color"
    mix = nodes.new("ShaderNodeMix")
    mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
    mix.inputs["Factor"].default_value = 1
    links.new(colour.outputs["Color"], mix.inputs["A"])
    links.new(light.outputs["Color"], mix.inputs["B"])
    links.new(mix.outputs["Result"], shader.inputs["Base Color"])
    split = nodes.new("ShaderNodeSeparateColor")
    links.new(packed.outputs["Color"], split.inputs["Color"])
    links.new(split.outputs["Green"], shader.inputs["Roughness"])
    links.new(split.outputs["Blue"], shader.inputs["Metallic"])
    return made


def build(piece, collection, level, images, clips=True):
    """One piece; returns its root, its nodes and what the descriptor says of it."""
    part = Part(level)
    info = PIECES[piece](part) or {}
    reach, ground = REACH.get(piece.split(".")[0], (3.0, 0.0))
    if piece.startswith("scenery.rock"):
        ground = -0.6
    root, made = part.objects(f"wasteland.{piece}", material(images), collection, reach, ground)
    if clips and piece.startswith("person") and level == 0:
        animate(part, made, clips_of(piece.split(".")[1]))
    return root, made, info


def pages():
    """The atlas as two packed images."""
    colour, packed = A["paint"]()
    return C["make_image"]("wasteland-colour", colour, True), C["make_image"]("wasteland-packed", packed, False)


def card(collection, images):
    """A square metre that carries the pages out of Blender."""
    part = Part(0)
    part.add([v(0, 0, 0), v(1, 0, 0), v(1, 1, 0), v(0, 1, 0)], [Vector((0, 0, 1))] * 4, [(0, 0), (1, 0), (1, 1), (0, 1)])
    return part.objects("wasteland.atlas", material(images), collection, 1.0, None)


def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) != {"schemaVersion", "piece", "level"}:
        raise ValueError("wasteland-kit arguments must be {schemaVersion: 1, piece, level}")
    if arguments["piece"] != "atlas" and arguments["piece"] not in PIECES:
        raise ValueError(f"wasteland-kit piece must be atlas or one of {', '.join(PIECES)}")
    if arguments["level"] not in (0, 1, 2):
        raise ValueError("wasteland-kit level must be 0, 1 or 2")
    wanted = {"common", "atlas"} if arguments["piece"] == "atlas" else {"common", "atlas", "colour", "packed"}
    if set(inputs) != wanted:
        raise ValueError(f"wasteland-kit piece {arguments['piece']} takes the inputs {', '.join(sorted(wanted))}")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use_common(inputs.load_source("common"))
    atlas = inputs.load_source("atlas")
    atlas["use_common"](inputs.load_source("common"))
    use_atlas(atlas)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    piece, level = arguments["piece"], arguments["level"]
    collection, info = bpy.context.scene.collection, {}
    if piece == "atlas":
        card(collection, pages())
    else:
        images = [bpy.data.images.load(str(inputs[name])) for name in ("colour", "packed")]
        images[0].name, images[1].name = "wasteland-colour", "wasteland-packed"
        images[1].colorspace_settings.name = "Non-Color"
        _, _, info = build(piece, collection, level, images)
    moves = piece.startswith("person") and level == 0
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=False, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=False, export_vertex_color="MATERIAL", export_image_format="AUTO",
        export_animations=moves, export_animation_mode="NLA_TRACKS", export_force_sampling=True, export_optimize_animation_size=True, export_optimize_animation_keep_anim_object=True,
        export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    count = sum(len(polygon.vertices) - 2 for obj in collection.objects if obj.type == "MESH" for polygon in obj.data.polygons)
    return {"recipe": RECIPE, "piece": piece, "level": level, "unit": "meter", "axes": "right-handed-y-up", "triangleCount": count, **info}
