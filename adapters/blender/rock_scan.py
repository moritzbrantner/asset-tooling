"""CC0 photogrammetry scans as the rock kits' bake source (#1139, docs/rock-scans.md).

The rock kits (``limestone_rocks.py``, ``river_stones.py`` and ``crag.py``'s outcrops) used to sculpt each piece from
noise. They now start from Poly Haven's CC0 scans: a piece is one scan fitted to the piece's footprint, several scans
kitbashed into an outcrop, or a scatter of scanned stones. The steps after the source are the kits' own and unchanged:
the decimated game mesh, the Cycles bake onto it (``cliff_outcrop.py``'s ``bake``), the atlas, the levels and the
collision mesh, which now comes from the scans' own surface.

* **Reading a scan.** ``read_scan`` parses the scan's glTF and its binary buffer with numpy, not the glTF importer, so
  the result does not depend on the importer's version or on the file names the glTF refers to. Every mesh node is a
  ``member`` by its node name, in Blender's Z-up frame, with its UVs and its node transform applied.
* **The source material.** ``scan_material`` is the scan's own colour, normal and roughness maps on its own UVs. Its
  colour is divided by its mean and multiplied by the kit's rock colour, as the kits grade every scan (``PALETTE`` in
  ``cliff_outcrop.py``), so scans of different stone read as one geology. The scan's occlusion darkens its creases, and
  the ``Mask`` attribute blends it into gravel and grass at the foot (R, G) and darkens it (A), as the sculpt's did.
  Moss (B) is not baked: render-engine draws it as material moss, by the mask the kit writes to ``COLOR_0``'s alpha.
* **Placing scans.** ``place`` turns a member about the up axis and any tilt, scales it and moves it; ``fit_bounds``
  scales a whole piece per axis so its bounds are the piece's declared bounds exactly, so the footprint, height and bury
  every consumer reads stay as they were.
* **The game mesh of a kitbash.** ``body_mesh`` remeshes the overlapping scans of a body into one closed surface, which
  the kits decimate; the scans themselves stay the bake source.
* **Collision.** ``collision_mesh`` is the body remeshed coarsely and decimated to a closed, outward-wound triangle
  mesh; ``hull_mesh`` the convex hull, for compact stones.

No randomness beyond ``numpy``'s legacy ``RandomState`` that the callers seed. Blender coordinates are Z up.
"""
import json
import math

import bmesh
import bpy
import numpy as np

COMPONENT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}
# The input names of one scan's files: the glTF, its binary buffer, and its colour, normal (OpenGL) and
# occlusion-roughness-metal maps. A scan with a plain roughness map instead declares ``rough``.
FILES = ("gltf", "bin", "diff", "normal", "arm")
OCCLUSION = 0.6  # the power of the scan's occlusion that darkens its colour
OVERLAP = 0.45  # how much of the thinnest slab of a course the next course overlaps
MAX_COURSES = 24
WELD = 1e-5  # metres: the scan's split seam vertices that are one point
NORMAL_STRENGTH = 1.0


def scan_inputs(inputs, scan):
    """The declared input paths of ``scan``: ``scan:<id>:<file>``."""
    found = {file: inputs.get(f"scan:{scan}:{file}") for file in (*FILES, "rough")}
    missing = [file for file in ("gltf", "bin", "diff", "normal") if not found[file]]
    if missing or not (found["arm"] or found["rough"]):
        raise ValueError(f"scan {scan} lacks the inputs {', '.join(missing) or 'arm or rough'}")
    return found


def required_inputs(scans, rough=()):
    """Every input name the ``scans`` take; the scans in ``rough`` ship a roughness map instead of ``arm``."""
    names = set()
    for scan in scans:
        names |= {f"scan:{scan}:{file}" for file in ("gltf", "bin", "diff", "normal")}
        names.add(f"scan:{scan}:{'rough' if scan in rough else 'arm'}")
    return names


