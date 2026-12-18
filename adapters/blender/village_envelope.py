"""Generate architecture from a metric boundary. No modular geometry or bay rows."""

import itertools
from copy import deepcopy

import bmesh
import bpy
import numpy as np

if __package__:
    from . import floorplan, village_interior
    from . import village_outline as outline
else:
    import floorplan
    import village_interior
    import village_outline as outline


def validate(plan):
    if set(plan) - {
        "storeys",
        "rooms",
        "stairs",
        "footprint",
        "entry",
        "height",
        "spacing",
        "finish",
        "tiles",
        "pitch",
    }:
        raise ValueError("Top-down plans use a footprint and facade settings")
    points = plan["footprint"]
    if (
        not isinstance(points, list)
        or not 4 <= len(points) <= 64
        or any(
            not isinstance(p, list)
            or len(p) != 2
            or any(type(v) not in (int, float) or not abs(v) <= 128 for v in p)
            for p in points
        )
    ):
        raise ValueError("Use 4–64 corners within 128 m of the origin")
    for key, default, lo, hi in (("height", 3, 2.7, 4.5), ("spacing", 2.4, 1.8, 5), ("pitch", 40, 20, 60)):
        value = plan.get(key, default)
        if type(value) not in (int, float) or not lo <= value <= hi:
            raise ValueError(f"{key} must be between {lo} and {hi}")
    entry = plan.get("entry", 0)
    if type(entry) is not int or not 0 <= entry < len(points):
        raise ValueError("Choose an existing entry edge")
    edges = []
    bounds = []
    for i, ((x, y), (a, b)) in enumerate(zip(points, points[1:] + points[:1], strict=True)):
        length = abs(a - x) + abs(b - y)
        if (x == a) == (y == b) or length < (2.2 if i == entry else 1.25):
            raise ValueError("Use right angles and at least 1.25 m per wall, 2.2 m at the entry")
        turn = outline.DIRECTIONS.index(((a - x) / length, (b - y) / length))
        # Roof and handles share the solver's coordinate convention, without quantization.
        edges.append(outline.Run(x / 2, y / 2, turn, length / 2))
        bounds.append((min(x, a), min(y, b), max(x, a), max(y, b)))
    if any((e.turn - edges[i - 1].turn) % 2 == 0 for i, e in enumerate(edges)):
        raise ValueError("Remove collinear corners")
    for i, (l, b, r, t) in enumerate(bounds):
        for j, (x, y, u, v) in enumerate(bounds[:i]):
            if i - j not in (1, len(edges) - 1) and max(l - u, x - r, b - v, y - t) < 1.25:
                raise ValueError("Leave 1.25 m between non-adjacent walls")
    if not 0 < outline.area(points) <= 1024 or sum(e.length for e in edges) > 128:
        raise ValueError("Use a counterclockwise loop up to 1024 square metres and 256 m perimeter")
    floorplan.house(plan, edges)
    return tuple(edges)


def move(plan, edge, metres):
    result = deepcopy(plan)
    points = result["footprint"]
    before = validate(plan)
    nx, ny = before[edge].normal
    for i in (edge, (edge + 1) % len(points)):
        x, y = points[i]
        points[i] = [x + nx * metres, y + ny * metres]
    after = validate(result)
    if any(a.turn != b.turn for a, b in zip(before, after, strict=True)):
        raise ValueError("Cannot invert a wall")
    return result


def openings(length, entry, spacing):
    # Reserve the centre of the entrance elevation. Fit balanced windows to
    # remaining frontage, preserving clear widths even as their number changes.
    if entry:
        yield length / 2, 1.32, 0, 2.32
        span = length / 2 - 0.84
        count = int((span + 0.12) / spacing)
        for i in range(count):
            x = (i + 0.5) * span / count
            for centre in (x, length - x):
                yield centre, 1.02, 0.84, 2.17
    else:
        count = int((length + 0.15) / spacing)
        for i in range(count):
            yield (i + 0.5) * length / count, 1.02, 0.84, 2.17


