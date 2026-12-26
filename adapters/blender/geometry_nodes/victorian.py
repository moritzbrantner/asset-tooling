"""British Victorian buildings as groups (docs/geometry-nodes.md#victorian-terrace).

Victorian Terrace builds a row of terraced houses in brick. A wall is made of panels, a blank one or one with an
opening, each on its own wall line, so a canted bay is three more walls. Everything that stands in or on a wall is a box
from a list written as a table: a sash window is its box, its two sashes, their rails and bars, its panes, a sill and a
lintel. All parts are first laid out flat on their wall, as (u, v, d): metres along it, metres up, and metres before it.
One mapping then stands every part on its wall's line.

No outside tool builds such a house, so there is no oracle: the sizes are published measurements, named beside their
constants, and test/blender/victorian/victorian-terrace.test.ts measures the group against them.

The family stands apart from `buildings.py`, though Town House is laid out the same way (points with fields, a stamped
template, a panel with an opening): a run builds every group of its family, and when this was written (2026-12-25) the
Town House's tree took three times as long to build as a terrace's. `Parts` holds those ways of working here;
`buildings.py` has the same in its class `Part`.
"""
import math

import bpy

FAMILY = "victorian"
TERRACE = "Victorian Terrace"
GROUPS = (TERRACE,)
GEOMETRY_KINDS = {TERRACE: {"inputs": {}, "outputs": {"Mesh": "mesh"}}}


class Parts:
    """What every building here is made with: points that carry named fields, a template stamped on each point and
    placed by those fields, and paint by material slot. Working fields are named house_*, and a group removes them."""

    def __init__(self, c, b, materials):
        self.c, self.b, self.materials = c, b, materials

    def either(self, test, yes, no): return self.b.mix(test, no, yes)
    def same(self, a, k): return 1 - self.b.gt(self.b.abs(a - k), .5)  # for whole numbers
    def whole(self, a): return self.b.floor(a + .5)

    def points(self, count, fields):
        """A point per index with its named fields."""
        b = self.b
        made = b.add("GeometryNodePoints")
        b.feed(made.inputs["Count"], count)
        geometry = made.outputs[0]
        for name, field in fields.items():
            geometry = b.store(geometry, name, field)
        return geometry

    def copies(self, geometry, count):
        """Every point `count` times over, numbered by the field house_k."""
        b = self.b
        made = b.add("GeometryNodeDuplicateElements", domain="POINT")
        b.feed(made.inputs["Geometry"], geometry)
        b.feed(made.inputs["Amount"], count)
        return b.store(made.outputs["Geometry"], "house_k", self.c.F(b, made.outputs["Duplicate Index"]))

    def only(self, geometry, keep):
        b = self.b
        made = b.add("GeometryNodeSeparateGeometry", domain="POINT")
        b.feed(made.inputs["Geometry"], geometry)
        b.feed(made.inputs["Selection"], keep)
        return made.outputs["Selection"]

    def join(self, parts):
        made = self.b.add("GeometryNodeJoinGeometry")
        for part in parts:
            self.b.feed(made.inputs["Geometry"], part)
        return made.outputs["Geometry"]

    def stamp(self, geometry, template):
        """The template on every point, which hands its fields on. The template's own places are in house_t."""
        b = self.b
        made = b.add("GeometryNodeInstanceOnPoints")
        b.feed(made.inputs["Points"], geometry)
        b.feed(made.inputs["Instance"], b.store(template, "house_t", b.position(), "FLOAT_VECTOR"))
        real = b.add("GeometryNodeRealizeInstances")
        b.feed(real.inputs["Geometry"], made.outputs["Instances"])
        return real.outputs["Geometry"]

    def paint(self, geometry, slot, selection=True):
        b = self.b
        made = b.add("GeometryNodeSetMaterial")
        b.feed(made.inputs["Geometry"], geometry)
        b.feed(made.inputs["Selection"], selection)
        made.inputs["Material"].default_value = self.materials[slot]
        return made.outputs["Geometry"]

    def grid(self, columns, rows, hole=None):
        """Points at whole numbers from 0. `hole`, a selection of faces, is set back to z = -1; house_part is 1 there and 2 round it."""
        b = self.b
        made = b.add("GeometryNodeMeshGrid")
        for key, number in (("Vertices X", columns), ("Vertices Y", rows), ("Size X", columns - 1), ("Size Y", rows - 1)):
            made.inputs[key].default_value = number
        geometry = b.set_position(made.outputs["Mesh"], b.position() + b.xyz((columns - 1) / 2, (rows - 1) / 2, 0))
        if hole is None:
            return b.store(geometry, "house_part", 0, domain="FACE")
        push = b.add("GeometryNodeExtrudeMesh", mode="FACES")
        for key, field in (("Mesh", geometry), ("Selection", hole()), ("Offset", b.xyz(0, 0, -1)), ("Offset Scale", 1), ("Individual", False)):
            b.feed(push.inputs[key], field)
        part = self.c.F(b, push.outputs["Top"]) + self.c.F(b, push.outputs["Side"]) * 2
        return b.store(push.outputs["Mesh"], "house_part", part, domain="FACE")

    def when(self, test, geometry):
        b = self.b
        made = b.add("GeometryNodeSwitch", input_type="GEOMETRY")
        b.feed(made.inputs["Switch"], test)
        b.feed(made.inputs["True"], geometry)
        return made.outputs["Output"]

    def table(self, index, values):
        """The one of `values`, numbers or fields, that the whole number `index` picks."""
        b = self.b
        if all(isinstance(value, (int, float)) for value in values) and len(set(values)) == 1:
            return float(values[0])
        made = b.add("GeometryNodeIndexSwitch", data_type="FLOAT")
        while len(made.index_switch_items) < len(values):
            made.index_switch_items.new()
        b.feed(made.inputs["Index"], index)
        for at, value in enumerate(values):
            b.feed(made.inputs[at + 1], float(value) if isinstance(value, (int, float)) else value)
        return self.c.F(b, made.outputs["Output"])

    def rows(self, points, names, rows):
        """Every point once for each row, with the row's values as the fields house_<name>: a list of parts, written as a table."""
        made = self.copies(points, len(rows))
        k = self.b.attribute("house_k")
        for at, name in enumerate(names):
            made = self.b.store(made, "house_" + name, self.table(k, [row[at] for row in rows]))
        return made

    def lay(self, geometry, u, v, d):
        """Where a point is on its wall laid flat: metres along it, up, and before it."""
        return self.b.store(geometry, "house_at", self.b.xyz(u, v, d), "FLOAT_VECTOR")

    BOX = ("a0", "a1", "z0", "z1", "d0", "d1", "slot", "there")

    def boxes(self, points, rows):
        """Points for boxes on a wall, one for each row on every point. A row is: metres along the wall from and to,
        measured from the point's own place house_u; up from and to; before the wall from and to; the number of its
        material slot; and, where not every point has the part, whether this one has. The points keep their wall."""
        made = self.rows(points, self.BOX, [tuple(row) + (1,) * (len(self.BOX) - len(row)) for row in rows])
        return self.only(made, self.b.attribute("house_there"))

    def solid(self, points, slots):
        """A box for every point of `boxes`, laid flat on its wall, with its slot's material."""
        b = self.b
        cube = b.add("GeometryNodeMeshCube").outputs["Mesh"]
        made = self.stamp(points, cube)
        tx, ty, tz = b.split(b.attribute("house_t", vector=True))
        a0, a1, z0, z1, d0, d1, slot, _ = (b.attribute("house_" + name) for name in self.BOX)
        low, high = b.min(a0, a1), b.max(a0, a1)
        # Seen from before the wall, along it, out of it and up do not turn the way a cube's x, y and z do: its y runs into the wall.
        made = self.lay(made, b.attribute("house_u") + low + (high - low) * (tx + .5), z0 + (z1 - z0) * (tz + .5), d0 + (d1 - d0) * (.5 - ty))
        for index, name in enumerate(slots):
            made = self.paint(made, name, self.same(slot, index))
        return made

    def wall(self, geometry, x, y, along_x, along_y, u=0):
        """The wall its points are on: a place on its line, the line's direction seen from outside (left to right) and
        how far along it the points' own place is."""
        for name, value in (("ox", x), ("oy", y), ("cx", along_x), ("sy", along_y), ("u", u)):
            geometry = self.b.store(geometry, "house_" + name, value)
        return geometry

    def fold(self, geometry):
        """Stands what was laid flat (house_at) on its wall's line. A wall's outside is to the right of its direction."""
        b = self.b
        u, v, d = b.split(b.attribute("house_at", vector=True))
        ox, oy, cx, sy = (b.attribute("house_" + name) for name in ("ox", "oy", "cx", "sy"))
        return b.set_position(geometry, b.xyz(ox + cx * u + sy * d, oy + sy * u - cx * d, v))

    def metres(self, geometry, name="UVMap"):
        """A UV map in metres: every face is seen square on, with U level along it and V up it, up the slope on a roof.
        A texture of bricks or slates then has its courses level all round a building."""
        b = self.b
        geometry = b.store(geometry, "house_n", b.normal(), "FLOAT_VECTOR", "FACE")
        normal = b.attribute("house_n", vector=True)
        nx, ny, _ = b.split(normal)
        level = b.sqrt(nx * nx + ny * ny)
        flat = b.gt(.01, level)
        along = b.xyz(self.either(flat, 1, ny / b.max(level, .01) * -1), self.either(flat, 0, nx / b.max(level, .01)), 0)
        up, place = b.vmath("CROSS_PRODUCT", normal, along), b.position()
        return b.store(geometry, name, b.xyz(b.vmath("DOT_PRODUCT", place, along), b.vmath("DOT_PRODUCT", place, up), 0), "FLOAT2", "CORNER")


