"""Cliffs and mesas as groups (docs/geometry-nodes.md), measured against the Infinigen cliff and mesa sources in
test/blender/oracles/cliff.test.ts and mesa.test.ts.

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

Mesa is a sheet raised by two noises multiplied. The cracks are half of Worley's F2 - F1, read at a place that six
octaves of Perlin turbulence have moved, further the more distortion, so the borders between the cells bend. The blocks
are Musgrave's heterogeneous terrain (Ebert et al., Texturing and Modeling) over Worley's F1 at twice the cracks' scale.
Their product is raised above the cracks' ground, brought down to level ground at the border, notched into terraces and
cut flat at the top.

Its numbers are the parameters of Infinigen2's `landscape_mesa_rand`, under the same licence. What A.N.T. Landscape makes
of them was measured in the same way, with the add-on's seed at 0, where its noise starts at a known place: the field is
a factor times `mathutils.noise.hetero_terrain` at twice the place, exactly; the factor has the average and steepness of
half of F2 - F1 over 40 stretches of noise; it is read at the place moved along (1, 1, 1) by the distortion times a
quarter of 1 + `mathutils.noise.turbulence_vector`'s first number (six octaves of the older Perlin noise), which explains
the field at three distortions to within 0.001; then height and offset, the border, the terraces and the cut follow in
that order, each exact to within 0.00004. The preset's `vl_basis_type`, `hard_noise`, `amplitude` and `gain` change
nothing in this kind of noise.
"""
import math

import bpy

FAMILY = "cliffs"
CLIFF, MESA = "Cliff", "Mesa"
STONE = (.295, .275, .235)  # the base colour of the A.N.T. landscape sources' relief (world_sources.py)
GROUPS = (CLIFF, MESA)
GEOMETRY_KINDS = {name: {"inputs": {}, "outputs": {"Mesh": "mesh"}} for name in GROUPS}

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
CRACKS, BEND, BLOCKS = (5, 6, 7), (8, 9, 10), (11, 12, 13)  # the mesa's three noises, each moved along three axes
# The Infinigen sources (world_sources.py) draw a preset's n-th argument as the seed function's number of slot 0 and
# index n. A group that draws the same number has, for the same seed, the same value as its source.
SOURCE = 0
MESA_SIZE_ARGUMENT = 3  # noise_size is landscape_mesa_rand's fourth argument

# Infinigen2's landscape_mesa_rand. Heights are shares of the height the mesa is cut at (maximum, 0.25).
MESA_SIZE = (.5, 1.)  # noise_size is drawn between these: 2 / noise_size blocks lie across the width
MESA_MIDDLE = .75  # the middle of that, which Features is given at
MESA_DISTORTION = 1.15  # distortion, the mean of the normal distribution it is drawn from
MESA_DISTORTION_SPREAD = .01 / 1.15  # that distribution's standard deviation, as a share of the mean
MESA_OCTAVES = 8  # noise_depth, which the preset leaves at the add-on's 8
MESA_GROUND = .2 / .25  # height_offset / maximum
MESA_RISE = .5 / .25  # height, which the preset leaves at the add-on's 0.5, / maximum
MESA_TERRACES = 2 * 2.25 * .25  # 2 * strata * maximum: strata type "Sharp Sub" cuts a notch every 1 / (2 * strata)
MESA_FALLOFF = 3  # falloff_x and falloff_y, with edge_falloff "X Y"
# What A.N.T. Landscape makes of them, measured on its output (docs/geometry-nodes.md#mesa).
BEND_REACH = .25  # the cracks are read this far along (1, 1, 1) per unit of distortion, times 1 + turbulence
BEND_OCTAVES = 6  # that turbulence's octaves
OLDER_PERLIN = 1.075  # it is Blender's older Perlin noise, which spreads this much wider than the Noise Texture node's
NOTCH = math.pi / 10  # a terrace's notch is this deep, divided by the number of terraces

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


