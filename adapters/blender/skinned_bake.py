"""The shared bake for skinned creatures and characters (#1324, docs/kit-standard.md#creatures-and-characters): a detailed,
painted source onto a simple skinned game mesh with one material and one unique atlas.

The skinned counterpart of ``high_to_low.py``, whose object-space normals turn with the instance and not the bones. It has
no ``generate``: a recipe declares this file as the Python input ``bake`` and binds ``inputs.load_source("bake")``.

1. Build the parts in metres in the rest pose, each a dense ``high`` with its simple ``low`` (``Part``): ``modelled_part``
   for a mesh that is kept (a CC0 animal's, or one built along its bones), or a sculpt of the recipe's own and its
   ``decimate``d copy (``monsters.py``).
2. Paint the high in its ``detail`` callback (``displace``, then ``paint``): the flat colour, ``baked_light`` (occlusion and
   a shadowless light from above) multiplied on, then the pattern through masks (``smoothstep``, ``mix``). ``strands`` lays
   fur clumps along the bones (``bone_flow``).
3. ``unwrap`` the lows into one atlas and ``bake``: base colour, tangent-space normals and the packed occlusion (R),
   roughness (G) and metallic (B) map.
4. ``limit_weights`` to four influences. The bake is in Blender's MikkTSpace frame, so the file must carry those tangents:
   export with ``export_tangents=True``, or add them in the build (``withLightingAttributes``, scripts/baked-rock-kit.ts).

Rebuilds repeat the atlas and the paint exactly: fixed orders, ray-cast occlusion and one Cycles thread. Only a few texels
whose rays graze an edge may differ by some levels.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector, noise


def apply_modifier(obj, kind, **settings):
    mod = obj.modifiers.new(kind.lower(), kind)
    for key, value in settings.items():
        setattr(mod, key, value)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(depsgraph))
    obj.modifiers.remove(mod)
    old = obj.data
    obj.data = mesh
    bpy.data.meshes.remove(old)
    return obj


def coords(obj):
    co = np.empty(len(obj.data.vertices) * 3)
    obj.data.vertices.foreach_get("co", co)
    return co.reshape(-1, 3)


def normals(obj):
    n = np.empty(len(obj.data.vertices) * 3)
    obj.data.vertices.foreach_get("normal", n)
    return n.reshape(-1, 3)


def set_coords(obj, co):
    obj.data.vertices.foreach_set("co", co.reshape(-1))
    obj.data.update()


def field(co, fn):
    return np.array([fn(Vector(p)) for p in co])


def fractal(co, scale, octaves=4, seed=0):
    off = Vector((seed * 17.31, seed * 3.7, seed * 11.13))
    return field(co, lambda p: noise.fractal(p * scale + off, 0.5, 2.0, octaves, noise_basis="PERLIN_ORIGINAL"))


def cells(co, scale, seed=0):
    """Distance to the nearest Voronoi feature point (F1) and to the second (F2), in cell units."""
    off = Vector((seed * 7.1, seed * 13.3, seed * 5.9))
    f1, f2 = [], []
    for p in co:
        d, _ = noise.voronoi(Vector(p) * scale + off, distance_metric="DISTANCE", exponent=2.5)
        f1.append(d[0])
        f2.append(d[1])
    return np.array(f1), np.array(f2)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def seg_distance(co, a, b):
    a, b = np.array(a), np.array(b)
    d = b - a
    t = np.clip(((co - a) @ d) / max(d @ d, 1e-12), 0, 1)
    return np.linalg.norm(co - (a + np.outer(t, d)), axis=1)


def edges(obj):
    e = np.empty(len(obj.data.edges) * 2, dtype=np.int64)
    obj.data.edges.foreach_get("vertices", e)
    return e.reshape(-1, 2)


def smooth_values(obj, values, iterations=2):
    e = edges(obj)
    n = len(obj.data.vertices)
    count = np.bincount(e.reshape(-1), minlength=n).astype(float)
    count[count == 0] = 1
    for _ in range(iterations):
        acc = np.zeros_like(values)
        np.add.at(acc, e[:, 0], values[e[:, 1]])
        np.add.at(acc, e[:, 1], values[e[:, 0]])
        shape = (-1,) + (1,) * (values.ndim - 1)
        values = 0.5 * values + 0.5 * acc / count.reshape(shape)
    return values


def curvature(obj, iterations=3):
    """Per-vertex concavity in metres: positive in creases, negative on ridges (the umbrella Laplacian along the
    normal), smoothed over a few rings."""
    co, nr, e = coords(obj), normals(obj), edges(obj)
    n = len(co)
    acc = np.zeros((n, 3))
    np.add.at(acc, e[:, 0], co[e[:, 1]])
    np.add.at(acc, e[:, 1], co[e[:, 0]])
    count = np.bincount(e.reshape(-1), minlength=n).astype(float)
    count[count == 0] = 1
    lap = acc / count[:, None] - co
    return smooth_values(obj, (lap * nr).sum(1), iterations)


def displace(obj, height):
    """Move every vertex along its normal by ``height`` metres."""
    set_coords(obj, coords(obj) + normals(obj) * height[:, None])


def srgb(hex_or_rgb):
    if isinstance(hex_or_rgb, str):
        h = hex_or_rgb.lstrip("#")
        c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    else:
        c = list(hex_or_rgb)
    return np.array([x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c])


def mix(a, b, t):
    t = np.asarray(t, dtype=float)
    return a * (1 - t[:, None]) + b * t[:, None] if t.ndim else a * (1 - t) + b * t


def hemisphere(count):
    """``count`` fixed directions over the +Z hemisphere (a Fibonacci spiral), cosine-weighted."""
    out = []
    for i in range(count):
        z = math.sqrt(1 - (i + 0.5) / count)
        r = math.sqrt(max(0.0, 1 - z * z))
        a = i * math.pi * (3 - math.sqrt(5))
        out.append(Vector((r * math.cos(a), r * math.sin(a), z)))
    return out


def occlusion(obj, distance=0.12, rays=12):
    """Per-vertex ambient occlusion of ``obj`` by itself: the share of fixed hemisphere rays round each normal that
    escape within ``distance``. Single-threaded ray casts, so a rebuild paints the same values (Cycles' AO node does
    not)."""
    from mathutils.bvhtree import BVHTree
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    tree = BVHTree.FromBMesh(bm)
    dirs = hemisphere(rays)
    out = np.empty(len(bm.verts))
    for v in bm.verts:
        n = v.normal
        frame = n.to_track_quat("Z", "Y")
        origin = v.co + n * 0.002
        free = 0
        for d in dirs:
            hit = tree.ray_cast(origin, frame @ d, distance)
            free += hit[0] is None
        out[v.index] = free / rays
    bm.free()
    return out


def baked_light(obj, openness, shadow=0.45, above=0.3):
    """What the flat coat colour is multiplied by before its pattern is painted: the occlusion (``openness``, 1 in the
    open) and a shadowless light from above, so the form reads in the colour alone. ``shadow`` and ``above`` are how much
    full occlusion and facing straight down take away."""
    return ((1 - shadow * (1 - openness)) * (1 - above * (0.5 - 0.5 * normals(obj)[:, 2])))[:, None]


def bone_flow(armature, weights):
    """Per vertex, how far its bones run along x, y and z: the squared parts of their directions (from each joint to the
    mean of its children, or on from its parent), mixed by ``weights`` (bone name to per-vertex weight). The armature is
    where the vertices are: in world space."""
    flow = 0
    for name, weight in weights.items():
        bone = armature.data.bones[name]
        head = bone.head_local
        if bone.children:
            along = sum((child.head_local for child in bone.children), Vector()) / len(bone.children) - head
        else:
            along = head - bone.parent.head_local if bone.parent else bone.tail_local - head
        along = armature.matrix_world.to_3x3() @ along
        if along.length > 1e-6:
            flow = flow + np.outer(weight, np.square(along.normalized()))
    return flow / np.maximum(flow.sum(1, keepdims=True), 1e-9)


def strands(co, flow, width, length, seed=0):
    """Noise in about -0.5..0.5 stretched along ``flow`` (``bone_flow``): fur clumps ``width`` metres across and
    ``length`` long, lying along the limbs."""
    out = np.zeros(len(co))
    for axis in range(3):
        scale = np.full(3, 1 / width)
        scale[axis] = 1 / length
        out += flow[:, axis] * fractal(co * scale, 1.0, 3, seed + axis)
    return out


def paint(obj, albedo, rough, metal=None, glow=None, ao=True, openness=None):
    """Store the painted linear albedo (darkened in its own ambient occlusion unless ``ao`` is off), the surface in glTF
    layout (R ``openness``, the occlusion to pack, G roughness, B metal) and the emitted colour (``glow``, linear) as
    point colour attributes."""
    n = len(obj.data.vertices)
    if albedo.ndim == 1:
        albedo = np.tile(albedo, (n, 1))
    if ao:
        albedo = albedo * (0.6 + 0.4 * occlusion(obj))[:, None]
    rough = np.broadcast_to(np.asarray(rough, dtype=float), (n,))
    metal = np.zeros(n) if metal is None else np.broadcast_to(np.asarray(metal, dtype=float), (n,))
    layers = [("paint", np.clip(albedo, 0, 1)), ("surface", np.stack([np.ones(n) if openness is None else openness, np.clip(rough, 0, 1), np.clip(metal, 0, 1)], 1))]
    if glow is not None:
        layers.append(("glow", np.clip(glow if glow.ndim == 2 else np.tile(glow, (n, 1)), 0, 1)))
    for name, rgb in layers:
        attr = obj.data.color_attributes.get(name) or obj.data.color_attributes.new(name, "FLOAT_COLOR", "POINT")
        rgba = np.concatenate([rgb, np.ones((n, 1))], 1)
        attr.data.foreach_set("color", rgba.reshape(-1))


# Micro surface for the normal bake, per kind of high part: (texture, scale per metre, bump strength, distance).
MICRO = {
    "skin": ("voronoi", 90.0, 0.35, 0.002),
    "warty": ("voronoi", 60.0, 0.5, 0.003),
    "scales": ("scales", 55.0, 0.6, 0.003),
    "fin": ("ribs", 40.0, 0.5, 0.002),
    "bone": ("noise", 70.0, 0.35, 0.0015),
    "bark": ("bark", 14.0, 0.8, 0.006),
    "leather": ("noise", 120.0, 0.3, 0.001),
    "cloth": ("weave", 220.0, 0.35, 0.0008),
    "metal": ("noise", 60.0, 0.25, 0.001),
    "smooth": (None, 0, 0, 0),
}


def high_material(name, kind):
    """The sculpt's bake material: its painted attributes for the colour, surface and glow passes and a micro bump
    of its kind under a Principled BSDF for the normal pass. ``set_pass`` points the output at one of them."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    nodes, links = tree.nodes, tree.links
    out = next(n for n in nodes if n.type == "OUTPUT_MATERIAL")
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    paint_attr = nodes.new("ShaderNodeAttribute")
    paint_attr.attribute_name = "paint"
    surface = nodes.new("ShaderNodeAttribute")
    surface.attribute_name = "surface"
    colour = nodes.new("ShaderNodeEmission")
    links.new(paint_attr.outputs["Color"], colour.inputs["Color"])
    surf = nodes.new("ShaderNodeEmission")
    links.new(surface.outputs["Color"], surf.inputs["Color"])
    glow_attr = nodes.new("ShaderNodeAttribute")
    glow_attr.attribute_name = "glow"
    glow = nodes.new("ShaderNodeEmission")
    links.new(glow_attr.outputs["Color"], glow.inputs["Color"])
    texture, scale, strength, distance = MICRO[kind]
    if texture:
        coord = nodes.new("ShaderNodeTexCoord")
        mapping = nodes.new("ShaderNodeMapping")
        links.new(coord.outputs["Object"], mapping.inputs["Vector"])
        if texture == "voronoi" or texture == "scales":
            tex = nodes.new("ShaderNodeTexVoronoi")
            tex.feature = "F1" if texture == "voronoi" else "DISTANCE_TO_EDGE"
            tex.inputs["Scale"].default_value = scale
            out_socket = tex.outputs["Distance"]
        elif texture in ("noise", "bark"):
            tex = nodes.new("ShaderNodeTexNoise")
            tex.inputs["Scale"].default_value = scale
            tex.inputs["Detail"].default_value = 6.0
            if texture == "bark":
                mapping.inputs["Scale"].default_value = (3.0, 3.0, 0.4)
            out_socket = tex.outputs["Fac"]
        elif texture == "ribs":
            tex = nodes.new("ShaderNodeTexWave")
            tex.inputs["Scale"].default_value = scale
            tex.inputs["Distortion"].default_value = 1.5
            out_socket = tex.outputs["Fac"]
        else:  # weave
            tex = nodes.new("ShaderNodeTexBrick")
            tex.inputs["Scale"].default_value = scale
            tex.inputs["Mortar Size"].default_value = 0.01
            out_socket = tex.outputs["Fac"]
        links.new(mapping.outputs["Vector"], tex.inputs["Vector"])
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = strength
        bump.inputs["Distance"].default_value = distance
        links.new(out_socket, bump.inputs["Height"])
        links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mat["passes"] = 1
    mat["_out"] = out.name
    for key, node in (("color", colour), ("surface", surf), ("glow", glow), ("normal", bsdf)):
        mat[f"_{key}"] = node.name
    return mat


