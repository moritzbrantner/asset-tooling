"""Blender-side checks of the Geometry Nodes producer's Python (test/blender/recipes/geometry-nodes.test.ts).

  blender --background --factory-startup --python-exit-code 1 --python geometry_nodes_codec.py -- \
    <adapters/blender directory> <mode> <work directory> [<input>]

Modes, each writing result.json into the work directory:
- `mesh`: a mesh with point, face and corner attributes of several types, two UV maps, two materials (one with a
  packed image) and flat and smooth faces is written to GLB, read back and written again. Reports both GLBs' digests
  and the attribute values before and after, keyed by position so the comparison is independent of element order.
- `sidecar`: the point cloud and curves of <sidecar> (pinning <glb>, which has no mesh) are read into Blender and written
  back; reports the written sidecar (v2, with every curve's evaluated polyline).
- `unsupported`: a group with an object input, a rotation input, an implicit-field input and a float output is
  described and run by geometry_nodes.py; reports the diagnostics and the run's error. A second group is described
  against a geometry kind table that disagrees with it in every way the runner checks.
"""

import json
import os
import runpy
import sys

import bpy
import numpy as np

arguments = sys.argv[sys.argv.index("--") + 1:]
adapters, mode, work = arguments[0], arguments[1], arguments[2]
os.chdir(work)
interchange = runpy.run_path(os.path.join(adapters, "geometry_nodes_interchange.py"))


def joined_geometry(objects, name):
    """The geometry set of `objects` joined through Geometry Nodes (as the runner feeds a group input)."""
    tree = bpy.data.node_groups.new(name, "GeometryNodeTree")
    tree.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    join = tree.nodes.new("GeometryNodeJoinGeometry")
    for obj in objects:
        info = tree.nodes.new("GeometryNodeObjectInfo")
        info.transform_space = "ORIGINAL"
        info.inputs["Object"].default_value = obj
        tree.links.new(info.outputs["Geometry"], join.inputs["Geometry"])
    output = tree.nodes.new("NodeGroupOutput")
    tree.links.new(join.outputs["Geometry"], output.inputs[0])
    host = bpy.data.objects.new(name, bpy.data.meshes.new(name))
    bpy.context.scene.collection.objects.link(host)
    host.modifiers.new("join", "NODES").node_group = tree
    return host.evaluated_get(bpy.context.evaluated_depsgraph_get()).evaluated_geometry()


def keyed_attributes(mesh):
    """Every named attribute's values keyed by element position (points: position; faces and corners: the grid cell
    of the face's centre, plus the corner's position), so two meshes compare regardless of element order."""
    positions = np.array([v.co[:] for v in mesh.vertices])
    result = {}
    for attribute in mesh.attributes:
        if attribute.name.startswith(".") or attribute.name in ("position", "sharp_edge", "custom_normal"):
            continue
        values = interchange["read_attribute"](attribute, "test").tolist()
        entries = {}
        if attribute.domain == "POINT":
            for index, value in enumerate(values):
                entries[str(tuple((np.round(positions[index], 4) + 0.0).tolist()))] = value
        elif attribute.domain == "FACE":
            for index, face in enumerate(mesh.polygons):
                centre = positions[list(face.vertices)].mean(axis=0)
                entries[str((int(np.floor(centre[0])), int(np.floor(centre[1]))))] = values[index]
        elif attribute.domain == "CORNER":
            for face in mesh.polygons:
                centre = positions[list(face.vertices)].mean(axis=0)
                cell = (int(np.floor(centre[0])), int(np.floor(centre[1])))
                for corner in face.loop_indices:
                    point = tuple((np.round(positions[mesh.loops[corner].vertex_index], 4) + 0.0).tolist())
                    entries[str((cell, point))] = [round(v, 5) for v in values[corner]] if isinstance(values[corner], list) else values[corner]
        result[attribute.name] = {"domain": attribute.domain, "type": attribute.data_type, "values": dict(sorted(entries.items()))}
    return result


