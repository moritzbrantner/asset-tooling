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

Canyon is a sheet with a level rim along its left and its right edge and broken ground between them: ridges that wind
along the canyon, a stepped floor that fills the ground between the ridges, and terraces cut into everything. The
ridges are the same marble with another wave: a sine along X whose phase a second sine moves along Y, with hard
turbulence (Perlin's sum of absolute values) added to the phase.

Its numbers are the parameters of Infinigen2's `landscape_canyon_rand`, under the same licence, and what A.N.T.
Landscape makes of them was measured in the same way. In the order the add-on applies them, with heights as shares of
its height setting: the wave is 0.5 - 0.5 sin(sin(2 pi X + sin(2 pi Y)) + distortion * turbulence), where a turn takes
the noise size along X and that times `noise_size_y` along Y, and `noise_offset_y` moves Y (exact to 0.002, which is
the least distortion the add-on allows). The turbulence has the statistics of `mathutils.noise.turbulence` with `hard`
on Blender's original noise over 60 seeds. The effect "Flat Turb" is `fx_offset` plus `fx_height` times four layers
that each lie at 0 on half of the ground, at the layer's height on three eighths and between on the rest, and the
ground is the higher of wave and effect, exactly. The effect does not move with the seed. Edge falloff "X" then
brings the ground to the edge level by 1 - smoothstep(|x| ^ (falloff / 2)), exact to 0.00000004. Sharp strata take
pi / (10 * strata) * |sin(pi * strata * h)| off a height h, exactly, and the cut at `maximum` comes last.

The floor's layers are made of the Noise Texture node's fractal noise, times a steepness and cut at 0 and 1. Set as
FLOOR_STEEPNESS, FLOOR_SCALE, FLOOR_DETAIL and FLOOR_ROUGHNESS say, the whole floor has the effect's mean (0.150
against 0.154), spread, steepness (1.87 against 1.86), roughness at five distances (within 7 %) and shares of ground
at each of eight heights (within 0.012), over 16 places. The source's floor is one pattern for every seed, and so is
this one, but not the same one: which of its steps lie where is the group's own.
"""
import math

import bpy

FAMILY = "landforms"
RIVER, CANYON = "River", "Canyon"
GROUPS = (RIVER, CANYON)
GEOMETRY_KINDS = {name: {"inputs": {}, "outputs": {"Mesh": "mesh"}} for name in GROUPS}

STONE = (.295, .275, .235)  # the base colour of the A.N.T. landscape sources' relief (world_sources.py), as Terrain's
GRAVEL = (.19, .185, .17)  # a river's bed: the same stone, darker and greyer, as wet gravel is
SAND = (.42, .36, .27)  # a canyon's floor: the same stone, lighter and yellower, as dry sand is
MOST = 1025  # points along one side, at most

# One slot of the seed function per use.
SWING = (1, 2, 3)  # the turbulence, moved along three axes
DRAW_A, DRAW_B = 4, 5  # a number from the normal distribution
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

# Infinigen2's landscape_canyon_rand, on the same sheet. Heights are shares of its height setting (0.6).
CANYON_SIZE = (1.5, 1.5 * 1.25)  # noise_size, and times noise_size_y: sheet units per turn of the wave and unit of noise, along X and Y
CANYON_START = -.25  # noise_offset_y: where the sheet's middle lies on the wave along Y, in turns
CANYON_DISTORTION = 2  # distortion: radians of phase per unit of turbulence, the mean of the normal distribution it is drawn from
CANYON_DISTORTION_SPREAD = .05 / 2  # that distribution's standard deviation, as a share of the mean
CANYON_OCTAVES = 12  # noise_depth
CANYON_STRATA = (6, 12)  # strata is a whole number drawn from 6 to 11
CANYON_STRATA_ARGUMENT = 26  # strata is landscape_canyon_rand's twenty-seventh argument
CANYON_MIDDLE = 8.5  # the middle of that, which Terraces is given at
CANYON_RIM = .15 / .6  # edge_level / height: the level the left and right edges are brought to
CANYON_FALLOFF = 4  # falloff_x, which the preset leaves at the add-on's 4, with edge_falloff "X"
CANYON_PLATEAU = .5 / .6  # maximum / height: the ground above this is cut flat
CANYON_FLOOR = .05  # fx_offset: the floor's lowest step
CANYON_FLOOR_RELIEF = .25  # fx_height: how far the floor's layers raise it, times their own heights
FLOOR_SIZE = 1.5  # fx_size: sheet units per unit of the floor's first layer
FLOOR_FREQUENCY = 1.65  # fx_frequency: each further layer is this many times as fine
# What A.N.T. Landscape makes of them, measured on its output (docs/geometry-nodes.md#canyon).
NOTCH = math.pi / 10  # sharp strata cut a notch this deep into every terrace, divided by the number of terraces
# The effect "Flat Turb" at depth 3 and amplitude 0.5: four layers of a fractal noise that is cut at 0 and at the layer's
# height, so each is level at one of two heights with speckled edges between.
FLOOR_HEIGHTS = (.125, .125, .0625, .125 / 3)  # amplitude / 4, then that divided by the layer's number
FLOOR_STEEPNESS = 8  # the node's noise times this, cut at 0 and 1, lies at 0 and at 1 as often as a layer does
FLOOR_SCALE = 2  # and is as broad as the first layer at this many times the fineness,
FLOOR_DETAIL, FLOOR_ROUGHNESS = 3, .6  # and as speckled with this many finer octaves, each this many times as strong as the one before
FLOOR_PLACE = ((3.1, 2.3, 7.7), (21.4, 5.9, 3.2), (9.8, 31.6, 1.4), (40.3, 17.2, 5.5))  # where each layer is read: the same for every seed, as the source's is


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


def hard_turbulence(c, b, vector, octaves):
    """Turbulence as Perlin has it, with the statistics of `mathutils.noise.turbulence` with `hard` on Blender's
    original noise: the sum of the absolute values of `octaves` layers, each twice as fine and half as strong as the one
    before. From 0.1 to 1.45 at twelve octaves, 0.59 on average. The seed moves the sheet through the noise."""
    place = vector * ORIGINAL_SCALE + b.xyz(*(b.seeded(-100, 100, slot, index=0) for slot in SWING))
    start, end, inside, k = b.repeat(octaves, [("Sum", 0)])
    made = b.add("ShaderNodeTexNoise", noise_dimensions="3D", noise_type="FBM", normalize=False)
    b.feed(made.inputs["Vector"], place)
    b.feed(made.inputs["Scale"], b.math("POWER", 2, k))
    made.inputs["Detail"].default_value = 0
    b.feed(end.inputs["Sum"], inside["Sum"] + b.abs(c.F(b, made.outputs[0])) * b.math("POWER", .5, k) * ORIGINAL_HEIGHT)
    return c.F(b, end.outputs["Sum"])


def stepped_floor(c, b, vector):
    """A floor of level steps: layers of a fractal noise cut at 0 and at the layer's height, so each is level ground at
    one of two heights with speckled edges between. From 0 to the sum of FLOOR_HEIGHTS. It lies in the same place for
    every seed, as the source's does."""
    floor = None
    for layer, (height, place) in enumerate(zip(FLOOR_HEIGHTS, FLOOR_PLACE)):
        made = b.add("ShaderNodeTexNoise", noise_dimensions="3D", noise_type="FBM", normalize=False)
        b.feed(made.inputs["Vector"], vector + b.xyz(*place))
        made.inputs["Scale"].default_value = FLOOR_SCALE * FLOOR_FREQUENCY ** layer
        made.inputs["Detail"].default_value = FLOOR_DETAIL
        made.inputs["Roughness"].default_value = FLOOR_ROUGHNESS
        made.inputs["Lacunarity"].default_value = 2
        step = b.clamp01(c.F(b, made.outputs[0]) * FLOOR_STEEPNESS) * height
        floor = step if floor is None else floor + step
    return floor


