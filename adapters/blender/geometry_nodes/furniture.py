"""Furniture as groups (asset-tooling#1358, docs/geometry-nodes.md).

Table is a dining table: a slab on four legs with or without stretchers, on a turned pedestal, or on two frames. It is a
port of Infinigen's dining table, `table_dining_rand` in infinigen2/objects/table.py with the bases of
furniture_bases.py, the box of util/mesh.py and the swept UVs of util/curve.py (Infinigen 1.27.0, by Yiming Zuo and
Alexander Raistrick). Infinigen builds its furniture as Geometry Nodes, so the port is node for node: with the settings
Infinigen draws for a table, the group builds that table point for point, UVs included. What a seed decides comes from
the same ranges and weights, on the library's seed function, so a seed here is not Infinigen's table of that seed.
test/blender/oracles/table.test.ts measures both.

Infinigen's numbers are kept as it writes them, rounded ones included (3.1416 for pi, 1.414 for the root of two): they
are what makes the points the same.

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

FAMILY = "furniture"
TABLE = "Table"
GROUPS = (TABLE,)
GEOMETRY_KINDS = {TABLE: {"inputs": {}, "outputs": {"Mesh": "mesh"}}}

# Material slots by part, with a plain colour each.
SLOTS = {"Table Top": (.21, .092, .035), "Table Base": (.44, .23, .09)}
UV = "UVMap"  # in metres: one unit of UV is a metre of surface

# --- What Infinigen draws for one dining table, as (least, most). A setting's default is the middle of its range. ---
TOP_THICKNESS = (.03, .08)  # metres
# The top's loops near its rim: a corner takes CORNER of the length and of the depth, times the square of a number in
# [0, 1); an edge takes EDGE of the thickness, times what that square leaves of 1. So a table with long corners has
# crisp edges. CORNER_MIDDLE and EDGE_MIDDLE are what the two come to on average.
CORNER, EDGE, CORNER_MIDDLE, EDGE_MIDDLE = (.1, .5), (.1, .5), .1, .2
BASES = (2, 1, .6)  # how often a table stands on four legs, on a pedestal, on two frames
# A leg is LEG_LEAST metres plus LEG_SHARE of the table's shorter side across; a frame's bar FRAME of that share.
LEG_LEAST, LEG_SHARE, FRAME = .02, (0, .16), .75
INSET = (.05, .15)  # of the shorter side: how far four legs stand in from the top's edge
SPLAY = (.95, 1.25)  # the feet's distance from the middle against the tops'
LOW = .4  # metres: a base lower than this splays less, in proportion
STRETCHERS = 3  # none, a rail from each leg to the next, two rails crossing: each as often
RAISED = (.4, .8)  # where on a leg its stretcher starts, as a share of the leg from the floor
PEDESTAL_TOP, PEDESTAL_FOOT = (.012, .05), (.14, .29)  # radii, of the table's length
COLUMN, HOLLOW, NECK = (.5, .85), (0, 1), (.5, 2)  # the share of a pedestal that stays narrow, and its outline
RAIL = 2 / 3  # of the tables on two frames have a rail along the floor
FRAME_SPAN = .8  # how much of the top's length and depth the two frames take
# How Infinigen builds it: a leg of 8 rings of 8 points, a stretcher of 2 rings, the pedestal's outline of 12 parts
# turned in 16 steps, every rounded corner of 4 parts.
RINGS, AROUND, STRETCHER_RINGS, OUTLINE, TURNS, CORNER_PARTS = 8, 8, 2, 12, 16, 4
LEG_FILLET, STRETCHER_FILLET, FRAME_FILLET = .1, .2, .03  # the first two of the bar's width, the last in metres
LEG_TAPER = ((1, 0, 1), (.95, 0, 0), (.5, 0, -1))  # a leg's width from top to foot, as a curve: it ends half as wide
STRETCHER_WIDTH = .5  # of the leg's
SHARP = 40  # degrees: an edge that turns further is creased for the subdivision, and shaded as an edge
# Subdividing pulls a ring of n points in to this share of its radius. Infinigen draws the pedestal that much wider.
RING_SHRINK = (2 + math.cos(math.tau / TURNS)) / 3
MOST_TOP = .5  # the top is at most this share of the table's height
# Infinigen's own rounded constants.
PI, HALF_PI, QUARTER_PI, ROOT_TWO, HALF_ROOT, QUARTER_ROOT = 3.1416, 1.5708, .7854, 1.414, .7071, .3535

middle = lambda span: (span[0] + span[1]) / 2

# One slot of the seed function per use.
(S_THICKNESS, S_CORNER_X, S_CORNER_Y, S_EDGE, S_SHRINK, S_BASE, S_LEG, S_INSET, S_SPLAY, S_STRETCHERS, S_RAISED, S_PEDESTAL_TOP,
 S_PEDESTAL_FOOT, S_COLUMN, S_HOLLOW, S_NECK, S_RAIL) = range(17)


def build(c):
    materials = {name: material(name, rgb) for name, rgb in SLOTS.items()}
    return {TABLE: table(c, materials)}


def table(c, materials):
    tree = c.tree(TABLE, "A dining table as Infinigen builds it: a slab on four legs with or without stretchers, on a turned pedestal, or on two frames.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which table: its base where Base leaves that to the seed, its stretchers and floor rail likewise, and how far its proportions stray from the settings (see Variety).", 42, 0, 1000000)
    whole, number = "NodeSocketInt", "NodeSocketFloat"
    for name, kind, description, default, low, high in [
        ("Length", number, "Metres along X.", 1.6, .3, 6),
        ("Depth", number, "Metres along Y.", .9, .3, 3),
        ("Height", number, "Metres from the floor to the top's upper face. Splayed legs are tilted whole, so a foot's lower corner reaches a few millimetres further down; the table stands on that corner and is that much higher.", .75, .2, 2),
        ("Base", whole, "What the top stands on: 1 four legs, 2 a turned pedestal, 3 two frames. 0 leaves it to the seed, which picks four legs for 10 tables in 18, a pedestal for 5 and frames for 3, as Infinigen does.", 0, 0, 3),
        ("Variety", number, "How far a seed's table strays from the settings below: 1 as far as Infinigen's tables differ, 0 not at all. What Base, Stretchers and Floor Rail leave to the seed is the seed's in any case.", 1, 0, 1),
        ("Top Thickness", number, "Metres. At most half the table's height.", middle(TOP_THICKNESS), .005, .5),
        ("Corner Length", number, "The share of the length a corner of the top takes to turn, seen from above. It places the top's loops; the corner is round once Subdivision is 1 or more.", CORNER_MIDDLE, 0, .5),
        ("Corner Depth", number, "The same share of the depth.", CORNER_MIDDLE, 0, .5),
        ("Edge Rounding", number, "The share of the top's thickness its upper and lower edges take to turn, with Subdivision 1 or more. A seed gives a table with long corners crisper edges.", EDGE_MIDDLE, 0, .5),
        ("Leg Thickness", number, "A leg is 0.02 m plus this share of the table's shorter side across, from corner to corner at its top. Its foot is half as wide. The bars of the two frames take three quarters of the share.", middle(LEG_SHARE), 0, .5),
        ("Leg Inset", number, "How far in from the top's edge four legs stand, as a share of the table's shorter side. A leg's outer faces are that far in and 0.15 of its own thickness more.", middle(INSET), 0, .45),
        ("Splay", number, "How far out the feet of four legs stand against their tops, both measured from the table's middle: 1 is upright, 1.1 a tenth further out. A table lower than 0.4 m splays less.", middle(SPLAY), .5, 2),
        ("Stretchers", whole, "Rails between four legs: 1 none, 2 one from each leg to the next, 3 two that cross under the middle. 0 leaves it to the seed, each as often.", 0, 0, 3),
        ("Stretcher Height", number, "Where on a leg its stretcher starts, as a share of the leg from the floor.", middle(RAISED), .05, .95),
        ("Pedestal Top", number, "The pedestal's radius under the top, as a share of the table's length.", middle(PEDESTAL_TOP), .002, .5),
        ("Pedestal Foot", number, "The pedestal's radius on the floor, as a share of the table's length.", middle(PEDESTAL_FOOT), .01, .6),
        ("Pedestal Column", number, "How far down from the top the pedestal stays a column before it widens to its foot, as a share of its height.", middle(COLUMN), 0, 1),
        ("Pedestal Hollow", number, "How the pedestal widens: 0 bulges out like a bell, 1 sweeps in and out to a flat foot.", middle(HOLLOW), 0, 1),
        ("Pedestal Neck", number, "How the column swells below the top: 1 is straight, more bulges, less is waisted.", middle(NECK), .1, 4),
        ("Floor Rail", whole, "Whether each of two frames is closed by a rail along the floor: 1 without, 2 with. 0 leaves it to the seed, which closes 2 tables in 3.", 0, 0, 2),
        ("Subdivision", whole, "How often the surface is subdivided. 0 is the mesh Infinigen hands over, of flat faces: 524 triangles on a pedestal, 604 to 716 on four legs, 1,060 or 1,708 on frames. 3 is what Infinigen renders, with round corners: 34,000 to 110,000 triangles.", 0, 0, 4),
    ]:
        c.socket(tree, name, "INPUT", kind, description, default, low, high)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The table, its middle over the origin and its lowest point on the floor. The material slots are " + " and ".join(SLOTS) + " (Base is whatever stands under the top). The UV map " + UV + " is in metres: flat on each side of the top, and along and round every leg, rail and frame.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    value = lambda name: c.F(b, source[name])
    variety = value("Variety")
    once = lambda span, slot: b.seeded(span[0], span[1], slot, 0)  # one number for the whole table
    # A setting is the middle of what Infinigen draws; the seed moves a table off it by as much as Infinigen's does:
    # in proportion for a size, by a difference for a place or a shape.
    strays = lambda drawn, centre: 1 + variety * (drawn / centre - 1)
    sized = lambda name, span, slot: value(name) * strays(once(span, slot), middle(span))
    placed = lambda name, span, slot: value(name) + variety * (once(span, slot) - middle(span))
    # What a setting leaves to the seed at 0, and says itself from 1 on.
    chosen = lambda name, drawn: value(name) + (1 - b.min(value(name), 1)) * drawn

    length, depth = value("Length"), value("Depth")
    shorter = b.min(length, depth)
    thickness = b.min(sized("Top Thickness", TOP_THICKNESS, S_THICKNESS), value("Height") * MOST_TOP)
    under = value("Height") - thickness  # the height of the base
    shrink = once((0, 1), S_SHRINK) ** 2
    corner = lambda name, slot: b.min(.5, value(name) * strays(once(CORNER, slot) * shrink, CORNER_MIDDLE))
    edge = b.min(.5, value("Edge Rounding") * strays(once(EDGE, S_EDGE) * (1 - shrink), EDGE_MIDDLE))
    slab = top(c, b, length, depth, thickness, corner("Corner Length", S_CORNER_X) * length, corner("Corner Depth", S_CORNER_Y) * depth, edge * thickness, under)

    pick = once((0, sum(BASES)), S_BASE)
    base = chosen("Base", 1 + b.gt(pick, BASES[0]) + b.gt(pick, BASES[0] + BASES[1]))
    share = sized("Leg Thickness", LEG_SHARE, S_LEG)
    legs = four_legs(
        c, b, length, depth, under, LEG_LEAST + share * shorter, sized("Leg Inset", INSET, S_INSET) * shorter, placed("Splay", SPLAY, S_SPLAY),
        chosen("Stretchers", 1 + b.floor(once((0, STRETCHERS), S_STRETCHERS))) - 1, 1 - placed("Stretcher Height", RAISED, S_RAISED),
    )
    column = pedestal(
        c, b, under, sized("Pedestal Top", PEDESTAL_TOP, S_PEDESTAL_TOP) * length, sized("Pedestal Foot", PEDESTAL_FOOT, S_PEDESTAL_FOOT) * length,
        placed("Pedestal Column", COLUMN, S_COLUMN), placed("Pedestal Hollow", HOLLOW, S_HOLLOW), sized("Pedestal Neck", NECK, S_NECK),
    )
    frames = two_frames(c, b, length, depth, under, LEG_LEAST + FRAME * share * shorter, b.gt(chosen("Floor Rail", 1 + b.gt(RAIL, once((0, 1), S_RAIL))), 1.5))
    stand = switch(b, b.gt(base, 2.5), switch(b, b.gt(base, 1.5), legs, column), frames)
    # Infinigen creases a base's sharp edges and leaves the top's alone: its loops are what keeps the slab's shape.
    turn = c.F(b, b.add("GeometryNodeInputMeshEdgeAngle").outputs["Unsigned Angle"])
    stand = b.store(stand, "furniture_crease", b.gt(turn, math.radians(SHARP)), domain="EDGE")

    finer = add(b, "GeometryNodeSubdivisionSurface", {
        "Mesh": join(b, paint(b, slab, materials["Table Top"]), paint(b, stand, materials["Table Base"])), "Level": source["Subdivision"],
        "Edge Crease": b.attribute("furniture_crease"), "UV Smooth": "Keep Boundaries", "Boundary Smooth": "All",
    }).outputs["Mesh"]
    lowest = add(b, "GeometryNodeAttributeStatistic", {"Geometry": finer, "Attribute": b.split(b.position())[2]}, data_type="FLOAT", domain="POINT")
    stood = add(b, "GeometryNodeSetPosition", {"Geometry": finer, "Offset": b.xyz(0, 0, -c.F(b, lowest.outputs["Min"]))}).outputs["Geometry"]
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], clean(b, shaded(c, b, stood), "furniture_*"))
    return tree


def top(c, b, length, depth, thickness, corner_x, corner_y, edge, under):
    """Infinigen's table_top: a box of three faces each way, whose inner loops stand `corner_x`, `corner_y` and `edge`
    in from its sides, on top of a base `under` high. With a loop at 0 the faces of that direction stay equal."""
    box = add(b, "GeometryNodeMeshCube", {"Size": b.xyz(length, depth, thickness), "Vertices X": 4, "Vertices Y": 4, "Vertices Z": 4}).outputs["Mesh"]

    def looped(at, size, loop):
        row = b.floor((at / size + .5) * 3 + .5)  # 0 to 3 across the box
        side, inner = b.gt(row, 1.5) * 2 - 1, 1 - b.gt(b.abs(row - 1.5), 1)
        return at + (side * (size * .5 - loop * inner) - at) * b.gt(loop, 0)

    x, y, z = b.split(b.position())
    box = b.set_position(box, b.xyz(looped(x, length, corner_x), looped(y, depth, corner_y), looped(z, thickness, edge)))
    # A side's UVs are its own two directions in metres, as seen along the axis it faces.
    (nx, ny, nz), (x, y, z) = b.split(facing(c, b)), b.split(b.position())
    box = b.store(box, UV, b.xyz(nx * y + ny * x + nz * x, nx * z + ny * z + nz * y, 0), "FLOAT2", "CORNER")
    return add(b, "GeometryNodeTransform", {"Geometry": box, "Translation": b.xyz(0, 0, thickness * .5 + under)}).outputs["Geometry"]


def four_legs(c, b, length, depth, height, thick, inset, splay, step, drop):
    """Infinigen's base_four_leg: a leg under each corner, and the stretchers `step` says: 0 none, 1 from each leg to
    the next, 2 across."""
    span_x, span_y = b.max(.001, length - thick - 2 * inset), b.max(.001, depth - thick - 2 * inset)
    corners = add(b, "GeometryNodeCurveToPoints", {"Curve": polygon(c, b, ROOT_TWO * span_x, span_y / span_x, 0)}, mode="EVALUATED").outputs["Points"]
    leg = post(c, b, add(b, "GeometryNodeCurveQuadraticBezier", dict(zip(("Start", "Middle", "End"), LEG_TAPER), Resolution=RINGS)).outputs["Curve"], thick, LEG_FILLET, RINGS)
    straight = add(b, "GeometryNodeCurvePrimitiveLine", {"Start": (1, 0, 1), "End": (1, 0, -1)}).outputs["Curve"]
    return standing(c, b, corners, leg, height, splay, post(c, b, straight, thick * STRETCHER_WIDTH, STRETCHER_FILLET, STRETCHER_RINGS), step, drop)


def two_frames(c, b, length, depth, height, thick, rail):
    """Infinigen's base_box_leg: a frame across the table near each end, each a bar bent down at both sides, and
    closed along the floor where `rail` says so."""
    reach = ROOT_TWO * length * FRAME_SPAN * QUARTER_ROOT
    ends = add(b, "GeometryNodeCurveToPoints", {"Curve": add(b, "GeometryNodeCurvePrimitiveLine", {"Start": b.xyz(reach, 0, 0), "End": b.xyz(-reach, 0, 0)}).outputs["Curve"]}, mode="EVALUATED").outputs["Points"]
    return standing(c, b, ends, frame(c, b, depth * FRAME_SPAN, thick, rail), height, 1)


def frame(c, b, wide, thick, rail):
    """Infinigen's _leg_square: a square bar along three sides of a rectangle `wide` across and one metre down from
    the origin, or along all four."""
    square = add(b, "GeometryNodeCurvePrimitiveCircle", {"Resolution": 4, "Radius": HALF_ROOT}, mode="RADIUS").outputs["Curve"]
    path = add(b, "GeometryNodeSetSplineCyclic", {"Curve": square, "Cyclic": rail}).outputs["Curve"]
    edges = add(b, "GeometryNodeMergeByDistance", {"Geometry": add(b, "GeometryNodeCurveToMesh", {"Curve": path}).outputs["Mesh"]}).outputs["Geometry"]
    path = add(b, "GeometryNodeSetCurveTilt", {"Curve": add(b, "GeometryNodeMeshToCurve", {"Mesh": edges}).outputs["Curve"], "Tilt": HALF_PI + (PI - HALF_PI) * rail}).outputs["Curve"]
    path = add(b, "GeometryNodeTransform", {"Geometry": path, "Rotation": (0, 0, QUARTER_PI)}).outputs["Geometry"]
    path = add(b, "GeometryNodeTransform", {"Geometry": path, "Translation": (0, 0, -.5), "Rotation": (0, HALF_PI, 0)}).outputs["Geometry"]
    bar = polygon(c, b, thick, 1, LEG_FILLET)
    # The bar's middle line stays half a bar inside the frame's height, at the top and along a floor rail.
    half = b.split(c.V(b, add(b, "GeometryNodeBoundBox", {"Geometry": add(b, "GeometryNodeCurveToMesh", {"Curve": bar}).outputs["Mesh"]}).outputs["Max"]))[1]
    path = add(b, "GeometryNodeTransform", {"Geometry": path, "Translation": b.xyz(0, 0, half * -1), "Scale": b.xyz(1, wide, 1 - half - half * rail)}).outputs["Geometry"]
    path = add(b, "GeometryNodeSetCurveRadius", {"Curve": path, "Radius": 1}).outputs["Curve"]
    path = add(b, "GeometryNodeFilletCurve", {"Curve": path, "Radius": FRAME_FILLET, "Limit Radius": True, "Mode": "Poly", "Count": CORNER_PARTS}).outputs["Curve"]
    return sweep(c, b, path, bar, True)


def pedestal(c, b, height, top, foot, column, hollow, neck):
    """Infinigen's base_pedestal: an outline from the axis under the top, down the column and out to the foot, turned
    round the axis. `column` is the share of the height that stays narrow, `hollow` bends the widening from a bulge to a
    sweep, and `neck` swells or waists the column."""
    knee = height * (1 - column)
    body = add(b, "GeometryNodeCurvePrimitiveBezierSegment", {
        "Resolution": OUTLINE, "Start": b.xyz(top, height, 0), "Start Handle": b.xyz(top * neck, knee, 0),
        "End Handle": b.xyz(foot + hollow * (top - foot), knee * (1 - hollow), 0), "End": b.xyz(foot, 0, 0),
    }, mode="POSITION").outputs["Curve"]
    lid = add(b, "GeometryNodeCurvePrimitiveLine", {"Start": b.xyz(0, height, 0), "End": b.xyz(top, height, 0)}).outputs["Curve"]
    sole = add(b, "GeometryNodeCurvePrimitiveLine", {"Start": b.xyz(foot, 0, 0), "End": (0, 0, 0)}).outputs["Curve"]
    # The outline's X is added to the radius of the circle it is turned round, which is 1.
    outline = add(b, "GeometryNodeTransform", {"Geometry": join(b, lid, body, sole), "Translation": (-1, 0, 0), "Scale": (1 / RING_SHRINK, -1, 1)}).outputs["Geometry"]
    circle = add(b, "GeometryNodeCurvePrimitiveCircle", {"Resolution": TURNS, "Radius": 1}, mode="RADIUS").outputs["Curve"]
    return add(b, "GeometryNodeMergeByDistance", {"Geometry": sweep(c, b, circle, outline, False), "Distance": 1e-5}).outputs["Geometry"]


def polygon(c, b, width, aspect, fillet):
    """Infinigen's _n_gon_profile for four corners: a rectangle in XY whose diagonal along X is `width` and whose
    sides are as `aspect` to 1, its corners rounded by `fillet` of the width."""
    made = add(b, "GeometryNodeCurvePrimitiveCircle", {"Resolution": 4, "Radius": .5}, mode="RADIUS").outputs["Curve"]
    for turn in (PI / 4, -HALF_PI):
        made = add(b, "GeometryNodeTransform", {"Geometry": made, "Rotation": (0, 0, turn)}).outputs["Geometry"]
    made = add(b, "GeometryNodeTransform", {"Geometry": made, "Scale": b.xyz(width, aspect * width, 1)}).outputs["Geometry"]
    return add(b, "GeometryNodeFilletCurve", {"Curve": made, "Radius": width * fillet, "Limit Radius": True, "Mode": "Poly", "Count": CORNER_PARTS}).outputs["Curve"]


def post(c, b, taper, width, fillet, rings):
    """Infinigen's _n_gon_cylinder: a square post hanging one metre down from the origin, of `rings` rings of AROUND
    points. `taper` is a curve whose distance from the Z axis is the post's width along it, from its top to its foot."""
    line = add(b, "GeometryNodeSetCurveTilt", {"Curve": add(b, "GeometryNodeCurvePrimitiveLine", {"End": (0, 0, -1)}).outputs["Curve"], "Tilt": PI}).outputs["Curve"]
    rail = add(b, "GeometryNodeResampleCurve", {"Curve": line, "Count": rings}).outputs["Curve"]
    rail = b.store(rail, "furniture_along", c.F(b, b.add("GeometryNodeSplineParameter").outputs["Factor"]))
    around = add(b, "GeometryNodeResampleCurve", {"Curve": polygon(c, b, width, 1, fillet), "Count": AROUND}).outputs["Curve"]
    made = sweep(c, b, rail, around, True)
    at = b.split(c.V(b, add(b, "GeometryNodeSampleCurve", {"Curves": taper, "Factor": b.attribute("furniture_along")}, mode="FACTOR", use_all_curves=True).outputs["Position"]))
    ends = add(b, "GeometryNodeAttributeStatistic", {"Geometry": taper, "Attribute": b.split(b.position())[2]}, data_type="FLOAT", domain="POINT").outputs
    wide, (x, y, _) = b.vmath("LENGTH", b.xyz(at[0], at[1], 0)), b.split(b.position())
    return b.set_position(made, b.xyz(x * wide, y * wide, (at[2] - c.F(b, ends["Min"])) / (c.F(b, ends["Max"]) - c.F(b, ends["Min"])) - 1))


