"""Orthogonal Village footprints in bay coordinates and equal-pitch straight-skeleton roofs."""

import hashlib
import math
import sys
from functools import lru_cache
from importlib.resources import as_file, files
from typing import NamedTuple

import bpy
from mathutils import Vector

solver = None
WHEEL = "py_straight_skeleton-0.1.0-py3-none-any.whl"
SHA = "f9602b88d09147bf69551ec81e209281eca3e295a40b7d6e26ee0921b8c8d317"
DIRECTIONS = ((1, 0), (0, 1), (-1, 0), (0, -1))


def load_solver(path):
    if hashlib.sha256(path.read_bytes()).hexdigest() != SHA:
        raise ValueError("Expected the pinned py_straight_skeleton 0.1.0 wheel")
    sys.path.insert(0, str(path.resolve()))
    try:
        import py_straight_skeleton as solver

        if solver.__version__ != "0.1.0":
            raise ValueError("Different straight skeleton version already loaded")
        return solver.compute_skeleton
    finally:
        sys.path.pop(0)


@lru_cache(maxsize=1)
def packaged_solver():
    with as_file(files(__package__).joinpath(WHEEL)) as path:
        return load_solver(path)


class Run(NamedTuple):
    x: int
    y: int
    turn: int
    length: int

    @property
    def normal(self):
        dx, dy = DIRECTIONS[self.turn]
        return dy, -dx


def runs(points):
    if (
        not isinstance(points, list)
        or not 4 <= len(points) <= 64
        or any(
            not isinstance(p, list) or len(p) != 2 or any(type(v) is not int or abs(v) > 64 for v in p)
            for p in points
        )
    ):
        raise ValueError("Use 4–64 corners on the bay grid within ±64 bays")
    edges = []
    seen = set()
    for (x, y), (a, b) in zip(points, points[1:] + points[:1], strict=True):
        if (x == a) == (y == b):
            raise ValueError("Each edge must span whole bays on one axis")
        length = abs(a - x) + abs(b - y)
        dx, dy = (a - x) // length, (b - y) // length
        for i in range(length):
            key = (x + i * dx, y + i * dy)
            if key in seen:
                raise ValueError("The footprint crosses or touches itself")
            seen.add(key)
        edges.append(Run(x, y, DIRECTIONS.index((dx, dy)), length))
    if any(edge.turn == edges[i - 1].turn for i, edge in enumerate(edges)):
        raise ValueError("Merge consecutive collinear edges")
    if area(points) <= 0:
        raise ValueError("List corners counterclockwise")
    return edges


def area(points):
    return sum(a[0] * b[1] - a[1] * b[0] for a, b in zip(points, points[1:] + points[:1], strict=True)) / 2


def cells(edges):
    for y in range(min(e.y for e in edges), max(e.y for e in edges)):
        crossings = sorted(
            e.x for i, e in enumerate(edges) if (e.y > y) != (edges[(i + 1) % len(edges)].y > y)
        )
        for left, right in zip(crossings[::2], crossings[1::2], strict=True):
            for x in range(left, right):
                yield x, y


def validate(plan, kinds, finishes):
    if set(plan) - {"outline", "levels", "tiles", "pitch", "stair"}:
        raise ValueError("Outline walls and roof use the same perimeter")
    pitch = plan.get("pitch", 40)
    if type(pitch) not in (int, float) or not 20 <= pitch <= 60:
        raise ValueError("Roof pitch must be 20–60 degrees")
    edges = runs(plan["outline"])
    levels = plan.get("levels", [])
    if not isinstance(levels, list) or len(levels) not in (1, 2) or (len(levels) == 2) != ("stair" in plan):
        raise ValueError("Use one storey or two with a stair")
    if sum(e.length for e in edges) > 128 or area(plan["outline"]) > 256:
        raise ValueError("At most 128 wall bays and 256 floor tiles per storey")
    for level, spec in enumerate(levels):
        if (
            not isinstance(spec, dict)
            or set(spec) != {"finish", *(str(i) for i in range(len(edges)))}
            or spec["finish"] not in finishes
        ):
            raise ValueError("Supply a finish and one wall row per edge")
        access = False
        for i, e in enumerate(edges):
            row = spec[str(i)]
            if not isinstance(row, str) or len(row) != e.length or set(row) - kinds.keys() - {"O"}:
                raise ValueError(f"Check bay count and openings on edge {i}")
            if set(row) & set("DPO"):
                access = True
        if access != (level == 0):
            raise ValueError("Provide ground access only")
    if "stair" in plan:
        if not isinstance(plan["stair"], list) or len(plan["stair"]) != 2:
            raise ValueError("Provide the stair landing cell [x,y]")
        x, y = plan["stair"]
        if (
            type(x) is not int
            or type(y) is not int
            or not {(x, y + i) for i in range(4)} <= set(cells(edges))
        ):
            raise ValueError("Provide four consecutive floor cells for stair and landings")
        for i, e in enumerate(edges):
            dx, dy = DIRECTIONS[e.turn]
            for j, c in enumerate(levels[0][str(i)]):
                if c in "DPO" and (
                    e.x + j * dx + (dx - dy - 1) // 2,
                    e.y + j * dy + (dx + dy - 1) // 2,
                ) in {(x, y + 1), (x, y + 2)}:
                    raise ValueError("Entrance blocked by stair")
    return edges


