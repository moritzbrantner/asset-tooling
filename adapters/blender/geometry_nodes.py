"""The Geometry Nodes producer's Blender recipe (asset-tooling#1101, docs/geometry-nodes.md).

Runs through external.blender.script@1 (adapters/blender/script_runner.py) with three declared Python inputs: the
reviewed library (`library`, geometry_nodes_library.py), the geometry interchange (`interchange`,
geometry_nodes_interchange.py) and, for a run, every input geometry file. Two modes:

- `interface`: build the library and write its groups' interfaces, read from Blender (geometry-nodes-library-v1).
- `run`: build the library, load each geometry input (GLB + sidecar), evaluate one group with the given values in a
  modifier per output socket, and write every output's GLB and sidecar into one bundle
  (geometry-nodes-run-bundle-v1), which src/geometry-nodes.ts unpacks.

A group whose interface uses an unsupported socket is listed with a diagnostic naming the socket and is never run.
"""

from __future__ import annotations

import base64
import json
import math

import bpy

LISTING_SCHEMA = "geometry-nodes-library-v1"
BUNDLE_SCHEMA = "geometry-nodes-run-bundle-v1"
SOCKET_TYPES = {
    "NodeSocketGeometry": "GEOMETRY",
    "NodeSocketFloat": "FLOAT",
    "NodeSocketInt": "INT",
    "NodeSocketBool": "BOOLEAN",
    "NodeSocketVector": "VECTOR",
    "NodeSocketColor": "RGBA",
    "NodeSocketString": "STRING",
}
VALUE_TYPES = {"FLOAT", "INT", "BOOLEAN", "VECTOR", "RGBA", "STRING"}
STRUCTURES = {"AUTO", "SINGLE", "FIELD", "DYNAMIC"}
# The geometry kinds a geometry socket declares (the library's GEOMETRY_KINDS, asset-tooling#1106).
GEOMETRY_KINDS = ("mesh", "curve", "points", "instances", "any")


def socket_type(item) -> str:
    known = SOCKET_TYPES.get(item.socket_type)
    if known is not None:
        return known
    # Subtyped float/int/vector sockets (NodeSocketFloatDistance, ...) share the base type.
    for prefix, name in (("NodeSocketFloat", "FLOAT"), ("NodeSocketInt", "INT"), ("NodeSocketVector", "VECTOR")):
        if item.socket_type.startswith(prefix):
            return name
    return item.socket_type.removeprefix("NodeSocket").upper() or "UNKNOWN"


def float32_text(value):
    import numpy as np

    return float(str(np.float32(value)))


def plain(value, kind):
    if kind == "FLOAT":
        return float32_text(value)
    if kind == "INT":
        return int(value)
    if kind == "BOOLEAN":
        return bool(value)
    if kind in ("VECTOR", "RGBA"):
        return [float32_text(v) for v in value]
    if kind == "STRING":
        return str(value)
    return None


def describe_socket(item, direction: str, group: str, geometry_kind=None):
    kind = socket_type(item)
    entry = {
        "name": item.name,
        "identifier": item.identifier,
        "type": kind,
        "geometryKind": None,
        "description": item.description,
        "default": None,
        "min": None,
        "max": None,
        "subtype": None,
        "supported": True,
    }
    problems = []
    if kind == "GEOMETRY":
        if geometry_kind is None:
            problems.append(f"geometry {direction} socket '{item.name}' declares no geometry kind")
        elif geometry_kind not in GEOMETRY_KINDS:
            problems.append(f"geometry {direction} socket '{item.name}' declares the unknown geometry kind {geometry_kind!r}")
        elif direction == "input" and geometry_kind == "instances":
            problems.append(f"geometry input socket '{item.name}' declares instances, but input instances arrive realized as a mesh")
        else:
            entry["geometryKind"] = geometry_kind
    elif geometry_kind is not None:
        problems.append(f"{direction} socket '{item.name}' has type {kind} but declares the geometry kind {geometry_kind!r}")
    if kind == "GEOMETRY":
        pass
    elif direction == "output":
        problems.append(f"output socket '{item.name}' has type {kind}; a group step outputs geometry only")
    elif kind not in VALUE_TYPES:
        problems.append(f"input socket '{item.name}' has unsupported type {kind}")
    else:
        entry["default"] = plain(item.default_value, kind)
        if kind in ("FLOAT", "INT", "VECTOR"):
            entry["min"] = plain(item.min_value, "FLOAT" if kind == "VECTOR" else kind)
            entry["max"] = plain(item.max_value, "FLOAT" if kind == "VECTOR" else kind)
        subtype = getattr(item, "subtype", "NONE")
        entry["subtype"] = None if subtype in (None, "", "NONE") else subtype
        if getattr(item, "default_input", "VALUE") != "VALUE":
            problems.append(f"input socket '{item.name}' defaults to the implicit field {item.default_input}, which a step cannot supply")
        if getattr(item, "structure_type", "AUTO") not in STRUCTURES:
            problems.append(f"input socket '{item.name}' takes a {item.structure_type.lower()}, which a step cannot supply")
    if problems:
        entry["supported"] = False
    return entry, [f"{group}: {problem}" for problem in problems]


