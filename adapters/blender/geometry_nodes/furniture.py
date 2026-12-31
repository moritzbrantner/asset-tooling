"""Furniture as groups (asset-tooling#1358, docs/geometry-nodes.md).

Table is a dining table: a slab on four legs with or without stretchers, on a turned pedestal, or on two frames. It is a
port of Infinigen's dining table, `table_dining_rand` in infinigen2/objects/table.py with the bases of
furniture_bases.py, the box of util/mesh.py and the swept UVs of util/curve.py (Infinigen 1.27.0, by Yiming Zuo and
Alexander Raistrick). Infinigen builds its furniture as Geometry Nodes, so the port is node for node: with the settings
Infinigen draws for a table, the group builds that table point for point, UVs included. What a seed decides comes from
the same ranges and weights, on the library's seed function, so a seed here is not Infinigen's table of that seed.
test/blender/oracles/table.test.ts measures both.

Chair is a dining chair on four legs, ported the same way from `chair_dining_rand` in infinigen2/objects/chair.py (by
Yiming Zuo, Lingjie Mei and Alexander Raistrick): its seat between two bowed edges, its back of slats under a rail or of
one panel, bent to the seat's rear edge and leaned, and the table's legs. With its edges as built it is Infinigen's
chair point for point. Infinigen then rounds seat and back with Blender's Bevel modifier, which a node group cannot
use: `rounded` does it with the Bevel node and comes within millimetres (asset-tooling#1372). Infinigen's wheeled base,
which it gives one dining chair in four, is not built (asset-tooling#1373). test/blender/oracles/chair.test.ts measures
both.

Bench is a bench with a back, ported from `chair_bench_rand` in the same file: the chair's seat and backs, several
seats wide (`seat_and_back`, which Chair uses too), on a base for a long span: the table's four legs, upright and at
the seat's corners, its two frames, or square legs in a row along the front and one along the rear, `_grid_legs` in
infinigen2/objects/storage.py with `box` and `metric_box_uv` of util/mesh.py. It inherits the chair's rounding
(asset-tooling#1372). Infinigen neither creases nor subdivides a bench. test/blender/oracles/bench.test.ts measures
both.

Infinigen ends what a chair or a bench stands on half the seat's thickness below the seat's corners, and where a thin
seat dips far, a grid's legs, a frame's bar or the top of a thick leg come up through it. Chair and Bench end them
below the seat's upper face instead (`under_seat`, the owner's decision of 2026-12-24, asset-tooling#1384). Their
setting Legs Under Seat turns that off, and they are then Infinigen's point for point as before.

Sofa is ported the same way from `sofa_rand` in infinigen2/objects/sofa.py (by Alexander Raistrick, Stamatis
Alexandropoulos and Yiming Zuo) with the box cushion and its piping of cushion.py and `instances_on_line` of
util/instance.py: a board under the seat, a board behind it and an arm at either end, square, round or bent by two
Float Curves, with a row of seat cushions and a row of back cushions. Infinigen maps a sofa with Blender's Cube
Projection, an operator; `cube_uv` works the same UVs out in nodes. It rounds nothing with a modifier, so a sofa is
Infinigen's point for point as it is handed over, and after subdivision. test/blender/oracles/sofa.test.ts measures
both.

Infinigen's numbers are kept as it writes them, rounded ones included (3.1416 for pi, 1.414 for the root of two): they
are what makes the points the same. The larger parts are groups of their own, used as nodes (`part`): that is only so
that the trees build fast, and changes nothing that is built.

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
import inspect
import math

import bpy

FAMILY = "furniture"
TABLE, CHAIR, BENCH, SOFA = "Table", "Chair", "Bench", "Sofa"
GROUPS = (TABLE, CHAIR, BENCH, SOFA)
GEOMETRY_KINDS = {name: {"inputs": {}, "outputs": {"Mesh": "mesh"}} for name in GROUPS}

# Material slots by part, with a plain colour each. A piece with a seat and a back has the four of SEATED.
SEATED = {"Seat": (.44, .23, .09), "Back": (.21, .092, .035), "Slats": (.44, .23, .09), "Legs": (.13, .06, .03)}
SLOTS = {
    "Table Top": (.21, .092, .035), "Table Base": (.44, .23, .09),
    **{f"{piece} {part}": rgb for piece in (CHAIR, BENCH) for part, rgb in SEATED.items()},
    "Sofa Body": (.33, .27, .22), "Sofa Seat": (.47, .4, .32), "Sofa Back": (.42, .35, .28), "Sofa Piping": (.16, .13, .11),
}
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
ROUNDED, ROUND_STEPS, EDGE_BREAK = 30, 2, .001  # degrees an edge turns to be rounded, in how many steps; metres off a slat's edges
# For the rounding: the most edges of a point that are looked at; how far, in widths, a new point went along a plain
# edge to be the one on it, or the one between two; and where the middle of a quarter circle is along its radius.
MOST_EDGES, ON_EDGE, BETWEEN, ARC_MIDDLE = 4, .65, .15, math.sqrt(.5)
# Subdividing pulls a ring of n points in to this share of its radius. Infinigen draws the pedestal that much wider.
RING_SHRINK = (2 + math.cos(math.tau / TURNS)) / 3
MOST_TOP = .5  # the top is at most this share of the table's height
# Infinigen's own rounded constants.
PI, HALF_PI, QUARTER_PI, ROOT_TWO, HALF_ROOT, QUARTER_ROOT = 3.1416, 1.5708, .7854, 1.414, .7071, .3535

# --- What Infinigen draws for one dining chair. A bell curve is (mean, deviation, least, most). ---
CHAIR_DEPTH, CHAIR_WIDTH, SEAT_HEIGHT = (.41, .46), (.40, .50), (.45, .50)  # metres
SEAT_THICKNESS = (.06, .04, .02, .2)  # metres
FRONT_BOW, BACK_BOW = (.08, .1, 0, .3), (0, .25)  # of the seat's depth: how far its front and rear edges bow out
FRONT_DIP, FRONT_DIP_MIDDLE = .15, .05  # of the depth, times the square of a number in [0, 1); and what that comes to
SEAT_ROUND = (.05, .49)  # of the seat's thickness
BACKS = (.6, .4)  # how often a back is slats under a rail, and one panel
BACK_HEIGHT, LEAN = (.35, .55), (.23, .067, 0, .4)  # metres over the seat; and how far back its top is, of its height
BACK_CURVE, CURVE = (.15, .35, -.4, 1.2), .15  # how far the back's line bows, of CURVE of its height
SLAT_WIDTH, SLAT_DEPTH = (.0225, .061875), (.8, .15, .4, 1)  # metres; and its depth against that
# The gap between slats is GAP_LEAST metres plus a share of what the width has left: the cube of a number in [0, 1).
GAP_LEAST, GAP_MIDDLE = .0127, .25
ROUND_SLATS = 2 / 3  # of the slat backs have slats of SLAT_SIDES[0] sides, the others of SLAT_SIDES[1]
SLAT_SIDES = (24, 4)
RAIL_HEIGHT, RAIL_CORNER, RAIL_EDGE = (.0675, .035, .0375, .15), (.05, .49), (.2, .49)  # metres; of its height; of the slats' depth
PANEL_DEPTH, PANEL_RISE, PANEL_ROUND = (.05, .015, .03, .10), (.03, .04, 0, .15), (.1, .45)  # metres, metres, of its depth
CHAIR_BASES = (3, 1)  # how often a chair stands on four legs, and on wheels
CHAIR_LEG, CHAIR_INSET = (.02, .10), (.05, .10)  # metres across; and of the seat's depth and width, in from each side
# How Infinigen builds it: an edge of 16 parts, a seat of 3 rows of 7 points, a panel of 5, a slat of 5 rings, a rail
# with 16 loops along it more than a box, a back's line of 32 parts. A curve's handles stand at HANDLE of its half.
EDGE_PARTS, SEAT_POINTS, SEAT_ROWS, PANEL_ROWS, SLAT_RINGS, RAIL_LOOPS, SPINE_PARTS, HANDLE = 16, 7, 3, 5, 5, 16, 32, .33
RAIL_PROUD = .006  # metres the rail is deeper than the slats
MOST_SLATS = 64
FULL_PI = 3.14159265  # as Infinigen writes it for the slats
# Peter Acklam's coefficients for the inverse of the normal distribution: its middle, its ends, and where the ends begin.
NORMAL_MIDDLE = (
    (-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00),
    (-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01),
)
NORMAL_ENDS = (
    (-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00),
    (7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00),
)
NORMAL_END = .02425

# --- What Infinigen draws for one bench: the chair's seat and backs, several seats wide, on a base for a long span. ---
BENCH_DEPTH, BENCH_WIDTH, BENCH_HEIGHT = (.40, .48), (.9, 2.5), (.42, .50)  # metres
BENCH_BASES = (.45, .15, .4)  # how often a bench stands on four legs, on two frames, on a grid of legs
BASE_SPREAD = (.9, .98)  # the share of the seat's depth and width that the base takes
# A frame's bar in metres across; the share of the base a frame spans; its feet's distance from the middle against its top's.
BENCH_FRAME, BENCH_FRAME_SPAN, BENCH_FRAME_SPLAY = (.03, .14), .94, .98
# A leg of the grid is GRID_LEAST metres plus GRID_SHARE of the base's shorter side across, and stands GRID_MARGIN of
# the base's depth and width in from its sides.
GRID_LEAST, GRID_SHARE, GRID_MARGIN = .02, (0, .15), (.04, .08)
# Metres between the grid's legs, as a bell curve, and at most MOST_SPACING of the base's longer side. A row has as
# many legs as fit, from GRID_LEGS[0] to GRID_LEGS[1]. Only the legs within GRID_RIM metres of the grid's rim are built.
GRID_SPACING, MOST_SPACING, GRID_LEGS, GRID_RIM = (.5, .3, .25, 1.4), .55, (2, 5), 1e-4
# The setting of Chair and of Bench that ends what a seat stands on below its upper face (`under_seat`); the metres
# over the floor that a seat is looked down on from, more than any piece is high or wide; and the metres a piece has
# to be too high by to be made shorter at all, a hundredth of a millimetre.
FITTED, FAR, SLACK = "Legs Under Seat", 10, 1e-5

# --- What Infinigen draws for one sofa (sofa_rand). Spans are (least, most); the width is a bell curve. ---
SOFA_DEPTH, SOFA_WIDTH, SOFA_HEIGHT = (.82, 1.08), (1.75, .75, .9, 3), (.76, .98)  # metres
ARMS = (.4, .2, .4)  # how often the arms are square, round, angular
# One number in [0, 1) to the power BOXY says how boxy a sofa is; the square of what that leaves of 1, how plush.
# A boxy sofa has thicker arms and a thicker back, a plush one rounder cushions with more crown.
BOXY, BOXY_MIDDLE, PLUSH_MIDDLE = 1.5, .4, .45
SOFA_SEAT, CUSHION, LEAST_BOARD, LEAST_BACK = (.41, .5), (.1, .2), .04, .3  # metres: the seat's top over the floor, a seat cushion's thickness, the least of the board under it and of the back over it
# An arm is ARM_THICK[0] metres plus ARM_THICK[1] for a boxy sofa, times a number in ARM_THICK[2]; the back's board
# likewise. The arms leave ARM_ROOM metres of seat between them and take ARM_SHARE of the width each at most; the
# back and its cushions leave SEAT_ROOM metres of depth.
ARM_THICK, BACK_THICK, ARM_ROOM, ARM_SHARE, SEAT_ROOM = (.09, .17, (.85, 1.15)), (.13, .1, (.9, 1.1)), .55, .15, .5
BACK_CUSHION = (.12, .2)  # metres: a back cushion's thickness
# A low arm's top is ARM_OVER metres over the seat. The back's board ends BACK_RISE of the way from there to the top
# of the back cushions, and the arm's top is a share of the way from the low arm to the board: twice a number in
# [0, 1) less a half, kept in [0, 1], so a quarter of the arms are low and a quarter level with the board.
ARM_OVER, BACK_RISE = (.06, .28), (.3, 1)
ARM_LENGTH, CUSHION_WIDTH, CUSHION_FIT = (.97, 1.05), (.55, .8), (.96, 1)  # of the depth; metres a cushion is wide, about; the share of its place it takes
BACK_LEAN, ARM_FLARE, ARM_SWEEP = (.17, .44), (.6, .9), (.7, .9)  # radians the back cushions lean; how far an angular arm's two curves are applied
ARM_LEAN, ARM_CREASE = .25, (0, .4)  # radians times the cube of a number in [0, 1); an angular arm's crease, halved for a boxy sofa
# Metres over which the edges turn, with what a plush sofa adds times a number in the span: a seat cushion's, a back
# cushion's, and the boards' and arms'. Then the crowns: a span, and what a plush sofa adds.
SEAT_CUSHION_ROUND, BACK_CUSHION_ROUND, BODY_ROUND = (.03, .17, (.7, 1)), (.04, .16, (.7, 1)), (.015, .05, (.8, 1.2))
SEAT_CROWN, BACK_CROWN, PLUSH_CROWN = (.005, .02), (.008, .025), .025
PIPED, PIPING, PIPING_WIDER, PIPING_SIDES = .4, (.0025, .0055), 1.2, 6  # how many sofas have a cord along their cushions' seams; its radius in metres, drawn that much wider, with so many sides
# How Infinigen builds it: a cushion of 7 by 7 by 4 points, an angular arm of 4 by 4 by 10, a round arm's roll of 32
# sides in 4 parts a shade longer than the arm, boards that reach BOARD_TUCK into their neighbours so that they are
# not welded to them, back cushions that stand BACK_FOOT of their height below the seat and BACK_FORWARD metres in
# front of the back's board, and seat cushions SEAT_WIDER times their place across before Cushion Fit. A box's loops
# are LOOP_MOST of its size in at most; a point within ON_SIDE metres of a side is on it; points WELD apart are one.
CUSHION_POINTS, ARM_POINTS, ROLL_SIDES, ROLL_PARTS, ROLL_LONGER = (7, 7, 4), (4, 4, 10), 32, 4, 1.0001
BOARD_TUCK, BACK_FOOT, BACK_FORWARD, SEAT_WIDER, LOOP_MOST, ON_SIDE, WELD = .001, .1, .1, 1.03, .4, 1e-5, 1e-5
MOST_CROWN = .49  # of a cushion's thickness: more than any crown Infinigen draws (0.45 at most)
# An angular arm's two curves, as points of Blender's Float Curve: over its height how far it flares out, and along
# its length how far its top is drawn down, each read where MAP says (from, to: least, most).
FLARE_CURVE, FLARE_MAP = ((.0092, .7688), (.1011, .5937), (.1494, .4062), (.3954, .0781), (1, .2187)), ((-.1, None), (-.1, .2))
SWEEP_CURVE, SWEEP_MAP = ((.1341, .2094), (.7386, 1), (.9682, .0781), (1, 0)), ((-1, .6), (2.1, -1.1))
# The middle of what Infinigen draws for the settings that depend on more than one number, in metres: the seat's top,
# the arms' thickness and top, the back board's thickness and top, the whole height, the three roundings, two crowns.
SOFA_MIDDLES = {
    "Seat Height": .455, "Height": .87, "Arm Thickness": .158, "Back Thickness": .17, "Arm Height": .7, "Back Height": .78,
    "Seat Rounding": .095, "Back Rounding": .1, "Body Rounding": .0375, "Seat Crown": .024, "Back Crown": .028, "Arm Crease": .16, "Arm Lean": 3.6,
}

middle = lambda span: (span[0] + span[1]) / 2

# One slot of the seed function per use: the table's, then the chair's, which the bench goes on from.
(S_THICKNESS, S_CORNER_X, S_CORNER_Y, S_EDGE, S_SHRINK, S_BASE, S_LEG, S_INSET, S_SPLAY, S_STRETCHERS, S_RAISED, S_PEDESTAL_TOP,
 S_PEDESTAL_FOOT, S_COLUMN, S_HOLLOW, S_NECK, S_RAIL) = range(17)
(C_DEPTH, C_WIDTH, C_HEIGHT, C_THICKNESS, C_FRONT, C_REAR, C_DIP, C_ROUND, C_BACK, C_BACK_HEIGHT, C_LEAN, C_CURVE, C_SLAT, C_SLAT_DEPTH,
 C_GAP, C_SIDES, C_RAIL, C_RAIL_CORNER, C_RAIL_EDGE, C_PANEL, C_RISE, C_PANEL_ROUND, C_BASE, C_LEG, C_INSET, C_SPLAY, C_STRETCHERS, C_RAISED) = range(28)
B_BASE, B_SPREAD, B_FRAME, B_RAIL, B_GRID_LEG, B_MARGIN, B_SPACING = range(28, 35)
# The sofa's own.
(O_DEPTH, O_WIDTH, O_HEIGHT, O_ARMS, O_BOXY, O_SEAT, O_CUSHION, O_ARM, O_BACK_CUSHION, O_BACK, O_OVER, O_RISE, O_ARM_RISE, O_LENGTH, O_CUSHION_WIDTH,
 O_FIT, O_LEAN, O_FLARE, O_SWEEP, O_CREASE, O_SEAT_ROUND, O_BACK_ROUND, O_BODY_ROUND, O_SEAT_CROWN, O_BACK_CROWN, O_PIPED, O_PIPING, O_ARM_LEAN) = range(40, 68)


def part(*kinds, returns=("geometry",)):
    """Makes a function that builds a part build it once, as a group of its own, and put a node of that group wherever
    it is called. Blender takes longer for every node the more nodes a tree already has, so one tree of 1,900 nodes
    takes ten times as long to build as the same nodes in trees of a few hundred.

    `kinds` says what each argument after the builder is: a "number" or "geometry" comes in through a socket, "numbers"
    is a row of numbers with a socket each, "fixed" is a Python value that decides what is built (it is part of the
    group's name), and "passed" is handed on as it is. A part draws nothing from the seed and reads no setting."""
    def decorate(function):
        names = list(inspect.signature(function).parameters)[2:]

        def call(c, b, *args, **kwargs):
            bound = inspect.signature(function).bind(c, b, *args, **kwargs)
            bound.apply_defaults()
            given = list(bound.arguments.values())[2:]
            fixed = tuple(value for value, kind in zip(given, kinds) if kind == "fixed")
            title = f"{FAMILY}.{function.__name__}" + (repr(fixed) if fixed else "")
            tree = bpy.data.node_groups.get(title) or part_tree(c, title, function, names, kinds, returns, given)
            made = b.add("GeometryNodeGroup")
            made.node_tree = tree
            for name, kind, value in zip(names, kinds, given):
                for socket, one in ([(name, value)] if kind in ("number", "geometry") else [(f"{name} {place}", one) for place, one in enumerate(value)] if kind == "numbers" else []):
                    b.feed(made.inputs[socket], one)
            results = tuple(c.F(b, output) if kind == "number" else output for output, kind in zip(made.outputs, returns))
            return results[0] if len(results) == 1 else results

        return call

    return decorate


def part_tree(c, title, function, names, kinds, returns, given):
    """The group of one part: a socket for every number and geometry it is given, and its nodes between them."""
    tree = c.tree(title, f"A part of the {FAMILY} groups, used inside them: {function.__name__.replace('_', ' ')}.", modifier=False)
    types = {"number": "NodeSocketFloat", "geometry": "NodeSocketGeometry"}
    for name, kind, value in zip(names, kinds, given):
        for socket in ([name] if kind in types else [f"{name} {place}" for place in range(len(value))] if kind == "numbers" else []):
            c.socket(tree, socket, "INPUT", types.get(kind, "NodeSocketFloat"), f"The part's {socket.replace('_', ' ')}.")
    for place, kind in enumerate(returns):
        c.socket(tree, f"result {place}", "OUTPUT", types[kind], "What the part builds.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    inner = [
        c.F(b, source[name]) if kind == "number" else source[name] if kind == "geometry" else tuple(c.F(b, source[f"{name} {place}"]) for place in range(len(value))) if kind == "numbers" else value
        for name, kind, value in zip(names, kinds, given)
    ]
    results = function(c, b, *inner)
    out = b.add("NodeGroupOutput")
    for place, result in enumerate(results if isinstance(results, tuple) else (results,)):
        b.feed(out.inputs[place], result)
    return tree


def build(c):
    materials = {name: material(name, rgb) for name, rgb in SLOTS.items()}
    return {TABLE: lambda: table(c, materials), CHAIR: lambda: chair(c, materials), BENCH: lambda: bench(c, materials), SOFA: lambda: sofa(c, materials)}


def seat_settings(piece, plural, left, sizes):
    """The settings Chair and Bench share for the seat and the back, each the middle of what Infinigen draws: `sizes`
    are the ranges of the piece's depth, width and seat height, `left` names the settings that leave a choice to the
    seed."""
    whole, number = "NodeSocketInt", "NodeSocketFloat"
    depth, width, height = sizes
    return [
        ("Scale", number, f"The size of the whole {piece}: 2 is twice as large in every direction.", 1, .1, 4),
        ("Variety", number, f"How far a seed's {piece} strays from the settings below: 1 as far as Infinigen's {plural} differ, 0 not at all. What {left} leave to the seed is the seed's in any case.", 1, 0, 1),
        ("Depth", number, "Metres of seat from its rear to its front corners, along X. The front is at +X.", middle(depth), .2, 1.5),
        ("Width", number, "Metres of seat along Y.", middle(width), .2, 3),
        ("Seat Height", number, "Metres from the floor to the seat's upper face at its corners.", middle(height), .2, 1.2),
        ("Seat Thickness", number, "Metres.", SEAT_THICKNESS[0], .01, .3),
        ("Front Bow", number, "How far the seat's front edge bows forward, as a share of its depth.", FRONT_BOW[0], 0, .5),
        ("Rear Bow", number, "How far its rear edge bows backward, as a share of its depth. The back follows it.", middle(BACK_BOW), 0, .5),
        ("Front Dip", number, "How far the middle of the front edge dips, as a share of the depth.", FRONT_DIP_MIDDLE, 0, .3),
        ("Seat Rounding", number, "The share of the seat's thickness over which its edges are rounded.", middle(SEAT_ROUND), 0, .5),
        ("Back", whole, f"The back: 1 slats under a rail, 2 one panel. 0 leaves it to the seed, which picks slats for 3 {plural} in 5.", 0, 0, 2),
        ("Back Height", number, "Metres from the seat to the back's top at its sides.", middle(BACK_HEIGHT), .1, 1.5),
        ("Back Lean", number, "How far behind its foot the back's top stands, as a share of its height.", LEAN[0], 0, 1),
        ("Back Curve", number, "How the back's line runs from its foot to its top: 0 is straight, more bows its middle backward, less than 0 forward. 1 moves the middle by a ninth of the back's height.", BACK_CURVE[0], -2, 2),
        ("Slat Width", number, "Metres across a slat, seen from the front.", middle(SLAT_WIDTH), .005, .3),
        ("Slat Depth", number, "A slat's depth against its width.", SLAT_DEPTH[0], .1, 2),
        ("Slat Gap", number, "The gap between slats is 0.0127 m plus this share of the rest of the width. As many slats are set as fit.", GAP_MIDDLE, 0, 1),
        ("Slat Shape", whole, "A slat's section: 1 round (24 sides), 2 square. 0 leaves it to the seed, which picks round for 2 backs in 3.", 0, 0, 2),
        ("Rail Height", number, "Metres of the rail over the slats.", RAIL_HEIGHT[0], .01, .5),
        ("Rail Corner", number, "The share of the rail's height its corners and edges take to turn, with Subdivision 1 or more.", middle(RAIL_CORNER), 0, .5),
        ("Rail Edge", number, "The share of the slats' depth the rail's front and rear edges take to turn, with Subdivision 1 or more.", middle(RAIL_EDGE), 0, .5),
        ("Panel Thickness", number, "Metres of a panel back.", PANEL_DEPTH[0], .005, .3),
        ("Panel Rise", number, "Metres the middle of a panel's top rises over its sides.", PANEL_RISE[0], 0, .5),
        ("Panel Rounding", number, "The share of a panel's thickness over which its edges are rounded.", middle(PANEL_ROUND), 0, .5),
    ]


SEAT_GROUP = f"{FAMILY}.seat_and_back"
SEAT_SIZES = ("Depth", "Width", "Seat Height")  # what a piece works out from its own ranges and hands on in metres
SEAT_PARTS = ("Seat", "Back", "Slats")  # the parts with a material slot each, which a piece names after itself


def seat_and_back(c, b, s, materials, piece, depth, width, height):
    """What Chair and Bench share: a seat `depth` by `width` with its upper face at `height`, and on its rear edge the
    back the piece's settings and seed say. Returns the seat, the back, how far below the seat's upper face the
    back's foot is, which is where the legs start too, and the seat as built, before any rounding, which the legs
    are fitted under (`under_seat`).

    Like a `part` it is a group of its own, built once and used as a node, so that a second piece with a seat costs
    a node and not the seat's 250. Unlike a part it draws from the seed: the piece hands it its Seed, Variety and seat
    settings through sockets of the same names, and its three sizes worked out."""
    made = b.add("GeometryNodeGroup")
    made.node_tree = bpy.data.node_groups.get(SEAT_GROUP) or seat_tree(c)
    sizes = dict(zip(SEAT_SIZES, (depth, width, height)))
    for socket in made.inputs:
        if socket.name.endswith(" Material"):
            socket.default_value = materials[f"{piece} {socket.name.removesuffix(' Material')}"]
        else:
            b.feed(socket, sizes[socket.name] if socket.name in sizes else s.source[socket.name])
    return made.outputs["Seat"], made.outputs["Back"], c.F(b, made.outputs["Sink"]), made.outputs["Pan"]


def seat_tree(c):
    """The group of `seat_and_back`, Infinigen's _dining_slat_back_rand and _dining_solid_back_rand with what
    chair_dining_rand and chair_bench_rand draw for them alike."""
    tree = c.tree(SEAT_GROUP, f"A part of the {FAMILY} groups, used inside them: a seat with its back.", modifier=False)
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "The piece's Seed.")
    for name, kind, *_ in seat_settings("piece", "pieces", "its settings", (SEAT_HEIGHT,) * 3)[1:]:  # all but Scale
        c.socket(tree, name, "INPUT", kind, f"The piece's {name}" + (", worked out in metres." if name in SEAT_SIZES else "."))
    c.socket(tree, "Rounded", "INPUT", "NodeSocketBool", "The piece's Rounded.")
    for part in SEAT_PARTS:
        c.socket(tree, f"{part} Material", "INPUT", "NodeSocketMaterial", f"The material of the piece's {part.lower()}.")
    c.socket(tree, "Seat", "OUTPUT", "NodeSocketGeometry", "The seat.")
    c.socket(tree, "Back", "OUTPUT", "NodeSocketGeometry", "The back, on the seat's rear edge.")
    c.socket(tree, "Sink", "OUTPUT", "NodeSocketFloat", "Metres from the seat's upper face down to the back's foot.")
    c.socket(tree, "Pan", "OUTPUT", "NodeSocketGeometry", "The seat as built, before any rounding: what its legs are fitted under.")
    b = c.Builder(tree)
    s = Settings(c, b)
    once, (depth, width, height) = s.once, (s.value(name) for name in SEAT_SIZES)
    materials = {part: s.source[f"{part} Material"] for part in SEAT_PARTS}
    thickness = s.sized("Seat Thickness", s.bell(SEAT_THICKNESS, C_THICKNESS), SEAT_THICKNESS[0])
    pan, rear = seat_pan(
        c, b, depth, width * .5, thickness, s.sized("Front Bow", s.bell(FRONT_BOW, C_FRONT), FRONT_BOW[0]) * depth, s.ranged("Rear Bow", BACK_BOW, C_REAR) * depth,
        s.sized("Front Dip", once((0, 1), C_DIP) ** 2 * FRONT_DIP, FRONT_DIP_MIDDLE) * depth,
    )
    built = add(b, "GeometryNodeTransform", {"Geometry": pan, "Translation": b.xyz(0, 0, height)}).outputs["Geometry"]
    pan = switch(b, s.source["Rounded"], built, rounded(c, b, built, b.min(.5, s.ranged("Seat Rounding", SEAT_ROUND, C_ROUND)) * thickness))

    # The back stands half the seat's thickness deep in it, where no rounding of the seat uncovers its foot.
    sink, over = thickness * .5, s.ranged("Back Height", BACK_HEIGHT, C_BACK_HEIGHT)
    slat_width = s.ranged("Slat Width", SLAT_WIDTH, C_SLAT)
    slat_depth = slat_width * s.sized("Slat Depth", s.bell(SLAT_DEPTH, C_SLAT_DEPTH), SLAT_DEPTH[0])
    gap = GAP_LEAST + (width - GAP_LEAST) * b.min(1, s.sized("Slat Gap", once((0, 1), C_GAP) ** 3, GAP_MIDDLE))
    rail_height = s.sized("Rail Height", s.bell(RAIL_HEIGHT, C_RAIL), RAIL_HEIGHT[0])
    corner = b.min(.5, s.ranged("Rail Corner", RAIL_CORNER, C_RAIL_CORNER)) * rail_height
    count = b.max(2, b.min(MOST_SLATS, b.math("ROUND", 1 + (width - slat_width - corner * 2) / (slat_width + gap))))
    square = b.gt(s.chosen("Slat Shape", 1 + b.gt(once((0, 1), C_SIDES), ROUND_SLATS)), 1.5)
    slats, rail = slat_back(
        c, b, width, over + sink, slat_width, slat_depth, count, SLAT_SIDES[0] + (SLAT_SIDES[1] - SLAT_SIDES[0]) * square, rail_height,
        (b.min(.5, s.ranged("Rail Edge", RAIL_EDGE, C_RAIL_EDGE)) * slat_depth, corner, corner),
    )
    slatted = join(b, paint(b, slats, materials["Slats"]), paint(b, rail, materials["Back"]))
    panel_depth = s.sized("Panel Thickness", s.bell(PANEL_DEPTH, C_PANEL), PANEL_DEPTH[0])
    panel = panel_back(c, b, width, over + sink, panel_depth, s.sized("Panel Rise", s.bell(PANEL_RISE, C_RISE), PANEL_RISE[0]))
    solid = b.gt(s.chosen("Back", 1 + b.gt(once((0, sum(BACKS)), C_BACK), BACKS[0])), 1.5)
    back = seated(
        c, b, switch(b, solid, slatted, paint(b, panel, materials["Back"])), rear, width * .5, height - sink, over + sink, s.sized("Back Lean", s.bell(LEAN, C_LEAN), LEAN[0]),
        s.placed("Back Curve", s.bell(BACK_CURVE, C_CURVE), BACK_CURVE[0]) * (CURVE * -1) * over,
    )
    # A panel is rounded by a share of its depth; slats and their rail only have their edges broken.
    back = switch(b, s.source["Rounded"], back, rounded(c, b, back, b.mix(solid, EDGE_BREAK, b.min(.5, s.ranged("Panel Rounding", PANEL_ROUND, C_PANEL_ROUND)) * panel_depth)))
    out = b.add("NodeGroupOutput")
    for name, result in (("Seat", paint(b, pan, materials["Seat"])), ("Back", back), ("Sink", sink), ("Pan", built)):
        b.feed(out.inputs[name], result)
    return tree