# Sizes are metres unless they are called shares. Where a number is from a source, the source is named;
# docs/geometry-nodes.md#victorian-terrace lists them all. "By eye" means no source gave it.
INCH = .0254
# A brick with its joint is 9 by 4 1/2 by 3 inches, the imperial brick (Wikipedia, "Brick"). Reveals, lintels, sills,
# flues and plinths are whole parts of it, so a brick texture on the metre UVs meets them on its joints.
BRICK, HALF_BRICK, COURSE = 9 * INCH, 4.5 * INCH, 3 * INCH

# Material slots by part, with a plain colour each. The four doors follow one another, in DOORS' order.
TERRACE_SLOTS = {
    "Brick": (.33, .13, .085), "Party Wall": (.3, .19, .15), "Arch Brick": (.42, .13, .07), "Dressings": (.68, .64, .55), "Slate": (.085, .095, .12),
    "Paintwork": (.78, .76, .7), "Sash Glass": (.03, .045, .055), "Interior": (.022, .02, .018), "Chimney Pots": (.5, .24, .13),
    "Ironwork": (.018, .018, .02), "Door Green": (.02, .09, .045), "Door Red": (.24, .02, .02), "Door Blue": (.02, .045, .15),
    "Door Black": (.012, .012, .012),
}
DOORS = ("Door Green", "Door Red", "Door Blue", "Door Black")

# The front. The hall with the door takes this share of the frontage and the room beside it the rest. The room's
# window is Window Width wide, by default 4 feet (Wikipedia, "Sash window": standard units about 4 feet wide), and the
# window over the door this share of it (by eye).
HALL, SMALL = .3, .66
# Storeys (by eye): an upper storey as a share of the ground storey, whose rooms are the taller; an upper window's
# height as a share of a ground-floor one's; and the wall kept over a window's head, under the floor above.
UPPER, UPPER_WINDOW, OVER_HEAD = .93, .883, .33
# An arch of brick over an opening (by eye): its rise as a share of the opening's width, how deep its ring of bricks
# is, how far it runs past the opening on each side, how far it stands before the wall, and the pieces it is built of.
ARCH_RISE, ARCH_DEEP, ARCH_PAST, ARCH_OUT, ARCH_PIECES = .125, BRICK, HALF_BRICK, .012, 8
RISER, TREAD = 6.5 * INCH, 11 * INCH  # a front step (by eye)
# A door: its leaf (by eye: 2 feet 9 by 6 feet 8), how deep it stands in the wall (a whole brick), its frame's
# members seen from the front and their depth, and the bar under the fanlight.
DOOR, DOOR_REVEAL, DOOR_FRAME, TRANSOM = (33 * INCH, 80 * INCH), BRICK, (.075, .1), .06
# The leaf: its thickness, how far stiles and rails stand before the panels, stiles and top rail, bottom rail, lock rail
# and its height, and the muntin between the panels (by eye, a four-panel door).
LEAF, PANEL_SUNK, DOOR_STILE, DOOR_BOTTOM, LOCK_RAIL, LOCK_UP, MUNTIN = .045, .014, .11, .22, .19, .9, .1

