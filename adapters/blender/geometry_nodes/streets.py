"""Street centre lines and capped profiles using Blender's curve primitives."""
import bpy

FAMILY = "streets"
PATH, SWEEP = GROUPS = ("Street Path", "Street Sweep")
GEOMETRY_KINDS = {
    PATH: {"inputs": {}, "outputs": {"Curve": "curve"}},
    SWEEP: {"inputs": {"Curve": "curve"}, "outputs": {"Mesh": "mesh"}},
}


def path(c):
    tree = c.tree(PATH, "A level quadratic Bézier street centre line between two endpoints.")
    c.socket(tree, "Length", "INPUT", "NodeSocketFloat", "End-to-end distance in metres.", 30, 20, 200)
    c.socket(tree, "Bend", "INPUT", "NodeSocketFloat", "Sideways offset at the midpoint in metres.", 3, -5, 5)
    c.socket(tree, "Curve", "OUTPUT", "NodeSocketGeometry", "Street centre line.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    half = c.F(b, source["Length"]) * .5
    start, middle, end = b.xyz(-half, 0, 0), b.xyz(0, c.F(b, source["Bend"]) * 2, 0), b.xyz(half, 0, 0)
    curve = b.add("GeometryNodeCurveQuadraticBezier")
    curve.inputs["Resolution"].default_value = 65
    for key, vector in zip(("Start", "Middle", "End"), (start, middle, end)):
        b.feed(curve.inputs[key], vector)
    b.feed(b.add("NodeGroupOutput").inputs["Curve"], curve.outputs["Curve"])
    return tree


def sweep(c):
    tree = c.tree(SWEEP, "Sweep a carriageway and two raised sidewalks along a level curve.")
    c.socket(tree, "Curve", "INPUT", "NodeSocketGeometry", "Level centre line with unit radii and no tilt.")
    c.socket(tree, "Road Width", "INPUT", "NodeSocketFloat", "Carriageway width in metres excluding sidewalks.", 6, 2, 10)
    c.socket(tree, "Sidewalk", "INPUT", "NodeSocketFloat", "Width of each sidewalk in metres.", 1.5, .5, 3)
    c.socket(tree, "Curb Height", "INPUT", "NodeSocketFloat", "Height above the road surface in metres.", .15, .05, .3)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "Road and both sidewalks.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    road, walk, curb = (c.F(b, source[key]) for key in ("Road Width", "Sidewalk", "Curb Height"))
    offset = (road + walk) * .5

    def surface(name, color, width, height, shifts):
        mat = bpy.data.materials.new(name)
        mat.diffuse_color = (*color, 1)
        if mat.node_tree:
            mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = mat.diffuse_color
        profile = b.add("GeometryNodeCurvePrimitiveQuadrilateral", mode="RECTANGLE")
        b.feed(profile.inputs["Width"], width)
        b.feed(profile.inputs["Height"], height)
        profiles = b.add("GeometryNodeJoinGeometry")
        for shift in shifts:
            # Blender maps the profile Y axis down on a level, untilted curve.
            translation = b.xyz(shift, height * -.5, 0)
            move = b.add("GeometryNodeTransform")
            b.feed(move.inputs["Geometry"], profile.outputs["Curve"])
            b.feed(move.inputs["Translation"], translation)
            b.feed(profiles.inputs["Geometry"], move.outputs["Geometry"])
        mesh = b.add("GeometryNodeCurveToMesh")
        b.feed(mesh.inputs["Curve"], source["Curve"])
        b.feed(mesh.inputs["Profile Curve"], profiles.outputs["Geometry"])
        mesh.inputs["Fill Caps"].default_value = True
        assign = b.add("GeometryNodeSetMaterial")
        b.feed(assign.inputs["Geometry"], mesh.outputs["Mesh"])
        assign.inputs["Material"].default_value = mat
        return assign.outputs["Geometry"]

    asphalt = surface("Asphalt", (.075, .082, .09), road, .12, [0])
    paving = surface("Sidewalk", (.42, .39, .33), walk, .12 + curb, [-offset, offset])
    join = b.add("GeometryNodeJoinGeometry")
    for section in (asphalt, paving):
        b.feed(join.inputs["Geometry"], section)
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], join.outputs["Geometry"])
    return tree


def build(core):
    return {PATH: path(core), SWEEP: sweep(core)}
