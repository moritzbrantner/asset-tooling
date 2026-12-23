"""Check Levels: lod_silhouette.py (``silhouette``) at the pixel sizes src/mesh-operations.ts gives in ``check``, which then
holds the measured chain against the kit LOD policy. The levels leave side by side, to look at."""
from pathlib import Path

import bpy
from mathutils import Matrix

ROW = ("Mesh", "Level 1", "Level 2", "Level 3")


def measure(inputs, arguments):
    """Every level's silhouette against LOD0's, before the meshes are read: lod_silhouette.py clears the scene."""
    paths = {"lod0" if index == 0 else f"level{index}": name for index, name in enumerate(ROW)}
    output = Path(bpy.app.tempdir) / "silhouette.json"
    return inputs.load_source("silhouette")["generate"](
        str(output), arguments["check"], {name: inputs[arguments["geometry"][socket]["glb"]] for name, socket in paths.items()})


def run(inputs, values, meshes):
    row = [meshes[name] for name in ROW]
    width = max(corner[0] for corner in row[0].bound_box) - min(corner[0] for corner in row[0].bound_box)
    for index, obj in enumerate(row):
        obj.data.transform(Matrix.Translation((index * width * 1.15, 0, 0)))
    bpy.ops.object.select_all(action="DESELECT")
    for obj in row:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = row[0]
    bpy.ops.object.join()
    return {"Levels": row[0]}, {}
