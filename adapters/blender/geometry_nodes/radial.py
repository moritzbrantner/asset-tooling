"""Repeat a fitted mesh around a local axis without changing its pivot or material slots."""
import math

FAMILY = "radial"
RADIAL = "Radial Repeat"
WHEEL = "Wheel Bounds"
GROUPS = (RADIAL, WHEEL)
GEOMETRY_KINDS = {name: {"inputs": {"Part": "mesh"}, "outputs": {"Mesh": "mesh"}} for name in GROUPS}


def build(c):
    tree = c.tree(RADIAL, "Space copies of one part evenly around an axis through the assembly origin.")
    c.socket(tree, "Part", "INPUT", "NodeSocketGeometry", "Mesh already at its intended distance from the axis.")
    c.socket(tree, "Count", "INPUT", "NodeSocketInt", "Number of copies around the full circle.", 8, 1, 64)
    c.socket(tree, "Axis", "INPUT", "NodeSocketInt", "Rotation axis in Blender coordinates: 0 X, 1 Y, 2 Z.", 2, 0, 2)
    c.socket(tree, "Phase", "INPUT", "NodeSocketFloat", "Angle of the first copy in radians.", 0, -math.tau, math.tau)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "All copies realized into one mesh.")
    b = c.Builder(tree)
    src = b.add("NodeGroupInput").outputs
    line = b.add("GeometryNodeMeshLine", mode="OFFSET")
    b.feed(line.inputs["Count"], src["Count"])
    b.feed(line.inputs["Offset"], (0, 0, 0))
    angle = c.F(b, src["Phase"]) + b.index() * math.tau / c.F(b, src["Count"])
    axis = c.F(b, src["Axis"])
    rotation = b.xyz(*(angle * b.gt(.5, b.abs(axis - i)) for i in range(3)))
    copies = b.add("GeometryNodeInstanceOnPoints")
    b.feed(copies.inputs["Points"], line.outputs["Mesh"])
    b.feed(copies.inputs["Instance"], src["Part"])
    b.feed(copies.inputs["Rotation"], rotation)
    realize = b.add("GeometryNodeRealizeInstances")
    b.feed(realize.inputs["Geometry"], copies.outputs["Instances"])
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], realize.outputs["Geometry"])
    return {RADIAL: tree, WHEEL: wheel_bounds(c)}


def wheel_bounds(c):
    tree = c.tree(WHEEL, "Fit a twelve-sided collision cylinder to a wheel on the X axle.")
    c.socket(tree, "Part", "INPUT", "NodeSocketGeometry", "Tyre or casing, excluding projecting axle parts.")
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "Cylinder centred on the casing and as wide as the tread.")
    b = c.Builder(tree)
    bounds = b.add("GeometryNodeBoundBox")
    b.feed(bounds.inputs["Geometry"], b.add("NodeGroupInput").outputs["Part"])
    low, high = (c.V(b, bounds.outputs[key]) for key in ("Min", "Max"))
    width, height, depth = b.split(high - low)
    cylinder = b.add("GeometryNodeMeshCylinder", fill_type="NGON")
    b.feed(cylinder.inputs["Vertices"], 12)
    b.feed(cylinder.inputs["Radius"], b.max(height, depth) * .5)
    b.feed(cylinder.inputs["Depth"], width)
    place = b.add("GeometryNodeTransform")
    b.feed(place.inputs["Geometry"], cylinder.outputs["Mesh"])
    b.feed(place.inputs["Rotation"], (0, math.pi / 2, 0))
    b.feed(place.inputs["Translation"], (low + high) * .5)
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], place.outputs["Geometry"])
    return tree
