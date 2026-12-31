"""Small plants as groups (asset-tooling#1329, docs/geometry-nodes.md).

Plant is a rosette: leaves round a short stem, each a golden angle on from the one before, the lowest standing steepest.
It is a port of Infinigen's basal plant, `plant_phyllo_basal_rand` in infinigen2/objects/phyllo_plant.py with the leaves
of leaf.py and leaf_broadleaf.py (Infinigen 1.27.0): the same layout, leaf outlines, stalk, stem and bending, and the same
ranges for what a seed decides. Its numbers come from the library's seed function, so a seed here is not Infinigen's
plant of that seed. Left out are the veins Infinigen presses into a leaf, at most 0.4 % of its length deep.
test/blender/oracles/plant.test.ts measures both. One thing is not Infinigen's, by the owner's decision of 2026-12-24
(asset-tooling#1344): Foot on Ground, on by default, stands the plant on its stem's foot and lets no leaf hang under
the ground. Off stands it on its lowest point, as Infinigen does, and is what the comparison runs with.

Flower is a flower head without a stem: petals round a flat centre that grains stand on, each petal a radian round from
the one before and tilted a little further. It is a port of Infinigen's `flower_rand` in infinigen2/objects/flower.py:
the same petal, curled along a curve, the same layout, centre and grains, and the same ranges for what a seed decides.
test/blender/oracles/flower.test.ts measures both.

The ported code is under this licence (licenses/infinigen-BSD-3-Clause.txt, THIRD_PARTY_NOTICES.md):

  BSD 3-Clause License. Copyright (c) 2023, Princeton University

  Redistribution and use in source and binary forms, with or without modification, are permitted provided that the
  following conditions are met:

  1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following
     disclaimer.
  2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following
     disclaimer in the documentation and/or other materials provided with the distribution.
  3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote
     products derived from this software without specific prior written permission.

  THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
  INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
  DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
  SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
  SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
  WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
  OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
"""
import math

import bpy

FAMILY = "plants"
PLANT, FLOWER = "Plant", "Flower"
GROUPS = (PLANT, FLOWER)
GEOMETRY_KINDS = {name: {"inputs": {}, "outputs": {"Mesh": "mesh"}} for name in GROUPS}

# Material slots by part, with a plain colour each.
SLOTS = {"Plant Leaf": (.09, .27, .045), "Plant Stem": (.23, .42, .07)}
FLOWER_SLOTS = {"Flower Petal": (.84, .15, .16), "Flower Centre": (.94, .64, .13)}
UV = "UVMap"  # on leaves and petals: u across the width, v from foot to tip

# --- What Infinigen draws for one basal plant, as (least, most). A setting's default is the middle of its range. ---
STEM_HEIGHT, STEM_RADIUS = (.008, .04), (.0125, .019)  # metres; the radius is of a plant with leaves 0.33 m long
LEAF_LENGTH, LEAF_SIZE = (.09, .24), (.75, 1.4)  # metres, and a factor on them that also makes a leaf hang further
EACH_LEAF = (.55, 1.45)  # a leaf's length against its plant's
UPPER, LOWER = (.12, .35), (.85, 1.35)  # radians above level, of the top leaf and of the lowest
STALK = (0, .28)  # the share of a leaf that is stalk
WIDTH = (.5, 1.2)
FIRST = .15  # the lowest leaf sits at most this far up the stem; the cube of a number in [0, 1) of it
LEAN, MOST_LEAN = 20, 55  # degrees: the stem's lean each way is Gaussian with this deviation, and no more than that
WANDER = (0, .025)  # how far the stem strays sideways, as a share of its height
HANDLES = (6, 11)  # points the stem's curve is drawn through, whole numbers below the upper
BEND, DROOP, TWIST, WAVE = (.03, .22), (0, .9), (5, 35), (0, .035)  # TWIST in degrees
ROLL = .1  # radians a leaf is rolled about its own length, either way
GOLDEN = 2.3998  # radians from one leaf to the next
INNER = .8  # the lowest leaf sits this share of the stem's radius from its axis, the top one on its bark
TAPER = .25  # the stem narrows by this share towards its top
STALK_WIDTH = .03  # a stalk's diameter as a share of its leaf's length
REFERENCE_LEAF = .33  # metres of leaf a stem of STEM_RADIUS carries
# As Infinigen builds it, which Detail 1 gives: a leaf of 20 rows of 5 faces, tubes of 12 sides, a stalk of 8 parts,
# 4 rings of the stem per handle, each curve between two handles evaluated at 8 points.
ROWS, COLUMNS, SIDES, STALK_PARTS, RINGS, RESOLUTION = 20, 5, 12, 8, 4, 8
# Infinigen's stem has 12 sides that touch a circle of its radius from outside. With fewer sides the corners stay there.
STEM_CORNERS = 1 / math.cos(math.pi / SIDES)
LONG = 1.2  # a leaf's outline is drawn this long and then brought to a length of 1
WELD = 1e-4  # the points of a leaf's first and last row, which the outline brings together, become one
MOST_STALK = .9

middle = lambda span: (span[0] + span[1]) / 2
radians = lambda degrees: degrees * (math.pi / 180)


class Leaf:
    """A leaf's shape, as curves over where along it a point is (0 at the foot, 1 at the tip)."""

    def __init__(self, midrib, outline, arch, crease, lift, hollow=None):
        self.midrib, self.outline, self.arch, self.crease, self.lift, self.hollow = midrib, outline, arch, crease, lift, hollow


# Infinigen's leaf_simple: widest a third of the way up and running to a long point, arched along its length.
NARROW = Leaf(
    midrib=[(0, .5), (.25, .4953), (.75, .5117), (1, .5)],  # where its middle line runs, .5 being straight
    outline=[(0, 0), (.3058, .2704), (.7851, .1213), (1, 0)],  # half its width
    arch=[(0, .5), (.6663, .5778), (1, .5)],  # how it rises along its length, .5 being flat
    crease=[(0, .5), (.4, .5696), (.5, .5), (.6, .5696), (1, .5)],  # and across its width
    lift=(1.5, .15),  # how far the arch and the crease lift it
)
# Infinigen's leaf_broadleaf: an even oval, nearly flat, hollowed like a spoon towards its tip.
BROAD = Leaf(
    midrib=[(0, .5), (.25, .4963), (.75, .5037), (1, .5)],
    outline=[(0, 0), (.2143, .2259), (.7134, .2185), (1, 0)],
    arch=[(0, .5), (.3781, .5309), (1, .5)],
    crease=[(0, .5), (.4, .522), (.5, .5), (.6, .522), (1, .5)],
    lift=(1, .2),
    # The hollow: how much of it there is along the leaf, how deep by the distance in from the edge, and its size.
    hollow=([(0, 0), (.5182, 1), (1, 1)], [(.0045, .0063), (.0409, .0375), (.4182, .05), (1, 0)], .7),
)

