"""Caps, scarves, hoods and hats for any head.

A head is measured with rays from its middle: how far out skin and ears reach in every direction. Headwear is a dome on
those distances, ``ease`` further out, from the crown down to a hem. The hem is given as angles: ``[(round, down), ...]``, where
``round`` runs from the face (0) by the ear (90) to the nape (180) and ``down`` from the crown (0) past level (90). Below the hem,
cloth can hang (``hang``) over neck and shoulders: outwards by its
``flare``, or with a negative one falling in to the neck. ``brim``, ``roll``, ``knot`` and ``tie`` are what makes a hat, a felt cap, a
headscarf or a coif of it. Hair is taken away where the headwear covers it, and may come out below the hem.

    {"name": "scarf", "shape": "scarf", "fabric": "linen", "colour": [.4, .1, .06]}

``SHAPES`` has the proportions; anything there can be overridden.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

AROUND = 64
SHAPES = {
    # A linen cap close to the head, tied under the chin.
    "coif": {"hem": [(0, 50), (40, 53), (62, 84), (76, 116), (100, 124), (180, 118)], "ease": .006, "tie": True, "seam": True},
    # A square of cloth folded over the hair and knotted at the nape.
    "scarf": {"hem": [(0, 47), (45, 53), (75, 78), (100, 104), (180, 124)], "ease": .011, "folds": .004, "knot": True},
    # A round felt cap with a rolled edge.
    "cap": {"hem": [(0, 58), (90, 74), (180, 86)], "ease": .009, "crown": .016, "roll": .011},
    # A veil hanging to the shoulders.
    "veil": {"hem": [(0, 44), (45, 50), (66, 86), (84, 120), (180, 124)], "ease": .012, "folds": .005, "hang": {"length": .2, "flare": .3, "folds": .012, "open": 62}},
    # A hood with a short cape over the shoulders.
    "hood": {"hem": [(0, 46), (40, 50), (58, 84), (72, 122), (180, 128)], "ease": .02, "crown": .02, "folds": .003, "hang": {"length": .3, "flare": -.8, "folds": .012, "open": 56, "chin": True}},
    # A broad straw hat.
    "straw": {"hem": [(0, 60), (90, 68), (180, 80)], "ease": .012, "crown": .03, "brim": .125, "band": True},
}


def recipes():
    import anatomical_human  # which makes the head these go on, and imports this
    return anatomical_human


def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


class Head:
    """What a head's surface measures from its middle."""

    def __init__(self, rig, worn):
        body = next(o for o in rig.children if o.name == "body")
        head = rig.data.bones["head"].head_local
        points = [v.co.copy() for v in body.data.vertices]
        self.skin = BVHTree.FromPolygons(points, [tuple(p.vertices) for p in body.data.polygons])
        skull = np.array([p[:] for p in points if p.z > head.z])
        self.top = skull[:, 2].max()
        self.size = skull[:, 0].max() - skull[:, 0].min()
        self.middle = Vector((0, (skull[:, 1].min() + skull[:, 1].max()) / 2 + .008, self.top - .56 * self.size))
        self.worn = [BVHTree.FromPolygons([v.co.copy() for v in o.data.vertices], [tuple(p.vertices) for p in o.data.polygons]) for o in worn]

    @staticmethod
    def way(around, down):
        """A direction: ``around`` from the face, ``down`` from the crown, in degrees."""
        a, d = math.radians(around), math.radians(down)
        return Vector((math.sin(d) * math.sin(a), -math.sin(d) * math.cos(a), math.cos(d)))

    def out(self, tree, origin, way, far=.6):
        """How far ``tree`` reaches from ``origin`` along ``way``: seen from outside, so ears count and nostrils do not."""
        hit = tree.ray_cast(origin + way * far, -way, far)
        return far - hit[3] if hit[0] else 0