def from_face(obj, finish, tiles, pitch, *, metric=False):
    """Read the selected face in world metres. Keep the source sketch untouched."""
    if obj.type != "MESH" or len(obj.data.polygons) != 1 or obj.modifiers:
        raise ValueError("Select one flat, unmodified mesh with a single face")
    coords = [obj.matrix_world @ obj.data.vertices[i].co for i in obj.data.polygons[0].vertices]
    points = []
    for p in coords:
        if metric:
            if abs(p.z - coords[0].z) > 0.001:
                raise ValueError("Draw a horizontal face")
            points.append([round(p.x, 5), round(p.y, 5)])
            continue
        xy = [round(p.x / 2), round(p.y / 2)]
        if abs(p.z - coords[0].z) > 0.001 or any(abs(2 * v - p[k]) > 0.001 for k, v in enumerate(xy)):
            raise ValueError("Draw a horizontal face on the 2 m world grid")
        points.append(xy)
    if area(points) < 0:
        points.reverse()
    if metric:
        entry = max(range(len(points)), key=lambda i: math.dist(points[i], points[(i + 1) % len(points)]))
        return {"footprint": points, "entry": entry, "finish": finish, "tiles": tiles, "pitch": pitch}
    edges = runs(points)
    door = max(range(len(edges)), key=lambda i: edges[i].length)
    level = {"finish": finish}
    for i, e in enumerate(edges):
        row = list(("A." * e.length)[: e.length])
        if i == door:
            row[e.length // 2] = "D"
        level[str(i)] = "".join(row)
    return {"outline": points, "levels": [level], "tiles": tiles, "pitch": pitch}


@lru_cache(maxsize=64)
def roof_shape(edges, angle, solver):
    rim = []
    for i, e in enumerate(edges):
        prev = edges[i - 1]
        rim.append(
            (2 * e.x + 0.4 * (e.normal[0] + prev.normal[0]), 2 * e.y + 0.4 * (e.normal[1] + prev.normal[1]))
        )
    try:
        skeleton = solver(exterior=rim, holes=[])
        faces = [list(f[:-1]) for f in skeleton.get_faces()]
    except (RuntimeError, ValueError, AssertionError, IndexError, ZeroDivisionError) as exc:
        raise ValueError("Roof solver could not resolve these corners") from exc
    slope = math.tan(math.radians(angle))
    verts = [(n.position.x, n.position.y, n.time * slope) for n in skeleton.nodes]
    areas = [area([verts[i] for i in face]) for face in faces]
    if (
        len(faces) != len(edges)
        or min(areas) <= 0
        or not math.isclose(sum(areas), area(rim), abs_tol=0.0001)
    ):
        raise ValueError("Incomplete roof coverage")
    return tuple(verts), tuple(tuple(f) for f in faces)


def roof_geometry(edges, angle, materials):
    verts, faces = roof_shape(edges, angle, solver or packaged_solver())
    verts, faces = list(verts), list(faces)
    count = len(verts)
    rim = len(edges)
    # A closed timber lining, with one continuous tile projection per pitch.
    verts += [(x, y, z - 0.16) for x, y, z in verts]
    faces += [[i + count for i in reversed(f)] for f in faces]
    for i in range(rim):
        j = (i + 1) % rim
        faces.append([j, i, i + count, j + count])
    trim_start = len(faces)
    # Raised round ridge and hip covers. Leave the concave valley lines clear.
    for a, b in sorted(
        {
            tuple(sorted((a, b)))
            for face in faces[:rim]
            for a, b in zip(face, face[1:] + face[:1], strict=True)
        }
    ):
        if b < rim or (a < rim and (edges[a].turn - edges[a - 1].turn) % 4 == 3):
            continue
        p, q = Vector(verts[a]), Vector(verts[b])
        if (q - p).length < 0.001:
            continue
        rotation = (q - p).to_track_quat("Z", "Y")
        start = len(verts)
        for end in (p, q):
            for k in range(8):
                t = k * math.pi / 4
                verts.append(tuple(end + rotation @ Vector((0.12 * math.cos(t), 0.12 * math.sin(t), 0))))
        for k in range(8):
            i, j = start + k, start + (k + 1) % 8
            faces.append([i, j, j + 8, i + 8])
        faces.extend([list(range(start + 7, start - 1, -1)), list(range(start + 8, start + 16))])
    mesh = bpy.data.meshes.new("Hipped roof")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    for material in materials:
        mesh.materials.append(material)
    uv = mesh.uv_layers.new()
    for f in mesh.polygons:
        f.material_index = int(rim <= f.index < trim_start)
        tangent = Vector((0, 0, 1)).cross(f.normal)
        if tangent.length < 0.001:
            tangent = Vector((1, 0, 0))
        tangent.normalize()
        uphill = f.normal.cross(tangent)
        for loop in f.loop_indices:
            p = mesh.vertices[mesh.loops[loop].vertex_index].co
            uv.data[loop].uv = (p.dot(tangent) / 1.9, p.dot(uphill) / 1.8)
    return mesh


def roof_mesh(group, edges, angle, assets, height):
    source = assets["Roof_RoundTiles_4x4"].data.materials
    materials = [
        next(m for m in source if m.name.startswith(name)) for name in ("MI_RoundTiles", "MI_WoodTrim")
    ]
    mesh = roof_geometry(edges, angle, materials)
    obj = bpy.data.objects.new("Roof · straight skeleton", mesh)
    obj["village_asset"] = "Hip"
    obj.location.z = height + 0.12 - 0.4 * math.tan(math.radians(angle))
    group.objects.link(obj)