def _quat_matrix(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def _node_matrix(node):
    if "matrix" in node:
        return np.array(node["matrix"], dtype=float).reshape(4, 4).T
    m = np.eye(4)
    rotation = _quat_matrix(node.get("rotation", (0, 0, 0, 1)))
    m[:3, :3] = rotation @ np.diag(node.get("scale", (1, 1, 1)))
    m[:3, 3] = node.get("translation", (0, 0, 0))
    return m


def read_scan(gltf_path, bin_path):
    """The scan's mesh nodes by name: positions in Blender's Z-up frame, UVs (Blender's v up) and triangle indices."""
    with open(gltf_path, encoding="utf-8") as handle:
        gltf = json.load(handle)
    with open(bin_path, "rb") as handle:
        buffer = handle.read()
    if len(gltf.get("buffers", ())) != 1:
        raise ValueError(f"{gltf_path}: a scan has one binary buffer")

    def accessor(index):
        a = gltf["accessors"][index]
        view = gltf["bufferViews"][a["bufferView"]]
        width = WIDTH[a["type"]]
        dtype = np.dtype(COMPONENT[a["componentType"]])
        stride = view.get("byteStride", 0) or dtype.itemsize * width
        offset = view.get("byteOffset", 0) + a.get("byteOffset", 0)
        if stride == dtype.itemsize * width:
            return np.frombuffer(buffer, dtype=dtype, count=a["count"] * width, offset=offset).reshape(a["count"], width)
        rows = np.frombuffer(buffer, dtype=np.uint8, count=stride * a["count"], offset=offset).reshape(a["count"], stride)
        return rows[:, :dtype.itemsize * width].copy().view(dtype).reshape(a["count"], width)

    members = {}
    scene = gltf["scenes"][gltf.get("scene", 0)]

    def visit(index, parent):
        node = gltf["nodes"][index]
        matrix = parent @ _node_matrix(node)
        if "mesh" in node:
            positions, uvs, triangles = [], [], []
            start = 0
            for primitive in gltf["meshes"][node["mesh"]]["primitives"]:
                p = accessor(primitive["attributes"]["POSITION"]).astype(float)
                uv = accessor(primitive["attributes"]["TEXCOORD_0"]).astype(float)
                t = accessor(primitive["indices"]).reshape(-1, 3).astype(np.int64) + start
                p = p @ matrix[:3, :3].T + matrix[:3, 3]
                positions.append(p)
                uvs.append(uv)
                triangles.append(t)
                start += len(p)
            p = np.concatenate(positions)
            name = node.get("name", f"node{index}")
            members[name] = {
                "positions": np.stack([p[:, 0], -p[:, 2], p[:, 1]], -1),  # glTF +Y up to Blender +Z up
                "uvs": np.concatenate(uvs) * np.array([1.0, -1.0]) + np.array([0.0, 1.0]),
                "triangles": np.concatenate(triangles),
            }
        for child in node.get("children", ()):
            visit(child, matrix)

    for root in scene["nodes"]:
        visit(root, np.eye(4))
    return members


def member_object(name, member, material, collection):
    """A Blender object of one scan member, smooth, with its UVs as ``UVMap``, about the member's own base centre."""
    p, uv, t = member["positions"], member["uvs"], member["triangles"]
    centre = np.array([(p[:, 0].min() + p[:, 0].max()) / 2, (p[:, 1].min() + p[:, 1].max()) / 2, p[:, 2].min()])
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(p))
    mesh.vertices.foreach_set("co", (p - centre).ravel())
    mesh.loops.add(t.size)
    mesh.polygons.add(len(t))
    mesh.loops.foreach_set("vertex_index", t.ravel())
    mesh.polygons.foreach_set("loop_start", np.arange(len(t)) * 3)
    mesh.update(calc_edges=True)
    layer = mesh.uv_layers.new(name="UVMap")
    layer.data.foreach_set("uv", uv[t.ravel()].ravel())
    mesh.polygons.foreach_set("use_smooth", np.ones(len(t), dtype=bool))
    mesh.materials.append(material)
    mesh.validate(clean_customdata=False)
    # glTF splits a vertex wherever its UVs differ, so a scan arrives as many open charts; weld them (the UVs stay per
    # corner), or a decimation stalls on the seams and keeping the largest island keeps one chart.
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=WELD)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    return obj


def _uv_texture(tree, path, colour):
    texture = tree.nodes.new("ShaderNodeTexImage")
    texture.image = bpy.data.images.load(path, check_existing=True)
    texture.image.colorspace_settings.is_data = not colour
    uv = tree.nodes.new("ShaderNodeUVMap")
    uv.uv_map = "UVMap"
    tree.links.new(uv.outputs["UV"], texture.inputs["Vector"])
    return texture


