"""Shader-node groups the library offers as materials (asset-tooling#1309, docs/geometry-nodes.md#materials).

Each group takes values and gives the surface a bake reads: Color, Roughness, Metallic and Normal. Color and Roughness are
inputs of every group, because a material shows them wherever its nodes do not travel. The patterns are solid: they
follow the mesh's own coordinates in metres, so a mesh needs no UVs and a bigger mesh shows more of the pattern, not a
larger one. Numbers come from Blender's noise textures, moved by an offset the Seed decides; the library's Seeded Value is
a Geometry Nodes tree and cannot run in a shader.
"""

import bpy

FAMILY = "materials"
STONE, WOOD, PLASTER = GROUPS = ("Stone Material", "Wood Material", "Plaster Material")
c = None  # the core module's namespace, set by build()

SEED_MAX = 16777215  # a shader's numbers are float32, exact up to here
OFFSET = 200.0  # how far, in pattern sizes, a seed moves the pattern


class Surface:
    """One group being built: its settings, the noise its pattern is made of, and its four outputs."""

    def __init__(self, name, description, settings):
        self.tree = bpy.data.node_groups.new(name, "ShaderNodeTree")
        self.tree.description = description
        for setting, kind, note, default, low, high in settings:
            c.socket(self.tree, setting, "INPUT", kind, note, default, low, high)
        c.socket(self.tree, "Seed", "INPUT", "NodeSocketInt", "Another seed moves the pattern elsewhere.", 0, 0, SEED_MAX)
        for output, kind, note in (("Color", "Color", "Base colour."), ("Roughness", "Float", "Roughness."),
                                   ("Metallic", "Float", "Metallic."), ("Normal", "Vector", "Normal with the relief.")):
            c.socket(self.tree, output, "OUTPUT", f"NodeSocket{kind}", note)
        self.b = c.Builder(self.tree)
        self.inputs = {socket.name: socket for socket in self.b.add("NodeGroupInput").outputs}

    def __getitem__(self, name):
        return c.F(self.b, self.inputs[name])

    def position(self):
        """The mesh's own coordinates in metres."""
        return c.V(self.b, self.b.add("ShaderNodeTexCoord").outputs["Object"])

    def offset(self):
        """The seed's place in the pattern."""
        random = self.b.add("ShaderNodeTexWhiteNoise", noise_dimensions="1D")
        self.b.feed(random.inputs["W"], self["Seed"])
        return c.V(self.b, random.outputs["Color"]) * OFFSET

    def noise(self, at, scale, detail=3.0, rough=0.5):
        """Fractal noise round 0.5."""
        made = self.b.add("ShaderNodeTexNoise", noise_dimensions="3D")
        for name, value in (("Vector", at), ("Scale", scale), ("Detail", detail), ("Roughness", rough)):
            self.b.feed(made.inputs[name], value)
        return c.F(self.b, made.outputs[0])

    def cracks(self, at, scale, width, wander):
        """1 on a net of thin cracks and 0 beside them, ``width`` in pattern sizes. ``wander`` bends the net."""
        bend = self.b.add("ShaderNodeTexNoise", noise_dimensions="3D")
        for name, value in (("Vector", at), ("Scale", scale * 2.0), ("Detail", 3.0)):
            self.b.feed(bend.inputs[name], value)
        cells = self.b.add("ShaderNodeTexVoronoi", feature="DISTANCE_TO_EDGE")
        self.b.feed(cells.inputs["Vector"], at + c.V(self.b, bend.outputs["Color"]) * wander)
        self.b.feed(cells.inputs["Scale"], scale)
        return 1.0 - self.b.smoothstep(0.0, width, c.F(self.b, cells.outputs["Distance"]))

    def done(self, shade, roughness, height):
        """The outputs: Color times the ``shade``, and a relief of Relief metres for a ``height`` from 0 to 1."""
        b, out = self.b, self.b.add("NodeGroupOutput")
        color = b.vscale(self.inputs["Color"], shade)
        bump = b.add("ShaderNodeBump")
        b.feed(bump.inputs["Strength"], 1.0)
        b.feed(bump.inputs["Distance"], self["Relief"])
        b.feed(bump.inputs["Height"], height)
        for name, value in (("Color", color), ("Roughness", b.clamp01(roughness)), ("Metallic", b.const(0.0)), ("Normal", bump.outputs["Normal"])):
            b.feed(out.inputs[name], value)
        return self.tree


def settings(color, roughness, size, size_note, relief, *own):
    """The settings every group shares, with a group's ``own`` before Relief."""
    number = "NodeSocketFloat"
    return [
        ("Color", "NodeSocketColor", "The material's mean colour, linear.", (*color, 1.0), None, None),
        ("Roughness", number, "The material's mean roughness.", roughness, 0.0, 1.0),
        ("Size", number, size_note, size, 0.005, 100.0),
        *own,
        ("Relief", number, "Metres between the deepest and the highest point of the baked relief. 0 is smooth.", relief, 0.0, 0.5),
    ]


