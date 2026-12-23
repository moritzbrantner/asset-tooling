"""The runner of the mesh operations, the steps beside the Geometry Nodes groups (docs/geometry-nodes.md#mesh-operations).

One run reads its input meshes with geometry_nodes_interchange.py (the declared input ``interchange``), applies one
operation in this Blender session and writes the result through the same interchange, as the bundle geometry_nodes.py
writes. Every operation is its own module in mesh_operations/, declared as the input ``operation``:

* ``run(inputs, values, meshes)`` returns the result, one object or a dict of them by output socket, and what it observed;
* ``measure(inputs, arguments)``, if the module has one, measures the input files before the meshes are read.

src/mesh-operations.ts lists the operations with their sockets and names the modules each one loads. This file is part of
every operation's digest, so an edit here makes every cached result stale: what only some operations need belongs in
their modules or in mesh_operations/shared/.

Arguments: ``{schemaVersion: 1, group, values, geometry, ...}`` as src/geometry-nodes.ts writes them for every step.
"""
import base64
import json
from pathlib import Path

import bpy

BUNDLE_SCHEMA = "geometry-nodes-run-bundle-v1"


def clear_scene():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)


def generate(output_path, arguments, inputs):
    group = arguments["group"]
    if arguments.get("schemaVersion") != 1:
        raise ValueError("mesh_operations.py takes arguments of schemaVersion 1")
    operation = inputs.load_source("operation")
    clear_scene()
    measured = operation["measure"](inputs, arguments) if "measure" in operation else {}
    clear_scene()
    interchange = inputs.load_source("interchange")
    collection = bpy.context.scene.collection
    meshes = {}
    for socket, files in arguments["geometry"].items():
        loaded = interchange["read_geometry"](inputs[files["glb"]], inputs[files["sidecar"]] if files["sidecar"] else None, socket, collection)
        if not loaded:
            raise ValueError(f"{group}: '{socket}' is an empty mesh")
        meshes[socket] = loaded[0]
    result, observed = operation["run"](inputs, arguments["values"], meshes)
    bundle, summaries = [], {}
    encode = lambda data: base64.b64encode(data).decode("ascii")
    for socket, obj in (result if isinstance(result, dict) else {"Mesh": result}).items():
        geometry = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).evaluated_geometry()
        glb, sidecar, summaries[socket] = interchange["write_geometry"](geometry, socket)
        bundle.append({"socket": socket, "glb": encode(glb), "sidecar": encode(sidecar)})
    Path(output_path).write_text(json.dumps({"schema": BUNDLE_SCHEMA, "group": group, "outputs": bundle}))
    return {"group": group, "outputs": summaries, "observations": {**observed, **measured}}
