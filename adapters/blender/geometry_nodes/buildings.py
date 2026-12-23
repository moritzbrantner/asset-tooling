"""Town house shells as a group (asset-tooling#1249, docs/geometry-nodes.md).

Town House splits every side into floors and even bays, and each bay is a blank panel, a window or the door. All parts
are first laid out flat on their side, as (u, v, d): metres to the right of its middle, metres up, and metres before the
wall. One mapping then folds the four sides round the footprint, with the jetty and the lean of the upper floors.

The arrangement (stone ground floor, jettied timber frame above, flared roof) and the proportions follow GenerateHouse
of French Houses by Shahriar Shahrabi (MIT, licenses/ircss-french-houses.txt). Its meshes and nodes are not used.
test/blender/recipes/town-house.test.ts measures the group against it.
"""
import bpy

FAMILY = "buildings"
HOUSE = "Town House"
GROUPS = (HOUSE,)
GEOMETRY_KINDS = {HOUSE: {"inputs": {}, "outputs": {"Mesh": "mesh"}}}

# Material slots by part, with a plain colour each.
SLOTS = {
    "Ground Wall": (.36, .31, .25), "Wall": (.82, .71, .53), "Trim": (.11, .055, .028), "Frame": (.17, .08, .04),
    "Glass": (.045, .11, .14), "Door": (.15, .065, .03), "Roof": (.42, .12, .055),
}

# Sizes as shares of the floor height.
WINDOW, WIDE, TALL = .30, .67, .455  # the glass of a window and of a wide one, and how tall both are
# Windows are not all as tall: this share of them is shorter by that share of TALL, this share taller by that, and the
# rest differ by up to half of EVEN either way.
SHORT, LONG, EVEN = (.15, .12), (.2, .19), .13
SILL = .385  # an upper window's glass above its floor line
FRAME, BAR, POST, BRACE, BAND = .076, .034, .058, .042, .1  # how wide the members are seen from the front
FRAME_OUT, BAND_OUT, POST_OUT, BRACE_OUT, BAR_OUT = .055, .037, .031, .026, .012  # how far they stand out, times Relief
CHAMFER = .6  # how much narrower a member's face is than its foot
RECESS, RECESS_VARIES = .131, .2  # the door behind the wall, and the share by which one house sets it deeper or shallower than another
LEAST_BAY = .4
# Shares of the ground floor's height, of the roof's height, and others.
GROUND_HEAD, DOOR_WIDE, DOOR_HEAD, DOOR_FOOT = .18, .41, .86, .03
KNEE, ROOF_THICK = .185, .05
GROUND_WINDOWS = .7  # how often a ground bay has a window, against an upper one
COLUMNS, SLICES = 5, 8  # of half a gable and of half the roof

# Metres a wall's points stand in or out at most: the cube of a number between -1 and 1 for plaster, which is mostly
# true with a few dents, and its square for the ground floor's stone. A house has UNEVEN_VARIES more or less of both.
UNEVEN_PLASTER, UNEVEN_STONE, UNEVEN_VARIES = .0077, .0115, .5

# One slot of the seed function per use.
OPEN, BROAD, TURN, DOOR_BAY, LEAN, RISE, SWEEP, TASTE, UNEVEN, ROUGH, DOORWAY, STATURE = range(12)