EMPTY = 0.03  # a texel this dark in every channel is outside the scan's UV islands (its atlas's black background)


def scan_mean(image, o):
    """The scan's mean colour in linear light over its UV islands: a scan's atlas leaves the rest black, which would
    darken the mean and brighten the grade (a third of the moss sets' texels)."""
    width, height = image.size
    pixels = np.empty(width * height * 4, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    rgb = pixels.reshape(-1, 4)[::7, :3].astype(float)
    return o["srgb_to_linear"](rgb[rgb.max(axis=1) > EMPTY]).mean(axis=0)


def scan_material(name, files, palette, o, foot):
    """The bake source of one scan: its graded colour over its occlusion, blended by ``Mask`` into the ``foot`` scans
    (``{"gravel": (path, palette), "grass": (path, palette)}``, box-projected as the sculpt's), its normal map and its
    roughness."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    links = tree.links
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    colour = _uv_texture(tree, files["diff"], True)
    grade = tree.nodes.new("ShaderNodeMix")
    grade.data_type, grade.blend_type = "RGBA", "MULTIPLY"
    grade.inputs["Factor"].default_value = 1.0
    target = o["srgb_to_linear"](np.array([(palette >> 16 & 255) / 255, (palette >> 8 & 255) / 255, (palette & 255) / 255]))
    grade.inputs[7].default_value = (*(target / scan_mean(colour.image, o)).tolist(), 1)
    links.new(colour.outputs["Color"], grade.inputs[6])
    rock = grade.outputs[2]
    if files.get("arm"):
        arm = _uv_texture(tree, files["arm"], False)
        channels = tree.nodes.new("ShaderNodeSeparateColor")
        links.new(arm.outputs["Color"], channels.inputs["Color"])
        power = tree.nodes.new("ShaderNodeMath")
        power.operation = "POWER"
        power.inputs[1].default_value = OCCLUSION
        links.new(channels.outputs[0], power.inputs[0])
        occluded = tree.nodes.new("ShaderNodeMix")
        occluded.data_type, occluded.blend_type = "RGBA", "MULTIPLY"
        occluded.inputs["Factor"].default_value = 1.0
        links.new(rock, occluded.inputs[6])
        links.new(power.outputs[0], occluded.inputs[7])
        rock = occluded.outputs[2]
        links.new(channels.outputs[1], bsdf.inputs["Roughness"])
    else:
        rough = _uv_texture(tree, files["rough"], False)
        links.new(rough.outputs["Color"], bsdf.inputs["Roughness"])
    mask = tree.nodes.new("ShaderNodeVertexColor")
    mask.layer_name = "Mask"
    parts = tree.nodes.new("ShaderNodeSeparateColor")
    links.new(mask.outputs["Color"], parts.inputs["Color"])
    for channel, layer in ((0, "gravel"), (1, "grass")):
        if layer in foot:
            path, colour_hex = foot[layer]
            rock = o["mix"](tree, parts.outputs[channel], rock, o["graded"](tree, path, o["TILE"][layer], colour_hex))
    shade = tree.nodes.new("ShaderNodeMix")
    shade.data_type, shade.blend_type = "RGBA", "MULTIPLY"
    shade.inputs[7].default_value = (0.18, 0.17, 0.16, 1)
    links.new(mask.outputs["Alpha"], shade.inputs["Factor"])
    links.new(rock, shade.inputs[6])
    links.new(shade.outputs[2], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.0
    normal = _uv_texture(tree, files["normal"], False)
    normal_map = tree.nodes.new("ShaderNodeNormalMap")
    normal_map.uv_map = "UVMap"
    normal_map.inputs["Strength"].default_value = NORMAL_STRENGTH
    links.new(normal.outputs["Color"], normal_map.inputs["Color"])
    links.new(normal_map.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


class Scans:
    """The kit's scans, read once each, and their source materials, made once each. Without ``materials`` (a build that
    needs only the shapes, such as the layered trial) every member takes one plain material."""

    def __init__(self, inputs, o, palette, foot, collection, materials=True):
        self.inputs, self.o, self.palette, self.foot, self.collection = inputs, o, palette, foot, collection
        self.with_materials = materials
        self.members, self.materials, self.taken = {}, {}, set()

    def member(self, scan, member):
        if scan not in self.members:
            files = scan_inputs(self.inputs, scan)
            self.members[scan] = read_scan(files["gltf"], files["bin"])
            self.materials[scan] = (scan_material(f"scan_{scan}", files, self.palette, self.o, self.foot) if self.with_materials
                                    else bpy.data.materials.get("scan_plain") or bpy.data.materials.new("scan_plain"))
        found = self.members[scan].get(member)
        if found is None:
            raise ValueError(f"scan {scan} has no member {member!r}: it has {', '.join(sorted(self.members[scan]))}")
        self.taken.add((scan, member))
        return found

    def object(self, name, scan, member):
        return member_object(name, self.member(scan, member), self.materials[scan], self.collection)

    def used(self):
        """The scan members this piece took, for its lineage."""
        return [{"scan": scan, "member": member} for scan, member in sorted(self.taken)]


def apply_transform(obj):
    obj.data.transform(obj.matrix_basis)
    obj.matrix_basis.identity()
    obj.data.update()


def place(obj, yaw=0.0, tilt=(0.0, 0.0), scale=1.0, at=(0.0, 0.0, 0.0)):
    """Turn a member ``tilt`` (about x then y, radians), then ``yaw`` about z, scale it (a number or per axis, after the
    turn) and move its base centre to ``at``; the transform is applied to the mesh."""
    from mathutils import Euler, Matrix, Vector
    rotation = Euler((tilt[0], tilt[1], 0.0), "XYZ").to_matrix().to_4x4()
    rotation = Matrix.Rotation(yaw, 4, "Z") @ rotation
    s = (scale, scale, scale) if np.isscalar(scale) else tuple(scale)
    obj.matrix_basis = Matrix.Translation(Vector(at)) @ Matrix.Diagonal((*s, 1.0)) @ rotation
    apply_transform(obj)
    return obj


def rebase(obj, at):
    """Move ``obj`` so its bounds' base centre is ``at``: a turn about the base centre lifts or sinks the member."""
    lo, hi = bounds_of([obj])
    shift = np.array([at[0] - (lo[0] + hi[0]) / 2, at[1] - (lo[1] + hi[1]) / 2, at[2] - lo[2]])
    co = np.empty(len(obj.data.vertices) * 3)
    obj.data.vertices.foreach_get("co", co)
    obj.data.vertices.foreach_set("co", (co.reshape(-1, 3) + shift).ravel())
    obj.data.update()
    return obj


