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
"""
import math
import os
import tempfile

import bmesh
import bpy
import numpy
from mathutils import Vector

RECIPE = "lod-impostor-v1"
ARGUMENTS = {"planes", "cell", "samples", "dilate", "crown", "material"}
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