# One slot of the seed function per use.
(S_STEM_HEIGHT, S_STEM_RADIUS, S_LEAF_LENGTH, S_LEAF_SIZE, S_UPPER, S_LOWER, S_STALK, S_KIND, S_WIDTH, S_FIRST, S_LEAN, S_WANDER,
 S_HANDLES, S_BEND, S_DROOP, S_TWIST, S_WAVE, S_PHASE, S_EACH, S_STRAY, S_SWAY) = range(0, 84, 4)
S_LEAN_AGAIN = 84  # 8 slots: the stem's lean drawn again, should the first number be out of range

# --- What Infinigen draws for one flower: (least, most), or a Gaussian's (mean, deviation). ---
F_RADIUS, F_CENTRE = (.05, .2), (.05, .2)  # metres from the middle to the tip of a petal lying flat, and the centre's share of it
F_PETALS, FEWEST, MOST = (20, 5), 10, 40  # how many petals' feet go round the centre, a Gaussian within the two limits
CROWD = 1.2  # this many times as many petals are set as go round, so they overlap
F_TOP, WIDEST, NARROWEST = (.7, .3), 2, 1.2  # a petal's width near its tip against the radius; at least this much of its foot's
F_GRAIN = (.0005, .002)  # metres, a grain's radius
F_OUTER, STEEPEST = (-20, 60), 100  # degrees above level of the first petal; the last is drawn between that and STEEPEST
F_WRINKLE, F_CURL = (.003, .02), (30, 50)  # metres, and degrees a petal's tip is curled up by
RUFFLE = .025  # metres: how far, at most twice over, a petal's points are pushed about
PETAL_ROLL = .1  # radians a petal is rolled about its length, either way
# A petal: how sharply its sides round off towards the tip, and the dent in the tip's line, as a power and a depth.
BEVEL, POINT, POINT_DEPTH = 1.83, .56, -.1
GRAIN_LONG, GRAIN_SHAPE = 10, [(0, .03), (.3159, .4469), (1, .0156)]  # a grain's length in radii, and a third of its radius along it
GRAIN_SPREAD, GRAIN_TURN = (.34, 1.21), (0, -math.pi / 2, .0541)  # how far a grain's length varies, and the turn that stands it up
GRAINS = 5000  # per square metre of the centre's surface
LENS = .05  # the centre is a ball squashed to this share of its height
# As Infinigen builds it, which Detail 1 gives: a petal of 5 faces along by 16 across, a centre of 8 rings of 8 faces,
# grains of 6 sides in 6 parts.
PETAL_ALONG, PETAL_ACROSS, CENTRE_RINGS, GRAIN_SIDES, CURVE_PARTS = 5, 16, 8, 6, 8
(F_S_RADIUS, F_S_CENTRE, F_S_GRAIN, F_S_OUTER, F_S_INNER, F_S_WRINKLE, F_S_ROLL, F_S_GRAINS, F_S_PETALS, F_S_TOP, F_S_CURL) = (*range(0, 32, 4), 32, 40, 48)

# How far over the ground a leaf rests with Foot on Ground, in metres at Scale 1: in the ground's own plane it would
# flicker against level terrain (asset-tooling#1435).
CLEARANCE = .002


def build(c):
    paints = lambda slots: {name: material(name, rgb) for name, rgb in slots.items()}
    green, coloured = paints(SLOTS), paints(FLOWER_SLOTS)
    return {PLANT: lambda: plant(c, green), FLOWER: lambda: flower(c, coloured)}


class Draws:
    """What a seed decides for a whole plant: numbers of Seeded Value at index 0, one slot each."""

    def __init__(self, c, b, variety):
        self.c, self.b, self.variety = c, b, variety

    def once(self, span, slot):
        return self.b.seeded(span[0], span[1], slot, 0)

    def strays(self, drawn, centre):
        """The factor on a setting that stands for `centre`, the middle of what Infinigen draws, when the seed drew `drawn`."""
        return 1 + self.variety * (drawn / centre - 1)

    def vary(self, span, slot):
        return self.strays(self.once(span, slot), middle(span))

    def gaussian(self, slot):
        """A number of the standard normal distribution, from two slots."""
        b = self.b
        return b.sqrt(b.math("LOGARITHM", b.max(1e-7, self.once((0, 1), slot)), math.e) * -2) * b.cos(self.once((0, math.tau), slot + 1))

    def within(self, mean, deviation, low, high, slots):
        """A Gaussian number between `low` and `high`, as Infinigen's clip_gaussian draws it: drawn again while it is
        outside. Here at most as often as there are `slots` (two of the seed function each), and then held at the limit."""
        b = self.b
        drawn = b.max(low, b.min(high, mean + deviation * self.gaussian(slots[-1])))
        for slot in reversed(slots[:-1]):
            earlier = mean + deviation * self.gaussian(slot)
            # A switch and not a blend, which would round the number it lets through.
            made = b.add("GeometryNodeSwitch", input_type="FLOAT")
            b.feed(made.inputs["Switch"], (1 - b.gt(low, earlier)) * (1 - b.gt(earlier, high)))
            b.feed(made.inputs["False"], drawn)
            b.feed(made.inputs["True"], earlier)
            drawn = self.c.F(b, made.outputs["Output"])
        return drawn


