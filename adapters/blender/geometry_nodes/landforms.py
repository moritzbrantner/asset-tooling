"""Landforms as groups (docs/geometry-nodes.md), each measured against its Infinigen source in test/blender/oracles.

River is a sheet raised by a triangle wave that runs across it: a crest along either side and, half way between, the
line where the two slopes meet, which is the course. Turbulence is added to the wave's phase, so the course and the
whole valley with it swing from side to side. This is Perlin's marble ("An Image Synthesizer", SIGGRAPH 1985): a wave of
a coordinate plus fractal noise. The slopes are then stepped into terraces with nearly level treads, as a river leaves
them in its valley. The sheet always fits the width, depth and height it is given.

The numbers are the parameters of Infinigen2's `landscape_river_rand` (Princeton University, BSD-3-Clause, see
THIRD_PARTY_NOTICES.md): a marble of a triangle wave along X, the height, smooth strata and how many of them a seed
draws. Infinigen hands them to A.N.T. Landscape, a GPL add-on. Nothing here is taken from that add-on: what its operator
does with these parameters was measured on its output (docs/geometry-nodes.md#river has the numbers). On its sheet of 2
by 2 the wave is |x| where nothing bends it, so one valley spans the sheet. The phase is moved by the distortion times
`mathutils.noise.turbulence` on Blender's original noise, in radians: read back from 80 of its sheets, the added phase
has that function's spread, steepness, roughness at three distances and extremes, at one octave and at eight. A height
h of the wave becomes h + pi / 20 * sin(2 pi * strata * h) / strata, exact to 0.00009, before it is scaled to the
height. The cut at `minimum` and `maximum` is never reached.

Blender's original noise is not the Noise Texture node's, but it has the statistics of the node's at 1.35 times the
height and 0.94 times the fineness: over 250 places, its spread, steepness, roughness at five distances and extremes are
then within 3 % at eight octaves and within 6 % at one. `turbulence` is the node's noise set so. Over 600 seeds a side
the group and the add-on then have the same heights, slopes, roughness, cross-section and course (the averages differ
by a tenth to a third of what two halves of 16 of the add-on's seeds typically differ by).
"""
import math

import bpy

FAMILY = "landforms"
RIVER = "River"
GROUPS = (RIVER,)
GEOMETRY_KINDS = {name: {"inputs": {}, "outputs": {"Mesh": "mesh"}} for name in GROUPS}

STONE = (.295, .275, .235)  # the base colour of the A.N.T. landscape sources' relief (world_sources.py), as Terrain's
GRAVEL = (.19, .185, .17)  # a river's bed: the same stone, darker and greyer, as wet gravel is
MOST = 1025  # points along one side, at most

# One slot of the seed function per use.
SWING = (1, 2, 3)  # the turbulence, moved along three axes
# The Infinigen sources (world_sources.py) draw a preset's n-th argument as the seed function's number of slot 0 and
# index n. A group that draws the same number has, for the same seed, the same value as its source.
SOURCE = 0

# Infinigen2's landscape_river_rand, on A.N.T. Landscape's sheet of 2 by 2.
RIVER_STRATA = (1., 1.5)  # strata is drawn between these: the terraces from the course to a crest
RIVER_STRATA_ARGUMENT = 14  # strata is landscape_river_rand's fifteenth argument
RIVER_MIDDLE = 1.25  # the middle of that, which Terraces is given at
RIVER_DISTORTION = 1  # distortion, which the preset leaves at the add-on's 1: radians of phase per unit of turbulence
RIVER_OCTAVES = 8  # noise_depth, which the preset leaves at the add-on's 8
RIVER_BENDS = 2  # noise_size 1 on a sheet of 2: the broadest swings are half a valley long
# What A.N.T. Landscape makes of them, measured on its output (docs/geometry-nodes.md#river).
TREAD = math.pi / 20  # smooth strata add this times sin(2 pi * strata * h) / strata: a tread's middle keeps 1.3 % of the slope
# Blender's original noise, which the add-on's turbulence sums, as the Noise Texture node's.
ORIGINAL_HEIGHT = 1.35  # it swings this many times as far as the node's
ORIGINAL_SCALE = .94  # and is this many times as fine


def sheet(c, b, source):
    """A flat sheet of Width by Depth with points Detail apart, centred on the origin: (mesh, x, y)."""
    value = lambda name: c.F(b, source[name])
    grid = b.add("GeometryNodeMeshGrid")
    for side, points, metres in (("Size X", "Vertices X", value("Width")), ("Size Y", "Vertices Y", value("Depth"))):
        b.feed(grid.inputs[side], metres)
        b.feed(grid.inputs[points], b.min(MOST, b.max(3, b.floor(metres / value("Detail") + 1.5))))
    x, y, _ = b.split(b.position())
    return grid.outputs["Mesh"], x, y


def turbulence(c, b, vector, octaves):
    """Signed fractal noise with the statistics of `mathutils.noise.turbulence` on Blender's original noise: `octaves`
    layers, each twice as fine and half as strong as the one before. About -1.2 to 1.2 at eight octaves. The seed
    moves the sheet through the noise along all three axes."""
    made = b.add("ShaderNodeTexNoise", noise_dimensions="3D", noise_type="FBM", normalize=False)
    b.feed(made.inputs["Vector"], vector * ORIGINAL_SCALE + b.xyz(*(b.seeded(-100, 100, slot, index=0) for slot in SWING)))
    made.inputs["Scale"].default_value = 1
    b.feed(made.inputs["Detail"], octaves - 1)
    made.inputs["Roughness"].default_value = .5
    made.inputs["Lacunarity"].default_value = 2
    return c.F(b, made.outputs[0]) * ORIGINAL_HEIGHT


