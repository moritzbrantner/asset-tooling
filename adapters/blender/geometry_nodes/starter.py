"""The starter family of the reviewed Geometry Nodes library (Decision 5.1.i1101, docs/geometry-nodes.md#starter-groups).

The groups Procgen Studio's Geometry project starts from: scatter on a surface, curve to mesh, a boolean cut, a spiral,
points to a curve and instances on points. The tree helpers come from the library's core (`build(core)`).
"""

from __future__ import annotations

FAMILY = "starter"
c = None  # the core module's namespace, set by build()

SCATTER_ON_SURFACE = "Scatter on Surface"
CURVE_TO_MESH = "Curve to Mesh"
BOOLEAN_CUT = "Boolean Cut"
SPIRAL = "Spiral"
POINTS_TO_CURVE = "Points to Curve"
INSTANCE_ON_POINTS = "Instance on Points"
GROUPS = (SCATTER_ON_SURFACE, CURVE_TO_MESH, BOOLEAN_CUT, SPIRAL, POINTS_TO_CURVE, INSTANCE_ON_POINTS)

# The geometry kind every geometry socket takes (inputs) or gives (outputs), reviewed here because a Blender geometry
# socket carries any component. `mesh`, `curve`, `points` (a point cloud) and `instances` name one component; `any`
# takes or gives every component. An input never declares `instances`: instances in an input GLB arrive realized as a
# mesh. The runner (geometry_nodes.py) checks this table against the interface Blender reads from each group: a
# geometry socket without a kind, a kind for a socket that does not exist or is not geometry, or an unknown kind makes
# the group unsupported. runGeometryNodeGroup rejects an input whose content is not its socket's kind before Blender
# runs, and an output that is not its socket's kind before anything is written (docs/geometry-nodes.md).
GEOMETRY_KINDS = {
    SCATTER_ON_SURFACE: {"inputs": {"Surface": "mesh", "Instance": "mesh"}, "outputs": {"Points": "points", "Instances": "instances"}},
    CURVE_TO_MESH: {"inputs": {"Curve": "curve"}, "outputs": {"Mesh": "mesh"}},
    BOOLEAN_CUT: {"inputs": {"Mesh": "mesh", "Cutter": "mesh"}, "outputs": {"Mesh": "mesh"}},
    SPIRAL: {"inputs": {}, "outputs": {"Curve": "curve"}},
    POINTS_TO_CURVE: {"inputs": {"Points": "points"}, "outputs": {"Curve": "curve"}},
    INSTANCE_ON_POINTS: {"inputs": {"Points": "points", "Instance": "mesh"}, "outputs": {"Instances": "instances", "Mesh": "mesh"}},
}


def build_scatter_on_surface():
    tree = c.tree(
        SCATTER_ON_SURFACE,
        "Scatter points over a mesh surface at a density, seeded. Points come out as a point cloud carrying each "
        "point's surface normal (`surface_normal`); Instances places the optional Instance geometry on every point, "
        "aligned to the surface when asked.",
    )
    c.socket(tree, "Surface", "INPUT", "NodeSocketGeometry", "The mesh whose faces receive the points.")
    c.socket(tree, "Density", "INPUT", "NodeSocketFloat", "Points per square metre of surface.", 10.0, 0.0, 10000.0)
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "The seed: another seed places the points elsewhere.", 0, 0, c.INT_MAX)
    c.socket(tree, "Instance", "INPUT", "NodeSocketGeometry", "Geometry placed on every point in Instances (optional).")
    c.socket(tree, "Instance Scale", "INPUT", "NodeSocketFloat", "Uniform scale of every instance.", 1.0, 0.0, 1000.0)
    c.socket(tree, "Align to Normal", "INPUT", "NodeSocketBool", "Rotate each instance so its +Z follows the surface normal.", True)
    c.socket(tree, "Points", "OUTPUT", "NodeSocketGeometry", "The scattered points (a point cloud with `surface_normal`).")
    c.socket(tree, "Instances", "OUTPUT", "NodeSocketGeometry", "Instance placed on every point (instances).")

    group_in = c.node(tree, "NodeGroupInput", (-900, 0))
    group_out = c.node(tree, "NodeGroupOutput", (700, 0))
    distribute = c.node(tree, "GeometryNodeDistributePointsOnFaces", (-600, 100), distribute_method="RANDOM")
    c.link(tree, group_in.outputs["Surface"], distribute.inputs["Mesh"])
    c.link(tree, group_in.outputs["Density"], distribute.inputs["Density"])
    c.link(tree, group_in.outputs["Seed"], distribute.inputs["Seed"])

    store = c.node(tree, "GeometryNodeStoreNamedAttribute", (-300, 150), label="surface_normal",
                  data_type="FLOAT_VECTOR", domain="POINT")
    store.inputs["Name"].default_value = "surface_normal"
    c.link(tree, distribute.outputs["Points"], store.inputs["Geometry"])
    c.link(tree, distribute.outputs["Normal"], store.inputs["Value"])
    c.link(tree, store.outputs["Geometry"], group_out.inputs["Points"])

    align = c.node(tree, "GeometryNodeSwitch", (-300, -150), label="Rotation", input_type="ROTATION")
    c.link(tree, group_in.outputs["Align to Normal"], align.inputs["Switch"])
    c.link(tree, distribute.outputs["Rotation"], align.inputs["True"])

    scale = c.node(tree, "ShaderNodeCombineXYZ", (-300, -350), label="Uniform scale")
    for axis in ("X", "Y", "Z"):
        c.link(tree, group_in.outputs["Instance Scale"], scale.inputs[axis])

    instance = c.node(tree, "GeometryNodeInstanceOnPoints", (200, -100))
    c.link(tree, store.outputs["Geometry"], instance.inputs["Points"])
    c.link(tree, group_in.outputs["Instance"], instance.inputs["Instance"])
    c.link(tree, align.outputs["Output"], instance.inputs["Rotation"])
    c.link(tree, scale.outputs["Vector"], instance.inputs["Scale"])
    c.link(tree, instance.outputs["Instances"], group_out.inputs["Instances"])
    return tree