def chair(c, materials):
    tree = c.tree(CHAIR, "A dining chair as Infinigen builds it: a seat with bowed edges, a back of slats under a rail or of one panel that leans and follows the seat's rear edge, on four legs.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which chair: its back and its stretchers where their settings leave that to the seed, and how far its proportions stray from the settings (see Variety).", 42, 0, 1000000)
    whole, number = "NodeSocketInt", "NodeSocketFloat"
    for name, kind, description, default, low, high in [
        *seat_settings("chair", "chairs", "Back, Slat Shape and Stretchers", (CHAIR_DEPTH, CHAIR_WIDTH, SEAT_HEIGHT)),
        ("Leg Thickness", number, "Metres across a leg, from corner to corner at its top. Its foot is half as wide.", middle(CHAIR_LEG), .005, .3),
        ("Leg Inset", number, "How far the legs stand in from the seat's corners, as a share of its depth and of its width.", middle(CHAIR_INSET), 0, .45),
        ("Splay", number, "How far out the legs' feet stand against their tops, both measured from the seat's middle: 1 is upright.", middle(SPLAY), .5, 2),
        ("Stretchers", whole, "Rails between the legs: 1 none, 2 one from each leg to the next, 3 two that cross under the middle. 0 leaves it to the seed, each as often.", 0, 0, 3),
        ("Stretcher Height", number, "Where on a leg its stretcher starts, as a share of the leg from the floor.", middle(RAISED), .05, .95),
        (FITTED, "NodeSocketBool", "Whether the legs end below the seat's upper face wherever it dips. On, each leg is as much shorter as it takes to end half the seat's thickness below the lowest of the face over it. Off, all four end half the thickness below the seat's corners, as Infinigen builds them, and the top of a thick leg shows on a thin seat that dips far.", True, None, None),
        ("Rounded", "NodeSocketBool", "Whether the edges are rounded as Infinigen rounds them: the seat's and a panel's by their Rounding, a slat's and its rail's by a millimetre. Off leaves every edge as it is built, for about two fifths fewer triangles.", True, None, None),
        ("Subdivision", whole, "How often the surface is subdivided. 0 is the mesh Infinigen hands over: about 1,200 triangles with a panel back, 2,100 to 5,600 with slats. 4 is what Infinigen renders.", 0, 0, 4),
    ]:
        c.socket(tree, name, "INPUT", kind, description, default, low, high)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The chair, the middle of its seat over the origin, facing +X, and its lowest point on the floor. The material slots are Chair Seat, Chair Back (the rail or the panel), Chair Slats and Chair Legs. The UV map " + UV + " is in metres.")
    b = c.Builder(tree)
    s = Settings(c, b)
    once = s.once

    depth, width, height = s.ranged("Depth", CHAIR_DEPTH, C_DEPTH), s.ranged("Width", CHAIR_WIDTH, C_WIDTH), s.ranged("Seat Height", SEAT_HEIGHT, C_HEIGHT)
    seat, back, sink, pan = seat_and_back(c, b, s, materials, CHAIR, depth, width, height)
    spread = 1 - s.ranged("Leg Inset", CHAIR_INSET, C_INSET) * 2
    legs = four_legs(
        c, b, depth * spread, width * spread, height - sink, s.ranged("Leg Thickness", CHAIR_LEG, C_LEG), 0, s.shifted("Splay", SPLAY, C_SPLAY),
        s.chosen("Stretchers", 1 + b.floor(once((0, STRETCHERS), C_STRETCHERS))) - 1, 1 - s.shifted("Stretcher Height", RAISED, C_RAISED),
    )
    legs = switch(b, s.source[FITTED], legs, under_seat(c, b, legs, pan, sink))
    # Infinigen creases every sharp edge of the whole chair.
    finished(c, b, s, creased(c, b, join(b, seat, back, paint(b, legs, materials["Chair Legs"]))))
    return tree


