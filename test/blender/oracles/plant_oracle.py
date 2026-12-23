"""The oracle for the Plant and Flower groups (docs/oracle-parity.md): Infinigen's own generators, run unchanged in
their pinned environment, as adapters/blender/infinigen_mesh.py runs them for the sources "Infinigen Plant" and
"Infinigen Flower".

  <infinigen-env>/bin/python -I plant_oracle.py <jobs.json> <output directory>

A job is {name, source, seed, values}: `source` is "plant" or "flower", `values` the keyword arguments the source passes
on ({"count": 12} for a plant of twelve leaves). Each job writes <name>.npz with the evaluated mesh in Blender's axes:
positions, triangles, each triangle's material slot and, where the mesh has a UV map, each triangle corner's UV. It
prints one JSON object per name with the slots' material names and the settings the generator drew for it, which are
read where it hands them to its own mesh builder and change nothing."""
import json
import sys
from pathlib import Path

jobs, output = json.loads(Path(sys.argv[1]).read_text()), Path(sys.argv[2])

import bpy
import numpy as np
from infinigen2.objects import flower, phyllo_plant

if bpy.app.online_access:
    raise RuntimeError("the oracle runs offline")

drawn = {}


def noted(module, name):
    """Keep the plain numbers a generator hands to its mesh builder."""
    inner = getattr(module, name)

    def outer(*args, **kwargs):
        drawn.update({key: value for key, value in kwargs.items() if isinstance(value, (bool, int, float))})
        return inner(*args, **kwargs)

    setattr(module, name, outer)


noted(phyllo_plant, "phyllo_plant")
SOURCES = {"plant": phyllo_plant.plant_phyllo_basal_rand, "flower": flower.flower_rand}

report = {}
for job in jobs:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    drawn.clear()
    result = SOURCES[job["source"]](np.random.default_rng(job["seed"]), **job.get("values", {}))
    # The scene holds intermediate objects such as the first leaf: evaluate only what is returned, with its modifiers.
    made = result.mesh.item().evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = made.to_mesh()
    mesh.transform(made.matrix_world)
    mesh.calc_loop_triangles()
    positions = np.empty((len(mesh.vertices), 3), dtype=np.float32)
    triangles = np.empty((len(mesh.loop_triangles), 3), dtype=np.int32)
    slots = np.empty(len(triangles), dtype=np.int32)
    mesh.vertices.foreach_get("co", positions.ravel())
    mesh.loop_triangles.foreach_get("vertices", triangles.ravel())
    mesh.loop_triangles.foreach_get("material_index", slots)
    parts = {"positions": positions, "triangles": triangles, "slots": slots}
    if mesh.uv_layers.active:
        corners = np.empty((len(triangles), 3), dtype=np.int32)
        mesh.loop_triangles.foreach_get("loops", corners.ravel())
        uv = np.empty((len(mesh.loops), 2), dtype=np.float32)
        mesh.uv_layers.active.data.foreach_get("uv", uv.ravel())
        parts["uv"] = uv[corners]
    np.savez(output / f"{job['name']}.npz", **parts)
    report[job["name"]] = {"materials": [slot.name if slot else None for slot in mesh.materials], "drawn": dict(drawn)}
    made.to_mesh_clear()

print(json.dumps(report))
