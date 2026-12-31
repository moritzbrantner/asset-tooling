"""Modular Tree's bark with the UVs its mesher gives it, for tree.test.ts.

The MTree source (adapters/blender/world_sources.py) leaves them out of its mesh. This grows the same trees through that
module's own mtree_wood, with the seed the source hands Modular Tree, and writes each tree's points, its faces and every
face corner's UV as JSON. The points are Modular Tree's own, before the source sets the tree on the ground.

blender -b --factory-startup --python-exit-code 1 --python tree_bark_oracle.py -- <asset-tooling> <out.json> <Height> <Spread> <Density> <Seed>...
"""
import json
import runpy
import sys
from pathlib import Path

root, out, height, spread, density, *seeds = sys.argv[sys.argv.index("--") + 1:]
# Whole paths, not the directory: scripts/source-closure.ts reads a directory as everything in it.
mtree_wood = runpy.run_path(str(Path(root) / "adapters/blender/world_sources.py"))["mtree_wood"]
seeded_unit = runpy.run_path(str(Path(root) / "adapters/blender/seeded.py"))["seeded_unit"]
wheel = Path(root) / ".asset-tooling/world-sources/mtree.whl"
trees = []
for seed in map(int, seeds):
    values = {"Height": float(height), "Spread": float(spread), "Density": float(density)}
    # As world_sources.generate draws it from the request's seed.
    _, _, wood = mtree_wood(str(wheel), values, 1 + int(seeded_unit(seed, 0, 100) * 99999))
    trees.append({"points": wood["verts"].tolist(), "faces": wood["faces"].tolist(), "uvs": wood["uv"].reshape(-1, 4, 2).tolist()})
Path(out).write_text(json.dumps(trees))