def grid(name, rows, material, thickness):
    """Closed rings of points, first to last, as a sheet with its edges turned in; UVs in metres."""
    n = len(rows[0])
    mesh = bpy.data.meshes.new(name)
    faces = [(k * n + i, (k + 1) * n + i, (k + 1) * n + (i + 1) % n, k * n + (i + 1) % n) for k in range(len(rows) - 1) for i in range(n)]
    mesh.from_pydata([p for row in rows for p in row], [], faces)
    mesh.update()
    o = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(o)
    layer = mesh.uv_layers.new(name="UVMap")
    down = np.cumsum([0] + [np.mean([(Vector(a) - Vector(b)).length for a, b in zip(rows[k], rows[k + 1])]) for k in range(len(rows) - 1)])
    round_ = max(sum((Vector(row[i]) - Vector(row[(i + 1) % n])).length for i in range(n)) for row in rows)
    for p in mesh.polygons:
        for loop in p.loop_indices:
            v = mesh.loops[loop].vertex_index
            i, k = v % n, v // n
            i = n if i == 0 and p.index % n == n - 1 else i
            layer.data[loop].uv = (i / n * round_ / .12, down[k] / .12)
    turn_in(o, thickness)
    return recipes().finished(o, material)


def turn_in(o, thickness):
    m = bmesh.new()
    m.from_mesh(o.data)
    bmesh.ops.remove_doubles(m, verts=m.verts[:], dist=1e-5)
    bmesh.ops.recalc_face_normals(m, faces=m.faces[:])
    m.normal_update()
    inward = {v: v.normal.copy() for v in m.verts if v.is_boundary}
    edges = [e for e in m.edges if e.is_boundary]
    turned = bmesh.ops.extrude_edge_only(m, edges=edges)
    for v in (x for x in turned["geom"] if isinstance(x, bmesh.types.BMVert)):
        near = min(inward, key=lambda u: (u.co - v.co).length_squared)
        v.co -= inward[near] * thickness
    m.to_mesh(o.data)
    m.free()


def tube(name, points, radius, material, segments=8, closed=False):
    """A round cord along ``points``; ``radius`` is one number, a pair for a flat one, or a list with one per point."""
    points = [Vector(p) for p in points]
    n = len(points)
    frame, before, verts, faces = None, None, [], []
    for i, p in enumerate(points):
        along = (points[(i + 1) % n if closed else min(i + 1, n - 1)] - points[(i - 1) % n if closed else max(i - 1, 0)]).normalized()
        frame = before.rotation_difference(along) @ frame if frame else along.to_track_quat("Z", "Y")
        before = along
        r = radius[i] if isinstance(radius, list) else radius
        r = r if hasattr(r, "__len__") else (r, r)
        verts += [p + frame @ Vector((r[0] * math.cos(math.tau * k / segments), r[1] * math.sin(math.tau * k / segments), 0)) for k in range(segments)]
    for i in range(n if closed else n - 1):
        for k in range(segments):
            a, b, c = i * segments + k, i * segments + (k + 1) % segments, ((i + 1) % n) * segments
            faces.append((a, b, c + (k + 1) % segments, c + k))
    if not closed:
        faces += [tuple(range(segments))[::-1], tuple(range(len(verts) - segments, len(verts)))]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([v[:] for v in verts], [], faces)
    mesh.update()
    o = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(o)
    recipes().project_uvs(o, .12)
    return recipes().finished(o, material)