def plant(c, materials):
    tree = c.tree(PLANT, "A rosette of leaves round a short stem, as Infinigen's basal plant grows it: each leaf a golden angle on from the one before, the lowest standing steepest.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which plant: its kind of leaf, how far its proportions stray from the settings (see Variety), its stem's lean, and each leaf's own size, roll and bend.", 42, 0, 1000000)
    c.socket(tree, "Leaves", "INPUT", "NodeSocketInt", "How many leaves. 0 leaves the bare stem.", 12, 0, 128)
    for name, description, default, low, high in [
        ("Scale", "The size of the whole plant: 2 is twice as large in every direction.", 1, .01, 100),
        ("Variety", "How far a seed's plant strays from the settings below: 1 as far as Infinigen's plants differ, 0 not at all. The stem's lean and each leaf's own size, roll and bend are the seed's in any case.", 1, 0, 1),
        ("Leaf Length", "Metres from a leaf's foot to its tip, stalk included, of a middling leaf. A plant's leaves are 0.55 to 1.45 of it.", middle(LEAF_LENGTH) * middle(LEAF_SIZE), .005, 5),
        ("Leaf Width", "How wide a leaf is against its shape's own width, which is 0.45 of the length for the pointed leaf and 0.38 for the broad one.", middle(WIDTH), .05, 5),
        ("Broad Leaves", "The share of seeds that grow the broad, oval leaf. The others grow the leaf that is widest near its foot and runs to a point. 0 and 1 choose one for every seed.", .5, 0, 1),
        ("Stalk", "The share of a leaf's length that is bare stalk.", middle(STALK), 0, MOST_STALK),
        ("Lower Angle", "Degrees above level at which the lowest leaf leaves the stem.", round(math.degrees(middle(LOWER)), 1), -90, 90),
        ("Upper Angle", "The same of the top leaf. The leaves between go from one to the other.", round(math.degrees(middle(UPPER)), 1), -90, 90),
        ("Droop", "How far a leaf hangs under its weight: its tip drops by this share of its length.", middle(DROOP) * middle(LEAF_SIZE), 0, 3),
        ("Leaf Bend", "How far a leaf curls along its length, up or down as its seed has it: its tip moves by up to this share of its length.", middle(BEND), 0, 1),
        ("Twist", "Degrees a leaf's tip is turned about its length against its foot, at most, either way.", middle(TWIST), 0, 180),
        ("Wave", "How far a leaf's middle line swings sideways, as a share of its length.", middle(WAVE), 0, .5),
        ("Stem Height", "Metres of stem. The leaves sit along it.", middle(STEM_HEIGHT), .001, 5),
        ("Stem Radius", "Metres, at the foot. The top is a quarter thinner.", middle(STEM_RADIUS) * math.sqrt((1 - middle(STALK)) * middle(LEAF_LENGTH) * middle(LEAF_SIZE) / REFERENCE_LEAF), .0005, 1),
        ("Lean", "Degrees the stem's top leans away from upright, typically, in a direction the seed picks. 0 grows it straight.", LEAN, 0, MOST_LEAN),
        ("First Leaf", "Where on the stem the lowest leaf sits, as a share of its height.", FIRST / 4, 0, .9),
        ("Stem Wander", "How far the stem strays sideways along its length, as a share of its height.", middle(WANDER), 0, .5),
        ("Detail", "How finely it is built: 1 as Infinigen builds it, with 20 rows of 5 faces to a leaf and 12 sides to a stalk and to the stem. 0.5 keeps the shape for about a quarter of the triangles. 0.25 takes about a twentieth and shows its edges from near.", 1, .05, 4),
    ]:
        c.socket(tree, name, "INPUT", "NodeSocketFloat", description, default, low, high)
    c.socket(tree, "Foot on Ground", "INPUT", "NodeSocketBool", "Keeps the foot of the stem on the ground. A leaf that would hang below it hangs only as far as the ground, where its tip comes to rest, two thousandths of Scale over it. Off stands the plant on its lowest point, as Infinigen does: leaves that hang lower than the stem's foot then lift the stem off the ground, often by several centimetres.", True)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The plant, its stem over the origin and the stem's foot on the ground, with nothing below the ground (see Foot on Ground). The material slots are " + " and ".join(SLOTS) + " (the stalks are Stem). The leaves have the UV map " + UV + ", across a leaf's width and from its foot to its tip.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    value = lambda name: c.F(b, source[name])
    near = lambda a: b.floor(a + .5)
    # A setting is the middle of what Infinigen draws; the seed moves a plant off it by as much as Infinigen's does.
    draws = Draws(c, b, value("Variety"))
    once, strays, vary = draws.once, draws.strays, draws.vary

    count = value("Leaves")
    size = vary(LEAF_SIZE, S_LEAF_SIZE)
    longer = vary(LEAF_LENGTH, S_LEAF_LENGTH) * size  # this plant's leaves against Leaf Length
    stalk = b.min(MOST_STALK, value("Stalk") * vary(STALK, S_STALK))
    width = value("Leaf Width") * vary(WIDTH, S_WIDTH)
    upper, lower = radians(value("Upper Angle")) * vary(UPPER, S_UPPER), radians(value("Lower Angle")) * vary(LOWER, S_LOWER)
    droop = value("Droop") * vary(DROOP, S_DROOP) * size  # a larger kind of leaf hangs further
    bend, twist, wave = value("Leaf Bend") * vary(BEND, S_BEND), radians(value("Twist")) * vary(TWIST, S_TWIST), value("Wave") * vary(WAVE, S_WAVE)
    height = value("Stem Height") * vary(STEM_HEIGHT, S_STEM_HEIGHT)
    # Infinigen's stem is as thick as its leaves are long, by the square root.
    radius = value("Stem Radius") * vary(STEM_RADIUS, S_STEM_RADIUS) * b.sqrt(longer * (1 - stalk) / (1 - value("Stalk")))
    first = value("First Leaf") * strays(once((0, 1), S_FIRST) ** 3 * FIRST, FIRST / 4)
    wander = value("Stem Wander") * vary(WANDER, S_WANDER)
    handles = near(middle((HANDLES[0], HANDLES[1] - 1)) * strays(b.floor(once(HANDLES, S_HANDLES)), middle((HANDLES[0], HANDLES[1] - 1))))
    phase = once((0, math.tau), S_PHASE)
    detail = value("Detail")
    sides = b.max(3, near(SIDES * detail))

    # The stem's middle line: straight up, pushed over by the square of the height reached, and strayed in between.
    leans = lambda first, again: draws.within(0, value("Lean"), -MOST_LEAN, MOST_LEAN, (first, again, again + 2))
    line = b.add("GeometryNodeMeshLine")
    b.feed(line.inputs["Count"], handles)
    b.feed(line.inputs["Offset"], b.xyz(0, 0, height / (handles - 1)))
    reached = b.split(b.position())[2] / height
    lean = b.xyz(b.math("TANGENT", radians(leans(S_LEAN, S_LEAN_AGAIN))), -b.math("TANGENT", radians(leans(S_LEAN + 2, S_LEAN_AGAIN + 4))), 0) * (height * .5)
    stray = b.xyz(b.seeded(-1, 1, S_STRAY), b.seeded(-1, 1, S_STRAY + 1), 0) * (height * wander)
    bent = b.add("GeometryNodeSetPosition")
    b.feed(bent.inputs["Geometry"], line.outputs["Mesh"])
    b.feed(bent.inputs["Offset"], lean * reached ** 2 + stray * b.sin(reached * math.pi) ** 2)
    axis = b.add("GeometryNodeMeshToCurve")
    b.feed(axis.inputs["Mesh"], bent.outputs["Geometry"])
    smooth = b.add("GeometryNodeCurveSplineType", spline_type="BEZIER")
    b.feed(smooth.inputs["Curve"], axis.outputs["Curve"])
    handled = b.add("GeometryNodeCurveSetHandles", handle_type="AUTO", mode={"LEFT", "RIGHT"})
    b.feed(handled.inputs["Curve"], smooth.outputs["Curve"])
    drawn = b.add("GeometryNodeSetSplineResolution")
    b.feed(drawn.inputs["Geometry"], handled.outputs["Curve"])
    drawn.inputs["Resolution"].default_value = RESOLUTION
    stem_line = drawn.outputs["Geometry"]

    rings = b.add("GeometryNodeResampleCurve")
    b.feed(rings.inputs["Curve"], stem_line)
    b.feed(rings.inputs["Count"], b.max(2, near(handles * RINGS * detail)))
    stem = tube(c, b, rings.outputs["Curve"], sides, radius * STEM_CORNERS, 1 - TAPER * c.F(b, b.add("GeometryNodeSplineParameter").outputs["Factor"]))
    stem = paint(b, stem, materials["Plant Stem"])

    # The leaves' feet. Leaf i of n sits i of n - 1 of the way from First Leaf to the top, i golden angles round.
    feet = b.add("GeometryNodePoints")
    b.feed(feet.inputs["Count"], count)
    number = b.index()
    spiral = b.sqrt(number / count)
    up = height * (first + (.98 - first) * b.min(1, number / b.max(1, count - 1)))
    out = (INNER + (1 - INNER) * spiral) * radius * (1 - TAPER * up / height)
    turn = number * GOLDEN + phase
    on_stem = b.add("GeometryNodeSampleCurve", mode="FACTOR", data_type="FLOAT")
    b.feed(on_stem.inputs["Curves"], stem_line)
    b.feed(on_stem.inputs["Factor"], up / height)
    upright = b.add("FunctionNodeAlignRotationToVector", axis="Z", pivot_axis="AUTO")
    b.feed(upright.inputs["Vector"], on_stem.outputs["Tangent"])
    # The lowest leaf stands at Lower Angle and the top one at Upper Angle, by the square root of the way between.
    rise = lower + (upper - lower) * b.sqrt(number / b.max(1, count - 1))
    # One number of the seed gives a leaf both its size and its roll, as in Infinigen: the longer leaves roll one way.
    each = b.seeded(0, 1, S_EACH)
    lying = b.add("FunctionNodeEulerToRotation")
    b.feed(lying.inputs["Euler"], b.xyz(rise, (each * 2 - 1) * ROLL, turn - math.pi / 2))
    turned = b.add("FunctionNodeRotateRotation", rotation_space="GLOBAL")
    b.feed(turned.inputs["Rotation"], lying.outputs["Rotation"])
    b.feed(turned.inputs["Rotate By"], upright.outputs["Rotation"])
    feet = b.set_position(feet.outputs["Points"], c.V(b, on_stem.outputs["Position"]) + rotate(c, b, b.xyz(b.cos(turn) * out, b.sin(turn) * out, 0), upright.outputs["Rotation"]))
    feet = b.store(feet, "plant_turn", turned.outputs["Rotation"], "QUATERNION")
    feet = b.store(feet, "plant_size", value("Leaf Length") * longer * (EACH_LEAF[0] + (EACH_LEAF[1] - EACH_LEAF[0]) * each))
    feet = b.store(feet, "plant_sway", b.xyz(*(b.seeded(-1, 1, S_SWAY + use) for use in range(3))), "FLOAT_VECTOR")
    feet = b.store(feet, "plant_leaf", number)  # which leaf a point is of
    long = b.attribute("plant_size")

    # One leaf, a length of 1 from its foot at the origin along +Y, and every foot gets one.
    broad = b.add("GeometryNodeSwitch", input_type="GEOMETRY")
    b.feed(broad.inputs["Switch"], b.gt(value("Broad Leaves"), once((0, 1), S_KIND)))
    rows, columns = b.max(2, near(ROWS * detail)), b.max(1, near(COLUMNS * detail))
    b.feed(broad.inputs["False"], blade(c, b, NARROW, rows, columns))
    b.feed(broad.inputs["True"], blade(c, b, BROAD, rows, columns))
    leaf = paint(b, broad.outputs["Output"], materials["Plant Leaf"])
    # With a stalk the blade is that much smaller and starts at the stalk's end. The stalk is drawn narrower by the
    # leaf's width, which the leaf is then stretched by.
    shrunk = b.add("GeometryNodeTransform")
    b.feed(shrunk.inputs["Geometry"], leaf)
    b.feed(shrunk.inputs["Translation"], b.xyz(0, stalk, 0))
    b.feed(shrunk.inputs["Scale"], b.xyz(1 - stalk, 1 - stalk, 1 - stalk))
    path = b.add("GeometryNodeCurvePrimitiveLine")
    b.feed(path.inputs["End"], b.xyz(0, b.max(stalk, .001), 0))
    parts = b.add("GeometryNodeResampleCurve")
    b.feed(parts.inputs["Curve"], path.outputs["Curve"])
    b.feed(parts.inputs["Count"], b.max(1, near(STALK_PARTS * detail)) + 1)
    narrow = b.add("GeometryNodeTransform")
    b.feed(narrow.inputs["Geometry"], tube(c, b, parts.outputs["Curve"], sides, STALK_WIDTH / 2, 1))
    b.feed(narrow.inputs["Scale"], b.xyz(1 / width, 1, 1))
    stalked = b.add("GeometryNodeSwitch", input_type="GEOMETRY")
    b.feed(stalked.inputs["Switch"], b.gt(stalk, 0))
    b.feed(stalked.inputs["False"], b.store(leaf, "plant_stalk", 0))
    b.feed(stalked.inputs["True"], join(b, b.store(shrunk.outputs["Geometry"], "plant_stalk", 0), b.store(paint(b, narrow.outputs["Geometry"], materials["Plant Stem"]), "plant_stalk", 1)))
    one = b.store(stalked.outputs["Output"], "plant_local", b.position(), "FLOAT_VECTOR")
    placed = b.add("GeometryNodeInstanceOnPoints")
    b.feed(placed.inputs["Points"], feet)
    b.feed(placed.inputs["Instance"], one)
    b.feed(placed.inputs["Rotation"], turned.outputs["Rotation"])
    b.feed(placed.inputs["Scale"], b.xyz(long * width, long, long))
    leaves = b.add("GeometryNodeRealizeInstances")
    b.feed(leaves.inputs["Geometry"], placed.outputs["Instances"])

    # Every leaf is then twisted about its length, curled, swung sideways and hung, more the further along it.
    local, sway = b.attribute("plant_local", vector=True), b.split(b.attribute("plant_sway", vector=True))
    far = b.clamp01(b.split(local)[1])
    twisted = b.add("ShaderNodeVectorRotate", rotation_type="AXIS_ANGLE")
    b.feed(twisted.inputs["Vector"], local)
    twisted.inputs["Axis"].default_value = (0, 1, 0)
    b.feed(twisted.inputs["Angle"], sway[1] * twist * far * (1 - b.attribute("plant_stalk")))
    moved = (c.V(b, twisted.outputs["Vector"]) + b.xyz(sway[2] * wave * b.sin(far * math.tau), 0, sway[0] * bend * far) * far - local) * b.xyz(long * width, long, long)
    turn_ = b.add("GeometryNodeInputNamedAttribute", data_type="QUATERNION")
    turn_.inputs["Name"].default_value = "plant_turn"
    shaped = rotate(c, b, moved, turn_.outputs["Attribute"])
    hang = droop * long * far ** 2
    # Foot on Ground (asset-tooling#1344, the owner's decision of 2026-12-24, and not Infinigen's): the ground is at the
    # stem's foot, and a leaf hangs only as far as the ground, so the lowest of its points comes to rest just
    # over it (CLEARANCE). Each leaf keeps the largest share of its own hang at which every point that is above that
    # before the leaf hangs stays above it.
    ground = lowest(c, b, stem)
    rest = ground + CLEARANCE
    above = b.split(b.position())[2] + b.split(shaped)[2] - rest  # of a point of the leaf before it hangs
    under = b.gt(0, above)  # hanging less cannot lift such a point: `clear` does
    room = b.add("GeometryNodeFieldMinAndMax", data_type="FLOAT", domain="POINT")
    b.feed(room.inputs["Value"], under + (1 - under) * above / b.max(hang, 1e-9))
    b.feed(room.inputs["Group ID"], b.attribute("plant_leaf"))
    held = b.add("GeometryNodeSwitch", input_type="FLOAT")
    b.feed(held.inputs["Switch"], source["Foot on Ground"])
    held.inputs["False"].default_value = 1
    b.feed(held.inputs["True"], b.clamp01(c.F(b, room.outputs["Min"])))
    hung = b.add("GeometryNodeSetPosition")
    b.feed(hung.inputs["Geometry"], leaves.outputs["Geometry"])
    b.feed(hung.inputs["Offset"], shaped + b.xyz(0, 0, -(hang * c.F(b, held.outputs["Output"]))))
    clear = b.add("GeometryNodeSetPosition")
    b.feed(clear.inputs["Geometry"], hung.outputs["Geometry"])
    b.feed(clear.inputs["Offset"], b.xyz(0, 0, b.max(0, rest - b.split(b.position())[2]) * value("Foot on Ground")))

    # Scaled, and stood on the ground: on the stem's foot, or on its lowest point as Infinigen stands it.
    whole = b.add("GeometryNodeTransform")
    b.feed(whole.inputs["Geometry"], join(b, clear.outputs["Geometry"], stem))
    b.feed(whole.inputs["Scale"], b.xyz(value("Scale"), value("Scale"), value("Scale")))
    stands = b.add("GeometryNodeSwitch", input_type="GEOMETRY")
    b.feed(stands.inputs["Switch"], source["Foot on Ground"])
    b.feed(stands.inputs["False"], stood(c, b, whole.outputs["Geometry"]))
    b.feed(stands.inputs["True"], stood(c, b, whole.outputs["Geometry"], ground=ground * value("Scale")))
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], clean(b, shaded(c, b, stands.outputs["Output"]), "plant_*"))
    return tree