def standing(c, b, places, leg, height, splay, stretcher=None, step=None, drop=None):
    """Infinigen's _create_legs_and_stretchers: a `leg` (one metre down from its origin) from each of `places`,
    lifted to `height`, to the floor, its foot `splay` times as far from the middle. A leg is turned and stretched
    whole, so a splayed one has tilted ends. Stretchers start `drop` of the way down each leg and go to the leg
    `step` places on."""
    tops = add(b, "GeometryNodeTransform", {"Geometry": places, "Translation": b.xyz(0, 0, height)}).outputs["Geometry"]
    x, y, _ = b.split(b.position())
    out = 1 + (splay - 1) * b.min(height / LOW, 1)
    rise = b.xyz(x * (1 - out), y * (1 - out), height)  # from a leg's foot to its top
    upright = add(b, "FunctionNodeAlignEulerToVector", {"Vector": rise}, axis="Z").outputs["Rotation"]
    legs = realized(b, tops, leg, upright, b.xyz(1, 1, b.vmath("LENGTH", rise)))
    if stretcher is None:
        return legs
    starts = b.set_position(tops, b.position() + rise * (drop * -1))
    count = c.F(b, add(b, "GeometryNodeAttributeDomainSize", {"Geometry": tops}, component="POINTCLOUD").outputs["Point Count"])
    other = add(b, "GeometryNodeFieldAtIndex", {"Value": b.position(), "Index": b.modulo(b.index() + step, count)}, data_type="FLOAT_VECTOR", domain="POINT")
    along = b.position() - c.V(b, other.outputs["Value"])
    aimed = add(b, "FunctionNodeAlignEulerToVector", {"Vector": along}, axis="Z").outputs["Rotation"]
    level = add(b, "FunctionNodeAlignEulerToVector", {"Rotation": aimed, "Vector": (0, 0, 1)}, pivot_axis="Z").outputs["Rotation"]
    far = b.vmath("LENGTH", along)
    # Crossing rails would each be built twice, once from either end: the first half of the legs start them.
    across = b.math("COMPARE", count / step, 2, .001)
    wanted = (1 - across * (1 - b.math("LESS_THAN", b.index(), b.floor(count / 2)))) * b.gt(far, 1e-6)
    return join(b, realized(b, starts, stretcher, level, b.xyz(1, 1, far), wanted), legs)


