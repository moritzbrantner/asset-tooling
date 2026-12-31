"""A tree as a group: its wood, and leaf cards on it (asset-tooling#1253, docs/geometry-nodes.md).

A tree is built level by level: the trunk, the branches on it, the twigs on those. Every limb is a row of rings. Its
direction starts at an angle to its parent, wanders a little at every ring and is pulled upwards, and the rings follow
those directions, so each limb bends along itself. Branches sit at even distances, each turned by the golden angle from
the one before, and may fork, as Modular Tree's BranchFunction splits a limb (see SPLIT below), which is ported here.
A limb is joined to its parent as one surface (see SMOOTH_PASSES below), or it is a closed
tube that starts on its parent's axis, inside the parent. The bark's UVs go once round a limb and along it by its
length over its girth, with a patch of the parent's bark at a joint: Modular Tree's layout, ported with its mesher.
Points for leaves lie on the bark of the last level's limbs and of every limb that is thin enough, and each carries
flat leaf cards, placed and turned as the MTree source places its leaves (adapters/blender/world_sources.py).
The other proportions are those measured on Modular Tree's output in test/blender/oracles/tree.test.ts.
"""
import math

import bpy

FAMILY = "trees"
TREE = "Tree"
GROUPS = (TREE,)
GEOMETRY_KINDS = {TREE: {"inputs": {}, "outputs": {"Mesh": "mesh", "Foliage": "points", "Leaves": "mesh"}}}

GOLDEN = math.radians(137.5)
FORKS = 3  # a fork may fork again, this many times at most
MOST_RINGS = 256  # along one limb, at most
MOST_LIMBS, MOST_LEAVES = 20000, 200000  # of one level, before its forks, and on the tree
TRUNK_RINGS = 1.8  # a trunk's rings lie this many of its radii apart, per metre of Detail
TRUNK_BEND, TRUNK_PULL = .16, .6  # the trunk wanders less than a branch, and rights itself
CHILD = .385  # a branch's radius at its base, as a share of its parent's
FORK = .95  # the most of its limb's radius, where it starts, that a fork's first ring has: it starts inside the limb
TIP = .07  # a branch's radius at its tip, as a share of its base; the trunk's is a little thicker
# A fork as Modular Tree's BranchFunction makes it when nothing is set (m_tree/source/tree_functions/BranchFunction.cpp
# of Modular Tree 5.6.0, ported under the licence below): 0.9 times as thick as the ring it leaves, turned 45 of 90
# parts from the limb's direction towards a random one across it, which is flattened by half and raised by its
# up attraction of 0.25 times that half.
SPLIT, SPLIT_ANGLE, SPLIT_FLAT, SPLIT_UP = .9, 45, .5, .25
# A joined limb grows out of its parent the way Modular Tree's ManifoldMesher makes it: the parent's faces under the limb
# are left out, the limb's first ring is the rim of that hole, and passes of smoothing then draw every point towards the
# middle of its neighbours. That method is ported from m_tree/source/meshers/manifold_mesher of Modular Tree 5.6.0, which
# is under this licence (licenses/modular-tree-MIT.txt, THIRD_PARTY_NOTICES.md):
#
#   MIT License. Copyright (c) 2021 MaximeHerpin
#
#   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
#   documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
#   rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
#   permit persons to whom the Software is furnished to do so, subject to the following conditions:
#
#   The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
#   Software.
#
#   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
#   WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
#   COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
#   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
SMOOTH_PASSES, MOST_PARTS = 4, 3  # and the most rings' distances a hole is tall
WELD = 1e-4  # metres within which a limb's first ring and the rim of its hole are one point
THIN = .002  # metres of radius under which wood has no joints: its rings' points are too close to tell apart
CHECKED = 8  # limbs before a limb on the same parent whose holes are checked against its own
THINNEST = .0002  # metres, no limb's radius is less
TRUNK_TIP, TRUNK_TAPER = .06, .46  # below 1 a trunk narrows fast above its foot and then slowly
UV = "UVMap"
BARK, BARK_COLOUR = "Bark", (.135, .071, .036)  # the wood's material slot and its plain colour, the MTree source's
LEAF, LEAF_COLOUR = "Leaf", (.145, .32, .044)  # the same of the leaves
# A leaf card when nothing is set: as long as the MTree source's leaf, an outline of eight corners 31.4 cm long and 14 cm
# wide, and as wide as gives the card that outline's area, 311 cm². Its tip is raised or lowered by up to 1.2 radians
# as that source tilts its leaves, and it points any way round, as theirs do.
LEAF_LONG, LEAF_WIDE, LEAF_TILTED, LEAF_TURNED = .31428936, .31504115, 68.75, 180
# That source puts its leaves on the rings of Modular Tree's basic mesher that are thinner than 12 mm, whatever the
# limb's level: one ring at every step of a third of a metre and one at each end of a limb, which on its trees is 4.8
# to 5.4 rings to the metre of such limb.
LEAFY, LEAFED = .012, 5
PATCH = .9  # the most of its hole's smaller side that a limb's ring on the bark takes up in the texture
TWIG_FORKS = .08 / .22  # twigs fork less often than branches: the MTree source's chances for the two
FIRST = .18  # where along a branch the first twig sits
UNEVEN, ASKEW = .024, 2  # how far a limb strays from its place, as a share of the distance, and from its angle, in degrees

# One slot of the seed function per use; each level and each generation of forks has its own 16.
(WANDER_X, WANDER_Y, WANDER_Z, BREAK, FORK_IF, FORK_AT, FORK_X, FORK_Y, TURN, FORK_Z, LEAF_TURN, STRAY, SKEW, LEAF_ROUND, LEAF_TILT) = range(15)