def flower(c, materials):
    tree = c.tree(FLOWER, "A flower head without a stem, as Infinigen's flower grows it: petals round a flat centre that grains stand on, each petal a radian round from the one before and tilted a little further.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which flower: how far its proportions stray from the settings (see Variety), each petal's roll, and where its grains stand.", 42, 0, 1000000)
    c.socket(tree, "Petals", "INPUT", "NodeSocketInt", "How many petals. They overlap: five in six would go round the centre side by side.", round(F_PETALS[0] * CROWD), 0, 256)
    for name, description, default, low, high in [
        ("Scale", "The size of the whole flower: 2 is twice as large in every direction.", 1, .01, 100),
        ("Variety", "How far a seed's flower strays from the settings below: 1 as far as Infinigen's flowers differ, 0 not at all. Each petal's roll and the grains' places are the seed's in any case.", 1, 0, 1),
        ("Radius", "Metres from the middle to the tip of a petal that lies flat and straight.", middle(F_RADIUS), .005, 5),
        ("Centre", "The centre's radius, as a share of Radius. The petals start at its rim.", middle(F_CENTRE), .01, .9),
        ("Petal Width", "How far a petal spreads towards its tip, as a share of Radius: a petal is a good third of that across where it is widest. It never counts for less than 1.2 of the petal's foot.", F_TOP[0], 0, WIDEST),
        ("Outer Angle", "Degrees above level at which the first petal leaves the centre. Below 0 it hangs.", middle(F_OUTER), -90, 180),
        ("Inner Angle", "The same of the last petal. The petals between go from one to the other, so a flower is open where the angles are small and a bud where they are large.", middle((middle(F_OUTER), STEEPEST)), -90, 180),
        ("Curl", "Degrees a petal's tip is turned upwards against its foot. Below 0 it turns down.", F_CURL[0], -180, 180),
        ("Wrinkle", "How deep the creases along a petal are, in metres from the lowest to the highest that could be.", middle(F_WRINKLE), 0, 1),
        ("Ruffle", "Metres by which the petals are pushed out of place, each point by up to half of it.", RUFFLE, 0, 1),
        ("Grains", "Grains that stand on the centre, per square metre of its surface. 0 leaves it bare.", GRAINS, 0, 1000000),
        ("Grain Size", "Metres, a grain's radius. A grain is ten of them long.", middle(F_GRAIN), .0001, .1),
        ("Detail", "How finely it is built: 1 as Infinigen builds it, with 5 faces along a petal and 16 across. Less takes fewer triangles, more takes more.", 1, .05, 4),
    ]:
        c.socket(tree, name, "INPUT", "NodeSocketFloat", description, default, low, high)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The flower head, its centre over the origin and its lowest point on the ground. The material slots are " + " and ".join(FLOWER_SLOTS) + " (the grains are Centre). The petals have the UV map " + UV + ", across a petal's width and from its foot to its tip.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    value = lambda name: c.F(b, source[name])
    near = lambda a: b.floor(a + .5)
    variety, detail = value("Variety"), value("Detail")
    draws = Draws(c, b, variety)
    once, strays, vary = draws.once, draws.strays, draws.vary

    radius = value("Radius") * vary(F_RADIUS, F_S_RADIUS)
    centre = radius * b.min(.9, value("Centre") * vary(F_CENTRE, F_S_CENTRE))
    long = radius - centre  # a petal's length
    # Infinigen draws how many petals' feet go round the centre and sets 1.2 times as many, in whole numbers.
    round_ = draws.within(*F_PETALS, FEWEST, MOST, (F_S_PETALS, F_S_PETALS + 2, F_S_PETALS + 4))
    count = near(value("Petals") * strays(b.floor(b.math("CEIL", round_) * CROWD + 1e-4), round(F_PETALS[0] * CROWD)))
    foot = centre * math.tau / b.max(1, value("Petals") / CROWD * strays(round_, F_PETALS[0]))  # a petal's width at its foot
    # Its width near the tip is Gaussian too, and at least 1.2 of its foot's.
    least = foot * NARROWEST / radius
    top = b.max(least, value("Petal Width") * strays(draws.within(*F_TOP, least, WIDEST, (F_S_TOP, F_S_TOP + 2, F_S_TOP + 4)), F_TOP[0])) * radius
    # The first petal's angle is drawn, and the last one's between that and STEEPEST: a setting moves with its own number.
    first = once(F_OUTER, F_S_OUTER)
    last = first + once((0, 1), F_S_INNER) * (STEEPEST - first)
    outer = radians(value("Outer Angle") + variety * (first - middle(F_OUTER)))
    inner = radians(value("Inner Angle") + variety * (last - middle((middle(F_OUTER), STEEPEST))))
    curl = radians(value("Curl") + variety * F_CURL[1] * draws.gaussian(F_S_CURL))
    wrinkle, grain = value("Wrinkle") * vary(F_WRINKLE, F_S_WRINKLE), value("Grain Size") * vary(F_GRAIN, F_S_GRAIN)

    # One petal, from its foot at the origin along +Y, and one for every place round the centre.
    one = paint(b, petal(c, b, b.max(1, near(PETAL_ALONG * detail)), b.max(1, near(PETAL_ACROSS / 2 * detail)) * 2, foot, b.max(0, top - foot), long, curl, wrinkle), materials["Flower Petal"])
    places = b.add("GeometryNodePoints")
    b.feed(places.inputs["Count"], count)
    number = b.index()
    lying = b.add("FunctionNodeEulerToRotation")
    b.feed(lying.inputs["Euler"], b.xyz(outer + (inner - outer) * number / b.max(1, count), b.seeded(-PETAL_ROLL, PETAL_ROLL, F_S_ROLL), number - math.pi / 2))
    placed = b.add("GeometryNodeInstanceOnPoints")
    b.feed(placed.inputs["Points"], b.set_position(places.outputs["Points"], b.xyz(b.cos(number) * centre, b.sin(number) * centre, 0)))
    b.feed(placed.inputs["Instance"], one)
    b.feed(placed.inputs["Rotation"], lying.outputs["Rotation"])
    petals = b.add("GeometryNodeRealizeInstances")
    b.feed(petals.inputs["Geometry"], placed.outputs["Instances"])
    # Every point is pushed about by a noise over the place it is at. As in Infinigen the noise is one and the same for
    # every flower, and so are a petal's creases: what a seed changes is the flower that lies in them.
    pushed = b.add("GeometryNodeSetPosition")
    b.feed(pushed.inputs["Geometry"], petals.outputs["Geometry"])
    b.feed(pushed.inputs["Offset"], (c.V(b, noise(b, b.position(), "3D", 3.73, 5.41, -1).outputs["Color"]) - b.xyz(.5, .5, .5)) * value("Ruffle"))

    # The centre, and the grains that stand on it wherever they fall, on its underside too.
    disc = lens(c, b, b.max(3, near(CENTRE_RINGS * detail)), centre)
    spots = b.add("GeometryNodeDistributePointsOnFaces", distribute_method="RANDOM")
    b.feed(spots.inputs["Mesh"], disc)
    b.feed(spots.inputs["Density"], value("Grains"))
    b.feed(spots.inputs["Seed"], once((0, 1000000), F_S_GRAINS))
    path = b.add("GeometryNodeCurveQuadraticBezier")
    b.feed(path.inputs["Resolution"], b.max(1, near(GRAIN_SIDES * detail)))
    path.inputs["Start"].default_value = (0, 0, 0)
    b.feed(path.inputs["Middle"], b.xyz(grain * (GRAIN_LONG / 2), 0, 0))
    b.feed(path.inputs["End"], b.xyz(grain * GRAIN_LONG, 0, 0))
    along = b.index() / b.max(1, near(GRAIN_SIDES * detail))
    standing = b.add("GeometryNodeInstanceOnPoints")
    b.feed(standing.inputs["Points"], spots.outputs["Points"])
    # A grain has its slot before it is set out: instances without one would bring an empty slot along.
    b.feed(standing.inputs["Instance"], paint(b, tube(c, b, path.outputs["Curve"], b.max(3, near(GRAIN_SIDES * detail)), grain, curve(c, b, along, GRAIN_SHAPE) * 3), materials["Flower Centre"]))
    standing.inputs["Rotation"].default_value = GRAIN_TURN
    # A grain's length follows a noise over where it stands. Infinigen's flowers all read the same noise at the same place.
    spread = c.F(b, noise(b, b.position(), "4D", 2.41, 2, 0, w=13.8).outputs["Fac"])
    b.feed(standing.inputs["Scale"], b.xyz(GRAIN_SPREAD[0] + (GRAIN_SPREAD[1] - GRAIN_SPREAD[0]) * b.clamp01(spread), 1, 1))
    grains = b.add("GeometryNodeRealizeInstances")
    b.feed(grains.inputs["Geometry"], standing.outputs["Instances"])

    # Scaled, and stood on the ground.
    whole = b.add("GeometryNodeTransform")
    b.feed(whole.inputs["Geometry"], join(b, pushed.outputs["Geometry"], paint(b, disc, materials["Flower Centre"]), grains.outputs["Geometry"]))
    b.feed(whole.inputs["Scale"], b.xyz(value("Scale"), value("Scale"), value("Scale")))
    faceted = b.add("GeometryNodeSetShadeSmooth", domain="FACE")  # as Infinigen's
    b.feed(faceted.inputs["Geometry"], stood(c, b, whole.outputs["Geometry"]))
    faceted.inputs["Shade Smooth"].default_value = False
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], clean(b, faceted.outputs["Geometry"], "plant_*"))
    return tree