def points(objects):
    out = []
    for obj in objects:
        co = np.empty(len(obj.data.vertices) * 3)
        obj.data.vertices.foreach_get("co", co)
        out.append(co.reshape(-1, 3) @ np.array(obj.matrix_world)[:3, :3].T + np.array(obj.matrix_world)[:3, 3])
    return np.concatenate(out)


def bounds_of(objects):
    p = points(objects)
    return p.min(0), p.max(0)


def fit_bounds(objects, gltf_min, gltf_max, debris=False):
    """Scale and move ``objects`` per axis so their joint bounds are ``gltf_min``..``gltf_max`` (glTF +Y up, as the
    piece's descriptor gives them). Returns the scale applied per Blender axis.

    ``debris`` (loose stones a few centimetres high, mostly buried): squeezing their height into the old bounds would
    flatten the scanned stones into flakes, so the footprint is fitted and the height scaled with it, the tops are moved
    to the old top, and what reaches below the old foot is cut away (``clip_below``): it is underground and never seen."""
    lo, hi = bounds_of(objects)
    target_lo = np.array([gltf_min[0], -gltf_max[2], gltf_min[1]])
    target_hi = np.array([gltf_max[0], -gltf_min[2], gltf_max[1]])
    scale = (target_hi - target_lo) / np.maximum(hi - lo, 1e-9)
    if debris:
        scale[2] = (scale[0] + scale[1]) / 2
        lo = lo.copy()
        lo[2] = hi[2]
        target_lo = target_lo.copy()
        target_lo[2] = target_hi[2]
    for obj in objects:
        co = np.empty(len(obj.data.vertices) * 3)
        obj.data.vertices.foreach_get("co", co)
        co = (co.reshape(-1, 3) - lo) * scale + target_lo
        obj.data.vertices.foreach_set("co", co.ravel())
        obj.data.update()
    return scale


