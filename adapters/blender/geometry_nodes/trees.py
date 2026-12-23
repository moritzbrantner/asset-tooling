"""Tree wood as a group (asset-tooling#1253, docs/geometry-nodes.md).

A tree is built level by level: the trunk, the branches on it, the twigs on those. Every limb is a row of rings. Its
direction starts at an angle to its parent, wanders a little at every ring and is pulled upwards, and the rings follow
those directions, so each limb bends along itself. Branches sit at even distances, each turned by the golden angle from
the one before, and may fork. Every limb is a closed tube that starts on its parent's axis, inside the parent.
The proportions are those measured on Modular Tree's output in test/blender/recipes/tree.test.ts.
"""
import math

FAMILY = "trees"
TREE = "Tree"
GROUPS = (TREE,)
GEOMETRY_KINDS = {TREE: {"inputs": {}, "outputs": {"Mesh": "mesh", "Foliage": "points"}}}

GOLDEN = math.radians(137.5)
FORKS = 3  # a fork may fork again, this many times at most
MOST_RINGS = 256  # along one limb, at most
MOST_LIMBS, MOST_LEAVES = 20000, 200000  # of one level, before its forks, and on the tree
TRUNK_RINGS = 1.8  # a trunk's rings lie this many of its radii apart, per metre of Detail
TRUNK_BEND, TRUNK_PULL = .16, .6  # the trunk wanders less than a branch, and rights itself
CHILD = .385  # a branch's radius at its base, as a share of its parent's
FORK = .95  # the same of a fork, which has to start inside its parent too
TIP = .07  # a branch's radius at its tip, as a share of its base; the trunk's is a little thicker
# A collar: how much wider than the limb it is at the bark, the share of the limb's radius over which that falls to a
# third, its rings, and the most of the parent's radius the limb's first ring may take.
COLLAR, COLLAR_REACH, COLLAR_RINGS, COLLAR_LEAN = 1.1, 1, 4, .8
COLLAR_THICK, COLLAR_THIN = .03, .012  # metres of radius from which a limb has a full collar, and a short one
THINNEST = .0002  # metres, no limb's radius is less
TRUNK_TIP, TRUNK_TAPER = .06, .46  # below 1 a trunk narrows fast above its foot and then slowly
TWIG_FORKS = .23  # twigs fork less often than branches
FIRST = .18  # where along a branch the first twig sits
UNEVEN, ASKEW = .024, 2  # how far a limb strays from its place, as a share of the distance, and from its angle, in degrees

# One slot of the seed function per use; each level and each generation of forks has its own 16.
(WANDER_X, WANDER_Y, WANDER_Z, BREAK, FORK_IF, FORK_AT, FORK_TURN, FORK_ANGLE, TURN, FIRST_AT, LEAF_TURN, STRAY, SKEW) = range(13)


