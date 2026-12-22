"""Mesh operations as steps beside the Geometry Nodes groups (docs/geometry-nodes.md#mesh-operations).

One run reads its input meshes with geometry_nodes_interchange.py (the declared input ``interchange``), applies one
operation in this Blender session and writes the result through the same interchange, as the bundle geometry_nodes.py
writes. src/mesh-operations.ts lists the operations with their sockets and names the modules each one loads:

* **Simplify Mesh**: ``simplify`` of high_to_low.py (``highToLow``);
* **Bake Maps**: ``bake_level`` of lod_bake.py (``lodBake``), whose normal map is in object space and is marked so.

Arguments: ``{schemaVersion: 1, group, values, geometry, ...}`` as src/geometry-nodes.ts writes them for every step.
"""
import base64
import json
from pathlib import Path

import bpy

BUNDLE_SCHEMA = "geometry-nodes-run-bundle-v1"
MAX_MISSED = 0.1  # the share of a bake's texels whose ray may miss the detailed mesh before the bake is refused


def triangle_count(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def simplify(inputs, values, meshes):
    module = inputs.load_source("highToLow")
    obj, budget = meshes["Mesh"], values["Triangles"]
    observed = module["simplify"](obj, budget)
    if observed["triangles"] > budget * (1 + module["SIMPLIFY_TOLERANCE"]):
        raise ValueError(f"Simplify Mesh: the mesh stops at {observed['triangles']} triangles, above the budget of {budget}; its separate parts cannot collapse further")
    return obj, observed


def pack(images, name):
    """Embed the baked images as PNG, the only bytes the interchange carries."""
    for kind, image in sorted(images.items()):
        image.name = f"{name}-{kind}"
        image.file_format = "PNG"
        image.pack()


def refuse_misses(observed, size, group):
    """A bake whose rays do not find the detailed mesh fills the gap from its neighbours; refuse it instead."""
    covered = observed["coverage"] * size * size
    missed = observed["misses"]["colour"] / max(1.0, covered)
    if missed > MAX_MISSED:
        raise ValueError(f"{group}: {missed:.0%} of the surface found no detailed mesh behind it; Detailed and Mesh must be the same shape in the same place")
    return {**observed, "missed": round(missed, 4)}


def bake_maps(inputs, values, meshes):
    size, low = values["Texture Size"], meshes["Mesh"]
    if size & (size - 1):
        raise ValueError(f"Bake Maps: Texture Size must be a power of two, not {size}")
    low.data.materials.clear()
    low, images, observed = inputs.load_source("lodBake")["bake_level"](
        [low], [meshes["Detailed"]], size, values["Samples"], values["Margin"], values["Occlusion"])
    material = low.data.materials[0]
    material.name = "baked"
    material["normalMapSpace"] = "object"
    pack(images, "baked")
    return low, refuse_misses(observed, size, "Bake Maps")


OPERATIONS = {"Simplify Mesh": simplify, "Bake Maps": bake_maps}


def generate(output_path, arguments, inputs):
    group = arguments["group"]
    if arguments.get("schemaVersion") != 1 or group not in OPERATIONS:
        raise ValueError(f"mesh_operations.py has no operation named {group!r}")
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    interchange = inputs.load_source("interchange")
    collection = bpy.context.scene.collection
    meshes = {}
    for socket, files in arguments["geometry"].items():
        loaded = interchange["read_geometry"](inputs[files["glb"]], inputs[files["sidecar"]] if files["sidecar"] else None, socket, collection)
        if not loaded:
            raise ValueError(f"{group}: '{socket}' is an empty mesh")
        meshes[socket] = loaded[0]
    result, observed = OPERATIONS[group](inputs, arguments["values"], meshes)
    geometry = result.evaluated_get(bpy.context.evaluated_depsgraph_get()).evaluated_geometry()
    glb, sidecar, summary = interchange["write_geometry"](geometry, "Mesh")
    encode = lambda data: base64.b64encode(data).decode("ascii")
    Path(output_path).write_text(json.dumps({"schema": BUNDLE_SCHEMA, "group": group, "outputs": [
        {"socket": "Mesh", "glb": encode(glb), "sidecar": encode(sidecar)}]}))
    return {"group": group, "outputs": {"Mesh": summary}, "observations": observed}