def lowest(c, b, geometry):
    """The height of a geometry's lowest point."""
    made = b.add("GeometryNodeAttributeStatistic", data_type="FLOAT", domain="POINT")
    b.feed(made.inputs["Geometry"], geometry)
    b.feed(made.inputs["Attribute"], b.split(b.position())[2])
    return c.F(b, made.outputs["Min"])


def stood(c, b, geometry, ground=None):
    """`geometry` stood on the ground, for every group of this family. As Infinigen stands a plant, its lowest point
    comes to the height 0. With `ground`, the height of what is to stand there instead (the foot of a stem), that comes
    to 0, and a point that would then be under the ground is laid on it."""
    made = b.add("GeometryNodeSetPosition")
    b.feed(made.inputs["Geometry"], geometry)
    if ground is None:
        b.feed(made.inputs["Offset"], b.xyz(0, 0, -lowest(c, b, geometry)))
    else:
        x, y, z = b.split(b.position())
        b.feed(made.inputs["Position"], b.xyz(x, y, b.max(z - ground, 0)))
    return made.outputs["Geometry"]


def petal(c, b, along, across, foot, widening, long, curl, wrinkle):
    """One petal of `along` by `across` faces: `foot` wide where it starts at the origin, wider by `widening` towards its
    tip, `long` along a line that runs out along +Y and then turns up by `curl`."""
    flat, side, far = sheet(c, b, along, across)
    edge = b.abs(side)  # 0 on the middle line, 1 on either side
    rounded = 1 - edge ** BEVEL
    wide = far * rounded * widening + foot
    # How far along the petal a point lies: the sides stay at the foot, which rounds the tip, and the middle is dented.
    reach = far * ((1 - (edge * .5) ** POINT) * POINT_DEPTH + (1 - POINT_DEPTH)) * rounded
    creased = (c.F(b, noise(b, b.xyz((far - .5) * .05, side * .5, 0), "2D", 7.9, 0, .2).outputs["Fac"]) - .5) * wrinkle
    line = b.add("GeometryNodeCurveQuadraticBezier")
    line.inputs["Resolution"].default_value = CURVE_PARTS
    line.inputs["Start"].default_value = (0, 0, 0)
    b.feed(line.inputs["Middle"], b.xyz(0, long * .5, 0))
    b.feed(line.inputs["End"], b.xyz(0, long * .5 * (1 + b.cos(curl)), long * .5 * b.sin(curl)))
    span = b.add("GeometryNodeAttributeStatistic", data_type="FLOAT", domain="POINT")
    b.feed(span.inputs["Geometry"], flat)
    b.feed(span.inputs["Attribute"], reach)
    least, most = c.F(b, span.outputs["Min"]), c.F(b, span.outputs["Max"])
    on = b.add("GeometryNodeSampleCurve", mode="FACTOR", data_type="FLOAT")
    b.feed(on.inputs["Curves"], line.outputs["Curve"])
    b.feed(on.inputs["Factor"], (reach - least) / b.max(1e-9, most - least))
    tangent, normal = c.V(b, on.outputs["Tangent"]), c.V(b, on.outputs["Normal"])
    mapped = b.store(flat, UV, b.xyz(side * .5 + .5, far, 0), "FLOAT2", "CORNER")
    return b.set_position(mapped, c.V(b, on.outputs["Position"]) + b.vmath("CROSS_PRODUCT", tangent, normal) * creased + normal * (side * .5 * wide))