def mesh_mode():
    size = 3
    # A bent sheet of planar quads (height depends on x only), so smooth normals vary and flat faces stay flat.
    vertices = [(x, y, 0.2 * x * x) for y in range(size + 1) for x in range(size + 1)]
    faces = [(y * (size + 1) + x, y * (size + 1) + x + 1, (y + 1) * (size + 1) + x + 1, (y + 1) * (size + 1) + x) for y in range(size) for x in range(size)]
    mesh = bpy.data.meshes.new("grid")
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    points, face_count, corners = len(mesh.vertices), len(mesh.polygons), len(mesh.loops)
    write = interchange["write_attribute"]
    write(mesh.attributes, "height", "FLOAT", "POINT", np.array([v[2] for v in vertices], np.float32), "test")
    write(mesh.attributes, "big", "INT", "POINT", np.array([(-1) ** i * (2147483647 - i) for i in range(points)], np.int32), "test")
    write(mesh.attributes, "pair", "INT32_2D", "POINT", np.array([[i, -i * 70000] for i in range(points)], np.int32), "test")
    write(mesh.attributes, "flow", "FLOAT_VECTOR", "POINT", np.array([[i, 0.5, -i] for i in range(points)], np.float32), "test")
    write(mesh.attributes, "zone", "INT8", "FACE", np.array([i % 5 - 2 for i in range(face_count)], np.int32), "test")
    write(mesh.attributes, "flag", "BOOLEAN", "FACE", np.array([i % 2 == 0 for i in range(face_count)]), "test")
    write(mesh.attributes, "spin", "QUATERNION", "FACE", np.array([[1, 0, 0, 0] if i % 2 else [0, 0, 0, 1] for i in range(face_count)], np.float32), "test")
    write(mesh.attributes, "tint", "FLOAT_COLOR", "CORNER", np.array([[i / corners, 0.25, 1 - i / corners, 1] for i in range(corners)], np.float32), "test")
    for name, scale in (("UVMap", 1.0), ("Detail", 4.0)):
        layer = mesh.uv_layers.new(name=name)
        coords = []
        for loop in mesh.loops:
            co = vertices[loop.vertex_index]
            coords += [co[0] / size * scale, co[1] / size * scale]
        layer.data.foreach_set("uv", coords)
    image = bpy.data.images.new("checker", 4, 4)
    image.pixels.foreach_set(np.tile([0.8, 0.2, 0.1, 1.0], 16).astype(np.float32))
    image.file_format = "PNG"
    image.pack()
    stone = bpy.data.materials.new("stone")
    stone.use_nodes = True
    principled = next(n for n in stone.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    principled.inputs["Roughness"].default_value = 0.75
    texture = stone.node_tree.nodes.new("ShaderNodeTexImage")
    texture.image = image
    stone.node_tree.links.new(texture.outputs["Color"], principled.inputs["Base Color"])
    moss = bpy.data.materials.new("moss")
    moss.use_nodes = True
    moss_bsdf = next(n for n in moss.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    moss_bsdf.inputs["Base Color"].default_value = (0.1, 0.5, 0.1, 1.0)
    moss_bsdf.inputs["Metallic"].default_value = 0.25
    mesh.materials.append(stone)
    mesh.materials.append(moss)
    write(mesh.attributes, "material_index", "INT", "FACE", np.array([i % 2 for i in range(face_count)], np.int32), "test")
    write(mesh.attributes, "sharp_face", "BOOLEAN", "FACE", np.array([i < 3 for i in range(face_count)]), "test")
    source = bpy.data.objects.new("grid", mesh)
    bpy.context.scene.collection.objects.link(source)

    collection = bpy.data.collections.new("read")
    bpy.context.scene.collection.children.link(collection)

    def generation(objects, name):
        glb, sidecar, _ = interchange["write_geometry"](joined_geometry(objects, name), "Grid")
        with open(f"{name}.glb", "wb") as handle:
            handle.write(glb)
        # Each producer run reads into a fresh Blender; set earlier data-blocks aside so names do not gain suffixes
        # and no material read before is taken for this read's.
        for block in (*bpy.data.materials, *bpy.data.images):
            block.name = f"{name}.{block.name}"
            if interchange["LOOK_KEY"] in block:
                del block[interchange["LOOK_KEY"]]
        objects = interchange["read_geometry"](f"{name}.glb", None, "Grid", collection)
        return glb, sidecar, objects, [m.name for m in objects[0].data.materials]

    # The first GLB triangulates the quads; from then on a read and a write reproduce the same bytes.
    glb1, _, objects1, materials = generation([source], "first")
    glb2, sidecar2, objects2, _ = generation(objects1, "second")
    glb3, sidecar3, _, _ = generation(objects2, "third")
    read = objects1[0].data
    return {
        "first": interchange["sha256"](glb1), "second": interchange["sha256"](glb2), "third": interchange["sha256"](glb3),
        "sidecarsEqual": sidecar2 == sidecar3,
        "points": [points, len(read.vertices)], "faces": [face_count, len(read.polygons)],
        "materials": materials,
        "uvMaps": [layer.name for layer in read.uv_layers],
        "before": keyed_attributes(mesh), "after": keyed_attributes(read),
        "image": [read.materials[0].node_tree.nodes["Image Texture"].image.packed_file.size, image.packed_file.size],
    }


def sidecar_mode(path, glb_path):
    with open(path, "rb") as handle:
        sidecar = json.loads(handle.read())
    collection = bpy.data.collections.new("read")
    bpy.context.scene.collection.children.link(collection)
    objects = interchange["read_geometry"](glb_path, path, sidecar["socket"], collection)
    glb, written, summary = interchange["write_geometry"](joined_geometry(objects, "round-trip"), sidecar["socket"])
    with open("written.geometry.json", "wb") as handle:
        handle.write(written)
    return {"objects": sorted(obj.type for obj in objects), "summary": summary, "sidecar": json.loads(written)}


def unsupported_mode():
    runner = runpy.run_path(os.path.join(adapters, "geometry_nodes.py"))
    tree = bpy.data.node_groups.new("Paint", "GeometryNodeTree")
    tree.interface.new_socket("Mesh", in_out="INPUT", socket_type="NodeSocketGeometry")
    tree.interface.new_socket("Target", in_out="INPUT", socket_type="NodeSocketObject")
    tree.interface.new_socket("Turn", in_out="INPUT", socket_type="NodeSocketRotation")
    offset = tree.interface.new_socket("Offset", in_out="INPUT", socket_type="NodeSocketVector")
    offset.default_input = "POSITION"
    tree.interface.new_socket("Strength", in_out="INPUT", socket_type="NodeSocketFloat")
    tree.interface.new_socket("Mesh", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    tree.interface.new_socket("Area", in_out="OUTPUT", socket_type="NodeSocketFloat")
    library = {"GEOMETRY_KINDS": {"Paint": {"inputs": {"Mesh": "mesh"}, "outputs": {"Mesh": "mesh"}}}}
    described = runner["describe_group"](tree, runner["geometry_kinds"](library, "Paint"))

    class Inputs(dict):
        def load_source(self, name):
            return runpy.run_path(os.path.join(adapters, f"geometry_nodes_{name}.py"))

    try:
        runner["run"]({"group": "Paint", "values": {"Strength": 1.0}, "geometry": {}}, Inputs(), library, None, {"Paint": tree})
        error = None
    except ValueError as caught:
        error = str(caught)

    # The geometry kind table is checked against the interface (asset-tooling#1106): each way it can disagree with the
    # group is a diagnostic naming the socket, and the group cannot run.
    kinds = bpy.data.node_groups.new("Kinds", "GeometryNodeTree")
    for name, in_out, socket_type in (("Surface", "INPUT", "NodeSocketGeometry"), ("Cutter", "INPUT", "NodeSocketGeometry"),
                                      ("Scale", "INPUT", "NodeSocketFloat"), ("Strands", "INPUT", "NodeSocketGeometry"),
                                      ("Result", "OUTPUT", "NodeSocketGeometry")):
        kinds.interface.new_socket(name, in_out=in_out, socket_type=socket_type)
    table = {"inputs": {"Surface": "volume", "Scale": "mesh", "Strands": "instances", "Ghost": "curve"}, "outputs": {}}
    kinds_described = runner["describe_group"](kinds, table)
    return {"described": described, "error": error, "kinds": kinds_described}


if mode == "mesh":
    result = mesh_mode()
elif mode == "sidecar":
    result = sidecar_mode(arguments[3], arguments[4])
elif mode == "unsupported":
    result = unsupported_mode()
else:
    raise SystemExit(f"unknown mode {mode}")
with open("result.json", "w", encoding="utf8") as handle:
    json.dump(result, handle, sort_keys=True)
sys.stdout.flush()
os._exit(0)
