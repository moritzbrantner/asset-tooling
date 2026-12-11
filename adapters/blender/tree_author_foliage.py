"""Editable Geometry Nodes for Greyhaven's bud-attached foliage cards."""

import math

import bpy
from mathutils import Vector


CARD_ID = "greyhaven_leaf_card"
ATTACHMENT = "greyhaven_leaf_attachment"
HINGE = "greyhaven_leaf_hinge"
SHADING_NORMAL = "greyhaven_leaf_normal"
CARD_POINT = "greyhaven_leaf_point"
FOLIAGE_SOCKETS = {
    "spread": "Cluster spread",
    "spreadVariation": "Spread variation",
    "density": "Foliage density",
    "droop": "Leaf droop",
    "droopVariation": "Droop variation",
}
DEFAULT_FOLIAGE = {"spread": 1.0, "spreadVariation": 0.0, "density": 1.0, "droop": 0.0, "droopVariation": 0.0}


def foliage_socket_values(shape):
    return {socket: shape.get(key, DEFAULT_FOLIAGE[key]) for key, socket in FOLIAGE_SOCKETS.items()}


def _attachment_frame(card):
    origin, across, along = map(Vector, card["frame"])
    # place_bud_cards backs up 6% and shifts left half a card from the bud.
    attachment = origin + across * 0.5 + along * 0.06
    hinge = across.normalized()
    if hinge.cross(along).z > 0:
        hinge = -hinge
    return attachment, hinge


def _vector_attribute(mesh, name, vectors):
    attribute = mesh.attributes.new(name, "FLOAT_VECTOR", "POINT")
    attribute.data.foreach_set("vector", [value for vector in vectors for value in vector])


def _integer_attribute(mesh, name, values):
    mesh.attributes.new(name, "INT", "POINT").data.foreach_set("value", values)


def foliage_source(cards, material, *, card_mesh):
    """Reuse the recipe's UVs, colors and custom normals and record each card's attachment."""
    mesh = card_mesh(cards, material)
    if len(mesh.polygons) != len(cards):
        raise ValueError("Expected one foliage face per source card")

    card_ids = [-1] * len(mesh.vertices)
    attachments = [None] * len(mesh.vertices)
    hinges = [None] * len(mesh.vertices)
    normals = [None] * len(mesh.vertices)
    corner_normals = mesh.corner_normals
    for card_id, (card, polygon) in enumerate(zip(cards, mesh.polygons)):
        attachment, hinge = _attachment_frame(card)
        if polygon.loop_total != len(card["corners"]):
            raise ValueError("Foliage face does not match its source card")
        for loop_index in polygon.loop_indices:
            vertex = mesh.loops[loop_index].vertex_index
            if card_ids[vertex] >= 0:
                raise ValueError("Foliage cards must have independent vertices")
            card_ids[vertex] = card.get("id", card_id)
            attachments[vertex] = attachment
            hinges[vertex] = hinge
            normals[vertex] = corner_normals[loop_index].vector[:]
    if -1 in card_ids:
        raise ValueError("Found a foliage vertex outside any card")

    _integer_attribute(mesh, CARD_ID, card_ids)
    for name, vectors in ((ATTACHMENT, attachments), (HINGE, hinges), (SHADING_NORMAL, normals)):
        _vector_attribute(mesh, name, vectors)
    return mesh