def build(c):
    tree = c.tree(TREE, "The bare wood of a tree: trunk, branches and twigs that taper, bend and fork, with UVs and a material slot for its bark and points for its leaves.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which tree: how its limbs bend, turn, fork and break.", 42, 0, 1000000)
    c.socket(tree, "Levels", "INPUT", "NodeSocketInt", "Branching levels: 0 is a bare trunk, 1 adds branches, 2 twigs on them, and so on.", 2, 0, 4)
    for name, description, default, low, high in [
        ("Height", "Metres of trunk. The upper branches reach higher.", 8, .5, 40),
        ("Trunk Radius", "Metres, at the ground.", .25, .01, 3),
        ("Taper", "How far limbs narrow towards their tips: 1 as grown wood does, 0 not at all.", 1, 0, 1),
        ("Base", "Where along the trunk the first branch grows, as a share of its height.", .29, 0, .95),
        ("Density", "Branches per metre of trunk.", 2, 0, 20),
        ("Branch Length", "Metres.", 2.7, .1, 20),
        ("Twig Density", "Twigs per metre of branch.", 1.6, 0, 20),
        ("Twig Length", "As a share of the limb they grow on.", .25, .02, 1),
        ("Angle", "Degrees between a limb and the one it grows from.", 45, 0, 120),
        ("Upward Pull", "How far a limb turns upwards per metre. Below 0 it hangs.", .08, -2, 2),
        ("Bend", "How far a limb wanders per metre. 0 grows straight limbs.", .24, 0, 2),
        ("Forks", "How often a branch forks, per metre. A twig forks about a third as often.", .22, 0, 2),
        ("Breaks", "How often a limb is broken off, per metre.", .01, 0, 1),
        ("Detail", "Metres between the rings of a branch. A trunk has more the thinner it is.", 1 / 3, .02, 2),
        ("Foliage Density", "Points for leaves per metre of limb.", LEAFED, 0, 200),
        ("Foliage Radius", "Metres. A limb of any level has points for leaves where it is thinner than this. The last level's limbs have them all along.", LEAFY, 0, 1),
        ("Joints", "How far a limb grows out of the one it sits on. Above 0 the limbs are one surface, stitched and smoothed as Modular Tree does, in full at 1. 0 leaves one plain tube per limb.", 1, 0, 1),
        ("Leaf Size", "Metres from a leaf's stalk to its tip.", LEAF_LONG, .01, 2),
        ("Leaf Width", "How wide a leaf is, as a share of its length.", LEAF_WIDE, .02, 2),
        ("Leaf Tilt", "Degrees a leaf's tip may be raised or lowered from level. 0 lays every leaf flat, facing up.", LEAF_TILTED, 0, 90),
        ("Leaf Turn", "Degrees a leaf may be turned from pointing away from its twig, seen from above. 180 points it any way.", LEAF_TURNED, 0, 180),
    ]:
        c.socket(tree, name, "INPUT", "NodeSocketFloat", description, default, low, high)
    c.socket(tree, "Sides", "INPUT", "NodeSocketInt", "Sides of the trunk. Branches have fewer.", 16, 4, 64)
    c.socket(tree, "Leaves per Point", "INPUT", "NodeSocketInt", "Leaf cards on each point of Foliage, each turned on from the one before. 0 makes none.", 4, 0, 16)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The wood, standing at the origin: one surface where limbs are joined, a closed tube for every other limb. One material slot, Bark, and the UV map UVMap: U goes once round a limb, V along it, as long as the limb is thick round. Point attribute: level, 0 for the trunk.")
    c.socket(tree, "Foliage", "OUTPUT", "NodeSocketGeometry", "Points on the bark of the last level's limbs and of every limb thinner than Foliage Radius, from each limb's foot on. surface_normal is where a leaf points, direction where the limb goes, radius the limb's. away is which way the parent's bark looks at a limb's foot, and zero at every other point.")
    c.socket(tree, "Leaves", "OUTPUT", "NodeSocketGeometry", "Leaf cards on the points of Foliage: flat, of two triangles each, with their stalks on the points. One material slot, Leaf, and the UV map UVMap: U goes across a leaf, V from its stalk to its tip.")
    bark_material, leaf_material = material(BARK, BARK_COLOUR), material(LEAF, LEAF_COLOUR)
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    value = lambda name: c.F(b, source[name])
    detail = value("Detail")

    # The trunk's start: a point with the limb's direction, length and radius, as every limb starts.
    root = b.add("GeometryNodePoints")
    root.inputs["Count"].default_value = 1
    root = b.store(starts(b, root.outputs[0], b.xyz(0, 0, 1), value("Height"), value("Trunk Radius")), "tree_sides", value("Sides"))
    levels = zone(b, value("Levels") + 1, {"Starts": root, "Wood": None, "Foliage": None})
    level = levels.step
    trunk = b.gt(.5, level)
    joints = value("Joints")
    joined = b.gt(joints, 1e-4)
    same = lambda a, k: 1 - b.gt(b.abs(a - k), .5)  # for whole numbers
    nearest = lambda a: b.floor(a + .5)
    dot, cross = (lambda a, other: b.vmath("DOT_PRODUCT", a, other)), (lambda a, other: b.vmath("CROSS_PRODUCT", a, other))
    # Joined limbs have as many sides as the rim of the hole they grow out of, which their parents worked out.
    given = b.add("GeometryNodeAttributeStatistic", data_type="FLOAT", domain="POINT")
    b.feed(given.inputs["Geometry"], levels.inside["Starts"])
    b.feed(given.inputs["Attribute"], b.attribute("tree_sides"))
    sides = b.max(3, b.mix(joined, b.floor(value("Sides") * b.mix(trunk, b.mix(b.gt(level, 1.5), .5625, .5), 1) + .5), c.F(b, given.outputs["Max"])))
    girth = sides * b.sin(math.pi / sides)  # half the way round a ring of that many sides and a radius of 1: pi for a circle

    def between(level, trunk):
        """Metres between a level's rings, so that they divide its limbs' length evenly."""
        long = b.mix(trunk, value("Branch Length") * b.math("POWER", value("Twig Length"), level - 1), value("Height"))
        near = detail * b.mix(trunk, 1, b.min(1, b.max(.05, value("Trunk Radius") * TRUNK_RINGS)))
        return long / b.min(MOST_RINGS, b.max(1, b.floor(long / near + .5)))

    ring = between(level, trunk)
    bend = value("Bend") * b.sqrt(ring) * b.mix(trunk, 1, TRUNK_BEND)
    pull = ring * b.mix(trunk, value("Upward Pull"), TRUNK_PULL)
    parts = b.max(1, b.min(MOST_PARTS, nearest(detail / ring)))  # of a hole in this level's limbs

    # A level's limbs, then their forks, then the forks' forks.
    forks = zone(b, 1 + (1 - trunk) * FORKS, {"Starts": levels.inside["Starts"], "Limbs": None, "Roots": None})
    # Fields that the rest of the level reads too: what comes out of a part in this zone stays in it.
    limb, length, thick = (b.attribute(name) for name in ("tree_limb", "tree_length", "tree_thick"))
    rings, kept, at = b.attribute("tree_rings"), b.attribute("tree_kept"), b.attribute("tree_ring")
    way, radius = b.attribute("tree_way", vector=True), b.attribute("radius")
    with b.part("trees.Limbs", "A level's limbs as rows of rings, from the points they start at."):
        slot = lambda use: (level * (FORKS + 1) + forks.step) * 16 + use
        begun = b.store(forks.inside["Starts"], "tree_limb", b.index(), "INT")
        whole = b.min(MOST_RINGS, b.max(1, b.floor(length / ring + .5)))
        # A limb is broken where the first of its rings is, which has a geometric distribution.
        sound = b.math("LOGARITHM", b.max(b.seeded(0, 1, slot(BREAK), limb), 1e-7), math.e) / b.math("LOGARITHM", 1 - b.max(1e-6, b.min(.99, value("Breaks") * ring)), math.e)
        begun = b.store(begun, "tree_rings", whole)
        # Modular Tree draws at every ring whether the limb ends there, the first included: a broken limb keeps one ring's
        # distance at least.
        begun = b.store(begun, "tree_kept", b.mix(trunk, b.min(whole, 1 + b.floor(sound)), whole))
        # A fork goes on narrowing as the limb it split from does: `grown` of the rings that limb `tapers` over lie before it.
        forked = b.gt(forks.step, .5)
        grown, tapers = b.attribute("tree_grown") * forked, b.mix(forked, rings, b.attribute("tree_span"))
        row = b.add("GeometryNodeDuplicateElements", domain="POINT")
        b.feed(row.inputs["Geometry"], begun)
        b.feed(row.inputs["Amount"], kept + 1)
        points = b.store(row.outputs["Geometry"], "tree_ring", c.F(b, row.outputs["Duplicate Index"]))
        each = limb * (MOST_RINGS + 1) + at
        wander = b.xyz(*(b.seeded(-1, 1, slot(use), each) for use in (WANDER_X, WANDER_Y, WANDER_Z))) * bend
        points = b.store(points, "tree_way", b.vmath("NORMALIZE", way + before(b, wander, limb) + b.xyz(0, 0, at * pull)), "FLOAT_VECTOR")
        drawn = way * (b.attribute("tree_sunk") * b.gt(.5, at))
        points = b.set_position(points, b.position() + before(b, way * ring, limb) - drawn)
        # The trunk narrows fast above its foot and then slowly, a branch evenly from its first ring outside its parent. A
        # fork starts as thick as it is given and goes on from there by the law of the limb it split from.
        even = lambda ring: 1 - (1 - TIP) * (grown + b.mix(forked, b.max(ring, 1), ring)) / tapers
        law = lambda ring: thick * b.mix(value("Taper"), 1, b.mix(trunk, even(ring), 1 - (1 - TRUNK_TIP) * (ring / rings) ** TRUNK_TAPER))
        thick_at = lambda ring: b.max(THINNEST, b.mix(forked * b.gt(.5, ring), law(ring), b.attribute("tree_foot")))
        points = b.store(points, "radius", thick_at(at))
        # With joints a limb has one more ring, where it starts on its parent's bark: Modular Tree's first circle of a side
        # branch. A limb that stays a plain tube has it too, so that every ring after it is as far along as it says.
        on_bark_too = joined * b.gt(b.attribute("tree_sunk"), 1e-6)
        # The bark's V, as Modular Tree's mesher counts it: it goes on from the parent's where the limb starts, and grows
        # by a ring's distance over the girth there, so a texture is as long on the bark as it is wide. Other than Modular
        # Tree's, the girth is that of the middle between two rings, of a ring with corners and not of a circle, and has no
        # millimetre added. The ring on the bark is as thick as the limb is at its start, which the first step counts
        # from. A limb's hidden start inside its parent lies before its V.
        from_ = b.mix(b.gt(.5, at) * on_bark_too, thick_at(at), b.max(THINNEST, thick))
        grows = ring / (girth * (from_ + thick_at(at + 1)))
        points = b.store(points, "tree_v", b.attribute("tree_v0") + before(b, grows, limb) - b.gt(.5, at) * b.attribute("tree_sunk") / (girth * 2 * thick_at(0)))
        onto = b.add("GeometryNodeDuplicateElements", domain="POINT")
        b.feed(onto.inputs["Geometry"], begun)
        b.feed(onto.inputs["Selection"], on_bark_too)
        rim = b.store(b.store(b.store(onto.outputs["Geometry"], "tree_ring", .5), "radius", b.max(THINNEST, thick)), "tree_v", b.attribute("tree_v0"))
        curves = b.add("GeometryNodePointsToCurves")
        b.feed(curves.inputs["Points"], join(b, points, rim))
        b.feed(curves.inputs["Curve Group ID"], limb)
        b.feed(curves.inputs["Weight"], at)
        forks.out("Limbs", join(b, forks.inside["Limbs"], curves.outputs[0]))
        forks.out("Roots", join(b, forks.inside["Roots"], begun))
    # Forks, as Modular Tree's BranchFunction splits a limb (grow_node_once and get_split_direction, ported under the
    # licence above). Every ring that grows another may split, with the same chance per metre. The split starts
    # somewhere between that ring and the next and is as long as the limb has left from the next ring on.
    with b.part("trees.Forks", "Where limbs split, and the starts of what splits off."):
        split = b.gt(value("Forks") * ring * b.mix(b.gt(level, 1.5), 1, TWIG_FORKS), b.seeded(0, 1, slot(FORK_IF), each)) * b.gt(kept - 1.5, at)
        chosen = b.add("GeometryNodeSeparateGeometry", domain="POINT")
        b.feed(chosen.inputs["Geometry"], points)
        b.feed(chosen.inputs["Selection"], split)
        on = b.seeded(0, 1, slot(FORK_AT), each)
        # A limb's first ring lies back inside its parent, so what splits off before the second starts from the bark on.
        fresh = b.set_position(chosen.outputs["Selection"], b.position() + way * (on * ring + b.attribute("tree_sunk") * b.gt(.5, at)))
        # Its direction: a random vector across the limb, a little upwards, with half of what it rises or falls in the
        # limb's own upright plane taken out, kept from pointing at the ground the nearer that is, and then the middle
        # between that and the limb's direction. The vector is not of length 1, so the angle varies from none to about 60°.
        up, height = b.xyz(0, 0, 1), b.split(b.position())[2]
        across = cross(b.xyz(*(b.seeded(-1, 1, slot(use), each) for use in (FORK_X, FORK_Y, FORK_Z))), way) + up * (SPLIT_UP * SPLIT_FLAT)
        upright = b.vmath("NORMALIZE", cross(cross(up, way), way))
        across = across - upright * (dot(across, upright) * SPLIT_FLAT)
        across = across - up * (b.min(b.split(across)[2], 0) * 2 / (2 + b.max(height, 0)))
        aside = b.vmath("NORMALIZE", b.mix(SPLIT_ANGLE / 90, way, across))
        # It is 0.9 times as thick as the ring it leaves, and narrows as 0.9 of the limb does from the ring after the
        # next on. Where the limb is thinner than that by the place it starts, it starts thinner, inside the limb.
        # That and where its bark's V starts are worked out from the limb's own values, so they are stored before the
        # fork's take their place.
        fresh = b.store(fresh, "tree_foot", b.min(radius * SPLIT, (radius - (radius - thick_at(at + 1)) * on) * FORK))
        fresh = b.store(fresh, "tree_v0", b.attribute("tree_v") + on * grows)
        fresh = starts(b, fresh, aside, (rings - at - 1) * ring, thick * SPLIT, grown=grown + at + 1, span=tapers, foot=b.attribute("tree_foot"))
        forks.out("Starts", b.store(fresh, "tree_join", 0))  # a fork starts inside its own wood
    limbs, roots = forks.result["Limbs"], forks.result["Roots"]

    with b.part("trees.Rings", "What the joints and the tubes need of every ring."):
        # What the joints need of every ring: how far the smoothing draws it in, how wide it is before that, and the frame
        # its tube is laid out in.
        stitched = b.attribute("tree_join")
        # Modular Tree's smooth amount: a ring's radius against the distance to the next ring.
        eases = b.min(1, radius / ring)
        # A limb's first ring keeps its place when it stands free, and moves with its parent's when it is the rim of a hole.
        ease = b.mix(b.gt(.25, at), eases, stitched * b.attribute("tree_h_ease"))
        ease = b.mix(stitched * same(at * 2, 1), ease, b.min(1, radius / b.max(1e-4, b.attribute("tree_h_far"))))
        # One pass draws a ring of n sides in by half of (1 - cos(tau / n)) of that, so a ring that moves starts that much wider
        # and ends as thick as it is meant to be.
        wide = radius * b.math("POWER", 1 - eases * joints * b.gt(at, .25) * (1 - b.cos(math.tau / sides)) / 2, -SMOOTH_PASSES)
        tangent = c.V(b, b.add("GeometryNodeInputTangent").outputs[0])
        spline, head = b.add("GeometryNodeCurveOfPoint"), b.add("GeometryNodePointsOfCurve")
        b.feed(head.inputs["Curve Index"], spline.outputs["Curve Index"])

        def at_start(field):
            made = b.add("GeometryNodeFieldAtIndex", data_type="FLOAT_VECTOR", domain="POINT")
            b.feed(made.inputs["Index"], head.outputs["Point Index"])
            b.feed(made.inputs["Value"], field)
            return c.V(b, made.outputs["Value"])

        for name, field, kind in (
            ("tree_wide", wide, "FLOAT"), ("tree_ease", ease, "FLOAT"), ("tree_curve", c.F(b, spline.outputs["Curve Index"]), "FLOAT"),
            ("tree_c", b.position(), "FLOAT_VECTOR"), ("tree_n", b.normal(), "FLOAT_VECTOR"), ("tree_t", tangent, "FLOAT_VECTOR"),
            ("tree_n0", at_start(b.normal()), "FLOAT_VECTOR"), ("tree_t0", at_start(tangent), "FLOAT_VECTOR"),
        ):
            limbs = b.store(limbs, name, field, kind)

    with b.part("trees.Tubes", "The tubes, and the rim of the hole each joined limb grows out of."):
        # The tubes. Their profile's radius is the limb's. Side k of a ring lies at k of `sides` of a turn from the ring's
        # normal towards tangent x normal, as Curve to Mesh lays it.
        profile = b.add("GeometryNodeCurvePrimitiveCircle", mode="RADIUS")
        b.feed(profile.inputs["Resolution"], sides)
        profile.inputs["Radius"].default_value = 1
        tube = b.add("GeometryNodeCurveToMesh")
        b.feed(tube.inputs["Curve"], limbs)
        b.feed(tube.inputs["Profile Curve"], b.store(profile.outputs[0], "tree_side", b.index()))
        b.feed(tube.inputs["Scale"], b.attribute("tree_wide"))
        tube.inputs["Fill Caps"].default_value = True

        # A joined limb's first ring is the rim of its hole: the points of two of its parent's rings, along the lower one and
        # back along the upper. Its ring on the bark has the rim's shape at the limb's own radius.
        hole = lambda name, vector=True: b.attribute("tree_h_" + name, vector)
        h_span, h_tall, h_step, h_begin = hole("n", False), hole("m", False), hole("step", False), hole("a", False)
        h_rims = [tuple(hole(name + str(number_)) for name in "cxy") for number_ in range(MOST_PARTS + 1)]
        clamp = lambda a, low, high: b.max(low, b.min(high, a))

        def ring_of(up):
            chosen = h_rims[0]
            for number_ in range(1, MOST_PARTS + 1):
                chosen = tuple(b.mix(b.gt(up, number_ - .5), one, other) for one, other in zip(chosen, h_rims[number_]))
            return chosen

        def rim_at(place):
            """The rim's point number `place`: along the lowest ring, up the far side, back along the highest, and down."""
            middle_, along_, across_ = ring_of(b.min(clamp(place - h_span, 0, h_tall), clamp((h_span + h_tall) * 2 - place, 0, h_tall)))
            angle = h_begin + b.min(clamp(place, 0, h_span), clamp(h_span * 2 + h_tall - place, 0, h_span)) * h_step
            return middle_ + along_ * b.cos(angle) + across_ * b.sin(angle)

        # The middle of the rim's lowest and highest points.
        drawn_in = b.sin((h_span + 1) * h_step / 2) / ((h_span + 1) * b.max(1e-6, b.sin(h_step / 2)))
        middle = lambda rim_: rim_[0] + (rim_[1] * b.cos(h_begin + h_span * h_step / 2) + rim_[2] * b.sin(h_begin + h_span * h_step / 2)) * drawn_in
        centre = (middle(h_rims[0]) + middle(ring_of(h_tall))) * .5
        # The side of the tube that looks at the rim's first point is laid on it, and the others follow round.
        across, forward = b.attribute("tree_n0", vector=True), b.attribute("tree_t0", vector=True)
        lead = rim_at(0) - centre
        turn_ = nearest(b.atan2(dot(lead, cross(forward, across)), dot(lead, across)) / (math.tau / sides))
        place = b.modulo(b.attribute("tree_side") - turn_, sides)
        laid = rim_at(place)
        # The ring on the bark lies flat on it, each point towards its point of the rim. Modular Tree draws the rim's points
        # in to the limb's radius, which gives a round ring for a hole as wide as tall and two heaps of points for the long
        # hole in a thin limb. This is a round ring for both: the first points of the rim are below, and the others follow.
        upwards = b.vmath("NORMALIZE", cross(h_rims[0][1], h_rims[0][2]))
        outwards_ = b.vmath("NORMALIZE", h_rims[0][1] * b.cos(h_begin + h_span * h_step / 2) + h_rims[0][2] * b.sin(h_begin + h_span * h_step / 2))
        facing = (place - h_span / 2) * (math.tau / sides) - math.pi / 2
        on_bark = b.attribute("tree_c", vector=True) + (cross(upwards, outwards_) * b.cos(facing) + upwards * b.sin(facing)) * b.attribute("tree_thick")

    with b.part("trees.Bark", "The bark's UVs and material, and the first rings laid on their rims."):
        # The bark's UVs, laid out as Modular Tree's mesher lays them (add_circle, bridge_circles, add_child_base_uvs). U
        # goes once round a limb, from the side its rings start at, where the seam is: a face that closes the ring has
        # side 0 beside the last side, and takes 1 there. V is the limb's.
        def of_face(field):
            made = b.add("GeometryNodeFieldOnDomain", data_type="FLOAT", domain="FACE")
            b.feed(made.inputs["Value"], field)
            return c.F(b, made.outputs["Value"])

        side, bark_v = b.attribute("tree_side"), b.attribute("tree_v")
        u, v = (side + b.gt(of_face(side) - side, .75) * sides) / sides, bark_v
        # An end of a tube is a disc as wide in the texture as the limb is thick, mirrored at the start, which looks back.
        end, about = b.gt(.1, b.abs(at - of_face(at))), side * (math.tau / sides)
        u, v = b.mix(end, u, .5 + b.cos(about) / (girth * 2)), b.mix(end, v, bark_v + b.sin(about) * b.mix(b.gt(.25, at), 1, -1) / (girth * 2))
        # Between the rim of its hole and its ring on the bark a joined limb has a patch of its parent's bark: the rim
        # keeps the parent's UVs, so no seam runs round the hole, and the ring on the bark is a circle inside the hole.
        # The seam is that ring, where the limb's own bark starts. Modular Tree's circle is in the hole's middle and 0.6
        # of its smaller side wide. This one is where the limb stands in its hole and as wide as the limb, as far as the
        # hole has room.
        h_v = [hole("v" + str(number_), False) for number_ in range(MOST_PARTS + 1)]

        def v_of(up):
            chosen = h_v[0]
            for number_ in range(1, MOST_PARTS + 1):
                chosen = b.mix(b.gt(up, number_ - .5), chosen, h_v[number_])
            return chosen

        rim_u = (h_begin + b.min(clamp(place, 0, h_span), clamp(h_span * 2 + h_tall - place, 0, h_span)) * h_step) / math.tau
        rim_v = v_of(b.min(clamp(place - h_span, 0, h_tall), clamp((h_span + h_tall) * 2 - place, 0, h_tall)))
        wide_, tall_ = h_span * h_step / math.tau, v_of(h_tall) - h_v[0]
        reach = b.min(b.attribute("tree_thick") / b.max(1e-6, hole("round", False)), b.min(wide_, tall_) * (PATCH / 2))
        stands_u = clamp(hole("u", False), h_begin / math.tau + reach / PATCH, h_begin / math.tau + wide_ - reach / PATCH)
        stands_v = clamp(b.attribute("tree_v0"), h_v[0] + reach / PATCH, h_v[0] + tall_ - reach / PATCH)
        # Each of its points lies towards its point of the rim, so that no face of the patch turns over.
        towards = b.vmath("NORMALIZE", b.xyz(rim_u - stands_u, rim_v - stands_v, 0)) * reach
        on_rim, patch = b.gt(.25, at), stitched * (1 - end) * b.gt(.4, of_face(at))
        u = b.mix(patch, u, b.mix(on_rim, stands_u + b.split(towards)[0], rim_u))
        v = b.mix(patch, v, b.mix(on_rim, stands_v + b.split(towards)[1], rim_v))
        # Every tube gets the slot here: joined first and painted after, the wood would keep an empty slot beside it.
        paint = b.add("GeometryNodeSetMaterial")
        b.feed(paint.inputs["Geometry"], tube.outputs["Mesh"])
        paint.inputs["Material"].default_value = bark_material
        skinned = b.store(paint.outputs["Geometry"], UV, b.xyz(u, v, 0), "FLOAT2", "CORNER")
        placed = b.set_position(skinned, b.mix(stitched * b.gt(.25, at), b.mix(stitched * same(at * 2, 1), b.position(), on_bark), laid))

    with b.part("trees.Next Limbs", "Where the next level's limbs start."):
        # The next level's starts. A fork has its twigs as any limb has, from the same share of its own length on, and so
        # has a broken limb of what is left of it: Modular Tree places them on every limb by its length (get_origins).
        # It grows none on a ring's distance that nothing grows on from: the trunk's last, and a broken limb's last.
        slot = lambda use: (level * (FORKS + 1)) * 16 + use
        gap = 1 / b.max(1e-3, b.mix(trunk, value("Twig Density"), value("Density")))
        first = b.max(trunk * thick * CHILD * 2, kept * ring * b.mix(trunk, FIRST, value("Base")))
        count = b.math("CEIL", (b.min(kept - b.gt(rings - .5, kept), rings - trunk) * ring - first) / gap) * b.gt(b.mix(trunk, value("Twig Density"), value("Density")), 1e-3)
        children, number, found, far = spread(c, b, limbs, roots, first, gap, count, MOST_LIMBS, ring, lambda each: b.seeded(-UNEVEN, UNEVEN, slot(STRAY), each) * gap)
        # A limb is measured from its parent's bark. Its first ring is drawn back from there onto the parent's axis, or as
        # far as it stays above the trunk's foot.
        here = b.attribute("tree_way", vector=True)
        angle, turn = b.math("RADIANS", value("Angle") + b.seeded(-ASKEW, ASKEW, slot(SKEW))), b.seeded(0, math.tau, slot(TURN), found) + number * GOLDEN
        bark = b.attribute("radius")
        outwards = turned(b, here, math.pi / 2, turn)
        children = b.set_position(children, b.position() + outwards * bark)

    with b.part("trees.Hole Rings", "The rings of its parent that the hole of each limb lies between."):
        # The hole a joined limb grows out of, as Modular Tree cuts it: between rings of its parent round where it starts,
        # as many faces wide as cover the limb. Modular Tree's rings are a branch's distance apart on the trunk too, so
        # where ours are closer the hole is that many of them tall. The limb has as many sides as the rim has points.
        part = nearest(far / ring - parts / 2)
        step = math.tau / sides
        span = b.max(1, b.min(b.floor(sides / 2) - 1, nearest(2 * math.asin(CHILD) / step) + 1))

        def ring_at(metres):
            """A ring of the parent: its middle, and its two axes as long as it is wide."""
            got = lambda kind, field, output="Value": along(b, limbs, metres, kind, field, output)
            normal, tangent = (b.vmath("NORMALIZE", c.V(b, got("FLOAT_VECTOR", b.attribute("tree_" + name, vector=True)))) for name in "nt")
            width = c.F(b, got("FLOAT", b.attribute("tree_wide")))
            return c.V(b, got("FLOAT", b.attribute("radius"), "Position")), normal * width, cross(tangent, normal) * width

        rims = [ring_at((part + b.min(number_, parts)) * ring) for number_ in range(MOST_PARTS + 1)]
    with b.part("trees.Holes", "Where each limb's hole is cut, and which limbs are joined."):
        faces_ = b.atan2(dot(outwards, rims[0][2]), dot(outwards, rims[0][1]))  # the way round its parent that the limb looks
        begin = nearest(faces_ / step - span / 2) * step
        # A limb is joined where all the hole's rings are there, the wood is thick enough to tell its points apart, and no
        # limb before it on the same parent has a hole that overlaps. None is joined at a limb's first ring, which is not a
        # plain ring, nor on the last level, which grows nothing. The others stay plain tubes.
        def before_it(field, back):
            made = b.add("GeometryNodeFieldAtIndex", data_type="FLOAT", domain="POINT")
            b.feed(made.inputs["Index"], b.max(0, b.index() - back))
            b.feed(made.inputs["Value"], field)
            return c.F(b, made.outputs["Value"])

        column, crowded = begin / step, 0
        for back in range(1, CHECKED + 1):
            round_ = b.abs(b.modulo(before_it(column, back) - column + sides / 2, sides) - sides / 2)
            overlaps = b.gt(b.index(), back - .5) * same(before_it(found, back), found) * b.gt(parts - .5, b.abs(before_it(part, back) - part)) * b.gt(span - .5, round_)
            crowded = b.max(crowded, overlaps)
        join_ = (joined * b.gt(value("Levels") - .5, level) * b.gt(part, .5) * b.gt(b.attribute("tree_kept") - parts + .5, part) * (1 - crowded)
                 * b.gt(bark, THIN) * b.gt(gap * CHECKED, parts * ring))
    with b.part("trees.Hole Fields", "What a limb needs to know of its hole."):
        for name, field, kind in (
            ("tree_join", join_, "FLOAT"), ("tree_sides", (span + parts) * 2, "FLOAT"), ("tree_h_n", span, "FLOAT"), ("tree_h_m", parts, "FLOAT"),
            ("tree_h_step", step, "FLOAT"), ("tree_h_a", begin, "FLOAT"),
            ("tree_h_ease", b.min(1, bark / ring), "FLOAT"), ("tree_h_far", ring, "FLOAT"),
            ("tree_h_u", faces_ / math.tau, "FLOAT"), ("tree_h_round", girth * 2 * bark, "FLOAT"),
            ("tree_v0", c.F(b, along(b, limbs, far, "FLOAT", b.attribute("tree_v"), "Value")), "FLOAT"),
            *((f"tree_h_v{number_}", c.F(b, along(b, limbs, (part + b.min(number_, parts)) * ring, "FLOAT", b.attribute("tree_v"), "Value")), "FLOAT") for number_ in range(MOST_PARTS + 1)),
            *((f"tree_h_{name}{number_}", rim_[index], "FLOAT_VECTOR") for number_, rim_ in enumerate(rims) for index, name in enumerate("cxy")),
        ):
            children = b.store(children, name, field, kind)

    with b.part("trees.Cut", "The tubes without the faces under joined limbs."):
        # Leave out the faces of this level's tubes under the joined limbs, and the caps of its own joined limbs. Every
        # face of a hole gets a point at its middle, and a face of the tubes with such a point at its own middle is one.
        taken = b.add("GeometryNodeSeparateGeometry", domain="POINT")
        b.feed(taken.inputs["Geometry"], children)
        b.feed(taken.inputs["Selection"], b.gt(b.attribute("tree_join"), .5))
        marks = b.add("GeometryNodeDuplicateElements", domain="POINT")
        b.feed(marks.inputs["Geometry"], taken.outputs["Selection"])
        b.feed(marks.inputs["Amount"], h_span * h_tall)
        which = c.F(b, marks.outputs["Duplicate Index"])
        up = b.floor((which + .5) / b.max(1, h_span))
        over = which - up * h_span

        def corner(up_, over_):
            middle_, along_, across_ = ring_of(up_)
            return middle_ + along_ * b.cos(h_begin + over_ * h_step) + across_ * b.sin(h_begin + over_ * h_step)

        marked = b.set_position(marks.outputs["Geometry"], (corner(up, over) + corner(up, over + 1) + corner(up + 1, over) + corner(up + 1, over + 1)) * .25)
        middles = b.add("GeometryNodeProximity", target_element="POINTS")
        b.feed(middles.inputs["Geometry"], marked)
        in_hole = c.F(b, middles.outputs["Is Valid"]) * b.gt(WELD, c.F(b, middles.outputs["Distance"]))
        cut = b.store(placed, "tree_cut", b.max(in_hole, b.gt(stitched, .5) * b.gt(.01, at)), "FLOAT", "FACE")
        # The points round what is left out become one with the points laid on them.
        cut = b.store(cut, "tree_weld", b.gt(b.attribute("tree_cut"), 1e-4))
        left_out = b.add("GeometryNodeDeleteGeometry", domain="FACE")
        b.feed(left_out.inputs["Geometry"], cut)
        b.feed(left_out.inputs["Selection"], b.gt(b.attribute("tree_cut"), .5))
        # Without joints the tubes leave as they are.
        made = b.add("GeometryNodeSwitch", input_type="GEOMETRY")
        b.feed(made.inputs["Switch"], joined)
        b.feed(made.inputs["False"], skinned)
        b.feed(made.inputs["True"], left_out.outputs["Geometry"])
        levels.out("Wood", join(b, levels.inside["Wood"], b.store(made.outputs["Output"], "level", level, "INT")))

    with b.part("trees.Next Starts", "The next level's starts, with their direction, length and radius."):
        sunk = b.min(bark / b.max(.3, b.sin(angle)), b.max(0, far - trunk * bark * CHILD * b.sin(angle)) / b.max(.1, b.cos(angle)))
        next_length = value("Branch Length") * b.math("POWER", value("Twig Length"), level)
        children = starts(b, children, turned(b, here, angle, turn), next_length, b.attribute("radius") * CHILD, sunk, out=outwards)
        levels.out("Starts", children)

    # Points for leaves: all along the last level's limbs and where a limb of another level is thin enough, which is
    # where the MTree source has its leaves. Turned like the twigs, on the bark.
    #
    # A limb's row of points starts at its foot. The MTree source has leaves on every ring of Modular Tree's basic
    # mesher, and a limb's first ring there is where the limb starts: on its parent's axis, inside the parent's wood
    # (BasicMesher::get_splines_rec). So the oracle's twig of 0.69 m has four rings with leaves, and its first leaves
    # start in the middle of the branch. Here the first point is where the limb comes out of its parent's bark, on the
    # side of the limb that looks away from the parent, and `away` says which way that is. A fork starts inside the
    # limb it splits from, wherever that limb's bark is, and the trunk on the ground: their rows start half a distance
    # along, as every row did before (#1338).
    with b.part("trees.Foliage", "Points for leaves on a level's limbs."):
        leaf_gap = 1 / b.max(1e-3, value("Foliage Density"))
        leaf_first = (1 - b.gt(b.attribute("tree_sunk"), 1e-6)) * (leaf_gap * .5)
        # Less a thousandth, so that a limb a whole number of distances long has no point at its very tip.
        leaf_count = b.math("CEIL", (kept * ring - leaf_first) / leaf_gap - 1e-3) * b.gt(value("Foliage Density"), 1e-3)
        spots, nth, of_limb, _ = spread(c, b, limbs, roots, leaf_first, leaf_gap, leaf_count, MOST_LEAVES, ring)
        leafy = b.add("GeometryNodeSeparateGeometry", domain="POINT")
        b.feed(leafy.inputs["Geometry"], spots)
        b.feed(leafy.inputs["Selection"], b.max(b.gt(level, value("Levels") - .5), b.gt(value("Foliage Radius"), b.attribute("radius"))))
        bark_looks = b.attribute("tree_out", vector=True)
        clear = bark_looks - here * dot(bark_looks, here)  # away from the parent and across the limb
        at_foot = b.gt(.5, nth) * b.gt(b.attribute("tree_sunk"), 1e-6) * b.gt(b.vmath("LENGTH", clear), 1e-3)
        outward = b.mix(at_foot, turned(b, here, math.radians(50), b.seeded(0, math.tau, 1000 + LEAF_TURN, of_limb) + nth * GOLDEN),
                        here * math.cos(math.radians(50)) + b.vmath("NORMALIZE", clear) * math.sin(math.radians(50)))
        spots = b.store(leafy.outputs["Selection"], "surface_normal", outward, "FLOAT_VECTOR")
        spots = b.store(spots, "away", bark_looks * at_foot, "FLOAT_VECTOR")
        spots = b.store(spots, "direction", here, "FLOAT_VECTOR")
        outward = b.attribute("surface_normal", vector=True)
        flat = b.vmath("NORMALIZE", outward - here * b.vmath("DOT_PRODUCT", outward, here))
        levels.out("Foliage", join(b, levels.inside["Foliage"], b.set_position(spots, b.position() + flat * b.attribute("radius"))))
    leaves = levels.result["Foliage"]

    # Leaf cards: as many on each point as are asked for, each one face with its stalk on the point. It is laid as the
    # MTree source lays its leaves (adapters/blender/world_sources.py), which it is measured against: its tip raised
    # or lowered from level, its width level, pointing some way round. The first card of a point starts from where
    # the point's surface_normal looks, seen from above, and each further one from the golden angle on.
    with b.part("trees.Leaf Cards", "Leaf cards on the points for leaves."):
        many = b.add("GeometryNodeDuplicateElements", domain="POINT")
        b.feed(many.inputs["Geometry"], leaves)
        b.feed(many.inputs["Amount"], source["Leaves per Point"])
        looks = b.split(b.attribute("surface_normal", vector=True))
        about = b.atan2(looks[1], looks[0]) + c.F(b, many.outputs["Duplicate Index"]) * GOLDEN + b.seeded(-1, 1, 1000 + LEAF_ROUND) * b.math("RADIANS", value("Leaf Turn"))
        raised = b.seeded(-1, 1, 1000 + LEAF_TILT) * b.math("RADIANS", value("Leaf Tilt"))
        # At a limb's foot a card that would point into the parent's wood is turned to point away from it: seen from above
        # it is mirrored in the bark, and its tip is raised where the bark looks up and lowered where it looks down. Its
        # tilt and its width stay as they were drawn. From stalk to tip it then never comes nearer the parent's axis.
        away = b.split(b.attribute("away", vector=True))
        level_part = b.sqrt(away[0] * away[0] + away[1] * away[1])
        from_bark = [part / b.max(level_part, 1e-6) for part in away[:2]]
        heading = [b.cos(about), b.sin(about)]
        into = b.min(0, heading[0] * from_bark[0] + heading[1] * from_bark[1]) * 2 * b.gt(level_part, 1e-3)
        heading = [part - into * normal for part, normal in zip(heading, from_bark)]
        raised = b.mix(b.gt(b.abs(away[2]), 1e-3), raised, b.abs(raised) * b.math("SIGN", away[2]))
        lies = b.add("FunctionNodeAxesToRotation", primary_axis="Y", secondary_axis="X")
        b.feed(lies.inputs["Primary Axis"], b.xyz(heading[0] * b.cos(raised), heading[1] * b.cos(raised), b.sin(raised)))  # from stalk to tip
        b.feed(lies.inputs["Secondary Axis"], b.xyz(heading[1], -heading[0], 0))  # across, so that its face looks up
        # The card: one square face with the whole texture on it, its stalk's edge at the origin and its tip along +Y.
        card = b.add("GeometryNodeMeshGrid")
        for name, amount in (("Size X", 1), ("Size Y", 1), ("Vertices X", 2), ("Vertices Y", 2)):
            card.inputs[name].default_value = amount
        # A grid comes with one empty slot, which the leaf's material takes: set as another, it would stand beside it.
        green = b.add("GeometryNodeReplaceMaterial")
        b.feed(green.inputs["Geometry"], b.set_position(b.store(card.outputs["Mesh"], UV, c.V(b, card.outputs["UV Map"]), "FLOAT2", "CORNER"), b.position() + b.xyz(0, .5, 0)))
        green.inputs["New"].default_value = leaf_material
        on = b.add("GeometryNodeInstanceOnPoints")
        b.feed(on.inputs["Points"], many.outputs["Geometry"])
        b.feed(on.inputs["Instance"], green.outputs["Geometry"])
        b.feed(on.inputs["Rotation"], lies.outputs["Rotation"])
        b.feed(on.inputs["Scale"], b.xyz(value("Leaf Size") * value("Leaf Width"), value("Leaf Size"), 1))
        cards = b.add("GeometryNodeRealizeInstances")
        b.feed(cards.inputs["Geometry"], on.outputs["Instances"])
        # A card keeps nothing of its point but its place.
        cards = cards.outputs["Geometry"]
        for name in ("surface_normal", "away", "direction", "radius"):
            bare = b.add("GeometryNodeRemoveAttribute")
            b.feed(bare.inputs["Geometry"], cards)
            bare.inputs["Name"].default_value = name
            cards = bare.outputs["Geometry"]

    with b.part("trees.Smoothing", "Joined limbs welded to their holes and smoothed."):
        # Joined: a limb's first ring and the rim of its hole become the same points, and Modular Tree's passes of smoothing
        # draw every point towards the middle of its neighbours, by its ease. The mean over a point's edges of both their
        # ends is the point plus that middle.
        weld = b.add("GeometryNodeMergeByDistance")
        b.feed(weld.inputs["Geometry"], levels.result["Wood"])
        b.feed(weld.inputs["Selection"], b.gt(b.attribute("tree_weld"), .5))
        weld.inputs["Distance"].default_value = WELD
        passes = zone(b, joined * SMOOTH_PASSES, {"Wood": weld.outputs["Geometry"]})
        ends, both = b.add("GeometryNodeInputMeshEdgeVertices"), b.add("GeometryNodeFieldOnDomain", data_type="FLOAT_VECTOR", domain="EDGE")
        b.feed(both.inputs["Value"], c.V(b, ends.outputs["Position 1"]) + c.V(b, ends.outputs["Position 2"]))
        passes.out("Wood", b.set_position(passes.inside["Wood"], b.mix(b.attribute("tree_ease") * joints, b.position(), c.V(b, both.outputs["Value"]) - b.position())))
        wood = b.add("GeometryNodeSwitch", input_type="GEOMETRY")
        b.feed(wood.inputs["Switch"], joined)
        b.feed(wood.inputs["False"], levels.result["Wood"])
        b.feed(wood.inputs["True"], passes.result["Wood"])
        smooth = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
        b.feed(smooth.inputs["Geometry"], clean(b, wood.outputs["Output"]))
    out = b.add("NodeGroupOutput")
    b.feed(out.inputs["Mesh"], smooth.outputs["Geometry"])
    b.feed(out.inputs["Foliage"], clean(b, leaves))
    b.feed(out.inputs["Leaves"], clean(b, cards))
    return {TREE: tree}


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