def bench(c, materials):
    tree = c.tree(BENCH, "A bench with a back as Infinigen builds it: the chair's seat and back, several seats wide, on four legs at its corners, on two frames, or on square legs in a row along the front and one along the rear.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which bench: its base, its back, its stretchers and its floor rail where their settings leave that to the seed, and how far its proportions stray from the settings (see Variety).", 42, 0, 1000000)
    whole, number = "NodeSocketInt", "NodeSocketFloat"
    for name, kind, description, default, low, high in [
        *seat_settings("bench", "benches", "Base, Back, Slat Shape, Stretchers and Floor Rail", (BENCH_DEPTH, BENCH_WIDTH, BENCH_HEIGHT)),
        ("Base", whole, "What the seat stands on: 1 four legs, 2 two frames, 3 a grid of square legs. 0 leaves it to the seed, which picks four legs for 9 benches in 20, frames for 3 and the grid for 8, as Infinigen does.", 0, 0, 3),
        ("Base Spread", number, "The share of the seat's depth and of its width that the base takes.", middle(BASE_SPREAD), .3, 1),
        ("Leg Thickness", number, "Metres across one of four legs, from corner to corner at its top. Its foot is half as wide. The legs stand upright at the base's corners.", middle(CHAIR_LEG), .005, .3),
        ("Stretchers", whole, "Rails between four legs: 1 none, 2 one from each leg to the next, 3 two that cross under the middle. 0 leaves it to the seed, each as often.", 0, 0, 3),
        ("Stretcher Height", number, "Where on a leg its stretcher starts, as a share of the leg from the floor.", middle(RAISED), .05, .95),
        ("Frame Thickness", number, "Metres across a bar of the two frames, from corner to corner. One frame stands under the front and one under the rear, each a bar bent down at both ends.", middle(BENCH_FRAME), .01, .3),
        ("Floor Rail", whole, "Whether each of two frames is closed by a rail along the floor: 1 without, 2 with. 0 leaves it to the seed, which closes 2 benches in 3.", 0, 0, 2),
        ("Grid Leg Thickness", number, "A leg of the grid is 0.02 m plus this share of the base's shorter side across, square and upright.", middle(GRID_SHARE), 0, .5),
        ("Grid Margin", number, "How far in from the base's sides the grid's legs stand, as a share of its depth and of its width.", middle(GRID_MARGIN), 0, .3),
        ("Grid Spacing", number, "Metres between the grid's legs at most: each way as many legs as fit, from 2 to 5, and only those on the grid's rim, so a bench has a row along its front and one along its rear. At most 0.55 of the base's longer side.", GRID_SPACING[0], .05, 3),
        (FITTED, "NodeSocketBool", "Whether what the seat stands on ends below the seat's upper face wherever it dips. On, each leg and each frame is as much shorter as it takes to end half the seat's thickness below the lowest of the face over it. Off, all end half the thickness below the seat's corners, as Infinigen builds them, and a grid's legs or a frame's bar show on a thin seat that dips far.", True, None, None),
        ("Rounded", "NodeSocketBool", "Whether the edges are rounded as Infinigen rounds them: the seat's and a panel's by their Rounding, a slat's and its rail's by a millimetre. Off leaves every edge as it is built, for fewer triangles.", True, None, None),
        ("Subdivision", whole, "How often the surface is subdivided. 0 is the mesh Infinigen builds and renders: it does not subdivide a bench. More rounds it as a chair is rounded, with about four times the triangles each time.", 0, 0, 4),
    ]:
        c.socket(tree, name, "INPUT", kind, description, default, low, high)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The bench, the middle of its seat over the origin, facing +X, and its lowest point on the floor. The material slots are Bench Seat, Bench Back (the rail or the panel), Bench Slats and Bench Legs (whatever stands under the seat). The UV map " + UV + " is in metres.")
    b = c.Builder(tree)
    s = Settings(c, b)
    once = s.once

    depth, width, height = s.ranged("Depth", BENCH_DEPTH, C_DEPTH), s.ranged("Width", BENCH_WIDTH, C_WIDTH), s.ranged("Seat Height", BENCH_HEIGHT, C_HEIGHT)
    seat, back, sink, pan = seat_and_back(c, b, s, materials, BENCH, depth, width, height)
    # A long span needs its legs near its ends: the base takes most of the seat, and nothing of it splays.
    spread = s.ranged("Base Spread", BASE_SPREAD, B_SPREAD)
    long, across, under = depth * spread, width * spread, height - sink
    legs = four_legs(
        c, b, long, across, under, s.ranged("Leg Thickness", CHAIR_LEG, C_LEG), 0, 1,
        s.chosen("Stretchers", 1 + b.floor(once((0, STRETCHERS), C_STRETCHERS))) - 1, 1 - s.shifted("Stretcher Height", RAISED, C_RAISED),
    )
    frames = two_frames(
        c, b, long, across, under, s.ranged("Frame Thickness", BENCH_FRAME, B_FRAME), b.gt(s.chosen("Floor Rail", 1 + b.gt(RAIL, once((0, 1), B_RAIL))), 1.5),
        BENCH_FRAME_SPAN, BENCH_FRAME_SPLAY,
    )
    spacing = b.min(s.sized("Grid Spacing", s.bell(GRID_SPACING, B_SPACING), GRID_SPACING[0]), b.max(long, across) * MOST_SPACING)
    square = GRID_LEAST + s.ranged("Grid Leg Thickness", GRID_SHARE, B_GRID_LEG) * b.min(long, across)
    grid = grid_legs(c, b, long, across, under, s.ranged("Grid Margin", GRID_MARGIN, B_MARGIN), spacing, square)
    pick = once((0, sum(BENCH_BASES)), B_BASE)
    base = s.chosen("Base", 1 + b.gt(pick, BENCH_BASES[0]) + b.gt(pick, BENCH_BASES[0] + BENCH_BASES[1]))
    stand = switch(b, b.gt(base, 2.5), switch(b, b.gt(base, 1.5), legs, frames), grid)
    # A grid's legs are mapped in metres, so one that is made shorter is mapped along its new height.
    fitted = under_seat(c, b, stand, pan, sink)
    stand = switch(b, s.source[FITTED], stand, switch(b, b.gt(base, 2.5), fitted, upright_uv(c, b, fitted, b.gt(under, square))))
    # Infinigen creases nothing of a bench as a whole, because it does not subdivide it. For Subdivision the sharp
    # edges are creased as a chair's are.
    finished(c, b, s, creased(c, b, join(b, seat, back, paint(b, stand, materials["Bench Legs"]))))
    return tree


