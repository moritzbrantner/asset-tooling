"""Run Infinigen2's Geometry Nodes in its own bpy, separate from the Studio Blender."""
import importlib.metadata
import json
import sys

name, settings, seed, requirements, output = sys.argv[1:]
for pin in requirements.splitlines():
    package, expected = pin.split("==")
    if importlib.metadata.version(package) != expected:
        raise RuntimeError(f"Expected {pin}. Sync the Infinigen environment.")

import bpy
import numpy as np
from infinigen2.objects import chair, flower, phyllo_plant, sofa, table

bpy.ops.wm.read_factory_settings(use_empty=True)
values = json.loads(settings)
rng = np.random.default_rng(int(seed))
if name == "Infinigen Table":
    result = table.table_dining_rand(rng, dimensions=(values["Length"], values["Depth"], values["Height"]))
elif name == "Infinigen Plant":
    result = phyllo_plant.plant_phyllo_basal_rand(rng, count=values["Leaves"])
else:
    result = {
        "Infinigen Chair": chair.chair_dining_rand,
        "Infinigen Bench": chair.chair_bench_rand,
        "Infinigen Sofa": sofa.sofa_rand,
        "Infinigen Flower": flower.flower_rand,
    }[name](rng)

# The scene can contain intermediate objects such as the source leaves.
# Evaluate only the returned object, including its unapplied modifiers.
obj = result.mesh.item().evaluated_get(bpy.context.evaluated_depsgraph_get())
mesh = obj.to_mesh()
mesh.transform(obj.matrix_world)
mesh.calc_loop_triangles()
positions = np.empty((len(mesh.vertices), 3), dtype=np.float32)
triangles = np.empty((len(mesh.loop_triangles), 3), dtype=np.int32)
slots = np.empty(len(triangles), dtype=np.int32)
mesh.vertices.foreach_get("co", positions.ravel())
mesh.loop_triangles.foreach_get("vertices", triangles.ravel())
mesh.loop_triangles.foreach_get("material_index", slots)
np.savez(output, positions=positions, triangles=triangles, slots=slots)
