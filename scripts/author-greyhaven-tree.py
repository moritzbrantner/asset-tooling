"""Compose live wood and foliage operations around the seasonal Greyhaven producer."""

import argparse
import json
import math
from pathlib import Path
import random
import runpy
import sys

import bpy
from mathutils import Vector
import numpy as np


def curve_source(name, paths, collection):
    curves = bpy.data.curves.new(name, "CURVE")
    curves.dimensions = "3D"
    for points, radii in paths:
        spline = curves.splines.new("POLY")
        spline.points.add(len(points) - 1)
        coordinates = np.column_stack((points, np.ones(len(points)))).astype(np.float32)
        spline.points.foreach_set("co", coordinates.ravel())
        spline.points.foreach_set("radius", np.asarray(radii, dtype=np.float32))
    obj = bpy.data.objects.new(name, curves)
    collection.objects.link(obj)
    return obj


def axis_paths(wood, simulation):
    cones = wood.c
    primary = []
    for chain in np.unique(cones["chain"]):
        indices = np.flatnonzero(cones["chain"] == chain)
        primary.append((np.vstack((cones["a"][indices[0]], cones["b"][indices])),
                        np.r_[cones["ra"][indices[0]], cones["rb"][indices]]))
    # Restore the live fine shoots beneath the game's tube radius threshold. Run
    # each uncovered chain tail from the first uncovered internode's attachment.
    covered = set(wood.internode)
    twigs = []
    for chain in simulation["growth"]["chains"](simulation["raw"]):
        nodes = chain["nodes"]
        first = next((index for index, internode in enumerate(nodes) if internode not in covered), len(nodes))
        tail = nodes[first:]
        if tail:
            twigs.append((np.vstack((simulation["start"][tail[0]], simulation["end"][tail])),
                          np.r_[simulation["radius"][tail[0]], simulation["endRadius"][tail]]))
    return primary, twigs


def bark_surface(tree, spec, path):
    cell, tint = spec["bark"]
    colour, relief = tree["wood_relief"](cell, str(path))
    albedo = np.ones((*colour.shape, 4), dtype=np.float32)
    albedo[:, :, :3] = colour[:, :, None] * np.asarray(tree["lin"](tint))
    normals = np.ones((*relief.shape, 4), dtype=np.float32)
    normals[:, :, :3] = tree["height_normals"](relief, .12) * .5 + .5
    image = tree["atlas_image"]("Greyhaven live bark", albedo)
    normal_image = tree["atlas_image"]("Greyhaven live bark normal", normals, data=True)
    material = tree["bark_material"](image, "Greyhaven live bark", normal_image)
    graph = material.node_tree
    colour_attribute = next(node for node in graph.nodes if node.type == "VERTEX_COLOR")
    graph.nodes.remove(colour_attribute)
    mix = next(node for node in graph.nodes if node.type == "MIX")
    mix.inputs[7].default_value = (1, 1, 1, 1)
    mapping = graph.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (1.0, 1.0 / spec["wood"]["tile"], 1.0)
    coordinates = graph.nodes.new("ShaderNodeUVMap")
    coordinates.uv_map = "UVMap"
    graph.links.new(coordinates.outputs["UV"], mapping.inputs["Vector"])
    for node in graph.nodes:
        if node.type == "TEX_IMAGE":
            graph.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
    return material


