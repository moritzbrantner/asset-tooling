"""Climbing plants as groups (asset-tooling#1563, docs/geometry-nodes.md#climbing-stems).

Climbing Stems grows woody stems over any mesh from a foot: up a wall, round its corners, over its top, up a trunk or a
rock. Ivy Leaves hangs ivy's leaves on such stems. They are two groups, so that other leaves can go on the same stems.

Both are ports of the hanging plants of TreeGen Studio (ProcThreeTree 2.33.0): the stems of `growClimb` and `stemPath` in
src/hanging/climb.js, and the way a leaf hangs from `leaf` and `build` in src/hanging/grow.js, with the outline and the
sizes of its English Ivy (src/hanging/plants.js). Numbers come from the library's seed function, so a seed here is not
TreeGen Studio's vine of that seed. test/blender/oracles/climbers.test.ts measures both.

One thing differs in how it is computed: TreeGen Studio grows one stem after the other, and here all stems of a level grow
together, a step at a time. Of two stems that meet, the one that comes second ends, not the one with the higher number.

The ported code is under this licence (licenses/treegen-studio-MIT.txt, THIRD_PARTY_NOTICES.md):

  MIT License. Copyright (c) 2026 SamG-Coder and contributors

  Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
  documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
  rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
  persons to whom the Software is furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
  Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
  WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
  COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
  OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
"""
import math

import bpy

FAMILY = "climbers"
STEMS, IVY = "Climbing Stems", "Ivy Leaves"
GROUPS = (STEMS, IVY)
GEOMETRY_KINDS = {
    STEMS: {"inputs": {"Surface": "mesh", "Feet": "points"}, "outputs": {"Stems": "curve", "Mesh": "mesh"}},
    IVY: {"inputs": {"Stems": "curve", "Leaf": "mesh"}, "outputs": {"Mesh": "mesh", "Foliage": "points"}},
}
WOOD, LEAF = "Climber Stem", "Ivy Leaf"
COLOURS = {WOOD: (.144, .089, .048), LEAF: (.026, .102, .024)}  # TreeGen Studio's #6a543e and #2d5a2b, linear
UV = "UVMap"

# --- How a stem grows, in metres unless it says otherwise. All from growClimb. ---
STEP = .05
HOVER = .02  # rays and the search for the nearest point start this far off the surface
AHEAD, REACH = .03, .14  # a ray looks this much further than a step; a stem lets go where the surface is further than this
LEVEL = .75  # a face whose normal points up by more than this is level ground to a stem
FLAT = .5  # how far a stem runs over level ground before it stops
HELD, HELD_FOOT, FOOT_STEPS = -.55, -.9, 12  # how far down a face may look; a main stem's first steps may pass a boulder's foot
STUCK = .15  # a step that gets this share of its length or less ends the stem
FIND, FIND_UP, FIND_ON = .8, .08, .3  # a foot on the ground looks this far for a wall, from this height; one on a wall this far
FAN, FAN_STRAY = 1.6, .4  # how the main stems lean apart, sideways per metre up
FAR = 1.8  # a main stem grows this many times the height at most, however it winds
KEEP, TURN = .72, .28  # a step's direction is this much of the last one and this much of where the stem wants to go
PULL, WANDER, WAVE = .6, .55, .21  # back into the fan, sideways, and radians of the wander per step
SHOOT_AT, SHOOT_EVERY = (.2, .45), (.22, .52)  # metres to a stem's first side shoot, and from one to the next
SHOOT_TURN, SHOOT_TOP, SHOOT_REACH, SHOOT_LEAST = (.55, 1.05), (.6, 1), (.3, .6), .25
MEET, MEET_AFTER, MEET_CHANCE = .08, 5, .35  # a stem that comes into a cell of this size another one runs through ends there, by this chance
APART = 1000  # cells between the places where two stems look for their own points
SHORTEST = 4  # points of the shortest stem that stays
THICK, THICK_SHOOT, THICK_LONG, THINNER = .0045, .0022, .0032, .7
TAPER, KNOTS, KNOT_WAVE, LIFT = .8, .12, 1.9, .7
REPEATS = 16  # of the bark's texture along a metre of stem
MOST = 4000  # side shoots of one level
BITS = 4096  # a step's number fits below this in the index of a seeded value

# --- How ivy's leaves sit and hang. From leaf() and build() of growHanging. ---
LEAF_SIZES, YOUNG_SIZE, YOUNG_FROM = (.72, 1.22), .42, .72  # shares of Leaf Size; a stem's last leaves are smaller
STALKS = (.7, 1.3)  # shares of Stalk
CURL, FOLD, BOW = .2, .23, .12
# Half the outline of an ivy leaf from the tip to the stalk, across and along: TreeGen Studio's, without its curves.
OUTLINE = [(0, 1), (.215, .605), (.5, .64), (.355, .335), (.43, .12), (.05, .085)]
CENTRE = (0, .42)
CARD = .54  # half the width of a card, as TreeGen Studio cuts its leaf cards

