"""Species graphs and the library manifest.

A species is a JSON graph of TreeGen group calls (one node per group), the same shape a Procgen
Studio workflow has: each node names a group, sets input values and links geometry inputs to other
nodes' outputs. A value "$Name" binds to a graph parameter (Seed, Show Foliage).

    {"name": "Oak", "parameters": {"Seed": {"type": "int", "default": 1}},
     "nodes": {"trunk": {"group": "Trunk", "inputs": {"Seed": "$Seed", "Height": 11}},
               "limbs": {"group": "Branches", "inputs": {...}, "links": {"Curves": "trunk"}}, ...},
     "output": "tree"}

build_species() turns a graph into a Blender node tree "TreeGen Species · <name>" for the modifier;
manifest() lists every group's interface, which Studio turns into node templates.
"""
import json
import os

import bpy

from builder import B, BO, F, G, GROUP_PREFIX, I

SOCKET_TYPES = {"NodeSocketFloat": "float", "NodeSocketInt": "int", "NodeSocketBool": "bool",
                "NodeSocketColor": "color", "NodeSocketGeometry": "geometry", "NodeSocketVector": "vector"}
PARAM_TYPES = {"int": I, "float": F, "bool": BO}
SPECIES_PREFIX = "TreeGen Species · "


def load(path):
    with open(path) as f:
        return json.load(f)


def build_species(graph):
    name = SPECIES_PREFIX + graph["name"]
    ng = bpy.data.node_groups.get(name)
    if ng:
        ng.nodes.clear()
        ng.interface.clear()
    else:
        ng = bpy.data.node_groups.new(name, "GeometryNodeTree")
    ng.description = graph.get("description", "")
    try:
        ng.is_modifier = True
    except AttributeError:
        pass
    params = graph.get("parameters", {})
    for pname, spec in params.items():
        s = ng.interface.new_socket(pname, in_out="INPUT", socket_type=PARAM_TYPES[spec["type"]])
        s.default_value = spec["default"]
        s.description = spec.get("description", "")
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type=G)
    b = B(ng)
    gi, go = b.node("NodeGroupInput"), b.node("NodeGroupOutput")
    nodes = {}
    for nid, spec in graph["nodes"].items():
        n = b.node("GeometryNodeGroup")
        n.node_tree = bpy.data.node_groups[GROUP_PREFIX + spec["group"]]
        n.name = n.label = nid
        for key, val in spec.get("inputs", {}).items():
            if isinstance(val, str) and val.startswith("$"):
                b.set(n, key, gi.outputs[val[1:]])
            elif isinstance(val, list):
                b.set(n, key, tuple(val))
            else:
                b.set(n, key, val)
        nodes[nid] = n
    for nid, spec in graph["nodes"].items():
        for key, src in spec.get("links", {}).items():
            src_id, _, out_name = src.partition(".")
            src_node = nodes[src_id]
            b.L.new(b.sock(src_node.outputs, out_name) if out_name else src_node.outputs[0],
                    b.sock(nodes[nid].inputs, key))
    b.L.new(nodes[graph["output"]].outputs[0], go.inputs[0])
    for k, n in enumerate(nodes.values()):
        n.location = (k * 260, 0)
    gi.location, go.location = (-300, 0), (len(nodes) * 260, 0)
    return ng


def _value(s):
    v = getattr(s, "default_value", None)
    if v is None:
        return None
    if hasattr(v, "__len__"):
        return [round(x, 6) for x in v]
    return round(v, 6) if isinstance(v, float) else v


def manifest():
    groups = []
    for ng in sorted(bpy.data.node_groups, key=lambda g: g.name):
        if not ng.name.startswith(GROUP_PREFIX):
            continue
        ins, outs = [], []
        for item in ng.interface.items_tree:
            if getattr(item, "item_type", "SOCKET") != "SOCKET":
                continue
            entry = {"name": item.name, "type": SOCKET_TYPES.get(item.bl_socket_idname, item.bl_socket_idname),
                     "description": item.description}
            if item.in_out == "INPUT":
                if entry["type"] != "geometry":
                    entry["default"] = _value(item)
                    for k, attr in (("min", "min_value"), ("max", "max_value")):
                        if hasattr(item, attr):
                            entry[k] = round(getattr(item, attr), 6)
                ins.append(entry)
            else:
                outs.append(entry)
        groups.append({"name": ng.name, "description": ng.description, "inputs": ins, "outputs": outs})
    return {"library": "treegen", "groups": groups}


def write_manifest(path):
    with open(path, "w") as f:
        json.dump(manifest(), f, indent=2)
        f.write("\n")


def species_files(directory):
    return sorted(os.path.join(directory, n) for n in os.listdir(directory) if n.endswith(".json"))
