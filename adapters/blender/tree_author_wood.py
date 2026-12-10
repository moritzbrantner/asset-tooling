"""Editable Geometry Nodes sweep for the seasonal tree's wood and twig splines."""

import bpy


PROFILE_U = "_Bark turn"
PROFILE_POSITION = "_Bark profile position"
AXIS_LENGTH = "_Bark distance"


def _node(group, kind, label, x, y):
    node = group.nodes.new(kind)
    node.label = label
    node.location = (x, y)
    node.width = 175
    return node


def _socket(group, name, kind, description, default=None, limits=None, direction="INPUT"):
    socket = group.interface.new_socket(name=name, in_out=direction, socket_type=kind)
    socket.description = description
    if default is not None:
        socket.default_value = default
    if limits is not None:
        socket.min_value, socket.max_value = limits


def _math(group, operation, label, x, y, left, right):
    node = _node(group, "ShaderNodeMath", label, x, y)
    node.operation = operation
    for socket, operand in zip(node.inputs, (left, right)):
        if isinstance(operand, (int, float)):
            socket.default_value = operand
        else:
            group.links.new(operand, socket)
    return node.outputs[0]


def _attribute(group, name, x, y, data_type="FLOAT"):
    node = _node(group, "GeometryNodeInputNamedAttribute", name, x, y)
    node.data_type = data_type
    node.inputs["Name"].default_value = name
    return node.outputs["Attribute"]


def _store(group, label, x, y, geometry, value, name, domain="POINT", data_type="FLOAT"):
    node = _node(group, "GeometryNodeStoreNamedAttribute", label, x, y)
    node.data_type = data_type
    node.domain = domain
    node.inputs["Name"].default_value = name
    group.links.new(geometry, node.inputs["Geometry"])
    group.links.new(value, node.inputs["Value"])
    return node.outputs["Geometry"]


def _scale_radius(group, geometry, radius, thickness, label, y):
    scaled = _math(group, "MULTIPLY", label, -710, y - 100, radius, thickness)
    node = _node(group, "GeometryNodeSetCurveRadius", label, -480, y)
    group.links.new(geometry, node.inputs["Curve"])
    group.links.new(scaled, node.inputs["Radius"])
    return node.outputs["Curve"]


def _bark_uv_group():
    group = bpy.data.node_groups.new("Tree · Bark UVs", "GeometryNodeTree")
    _socket(group, "Mesh", "NodeSocketGeometry", "Swept branch mesh")
    _socket(group, "Profile sides", "NodeSocketInt", "Number of points around the sweep profile", 7, (3, 32))
    _socket(group, "Mesh", "NodeSocketGeometry", "Mesh with a corner-domain UVMap", direction="OUTPUT")
    source = _node(group, "NodeGroupInput", "Swept wood", -990, 410).outputs
    turn = _attribute(group, PROFILE_U, -990, 80)
    length = _attribute(group, AXIS_LENGTH, -20, -330)

    # The only side face made wholly of the first and last profile columns crosses the seam.
    # Its first-column corners take U=1 so interpolation never spans the whole texture there.
    first = _math(group, "LESS_THAN", "First profile column", -760, 80, turn, 0.0001)
    step = _math(group, "DIVIDE", "Profile spacing", -760, -175, 1.5, source["Profile sides"])
    threshold = _math(group, "SUBTRACT", "Last column threshold", -540, -175, 1.0, step)
    last = _math(group, "GREATER_THAN", "Last profile column", -320, -175, turn, threshold)
    seam_column = _math(group, "MAXIMUM", "Columns bordering seam", -100, 100, first, last)
    point_column = _node(group, "GeometryNodeFieldOnDomain", "Evaluate seam on points", 130, -110)
    point_column.domain = "POINT"
    group.links.new(seam_column, point_column.inputs["Value"])
    average = _node(group, "GeometryNodeFieldOnDomain", "Share of seam corners", 130, 150)
    average.domain = "FACE"
    group.links.new(point_column.outputs["Value"], average.inputs["Value"])
    seam_face = _math(group, "GREATER_THAN", "Face crosses seam", 350, 100, average.outputs["Value"], 0.75)
    wrap = _math(group, "MULTIPLY", "Wrap first column on seam", 570, 100, first, seam_face)
    u = _math(group, "ADD", "Circumference", 790, 100, turn, wrap)
    uv = _node(group, "ShaderNodeCombineXYZ", "Around and along the branch", 1010, 100)
    group.links.new(u, uv.inputs["X"])
    group.links.new(length, uv.inputs["Y"])
    # Curve to Mesh marks its generated caps as sharp faces. They use planar profile UVs.
    cap = _attribute(group, "sharp_face", 1010, -180, "BOOLEAN")
    cap_uv = _attribute(group, PROFILE_POSITION, 1010, -400, "FLOAT_VECTOR")
    mapping = _node(group, "GeometryNodeSwitch", "Planar UVs on caps", 1230, 100)
    mapping.input_type = "VECTOR"
    group.links.new(cap, mapping.inputs["Switch"])
    group.links.new(uv.outputs["Vector"], mapping.inputs["False"])
    group.links.new(cap_uv, mapping.inputs["True"])
    mesh = _store(group, "Bark UVMap", 1450, 410, source["Mesh"], mapping.outputs["Output"], "UVMap", "CORNER", "FLOAT2")
    sink = _node(group, "NodeGroupOutput", "Texture-ready mesh", 1670, 410)
    group.links.new(mesh, sink.inputs["Mesh"])
    return group