def fit_debris(objects, gltf_min, gltf_max):
    """Loose debris fitted to its bounds without flattening (``fit_bounds``'s ``debris``), its footprint measured over
    what stands above the old foot, since ``clip_below`` will cut the rest away once the game mesh is cut."""
    fit_bounds(objects, gltf_min, gltf_max, debris=True)
    p = points(objects)
    above = p[p[:, 2] >= gltf_min[1]]
    lo, hi = above.min(0)[:2], above.max(0)[:2]
    target_lo = np.array([gltf_min[0], -gltf_max[2]])
    target_hi = np.array([gltf_max[0], -gltf_min[2]])
    scale = (target_hi - target_lo) / np.maximum(hi - lo, 1e-9)
    for obj in objects:
        co = np.empty(len(obj.data.vertices) * 3)
        obj.data.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        co[:, :2] = (co[:, :2] - lo) * scale + target_lo
        obj.data.vertices.foreach_set("co", co.ravel())
        obj.data.update()
    return objects


def clip_below(objects, gltf_floor, cap=False):
    """Cut every object at the plane y = ``gltf_floor`` (glTF; Blender z) and drop what lies below, where the ground hides
    it. ``cap`` closes each cut with a flat face (triangulated), so a game mesh's stones stay closed and its levels can
    still be decimated, which stalls on open borders. Objects wholly below are removed; returns the ones that remain."""
    kept = []
    for obj in objects:
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, gltf_floor), plane_no=(0, 0, 1), clear_inner=True)
        if cap:
            border = [e for e in bm.edges if e.is_boundary]
            if border:
                filled = bmesh.ops.holes_fill(bm, edges=border, sides=0)["faces"]
                bmesh.ops.triangulate(bm, faces=filled)
        empty = not bm.faces
        bm.to_mesh(obj.data)
        bm.free()
        obj.data.update()
        if empty:
            bpy.data.objects.remove(obj)
        else:
            kept.append(obj)
    return kept


def write_masks(obj, masks):
    """The ``Mask`` attribute from ``masks(points, normals)``, an (n, 4) array per vertex in the object's frame."""
    mesh = obj.data
    co = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get("co", co)
    normals = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get("normal", normals)
    data = np.clip(masks(co.reshape(-1, 3), normals.reshape(-1, 3)), 0, 1).astype(np.float32)
    attribute = mesh.color_attributes.get("Mask") or mesh.color_attributes.new("Mask", "FLOAT_COLOR", "POINT")
    attribute.data.foreach_set("color", data.ravel())
    mesh.update()


def join(objects, name):
    """One object of ``objects`` (their materials kept as slots), named ``name``."""
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    if len(objects) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = joined.data.name = name
    return joined


def copy(obj, name, collection):
    duplicate = obj.copy()
    duplicate.data = obj.data.copy()
    duplicate.name = duplicate.data.name = name
    collection.objects.link(duplicate)
    return duplicate


def decimated(obj, target):
    """``obj`` collapsed to about ``target`` triangles in place."""
    obj.data.calc_loop_triangles()
    count = len(obj.data.loop_triangles)
    if count <= target:
        return obj
    modifier = obj.modifiers.new("decimate", "DECIMATE")
    modifier.ratio = target / count
    with bpy.context.temp_override(object=obj, active_object=obj):
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    return obj


def remeshed(objects, name, voxel, collection):
    """One closed surface over the union of ``objects``: a voxel remesh of their joined copies."""
    body = join([copy(obj, f"{name}_{i}", collection) for i, obj in enumerate(objects)], name)
    body.data.materials.clear()
    for attribute in list(body.data.color_attributes):
        body.data.color_attributes.remove(attribute)
    modifier = body.modifiers.new("remesh", "REMESH")
    modifier.mode = "VOXEL"
    modifier.voxel_size = voxel
    modifier.adaptivity = 0.0
    with bpy.context.temp_override(object=body, active_object=body):
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    return body


def body_mesh(objects, name, voxel, collection, smooth=0):
    """The closed body of a kitbash: its scans remeshed into one surface (largest island only), smooth. ``smooth``
    Laplacian passes round off the thin edges and notches a deep cut would otherwise lose from the silhouette; the bake
    from the scans keeps their relief."""
    body = keep_largest(remeshed(objects, name, voxel, collection))
    if smooth:
        modifier = body.modifiers.new("smooth", "SMOOTH")
        modifier.factor, modifier.iterations = 0.5, smooth
        with bpy.context.temp_override(object=body, active_object=body):
            bpy.ops.object.modifier_apply(modifier=modifier.name)
    body.data.polygons.foreach_set("use_smooth", np.ones(len(body.data.polygons), dtype=bool))
    body.data.update()
    return body


