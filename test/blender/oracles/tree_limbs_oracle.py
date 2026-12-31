"""Modular Tree's limbs as it grew them, for tree.test.ts.

The MTree source (adapters/blender/world_sources.py) hands out the smoothed surface, from which a limb has to be
recovered. This grows the same trees through that module's own mtree_wood, with the seed the source hands Modular Tree,
and writes what its basic mesher lays out before any smoothing: one row of rings for each limb, a ring at every step of
a limb and one at its end, each with its middle and its radius. Those are the rings the source puts its leaves on.

blender -b --factory-startup --python-exit-code 1 --python tree_limbs_oracle.py -- <asset-tooling> <out.json> <Height> <Spread> <Density> <Seed>...
"""
import json
import runpy
import sys
from pathlib import Path

import numpy as np

SIDES = 8  # of a ring of the basic mesher, as the source reads them

root, out, height, spread, density, *seeds = sys.argv[sys.argv.index("--") + 1:]
# Whole paths, not the directory: scripts/source-closure.ts reads a directory as everything in it.
mtree_wood = runpy.run_path(str(Path(root) / "adapters/blender/world_sources.py"))["mtree_wood"]
seeded_unit = runpy.run_path(str(Path(root) / "adapters/blender/seeded.py"))["seeded_unit"]
wheel = Path(root) / ".asset-tooling/world-sources/mtree.whl"
trees = []
for seed in map(int, seeds):
    values = {"Height": float(height), "Spread": float(spread), "Density": float(density)}
    # As world_sources.generate draws it from the request's seed.
    _, axes, _ = mtree_wood(str(wheel), values, 1 + int(seeded_unit(seed, 0, 100) * 99999))
    rings = np.asarray(axes.get_vertices()).reshape(-1, SIDES, 3)
    middles = rings.mean(axis=1)
    radii = np.linalg.norm(rings[:, 0] - middles, axis=1)
    # A face joins a ring to the next of its limb, so a ring that starts no face is a limb's last.
    joined = {int(face[0]) // SIDES for face in np.asarray(axes.get_polygons()).reshape(-1, 4)}
    limbs, limb = [], []
    for ring in range(len(middles)):
        limb.append(ring)
        if ring not in joined:
            limbs.append({"points": middles[limb].tolist(), "radii": radii[limb].tolist()})
            limb = []
    trees.append(limbs)
Path(out).write_text(json.dumps(trees))