class Surface:
    def __init__(self):
        self.vertices = []
        self.shared = {}
        self.faces = []
        self.indices = []

    def face(self, material, *points):
        indices = []
        for p in points:
            key = tuple(round(v, 6) for v in p)
            if key not in self.shared:
                self.shared[key] = len(self.vertices)
                self.vertices.append(p)
            indices.append(self.shared[key])
        self.faces.append(indices)
        self.indices.append(material)

    def mesh(self, group, label, materials):
        mesh = bpy.data.meshes.new(label)
        mesh.from_pydata(self.vertices, [], self.faces)
        for material in materials:
            mesh.materials.append(material)
        for f, i in zip(mesh.polygons, self.indices, strict=True):
            f.material_index = i
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
        uv = mesh.uv_layers.new()
        # Project axis-aligned faces in metres. Batch the corner attributes
        # so dragging long facades does not cross the Blender API per loop.
        ids = np.empty(len(mesh.loops), dtype=np.int32)
        mesh.loops.foreach_get("vertex_index", ids)
        points = np.asarray(self.vertices)[ids]
        counts = np.array([len(f) for f in self.faces])
        starts = np.cumsum(counts) - counts
        lo = np.minimum.reduceat(points, starts, axis=0)
        extent = np.maximum.reduceat(points, starts, axis=0) - lo
        axes = np.argsort(extent, axis=1)
        timber = np.array(self.indices) == 1
        # Restrict timber to the wood band of the trim atlas, grain lengthwise.
        horizontal = np.where(axes[:, 0] == 0, 1, 0)
        vertical = np.where(axes[:, 0] == 2, 1, 2)
        u = np.where(timber, axes[:, 2], horizontal)
        v = np.where(timber, axes[:, 1], vertical)
        loops = np.repeat(np.arange(len(counts)), counts)
        k = np.arange(len(ids))
        coords = points[k[:, None], np.column_stack((u[loops], v[loops]))] / 2
        wood = timber[loops]
        coords[wood, 1] = 0.405 + 0.75 * (2 * coords[wood, 1] - lo[loops[wood], v[loops[wood]]])
        uv.data.foreach_set("uv", coords.astype(np.float32).ravel())
        obj = bpy.data.objects.new(label, mesh)
        obj["village_asset"] = "Envelope " + label
        group.objects.link(obj)
        return obj