def lens(c, b, rings, radius):
    """The centre: a ball of `rings` rings of as many faces, squashed flat. A sheet is rolled up into it, see `sheet`."""
    flat, side, far = sheet(c, b, rings, rings)
    ring = b.sin(far * math.pi) * radius
    rolled = b.set_position(flat, b.xyz(ring * b.cos(side * math.pi), ring * b.sin(side * math.pi), b.cos(far * math.pi) * radius * -LENS))
    welded = b.add("GeometryNodeMergeByDistance")
    b.feed(welded.inputs["Geometry"], rolled)
    b.feed(welded.inputs["Distance"], radius * 1e-4)
    return welded.outputs["Geometry"]


def noise(b, vector, dimensions, scale, detail, distortion, w=None):
    """Blender's noise texture as Infinigen sets it."""
    made = b.add("ShaderNodeTexNoise", noise_dimensions=dimensions)
    b.feed(made.inputs["Vector"], vector)
    if w is not None:
        made.inputs["W"].default_value = w
    made.inputs["Scale"].default_value, made.inputs["Detail"].default_value, made.inputs["Distortion"].default_value = scale, detail, distortion
    return made


def blade(c, b, shape, rows, columns):
    """One leaf blade of `rows` by `columns` faces, flat in XY with its foot at the origin and its tip at (0, 1, 0)."""
    flat, side, far = sheet(c, b, rows, columns)
    half = b.max(0, curve(c, b, far, shape.outline))
    x = curve(c, b, far, shape.midrib) * 2 - 1 + side * half

    def within(field):
        """Where a field's value lies between the least and the most it has on the leaf, 0 to 1."""
        made = b.add("GeometryNodeAttributeStatistic", data_type="FLOAT", domain="POINT")
        b.feed(made.inputs["Geometry"], flat)
        b.feed(made.inputs["Attribute"], field)
        least, most = c.F(b, made.outputs["Min"]), c.F(b, made.outputs["Max"])
        return b.clamp01((field - least) / b.max(1e-9, most - least))

    z = (curve(c, b, far, shape.arch) * 2 - 1) * shape.lift[0] + (curve(c, b, within(side * half * -1), shape.crease) * 2 - 1) * shape.lift[1]
    if shape.hollow:
        along_it, inwards, deep = shape.hollow
        z = z + curve(c, b, far, along_it) * curve(c, b, b.clamp01(half * (1 - b.abs(side))), inwards) * deep
    mapped = b.store(flat, UV, b.xyz(within(x), far, 0), "FLOAT2", "CORNER")
    shaped = b.set_position(mapped, b.xyz(x / LONG, far, z / LONG))
    welded = b.add("GeometryNodeMergeByDistance")
    b.feed(welded.inputs["Geometry"], shaped)
    welded.inputs["Distance"].default_value = WELD / LONG
    return welded.outputs["Geometry"]