def tree_graph(wood, foliage, crown, height):
    graph = bpy.data.node_groups.new("Greyhaven · Grown tree", "GeometryNodeTree")
    graph.interface.new_socket(name="Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    for name in ("Main axes", "Fine shoots", "Foliage at buds"):
        graph.interface.new_socket(name=name, in_out="INPUT", socket_type="NodeSocketObject")
    graph.interface.new_socket(name="Bark", in_out="INPUT", socket_type="NodeSocketMaterial")
    inputs = graph.nodes.new("NodeGroupInput")
    inputs.location = (-760, 40)
    sources = []
    for index, name in enumerate(("Main axes", "Fine shoots", "Foliage at buds")):
        source = graph.nodes.new("GeometryNodeObjectInfo")
        source.label = name
        source.location = (-510, 160 - index * 205)
        graph.links.new(inputs.outputs[name], source.inputs["Object"])
        sources.append(source.outputs["Geometry"])
    wood_node = graph.nodes.new("GeometryNodeGroup")
    wood_node.label = "Sweep and shape the grown wood"
    wood_node.node_tree = wood
    wood_node.location = (-190, 160)
    graph.links.new(sources[0], wood_node.inputs["Axes"])
    graph.links.new(sources[1], wood_node.inputs["Twigs"])
    graph.links.new(inputs.outputs["Bark"], wood_node.inputs["Bark"])
    foliage_node = graph.nodes.new("GeometryNodeGroup")
    foliage_node.label = "Shape foliage around its bud attachments"
    foliage_node.node_tree = foliage
    foliage_node.location = (-190, -225)
    graph.links.new(sources[2], foliage_node.inputs["Leaf clusters"])
    crown_node = graph.nodes.new("GeometryNodeGroup")
    crown_node.label = "Shape the whole tree"
    crown_node.node_tree = crown
    crown_node.location = (340, 80)
    crown_node.width = 200
    crown_node.inputs["Reference height"].default_value = height
    internal_inputs = {"Axes", "Twigs", "Bark", "Leaf clusters", "Geometry", "Reference height"}
    for group, node, panel_name in ((wood, wood_node, "Branch shape"), (foliage, foliage_node, "Foliage shape"),
                                    (crown, crown_node, "Crown shape")):
        panel = graph.interface.new_panel(panel_name)
        for item in group.interface.items_tree:
            if item.item_type != "SOCKET" or item.in_out != "INPUT" or item.name in internal_inputs:
                continue
            outer = graph.interface.new_socket(name=item.name, in_out="INPUT", socket_type=item.socket_type, parent=panel)
            outer.default_value = item.default_value
            outer.description = item.description
            if hasattr(item, "min_value"):
                outer.min_value, outer.max_value = item.min_value, item.max_value
            if hasattr(item, "subtype"):
                outer.subtype = item.subtype
            graph.links.new(inputs.outputs[item.name], node.inputs[item.name])
    join = graph.nodes.new("GeometryNodeJoinGeometry")
    join.location = (115, 80)
    graph.links.new(wood_node.outputs["Geometry"], join.inputs["Geometry"])
    graph.links.new(foliage_node.outputs["Geometry"], join.inputs["Geometry"])
    graph.links.new(join.outputs["Geometry"], crown_node.inputs["Geometry"])
    output = graph.nodes.new("NodeGroupOutput")
    output.location = (610, 80)
    graph.links.new(crown_node.outputs["Geometry"], output.inputs["Geometry"])
    for node in graph.nodes:
        node.select = False
    return graph


def set_controls(modifier, group, **values):
    for socket in group.interface.items_tree:
        if socket.item_type == "SOCKET" and socket.in_out == "INPUT" and socket.name in values:
            modifier.properties.inputs[socket.identifier]["value"] = values[socket.name]


def read_controls(path, group):
    values = json.loads(path.read_text())
    if not isinstance(values, dict):
        raise ValueError(f"{path} must contain a JSON object of modifier controls")
    sockets = {item.name: item for item in group.interface.items_tree
               if item.item_type == "SOCKET" and item.in_out == "INPUT" and item.parent}
    for name, value in values.items():
        if name not in sockets:
            raise ValueError(f"Unknown tree modifier control: {name}")
        socket = sockets[name]
        if socket.socket_type == "NodeSocketBool":
            valid = type(value) is bool
        elif socket.socket_type == "NodeSocketInt":
            valid = type(value) is int and socket.min_value <= value <= socket.max_value
        else:
            valid = (type(value) in (float, int) and socket.min_value <= value <= socket.max_value
                     and math.isfinite(value))
        if not valid:
            raise ValueError(f"Invalid value for tree modifier control {name}: {value!r}")
        if socket.socket_type == "NodeSocketFloat":
            values[name] = float(value)
    return values


def make_tree(args, root):
    from tree_author_crown import crown_group, crown_socket_values
    from tree_author_foliage import foliage_group, foliage_socket_values, foliage_source
    from tree_author_wood import wood_group

    source = runpy.run_path(str(root / "greyhaven_trees.py"))
    recipe = json.loads(args.species.read_text())
    piece = recipe["piece"]
    recipe = source["read_piece"](args.species, source["FAMILY"], source["MANIFEST_VERSION"], source["FORMS"], piece)
    spec, variation, stride = source["tree_spec"](recipe)
    spec = source["simulated_individual"](spec, args.individual, variation, stride)
    # In the authoring file, keep the same pose adjustable on the live mesh.
    crown = crown_socket_values(spec.pop("crown", {}))
    foliage = foliage_socket_values(spec.pop("foliage", {}))
    inputs = {name: str(root / f"tree_{name}.py") for name in ("growth", "wood")}
    simulated = source["simulated_tree"](spec, inputs)
    tree = source["simulated_nodes"](spec, simulated)
    wood = source["simulated_wood"](spec, simulated, inputs)
    axes, twigs = axis_paths(wood, simulated)

    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    source_collection = bpy.data.collections.new("Grown curves and bud attachments")
    scene.collection.children.link(source_collection)
    main = curve_source("Main axes and buttress roots", axes, source_collection)
    fine = curve_source("Fine shoots", twigs, source_collection)
    bark = bark_surface(source, spec, args.bark)
    wood_nodes, leaf_nodes, crown_nodes = wood_group(), foliage_group(), crown_group()
    for group in (wood_nodes, leaf_nodes, crown_nodes):
        group.asset_mark()

    asset = bpy.data.objects.new(f"Greyhaven {piece} {args.individual}", bpy.data.meshes.new("Live tree"))
    scene.collection.objects.link(asset)
    graph = tree_graph(wood_nodes, leaf_nodes, crown_nodes, spec["height"])
    controls = {**crown, **foliage, **(read_controls(args.settings, graph) if args.settings else {})}
    modifier = asset.modifiers.new("Greyhaven tree", "NODES")
    modifier.node_group = graph
    set_controls(modifier, graph, **{"Main axes": main, "Fine shoots": fine, "Bark": bark})
    asset.update_tag()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = asset.evaluated_get(depsgraph)
    bark_mesh = evaluated.to_mesh()
    try:
        seeds = {name: random.Random(spec["seed"] + offset) for name, offset in source["SIMULATED_STREAMS"].items()}
        cards = source["place_bud_cards"](spec, simulated, tree, seeds["cards"])
        source["card_normals"](tree, cards)
        light = source["crown_occlusion"](cards, bark_mesh, seeds["occlusion"])
        source["crown_colours"](spec, tree, cards, light, seeds["tints"])
        cards, _ = source["cull_hidden"](cards, light, spec["grow"]["cull"])
    finally:
        evaluated.to_mesh_clear()
    leaves = source["leaf_material"](source["twig_atlas"](), source["twig_normals"]())
    buds = bpy.data.objects.new("Textured clusters at buds", foliage_source(cards, leaves, card_mesh=source["card_mesh"]))
    source_collection.objects.link(buds)
    set_controls(modifier, graph, **{"Foliage at buds": buds})
    set_controls(modifier, graph, **controls)
    asset.update_tag()
    for obj in (main, fine, buds):
        obj.hide_render = True
        obj.hide_set(True)
    notes = bpy.data.texts.new("Greyhaven tree recipe.json")
    notes.write(json.dumps({"individual": args.individual, "species": recipe, "height": spec["height"],
                            "modifier": controls}, indent=2) + "\n")
    return asset, spec["height"]


def export_shape(path, *, foliage):
    from tree_author_crown import CROWN_SOCKETS
    from tree_author_foliage import FOLIAGE_SOCKETS

    shape = "foliageShape" if foliage else "crownShape"
    controls = "Foliage shape" if foliage else "Crown shape"
    text = bpy.data.texts.get("Greyhaven tree recipe.json")
    if not text:
        raise ValueError("Open a Greyhaven tree authoring project to export its shape controls")
    piece = json.loads(text.as_string())["species"]["piece"]
    asset = bpy.context.view_layer.objects.active
    modifiers = [modifier for modifier in asset.modifiers if modifier.type == "NODES" and modifier.node_group] if asset else []
    labels = set((FOLIAGE_SOCKETS if foliage else CROWN_SOCKETS).values())
    for modifier in modifiers:
        sockets = {item.name: item for item in modifier.node_group.interface.items_tree
                   if item.item_type == "SOCKET" and item.in_out == "INPUT" and item.name in labels}
        if sockets.keys() == labels:
            values = {name: float(modifier.properties.inputs[socket.identifier]["value"]) for name, socket in sockets.items()}
            if foliage and values["Foliage density"] < 0.25:
                raise ValueError("Game-kit foliage density must be at least 0.25")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps({shape: {piece: values}}, indent=2, allow_nan=False) + "\n")
            return
    raise ValueError(f"Select the Greyhaven tree with its {controls} controls, save the project, and export again")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--species", type=Path)
    parser.add_argument("--bark", type=Path)
    parser.add_argument("--individual", type=int)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--glb", type=Path)
    parser.add_argument("--settings", type=Path)
    exports = parser.add_mutually_exclusive_group()
    exports.add_argument("--export-crown", action="store_true")
    exports.add_argument("--export-foliage", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    root = Path(__file__).resolve().parents[1] / "adapters/blender"
    sys.path.insert(0, str(root))
    if args.export_crown or args.export_foliage:
        export_shape(args.out, foliage=args.export_foliage)
        return
    if args.species is None or args.bark is None or args.individual is None:
        parser.error("--species, --bark and --individual are required to build a project")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    asset, height = make_tree(args, root)
    asset.select_set(True)
    bpy.context.view_layer.objects.active = asset
    if bpy.context.window and (workspace := bpy.data.workspaces.get("Geometry Nodes")):
        bpy.context.window.workspace = workspace
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                space.region_3d.view_rotation = Vector((0.3, -1.0, 0.21)).to_track_quat("Z", "Y")
                space.region_3d.view_location = (0, 0, height * .48)
                space.region_3d.view_distance = height * 1.68
                space.shading.type = "MATERIAL"
    bpy.ops.file.pack_all()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(args.out))
    if args.glb:
        args.glb.parent.mkdir(parents=True, exist_ok=True)
        bpy.ops.export_scene.gltf(filepath=str(args.glb), export_format="GLB", use_selection=True,
                                 export_apply=True, export_animations=False)


if __name__ == "__main__":
    main()