def describe_group(tree, kinds=None):
    """The group's interface as Blender reads it. `kinds` is the group's entry in the library's GEOMETRY_KINDS
    (`{"inputs": {name: kind}, "outputs": {name: kind}}`); every geometry socket must declare one there."""
    kinds = kinds or {}
    declared = {"input": dict(kinds.get("inputs", {})), "output": dict(kinds.get("outputs", {}))}
    inputs, outputs, diagnostics = [], [], []
    for item in tree.interface.items_tree:
        if item.item_type != "SOCKET":
            continue
        direction = "input" if item.in_out == "INPUT" else "output"
        entry, problems = describe_socket(item, direction, tree.name, declared[direction].get(item.name))
        (inputs if direction == "input" else outputs).append(entry)
        diagnostics.extend(problems)
    for side, entries in (("input", inputs), ("output", outputs)):
        names = [entry["name"] for entry in entries]
        for name in sorted({name for name in names if names.count(name) > 1}):
            diagnostics.append(f"{tree.name}: two {side} sockets are named '{name}'")
        for name in sorted(set(declared[side]) - set(names)):
            diagnostics.append(f"{tree.name}: the geometry kind table names the {side} socket '{name}', which the group does not have")
    if not any(entry["type"] == "GEOMETRY" for entry in outputs):
        diagnostics.append(f"{tree.name}: the group has no geometry output")
    return {
        "name": tree.name,
        "description": tree.description,
        "inputs": inputs,
        "outputs": outputs,
        "supported": not diagnostics,
        "diagnostics": diagnostics,
    }


def geometry_kinds(library, group):
    """The group's reviewed geometry kinds from the library (empty without one: every geometry socket then fails)."""
    table = (library or {}).get("GEOMETRY_KINDS") or {}
    return table.get(group) or {}


def listing(library, trees):
    stray = sorted(set(library.get("GEOMETRY_KINDS") or {}) - set(trees))
    if stray:
        raise ValueError(f"the library's geometry kind table names groups it does not build: {', '.join(stray)}")
    return {
        "schema": LISTING_SCHEMA,
        "library": {"id": library["LIBRARY_ID"], "version": library["LIBRARY_VERSION"]},
        "blenderVersion": ".".join(str(part) for part in bpy.app.version),
        "groups": [describe_group(tree, geometry_kinds(library, tree.name)) for tree in trees.values()],
    }


def check_value(socket, value, group):
    kind, name = socket["type"], socket["name"]
    where = f"{group}: input '{name}'"

    def number(v):
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
            raise ValueError(f"{where} must be a finite number")
        return v

    def bounded(v):
        if socket["min"] is not None and v < socket["min"] or socket["max"] is not None and v > socket["max"]:
            raise ValueError(f"{where} is {v}, outside {socket['min']}..{socket['max']}")
        return v

    if kind == "FLOAT":
        return bounded(float(number(value)))
    if kind == "INT":
        if isinstance(value, bool) or not isinstance(value, int):
            raise ValueError(f"{where} must be an integer")
        return bounded(value)
    if kind == "BOOLEAN":
        if not isinstance(value, bool):
            raise ValueError(f"{where} must be true or false")
        return value
    if kind in ("VECTOR", "RGBA"):
        size = len(socket["default"])
        if not isinstance(value, list) or len(value) != size:
            raise ValueError(f"{where} must be {size} numbers")
        return [bounded(float(number(v))) if kind == "VECTOR" else float(number(v)) for v in value]
    if kind == "STRING":
        if not isinstance(value, str):
            raise ValueError(f"{where} must be a string")
        return value
    raise ValueError(f"{where} has unsupported type {kind}")