def keep_largest(obj):
    """``obj`` without its smaller islands: a scan's stray fragments, or what a remesh leaves beside the body."""
    body = obj
    bm = bmesh.new()
    bm.from_mesh(body.data)
    islands, seen = [], set()
    for start in bm.faces:
        if start.index in seen:
            continue
        island, stack = [], [start]
        seen.add(start.index)
        while stack:
            face = stack.pop()
            island.append(face)
            for edge in face.edges:
                for other in edge.link_faces:
                    if other.index not in seen:
                        seen.add(other.index)
                        stack.append(other)
        islands.append(island)
    islands.sort(key=len, reverse=True)
    bmesh.ops.delete(bm, geom=[f for island in islands[1:] for f in island], context="FACES")
    bm.to_mesh(body.data)
    bm.free()
    body.data.update()
    return body


def _triangle_mesh(obj):
    """``obj``'s faces as a closed, outward-wound triangle mesh in glTF axes (+Y up), rounded to millimetres."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.verts.index_update()
    vertices = [[round(v.co.x, 3), round(v.co.z, 3), round(-v.co.y, 3)] for v in bm.verts]
    triangles = [[v.index for v in f.verts] for f in bm.faces]
    bm.free()
    return {"shape": "triangle-mesh", "vertices": vertices, "triangles": triangles}


def closed(mesh):
    """Whether every directed edge of a triangle mesh appears once and has its partner."""
    edges = {}
    for a, b, c in mesh["triangles"]:
        for edge in ((a, b), (b, c), (c, a)):
            edges[edge] = edges.get(edge, 0) + 1
    return all(count == 1 and edges.get((b, a)) == 1 for (a, b), count in edges.items())


def signed_volume(mesh):
    v = np.array(mesh["vertices"], dtype=float)
    t = np.array(mesh["triangles"])
    return float(np.einsum("ij,ij->i", v[t[:, 0]], np.cross(v[t[:, 1]], v[t[:, 2]])).sum() / 6)


def collision_mesh(objects, name, target, collection, voxel):
    """A closed, outward-wound triangle mesh of at most ``target`` triangles round the union of ``objects``: a coarse
    voxel remesh, decimated. A decimation that would open the surface is retried on a finer voxel grid."""
    for attempt in range(6):
        hull = body_mesh(objects, f"{name}_collision", voxel * (0.8 ** attempt), collection)
        decimated(hull, target)
        mesh = _triangle_mesh(hull)
        bpy.data.objects.remove(hull)
        if closed(mesh) and signed_volume(mesh) > 0 and len(mesh["triangles"]) <= target:
            return mesh
    raise ValueError(f"{name}: no closed collision mesh of at most {target} triangles")


def hull_mesh(objects, name, target, collection):
    """The convex hull of ``objects``, decimated to at most ``target`` triangles, closed and wound outward."""
    p = points(objects)
    bm = bmesh.new()
    for point in p:
        bm.verts.new(point)
    bmesh.ops.convex_hull(bm, input=bm.verts, use_existing_faces=False)
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context="VERTS")
    mesh = bpy.data.meshes.new(f"{name}_hull")
    bm.to_mesh(mesh)
    bm.free()
    hull = bpy.data.objects.new(mesh.name, mesh)
    collection.objects.link(hull)
    for ratio in (1.0, 0.9, 0.8, 0.7, 0.6):
        decimated(hull, int(target * ratio))
        result = _triangle_mesh(hull)
        if closed(result) and signed_volume(result) > 0 and len(result["triangles"]) <= target:
            bpy.data.objects.remove(hull)
            return result
    raise ValueError(f"{name}: no closed hull of at most {target} triangles")


def _member_size(scans, scan, member):
    p = scans.member(scan, member)["positions"]
    return p.max(0) - p.min(0)


def kitbash(name, spec, scans, collection):
    """The scans of a kitbash, each placed by its row: ``scan``, ``member``, ``at`` (metres, Z up, its base centre),
    ``yaw`` and ``tilt`` (degrees), ``scale`` (a number, or per axis after the turn) or ``size`` (its largest extent in
    metres) and ``stone`` (loose rubble, kept out of the body and the collision). Returns (body, stones)."""
    body, stones = [], []
    for i, row in enumerate(spec["members"]):
        obj = scans.object(f"{name}_{i}", row["scan"], row["member"])
        scale = row.get("scale", 1.0)
        if "size" in row:
            scale = row["size"] / float(max(_member_size(scans, row["scan"], row["member"])))
        place(obj, math.radians(row.get("yaw", 0.0)), tuple(math.radians(t) for t in row.get("tilt", (0.0, 0.0))), scale, row.get("at", (0.0, 0.0, 0.0)))
        if row.get("decimate"):
            decimated(obj, row["decimate"])
        (stones if row.get("stone") else body).append(obj)
    return body, stones


def scatter(name, stones, scans, collection, pool, decimate):
    """Scanned stones in the places a kit's scatter gives: each row of ``stones`` is (centre, half extents, spin in
    radians, pick), the member ``pool[pick % len(pool)]`` scaled evenly, keeping the scan's own proportions, so its
    largest horizontal half extent is the row's, and sunk to the row's foot. Squashing a scan per axis turns pebbles into
    flakes. The pool's members are read and decimated to ``decimate`` triangles once, then copied."""
    made, cache = [], {}
    for i, (centre, half, spin, pick) in enumerate(stones):
        scan, member = pool[pick % len(pool)]
        if (scan, member) not in cache:
            master = scans.object(f"{name}_pool_{len(cache)}", scan, member)
            decimated(master, decimate)
            cache[(scan, member)] = master
        master = cache[(scan, member)]
        obj = copy(master, f"{name}_{i}", collection)
        lo, hi = bounds_of([obj])
        scale = 2 * float(max(half[0], half[1])) / float(max(hi[0] - lo[0], hi[1] - lo[1], 1e-6))
        # Its top where the row's top is: a stone taller than the row's sinks deeper, as a stone lies in a bed.
        place(obj, spin, (0.0, 0.0), scale, (centre[0], centre[1], centre[2] + half[2] - float(hi[2] - lo[2]) * scale))
        made.append(obj)
    for master in cache.values():
        bpy.data.objects.remove(master)
    return made


