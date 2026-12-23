"""Cliffs as groups (docs/geometry-nodes.md), measured against the Infinigen cliff source in test/blender/oracles/cliff.test.ts.

Cliff is a sheet raised by one half of a sine wave that runs from the front to the back: a trough at the front, a
crest at the back. Cracked noise is added to the wave's phase, so the slope between them is pushed back and forth into
blocks and gullies. The wave is then cut flat near the trough and near the crest, which leaves level ground, a rock face
and a level top. The sheet always fits the width, depth and height it is given.

The cracked noise is turbulence over a Worley basis (Worley, "A Cellular Texture Basis Function", 1996): the distance
to the second nearest of scattered centres minus the distance to the nearest, which is 0 on the borders between cells,
summed over octaves that are each twice as fine and half as strong (Perlin's turbulence). It is Blender's own Voronoi
node.

The numbers are the parameters of Infinigen2's `landscape_cliff_rand` (Princeton University, BSD-3-Clause, see
THIRD_PARTY_NOTICES.md): the wave's place, the strength of the noise and how far a seed varies it, its octaves, where
the wave is cut, and flat facets. Infinigen hands them to A.N.T. Landscape, a GPL add-on. Nothing here is taken from that
add-on: what its operator does with these parameters was measured on its output. Read back from 700 of its cliffs, the
noise has the average, spread, steepness and extremes of `mathutils.noise.turbulence` on that basis, and over 6,000 seeds
this group and the formula above on that noise have the same heights, level ground, face and slopes, on average and from
seed to seed.
"""
import math

import bpy

FAMILY = "cliffs"
CLIFF = "Cliff"
STONE = (.295, .275, .235)  # the base colour of the A.N.T. landscape sources' relief (world_sources.py)
GROUPS = (CLIFF,)
GEOMETRY_KINDS = {CLIFF: {"inputs": {}, "outputs": {"Mesh": "mesh"}}}

MOST = 1025  # points along one side, at most

# Infinigen2's landscape_cliff_rand. The wave is 0 at its trough and 1 at its crest.
CLIFF_START = -.88  # noise_offset_y: where the front edge lies on the wave, in half waves. The trough is at -1.5, the crest at -.5.
CLIFF_DISTORTION = .5  # distortion: radians of phase per unit of noise, the mean of the normal distribution it is drawn from
CLIFF_DISTORTION_SPREAD = .01 / .5  # that distribution's standard deviation, as a share of the mean
CLIFF_OCTAVES = 7  # noise_depth
CLIFF_FOOT = .15 / 1.8  # -height_offset / height: the wave below this is level ground (minimum 0)
CLIFF_PLATEAU = (1.25 + .15) / 1.8  # (maximum - height_offset) / height: the wave above this is the level top

# One slot of the seed function per use.
NOISE_X, NOISE_Y, NOISE_Z, DRAW_A, DRAW_B = range(5)


def sheet(c, b, source):
    """A flat sheet of Width by Depth with points Detail apart, centred on the origin: (mesh, x, y)."""
    value = lambda name: c.F(b, source[name])
    grid = b.add("GeometryNodeMeshGrid")
    for side, points, metres in (("Size X", "Vertices X", value("Width")), ("Size Y", "Vertices Y", value("Depth"))):
        b.feed(grid.inputs[side], metres)
        b.feed(grid.inputs[points], b.min(MOST, b.max(3, b.floor(metres / value("Detail") + 1.5))))
    x, y, _ = b.split(b.position())
    return grid.outputs["Mesh"], x, y


def normal(b, slot_a, slot_b):
    """A number of the whole sheet from the standard normal distribution, by Box and Muller's transform."""
    radius = b.sqrt(b.math("LOGARITHM", 1 - b.seeded(0, 1, slot_a, index=0), math.e) * -2)
    return radius * b.cos(b.seeded(0, 2 * math.pi, slot_b, index=0))


def cracks(c, b, vector, octaves, slots):
    """Turbulence over Worley's F2 - F1, each octave signed (-1 on a border between cells): about -2 to 0.5."""
    shift = b.xyz(*(b.seeded(-100, 100, slot, index=0) for slot in slots))

    def distance(feature):
        made = b.add("ShaderNodeTexVoronoi", voronoi_dimensions="3D", feature=feature, distance="EUCLIDEAN", normalize=False)
        b.feed(made.inputs["Vector"], vector + shift)
        made.inputs["Scale"].default_value = 1
        b.feed(made.inputs["Detail"], octaves - 1)
        made.inputs["Roughness"].default_value = .5
        made.inputs["Lacunarity"].default_value = 2
        return c.F(b, made.outputs["Distance"])

    # Every octave is 2 * (F2 - F1) - 1, and the octaves' strengths add up to 2 - 2^(1 - octaves). The seed moves the
    # sheet through the noise along all three axes: on a plane of whole Z the centres' cells are cut at their border,
    # and F2 - F1 is 6 % smaller there than elsewhere.
    return (distance("F2") - distance("F1")) * 2 - (2 - b.math("POWER", 2, 1 - octaves))