def foliage_group(*, preview_normals=True):
    """Deform around each bud and thin whole cards by a fixed, per-card draw."""
    group = bpy.data.node_groups.new("Greyhaven · Leaf Clusters", "GeometryNodeTree")

    def socket(name, socket_type, **kwargs):
        item = group.interface.new_socket(name=name, in_out="INPUT", socket_type=socket_type)
        for key, value in kwargs.items():
            setattr(item, key, value)

    socket("Leaf clusters", "NodeSocketGeometry")
    socket("Cluster spread", "NodeSocketFloat", default_value=1.0, min_value=0.1, max_value=3.0,
           description="Scale each leaf cluster around its attachment to the shoot")
    socket("Spread variation", "NodeSocketFloat", default_value=0.0, min_value=0.0, max_value=0.9,
           description="Vary each cluster's spread by up to this fraction on either side of the base spread")
    socket("Foliage density", "NodeSocketFloat", default_value=1.0, min_value=0.0, max_value=1.0,
           description="Fraction of clusters to keep, sampled consistently across edits")
    socket("Leaf droop", "NodeSocketFloat", default_value=0.0, min_value=-math.pi / 2, max_value=math.pi / 2,
           subtype="ANGLE", description="Tilt cards down around the bud, or lift with a negative angle")
    socket("Droop variation", "NodeSocketFloat", default_value=0.0, min_value=0.0, max_value=math.pi / 2,
           subtype="ANGLE", description="Add a stable tilt in either direction around each bud")
    group.interface.new_socket(name="Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")

    def node(node_type, label, x, y, **settings):
        item = group.nodes.new(node_type)
        item.label = label
        item.location = x, y
        item.width = 180
        for key, value in settings.items():
            setattr(item, key, value)
        return item

    def attribute(name, label, x, y, data_type="FLOAT_VECTOR"):
        item = node("GeometryNodeInputNamedAttribute", label, x, y, data_type=data_type)
        item.inputs["Name"].default_value = name
        return item.outputs["Attribute"]

    def connect(source, output, target, input_socket):
        group.links.new(source.outputs[output], target.inputs[input_socket])

    controls = node("NodeGroupInput", "Leaf controls", -1030, 330)
    output = node("NodeGroupOutput", "", 880, 330)

    card_id = attribute(CARD_ID, "Stable card ID", -1030, 0, "INT")
    random = node("FunctionNodeRandomValue", "Seeded draw for each card", -810, 0, data_type="FLOAT")
    # Keep the draw below 1.0 so full density keeps every card.
    random.inputs["Max"].default_value = 0.99999994
    random.inputs["Seed"].default_value = 217
    group.links.new(card_id, random.inputs["ID"])
    compare = node("ShaderNodeMath", "Draw below foliage density", -590, 0, operation="LESS_THAN")
    connect(random, "Value", compare, 0)
    connect(controls, "Foliage density", compare, 1)
    keep = node("GeometryNodeSeparateGeometry", "Keep whole cards", -370, 330, domain="POINT")
    connect(controls, "Leaf clusters", keep, "Geometry")
    connect(compare, "Value", keep, "Selection")

    def variation(name, seed, y):
        draw = node("FunctionNodeRandomValue", f"{name} per card", -810, y, data_type="FLOAT")
        draw.inputs["Min"].default_value = -1.0
        draw.inputs["Max"].default_value = 1.0
        draw.inputs["Seed"].default_value = seed
        group.links.new(card_id, draw.inputs["ID"])
        scale = node("ShaderNodeMath", name, -590, y, operation="MULTIPLY")
        connect(draw, "Value", scale, 0)
        connect(controls, name, scale, 1)
        return scale

    spread_variation = variation("Spread variation", 419, -960)
    spread_factor = node("ShaderNodeMath", "Vary scale around base spread", -360, -930, operation="MULTIPLY_ADD")
    connect(spread_variation, "Value", spread_factor, 0)
    connect(controls, "Cluster spread", spread_factor, 1)
    connect(controls, "Cluster spread", spread_factor, 2)

    droop_variation = variation("Droop variation", 601, -1300)
    droop_angle = node("ShaderNodeMath", "Vary tilt around base droop", -360, -1270, operation="ADD")
    connect(controls, "Leaf droop", droop_angle, 0)
    connect(droop_variation, "Value", droop_angle, 1)

    position = node("GeometryNodeInputPosition", "Card vertex", -1030, -315)
    bud = attribute(ATTACHMENT, "Bud attachment", -1030, -470)
    relative = node("ShaderNodeVectorMath", "Position relative to bud", -810, -315, operation="SUBTRACT")
    connect(position, "Position", relative, 0)
    group.links.new(bud, relative.inputs[1])

    spread = node("ShaderNodeVectorMath", "Scale around bud", -590, -315, operation="SCALE")
    connect(relative, "Vector", spread, 0)
    connect(spread_factor, "Value", spread, "Scale")

    hinge = attribute(HINGE, "Card hinge across the bud", -590, -610)
    tilt = node("ShaderNodeVectorRotate", "Tilt around bud", -370, -315, rotation_type="AXIS_ANGLE")
    connect(spread, "Vector", tilt, "Vector")
    group.links.new(hinge, tilt.inputs["Axis"])
    connect(droop_angle, "Value", tilt, "Angle")

    offset = node("ShaderNodeVectorMath", "Displacement from original card", -150, -315, operation="SUBTRACT")
    connect(tilt, "Vector", offset, 0)
    connect(relative, "Vector", offset, 1)
    deform = node("GeometryNodeSetPosition", "Apply leaf spread and droop", 90, 330)
    connect(keep, "Selection", deform, "Geometry")
    connect(offset, "Vector", deform, "Offset")

    if not preview_normals:
        connect(deform, "Geometry", output, "Geometry")
        return group

    shading = attribute(SHADING_NORMAL, "Authored crown normal", -370, -680)
    tilt_normal = node("ShaderNodeVectorRotate", "Rotate the authored normal", 90, -420, rotation_type="AXIS_ANGLE")
    group.links.new(shading, tilt_normal.inputs["Vector"])
    group.links.new(hinge, tilt_normal.inputs["Axis"])
    connect(droop_angle, "Value", tilt_normal, "Angle")
    set_normal = node("GeometryNodeSetMeshNormal", "Carry shading through crown edits", 440, 330, mode="TANGENT_SPACE")
    connect(deform, "Geometry", set_normal, "Mesh")
    connect(tilt_normal, "Vector", set_normal, "Custom Normal")
    connect(set_normal, "Mesh", output, "Geometry")
    return group