def sheet(c, b, rows, columns):
    """A sheet of `rows` by `columns` faces, and as fields on it where a point is across (-1 to 1) and along (0 to 1).
    Curve to Mesh makes it: Blender's own grid brings an empty material slot along, which a part's slot would follow."""
    def line(end, parts, name):
        made = b.add("GeometryNodeCurvePrimitiveLine")
        made.inputs["End"].default_value = end
        cut = b.add("GeometryNodeResampleCurve")
        b.feed(cut.inputs["Curve"], made.outputs["Curve"])
        b.feed(cut.inputs["Count"], parts + 1)
        return b.store(cut.outputs["Curve"], name, c.F(b, b.add("GeometryNodeSplineParameter").outputs["Factor"]))

    made = b.add("GeometryNodeCurveToMesh")
    b.feed(made.inputs["Curve"], line((0, 1, 0), rows, "plant_far"))
    b.feed(made.inputs["Profile Curve"], line((1, 0, 0), columns, "plant_side"))
    return made.outputs["Mesh"], b.attribute("plant_side") * 2 - 1, b.attribute("plant_far")


def curve(c, b, value, points):
    """Blender's Float Curve through `points`, as Infinigen sets it: automatic handles, extrapolated beyond its ends."""
    made = b.add("ShaderNodeFloatCurve")
    made.mapping.use_clip, made.mapping.extend = True, "EXTRAPOLATED"
    drawn = made.mapping.curves[0]
    while len(drawn.points) < len(points):
        drawn.points.new(0, 0)
    for index, place in enumerate(points):
        drawn.points[index].location, drawn.points[index].handle_type = place, "AUTO"
    made.mapping.update()
    made.inputs["Factor"].default_value = 1
    b.feed(made.inputs["Value"], value)
    return c.F(b, made.outputs["Value"])