def normal(b, slot_a, slot_b):
    """A number of the whole sheet from the standard normal distribution, by Box and Muller's transform."""
    radius = b.sqrt(b.math("LOGARITHM", 1 - b.seeded(0, 1, slot_a, index=0), math.e) * -2)
    return radius * b.cos(b.seeded(0, 2 * math.pi, slot_b, index=0))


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
    are (name, colour, select): the first is the whole sheet, with no `select`, and each later one takes the faces
    that `select` picks, a function of the height as a share of Height."""
    geometry = b.store(mesh, "landform_relief", relief)
    relief = b.attribute("landform_relief")
    extremes = b.add("GeometryNodeAttributeStatistic", data_type="FLOAT", domain="POINT")
    b.feed(extremes.inputs["Geometry"], geometry)
    b.feed(extremes.inputs["Attribute"], relief)
    low, high = (c.F(b, extremes.outputs[key]) for key in ("Min", "Max"))
    share = (relief - low) / b.max(high - low, 1e-6)
    geometry = b.set_position(geometry, b.xyz(x, y, share * c.F(b, source["Height"])))
    for name, colour, select in parts:
        paint = b.add("GeometryNodeSetMaterial")
        b.feed(paint.inputs["Geometry"], geometry)
        paint.inputs["Material"].default_value = material(name, colour)
        if select is not None:
            b.feed(paint.inputs["Selection"], select(share))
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
    parts = [("River Bank", STONE, None), ("River Bed", GRAVEL, lambda share: b.math("LESS_THAN", share, value("Bed Level")))]
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], raise_sheet(c, b, mesh, x, y, relief, source, parts))
    return tree


def build_canyon(c):
    tree = c.tree(CANYON, "A canyon: a level rim along the left and the right edge, and between them broken ground of terraced ridges over a stepped floor.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which canyon: how the ridges are broken up, and how many terraces.", 42, 0, 1000000)
    for name, description, default, low, high in [
        ("Width", "Metres along X, from rim to rim.", 30, .5, 2000),
        ("Depth", "Metres along Y, the way the canyon runs.", 30, .5, 2000),
        ("Height", "Metres from the lowest point of the floor to the highest ground.", 8, .1, 1000),
        ("Detail", "Metres between the sheet's points. At most 1025 points lie along a side.", .25, .02, 50),
        ("Features", "How many times Infinigen's pattern fits across the width: four thirds of a winding ridge, and the floor's broadest steps half as wide as the sheet.", 1, .1, 32),
        ("Distortion", "How far turbulence breaks the ridges up. The seed varies it by a fortieth. 0 leaves smooth ridges that wind along the canyon.", CANYON_DISTORTION, 0, 8),
        ("Floor", "The height of the floor's lowest step, as a share of the ridges' height.", CANYON_FLOOR, 0, 1),
        ("Floor Relief", "How far the floor's steps rise above the lowest: 1 raises the highest by a third of the ridges' height. 0 leaves a level floor.", CANYON_FLOOR_RELIEF, 0, 2),
        ("Rim", "The level the left and right edges are brought to, as a share of the ridges' height.", CANYON_RIM, 0, 1),
        ("Edge Falloff", "How far the rims reach in: 2 runs out evenly to the middle, higher values leave narrower rims, 0 no rims.", CANYON_FALLOFF, 0, 64),
        ("Terraces", "How many terraces the ridges' height is stepped in. The seed draws from 6 to 11 at 8.5, and as many more or fewer at another number. 0 cuts none.", CANYON_MIDDLE, 0, 32),
        ("Plateau", "The share of the ridges' height above which the ground is cut flat. 1 cuts nothing.", CANYON_PLATEAU, .3, 1),
    ]:
        c.socket(tree, name, "INPUT", "NodeSocketFloat", description, default, low, high)
    c.socket(tree, "Octaves", "INPUT", "NodeSocketInt", "Layers of turbulence, each twice as fine and half as strong as the one before.", CANYON_OCTAVES, 1, 14)
    c.socket(tree, "Smooth", "INPUT", "NodeSocketBool", "Shade the sheet smooth. Off leaves every facet flat, as Infinigen makes it.", False)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The canyon as an open sheet, centred on its footprint with its lowest point at 0. Slots: Canyon Wall, then Canyon Floor.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    value = lambda name: c.F(b, source[name])
    falloff, terraces = value("Edge Falloff"), value("Terraces")
    mesh, x, y = sheet(c, b, source)

    # The add-on's sheet is 2 wide: `across` runs from -1 at the left edge to 1 at the right, and the pattern is laid
    # out in those units, as many times finer as Features says.
    across = x * 2 / value("Width")
    scale = value("Features") * 2 / value("Width")
    along_x, along_y = x * scale / CANYON_SIZE[0], y * scale / CANYON_SIZE[1]
    # The ridges: a sine wave along X whose phase a second sine moves along Y, so its crests wind (the marble's shape
    # "Wave"). Hard turbulence is added to the phase. The wave lies where the source's does for every seed.
    winding = b.sin(along_x * math.tau + b.sin((along_y + CANYON_START) * math.tau))
    distortion = value("Distortion") * (1 + normal(b, DRAW_A, DRAW_B) * CANYON_DISTORTION_SPREAD)
    ridges = .5 - b.sin(winding + hard_turbulence(c, b, b.xyz(along_x, along_y, 0), value("Octaves")) * distortion) * .5
    # The floor fills the ground between the ridges up to its steps.
    floor = value("Floor") + stepped_floor(c, b, b.xyz(x, y, 0) * (scale / FLOOR_SIZE)) * value("Floor Relief")
    ground = b.max(ridges, floor)
    # The rims: towards the left and the right edge the ground is brought to one level.
    inside = 1 - b.smoothstep(0, 1, b.math("POWER", b.abs(across), falloff / 2))
    inside = b.mix(b.gt(falloff, 0), 1, inside)
    ground = (ground - value("Rim")) * inside + value("Rim")
    # The terraces: a notch at every step, deepest in its middle. The number is drawn as the source draws it, so a
    # seed has as many in both. Then the top is cut flat.
    steps = terraces * b.floor(b.seeded(*CANYON_STRATA, SOURCE, index=CANYON_STRATA_ARGUMENT)) / CANYON_MIDDLE
    notch = b.abs(b.sin(ground * steps * math.pi)) * (NOTCH / b.max(steps, 1e-6))
    relief = b.min(value("Plateau"), ground - notch * b.gt(terraces, 0))
    # The floor's material lies where the floor shows between the ridges, inside the rims.
    shows = b.gt(b.gt(floor, ridges) * inside, .5)
    parts = [("Canyon Wall", STONE, None), ("Canyon Floor", SAND, lambda share: shows)]
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], raise_sheet(c, b, mesh, x, y, relief, source, parts))
    return tree


def build(c):
    return {RIVER: build_river(c), CANYON: build_canyon(c)}
