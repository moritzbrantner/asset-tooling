"""Shape the crown of the assembled tree with a shared, height-dependent deformation."""

import bpy
import numpy


CROWN_SOCKETS = {
    "startsAt": "Crown starts at",
    "shiftX": "Crown shift X",
    "shiftY": "Crown shift Y",
    "width": "Crown width",
}


def crown_socket_values(shape):
    return {CROWN_SOCKETS[key]: value for key, value in shape.items()}


def crown_group():
    group = bpy.data.node_groups.new("Tree · Crown shape", "GeometryNodeTree")
    group.interface.new_socket(name="Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
    group.interface.new_socket(name="Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")

    def control(name, description, initial, minimum, maximum, subtype="NONE"):
        socket = group.interface.new_socket(name=name, in_out="INPUT", socket_type="NodeSocketFloat")
        socket.description = description
        socket.default_value = initial
        socket.min_value = minimum
        socket.max_value = maximum
        socket.subtype = subtype

    control("Reference height", "Height of the grown tree above the ground in local coordinates", 12.0, .1, 150.0,
            "DISTANCE")
    control("Crown starts at", "Leave positions below this fraction of the tree height fixed", .18, 0.0, .9, "FACTOR")
    control("Crown shift X", "Shift the top of the tree along local X", 0.0, -20.0, 20.0, "DISTANCE")
    control("Crown shift Y", "Shift the top of the tree along local Y", 0.0, -20.0, 20.0, "DISTANCE")
    control("Crown width", "Scale the horizontal radius at the top of the tree", 1.0, .5, 1.7)

    def node(node_type, label, xy, **settings):
        created = group.nodes.new(node_type)
        created.label = label
        created.location = xy
        created.width = 185
        created.select = False
        for key, value in settings.items():
            setattr(created, key, value)
        return created

    def connect(source, output, target, input_socket):
        group.links.new(source.outputs[output], target.inputs[input_socket])

    inputs = node("NodeGroupInput", "", (-940, 240))
    position = node("GeometryNodeInputPosition", "Tree-local coordinates", (-940, -30))
    xyz = node("ShaderNodeSeparateXYZ", "", (-720, -30))
    connect(position, "Position", xyz, "Vector")
    # f(z) ramps with zero slope at both ends, keeping the trunk and roots
    # stationary below the start and sharing exactly one map across materials.
    height = node("ShaderNodeMath", "Fraction of tree height", (-495, -30), operation="DIVIDE")
    connect(xyz, "Z", height, 0)
    connect(inputs, "Reference height", height, 1)
    falloff = node("ShaderNodeMapRange", "Smooth ramp into upper crown", (-265, -30),
                   interpolation_type="SMOOTHSTEP", clamp=True)
    connect(height, "Value", falloff, "Value")
    connect(inputs, "Crown starts at", falloff, "From Min")

    xy = node("ShaderNodeCombineXYZ", "Horizontal position", (-495, -275))
    connect(xyz, "X", xy, "X")
    connect(xyz, "Y", xy, "Y")
    delta = node("ShaderNodeMath", "Width change from original", (-720, -440), operation="SUBTRACT")
    delta.inputs[1].default_value = 1.0
    connect(inputs, "Crown width", delta, 0)
    stretch = node("ShaderNodeVectorMath", "Expand or narrow the crown", (-265, -320), operation="SCALE")
    connect(xy, "Vector", stretch, 0)
    connect(delta, "Value", stretch, "Scale")

    lean = node("ShaderNodeCombineXYZ", "Crown shift in local metres", (-265, 290))
    connect(inputs, "Crown shift X", lean, "X")
    connect(inputs, "Crown shift Y", lean, "Y")
    displacement = node("ShaderNodeVectorMath", "Combine shift and width", (-25, 30), operation="ADD")
    connect(lean, "Vector", displacement, 0)
    connect(stretch, "Vector", displacement, 1)
    apply_falloff = node("ShaderNodeVectorMath", "Apply the height ramp", (200, 30), operation="SCALE")
    connect(displacement, "Vector", apply_falloff, 0)
    connect(falloff, "Result", apply_falloff, "Scale")

    deform = node("GeometryNodeSetPosition", "Deform wood and foliage together", (430, 240))
    connect(inputs, "Geometry", deform, "Geometry")
    connect(apply_falloff, "Vector", deform, "Offset")
    output = node("NodeGroupOutput", "", (680, 240))
    connect(deform, "Geometry", output, "Geometry")
    return group


def evaluate_crown_points(points, shape, height):
    """Evaluate the same node group on growth positions before building bark and foliage."""
    data = bpy.data.meshes.new("Crown samples")
    obj = bpy.data.objects.new("Crown samples", data)
    graph = crown_group()
    try:
        data.vertices.add(len(points))
        data.vertices.foreach_set("co", numpy.asarray(points, dtype=numpy.float32).ravel())
        data.update()
        bpy.context.scene.collection.objects.link(obj)
        modifier = obj.modifiers.new("Crown shape", "NODES")
        modifier.node_group = graph
        values = {**crown_socket_values(shape), "Reference height": height}
        for item in graph.interface.items_tree:
            if item.in_out == "INPUT" and item.name in values:
                modifier.properties.inputs[item.identifier]["value"] = values[item.name]
        obj.update_tag()
        mesh = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
        samples = numpy.empty(len(points) * 3, dtype=numpy.float32)
        mesh.vertices.foreach_get("co", samples)
        return samples.reshape((-1, 3)).astype(numpy.float64)
    finally:
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(data)
        bpy.data.node_groups.remove(graph)


def shape_growth(start, end, directions, buds, scars, shape, height):
    """Move the skeleton, bud frames and old scar anchors through one crown field."""
    # Evaluate direction vectors by central differences on the same field.
    # Use centimetre samples to avoid cancellation at tree-scale coordinates.
    def samples(anchors, vectors):
        return (anchors - 0.02 * vectors, anchors + 0.02 * vectors)

    scar_anchors = numpy.asarray([scar["at"] for scar in scars]).reshape((-1, 3))
    scar_directions = numpy.asarray([scar["dir"] for scar in scars]).reshape((-1, 3))
    groups = (start, end, *samples(end, directions), *samples(end, buds), scar_anchors,
              *samples(scar_anchors, scar_directions))
    points = evaluate_crown_points(numpy.concatenate(groups), shape, height)
    start, end, direction_a, direction_b, bud_a, bud_b, scar_at, scar_a, scar_b = numpy.split(
        points, numpy.cumsum([len(group) for group in groups[:-1]]))

    def direction(a, b):
        displacement = b - a
        length = numpy.linalg.norm(displacement, axis=1, keepdims=True)
        return numpy.divide(displacement, length, out=numpy.zeros_like(displacement), where=length > 0)

    scars = [dict(scar, at=at, dir=axis) for scar, at, axis in zip(scars, scar_at, direction(scar_a, scar_b))]
    return start, end, direction(direction_a, direction_b), direction(bud_a, bud_b), scars