def run(arguments, inputs, library, interchange, trees):
    group = arguments["group"]
    tree = trees.get(group)
    if tree is None:
        raise ValueError(f"the library has no group named {group!r}")
    described = describe_group(tree, geometry_kinds(library, group))
    if described["diagnostics"]:
        raise ValueError("; ".join(described["diagnostics"]))
    values = arguments["values"]
    geometry = arguments["geometry"]
    sockets = {socket["name"]: socket for socket in described["inputs"]}
    for name in list(values) + list(geometry):
        if name not in sockets:
            raise ValueError(f"{group}: has no input socket named {name!r}")
    for name in values:
        if sockets[name]["type"] == "GEOMETRY":
            raise ValueError(f"{group}: input '{name}' is geometry; pass it as geometry, not as a value")
    for name in geometry:
        if sockets[name]["type"] != "GEOMETRY":
            raise ValueError(f"{group}: input '{name}' is {sockets[name]['type']}, not geometry")

    scene = bpy.context.scene
    collection = bpy.data.collections.new("geometry-nodes.inputs")
    scene.collection.children.link(collection)
    loaded = {}
    for name, files in sorted(geometry.items()):
        if files is None:
            continue
        sidecar = inputs[files["sidecar"]] if files.get("sidecar") else None
        loaded[name] = interchange["read_geometry"](inputs[files["glb"]], sidecar, name, collection)

    outputs = [socket for socket in described["outputs"]]
    hosts = []
    for index, output in enumerate(outputs):
        wrapper = bpy.data.node_groups.new(f"geometry-nodes.run.{index}", "GeometryNodeTree")
        wrapper.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
        node = wrapper.nodes.new("GeometryNodeGroup")
        node.node_tree = tree
        by_identifier = {socket.identifier: socket for socket in node.inputs}
        for socket in described["inputs"]:
            target = by_identifier[socket["identifier"]]
            if socket["type"] == "GEOMETRY":
                objects = loaded.get(socket["name"], [])
                if not objects:
                    continue
                join = wrapper.nodes.new("GeometryNodeJoinGeometry")
                for obj in objects:
                    info = wrapper.nodes.new("GeometryNodeObjectInfo")
                    info.transform_space = "ORIGINAL"
                    info.inputs["Object"].default_value = obj
                    wrapper.links.new(info.outputs["Geometry"], join.inputs["Geometry"])
                wrapper.links.new(join.outputs["Geometry"], target)
            else:
                value = values[socket["name"]] if socket["name"] in values else socket["default"]
                target.default_value = check_value(socket, value, group)
        result = next(s for s in node.outputs if s.identifier == output["identifier"])
        group_output = wrapper.nodes.new("NodeGroupOutput")
        wrapper.links.new(result, group_output.inputs[0])
        host = bpy.data.objects.new(f"geometry-nodes.output.{index}", bpy.data.meshes.new(f"geometry-nodes.output.{index}"))
        scene.collection.objects.link(host)
        modifier = host.modifiers.new("geometry-nodes", "NODES")
        modifier.node_group = wrapper
        hosts.append((output, host))

    depsgraph = bpy.context.evaluated_depsgraph_get()
    # Every output's geometry set first: writing evaluates the curves' polylines in a scratch object, which updates the
    # depsgraph (a geometry set is the evaluated geometry's own copy, so it stays valid).
    evaluated = [(output, host.evaluated_get(depsgraph).evaluated_geometry()) for output, host in hosts]
    bundle, summaries = [], {}
    for output, geometry_set in evaluated:
        glb, sidecar, summary = interchange["write_geometry"](geometry_set, output["name"])
        bundle.append({
            "socket": output["name"],
            "glb": base64.b64encode(glb).decode("ascii"),
            "sidecar": base64.b64encode(sidecar).decode("ascii"),
        })
        summaries[output["name"]] = summary
    return bundle, summaries


def generate(output_path, arguments, inputs):
    if arguments.get("schemaVersion") != 1:
        raise ValueError("geometry_nodes.py needs arguments.schemaVersion 1")
    library = inputs.load_source("library")
    interchange = inputs.load_source("interchange")
    trees = library["build_library"]()
    mode = arguments["mode"]
    if mode == "interface":
        document = listing(library, trees)
        with open(output_path, "wb") as handle:
            handle.write(json.dumps(document, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf8") + b"\n")
        return {"mode": "interface", "groups": [group["name"] for group in document["groups"]]}
    if mode == "run":
        bundle, summaries = run(arguments, inputs, library, interchange, trees)
        document = {"schema": BUNDLE_SCHEMA, "group": arguments["group"], "outputs": bundle}
        with open(output_path, "wb") as handle:
            handle.write(json.dumps(document, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf8") + b"\n")
        return {"mode": "run", "group": arguments["group"], "outputs": summaries}
    raise ValueError(f"unknown mode {mode!r}")