# A sash window. The box stands a half brick behind the wall's face, hidden but for BOX_SHOW behind the brick: London's
# Building Acts of 1709 (four inches back) and 1774 (behind the masonry), which the rest of England followed (Hull City
# Council, "The conservation and renewal of timber windows").
REVEAL, BOX_SHOW, BOX_DEEP = HALF_BRICK, .045, .155  # the box's depth: Camden sash specification, 155 mm
# The sashes, from the same specification: stiles 50, top rail 60, bottom rail 90, meeting rails 35, sash 49 thick,
# glazing bars 20 mm. The upper sash's horns are 70 mm (Haringey, "short Victorian horn").
STILE, TOP_RAIL, BOTTOM_RAIL, MEET, SASH_THICK, BAR, HORN = .05, .06, .09, .035, .049, .02, .07
# By eye: the upper sash behind the box's face, the bead between the sashes, the box's own sill and how far it stands out,
# the glass behind a sash's face, and the least width of a sash that has a bar down its middle.
SASH_BACK, PARTING, TIMBER_SILL, TIMBER_SILL_OUT, GLASS_BACK, BAR_LEAST = .016, .01, .045, .03, .02, .7

# Stone dressings (by eye, in courses of brick): a sill one course high, standing out and past the opening; a lintel
# three courses high, past the opening, how far it stands out plain and with Ornament; its keystone; the string course
# and the corbelled course under the eaves; and the hood over a door: past the door, out, thick, and its brackets' height.
SILL_OUT, SILL_PAST, LINTEL, LINTEL_PAST, LINTEL_OUT, KEY = .045, .05, 3 * COURSE, HALF_BRICK, (.012, .03), (.15, .03)
STRING_OUT, CORBEL, HOOD = .03, .055, (.2, .32, .09, .28)
# The pilasters beside a front door (by eye): how far their blocks stand past and before them, and the heights of the block
# at the foot and of the one at the head.
PILASTER = (.02, .28, .12)

# The canted bay. Its sides stand at 45 degrees to the wall, 135 inside (Wikipedia, "Bay window": 90, 135 and 150 are
# the usual angles). By eye: how far it stands out, the brick left beside each
# sash, the stone band over its windows and how far that stands out, its cornice (height, out), its roof's eaves and rise.
CANT, BAY_OUT, BAY_PIER, BAND_OUT, CORNICE, BAY_EAVES, BAY_RISE = math.radians(45), .6, .14, .02, (.09, .07), .06, .8

# A house's default size, 16 by 26 feet under a roof of 30 degrees, is the Victorian terrace of Forest of Dean District
# Council's "Residential design guide for alterations and extensions": about 5 metres (16 feet) wide, about 8 metres
# (26 feet) deep, the roof pitch about 30 degrees. A course of Countess slates, 20 by 10 inches with a 3 inch lap, shows
# 8 inches (H. Fidler, "Notes on Building Construction").
# The roof (by eye): how far the slates reach past the wall, the slab under them, a course's lower edge
# before the one below, the most courses, the ridge tiles (wide, high) and the verge past a gable end.
EAVES, ROOF_THICK, SLATE_THICK, MOST_COURSES, RIDGE_TILE, VERGE = .15, .08, .012, 60, (.24, .09), .05
GUTTER, PIPE, PIPE_IN = .11, .075, .03  # the gutter's width, the downpipe's, and the pipe from the party line (by eye)
# Chimneys: a flue is one brick square with half a brick between flues (R. Taylor, "Chimneys and Flues", The Building
# Conservation Directory, 1999), so a house's half of a stack is a flue and its two walls wide. The cap's two courses
# stand out a quarter brick (by eye). A pot: height, width at its foot and at its top, sides (by eye).
STACK_HALF, CAP_OUT, POT = 2 * BRICK - HALF_BRICK, HALF_BRICK / 2, (.42, .27, .2, 8)

# The front area (by eye; the bye-law streets' gardens were about 6 feet deep, Wikipedia, "Byelaw terraced house"):
# its wall's thickness and height, the coping, the gate, a pier's side and height, and the least depth that is fenced.
AREA_WALL, AREA_TALL, COPING, GATE, PIER, PIER_TALL, AREA_LEAST = BRICK, .6, .065, .85, BRICK, .95, .9

# What a panel of wall is: blank, or with a sash window or a door in it; and which wall it is on.
BLANK, SASH, DOORWAY = range(3)
FRONT, BACK, ON_BAY = range(3)
PANEL = ("ox", "oy", "cx", "sy", "u", "wide", "low", "high", "pane", "sill", "head", "kind", "face", "turn", "last", "there")
# One slot of the seed function per use.
T_ORNATE, T_BAY, T_BARS, T_DOOR = range(4)


