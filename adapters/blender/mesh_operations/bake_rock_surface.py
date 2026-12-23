"""Bake Rock Surface: the shared bake (``mapBake``) from ``sculpt_material`` of cliff_outcrop.py (``outcrop``), which paints
the detailed mesh from its ``Mask`` colour and five scans (the declared inputs that material names)."""
import bpy
import numpy as np

GROUP = "Bake Rock Surface"
MASK = "Mask"
MASK_RANGE = 0.02  # a Mask whose every channel varies less than this paints one flat surface


def check_mask(obj):
    """The rock's paint is its Mask alone, so a missing or flat one would bake one plain surface without an error."""
    mask = obj.data.color_attributes.get(MASK)
    if mask is None or mask.domain != "POINT":
        raise ValueError(f"{GROUP}: Detailed has no point colour named '{MASK}'")
    values = np.empty(len(mask.data) * 4, dtype=np.float32)
    mask.data.foreach_get("color", values)
    spread = np.ptp(values.reshape(-1, 4), axis=0)
    if spread.max() < MASK_RANGE:
        raise ValueError(f"{GROUP}: '{MASK}' is blank (one value over the whole mesh), so nothing says where rock, gravel, grass and moss go")


def bordered(unwrap, border):
    """``unwrap`` with its islands pulled in from the edges of the maps by ``border``."""
    def unwrap_inside(obj, *arguments):
        unwrap(obj, *arguments)
        layer = obj.data.uv_layers.active.data
        uv = np.empty(len(layer) * 2, dtype=np.float32)
        layer.foreach_get("uv", uv)
        layer.foreach_set("uv", border + uv * (1 - 2 * border))
    return unwrap_inside


def tangent_normals(low, image, margin):
    """The baked object-space normals of ``image`` again as a tangent-space map: ``low`` wears them and bakes onto itself."""
    material = bpy.data.materials.new("tangent")
    tree = material.node_tree
    source, target = tree.nodes.new("ShaderNodeTexImage"), tree.nodes.new("ShaderNodeTexImage")
    source.image, source.interpolation = image, "Closest"
    split, turned, normal = (tree.nodes.new(kind) for kind in ("ShaderNodeSeparateColor", "ShaderNodeCombineColor", "ShaderNodeNormalMap"))
    tree.links.new(source.outputs["Color"], split.inputs["Color"])
    # The map is in glTF's frame (+Y up): Blender's Y is -Z there, and its Z is Y.
    flip = tree.nodes.new("ShaderNodeMath")
    flip.operation = "SUBTRACT"
    flip.inputs[0].default_value = 1
    tree.links.new(split.outputs["Blue"], flip.inputs[1])
    for channel, value in (("Red", split.outputs["Red"]), ("Green", flip.outputs[0]), ("Blue", split.outputs["Green"])):
        tree.links.new(value, turned.inputs[channel])
    normal.space = "OBJECT"
    tree.links.new(turned.outputs["Color"], normal.inputs["Color"])
    tree.links.new(normal.outputs["Normal"], next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Normal"])
    made = bpy.data.images.new("tangent", *image.size, alpha=False, float_buffer=False)
    made.colorspace_settings.is_data = True
    made.generated_color = (0.5, 0.5, 1, 1)
    target.image = made
    tree.nodes.active = target
    worn = low.data.materials[0]
    low.data.materials[0] = material
    bpy.ops.object.select_all(action="DESELECT")
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    bpy.context.scene.cycles.samples = 1
    bpy.ops.object.bake(type="NORMAL", normal_space="TANGENT", normal_r="POS_X", normal_g="POS_Y", normal_b="POS_Z",
                        use_selected_to_active=False, use_clear=False, margin=margin, margin_type="EXTEND")
    low.data.materials[0] = worn
    for node in worn.node_tree.nodes:
        if node.type == "TEX_IMAGE" and node.image == image:
            node.image = made
        if node.type == "NORMAL_MAP":
            node.space = "TANGENT"
    return made


def run(inputs, values, meshes):
    """With ``Reach`` the operation sets the ray distance that Bake Maps measures. A sculpt's layers stand further proud of
    its reduced mesh than the 95th percentile of the gap, and a ray that starts beneath one shades the rock too smooth."""
    detailed = meshes["Detailed"]
    check_mask(detailed)
    detailed.data.materials.clear()
    detailed.data.materials.append(inputs.load_source("outcrop")["sculpt_material"]("rock_source", inputs))

    def adjust(module):
        module["reach"] = lambda low, highs: (values["Reach"], 2 * values["Reach"])
        if values["Border"]:
            module["unwrap"] = bordered(module["unwrap"], values["Border"])

    tangent = (lambda low, image: tangent_normals(low, image, 2 * values["Margin"])) if values["Tangent Space"] else None
    result = inputs.load_source("mapBake")["bake"](GROUP, "rock", inputs, values, meshes, adjust, tangent)
    paint = meshes["Mesh"].data.color_attributes.get(MASK)
    if paint:  # it is in the maps now; left on the game mesh, viewers would tint the rock with it
        meshes["Mesh"].data.color_attributes.remove(paint)
    return result