def make(rig, given, painters):
    """Puts the headwear on the person of ``rig`` and returns it as one object, on the rig."""
    h = {**SHAPES[given["shape"]], **given}
    worn = [o for o in rig.children if o.type == "MESH" and max(v.co.z for v in o.data.vertices) > rig.data.bones["upperarm_l"].head_local.z
            and not o.name.startswith(("body", "hair", "eye", "teeth", "tongue", "under", "sim", "beard"))]
    head = Head(rig, worn)
    material = recipes().fabric_material(h["name"], h["fabric"], h["colour"], painters)
    knots = sorted(h["hem"])
    around = [(360 * i / AROUND + 180) % 360 - 180 for i in range(AROUND)]     # 0 is the face
    side = np.abs(around)
    # The hem runs in a soft curve through its given angles.
    hem = np.interp(side, [k[0] for k in knots], [k[1] for k in knots])
    for _ in range(4):
        hem = (np.roll(hem, 1) + 2 * hem + np.roll(hem, -1)) / 4
    count = 18
    shares = np.linspace(0, 1, count + 1)[1:] ** .9
    reach = np.array([[head.out(head.skin, head.middle, head.way(a, hem[i] * s)) for i, a in enumerate(around)] for s in shares])
    reach[reach == 0] = np.median(reach[reach > 0])
    # Cloth spans the hollows and rounds off the ears.
    for _ in range(2):
        reach = np.maximum(reach, np.maximum(np.roll(reach, 1, 1), np.roll(reach, -1, 1)) - .003)
    for _ in range(6):
        reach = (np.roll(reach, 1, 1) + 2 * reach + np.roll(reach, -1, 1)) / 4
        reach[1:-1] = (reach[:-2] + 2 * reach[1:-1] + reach[2:]) / 4
    turn = np.radians(np.array(around))
    rows = []
    for k, s in enumerate(shares):
        row = []
        for i, a in enumerate(around):
            crown = h.get("crown", 0) * (1 - smooth((s - .15) / .75))
            wave = h.get("folds", 0) * math.sin(turn[i] * 9 + 2 * math.sin(turn[i] * 2) + 3 * s) * smooth((s - .35) / .4) * smooth((side[i] - 35) / 40)
            row.append((head.middle + head.way(a, hem[i] * s) * (reach[k][i] + h["ease"] + crown + wave))[:])
        rows.append(row)
    peak = head.middle + Vector((0, 0, np.mean(reach[0]) + h["ease"] + h.get("crown", 0)))
    rows.insert(0, [peak[:]] * AROUND)
    parts = []
    drape = h.get("hang")
    if drape:
        parts.append(grid(h["name"], rows + hanging(head, rows[-1], side, turn, drape), material, .003))
        open_front(parts[-1], head, drape["open"], drape.get("chin", False))
    elif h.get("brim"):
        edge = [Vector(p) for p in rows[-1]]
        middle = sum(edge, Vector()) / AROUND
        for t in (.12, .35, .65, 1):
            rows.append([(p + (p - middle).xy.to_3d().normalized() * h["brim"] * t - Vector((0, 0, .012 * math.cos(2 * a) * t + .1 * h["brim"] * t * t)))[:] for p, a in zip(edge, turn)])
        parts.append(grid(h["name"], rows, material, .004))
        if h.get("band"):
            ring = [p + (p - middle).xy.to_3d().normalized() * .002 + Vector((0, 0, .013)) for p in edge]
            parts.append(tube(h["name"], ring, (.0025, .012), recipes().fabric_material(h["name"] + ".band", "leather", (.05, .026, .014), painters), 8, True))
    else:
        parts.append(grid(h["name"], rows, material, .003))
    if h.get("roll"):
        parts.append(tube(h["name"], rows[-1], h["roll"], material, 10, True))
    if h.get("knot"):
        parts += knotted(head, rows[-1], material, h["name"])
    if h.get("tie"):
        parts.append(tied(head, rows[-1], side, material, h["name"]))
    trim_hair(rig, head, hem)
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    o = parts[0]
    o.name = o.data.name = h["name"]
    weigh(o, rig, head)
    return o


def hanging(head, edge, side, turn, drape, count=12):
    """Rows from the hem down over neck and shoulders, outside of all that is worn there."""
    trees, rows = [head.skin, *head.worn], []
    length = drape["length"]
    axis = Vector((0, head.middle.y + .035, 0))
    start = [Vector(p) for p in edge]
    radius = np.array([(p - axis).xy.length for p in start])
    ways = [(p - axis).xy.to_3d().normalized() for p in start]
    for k in range(1, count + 1):
        t = k / count
        row = []
        want = np.zeros(len(start))
        for i, (p, way) in enumerate(zip(start, ways)):
            z = p.z - length * t
            origin = axis + Vector((0, 0, z))
            want[i] = max(head.out(tree, origin, way) for tree in trees) + .016
        for _ in range(3):
            want = np.maximum(want, (np.roll(want, 1) + want + np.roll(want, -1)) / 3)
        for i, (p, way) in enumerate(zip(start, ways)):
            radius[i] = max(radius[i] + drape["flare"] * length / count, want[i])
            wave = drape["folds"] * t * math.sin(turn[i] * 8 + math.sin(turn[i] * 3))
            row.append((axis + way * (radius[i] + max(wave, -.004)) + Vector((0, 0, p.z - length * t)))[:])
        rows.append(row)
    return rows