def terrace(c):
    tree = c.tree(TERRACE, "A row of British Victorian terraced houses in brick: mirrored pairs with sash windows, canted bays, front steps, a slate roof and shared chimney stacks. One house, or a whole street side.")
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Which street: the colour of every front door and, with Variety, which pairs of houses differ from the rest.", 42, 0, 1000000)
    number, whole_number, yes_no = "NodeSocketFloat", "NodeSocketInt", "NodeSocketBool"
    for name, kind, description, default, low, high in [
        ("Houses", whole_number, "Houses in the row, along X. Neighbours are mirrored: doors stand in pairs, and so do chimney stacks.", 1, 1, 24),
        ("Frontage", number, "Metres of street one house takes, from party wall to party wall.", 16 * 12 * INCH, 3.6, 8),
        ("Depth", number, "Metres along Y from the front wall to the back wall. The ridge is over its middle.", 26 * 12 * INCH, 5, 12),
        ("Floors", whole_number, "Storeys under the roof, with the ground floor.", 2, 2, 3),
        ("Storey Height", number, "Metres from the ground floor to the floor above. Upper storeys are a little lower.", 3.05, 2.6, 3.8),
        ("Steps", whole_number, "Steps up to the front door. The ground floor is that many risers above the pavement.", 2, 0, 4),
        ("Bay Window", whole_number, "The canted bay beside the door: 0 none, 1 on the ground floor, 2 through two storeys.", 1, 0, 2),
        ("Window Width", number, "Metres across the opening of a room's sash window. The window over the door is two thirds of it, and a bay is as wide as takes one in its front. A narrow house cuts it down to fit.", 48 * INCH, .6, 1.8),
        ("Window Height", number, "Metres from the sill to the head of a ground-floor window. Upper windows are a little lower. A low storey cuts it down to fit under the floor above.", 72 * INCH, 1, 2.4),
        ("Sill Height", number, "Metres from a floor up to the sills of its windows.", 30 * INCH, .3, 1.2),
        ("Panes Across", whole_number, "Panes side by side in each sash, with a glazing bar between two: 1 one pane, 2 the Victorian two over two, 3 or 4 the older small panes. A sash under 0.7 m wide keeps one.", 2, 1, 4),
        ("Panes Up", whole_number, "Rows of panes in each sash, with a glazing bar between two rows.", 1, 1, 3),
        ("Arched Heads", yes_no, "Whether the windows and doors of the flat walls have an arch of brick over them, and not a stone lintel. A bay keeps its band of stone.", False, None, None),
        ("Door On Right", yes_no, "Whether the first house's door is on the right, seen from the street. The next house is its mirror image.", False, None, None),
        ("Ornament", whole_number, "How rich the front is. 0: plain stone lintels and sills. 1: lintels that stand out, with keystones, a string course, and stone pilasters beside the front door. 2: also a corbelled course with dentils under the eaves and a cornice on the bay. 3: also a hood on brackets over the door.", 1, 0, 3),
        ("Roof Pitch", number, "Degrees the roof rises from the eaves.", 30, 20, 55),
        ("Slate Course", number, "Metres of slope one course of slates shows. 0 leaves a plain slab.", 8 * INCH, 0, .6),
        ("Chimney Height", number, "Metres the stacks stand over the ridge, without their pots. 0 leaves them out.", .9, 0, 2.5),
        ("Front Area", number, "Metres between the front wall and the pavement, with a low wall, a gate and the neighbours' wall. Under 0.9 the house stands on the pavement.", 1.8, 0, 6),
        ("Left End", yes_no, "Whether the row ends on its left, seen from the street, with a gable wall in brick. Off leaves a flat party wall for the next piece.", False, None, None),
        ("Right End", yes_no, "Whether the row ends on its right with a gable wall in brick. Off leaves a flat party wall for the next piece.", False, None, None),
        ("Variety", number, "How far pairs of houses differ, as streets built a pair at a time do: 0 not at all; towards 1 more pairs get a smaller bay or none, plainer or richer ornament, and single panes where the street has bars (or two over two where it has none). Floors, eaves and spacing stay the same.", 0, 0, 1),
    ]:
        c.socket(tree, name, "INPUT", kind, description, default, low, high)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The row on the pavement, centred on its main walls' footprint, its front towards -Y (glTF +Z), with the UV map UVMap in metres and a material slot per part: " + ", ".join(TERRACE_SLOTS) + ".")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    value = lambda name: c.F(b, source[name])
    p = Parts(c, b, {name: material(name, rgb) for name, rgb in TERRACE_SLOTS.items()})
    either, same, whole, field = p.either, p.same, p.whole, b.attribute
    slot = {name: index for index, name in enumerate(TERRACE_SLOTS)}
    brick, stone, paint, glass, iron = (slot[name] for name in ("Brick", "Dressings", "Paintwork", "Sash Glass", "Ironwork"))
    over = lambda a, k: b.gt(a, k - .5)  # a whole number that is at least k
    clamp = lambda a, low, high: b.max(low, b.min(high, a))

    houses, frontage, depth, floors, storey = (value(name) for name in ("Houses", "Frontage", "Depth", "Floors", "Storey Height"))
    steps, area, chimney = value("Steps"), value("Front Area"), value("Chimney Height")
    upper = storey * UPPER
    ground = steps * RISER  # the ground floor over the pavement
    levels = [ground, ground + storey, ground + storey + upper, ground + storey + upper * 2]  # the floors, and the eaves
    eave = ground + storey + (floors - 1) * upper
    rise = b.math("TANGENT", value("Roof Pitch") * (math.pi / 180))
    ridge = eave + depth / 2 * rise
    front, party = depth * -.5, frontage / 2

    # What a house is, from its number in the row. A pair shares a chimney stack: its two houses are built alike.
    h = field("house_h")
    turned = b.modulo(h + value("Door On Right"), 2)
    hand = 1 - turned * 2  # 1 with the door on the left, seen from the street
    pair, variety = b.floor((h + value("Door On Right")) / 2), value("Variety")
    middle = (h - (houses - 1) / 2) * frontage
    ornament = clamp(whole(value("Ornament") + variety * b.seeded(-1.6, 1.6, T_ORNATE, pair)), 0, 3)
    bay_floors = b.max(0, b.min(value("Bay Window"), floors) - b.gt(variety * .5, b.seeded(0, 1, T_BAY, pair)))
    # A pair glazed the other way has single panes, or two over two in a street of single panes.
    other = b.gt(variety * .35, b.seeded(0, 1, T_BARS, pair))
    single = same(value("Panes Across") * value("Panes Up"), 1)
    panes_across, panes_up = either(other, either(single, 2, 1), value("Panes Across")), either(other, 1, value("Panes Up"))
    colour = b.floor(b.seeded(0, len(DOORS), T_DOOR, h))
    arched = value("Arched Heads")

    hall_wide = frontage * HALL
    room_wide = frontage - hall_wide
    hall_at, room_at = hall_wide / 2 - party, hall_wide / 2  # from the house's middle, the door's side negative
    # Windows have the sizes asked for, as far as the house has room: a head stays under the floor above, an opening inside its wall.
    sill_up = value("Sill Height")
    tall, tall_up = b.min(value("Window Height"), storey - sill_up - OVER_HEAD), b.min(value("Window Height") * UPPER_WINDOW, upper - sill_up - OVER_HEAD)
    main_wide = b.min(value("Window Width"), room_wide - .7)
    small_wide = b.min(main_wide * SMALL, hall_wide - .45)
    run, cant_long = BAY_OUT / math.tan(CANT), BAY_OUT / math.sin(CANT)  # a slanted side along the wall, and its own length
    bay_wide = b.min(main_wide + 2 * (BAY_PIER + run), room_wide - .5)  # a window's width and its two piers in the bay's front
    bay_front = bay_wide - 2 * run
    bay_x = middle + hand * room_at
    sills = [level + sill_up for level in levels[:3]]
    heads = [sills[0] + tall, sills[1] + tall_up, sills[2] + tall_up]
    # A door's head is level with the windows' beside it, but never lower than its leaf and a fanlight need.
    door_wide = b.min(DOOR[0], hall_wide - .4)
    door_head = b.min(b.max(heads[0], levels[0] + DOOR[1] + .4), levels[1] - OVER_HEAD)
    door_tall = b.min(DOOR[1], door_head - levels[0] - .3)
    bay_top = either(over(bay_floors, 2), heads[1], heads[0]) + LINTEL + CORNICE[0]

    # The panels of wall: per house and floor a hall and a room panel at the front and at the back, and three on a bay.
    panels = []
    for f in range(3):
        there = over(floors, f + 1) if f > 1 else 1
        low, top = (levels[f] if f else 0), levels[f + 1]
        covered = over(bay_floors, f + 1) if f < 2 else 0
        for face, oy, cx in ((FRONT, front, 1), (BACK, depth * .5, -1)):
            turn = hand * cx  # the back wall is seen from behind, where left and right change places
            door = f == 0
            panels.append((middle, oy, cx, 0, turn * hall_at, hall_wide, low, top - low, door_wide if door else small_wide,
                           levels[0] if door else sills[f], door_head if door else heads[f], DOORWAY if door else SASH, face, turn, 0, there))
            panels.append((middle, oy, cx, 0, turn * room_at, room_wide, low, top - low, main_wide, sills[f], heads[f],
                           1 - covered if face == FRONT else SASH, face, turn, 0, there))
    for f in range(2):
        last = same(bay_floors, f + 1)  # the bay's top storey ends under its own roof
        low = levels[f] if f else 0
        for side in (-1, 0, 1):
            wide = cant_long if side else bay_front
            panels.append((bay_x + side * (bay_wide / 2 - run / 2), front - (BAY_OUT / 2 if side else BAY_OUT), math.cos(CANT * side), math.sin(CANT * side),
                           0, wide, low, either(last, bay_top, levels[f + 1]) - low, wide - 2 * BAY_PIER, sills[f], heads[f], SASH, ON_BAY, 1, last, over(bay_floors, f + 1)))
    street = p.points(houses, {"house_h": b.index()})
    panels = p.only(p.rows(street, PANEL, panels), field("house_there"))
    u0, wide, low, high, pane, sill, head, kind, face, turn, last = (field("house_" + name) for name in PANEL[4:15])

    # A panel is 4 by 4 points: its rim, and inside it the opening's four corners, set back to the frame's far side.
    i, j, back = b.split(b.attribute("house_t", vector=True))
    inner = b.gt(1, b.abs(i - 1.5)) * b.gt(1, b.abs(j - 1.5))
    rim_u, rim_v = u0 + wide * (i / 3 - .5), low + high * j / 3
    # A door without steps starts on the pavement, where its panel does: the opening keeps a threshold of brick, so no
    # corner of the panel has three points in a line.
    hole_u, hole_v = u0 + pane * (i - 1.5), either(b.gt(j, 1.5), head, b.max(sill, low + .02))
    deep = either(same(kind, DOORWAY), DOOR_REVEAL + DOOR_FRAME[1], REVEAL + BOX_DEEP) + .02
    centre = lambda: b.gt(.75, b.abs(b.split(b.position())[0] - 1.5)) * b.gt(.75, b.abs(b.split(b.position())[1] - 1.5))
    opened = p.lay(p.stamp(p.only(panels, b.gt(kind, .5)), p.grid(4, 4, centre)), either(inner, hole_u, rim_u), either(inner, hole_v, rim_v), back * deep)
    blank = p.lay(p.stamp(p.only(panels, b.gt(.5, kind)), p.grid(4, 4)), rim_u, rim_v, 0)
    walls = p.paint(p.paint(p.join([opened, blank]), "Brick"), "Interior", same(field("house_part"), 1))
    weld = b.add("GeometryNodeMergeByDistance")
    b.feed(weld.inputs["Geometry"], p.fold(walls))
    weld.inputs["Distance"].default_value = 1e-4

    # A sash window, part by part: the box, the upper sash before the lower one, and the stone round the opening.
    half = pane / 2
    w2 = half - BOX_SHOW  # half the sashes' width
    box = (-(REVEAL + BOX_DEEP), -REVEAL)
    up1 = -(REVEAL + SASH_BACK)
    up0 = up1 - SASH_THICK
    lo1 = up0 - PARTING
    lo0 = lo1 - SASH_THICK
    top, foot, meet = head - BOX_SHOW, sill + TIMBER_SILL, (sill + head) / 2
    # Glazing bars: between panes side by side, as many as the sash has room for, and between rows of panes.
    across = either(b.gt(pane, BAR_LEAST), panes_across, 1)
    glazed = 2 * (w2 - STILE)  # the width of the glass
    upright = lambda low, high, far, near: [((n / across - .5) * glazed - BAR / 2, (n / across - .5) * glazed + BAR / 2, low, high, far + .012, near - .006, paint, over(across, n + 1)) for n in (1, 2, 3)]
    level = lambda low, high, far, near: [(STILE - w2, w2 - STILE, low + (high - low) * n / panes_up - BAR / 2, low + (high - low) * n / panes_up + BAR / 2, far + .012, near - .006, paint, over(panes_up, n + 1)) for n in (1, 2)]
    on_bay, rear = same(face, ON_BAY), same(face, BACK)
    own = 1 - on_bay  # an opening in a flat wall has its own sill and lintel; a bay's run round it
    rich = over(ornament, 1)
    proud = either(rich, LINTEL_OUT[1], LINTEL_OUT[0])
    reach = wide / 2 + SILL_OUT * math.tan(CANT / 2)  # a band's end, where it meets the next side's
    sashes = p.boxes(p.only(panels, same(kind, SASH)), [
        (-half, -w2, sill, head, *box, paint), (w2, half, sill, head, *box, paint), (-w2, w2, top, head, *box, paint),
        (-w2, w2, sill, foot, box[0], box[1] + TIMBER_SILL_OUT, paint),
        (-w2, STILE - w2, meet - MEET / 2 - HORN, top, up0, up1, paint), (w2 - STILE, w2, meet - MEET / 2 - HORN, top, up0, up1, paint),
        (STILE - w2, w2 - STILE, top - TOP_RAIL, top, up0, up1, paint), (STILE - w2, w2 - STILE, meet - MEET / 2, meet + MEET / 2, up0, up1, paint),
        *upright(meet + MEET / 2, top - TOP_RAIL, up0, up1), *level(meet + MEET / 2, top - TOP_RAIL, up0, up1),
        (STILE - w2, w2 - STILE, meet + MEET / 2, top - TOP_RAIL, up1 - GLASS_BACK - .006, up1 - GLASS_BACK, glass),
        (-w2, STILE - w2, foot, meet + MEET / 2, lo0, lo1, paint), (w2 - STILE, w2, foot, meet + MEET / 2, lo0, lo1, paint),
        (STILE - w2, w2 - STILE, foot, foot + BOTTOM_RAIL, lo0, lo1, paint), (STILE - w2, w2 - STILE, meet - MEET / 2, meet + MEET / 2, lo0, lo1, paint),
        *upright(foot + BOTTOM_RAIL, meet - MEET / 2, lo0, lo1), *level(foot + BOTTOM_RAIL, meet - MEET / 2, lo0, lo1),
        (STILE - w2, w2 - STILE, foot + BOTTOM_RAIL, meet - MEET / 2, lo1 - GLASS_BACK - .006, lo1 - GLASS_BACK, glass),
        (-half - SILL_PAST, half + SILL_PAST, sill - COURSE, sill, -REVEAL, SILL_OUT, stone, own),
        (-half - LINTEL_PAST, half + LINTEL_PAST, head, head + LINTEL, -.02, proud, stone, own * (1 - arched)),
        (-KEY[0] / 2, KEY[0] / 2, head - .02, head + LINTEL + .025, -.02, proud + KEY[1], stone, own * (1 - rear) * rich),
        (-reach, reach, sill - COURSE, sill, -REVEAL, SILL_OUT, stone, on_bay),
        (-reach, reach, head, head + LINTEL, -.02, BAND_OUT, stone, on_bay),
        (-reach - .02, reach + .02, head + LINTEL, head + LINTEL + CORNICE[0], 0, either(over(ornament, 2), CORNICE[1], BAND_OUT), stone, on_bay * last),
    ])

    # A door: its frame, the fanlight over a bar, a four-panel leaf, its furniture, the stone over it and the steps.
    w2 = half - DOOR_FRAME[0]
    frame = (-(DOOR_REVEAL + DOOR_FRAME[1]), -DOOR_REVEAL)
    leaf0 = frame[0] + .02
    leaf1 = leaf0 + LEAF
    raised = leaf1 + PANEL_SUNK
    leaf_top = sill + door_tall
    lock = sill + LOCK_UP
    painted = either(rear, paint, slot[DOORS[0]] + colour)
    at_front, hooded = 1 - rear, (1 - rear) * over(ornament, 3)
    knob = turn * (w2 - DOOR_STILE / 2)
    doors = p.boxes(p.only(panels, same(kind, DOORWAY)), [
        (-half, -w2, sill, head, *frame, paint), (w2, half, sill, head, *frame, paint), (-w2, w2, head - DOOR_FRAME[0], head, *frame, paint),
        (-w2, w2, leaf_top, leaf_top + TRANSOM, frame[0], frame[1] + .01, paint),
        (-w2, w2, leaf_top + TRANSOM, head - DOOR_FRAME[0], frame[0] + .04, frame[0] + .046, glass),
        (-w2, w2, sill, leaf_top, leaf0, leaf1, painted),
        (-w2, DOOR_STILE - w2, sill, leaf_top, leaf1, raised, painted), (w2 - DOOR_STILE, w2, sill, leaf_top, leaf1, raised, painted),
        (DOOR_STILE - w2, w2 - DOOR_STILE, leaf_top - DOOR_STILE, leaf_top, leaf1, raised, painted),
        (DOOR_STILE - w2, w2 - DOOR_STILE, lock - LOCK_RAIL / 2, lock + LOCK_RAIL / 2, leaf1, raised, painted),
        (DOOR_STILE - w2, w2 - DOOR_STILE, sill, sill + DOOR_BOTTOM, leaf1, raised, painted),
        (-MUNTIN / 2, MUNTIN / 2, sill + DOOR_BOTTOM, lock - LOCK_RAIL / 2, leaf1, raised, painted),
        (-MUNTIN / 2, MUNTIN / 2, lock + LOCK_RAIL / 2, leaf_top - DOOR_STILE, leaf1, raised, painted),
        (knob - .03, knob + .03, lock - .03, lock + .03, raised, raised + .05, iron),
        (-.11, .11, lock - .03, lock + .03, raised, raised + .008, iron, at_front),
        (-half - LINTEL_PAST, half + LINTEL_PAST, head, head + LINTEL, -.02, proud, stone, 1 - arched),
        (-KEY[0] / 2, KEY[0] / 2, head - .02, head + LINTEL + .025, -.02, proud + KEY[1], stone, at_front * rich),
        # With Ornament a front door stands between two pilasters of stone, as wide as the lintel reaches past it, each on a block and under one.
        *((at * half, at * (half + LINTEL_PAST), sill, head, 0, proud, stone, at_front * rich) for at in (-1, 1)),
        *((at * (half - PILASTER[0]), at * (half + LINTEL_PAST + PILASTER[0]), low, high, 0, proud + PILASTER[0], stone, at_front * rich)
          for at in (-1, 1) for low, high in ((sill, sill + PILASTER[1]), (head - PILASTER[2], head))),
        (-half - HOOD[0], half + HOOD[0], head + LINTEL, head + LINTEL + HOOD[2], 0, HOOD[1], stone, hooded),
        (-half - HOOD[0] + .03, -half - HOOD[0] + .14, head + LINTEL - HOOD[3], head + LINTEL, 0, HOOD[1] * .75, stone, hooded),
        (half + HOOD[0] - .14, half + HOOD[0] - .03, head + LINTEL - HOOD[3], head + LINTEL, 0, HOOD[1] * .75, stone, hooded),
        # The steps: the top one is the threshold, and each one below lies a tread further out.
        *((-half - .15, half + .15, 0, n * RISER, -DOOR_REVEAL, .05 + (steps - n) * TREAD, stone, over(steps, n)) for n in range(1, 5)),
    ])

    # What a whole house has, on its front wall's line: handed parts are measured from its middle towards its bay.
    fittings = p.wall(street, middle, front, 1, 0)
    side = lambda a: hand * a
    stack = b.gt(chimney, .01)
    stack_long = floors * 2 * (BRICK + HALF_BRICK) + HALF_BRICK  # a flue for every fireplace, front and back on each floor
    stack_y = (-(depth / 2 + stack_long / 2), -(depth / 2 - stack_long / 2))  # astride the ridge, measured back from the front wall
    stack_top = ridge + ROOF_THICK + chimney
    # The ridge tiles run from party wall to party wall, but stop at the house's stack, which is on the side away from
    # the door, and reach over the verge where the row ends in a gable. Measured from the house's middle along X.
    left_end, right_end = value("Left End"), value("Right End")
    ridge_x = (-party + stack * b.gt(0, hand) * STACK_HALF - same(h, 0) * left_end * VERGE, party - stack * b.gt(hand, 0) * STACK_HALF + same(h, houses - 1) * right_end * VERGE)
    fenced = b.gt(area, AREA_LEAST)
    gate = b.max(hall_at, GATE / 2 + PIER - party)
    stub = fenced * b.gt(gate - GATE / 2 - PIER + party, .005)  # a narrow house has no wall between its gate and its neighbour
    wall = (area - AREA_WALL, area)
    pier = (area - AREA_WALL / 2 - PIER / 2, area - AREA_WALL / 2 + PIER / 2)
    gutter = eave - EAVES * rise  # the slab's lower edge
    solids = [sashes, doors, p.boxes(fittings, [
        (-party, party, levels[1] - COURSE, levels[1] + COURSE, 0, STRING_OUT, stone, over(ornament, 1)),
        (-party, party, eave - COURSE, eave, 0, CORBEL, brick, over(ornament, 2)),
        (side(party - STACK_HALF - CAP_OUT), side(party), stack_top - 2 * COURSE, stack_top, stack_y[0] - CAP_OUT, stack_y[1] + CAP_OUT, brick, stack),
        (*ridge_x, ridge + ROOF_THICK - .03, ridge + ROOF_THICK + RIDGE_TILE[1], -(depth + RIDGE_TILE[0]) / 2, -(depth - RIDGE_TILE[0]) / 2, slot["Slate"]),
        (side(PIPE_IN - party), side(PIPE_IN + PIPE - party), 0, gutter, .02, .02 + PIPE, iron, b.gt(hand, 0)),
        (-party, party, gutter - .07, gutter + .03, EAVES - .03, EAVES + GUTTER, iron),
        (-party, party, gutter - .07, gutter + .03, -(depth + EAVES + GUTTER), -(depth + EAVES - .03), iron),
        # The front area: the wall along the pavement on both sides of the gate, its piers, and half of each neighbour's wall.
        (side(-party), side(gate - GATE / 2 - PIER), 0, AREA_TALL, *wall, brick, stub), (side(gate + GATE / 2 + PIER), side(party), 0, AREA_TALL, *wall, brick, fenced),
        (side(-party), side(gate - GATE / 2 - PIER), AREA_TALL, AREA_TALL + COPING, wall[0] - .02, wall[1] + .02, stone, stub),
        (side(gate + GATE / 2 + PIER), side(party), AREA_TALL, AREA_TALL + COPING, wall[0] - .02, wall[1] + .02, stone, fenced),
        (side(gate - GATE / 2 - PIER), side(gate - GATE / 2), 0, PIER_TALL, *pier, brick, fenced), (side(gate + GATE / 2), side(gate + GATE / 2 + PIER), 0, PIER_TALL, *pier, brick, fenced),
        (side(gate - GATE / 2 - PIER - .03), side(gate - GATE / 2 + .03), PIER_TALL, PIER_TALL + .08, pier[0] - .03, pier[1] + .03, stone, fenced),
        (side(gate + GATE / 2 - .03), side(gate + GATE / 2 + PIER + .03), PIER_TALL, PIER_TALL + .08, pier[0] - .03, pier[1] + .03, stone, fenced),
        (-party, AREA_WALL / 2 - party, 0, AREA_TALL, 0, wall[0], brick, fenced), (party - AREA_WALL / 2, party, 0, AREA_TALL, 0, wall[0], brick, fenced),
        (-party, AREA_WALL / 2 - party, AREA_TALL, AREA_TALL + COPING, 0, wall[0], stone, fenced), (party - AREA_WALL / 2, party, AREA_TALL, AREA_TALL + COPING, 0, wall[0], stone, fenced),
    ])]
    # Dentils: every other header of the course under the corbel stands out.
    dentils = p.copies(p.only(fittings, over(ornament, 2)), b.floor(frontage / BRICK))
    k = field("house_k")
    start = (k + .25) * BRICK - b.floor(frontage / BRICK) * BRICK / 2
    for name, amount in zip(p.BOX, (start, start + HALF_BRICK, eave - 2 * COURSE, eave - COURSE, 0, CORBEL, brick, 1)):
        dentils = b.store(dentils, "house_" + name, amount)
    solids = p.fold(p.solid(p.join([*solids, dentils]), TERRACE_SLOTS))

    def cube(along_y=2):
        """A cube a metre wide with that many points along Y."""
        made = b.add("GeometryNodeMeshCube")
        b.feed(made.inputs["Vertices Y"], along_y)
        return made.outputs["Mesh"]

    def without(mesh, faces):
        """The mesh less the faces chosen on it as it comes, before it is shaped."""
        drop = b.add("GeometryNodeDeleteGeometry", domain="FACE")
        b.feed(drop.inputs["Geometry"], mesh)
        b.feed(drop.inputs["Selection"], faces)
        return drop.outputs["Geometry"]

    # The body behind the panels: both party or gable walls, the ground and the slopes under the slates, as one piece
    # for the row. With the front and back panels it is closed all round.
    long = houses * frontage
    nx, ny, nz = b.split(b.normal())
    x, y, z = b.split(b.position())
    body = b.set_position(b.store(without(cube(3), b.gt(b.abs(ny), .5)), "house_x", nx, domain="FACE"),
                          b.xyz(x * long, y * depth, b.gt(z, 0) * (eave + (1 - b.abs(y) * 2) * depth / 2 * rise)))
    faces = field("house_x")  # -1 on the left end wall, 1 on the right
    body = p.paint(p.paint(body, "Brick"), "Party Wall", b.gt(-.5, faces) * (1 - left_end) + b.gt(faces, .5) * (1 - right_end))

    # The roof: one slab over the row, its upper side stepped into courses of slate. The rows of points come in pairs,
    # the lower edge of one course and the start of the next under it.
    course = value("Slate Course")
    slated = b.gt(course, 1e-4)
    reach = depth / 2 + EAVES
    courses = either(slated, clamp(whole(reach * b.sqrt(1 + rise * rise) / b.max(course, .02)), 2, MOST_COURSES), 1)
    row = b.abs(whole(y * courses * 4))
    line, lower = b.floor((row + 1) / 2), b.modulo(row, 2)
    out = b.math("SIGN", y) * line / courses * reach
    ends = lambda x: either(b.gt(x, 0), long / 2 + right_end * VERGE, -long / 2 - left_end * VERGE)
    # Where a course ends and the next one starts, two rows of points stand over one another: the slab's ends and its
    # underside would have a face without area there, and so would the top of a plain slab. Those faces are left out.
    step = b.gt(b.modulo(b.floor(b.abs(y) * courses * 4), 2), .5)
    bare = without(cube(courses * 4 + 1), step * b.gt(b.gt(b.abs(nx), .5) + b.gt(-.5, nz) + b.gt(nz, .5) * (1 - slated), .5))
    slab = b.set_position(bare, b.xyz(ends(x), out, eave + (depth / 2 - b.abs(out)) * rise + b.gt(z, 0) * (ROOF_THICK + slated * lower * SLATE_THICK)))

    tx, ty, tz = b.split(b.attribute("house_t", vector=True))
    # A house's half of its stack stands on the roof, astride the ridge, and its underside follows both slopes: no part
    # of it is in the plane of the end wall below, where a second face in the same place would show as a dark patch.
    stacks = b.set_position(p.stamp(p.only(street, stack), cube(3)), b.xyz(
        middle + hand * (party - STACK_HALF / 2) + tx * STACK_HALF, ty * stack_long,
        either(b.gt(tz, 0), stack_top - 2 * COURSE, ridge + ROOF_THICK - b.abs(ty) * stack_long * rise)))

    # An arch of brick over an opening: a ring bent over its head, from before the wall back to the frame, so the
    # opening's upper corners are filled and its head is the arch's curve. The frame behind it stays square.
    radius = pane * (.25 + ARCH_RISE ** 2) / (2 * ARCH_RISE)  # of the curve that rises ARCH_RISE of the width over the opening
    turn_to = (math.asin(ARCH_RISE / (.25 + ARCH_RISE ** 2)) + ARCH_PAST / radius) * 2 * ty  # the angle from straight up
    ring = radius + (tz + .5) * ARCH_DEEP
    arches = p.stamp(p.only(panels, b.gt(kind, .5) * (1 - same(face, ON_BAY)) * arched), cube(ARCH_PIECES + 1))
    arches = p.fold(p.lay(arches, u0 + ring * b.sin(turn_to), head - radius + ring * b.cos(turn_to),
                          either(b.gt(tx, 0), ARCH_OUT, either(same(kind, DOORWAY), -DOOR_REVEAL, -REVEAL))))

    # A bay behind its three panels: the wall side, the ground and the top as one piece, and its roof, hipped back to the wall.
    forward, bays = b.gt(0, ty), p.only(street, over(bay_floors, 1))
    bay = p.stamp(bays, without(cube(), b.gt(b.abs(nx), .5) + b.gt(-.5, ny)))
    bay = b.set_position(bay, b.xyz(bay_x + tx * either(forward, bay_front, bay_wide), front - forward * BAY_OUT, (tz + .5) * bay_top))
    below = b.gt(0, tz)
    bay_roof = b.set_position(p.stamp(bays, cube()), b.xyz(
        bay_x + tx * either(below, either(forward, bay_front, bay_wide) + 2 * BAY_EAVES, b.max(0, bay_front - 2 * BAY_OUT * math.tan(CANT / 2))),
        front - below * forward * (BAY_OUT + BAY_EAVES), bay_top + (1 - below) * BAY_OUT * BAY_RISE))
    hipped = b.add("GeometryNodeMergeByDistance")
    b.feed(hipped.inputs["Geometry"], bay_roof)
    hipped.inputs["Distance"].default_value = 1e-4

    # Chimney pots: one for every flue, in a row along the house's half of its stack.
    pot = b.add("GeometryNodeMeshCone", fill_type="NGON")
    for key, amount in (("Vertices", POT[3]), ("Radius Top", POT[2] / 2), ("Radius Bottom", POT[1] / 2), ("Depth", POT[0])):
        pot.inputs[key].default_value = amount
    pots = p.stamp(p.copies(p.only(street, stack), floors * 2), pot.outputs["Mesh"])
    pots = b.set_position(pots, b.attribute("house_t", vector=True) + b.xyz(
        middle + hand * (party - STACK_HALF / 2), (k - floors + .5) * (BRICK + HALF_BRICK), stack_top))

    whole_row = p.join([weld.outputs["Geometry"], solids, body, p.paint(p.join([slab, hipped.outputs["Geometry"]]), "Slate"),
                        p.paint(p.join([bay, stacks]), "Brick"), p.paint(arches, "Arch Brick"), p.paint(pots, "Chimney Pots")])
    # Should a setting ever flatten a part, its faces without area do not go out. The smallest face meant is over 100 mm2.
    whole_row = without(whole_row, b.gt(1e-5, c.F(b, b.add("GeometryNodeInputMeshFaceArea").outputs["Area"])))
    clean = b.add("GeometryNodeRemoveAttribute")
    b.feed(clean.inputs["Geometry"], p.metres(whole_row))
    clean.inputs["Pattern Mode"].default_value = "Wildcard"
    clean.inputs["Name"].default_value = "house_*"
    flat = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
    b.feed(flat.inputs["Geometry"], clean.outputs["Geometry"])
    b.feed(flat.inputs["Shade Smooth"], False)
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], flat.outputs["Geometry"])
    return tree


def build(c):
    return {TERRACE: terrace(c)}


def material(name, rgb):
    made = bpy.data.materials.new(name)
    made.diffuse_color = (*rgb, 1)
    if made.node_tree:
        shader = made.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = made.diffuse_color
        shader.inputs["Roughness"].default_value = .8
    return made