def share(name, note, default):
    return (name, "NodeSocketFloat", note, default, 0.0, 1.0)


def build_stone():
    s = Surface(STONE, "Weathered rock: uneven patches, a coarse grain and thin cracks. A solid pattern that needs no UVs.", settings(
        (0.30, 0.28, 0.25), 0.9, 0.8, "Metres across a weathered patch.", 0.03,
        share("Cracks", "How dark and deep the cracks are. 0 leaves none.", 0.5)))
    b = s.b
    at = s.position() * (1.0 / s["Size"]) + s.offset()
    patches, grain = s.noise(at, 1.0, 4.0, 0.55), s.noise(at, 9.0, 5.0, 0.65)
    crack = s.cracks(at, 1.1, 0.035, 0.35) * b.smoothstep(0.42, 0.6, s.noise(at, 0.7, 2.0)) * s["Cracks"]
    shade = (1.0 + (patches - 0.5) * 1.5 + (grain - 0.5) * 0.9) * (1.0 - crack * 0.7)
    height = patches * 0.45 + grain * 0.35 + (1.0 - crack) * 0.2
    return s.done(shade, s["Roughness"] + (grain - 0.5) * 0.25, height)


def build_wood():
    s = Surface(WOOD, "Solid timber: growth rings round a grain axis, with fibres along it. Cut ends show the rings, sides the grain.", settings(
        (0.22, 0.125, 0.065), 0.75, 0.03, "Metres between two growth rings.", 0.004,
        ("Grain Axis", "NodeSocketInt", "The axis the fibres run along: 0 is X, 1 is Y, 2 is Z, up.", 2, 0, 2),
        share("Contrast", "How dark the late wood of a ring is.", 0.55)))
    b = s.b
    x, y, z = b.split(s.position())
    is_x, is_y = 1.0 - b.gt(s["Grain Axis"], 0.5), b.gt(s["Grain Axis"], 0.5) * (1.0 - b.gt(s["Grain Axis"], 1.5))
    is_z = b.gt(s["Grain Axis"], 1.5)
    along = x * is_x + y * is_y + z * is_z
    # The two directions across the grain.
    u, v = y * is_x + z * is_y + x * is_z, z * is_x + x * is_y + y * is_z
    size, offset = s["Size"], s.offset()
    across = lambda stretch: b.xyz(u / size, v / size, along / size * stretch) + offset
    # A tree's rings are not round: they wander over a few rings, slowly along the trunk.
    wander = (s.noise(across(0.04), 0.12, 2.0) - 0.5) * 7.0
    # The heart lies outside most pieces, as in sawn timber.
    radius = b.sqrt((u / size + 5.0) ** 2.0 + (v / size + 8.0) ** 2.0) + wander
    ring = b.modulo(radius, 1.0)
    late = b.smoothstep(0.35, 0.9, ring) * (1.0 - b.smoothstep(0.93, 1.0, ring))
    fibres, tone = s.noise(across(0.03), 5.0, 3.0, 0.6), s.noise(across(0.02), 0.25, 2.0)
    shade = (1.18 - late * s["Contrast"] * 0.75) * (1.0 + (fibres - 0.5) * 0.9 + (tone - 0.5) * 0.7)
    return s.done(shade, s["Roughness"] + (fibres - 0.5) * 0.3 - late * 0.08, late * 0.45 + fibres * 0.55)


def build_plaster():
    s = Surface(PLASTER, "Lime plaster laid by hand: soft trowel swells, a fine sand grain, stains and hairline cracks.", settings(
        (0.62, 0.55, 0.44), 0.92, 0.9, "Metres across one swell of the trowel.", 0.012,
        share("Stains", "How far weather has stained the plaster. 0 leaves it clean.", 0.4),
        share("Cracks", "How dark and deep the hairline cracks are. 0 leaves none.", 0.35)))
    b = s.b
    at = s.position() * (1.0 / s["Size"]) + s.offset()
    swells, sand = s.noise(at, 1.6, 2.0, 0.45), s.noise(at, 45.0, 2.0, 0.6)
    stains = b.smoothstep(0.45, 0.72, s.noise(at, 0.9, 5.0, 0.62)) * s["Stains"]
    crack = s.cracks(at, 0.8, 0.012, 0.5) * b.smoothstep(0.48, 0.62, s.noise(at, 0.5, 2.0)) * s["Cracks"]
    shade = (1.04 + (swells - 0.5) * 0.35 + (sand - 0.5) * 0.25) * (1.0 - stains * 0.45) * (1.0 - crack * 0.75)
    height = swells * 0.7 + sand * 0.12 + (1.0 - crack) * 0.18
    return s.done(shade, s["Roughness"] + (sand - 0.5) * 0.12 - stains * 0.1, height)


def build(core):
    global c
    c = core
    return {tree.name: tree for tree in (build_stone(), build_wood(), build_plaster())}