def tiers(name, spec, scans, collection, rng):
    """A bedded outcrop of scanned slabs, as rock is built from beds: courses from below ``-bury`` up to ``height``, each
    a ring of ``slabs[course]`` members from ``pool`` (the last count for any further course) laid flat on the bedding,
    about ``(height + bury) / tiers`` thick, drawn in towards the top by ``taper`` and moved by ``lean`` (metres at the
    top), each slab turned ``jitter`` degrees at most off the bed. A slab no wider than its course allows is thinner than
    the course, so every course rests on the thinnest slab below it, overlapping it by ``OVERLAP``, and the courses go on
    until they reach the height: the body is one connected mass. Loose ``rubble`` stones of ``rubbleSize`` (a share of the
    height) lie round the foot. Returns (body, stones)."""
    rx, ry = spec["radii"]
    height, bury = spec["height"], spec["bury"]
    course = (height + bury) / spec["tiers"]
    pool = spec["pool"]
    counts = spec["slabs"] if isinstance(spec["slabs"], (list, tuple)) else (spec["slabs"],)
    jitter = math.radians(spec.get("jitter", 6.0))
    body, stones = [], []
    base, tier = -bury - course * 0.3, 0
    while True:
        t = min(1.0, max(0.0, (base + bury) / (height + bury)))
        shrink = 1.0 - spec.get("taper", 0.3) * t ** 1.3
        centre = np.array(spec.get("lean", (0.0, 0.0))) * t ** 1.25
        slabs = counts[min(tier, len(counts) - 1)]
        phase = rng.uniform(0, math.tau)
        thinnest, thickest = math.inf, 0.0
        for k in range(slabs):
            scan, member = pool[rng.randint(len(pool))]
            size = _member_size(scans, scan, member)
            # Lay the slab flat on its broadest face, its height its smallest extent; or, ``upright``, stand it on end
            # (a quarter turn about the horizontal axis across its longest extent), as the joints of a crag stand.
            stand = (0.0, 0.0)
            if spec.get("upright"):
                stand = (math.pi / 2, 0.0) if size[1] >= size[0] else (0.0, math.pi / 2)
                size = np.array([size[0], size[2], size[1]]) if size[1] >= size[0] else np.array([size[2], size[1], size[0]])
            scale = course * rng.uniform(1.5, 1.8) / float(size[2])
            reach = max(rx, ry) * shrink * (0.9 if spec.get("upright") else 1.15)
            scale = min(scale, reach / float(max(size[0], size[1])))
            a = phase + math.tau * k / slabs + rng.uniform(-0.25, 0.25)
            d = 0.0 if slabs == 1 else rng.uniform(*spec.get("spread", (0.3, 0.55)))
            at = (centre[0] + rx * shrink * d * math.cos(a), centre[1] + ry * shrink * d * math.sin(a), base)
            obj = scans.object(f"{name}_{tier}_{k}", scan, member)
            tilt = (stand[0] + rng.uniform(-jitter, jitter), stand[1] + rng.uniform(-jitter, jitter))
            place(obj, a + math.pi / 2 + rng.uniform(-0.3, 0.3), tilt, scale, at)
            rebase(obj, at)
            body.append(obj)
            thinnest, thickest = min(thinnest, float(size[2]) * scale), max(thickest, float(size[2]) * scale)
        if base + thickest >= height or tier >= MAX_COURSES:
            break
        base += thinnest * (1 - OVERLAP)
        tier += 1
    for k in range(spec.get("rubble", 0)):
        scan, member = spec.get("rubblePool", pool)[rng.randint(len(spec.get("rubblePool", pool)))]
        size = _member_size(scans, scan, member)
        scale = height * spec.get("rubbleSize", 0.1) * rng.uniform(0.5, 1.0) / float(max(size))
        a = rng.uniform(0, math.tau)
        d = rng.uniform(*spec.get("rubbleReach", (0.85, 1.08)))
        obj = scans.object(f"{name}_rubble_{k}", scan, member)
        place(obj, rng.uniform(0, math.tau), (rng.uniform(-0.4, 0.4), rng.uniform(-0.4, 0.4)), scale, (rx * d * math.cos(a), ry * d * math.sin(a), -float(size[2]) * scale * rng.uniform(0.2, 0.45)))
        decimated(obj, spec.get("rubbleDecimate", 3000))
        stones.append(obj)
    return body, stones