def raise_sheet(c, b, mesh, x, y, relief, height, smooth_faces, name):
    """Fit `relief` to `height` from the lowest point, shade it flat or smooth and give the one stone material."""
    geometry = b.store(mesh, "cliff_relief", relief)
    relief = b.attribute("cliff_relief")
    extremes = b.add("GeometryNodeAttributeStatistic", data_type="FLOAT", domain="POINT")
    b.feed(extremes.inputs["Geometry"], geometry)
    b.feed(extremes.inputs["Attribute"], relief)
    low, high = (c.F(b, extremes.outputs[key]) for key in ("Min", "Max"))
    geometry = b.set_position(geometry, b.xyz(x, y, (relief - low) / b.max(high - low, 1e-6) * height))
    clean = b.add("GeometryNodeRemoveAttribute")
    b.feed(clean.inputs["Geometry"], geometry)
    clean.inputs["Name"].default_value = "cliff_relief"
    smooth = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
    b.feed(smooth.inputs["Geometry"], clean.outputs["Geometry"])
    b.feed(smooth.inputs["Shade Smooth"], smooth_faces)
    # One plain material, so a viewer shows stone. Rock Field and the bakes put their own in its place.
    stone = bpy.data.materials.new(name)
    stone.diffuse_color = (*STONE, 1)
    if stone.node_tree:
        shader = stone.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = stone.diffuse_color
        shader.inputs["Roughness"].default_value = .91
    paint = b.add("GeometryNodeSetMaterial")
    b.feed(paint.inputs["Geometry"], smooth.outputs["Geometry"])
    paint.inputs["Material"].default_value = stone
    return paint.outputs["Geometry"]


def build_cliff(c):
    tree = c.tree(CLIFF, "A cliff: level ground at the front, a cracked rock face, and a level top at the back.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which cliff: every block and gully.", 42, 0, 1000000)
    for name, description, default, low, high in [
        ("Width", "Metres along X, along the face.", 30, .5, 2000),
        ("Depth", "Metres along Y, from the ground in front to the top behind.", 30, .5, 2000),
        ("Height", "Metres from the ground to the top.", 8, .1, 1000),
        ("Detail", "Metres between the sheet's points. At most 1025 points lie along a side.", .25, .02, 50),
        ("Features", "How many of the broadest blocks fit across the width.", 1, .1, 32),
        ("Distortion", "How far the cracks push the face back and forth. The seed varies it by a fiftieth. 0 leaves a smooth slope.", CLIFF_DISTORTION, 0, 2),
        ("Foot", "The share of the slope's height that lies under the level ground in front. 0 leaves no level ground.", CLIFF_FOOT, 0, .45),
        ("Plateau", "The share of the slope's height above which the top is cut flat. 1 cuts nothing.", CLIFF_PLATEAU, .55, 1),
    ]:
        c.socket(tree, name, "INPUT", "NodeSocketFloat", description, default, low, high)
    c.socket(tree, "Octaves", "INPUT", "NodeSocketInt", "Layers of cracks, each twice as fine and half as strong as the one before.", CLIFF_OCTAVES, 1, 10)
    c.socket(tree, "Smooth", "INPUT", "NodeSocketBool", "Shade the sheet smooth. Off leaves every facet flat, as Infinigen makes it.", False)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The cliff as an open sheet, centred on its footprint with the ground in front at 0.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    value = lambda name: c.F(b, source[name])
    mesh, x, y = sheet(c, b, source)

    noise = cracks(c, b, b.position() * (value("Features") / value("Width")), value("Octaves"), (NOISE_X, NOISE_Y, NOISE_Z))
    distortion = value("Distortion") * (1 + normal(b, DRAW_A, DRAW_B) * CLIFF_DISTORTION_SPREAD)
    wave = .5 - b.sin((y / value("Depth") + CLIFF_START) * math.pi + noise * distortion) * .5
    relief = b.max(value("Foot"), b.min(value("Plateau"), wave))
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], raise_sheet(c, b, mesh, x, y, relief, value("Height"), source["Smooth"], CLIFF))
    return tree


def build(c):
    return {CLIFF: build_cliff(c)}