def evaluate_foliage(cards, settings):
    """Run the live node graph on the card corners and three frame points.

    The kit shades the edited crown and rebuilds its distance levels downstream.
    """
    vertices, ids, points, attachments, hinges = [], [], [], [], []
    for card in cards:
        origin, across, along = card["frame"]
        attachment, hinge = _attachment_frame(card)
        positions = [origin, origin + across, origin + along, *card["corners"]]
        vertices.extend(positions)
        ids.extend([card["id"]] * len(positions))
        points.extend(range(len(positions)))
        attachments.extend([attachment] * len(positions))
        hinges.extend([hinge] * len(positions))
    mesh = bpy.data.meshes.new("Greyhaven foliage input")
    mesh.from_pydata(vertices, [], [])
    _integer_attribute(mesh, CARD_ID, ids)
    _integer_attribute(mesh, CARD_POINT, points)
    _vector_attribute(mesh, ATTACHMENT, attachments)
    _vector_attribute(mesh, HINGE, hinges)
    obj = bpy.data.objects.new("Greyhaven foliage input", mesh)
    group = foliage_group(preview_normals=False)
    bpy.context.scene.collection.objects.link(obj)
    try:
        modifier = obj.modifiers.new("Foliage at buds", "NODES")
        modifier.node_group = group
        for socket in group.interface.items_tree:
            if socket.item_type == "SOCKET" and socket.in_out == "INPUT" and socket.name in FOLIAGE_SOCKETS.values():
                modifier.properties.inputs[socket.identifier]["value"] = settings[socket.name]
        obj.update_tag()
        evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        result = evaluated.to_mesh()
        try:
            by_card = {}
            if len(result.vertices):
                for vertex, card, point in zip(result.vertices, result.attributes[CARD_ID].data,
                                               result.attributes[CARD_POINT].data, strict=True):
                    by_card.setdefault(card.value, {})[point.value] = vertex.co.copy()
        finally:
            evaluated.to_mesh_clear()
    finally:
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(mesh)
        bpy.data.node_groups.remove(group)

    edited = []
    for card in cards:
        positions = by_card.get(card["id"])
        if positions is not None:
            size = len(card["corners"])
            origin, right, tip, *corners = (positions[i] for i in range(size + 3))
            attachment, _hinge = _attachment_frame(card)
            edited.append({**card, "frame": (origin, right - origin, tip - origin),
                           "corners": corners, "attachment": attachment})
    return edited
