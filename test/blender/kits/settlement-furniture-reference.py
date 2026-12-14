"""Measure evaluated runner geometry from an editable Blender source file."""

import json
from pathlib import Path
import sys

import bpy


def runner_snapshot(obj):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
    try:
        mesh.calc_loop_triangles()
        return {
            "positions": [list(evaluated.matrix_world @ vertex.co) for vertex in mesh.vertices],
            "triangles": len(mesh.loop_triangles),
            "uvLayers": len(mesh.uv_layers),
        }
    finally:
        evaluated.to_mesh_clear()


def write_reference(path):
    runner, = [obj for obj in bpy.context.scene.objects if any(mod.type == "NODES" for mod in obj.modifiers)]
    modifier, = [mod for mod in runner.modifiers if mod.type == "NODES"]
    sockets = {item.name: item.identifier for item in modifier.node_group.interface.items_tree
               if item.item_type == "SOCKET" and item.in_out == "INPUT"}

    def update(name, value):
        modifier.properties.inputs[sockets[name]]["value"] = value
        runner.update_tag()
        bpy.context.view_layer.update()

    nominal = runner_snapshot(runner)
    update("Fold amplitude", 0.0)
    update("Drop (m)", 0.06)
    shallow = runner_snapshot(runner)
    update("Drop (m)", 0.19)
    steep = runner_snapshot(runner)
    update("Fold amplitude", 1.5)
    rippled = runner_snapshot(runner)
    path.write_text(json.dumps({"nominal": nominal, "shallow": shallow, "steep": steep, "rippled": rippled}))


if __name__ == "__main__":
    write_reference(Path(sys.argv[sys.argv.index("--") + 1]))