def build(group, block, assets, level=0):
    spec = block.levels[0]
    height = spec.get("height", 3)
    finish = spec.get("finish", "Lime")

    def material(key, name):
        return next(m for m in assets[key].data.materials if m.name.startswith(name))

    materials = [
        material(finish + " Wall", "MI_Plaster" if finish == "Lime" else "MI_UnevenBrick"),
        material("Lime Arch", "MI_WoodTrim."),
        material("Lime Arch", "MI_WindowGlass"),
        material("Floor_Brick", "MI_Brick"),
    ]
    shell, detail, deck = Surface(), Surface(), Surface()
    layout = floorplan.house(spec, block.edges)
    points = spec["footprint"]
    if not level:
        deck.face(3, *[(x, y, 0) for x, y in points])
        deck.face(3, *[(x, y, -0.15) for x, y in reversed(points)])
    for i, e in enumerate(block.edges):
        length = 2 * e.length
        dx, dy = outline.DIRECTIONS[e.turn]

        def point(u, z, inset=0, dx=dx, dy=dy, e=e):
            return 2 * e.x + dx * u - dy * inset, 2 * e.y + dy * u + dx * inset, z

        if not level:
            deck.face(3, point(0, 0), point(length, 0), point(length, -0.15), point(0, -0.15))
        side = (i - spec.get("entry", 0)) % len(block.edges)
        entrance = side == 0 and not level
        spacing = spec.get("spacing", 2.4)
        cuts = list(openings(length, entrance, spacing))
        if layout and side in (1, 3):
            cuts = []
            stair_side = 3 if spec.get("stairs", "left") == "left" else 1
            if not layout.flights or side != stair_side:
                walls = (0, *layout.divisions, length)
                for start, end in itertools.pairwise(walls):
                    cuts.extend(
                        (start + c, w, low, high)
                        for c, w, low, high in openings(end - start, False, spacing)
                    )
        xs = sorted([0, length] + [c + s * w / 2 for c, w, _, _ in cuts for s in (-1, 1)])
        zs = [0, 0.84, 2.17, 2.32, height]

        def boundary(u, z, inside, point=point, i=i, length=length, e=e):
            if not inside:
                return point(u, z)
            if u == 0:
                u += 0.22 if (e.turn - block.edges[i - 1].turn) % 4 == 1 else -0.22
            elif u == length:
                u -= 0.22 if (block.edges[(i + 1) % len(block.edges)].turn - e.turn) % 4 == 1 else -0.22
            return point(u, z, 0.22)

        for left, right in itertools.pairwise(xs):
            mid = (left + right) / 2
            span = next(((low, high) for c, w, low, high in cuts if abs(mid - c) < w / 2), None)
            for low, high in itertools.pairwise(zs):
                if span and span[0] <= low and high <= span[1]:
                    for x in (left, right):
                        shell.face(
                            0,
                            boundary(x, low, False),
                            boundary(x, high, False),
                            boundary(x, high, True),
                            boundary(x, low, True),
                        )
                    continue
                for inside in (False, True):
                    shell.face(
                        0,
                        boundary(left, low, inside),
                        boundary(right, low, inside),
                        boundary(right, high, inside),
                        boundary(left, high, inside),
                    )
            for z in [height] + ([0] if not span else [0, *span] if span[0] else [span[1]]):
                shell.face(
                    0,
                    boundary(left, z, False),
                    boundary(right, z, False),
                    boundary(right, z, True),
                    boundary(left, z, True),
                )

        def trim(a, b, z, t, front=0.09, back=-0.01, mat=1, point=point):
            detail.shared.clear()
            rings = [[point(u, h, -d) for u, h in ((a, z), (b, z), (b, t), (a, t))] for d in (front, back)]
            for ring in rings:
                detail.face(mat, *ring)
            for k in range(4):
                detail.face(mat, rings[0][k - 1], rings[0][k], rings[1][k], rings[1][k - 1])

        trim(-0.08, length + 0.08, height - 0.25, height - 0.06, 0.105)
        trim(-0.09, 0.09, 0, height - 0.1, 0.1, 0.0)
        if entrance:
            trim(0, length / 2 - 0.73, 0, 0.32, 0.06, 0, 3)
            trim(length / 2 + 0.73, length, 0, 0.32, 0.06, 0, 3)
        else:
            trim(0, length, 0, 0.32, 0.06, 0, 3)
        for c, w, low, high in cuts:
            a, b = c - w / 2, c + w / 2
            for x in (a, b):
                trim(x - 0.067, x + 0.067, low, high, 0.11, -0.18)
            trim(a - 0.16, b + 0.16, high, high + 0.14, 0.14)
            if low:
                trim(a - 0.17, b + 0.17, low - 0.105, low, 0.17)
                trim(a, b, low, high, -0.12, -0.14, 2)
                trim(c - 0.027, c + 0.027, low, high, 0.02, -0.125)
                trim(a, b, high - 0.4 - 0.026, high - 0.4 + 0.026, 0.03, -0.12)
    if layout:
        inside = Surface()
        village_interior.build(deck, inside, layout, spec, level)
        if inside.faces:
            inside.mesh(group, "Interior", materials)
    shell.mesh(group, "Shell", materials)
    deck.mesh(group, "Slab", materials)
    detail.mesh(group, "Joinery", materials)

    for obj in group.objects:
        obj.location.z = level * height
        obj["village_storey"] = level
