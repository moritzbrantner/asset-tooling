"""Open a selected furniture recipe as an editable Blender scene."""

import argparse
from importlib.util import module_from_spec, spec_from_file_location
import json
from pathlib import Path
import sys

import bpy
from mathutils import Vector


def load_source(path):
    spec = spec_from_file_location(path.stem, path)
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--recipe", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    args = parser.parse_args(argv)
    if args.out.suffix.lower() != ".blend":
        parser.error("--out must name a .blend file")
    recipe = json.loads(args.recipe.read_text())
    if recipe.get("schema") != "settlement-prop-recipe-v1" or "furniture" not in recipe:
        parser.error("--recipe must be from a configured table, bench, or stool build")

    sources = Path(__file__).resolve().parents[1] / "adapters/blender"
    settlement = load_source(sources / "settlement_props.py")
    outpost = load_source(sources / "outpost.py")
    common = load_source(sources / "kit_common.py")
    prop, furniture = recipe["prop"], recipe["furniture"]
    settlement.validate_furniture(prop, furniture)
    outpost.use_common(vars(common))
    settlement.use_kit(vars(outpost))

    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    root, _ = settlement.build(prop, scene.collection, furniture=furniture)
    children = list(root.children_recursive)
    runner = next((obj for obj in children if any(mod.type == "NODES" for mod in obj.modifiers)), None)
    target = runner or next(obj for obj in children if obj.type == "MESH")
    target.select_set(True)
    bpy.context.view_layer.objects.active = target
    workspace = bpy.data.workspaces.get("Geometry Nodes")
    if runner and workspace and bpy.context.window:
        bpy.context.window.workspace = workspace
    direction = Vector((5, -8, 5))
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                space.region_3d.view_rotation = direction.to_track_quat("Z", "Y")
                space.region_3d.view_location = (0, 0, furniture["height"] * 0.6)
                space.region_3d.view_distance = max(furniture["length"], furniture["width"]) * 1.65
                space.shading.color_type = "MATERIAL"

    notes = bpy.data.texts.new("Furniture recipe settings.json")
    notes.write(json.dumps({"prop": prop, "furniture": furniture}, indent=2) + "\n")
    bpy.ops.file.pack_all()
    output = args.out.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(output))


if __name__ == "__main__":
    main()