def sweep(c, b, rail, profile, caps):
    """Infinigen's curve_to_mesh_with_uv: `profile` swept along `rail`, with UVs in metres along the rail and round
    the profile, and flat ones on the two faces that close its ends."""
    index, spline, radius = b.index(), b.add("GeometryNodeSplineParameter").outputs, c.F(b, b.add("GeometryNodeInputRadius").outputs["Radius"])
    rail = b.store(b.store(rail, "furniture_rail_index", index, "INT"), "furniture_rail_length", c.F(b, spline["Length"]))
    # A curve that was given no radius is swept as wide as one of radius 1.
    rail = b.store(rail, "furniture_rail_radius", radius + (1 - radius) * b.math("LESS_THAN", radius, 1e-6))
    profile = b.store(b.store(profile, "furniture_profile_index", index, "INT"), "furniture_profile_length", c.F(b, spline["Length"]))
    made = add(b, "GeometryNodeCurveToMesh", {"Curve": rail, "Profile Curve": profile, "Fill Caps": caps}).outputs["Mesh"]
    corner = add(b, "GeometryNodeFaceOfCorner", {"Corner Index": index}).outputs
    in_face = c.F(b, corner["Index in Face"])

    def metres(name, curve, forward):
        """The length reached along a curve. Its first point counts as its whole length at the corners of the faces
        that come round to it, so that the last face does not run back to 0."""
        whole = c.F(b, add(b, "GeometryNodeCurveLength", {"Curve": curve}).outputs["Length"])
        here = b.attribute(f"furniture_{name}_length")
        return here + (whole - here) * forward * b.math("LESS_THAN", b.attribute(f"furniture_{name}_index"), .5)

    u, v = metres("rail", rail, b.gt(in_face, 1)), metres("profile", profile, 1 - b.gt(b.abs(in_face - 1.5), 1))
    made = b.store(made, UV, b.xyz(u, v * b.attribute("furniture_rail_radius"), 0), "FLOAT2", "CORNER")
    if not caps:
        return made
    # The last two faces are the ends, each mapped flat as seen along the axis it faces most.
    faces = c.F(b, add(b, "GeometryNodeAttributeDomainSize", {"Geometry": made}, component="MESH").outputs["Face Count"])
    (nx, ny, nz), (x, y, z) = b.split(facing(c, b)), b.split(b.position())
    sideways, up = b.gt(ny, nx), b.gt(nz, b.max(nx, ny))
    flat_u, flat_v = b.mix(sideways, y, x), z
    flat = add(b, "GeometryNodeStoreNamedAttribute", {
        "Geometry": made, "Selection": b.gt(c.F(b, corner["Face Index"]), faces - 3), "Name": UV, "Value": b.xyz(b.mix(up, flat_u, x), b.mix(up, flat_v, y), 0),
    }, data_type="FLOAT2", domain="CORNER")
    return flat.outputs["Geometry"]