def open_front(o, head, half, chin):
    """Leaves the face open, ``half`` degrees to each side; with ``chin`` only down to it, so a cape closes at the throat."""
    m = bmesh.new()
    m.from_mesh(o.data)
    top, low = head.middle.z + .3 * head.size, head.middle.z - .82 * head.size if chin else -9
    drop = []
    for f in m.faces:
        c = f.calc_center_median()
        # The opening is an oval: narrower at the brow and under the chin.
        level = (c.z - low) / (top - low) if chin else .5
        wide = half * math.sqrt(max(1 - (2 * level - 1) ** 4, 0)) if 0 <= level <= 1 else 0
        if c.z < top and c.z > low and abs(math.degrees(math.atan2(c.x, head.middle.y - c.y))) < wide:
            drop.append(f)
    bmesh.ops.delete(m, geom=drop, context="FACES")
    for _ in range(6):  # Runs the cut edge smooth.
        moved = {}
        for v in m.verts:
            near = [e.other_vert(v).co for e in v.link_edges if e.is_boundary]
            if len(near) == 2:
                moved[v] = v.co.lerp((near[0] + near[1]) / 2, .5)
        for v, co in moved.items():
            v.co = co
    m.to_mesh(o.data)
    m.free()


def knotted(head, edge, material, name):
    """The knot at the nape and the two ends hanging from it."""
    nape = Vector(edge[AROUND // 2]) + Vector((0, .008, .004))
    parts = [tube(name, [nape + Vector((x, .004 - 40 * x * x, 0)) for x in np.linspace(-.016, .016, 6)], [(.004 + .009 * math.sin(math.pi * t), .013) for t in np.linspace(.12, .88, 6)], material, 10)]
    for s in (-1, 1):
        line = [nape + Vector((s * (.006 + .03 * t), .006 + .012 * math.sin(2.6 * t), -.012 - .095 * t)) for t in np.linspace(0, 1, 7)]
        parts.append(tube(name, line, [((.006 + .02 * t), .0028) for t in np.linspace(0, 1, 7)], material, 8))
    return parts


def tied(head, edge, side, material, name):
    """A cord from both cheeks under the chin."""
    left = Vector(edge[int(np.argmin(np.abs(side - 74)))])
    line = []
    for t in np.linspace(-1, 1, 25):
        a = 76 * t
        down = 118 + 34 * (1 - abs(t) ** 2.2)
        way = head.way(a, down)
        line.append(head.middle + way * (head.out(head.skin, head.middle, way) + .003))
    return tube(name, line, (.0045, .0016), material, 6)


def trim_hair(rig, head, hem):
    """Takes away the hair that the headwear covers; what falls out below the hem stays."""
    for o in [o for o in rig.children if o.name.startswith("hair")]:
        m = bmesh.new()
        m.from_mesh(o.data)
        drop = []
        for f in m.faces:
            to = f.calc_center_median() - head.middle
            around = abs(math.degrees(math.atan2(to.x, -to.y)))
            down = math.degrees(math.acos(max(min(to.normalized().z, 1), -1)))
            if down < np.interp(around, *zip(*sorted(set(zip(range(181), np.interp(range(181), np.abs(np.linspace(-180, 180, len(hem), endpoint=False)), np.roll(hem, len(hem) // 2), period=360)))))) + 1.5:
                drop.append(f)
        bmesh.ops.delete(m, geom=drop, context="FACES")
        bmesh.ops.delete(m, geom=[v for v in m.verts if not v.link_faces], context="VERTS")
        m.to_mesh(o.data)
        left = len(m.faces)
        m.free()
        if not left:
            raise RuntimeError(f"the headwear of {rig.name} covers all of its hair: leave the hair out")


def weigh(o, rig, head):
    """The dome goes with the head; what hangs passes over to the neck and the ribs."""
    neck, chest = rig.data.bones["neck_01"].head_local.z, rig.data.bones["spine_03"].head_local.z
    level = head.middle.z - .62 * head.size
    groups = {n: o.vertex_groups.new(name=n) for n in ("head", "neck_01", "spine_03")}
    for v in o.data.vertices:
        to_neck = float(smooth((level - v.co.z) / .06))
        to_ribs = float(smooth((neck - .01 - v.co.z) / .07))
        for name, w in (("head", 1 - to_neck), ("neck_01", to_neck * (1 - to_ribs)), ("spine_03", to_neck * to_ribs)):
            if w > 1e-3:
                groups[name].add([v.index], w, "REPLACE")
    o.parent = rig
    o.modifiers.new("Armature", "ARMATURE").object = rig
