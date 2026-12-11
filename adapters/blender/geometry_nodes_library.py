"""The reviewed Geometry Nodes library (Decision 5.1.i1101, asset-tooling#1101, docs/geometry-nodes.md).

This file is the library. Its node groups are real Geometry Nodes trees, built here through bpy so that a change to
a group is a reviewable text diff and the library's identity is this file's SHA-256 (the library digest every
receipt and cache key records). `build_library()` adds every group to the current Blender session; the producer's
runner (geometry_nodes.py) then reads each group's interface from Blender itself and runs one group per step.

To inspect or reshape the groups in a live Blender (Decision 5.1.7), run this file there and call `build_library()`,
or write a library .blend with `bun scripts/geometry-nodes.ts library --blend <file>`. A change found interactively
goes back into this file, which stays the reproducible library.

Group rules, checked by test/blender/recipes/geometry-nodes.test.ts:
- every group has a description, and every interface socket a unique name and a description;
- inputs are geometry or single values of the supported socket types (float, integer, boolean, vector, colour,
  string); outputs are geometry;
- no group reads files, objects, collections, images, the scene frame or the network.
"""

from __future__ import annotations

import bpy

LIBRARY_ID = "asset-tooling.geometry-nodes"
# Bump when the same group name and inputs would build different geometry; the digest changes with any edit anyway.
LIBRARY_VERSION = 1

SCATTER_ON_SURFACE = "Scatter on Surface"
CURVE_TO_MESH = "Curve to Mesh"
BOOLEAN_CUT = "Boolean Cut"
GROUPS = (SCATTER_ON_SURFACE, CURVE_TO_MESH, BOOLEAN_CUT)

INT_MAX = 2147483647


def _socket(tree, name, in_out, socket_type, description, default=None, minimum=None, maximum=None, subtype=None):
    socket = tree.interface.new_socket(name, in_out=in_out, socket_type=socket_type)
    socket.description = description
    if subtype is not None:
        socket.subtype = subtype
    if minimum is not None:
        socket.min_value = minimum
    if maximum is not None:
        socket.max_value = maximum
    if default is not None:
        socket.default_value = default
    return socket


def _tree(name, description):
    if name in bpy.data.node_groups:
        raise RuntimeError(f"the library group {name!r} already exists in this session")
    tree = bpy.data.node_groups.new(name, "GeometryNodeTree")
    tree.description = description
    tree.is_modifier = True
    return tree


def _node(tree, kind, location, label=None, **properties):
    node = tree.nodes.new(kind)
    node.location = location
    if label:
        node.label = label
    for key, value in properties.items():
        setattr(node, key, value)
    return node


def _link(tree, output, input):
    tree.links.new(output, input)


def build_scatter_on_surface():
    tree = _tree(
        SCATTER_ON_SURFACE,
        "Scatter points over a mesh surface at a density, seeded. Points come out as a point cloud carrying each "
        "point's surface normal (`surface_normal`); Instances places the optional Instance geometry on every point, "
        "aligned to the surface when asked.",
    )
    _socket(tree, "Surface", "INPUT", "NodeSocketGeometry", "The mesh whose faces receive the points.")
    _socket(tree, "Density", "INPUT", "NodeSocketFloat", "Points per square metre of surface.", 10.0, 0.0, 10000.0)
    _socket(tree, "Seed", "INPUT", "NodeSocketInt", "Random seed: another seed places the points elsewhere.", 0, 0, INT_MAX)
    _socket(tree, "Instance", "INPUT", "NodeSocketGeometry", "Geometry placed on every point in Instances (optional).")
    _socket(tree, "Instance Scale", "INPUT", "NodeSocketFloat", "Uniform scale of every instance.", 1.0, 0.0, 1000.0)
    _socket(tree, "Align to Normal", "INPUT", "NodeSocketBool", "Rotate each instance so its +Z follows the surface normal.", True)
    _socket(tree, "Points", "OUTPUT", "NodeSocketGeometry", "The scattered points (a point cloud with `surface_normal`).")
    _socket(tree, "Instances", "OUTPUT", "NodeSocketGeometry", "Instance placed on every point (instances).")

    group_in = _node(tree, "NodeGroupInput", (-900, 0))
    group_out = _node(tree, "NodeGroupOutput", (700, 0))
    distribute = _node(tree, "GeometryNodeDistributePointsOnFaces", (-600, 100), distribute_method="RANDOM")
    _link(tree, group_in.outputs["Surface"], distribute.inputs["Mesh"])
    _link(tree, group_in.outputs["Density"], distribute.inputs["Density"])
    _link(tree, group_in.outputs["Seed"], distribute.inputs["Seed"])

    store = _node(tree, "GeometryNodeStoreNamedAttribute", (-300, 150), label="surface_normal",
                  data_type="FLOAT_VECTOR", domain="POINT")
    store.inputs["Name"].default_value = "surface_normal"
    _link(tree, distribute.outputs["Points"], store.inputs["Geometry"])
    _link(tree, distribute.outputs["Normal"], store.inputs["Value"])
    _link(tree, store.outputs["Geometry"], group_out.inputs["Points"])

    align = _node(tree, "GeometryNodeSwitch", (-300, -150), label="Rotation", input_type="ROTATION")
    _link(tree, group_in.outputs["Align to Normal"], align.inputs["Switch"])
    _link(tree, distribute.outputs["Rotation"], align.inputs["True"])

    scale = _node(tree, "ShaderNodeCombineXYZ", (-300, -350), label="Uniform scale")
    for axis in ("X", "Y", "Z"):
        _link(tree, group_in.outputs["Instance Scale"], scale.inputs[axis])

    instance = _node(tree, "GeometryNodeInstanceOnPoints", (200, -100))
    _link(tree, store.outputs["Geometry"], instance.inputs["Points"])
    _link(tree, group_in.outputs["Instance"], instance.inputs["Instance"])
    _link(tree, align.outputs["Output"], instance.inputs["Rotation"])
    _link(tree, scale.outputs["Vector"], instance.inputs["Scale"])
    _link(tree, instance.outputs["Instances"], group_out.inputs["Instances"])
    return tree