def build_curve_to_mesh():
    tree = c.tree(
        CURVE_TO_MESH,
        "Sweep a round profile along every spline of a curve into a smooth-shaded tube mesh, with UVs: U runs along "
        "the curve and V around the profile (`UVMap`).",
    )
    c.socket(tree, "Curve", "INPUT", "NodeSocketGeometry", "The curves to sweep along.")
    c.socket(tree, "Radius", "INPUT", "NodeSocketFloat", "Tube radius in metres.", 0.1, 0.001, 100.0, "DISTANCE")
    c.socket(tree, "Resolution", "INPUT", "NodeSocketInt", "Vertices around the profile.", 8, 3, 256)
    c.socket(tree, "Fill Caps", "INPUT", "NodeSocketBool", "Close the ends of open splines.", False)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The swept tube mesh.")

    group_in = c.node(tree, "NodeGroupInput", (-1100, 0))
    group_out = c.node(tree, "NodeGroupOutput", (1300, 0))

    # U: the curve's length factor, and whether its spline is closed, on the curve's points.
    along = c.node(tree, "GeometryNodeCaptureAttribute", (-800, 200), label="U along the curve", domain="POINT")
    along.capture_items.new("FLOAT", "U")
    along.capture_items.new("BOOLEAN", "Closed")
    c.link(tree, group_in.outputs["Curve"], along.inputs["Geometry"])
    along_factor = c.node(tree, "GeometryNodeSplineParameter", (-1050, 300))
    c.link(tree, along_factor.outputs["Factor"], along.inputs["U"])
    closed = c.node(tree, "GeometryNodeInputSplineCyclic", (-1050, 150))
    c.link(tree, closed.outputs["Cyclic"], along.inputs["Closed"])

    # V: the profile circle's factor.
    circle = c.node(tree, "GeometryNodeCurvePrimitiveCircle", (-1050, -250), mode="RADIUS")
    c.link(tree, group_in.outputs["Resolution"], circle.inputs["Resolution"])
    c.link(tree, group_in.outputs["Radius"], circle.inputs["Radius"])
    around = c.node(tree, "GeometryNodeCaptureAttribute", (-800, -250), label="V around the profile", domain="POINT")
    around.capture_items.new("FLOAT", "V")
    c.link(tree, circle.outputs["Curve"], around.inputs["Geometry"])
    around_factor = c.node(tree, "GeometryNodeSplineParameter", (-1050, -450))
    c.link(tree, around_factor.outputs["Factor"], around.inputs["V"])

    sweep = c.node(tree, "GeometryNodeCurveToMesh", (-500, 0))
    c.link(tree, along.outputs["Geometry"], sweep.inputs["Curve"])
    c.link(tree, around.outputs["Geometry"], sweep.inputs["Profile Curve"])
    c.link(tree, group_in.outputs["Fill Caps"], sweep.inputs["Fill Caps"])

    # A face that wraps around a closed loop (the profile's seam, a closed curve's last segment) has corners at 0
    # beside corners near 1; those corners take 1 instead, so the texture does not run backwards across the face. A
    # corner is a wrapping one when it lies further below its face's mean than half a segment can: a quarter for U
    # (no segment of a closed curve is longer than half of it), three quarters of a segment for V.
    def unwrap(value, threshold, gate, y):
        mean = c.node(tree, "GeometryNodeFieldOnDomain", (-250, y), label="Face mean", domain="FACE", data_type="FLOAT")
        c.link(tree, value, mean.inputs[0])
        below = c.node(tree, "ShaderNodeMath", (-50, y), operation="SUBTRACT")
        c.link(tree, mean.outputs[0], below.inputs[0])
        c.link(tree, value, below.inputs[1])
        wraps = c.node(tree, "FunctionNodeCompare", (150, y), data_type="FLOAT", operation="GREATER_THAN")
        c.link(tree, below.outputs[0], wraps.inputs["A"])
        c.link(tree, threshold, wraps.inputs["B"])
        if gate is not None:
            gated = c.node(tree, "FunctionNodeBooleanMath", (350, y), operation="AND")
            c.link(tree, wraps.outputs["Result"], gated.inputs[0])
            c.link(tree, gate, gated.inputs[1])
            wraps = gated
        lifted = c.node(tree, "ShaderNodeMath", (550, y), operation="ADD")
        c.link(tree, value, lifted.inputs[0])
        c.link(tree, wraps.outputs[0], lifted.inputs[1])
        return lifted.outputs[0]

    quarter = c.node(tree, "ShaderNodeValue", (-250, 400), label="A quarter")
    quarter.outputs[0].default_value = 0.25
    segment = c.node(tree, "ShaderNodeMath", (-250, -650), label="Three quarters of a profile segment", operation="DIVIDE")
    segment.inputs[0].default_value = 0.75
    c.link(tree, group_in.outputs["Resolution"], segment.inputs[1])
    u = unwrap(along.outputs["U"], quarter.outputs[0], along.outputs["Closed"], 300)
    v = unwrap(around.outputs["V"], segment.outputs[0], None, -450)

    uv = c.node(tree, "ShaderNodeCombineXYZ", (750, -200), label="UV")
    c.link(tree, u, uv.inputs["X"])
    c.link(tree, v, uv.inputs["Y"])
    store = c.node(tree, "GeometryNodeStoreNamedAttribute", (950, 0), label="UVMap", data_type="FLOAT2", domain="CORNER")
    store.inputs["Name"].default_value = "UVMap"
    c.link(tree, sweep.outputs["Mesh"], store.inputs["Geometry"])
    c.link(tree, uv.outputs["Vector"], store.inputs["Value"])

    smooth = c.node(tree, "GeometryNodeSetShadeSmooth", (1150, 0), domain="FACE")
    smooth.inputs["Shade Smooth"].default_value = True
    c.link(tree, store.outputs["Geometry"], smooth.inputs["Mesh"])
    c.link(tree, smooth.outputs["Mesh"], group_out.inputs["Mesh"])
    return tree