def build(c):
    tree = c.tree(HOUSE, "A town house shell: a ground floor, jettied timber-framed floors with evenly set windows, a door and a flared gable roof.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which house: where the windows, the door and the braces are, its lean and its roof.", 42, 0, 1000000)
    for name, description, default, low, high in [
        ("Width", "Metres along X on the ground, the front with the door. The ridge runs along it.", 8, 2, 60),
        ("Depth", "Metres along Y on the ground, between the front and the back.", 6, 2, 30),
        ("Ground Height", "Metres from the ground to the first floor line.", 3, 2, 8),
        ("Floor Height", "Metres between floor lines above. Windows and timbers are sized by it.", 2.7, 1.2, 6),
        ("Window Spacing", "Metres of wall per bay. Every side is split into equal bays about this wide.", 2, .8, 10),
        ("Windows", "The share of the front's and back's upper bays with a window.", .6, 0, 1),
        ("Gable Windows", "The share of the gable sides' upper bays with a window.", .36, 0, 1),
        ("Wide Windows", "The share of the upper windows that are wide. The seed gives a house more or fewer, at 0 none and at 1 all.", .3, 0, 1),
        ("Relief", "How far frames and timbers stand out. 1 is an eighteenth of the floor height for a frame.", 1, .1, 3),
        ("Reveal", "Metres the glass lies behind the face of its frame.", .07, 0, .5),
        ("Jetty", "Metres the upper floors stand out over the ground floor.", .25, 0, 1),
        ("Lean", "How far the upper walls may lean in or out, in metres per metre of height. The seed picks a lean up to this.", .03, 0, .1),
        ("Roof Height", "Metres from the top floor line to the ridge.", 3.6, .5, 20),
        ("Roof Variation", "How far the seed may change the roof's height, as a share of it. Its flare changes by three times that.", .1, 0, .3),
        ("Roof Flare", "How far the roof flattens towards its eaves, as a share of its height.", .08, 0, .25),
        ("Overhang", "Metres the eaves reach out before the wall. The gable ends reach three quarters of that.", .6, 0, 2),
    ]:
        c.socket(tree, name, "INPUT", "NodeSocketFloat", description, default, low, high)
    c.socket(tree, "Floors", "INPUT", "NodeSocketInt", "Floors under the roof, with the ground floor.", 3, 1, 10)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The house on the ground at the footprint's centre, its front towards -Y (glTF +Z), with a material slot per part: " + ", ".join(SLOTS) + ".")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    value = lambda name: c.F(b, source[name])
    materials = {name: material(name, rgb) for name, rgb in SLOTS.items()}
    either = lambda test, yes, no: b.mix(test, no, yes)
    same = lambda a, k: 1 - b.gt(b.abs(a - k), .5)  # for whole numbers
    whole = lambda a: b.floor(a + .5)

    floors, ground, storey_height, relief = value("Floors"), value("Ground Height"), value("Floor Height"), value("Relief")
    size = lambda share: storey_height * share
    raised = b.gt(floors, 1.5)
    eave = ground + (floors - 1) * storey_height
    jetty = value("Jetty") * raised
    half_x, half_y = value("Width") / 2, value("Depth") / 2
    # Walls that lean in keep at least 0.6 of the ground's width and depth.
    lean = b.max(value("Lean") * b.seeded(-1, 1, LEAN, 0), b.min(half_x, half_y) * -.4 / b.max(eave - ground, .01)) * raised
    # A bay is wide enough for a small framed opening.
    bays_x, bays_y = (b.max(1, b.min(whole(half * 2 / value("Window Spacing")), b.floor(half * 2 / size(LEAST_BAY)))) for half in (half_x, half_y))
    post, band = size(POST), size(BAND)
    glass_out = size(FRAME_OUT) * relief - value("Reveal")

    def points(count, fields):
        """A point per index with its named fields."""
        made = b.add("GeometryNodePoints")
        b.feed(made.inputs["Count"], count)
        geometry = made.outputs[0]
        for name, field in fields.items():
            geometry = b.store(geometry, name, field)
        return geometry

    def copies(geometry, count):
        """Every point `count` times over, numbered by the field house_k."""
        made = b.add("GeometryNodeDuplicateElements", domain="POINT")
        b.feed(made.inputs["Geometry"], geometry)
        b.feed(made.inputs["Amount"], count)
        return b.store(made.outputs["Geometry"], "house_k", c.F(b, made.outputs["Duplicate Index"]))

    def only(geometry, keep):
        made = b.add("GeometryNodeSeparateGeometry", domain="POINT")
        b.feed(made.inputs["Geometry"], geometry)
        b.feed(made.inputs["Selection"], keep)
        return made.outputs["Selection"]

    def join(parts):
        made = b.add("GeometryNodeJoinGeometry")
        for part in parts:
            b.feed(made.inputs["Geometry"], part)
        return made.outputs["Geometry"]

    def stamp(geometry, template):
        """The template on every point, which hands its fields on. The template's own places are in house_t."""
        made = b.add("GeometryNodeInstanceOnPoints")
        b.feed(made.inputs["Points"], geometry)
        b.feed(made.inputs["Instance"], b.store(template, "house_t", b.position(), "FLOAT_VECTOR"))
        real = b.add("GeometryNodeRealizeInstances")
        b.feed(real.inputs["Geometry"], made.outputs["Instances"])
        return real.outputs["Geometry"]

    def paint(geometry, slot, selection=True):
        made = b.add("GeometryNodeSetMaterial")
        b.feed(made.inputs["Geometry"], geometry)
        b.feed(made.inputs["Selection"], selection)
        made.inputs["Material"].default_value = materials[slot]
        return made.outputs["Geometry"]

    def grid(columns, rows, hole=None):
        """Points at whole numbers from 0. `hole`, a selection of faces, is set back to z = -1; house_part is 1 there and 2 round it."""
        made = b.add("GeometryNodeMeshGrid")
        for key, number in (("Vertices X", columns), ("Vertices Y", rows), ("Size X", columns - 1), ("Size Y", rows - 1)):
            made.inputs[key].default_value = number
        geometry = b.set_position(made.outputs["Mesh"], b.position() + b.xyz((columns - 1) / 2, (rows - 1) / 2, 0))
        if hole is None:
            return b.store(geometry, "house_part", 0, domain="FACE")
        push = b.add("GeometryNodeExtrudeMesh", mode="FACES")
        for key, field in (("Mesh", geometry), ("Selection", hole()), ("Offset", b.xyz(0, 0, -1)), ("Offset Scale", 1), ("Individual", False)):
            b.feed(push.inputs[key], field)
        part = c.F(b, push.outputs["Top"]) + c.F(b, push.outputs["Side"]) * 2
        return b.store(push.outputs["Mesh"], "house_part", part, domain="FACE")

    field = b.attribute
    side, upper, k = field("house_side"), field("house_upper"), field("house_k")
    t = b.split(b.attribute("house_t", vector=True))
    along = lambda number: b.modulo(number, 2)  # 0 on the front and back, 1 on the gable sides
    half_of = lambda number: either(along(number), half_y, half_x)
    lay = lambda geometry, u, v, d: b.store(geometry, "house_at", b.xyz(u, v, d), "FLOAT_VECTOR")

    # The panels: one point per floor, side and bay. Every number a panel draws depends on just those three.
    ring = (bays_x + bays_y) * 2

    def split(ring, first, second):
        """The floor, the side and the place along it of a point, `first` places on the front and `second` on a gable side."""
        index = b.index()
        floor = b.floor(index / ring)
        place = index - floor * ring
        back = b.gt(place, first + second - .5)
        place = place - back * (first + second)
        gable = b.gt(place, first - .5)
        return floor, back * 2 + gable, place - gable * first

    floor, number, bay = split(ring, bays_x, bays_y)
    panels = points(ring * floors, {"house_floor": floor, "house_side": number, "house_bay": bay})
    floor, bay = field("house_floor"), field("house_bay")
    above = b.gt(floor, .5)
    own = (floor * 4 + side) * 64 + bay
    bays = either(along(side), bays_y, bays_x)
    wide = half_of(side) * 2 / bays
    left = bay * wide - half_of(side)
    bottom, height = either(above, ground + (floor - 1) * storey_height, 0), either(above, storey_height, ground)
    door = (1 - above) * same(side, 0) * same(bay, b.floor(b.seeded(0, 1, DOOR_BAY, 0) * bays_x))
    share = either(along(side), value("Gable Windows"), value("Windows")) * either(above, 1, GROUND_WINDOWS)
    # Even steps through the bays from a seeded start, so a row has its share of windows and spreads them.
    start = b.seeded(0, 1, OPEN, floor * 4 + side)
    window = b.gt(b.floor((bay + 1) * share + start) - b.floor(bay * share + start), .5) * (1 - door)
    # A house has its own taste for wide windows, around the share it is given.
    likely = value("Wide Windows")
    likely = likely + b.min(likely, 1 - likely) * b.seeded(-1, 1, TASTE, 0)
    broad = above * b.gt(likely, b.seeded(0, 1, BROAD, own))
    # An opening and its frame stay clear of the posts at the bay's ends and of the floor lines.
    room = wide - post * 1.5 - size(FRAME) * 2
    pane = b.max(.05, b.min(room, either(door, ground * DOOR_WIDE, either(broad, size(WIDE), size(WINDOW)))))
    highest = ground - size(FRAME + BAND * .6)
    ground_head = b.min(highest, ground * (1 - GROUND_HEAD))
    # A window is as tall as the next one, or one of the few that are shorter or taller. Its head stays where it is.
    kind = b.seeded(0, 1, STATURE, own)
    tall = size(TALL) * (1 + either(b.gt(SHORT[0], kind), -SHORT[1], either(b.gt(kind, 1 - LONG[0]), LONG[1], (kind - .5) * EVEN)))
    sill = either(door, ground * DOOR_FOOT, either(above, size(SILL + TALL) - tall, b.max(size(FRAME) * 1.5, ground_head - tall)))
    head = either(door, b.min(highest, ground * DOOR_HEAD), either(above, size(SILL + TALL), ground_head))
    for name, field_value in {
        "house_upper": above, "house_left": left, "house_wide": wide, "house_low": bottom, "house_high": height, "house_open": b.max(window, door),
        "house_door": door, "house_pane": pane, "house_sill": sill, "house_head": head, "house_turn": b.gt(b.seeded(0, 1, TURN, own), .5),
        "house_broad": broad, "house_attic": 0,
    }.items():
        panels = b.store(panels, name, field_value)
    left, wide, bottom, height = (field("house_" + name) for name in ("left", "wide", "low", "high"))
    is_open, door, pane, sill, head = (field("house_" + name) for name in ("open", "door", "pane", "sill", "head"))
    broad, attic = field("house_broad"), field("house_attic")

    # A panel is 4 by 4 points. Its rim is the same for every panel of a floor, so neighbours share their points, and
    # the four points inside move to the opening.
    i, j, back = t
    inside_u, inside_v = same(b.abs(i - 1.5), .5) * b.gt(1, b.abs(i - 1.5)), b.gt(1, b.abs(j - 1.5))
    inner = inside_u * inside_v
    rim_u = left + wide * i / 3
    rim_v = height * j / 3
    hole_u = left + wide / 2 + pane * (i - 1.5)
    hole_v = either(b.gt(j, 1.5), head, sill)
    depth = either(door, -size(RECESS) * b.seeded(1 - RECESS_VARIES, 1 + RECESS_VARIES, DOORWAY, 0), glass_out)
    middle = lambda: b.gt(.75, b.abs(b.split(b.position())[0] - 1.5)) * b.gt(.75, b.abs(b.split(b.position())[1] - 1.5))

    # No wall is true: every point of a panel stands a few millimetres in or out, plaster less than the ground floor's
    # stone, and one house more than another. A point's number is its column and row on its side, so neighbouring panels
    # and the jetty's underside agree where they meet. The corners and the eaves stay true, where sides and gables join.
    rough = b.seeded(1 - UNEVEN_VARIES, 1 + UNEVEN_VARIES, ROUGH, 0)

    def uneven(row, plaster):
        column = bay * 3 + i
        n = b.seeded(-1, 1, UNEVEN, (side * 256 + column) * 64 + row)
        true = b.max(same(column, 0), b.max(same(column, bays * 3), same(row, floors * 3)))
        return rough * (1 - true) * either(plaster, UNEVEN_PLASTER * n * n * n, UNEVEN_STONE * n * b.abs(n))

    out = uneven(floor * 3 + j, above)
    opened = stamp(only(panels, is_open), grid(4, 4, middle))
    opened = lay(opened, either(inner, hole_u, rim_u), bottom + either(inner, hole_v, rim_v), either(inner, -back * depth, out))
    blank = stamp(only(panels, 1 - is_open), grid(4, 4))
    blank = lay(blank, rim_u, bottom + rim_v, out)
    # The underside of the jetty joins the ground floor's wall to the one above.
    under = stamp(only(panels, (1 - above) * raised), grid(4, 2))
    under = lay(b.store(under, "house_upper", j), rim_u, ground, uneven(3, j))

    # The gables: 2 * COLUMNS + 1 columns under the roof, with a window in the middle.
    top = value("Roof Height") * (1 + value("Roof Variation") * b.seeded(-1, 1, RISE, 0))
    half_top = half_y + jetty + lean * (eave - ground)
    flare = b.min(.25, value("Roof Flare") * (1 + value("Roof Variation") * 3 * b.seeded(-1, 1, SWEEP, 0)))

    def roof(y):
        """The roof's upper surface above the top floor line, `y` metres from the ridge."""
        q = b.abs(y) / half_top
        inside = b.min(q, 1)
        # Past the wall it goes on straight.
        return top * (1 - inside * (1 - KNEE + flare) + flare * inside ** 4 - (q - inside) * (1 - KNEE - 3 * flare))

    slab = b.max(.03, top * ROOF_THICK)
    attic_half = b.min(size(WINDOW), half_y * .6) / 2
    attic_sill, attic_head = top * .1 + size(FRAME), top * .1 + size(FRAME) + b.min(size(TALL), top * .36)
    # The mapping widens the gable with the jetty and the lean, from half_y to half_top.
    under_roof = lambda place: b.max(.01, roof(place * half_top / half_y) - slab * .5)
    # A low roof has no room for the window.
    fits = b.gt(under_roof(attic_half + size(FRAME)), attic_head + size(FRAME)) * b.gt(attic_sill, size(FRAME + BAND * .6))
    gables = points(2, {"house_side": b.index() * 2 + 1, "house_upper": 1, "house_floor": 99, "house_low": eave, "house_left": -attic_half,
                        "house_wide": attic_half * 2, "house_pane": attic_half * 2, "house_sill": attic_sill, "house_head": attic_head,
                        "house_door": 0, "house_broad": 0, "house_open": 1, "house_attic": 1, "house_turn": 0, "house_high": top})
    step = b.abs(i - COLUMNS)
    out = either(b.gt(step, 1.5), attic_half + (half_y - attic_half) * (step - 1) / (COLUMNS - 1), attic_half * step)
    ceiling = under_roof(out)
    row = either(b.gt(step, 1.5), ceiling / under_roof(attic_half), 1)
    rise = either(b.gt(j, 2.5), ceiling, either(b.gt(j, 1.5), attic_head * row, either(b.gt(j, .5), attic_sill * row, 0)))
    centre = lambda: b.gt(1, b.abs(b.split(b.position())[0] - COLUMNS)) * b.gt(.75, b.abs(b.split(b.position())[1] - 1.5))
    gable = join([stamp(only(gables, fits), grid(2 * COLUMNS + 1, 4, centre)), stamp(only(gables, 1 - fits), grid(2 * COLUMNS + 1, 4))])
    gable = lay(gable, b.math("SIGN", i - COLUMNS) * out, eave + rise, -back * glass_out)
    # The front and back walls go on up to the roof.
    knee = points(2, {"house_side": b.index() * 2, "house_upper": 1})
    knee = lay(stamp(knee, grid(2, 2)), (i * 2 - 1) * half_x, eave + j * (roof(half_top) - slab * .5), 0)

    walls = join([opened, blank, under, gable, knee])
    part = field("house_part")
    walls = paint(walls, "Wall")
    walls = paint(walls, "Ground Wall", (1 - b.gt(upper, .001)) * b.gt(.5, part))
    walls = paint(walls, "Frame", b.gt(part, 1.5))
    pane_face = same(part, 1)
    walls = paint(paint(walls, "Glass", pane_face), "Door", pane_face * b.gt(door, .5))

    # Beams: chamfered boxes without a back, from (u, v) to (u, v), some metres wide, standing out from one depth to another.
    def beam(geometry, start, end, width, inner_depth, outer_depth):
        geometry = b.store(geometry, "house_from", b.xyz(*start, width), "FLOAT_VECTOR")
        geometry = b.store(geometry, "house_to", b.xyz(*end, 0), "FLOAT_VECTOR")
        return b.store(geometry, "house_deep", b.xyz(inner_depth, outer_depth, 0), "FLOAT_VECTOR")

    timbers = []
    # Posts stand at both ends of every upper bay. Those at the corners wrap round it.
    proud = size(POST_OUT) * relief
    floor, number, place = split(ring + 4, bays_x + 1, bays_y + 1)
    posts = points((ring + 4) * (floors - 1), {"house_side": number, "house_floor": floor, "house_bay": place, "house_upper": 1})
    floor, place, last = field("house_floor"), field("house_bay"), either(along(side), bays_y, bays_x)
    end = same(place, last) - same(place, 0)
    wrap = (1 - along(side)) * proud * b.abs(end)
    at = (place / last * 2 - 1) * half_of(side) + end * (wrap - post) / 2
    foot = ground + floor * storey_height
    timbers.append(beam(posts, (at, foot), (at, foot + storey_height), post + wrap, 0, proud))
    # A band runs along every floor line. The first one closes the jetty from below.
    index = b.index()
    bands = points(floors * 4, {"house_side": b.modulo(index, 4), "house_floor": b.floor(index / 4), "house_upper": 1})
    floor = field("house_floor")
    band_out = size(BAND_OUT) * relief
    reach = half_of(side) + (1 - along(side)) * band_out
    line = ground + floor * storey_height
    timbers.append(beam(bands, (-reach, line), (reach, line), band, -jetty * same(floor, 0), band_out))
    # A blank bay has a brace, a window crossed ones below its sill.
    braces = copies(only(panels, field("house_upper")), 2)
    braces = only(braces, 1 - (1 - is_open) * k)
    turn = b.math("FLOORED_MODULO", field("house_turn") + k, 2)
    low, high = bottom + band / 2, bottom + either(is_open, sill - size(FRAME), height - band / 2)
    from_u, to_u = left + post * .75, left + wide - post * .75
    timbers.append(beam(braces, (from_u, either(turn, high, low)), (to_u, either(turn, low, high)), size(BRACE), 0, size(BRACE_OUT) * relief))

    # Frames: four members round an opening, and the glazing bars.
    openings = copies(join([only(panels, is_open), only(gables, fits)]), 9)
    openings = only(openings, 1 - b.gt(k, 3.5) * b.max(door, b.max(b.gt(k, 6.5 + 2 * broad), attic * (1 - same(k, 4) - same(k, 6)))))
    u, low, high = left + wide / 2, bottom + sill, bottom + head
    frame, bar = size(FRAME), size(BAR)
    foot = b.min(frame, sill)  # a door's threshold is as high as the ground lets it
    reach = pane / 2 + frame
    across, first = b.gt(1.5, k), same(k, 0)
    turned = 1 - b.modulo(k, 2)  # the left one of the two uprights
    edge = u + (pane + frame) / 2 * (1 - turned * 2)
    member = [
        (either(across, u - reach, edge), either(across, either(first, low - foot / 2, high + frame / 2), low)),
        (either(across, u + reach, edge), either(across, either(first, low - foot / 2, high + frame / 2), high)),
    ]
    # Bars 4 to 5 lie level, the others stand: one in the middle, or three in a wide window.
    level = b.gt(5.5, k)
    level_at = low + (high - low) * either(attic, .5, (k - 3) / 3)
    stand_at = u + pane * either(broad, (k - 7) / 4, 0)
    bars = [
        (either(level, u - pane / 2, stand_at), either(level, level_at, low)),
        (either(level, u + pane / 2, stand_at), either(level, level_at, high)),
    ]
    is_bar = b.gt(k, 3.5)
    start, stop = (tuple(either(is_bar, x, y) for x, y in zip(*pair)) for pair in zip(bars, member))
    openings = beam(openings, start, stop, either(is_bar, bar, either(across * first, foot, frame)),
                    either(is_bar, glass_out, 0), either(is_bar, glass_out + size(BAR_OUT) * relief * (1 - level * .2), size(FRAME_OUT) * relief))

    box = b.add("GeometryNodeMeshCube").outputs["Mesh"]
    drop = b.add("GeometryNodeDeleteGeometry", domain="FACE")
    b.feed(drop.inputs["Geometry"], b.set_position(box, b.position() + b.xyz(0, 0, .5)))
    b.feed(drop.inputs["Selection"], b.gt(-.5, b.split(b.normal())[2]))
    box = drop.outputs["Geometry"]
    beams = join([paint(stamp(join(timbers), box), "Trim"), paint(stamp(openings, box), "Frame")])
    (u0, v0, width), (u1, v1, _) = (b.split(b.attribute("house_" + name, vector=True)) for name in ("from", "to"))
    near, far, _ = b.split(b.attribute("house_deep", vector=True))
    span = b.sqrt((u1 - u0) ** 2 + (v1 - v0) ** 2)
    a, w = t[0] + .5, t[1] * (1 - t[2] * CHAMFER) * width / span
    beams = lay(beams, u0 + (u1 - u0) * a - (v1 - v0) * w, v0 + (v1 - v0) * a + (u1 - u0) * w, near + (far - near) * t[2])

    # Fold the sides round the footprint: a quarter turn each, (x, -y), (y, x), (-x, y), (-y, -x).
    u, v, d = b.split(b.attribute("house_at", vector=True))
    off = b.gt(upper, .5) * (jetty + lean * (b.min(v, eave) - ground))
    x = u + b.max(-1, b.min(1, u / half_of(side))) * off
    y = either(along(side), half_x, half_y) + off + d
    away = 1 - b.gt(side, 1.5) * 2
    folded = b.xyz(away * either(along(side), y, x), away * either(along(side), x, -y), v)
    weld = b.add("GeometryNodeMergeByDistance")
    b.feed(weld.inputs["Geometry"], b.set_position(walls, folded))
    weld.inputs["Distance"].default_value = 1e-4
    beams = b.set_position(beams, folded)

    # The roof: a slab bent over the ridge.
    slab_mesh = b.add("GeometryNodeMeshCube")
    slab_mesh.inputs["Vertices Y"].default_value = 2 * SLICES + 1
    x, y, z = b.split(b.position())
    overhang = value("Overhang")
    y = y * 2 * (half_top + overhang)
    tiles = b.set_position(slab_mesh.outputs["Mesh"], b.xyz(
        x * 2 * (half_x + half_top - half_y + overhang * .75), y, eave + roof(y) - slab * (.5 - z)))
    whole_house = join([weld.outputs["Geometry"], beams, paint(tiles, "Roof")])
    clean = b.add("GeometryNodeRemoveAttribute")
    b.feed(clean.inputs["Geometry"], whole_house)
    clean.inputs["Pattern Mode"].default_value = "Wildcard"
    clean.inputs["Name"].default_value = "house_*"
    flat = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
    b.feed(flat.inputs["Geometry"], clean.outputs["Geometry"])
    b.feed(flat.inputs["Shade Smooth"], False)
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], flat.outputs["Geometry"])
    return {HOUSE: tree}


def material(name, rgb):
    made = bpy.data.materials.new(name)
    made.diffuse_color = (*rgb, 1)
    if made.node_tree:
        shader = made.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = made.diffuse_color
        shader.inputs["Roughness"].default_value = .8
    return made