def facing(c, b):
    """How far a face looks along each axis, either way: its normal without the signs, the same at all its corners."""
    made = add(b, "GeometryNodeFieldOnDomain", {"Value": b.normal()}, data_type="FLOAT_VECTOR", domain="FACE")
    return b.vmath("ABSOLUTE", c.V(b, made.outputs["Value"]))


def add(b, kind, feeds=(), **properties):
    """A node with its properties set and its inputs fed by name."""
    made = b.add(kind, **properties)
    for name, value in dict(feeds).items():
        b.feed(made.inputs[name], value)
    return made


def realized(b, points, instance, rotation, scale, selection=None):
    feeds = {"Points": points, "Instance": instance, "Rotation": rotation, "Scale": scale}
    placed = add(b, "GeometryNodeInstanceOnPoints", feeds if selection is None else {**feeds, "Selection": selection})
    return add(b, "GeometryNodeRealizeInstances", {"Geometry": placed.outputs["Instances"]}).outputs["Geometry"]


def switch(b, condition, no, yes):
    return add(b, "GeometryNodeSwitch", {"Switch": condition, "False": no, "True": yes}, input_type="GEOMETRY").outputs["Output"]


def paint(b, geometry, slot):
    """Blender's own cube and realized instances bring an empty material slot along: that one becomes the part's. A
    mesh without a slot gets one."""
    filled = b.add("GeometryNodeReplaceMaterial")
    b.feed(filled.inputs["Geometry"], geometry)
    filled.inputs["New"].default_value = slot
    made = b.add("GeometryNodeSetMaterial")
    b.feed(made.inputs["Geometry"], filled.outputs["Geometry"])
    made.inputs["Material"].default_value = slot
    return made.outputs["Geometry"]


def shaded(c, b, geometry):
    """Smooth, with an edge wherever the surface turns by more than SHARP degrees."""
    turn = c.F(b, b.add("GeometryNodeInputMeshEdgeAngle").outputs["Unsigned Angle"])
    faces = add(b, "GeometryNodeSetShadeSmooth", {"Mesh": geometry, "Shade Smooth": True}, domain="FACE").outputs["Mesh"]
    return add(b, "GeometryNodeSetShadeSmooth", {"Mesh": faces, "Shade Smooth": b.gt(math.radians(SHARP), turn)}, domain="EDGE").outputs["Mesh"]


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
        shader.inputs["Roughness"].default_value = .6
    return made
