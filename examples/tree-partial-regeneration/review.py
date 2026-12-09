"""Before/after board of a partial tree rebuild (#139, docs/greyhaven-trees.md#partial-regeneration).

    <blender> -b --factory-startup -P examples/tree-partial-regeneration/review.py -- --in <build.ts out> --out <board.jpg>

Renders build.ts's accepted, foliage-reseed and palette trees (full detail) side by side in the kit review's scene
(scripts/review-greyhaven-trees.py: sky, sun, ground, the leaves' translucent lobe), from the Greyhaven game camera's
pitch, as one row; then the same three trees with their leaves removed, so the trunk and branches can be compared; and
writes each panel's trees alone as <out dir>/<step>.jpg and <step>.bark.jpg too.
"""
import math
import os
import runpy
import sys

import bmesh
import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
REVIEW = runpy.run_path(os.path.join(HERE, "..", "..", "scripts", "review-greyhaven-trees.py"), run_name="tree-review")
STEPS = ["accepted", "foliage-reseed", "palette"]
SIZE = (1800, 700)


def arguments():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    options = dict(zip(args[::2], args[1::2]))
    if set(options) != {"--in", "--out"}:
        raise SystemExit("usage: blender -b --factory-startup -P examples/tree-partial-regeneration/review.py -- --in <dir> --out <board.jpg>")
    return options["--in"], options["--out"]


def place(path, x, leaves):
    """Import one assembled tree at ``x``; without ``leaves``, delete its leaf faces so only the bark remains."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    for obj in set(bpy.data.objects) - before:
        if obj.parent is None:
            obj.location = (x, 0, 0)
        if obj.type != "MESH":
            continue
        slots = [slot.material.name if slot.material else "" for slot in obj.material_slots]
        if not leaves:
            mesh = bmesh.new()
            mesh.from_mesh(obj.data)
            bmesh.ops.delete(mesh, geom=[f for f in mesh.faces if slots[f.material_index].startswith("Greyhaven_Trees_Leaves")], context="FACES")
            mesh.to_mesh(obj.data)
            mesh.free()
        for slot in obj.material_slots:
            material = slot.material
            if material and material.name.startswith("Greyhaven_Trees_Leaves") and not material.get("review"):
                material["review"] = True
                REVIEW["translucent"](material)
                material.surface_render_method = "DITHERED"


def panel(directory, steps, leaves, path, spacing):
    scene = REVIEW["reset"](SIZE, ground=REVIEW["LINEUP_GROUND"])
    for index, step in enumerate(steps):
        place(os.path.join(directory, f"{step}.default.glb"), (index - (len(steps) - 1) / 2) * spacing, leaves)
    REVIEW["lineup"](scene)
    REVIEW["render"](scene, path)
    return path


def main():
    directory, board = arguments()
    out = os.path.dirname(os.path.abspath(board))
    os.makedirs(out, exist_ok=True)
    spacing = 22.0
    rows = [panel(directory, STEPS, True, os.path.join(out, "_trees.jpg"), spacing),
            panel(directory, STEPS, False, os.path.join(out, "_bark.jpg"), spacing)]
    for step in STEPS:
        panel(directory, [step], True, os.path.join(out, f"{step}.jpg"), spacing)
        panel(directory, [step], False, os.path.join(out, f"{step}.bark.jpg"), spacing)
    REVIEW["stitch"](rows, board)


if __name__ == "__main__":
    main()
