"""Full detail baked onto a coarser level of detail (asset-tooling#1024): object-space normals, base colour and ORM on unique UVs.

A level made by a collapse or a hull keeps its outline and loses the shading detail its triangles carried. This module
gives such a level that detail back as maps, from the most detailed source there is, so it draws with one material.
As a recipe (``generate``) it bakes the declared input ``high`` (a GLB: LOD0, or any detailed source) onto ``low``. A
recipe that keeps a denser source of its own (a sculpt and its procedural bake material, as ``monuments.py`` and
``cliff_outcrop.py`` do) loads this file as a declared input and calls ``bake_level`` with that source instead, in its
own Blender session (the shared high-to-low step of asset-tooling#1029):

1. It joins the level's meshes into one and welds it, so its shading is smooth and the bake's rays leave it along one
   continuous surface; the source's images are scaled down to twice the bake's size first (``prefilter``).
2. It drops the level's UVs and colours and unwraps it anew, uniquely (smart project, islands evened to one texel
   density and packed with ``margin`` texels between them at ``size``).
3. Cycles bakes, selected to active from the source onto the level, on the CPU with a fixed seed and ``samples``:

   * ``normal``: the source's shading normal (its normal maps and bumps included) in **object space**, swizzled from Blender's
     Z-up frame into the glTF's Y-up frame the exporter writes: RGB = the mesh's local normal x 0.5 + 0.5, linear.
     render-engine reads it as ``NormalMapSpace::Object``, three-lighting as ``normalMapSpace: 'object'``;
   * ``colour``: the source's base colour (whatever feeds it, vertex colours included), sRGB, through an emission so that
     no light, metal or transmission weighs it;
   * ``orm``: the source's occlusion (its glTF occlusion map, or 1), roughness and metallic in R, G and B, linear.

   Rays start ``cage`` metres out along the level's normal and reach ``reach`` metres in. Both come from where the
   source lies along the level's normals (the 95th percentiles out and in, over points spread across the level by area), so a
   hull that lies inside the source in one place and outside in another still meets it. A texel whose ray misses, or
   meets the source from behind (a ``facing`` bake), takes the level's own normal and its neighbours' colour; every texel outside the islands then takes its nearest island's, so mip levels don't bleed black.
4. It exports the level with the new UVs, smooth normals, no tangents and no COLOR_0, and one material whose
   ``baseColorTexture``, ``normalTexture`` and ``metallicRoughnessTexture`` hold the three maps (the ORM map also
   serves as ``occlusionTexture``). The exporter knows no object-space normal map: the build marks the material
   (``extras.normalMapSpace: "object"``, src/lod-bake.ts).

``bake_level``'s ``channel`` says where the maps go (the high-to-low module, ``high_to_low.py``, asset-tooling#1038):

* ``unique`` (the default, as above): the level's UVs and colours are dropped and the maps take a fresh unique unwrap;
* ``keep``: the level's own first UV set is already unique (a recipe's own bake UVs): the maps go there, and its UVs,
  colours and materials stay;
* ``uv1``: the level keeps its first UV set (tiling colour, ``TEXCOORD_0``), its colours and its materials; a unique
  unwrap goes on a second set, ``UV1`` (``TEXCOORD_1``, render-engine's ``UvChannel::Uv1``), and the maps on it.
* ``keep-uv1``: as ``uv1``, but the level already carries unique UVs of its own on its second set (a recipe's own
  charts, carried through the collapse: a grown tree's wood, asset-tooling#1039): the maps go there, unwrapped no
  further.

With ``keep``, ``uv1`` and ``keep-uv1`` each of the level's materials keeps its own colour and takes the baked maps in their slots,
read through the bake's UV set. ``maps`` picks what is baked: ``normal`` always, then any of ``colour``, ``orm`` and
``occlusion`` (the ORM map's R alone, the source's occlusion times, with ``occlusion``, its ambient occlusion).

Arguments: ``{schemaVersion: 1, size, samples, margin, occlusion}`` (``size`` a power of two in 16..2048, ``samples`` in
1..64, ``margin`` texels in 1..16, ``occlusion`` whether the ORM map's R takes the source's ambient occlusion). Inputs: exactly ``high`` and ``low``. Blender coordinates are Z up; the GLB is exported +Y up.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

RECIPE = "lod-bake-v1"
MAPS = ("normal", "colour", "orm")
KINDS = ("normal", "colour", "orm", "occlusion")  # what a bake may write (``maps``)
CHANNELS = ("unique", "keep", "uv1", "keep-uv1")
UV1 = "UV1"  # the second UV set; the glTF exporter writes it as TEXCOORD_1
ANGLE_LIMIT = math.radians(66)  # smart project's island angle
UV_SLACK = 1e-4  # how far past the maps' edge rounding may put an island
CAGE_FLOOR = 0.004  # metres: the least a ray starts out and reaches in, for a level lying on its source
CAGE_PERCENTILE = 95
CAGE_SLACK = 1.25
PROBE_SHARE = 0.1  # how far along a normal the source is looked for, as a share of the level's bounding-box diagonal
CAGE_SAMPLES = 4096  # points over the level, by area, where the source is looked for along the normal
PROBE_SKIP = 0.001  # metres: a probe starts this far off the level, past any surface of the source it lies on
FILL_ROUNDS = 4096  # more than any gap needs; the fill stops as soon as every texel has a value
PREFILTER = 2  # the source's images are scaled down to this many times the bake's size first
OCCLUSION_SHARE, OCCLUSION_RANGE = 0.05, (0.05, 0.5)  # the occlusion bake's reach: a twentieth of the level's size, in metres
OCCLUSION_SAMPLES = 16  # times the bake's samples, for an occlusion without grain
RAY_VISIBILITY = ("visible_camera", "visible_diffuse", "visible_glossy", "visible_transmission", "visible_volume_scatter", "visible_shadow")


def validate(arguments, inputs):
    if type(arguments) is not dict or set(arguments) != {"schemaVersion", "size", "samples", "margin", "occlusion"} or arguments["schemaVersion"] != 1:
        raise ValueError("lod_bake takes exactly {schemaVersion: 1, size, samples, margin, occlusion}")
    validate_settings(arguments["size"], arguments["samples"], arguments["margin"])
    if set(inputs) != {"high", "low"}:
        raise ValueError("lod_bake takes exactly the declared inputs high and low")


def validate_settings(size, samples, margin):
    if type(size) is not int or size < 16 or size > 2048 or size & (size - 1):
        raise ValueError("lod_bake size must be a power of two in 16..2048")
    if type(samples) is not int or not 1 <= samples <= 64:
        raise ValueError("lod_bake samples must be an integer in 1..64")
    if type(margin) is not int or not 1 <= margin <= 16:
        raise ValueError("lod_bake margin must be an integer in 1..16 texels")


def imported(path):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return sorted((o for o in bpy.context.scene.objects if o not in before), key=lambda o: o.name)


def triangle_count(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def joined(meshes, keep=False):
    """The level's meshes as one welded, smooth object without custom normals and, unless ``keep``, without UVs or colours."""
    target = meshes[0]
    if len(meshes) > 1:
        with bpy.context.temp_override(active_object=target, selected_editable_objects=meshes, object=target):
            bpy.ops.object.join()
    mesh = target.data
    if mesh.shape_keys:
        target.shape_key_clear()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(mesh)
    bm.free()
    for layer in [] if keep else list(mesh.uv_layers):
        mesh.uv_layers.remove(layer)
    for layer in [] if keep else list(mesh.color_attributes):
        mesh.color_attributes.remove(layer)
    if mesh.has_custom_normals:
        with bpy.context.temp_override(object=target, active_object=target):
            bpy.ops.mesh.customdata_custom_splitnormals_clear()
    mesh.shade_smooth()
    target.modifiers.clear()
    return target