def build(c):
    tree = c.tree(TREE, "The bare wood of a tree: trunk, branches and twigs that taper, bend and fork, with points for its leaves.")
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
        ("Forks", "How often a branch forks, per metre.", .2, 0, 2),
        ("Breaks", "How often a limb is broken off, per metre.", .01, 0, 1),
        ("Detail", "Metres between the rings of a branch. A trunk has more the thinner it is.", 1 / 3, .02, 2),
        ("Foliage Density", "Points for leaves per metre of the last level's limbs.", 12, 0, 200),
        ("Collar", "How far a branch swells where it leaves its parent, and how far it blends into the bark there. 0 leaves plain tubes.", 1, 0, 2),
    ]:
        c.socket(tree, name, "INPUT", "NodeSocketFloat", description, default, low, high)
    c.socket(tree, "Sides", "INPUT", "NodeSocketInt", "Sides of the trunk. Branches have fewer.", 16, 4, 64)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The wood, one closed tube per limb, standing at the origin. Point attributes: radius in metres and level, 0 for the trunk.")
    c.socket(tree, "Foliage", "OUTPUT", "NodeSocketGeometry", "Points on the last level's limbs. surface_normal is where a leaf points, direction where the limb goes, radius the limb's.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    value = lambda name: c.F(b, source[name])
    detail = value("Detail")

    # The trunk's start: a point with the limb's direction, length and radius, as every limb starts.
    root = b.add("GeometryNodePoints")
    root.inputs["Count"].default_value = 1
    root = starts(b, root.outputs[0], b.xyz(0, 0, 1), value("Height"), value("Trunk Radius"))
    levels = zone(b, value("Levels") + 1, {"Starts": root, "Wood": None, "Last": None, "Last Roots": None})
    level = levels.step
    trunk = b.gt(.5, level)

    def between(level, trunk):
        """Metres between a level's rings, so that they divide its limbs' length evenly."""
        long = b.mix(trunk, value("Branch Length") * b.math("POWER", value("Twig Length"), level - 1), value("Height"))
        near = detail * b.mix(trunk, 1, b.min(1, b.max(.05, value("Trunk Radius") * TRUNK_RINGS)))
        return long / b.min(MOST_RINGS, b.max(1, b.floor(long / near + .5)))

    ring = between(level, trunk)
    bend = value("Bend") * b.sqrt(ring) * b.mix(trunk, 1, TRUNK_BEND)
    pull = ring * b.mix(trunk, value("Upward Pull"), TRUNK_PULL)

    # A level's limbs, then their forks, then the forks' forks.
    forks = zone(b, 1 + (1 - trunk) * FORKS, {"Starts": levels.inside["Starts"], "Limbs": None, "Roots": None})
    slot = lambda use: (level * (FORKS + 1) + forks.step) * 16 + use
    begun = b.store(forks.inside["Starts"], "tree_limb", b.index(), "INT")
    limb, length, thick = (b.attribute(name) for name in ("tree_limb", "tree_length", "tree_thick"))
    whole = b.min(MOST_RINGS, b.max(1, b.floor(length / ring + .5)))
    # A limb is broken where the first of its rings is, which has a geometric distribution.
    sound = b.math("LOGARITHM", b.max(b.seeded(0, 1, slot(BREAK), limb), 1e-7), math.e) / b.math("LOGARITHM", 1 - b.max(1e-6, b.min(.99, value("Breaks") * ring)), math.e)
    begun = b.store(begun, "tree_rings", whole)
    begun = b.store(begun, "tree_kept", b.mix(trunk, b.min(whole, b.max(1, b.floor(sound))), whole))
    # Which limbs get a collar, and of how many rings: a thick limb a full one, a thin one a short one, and a twig none,
    # since nobody sees it and it would cost most. A fork and the trunk start inside their own wood, and a limb at the
    # trunk's very foot has no room for one above the ground.
    swell = value("Collar")
    clear = b.gt(b.split(b.position())[2], thick * (1 + COLLAR * swell) * 2.5)
    begun = b.store(begun, "tree_collar", b.gt(swell, 1e-4) * b.gt(b.attribute("tree_sunk"), 1e-5) * clear * b.mix(b.gt(thick, COLLAR_THICK), b.gt(thick, COLLAR_THIN) * 2, COLLAR_RINGS))
    rings, kept = b.attribute("tree_rings"), b.attribute("tree_kept")
    row = b.add("GeometryNodeDuplicateElements", domain="POINT")
    b.feed(row.inputs["Geometry"], begun)
    b.feed(row.inputs["Amount"], kept + 1)
    points = b.store(row.outputs["Geometry"], "tree_ring", c.F(b, row.outputs["Duplicate Index"]))
    at = b.attribute("tree_ring")
    each = limb * (MOST_RINGS + 1) + at
    wander = b.xyz(*(b.seeded(-1, 1, slot(use), each) for use in (WANDER_X, WANDER_Y, WANDER_Z))) * bend
    way = b.attribute("tree_way", vector=True)
    points = b.store(points, "tree_way", b.vmath("NORMALIZE", way + before(b, wander, limb) + b.xyz(0, 0, at * pull)), "FLOAT_VECTOR")
    drawn = way * (b.attribute("tree_sunk") * b.gt(.5, at))
    points = b.set_position(points, b.position() + before(b, way * ring, limb) - drawn)
    # The trunk narrows fast above its foot and then slowly, a branch evenly from its first ring outside its parent.
    share = at / rings
    even = lambda ring: 1 - (1 - TIP) * ring / rings
    points = b.store(points, "radius", b.max(THINNEST, thick * b.mix(value("Taper"), 1, b.mix(trunk, even(b.max(at, 1)), 1 - (1 - TRUNK_TIP) * share ** TRUNK_TAPER))))
    radius = b.attribute("radius")
    # A branch leaves its parent through a collar, as wood swells where a limb grows out: a few rings close to the
    # bark, each wider than the limb the nearer it is. The first of them is laid onto the parent's bark further down,
    # so the limb grows out of that surface and does not stick through it. The limb's own radius stays what it was,
    # so twigs and leaves near the collar are as thick as before.
    reach, count = thick * COLLAR_REACH, b.attribute("tree_collar")
    # The first ring, on the parent's axis, is as wide as the collar at the bark: no limb widens outwards.
    points = b.store(b.store(points, "tree_flare", 1 + b.gt(count, .5) * b.gt(.5, at) * swell * COLLAR), "tree_seam", 0)
    collar = b.add("GeometryNodeDuplicateElements", domain="POINT")
    b.feed(collar.inputs["Geometry"], begun)
    b.feed(collar.inputs["Selection"], b.gt(count, .5))
    b.feed(collar.inputs["Amount"], count)
    nth = c.F(b, collar.outputs["Duplicate Index"])
    rim = b.store(collar.outputs["Geometry"], "tree_ring", (nth + 1) / (count + 1))
    # Close together at the bark, further apart outwards, and all before the limb's first ring.
    out = b.min(nth * (.35 + .1 * nth) * reach, ring * .8 * (nth + 1) / b.max(count, 1))
    fade = b.math("EXPONENT", out / reach * -1)
    rim = b.store(b.store(rim, "tree_flare", 1 + swell * COLLAR * fade), "tree_seam", fade)
    rim = b.store(rim, "radius", b.max(THINNEST, thick * b.mix(value("Taper"), 1, even(1))))
    rim = b.set_position(rim, b.position() + way * out)
    curves = b.add("GeometryNodePointsToCurves")
    b.feed(curves.inputs["Points"], join(b, points, rim))
    b.feed(curves.inputs["Curve Group ID"], limb)
    b.feed(curves.inputs["Weight"], at)
    forks.out("Limbs", join(b, forks.inside["Limbs"], curves.outputs[0]))
    forks.out("Roots", join(b, forks.inside["Roots"], b.store(begun, "tree_fork", b.gt(forks.step, .5))))
    # A fork starts between two rings, at any but the last, and has the length that is left.
    split = b.gt(value("Forks") * ring * b.mix(b.gt(level, 1.5), 1, TWIG_FORKS), b.seeded(0, 1, slot(FORK_IF), each)) * b.gt(rings - 1.5, at) * b.gt(kept - .5, at)
    chosen = b.add("GeometryNodeSeparateGeometry", domain="POINT")
    b.feed(chosen.inputs["Geometry"], points)
    b.feed(chosen.inputs["Selection"], split)
    on = b.seeded(0, 1, slot(FORK_AT), each)
    fresh = b.set_position(chosen.outputs["Selection"], b.position() + way * (on * ring))
    fresh = starts(b, fresh, turned(b, way, b.seeded(math.radians(5), math.radians(47), slot(FORK_ANGLE), each), b.seeded(0, math.tau, slot(FORK_TURN), each)),
                   b.floor(rings - at - on) * ring, (radius - thick * value("Taper") * (1 - TIP) / rings * on) * FORK)
    forks.out("Starts", fresh)
    limbs, roots = forks.result["Limbs"], forks.result["Roots"]

    # The tubes. Their profile's radius is the limb's.
    profile = b.add("GeometryNodeCurvePrimitiveCircle", mode="RADIUS")
    b.feed(profile.inputs["Resolution"], b.max(3, b.floor(value("Sides") * b.mix(trunk, b.mix(b.gt(level, 1.5), .5625, .5), 1) + .5)))
    profile.inputs["Radius"].default_value = 1
    tube = b.add("GeometryNodeCurveToMesh")
    b.feed(tube.inputs["Curve"], limbs)
    b.feed(tube.inputs["Profile Curve"], profile.outputs[0])
    b.feed(tube.inputs["Scale"], radius * b.attribute("tree_flare"))
    tube.inputs["Fill Caps"].default_value = True
    # The collar's first ring lies on the bark of the wood grown so far, and takes its normals there. The rings after
    # it turn from those normals to their own, so light runs over the joint as over one surface.
    older, seam = levels.inside["Wood"], b.attribute("tree_seam")
    bark_at = b.add("GeometryNodeProximity", target_element="FACES")
    b.feed(bark_at.inputs["Geometry"], older)
    # The rings after the first lean towards the bark as well, the less the further out: that fills the crotch above
    # the limb and flattens the swelling below it.
    laid = b.set_position(tube.outputs["Mesh"], b.mix(b.max(b.gt(seam, .99), seam * seam * COLLAR_LEAN), b.position(), c.V(b, bark_at.outputs["Position"])))
    smooth_normal = b.add("GeometryNodeFieldOnDomain", data_type="FLOAT_VECTOR", domain="POINT")
    b.feed(smooth_normal.inputs["Value"], b.normal())
    bark_normal = b.add("GeometryNodeSampleNearestSurface", data_type="FLOAT_VECTOR")
    b.feed(bark_normal.inputs["Mesh"], older)
    b.feed(bark_normal.inputs["Value"], smooth_normal.outputs["Value"])
    blended = b.add("GeometryNodeSetMeshNormal", mode="FREE", domain="POINT")
    # A collar at the trunk's foot stays above the ground.
    x, y, z = b.split(b.position())
    laid = b.set_position(laid, b.xyz(x, y, b.mix(b.gt(b.attribute("tree_flare"), 1.0001), z, b.max(z, .002))))
    b.feed(blended.inputs["Mesh"], laid)
    b.feed(blended.inputs["Custom Normal"], b.vmath("NORMALIZE", b.mix(seam, b.normal(), c.V(b, bark_normal.outputs["Value"]))))
    # Without collars the tubes leave as they are, with no normals of their own.
    collared = b.add("GeometryNodeSwitch", input_type="GEOMETRY")
    b.feed(collared.inputs["Switch"], b.gt(swell, 1e-4))
    b.feed(collared.inputs["False"], tube.outputs["Mesh"])
    b.feed(collared.inputs["True"], blended.outputs["Mesh"])
    levels.out("Wood", join(b, levels.inside["Wood"], b.store(collared.outputs["Output"], "level", level, "INT")))
    levels.out("Last", limbs)
    levels.out("Last Roots", roots)

    # The next level's starts. The twigs of a fork begin anywhere within their distance.
    slot = lambda use: (level * (FORKS + 1)) * 16 + use
    gap = 1 / b.max(1e-3, b.mix(trunk, value("Twig Density"), value("Density")))
    first = b.mix(b.attribute("tree_fork"), b.max(trunk * thick * CHILD * 2, rings * ring * b.mix(trunk, FIRST, value("Base"))), b.seeded(0, 1, slot(FIRST_AT)) * gap)
    count = b.math("CEIL", (b.min(kept, rings - trunk) * ring - first) / gap) * b.gt(b.mix(trunk, value("Twig Density"), value("Density")), 1e-3)
    children, number, found, far = spread(c, b, limbs, roots, first, gap, count, MOST_LIMBS, ring, lambda each: b.seeded(-UNEVEN, UNEVEN, slot(STRAY), each) * gap)
    # A limb is measured from its parent's bark. Its first ring is drawn back from there onto the parent's axis, or as
    # far as it stays above the trunk's foot.
    here = b.attribute("tree_way", vector=True)
    angle, turn = b.math("RADIANS", value("Angle") + b.seeded(-ASKEW, ASKEW, slot(SKEW))), b.seeded(0, math.tau, slot(TURN), found) + number * GOLDEN
    bark = b.attribute("radius")
    children = b.set_position(children, b.position() + turned(b, here, math.pi / 2, turn) * bark)
    sunk = b.min(bark / b.max(.3, b.sin(angle)), b.max(0, far - trunk * bark * CHILD * b.sin(angle)) / b.max(.1, b.cos(angle)))
    next_length = value("Branch Length") * b.math("POWER", value("Twig Length"), level)
    children = starts(b, children, turned(b, here, angle, turn), next_length, b.attribute("radius") * CHILD, sunk)
    levels.out("Starts", children)

    # Leaves: along the last level, turned like the twigs, on the bark.
    last, roots = levels.result["Last"], levels.result["Last Roots"]
    ring = between(value("Levels"), b.gt(.5, value("Levels")))
    gap = 1 / b.max(1e-3, value("Foliage Density"))
    count = b.math("CEIL", (kept * ring - gap * .5) / gap) * b.gt(value("Foliage Density"), 1e-3)
    leaves, number, found, far = spread(c, b, last, roots, gap * .5, gap, count, MOST_LEAVES, ring)
    outward = turned(b, here, math.radians(50), b.seeded(0, math.tau, 1000 + LEAF_TURN, found) + number * GOLDEN)
    leaves = b.store(leaves, "surface_normal", outward, "FLOAT_VECTOR")
    leaves = b.store(leaves, "direction", here, "FLOAT_VECTOR")
    outward = b.attribute("surface_normal", vector=True)
    flat = b.vmath("NORMALIZE", outward - here * b.vmath("DOT_PRODUCT", outward, here))
    leaves = b.set_position(leaves, b.position() + flat * b.attribute("radius"))

    smooth = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
    b.feed(smooth.inputs["Geometry"], clean(b, levels.result["Wood"]))
    out = b.add("NodeGroupOutput")
    b.feed(out.inputs["Mesh"], smooth.outputs["Geometry"])
    b.feed(out.inputs["Foliage"], clean(b, leaves))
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


def starts(b, points, way, length, thick, sunk=0):
    for name, field, kind in (("tree_length", length, "FLOAT"), ("tree_thick", thick, "FLOAT"), ("tree_sunk", sunk, "FLOAT"), ("tree_way", way, "FLOAT_VECTOR")):
        points = b.store(points, name, field, kind)
    return points


def before(b, field, group):
    """The sum of a vector over the rings before this one."""
    made = b.add("GeometryNodeAccumulateField", data_type="FLOAT_VECTOR", domain="POINT")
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

    def sample(metres, kind, field, output):
        made = b.add("GeometryNodeSampleCurve", data_type=kind, mode="LENGTH")
        b.feed(made.inputs["Curves"], limbs)
        b.feed(made.inputs["Value"], field)
        b.feed(made.inputs["Length"], metres + b.attribute("tree_sunk"))
        b.feed(made.inputs["Curve Index"], limb)
        return made.outputs[output]
    points = b.store(points, "tree_far", far)
    far = b.attribute("tree_far")
    ringed = b.floor(far / ring + 1e-3) * ring
    points = b.store(points, "radius", c.F(b, sample(ringed, "FLOAT", b.attribute("radius"), "Value")))
    points = b.store(points, "tree_way", b.vmath("NORMALIZE", c.V(b, sample(ringed + ring * .5, "FLOAT", b.attribute("radius"), "Tangent"))), "FLOAT_VECTOR")
    return b.set_position(points, c.V(b, sample(far, "FLOAT", b.attribute("radius"), "Position"))), number, limb, far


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