(S_STRAY, S_TOP, S_PHASE, S_NEXT, S_HAND, S_MEET, S_EVERY, S_ANGLE, S_CHILD_TOP, S_CHILD_REACH) = range(10)
(L_SIZE, L_STALK, L_UP, L_X, L_Y, L_Z, L_SIDE, L_HAND) = range(100, 108)


def build(c):
    paints = {name: material(name, rgb) for name, rgb in COLOURS.items()}
    return {STEMS: lambda: stems(c, paints[WOOD]), IVY: lambda: ivy(c, paints[LEAF], paints[WOOD])}


def stems(c, bark):
    tree = c.tree(STEMS, "Woody stems that climb a mesh from a foot: up walls, round corners, over the top, up trunks and "
                         "rocks. They fan out, branch, and stop where the surface ends. Leaves go on in a group of their own, such as Ivy Leaves.")
    number, whole = "NodeSocketFloat", "NodeSocketInt"
    c.socket(tree, "Surface", "INPUT", "NodeSocketGeometry", "The mesh the stems climb. Its faces look outwards.")
    c.socket(tree, "Feet", "INPUT", "NodeSocketGeometry", "Points to grow a vine from, one each (optional). Without them one vine grows from Foot.")
    c.socket(tree, "Foot", "INPUT", "NodeSocketVector", "Where the vine is rooted: on the surface, or on the ground up to 80 cm beside it.", (0, 0, 0), subtype="TRANSLATION")
    c.socket(tree, "Seed", "INPUT", whole, "The seed: another seed grows another vine.", 0, 0, c.INT_MAX)
    c.socket(tree, "Height", "INPUT", number, "How far up the vine climbs, in metres.", 3, .5, 15, "DISTANCE")
    c.socket(tree, "Spread", "INPUT", number, "How far it spreads to each side, in metres.", 1.2, .3, 6, "DISTANCE")
    c.socket(tree, "Main Stems", "INPUT", whole, "Stems that leave one foot, fanned out.", 3, 1, 8)
    c.socket(tree, "Levels", "INPUT", whole, "How often stems branch: 0 leaves the main stems, 1 adds side shoots, 2 theirs.", 3, 0, 4)
    c.socket(tree, "Branching", "INPUT", number, "How often a stem grows a side shoot. 2 is twice as often.", 1, .1, 4)
    c.socket(tree, "Thickness", "INPUT", number, "How thick the stems are. 1 is a young vine, whose main stems are 2 cm across.", 1, .1, 10)
    c.socket(tree, "Sides", "INPUT", whole, "Sides of a main stem. Side shoots have two fewer, but no fewer than three.", 6, 3, 16)
    c.socket(tree, "Stems", "OUTPUT", "NodeSocketGeometry", "Every stem as a curve from its foot to its tip, with `radius`, `surface_normal` and `level` (0 for a main stem).")
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The stems as tubes, open at their ends.")

    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    value = lambda name: c.F(b, source[name])
    b.seed = value("Seed")
    up = c.V(b, vector(b, (0, 0, 1)))
    vec = lambda name: b.attribute(name, vector=True)
    height, spread_, branching = value("Height"), value("Spread"), b.max(.01, value("Branching"))

    surface = b.store(source["Surface"], "climb_face", c.V(b, b.add("GeometryNodeInputNormal").outputs["True Normal"]), "FLOAT_VECTOR", "FACE")
    faces = lambda mesh, at: c.V(b, nearest_value(b, mesh, vec("climb_face"), at))
    steep = b.add("GeometryNodeSeparateGeometry", domain="FACE")
    b.feed(steep.inputs["Geometry"], surface)
    b.feed(steep.inputs["Selection"], b.gt(LEVEL, b.split(vec("climb_face"))[2]))
    steep = steep.outputs["Selection"]

    # The feet: a click on the ground means the wall, trunk or rock beside it.
    foot = b.add("GeometryNodePoints")
    b.feed(foot.inputs["Position"], source["Foot"])
    given = b.add("GeometryNodeAttributeDomainSize", component="POINTCLOUD")
    b.feed(given.inputs["Geometry"], source["Feet"])
    feet = switch(b, b.gt(c.F(b, given.outputs["Point Count"]), .5), foot.outputs["Points"], source["Feet"])
    at = b.position()
    beside = b.max(b.gt(proximity(c, b, surface, at)[1], FIND_ON), b.gt(b.split(faces(surface, at))[2], LEVEL))
    looks = at + up * (beside * FIND_UP)
    root, far, found = proximity(c, b, steep, looks)
    feet = b.store(feet, "climb_n", faces(steep, looks), "FLOAT_VECTOR")
    feet = b.store(feet, "climb_ok", found * b.gt(b.mix(beside, FIND_ON, FIND), far))
    feet = kept(b, b.store(feet, "climb_root", root, "FLOAT_VECTOR"), b.gt(b.attribute("climb_ok"), .5))
    feet = b.store(b.set_position(feet, vec("climb_root")), "climb_base", b.split(b.position())[2])

    mains = b.add("GeometryNodeDuplicateElements", domain="POINT")
    b.feed(mains.inputs["Geometry"], feet)
    b.feed(mains.inputs["Amount"], source["Main Stems"])
    tips = b.store(mains.outputs["Geometry"], "climb_which", c.F(b, mains.outputs["Duplicate Index"]))
    which, many = b.attribute("climb_which"), value("Main Stems")
    # One of three stems goes all the way, or both of two.
    tall = b.max(b.gt(.5, b.abs(which - 1)), b.gt(2.5, many))
    first = b.seeded(0, 1, S_TOP)
    n = vec("climb_n")
    for name, field, kind in (
        ("climb_id", b.index(), "FLOAT"),
        ("climb_lean", (which - (many - 1) / 2) / many * FAN + b.seeded(-FAN_STRAY / 2, FAN_STRAY / 2, S_STRAY), "FLOAT"),
        ("climb_side", 0.0, "FLOAT"),
        ("climb_top", height * b.mix(tall, .55 + first * .35, .85 + first * .15), "FLOAT"),
        ("climb_far", height, "FLOAT"),
        ("climb_limit", height * FAR, "FLOAT"),
        ("climb_dir", unit(b, flat(b, up, n), b.vmath("CROSS_PRODUCT", n, c.V(b, vector(b, (1, 0, 0))))), "FLOAT_VECTOR"),
    ):
        tips = b.store(tips, name, field, kind)

    levels = zone(b, value("Levels") + 1, {"Tips": tips, "Trail": None})
    level = levels.step
    tips = levels.inside["Tips"]
    hand = b.gt(.5, b.seeded(0, 1, S_HAND, b.attribute("climb_id"))) * 2 - 1
    for name, field in (("climb_level", level), ("climb_flat", 0.0), ("climb_step", 0.0), ("climb_shoot", 0.0), ("climb_hand", hand),
                        ("climb_next", b.seeded(*SHOOT_AT, S_NEXT, b.attribute("climb_id")) / branching), ("climb_phase", b.seeded(0, 9, S_PHASE, b.attribute("climb_id")))):
        tips = b.store(tips, name, field)
    limits = b.add("GeometryNodeAttributeStatistic", data_type="FLOAT", domain="POINT")
    b.feed(limits.inputs["Geometry"], tips)
    b.feed(limits.inputs["Attribute"], b.attribute("climb_limit"))
    steps = zone(b, b.math("CEIL", c.F(b, limits.outputs["Max"]) / STEP), {"Tips": tips, "Trail": join(b, levels.inside["Trail"], tips)})
    number_ = steps.step + 1
    grown, trail = grow_step(c, b, surface, up, steps.inside["Tips"], steps.inside["Trail"], number_, spread_, branching, level, value("Levels"))
    steps.out("Tips", grown)
    steps.out("Trail", trail)

    # The side shoots start where their stem passed, numbered on from the stems there are.
    ids = b.add("GeometryNodeAttributeStatistic", data_type="FLOAT", domain="POINT")
    b.feed(ids.inputs["Geometry"], steps.result["Trail"])
    b.feed(ids.inputs["Attribute"], b.attribute("climb_id"))
    shoots = kept(b, steps.result["Trail"], b.gt(b.attribute("climb_shoot"), .5) * b.gt(.5, b.abs(b.attribute("climb_level") - level)))
    shoots = kept(b, shoots, b.gt(MOST - .5, b.index()))
    shoots = b.store(shoots, "climb_id", c.F(b, ids.outputs["Max"]) + 1 + b.index())
    own = b.attribute("climb_id")
    turn, n, way = b.seeded(*SHOOT_TURN, S_ANGLE, own), vec("climb_n"), vec("climb_dir")
    across = unit(b, b.vmath("CROSS_PRODUCT", up, n), way)
    beside = unit(b, b.vmath("CROSS_PRODUCT", n, way), across)
    hand, here = b.attribute("climb_hand"), b.split(b.position())[2] - b.attribute("climb_base")
    leans = b.attribute("climb_lean") * .4 + hand * turn * (1 - b.gt(0, b.vmath("DOT_PRODUCT", beside, across)) * 2)
    for name, field, kind in (
        ("climb_lean", leans, "FLOAT"),
        ("climb_dir", unit(b, way + beside * (turn * 1.4 * hand), way), "FLOAT_VECTOR"),
        ("climb_top", here + (b.attribute("climb_top") - here) * b.seeded(*SHOOT_TOP, S_CHILD_TOP, own), "FLOAT"),
        ("climb_far", b.max(SHOOT_LEAST, b.attribute("climb_far") * b.seeded(*SHOOT_REACH, S_CHILD_REACH, own)), "FLOAT"),
        ("climb_limit", b.attribute("climb_far"), "FLOAT"),
    ):
        shoots = b.store(shoots, name, field, kind)
    levels.out("Tips", shoots)
    levels.out("Trail", steps.result["Trail"])

    # A curve through every stem that got anywhere, drawn smooth and lying on the surface with a third of its thickness.
    length = b.add("GeometryNodeAccumulateField", data_type="FLOAT", domain="POINT")
    length.inputs["Value"].default_value = 1
    b.feed(length.inputs["Group ID"], b.attribute("climb_id"))
    trail = b.store(levels.result["Trail"], "climb_long", c.F(b, length.outputs["Total"]))
    drawn = b.add("GeometryNodePointsToCurves")
    b.feed(drawn.inputs["Points"], kept(b, trail, b.gt(b.attribute("climb_long"), SHORTEST - .5)))
    b.feed(drawn.inputs["Curve Group ID"], b.attribute("climb_id"))
    b.feed(drawn.inputs["Weight"], b.attribute("climb_step"))
    long, nth, depth = b.attribute("climb_long"), b.attribute("climb_step"), b.attribute("climb_level")
    base = b.mix(b.gt(depth, .5), THICK, THICK_SHOOT) + b.sqrt(long * STEP) * THICK_LONG * b.math("POWER", THINNER, depth)
    girth = base * value("Thickness") * (1 - nth / b.max(1, long - 1) * TAPER) * (1 + b.sin(nth * KNOT_WAVE + long) * KNOTS)
    curves = b.store(drawn.outputs["Curves"], "radius", girth)

    def beside_it(offset):
        """The position of the stem's point before or after this one, or its own at an end."""
        other = b.add("GeometryNodeOffsetPointInCurve")
        other.inputs["Offset"].default_value = offset
        got = b.add("GeometryNodeFieldAtIndex", data_type="FLOAT_VECTOR", domain="POINT")
        b.feed(got.inputs["Index"], other.outputs["Point Index"])
        b.feed(got.inputs["Value"], b.position())
        return b.mix(c.F(b, other.outputs["Is Valid Offset"]), b.position(), c.V(b, got.outputs["Value"]))

    middle = (beside_it(-1) + b.position() * 2 + beside_it(1)) * .25
    curves = b.set_position(curves, middle + vec("climb_n") * (b.attribute("radius") * LIFT))
    curves = b.store(curves, "surface_normal", vec("climb_n"), "FLOAT_VECTOR")
    curves = b.store(curves, "level", depth, "INT")
    # Every second point is enough for where the stems run.
    thin = b.add("GeometryNodeDeleteGeometry", domain="POINT")
    b.feed(thin.inputs["Geometry"], curves)
    b.feed(thin.inputs["Selection"], b.gt(b.modulo(nth, 2), .5) * b.gt(long - 1.5, nth))
    curves = clean(b, thin.outputs["Geometry"])

    main = b.gt(.5, b.attribute("level"))
    parts = b.add("GeometryNodeSeparateGeometry", domain="CURVE")
    b.feed(parts.inputs["Geometry"], curves)
    b.feed(parts.inputs["Selection"], main)
    wood = join(b, tube(c, b, parts.outputs["Selection"], value("Sides"), bark), tube(c, b, parts.outputs["Inverted"], b.max(3, value("Sides") - 2), bark))
    out = b.add("NodeGroupOutput")
    b.feed(out.inputs["Stems"], curves)
    b.feed(out.inputs["Mesh"], wood)
    return tree