def prefilter(highs, size):
    """Scale the source's images down to PREFILTER times the bake's size: Cycles samples a texture without mip levels, so a
    small bake of a large map would alias (and every bake would copy the large map). Returns how many it scaled."""
    images = {node.image for obj in highs for slot in obj.material_slots if slot.material and slot.material.node_tree
              for node in slot.material.node_tree.nodes if node.type == "TEX_IMAGE" and node.image}
    scaled = 0
    for image in sorted(images, key=lambda each: each.name):
        width, height = image.size
        factor = PREFILTER * size / max(width, height, 1)
        if factor < 1:
            image.scale(max(1, round(width * factor)), max(1, round(height * factor)))
            scaled += 1
    return scaled


def unwrap(obj, size, margin, layer="UVMap"):
    """Unique UVs on a new UV set ``layer``: smart-projected islands, evened to one texel density and packed with
    ``margin`` texels between them. The new set is left active, so the bake writes through it.
    Islands that do not fit with that margin are refused: Blender's packer runs them over the edge and says nothing."""
    obj.data.uv_layers.active = obj.data.uv_layers.new(name=layer)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=ANGLE_LIMIT, margin_method="FRACTION", island_margin=margin / size, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    # Bounding boxes: Blender's concave and convex packers run for minutes on some cards of a few dozen triangles.
    bpy.ops.uv.pack_islands(margin_method="FRACTION", margin=margin / size, rotate=True, rotate_method="AXIS_ALIGNED", shape_method="AABB")
    bpy.ops.object.mode_set(mode="OBJECT")
    uv = np.empty(len(obj.data.loops) * 2, dtype=np.float32)
    obj.data.uv_layers[layer].data.foreach_get("uv", uv)
    low, high = float(uv.min()), float(uv.max())
    if low < -UV_SLACK or high > 1 + UV_SLACK:
        raise ValueError(f"the islands of {obj.name} do not fit on a map of {size} pixels with a margin of {margin} between them: their UVs run from {low:.3f} to {high:.3f}; take a larger Texture Size or a smaller Margin")


