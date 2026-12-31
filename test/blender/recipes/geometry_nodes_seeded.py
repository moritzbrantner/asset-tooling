"""Blender-side checks of the library's seed function and its rule (test/blender/recipes/geometry-nodes.test.ts).

  blender --background --factory-startup --python-exit-code 1 --python geometry_nodes_seeded.py -- \
    <library directory> <work directory> <cases.json>

Builds the core's blocks and every family, then writes result.json into the work directory:
- `randomValueNodes`: every Random Value node in any library tree (`<tree>/<node>`); the rule says there are none;
- `values`: for each case `[seed, slot, min, max, count]` of cases.json, Seeded Value evaluated on `count` points (Index
  is each point's index) as float32 numbers, and the same with Index linked to a constant 7 (`constant`).
"""

import json
import runpy
import sys
from pathlib import Path
from types import SimpleNamespace

import bpy
import numpy as np

arguments = sys.argv[sys.argv.index("--") + 1:]
library, work, cases_path = Path(arguments[0]), Path(arguments[1]), Path(arguments[2])
core = SimpleNamespace(**runpy.run_path(str(library / "core.py")))
trees = list(core.build_blocks().values())
for module in sorted(library.glob("*.py")):
    if module.name != "core.py":
        trees.extend(made() if callable(made) else made for made in runpy.run_path(str(module))["build"](core).values())


def random_value_nodes(tree, seen):
    found = []
    for node in tree.nodes:
        if node.bl_idname == "FunctionNodeRandomValue":
            found.append(f"{tree.name}/{node.name}")
        if node.bl_idname == "GeometryNodeGroup" and node.node_tree and node.node_tree.name not in seen:
            seen.add(node.node_tree.name)
            found.extend(random_value_nodes(node.node_tree, seen))
    return found


random = sorted({entry for tree in trees for entry in random_value_nodes(tree, {tree.name})})


def evaluate(seed, slot, low, high, count, constant):
    tree = bpy.data.node_groups.new("seeded-probe", "GeometryNodeTree")
    tree.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    points = tree.nodes.new("GeometryNodePoints")
    points.inputs["Count"].default_value = count
    value = tree.nodes.new("GeometryNodeGroup")
    value.node_tree = bpy.data.node_groups[core.SEEDED_VALUE]
    value.inputs["Seed"].default_value = seed
    value.inputs["Slot"].default_value = slot
    value.inputs["Min"].default_value = low
    value.inputs["Max"].default_value = high
    if constant is not None:
        index = tree.nodes.new("FunctionNodeInputInt")
        index.integer = constant
        tree.links.new(index.outputs[0], value.inputs["Index"])
    store = tree.nodes.new("GeometryNodeStoreNamedAttribute")
    store.data_type = "FLOAT"
    store.inputs["Name"].default_value = "seeded"
    tree.links.new(points.outputs[0], store.inputs["Geometry"])
    tree.links.new(value.outputs["Value"], store.inputs["Value"])
    output = tree.nodes.new("NodeGroupOutput")
    tree.links.new(store.outputs[0], output.inputs[0])
    host = bpy.data.objects.new("seeded-probe", bpy.data.pointclouds.new("seeded-probe"))
    bpy.context.scene.collection.objects.link(host)
    host.modifiers.new("probe", "NODES").node_group = tree
    evaluated = host.evaluated_get(bpy.context.evaluated_depsgraph_get())
    data = np.empty(count, dtype=np.float32)
    evaluated.data.attributes["seeded"].data.foreach_get("value", data)
    bpy.data.objects.remove(host)
    bpy.data.node_groups.remove(tree)
    return [float(v) for v in data]


cases = json.loads(cases_path.read_text())
values = [{"case": case, "indexed": evaluate(*case, None), "constant": evaluate(*case, 7)[:1]} for case in cases]
(work / "result.json").write_text(json.dumps({"randomValueNodes": random, "values": values}))