def sofa(c, materials):
    tree = c.tree(SOFA, "A sofa as Infinigen builds it: a body that stands on the floor, of a board under the seat, a board behind it and an arm at either end, with a row of seat cushions and a row of back cushions leaning against the back.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which sofa: its arms and whether its cushions are piped, where their settings leave that to the seed, and how far its proportions stray from the settings (see Variety).", 42, 0, 1000000)
    whole, number, centre = "NodeSocketInt", "NodeSocketFloat", SOFA_MIDDLES
    for name, kind, description, default, low, high in [
        ("Scale", number, "The size of the whole sofa: 2 is twice as large in every direction.", 1, .1, 4),
        ("Variety", number, "How far a seed's sofa strays from the settings below: 1 as far as Infinigen's sofas differ, 0 not at all. What Arms and Piping leave to the seed is the seed's in any case.", 1, 0, 1),
        ("Depth", number, "Metres from the back's rear face to the seat's front, along X. The front is at +X.", middle(SOFA_DEPTH), .8, 2),
        ("Width", number, "Metres along Y, the arms included.", SOFA_WIDTH[0], .9, 5),
        ("Height", number, "Metres from the floor to the height the back cushions reach before they lean. At least 0.3 m over the seat.", centre["Height"], .5, 2),
        ("Seat Height", number, "Metres from the floor to the top of the seat cushions, the middle of their crown.", centre["Seat Height"], .2, 1),
        ("Seat Thickness", number, "Metres of a seat cushion. The board under the cushions takes the rest of the seat's height, 0.04 m at least.", middle(CUSHION), .08, .4),
        ("Cushions", whole, "How many seat cushions there are, each with a back cushion. 0 leaves it to Cushion Width.", 0, 0, 8),
        ("Cushion Width", number, "Metres a cushion is wide, about: with Cushions at 0 there are as many as come nearest to it between the arms.", middle(CUSHION_WIDTH), .3, 2),
        ("Cushion Fit", number, "The share of its place a cushion takes: less leaves gaps between the cushions.", middle(CUSHION_FIT), .8, 1),
        ("Seat Rounding", number, "Metres from a seat cushion's sides to its next loops: how far its edges turn, with Subdivision 1 or more. At most 0.4 of the cushion each way.", centre["Seat Rounding"], 0, .3),
        ("Seat Crown", number, "Metres the middle of a seat cushion's upper and lower faces stand over their rims. The cushion is as thick as Seat Thickness in the middle and twice this less at its rim. At most 0.49 of the cushion's thickness.", centre["Seat Crown"], 0, .1),
        ("Back Cushion Thickness", number, "Metres of a back cushion.", middle(BACK_CUSHION), .08, .25),
        ("Back Lean", number, "Degrees the back cushions lean back.", math.degrees(middle(BACK_LEAN)), 0, 45),
        ("Back Rounding", number, "Metres from a back cushion's sides to its next loops, as Seat Rounding.", centre["Back Rounding"], 0, .3),
        ("Back Crown", number, "Metres the middle of a back cushion's faces bulge. At most 0.49 of the cushion's thickness.", centre["Back Crown"], 0, .1),
        ("Piping", whole, "A cord along the cushions' seams: 1 none, 2 piped. 0 leaves it to the seed, which pipes 2 sofas in 5.", 0, 0, 2),
        ("Piping Thickness", number, "Metres of the cord's radius. It is built a fifth wider, as Infinigen builds it.", middle(PIPING), .001, .02),
        ("Back Thickness", number, "Metres of the board behind the back cushions. It leaves half a metre of depth for the seat.", centre["Back Thickness"], .03, .5),
        ("Back Height", number, "Metres from the floor to the top of that board.", centre["Back Height"], .3, 2),
        ("Arms", whole, "The arms: 1 square, 2 round on top, 3 angular, which are wider at the foot and fall to the front. 0 leaves it to the seed, which picks square for 2 sofas in 5, round for 1 and angular for 2.", 0, 0, 3),
        ("Arm Thickness", number, "Metres across an arm. The arms leave 0.55 m of seat between them and take 0.15 of the width each at most.", centre["Arm Thickness"], .03, .5),
        ("Arm Height", number, "Metres from the floor to the top of a round or an angular arm at the back. A square arm is half its thickness lower.", centre["Arm Height"], .2, 2),
        ("Arm Length", number, "An arm's length as a share of the sofa's depth.", middle(ARM_LENGTH), .5, 1.5),
        ("Arm Lean", number, "Degrees the arms lean outward: their tops stay, their feet stand further in, and the seat is that much narrower.", centre["Arm Lean"], 0, 20),
        ("Arm Flare", number, "How far an angular arm is widened inward, as Infinigen's curve across it says: at 1 by nine tenths of its thickness at the foot and by three tenths at the top, at 0 hardly. Infinigen draws 0.6 to 0.9.", middle(ARM_FLARE), 0, 1),
        ("Arm Sweep", number, "How level an angular arm's top stays: over its first 0.6 m it falls by 1.1 of the arm's height times what this leaves of 1, so 1 is level and 0.8 ends at 0.78 of the height. Its rear edge is a twelfth higher. Infinigen draws 0.7 to 0.9.", middle(ARM_SWEEP), .5, 1),
        ("Arm Crease", number, "How sharp an angular arm's edges stay when subdivided: 0 round, 1 sharp.", centre["Arm Crease"], 0, 1),
        ("Body Rounding", number, "Metres from the sides of the boards and of square and round arms to their next loops: how far their edges turn, with Subdivision 1 or more.", centre["Body Rounding"], 0, .2),
        ("Subdivision", whole, "How often the surface is subdivided. 0 is the mesh Infinigen hands over, of flat faces: 1,000 to 9,700 triangles, 2,900 on average. Each step rounds it and takes four times the triangles; 5 is what Infinigen renders.", 0, 0, 5),
    ]:
        c.socket(tree, name, "INPUT", kind, description, default, low, high)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The sofa, the middle of its depth and of its width over the origin, facing +X, on the floor. The material slots are Sofa Body (the boards and the arms), Sofa Seat and Sofa Back (the cushions) and Sofa Piping (the cord, where there is one). The UV map " + UV + " is in metres: every face flat along the axis it faces most.")
    b = c.Builder(tree)
    s = Settings(c, b)
    once, sized, ranged = s.once, s.sized, s.ranged

    # What Infinigen draws, in its order of reckoning: every number here is the seed's alone.
    boxy = once((0, 1), O_BOXY) ** BOXY
    plush = (1 - boxy) ** 2
    with_boxy = lambda spec, slot: (spec[0] + spec[1] * boxy) * once(spec[2], slot)
    with_plush = lambda spec, slot: spec[0] + (spec[1] * plush) * once(spec[2], slot)
    drawn_depth, drawn_width, drawn_cushion = once(SOFA_DEPTH, O_DEPTH), s.bell(SOFA_WIDTH, O_WIDTH), once(CUSHION, O_CUSHION)
    drawn_seat = once(SOFA_SEAT, O_SEAT)
    drawn_seat_top = b.max(drawn_seat - drawn_cushion, LEAST_BOARD) + drawn_cushion
    drawn_top = drawn_seat_top + b.max(once(SOFA_HEIGHT, O_HEIGHT) - drawn_seat, LEAST_BACK)
    drawn_back_cushion = once(BACK_CUSHION, O_BACK_CUSHION)
    drawn_low = drawn_seat_top + once(ARM_OVER, O_OVER)
    drawn_rail = drawn_low + (drawn_top - drawn_low) * once(BACK_RISE, O_RISE)
    drawn_arm_top = drawn_low + (drawn_rail - drawn_low) * b.min(b.max(once((0, 1), O_ARM_RISE) * 2 - .5, 0), 1)

    # What the settings make of it. Infinigen's limits hold for the sofa that is built, whatever the settings.
    depth, width = sized("Depth", drawn_depth, middle(SOFA_DEPTH)), sized("Width", drawn_width, SOFA_WIDTH[0])
    cushion = ranged("Seat Thickness", CUSHION, O_CUSHION)
    board = b.max(sized("Seat Height", drawn_seat_top, centre["Seat Height"]) - cushion, LEAST_BOARD)
    seat_top = board + cushion
    top = b.max(sized("Height", drawn_top, centre["Height"]), seat_top + LEAST_BACK)
    fits = lambda wanted, *limits: wanted if not limits else b.min(fits(wanted, *limits[:-1]), limits[-1])
    arm = fits(
        sized("Arm Thickness", fits(with_boxy(ARM_THICK, O_ARM), (drawn_width - ARM_ROOM) * .5, drawn_width * ARM_SHARE), centre["Arm Thickness"]),
        (width - ARM_ROOM) * .5, width * ARM_SHARE,
    )
    back_cushion = ranged("Back Cushion Thickness", BACK_CUSHION, O_BACK_CUSHION)
    back = fits(
        sized("Back Thickness", fits(with_boxy(BACK_THICK, O_BACK), drawn_depth - drawn_back_cushion - SEAT_ROOM), centre["Back Thickness"]),
        depth - back_cushion - SEAT_ROOM,
    )
    arm_top, rail = sized("Arm Height", drawn_arm_top, centre["Arm Height"]), sized("Back Height", drawn_rail, centre["Back Height"])
    pick = once((0, sum(ARMS)), O_ARMS)
    kind = s.chosen("Arms", 1 + b.gt(pick, ARMS[0]) + b.gt(pick, ARMS[0] + ARMS[1]))
    lean = sized("Arm Lean", once((0, 1), O_ARM_LEAN) ** 3 * math.degrees(ARM_LEAN), centre["Arm Lean"]) * math.radians(1)
    # As many cushions as come nearest to Cushion Width between the arms, whose feet a lean brings in.
    inset = arm + b.math("TANGENT", lean) * (arm_top - arm * (b.math("LESS_THAN", kind, 1.5) * .5) - seat_top)
    count = s.chosen("Cushions", b.max(1, b.math("ROUND", (width - inset - inset) / ranged("Cushion Width", CUSHION_WIDTH, O_CUSHION_WIDTH))))
    piped = b.gt(s.chosen("Piping", 1 + b.gt(PIPED, once((0, 1), O_PIPED))), 1.5)
    body, seats, backs, cord = sofa_frame(
        c, b, depth, width, top, board, cushion, count, ranged("Cushion Fit", CUSHION_FIT, O_FIT), back, rail, back_cushion,
        ranged("Back Lean", tuple(math.degrees(angle) for angle in BACK_LEAN), O_LEAN) * math.radians(-1), arm, arm_top, depth * ranged("Arm Length", ARM_LENGTH, O_LENGTH), kind,
        ranged("Arm Flare", ARM_FLARE, O_FLARE), ranged("Arm Sweep", ARM_SWEEP, O_SWEEP), sized("Arm Crease", once(ARM_CREASE, O_CREASE) * (1 - boxy * .5), centre["Arm Crease"]), lean,
        sized("Seat Rounding", with_plush(SEAT_CUSHION_ROUND, O_SEAT_ROUND), centre["Seat Rounding"]), sized("Back Rounding", with_plush(BACK_CUSHION_ROUND, O_BACK_ROUND), centre["Back Rounding"]),
        sized("Body Rounding", (BODY_ROUND[0] + BODY_ROUND[1] * plush) * once(BODY_ROUND[2], O_BODY_ROUND), centre["Body Rounding"]),
        sized("Seat Crown", once(SEAT_CROWN, O_SEAT_CROWN) + plush * PLUSH_CROWN, centre["Seat Crown"]), sized("Back Crown", once(BACK_CROWN, O_BACK_CROWN) + plush * PLUSH_CROWN, centre["Back Crown"]),
        ranged("Piping Thickness", PIPING, O_PIPING) * piped,
    )
    whole = join(b, paint(b, body, materials["Sofa Body"]), paint(b, seats, materials["Sofa Seat"]), paint(b, backs, materials["Sofa Back"]), paint(b, cord, materials["Sofa Piping"]))
    whole = add(b, "GeometryNodeMergeByDistance", {"Geometry": whole, "Distance": WELD}).outputs["Geometry"]
    # Infinigen's sofa has its rear face on X = 0. The groups stand over the origin.
    whole = add(b, "GeometryNodeTransform", {"Geometry": whole, "Translation": b.xyz(depth * -.5, 0, 0)}).outputs["Geometry"]
    finished(c, b, s, cube_uv(c, b, whole))
    return tree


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
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The table, its middle over the origin and its lowest point on the floor. The material slots are Table Top and Table Base (whatever stands under the top). The UV map " + UV + " is in metres: flat on each side of the top, and along and round every leg, rail and frame.")
    b = c.Builder(tree)
    s = Settings(c, b)
    value, once, strays, sized, placed, chosen = s.value, s.once, s.strays, s.ranged, s.shifted, s.chosen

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
    frames = two_frames(c, b, length, depth, under, LEG_LEAST + FRAME * share * shorter, b.gt(chosen("Floor Rail", 1 + b.gt(RAIL, once((0, 1), S_RAIL))), 1.5), FRAME_SPAN, 1)
    stand = switch(b, b.gt(base, 2.5), switch(b, b.gt(base, 1.5), legs, column), frames)
    # Infinigen creases a base's sharp edges and leaves the top's alone: its loops are what keeps the slab's shape.
    stand = creased(c, b, stand)

    finished(c, b, s, join(b, paint(b, slab, materials["Table Top"]), paint(b, stand, materials["Table Base"])))
    return tree