def build_curve_to_mesh():
    tree = _tree(
        CURVE_TO_MESH,
        "Sweep a round profile along every spline of a curve into a smooth-shaded tube mesh, with UVs: U runs along "
        "the curve and V around the profile (`UVMap`).",
    )
    _socket(tree, "Curve", "INPUT", "NodeSocketGeometry", "The curves to sweep along.")
    _socket(tree, "Radius", "INPUT", "NodeSocketFloat", "Tube radius in metres.", 0.1, 0.001, 100.0, "DISTANCE")
    _socket(tree, "Resolution", "INPUT", "NodeSocketInt", "Vertices around the profile.", 8, 3, 256)
    _socket(tree, "Fill Caps", "INPUT", "NodeSocketBool", "Close the ends of open splines.", False)
    _socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The swept tube mesh.")

    group_in = _node(tree, "NodeGroupInput", (-1100, 0))
    group_out = _node(tree, "NodeGroupOutput", (1300, 0))

    # U: the curve's length factor, and whether its spline is closed, on the curve's points.
    along = _node(tree, "GeometryNodeCaptureAttribute", (-800, 200), label="U along the curve", domain="POINT")
    along.capture_items.new("FLOAT", "U")
    along.capture_items.new("BOOLEAN", "Closed")
    _link(tree, group_in.outputs["Curve"], along.inputs["Geometry"])
    along_factor = _node(tree, "GeometryNodeSplineParameter", (-1050, 300))
    _link(tree, along_factor.outputs["Factor"], along.inputs["U"])
    closed = _node(tree, "GeometryNodeInputSplineCyclic", (-1050, 150))
    _link(tree, closed.outputs["Cyclic"], along.inputs["Closed"])

    # V: the profile circle's factor.
    circle = _node(tree, "GeometryNodeCurvePrimitiveCircle", (-1050, -250), mode="RADIUS")
    _link(tree, group_in.outputs["Resolution"], circle.inputs["Resolution"])
    _link(tree, group_in.outputs["Radius"], circle.inputs["Radius"])
    around = _node(tree, "GeometryNodeCaptureAttribute", (-800, -250), label="V around the profile", domain="POINT")
    around.capture_items.new("FLOAT", "V")
    _link(tree, circle.outputs["Curve"], around.inputs["Geometry"])
    around_factor = _node(tree, "GeometryNodeSplineParameter", (-1050, -450))
    _link(tree, around_factor.outputs["Factor"], around.inputs["V"])

    sweep = _node(tree, "GeometryNodeCurveToMesh", (-500, 0))
    _link(tree, along.outputs["Geometry"], sweep.inputs["Curve"])
    _link(tree, around.outputs["Geometry"], sweep.inputs["Profile Curve"])
    _link(tree, group_in.outputs["Fill Caps"], sweep.inputs["Fill Caps"])

    # A face that wraps around a closed loop (the profile's seam, a closed curve's last segment) has corners at 0
    # beside corners near 1; those corners take 1 instead, so the texture does not run backwards across the face. A
    # corner is a wrapping one when it lies further below its face's mean than half a segment can: a quarter for U
    # (no segment of a closed curve is longer than half of it), three quarters of a segment for V.
    def unwrap(value, threshold, gate, y):
        mean = _node(tree, "GeometryNodeFieldOnDomain", (-250, y), label="Face mean", domain="FACE", data_type="FLOAT")
        _link(tree, value, mean.inputs[0])
        below = _node(tree, "ShaderNodeMath", (-50, y), operation="SUBTRACT")
        _link(tree, mean.outputs[0], below.inputs[0])
        _link(tree, value, below.inputs[1])
        wraps = _node(tree, "FunctionNodeCompare", (150, y), data_type="FLOAT", operation="GREATER_THAN")
        _link(tree, below.outputs[0], wraps.inputs["A"])
        _link(tree, threshold, wraps.inputs["B"])
        if gate is not None:
            gated = _node(tree, "FunctionNodeBooleanMath", (350, y), operation="AND")
            _link(tree, wraps.outputs["Result"], gated.inputs[0])
            _link(tree, gate, gated.inputs[1])
            wraps = gated
        lifted = _node(tree, "ShaderNodeMath", (550, y), operation="ADD")
        _link(tree, value, lifted.inputs[0])
        _link(tree, wraps.outputs[0], lifted.inputs[1])
        return lifted.outputs[0]

    quarter = _node(tree, "ShaderNodeValue", (-250, 400), label="A quarter")
    quarter.outputs[0].default_value = 0.25
    segment = _node(tree, "ShaderNodeMath", (-250, -650), label="Three quarters of a profile segment", operation="DIVIDE")
    segment.inputs[0].default_value = 0.75
    _link(tree, group_in.outputs["Resolution"], segment.inputs[1])
    u = unwrap(along.outputs["U"], quarter.outputs[0], along.outputs["Closed"], 300)
    v = unwrap(around.outputs["V"], segment.outputs[0], None, -450)

    uv = _node(tree, "ShaderNodeCombineXYZ", (750, -200), label="UV")
    _link(tree, u, uv.inputs["X"])
    _link(tree, v, uv.inputs["Y"])
    store = _node(tree, "GeometryNodeStoreNamedAttribute", (950, 0), label="UVMap", data_type="FLOAT2", domain="CORNER")
    store.inputs["Name"].default_value = "UVMap"
    _link(tree, sweep.outputs["Mesh"], store.inputs["Geometry"])
    _link(tree, uv.outputs["Vector"], store.inputs["Value"])

    smooth = _node(tree, "GeometryNodeSetShadeSmooth", (1150, 0), domain="FACE")
    smooth.inputs["Shade Smooth"].default_value = True
    _link(tree, store.outputs["Geometry"], smooth.inputs["Mesh"])
    _link(tree, smooth.outputs["Mesh"], group_out.inputs["Mesh"])
    return tree


