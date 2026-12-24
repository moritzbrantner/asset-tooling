"""Town house shells as a group (asset-tooling#1249, docs/geometry-nodes.md).

Town House splits every side of a floor into even bays, as many as that floor's width takes, and each bay is a blank
panel, a window or the door. All parts are first laid out flat on their side, as (u, v, d): metres to the right of its
middle, metres up, and metres before the wall. One mapping then folds the four sides round the footprint, with the
jetty and the lean of the upper floors; walls and bands stretch with a wall that leans, openings, frames and posts
keep their size.

The arrangement (stone ground floor, jettied timber frame above, flared roof) and the proportions follow GenerateHouse
of French Houses by Shahriar Shahrabi (MIT, licenses/ircss-french-houses.txt). Its meshes and nodes are not used. Some
of its rules are written anew here, each said where it stands: how frames and floor beams are shaped and sized, where
a window stands on its floor, that windows go by the metre of wall and keep their size where a wall leans, and how the
ridge is made. test/blender/oracles/town-house.test.ts measures the group against it.
"""
import math

import bpy

FAMILY = "buildings"
HOUSE = "Town House"
GROUPS = (HOUSE,)
GEOMETRY_KINDS = {HOUSE: {"inputs": {}, "outputs": {"Mesh": "mesh"}}}

# Material slots by part, with a plain colour each.
SLOTS = {
    "Ground Wall": (.6, .54, .44), "Wall": (.82, .71, .53), "Trim": (.11, .055, .028), "Frame": (.17, .08, .04),
    "Glass": (.045, .11, .14), "Door": (.15, .065, .03), "Roof": (.42, .12, .055), "Dormer Roof": (.42, .12, .055),
    "Chimney": (.33, .29, .25), "Stone": (.38, .36, .33), "Planter": (.2, .12, .06), "Leaves": (.2, .3, .1), "Flowers": (.5, .16, .14),
}

# Sizes as shares of the floor height.
WINDOW, WIDE, TALL = .30, .67, .455  # the glass of a window and of a wide one, and how tall both are
# Windows are not all as tall: this share of them is shorter by that share of TALL, this share taller by that, and the
# rest differ by up to half of EVEN either way.
SHORT, LONG, EVEN = (.15, .12), (.2, .19), .13
# An upper window stands halfway up its floor, as French Houses' do ("Position windows in half way point on the floor").
# Its frame then leaves wall under the next band, without which the band does not read as a floor line
# (town-house-measure.ts, `standsOut`).
MIDDLE = .5
FRAME, BAR, POST, BRACE, BAND = .094, .034, .058, .042, .1  # how wide the members are seen from the front
FRAME_OUT, BAND_OUT, POST_OUT, BRACE_OUT, BAR_OUT = .0588, .037, .031, .026, .012  # how far they stand out, times Relief
CHAMFER = .6  # how much narrower a member's face is than its foot
# Two rules of French Houses' timbers (MIT, licenses/ircss-french-houses.txt), read from its GenerateHouse and WindowBeams
# groups. A frame's members are squares set on edge, 80 mm from the middle to a corner: a ridge as high as half the
# member is wide, on a foot that makes up the rest of how far it stands out. The beams along the floors' edges, which
# are the bands and the corner posts here, each draw their own radius from 45 to 80 mm: a member is that much more or
# less than the middle of that range, in girth and in how far it stands out.
ON_EDGE, GIRTH = .96, (.72, 1.28)
RECESS, RECESS_VARIES = .131, .2  # the door behind the wall, and the share by which one house sets it deeper or shallower than another
LEAST_BAY = .4
# Shares of the ground floor's height, of the roof's height, and others.
GROUND_HEAD, DOOR_WIDE, DOOR_HEAD, DOOR_FOOT = .18, .41, .86, .03
KNEE, ROOF_THICK = .185, .05
# Past the wall the roof falls at most this much per metre. French Houses' eaves hang 0.03 to 0.24 m under the top floor
# line whether the roof is shallow or steep (32 four-floor houses measured): a steep roof kicks out over its eaves.
EAVES_FALL = 1
GROUND_WINDOWS = .7  # how often a ground bay has a window, against an upper one
COLUMNS, SLICES = 5, 8  # of half a gable and of half the roof
# Roof tiles: how thick one is in metres, how wide against a course, how far its lower edge strays as a share of a
# course, and the most courses on one side and tiles along the ridge.
TILE_THICK, TILE_WIDE, TILE_RAGGED, MOST_COURSES, MOST_TILES = .032, .8, .16, 40, 80
# The ridge of a tiled roof, in metres. French Houses' slopes round off under their ridge tiles: they meet 0.08 m lower than
# straight slopes would, over the last 0.22 m to either side, and a crest of ridge tiles 0.07 m wide stands on them up to
# the roof's height (six houses measured at the gable's verge, asset-tooling#1288).
RIDGE = (.07, .08, .22)
# A dormer: at most this wide and tall as shares of the floor height, where its front stands between ridge and wall, the
# share of the roof above it that its wall may take, its roof as a share of its width, and how many of
# the places the seed fills. A chimney: its side and its height over the ridge, the same way, and its cap in metres.
DORMER, DORMER_AT, DORMER_ROOM, DORMER_RISE, DORMER_SHARE, CHIMNEY, CHIMNEY_CAP = (.42, .4), .78, .62, .42, .8, (.27, .3), .07
# A stone of the ground floor: its radius as shares of the floor height, metres it stands out, its corners and the most
# on one panel. A flower box: its height and depth as shares of the floor height.
STONE, STONE_OUT, STONE_SIDES, MOST_STONES, PLANTER = (.1, .24), .035, 7, 8, (.075, .09)

