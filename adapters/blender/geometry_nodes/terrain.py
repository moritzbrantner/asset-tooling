"""Terrain relief as a group (asset-tooling#1245, docs/geometry-nodes.md).

Terrain is a sheet raised by heterogeneous fractal noise, the published method for relief that is rough on high ground
and smooth in low ground (Musgrave, "Procedural Fractal Terrains", in Ebert et al., Texturing and Modeling): every
octave multiplies the height so far by 1 + weight * (1 + noise), so detail grows where the ground is already high.
An edge falloff brings the border down to level ground. The sheet always fits the width, depth and height it is given.
Its defaults are the A.N.T. Landscape mountain, measured in test/blender/oracles/terrain.test.ts.
"""

import bpy

FAMILY = "terrain"
TERRAIN = "Terrain"
STONE = (.295, .275, .235)  # the base colour of the A.N.T. landscape sources' relief (world_sources.py)
GROUPS = (TERRAIN,)
GEOMETRY_KINDS = {TERRAIN: {"inputs": {}, "outputs": {"Mesh": "mesh"}}}

PERLIN_SPREAD = 0.265  # standard deviation of one octave of Blender's signed noise, which Contrast is given against
MOST = 1025  # points along one side, at most

# One slot of the seed function per use.
NOISE_X, NOISE_Y, NOISE_Z = range(3)


def build(c):
    tree = c.tree(TERRAIN, "A patch of mountain relief: rough heights, smooth low ground and a border that runs out level.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which relief: every hill and hollow.", 42, 0, 1000000)
    for name, description, default, low, high in [
        ("Width", "Metres along X.", 30, .5, 2000),
        ("Depth", "Metres along Y.", 30, .5, 2000),
        ("Height", "Metres from the lowest to the highest point.", 8, .1, 1000),
        ("Detail", "Metres between the sheet's points. At most 1025 points lie along a side.", .25, .02, 50),
        ("Features", "How many broad hills or hollows fit across the shorter side.", 2, .25, 32),
        ("Contrast", "How far the broad heights vary, as a share of their mean.", .36, 0, 1),
        ("Roughness", "How strong each finer octave is, as a share of the one before.", .5, 0, 1),
        ("Edge Falloff", "How the border runs out to level ground: 2 leaves a round foot, higher values fill the corners, 0 leaves the edges open.", 4, 0, 64),
        ("Plateau", "The share of the relief's height above which it is cut flat. 1 cuts nothing.", 1, .05, 1),
    ]:
        c.socket(tree, name, "INPUT", "NodeSocketFloat", description, default, low, high)
    c.socket(tree, "Octaves", "INPUT", "NodeSocketInt", "Layers of noise, each twice as fine as the one before.", 8, 1, 12)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The relief as an open sheet, centred on its footprint with its lowest point at 0.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    value = lambda name: c.F(b, source[name])
    width, depth, falloff = value("Width"), value("Depth"), value("Edge Falloff")

    sheet = b.add("GeometryNodeMeshGrid")
    for side, points, metres in (("Size X", "Vertices X", width), ("Size Y", "Vertices Y", depth)):
        b.feed(sheet.inputs[side], metres)
        b.feed(sheet.inputs[points], b.min(MOST, b.max(3, b.floor(metres / value("Detail") + 1.5))))
    x, y, _ = b.split(b.position())

    # The relief: a product over the octaves. The seed moves the sheet through the noise.
    shift = b.xyz(*(b.seeded(-100, 100, slot, index=0) for slot in (NOISE_X, NOISE_Y, NOISE_Z)))
    start, end, inside, k = b.repeat(source["Octaves"], [("Relief", 1)])
    noise = b.add("ShaderNodeTexNoise", noise_dimensions="3D", noise_type="FBM", normalize=False)
    noise.inputs["Detail"].default_value = 0
    b.feed(noise.inputs["Scale"], b.math("POWER", 2, k))
    b.feed(noise.inputs["Vector"], b.position() * (value("Features") / b.min(width, depth)) + shift)
    heights = b.max(0, 1 + c.F(b, noise.outputs[0]) * (value("Contrast") / PERLIN_SPREAD))
    # The first octave is the broad height itself, every later one adds a share of what is there.
    later = b.gt(k, .5)
    b.feed(end.inputs["Relief"], inside["Relief"] * (later + heights * b.math("POWER", value("Roughness"), k)))
    relief = c.F(b, end.outputs["Relief"])

    # The border: a superellipse inscribed in the footprint, inside which the ground rises smoothly to the middle.
    out = lambda at, metres: b.math("POWER", b.min(1, b.abs(at) * 2 / metres), falloff)
    foot = 1 - b.smoothstep(0, 1, b.sqrt(out(x, width) + out(y, depth)))
    relief = relief * b.mix(b.gt(falloff, 0), 1, foot)
    geometry = b.store(sheet.outputs["Mesh"], "terrain_relief", relief)
    relief = b.attribute("terrain_relief")

    # Fit to Height, from the lowest point. A plateau cuts the top off first.
    extremes = b.add("GeometryNodeAttributeStatistic", data_type="FLOAT", domain="POINT")
    b.feed(extremes.inputs["Geometry"], geometry)
    b.feed(extremes.inputs["Attribute"], relief)
    low, high = (c.F(b, extremes.outputs[name]) for name in ("Min", "Max"))
    rise = b.min(value("Plateau"), (relief - low) / b.max(high - low, 1e-6)) / value("Plateau")
    geometry = b.set_position(geometry, b.xyz(x, y, rise * value("Height")))
    clean = b.add("GeometryNodeRemoveAttribute")
    b.feed(clean.inputs["Geometry"], geometry)
    clean.inputs["Name"].default_value = "terrain_relief"
    smooth = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
    b.feed(smooth.inputs["Geometry"], clean.outputs["Geometry"])
    # One plain material, so a viewer shows stone. Rock Field and the bakes put their own in its place.
    stone = bpy.data.materials.new(TERRAIN)
    stone.diffuse_color = (*STONE, 1)
    if stone.node_tree:
        shader = stone.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = stone.diffuse_color
        shader.inputs["Roughness"].default_value = .91
    paint = b.add("GeometryNodeSetMaterial")
    b.feed(paint.inputs["Geometry"], smooth.outputs["Geometry"])
    paint.inputs["Material"].default_value = stone
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], paint.outputs["Geometry"])
    return {TERRAIN: tree}