def build_boolean_cut():
    tree = c.tree(
        BOOLEAN_CUT,
        "Cut the Cutter's volume out of the Mesh (an exact boolean difference). The result keeps the Mesh's "
        "materials and UVs and takes the Cutter's materials on the cut faces.",
    )
    c.socket(tree, "Mesh", "INPUT", "NodeSocketGeometry", "The closed mesh to cut.")
    c.socket(tree, "Cutter", "INPUT", "NodeSocketGeometry", "The closed mesh whose volume is removed.")
    c.socket(tree, "Hole Tolerant", "INPUT", "NodeSocketBool", "Tolerate meshes that are not closed, more slowly.", False)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The Mesh without the Cutter's volume.")

    group_in = c.node(tree, "NodeGroupInput", (-500, 0))
    group_out = c.node(tree, "NodeGroupOutput", (300, 0))
    boolean = c.node(tree, "GeometryNodeMeshBoolean", (-100, 0), operation="DIFFERENCE", solver="EXACT")
    c.link(tree, group_in.outputs["Mesh"], boolean.inputs["Mesh 1"])
    c.link(tree, group_in.outputs["Cutter"], boolean.inputs["Mesh 2"])
    c.link(tree, group_in.outputs["Hole Tolerant"], boolean.inputs["Hole Tolerant"])
    c.link(tree, boolean.outputs["Mesh"], group_out.inputs["Mesh"])
    return tree