# Metres a wall's points stand in or out at most: the cube of a number between -1 and 1 for plaster, which is mostly
# true with a few dents, and its square for the ground floor's stone. A house has UNEVEN_VARIES more or less of both.
UNEVEN_PLASTER, UNEVEN_STONE, UNEVEN_VARIES = .0077, .0115, .5

# One slot of the seed function per use.
(OPEN, BROAD, TURN, DOOR_BAY, LEAN, RISE, SWEEP, TASTE, UNEVEN, ROUGH, DOORWAY, STATURE, RAGGED, WARP, DORMER_X, DORMER_IF,
 CHIMNEY_X, CHIMNEY_SIDE, CHIMNEY_OUT, STONE_U, STONE_V, STONE_SIZE, STONE_THICK, STONE_EDGE, PLANTED, GROWN, BLOOM, BLOOM_AT,
 BAND_GIRTH, POST_GIRTH) = range(30)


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
        ("Relief", "How far frames and timbers stand out. 1 is a seventeenth of the floor height for a frame's ridge.", 1, .1, 3),
        ("Reveal", "Metres the glass lies behind the face of its frame.", .07, 0, .5),
        ("Jetty", "Metres the upper floors stand out over the ground floor.", .25, 0, 1),
        ("Lean", "How far the upper walls may lean in or out, in metres per metre of height. The seed picks a lean up to this.", .03, 0, .1),
        ("Roof Height", "Metres from the top floor line to the ridge.", 3.6, .5, 20),
        ("Roof Variation", "How far the seed may change the roof's height, as a share of it. Its flare changes by three times that.", .1, 0, .3),
        ("Roof Flare", "How far the roof flattens towards its eaves, as a share of its height.", .08, 0, .25),
        ("Overhang", "Metres the eaves reach out before the wall. The gable ends reach three quarters of that.", .6, 0, 2),
        ("Tile Course", "Metres of roof one course of tiles covers. 0 leaves a plain slab.", .33, 0, 2),
        ("Stones", "Stones showing through the ground floor's plaster, to a square metre of blank wall.", 1.2, 0, 4),
        ("Flower Boxes", "The share of the upper windows with a flower box under them.", .45, 0, 1),
    ]:
        c.socket(tree, name, "INPUT", "NodeSocketFloat", description, default, low, high)
    c.socket(tree, "Floors", "INPUT", "NodeSocketInt", "Floors under the roof, with the ground floor.", 3, 1, 10)
    c.socket(tree, "Dormers", "INPUT", "NodeSocketInt", "Places for a dormer on each side of the roof. The seed fills four in five.", 3, 0, 8)
    c.socket(tree, "Chimneys", "INPUT", "NodeSocketInt", "Chimney stacks near the ridge.", 1, 0, 4)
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
    def bays_on(half, level):
        """
        How many bays a side has that is 2 * `half` wide on the ground, on the floor whose middle is `level` metres up (0
        for the ground floor). A floor has the bays its own width takes: French Houses sets its window places along each
        floor's edge, so a floor that leans out has more windows than one that leans in, all of them as wide (over 24 of
        its four-floor houses the windows go with the lean, r = 0.78). A bay is wide enough for a small framed opening
        at the floor's narrower end too.
        """
        wider = b.gt(level, ground) * (jetty + lean * (level - ground))
        narrower = wider - b.gt(level, ground) * b.abs(lean) * storey_height / 2
        return b.max(1, b.min(whole((half + wider) * 2 / value("Window Spacing")), b.floor((half + narrower) * 2 / size(LEAST_BAY))))

    # Every floor is given the places of the one with the most bays, and drops those it has no bay for.
    first_floor, top_floor = ground + storey_height / 2, b.max(eave - storey_height / 2, ground + storey_height / 2)
    most_x, most_y = (b.max(bays_on(half, 0), b.max(bays_on(half, first_floor), bays_on(half, top_floor))) for half in (half_x, half_y))
    post, band = size(POST), size(BAND)
    # The band along a floor line, counted from the first one, on a side: how much stouter it is than the next.
    girth = lambda line, number: b.seeded(*GIRTH, BAND_GIRTH, line * 4 + number)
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
    # Where the upper walls stand out or lean, a side is as much wider or narrower up there. A point moves by the share
    # of that which its `hold` has of the side's half: its own place, so that walls and bands stretch, or for a member
    # that keeps its size (an opening with its frame, a post, a flower box) the one place it is held at. French Houses'
    # windows are as wide on a floor that leans in as on one that leans out (asset-tooling#1283).
    lay = lambda geometry, u, v, d, hold=None: b.store(b.store(geometry, "house_at", b.xyz(u, v, d), "FLOAT_VECTOR"), "house_hold", u if hold is None else hold)

    # The panels: one point per floor, side and bay. Every number a panel draws depends on just those three.
    ring = (most_x + most_y) * 2

    def split(ring, first, second):
        """The floor, the side and the place along it of a point, `first` places on the front and `second` on a gable side."""
        index = b.index()
        floor = b.floor(index / ring)
        place = index - floor * ring
        back = b.gt(place, first + second - .5)
        place = place - back * (first + second)
        gable = b.gt(place, first - .5)
        return floor, back * 2 + gable, place - gable * first

    floor, number, bay = split(ring, most_x, most_y)
    panels = points(ring * floors, {"house_floor": floor, "house_side": number, "house_bay": bay})
    floor, bay = field("house_floor"), field("house_bay")
    above = b.gt(floor, .5)
    own = (floor * 4 + side) * 64 + bay
    bays = bays_on(half_of(side), above * (ground + (floor - .5) * storey_height))
    panels = only(panels, b.gt(bays - .5, bay))
    wide = half_of(side) * 2 / bays
    left = bay * wide - half_of(side)
    bottom, height = either(above, ground + (floor - 1) * storey_height, 0), either(above, storey_height, ground)
    door = (1 - above) * same(side, 0) * same(bay, b.floor(b.seeded(0, 1, DOOR_BAY, 0) * bays_on(half_x, 0)))
    # How much further out a point of an upper wall stands than the ground floor's, `v` metres up.
    shift = lambda v: above * (jetty + lean * (v - ground))
    # Windows go by the metre of wall, as French Houses' do: an upper floor whose bays are wider than they are where the
    # upper walls start, since it leans out, has that many more of them, and one that leans in fewer.
    metres = either(above, bays_on(half_of(side), ground + .001) / bays * (half_of(side) + shift(bottom + height / 2)) / (half_of(side) + jetty), 1)
    share = b.min(1, either(along(side), value("Gable Windows"), value("Windows")) * either(above, 1, GROUND_WINDOWS) * metres)
    # Even steps through the bays from a seeded start, so a row has its share of windows and spreads them.
    start = b.seeded(0, 1, OPEN, floor * 4 + side)
    window = b.gt(b.floor((bay + 1) * share + start) - b.floor(bay * share + start), .5) * (1 - door)
    # A house has its own taste for wide windows, around the share it is given.
    likely = value("Wide Windows")
    likely = likely + b.min(likely, 1 - likely) * b.seeded(-1, 1, TASTE, 0)
    broad = above * b.gt(likely, b.seeded(0, 1, BROAD, own))
    # An opening and its frame stay clear of the posts at the bay's ends and of the floor lines. They keep their size
    # where the wall leans, so their bay counts as wide as it is at the narrower end of its floor.
    room = wide * (1 + b.min(shift(bottom), shift(bottom + height)) / half_of(side)) - post * 1.5 - size(FRAME) * 2
    pane = b.max(.05, b.min(room, either(door, ground * DOOR_WIDE, either(broad, size(WIDE), size(WINDOW)))))
    highest = ground - size(FRAME + BAND * (GIRTH[1] / 2 + .1))
    ground_head = b.min(highest, ground * (1 - GROUND_HEAD))
    # A window is as tall as the next one, or one of the few that are shorter or taller.
    kind = b.seeded(0, 1, STATURE, own)
    tall = size(TALL) * (1 + either(b.gt(SHORT[0], kind), -SHORT[1], either(b.gt(kind, 1 - LONG[0]), LONG[1], (kind - .5) * EVEN)))
    sill = either(door, ground * DOOR_FOOT, either(above, size(MIDDLE) - tall / 2, b.max(size(FRAME) * 1.5, ground_head - tall)))
    head = either(door, b.min(highest, ground * DOOR_HEAD), either(above, size(MIDDLE) + tall / 2, ground_head))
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
    opened = lay(opened, either(inner, hole_u, rim_u), bottom + either(inner, hole_v, rim_v), either(inner, -back * depth, out), either(inner, left + wide / 2, rim_u))
    blank = stamp(only(panels, 1 - is_open), grid(4, 4))
    blank = lay(blank, rim_u, bottom + rim_v, out)
    # The underside of the jetty joins the ground floor's wall to the one above.
    under = stamp(only(panels, (1 - above) * raised), grid(4, 2))
    under = lay(b.store(under, "house_upper", j), rim_u, ground, uneven(3, j))

    # The gables: 2 * COLUMNS + 1 columns under the roof, with a window in the middle.
    top = value("Roof Height") * (1 + value("Roof Variation") * b.seeded(-1, 1, RISE, 0))
    half_top = half_y + jetty + lean * (eave - ground)
    flare = b.min(.25, value("Roof Flare") * (1 + value("Roof Variation") * 3 * b.seeded(-1, 1, SWEEP, 0)))
    course = value("Tile Course")
    tiled = b.gt(course, 1e-4)

    def roof(y):
        """The roof's upper surface above the top floor line, `y` metres from the ridge."""
        q = b.abs(y) / half_top
        inside = b.min(q, 1)
        # Under ridge tiles the slopes round off.
        round_off = tiled * RIDGE[1] * b.max(0, 1 - b.abs(y) / RIDGE[2]) ** 2
        # Past the wall it goes on straight, and no steeper than eaves are.
        return top * (1 - inside * (1 - KNEE + flare) + flare * inside ** 4 - (q - inside) * b.min(1 - KNEE - 3 * flare, EAVES_FALL * half_top / top)) - round_off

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
    # `hold` is the place a beam is held at where the wall leans, and whether it is: without it the beam stretches.
    # `footed` is whether the beam stands on a foot: its sides then rise straight from the wall to the inner depth,
    # and only narrow from there.
    def beam(geometry, start, end, width, inner_depth, outer_depth, chamfer=CHAMFER, hold=None, footed=0):
        if hold is not None:
            geometry = b.store(geometry, "house_grip", b.xyz(*hold, footed), "FLOAT_VECTOR")
        geometry = b.store(geometry, "house_from", b.xyz(*start, width), "FLOAT_VECTOR")
        geometry = b.store(geometry, "house_to", b.xyz(*end, 0), "FLOAT_VECTOR")
        return b.store(geometry, "house_deep", b.xyz(inner_depth, outer_depth, chamfer), "FLOAT_VECTOR")

    timbers = []
    # Posts stand at both ends of every upper bay. Those at the corners wrap round it.
    proud = size(POST_OUT) * relief
    floor, number, place = split(ring + 4, most_x + 1, most_y + 1)
    posts = points((ring + 4) * (floors - 1), {"house_side": number, "house_floor": floor, "house_bay": place, "house_upper": 1})
    floor, place = field("house_floor"), field("house_bay")
    last = bays_on(half_of(side), ground + (floor + .5) * storey_height)
    posts = only(posts, b.gt(last + .5, place))
    end = same(place, last) - same(place, 0)
    # A corner post has its own girth on every floor, the same seen from both of its sides. A side ends at the corner
    # the next one starts at.
    stout = either(b.abs(end), b.seeded(*GIRTH, POST_GIRTH, floor * 4 + b.modulo(side + same(place, last), 4)), 1)
    wrap = (1 - along(side)) * proud * stout * b.abs(end)
    stands = (place / last * 2 - 1) * half_of(side)
    at = stands + end * (wrap - post * stout) / 2
    foot = ground + floor * storey_height
    timbers.append(beam(posts, (at, foot), (at, foot + storey_height), post * stout + wrap, 0, proud * stout, hold=(stands, 1)))
    # A band runs along every floor line. The first one closes the jetty from below.
    index = b.index()
    bands = points(floors * 4, {"house_side": b.modulo(index, 4), "house_floor": b.floor(index / 4), "house_upper": 1})
    floor = field("house_floor")
    band_out = size(BAND_OUT) * relief
    # The front's and the back's bands run on over the ends of the gable sides' bands, each as far as that one stands out.
    reach = lambda next_side: half_of(side) + (1 - along(side)) * band_out * girth(floor, b.modulo(side + next_side, 4))
    line = ground + floor * storey_height
    timbers.append(beam(bands, (-reach(3), line), (reach(1), line), band * girth(floor, side), -jetty * same(floor, 0), band_out * girth(floor, side)))
    # A blank bay has a brace, a window crossed ones below its sill.
    braces = copies(only(panels, field("house_upper")), 2)
    braces = only(braces, 1 - (1 - is_open) * k)
    turn = b.math("FLOORED_MODULO", field("house_turn") + k, 2)
    # A brace runs from the band under its panel to the one over it. The first band lies under the first upper floor.
    storey = field("house_floor")
    low, high = bottom + band * girth(storey - 1, side) / 2, bottom + either(is_open, sill - size(FRAME), height - band * girth(storey, side) / 2)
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
                    either(is_bar, glass_out, b.max(.001, size(FRAME_OUT) * relief - frame / 2)), either(is_bar, glass_out + size(BAR_OUT) * relief * (1 - level * .2), size(FRAME_OUT) * relief),
                    either(is_bar, CHAMFER, ON_EDGE), hold=(u, 1 - attic), footed=1 - is_bar)

    def open_box(levels):
        """A unit box without its back, with `levels` rings of points from its foot at 0 to its face at 1."""
        made = b.add("GeometryNodeMeshCube")
        made.inputs["Vertices Z"].default_value = levels
        drop = b.add("GeometryNodeDeleteGeometry", domain="FACE")
        b.feed(drop.inputs["Geometry"], b.set_position(made.outputs["Mesh"], b.position() + b.xyz(0, 0, .5)))
        b.feed(drop.inputs["Selection"], b.gt(-.5, b.split(b.normal())[2]))
        return drop.outputs["Geometry"]

    # A frame's member has a ring of points more, where its foot ends and its ridge starts.
    is_frame = 1 - is_bar
    beams = join([
        paint(stamp(join(timbers), open_box(2)), "Trim"),
        paint(join([stamp(only(openings, is_bar), open_box(2)), stamp(only(openings, is_frame), open_box(3))]), "Frame"),
    ])
    (u0, v0, width), (u1, v1, _) = (b.split(b.attribute("house_" + name, vector=True)) for name in ("from", "to"))
    near, far, chamfer = b.split(b.attribute("house_deep", vector=True))
    grip, held, footed = b.split(b.attribute("house_grip", vector=True))
    span = b.sqrt((u1 - u0) ** 2 + (v1 - v0) ** 2)
    # How far up its narrowing a point is, and how far before the wall: a footed beam starts at the wall and narrows
    # over its upper half only.
    up = either(footed, b.max(0, t[2] * 2 - 1), t[2])
    proud_by = either(footed, b.min(1, t[2] * 2) * near + up * (far - near), near + (far - near) * t[2])
    a, w = t[0] + .5, t[1] * (1 - up * chamfer) * width / span
    across_u = u0 + (u1 - u0) * a - (v1 - v0) * w
    beams = lay(beams, across_u, v0 + (v1 - v0) * a + (u1 - u0) * w, proud_by, either(held, grip, across_u))

    # What hangs on a wall or stands on the roof is built from boxes, each a unit cube whose corners its own point places.
    cube = b.add("GeometryNodeMeshCube").outputs["Mesh"]
    tx, ty, tz = t

    # Stones show where the ground floor's plaster has come away, each with its own outline: over a blank panel, and
    # under a window's sill. A doorway has none.
    free = either(is_open, sill - size(FRAME) * 1.5, height - band)
    disc = b.add("GeometryNodeMeshCylinder", fill_type="NGON")
    disc.inputs["Vertices"].default_value, disc.inputs["Depth"].default_value = STONE_SIDES, 1
    drop = b.add("GeometryNodeDeleteGeometry", domain="FACE")
    b.feed(drop.inputs["Geometry"], disc.outputs["Mesh"])
    b.feed(drop.inputs["Selection"], disc.outputs["Bottom"])
    stones = copies(only(panels, (1 - upper) * (1 - door)), b.min(MOST_STONES, whole(value("Stones") * wide * free)))
    stone = own * 8 + k
    corner = b.modulo(whole(b.math("ARCTAN2", ty, tx) / (math.tau / STONE_SIDES)), STONE_SIDES)
    radius = b.max(.04, b.min(size(b.seeded(*STONE, STONE_SIZE, stone)), free / 2 - .02))
    spread = radius * b.seeded(.6, 1.1, STONE_EDGE, stone * 8 + corner) * (1 - b.gt(tz, 0) * .2)
    stones = lay(
        stamp(stones, drop.outputs["Geometry"]),
        left + radius * 1.3 + b.seeded(0, 1, STONE_U, stone) * b.max(0, wide - radius * 2.6) + tx * spread * 1.3,
        bottom + radius + b.seeded(0, 1, STONE_V, stone) * b.max(0, free - radius * 2) + ty * spread * .85,
        # From behind the wall's dents to before it.
        (tz + .5) * (STONE_OUT * b.seeded(.5, 1, STONE_THICK, stone) + .02) - .02)

    # Flower boxes hang under some upper windows: the box, and three clumps of leaves or flowers in it.
    planted = stamp(copies(only(panels, upper * is_open * b.gt(value("Flower Boxes"), b.seeded(0, 1, PLANTED, own))), 4), cube)
    clump, plant = b.gt(k, .5), own * 4 + k
    length, box_tall, box_deep = pane + size(FRAME) * 2, size(PLANTER[0]), size(PLANTER[1])
    narrow = 1 - clump * b.gt(tz, 0) * .45  # a clump is narrower at its top
    planted = lay(
        planted,
        left + wide / 2 + length * (clump * ((k - 2) * .31 + b.seeded(-.04, .04, BLOOM_AT, plant)) + tx * narrow * either(clump, b.seeded(.3, .42, BLOOM_AT, plant + 4096), 1)),
        bottom + sill - size(FRAME) - box_tall + clump * (box_tall - .01) + (tz + .5) * either(clump, box_tall * b.seeded(.9, 2.3, GROWN, plant), box_tall),
        # A box seen from the front is turned, not mirrored, so its faces keep looking outwards.
        box_deep * (.5 - ty * narrow * (1 - clump * .12)), left + wide / 2)
    planted = paint(paint(paint(planted, "Planter"), "Leaves", clump), "Flowers", clump * b.gt(b.seeded(0, 1, BLOOM, plant), .55))
    hung = join([paint(stones, "Stone"), planted])

    # Fold the sides round the footprint: a quarter turn each, (x, -y), (y, x), (-x, y), (-y, -x).
    u, v, d = b.split(b.attribute("house_at", vector=True))
    off = b.gt(upper, .5) * (jetty + lean * (b.min(v, eave) - ground))
    x = u + b.max(-1, b.min(1, b.attribute("house_hold") / half_of(side))) * off
    y = either(along(side), half_x, half_y) + off + d
    away = 1 - b.gt(side, 1.5) * 2
    folded = b.xyz(away * either(along(side), y, x), away * either(along(side), x, -y), v)
    weld = b.add("GeometryNodeMergeByDistance")
    b.feed(weld.inputs["Geometry"], b.set_position(walls, folded))
    weld.inputs["Distance"].default_value = 1e-4
    beams, hung = b.set_position(beams, folded), b.set_position(hung, folded)

    # The roof: a slab bent over the ridge, with the tiles on it.
    overhang = value("Overhang")
    reach, long = half_top + overhang, 2 * (half_x + half_top - half_y + overhang * .75)
    # A course rises from somewhat under the plain roof to as much over it at its highest tile: seen from the gable, the
    # roof's outline is on average where the plain roof's is.
    lift = tiled * TILE_THICK
    slab_mesh = b.add("GeometryNodeMeshCube")
    slab_mesh.inputs["Vertices Y"].default_value = 2 * SLICES + 1
    x, y, z = b.split(b.position())
    y = y * 2 * reach
    roofing = [paint(b.set_position(slab_mesh.outputs["Mesh"], b.xyz(x * long, y, eave + roof(y) - lift * .575 - .004 - slab * (.5 - z))), "Roof")]

    def when(test, geometry):
        made = b.add("GeometryNodeSwitch", input_type="GEOMETRY")
        b.feed(made.inputs["Switch"], test)
        b.feed(made.inputs["True"], geometry)
        return made.outputs["Output"]

    # Tiles: a sheet folded into courses and cut into tiles. Each tile starts under the course above and ends a tile's
    # thickness proud of the one below, and its lower edge sits a little higher or lower and further up or down the slope
    # than its neighbour's, as laid tiles do. The rows come in pairs, the lower edge of one course and the start of the
    # next, and the columns in pairs, the right edge of one tile and the left edge of the next.
    courses = b.max(2, b.min(MOST_COURSES, whole(reach / b.max(course, .05))))
    columns = b.max(2, b.min(MOST_TILES, whole(long / b.max(course * TILE_WIDE, .05))))
    sheet = b.add("GeometryNodeMeshGrid")
    for key, number in (("Vertices X", columns * 2), ("Size X", columns * 2 - 1), ("Vertices Y", courses * 4 + 1), ("Size Y", courses * 4)):
        b.feed(sheet.inputs[key], number)
    x, y, _ = b.split(b.position())
    row, column = b.abs(whole(y)), whole(x + columns - .5)
    line, lower = b.floor((row + 1) / 2), b.modulo(row, 2)
    tile = (b.floor(column / 2) * 128 + line) * 2 + b.gt(y, 0)
    # The ridge and the eaves stay straight: the roof's outline is then the plain roof's.
    out = b.math("SIGN", y) * (line + b.gt(line, .5) * b.gt(courses - .5, line) * b.seeded(-TILE_RAGGED, TILE_RAGGED, RAGGED, tile)) / courses * reach
    proud = lower * lift * b.seeded(.7, 1.15, WARP, tile)
    tiles = b.set_position(sheet.outputs["Mesh"], b.xyz((b.floor((column + 1) / 2) / columns - .5) * long, out, eave + roof(out) - lift * .575 + proud))
    ridge = b.add("GeometryNodeMeshCube")
    x, y, z = b.split(b.position())
    # The crest of ridge tiles stands on the rounded ridge, from a little inside it up to the roof's height.
    ridge = b.set_position(ridge.outputs["Mesh"], b.xyz(x * long, y * RIDGE[0], eave + top + (z - .5) * (RIDGE[1] + .03)))
    roofing.append(when(tiled, paint(join([tiles, ridge]), "Roof")))

    pick = lambda *values: values[0] if len(values) == 1 else either(same(k, len(values) - 1), values[-1], pick(*values[:-1]))

    # Dormers: a little gabled house with a window, on the front and on the back of the roof. The seed leaves some out.
    most = value("Dormers")
    index = b.index()
    behind = b.gt(index, most - .5)
    place = index - behind * most
    front_at = half_top * DORMER_AT
    room = roof(0) - roof(front_at)  # the roof still above a dormer's foot
    slope = room / b.max(front_at, .01)
    tall = b.min(size(DORMER[1]), room * DORMER_ROOM)
    broad_d = b.min(size(DORMER[0]), tall * 1.1)
    dormers = points(most * 2, {
        "house_x": ((place + .5) / b.max(most, 1) - .5 + b.seeded(-.12, .12, DORMER_X) / b.max(most, 1)) * half_x * 1.7,
        "house_y": behind * 2 - 1,
    })
    # A low or shallow roof has no room for them.
    fits = b.gt(tall, size(DORMER[1]) * .5) * b.gt(slope, .35) * b.gt(DORMER_SHARE, b.seeded(0, 1, DORMER_IF))
    dormers = stamp(copies(only(dormers, fits), 4), cube)
    dx, dy = field("house_x"), field("house_y")
    deep = b.min(front_at, tall / b.max(slope, .35) * 1.15)
    foot = eave + roof(front_at) - lift * .575
    # The walls, the roof with its ridge running into the main roof, the window's frame and its glass.
    across = pick(broad_d, broad_d * 1.45 * b.gt(0, tz), broad_d * .84, broad_d * .6)
    start = front_at + pick(0, .12, .03, .05)
    back = pick(deep, deep + .12 + broad_d * DORMER_RISE / b.max(slope, .35), .03, .03)
    low = foot + pick(0, tall - .01, tall * .1, tall * .2)
    high = pick(tall, broad_d * DORMER_RISE, tall * .8, tall * .6)
    # A back dormer is a front one turned half round, not mirrored, so its faces keep looking outwards.
    dormers = b.set_position(dormers, b.xyz(dx - dy * tx * across, dy * (start - (ty + .5) * back), low + (tz + .5) * high))
    dormers = paint(paint(paint(paint(dormers, "Wall"), "Dormer Roof", same(k, 1)), "Frame", same(k, 2)), "Glass", same(k, 3))
    roofing.append(dormers)

    # Chimneys: a stack through the roof near the ridge, with a cap.
    stacks = points(value("Chimneys"), {
        "house_x": b.seeded(-.75, .75, CHIMNEY_X) * half_x, "house_y": b.gt(b.seeded(0, 1, CHIMNEY_SIDE), .5) * 2 - 1,
        "house_low": b.seeded(.12, .34, CHIMNEY_OUT) * half_top,
    })
    stacks = stamp(copies(stacks, 2), cube)
    wide, away = size(CHIMNEY[0]) * (1 + k * .28), field("house_low")
    under, over = eave + roof(away) - wide, eave + top + size(CHIMNEY[1])
    stacks = b.set_position(stacks, b.xyz(dx + tx * wide, dy * away + ty * wide, either(k, over + (tz + .5) * CHIMNEY_CAP, under + (tz + .5) * (over - under))))
    roofing.append(paint(stacks, "Chimney"))
    whole_house = join([weld.outputs["Geometry"], beams, hung, *roofing])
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
