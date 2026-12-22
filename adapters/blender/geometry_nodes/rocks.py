"""Sculpted rock: the limestone kit's bedded outcrops as a group (asset-tooling#1124, docs/geometry-nodes.md).

Bedded Rock is `bedded_arrays` of limestone_rocks.py written as fields: a shell of rings from a buried foot to a flat
top, cut by dipping strata with their own fracture planes and joints, weathered, with loose stones at its foot. The rock
fits the width, depth and height it is given, whatever the seed. Its `Mask` point colour is what Bake Rock Surface reads.
"""
import math

FAMILY = "rocks"
BEDDED = "Bedded Rock"
GROUPS = (BEDDED,)
GEOMETRY_KINDS = {BEDDED: {"inputs": {}, "outputs": {"Mesh": "mesh"}}}

SKIRT, CROWN = 0.09, 0.84  # where along v (foot 0, centre of the top 1) the foot ends and the flat top begins
SPREAD = 0.75  # the body's radius as a share of half the footprint, before the fit: the foot and the stones reach further
KIT_DETAIL = 0.03  # metres between the kit sculpts' points, for which the blurs are set
PITCH = 0.975  # metres between bedding planes on a tall rock; each is moved by up to JITTER of it
JITTER = 0.27
PLANES, JOINTS, FACETS = 12, 9, 9  # at most, per stratum group and per stone
GROUP_REACH = 5  # a stratum group is at most this many strata

# One slot of the seed function per use.
(DIP_X, DIP_Y, PHASE_2, PHASE_3, PHASE_TOP, BOUND, INSET, STARTS, PLANE_COUNT, SPIN, PLANE_TURN, PLANE_REACH, JOINT_COUNT,
 JOINT_AT, JOINT_DEPTH, JOINT_WIDTH, STONE_ANGLE, STONE_OUT, STONE_SIZE, STONE_SINK, STRETCH_X, STRETCH_Y, STRETCH_Z,
 FACET_UP, FACET_TURN, FACET_OFFSET) = range(26)
NOISE = 100  # noise slices take the slots from here


