"""Today's limestone sculpt as the interchange carries it, for rock-surface.test.ts:

    blender --background --factory-startup --python-exit-code 1 --python rock-sculpt.py -- <limestone_rocks.py> <piece> <output prefix>

Writes ``<prefix>.glb`` and ``<prefix>.geometry.json``, and ``<prefix>-blank.*``, a ball whose Mask is one value everywhere.
"""
import runpy
import sys
from pathlib import Path

import bpy
import numpy as np

recipe, piece, prefix = sys.argv[sys.argv.index("--") + 1:]
for obj in list(bpy.data.objects):
    bpy.data.objects.remove(obj)
load = lambda name: runpy.run_path(str(Path(recipe).parent / name))
limestone, outcrop, collection = load("limestone_rocks.py"), load("cliff_outcrop.py"), bpy.context.scene.collection
write = load("geometry_nodes_interchange.py")["write_geometry"]


def save(obj, suffix):
    geometry = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).evaluated_geometry()
    glb, sidecar, _ = write(geometry, "Mesh")
    Path(f"{prefix}{suffix}.glb").write_bytes(glb)
    Path(f"{prefix}{suffix}.geometry.json").write_bytes(sidecar)


# limestone_rocks.py's `source` for a sculpted piece, without the game mesh and the material.
cfg = limestone["ROCKS"][piece]
p, masks, _ = limestone["bedded_arrays"](cfg, outcrop)
save(outcrop["grid_mesh"]("sculpt", p, masks, collection, cfg, np.random.RandomState(cfg["seed"] + 99)), "")
bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=4)
ball = bpy.context.object
mask = ball.data.color_attributes.new("Mask", "FLOAT_COLOR", "POINT").data
mask.foreach_set("color", [0.3, 0.2, 0.1, 0.0] * len(mask))
save(ball, "-blank")