def build_mesa(c):
    tree = c.tree(MESA, "A mesa: a flat-topped block of rock, split by cracks and stepped at its sides, on level ground.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which mesa: every block and crack.", 42, 0, 1000000)
    for name, description, default, low, high in [
        ("Width", "Metres along X.", 30, .5, 2000),
        ("Depth", "Metres along Y.", 30, .5, 2000),
        ("Height", "Metres from the ground to the flat top.", 8, .1, 1000),
        ("Detail", "Metres between the sheet's points. At most 1025 points lie along a side.", .25, .02, 50),
        ("Features", "How many blocks lie across the width. The seed varies it from three quarters to one and a half times as many.", 2 / MESA_MIDDLE, .25, 32),
        ("Distortion", "How far the cracks between the blocks are bent. The seed varies it by a hundredth. 0 leaves them straight.", MESA_DISTORTION, 0, 4),
        ("Ground", "How high the rock stands where a crack runs, before the terraces are cut, as a share of the height. Less cuts the cracks deeper.", MESA_GROUND, 0, 1),
        ("Rise", "How far the blocks rise above that, in heights. More raises more of the mesa to its flat top.", MESA_RISE, 0, 8),
        ("Terraces", "How many terraces the sides step down in, from the top to the ground. 0 cuts none.", MESA_TERRACES, 0, 16),
        ("Edge Falloff", "How the border runs out to level ground: 2 leaves a round foot, higher values fill the corners, 0 leaves the edges open.", MESA_FALLOFF, 0, 64),
    ]:
        c.socket(tree, name, "INPUT", "NodeSocketFloat", description, default, low, high)
    c.socket(tree, "Octaves", "INPUT", "NodeSocketInt", "Layers of blocks, each half as large as the one before.", MESA_OCTAVES, 1, 12)
    c.socket(tree, "Smooth", "INPUT", "NodeSocketBool", "Shade the sheet smooth. Off leaves every facet flat, as Infinigen makes it.", False)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The mesa as an open sheet, centred on its footprint with the ground at 0.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    value = lambda name: c.F(b, source[name])
    width, depth, falloff, terraces = value("Width"), value("Depth"), value("Edge Falloff"), value("Terraces")
    one = lambda low, high, slot: b.seeded(low, high, slot, index=0)  # a number of the whole mesa
    shift = lambda slots: b.xyz(*(one(-100, 100, slot) for slot in slots))
    mesh, x, y = sheet(c, b, source)
    # The size is drawn as the source draws it, so a seed has blocks of the same size in both.
    place = b.position() * (value("Features") * MESA_MIDDLE / b.seeded(*MESA_SIZE, SOURCE, index=MESA_SIZE_ARGUMENT) / width)

    def voronoi(feature, vector, scale=1):
        made = b.add("ShaderNodeTexVoronoi", voronoi_dimensions="3D", feature=feature, distance="EUCLIDEAN", normalize=False)
        b.feed(made.inputs["Vector"], vector)
        b.feed(made.inputs["Scale"], scale)
        made.inputs["Detail"].default_value = 0
        return c.F(b, made.outputs["Distance"])

    # The cracks: half of Worley's F2 - F1, 0 on the borders between cells, read at a place that turbulence has moved
    # the same way along all three axes. That bends the borders.
    turbulence = b.add("ShaderNodeTexNoise", noise_dimensions="3D", noise_type="FBM", normalize=False)
    b.feed(turbulence.inputs["Vector"], place + shift(BEND))
    for name, setting in (("Scale", 1), ("Detail", BEND_OCTAVES - 1), ("Roughness", .5), ("Lacunarity", 2)):
        turbulence.inputs[name].default_value = setting
    distortion = value("Distortion") * (1 + normal(b, DRAW_A, DRAW_B) * MESA_DISTORTION_SPREAD)
    bend = (c.F(b, turbulence.outputs[0]) * OLDER_PERLIN + 1) * (distortion * BEND_REACH)
    moved = place + shift(CRACKS) + b.xyz(bend, bend, bend)
    cracks = (voronoi("F2", moved) - voronoi("F1", moved)) * .5

    # The blocks: Musgrave's heterogeneous terrain over Worley's F1 at twice the cracks' scale, with offset 1, so every
    # octave is twice the distance to the nearest centre. The first is the height itself, every later one multiplies
    # what is there by 1 + its own, half as strong each time.
    start, end, inside, k = b.repeat(source["Octaves"], [("Blocks", 1)])
    nearest = voronoi("F1", place + shift(BLOCKS), b.math("POWER", 2, k + 1))
    b.feed(end.inputs["Blocks"], inside["Blocks"] * (b.gt(k, .5) + nearest * b.math("POWER", 2, 1 - k)))
    raised = value("Ground") + cracks * c.F(b, end.outputs["Blocks"]) * value("Rise")

    # The border: a superellipse inscribed in the footprint, inside which the ground rises smoothly to the middle.
    out = lambda at, metres: b.math("POWER", b.min(1, b.abs(at) * 2 / metres), falloff)
    foot = 1 - b.smoothstep(0, 1, b.sqrt(out(x, width) + out(y, depth)))
    raised = raised * b.mix(b.gt(falloff, 0), 1, foot)
    # The terraces: a notch at every step, deepest in its middle. Then the top is cut flat.
    notch = b.abs(b.sin(raised * terraces * math.pi)) * (NOTCH / b.max(terraces, 1e-6))
    relief = b.clamp01(raised - notch * b.gt(terraces, 0))
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], raise_sheet(c, b, mesh, x, y, relief, value("Height"), source["Smooth"], MESA))
    return tree


def build(c):
    return {CLIFF: lambda: build_cliff(c), MESA: lambda: build_mesa(c)}
