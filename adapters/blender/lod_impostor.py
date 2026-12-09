"""Impostor level of a placed LOD0 (asset-tooling#960): crossed, alpha-cut picture planes for far vegetation.

The declared input ``source`` is the placed LOD0 GLB of one kit piece (one mesh node, optionally under a parent empty).
The output keeps its frame and node names, so a consumer swaps the level in place, and replaces the mesh with
``planes`` vertical picture planes through the piece's vertical axis, evenly turned over half a turn. Each plane shows
the piece rendered orthographically along the plane's normal into one ``cell`` x ``cell`` px cell of a 2 x 2 atlas,
so ``planes`` is at most 4.

* **Albedo, not lighting.** Every material is rendered as its glTF base colour (base colour texture times COLOR_0)
  with its own alpha cut-out, through Cycles with a transparent film and the Standard view transform, so the game
  lights the impostor like the rest of the scene. Transparent texels take the colour of their nearest opaque
  neighbours (``dilate`` px), so mip levels do not darken the cut-out edge.
* **Frame.** Each cell covers the piece's widest reach around the axis (``2 * reach``) and its height; texels are
  stretched to that rectangle, so a low, wide bush keeps its vertical resolution.
* **Two sides.** Each plane is two single-sided quads facing opposite ways (the back shows the mirrored picture), so
  the material stays single-sided and a renderer that flips back-face normals does not darken the back.
* **Normals.** Each side's corner normals bulge towards the way that side faces, tilted outward by the corner's
  offset from the crown centre (``crown`` of the height up the axis), so the planes shade like a rounded mass, as
  LOD0's bent card normals do, instead of as flat boards.
* **Material.** One single-sided material named ``material`` with the atlas as its base colour (glTF alphaMode MASK,
  cutoff 0.5, roughness 0.9), and COLOR_0 white.

Everything is deterministic from the arguments (Cycles ``samples`` with a fixed seed, one CPU tile order). Blender
coordinates are Z up; the GLB is exported +Y up.

**Octahedral mode** (``mode: "octahedral"``, asset-tooling#1060, docs/impostors.md): Brucks' octahedral impostors.
The piece is rendered orthographically from ``frames`` x ``frames`` directions spread over the upper hemisphere
(``layout: "hemi-octahedral"``, for trees and bushes seen from the ground) or the whole sphere (``"octahedral"``, for
rocks seen from above), each into one ``cell`` px frame of one atlas, in three maps:

* ``albedo``: the glTF base colour and its cut-out alpha, as the planes mode renders it (sRGB);
* ``normal``: the shading normal in the mesh node's own frame (glTF +Y up, ``n * 0.5 + 0.5``) in RGB, and the depth in
  alpha: ``0.5 + dot(p - center, view) / (2 * radius)``, so 1 is nearest the viewer (linear);
* ``data``, at half the atlas's resolution: the translucency in red (``translucency`` on every cut-out material, the
  leaves and needles; 0 on opaque bark), roughness 1 in green, metalness 0 in blue (linear; glTF reads green and blue
  as roughness and metalness, red is unused there).

Every frame covers the piece's bounding sphere (``center``, the box centre, and ``radius``, the farthest vertex from it,
plus ``FRAME_MARGIN``). Frame (col, row), row 0 at the top, looks from the unit vector of ``hemi-octahedral``:
``x = (u + v) / 2``, ``z = (u - v) / 2``, ``y = 1 - |x| - |z|`` with ``u = 2 (col + 0.5) / frames - 1`` and
``v = 2 (row + 0.5) / frames - 1``; ``octahedral``: ``x = u``, ``z = v``, ``y = 1 - |u| - |v|``, folded below the
equator. Its right is ``normalize(cross(+Y, view))`` and its up ``cross(view, right)``. Every map is dilated within
each frame, so mips do not bleed colour into the cut-out edge. A renderer reconstructs any view from the nearest
frames; one that does not know the layout draws the fallback geometry: four single-sided quads through the centre,
each perpendicular to and showing the frame nearest one of +X, -X, +Z and -Z (8 triangles). The material is
``material`` with the three maps as base colour (alphaMode MASK, cutoff 0.5), normal (object space; the build marks
it) and metallic-roughness textures. All frames are one Cycles render per map: one instance of the mesh per frame,
turned so its view looks down the camera, laid out on the atlas's grid.
"""
import math
import os
import tempfile

import bmesh
import bpy
import numpy
from mathutils import Matrix, Vector