def starts(b, points, way, length, thick, sunk=0, grown=0, span=0, foot=0, out=None):
    """Points that limbs start at. A fork also says how many rings of how many its limb has grown, and how thick its
    own first ring is. A limb on its parent's bark says which way the bark looks there, `out`: it is stored first,
    while the point still has its parent's direction, which it is worked out from."""
    for name, field, kind in (("tree_out", b.xyz(0, 0, 0) if out is None else out, "FLOAT_VECTOR"),
                              ("tree_length", length, "FLOAT"), ("tree_thick", thick, "FLOAT"), ("tree_sunk", sunk, "FLOAT"), ("tree_way", way, "FLOAT_VECTOR"),
                              ("tree_grown", grown, "FLOAT"), ("tree_span", span, "FLOAT"), ("tree_foot", foot, "FLOAT")):
        points = b.store(points, name, field, kind)
    return points


def material(name, rgb):
    """A material of one plain colour, for a slot."""
    made = bpy.data.materials.new(name)
    made.diffuse_color = (*rgb, 1)
    if made.node_tree:
        shader = made.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = made.diffuse_color
        shader.inputs["Roughness"].default_value = .8
    return made


def before(b, field, group):
    """The sum of a number or a vector over the rings before this one."""
    made = b.add("GeometryNodeAccumulateField", data_type="FLOAT_VECTOR" if type(field).__name__ == "V" else "FLOAT", domain="POINT")
    b.feed(made.inputs["Value"], field)
    b.feed(made.inputs["Group ID"], group)
    return type(field)(b, made.outputs["Trailing"])