class Settings:
    """A group's settings and what its seed makes of them. A setting is the middle of what Infinigen draws; at Variety
    1 the seed moves a piece off it by as much as Infinigen's pieces differ: in proportion for a size (`sized`), by a
    difference for a place or a shape (`placed`)."""

    def __init__(self, c, b):
        self.c, self.b, self.source = c, b, b.add("NodeGroupInput").outputs
        b.seed = self.source["Seed"]
        self.variety = self.value("Variety")

    def value(self, name):
        return self.c.F(self.b, self.source[name])

    def once(self, span, slot):
        """One number of the seed for the whole piece, as likely anywhere in `span`."""
        return self.b.seeded(span[0], span[1], slot, 0)

    def bell(self, curve, slot):
        """One number from a bell curve (mean, deviation, least, most), as Infinigen's clip_gaussian draws: the
        normal distribution's inverse at an even number's share of the way between the two cut-offs."""
        mean, deviation, least, most = curve
        reached = lambda x: .5 * (1 + math.erf((x - mean) / (deviation * math.sqrt(2))))
        return self.b.max(least, self.b.min(most, mean + deviation * normal_inverse(self.c, self.b, self.once((reached(least), reached(most)), slot))))

    def strays(self, drawn, centre):
        return 1 + self.variety * (drawn / centre - 1)

    def sized(self, name, drawn, centre):
        return self.value(name) * self.strays(drawn, centre)

    def placed(self, name, drawn, centre):
        return self.value(name) + self.variety * (drawn - centre)

    def ranged(self, name, span, slot):
        return self.sized(name, self.once(span, slot), middle(span))

    def shifted(self, name, span, slot):
        return self.placed(name, self.once(span, slot), middle(span))

    def chosen(self, name, drawn):
        """What a setting leaves to the seed at 0, and says itself from 1 on."""
        return self.value(name) + (1 - self.b.min(self.value(name), 1)) * drawn


def series(numbers, x):
    """numbers[0] x^n + ... + numbers[n]."""
    made = numbers[0]
    for number in numbers[1:]:
        made = made * x + number
    return made


@part("number", returns=("number",))
def normal_inverse(c, b, share):
    """Where the normal distribution reaches a share of its whole, in deviations from its mean: Peter Acklam's
    rational approximation, good to nine digits."""
    middle_of = share - .5
    square = middle_of * middle_of
    inner = series(NORMAL_MIDDLE[0], square) * middle_of / (series(NORMAL_MIDDLE[1], square) * square + 1)
    # Towards either end the same curve in the root of the logarithm, mirrored for the upper one.
    root = b.sqrt(b.math("LOGARITHM", b.max(1e-30, b.min(share, 1 - share)), math.e) * -2)
    outer = series(NORMAL_ENDS[0], root) / (series(NORMAL_ENDS[1], root) * root + 1) * (1 - b.gt(share, .5) * 2)
    return b.mix(b.gt(b.abs(middle_of), .5 - NORMAL_END), inner, outer)


def finished(c, b, s, geometry):
    """A piece's last steps: subdivided as often as Subdivision says, with the creases Infinigen sets, sized by
    Scale where the group has one, stood on the floor, shaded, and rid of its working attributes."""
    finer = add(b, "GeometryNodeSubdivisionSurface", {
        "Mesh": geometry, "Level": s.source["Subdivision"], "Edge Crease": b.attribute("furniture_crease"), "UV Smooth": "Keep Boundaries", "Boundary Smooth": "All",
    }).outputs["Mesh"]
    if "Scale" in s.source:
        finer = add(b, "GeometryNodeTransform", {"Geometry": finer, "Scale": b.xyz(*[s.value("Scale")] * 3)}).outputs["Geometry"]
    lowest = add(b, "GeometryNodeAttributeStatistic", {"Geometry": finer, "Attribute": b.split(b.position())[2]}, data_type="FLOAT", domain="POINT")
    stood = add(b, "GeometryNodeSetPosition", {"Geometry": finer, "Offset": b.xyz(0, 0, -c.F(b, lowest.outputs["Min"]))}).outputs["Geometry"]
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], clean(b, shaded(c, b, stood), "furniture_*"))




@part("geometry", "number")
def rounded(c, b, geometry, width):
    """Infinigen's bevel: every edge that turns by more than ROUNDED degrees is rounded over `width` in ROUND_STEPS
    steps, as Blender's Bevel modifier does it by default.

    Blender's Bevel node rounds like the modifier with Loop Slide off. Loop Slide, which the modifier has on, puts the
    new point on either side of a rounded line of edges on the plain edge that leaves the line there, and not square
    to the line. That is done here: where a point has two rounded edges, the place on each of its plain edges is
    worked out beforehand, and the points the node makes of it are moved to those places, the one between them along."""
    turn = c.F(b, b.add("GeometryNodeInputMeshEdgeAngle").outputs["Unsigned Angle"])
    chosen = b.gt(turn, math.radians(ROUNDED))
    at, ends = b.position(), b.add("GeometryNodeInputMeshEdgeVertices").outputs
    both = c.V(b, ends["Position 1"]) + c.V(b, ends["Position 2"])
    count = c.F(b, add(b, "GeometryNodeEdgesOfVertex", {"Vertex Index": b.index()}).outputs["Total"])
    edges = []
    for place in range(MOST_EDGES):
        edge = add(b, "GeometryNodeEdgesOfVertex", {"Vertex Index": b.index(), "Sort Index": place}).outputs["Edge Index"]
        of_edge = lambda value, vector: add(b, "GeometryNodeFieldAtIndex", {"Value": value, "Index": edge}, data_type="FLOAT_VECTOR" if vector else "FLOAT", domain="EDGE").outputs["Value"]
        there = b.gt(count, place + .5)
        edges.append((there, c.F(b, of_edge(chosen, False)) * there, b.vmath("NORMALIZE", c.V(b, of_edge(both, True)) - at * 2)))
    two = b.math("COMPARE", sum((round_ for _, round_, _ in edges[1:]), edges[0][1]), 2, .5)
    slides, before = [b.xyz(0, 0, 0), b.xyz(0, 0, 0)], 0
    for there, round_, way in edges:
        plain = there * (1 - round_)
        # On a plain edge the point stands where the lines `width` beside the two rounded edges cross it, halfway between the two crossings.
        reach = sum((other_round / b.max(1e-6, b.vmath("LENGTH", b.vmath("CROSS_PRODUCT", way, other))) for _, other_round, other in edges if other is not way), 0)
        slide = way * (reach * (width * .5) * plain * two)
        for nth in range(2):
            slides[nth] = slides[nth] + slide * (b.math("COMPARE", before, nth, .5) if nth or before != 0 else 1)
        before = before + plain
    geometry = b.store(b.store(geometry, "furniture_at", at, "FLOAT_VECTOR"), "furniture_origin", b.index(), "INT")
    for name, slide in zip("ab", slides):
        geometry = b.store(geometry, f"furniture_slide_{name}", slide, "FLOAT_VECTOR")
    # An edge is rounded by as much at both its ends and on both its sides.
    widths = {f"{end} {side} Offset": width for end in ("Start", "End") for side in ("Left", "Right")}
    made = add(b, "GeometryNodeMeshBevel", {"Mesh": geometry, "Selection": chosen, **widths, "Segments": ROUND_STEPS, "Shape": .5}).outputs["Mesh"]

    # Every point the node made of a point knows that point, and its places on the plain edges.
    start, moved, origin = b.attribute("furniture_at", vector=True), b.position() - b.attribute("furniture_at", vector=True), b.attribute("furniture_origin")
    places, along, has, on = [], [], [], []
    for name in "ab":
        slide = b.attribute(f"furniture_slide_{name}", vector=True)
        long = b.vmath("LENGTH", slide)
        places.append(start + slide)
        has.append(b.gt(long, 1e-9))
        along.append(b.vmath("DOT_PRODUCT", moved, slide) / b.max(long, 1e-9))
    # The point on a plain edge's side is the one that went furthest that way; the one between went a little both ways.
    on.append(has[0] * b.gt(along[0], width * ON_EDGE))
    on.append(has[1] * b.gt(along[1], width * ON_EDGE) * (1 - on[0]))
    between = (1 - on[0]) * (1 - on[1]) * b.gt(b.max(along[0] * has[0], along[1] * has[1]), width * BETWEEN)
    shift = b.xyz(0, 0, 0)
    for nth in range(2):
        was = add(b, "GeometryNodeAccumulateField", {"Value": b.position() * on[nth], "Group ID": origin}, data_type="FLOAT_VECTOR", domain="POINT").outputs["Total"]
        shift = shift + (places[nth] - c.V(b, was)) * (has[nth] * (1 - ARC_MIDDLE))
    target = b.position() + (places[0] - b.position()) * on[0] + (places[1] - b.position()) * on[1] + shift * between
    return b.set_position(made, target)


