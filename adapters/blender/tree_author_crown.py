"""Shape the crown of the assembled tree with a shared, height-dependent deformation."""

import bpy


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