RECIPE = "lod-impostor-v1"
ARGUMENTS = {"planes", "cell", "samples", "dilate", "crown", "material"}
OCTAHEDRAL_RECIPE = "lod-impostor-octahedral-v1"
OCTAHEDRAL_ARGUMENTS = {"mode", "layout", "frames", "cell", "samples", "dilate", "translucency", "material"}
LAYOUTS = ("hemi-octahedral", "octahedral")
# The sphere is drawn a little inside its frame, so the pixel filter never reaches the next frame.
FRAME_MARGIN = 1.02
# Metres between a plane and each of its two sides.
SIDE_GAP = 0.005


def validate(p, inputs):
    if type(p) is not dict or p.get("schemaVersion") != 1 or set(p) - {"schemaVersion"} != ARGUMENTS:
        raise ValueError(f"lod impostor takes schemaVersion 1 and exactly {sorted(ARGUMENTS)}")
    if type(p["planes"]) is not int or not 2 <= p["planes"] <= 4:
        raise ValueError("lod impostor planes must be 2..4 (one 2 x 2 atlas)")
    if p["cell"] not in (64, 128, 256, 512):
        raise ValueError("lod impostor cell must be a power of two from 64 to 512 px")
    if type(p["samples"]) is not int or not 1 <= p["samples"] <= 256 or type(p["dilate"]) is not int or not 0 <= p["dilate"] <= 64:
        raise ValueError("lod impostor samples must be 1..256 and dilate 0..64")
    if not (type(p["crown"]) in (int, float) and 0 <= p["crown"] <= 1) or type(p["material"]) is not str or not p["material"]:
        raise ValueError("lod impostor crown must be in 0..1 and material a name")
    if set(inputs) != {"source"}:
        raise ValueError("lod impostor takes exactly the declared input source")