def tube(c, b, line, sides, radius, scale):
    """A closed tube round a curve; `scale` is a field along it."""
    profile = b.add("GeometryNodeCurvePrimitiveCircle", mode="RADIUS")
    b.feed(profile.inputs["Resolution"], sides)
    b.feed(profile.inputs["Radius"], radius)
    made = b.add("GeometryNodeCurveToMesh")
    b.feed(made.inputs["Curve"], line)
    b.feed(made.inputs["Profile Curve"], profile.outputs[0])
    b.feed(made.inputs["Scale"], scale)
    made.inputs["Fill Caps"].default_value = True
    return made.outputs["Mesh"]


def rotate(c, b, vector, rotation):
    made = b.add("FunctionNodeRotateVector")
    b.feed(made.inputs["Vector"], vector)
    b.feed(made.inputs["Rotation"], rotation)
    return c.V(b, made.outputs["Vector"])


def paint(b, geometry, slot):
    made = b.add("GeometryNodeSetMaterial")
    b.feed(made.inputs["Geometry"], geometry)
    made.inputs["Material"].default_value = slot
    return made.outputs["Geometry"]


def shaded(c, b, geometry):
    """Smooth, but for the flat ends of tubes."""
    made = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
    b.feed(made.inputs["Geometry"], geometry)
    b.feed(made.inputs["Shade Smooth"], b.gt(4.5, c.F(b, b.add("GeometryNodeCornersOfFace").outputs["Total"])))
    return made.outputs["Geometry"]


def join(b, *parts):
    made = b.add("GeometryNodeJoinGeometry")
    for part in reversed(parts):  # a later link comes first in the joined geometry
        b.feed(made.inputs["Geometry"], part)
    return made.outputs["Geometry"]


def clean(b, geometry, pattern):
    made = b.add("GeometryNodeRemoveAttribute")
    b.feed(made.inputs["Geometry"], geometry)
    made.inputs["Pattern Mode"].default_value = "Wildcard"
    made.inputs["Name"].default_value = pattern
    return made.outputs["Geometry"]


def material(name, rgb):
    made = bpy.data.materials.new(name)
    made.diffuse_color = (*rgb, 1)
    if made.node_tree:
        shader = made.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = made.diffuse_color
        shader.inputs["Roughness"].default_value = .65
    return made