def build(c):
    tree = c.tree(BEDDED, "A low outcrop of bedded rock with a flat top, a soft foot and loose stones, painted for Bake Rock Surface.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which rock: strata, fractures, joints, weathering and stones.", 5401, 0, 1000000)
    for name, description, default, low, high in [
        ("Width", "Metres along X, with the stones at the foot.", 12.06, 1, 40),
        ("Depth", "Metres along Y, with the stones at the foot.", 7.79, 1, 40),
        ("Height", "Metres from the ground to the top.", 4.46, .5, 20),
        ("Lean X", "Metres the top is shifted along X.", .3, -5, 5),
        ("Lean Y", "Metres the top is shifted along Y.", -.1, -5, 5),
        ("Taper", "How far the rock narrows towards its top, as a share of its radius.", .2, 0, .8),
        ("Top Slope", "How far one side of the top falls away, as a share of the height.", .14, 0, .5),
        ("Apron", "How far the foot spreads, as a share of the radius.", .35, 0, 1),
        ("Bury", "Metres the foot reaches below the ground.", .4, .05, 3),
        ("Detail", "Metres between the sculpt's points. The kit bakes from 0.03.", .03, .015, .5),
    ]:
        c.socket(tree, name, "INPUT", "NodeSocketFloat", description, default, low, high)
    c.socket(tree, "Stones", "INPUT", "NodeSocketInt", "Loose stones round the foot.", 20, 0, 60)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The rock and its stones, on the ground at the footprint's centre, with a Mask point colour: gravel, grass, moss and cavities.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    value = lambda name: c.F(b, source[name])
    height, bury, detail = value("Height"), value("Bury"), value("Detail")
    lean_x, lean_y = value("Lean X"), value("Lean Y")
    one = lambda low, high, slot: b.seeded(low, high, slot, index=0)  # a number of the whole rock
    noise = lambda vector, scale, k: b.noise(vector, scale, one(0, 100, NOISE + k))
    clip = b.clamp01
    rx, ry = value("Width") * (SPREAD / 2), value("Depth") * (SPREAD / 2)
    widest = b.max(rx, ry)

    # The shell: rings of points, bottom to top. `v` climbs it and `theta` goes round.
    columns = b.floor(b.min(1200, b.max(48, widest * (math.tau * 1.4) / detail)))
    rows = b.floor(b.min(1200, b.max(48, (height + bury + widest * 2) / (detail * .75))))
    shell = b.add("GeometryNodeMeshCylinder", fill_type="NONE")
    b.feed(shell.inputs["Vertices"], columns)
    b.feed(shell.inputs["Side Segments"], rows - 1)
    shell.inputs["Radius"].default_value = shell.inputs["Depth"].default_value = 1
    x, y, z = b.split(b.position())
    low = b.add("GeometryNodeBoundBox")
    b.feed(low.inputs["Geometry"], shell.outputs["Mesh"])
    geometry = b.store(shell.outputs["Mesh"], "rock_v", clip(z - b.split(low.outputs["Min"])[2]))
    geometry = b.store(geometry, "rock_theta", b.atan2(y, x))
    v, theta = b.attribute("rock_v"), b.attribute("rock_theta")
    cos, sin = b.cos(theta), b.sin(theta)
    face = clip((v - SKIRT) / (CROWN - SKIRT))
    crown = clip((v - CROWN) / (1 - CROWN))
    rim = 1 - crown ** 1.5  # the flat top's radius, from its edge (1) to its centre (0)
    top, rise = height * .94, b.min(.5, height * .18)
    level = b.mix(b.gt(SKIRT, v), rise + (top - rise) * face, (bury + rise) * b.smoothstep(0, SKIRT, v) - bury)

    # Bedding: a dipping, warped height splits the rock into strata. Bound k lies near k pitches up.
    ellipse = lambda cosine, sine: 1 / b.sqrt((cosine / rx) ** 2 + (sine / ry) ** 2)
    tall = b.min(1, height / 10)
    body = ellipse(cos, sin) * (.86 + .34 * noise(b.xyz(cos * 1.4, sin * 1.4, level * .1), 1, 0))
    warp = (noise(b.xyz(cos * 2, sin * 2, level * .25), 1, 1) - .5) * .9
    pitch = PITCH * (.55 + .45 * tall)
    bed = (level + (cos * one(-.3, .3, DIP_X) + sin * one(-.3, .3, DIP_Y)) * body + warp) / pitch + 64
    geometry = b.store(geometry, "rock_bed", bed)
    bed = b.attribute("rock_bed")
    bound = lambda k: k + b.seeded(-JITTER, JITTER, BOUND, k)
    lower = b.floor(bed)
    below, above = bound(lower), bound(lower + 1)
    band = lower - b.gt(below, bed) + (1 - b.gt(above, bed))
    seam = b.min(b.abs(bed - below), b.abs(bed - above)) * pitch
    # Neighbouring strata share fractures: a stratum starts a new group with probability 0.42.
    group = band - GROUP_REACH + 1
    for back in reversed(range(GROUP_REACH - 1)):
        group = b.mix(b.gt(.42, b.seeded(0, 1, STARTS, band - back)), group, band - back)
    geometry = b.store(b.store(geometry, "rock_band", band), "rock_group", group)
    geometry = b.store(geometry, "rock_seam", seam)
    band, group, seam = b.attribute("rock_band"), b.attribute("rock_group"), b.attribute("rock_seam")

    # A group's fracture planes cut its outline to a polygon; each plane stands upright at its own angle.
    planes = b.floor(b.seeded(8, PLANES + 1, PLANE_COUNT, group))
    start, end, inside, k = b.repeat(PLANES, [("Limit", 1000)])
    each = group * 32 + k
    phi = b.seeded(0, math.tau, SPIN, group) + (k + b.seeded(-.3, .3, PLANE_TURN, each)) * math.tau / planes
    toward = b.cos(theta - phi)
    reach = ellipse(b.cos(phi), b.sin(phi)) * b.seeded(.66, .98, PLANE_REACH, each)
    faces = b.gt(toward, .12) * b.gt(planes, k)
    b.feed(end.inputs["Limit"], b.min(inside["Limit"], b.mix(faces, 1000, reach / b.max(toward, .12))))
    limit = c.F(b, end.outputs["Limit"])
    # Vertical joints: narrow grooves at the group's own angles.
    joints = b.floor(b.seeded(5, JOINTS + 1, JOINT_COUNT, group))
    start, end, inside, k = b.repeat(JOINTS, [("Groove", 0)])
    each = group * 32 + k
    across = b.abs(b.modulo(theta - b.seeded(0, math.tau, JOINT_AT, each) + math.pi, math.tau) - math.pi)
    groove = clip(1 - across / b.seeded(.012, .045, JOINT_WIDTH, each)) ** 1.5
    b.feed(end.inputs["Groove"], inside["Groove"] + groove * b.seeded(.08, .4, JOINT_DEPTH, each) * b.gt(joints, k))
    radius = b.min(body, limit) - c.F(b, end.outputs["Groove"]) * tall
    radius = radius - b.seeded(-.12, .42, INSET, band) * (.5 + .5 * tall) - (1 - clip(seam / .07)) ** 2 * .16 * tall
    lobes = 1 + b.sin(theta * 2 + one(0, math.tau, PHASE_2)) * .13 + b.sin(theta * 3 + one(0, math.tau, PHASE_3)) * .09
    radius = radius * lobes * (1 + b.sin(face * 2.3) * .03 - value("Taper") * face ** 1.6)
    geometry = b.store(geometry, "rock_radius", radius)

    # No stratum juts far past those within 1.2 m above and below it. Rings follow one another by `columns` points.
    index, radius = b.index(), b.attribute("rock_radius")
    step = b.floor(rows * 1.2 / (height * 3)) * columns
    points = columns * rows
    around = radius
    for k in (-3, -2, -1, 1, 2, 3):
        at = index + step * k
        within = b.gt(at, -.5) * b.gt(points - .5, at)
        around = around + b.mix(within, radius, b.sample_index(geometry, radius, b.mix(within, index, at)))
    geometry = b.store(geometry, "rock_kept", b.min(radius, around * (1.08 / 7)))
    # The fractures die out towards the ground, and the foot spreads into a low apron.
    kept = b.attribute("rock_kept")
    # A blur spreads by the square root of its steps, so a coarser sculpt takes fewer to smooth over the same metres.
    steps = lambda count: b.max(1, b.floor((KIT_DETAIL / detail) ** 2 * count + .5))
    calm = b.smoothstep(SKIRT * .45, SKIRT * 1.5, v)
    radius = b.mix(calm, b.blur(kept, steps(60)), b.blur(kept, 1))
    radius = radius * (1 + value("Apron") * (1 - b.smoothstep(0, SKIRT * 1.25, v)) ** 1.6) * rim
    # One side of the top falls away. The tilt fades with the rim, so every side meets at one height in the centre.
    tilt = value("Top Slope") * height * (.5 + .5 * rim * b.sin(theta + one(0, math.tau, PHASE_TOP))) * face ** 3
    level = level - tilt + (height - top) * b.sqrt(b.max(0, 1 - rim ** 4))
    leaning = b.max(level / height, 0) ** 1.25
    geometry = b.set_position(geometry, b.xyz(radius * cos + lean_x * leaning, radius * sin + lean_y * leaning, level))
    weld = b.add("GeometryNodeMergeByDistance")
    b.feed(weld.inputs["Geometry"], geometry)
    b.feed(weld.inputs["Selection"], b.gt(crown, .9999))
    weld.inputs["Distance"].default_value = 1e-4
    geometry = weld.outputs["Geometry"]

    # Weathering: ridged noise at four scales along the normal. The buried foot stays smooth.
    position = b.position()
    ridge = lambda scale, k: 1 - b.abs(noise(position, scale, k) * 2 - 1)
    low_rock = b.min(1, height / 8)
    relief = ridge(.55, 2) * low_rock * .2 + ridge(1.7, 3) * .09 + ridge(4.6, 4) * .04 + ridge(13, 5) * .015
    offset = (relief - low_rock * .17 - .07) * b.smoothstep(0, SKIRT, v)
    geometry = b.set_position(geometry, position + b.normal() * offset)

    # The Mask, with noisy edges. The blends at the foot shrink with the rock.
    x, y, z = b.split(position)
    k = b.max(.25, b.min(1, height / 5))
    leaning = b.max(z / height, 0) ** 1.25
    geometry = b.store(geometry, "rock_out", b.sqrt((x - lean_x * leaning) ** 2 + (y - lean_y * leaning) ** 2))
    out = b.attribute("rock_out")
    side = 1 - b.smoothstep(CROWN - .03, CROWN + .02, v)  # the flat top is no cavity
    cavity = clip((b.blur(out, steps(14)) - out) * 5) * b.smoothstep(k * .3, k * 1.8, z) * side
    edge = noise(position, .7, 6) * .6 + noise(position, 3.1, 7) * .4
    broad, up = noise(position, .28, 8), b.split(b.normal())[2]
    foot = 1 - b.smoothstep(k * .5, k * 2.6, z + (edge - .5) * k * 2.6)
    ledge = b.smoothstep(.55, .85, up)
    moss = clip(b.smoothstep(.15, .6, up) * b.smoothstep(.4, .6, edge) + ledge * .5) * .9
    grass = 1 - b.smoothstep(k * .15, k * 1.5, z + (edge - .5) * k * 2.2)
    on_top = b.smoothstep(CROWN - .02, CROWN + .05, v + (edge - .5) * .07) * b.smoothstep(.25, .45, up + edge * .3)
    grass = b.max(grass, b.max(on_top * b.smoothstep(.4, .62, broad), ledge * b.smoothstep(.56, .68, broad)))
    geometry = mask(b, geometry, foot * (1 - grass), grass, moss, cavity)

    # Loose stones: balls cut by random planes, half sunk round the foot, larger the nearer they lie.
    places = b.add("GeometryNodePoints")
    b.feed(places.inputs["Count"], source["Stones"])
    ball = b.add("GeometryNodeMeshIcoSphere")
    ball.inputs["Radius"].default_value, ball.inputs["Subdivisions"].default_value = 1, 5
    instance = b.add("GeometryNodeInstanceOnPoints")
    b.feed(instance.inputs["Points"], b.store(places.outputs[0], "rock_stone", b.index()))
    b.feed(instance.inputs["Instance"], b.store(ball.outputs["Mesh"], "rock_ball", b.position(), "FLOAT_VECTOR"))
    realize = b.add("GeometryNodeRealizeInstances")
    b.feed(realize.inputs["Geometry"], instance.outputs["Instances"])
    stone, ball = b.attribute("rock_stone"), b.attribute("rock_ball", vector=True)
    start, end, inside, k = b.repeat(FACETS, [("Limit", 1.6)])
    each = stone * 32 + k
    upward, turn = b.seeded(-1, 1, FACET_UP, each), b.seeded(0, math.tau, FACET_TURN, each)
    flat = b.sqrt(1 - upward ** 2)
    toward = b.vmath("DOT_PRODUCT", ball, b.xyz(b.cos(turn) * flat, b.sin(turn) * flat, upward))
    cut = b.mix(b.gt(toward, .05), 1.6, b.seeded(.62, 1, FACET_OFFSET, each) / b.max(toward, .05))
    b.feed(end.inputs["Limit"], b.min(inside["Limit"], cut))
    angle, beyond = b.seeded(0, math.tau, STONE_ANGLE, stone), b.seeded(0, 1, STONE_OUT, stone) ** 1.8 * .5
    size = (.75 - beyond) * b.seeded(.35, 1, STONE_SIZE, stone) * b.min(1, height / 9 + .35)
    stretch = b.xyz(*(b.seeded(.75, 1.4, slot, stone) for slot in (STRETCH_X, STRETCH_Y, STRETCH_Z)))
    centre = b.xyz(rx * (.92 + beyond) * b.cos(angle), ry * (.92 + beyond) * b.sin(angle), size * b.seeded(-.45, 0, STONE_SINK, stone))
    stones = b.set_position(realize.outputs["Geometry"], centre + ball * stretch * (size * c.F(b, end.outputs["Limit"])))
    z = b.split(b.position())[2]
    stones = mask(b, stones, (1 - b.smoothstep(0, .5, z)) * .5, 1 - b.smoothstep(-.05, .28, z), b.smoothstep(.1, .5, z) * .45, .2)

    # Fit the whole rock to its footprint and height, on the ground at the footprint's centre.
    join = b.add("GeometryNodeJoinGeometry")
    for part in (geometry, stones):
        b.feed(join.inputs["Geometry"], part)
    box = b.add("GeometryNodeBoundBox")
    b.feed(box.inputs["Geometry"], join.outputs["Geometry"])
    (x0, y0, _), (x1, y1, z1) = (b.split(box.outputs[key]) for key in ("Min", "Max"))
    x, y, z = b.split(b.position())
    fitted = b.set_position(join.outputs["Geometry"], b.xyz(
        (x - (x0 + x1) * .5) * value("Width") / b.max(x1 - x0, .01), (y - (y0 + y1) * .5) * value("Depth") / b.max(y1 - y0, .01),
        z * height / b.max(z1, .01)))
    clean = b.add("GeometryNodeRemoveAttribute")
    b.feed(clean.inputs["Geometry"], fitted)
    clean.inputs["Pattern Mode"].default_value = "Wildcard"
    clean.inputs["Name"].default_value = "rock_*"
    smooth = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
    b.feed(smooth.inputs["Geometry"], clean.outputs["Geometry"])
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], smooth.outputs["Geometry"])
    return {BEDDED: tree}


def mask(b, geometry, gravel, grass, moss, cavity):
    colour = b.add("FunctionNodeCombineColor")
    for name, channel in (("Red", gravel), ("Green", grass), ("Blue", moss), ("Alpha", cavity)):
        b.feed(colour.inputs[name], channel)
    return b.store(geometry, "Mask", colour.outputs[0], "FLOAT_COLOR")
