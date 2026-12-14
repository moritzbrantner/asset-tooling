"""One metre Outpost plank panel, using the Marshal house's board construction."""
import bpy


def build_tile(outpost, collection):
    builder = outpost["Builder"]("outpost.floor-tile")
    outpost["build_plank_floor"](builder, 0.5, 0.5)
    return builder.finish(collection)


def generate(output_path, arguments, inputs):
    if arguments != {"schemaVersion": 1}:
        raise ValueError("outpost floor requires schemaVersion 1")
    outpost = inputs.load_source("outpost")
    outpost["use_common"](inputs.load_source("common"))
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    obj = build_tile(outpost, bpy.context.scene.collection)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.export_scene.gltf(filepath=output_path, export_format="GLB", use_selection=True,
        export_yup=True, export_texcoords=True, export_normals=True, export_tangents=True,
        export_vertex_color="NONE", export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": "outpost-floor-v1", "unit": "metre", "top": 0.02, "bounds": {"min": [-0.5, -0.01, -0.5], "max": [0.5, 0.02, 0.5]}, "grain": "+X"}