def set_pass(mat, which):
    tree = mat.node_tree
    out = tree.nodes[mat["_out"]]
    node = tree.nodes[mat[f"_{which}"]]
    tree.links.new(node.outputs[0], out.inputs["Surface"])


class Part:
    """One piece of a creature: its dense ``high`` sculpt (painted, with a bake material of its kind) and its ``low``
    game mesh, weighted ``bone`` (fully to one joint) or by ``weights`` ("heat" for the body, "body" to copy the
    nearest body weights)."""

    def __init__(self, name, high, low, kind, bone=None, weights=None, sculpted=False):
        self.name, self.high, self.low, self.kind, self.bone, self.weights = name, high, low, kind, bone, weights
        self.sculpted = sculpted


def duplicate(obj, name):
    copy = bpy.data.objects.new(name, obj.data.copy())
    bpy.context.scene.collection.objects.link(copy)
    copy.matrix_world = obj.matrix_world.copy()
    return copy


def decimate(obj, triangles):
    tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    if tris > triangles:
        apply_modifier(obj, "DECIMATE", decimate_type="COLLAPSE", ratio=triangles / tris, use_collapse_triangulate=True)
    triangulate(obj)
    return obj


def triangulate(obj):
    """Triangles in a fixed order: bmesh's single-threaded triangulation, quads split the same way every run (the
    Triangulate modifier's parallel output order varies between runs)."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3], quad_method="FIXED", ngon_method="EAR_CLIP")
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def note_curve(obj):
    """Store each vertex's tangent plane as attributes, which a simple subdivision interpolates for ``round_out``."""
    co, nr = coords(obj), normals(obj)
    products = np.concatenate([nr * nr, nr[:, [0, 0, 1]] * nr[:, [1, 2, 2]], nr * (co * nr).sum(1, keepdims=True)], 1)
    for k in range(3):
        obj.data.attributes.new(f"curve{k}", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", products[:, 3 * k:3 * k + 3].ravel())


def round_out(obj, amount):
    """Phong tessellation: move every subdivided vertex ``amount`` of the way to its projections on the tangent planes of
    its face's corners, so the source is round where the game mesh is faceted and still passes through its vertices."""
    square, cross, offset = (np.empty(len(obj.data.vertices) * 3) for _ in range(3))
    for k, values in enumerate((square, cross, offset)):
        attribute = obj.data.attributes[f"curve{k}"]
        attribute.data.foreach_get("vector", values)
        obj.data.attributes.remove(attribute)
    co = coords(obj)
    square, cross, offset = (values.reshape(-1, 3) for values in (square, cross, offset))
    xy, xz, yz = cross.T
    along = np.stack([square[:, 0] * co[:, 0] + xy * co[:, 1] + xz * co[:, 2],
                      xy * co[:, 0] + square[:, 1] * co[:, 1] + yz * co[:, 2],
                      xz * co[:, 0] + yz * co[:, 1] + square[:, 2] * co[:, 2]], 1)
    set_coords(obj, co + amount * (offset - along))


def modelled_part(name, low, kind, subdivisions=2, detail=None, bone=None, weights=None, rounded=0.0):
    """A hand-built or kept game mesh ``low``; its high is a subdivided copy, displaced and painted by ``detail``.
    ``rounded`` (0 to 1) curves the high between the game mesh's vertices (``round_out``)."""
    high = duplicate(low, f"{name}_high")
    if rounded:
        note_curve(high)
    if subdivisions:
        # simple subdivision: denser for the paint and the displacement but on the game mesh's own surface, so every
        # baking ray finds it (a smoothed copy shrinks away from sharp edges)
        apply_modifier(high, "SUBSURF", levels=subdivisions, render_levels=subdivisions, subdivision_type="SIMPLE")
    if rounded:
        round_out(high, rounded)
    if detail:
        detail(high)
    for obj in (low, high):
        for p in obj.data.polygons:
            p.use_smooth = True
    triangulate(low)
    high.data.materials.append(high_material(f"{name}_bake", kind))
    return Part(name, high, low, kind, bone, weights)


def select_only(objs, active):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = active


def join(objs, name):
    select_only(objs, objs[0])
    bpy.ops.object.join()
    obj = objs[0]
    obj.name = obj.data.name = name
    return obj


def limit_weights(obj, limit=4):
    select_only([obj], obj)
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=limit)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)