def build_spiral():
    tree = c.tree(
        SPIRAL,
        "A spiral curve around the vertical axis: one poly curve turning counter-clockwise seen from above, its radius "
        "running linearly from Start Radius to End Radius while it rises by Height. Equal radii give a helix, zero "
        "Height a flat spiral. It has floor(Resolution × Turns) + 1 points.",
    )
    c.socket(tree, "Start Radius", "INPUT", "NodeSocketFloat", "Distance from the axis at the start, in metres.", 1.0, 0.0, 1000.0, "DISTANCE")
    c.socket(tree, "End Radius", "INPUT", "NodeSocketFloat", "Distance from the axis at the end, in metres.", 1.0, 0.0, 1000.0, "DISTANCE")
    c.socket(tree, "Turns", "INPUT", "NodeSocketFloat", "Turns around the axis (fractions allowed).", 2.0, 0.01, 100.0)
    c.socket(tree, "Height", "INPUT", "NodeSocketFloat", "Rise along the axis over all turns, in metres.", 1.0, -1000.0, 1000.0, "DISTANCE")
    c.socket(tree, "Resolution", "INPUT", "NodeSocketInt", "Points per turn.", 32, 3, 256)
    c.socket(tree, "Curve", "OUTPUT", "NodeSocketGeometry", "The spiral (one poly curve).")

    group_in = c.node(tree, "NodeGroupInput", (-500, 0))
    group_out = c.node(tree, "NodeGroupOutput", (300, 0))
    spiral = c.node(tree, "GeometryNodeCurveSpiral", (-100, 0))
    # Blender's spiral turns clockwise seen from above unless reversed; the library's turns counter-clockwise (the
    # right-hand rule around +Z), so the angle grows with the point index.
    spiral.inputs["Reverse"].default_value = True
    c.link(tree, group_in.outputs["Resolution"], spiral.inputs["Resolution"])
    c.link(tree, group_in.outputs["Turns"], spiral.inputs["Rotations"])
    c.link(tree, group_in.outputs["Start Radius"], spiral.inputs["Start Radius"])
    c.link(tree, group_in.outputs["End Radius"], spiral.inputs["End Radius"])
    c.link(tree, group_in.outputs["Height"], spiral.inputs["Height"])
    c.link(tree, spiral.outputs["Curve"], group_out.inputs["Curve"])
    return tree


def build_points_to_curve():
    tree = c.tree(
        POINTS_TO_CURVE,
        "Connect a point cloud's points, in point order, into one curve. A poly curve runs through every point; a "
        "smooth curve is a cubic NURBS with the points as its control points, so it starts and ends on the first and "
        "last point and passes near the others. Point attributes travel onto the curve's points.",
    )
    c.socket(tree, "Points", "INPUT", "NodeSocketGeometry", "The point cloud whose points become the curve's points.")
    c.socket(tree, "Cyclic", "INPUT", "NodeSocketBool", "Close the curve from the last point back to the first.", False)
    c.socket(tree, "Smooth", "INPUT", "NodeSocketBool", "A cubic NURBS with endpoint knots instead of a poly curve.", False)
    c.socket(tree, "Resolution", "INPUT", "NodeSocketInt", "Evaluated points per segment of a smooth curve.", 12, 1, 256)
    c.socket(tree, "Curve", "OUTPUT", "NodeSocketGeometry", "The curve (one poly or NURBS curve).")

    group_in = c.node(tree, "NodeGroupInput", (-900, 0))
    group_out = c.node(tree, "NodeGroupOutput", (700, 0))
    index = c.node(tree, "GeometryNodeInputIndex", (-900, -200))
    join = c.node(tree, "GeometryNodePointsToCurves", (-650, 0))
    c.link(tree, group_in.outputs["Points"], join.inputs["Points"])
    # Points to Curves orders each curve's points by weight: the point index keeps the cloud's order.
    c.link(tree, index.outputs["Index"], join.inputs["Weight"])

    cyclic = c.node(tree, "GeometryNodeSetSplineCyclic", (-450, 0))
    c.link(tree, join.outputs["Curves"], cyclic.inputs["Geometry"])
    c.link(tree, group_in.outputs["Cyclic"], cyclic.inputs["Cyclic"])

    nurbs = c.node(tree, "GeometryNodeCurveSplineType", (-250, -150), spline_type="NURBS")
    c.link(tree, cyclic.outputs["Geometry"], nurbs.inputs["Curve"])
    # Order 4 is Set Spline Type's default for NURBS; endpoint knots (knots_mode 1) clamp the curve to its ends.
    order = c.node(tree, "GeometryNodeStoreNamedAttribute", (-50, -150), label="nurbs_order", data_type="INT8", domain="CURVE")
    order.inputs["Name"].default_value = "nurbs_order"
    order.inputs["Value"].default_value = 4
    c.link(tree, nurbs.outputs["Curve"], order.inputs["Geometry"])
    knots = c.node(tree, "GeometryNodeStoreNamedAttribute", (150, -150), label="knots_mode", data_type="INT8", domain="CURVE")
    knots.inputs["Name"].default_value = "knots_mode"
    knots.inputs["Value"].default_value = 1
    c.link(tree, order.outputs["Geometry"], knots.inputs["Geometry"])

    smooth = c.node(tree, "GeometryNodeSwitch", (350, 0), label="Smooth", input_type="GEOMETRY")
    c.link(tree, group_in.outputs["Smooth"], smooth.inputs["Switch"])
    c.link(tree, cyclic.outputs["Geometry"], smooth.inputs["False"])
    c.link(tree, knots.outputs["Geometry"], smooth.inputs["True"])
    resolution = c.node(tree, "GeometryNodeSetSplineResolution", (550, 0))
    c.link(tree, smooth.outputs["Output"], resolution.inputs["Geometry"])
    c.link(tree, group_in.outputs["Resolution"], resolution.inputs["Resolution"])
    c.link(tree, resolution.outputs["Geometry"], group_out.inputs["Curve"])
    return tree