def creased(c, b, geometry):
    """As Infinigen's crease_sharp: every edge that turns by more than SHARP degrees keeps its line when subdivided."""
    turn = c.F(b, b.add("GeometryNodeInputMeshEdgeAngle").outputs["Unsigned Angle"])
    return b.store(geometry, "furniture_crease", b.gt(turn, math.radians(SHARP)), domain="EDGE")


def top(c, b, length, depth, thickness, corner_x, corner_y, edge, under):
    """Infinigen's table_top: a box of three faces each way, whose inner loops stand `corner_x`, `corner_y` and `edge`
    in from its sides, on top of a base `under` high. With a loop at 0 the faces of that direction stay equal."""
    slab = box(c, b, (length, depth, thickness), (corner_x, corner_y, edge))
    return add(b, "GeometryNodeTransform", {"Geometry": slab, "Translation": b.xyz(0, 0, thickness * .5 + under)}).outputs["Geometry"]


@part("numbers", "numbers", "fixed")
def box(c, b, size, loops, points=(4, 4, 4)):
    """Infinigen's box_with_support_loops: a box round the origin with `points` points along each axis. The first and
    the last are its sides, the next ones stand a loop in from them, and any others are spread evenly between those.
    With a loop at 0 the points of that axis stay evenly spread from side to side."""
    made = add(b, "GeometryNodeMeshCube", {"Size": b.xyz(*size), **{f"Vertices {axis}": count for axis, count in zip("XYZ", points)}}).outputs["Mesh"]

    def looped(at, extent, loop, count):
        row = b.floor((at / extent + .5) * (count - 1) + .5)  # 0 to count - 1 across the box
        lowest, highest, share = loop - extent * .5, extent * .5 - loop, (row - 1) * (1 / (count - 3))
        inner = b.max(lowest, b.min(highest, lowest * (1 - share) + highest * share))
        # The sides themselves are exactly half the size out: sums that come to it are one bit off in a table of twenty.
        outer = either(c, b, b.gt(.5, row), either(c, b, b.gt(row, count - 1.5), inner, extent * .5), extent * -.5)
        return either(c, b, b.gt(loop, 0), at, outer)

    made = b.set_position(made, b.xyz(*(looped(at, extent, loop, count) for at, extent, loop, count in zip(b.split(b.position()), size, loops, points))))
    # A side's UVs are its own two directions in metres, as seen along the axis it faces.
    (nx, ny, nz), (x, y, z) = b.split(facing(c, b)), b.split(b.position())
    return b.store(made, UV, b.xyz(nx * y + ny * x + nz * x, nx * z + ny * z + nz * y, 0), "FLOAT2", "CORNER")


@part(*["number"] * 8)
def four_legs(c, b, length, depth, height, thick, inset, splay, step, drop):
    """Infinigen's base_four_leg: a leg under each corner, and the stretchers `step` says: 0 none, 1 from each leg to
    the next, 2 across."""
    span_x, span_y = b.max(.001, length - thick - 2 * inset), b.max(.001, depth - thick - 2 * inset)
    corners = add(b, "GeometryNodeCurveToPoints", {"Curve": polygon(c, b, ROOT_TWO * span_x, span_y / span_x, 0)}, mode="EVALUATED").outputs["Points"]
    leg = post(c, b, add(b, "GeometryNodeCurveQuadraticBezier", dict(zip(("Start", "Middle", "End"), LEG_TAPER), Resolution=RINGS)).outputs["Curve"], thick, LEG_FILLET, RINGS)
    straight = add(b, "GeometryNodeCurvePrimitiveLine", {"Start": (1, 0, 1), "End": (1, 0, -1)}).outputs["Curve"]
    return standing(c, b, corners, leg, height, splay, post(c, b, straight, thick * STRETCHER_WIDTH, STRETCHER_FILLET, STRETCHER_RINGS), step, drop)


@part(*["number"] * 7)
def two_frames(c, b, length, depth, height, thick, rail, span, splay):
    """Infinigen's base_box_leg: a frame across the piece near each end, each a bar bent down at both sides, and
    closed along the floor where `rail` says so. The frames take `span` of the length and of the depth at their tops;
    their feet stand `splay` times as far from the middle."""
    reach = ROOT_TWO * length * span * QUARTER_ROOT
    ends = add(b, "GeometryNodeCurveToPoints", {"Curve": add(b, "GeometryNodeCurvePrimitiveLine", {"Start": b.xyz(reach, 0, 0), "End": b.xyz(-reach, 0, 0)}).outputs["Curve"]}, mode="EVALUATED").outputs["Points"]
    return standing(c, b, ends, frame(c, b, depth * span, thick, rail), height, splay)


@part(*["number"] * 6)
def grid_legs(c, b, depth, width, height, margin, spacing, thick):
    """Infinigen's _grid_legs with the placing of _grid_base_rand: upright square legs `thick` across and `height`
    high on the points of a grid, of which only those on its rim are kept. The grid stays `margin` of the depth and of
    the width inside a base `depth` by `width` round the origin, and has as many points each way as fit `spacing`
    apart."""
    def row(extent):
        """How many legs fit along one side, and how far apart the first and the last stand."""
        inside = extent - 2 * (extent * margin)
        return b.max(GRID_LEGS[0], b.min(GRID_LEGS[1], b.floor(inside / spacing) + 1)), inside - thick

    (count_x, span_x), (count_y, span_y) = row(depth), row(width)
    grid = add(b, "GeometryNodeMeshGrid", {"Size X": span_x, "Size Y": span_y, "Vertices X": count_x, "Vertices Y": count_y}).outputs["Mesh"]
    x, y, _ = b.split(b.position())
    within = b.math("LESS_THAN", b.abs(x), span_x * .5 - GRID_RIM) * b.math("LESS_THAN", b.abs(y), span_y * .5 - GRID_RIM)
    rim = add(b, "GeometryNodeDeleteGeometry", {"Geometry": grid, "Selection": within}, domain="POINT").outputs["Geometry"]
    # Infinigen places the grid in a base whose corner is the origin, and a leg by its corner; then it moves the base.
    places = add(b, "GeometryNodeTransform", {"Geometry": rim, "Translation": b.xyz(depth * .5 - thick * .5, width * .5 - thick * .5, 0)}).outputs["Geometry"]
    leg = add(b, "GeometryNodeMeshCube", {"Size": b.xyz(thick, thick, height)}).outputs["Mesh"]
    leg = board_uv(c, b, add(b, "GeometryNodeTransform", {"Geometry": leg, "Translation": b.xyz(thick * .5, thick * .5, height * .5)}).outputs["Geometry"])
    legs = add(b, "GeometryNodeInstanceOnPoints", {"Points": places, "Instance": leg}).outputs["Instances"]
    legs = add(b, "GeometryNodeRealizeInstances", {"Geometry": legs}).outputs["Geometry"]
    return add(b, "GeometryNodeTransform", {"Geometry": legs, "Translation": b.xyz(depth * -.5, width * -.5, 0)}).outputs["Geometry"]


@part("geometry", "geometry", "number")
def under_seat(c, b, stand, pan, sink):
    """What a seat stands on, ended below the seat's upper face wherever the face dips: the owner's decision of
    2026-12-24 (asset-tooling#1384), where Infinigen does otherwise. Infinigen ends every base `sink` below the
    seat's corners, so where a thin seat dips far, the legs of a grid, the bar of a frame or the top of a thick
    leg come up through it. Here each connected piece of `stand`, a leg or a frame standing on Z = 0, is made as
    much shorter as it takes to end `sink` below the lowest of the face over its top. That is the rule Infinigen has
    for the middle of a chair's wheeled base (`center_bottom = seat_bottom - 0.375 * front_dip`), read off the seat
    as built (`pan`) where each piece stands, and not from one number for the whole base. A piece is shortened whole,
    as `standing` stretches a leg to its height: each of its points comes down in proportion to its height over the
    piece's lowest, so its foot stays where it is. A stretcher ends far below the seat and stays as it is. What is
    measured is a piece's highest point, so a leg that leans, whose top is tilted, ends a little lower than an
    upright one even under a seat that does not dip.

    The face is looked down on at nine places over a piece's top, which is the part of it within the seat's
    thickness of its highest point: at the top's middle, its corners and the middles of its sides, seen from above.
    A seat is a valley across its width that falls to its front. So its lowest over a leg is at a front corner of
    the leg, and over a frame, or a leg in the middle of a row, in the middle of the front side."""
    piece = b.add("GeometryNodeInputMeshIsland").outputs["Island Index"]
    x, y, z = b.split(b.position())

    def ends(value):
        """The least and the most of a value within each piece."""
        made = add(b, "GeometryNodeFieldMinAndMax", {"Value": value, "Group ID": piece}, data_type="FLOAT", domain="POINT").outputs
        return c.F(b, made["Min"]), c.F(b, made["Max"])

    low, top = ends(z)
    high = b.gt(z, top - sink * 2)
    (low_x, _), (_, high_x) = ends(either(c, b, high, FAR, x)), ends(either(c, b, high, -FAR, x))
    (low_y, _), (_, high_y) = ends(either(c, b, high, FAR, y)), ends(either(c, b, high, -FAR, y))
    lowest = None
    for at_x in (low_x, (low_x + high_x) * .5, high_x):
        for at_y in (low_y, (low_y + high_y) * .5, high_y):
            ray = add(b, "GeometryNodeRaycast", {"Target Geometry": pan, "Source Position": b.xyz(at_x, at_y, FAR), "Ray Direction": (0, 0, -1), "Ray Length": FAR * 2}).outputs
            # A place with no seat over it says nothing.
            face = either(c, b, ray["Is Hit"], FAR, b.split(c.V(b, ray["Hit Position"]))[2])
            lowest = face if lowest is None else b.min(lowest, face)
    # A piece that is too high by less than SLACK stays as it is, bit for bit: so does every upright leg under a seat
    # that does not dip.
    over = top - (lowest - sink)
    return b.set_position(stand, b.xyz(x, y, z - (z - low) * either(c, b, b.gt(over, SLACK), 0, over / b.max(top - low, 1e-6))))