def build_boolean_cut():
    tree = _tree(
        BOOLEAN_CUT,
        "Cut the Cutter's volume out of the Mesh (an exact boolean difference). The result keeps the Mesh's "
        "materials and UVs and takes the Cutter's materials on the cut faces.",
    )
    _socket(tree, "Mesh", "INPUT", "NodeSocketGeometry", "The closed mesh to cut.")
    _socket(tree, "Cutter", "INPUT", "NodeSocketGeometry", "The closed mesh whose volume is removed.")
    _socket(tree, "Hole Tolerant", "INPUT", "NodeSocketBool", "Tolerate meshes that are not closed, more slowly.", False)
    _socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The Mesh without the Cutter's volume.")

    group_in = _node(tree, "NodeGroupInput", (-500, 0))
    group_out = _node(tree, "NodeGroupOutput", (300, 0))
    boolean = _node(tree, "GeometryNodeMeshBoolean", (-100, 0), operation="DIFFERENCE", solver="EXACT")
    _link(tree, group_in.outputs["Mesh"], boolean.inputs["Mesh 1"])
    _link(tree, group_in.outputs["Cutter"], boolean.inputs["Mesh 2"])
    _link(tree, group_in.outputs["Hole Tolerant"], boolean.inputs["Hole Tolerant"])
    _link(tree, boolean.outputs["Mesh"], group_out.inputs["Mesh"])
    return tree


def build_library():
    """Add every library group to the current session; returns them by name, in GROUPS order."""
    trees = {tree.name: tree for tree in (build_scatter_on_surface(), build_curve_to_mesh(), build_boolean_cut())}
    if tuple(trees) != GROUPS:
        raise RuntimeError(f"the library built {tuple(trees)}, expected {GROUPS}")
    return trees


if __name__ == "__main__":
    # `blender --background --factory-startup --python geometry_nodes_library.py -- --save <file.blend>`: the library
    # as a .blend to open and inspect (scripts/geometry-nodes.ts library --blend). Not part of any run's identity.
    import sys

    arguments = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if len(arguments) != 2 or arguments[0] != "--save":
        raise SystemExit("usage: geometry_nodes_library.py -- --save <file.blend>")
    for tree in build_library().values():
        tree.use_fake_user = True
    bpy.ops.wm.save_as_mainfile(filepath=arguments[1], compress=True)