def build_instance_on_points():
    tree = c.tree(
        INSTANCE_ON_POINTS,
        "Place the Instance mesh on every point of a point cloud, in point order, uniformly scaled and, when asked, "
        "with its +Z along each point's `surface_normal` (as Scatter on Surface writes it). Instances keeps them as "
        "instances; Mesh realizes them into one mesh.",
    )
    c.socket(tree, "Points", "INPUT", "NodeSocketGeometry", "The point cloud whose points receive an instance each.")
    c.socket(tree, "Instance", "INPUT", "NodeSocketGeometry", "The mesh placed on every point.")
    c.socket(tree, "Scale", "INPUT", "NodeSocketFloat", "Uniform scale of every instance.", 1.0, 0.0, 1000.0)
    c.socket(tree, "Align to Normal", "INPUT", "NodeSocketBool", "Rotate each instance so its +Z follows the point's `surface_normal`; points without one stay upright.", False)
    c.socket(tree, "Instances", "OUTPUT", "NodeSocketGeometry", "The Instance on every point (instances).")
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The same instances realized into one mesh.")

    group_in = c.node(tree, "NodeGroupInput", (-900, 0))
    group_out = c.node(tree, "NodeGroupOutput", (500, 0))
    normal = c.node(tree, "GeometryNodeInputNamedAttribute", (-900, -250), label="surface_normal", data_type="FLOAT_VECTOR")
    normal.inputs["Name"].default_value = "surface_normal"
    aligned = c.node(tree, "FunctionNodeAlignRotationToVector", (-650, -250), axis="Z", pivot_axis="AUTO")
    c.link(tree, normal.outputs["Attribute"], aligned.inputs["Vector"])
    rotation = c.node(tree, "GeometryNodeSwitch", (-400, -250), label="Rotation", input_type="ROTATION")
    c.link(tree, group_in.outputs["Align to Normal"], rotation.inputs["Switch"])
    c.link(tree, aligned.outputs["Rotation"], rotation.inputs["True"])

    scale = c.node(tree, "ShaderNodeCombineXYZ", (-400, -450), label="Uniform scale")
    for axis in ("X", "Y", "Z"):
        c.link(tree, group_in.outputs["Scale"], scale.inputs[axis])

    instance = c.node(tree, "GeometryNodeInstanceOnPoints", (-100, 0))
    c.link(tree, group_in.outputs["Points"], instance.inputs["Points"])
    c.link(tree, group_in.outputs["Instance"], instance.inputs["Instance"])
    c.link(tree, rotation.outputs["Output"], instance.inputs["Rotation"])
    c.link(tree, scale.outputs["Vector"], instance.inputs["Scale"])
    c.link(tree, instance.outputs["Instances"], group_out.inputs["Instances"])

    realize = c.node(tree, "GeometryNodeRealizeInstances", (200, -150))
    c.link(tree, instance.outputs["Instances"], realize.inputs["Geometry"])
    c.link(tree, realize.outputs["Geometry"], group_out.inputs["Mesh"])
    return tree



def build(core):
    """Add the starter groups to the session (the core's blocks first); returns them by name, in GROUPS order."""
    global c
    c = core
    trees = {tree.name: tree for tree in (
        build_scatter_on_surface(), build_curve_to_mesh(), build_boolean_cut(), build_spiral(), build_points_to_curve(),
        build_instance_on_points(),
    )}
    if tuple(trees) != GROUPS:
        raise RuntimeError(f"the starter family built {tuple(trees)}, expected {GROUPS}")
    return trees