def albedo_materials():
    """Rewire every material to emit its base colour, cut out by its own alpha: the render is then pure albedo."""
    for material in bpy.data.materials:
        if not material.use_nodes:
            continue
        tree = material.node_tree
        bsdf = next((n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        out = next((n for n in tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
        if bsdf is None or out is None:
            continue
        emission = tree.nodes.new("ShaderNodeEmission")
        emission.inputs["Strength"].default_value = 1.0
        base = bsdf.inputs["Base Color"]
        if base.is_linked:
            tree.links.new(base.links[0].from_socket, emission.inputs["Color"])
        else:
            emission.inputs["Color"].default_value = base.default_value
        transparent = tree.nodes.new("ShaderNodeBsdfTransparent")
        mix = tree.nodes.new("ShaderNodeMixShader")
        alpha = bsdf.inputs["Alpha"]
        if alpha.is_linked:
            tree.links.new(alpha.links[0].from_socket, mix.inputs["Fac"])
        else:
            mix.inputs["Fac"].default_value = alpha.default_value
        if material.use_backface_culling:
            # Cycles ignores backface culling; a single-sided glTF material shows nothing from behind.
            front = tree.nodes.new("ShaderNodeMath")
            front.operation = "MULTIPLY"
            facing = tree.nodes.new("ShaderNodeNewGeometry")
            flip = tree.nodes.new("ShaderNodeMath")
            flip.operation = "SUBTRACT"
            flip.inputs[0].default_value = 1.0
            tree.links.new(facing.outputs["Backfacing"], flip.inputs[1])
            if alpha.is_linked:
                tree.links.new(alpha.links[0].from_socket, front.inputs[0])
            else:
                front.inputs[0].default_value = alpha.default_value
            tree.links.new(flip.outputs["Value"], front.inputs[1])
            tree.links.new(front.outputs["Value"], mix.inputs["Fac"])
        tree.links.new(transparent.outputs["BSDF"], mix.inputs[1])
        tree.links.new(emission.outputs["Emission"], mix.inputs[2])
        tree.links.new(mix.outputs["Shader"], out.inputs["Surface"])


def setup_render(p):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = p["samples"]
    scene.cycles.seed = 0
    scene.cycles.use_denoising = False
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.max_bounces = 0
    # Every alpha-cut card a ray passes through is a transparent bounce; past the limit Cycles returns black.
    scene.cycles.transparent_max_bounces = 256
    scene.render.film_transparent = True
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 1
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0
    scene.view_settings.gamma = 1
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.render.resolution_percentage = 100
    world = bpy.data.worlds.new("impostor") if scene.world is None else scene.world
    world.use_nodes = False
    world.color = (0, 0, 0)
    scene.world = world


def dilate(rgba, steps):
    """Spread opaque colour into transparent texels, ``steps`` px, so mips keep the cut-out edge's colour."""
    rgb, alpha = rgba[..., :3].copy(), rgba[..., 3]
    known = alpha > 0.0
    for _ in range(steps):
        total = numpy.zeros_like(rgb)
        count = numpy.zeros(alpha.shape, dtype=numpy.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            shifted = numpy.roll(numpy.roll(known, dy, 0), dx, 1)
            # No wrap-around across the cell's edges.
            if dy == 1: shifted[0, :] = False  # noqa: E701
            if dy == -1: shifted[-1, :] = False  # noqa: E701
            if dx == 1: shifted[:, 0] = False  # noqa: E701
            if dx == -1: shifted[:, -1] = False  # noqa: E701
            colour = numpy.roll(numpy.roll(rgb, dy, 0), dx, 1)
            total += colour * shifted[..., None]
            count += shifted
        grow = (~known) & (count > 0)
        if not grow.any():
            break
        rgb[grow] = total[grow] / count[grow][:, None]
        known = known | grow
    out = rgba.copy()
    out[..., :3] = rgb
    return out


def cutout_material(name, image):
    """A single-sided glTF MASK material (cutoff 0.5) showing ``image``: the node pattern the glTF exporter reads as
    ``1 - (alpha < cutoff)``, as its importer writes it."""
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    material.use_backface_culling = True
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.9
    texture = tree.nodes.new("ShaderNodeTexImage")
    texture.image = image
    below = tree.nodes.new("ShaderNodeMath")
    below.operation = "LESS_THAN"
    below.inputs[1].default_value = 0.5
    keep = tree.nodes.new("ShaderNodeMath")
    keep.operation = "SUBTRACT"
    keep.inputs[0].default_value = 1.0
    tree.links.new(texture.outputs["Color"], bsdf.inputs["Base Color"])
    tree.links.new(texture.outputs["Alpha"], below.inputs[0])
    tree.links.new(below.outputs["Value"], keep.inputs[1])
    tree.links.new(keep.outputs["Value"], bsdf.inputs["Alpha"])
    return material


def generate(output_path, arguments, inputs):
    if type(arguments) is dict and arguments.get("mode") == "octahedral":
        return generate_octahedral(output_path, arguments, inputs)
    validate(arguments, inputs)
    p = arguments
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    bpy.ops.import_scene.gltf(filepath=inputs["source"])
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if len(meshes) != 1:
        raise ValueError(f"an impostor is made from one mesh node, found {len(meshes)}")
    obj = meshes[0]
    corners = [obj.matrix_world @ v.co for v in obj.data.vertices]
    lo = min(c.z for c in corners)
    hi = max(c.z for c in corners)
    xs, ys = [c.x for c in corners], [c.y for c in corners]
    axis = Vector(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2))
    reach = max((c.xy - axis).length for c in corners)
    width, height = 2 * reach, hi - lo
    crown = Vector((axis.x, axis.y, lo + p["crown"] * height))

    albedo_materials()
    setup_render(p)
    scene = bpy.context.scene
    cell = p["cell"]
    scene.render.resolution_x = cell
    scene.render.resolution_y = cell
    # Stretch texels so the square cell frames the width x height rectangle.
    scene.render.pixel_aspect_x = max(1.0, width / height)
    scene.render.pixel_aspect_y = max(1.0, height / width)
    camera_data = bpy.data.cameras.new("impostor")
    camera_data.type = "ORTHO"
    camera_data.ortho_scale = max(width, height)
    camera_data.clip_start = 0.01
    camera_data.clip_end = 4 * (width + height) + 10
    camera = bpy.data.objects.new("impostor", camera_data)
    scene.collection.objects.link(camera)
    scene.camera = camera

    atlas = numpy.zeros((2 * cell, 2 * cell, 4), dtype=numpy.float32)
    work = tempfile.mkdtemp(prefix="impostor-")
    planes = []
    for index in range(p["planes"]):
        angle = math.pi * index / p["planes"]
        normal = Vector((math.cos(angle), math.sin(angle), 0))
        right = Vector((-math.sin(angle), math.cos(angle), 0))
        centre = Vector((axis.x, axis.y, lo + height / 2))
        camera.location = centre + normal * (width + height + 5)
        camera.rotation_euler = (-normal).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(work, f"plane-{index}.png")
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(scene.render.filepath)
        pixels = numpy.empty(cell * cell * 4, dtype=numpy.float32)
        image.pixels.foreach_get(pixels)
        bpy.data.images.remove(image)
        row, col = divmod(index, 2)
        atlas[row * cell:(row + 1) * cell, col * cell:(col + 1) * cell] = dilate(pixels.reshape(cell, cell, 4), p["dilate"])
        planes.append((normal, right, row, col))

    image = bpy.data.images.new(p["material"], 2 * cell, 2 * cell, alpha=True)
    image.pixels.foreach_set(atlas.ravel())
    image.file_format = "PNG"
    image.pack()
    material = cutout_material(p["material"], image)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    colour_layer = bm.loops.layers.color.new("Color")
    for normal, right, row, col in planes:
        u0, v0 = col / 2, row / 2
        quad = [(Vector((axis.x, axis.y, lo)) + right * (su * width / 2) + Vector((0, 0, sv * height)), (u0 + (su + 1) / 4, v0 + sv / 2))
                for su, sv in ((-1, 0), (1, 0), (1, 1), (-1, 1))]
        # Front and back: two single-sided quads of their own vertices, wound opposite ways (the front faces +normal),
        # each SIDE_GAP in front of the plane on its own side so they never share a surface.
        for side, facing in ((quad, normal), (quad[::-1], -normal)):
            face = bm.faces.new([bm.verts.new(position + facing * SIDE_GAP) for position, _uv in side])
            for loop, (_position, uv) in zip(face.loops, side):
                loop[uv_layer].uv = uv
                loop[colour_layer] = (1.0, 1.0, 1.0, 1.0)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new(obj.data.name)
    bm.to_mesh(mesh)
    bm.free()
    # The planes were built in world space; move them into the node's own frame before the normals are set.
    to_local = obj.matrix_world.inverted()
    mesh.transform(to_local)
    local_crown = to_local @ crown
    mesh.materials.append(material)
    # Each side bulges towards the way it faces: the corner's offset from the crown centre (in half widths and half
    # heights, so it lies in the plane) plus the side's own normal. Offsets alone lie in the plane and cancel mid-quad.
    normals = [Vector()] * len(mesh.loops)
    for poly in mesh.polygons:
        for index in poly.loop_indices:
            offset = mesh.vertices[mesh.loops[index].vertex_index].co - local_crown
            spread = Vector((offset.x / (width / 2), offset.y / (width / 2), offset.z / (height / 2)))
            normals[index] = (spread + poly.normal).normalized()
    mesh.normals_split_custom_set(normals)
    for poly in mesh.polygons:
        poly.use_smooth = True
    mesh.color_attributes.active_color = mesh.color_attributes["Color"]
    mesh.color_attributes.render_color_index = mesh.color_attributes.active_color_index
    old = obj.data
    obj.data = mesh
    bpy.data.meshes.remove(old)
    bpy.data.objects.remove(camera)

    triangles = len(mesh.polygons)
    bpy.ops.object.select_all(action="DESELECT")
    node = obj
    while node:
        node.select_set(True)
        node = node.parent
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=False,
        export_vertex_color="ACTIVE", export_all_vertex_colors=False,
        export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": RECIPE, "triangles": triangles, "planes": p["planes"], "atlas": 2 * cell,
            "frame": [round(width, 4), round(height, 4)]}


# ---------------------------------------------------------------- octahedral mode (#1060)

def validate_octahedral(p, inputs):
    if type(p) is not dict or p.get("schemaVersion") != 1 or set(p) - {"schemaVersion"} != OCTAHEDRAL_ARGUMENTS:
        raise ValueError(f"octahedral lod impostor takes schemaVersion 1 and exactly {sorted(OCTAHEDRAL_ARGUMENTS)}")
    if p["layout"] not in LAYOUTS:
        raise ValueError(f"octahedral lod impostor layout must be one of {', '.join(LAYOUTS)}")
    if p["frames"] not in (4, 8, 16, 32):
        raise ValueError("octahedral lod impostor frames must be 4, 8, 16 or 32 per side")
    if p["cell"] not in (16, 32, 64, 128, 256) or p["frames"] * p["cell"] > 4096:
        raise ValueError("octahedral lod impostor cell must be a power of two from 16 to 256 px, the atlas at most 4096 px")
    if type(p["samples"]) is not int or not 1 <= p["samples"] <= 256 or type(p["dilate"]) is not int or not 0 <= p["dilate"] <= 64:
        raise ValueError("octahedral lod impostor samples must be 1..256 and dilate 0..64")
    if not (type(p["translucency"]) in (int, float) and 0 <= p["translucency"] <= 1) or type(p["material"]) is not str or not p["material"]:
        raise ValueError("octahedral lod impostor translucency must be in 0..1 and material a name")
    if set(inputs) != {"source"}:
        raise ValueError("lod impostor takes exactly the declared input source")


def frame_direction(layout, frames, col, row):
    """The unit vector from the centre towards the viewer of frame (col, row), in glTF axes (+Y up)."""
    u = 2 * (col + 0.5) / frames - 1
    v = 2 * (row + 0.5) / frames - 1
    if layout == "hemi-octahedral":
        x, z = (u + v) / 2, (u - v) / 2
        y = 1 - abs(x) - abs(z)
    else:
        x, z, y = u, v, 1 - abs(u) - abs(v)
        if y < 0:
            x, z = (1 - abs(v)) * math.copysign(1, u), (1 - abs(u)) * math.copysign(1, v)
    return Vector((x, y, z)).normalized()


def frame_basis(view):
    """A frame's right and up (glTF axes): right = normalize(cross(+Y, view)), up = cross(view, right)."""
    right = Vector((0, 1, 0)).cross(view)
    right = Vector((1, 0, 0)) if right.length < 1e-9 else right.normalized()
    return right, view.cross(right)


def to_blender(v):
    """glTF axes to Blender's, as the importer converts them: (x, y, z) -> (x, -z, y)."""
    return Vector((v[0], -v[2], v[1]))


def to_gltf(v):
    return Vector((v[0], v[2], -v[1]))


def impostor_materials(translucency):
    """Rewire every material to emit one map at a time, cut out by its own alpha (as ``albedo_materials``). Returns,
    per material, its node tree, emission node, the sockets of the three maps (albedo; the normal in the node's frame
    in glTF axes, encoded; data: depth from world Z, where the frames lie, and the translucency) and the depth node,
    whose scale and offset the caller sets."""
    sources = []
    for material in bpy.data.materials:
        if not material.use_nodes:
            continue
        tree = material.node_tree
        bsdf = next((n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        out = next((n for n in tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
        if bsdf is None or out is None:
            continue
        alpha = bsdf.inputs["Alpha"]
        cutout = alpha.is_linked or alpha.default_value < 1.0
        base = bsdf.inputs["Base Color"]
        if base.is_linked:
            albedo = base.links[0].from_socket
        else:
            constant = tree.nodes.new("ShaderNodeRGB")
            constant.outputs["Color"].default_value = base.default_value
            albedo = constant.outputs["Color"]
        # Normal: the shading normal (Cycles turns it towards the viewer) into the node's frame, glTF axes, encoded.
        geometry = tree.nodes.new("ShaderNodeNewGeometry")
        local = tree.nodes.new("ShaderNodeVectorTransform")
        local.vector_type, local.convert_from, local.convert_to = "NORMAL", "WORLD", "OBJECT"
        tree.links.new(geometry.outputs["Normal"], local.inputs["Vector"])
        split = tree.nodes.new("ShaderNodeSeparateXYZ")
        tree.links.new(local.outputs["Vector"], split.inputs["Vector"])
        negate = tree.nodes.new("ShaderNodeMath")
        negate.operation = "MULTIPLY"
        negate.inputs[1].default_value = -1.0
        tree.links.new(split.outputs["Y"], negate.inputs[0])
        gltf = tree.nodes.new("ShaderNodeCombineXYZ")
        tree.links.new(split.outputs["X"], gltf.inputs["X"])
        tree.links.new(split.outputs["Z"], gltf.inputs["Y"])
        tree.links.new(negate.outputs["Value"], gltf.inputs["Z"])
        encode = tree.nodes.new("ShaderNodeVectorMath")
        encode.operation = "MULTIPLY_ADD"
        encode.inputs[1].default_value = (0.5, 0.5, 0.5)
        encode.inputs[2].default_value = (0.5, 0.5, 0.5)
        tree.links.new(gltf.outputs["Vector"], encode.inputs[0])
        position = tree.nodes.new("ShaderNodeSeparateXYZ")
        tree.links.new(geometry.outputs["Position"], position.inputs["Vector"])
        depth = tree.nodes.new("ShaderNodeMath")
        depth.operation = "MULTIPLY_ADD"
        tree.links.new(position.outputs["Z"], depth.inputs[0])
        data = tree.nodes.new("ShaderNodeCombineXYZ")
        tree.links.new(depth.outputs["Value"], data.inputs["X"])
        data.inputs["Y"].default_value = translucency if cutout else 0.0
        emission = tree.nodes.new("ShaderNodeEmission")
        emission.inputs["Strength"].default_value = 1.0
        transparent = tree.nodes.new("ShaderNodeBsdfTransparent")
        mix = tree.nodes.new("ShaderNodeMixShader")
        fac = alpha.links[0].from_socket if alpha.is_linked else None
        if material.use_backface_culling:
            # Cycles ignores backface culling; a single-sided glTF material shows nothing from behind.
            front = tree.nodes.new("ShaderNodeMath")
            front.operation = "MULTIPLY"
            back = tree.nodes.new("ShaderNodeMath")
            back.operation = "SUBTRACT"
            back.inputs[0].default_value = 1.0
            tree.links.new(geometry.outputs["Backfacing"], back.inputs[1])
            if fac is not None:
                tree.links.new(fac, front.inputs[0])
            else:
                front.inputs[0].default_value = alpha.default_value
            tree.links.new(back.outputs["Value"], front.inputs[1])
            fac = front.outputs["Value"]
        if fac is not None:
            tree.links.new(fac, mix.inputs["Fac"])
        else:
            mix.inputs["Fac"].default_value = alpha.default_value
        tree.links.new(transparent.outputs["BSDF"], mix.inputs[1])
        tree.links.new(emission.outputs["Emission"], mix.inputs[2])
        tree.links.new(mix.outputs["Shader"], out.inputs["Surface"])
        sources.append((tree, emission, {"albedo": albedo, "normal": encode.outputs["Vector"], "data": data.outputs["Vector"]}, depth))
    return sources


def unpremultiply(rgba):
    """Cycles writes EXR with associated alpha; the maps keep straight colour."""
    out = rgba.copy()
    alpha = rgba[..., 3:4]
    out[..., :3] = numpy.where(alpha > 1e-6, rgba[..., :3] / numpy.maximum(alpha, 1e-6), 0.0)
    return out


def srgb(linear):
    linear = numpy.clip(linear, 0.0, 1.0)
    return numpy.where(linear <= 0.0031308, linear * 12.92, 1.055 * numpy.power(linear, 1 / 2.4) - 0.055)


def spread(values, known, steps):
    """Every channel of ``values`` spread ``steps`` px from the ``known`` texels into the others (as ``dilate``)."""
    values, known = values.copy(), known.copy()
    for _ in range(steps):
        total = numpy.zeros_like(values)
        count = numpy.zeros(known.shape, dtype=numpy.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            shifted = numpy.roll(numpy.roll(known, dy, 0), dx, 1)
            if dy == 1: shifted[0, :] = False  # noqa: E701
            if dy == -1: shifted[-1, :] = False  # noqa: E701
            if dx == 1: shifted[:, 0] = False  # noqa: E701
            if dx == -1: shifted[:, -1] = False  # noqa: E701
            total += numpy.roll(numpy.roll(values, dy, 0), dx, 1) * shifted[..., None]
            count += shifted
        grow = (~known) & (count > 0)
        if not grow.any():
            break
        values[grow] = total[grow] / count[grow][:, None]
        known = known | grow
    return values


def per_frame(values, known, frames, cell, steps):
    """``spread`` within each frame on its own, so no colour crosses a frame's edge; texels still empty after
    ``steps`` take the mean of the frame's covered ones, so a frame's coarsest mips keep its colour."""
    out = values.copy()
    for row in range(frames):
        for col in range(frames):
            block = (slice(row * cell, (row + 1) * cell), slice(col * cell, (col + 1) * cell))
            spread_block = spread(values[block], known[block], steps)
            if known[block].any():
                reached = spread(known[block][..., None].astype(numpy.float32), known[block], steps)[..., 0] > 0
                spread_block[~reached] = values[block][known[block]].mean(axis=0)
            out[block] = spread_block
    return out


def atlas_image(name, pixels, colour):
    image = bpy.data.images.new(name, pixels.shape[1], pixels.shape[0], alpha=True)
    image.colorspace_settings.name = colour
    image.pixels.foreach_set(numpy.clip(pixels, 0.0, 1.0).astype(numpy.float32).ravel())
    image.file_format = "PNG"
    image.pack()
    return image


def image_material(name, albedo, normal, data):
    """The impostor's material: the three maps as base colour (cut out at 0.5), normal and metallic-roughness."""
    material = cutout_material(name, albedo)
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    normal_texture = tree.nodes.new("ShaderNodeTexImage")
    normal_texture.image = normal
    normal_map = tree.nodes.new("ShaderNodeNormalMap")  # exported as normalTexture; the build marks it object space
    tree.links.new(normal_texture.outputs["Color"], normal_map.inputs["Color"])
    tree.links.new(normal_map.outputs["Normal"], bsdf.inputs["Normal"])
    data_texture = tree.nodes.new("ShaderNodeTexImage")
    data_texture.image = data
    split = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(data_texture.outputs["Color"], split.inputs["Color"])
    roughness = tree.nodes.new("ShaderNodeMath")
    roughness.operation = "MULTIPLY"
    roughness.inputs[1].default_value = 0.9
    tree.links.new(split.outputs["Green"], roughness.inputs[0])
    tree.links.new(roughness.outputs["Value"], bsdf.inputs["Roughness"])
    tree.links.new(split.outputs["Blue"], bsdf.inputs["Metallic"])
    return material


def octahedral_views(layout, frames):
    """Every frame's (col, row, view, right, up), row by row from the top."""
    views = []
    for row in range(frames):
        for col in range(frames):
            view = frame_direction(layout, frames, col, row)
            views.append((col, row, view, *frame_basis(view)))
    return views


def render_maps(obj, center, half, views, cell, size, translucency, p):
    """Render ``obj`` from every view into one ``size`` px image per map (albedo, normal, data): one instance per view,
    turned so the view looks down -Z, its centre on the view's grid cell at Z = 0 (or at the image's centre for a
    single view), under an orthographic camera. Returns the straight-alpha float RGBA maps, rows from the bottom."""
    sources = impostor_materials(translucency)
    setup_render(p)
    scene = bpy.context.scene
    scene.render.resolution_x = scene.render.resolution_y = size
    scene.render.pixel_aspect_x = scene.render.pixel_aspect_y = 1.0
    scene.render.image_settings.file_format = "OPEN_EXR"
    scene.render.image_settings.color_depth = "32"
    scene.render.image_settings.color_mode = "RGBA"
    for _tree, _emission, _sockets, depth in sources:
        depth.inputs[1].default_value = 1 / (2 * half)
        depth.inputs[2].default_value = 0.5
    per_side = size // cell
    hidden = obj.hide_render
    obj.hide_render = True
    instances = []
    for col, row, view, right, up in views:
        rotation = Matrix([to_blender(right), to_blender(up), to_blender(view)])
        place = Vector(((col + 0.5) * 2 * half - per_side * half, per_side * half - (row + 0.5) * 2 * half, 0))
        instance = bpy.data.objects.new(f"impostor-view-{row}-{col}", obj.data)
        instance.matrix_world = Matrix.Translation(place) @ rotation.to_4x4() @ Matrix.Translation(-to_blender(center))
        scene.collection.objects.link(instance)
        instances.append(instance)
    camera_data = bpy.data.cameras.new("impostor")
    camera_data.type = "ORTHO"
    camera_data.ortho_scale = per_side * 2 * half
    camera_data.clip_start = 0.001
    camera_data.clip_end = 2 * half + 2
    camera = bpy.data.objects.new("impostor", camera_data)
    camera.location = (0, 0, half + 1)
    scene.collection.objects.link(camera)
    scene.camera = camera
    work = tempfile.mkdtemp(prefix="impostor-")
    maps = {}
    for name in ("albedo", "normal", "data"):
        for tree, emission, sockets, _depth in sources:
            tree.links.new(sockets[name], emission.inputs["Color"])
        scene.render.filepath = os.path.join(work, f"{name}.exr")
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(scene.render.filepath)
        pixels = numpy.empty(size * size * 4, dtype=numpy.float32)
        image.pixels.foreach_get(pixels)
        bpy.data.images.remove(image)
        maps[name] = unpremultiply(pixels.reshape(size, size, 4))
    for instance in instances:
        bpy.data.objects.remove(instance)
    bpy.data.objects.remove(camera)
    obj.hide_render = hidden
    return maps


def bounding_sphere(obj):
    """The mesh's box centre and farthest vertex from it, in the node's own frame and glTF axes."""
    points = [to_gltf(v.co) for v in obj.data.vertices]
    lo = Vector([min(c[k] for c in points) for k in range(3)])
    hi = Vector([max(c[k] for c in points) for k in range(3)])
    center = (lo + hi) / 2
    return center, max((c - center).length for c in points)


def generate_octahedral(output_path, arguments, inputs):
    validate_octahedral(arguments, inputs)
    p = arguments
    frames, cell, layout = p["frames"], p["cell"], p["layout"]
    size = frames * cell
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    bpy.ops.import_scene.gltf(filepath=inputs["source"])
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if len(meshes) != 1:
        raise ValueError(f"an impostor is made from one mesh node, found {len(meshes)}")
    obj = meshes[0]
    center, radius = bounding_sphere(obj)
    if radius <= 0:
        raise ValueError("an impostor needs a mesh with extent")
    half = radius * FRAME_MARGIN
    views = octahedral_views(layout, frames)
    maps = render_maps(obj, center, half, views, cell, size, p["translucency"], p)

    alpha = maps["albedo"][..., 3]
    known = alpha > 0
    steps = p["dilate"]
    albedo = per_frame(numpy.concatenate([srgb(maps["albedo"][..., :3]), alpha[..., None]], axis=2), known, frames, cell, steps)
    # A texel's samples may see opposite faces (a card's two sides, an edge): their mean normal is shorter than 1, so it
    # is renormalised; one that cancels out takes its frame's view. Rows of the render run from the bottom.
    vectors = maps["normal"][..., :3] * 2 - 1
    length = numpy.linalg.norm(vectors, axis=2, keepdims=True)
    facing = numpy.array([[list(frame_direction(layout, frames, col, frames - 1 - row)) for col in range(frames)] for row in range(frames)])
    facing = numpy.repeat(numpy.repeat(facing, cell, axis=0), cell, axis=1)
    vectors = numpy.where(length > 0.05, vectors / numpy.maximum(length, 1e-6), facing)
    normal = per_frame(numpy.concatenate([vectors * 0.5 + 0.5, maps["data"][..., 0:1]], axis=2), known, frames, cell, steps)
    # The translucency changes slowly: half the atlas's resolution, each frame's 2 x 2 texels averaged.
    translucency = per_frame(maps["data"][..., 1:2], known, frames, cell, steps)[..., 0]
    translucency = translucency.reshape(size // 2, 2, size // 2, 2).mean(axis=(1, 3))
    data = numpy.stack([translucency, numpy.ones_like(translucency), numpy.zeros_like(translucency), numpy.ones_like(translucency)], axis=2)
    albedo[..., 3] = alpha
    material = image_material(p["material"], atlas_image(p["material"], albedo, "sRGB"),
                              atlas_image(f"{p['material']}_normal", normal, "Non-Color"),
                              atlas_image(f"{p['material']}_data", data, "Non-Color"))

    # The fallback: four single-sided quads through the centre, each perpendicular to and showing the frame nearest
    # one of +X, -X, +Z and -Z. UV v runs down the atlas, as glTF's does; Blender's runs up.
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    colour_layer = bm.loops.layers.color.new("Color")
    for axis in (Vector((1, 0, 0)), Vector((-1, 0, 0)), Vector((0, 0, 1)), Vector((0, 0, -1))):
        col, row, view, right, up = max(views, key=lambda item: item[2].dot(axis))
        corners = [(to_blender(center + right * (su * half) + up * (sv * half)),
                    ((col + (su + 1) / 2) / frames, 1 - (row + (1 - sv) / 2) / frames))
                   for su, sv in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        face = bm.faces.new([bm.verts.new(position) for position, _uv in corners])
        for loop, (_position, uv) in zip(face.loops, corners):
            loop[uv_layer].uv = uv
            loop[colour_layer] = (1.0, 1.0, 1.0, 1.0)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    mesh = bpy.data.meshes.new(obj.data.name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(material)
    mesh.color_attributes.active_color = mesh.color_attributes["Color"]
    mesh.color_attributes.render_color_index = mesh.color_attributes.active_color_index
    old = obj.data
    obj.data = mesh
    bpy.data.meshes.remove(old)

    triangles = len(mesh.polygons)
    bpy.ops.object.select_all(action="DESELECT")
    node = obj
    while node:
        node.select_set(True)
        node = node.parent
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=False,
        export_vertex_color="ACTIVE", export_all_vertex_colors=False,
        export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False)
    return {
        "recipe": OCTAHEDRAL_RECIPE, "triangles": triangles, "coverage": round(float((alpha >= 0.5).mean()), 4),
        "impostor": {
            "layout": layout, "frames": frames, "frameSize": cell, "atlasSize": size,
            "center": [round(c, 5) for c in center], "radius": round(half, 5),
        },
    }