PROJECTIONS = [Vector(d).normalized() for d in ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1),
                                                 (1, 1, 1), (1, 1, -1), (1, -1, 1), (1, -1, -1), (-1, 1, 1), (-1, 1, -1), (-1, -1, 1), (-1, -1, -1))]


def canonical_order(obj):
    """Vertices sorted by position, faces by their sorted vertices, each face starting at its lowest vertex: the same
    element order whatever order upstream operators left (some vary between runs), so the atlas and the exported
    buffers are byte-identical on a rebuild. Vertex data (weights) travel with their vertices."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.index_update()
    order = sorted(bm.verts, key=lambda v: (round(v.co.z, 6), round(v.co.y, 6), round(v.co.x, 6)))
    rank = {v.index: r for r, v in enumerate(order)}
    bm.verts.sort(key=lambda v: rank[v.index])
    bm.verts.index_update()
    for face in list(bm.faces):
        verts = list(face.verts)
        first = min(range(len(verts)), key=lambda i: verts[i].index)
        if first:
            rotated = verts[first:] + verts[:first]
            smooth = face.smooth
            bm.faces.remove(face)
            bm.faces.new(rotated).smooth = smooth
    bm.faces.index_update()
    order = sorted(bm.faces, key=lambda f: tuple(sorted(v.index for v in f.verts)) + tuple(v.index for v in f.verts))
    rank = {f.index: r for r, f in enumerate(order)}
    bm.faces.sort(key=lambda f: rank[f.index])
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def unwrap(objs, margin):
    """Unwrap every part's game mesh into one shared atlas: each face projected along the nearest of fourteen fixed
    directions (the axes and the diagonals: at most about 35 degrees off its normal), faces that share an edge and a
    direction forming one island, then packed in shelves by ``pack_shelves``. Unlike Smart UV Project and Blender's
    island packer this lays out the same atlas on every run."""
    for obj in objs:
        while obj.data.color_attributes:
            obj.data.color_attributes.remove(obj.data.color_attributes[0])
        canonical_order(obj)
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        layer = bm.loops.layers.uv.verify()
        bases = []
        for d in PROJECTIONS:
            u = d.orthogonal().normalized()
            bases.append((u, d.cross(u).normalized()))
        for face in bm.faces:
            k = max(range(len(PROJECTIONS)), key=lambda i: (round(face.normal.dot(PROJECTIONS[i]), 9), -i))
            face.material_index = k  # remembered for the island split below, reset before baking
            u, v = bases[k]
            for loop in face.loops:
                loop[layer].uv = (loop.vert.co.dot(u), loop.vert.co.dot(v))
        # split islands: an edge whose two faces chose different directions is a seam
        for edge in bm.edges:
            faces = edge.link_faces
            edge.seam = len(faces) == 2 and faces[0].material_index != faces[1].material_index
        for face in bm.faces:
            face.material_index = 0
        bm.to_mesh(obj.data)
        bm.free()
    pack_shelves(objs, margin)


def pack_shelves(objs, margin):
    """Rescale every island to the 3D size of its faces (one texel density) and pack them into the unit square in rows,
    tallest first, ``margin`` apart: deterministic, so a rebuild bakes the same atlas."""
    from bpy_extras.bmesh_utils import bmesh_linked_uv_islands
    islands = []
    meshes = []
    for o, obj in enumerate(objs):
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        layer = bm.loops.layers.uv.active
        bm.faces.ensure_lookup_table()
        for island in bmesh_linked_uv_islands(bm, layer):
            loops = [loop for face in island for loop in face.loops]
            uv = np.array([loop[layer].uv[:] for loop in loops])
            area3d = sum(face.calc_area() for face in island)
            areauv = 0.0
            for face in island:
                pts = [loop[layer].uv for loop in face.loops]
                areauv += abs(sum(pts[i].x * pts[(i + 1) % len(pts)].y - pts[(i + 1) % len(pts)].x * pts[i].y for i in range(len(pts)))) / 2
            scale = math.sqrt(area3d / areauv) if areauv > 1e-12 else 1.0
            low = uv.min(0)
            size = (uv.max(0) - low) * scale
            islands.append({"loops": loops, "uv": (uv - low) * scale, "size": size, "layer": layer,
                            "key": (-round(float(size[1]), 6), -round(float(size[0]), 6), o, min(f.index for f in island))})
        meshes.append((obj, bm))
    islands.sort(key=lambda i: i["key"])
    total = sum(float(i["size"][0] * i["size"][1]) for i in islands)
    best = None
    for factor in (1.0, 1.05, 1.1, 1.15, 1.2, 1.3, 1.4):
        width = math.sqrt(total) * factor
        x = y = row = 0.0
        gap = 0.0
        placed = []
        # first pass in metres to find the extent, then the gap is margin of it
        for _ in range(2):
            x = y = row = 0.0
            placed = []
            for i in islands:
                w, h = float(i["size"][0]), float(i["size"][1])
                if x > 0 and x + w > width:
                    x, y, row = 0.0, y + row + gap, 0.0
                placed.append((x, y))
                x += w + gap
                row = max(row, h)
            extent = max(width, y + row)
            gap = margin * extent
        side = max(max(p[0] + float(i["size"][0]) for p, i in zip(placed, islands)), y + row)
        if best is None or side < best[0]:
            best = (side, placed, gap)
    side, placed, gap = best
    inset = gap / 2
    fit = 1.0 / (side + gap)
    for (x, y), i in zip(placed, islands):
        for loop, (u, v) in zip(i["loops"], i["uv"]):
            loop[i["layer"]].uv = ((x + u + inset) * fit, (y + v + inset) * fit)
    for obj, bm in meshes:
        bm.to_mesh(obj.data)
        bm.free()


def occlusion_socket(tree):
    """The glTF exporter's occlusion input: a ``glTF Material Output`` group."""
    group = bpy.data.node_groups.get("glTF Material Output")
    if group is None:
        group = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        group.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    node = tree.nodes.new("ShaderNodeGroup")
    node.node_tree = group
    return node.inputs["Occlusion"]