def material(name, colour):
    """One plain material, so a viewer shows the part. Rock Field and the bakes put their own in its place."""
    made = bpy.data.materials.new(name)
    made.diffuse_color = (*colour, 1)
    if made.node_tree:
        shader = made.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = made.diffuse_color
        shader.inputs["Roughness"].default_value = .91
    return made


def raise_sheet(c, b, mesh, x, y, relief, source, parts):
    """Fit `relief` to Height from the lowest point, shade it flat or smooth and give each part its material. `parts`
    are (name, colour, reach): the first is the whole sheet, and each later one takes the faces whose middle lies under
    `reach`, a share of the height."""
    geometry = b.store(mesh, "landform_relief", relief)
    relief = b.attribute("landform_relief")
    extremes = b.add("GeometryNodeAttributeStatistic", data_type="FLOAT", domain="POINT")
    b.feed(extremes.inputs["Geometry"], geometry)
    b.feed(extremes.inputs["Attribute"], relief)
    low, high = (c.F(b, extremes.outputs[key]) for key in ("Min", "Max"))
    share = (relief - low) / b.max(high - low, 1e-6)
    geometry = b.set_position(geometry, b.xyz(x, y, share * c.F(b, source["Height"])))
    for name, colour, reach in parts:
        paint = b.add("GeometryNodeSetMaterial")
        b.feed(paint.inputs["Geometry"], geometry)
        paint.inputs["Material"].default_value = material(name, colour)
        if reach is not None:
            b.feed(paint.inputs["Selection"], b.math("LESS_THAN", share, reach))
        geometry = paint.outputs["Geometry"]
    clean = b.add("GeometryNodeRemoveAttribute")
    b.feed(clean.inputs["Geometry"], geometry)
    clean.inputs["Name"].default_value = "landform_relief"
    smooth = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
    b.feed(smooth.inputs["Geometry"], clean.outputs["Geometry"])
    b.feed(smooth.inputs["Shade Smooth"], source["Smooth"])
    return smooth.outputs["Geometry"]


def build_river(c):
    tree = c.tree(RIVER, "A river valley: a course that swings along the sheet, terraced slopes on either side and a crest along each edge.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which valley: every swing of the course, and how many terraces.", 42, 0, 1000000)
    for name, description, default, low, high in [
        ("Width", "Metres along X, across the valley.", 30, .5, 2000),
        ("Depth", "Metres along Y, the way the river runs.", 30, .5, 2000),
        ("Height", "Metres from the course to the crests.", 8, .1, 1000),
        ("Detail", "Metres between the sheet's points. At most 1025 points lie along a side.", .25, .02, 50),
        ("Channels", "How many valleys lie side by side across the width, each with its own course.", 1, .25, 16),
        ("Meander", "How far the course swings to either side. 1 is about a seventh of the way to the crest on average, and three times that at most. It roughens the slopes too: past 2 they break up into hollows, unless Octaves or Bends is lowered. 0 leaves a straight valley.", RIVER_DISTORTION, 0, 4),
        ("Bends", "How many of the broadest swings fit along a stretch as long as one valley is wide.", RIVER_BENDS, .1, 32),
        ("Terraces", "How many terraces the slopes step up in, from the course to a crest. The seed varies it from four fifths to six fifths as many. 0 leaves even slopes.", RIVER_MIDDLE, 0, 16),
        ("Bed Width", "Metres of level bed along the course. 0 lets the slopes meet in a line, as Infinigen's do.", 0, 0, 1000),
        ("Bed Level", "The share of the height under which the ground is river bed and gets the bed's material. 0 leaves the banks' everywhere.", .1, 0, 1),
    ]:
        c.socket(tree, name, "INPUT", "NodeSocketFloat", description, default, low, high)
    c.socket(tree, "Octaves", "INPUT", "NodeSocketInt", "Layers of swings, each twice as fine and half as strong as the one before.", RIVER_OCTAVES, 1, 12)
    c.socket(tree, "Smooth", "INPUT", "NodeSocketBool", "Shade the sheet smooth. Off leaves every facet flat, as Infinigen makes it.", False)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The valley as an open sheet, centred on its footprint with the course at 0. Slots: River Bank, then River Bed.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    value = lambda name: c.F(b, source[name])
    mesh, x, y = sheet(c, b, source)

    # Half a valley is the wave's unit: from a crest, at 1, to the course beside it, at 0. Wave and noise are counted
    # from the sheet's left front corner, where a crest lies, so a wider sheet with as many more channels carries on
    # the same valley.
    half = value("Width") / (value("Channels") * 2)
    left, front = x + value("Width") / 2, y + value("Depth") / 2
    swing = turbulence(c, b, b.xyz(left, front, 0) * (value("Bends") / (half * 2)), value("Octaves"))
    wave = b.math("PINGPONG", left / half + 1 + swing * (value("Meander") / math.pi), 1)
    # A level bed takes the wave's lowest part, and the slopes start at its edges.
    bed = b.min(.95, value("Bed Width") / (half * 2))
    wave = b.max(0, wave - bed) / (1 - bed)
    # The number of terraces is drawn as the source draws it, so a seed has as many in both.
    terraces = value("Terraces") * b.seeded(*RIVER_STRATA, SOURCE, index=RIVER_STRATA_ARGUMENT) / RIVER_MIDDLE
    relief = wave + b.sin(wave * terraces * math.tau) * TREAD / b.max(terraces, 1e-6)
    parts = [("River Bank", STONE, None), ("River Bed", GRAVEL, value("Bed Level"))]
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], raise_sheet(c, b, mesh, x, y, relief, source, parts))
    return tree


def build(c):
    return {RIVER: build_river(c)}