def grow_step(c, b, surface, up, tips, trail, number, spread_, branching, level, levels):
    """One step of every growing tip: those that go on, and the trail with where they are now."""
    vec = lambda name: b.attribute(name, vector=True)
    p, n, way, own = b.position(), vec("climb_n"), vec("climb_dir"), b.attribute("climb_id")
    across = unit(b, b.vmath("CROSS_PRODUCT", up, n), way)
    ground = b.gt(b.split(n)[2], LEVEL)
    tips = b.store(tips, "climb_flat", b.attribute("climb_flat") + ground * STEP)
    tips = kept(b, tips, b.gt(b.attribute("climb_top") + 1e-6, b.split(p)[2] - b.attribute("climb_base"))
                * b.gt(b.math("CEIL", b.attribute("climb_limit") / STEP) + .5, number) * (1 - ground * b.gt(b.attribute("climb_flat"), FLAT + 1e-4)))
    # Light pulls a stem up, its lean keeps the fan open, and the edge of the fan turns it back.
    lean, away = b.attribute("climb_lean"), b.attribute("climb_side") / spread_
    turn = lean * (1 - b.clamp01(away * b.math("SIGN", lean))) - away * PULL + b.sin(number * WAVE + b.attribute("climb_phase")) * WANDER
    goal = b.mix(ground, up + across * turn, way)
    tips = b.store(tips, "climb_across", across, "FLOAT_VECTOR")
    tips = b.store(tips, "climb_dir", unit(b, flat(b, way * KEEP + goal * TURN, n), way), "FLOAT_VECTOR")

    ray = b.add("GeometryNodeRaycast", data_type="FLOAT")
    b.feed(ray.inputs["Target Geometry"], surface)
    b.feed(ray.inputs["Source Position"], p + n * HOVER)
    b.feed(ray.inputs["Ray Direction"], way)
    ray.inputs["Ray Length"].default_value = STEP + AHEAD
    tips = b.store(tips, "climb_q", b.mix(c.F(b, ray.outputs["Is Hit"]), p + way * STEP, c.V(b, ray.outputs["Hit Position"])) + n * HOVER, "FLOAT_VECTOR")
    q = vec("climb_q")
    near, distance, _ = proximity(c, b, surface, q)
    # Which way the surface looks here: from its nearest point to where the stem hovers. On a face that is the face's
    # normal. At an edge two faces are equally near, and it is halfway between theirs, which leads the stem round; TreeGen
    # Studio takes the face it finds first, and there some stems end. In an inside corner the stem hovers on the other
    # wall itself, and that face's own normal counts.
    face = unit(b, q - near, c.V(b, nearest_value(b, surface, vec("climb_face"), q)), 1e-4)
    tips = b.store(tips, "climb_near", near, "FLOAT_VECTOR")
    tips = b.store(tips, "climb_gap", distance)
    tips = b.store(tips, "climb_m", face, "FLOAT_VECTOR")
    to, moved = vec("climb_near"), b.vmath("DISTANCE", vec("climb_near"), p)
    down = b.mix(b.gt(FOOT_STEPS - .5, number) * b.gt(.5, level), HELD, HELD_FOOT)
    # A stem that comes into a cell another one runs through usually ends there. So does the later of two that come
    # into an empty one together. The cells are moved off round numbers, where walls stand.
    cell = lambda at: b.vmath("FLOOR", at * (1 / MEET) + c.V(b, vector(b, (.37, .37, .37))))
    # Points put where their cell's numbers say are in one place if they share a cell. A stem's own are looked up in a
    # place of its own.
    apart = b.xyz(b.modulo(own, 64) * APART, b.floor(own / 64) * APART, 0)
    into = cell(to)
    tips = b.store(tips, "climb_cell", hashed(b, into), "INT")
    before = b.add("GeometryNodeAccumulateField", data_type="FLOAT", domain="POINT")
    before.inputs["Value"].default_value = 1
    b.feed(before.inputs["Group ID"], whole(b, "climb_cell"))
    others = b.max(there(c, b, b.set_position(trail, cell(p)), into), b.gt(c.F(b, before.outputs["Trailing"]), .5))
    mine = there(c, b, b.set_position(trail, cell(p) + apart), into + apart)
    meets = others * (1 - mine) * b.gt(number, MEET_AFTER + .5) * b.gt(MEET_CHANCE, b.seeded(0, 1, S_MEET, own * BITS + number))
    tips = b.store(tips, "climb_ok", b.gt(REACH, b.attribute("climb_gap")) * b.gt(b.split(vec("climb_m"))[2], down) * b.gt(moved, STEP * STUCK) * (1 - meets))
    tips = kept(b, tips, b.gt(b.attribute("climb_ok"), .5))

    tips = b.store(tips, "climb_side", b.attribute("climb_side") + b.vmath("DOT_PRODUCT", to - p, vec("climb_across")))
    tips = b.store(tips, "climb_next", b.attribute("climb_next") - moved)
    tips = b.store(tips, "climb_n", unit(b, n + vec("climb_m") * 1.2, vec("climb_m")), "FLOAT_VECTOR")
    tips = b.set_position(tips, to)
    tips = b.store(tips, "climb_step", number)
    tips = b.store(tips, "climb_shoot", b.gt(0, b.attribute("climb_next")) * b.gt(levels - .5, level))
    trail = join(b, trail, tips)
    # The next side shoot leaves on the other side.
    shoots, hand = b.attribute("climb_shoot"), b.attribute("climb_hand")
    every = b.seeded(*SHOOT_EVERY, S_EVERY, own * BITS + number) * (1 + level * .5) / branching
    tips = b.store(tips, "climb_next", b.mix(shoots, b.attribute("climb_next"), every))
    return b.store(tips, "climb_hand", hand * (1 - shoots * 2)), trail