def mend(image, normal):
    """Fill the texels no ray painted: a normal map lies flat there, and where a ray met the source from behind (leaning
    more than about 80 degrees); any other map takes its mean, so the mip levels do not darken towards the seams."""
    values = np.empty(image.size[0] * image.size[1] * 4, np.float32)
    image.pixels.foreach_get(values)
    texels = values.reshape(-1, 4)
    empty = texels[:, 2] < 0.6 if normal else texels[:, :3].sum(1) == 0
    texels[empty, :3] = (0.5, 0.5, 1.0) if normal else texels[~empty, :3].mean(0)
    image.pixels.foreach_set(values)


def bake(parts, name, size, samples, extrusion, glow=False, occlusion=False):
    """Cycles bakes each part's sculpt onto its own game mesh only (so neighbouring parts never bleed into each other)
    in the shared atlas: colour times local ambient occlusion, normals with the micro bump, the metallic-roughness
    surface (and glow). ``extrusion``: the sculpted parts' cage; modelled parts use a tenth of it. The colour map is
    ``size`` on a side, the normal map the same up to 1024 and the surface map half, at least 256. ``occlusion`` packs
    the painted openness as the surface map's red channel (glTF occlusion) and fills the texels no ray painted (``mend``).
    Returns the game material, set on every part's game mesh."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    scene.cycles.seed = 0
    # one thread: a multi-threaded build of the ray-tracing structure resolves rays that graze an edge either way
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 1
    settings = scene.render.bake
    settings.use_selected_to_active = True
    settings.margin = 3
    settings.margin_type = "EXTEND"
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    for p in parts:
        p.low.data.materials.clear()
        p.low.data.materials.append(mat)
    tree = mat.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    target = tree.nodes.new("ShaderNodeTexImage")
    half = max(256, size // 2)
    passes = [("color", "EMIT", size, False), ("normal", "NORMAL", min(size, 1024), True), ("surface", "EMIT", half, True)]
    if glow:
        passes.append(("glow", "EMIT", half, False))
    images = {}
    for label, kind, edge, data in passes:
        image = bpy.data.images.new(f"{name}_{label}", edge, edge, alpha=False, float_buffer=False)
        image.colorspace_settings.is_data = data
        target.image = image
        tree.nodes.active = target
        for index, p in enumerate(parts):
            set_pass(p.high.data.materials[0], label)
            cage = extrusion if p.sculpted else extrusion * 0.1
            settings.cage_extrusion = cage
            settings.max_ray_distance = cage * 3
            select_only([p.high, p.low], p.low)
            bpy.ops.object.bake(type=kind, normal_space="TANGENT", use_clear=index == 0)
        if occlusion:
            mend(image, label == "normal")
        image.pack()
        images[label] = image
    tree.nodes.remove(target)

    def texture(image):
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = image
        return node

    tree.links.new(texture(images["color"]).outputs["Color"], bsdf.inputs["Base Color"])
    normal_map = tree.nodes.new("ShaderNodeNormalMap")
    tree.links.new(texture(images["normal"]).outputs["Color"], normal_map.inputs["Color"])
    tree.links.new(normal_map.outputs["Normal"], bsdf.inputs["Normal"])
    split = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(texture(images["surface"]).outputs["Color"], split.inputs["Color"])
    tree.links.new(split.outputs["Green"], bsdf.inputs["Roughness"])
    tree.links.new(split.outputs["Blue"], bsdf.inputs["Metallic"])
    if occlusion:
        tree.links.new(split.outputs["Red"], occlusion_socket(tree))
    if glow:
        tree.links.new(texture(images["glow"]).outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = 1.0
    return mat