def upright_uv(c, b, geometry, tall):
    """Boxes that stand on Z = 0, mapped by `board_uv` and made shorter since: the UVs of their sides run up them in
    metres again. `tall` says whether a box was higher than wide when it was mapped, so that V was its height."""
    (_, _, nz), (_, _, z) = b.split(facing(c, b)), b.split(b.position())
    u, v, _ = b.split(b.attribute(UV, vector=True))
    made = add(b, "GeometryNodeStoreNamedAttribute", {
        "Geometry": geometry, "Selection": b.math("LESS_THAN", nz, .5), "Name": UV, "Value": b.xyz(either(c, b, tall, z, u), either(c, b, tall, v, z), 0),
    }, data_type="FLOAT2", domain="CORNER")
    return made.outputs["Geometry"]


def board_uv(c, b, geometry):
    """Infinigen's metric_box_uv: each side of a box mapped flat in metres, V along the longer of the box's two sizes
    on that side, so that a board's grain runs along it."""
    ends = add(b, "GeometryNodeBoundBox", {"Geometry": geometry}).outputs
    size_x, size_y, size_z = b.split(c.V(b, ends["Max"]) - c.V(b, ends["Min"]))
    (_, ny, nz), (x, y, z) = b.split(facing(c, b)), b.split(b.position())

    def pair(longer, first, second):
        """(first, second) as U and V, or the other way round where `longer` holds."""
        return either(c, b, longer, first, second), either(c, b, longer, second, first)

    faces_x, faces_y, faces_z = pair(b.gt(size_z, size_y), z, y), pair(b.gt(size_z, size_x), z, x), pair(b.gt(size_y, size_x), y, x)
    u, v = (either(c, b, b.gt(nz, .5), either(c, b, b.gt(ny, .5), on_x, on_y), on_z) for on_x, on_y, on_z in zip(faces_x, faces_y, faces_z))
    return b.store(geometry, UV, b.xyz(u, v, 0), "FLOAT2", "CORNER")


@part(*["number"] * 25, returns=("geometry",) * 4)
def sofa_frame(
    c, b, depth, width, top, board, cushion_thick, count, fit, back, rail, back_cushion, angle, arm, arm_top, arm_length, kind, flare, sweep_, crease, lean,
    seat_round, back_round, body_round, seat_crown, back_crown, piping,
):
    """Infinigen's _sofa_geometry, its rear face on X = 0 and the middle of its width on Y = 0: the board under the
    seat, the board behind it and the two arms; `count` seat cushions in a row between the arms; as many back
    cushions leaning by `angle`; and the cord along the cushions' seams where `piping` is its radius. `top` is the
    height the back cushions reach, `board` the height of the board under the seat."""
    slope, seat_top = b.math("TANGENT", lean), board + cushion_thick
    # A square arm's top is half its thickness lower. The arms lean out about their tops, so their feet are further in.
    arm_high = arm_top - arm * (b.math("LESS_THAN", kind, 1.5) * .5)
    inset = arm + slope * (arm_high - seat_top)
    seat_depth, inner = depth - back, width - inset - inset
    each = inner / count

    def row(pieces, at_x, at_z):
        """`count` of each piece side by side across the seat, as Infinigen's instances_on_line sets them."""
        half = (inner * .5 - inner * -.5) * (.5 / count)
        places = add(b, "GeometryNodeMeshLine", {"Count": count, "Start Location": b.xyz(at_x, inner * -.5 + half, at_z), "Offset": b.xyz(at_x, inner * .5 - half, at_z)}, mode="END_POINTS", count_mode="TOTAL").outputs["Mesh"]
        set_ = [add(b, "GeometryNodeInstanceOnPoints", {"Points": places, "Instance": piece}).outputs["Instances"] for piece in pieces]
        return [add(b, "GeometryNodeRealizeInstances", {"Geometry": placed}).outputs["Geometry"] for placed in set_]

    def moved(pieces, **feeds):
        return [add(b, "GeometryNodeTransform", {"Geometry": piece, **feeds}).outputs["Geometry"] for piece in pieces]

    # A back cushion is built lying down, its height along X, and stood up leaning; BACK_FOOT of it is below the seat.
    backs = cushion(c, b, (top - cushion_thick - board, each, back_cushion), back_round, back_crown, piping, (BACK_FOOT, .5, 1))
    backs = moved(backs, Translation=b.xyz(back + BACK_FORWARD - back_cushion, 0, 0), Rotation=b.xyz(0, angle + -HALF_PI, 0), Scale=b.xyz(fit, fit, 1))
    backs, back_cord = row(backs, back_cushion, board + cushion_thick)
    seats = cushion(c, b, (seat_depth, each * SEAT_WIDER, cushion_thick), seat_round, seat_crown, piping, (0, .5, 0))
    seats, seat_cord = row(moved(seats, Translation=b.xyz(back, 0, 0), Scale=b.xyz(fit, fit, 1)), 0, board)

    def plank(size, at_x):
        """A board on the floor from `at_x` forward, its loops as far in as Body Rounding says."""
        made = box(c, b, size, tuple(b.min(body_round, extent * LOOP_MOST) for extent in size))
        return add(b, "GeometryNodeTransform", {"Geometry": made, "Translation": b.xyz(size[0] * .5 + at_x, 0, size[2] * .5)}).outputs["Geometry"]

    under = plank((seat_depth + BOARD_TUCK, inner, board), back - BOARD_TUCK)
    behind = plank((back, width - arm - arm + BOARD_TUCK + BOARD_TUCK, rail), 0)
    right = sofa_arm(c, b, width * .5, arm_length, arm, arm_top, kind, flare, sweep_, crease, body_round)
    _, _, z = b.split(b.position())
    right = add(b, "GeometryNodeSetPosition", {"Geometry": right, "Offset": b.xyz(0, b.min(z - arm_high, 0) * slope, 0)}).outputs["Geometry"]
    left = add(b, "GeometryNodeFlipFaces", {"Mesh": add(b, "GeometryNodeTransform", {"Geometry": right, "Scale": (1, -1, 1)}).outputs["Geometry"]}).outputs["Mesh"]
    return join(b, under, behind, right, left), seats, backs, join(b, seat_cord, back_cord)


@part("numbers", "number", "number", "number", "numbers", returns=("geometry", "geometry"))
def cushion(c, b, size, radius, crown, piping, anchor):
    """Infinigen's cushion_box_geometry: a box of CUSHION_POINTS points with loops `radius` in from its sides, whose
    upper and lower faces bulge by `crown` in the middle. The rims of those two faces are its seams: with `piping`
    they stay sharp when subdivided and carry a cord of that radius, which is returned beside the cushion. The point
    `anchor` of the box (0 to 1 along each side) is at the origin."""
    crown = b.min(crown, size[2] * MOST_CROWN)  # a limit of our own, so that a setting cannot turn a cushion inside out
    boxing = size[2] - crown * 2.0
    body_size = (size[0], size[1], boxing)
    body = box(c, b, body_size, tuple(b.min(radius, extent * LOOP_MOST) for extent in body_size), CUSHION_POINTS)
    ends = b.add("GeometryNodeInputMeshEdgeVertices").outputs
    first, second = (b.split(b.vmath("ABSOLUTE", c.V(b, ends[f"Position {end}"]))) for end in (1, 2))
    on = [b.gt(first[axis], extent * .5 - ON_SIDE) * b.gt(second[axis], extent * .5 - ON_SIDE) for axis, extent in enumerate(body_size)]
    seam, piped = on[2] * b.max(on[0], on[1]), b.gt(piping, ON_SIDE)
    body = b.store(body, "furniture_crease", seam * piped, "FLOAT", "EDGE")
    x, y, z = b.split(b.position())
    lift = b.cos(x / size[0] * math.pi) * b.cos(y / size[1] * math.pi) * crown * b.gt(b.abs(z), boxing * .5 - ON_SIDE)
    body = add(b, "GeometryNodeSetPosition", {"Geometry": body, "Offset": b.xyz(0, 0, b.math("SIGN", z) * lift)}).outputs["Geometry"]
    # The cord is swept along the seams. It is no part of the cushion's surface, so it has no crease to pass on.
    rims = clean(b, add(b, "GeometryNodeMeshToCurve", {"Mesh": body, "Selection": seam}).outputs["Curve"], "furniture_crease")
    ring = add(b, "GeometryNodeCurvePrimitiveCircle", {"Resolution": PIPING_SIDES, "Radius": piping * PIPING_WIDER}, mode="RADIUS").outputs["Curve"]
    cord = add(b, "GeometryNodeSwitch", {"Switch": piped, "True": add(b, "GeometryNodeCurveToMesh", {"Curve": rims, "Profile Curve": ring}).outputs["Mesh"]}, input_type="GEOMETRY").outputs["Output"]
    move = b.xyz(*(extent * .5 - extent * share for extent, share in zip(size, anchor)))
    return tuple(add(b, "GeometryNodeTransform", {"Geometry": made, "Translation": move}).outputs["Geometry"] for made in (body, cord))


@part(*["number"] * 9)
def sofa_arm(c, b, half, length, thick, high, kind, flare, sweep_, crease, body_round):
    """Infinigen's _sofa_arm, the arm at +Y with its outer face `half` from the middle: a block with loops (kind 1), the
    same block with a roll along its top (2), or a block of ARM_POINTS points that Infinigen's two curves bend (3):
    one widens it inward, most at its foot, the other lets its top fall towards the front. Each is a Float Curve
    whose factor says how much of the curve is taken and how much of the number it was asked for, and whose result
    Blender keeps between 0 and 1. Blocks 1 and 2 end half the arm's thickness under `high`, where the roll's middle
    is."""
    low, long = high - thick * .5, length * ROLL_LONGER

    def block(size, made):
        """A box standing on the floor from X = 0 forward, its outer face at `half`."""
        return add(b, "GeometryNodeTransform", {"Geometry": made, "Translation": b.xyz(size[0] * .5, half - size[1] * .5, size[2] * .5)}).outputs["Geometry"]

    plain = (length, thick, low)
    square = block(plain, box(c, b, plain, tuple(b.min(body_round, extent * LOOP_MOST) for extent in plain)))
    roll = add(b, "GeometryNodeMeshCylinder", {"Vertices": ROLL_SIDES, "Side Segments": ROLL_PARTS, "Radius": thick * .5, "Depth": long}, fill_type="TRIANGLE_FAN").outputs["Mesh"]
    roll = add(b, "GeometryNodeTransform", {"Geometry": roll, "Translation": b.xyz(long / 2, half - thick * .5, low), "Rotation": (0, HALF_PI, 0)}).outputs["Geometry"]

    whole = (length, thick, high)
    slab = add(b, "GeometryNodeMeshCube", {"Size": b.xyz(*whole), **{f"Vertices {axis}": points for axis, points in zip("XYZ", ARM_POINTS)}}).outputs["Mesh"]
    slab = b.store(block(whole, slab), "furniture_crease", crease, "FLOAT", "EDGE")
    x, y, z = b.split(b.position())
    across = curved(c, b, flare, ranged_to(c, b, z, (FLARE_MAP[0][0], high), FLARE_MAP[1]), FLARE_CURVE)
    along = curved(c, b, sweep_, ranged_to(c, b, x, *SWEEP_MAP), SWEEP_CURVE)
    angular = add(b, "GeometryNodeSetPosition", {"Geometry": slab, "Offset": b.xyz(0, across * (y - half), along * z)}).outputs["Geometry"]
    return switch(b, b.gt(kind, 2.5), switch(b, b.gt(kind, 1.5), square, join(b, roll, square)), angular)


def ranged_to(c, b, value, source, target):
    """Blender's Map Range, kept inside the target."""
    made = add(b, "ShaderNodeMapRange", {"Value": value, "From Min": source[0], "From Max": source[1], "To Min": target[0], "To Max": target[1]}, clamp=True)
    return c.F(b, made.outputs["Result"])


def curved(c, b, factor, value, points):
    """Blender's Float Curve through `points`, set up as Infinigen sets it up: automatic handles, and a straight line on
    from either end."""
    made = add(b, "ShaderNodeFloatCurve", {"Factor": factor, "Value": value})
    made.mapping.use_clip, made.mapping.extend = True, "EXTRAPOLATED"
    curve = made.mapping.curves[0]
    while len(curve.points) < len(points):
        curve.points.new(0, 0)
    for place, point in zip(curve.points, points):
        place.location, place.handle_type = point, "AUTO"
    made.mapping.update()
    return c.F(b, made.outputs["Value"])