def reach(low, highs):
    """How far out a ray starts (``cage``) and how far in it may travel (``reach``): from points spread over the level
    by area, the source's nearest surface along the level's normal, out or in, within ``PROBE_SHARE`` of the
    level's size; the percentiles of those out and in, with slack."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    bm = bmesh.new()
    for obj in highs:
        part = bmesh.new()
        part.from_object(obj, depsgraph)
        part.transform(obj.matrix_world)
        mesh = bpy.data.meshes.new("lod_bake_high")
        part.to_mesh(mesh)
        part.free()
        bm.from_mesh(mesh)
        bpy.data.meshes.remove(mesh)
    tree = BVHTree.FromBMesh(bm)
    bm.free()
    world = low.matrix_world
    normal_matrix = world.to_3x3().inverted_safe().transposed()
    mesh = low.data
    mesh.calc_loop_triangles()
    # Points spread over the level by area (CAGE_SAMPLES in all, at least one per triangle, on a fixed R2 pattern), so a
    # narrow feature of the source that stands proud (a timber, a brace) is counted by the area it covers.
    total = sum(triangle.area for triangle in mesh.loop_triangles) or 1.0
    samples = []
    for triangle in mesh.loop_triangles:
        corners = [mesh.vertices[i] for i in triangle.vertices]
        for k in range(max(1, round(CAGE_SAMPLES * triangle.area / total))):
            u, v = (0.5 + 0.7548776662 * (k + 1)) % 1.0, (0.5 + 0.5698402910 * (k + 1)) % 1.0
            if u + v > 1:
                u, v = 1 - u, 1 - v
            weights = (1 - u - v, u, v)
            samples.append((sum((c.co * w for c, w in zip(corners, weights)), Vector()), sum((c.normal * w for c, w in zip(corners, weights)), Vector())))
    box = [world @ Vector(c) for c in low.bound_box]
    probe = PROBE_SHARE * max((a - b).length for a in box for b in box)
    outward, inward = [], []
    for co, normal in samples:
        position, direction = world @ co, normal_matrix @ normal
        if direction.length < 1e-6:
            continue
        direction.normalize()
        # From just off the level, so a surface of the source that coincides with it is passed over: what counts is what
        # stands proud of the level, or lies under it.
        out = tree.ray_cast(position + direction * PROBE_SKIP, direction, probe)[3]
        back = tree.ray_cast(position - direction * PROBE_SKIP, -direction, probe)[3]
        if out is not None and (back is None or out <= back):
            outward.append(out)
        elif back is not None:
            inward.append(back)
    percentile = lambda values: float(np.percentile(values, CAGE_PERCENTILE)) if values else 0.0
    cage = max(CAGE_FLOOR, percentile(outward) * CAGE_SLACK)
    return cage, cage + max(CAGE_FLOOR, percentile(inward) * CAGE_SLACK)


def socket_source(tree, socket):
    """What feeds ``socket``: its linked output, or its constant."""
    return socket.links[0].from_socket if socket.is_linked else None


def occlusion_input(material):
    """The glTF importer's occlusion socket (a ``glTF Material Output`` group input named Occlusion), if any."""
    for node in material.node_tree.nodes:
        if node.type == "GROUP" and node.node_tree and "Occlusion" in node.inputs:
            return node.inputs["Occlusion"]
    return None