def ivy(c, green, bark):
    tree = c.tree(IVY, "Ivy leaves along climbing stems, left and right in turn, on their stalks, with their faces to the light and their tips "
                       "hanging. Takes the Stems of Climbing Stems, or any curve with `surface_normal`.")
    number = "NodeSocketFloat"
    c.socket(tree, "Stems", "INPUT", "NodeSocketGeometry", "The stems to put leaves on, with `surface_normal`, and `level` to know a main stem by.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "The seed: another seed turns and sizes the leaves another way.", 0, 0, c.INT_MAX)
    c.socket(tree, "Spacing", "INPUT", number, "Metres along a stem from one leaf to the next.", .036, .005, 1, "DISTANCE")
    c.socket(tree, "Leaf Size", "INPUT", number, "Metres from a leaf's stalk to its tip, about: each leaf has its own size.", .058, .005, 1, "DISTANCE")
    c.socket(tree, "Stalk", "INPUT", number, "How long a leaf's stalk is, as a share of the leaf.", .5, 0, 2)
    c.socket(tree, "Bare Foot", "INPUT", number, "Metres of a main stem's foot that have no leaves.", .12, 0, 15, "DISTANCE")
    c.socket(tree, "Stalks", "INPUT", "NodeSocketBool", "Build the stalks: six triangles a leaf.", True)
    c.socket(tree, "Cards", "INPUT", "NodeSocketBool", "Build a leaf as a folded card of 4 triangles for a leaf texture, in place of 11 that have ivy's lobes.", False)
    c.socket(tree, "Leaf", "INPUT", "NodeSocketGeometry", "Another leaf in place of ivy's (optional): 1 long, its stalk at the origin, its tip along +Y and its face up +Z.")
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The leaves and their stalks.")
    c.socket(tree, "Foliage", "OUTPUT", "NodeSocketGeometry", "A point on the stem for every leaf, with `surface_normal` where the leaf's face looks, `direction` where its tip points and `size` in metres.")

    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    value = lambda name: c.F(b, source[name])
    b.seed = value("Seed")
    up = c.V(b, vector(b, (0, 0, 1)))
    vec = lambda name: b.attribute(name, vector=True)

    spaced = b.add("GeometryNodeResampleCurve")
    spaced.inputs["Mode"].default_value = "Length"
    b.feed(spaced.inputs["Curve"], source["Stems"])
    b.feed(spaced.inputs["Length"], source["Spacing"])
    along = b.add("GeometryNodeSplineParameter").outputs
    curves = spaced.outputs["Curve"]
    for name, field, kind in (("ivy_far", c.F(b, along["Length"]), "FLOAT"), ("ivy_t", c.F(b, along["Factor"]), "FLOAT"), ("ivy_nth", c.F(b, along["Index"]), "FLOAT"),
                              ("ivy_way", c.V(b, b.add("GeometryNodeInputTangent").outputs["Tangent"]), "FLOAT_VECTOR"),
                              ("ivy_curve", c.F(b, b.add("GeometryNodeCurveOfPoint").outputs["Curve Index"]), "FLOAT")):
        curves = b.store(curves, name, field, kind)
    points = b.add("GeometryNodeCurveToPoints", mode="EVALUATED")
    b.feed(points.inputs["Curve"], curves)
    # None sits where a stem starts, on its parent, and none on the old foot of the vine.
    bare = b.gt(value("Bare Foot"), b.attribute("ivy_far")) * b.gt(.5, b.attribute("level"))
    points = kept(b, points.outputs["Points"], b.gt(b.attribute("ivy_nth"), .5) * (1 - bare))

    jitter = lambda slot: b.seeded(-1, 1, slot)
    out, way, young = unit(b, vec("surface_normal"), up), vec("ivy_way"), b.math("POWER", b.clamp01((b.attribute("ivy_t") - YOUNG_FROM) / (1 - YOUNG_FROM)), 1.5)
    hand = b.modulo(b.attribute("ivy_nth") + b.gt(.5, b.seeded(0, 1, L_HAND, b.attribute("ivy_curve"))), 2) * 2 - 1
    side = unit(b, b.vmath("CROSS_PRODUCT", way, out), c.V(b, vector(b, (1, 0, 0)))) * hand
    size = value("Leaf Size") * b.seeded(*LEAF_SIZES, L_SIZE) * b.mix(young, 1, YOUNG_SIZE)
    points = b.store(points, "size", size)
    stalk = value("Stalk") * b.attribute("size") * b.seeded(*STALKS, L_STALK)
    reach = unit(b, out + side * .75 + way * -.1 + up * .12, out)
    # The blade shows its face to the light and lets the tip hang.
    face = unit(b, out + up * (jitter(L_UP) * .25 + .42) + side * .28 + b.xyz(jitter(L_X), jitter(L_Y), jitter(L_Z)) * .27, out)
    fall = up * -.82 + side * (jitter(L_SIDE) * .35 + .62) + out * .18 + way * .15
    for name, field in (("ivy_stalk", reach * stalk), ("ivy_face", face), ("ivy_fall", fall)):
        points = b.store(points, name, field, "FLOAT_VECTOR")
    points = b.store(points, "direction", unit(b, flat(b, vec("ivy_fall"), vec("ivy_face")), way), "FLOAT_VECTOR")
    points = b.store(points, "surface_normal", vec("ivy_face"), "FLOAT_VECTOR")

    lies = b.add("FunctionNodeAxesToRotation", primary_axis="Z", secondary_axis="Y")
    b.feed(lies.inputs["Primary Axis"], vec("surface_normal"))
    b.feed(lies.inputs["Secondary Axis"], vec("direction"))
    own = b.add("GeometryNodeAttributeDomainSize", component="MESH")
    b.feed(own.inputs["Geometry"], source["Leaf"])
    blade = switch(b, source["Cards"], lobed(c, b, green), card(c, b, green))
    blade = switch(b, b.gt(c.F(b, own.outputs["Face Count"]), .5), blade, source["Leaf"])
    leaves = placed(b, b.set_position(points, b.position() + vec("ivy_stalk")), blade, lies.outputs["Rotation"], b.attribute("size"))

    # A stalk is a tube of three sides from the stem to the leaf.
    line = b.add("GeometryNodeCurvePrimitiveLine")
    line.inputs["End"].default_value = (0, 0, 1)
    # It is built 1 m long and shrunk to about 3 cm, and its texture with it.
    stick = tube(c, b, b.store(line.outputs["Curve"], "radius", 1.0), 3, bark, REPEATS * .03)
    stands = b.add("FunctionNodeAlignRotationToVector", axis="Z")
    b.feed(stands.inputs["Vector"], vec("ivy_stalk"))
    thick = b.attribute("size") * .006 + .0007
    stalks = placed(b, points, stick, stands.outputs["Rotation"], b.xyz(thick, thick, b.vmath("LENGTH", vec("ivy_stalk"))))
    stalks = switch(b, value("Stalks") * b.gt(value("Stalk"), 0), None, stalks)
    result = b.add("NodeGroupOutput")
    b.feed(result.inputs["Mesh"], bare_mesh(b, join(b, leaves, stalks)))
    b.feed(result.inputs["Foliage"], clean(b, points, "ivy_*"))
    return tree


# --- The leaf ------------------------------------------------------------------------------------------------------


def shaped(b, x, y):
    """A leaf's surface over where a point is across and along: a fold along the midrib and a tip that falls."""
    return b.xyz(x, y * (1 - y * .1), y * y * -CURL + b.abs(x) * FOLD - x * x * BOW)


def lobed(c, b, slot):
    """Ivy's five lobes, as triangles round the middle of the leaf. Its UVs are the square a card has."""
    rim = OUTLINE + [(-x, y) for x, y in reversed(OUTLINE[1:])]
    disc = b.add("GeometryNodeMeshCircle", fill_type="TRIANGLE_FAN")
    disc.inputs["Vertices"].default_value = len(rim)
    pick = b.add("GeometryNodeIndexSwitch", data_type="VECTOR")
    while len(pick.index_switch_items) < len(rim) + 1:
        pick.index_switch_items.new()
    b.feed(pick.inputs["Index"], b.index())
    # The rim runs against the clock seen from the face, so that the leaf looks up. The middle is the last point.
    for index, (x, y) in enumerate([(-x, y) for x, y in rim] + [CENTRE]):
        pick.inputs[index + 1].default_value = (x, y, 0)
    return leaf(c, b, disc.outputs["Mesh"], c.V(b, pick.outputs["Output"]), slot)


def card(c, b, slot):
    """Two faces that meet in the midrib, for a texture."""
    grid = b.add("GeometryNodeMeshGrid")
    for name, amount in (("Size X", CARD * 2), ("Size Y", 1), ("Vertices X", 3), ("Vertices Y", 2)):
        grid.inputs[name].default_value = amount
    return leaf(c, b, grid.outputs["Mesh"], b.position() + b.xyz(0, .5, 0), slot)


def leaf(c, b, mesh, at, slot):
    placed_ = b.set_position(mesh, at)
    x, y, _ = b.split(b.position())
    mapped = b.store(placed_, UV, b.xyz(x / (CARD * 2) + .5, y, 0), "FLOAT2", "CORNER")
    # Blender's grid and circle bring an empty slot along, which the leaf's takes.
    smooth = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
    b.feed(smooth.inputs["Geometry"], b.set_position(mapped, shaped(b, x, y)))
    paint = b.add("GeometryNodeReplaceMaterial")
    b.feed(paint.inputs["Geometry"], smooth.outputs["Geometry"])
    paint.inputs["New"].default_value = slot
    return paint.outputs["Geometry"]


def placed(b, points, instance, rotation, scale):
    on = b.add("GeometryNodeInstanceOnPoints")
    b.feed(on.inputs["Points"], points)
    b.feed(on.inputs["Instance"], instance)
    b.feed(on.inputs["Rotation"], rotation)
    b.feed(on.inputs["Scale"], scale if type(scale).__name__ == "V" else b.xyz(scale, scale, scale))
    made = b.add("GeometryNodeRealizeInstances")
    b.feed(made.inputs["Geometry"], on.outputs["Instances"])
    return made.outputs["Geometry"]


def bare_mesh(b, mesh):
    """A leaf keeps nothing of its point but its place."""
    for name in ("surface_normal", "direction", "size", "radius", "level"):
        gone = b.add("GeometryNodeRemoveAttribute")
        b.feed(gone.inputs["Geometry"], mesh)
        gone.inputs["Name"].default_value = name
        mesh = gone.outputs["Geometry"]
    return clean(b, mesh, "ivy_*")


# --- Small steps both groups share -----------------------------------------------------------------------------------


def tube(c, b, curves, sides, slot, repeats=REPEATS):
    """Tubes round curves, as thick as their `radius` says, open at both ends. U runs round once and V along, `repeats` to a metre."""
    curves = b.store(curves, "climb_v", c.F(b, b.add("GeometryNodeSplineParameter").outputs["Length"]))
    # An arc all the way round and not a circle: its last side has UVs of its own, and its two ends are joined after.
    round_ = b.add("GeometryNodeCurveArc", mode="RADIUS")
    b.feed(round_.inputs["Resolution"], sides + 1)
    round_.inputs["Radius"].default_value = 1
    round_.inputs["Start Angle"].default_value = 0
    round_.inputs["Sweep Angle"].default_value = math.tau
    profile = b.store(round_.outputs["Curve"], "climb_u", c.F(b, b.add("GeometryNodeSplineParameter").outputs["Factor"]))
    made = b.add("GeometryNodeCurveToMesh")
    b.feed(made.inputs["Curve"], curves)
    b.feed(made.inputs["Profile Curve"], profile)
    b.feed(made.inputs["Scale"], b.attribute("radius"))
    mesh = b.store(made.outputs["Mesh"], UV, b.xyz(b.attribute("climb_u"), b.attribute("climb_v") * repeats, 0), "FLOAT2", "CORNER")
    joined = b.add("GeometryNodeMergeByDistance")
    b.feed(joined.inputs["Geometry"], mesh)
    b.feed(joined.inputs["Selection"], b.max(b.gt(1e-3, b.attribute("climb_u")), b.gt(b.attribute("climb_u"), .999)))
    joined.inputs["Distance"].default_value = 1e-5
    smooth = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
    b.feed(smooth.inputs["Geometry"], clean(b, joined.outputs["Geometry"]))
    paint = b.add("GeometryNodeSetMaterial")
    b.feed(paint.inputs["Geometry"], smooth.outputs["Geometry"])
    paint.inputs["Material"].default_value = slot
    return paint.outputs["Geometry"]


def vector(b, xyz):
    made = b.add("FunctionNodeInputVector")
    made.vector = xyz
    return made.outputs[0]


def unit(b, way, otherwise, least=1e-6):
    """A direction 1 long, or another one where there is none."""
    return b.mix(b.gt(b.vmath("LENGTH", way), least), otherwise, b.vmath("NORMALIZE", way))


def flat(b, way, normal):
    """What of a direction lies in the plane across `normal`."""
    return way - normal * b.vmath("DOT_PRODUCT", way, normal)


def proximity(c, b, mesh, at):
    """The nearest point of a mesh, how far it is, and whether there is one."""
    made = b.add("GeometryNodeProximity", target_element="FACES")
    b.feed(made.inputs["Geometry"], mesh)
    b.feed(made.inputs["Sample Position"], at)
    return c.V(b, made.outputs["Position"]), c.F(b, made.outputs["Distance"]), c.F(b, made.outputs["Is Valid"])


def nearest_value(b, mesh, field, at):
    made = b.add("GeometryNodeSampleNearestSurface", data_type="FLOAT_VECTOR")
    b.feed(made.inputs["Mesh"], mesh)
    b.feed(made.inputs["Value"], field)
    b.feed(made.inputs["Sample Position"], at)
    return made.outputs["Value"]


def hashed(b, cell):
    """A whole number for a cell."""
    made = b.add("FunctionNodeHashValue", data_type="VECTOR")
    b.feed(made.inputs["Value"], cell)
    return made.outputs["Hash"]


def whole(b, name):
    """A whole-number attribute as it is: a hash does not fit a float."""
    made = b.add("GeometryNodeInputNamedAttribute", data_type="INT")
    made.inputs["Name"].default_value = name
    return made.outputs["Attribute"]


def there(c, b, points, at):
    """Whether one of the points is at a place."""
    made = b.add("GeometryNodeProximity", target_element="POINTS")
    b.feed(made.inputs["Geometry"], points)
    b.feed(made.inputs["Sample Position"], at)
    return c.F(b, made.outputs["Is Valid"]) * b.gt(.5, c.F(b, made.outputs["Distance"]))


def kept(b, points, selection):
    made = b.add("GeometryNodeSeparateGeometry", domain="POINT")
    b.feed(made.inputs["Geometry"], points)
    b.feed(made.inputs["Selection"], selection)
    return made.outputs["Selection"]


def switch(b, which, no, yes):
    made = b.add("GeometryNodeSwitch", input_type="GEOMETRY")
    b.feed(made.inputs["Switch"], which)
    for name, geometry in (("False", no), ("True", yes)):
        if geometry is not None:
            b.feed(made.inputs[name], geometry)
    return made.outputs["Output"]


def join(b, one, other):
    made = b.add("GeometryNodeJoinGeometry")
    for part in (other, one):  # a later link comes first in the joined geometry
        b.feed(made.inputs["Geometry"], part)
    return made.outputs["Geometry"]


def clean(b, geometry, pattern="climb_*"):
    made = b.add("GeometryNodeRemoveAttribute")
    b.feed(made.inputs["Geometry"], geometry)
    made.inputs["Pattern Mode"].default_value = "Wildcard"
    made.inputs["Name"].default_value = pattern
    return made.outputs["Geometry"]


class zone:
    """A repeat zone that carries geometries: `inside` within it, `out` to hand one on, `result` after it."""

    def __init__(self, b, iterations, items):
        self.b, start, self.end = b, b.add("GeometryNodeRepeatInput"), b.add("GeometryNodeRepeatOutput")
        start.pair_with_output(self.end)
        self.end.repeat_items.clear()
        for name, first in items.items():
            self.end.repeat_items.new("GEOMETRY", name)
            if first is not None:
                b.feed(start.inputs[name], first)
        b.feed(start.inputs["Iterations"], iterations)
        self.inside = {name: start.outputs[name] for name in items}
        self.result = {name: self.end.outputs[name] for name in items}
        self.step = type(b.const(0))(b, start.outputs["Iteration"])

    def out(self, name, geometry):
        self.b.feed(self.end.inputs[name], geometry)


def material(name, rgb):
    """A material of one plain colour, for a slot."""
    made = bpy.data.materials.new(name)
    made.diffuse_color = (*rgb, 1)
    if made.node_tree:
        shader = made.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = made.diffuse_color
        shader.inputs["Roughness"].default_value = .6
    return made