def turned(b, way, angle, turn):
    """A direction at `angle` to `way`, `turn` round it from the horizontal."""
    upright = b.gt(b.abs(b.split(way)[2]), .95)
    side = b.vmath("NORMALIZE", b.vmath("CROSS_PRODUCT", b.xyz(upright, 0, 1 - upright), way))
    other = b.vmath("CROSS_PRODUCT", way, side)
    return way * b.cos(angle) + (side * b.cos(turn) + other * b.sin(turn)) * b.sin(angle)


def spread(c, b, limbs, roots, first, gap, count, most, ring, stray=lambda each: 0):
    """Points along every limb, `gap` apart from `first` on: them, their number on the limb, the limb and the metres
    along it. They take the limb's direction, and the radius of the ring before them."""
    roots = b.store(b.store(roots, "tree_limb", b.index(), "INT"), "tree_first", first)
    row = b.add("GeometryNodeDuplicateElements", domain="POINT")
    b.feed(row.inputs["Geometry"], roots)
    size = b.add("GeometryNodeAttributeDomainSize", component="POINTCLOUD")
    b.feed(size.inputs["Geometry"], roots)
    b.feed(row.inputs["Amount"], b.max(0, b.min(count, b.floor(most / b.max(1, c.F(b, size.outputs["Point Count"]))))))
    points = b.store(row.outputs["Geometry"], "tree_number", c.F(b, row.outputs["Duplicate Index"]))
    number, limb = b.attribute("tree_number"), b.attribute("tree_limb")
    far = b.max(0, b.attribute("tree_first") + number * gap + stray(b.index()))

    sample = lambda metres, kind, field, output: along(b, limbs, metres, kind, field, output)
    points = b.store(points, "tree_far", far)
    far = b.attribute("tree_far")
    ringed = b.floor(far / ring + 1e-3) * ring
    points = b.store(points, "radius", c.F(b, sample(ringed, "FLOAT", b.attribute("radius"), "Value")))
    points = b.store(points, "tree_way", b.vmath("NORMALIZE", c.V(b, sample(ringed + ring * .5, "FLOAT", b.attribute("radius"), "Tangent"))), "FLOAT_VECTOR")
    return b.set_position(points, c.V(b, sample(far, "FLOAT", b.attribute("radius"), "Position"))), number, limb, far


def along(b, limbs, metres, kind, field, output):
    """What a limb has `metres` from where it leaves its parent, for points that carry the limb's number and its start."""
    made = b.add("GeometryNodeSampleCurve", data_type=kind, mode="LENGTH")
    b.feed(made.inputs["Curves"], limbs)
    b.feed(made.inputs["Value"], field)
    b.feed(made.inputs["Length"], metres + b.attribute("tree_sunk"))
    b.feed(made.inputs["Curve Index"], b.attribute("tree_limb"))
    return made.outputs[output]


def join(b, one, other):
    made = b.add("GeometryNodeJoinGeometry")
    for part in (one, other):
        b.feed(made.inputs["Geometry"], part)
    return made.outputs["Geometry"]


def clean(b, geometry):
    made = b.add("GeometryNodeRemoveAttribute")
    b.feed(made.inputs["Geometry"], geometry)
    made.inputs["Pattern Mode"].default_value = "Wildcard"
    made.inputs["Name"].default_value = "tree_*"
    return made.outputs["Geometry"]