def emitting(material, kind):
    """Rewire ``material`` to emit what the bake reads: its base colour, occlusion, roughness and metallic as RGB, or
    (``facing``) 1 where a ray meets the surface from behind."""
    tree = material.node_tree
    bsdf = next((n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    output = next((n for n in tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None) or tree.nodes.new("ShaderNodeOutputMaterial")
    emission = tree.nodes.new("ShaderNodeEmission")
    emission.inputs["Strength"].default_value = 1.0
    if kind == "facing":
        tree.links.new(tree.nodes.new("ShaderNodeNewGeometry").outputs["Backfacing"], emission.inputs["Color"])
    elif kind == "colour":
        socket = bsdf.inputs["Base Color"] if bsdf else None
        source = socket_source(tree, socket) if socket else None
        if source:
            tree.links.new(source, emission.inputs["Color"])
        else:
            emission.inputs["Color"].default_value = tuple(socket.default_value) if socket else (0.8, 0.8, 0.8, 1.0)
    else:
        combine = tree.nodes.new("ShaderNodeCombineColor")
        occlusion = occlusion_input(material)
        for channel, socket, fallback in ((0, occlusion, 1.0), (1, bsdf.inputs["Roughness"] if bsdf else None, 0.5), (2, bsdf.inputs["Metallic"] if bsdf else None, 0.0)):
            source = socket_source(tree, socket) if socket else None
            if source:
                tree.links.new(source, combine.inputs[channel])
            else:
                combine.inputs[channel].default_value = float(socket.default_value) if socket is not None and not socket.is_linked else fallback
        tree.links.new(combine.outputs["Color"], emission.inputs["Color"])
    tree.links.new(emission.outputs["Emission"], output.inputs["Surface"])
    if output.inputs.get("Displacement") and output.inputs["Displacement"].is_linked:
        tree.links.remove(output.inputs["Displacement"].links[0])


def blank(name, size, data):
    image = bpy.data.images.new(name, size, size, alpha=True, float_buffer=False)
    image.colorspace_settings.is_data = data
    image.pixels.foreach_set(np.zeros(size * size * 4, dtype=np.float32))
    return image


def pixels(image):
    size = image.size[0]
    values = np.empty(size * size * 4, dtype=np.float32)
    image.pixels.foreach_get(values)
    return values.reshape(size, size, 4)


def bake(kind, image, low, highs, cage, ray, samples, selected):
    """One Cycles bake into ``image`` through ``low``'s active UV set: every slot of ``low`` holds the bake material."""
    target = low.data.materials[0].node_tree.nodes["lod_bake_target"]
    target.image = image
    low.data.materials[0].node_tree.nodes.active = target
    bpy.ops.object.select_all(action="DESELECT")
    for obj in (highs if selected else []):
        obj.select_set(True)
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    bpy.context.scene.cycles.samples = samples
    bpy.ops.object.bake(
        type=kind, use_selected_to_active=selected, cage_extrusion=cage, max_ray_distance=ray, margin=0, use_clear=False,
        normal_space="OBJECT", normal_r="POS_X", normal_g="POS_Z", normal_b="NEG_Y", target="IMAGE_TEXTURES", use_cage=False,
        uv_layer=low.data.uv_layers.active.name)


def fill(values, known):
    """Give every unknown texel the mean of its known neighbours, ring by ring, until none is unknown. The image wraps at
    its borders. ``values`` changes in place. The order of ``steps`` is the order of the float32 sum, so it decides the
    last bit of a map."""
    steps = ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1))
    known = known.copy()
    height, width = known.shape
    # Only the unknown texels beside the known area are worked on: first from the whole image, then from the last ring.
    ring = np.nonzero(~known & np.logical_or.reduce([np.roll(known, step, (0, 1)) for step in steps]))
    for _ in range(FILL_ROUNDS):
        if not ring[0].size:
            break
        total = np.zeros((ring[0].size, values.shape[2]), dtype=values.dtype)
        count = np.zeros(ring[0].size, dtype=np.float32)
        around = [((ring[0] - dy) % height, (ring[1] - dx) % width) for dy, dx in steps]
        for near in around:
            total += values[near] * known[near][:, None]
            count += known[near]
        values[ring] = total / count[:, None]
        known[ring] = True
        ring = np.divmod(np.unique(np.concatenate([(y * width + x)[~known[y, x]] for y, x in around])), width)
    return values


def occlusion_socket(material):
    """The material's glTF occlusion socket: the importer's ``glTF Material Output`` group input, made if missing."""
    socket = occlusion_input(material)
    if socket is not None:
        return socket
    group = bpy.data.node_groups.get("glTF Material Output")
    if group is None:
        group = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        group.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    node = material.node_tree.nodes.new("ShaderNodeGroup")
    node.node_tree = group
    return node.inputs["Occlusion"]


def wire(material, images, layer):
    """Put the baked ``images`` in ``material``'s slots, each read through the UV set ``layer``: the normal map, and the
    colour, ORM (roughness, metallic and occlusion) or occlusion map where baked. Its other inputs stay."""
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    uv = tree.nodes.new("ShaderNodeUVMap")
    uv.uv_map = layer

    def texture(kind):
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = images[kind]
        tree.links.new(uv.outputs["UV"], node.inputs["Vector"])
        return node

    def into(source, socket):
        for link in list(socket.links):
            tree.links.remove(link)
        tree.links.new(source, socket)

    normal_map = tree.nodes.new("ShaderNodeNormalMap")  # exported as normalTexture; the build marks it object space
    normal_map.uv_map = layer
    tree.links.new(texture("normal").outputs["Color"], normal_map.inputs["Color"])
    into(normal_map.outputs["Normal"], bsdf.inputs["Normal"])
    if "colour" in images:
        into(texture("colour").outputs["Color"], bsdf.inputs["Base Color"])
    for kind in ("orm", "occlusion"):
        if kind not in images:
            continue
        separate = tree.nodes.new("ShaderNodeSeparateColor")
        tree.links.new(texture(kind).outputs["Color"], separate.inputs["Color"])
        into(separate.outputs["Red"], occlusion_socket(material))
        if kind == "orm":
            into(separate.outputs["Green"], bsdf.inputs["Roughness"])
            into(separate.outputs["Blue"], bsdf.inputs["Metallic"])


def bake_level(lows, highs, size, samples, margin, occlusion=False, channel="unique", maps=MAPS):
    """Bake ``highs`` onto the level made of the mesh objects ``lows``, in this Blender session (steps 1 to 3 above).

    ``highs`` is any detailed source with its Blender materials: LOD0 imported from its GLB, or a recipe's own sculpt
    with its procedural bake material, so a recipe that has one bakes its levels from it rather than from LOD0. Both
    must stand in the same frame. Returns the level (one object: with ``unique`` one material holding the maps, else its
    own materials with the maps in their slots), the maps by kind (``maps``: Blender images a caller may still grade)
    and the observations. ``highs`` and their materials stay as they were. With ``occlusion``, the ORM map's R also
    takes the source's ambient occlusion (an ``AO`` bake): for a source whose colour carries no cavities of its own.
    ``channel`` (``unique``, ``keep`` or ``uv1``) says which UV set the maps go on; see the module's docstring."""
    validate_settings(size, samples, margin)
    if type(occlusion) is not bool:
        raise ValueError("lod_bake occlusion must be true or false")
    if channel not in CHANNELS:
        raise ValueError(f"lod_bake channel must be one of {', '.join(CHANNELS)}")
    maps = tuple(kind for kind in KINDS if kind in maps)
    if "normal" not in maps or (channel == "unique" and maps != MAPS):
        raise ValueError(f"lod_bake maps must include normal, and be exactly {', '.join(MAPS)} on a unique unwrap")
    if not highs or not lows:
        raise ValueError("lod_bake needs a mesh in both the source and the level")
    prefiltered = prefilter(highs, size)
    low = joined(lows, keep=channel != "unique")
    trianglesBefore = triangle_count(low)
    if channel == "unique":
        unwrap(low, size, margin)
    else:
        if not low.data.uv_layers:
            raise ValueError(f"lod_bake channel {channel} needs a level with its own UVs")
        if channel == "uv1":
            for layer in [layer for layer in low.data.uv_layers if layer.name == UV1]:
                low.data.uv_layers.remove(layer)
            unwrap(low, size, margin, UV1)
        elif channel == "keep-uv1":
            if len(low.data.uv_layers) < 2:
                raise ValueError("lod_bake channel keep-uv1 needs a level with unique UVs of its own on its second set")
            low.data.uv_layers[1].name = UV1  # the importer's name for TEXCOORD_1 is not UV1
            low.data.uv_layers.active = low.data.uv_layers[1]
        else:
            low.data.uv_layers.active = low.data.uv_layers[0]
    layer = low.data.uv_layers.active.name
    cage, ray = reach(low, highs)

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device, scene.cycles.use_denoising, scene.cycles.seed = "CPU", False, 0
    scene.render.bake.margin = 0
    if channel != "unique" and not low.data.materials:
        low.data.materials.append(None)  # a level without a material still takes the maps, on a new one
    own_materials = [] if channel == "unique" else list(low.data.materials)
    material = bpy.data.materials.new("lod_bake")
    material.use_nodes = True
    material.node_tree.nodes.new("ShaderNodeTexImage").name = "lod_bake_target"
    if own_materials:
        for index in range(len(low.data.materials)):
            low.data.materials[index] = material
    else:
        low.data.materials.clear()
        low.data.materials.append(material)
    originals = [(slot, slot.material) for obj in highs for slot in obj.material_slots if slot.material]

    # The level's own normal first: it marks the texels the islands cover, and stands in where a ray misses the source.
    own = blank("own", size, True)
    bake("NORMAL", own, low, highs, cage, ray, 1, False)
    own_pixels = pixels(own)
    covered = own_pixels[..., 3] > 0.5
    if not covered.any():
        raise ValueError("the level's unwrap covers no texel")

    # Where a ray meets the source from behind (inside an open shell, under a roof, in a joint), it is no better than a
    # miss: the source's back faces are never seen.
    def emit(kind):
        for slot, original in originals:
            slot.material = original.copy()
            emitting(slot.material, kind)
        image = blank(kind, size, kind not in ("colour",))
        bake("EMIT", image, low, highs, cage, ray, samples, True)
        for slot, original in originals:
            slot.material = original
        return pixels(image)

    facing = emit("facing")
    inside = covered & (facing[..., 3] > 0.5) & (facing[..., 0] > 0.5)
    results, misses = {}, {"inside": int(inside.sum())}
    normal = blank("normal", size, True)
    bake("NORMAL", normal, low, highs, cage, ray, samples, True)
    values = pixels(normal)
    hit = values[..., 3] > 0.5
    missed = covered & (~hit | inside)
    values[missed] = own_pixels[missed]
    vectors = values[..., :3] * 2 - 1
    results["normal"], misses["normal"] = (vectors, covered), int(missed.sum())
    for kind in [kind for kind in ("colour", "orm") if kind in maps or (kind == "orm" and "occlusion" in maps)]:
        values = emit(kind)
        hit = covered & (values[..., 3] > 0.5) & ~inside
        misses[kind] = int((covered & ~hit).sum())
        if not hit.any():
            raise ValueError(f"every {kind} ray missed the source: cage {cage:.4f} m, reach {ray:.4f} m")
        values = fill(values, hit)  # misses inside the islands from their neighbours first
        results[kind] = (values[..., :3], covered)
    if occlusion and "orm" in results:
        # The source's own ambient occlusion within a twentieth of the level's size (its crevices, joints and courses,
        # which the level's flatter shape no longer casts), the level hidden from the rays, times its occlusion map.
        box = [low.matrix_world @ Vector(c) for c in low.bound_box]
        distance = min(OCCLUSION_RANGE[1], max(OCCLUSION_RANGE[0], OCCLUSION_SHARE * max((a - b).length for a in box for b in box)))
        world = scene.world or bpy.data.worlds.new("lod_bake")
        scene.world = world
        world.light_settings.distance = distance
        visibility = {name: getattr(low, name) for name in RAY_VISIBILITY}
        for name in RAY_VISIBILITY:
            setattr(low, name, False)
        image = blank("occlusion", size, True)
        bake("AO", image, low, highs, cage, ray, samples * OCCLUSION_SAMPLES, True)
        for name, value in visibility.items():
            setattr(low, name, value)
        values = pixels(image)
        hit = covered & (values[..., 3] > 0.5) & ~inside
        values = fill(values, hit) if hit.any() else np.ones_like(values)
        results["orm"][0][..., 0] *= values[..., 0]
        misses["occlusion"] = {"distance": round(distance, 4), "mean": round(float(values[..., 0][covered].mean()), 4)}

    if "occlusion" in maps:
        values, known = results["orm"]
        results["occlusion"] = (np.repeat(values[..., :1], 3, axis=-1), known)
    images = {}
    for kind in maps:
        values, known = results[kind]
        rgb = np.concatenate([values, np.ones((*known.shape, 1), dtype=np.float32)], axis=-1)
        rgb = fill(rgb, known)
        if kind == "normal":
            vectors = rgb[..., :3]
            vectors /= np.maximum(np.linalg.norm(vectors, axis=-1, keepdims=True), 1e-6)
            rgb[..., :3] = vectors * 0.5 + 0.5
        rgb[..., 3] = 1.0
        image = bpy.data.images.new(f"lod_bake_{kind}", size, size, alpha=False, float_buffer=False)
        image.colorspace_settings.is_data = kind != "colour"
        image.pixels.foreach_set(np.clip(rgb, 0, 1).ravel())
        images[kind] = image

    tree = material.node_tree
    tree.nodes.remove(tree.nodes["lod_bake_target"])
    if own_materials:
        # The level's own materials come back, each with the maps in its slots through the bake's UV set.
        bpy.data.materials.remove(material)
        for index, own in enumerate(own_materials):
            if own is None:
                own = bpy.data.materials.new("lod_bake")
                own.use_nodes = True
            wire(own, images, layer)
            low.data.materials[index] = own
        if channel in ("uv1", "keep-uv1"):
            low.data.uv_layers.active = low.data.uv_layers[0]  # colour stays on TEXCOORD_0
    else:
        bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
        colour, orm, normal_texture = (tree.nodes.new("ShaderNodeTexImage") for _ in range(3))
        colour.image, orm.image, normal_texture.image = images["colour"], images["orm"], images["normal"]
        tree.links.new(colour.outputs["Color"], bsdf.inputs["Base Color"])
        separate = tree.nodes.new("ShaderNodeSeparateColor")
        tree.links.new(orm.outputs["Color"], separate.inputs["Color"])
        tree.links.new(separate.outputs["Green"], bsdf.inputs["Roughness"])
        tree.links.new(separate.outputs["Blue"], bsdf.inputs["Metallic"])
        normal_map = tree.nodes.new("ShaderNodeNormalMap")  # exported as normalTexture; the build marks it object space
        tree.links.new(normal_texture.outputs["Color"], normal_map.inputs["Color"])
        tree.links.new(normal_map.outputs["Normal"], bsdf.inputs["Normal"])
    for slot, original in originals:
        slot.material = original
    observations = {
        "recipe": RECIPE, "size": size, "samples": samples, "margin": margin, "node": low.name,
        "triangles": trianglesBefore, "cage": round(cage, 4), "reach": round(ray, 4),
        "coverage": round(float(covered.mean()), 4), "misses": misses, "prefiltered": prefiltered,
    }
    if channel != "unique":
        observations.update(channel=channel, maps=list(maps), uvSet=layer)
    return low, images, observations


def export_level(low, output_path, colours=False):
    """Export the baked level alone (step 4 above); with ``colours``, its active colour attribute as COLOR_0."""
    bpy.ops.object.select_all(action="DESELECT")
    low.select_set(True)
    colours = colours and len(low.data.color_attributes) > 0
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True, export_normals=True,
        export_tangents=False, export_vertex_color="ACTIVE" if colours else "NONE", export_all_vertex_colors=False,
        export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False, export_image_format="AUTO")


def generate(output_path, arguments, inputs):
    """The GLB route: ``high`` (LOD0, or any detailed source exported as a GLB) baked onto ``low``."""
    validate(arguments, inputs)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)
    highs = [o for o in imported(inputs["high"]) if o.type == "MESH"]
    lows = [o for o in imported(inputs["low"]) if o.type == "MESH"]
    low, _, observations = bake_level(lows, highs, arguments["size"], arguments["samples"], arguments["margin"], arguments["occlusion"])
    for obj in highs:
        bpy.data.objects.remove(obj)
    export_level(low, output_path)
    return observations
