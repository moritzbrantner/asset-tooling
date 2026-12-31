"""Dress Leaves: a leaf picture on every card of a plant's leaves (docs/geometry-nodes.md#dress-leaves).

A picture is a square of 2 x 2 cells, a leaf or a sprig in each, made by scripts/leaf-pictures.py. Every loose leaf gets
one of the four, turned over or not, by the seed. A leaf's own UVs say where its stalk and its sides are: V runs from the
stalk to the tip and U across, as Tree and Ivy Leaves lay them.
"""
import json

import bpy
import numpy

ROUGHNESS = 0.6
# How far a card's proportions may be from its picture's before it is reshaped. A folded card measures a little narrower.
CLOSE = 0.08
# The share of a cell left out along its edges, so that a card's rim never shows its neighbour's picture.
RIM = 0.004


def material(name, colour_path, normal_path):
    # Ivy's plain leaves have the name already, and Blender would number the second.
    if name in bpy.data.materials:
        bpy.data.materials[name].name = f"{name} (plain)"
    made = bpy.data.materials.new(name)
    made.use_nodes = True
    nodes, links = made.node_tree.nodes, made.node_tree.links
    principled = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
    principled.inputs["Roughness"].default_value = made.roughness = ROUGHNESS
    principled.inputs["Metallic"].default_value = made.metallic = 0.0

    def picture(path, kind, data):
        node = nodes.new("ShaderNodeTexImage")
        node.image = bpy.data.images.load(path)
        node.image.name = f"{name}-{kind}"
        node.image.colorspace_settings.is_data = data
        node.image.pack()
        return node

    colour = picture(colour_path, "colour", False)
    links.new(colour.outputs["Color"], principled.inputs["Base Color"])
    links.new(colour.outputs["Alpha"], principled.inputs["Alpha"])
    normal = nodes.new("ShaderNodeNormalMap")
    links.new(picture(normal_path, "normal", True).outputs["Color"], normal.inputs["Color"])
    links.new(normal.outputs["Normal"], principled.inputs["Normal"])
    return made


def loose_leaves(faces):
    """The loose piece each face belongs to, numbered in face order."""
    parent = {}

    def root(vertex):
        while parent.setdefault(vertex, vertex) != vertex:
            parent[vertex] = parent[parent[vertex]]
            vertex = parent[vertex]
        return vertex

    for face in faces:
        for vertex in face.vertices[1:]:
            parent[root(vertex)] = root(face.vertices[0])
    number = {}
    return [number.setdefault(root(face.vertices[0]), len(number)) for face in faces], len(number)


def run(inputs, values, meshes):
    mesh = meshes["Mesh"].data
    if not mesh.materials:
        raise ValueError("Dress Leaves: 'Mesh' has no material slot; connect a plant's leaves, such as Tree's Leaves")
    if not mesh.uv_layers.active:
        raise ValueError("Dress Leaves: 'Mesh' has no UV map, so nothing says where a leaf's stalk is")
    with open(inputs["pictures"], encoding="utf-8") as handle:
        names = json.load(handle)
    kind = list(names)[values["Leaf"]]
    # The leaves are the slot with the most surface. Stalks, a slot of their own, keep their material.
    areas = [0.0] * len(mesh.materials)
    for face in mesh.polygons:
        areas[face.material_index] += face.area
    slot = areas.index(max(areas))
    faces = [face for face in mesh.polygons if face.material_index == slot]
    pieces, count = loose_leaves(faces)
    random = numpy.random.default_rng(values["Seed"])
    cells, turned = random.integers(4, size=count), random.random(count) < 0.5

    layer = mesh.uv_layers.active.data
    corners = [[] for _ in range(count)]
    for face, piece in zip(faces, pieces):
        corners[piece] += face.loop_indices
    reshaped = 0
    for piece, loops in enumerate(corners):
        uv = numpy.array([layer[loop].uv for loop in loops])
        if values["Fit Cards"]:
            vertices = [mesh.loops[loop].vertex_index for loop in loops]
            places = numpy.array([mesh.vertices[vertex].co for vertex in vertices])
            # The leaf as a plane: its foot, one step across it and one along it.
            (across, along, _), *_ = numpy.linalg.lstsq(numpy.column_stack([uv, numpy.ones(len(uv))]), places, rcond=None)
            wide, long = numpy.linalg.norm(across), numpy.linalg.norm(along)
            stretch = names[kind]["aspect"] * long / wide if wide > 1e-9 else 1.0
            if abs(stretch - 1.0) > CLOSE:
                reshaped += 1
                for vertex, place, u in dict(zip(vertices, zip(vertices, places, uv[:, 0]))).values():
                    mesh.vertices[vertex].co = place + (u - 0.5) * (stretch - 1.0) * across
        if turned[piece]:
            uv[:, 0] = 1.0 - uv[:, 0]
        uv = numpy.clip(uv, RIM, 1.0 - RIM)
        for loop, (u, v) in zip(loops, uv):
            layer[loop].uv = ((u + cells[piece] % 2) / 2, (v + cells[piece] // 2) / 2)
    mesh.materials[slot] = material(kind.replace("-", " ").title(), inputs[f"{kind}-colour"], inputs[f"{kind}-normal"])
    mesh.update()
    return meshes["Mesh"], {"leaf": kind, "leaves": count, "reshaped": reshaped}