def wood_group():
    """Sweep editable splines with per-point taper, and assign material and bark UVs."""
    group = bpy.data.node_groups.new("Tree · Wood and twigs", "GeometryNodeTree")
    _socket(group, "Axes", "NodeSocketGeometry", "Trunk, roots, and structural branch splines")
    _socket(group, "Twigs", "NodeSocketGeometry", "Fine twig splines")
    _socket(group, "Bark", "NodeSocketMaterial", "Material shared by branches and twigs")
    _socket(group, "Wood thickness", "NodeSocketFloat", "Multiply the point radii on the structural axes", 1.0, (0.01, 4.0))
    _socket(group, "Twig thickness", "NodeSocketFloat", "Multiply the point radii on the fine twigs", 1.0, (0.01, 4.0))
    _socket(group, "Smooth branches", "NodeSocketBool", "Interpolate a curve through the existing control points", True)
    _socket(group, "Spline resolution", "NodeSocketInt", "Smooth sweep segments per span between control points", 5, (1, 16))
    _socket(group, "Profile sides", "NodeSocketInt", "Number of sides around each branch section", 7, (3, 32))
    _socket(group, "Geometry", "NodeSocketGeometry", "Textured wood and twig mesh", direction="OUTPUT")
    source = _node(group, "NodeGroupInput", "Seasonal axes and twig curves", -1180, 370).outputs
    radius = _node(group, "GeometryNodeInputRadius", "Seasonal point radius", -940, -100).outputs["Radius"]
    axes = _scale_radius(group, source["Axes"], radius, source["Wood thickness"], "Scale structural axes", 370)
    twigs = _scale_radius(group, source["Twigs"], radius, source["Twig thickness"], "Scale fine twigs", 20)
    join = _node(group, "GeometryNodeJoinGeometry", "Join the curve sets", -260, 370)
    group.links.new(axes, join.inputs["Geometry"])
    group.links.new(twigs, join.inputs["Geometry"])
    spline = _node(group, "GeometryNodeCurveSplineType", "Round through each knot", -40, 370)
    spline.spline_type = "CATMULL_ROM"
    group.links.new(join.outputs["Geometry"], spline.inputs["Curve"])
    group.links.new(source["Smooth branches"], spline.inputs["Selection"])
    resolution = _node(group, "GeometryNodeSetSplineResolution", "Segments per span", 180, 370)
    group.links.new(spline.outputs["Curve"], resolution.inputs["Curve"])
    group.links.new(source["Spline resolution"], resolution.inputs["Resolution"])
    evaluated = _node(group, "GeometryNodeResampleCurve", "Keep all evaluated knots", 400, 370)
    evaluated.inputs["Mode"].default_value = "Evaluated"
    group.links.new(resolution.outputs["Curve"], evaluated.inputs["Curve"])
    parameter = _node(group, "GeometryNodeSplineParameter", "Bark distance in metres", 400, 60)
    flow = _store(group, "Mark distance along each axis", 620, 370, evaluated.outputs["Curve"], parameter.outputs["Length"], AXIS_LENGTH)

    circle = _node(group, "GeometryNodeCurvePrimitiveCircle", "Unit bark profile", 180, -290)
    circle.inputs["Radius"].default_value = 1.0
    group.links.new(source["Profile sides"], circle.inputs["Resolution"])
    point_index = _node(group, "GeometryNodeInputIndex", "Profile point index", 180, -560).outputs["Index"]
    turn = _math(group, "DIVIDE", "Fraction of a turn", 400, -555, point_index, source["Profile sides"])
    profile = _store(group, "Mark turns around the profile", 620, -290, circle.outputs["Curve"], turn, PROFILE_U)
    profile_position = _node(group, "GeometryNodeInputPosition", "Unit profile position", 620, -570).outputs["Position"]
    profile = _store(group, "Planar coordinates for end caps", 850, -290, profile, profile_position, PROFILE_POSITION,
                     data_type="FLOAT_VECTOR")
    sweep = _node(group, "GeometryNodeCurveToMesh", "Sweep and cap the tapered branches", 850, 370)
    sweep.inputs["Fill Caps"].default_value = True
    group.links.new(flow, sweep.inputs["Curve"])
    group.links.new(profile, sweep.inputs["Profile Curve"])
    group.links.new(radius, sweep.inputs["Scale"])

    uv = _node(group, "GeometryNodeGroup", "Unwrap the bark", 1070, 370)
    uv.node_tree = _bark_uv_group()
    group.links.new(sweep.outputs["Mesh"], uv.inputs["Mesh"])
    group.links.new(source["Profile sides"], uv.inputs["Profile sides"])
    material = _node(group, "GeometryNodeSetMaterial", "Assign bark", 1290, 370)
    group.links.new(uv.outputs["Mesh"], material.inputs["Geometry"])
    group.links.new(source["Bark"], material.inputs["Material"])
    sink = _node(group, "NodeGroupOutput", "Finished wood", 1510, 370)
    group.links.new(material.outputs["Geometry"], sink.inputs["Geometry"])
    return group