def cube_uv(c, b, geometry):
    """Blender's Cube Projection, with which Infinigen maps a sofa: every face flat along the axis it faces most, in
    metres, the middle of the piece's bounds at (0.5, 0.5). Where a face looks as far along two axes, Z comes before
    Y and Y before X."""
    ends = add(b, "GeometryNodeBoundBox", {"Geometry": geometry}).outputs
    (nx, ny, nz), (x, y, z) = b.split(facing(c, b)), b.split(b.position() - (c.V(b, ends["Min"]) + c.V(b, ends["Max"])) * .5)
    up = (1 - b.gt(nx, nz)) * (1 - b.gt(ny, nz))
    sideways = (1 - b.gt(nx, ny)) * (1 - b.gt(nz, ny))
    u = either(c, b, up, either(c, b, sideways, y, x), x)
    v = either(c, b, up, z, y)
    return b.store(geometry, UV, b.xyz(u + .5, v + .5, 0), "FLOAT2", "CORNER")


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


@part(*["number"] * 6)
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


@part(*["number"] * 6, returns=("geometry", "geometry"))
def seat_pan(c, b, depth, half, thickness, front_bow, back_bow, front_dip):
    """Infinigen's chair_seat_dining: a pan between a rear and a front edge across the width, each a curve that bows
    out by its bow, the front one dipping in the middle, and `thickness` down from there. Returns the pan and its
    rear edge, which the back follows."""
    def edge(x, bow, dip):
        return add(b, "GeometryNodeCurvePrimitiveBezierSegment", {
            "Resolution": EDGE_PARTS, "Start": b.xyz(x, half * -1, 0), "Start Handle": b.xyz(x + bow, half * -HANDLE, dip * -1),
            "End Handle": b.xyz(x + bow, half * HANDLE, dip * -1), "End": b.xyz(x, half, 0),
        }, mode="POSITION").outputs["Curve"]

    rear = edge(depth * -.5, back_bow * -1, 0)
    return slab(c, b, between(c, b, rear, edge(depth * .5, front_bow, front_dip), SEAT_POINTS, SEAT_ROWS), b.xyz(0, 0, thickness * -1)), rear


@part(*["number"] * 7, "numbers", returns=("geometry", "geometry"))
def slat_back(c, b, width, height, slat_width, slat_depth, count, sides, rail_height, rail_loops):
    """Infinigen's _chair_back_geometry: `count` upright slats of `sides` sides in a row across the width, under a
    rail that is a box with loops. It stands on the floor round the origin, facing along X. Returns the slats and the
    rail, which have a material each."""
    line = add(b, "GeometryNodeCurvePrimitiveLine", {"End": b.xyz(0, 0, height - rail_height * .5)}).outputs["Curve"]
    line = add(b, "GeometryNodeResampleCurve", {"Curve": line, "Count": SLAT_RINGS}).outputs["Curve"]
    # Turned by half a side, four sides make a square and not a diamond; and sized by its flats, not its corners.
    part = FULL_PI / sides
    section = add(b, "GeometryNodeCurvePrimitiveCircle", {"Resolution": sides, "Radius": .5}, mode="RADIUS").outputs["Curve"]
    section = add(b, "GeometryNodeTransform", {"Geometry": section, "Rotation": b.xyz(0, 0, part)}).outputs["Geometry"]
    section = add(b, "GeometryNodeTransform", {"Geometry": section, "Scale": b.xyz(slat_depth / b.cos(part), slat_width / b.cos(part), 1)}).outputs["Geometry"]
    reach = (width - slat_width) * .5 - rail_loops[1]
    row = add(b, "GeometryNodeCurvePrimitiveLine", {"Start": b.xyz(0, reach * -1, 0), "End": b.xyz(0, reach, 0)}).outputs["Curve"]
    places = add(b, "GeometryNodeCurveToMesh", {"Curve": add(b, "GeometryNodeResampleCurve", {"Curve": row, "Count": count}).outputs["Curve"]}).outputs["Mesh"]
    slats = add(b, "GeometryNodeInstanceOnPoints", {"Points": places, "Instance": sweep(c, b, line, section, True)}).outputs["Instances"]
    slats = add(b, "GeometryNodeRealizeInstances", {"Geometry": slats}).outputs["Geometry"]
    # The rail stands a little proud of the slats, whose tops end inside it.
    rail = box(c, b, (slat_depth + RAIL_PROUD, width, rail_height), rail_loops, (4, 4 + RAIL_LOOPS, 4))
    return slats, add(b, "GeometryNodeTransform", {"Geometry": rail, "Translation": b.xyz(0, 0, height - rail_height * .5)}).outputs["Geometry"]


@part(*["number"] * 4)
def panel_back(c, b, width, height, depth, rise):
    """Infinigen's chair_back_solid: one panel across the width, its top bowed up by `rise`. It stands on the floor
    round the origin, facing along X."""
    half = width * .5
    foot = add(b, "GeometryNodeCurvePrimitiveLine", {"Start": b.xyz(0, half * -1, 0), "End": b.xyz(0, half, 0)}).outputs["Curve"]
    head = add(b, "GeometryNodeCurvePrimitiveBezierSegment", {
        "Resolution": EDGE_PARTS, "Start": b.xyz(0, half * -1, height), "Start Handle": b.xyz(0, half * -HANDLE, height + rise),
        "End Handle": b.xyz(0, half * HANDLE, height + rise), "End": b.xyz(0, half, height),
    }, mode="POSITION").outputs["Curve"]
    made = slab(c, b, between(c, b, foot, head, SEAT_POINTS, PANEL_ROWS), b.xyz(depth, 0, 0))
    return add(b, "GeometryNodeTransform", {"Geometry": made, "Translation": b.xyz(depth * -.5, 0, 0)}).outputs["Geometry"]


@part("geometry", "geometry", *["number"] * 5)
def seated(c, b, back, rear, half, foot, height, lean, curve):
    """Infinigen's _dining_seat_with_back: a back stood with its rear face on the seat's rear edge at the height
    `foot`, bent to follow that edge, and leaned back by `lean` of its `height`, along a curve that `curve` bows."""
    behind = b.split(c.V(b, add(b, "GeometryNodeBoundBox", {"Geometry": back}).outputs["Min"]))[0]
    back = add(b, "GeometryNodeTransform", {"Geometry": back, "Translation": b.xyz(behind * -1, 0, foot)}).outputs["Geometry"]

    def pushed(geometry, line, share):
        """Every point moved along X by where `line` is at its share of the way."""
        at = add(b, "GeometryNodeSampleCurve", {"Curves": line, "Factor": b.clamp01(share)}, mode="FACTOR").outputs["Position"]
        return add(b, "GeometryNodeSetPosition", {"Geometry": geometry, "Offset": b.xyz(b.split(c.V(b, at))[0], 0, 0)}).outputs["Geometry"]

    x, y, z = b.split(b.position())
    back = pushed(back, rear, (y + half) / (half * 2))
    over = lean * height * -1
    spine = add(b, "GeometryNodeCurvePrimitiveBezierSegment", {
        "Resolution": SPINE_PARTS, "Start": (0, 0, 0), "Start Handle": b.xyz(over * .33 + curve, 0, height * .33),
        "End Handle": b.xyz(over * .67 + curve, 0, height * .67), "End": b.xyz(over, 0, height),
    }, mode="POSITION").outputs["Curve"]
    return pushed(back, spine, (z - foot) / height)


def between(c, b, left, right, points, rows):
    """Infinigen's fill_between_curves: a sheet of `rows` by `points` points from one curve to another, with UVs in
    metres along the first and across."""
    grid = add(b, "GeometryNodeMeshGrid", {"Vertices X": rows, "Vertices Y": points}).outputs["Mesh"]
    left, right = (add(b, "GeometryNodeResampleCurve", {"Curve": curve, "Count": points}).outputs["Curve"] for curve in (left, right))
    row = b.floor(b.index() / points)
    along, share = b.index() - row * points, row / (rows - 1)

    def sampled(geometry, value, vector=True):
        made = add(b, "GeometryNodeSampleIndex", {"Geometry": geometry, "Value": value, "Index": along}, data_type="FLOAT_VECTOR" if vector else "FLOAT", domain="POINT")
        return (c.V if vector else c.F)(b, made.outputs["Value"])

    start, end = sampled(left, b.position()), sampled(right, b.position())
    reached = sampled(left, c.F(b, b.add("GeometryNodeSplineParameter").outputs["Length"]), False)
    grid = b.store(grid, "furniture_sheet", b.xyz(reached, share * b.vmath("LENGTH", end - start), 0), "FLOAT_VECTOR")
    grid = b.set_position(grid, start + (end - start) * share)
    return b.store(grid, UV, b.attribute("furniture_sheet", vector=True), "FLOAT2", "CORNER")


def slab(c, b, sheet, offset):
    """A sheet made solid by `offset`, as Infinigen does with extrude_mesh_seamless_uvs_along: the sides carry the
    sheet's UVs on, square to its rim and as far as they are deep."""
    sheet = b.store(b.store(sheet, "furniture_from", b.position(), "FLOAT_VECTOR", "CORNER"), "furniture_map", b.attribute(UV, vector=True), "FLOAT_VECTOR", "CORNER")
    pulled = add(b, "GeometryNodeExtrudeMesh", {"Mesh": sheet, "Offset": offset, "Individual": False}, mode="FACES").outputs
    start, mapped = b.attribute("furniture_from", vector=True), b.attribute("furniture_map", vector=True)
    deep = b.vmath("LENGTH", b.position() - start)
    following = add(b, "GeometryNodeOffsetCornerInFace", {"Corner Index": b.index(), "Offset": 1}).outputs["Corner Index"]

    def next_(value):
        """A value at the next corner of the same face."""
        vector = isinstance(value, c.V)
        made = add(b, "GeometryNodeFieldAtIndex", {"Value": value, "Index": following}, data_type="FLOAT_VECTOR" if vector else "FLOAT", domain="CORNER")
        return (c.V if vector else c.F)(b, made.outputs["Value"])

    # A side face has one edge on the sheet's rim, between two corners that have not moved: the UVs run on square to it.
    on_rim = b.math("LESS_THAN", deep, 1e-4) * b.math("LESS_THAN", next_(deep), 1e-4)
    face = add(b, "GeometryNodeFaceOfCorner", {"Corner Index": b.index()}).outputs["Face Index"]

    def of_face(value):
        made = add(b, "GeometryNodeAccumulateField", {"Value": value * on_rim, "Group ID": face}, data_type="FLOAT_VECTOR", domain="CORNER")
        return c.V(b, made.outputs["Total"])

    rim_map, rim = of_face(next_(mapped) - mapped), of_face(next_(start) - start)
    u, v, _ = b.split(rim_map)
    square = b.vmath("NORMALIZE", b.xyz(v, u * -1, 0)) * -1
    sides = add(b, "GeometryNodeStoreNamedAttribute", {
        "Geometry": pulled["Mesh"], "Selection": pulled["Side"], "Name": UV,
        "Value": mapped + square * (b.vmath("LENGTH", rim_map) / b.max(b.vmath("LENGTH", rim), 1e-9) * deep),
    }, data_type="FLOAT2", domain="CORNER").outputs["Geometry"]
    # The sheet stays where it was as one face of the solid; what was pulled out of it is turned to face outwards.
    turned = add(b, "GeometryNodeFlipFaces", {"Mesh": sides}).outputs["Mesh"]
    return add(b, "GeometryNodeMergeByDistance", {"Geometry": join(b, sheet, turned), "Distance": 1e-5}).outputs["Geometry"]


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


def either(c, b, condition, no, yes):
    """One number or the other, bit for bit."""
    return c.F(b, add(b, "GeometryNodeSwitch", {"Switch": condition, "False": no, "True": yes}, input_type="FLOAT").outputs["Output"])


def switch(b, condition, no, yes):
    return add(b, "GeometryNodeSwitch", {"Switch": condition, "False": no, "True": yes}, input_type="GEOMETRY").outputs["Output"]


def paint(b, geometry, slot):
    """Blender's own cube and realized instances bring an empty material slot along: that one becomes the part's. A
    mesh without a slot gets one. `slot` is a material, or the socket a group is handed one through."""
    filled = b.add("GeometryNodeReplaceMaterial")
    b.feed(filled.inputs["Geometry"], geometry)
    b.feed(filled.inputs["New"], slot)
    made = b.add("GeometryNodeSetMaterial")
    b.feed(made.inputs["Geometry"], filled.outputs["Geometry"])
    b.feed(made.inputs["Material"], slot)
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