def scatter_cut(stones, name, target, collection, least=12):
    """The game mesh's source for a scatter: each stone cut to its share of ``target`` triangles by its surface (its
    bounds' volume to the 2/3), never under ``least``, so a uniform cut does not shred the small stones to splinters."""
    copies = [keep_largest(copy(stone, f"{name}_cut_{i}", collection)) for i, stone in enumerate(stones)]
    weights = []
    for stone in copies:
        lo, hi = bounds_of([stone])
        weights.append(float(np.prod(np.maximum(hi - lo, 1e-4))) ** (2 / 3))
    total = sum(weights)
    budget = [max(least, int(target * w / total)) for w in weights]
    over = sum(budget) - target
    if over > 0:  # take the excess from the stones above the floor, in proportion
        spare = sum(b - least for b in budget)
        budget = [b - int(math.ceil((b - least) * over / max(spare, 1))) for b in budget]
    for stone, count in zip(copies, budget):
        decimated(stone, max(least, count))
    return join(copies, f"{name}_cut")


def refit_footprint(objects, reference, gltf_min, gltf_max):
    """Scale ``objects`` (the game mesh and its bake source together, so the bake still lines up) about the footprint so
    the ``reference`` object's footprint and height are the declared ones: a scatter's game mesh cuts each stone to a few
    triangles, which pulls the outermost and the tallest stones in. The height scales about the declared foot."""
    lo, hi = bounds_of([reference])
    target_lo = np.array([gltf_min[0], -gltf_max[2], gltf_min[1]])
    target_hi = np.array([gltf_max[0], -gltf_min[2], gltf_max[1]])
    lo = np.array([lo[0], lo[1], target_lo[2]])
    scale = (target_hi - target_lo) / np.maximum(hi - lo, 1e-9)
    for obj in objects:
        co = np.empty(len(obj.data.vertices) * 3)
        obj.data.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        co[:] = (co - lo) * scale + target_lo
        obj.data.vertices.foreach_set("co", co.ravel())
        obj.data.update()
