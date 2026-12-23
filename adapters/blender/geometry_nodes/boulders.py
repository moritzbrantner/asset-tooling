"""Single boulders (asset-tooling#1246, docs/geometry-nodes.md), measured against Infinigen's boulder_rock_rand.

A ball of evenly spread points is pushed out by the distance to scattered centres (Worley's F1): each centre leaves a
shallow bowl, and neighbouring bowls meet in a ridge. Finer copies of the same pattern are added in proportion to the
coarser one (Musgrave's multifractals), so ridges break up and bowls stay smooth. Thin layers run round the bowls. The
stone then fits the width, depth and height it is given. The kind of noise, the centres' spacing and the number of layers
are Infinigen's published parameters; the depths are fitted to measurements of its boulders. The noise is Blender's own
Voronoi and Noise nodes. Nothing here is taken from A.N.T. Landscape, the GPL add-on Infinigen calls for it.
"""
import math

import bpy

FAMILY = "boulders"
BOULDER = "Boulder"
STONE = (.295, .275, .235)  # the base colour of the A.N.T. landscape sources' boulder (world_sources.py)
GROUPS = (BOULDER,)
GEOMETRY_KINDS = {BOULDER: {"inputs": {}, "outputs": {"Mesh": "mesh"}}}

OCTAVES = 6
MOST = 400  # points along an edge of the cube the ball is made from

# One slot of the seed function per use.
SPACING, BOWL, LAYERS, WEAR, STREAK_W, WARP_W = range(6)
CENTRES = 100  # each octave's offset takes three slots from here


def build(c):
    tree = c.tree(BOULDER, "A single weathered boulder: shallow bowls that meet in broken ridges, closed and on the ground.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which boulder.", 42, 0, 1000000)
    for name, description, default, low, high in [
        ("Width", "Metres along X.", 2, .05, 40),
        ("Depth", "Metres along Y.", 1.5, .05, 40),
        ("Height", "Metres from the ground to the top.", 1.08, .05, 40),
        ("Bowls", "How deep the bowls are cut. 0 leaves a ball.", 1, 0, 2),
        ("Roughness", "How far the ridges break up and the layers stand out. 0 leaves smooth bowls.", 1, 0, 2),
        ("Detail", "Metres between points, at least a 500th of the longest side.", .03, .002, 1),
    ]:
        c.socket(tree, name, "INPUT", "NodeSocketFloat", description, default, low, high)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The boulder, closed, standing on the ground at its footprint's centre.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    value = lambda name: c.F(b, source[name])
    size = [value(name) for name in ("Width", "Depth", "Height")]
    rough = value("Roughness")
    one = lambda low, high, slot: b.seeded(low, high, slot, index=0)  # a number of the whole boulder

    # A cube's points, moved so that they lie evenly on the ball: no pole pinches the surface.
    side = b.floor(b.min(MOST, b.max(6, b.max(b.max(*size[:2]), size[2]) * (math.pi / 4) / value("Detail")))) + 1
    cube = b.add("GeometryNodeMeshCube")
    cube.inputs["Size"].default_value = (2, 2, 2)
    for axis in "XYZ":
        b.feed(cube.inputs[f"Vertices {axis}"], side)
    even = b.xyz(*(b.math("TANGENT", k * (math.pi / 4)) for k in b.split(b.position())))
    geometry = b.store(cube.outputs["Mesh"], "boulder_ball", b.vmath("NORMALIZE", even), "FLOAT_VECTOR")
    ball = b.attribute("boulder_ball", vector=True)

    def worley(vector, scale, k):
        """The distance to the nearest of the centres scattered one per cell of 1/scale."""
        made = b.add("ShaderNodeTexVoronoi", voronoi_dimensions="3D", feature="F1", distance="EUCLIDEAN")
        b.feed(made.inputs["Vector"], vector + b.xyz(*(one(0, 100, CENTRES + 3 * k + axis) for axis in range(3))))
        b.feed(made.inputs["Scale"], scale)
        return c.F(b, made.outputs["Distance"])

    # Centres lie 1.6 to 2.4 radii apart. The space between them is bent a little, so no ridge runs straight.
    spacing = one(1.6, 2.4, SPACING)
    bend = lambda k: b.noise(ball + b.xyz(17 * k, 0, 0), 2, one(0, 100, WARP_W)) - .5
    bent = ball + b.xyz(bend(0), bend(1), bend(2)) * (rough * .25)
    first = worley(bent, 1 / spacing, 0)
    geometry = b.store(geometry, "boulder_first", first)
    first = b.attribute("boulder_first")
    weight, broken = b.clamp01(first * 1.4 - .1), b.const(0)
    for k in range(1, OCTAVES):
        signal = worley(bent, 2 ** k * 1.03 ** k / spacing, k)
        broken = broken + weight * (signal - .5) * .44 ** k
        weight = b.clamp01(weight * signal * 2)
    # The layers: noise that changes quickly from the bottom of a bowl to its rim and slowly round it, so it runs in streaks.
    layers = one(11, 19, LAYERS)
    level = first + broken * .5
    streak = lambda scale, k: b.noise(ball, scale, level * (layers * k) + one(0, 100, STREAK_W) * k) - .5
    crease = lambda scale, k: .1 - b.abs(streak(scale, k))  # the thinner layers have sharp edges
    worn = (streak(2.5, 1) * .1 + crease(5, 1.1) * .045 + crease(10, 1.2) * .02) * one(.35, 1, WEAR)
    radius = 1 + first * (value("Bowls") * one(.6, 1.1, BOWL)) + rough * (broken * 1.15 + worn * b.clamp01(first * 1.6 - .2))
    geometry = b.set_position(geometry, ball * radius)

    # Fit to the size, on the ground at the footprint's centre.
    box = b.add("GeometryNodeBoundBox")
    b.feed(box.inputs["Geometry"], geometry)
    low, high = b.split(box.outputs["Min"]), b.split(box.outputs["Max"])
    x, y, z = b.split(b.position())
    fit = lambda at, k, anchor: (at - anchor) * size[k] / (high[k] - low[k])
    fitted = b.set_position(geometry, b.xyz(fit(x, 0, (low[0] + high[0]) * .5), fit(y, 1, (low[1] + high[1]) * .5), fit(z, 2, low[2])))
    clean = b.add("GeometryNodeRemoveAttribute")
    b.feed(clean.inputs["Geometry"], fitted)
    clean.inputs["Pattern Mode"].default_value = "Wildcard"
    clean.inputs["Name"].default_value = "boulder_*"
    smooth = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
    b.feed(smooth.inputs["Geometry"], clean.outputs["Geometry"])
    # One plain material, so a viewer shows stone. Rock Field and the bakes put their own in its place.
    stone = bpy.data.materials.new(BOULDER)
    stone.diffuse_color = (*STONE, 1)
    if stone.node_tree:
        shader = stone.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = stone.diffuse_color
        shader.inputs["Roughness"].default_value = .91
    paint = b.add("GeometryNodeSetMaterial")
    b.feed(paint.inputs["Geometry"], smooth.outputs["Geometry"])
    paint.inputs["Material"].default_value = stone
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], paint.outputs["Geometry"])
    return {BOULDER: tree}
