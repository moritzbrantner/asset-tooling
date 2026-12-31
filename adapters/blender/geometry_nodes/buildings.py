"""Town house shells, as parts and as one group (asset-tooling#1249, docs/geometry-nodes.md#town-house).

A house is built by part groups, each a node that does one thing: House Plan lays out the bays of every wall and the
eaves; Door and Windows each take bays for their openings and hand the bays on; Walls cuts the walls round what was
taken; Timber Frame, Wall Stones and Flower Boxes dress them; Roof stands on the eaves, closes its own gables and hands
on the places for Dormers and Chimneys; Join Parts makes one mesh of it. Town House is those same groups wired
together, so a graph of the parts and the one group are one source.

What travels between parts is geometry with named attributes (docs/geometry-nodes.md#between-the-parts-of-a-building):
a bay is a point that carries its wall's line, its rectangle on that wall and what was decided for it. Every part lays
its pieces out flat on their wall, as (u, v, d): metres along it, metres up, and metres before it. One mapping, `fold`,
then stands them on the wall's line, with the jetty and the lean of the upper floors; walls and bands stretch with a
wall that leans, openings, frames and posts keep their size.

The arrangement (stone ground floor, jettied timber frame above, flared roof) and the proportions follow GenerateHouse
of French Houses by Shahriar Shahrabi (MIT, licenses/ircss-french-houses.txt). Its meshes and nodes are not used. Some
of its rules are written anew here, each said where it stands: how frames and floor beams are shaped and sized, where
a window stands on its floor, that windows go by the metre of wall and keep their size where a wall leans, and how the
ridge is made. test/blender/oracles/town-house.test.ts measures Town House against it.
"""
import functools
import math

import bpy

FAMILY = "buildings"
HOUSE, PLAN, DOOR, WINDOW, WINDOWS, WALLS = "Town House", "House Plan", "Door", "Window", "Windows", "Walls"
TIMBER, STONES, BOXES, ROOF, DORMERS, CHIMNEYS, JOIN = "Timber Frame", "Wall Stones", "Flower Boxes", "Roof", "Dormers", "Chimneys", "Join Parts"
GROUPS = (HOUSE, PLAN, DOOR, WINDOW, WINDOWS, WALLS, TIMBER, STONES, BOXES, ROOF, DORMERS, CHIMNEYS, JOIN)
JOINED = 10  # how many parts Join Parts takes
GEOMETRY_KINDS = {
    HOUSE: {"inputs": {}, "outputs": {"Mesh": "mesh"}},
    PLAN: {"inputs": {}, "outputs": {"Bays": "points", "Eaves": "curve", "Outline": "curve"}},
    DOOR: {"inputs": {"Bays": "points"}, "outputs": {"Mesh": "mesh", "Bays": "points"}},
    WINDOW: {"inputs": {}, "outputs": {"Mesh": "mesh"}},
    WINDOWS: {
        "inputs": {"Bays": "points", "Gable Bays": "points", "Window": "mesh", "Wide Window": "mesh", "Gable Window": "mesh"},
        "outputs": {"Mesh": "mesh", "Bays": "points", "Sills": "points"},
    },
    WALLS: {"inputs": {"Bays": "points"}, "outputs": {"Mesh": "mesh"}},
    TIMBER: {"inputs": {"Bays": "points"}, "outputs": {"Mesh": "mesh"}},
    STONES: {"inputs": {"Bays": "points"}, "outputs": {"Mesh": "mesh"}},
    BOXES: {"inputs": {"Sills": "points"}, "outputs": {"Mesh": "mesh"}},
    ROOF: {"inputs": {"Eaves": "curve"}, "outputs": {"Mesh": "mesh", "Gable Bays": "points", "Dormer Places": "points", "Chimney Places": "points"}},
    DORMERS: {"inputs": {"Places": "points"}, "outputs": {"Mesh": "mesh"}},
    CHIMNEYS: {"inputs": {"Places": "points"}, "outputs": {"Mesh": "mesh"}},
    JOIN: {"inputs": {f"Part {number}": "mesh" for number in range(1, JOINED + 1)}, "outputs": {"Mesh": "mesh"}},
}

# Material slots by part, with a plain colour each. A face also carries its slot's number, counted from 1, as
# `part_slot`: files give two inputs' materials of one name a slot each, so a part that takes meshes paints them again
# by that number.
SLOTS = {
    "Wall": (.82, .71, .53), "Ground Wall": (.6, .54, .44), "Frame": (.17, .08, .04), "Glass": (.045, .11, .14), "Door": (.15, .065, .03),
    "Trim": (.11, .055, .028), "Stone": (.38, .36, .33), "Planter": (.2, .12, .06), "Leaves": (.2, .3, .1), "Flowers": (.5, .16, .14),
    "Roof": (.42, .12, .055), "Dormer Roof": (.42, .12, .055), "Chimney": (.33, .29, .25), "Shutter": (.12, .2, .17),
}

# Sizes as shares of the floor height.
WINDOW_WIDE, WIDE, TALL = .30, .67, .455  # the glass of a window and of a wide one, and how tall both are
# Windows are not all as tall: this share of them is shorter by that share of their height, this share taller by that,
# and the rest differ by up to half of EVEN either way.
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
# A window's own extras, in metres: a sill board's height and how far it reaches past the frame to either side; a
# shutter's thickness, and its two ledges' height, thickness and places up the shutter.
SILL_BOARD, SHUTTER, LEDGE = (.045, .04), .03, (.09, .02, .18, .82)

# Metres a wall's points stand in or out at most: the cube of a number between -1 and 1 for plaster, which is mostly
# true with a few dents, and its square for the ground floor's stone. A house has UNEVEN_VARIES more or less of both.
UNEVEN_PLASTER, UNEVEN_STONE, UNEVEN_VARIES = .0077, .0115, .5

# One slot of the seed function per use.
(OPEN, BROAD, TURN, DOOR_BAY, LEAN, RISE, SWEEP, TASTE, UNEVEN, ROUGH, DOORWAY, STATURE, RAGGED, WARP, DORMER_X, DORMER_IF,
 CHIMNEY_X, CHIMNEY_SIDE, CHIMNEY_OUT, STONE_U, STONE_V, STONE_SIZE, STONE_THICK, STONE_EDGE, PLANTED, GROWN, BLOOM, BLOOM_AT,
 BAND_GIRTH, POST_GIRTH) = range(30)



class Part:
    """One part group and what every part is made with: points that carry named fields, a template stamped on each
    point and placed by those fields, paint by material slot, and the mapping that stands what was laid out flat on its
    wall. Fields are named house_*: docs/geometry-nodes.md#between-the-parts-of-a-building says what each one that
    travels from part to part is. One that is missing reads as 0. A part takes them off the meshes it hands on."""

    def __init__(self, kit, name, description, shared=False):
        """`shared` makes a group that the parts use inside them and that is no step of its own, as furniture.py's parts
        are: Blender takes longer for every node the more nodes a tree already has, and a run builds the whole family."""
        self.kit, self.c, self.materials = kit, kit.c, kit.materials
        self.tree = self.c.tree(f"{FAMILY}.{name}" if shared else name, description, modifier=not shared)
        self.b = None

    def socket(self, name, kind, description, default=None, low=None, high=None, out=False):
        types = {"float": "NodeSocketFloat", "int": "NodeSocketInt", "bool": "NodeSocketBool", "geometry": "NodeSocketGeometry"}
        return self.c.socket(self.tree, name, "OUTPUT" if out else "INPUT", types[kind], description, default, low, high)

    def start(self):
        """After the sockets: the builder, and the group's inputs and outputs."""
        self.b = self.c.Builder(self.tree)
        self.source = self.b.add("NodeGroupInput").outputs
        self.result = self.b.add("NodeGroupOutput").inputs
        return self.b

    def use(self, shared, **inputs):
        """A node of one of the family's shared groups, its inputs by name (an underscore for a space): its outputs."""
        made = self.b.add("GeometryNodeGroup")
        made.node_tree = self.kit.shared[shared]
        for name, value in inputs.items():
            self.b.feed(made.inputs[name.replace("_", " ")], value)
        return made.outputs

    def value(self, name): return self.c.F(self.b, self.source[name])

    def either(self, test, yes, no):
        """`yes` where the test holds and `no` where it does not: exactly one of the two, in one node."""
        made = self.b.add("ShaderNodeMix", data_type="FLOAT", clamp_factor=False)
        for socket, value in ((0, test), (2, no), (3, yes)):
            self.b.feed(made.inputs[socket], value)
        return self.c.F(self.b, made.outputs[0])

    def same(self, a, k):
        """Whether two whole numbers are the same."""
        made = self.b.add("FunctionNodeCompare", data_type="FLOAT", operation="EQUAL")
        self.b.feed(made.inputs["A"], a)
        self.b.feed(made.inputs["B"], k)
        made.inputs["Epsilon"].default_value = .5
        return self.c.F(self.b, made.outputs["Result"])

    def whole(self, a): return self.b.floor(a + .5)

    def fields(self, *names):
        made = tuple(self.b.attribute("house_" + name) for name in names)
        return made[0] if len(made) == 1 else made

    def keep(self, geometry, fields):
        for name, field in fields.items():
            geometry = self.b.store(geometry, "house_" + name, field, "FLOAT_VECTOR" if isinstance(field, self.c.V) else "FLOAT")
        return geometry

    def points(self, count, fields):
        """A point per index with its named fields."""
        made = self.b.add("GeometryNodePoints")
        self.b.feed(made.inputs["Count"], count)
        return self.keep(made.outputs[0], fields)

    def copies(self, geometry, count):
        """Every point `count` times over, numbered by the field house_k."""
        made = self.b.add("GeometryNodeDuplicateElements", domain="POINT")
        self.b.feed(made.inputs["Geometry"], geometry)
        self.b.feed(made.inputs["Amount"], count)
        return self.b.store(made.outputs["Geometry"], "house_k", self.c.F(self.b, made.outputs["Duplicate Index"]))

    def only(self, geometry, keep, domain="POINT"):
        made = self.b.add("GeometryNodeSeparateGeometry", domain=domain)
        self.b.feed(made.inputs["Geometry"], geometry)
        self.b.feed(made.inputs["Selection"], keep)
        return made.outputs["Selection"]

    def join(self, parts):
        made = self.b.add("GeometryNodeJoinGeometry")
        # A multi-input socket lists its links last made first; made in reverse, the parts join in the order given.
        for part in reversed(parts):
            self.b.feed(made.inputs["Geometry"], part)
        return made.outputs["Geometry"]

    def stamp(self, geometry, template):
        """The template on every point, which hands its fields on. The template's own places are in house_t."""
        made = self.b.add("GeometryNodeInstanceOnPoints")
        self.b.feed(made.inputs["Points"], geometry)
        self.b.feed(made.inputs["Instance"], self.b.store(template, "house_t", self.b.position(), "FLOAT_VECTOR"))
        real = self.b.add("GeometryNodeRealizeInstances")
        self.b.feed(real.inputs["Geometry"], made.outputs["Instances"])
        return real.outputs["Geometry"]

    def paint(self, geometry, slot, selection=True):
        """The slot's material on the selected faces, and its number as part_slot."""
        made = self.b.add("GeometryNodeSetMaterial")
        self.b.feed(made.inputs["Geometry"], geometry)
        self.b.feed(made.inputs["Selection"], selection)
        made.inputs["Material"].default_value = self.materials[slot]
        named = self.b.add("GeometryNodeStoreNamedAttribute", data_type="FLOAT", domain="FACE")
        self.b.feed(named.inputs["Geometry"], made.outputs["Geometry"])
        self.b.feed(named.inputs["Selection"], selection)
        named.inputs["Name"].default_value = "part_slot"
        named.inputs["Value"].default_value = list(SLOTS).index(slot) + 1
        return named.outputs["Geometry"]

    def painted_again(self, geometry):
        """Every face's material by its part_slot: a mesh that came through a file has materials of its own."""
        slot = self.b.attribute("part_slot")
        for number, name in enumerate(SLOTS, 1):
            match = self.b.add("FunctionNodeCompare", data_type="FLOAT", operation="EQUAL")
            self.b.feed(match.inputs["A"], slot)
            match.inputs["B"].default_value, match.inputs["Epsilon"].default_value = number, .25
            made = self.b.add("GeometryNodeSetMaterial")
            self.b.feed(made.inputs["Geometry"], geometry)
            self.b.feed(made.inputs["Selection"], match.outputs["Result"])
            made.inputs["Material"].default_value = self.materials[name]
            geometry = made.outputs["Geometry"]
        return geometry

    def grid(self, columns, rows):
        """Points at whole numbers from 0."""
        made = self.b.add("GeometryNodeMeshGrid")
        for key, number in (("Vertices X", columns), ("Vertices Y", rows), ("Size X", columns - 1), ("Size Y", rows - 1)):
            made.inputs[key].default_value = number
        return self.b.set_position(made.outputs["Mesh"], self.b.position() + self.b.xyz((columns - 1) / 2, (rows - 1) / 2, 0))

    def without(self, mesh, faces, mode="ONLY_FACE"):
        """The mesh without those faces; their points stay, unless `mode` is ALL."""
        made = self.b.add("GeometryNodeDeleteGeometry", domain="FACE", mode=mode)
        self.b.feed(made.inputs["Geometry"], mesh)
        self.b.feed(made.inputs["Selection"], faces)
        return made.outputs["Geometry"]

    def when(self, test, geometry, otherwise=None):
        made = self.b.add("GeometryNodeSwitch", input_type="GEOMETRY")
        self.b.feed(made.inputs["Switch"], test)
        self.b.feed(made.inputs["True"], geometry)
        if otherwise is not None:
            self.b.feed(made.inputs["False"], otherwise)
        return made.outputs["Output"]

    def single(self, geometry, name, vector=False, domain="POINT"):
        """The largest value a named field has on a geometry: what every element agrees on, as one number."""
        made = self.b.add("GeometryNodeAttributeStatistic", data_type="FLOAT_VECTOR" if vector else "FLOAT", domain=domain)
        self.b.feed(made.inputs["Geometry"], geometry)
        self.b.feed(next(socket for socket in made.inputs if socket.name == "Attribute" and socket.enabled), self.b.attribute(name, vector))
        return (self.c.V if vector else self.c.F)(self.b, next(socket for socket in made.outputs if socket.name == "Max" and socket.enabled))

    def seeded_by(self, geometry):
        """Draw from the seed a plan or a roof handed on with its geometry."""
        self.b.seed = self.single(geometry, "house_seed")

    def lay(self, geometry, u, v, d, hold=None):
        """Where a point is on its wall laid flat. Where the upper walls stand out or lean, a wall is as much wider or
        narrower up there. A point moves by the share of that which its `hold` has of the wall's half: its own place, so
        that walls and bands stretch, or for a member that keeps its size (an opening with its frame, a post, a flower
        box) the one place it is held at. French Houses' windows are as wide on a floor that leans in as on one that
        leans out (asset-tooling#1283)."""
        return self.b.store(self.b.store(geometry, "house_at", self.b.xyz(u, v, d), "FLOAT_VECTOR"), "house_hold", u if hold is None else hold)

    def fold(self, geometry):
        """Stands what was laid flat on its wall's line (`fold_tree`)."""
        return self.use("fold", Geometry=geometry)["Geometry"]

    def beam(self, geometry, start, end, width, inner_depth, outer_depth, chamfer=CHAMFER, hold=None, footed=0):
        """Says what beam a point is: a chamfered box without a back, from (u, v) to (u, v), some metres wide, standing
        out from one depth to another. `hold` is the place a beam is held at where the wall leans, and whether it is:
        without it the beam stretches. `footed` is whether the beam stands on a foot: its sides then rise straight from
        the wall to the inner depth, and only narrow from there."""
        b = self.b
        if hold is not None:
            geometry = b.store(geometry, "house_grip", b.xyz(*hold, footed), "FLOAT_VECTOR")
        geometry = b.store(geometry, "house_from", b.xyz(*start, width), "FLOAT_VECTOR")
        geometry = b.store(geometry, "house_to", b.xyz(*end, 0), "FLOAT_VECTOR")
        return b.store(geometry, "house_deep", b.xyz(inner_depth, outer_depth, chamfer), "FLOAT_VECTOR")

    def open_box(self, levels):
        """A unit box without its back, with `levels` rings of points from its foot at 0 to its face at 1."""
        b = self.b
        made = b.add("GeometryNodeMeshCube")
        made.inputs["Vertices Z"].default_value = levels
        drop = b.add("GeometryNodeDeleteGeometry", domain="FACE")
        b.feed(drop.inputs["Geometry"], b.set_position(made.outputs["Mesh"], b.position() + b.xyz(0, 0, .5)))
        b.feed(drop.inputs["Selection"], b.gt(-.5, b.split(b.normal())[2]))
        return drop.outputs["Geometry"]

    def beams(self, geometry):
        """The boxes stamped on beams, laid flat. Returns them and how far along its beam each point is, from 0 to 1."""
        b, either = self.b, self.either
        t = b.split(b.attribute("house_t", vector=True))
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
        return self.lay(geometry, across_u, v0 + (v1 - v0) * a + (u1 - u0) * w, proud_by, either(held, grip, across_u)), a

    def boxes(self, geometry, u, v, d):
        """A unit cube on every point, laid flat: each of `u`, `v` and `d` is where the box starts and ends that way.
        Seen from before the wall, a cube's y runs into it."""
        b = self.b
        made = self.stamp(geometry, b.add("GeometryNodeMeshCube").outputs["Mesh"])
        tx, ty, tz = b.split(b.attribute("house_t", vector=True))
        return made, (u[0] + (u[1] - u[0]) * (tx + .5), v[0] + (v[1] - v[0]) * (tz + .5), d[0] + (d[1] - d[0]) * (.5 - ty)), (tx + .5, tz + .5)

    def recess(self, points):
        """A square on every point and the same square set back, joined by four sides: what fills an opening. The
        square's corners are at 0 and 1, the one set back is at -1 in house_t; house_part is 1 on it and 2 on the sides."""
        b = self.b
        push = b.add("GeometryNodeExtrudeMesh", mode="FACES")
        for key, field in (("Mesh", self.grid(2, 2)), ("Offset", b.xyz(0, 0, -1)), ("Offset Scale", 1), ("Individual", False)):
            b.feed(push.inputs[key], field)
        part = self.c.F(b, push.outputs["Top"]) + self.c.F(b, push.outputs["Side"]) * 2
        return self.stamp(points, b.store(push.outputs["Mesh"], "house_part", part, domain="FACE"))

    def handed_on(self, geometry, name, keep=()):
        """A mesh as a part hands it on: without the working fields, its faces flat."""
        b = self.b
        for pattern in ("house_*",) + tuple(pattern for pattern in ("window_*", "part_*") if pattern not in keep):
            clean = b.add("GeometryNodeRemoveAttribute")
            b.feed(clean.inputs["Geometry"], geometry)
            clean.inputs["Pattern Mode"].default_value = "Wildcard"
            clean.inputs["Name"].default_value = pattern
            geometry = clean.outputs["Geometry"]
        flat = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
        b.feed(flat.inputs["Geometry"], geometry)
        b.feed(flat.inputs["Shade Smooth"], False)
        b.feed(self.result[name], flat.outputs["Geometry"])

    def without_fields(self, geometry, *names):
        for name in names:
            clean = self.b.add("GeometryNodeRemoveAttribute")
            self.b.feed(clean.inputs["Geometry"], geometry)
            clean.inputs["Name"].default_value = "house_" + name
            geometry = clean.outputs["Geometry"]
        return geometry

    def placed(self, points, u, v, hold):
        """Points moved to a place on their wall, which their fields say."""
        return self.without_fields(self.fold(self.lay(points, u, v, 0, hold)), "at", "hold")

    def own(self):
        """A bay's own number for the seed: its floor, its side and its place along it."""
        floor, side, bay = self.fields("floor", "side", "bay")
        return (floor * 4 + side) * 64 + bay


class Kit:
    """What every part of one build shares: the core, the slots' materials and the groups the parts use inside them."""

    def __init__(self, c):
        self.c, self.shared = c, {}
        self.materials = {name: material(name, rgb) for name, rgb in SLOTS.items()}
        for name, make in (("fold", fold_tree), ("opening", opening_tree), ("surface", surface_tree)):
            self.shared[name] = make(self)

    def part(self, name, description):
        return Part(self, name, description)


def build(c):
    kit = Kit(c)
    makers = {name: functools.cache(functools.partial(make, kit.part)) for name, make in PARTS}
    makers[HOUSE] = lambda: town_house(kit.part, {name: makers[name]() for name, _ in PARTS})
    return {name: makers[name] for name in GROUPS}


def fold_tree(kit):
    """Stands what was laid flat on its wall's line: house_origin is a place on the line and house_along its direction,
    left to right seen from outside. An upper wall stands house_jetty further out, and house_lean more for every metre
    above house_ground, up to house_eave."""
    p = Part(kit, "fold", "Used inside the parts of a building: stands what was laid flat (house_at) on its wall's line.", shared=True)
    p.socket("Geometry", "geometry", "Points with their place on the wall laid flat, and the wall's line.")
    p.socket("Geometry", "geometry", "The same points in the world.", out=True)
    b = p.start()
    u, v, d = b.split(b.attribute("house_at", vector=True))
    upper, half, jetty, lean, ground, eave = p.fields("upper", "half", "jetty", "lean", "ground", "eave")
    off = b.gt(upper, .5) * (jetty + lean * (b.min(v, eave) - ground))
    x = u + b.max(-1, b.min(1, b.attribute("house_hold") / half)) * off
    ax, ay, _ = b.split(b.attribute("house_along", vector=True))
    out = off + d
    b.feed(p.result["Geometry"], b.set_position(p.source["Geometry"], b.attribute("house_origin", vector=True) + b.xyz(ax * x + ay * out, ay * x - ax * out, v)))
    return p.tree


def opening_tree(kit):
    """What stands in an opening that is Pane wide round the place Place, from Low to High: its frame's four members,
    glazing bars for the panes across and down, and the pane Depth before the wall with the sides that join it to the
    wall. Foot is how high the lowest member is, Relief how far frame and bars stand out against their width. It comes
    laid flat, painted Frame, the pane marked (house_part 1) for its own slot, and every point with the share of the
    opening's width and height that it moves with when the opening is made another size (house_fit).

    The frame's members are squares set on edge, as French Houses' are (see ON_EDGE)."""
    p = Part(kit, "opening", "Used inside the parts of a building: the frame, the glazing bars and the pane of an opening, laid flat on its wall.", shared=True)
    p.socket("Points", "geometry", "A point for every opening.")
    for name in ("Place", "Low", "High", "Pane", "Frame", "Foot", "Bar", "Relief", "Depth", "Panes Across", "Panes Down", "Hold", "Held"):
        p.socket(name, "float", f"The opening's {name.lower()}, a number or a field of the points.")
    p.socket("Geometry", "geometry", "The opening's mesh, laid flat (house_at).", out=True)
    b = p.start()
    either, same, value, points = p.either, p.same, p.value, p.source["Points"]
    u, low, high, pane, frame, foot, bar, relief, depth = (value(name) for name in ("Place", "Low", "High", "Pane", "Frame", "Foot", "Bar", "Relief", "Depth"))
    across_panes, down_panes, hold, held = (value(name) for name in ("Panes Across", "Panes Down", "Hold", "Held"))
    k = p.fields("k")
    members = p.copies(points, 4 + (down_panes - 1) + (across_panes - 1))
    is_bar, level = b.gt(k, 3.5), b.gt(down_panes + 2.5, k)
    reach = pane / 2 + frame
    across, first = b.gt(1.5, k), same(k, 0)
    turned = 1 - b.modulo(k, 2)  # the left one of the two uprights
    edge = u + (pane + frame) / 2 * (1 - turned * 2)
    level_line = either(first, low - foot / 2, high + frame / 2)
    member = [(either(across, u - reach, edge), either(across, level_line, low)), (either(across, u + reach, edge), either(across, level_line, high))]
    # After the frame come the bars that lie level, then those that stand, each at its share of the opening.
    level_share, stand_share = (k - 3) / down_panes, (k - 2 - down_panes) / across_panes
    level_at, stand_at = low + (high - low) * level_share, u + pane * (stand_share - .5)
    bars = [(either(level, u - pane / 2, stand_at), either(level, level_at, low)), (either(level, u + pane / 2, stand_at), either(level, level_at, high))]
    start, stop = (tuple(either(is_bar, x, y) for x, y in zip(*pair)) for pair in zip(bars, member))
    frame_out, bar_out = frame * (FRAME_OUT / FRAME) * relief, bar * (BAR_OUT / BAR) * relief
    members = p.beam(
        members, start, stop, either(is_bar, bar, either(across * first, foot, frame)),
        either(is_bar, depth, b.max(.001, frame_out - frame / 2)), either(is_bar, depth + bar_out * (1 - level * .2), frame_out),
        either(is_bar, CHAMFER, ON_EDGE), hold=(hold, held), footed=1 - is_bar)
    # The shares of the opening that a member's two ends move with.
    share_u, share_v = either(level, 0, stand_share), either(level, level_share, 0)
    ends = [
        (either(is_bar, share_u, either(across, 0, 1 - turned)), either(is_bar, share_v, either(across, 1 - first, 0))),
        (either(is_bar, either(level, 1, stand_share), either(across, 1, 1 - turned)), either(is_bar, either(level, level_share, 1), either(across, 1 - first, 1))),
    ]
    members = p.keep(members, {"fit_from": b.xyz(*ends[0], 0), "fit_to": b.xyz(*ends[1], 0)})
    # A frame's member has a ring of points more, where its foot ends and its ridge starts.
    made, a = p.beams(p.join([p.stamp(p.only(members, is_bar), p.open_box(2)), p.stamp(p.only(members, 1 - is_bar), p.open_box(3))]))
    fit_from, fit_to = (b.attribute("house_" + name, vector=True) for name in ("fit_from", "fit_to"))
    made = b.store(made, "house_fit", fit_from + (fit_to - fit_from) * a, "FLOAT_VECTOR")

    i, j, back = b.split(b.attribute("house_t", vector=True))
    hollow = p.recess(points)
    at = u + pane * (i - .5)
    hollow = p.lay(hollow, at, either(b.gt(j, .5), high, low), back * depth * -1, either(held, hold, at))
    hollow = b.store(hollow, "house_fit", b.xyz(i, j, 0), "FLOAT_VECTOR")
    b.feed(p.result["Geometry"], p.paint(p.join([hollow, made]), "Frame"))
    return p.tree


def surface_tree(kit):
    """The roof's upper surface above the eaves' line, Y metres from the ridge."""
    p = Part(kit, "surface", "Used inside the roof: how high a flared roof's upper surface is above its eaves' line, some metres from the ridge.", shared=True)
    for name, description in (("Y", "Metres from the ridge."), ("Top", "The roof's height."), ("Flare", "How far it flattens towards its eaves."), ("Half", "Metres from the ridge to the wall."), ("Tiled", "Whether it has ridge tiles.")):
        p.socket(name, "float", description)
    p.socket("Height", "float", "Metres above the eaves' line.", out=True)
    b = p.start()
    y, top, flare, half_top, tiled = (p.value(name) for name in ("Y", "Top", "Flare", "Half", "Tiled"))
    q = b.abs(y) / half_top
    inside = b.min(q, 1)
    # Under ridge tiles the slopes round off.
    round_off = tiled * RIDGE[1] * b.max(0, 1 - b.abs(y) / RIDGE[2]) ** 2
    # Past the wall it goes on straight, and no steeper than eaves are.
    b.feed(p.result["Height"], top * (1 - inside * (1 - KNEE + flare) + flare * inside ** 4 - (q - inside) * b.min(1 - KNEE - 3 * flare, EAVES_FALL * half_top / top)) - round_off)
    return p.tree


BAYS = "A point for every bay, at the middle of its foot, with its wall's line, its rectangle and what was decided for it as fields named house_*."


def house_plan(part):
    p = part(PLAN, "The plan of a town house: every wall of every floor split into even bays, with the jetty and the lean of the upper floors, and the line of the eaves. It builds no mesh: the parts read the bays.")
    p.socket("Seed", "int", "Which house: its lean, and what every part that reads the plan draws.", 42, 0, 1000000)
    for name, description, default, low, high in [
        ("Width", "Metres along X on the ground, the front with the door. The ridge runs along it.", 8, 2, 60),
        ("Depth", "Metres along Y on the ground, between the front and the back.", 6, 2, 30),
        ("Ground Height", "Metres from the ground to the first floor line.", 3, 2, 8),
        ("Floor Height", "Metres between floor lines above. Windows and timbers are sized by it.", 2.7, 1.2, 6),
        ("Window Spacing", "Metres of wall per bay. Every side is split into equal bays about this wide.", 2, .8, 10),
        ("Jetty", "Metres the upper floors stand out over the ground floor.", .25, 0, 1),
        ("Lean", "How far the upper walls may lean in or out, in metres per metre of height. The seed picks a lean up to this.", .03, 0, .1),
    ]:
        p.socket(name, "float", description, default, low, high)
    p.socket("Floors", "int", "Floors under the roof, with the ground floor.", 3, 1, 10)
    p.socket("Bays", "geometry", BAYS + " The front is towards -Y (glTF +Z).", out=True)
    p.socket("Eaves", "geometry", "The line the roof sits on: the four corners of the walls' top as one closed curve, each with the corner of the ground plan under it (house_foot), the seed and the floor height.", out=True)
    p.socket("Outline", "geometry", "The plan to look at: every bay's rectangle on its wall, a closed curve each. No part reads it.", out=True)
    b = p.start()
    b.seed = p.source["Seed"]
    value, either, whole = p.value, p.either, p.whole

    floors, ground, storey_height = value("Floors"), value("Ground Height"), value("Floor Height")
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
    ring = (most_x + most_y) * 2
    # The floor, the side and the place along it of a point.
    index = b.index()
    floor = b.floor(index / ring)
    place = index - floor * ring
    back = b.gt(place, most_x + most_y - .5)
    place = place - back * (most_x + most_y)
    gable = b.gt(place, most_x - .5)
    bays = p.points(ring * floors, {"floor": floor, "side": back * 2 + gable, "bay": place - gable * most_x})

    floor, side, bay = p.fields("floor", "side", "bay")
    above = b.gt(floor, .5)
    along = b.modulo(side, 2)  # 0 on the front and back, 1 on the gable sides
    half, away = either(along, half_y, half_x), 1 - b.gt(side, 1.5) * 2
    count = bays_on(half, above * (ground + (floor - .5) * storey_height))
    bays = p.only(bays, b.gt(count - .5, bay))
    wide = half * 2 / count
    left = bay * wide - half
    bottom, height = either(above, ground + (floor - 1) * storey_height, 0), either(above, storey_height, ground)
    # How much further out a point of an upper wall stands than the ground floor's, `v` metres up.
    shift = lambda v: above * (jetty + lean * (v - ground))
    bays = p.keep(bays, {
        "seed": value("Seed"), "storey": storey_height, "bays": count, "upper": above, "left": left, "wide": wide, "low": bottom, "high": height,
        # The sides follow one another a quarter turn each: the front, the right gable, the back, the left gable.
        "origin": b.xyz(away * along * half_x, away * (1 - along) * half_y * -1, 0), "along": b.xyz(away * (1 - along), away * along, 0), "half": half,
        "jetty": jetty, "lean": lean, "ground": ground, "eave": eave,
        # An opening and its frame stay clear of the posts at the bay's ends and of the band over it. They keep their
        # size where the wall leans, so their bay counts as wide as it is at the narrower end of its floor.
        "room": wide * (1 + b.min(shift(bottom), shift(bottom + height)) / half) - size(POST) * 1.5,
        "headroom": height - size(BAND * (GIRTH[1] / 2 + .1)),
        # Windows go by the metre of wall, as French Houses' do: an upper floor whose bays are wider than they are where
        # the upper walls start, since it leans out, has that many more of them, and one that leans in fewer.
        "metres": either(above, bays_on(half, ground + .001) / count * (half + shift(bottom + height / 2)) / (half + jetty), 1),
    })
    left, wide, bottom = p.fields("left", "wide", "low")
    b.feed(p.result["Bays"], p.placed(bays, left + wide / 2, bottom, left + wide / 2))

    half_top = half_y + jetty + lean * (eave - ground)
    line = b.add("GeometryNodeCurvePrimitiveQuadrilateral", mode="RECTANGLE")
    line.inputs["Width"].default_value, line.inputs["Height"].default_value = 2, 2
    x, y, _ = b.split(b.position())
    eaves = b.store(line.outputs["Curve"], "house_foot", b.xyz(x * half_x, y * half_y, 0), "FLOAT_VECTOR")
    eaves = b.set_position(eaves, b.xyz(x * (half_x + half_top - half_y), y * half_top, eave))
    b.feed(p.result["Eaves"], p.keep(eaves, {"seed": value("Seed"), "storey": storey_height}))

    # The plan to look at: every bay's rectangle as it stands on its wall.
    square = b.add("GeometryNodeCurvePrimitiveQuadrilateral", mode="RECTANGLE")
    square.inputs["Width"].default_value, square.inputs["Height"].default_value = 1, 1
    x, y, _ = b.split(b.attribute("house_t", vector=True))
    high = p.fields("high")
    drawn = p.fold(p.lay(p.stamp(bays, square.outputs["Curve"]), left + wide * (x + .5), bottom + high * (y + .5), 0))
    clean = b.add("GeometryNodeRemoveAttribute")
    b.feed(clean.inputs["Geometry"], drawn)
    clean.inputs["Pattern Mode"].default_value, clean.inputs["Name"].default_value = "Wildcard", "house_*"
    b.feed(p.result["Outline"], clean.outputs["Geometry"])
    return p.tree


def door(part):
    p = part(DOOR, "The door of a house: it takes one bay of the front's ground floor, which the seed picks, and stands in it behind the wall, with its frame.")
    p.socket("Bays", "geometry", "The bays of a plan, as House Plan hands them on.")
    p.socket("Width", "float", "How wide the door is, as a share of its floor's height. It is no wider than its bay leaves room for.", DOOR_WIDE, .1, 1)
    p.socket("Height", "float", "How high the door's head is, as a share of its floor's height.", DOOR_HEAD, .3, 1)
    p.socket("Relief", "float", "How far the frame stands out. 1 is a seventeenth of the floor height for its ridge.", 1, .1, 3)
    p.socket("Mesh", "geometry", "The door in its bay, with the material slots Door and Frame.", out=True)
    p.socket("Bays", "geometry", "The bays, the door's own marked as taken (house_open, house_door) with its opening (house_pane, house_sill, house_head).", out=True)
    b = p.start()
    either, same, bays = p.either, p.same, p.source["Bays"]
    p.seeded_by(bays)
    upper, side, bay, count, taken, storey = p.fields("upper", "side", "bay", "bays", "open", "storey")
    room, headroom, height, left, wide, bottom = p.fields("room", "headroom", "high", "left", "wide", "low")
    is_door = (1 - upper) * same(side, 0) * same(bay, b.floor(b.seeded(0, 1, DOOR_BAY, 0) * count)) * (1 - taken)
    frame = storey * FRAME
    opening = {
        "pane": b.max(.05, b.min(room - frame * 2, height * p.value("Width"))), "sill": height * DOOR_FOOT,
        "head": b.min(headroom - frame, height * p.value("Height")), "frame": frame,
    }
    marked = p.keep(bays, {"door": is_door, **{name: either(is_door, new, p.fields(name)) for name, new in opening.items()}, "open": b.max(taken, is_door)})
    b.feed(p.result["Bays"], marked)
    pane, sill, head = p.fields("pane", "sill", "head")
    u, low = left + wide / 2, bottom + sill
    made = p.use(
        "opening", Points=p.only(marked, p.fields("door")), Place=u, Low=low, High=bottom + head, Pane=pane, Frame=frame,
        Foot=b.min(frame, sill),  # a door's threshold is as high as the ground lets it
        Bar=storey * BAR, Relief=p.value("Relief"), Depth=storey * RECESS * b.seeded(1 - RECESS_VARIES, 1 + RECESS_VARIES, DOORWAY, 0) * -1,
        Panes_Across=1, Panes_Down=1, Hold=u, Held=1)["Geometry"]
    p.handed_on(p.fold(p.paint(made, "Door", same(p.fields("part"), 1))), "Mesh", keep=("part_*",))
    return p.tree


def window(part):
    p = part(WINDOW, "One window, to be set into a house by Windows: a frame of four members round a pane, with glazing bars, and a sill board and shutters where asked. Windows makes it the size of each opening: the frame and the bars keep their width, the panes take up the rest.")
    for name, kind, description, default, low, high in [
        ("Width", "float", "Metres of glass between the frame's uprights. Windows gives every window of a house this width, or less in a narrow bay.", WINDOW_WIDE * 2.7, .1, 6),
        ("Height", "float", "Metres of glass from the sill to the head. Windows makes a few windows of a house shorter or taller.", TALL * 2.7, .1, 6),
        ("Panes Across", "int", "Panes side by side, with a standing bar between two.", 2, 1, 12),
        ("Panes Down", "int", "Panes above one another, with a level bar between two.", 3, 1, 12),
        ("Frame", "float", "Metres a member of the frame is wide, seen from the front.", FRAME * 2.7, .01, 1),
        ("Bar", "float", "Metres a glazing bar is wide.", BAR * 2.7, .005, .5),
        ("Relief", "float", "How far the frame and the bars stand out. At 1 the frame's ridge stands five eighths of the frame's width before the wall.", 1, .1, 3),
        ("Reveal", "float", "Metres the glass lies behind the face of its frame.", .07, 0, .5),
        ("Sill", "float", "Metres a sill board under the window stands out before the frame. 0 leaves it out.", 0, 0, .5),
        ("Shutters", "bool", "Whether a shutter hangs to either side, half as wide as the glass.", False, None, None),
    ]:
        p.socket(name, kind, description, default, low, high)
    p.socket("Mesh", "geometry", "The window upright, its glass towards -Y (glTF +Z) and the middle of its sill at the origin, with the material slots Frame, Glass and Shutter. Its corners say how it is made another size (window_fit), its faces what size it is (window_size).", out=True)
    b = p.start()
    either, value = p.either, p.value
    wide, tall, frame, relief = value("Width"), value("Height"), value("Frame"), value("Relief")
    frame_out = frame * (FRAME_OUT / FRAME) * relief
    made = p.use(
        "opening", Points=p.points(1, {}), Place=0, Low=0, High=tall, Pane=wide, Frame=frame, Foot=frame, Bar=value("Bar"), Relief=relief,
        Depth=frame_out - value("Reveal"), Panes_Across=value("Panes Across"), Panes_Down=value("Panes Down"), Hold=0, Held=0)["Geometry"]
    made = p.paint(made, "Glass", p.same(p.fields("part"), 1))

    # The sill board, and to either side a shutter with two ledges: boxes, each from one share of the opening to another.
    k = p.fields("k")
    extras = p.only(p.copies(p.points(1, {}), 7), either(b.gt(k, .5), value("Shutters"), b.gt(value("Sill"), 1e-4)))
    shutter, ledge = b.gt(k, .5), b.gt(k, 2.5)
    right = either(ledge, b.modulo(k - 3, 2), k - 1)  # which of the two shutters
    up = either(b.gt(k, 4.5), LEDGE[3], LEDGE[2])  # the place of a ledge up its shutter
    reach = wide / 2 + frame
    u = (either(shutter, either(right, reach, wide * -1 - frame), (reach + SILL_BOARD[1]) * -1), either(shutter, either(right, wide + frame, reach * -1), reach + SILL_BOARD[1]))
    v = (either(ledge, tall * up - LEDGE[0] / 2, either(shutter, 0, (frame + SILL_BOARD[0]) * -1)), either(ledge, tall * up + LEDGE[0] / 2, either(shutter, tall, frame * -1)))
    d = (either(ledge, SHUTTER, 0), either(ledge, SHUTTER + LEDGE[1], either(shutter, SHUTTER, frame_out + value("Sill"))))
    fit = [(either(shutter, either(right, 1, -.5), 0), either(ledge, up, 0)), (either(shutter, either(right, 1.5, 0), 1), either(ledge, up, shutter))]
    extras, at, (a, c) = p.boxes(extras, u, v, d)
    extras = p.paint(p.paint(p.lay(extras, *at), "Frame"), "Shutter", shutter)
    extras = b.store(extras, "house_fit", b.xyz(fit[0][0] + (fit[1][0] - fit[0][0]) * a, fit[0][1] + (fit[1][1] - fit[0][1]) * c, 0), "FLOAT_VECTOR")

    made = p.join([made, extras])
    u, v, d = b.split(b.attribute("house_at", vector=True))
    made = b.set_position(made, b.xyz(u, d * -1, v))
    made = b.store(made, "window_fit", b.attribute("house_fit", vector=True), "FLOAT_VECTOR", "CORNER")
    made = b.store(made, "window_size", b.xyz(wide, tall, frame), "FLOAT_VECTOR", "FACE")
    p.handed_on(made, "Mesh", keep=("window_*", "part_*"))
    return p.tree


def windows(part):
    p = part(WINDOWS, "Sets windows into a house's bays: it picks the bays, by the shares given, takes them, and makes the given window the size of each opening. A wide window and the one under a gable may be windows of their own.")
    p.socket("Bays", "geometry", "The bays of a plan. Those already taken, as by Door, are left alone.")
    p.socket("Gable Bays", "geometry", "The openings a roof left in its gables, as Roof hands them on. Each gets the gable window, made its size.")
    p.socket("Window", "geometry", "The window, as Window makes it. It keeps its width, and its height but for what the seed changes.")
    p.socket("Wide Window", "geometry", "The window of the bays that get a wide one. Without it they get the window.")
    p.socket("Gable Window", "geometry", "The window of the gables' openings. Without it they get the window.")
    for name, description, default in [
        ("Windows", "The share of the front's and back's upper bays with a window.", .6),
        ("Gable Windows", "The share of the gable sides' upper bays with a window.", .36),
        ("Wide Windows", "The share of the upper windows that are wide. The seed gives a house more or fewer, at 0 none and at 1 all.", .3),
    ]:
        p.socket(name, "float", description, default, 0, 1)
    p.socket("Mesh", "geometry", "Every window in its bay, with the windows' material slots.", out=True)
    p.socket("Bays", "geometry", "The bays, those with a window marked as taken (house_open) with their opening (house_pane, house_sill, house_head) and the width of its frame (house_frame).", out=True)
    p.socket("Sills", "geometry", "The bays and gable openings that got a window here, each a point at the middle of its sill.", out=True)
    b = p.start()
    either, same, value, bays = p.either, p.same, p.value, p.source["Bays"]
    p.seeded_by(p.join([bays, p.source["Gable Bays"]]))

    def faces(mesh):
        made = b.add("GeometryNodeAttributeDomainSize", component="MESH")
        b.feed(made.inputs["Geometry"], mesh)
        return p.c.F(b, made.outputs["Face Count"])

    # A window's corners carry their shares of the opening; split, every point has the share of its own corner.
    templates = []
    for name in ("Window", "Wide Window", "Gable Window"):
        split = b.add("GeometryNodeSplitEdges")
        b.feed(split.inputs["Mesh"], p.source[name] if name == "Window" else p.when(b.gt(faces(p.source[name]), .5), p.source[name], p.source["Window"]))
        templates.append(split.outputs["Mesh"])
    sizes = [b.split(p.single(template, "window_size", vector=True, domain="FACE")) for template in templates]

    upper, floor, side, bay, taken, metres, attic = p.fields("upper", "floor", "side", "bay", "open", "metres", "attic")
    room, headroom, height, left, wide, bottom = p.fields("room", "headroom", "high", "left", "wide", "low")
    gable_side = b.modulo(side, 2)
    share = b.min(1, either(gable_side, value("Gable Windows"), value("Windows")) * either(upper, 1, GROUND_WINDOWS) * metres)
    # Even steps through the bays from a seeded start, so a row has its share of windows and spreads them.
    start = b.seeded(0, 1, OPEN, floor * 4 + side)
    chosen = b.gt(b.floor((bay + 1) * share + start) - b.floor(bay * share + start), .5) * (1 - taken)
    # A house has its own taste for wide windows, around the share it is given.
    likely = value("Wide Windows")
    likely = likely + b.min(likely, 1 - likely) * b.seeded(-1, 1, TASTE, 0)
    own = p.own()
    broad = upper * b.gt(likely, b.seeded(0, 1, BROAD, own))
    given_wide, given_tall, frame = (either(broad, of_wide, of_window) for of_window, of_wide in zip(sizes[0], sizes[1]))
    pane = b.max(.05, b.min(room - frame * 2, given_wide))
    # A window is as tall as the next one, or one of the few that are shorter or taller.
    kind = b.seeded(0, 1, STATURE, own)
    tall = given_tall * (1 + either(b.gt(SHORT[0], kind), -SHORT[1], either(b.gt(kind, 1 - LONG[0]), LONG[1], (kind - .5) * EVEN)))
    ground_head = b.min(headroom - frame, height * (1 - GROUND_HEAD))
    opening = {
        "pane": pane, "sill": either(upper, height * MIDDLE - tall / 2, b.max(frame * 1.5, ground_head - tall)),
        "head": either(upper, height * MIDDLE + tall / 2, ground_head), "frame": frame, "broad": broad,
    }
    marked = p.keep(bays, {"window": chosen, **{name: either(chosen, new, p.fields(name)) for name, new in opening.items()}, "open": b.max(taken, chosen)})
    b.feed(p.result["Bays"], p.without_fields(marked, "window"))
    in_gable = p.keep(p.only(p.source["Gable Bays"], attic * taken), {"frame": sizes[2][2]})
    glazed = p.join([p.only(marked, p.fields("window")), in_gable])

    pane, sill, head, broad = p.fields("pane", "sill", "head", "broad")
    centre = left + wide / 2
    b.feed(p.result["Sills"], p.without_fields(p.placed(glazed, centre, bottom + sill, centre), "window"))
    kinds = (1 - b.max(broad, attic), broad * (1 - attic), attic)
    made = p.join([p.stamp(p.only(glazed, kind), template) for kind, template in zip(kinds, templates)])
    # A point is its share of the opening, and what it stood off that share in the window as it came.
    fit_u, fit_v, _ = b.split(b.attribute("window_fit", vector=True))
    was_wide, was_tall, _ = b.split(b.attribute("window_size", vector=True))
    x, y, z = b.split(b.attribute("house_t", vector=True))
    u = centre + (fit_u - .5) * pane + (x - (fit_u - .5) * was_wide)
    v = bottom + sill + fit_v * (head - sill) + (z - fit_v * was_tall)
    # A gable's opening widens with its wall, and so does what stands in it.
    made = p.fold(p.lay(made, u, v, y * -1, either(attic, u, centre)))
    p.handed_on(p.painted_again(made), "Mesh", keep=("part_*",))
    return p.tree


def walls(part):
    p = part(WALLS, "The walls of a house from its bays: a panel for every bay, cut round the opening where a bay was taken, the ground floor in its own material, and the underside of the jetty. No wall is true: every point stands a few millimetres in or out.")
    p.socket("Bays", "geometry", "The bays of a plan, after Door and Windows took theirs: where a bay is marked as taken, the wall is left open.")
    p.socket("Mesh", "geometry", "The walls up to the eaves, with the material slots Ground Wall and Wall.", out=True)
    b = p.start()
    either, same, bays = p.either, p.same, p.source["Bays"]
    p.seeded_by(bays)
    upper, floor, side, bay, count, is_open, attic = p.fields("upper", "floor", "side", "bay", "bays", "open", "attic")
    left, wide, bottom, height, pane, sill, head, ground, eave = p.fields("left", "wide", "low", "high", "pane", "sill", "head", "ground", "eave")
    bays = p.only(bays, 1 - attic)

    # A panel is 4 by 4 points. Its rim is the same for every panel of a floor, so neighbours share their points, and
    # the four points inside move to the opening.
    i, j, _ = b.split(b.attribute("house_t", vector=True))
    inside_u, inside_v = same(b.abs(i - 1.5), .5) * b.gt(1, b.abs(i - 1.5)), b.gt(1, b.abs(j - 1.5))
    inner = inside_u * inside_v
    rim_u = left + wide * i / 3
    rim_v = height * j / 3
    hole_u = left + wide / 2 + pane * (i - 1.5)
    hole_v = either(b.gt(j, 1.5), head, sill)
    middle = b.gt(.75, b.abs(b.split(b.position())[0] - 1.5)) * b.gt(.75, b.abs(b.split(b.position())[1] - 1.5))

    # A point's number is its column and row on its side, so neighbouring panels and the jetty's underside agree where
    # they meet. The corners and the eaves stay true, where sides and gables join.
    rough = b.seeded(1 - UNEVEN_VARIES, 1 + UNEVEN_VARIES, ROUGH, 0)

    def uneven(row, plaster, v):
        column = bay * 3 + i
        n = b.seeded(-1, 1, UNEVEN, (side * 256 + column) * 64 + row)
        true = b.max(same(column, 0), b.max(same(column, count * 3), b.gt(v, eave - .001)))
        return rough * (1 - true) * either(plaster, UNEVEN_PLASTER * n * n * n, UNEVEN_STONE * n * b.abs(n))

    out = uneven(floor * 3 + j, upper, bottom + rim_v)
    opened = p.stamp(p.only(bays, is_open), p.without(p.grid(4, 4), middle))
    opened = p.lay(opened, either(inner, hole_u, rim_u), bottom + either(inner, hole_v, rim_v), either(inner, 0, out), either(inner, left + wide / 2, rim_u))
    blank = p.stamp(p.only(bays, 1 - is_open), p.grid(4, 4))
    blank = p.lay(blank, rim_u, bottom + rim_v, out)
    # The underside of the jetty joins the ground floor's wall to the one above.
    under = p.stamp(p.only(bays, (1 - upper) * b.gt(eave, ground + .001)), p.grid(4, 2))
    under = p.lay(b.store(under, "house_upper", j), rim_u, ground, uneven(3, j, ground))

    made = p.paint(p.join([opened, blank, under]), "Wall")
    made = p.paint(made, "Ground Wall", 1 - b.gt(p.fields("upper"), .001))
    weld = b.add("GeometryNodeMergeByDistance")
    b.feed(weld.inputs["Geometry"], p.fold(made))
    weld.inputs["Distance"].default_value = 1e-4
    p.handed_on(weld.outputs["Geometry"], "Mesh", keep=("part_*",))
    return p.tree


def timber_frame(part):
    p = part(TIMBER, "The timbers on a house's walls: a band along every floor line, a post at both ends of every upper bay, and braces, one across a blank bay and crossed ones under a window.")
    p.socket("Bays", "geometry", "The bays of a plan, after Door and Windows took theirs: the braces keep under a window's sill.")
    p.socket("Relief", "float", "How far the timbers stand out. 1 is a thirty-second of the floor height for a post.", 1, .1, 3)
    p.socket("Mesh", "geometry", "The timbers, with the material slot Trim.", out=True)
    b = p.start()
    either, same, bays, relief = p.either, p.same, p.source["Bays"], p.value("Relief")
    p.seeded_by(bays)
    upper, floor, side, bay, count, is_open, attic, storey, half = p.fields("upper", "floor", "side", "bay", "bays", "open", "attic", "storey", "half")
    left, wide, bottom, height, sill, frame, ground, jetty, k = p.fields("left", "wide", "low", "high", "sill", "frame", "ground", "jetty", "k")
    gable_side = b.modulo(side, 2)
    post, band = storey * POST, storey * BAND
    # The band along a floor line, counted from the first one, on a side: how much stouter it is than the next.
    girth = lambda line, number: b.seeded(*GIRTH, BAND_GIRTH, line * 4 + number)
    framed = p.only(bays, upper * (1 - attic))
    timbers = []

    # Posts stand at both ends of every upper bay: one at its left, and the last bay's other one. Those at the corners
    # wrap round it.
    proud = storey * POST_OUT * relief
    posts = p.only(p.copies(framed, 2), b.gt(same(bay, count - 1) + .5, k))
    place, storeys_up = bay + k, floor - 1
    end = same(place, count) - same(place, 0)
    # A corner post has its own girth on every floor, the same seen from both of its sides. A side ends at the corner
    # the next one starts at.
    stout = either(b.abs(end), b.seeded(*GIRTH, POST_GIRTH, storeys_up * 4 + b.modulo(side + same(place, count), 4)), 1)
    wrap = (1 - gable_side) * proud * stout * b.abs(end)
    stands = (place / count * 2 - 1) * half
    at = stands + end * (wrap - post * stout) / 2
    timbers.append(p.beam(posts, (at, bottom), (at, bottom + height), post * stout + wrap, 0, proud * stout, hold=(stands, 1)))
    # A band runs along every floor line, over the first bay of its floor and side. The first one closes the jetty from
    # below. All of them stand with the upper walls.
    bands = b.store(p.only(bays, same(bay, 0) * (1 - attic)), "house_upper", 1)
    band_out = storey * BAND_OUT * relief
    # The front's and the back's bands run on over the ends of the gable sides' bands, each as far as that one stands out.
    reach = lambda next_side: half + (1 - gable_side) * band_out * girth(floor, b.modulo(side + next_side, 4))
    line = bottom + height
    timbers.append(p.beam(bands, (reach(3) * -1, line), (reach(1), line), band * girth(floor, side), jetty * same(floor, 0) * -1, band_out * girth(floor, side)))
    # A blank bay has a brace, a window crossed ones below its sill.
    braces = p.copies(framed, 2)
    braces = p.only(braces, 1 - (1 - is_open) * k)
    turn = b.math("FLOORED_MODULO", b.gt(b.seeded(0, 1, TURN, p.own()), .5) + k, 2)
    # A brace runs from the band under its bay to the one over it. The first band lies under the first upper floor.
    low, high = bottom + band * girth(floor - 1, side) / 2, bottom + either(is_open, sill - frame, height - band * girth(floor, side) / 2)
    from_u, to_u = left + post * .75, left + wide - post * .75
    timbers.append(p.beam(braces, (from_u, either(turn, high, low)), (to_u, either(turn, low, high)), storey * BRACE, 0, storey * BRACE_OUT * relief))

    made, _ = p.beams(p.stamp(p.join(timbers), p.open_box(2)))
    p.handed_on(p.fold(p.paint(made, "Trim")), "Mesh", keep=("part_*",))
    return p.tree


def wall_stones(part):
    p = part(STONES, "Stones that show where the ground floor's plaster has come away, each with its own outline: over a blank bay, and under a window's sill. A doorway has none.")
    p.socket("Bays", "geometry", "The bays of a plan, after Door and Windows took theirs.")
    p.socket("Stones", "float", "Stones to a square metre of blank ground-floor wall.", 1.2, 0, 4)
    p.socket("Mesh", "geometry", "The stones, with the material slot Stone.", out=True)
    b = p.start()
    either, whole, bays = p.either, p.whole, p.source["Bays"]
    p.seeded_by(bays)
    upper, is_open, is_door, storey, left, wide, bottom, height, sill, frame, k = p.fields("upper", "open", "door", "storey", "left", "wide", "low", "high", "sill", "frame", "k")
    size = lambda share: storey * share
    free = either(is_open, sill - frame * 1.5, height - size(BAND))
    disc = b.add("GeometryNodeMeshCylinder", fill_type="NGON")
    disc.inputs["Vertices"].default_value, disc.inputs["Depth"].default_value = STONE_SIDES, 1
    drop = b.add("GeometryNodeDeleteGeometry", domain="FACE")
    b.feed(drop.inputs["Geometry"], disc.outputs["Mesh"])
    b.feed(drop.inputs["Selection"], disc.outputs["Bottom"])
    stones = p.copies(p.only(bays, (1 - upper) * (1 - is_door)), b.min(MOST_STONES, whole(p.value("Stones") * wide * free)))
    tx, ty, tz = b.split(b.attribute("house_t", vector=True))
    stone = p.own() * 8 + k
    corner = b.modulo(whole(b.math("ARCTAN2", ty, tx) / (math.tau / STONE_SIDES)), STONE_SIDES)
    radius = b.max(.04, b.min(size(b.seeded(*STONE, STONE_SIZE, stone)), free / 2 - .02))
    spread = radius * b.seeded(.6, 1.1, STONE_EDGE, stone * 8 + corner) * (1 - b.gt(tz, 0) * .2)
    stones = p.lay(
        p.stamp(stones, drop.outputs["Geometry"]),
        left + radius * 1.3 + b.seeded(0, 1, STONE_U, stone) * b.max(0, wide - radius * 2.6) + tx * spread * 1.3,
        bottom + radius + b.seeded(0, 1, STONE_V, stone) * b.max(0, free - radius * 2) + ty * spread * .85,
        # From behind the wall's dents to before it.
        (tz + .5) * (STONE_OUT * b.seeded(.5, 1, STONE_THICK, stone) + .02) - .02)
    p.handed_on(p.fold(p.paint(stones, "Stone")), "Mesh", keep=("part_*",))
    return p.tree


def flower_boxes(part):
    p = part(BOXES, "Flower boxes under the sills of a house's upper windows: the box, and three clumps of leaves or flowers in it.")
    p.socket("Sills", "geometry", "The windows' sills, as Windows hands them on. Those of the ground floor and of the gables get no box.")
    p.socket("Flower Boxes", "float", "The share of the upper windows with a flower box under them.", .45, 0, 1)
    p.socket("Mesh", "geometry", "The boxes, with the material slots Planter, Leaves and Flowers.", out=True)
    b = p.start()
    either, sills = p.either, p.source["Sills"]
    p.seeded_by(sills)
    upper, attic, storey, left, wide, bottom, pane, sill, frame, k = p.fields("upper", "attic", "storey", "left", "wide", "low", "pane", "sill", "frame", "k")
    own = p.own()
    planted = p.stamp(p.copies(p.only(sills, upper * (1 - attic) * b.gt(p.value("Flower Boxes"), b.seeded(0, 1, PLANTED, own))), 4), b.add("GeometryNodeMeshCube").outputs["Mesh"])
    tx, ty, tz = b.split(b.attribute("house_t", vector=True))
    clump, plant = b.gt(k, .5), own * 4 + k
    length, box_tall, box_deep = pane + frame * 2, storey * PLANTER[0], storey * PLANTER[1]
    narrow = 1 - clump * b.gt(tz, 0) * .45  # a clump is narrower at its top
    planted = p.lay(
        planted,
        left + wide / 2 + length * (clump * ((k - 2) * .31 + b.seeded(-.04, .04, BLOOM_AT, plant)) + tx * narrow * either(clump, b.seeded(.3, .42, BLOOM_AT, plant + 4096), 1)),
        bottom + sill - frame - box_tall + clump * (box_tall - .01) + (tz + .5) * either(clump, box_tall * b.seeded(.9, 2.3, GROWN, plant), box_tall),
        # A box seen from the front is turned, not mirrored, so its faces keep looking outwards.
        box_deep * (.5 - ty * narrow * (1 - clump * .12)), left + wide / 2)
    planted = p.paint(p.paint(p.paint(planted, "Planter"), "Leaves", clump), "Flowers", clump * b.gt(b.seeded(0, 1, BLOOM, plant), .55))
    p.handed_on(p.fold(planted), "Mesh", keep=("part_*",))
    return p.tree


def roof(part):
    p = part(ROOF, "A flared gable roof on a house's eaves: a slab bent over the ridge with courses of tiles on it, the gables and the walls under its eaves that close it, and the places for dormers and chimneys.")
    p.socket("Eaves", "geometry", "The line the roof sits on, as House Plan hands it on. The ridge runs along X.")
    for name, description, default, low, high in [
        ("Roof Height", "Metres from the eaves' line to the ridge.", 3.6, .5, 20),
        ("Roof Variation", "How far the seed may change the roof's height, as a share of it. Its flare changes by three times that.", .1, 0, .3),
        ("Roof Flare", "How far the roof flattens towards its eaves, as a share of its height.", .08, 0, .25),
        ("Overhang", "Metres the eaves reach out before the wall. The gable ends reach three quarters of that.", .6, 0, 2),
        ("Tile Course", "Metres of roof one course of tiles covers. 0 leaves a plain slab.", .33, 0, 2),
    ]:
        p.socket(name, "float", description, default, low, high)
    p.socket("Dormers", "int", "Places for a dormer on each side of the roof.", 3, 0, 8)
    p.socket("Chimneys", "int", "Places for a chimney stack near the ridge.", 1, 0, 4)
    p.socket("Mesh", "geometry", "The roof with its gables, with the material slots Roof and Wall.", out=True)
    p.socket("Gable Bays", "geometry", "The opening left in each gable where the roof has room for one, as a bay that Windows fills.", out=True)
    p.socket("Dormer Places", "geometry", "A point on the roof for the foot of every dormer's front, with the roof above it (house_rise) and the metres from it to the ridge (house_run).", out=True)
    p.socket("Chimney Places", "geometry", "A point on the roof for every chimney stack, with the ridge's height (house_ridge).", out=True)
    b = p.start()
    either, same, whole, value, eaves = p.either, p.same, p.whole, p.value, p.source["Eaves"]
    p.seeded_by(eaves)
    storey = p.single(eaves, "house_storey")
    size = lambda share: storey * share
    wide_top, half_top, eave = b.split(p.single(eaves, "position", vector=True))
    half_x, half_y, _ = b.split(p.single(eaves, "house_foot", vector=True))
    stands_out = half_top - half_y  # how far the walls' top stands before their foot
    top = value("Roof Height") * (1 + value("Roof Variation") * b.seeded(-1, 1, RISE, 0))
    flare = b.min(.25, value("Roof Flare") * (1 + value("Roof Variation") * 3 * b.seeded(-1, 1, SWEEP, 0)))
    course = value("Tile Course")
    tiled = b.gt(course, 1e-4)

    # The roof's upper surface above the eaves' line, `y` metres from the ridge (`surface_tree`).
    surface = lambda y: p.c.F(b, p.use("surface", Y=y, Top=top, Flare=flare, Half=half_top, Tiled=tiled)["Height"])

    slab = b.max(.03, top * ROOF_THICK)
    # The gables: 2 * COLUMNS + 1 columns under the roof, with an opening in the middle. They are laid out as wide as the
    # walls' foot, and the mapping widens them to the walls' top.
    attic_half = b.min(size(WINDOW_WIDE), half_y * .6) / 2
    attic_sill, attic_head = top * .1 + size(FRAME), top * .1 + size(FRAME) + b.min(size(TALL), top * .36)
    under_roof = lambda place: b.max(.01, surface(place * half_top / half_y) - slab * .5)
    # A low roof has no room for the opening.
    fits = b.gt(under_roof(attic_half + size(FRAME)), attic_head + size(FRAME)) * b.gt(attic_sill, size(FRAME + BAND * .6))
    turned = lambda index: 1 - index * 2  # 1 for the first of two, -1 for the second
    line = {"seed": p.single(eaves, "house_seed"), "storey": storey, "upper": 1, "jetty": stands_out, "ground": eave, "eave": eave}
    gables = p.points(2, {
        **line, "side": b.index() * 2 + 1, "floor": 99, "origin": b.xyz(turned(b.index()) * half_x, 0, 0), "along": b.xyz(0, turned(b.index()), 0), "half": half_y,
        "low": eave, "left": attic_half * -1, "wide": attic_half * 2, "pane": attic_half * 2, "sill": attic_sill, "head": attic_head, "open": fits, "attic": 1, "high": top,
    })
    b.feed(p.result["Gable Bays"], p.placed(p.only(gables, fits), 0, eave + attic_sill, None))
    i, j, _ = b.split(b.attribute("house_t", vector=True))
    step = b.abs(i - COLUMNS)
    out = either(b.gt(step, 1.5), attic_half + (half_y - attic_half) * (step - 1) / (COLUMNS - 1), attic_half * step)
    ceiling = under_roof(out)
    row = either(b.gt(step, 1.5), ceiling / under_roof(attic_half), 1)
    rise = either(b.gt(j, 2.5), ceiling, either(b.gt(j, 1.5), attic_head * row, either(b.gt(j, .5), attic_sill * row, 0)))
    centre = b.gt(1, b.abs(b.split(b.position())[0] - COLUMNS)) * b.gt(.75, b.abs(b.split(b.position())[1] - 1.5))
    gable = p.join([p.stamp(p.only(gables, fits), p.without(p.grid(2 * COLUMNS + 1, 4), centre)), p.stamp(p.only(gables, 1 - fits), p.grid(2 * COLUMNS + 1, 4))])
    gable = p.lay(gable, b.math("SIGN", i - COLUMNS) * out, eave + rise, 0)
    # The front and back walls go on up to the roof.
    knee = p.points(2, {**line, "origin": b.xyz(0, turned(b.index()) * half_y * -1, 0), "along": b.xyz(turned(b.index()), 0, 0), "half": half_x})
    knee = p.lay(p.stamp(knee, p.grid(2, 2)), (i * 2 - 1) * half_x, eave + j * (surface(half_top) - slab * .5), 0)
    weld = b.add("GeometryNodeMergeByDistance")
    b.feed(weld.inputs["Geometry"], p.fold(p.paint(p.join([gable, knee]), "Wall")))
    weld.inputs["Distance"].default_value = 1e-4

    # The roof: a slab bent over the ridge, with the tiles on it.
    overhang = value("Overhang")
    reach, long = half_top + overhang, 2 * (wide_top + overhang * .75)
    # A course rises from somewhat under the plain roof to as much over it at its highest tile: seen from the gable, the
    # roof's outline is on average where the plain roof's is.
    lift = tiled * TILE_THICK
    slab_mesh = b.add("GeometryNodeMeshCube")
    slab_mesh.inputs["Vertices Y"].default_value = 2 * SLICES + 1
    x, y, z = b.split(b.position())
    y = y * 2 * reach
    roofing = [b.set_position(slab_mesh.outputs["Mesh"], b.xyz(x * long, y, eave + surface(y) - lift * .575 - .004 - slab * (.5 - z)))]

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
    course_line, lower = b.floor((row + 1) / 2), b.modulo(row, 2)
    tile = (b.floor(column / 2) * 128 + course_line) * 2 + b.gt(y, 0)
    # The ridge and the eaves stay straight: the roof's outline is then the plain roof's.
    out = b.math("SIGN", y) * (course_line + b.gt(course_line, .5) * b.gt(courses - .5, course_line) * b.seeded(-TILE_RAGGED, TILE_RAGGED, RAGGED, tile)) / courses * reach
    proud = lower * lift * b.seeded(.7, 1.15, WARP, tile)
    tiles = b.set_position(sheet.outputs["Mesh"], b.xyz((b.floor((column + 1) / 2) / columns - .5) * long, out, eave + surface(out) - lift * .575 + proud))
    crest = b.add("GeometryNodeMeshCube")
    x, y, z = b.split(b.position())
    # The crest of ridge tiles stands on the rounded ridge, from a little inside it up to the roof's height.
    crest = b.set_position(crest.outputs["Mesh"], b.xyz(x * long, y * RIDGE[0], eave + top + (z - .5) * (RIDGE[1] + .03)))
    roofing.append(p.when(tiled, p.join([tiles, crest])))
    p.handed_on(p.join([weld.outputs["Geometry"], p.paint(p.join(roofing), "Roof")]), "Mesh", keep=("part_*",))

    # Places for dormers, on the front and on the back of the roof: where a dormer's front stands, and the roof above it.
    most = value("Dormers")
    index = b.index()
    behind = b.gt(index, most - .5)
    place = index - behind * most
    front_at = half_top * DORMER_AT
    faces = behind * 2 - 1
    b.feed(p.result["Dormer Places"], b.set_position(p.points(most * 2, {
        "seed": line["seed"], "storey": storey, "along": b.xyz(faces * -1, 0, 0), "run": front_at, "rise": surface(0) - surface(front_at),
    }), b.xyz(((place + .5) / b.max(most, 1) - .5 + b.seeded(-.12, .12, DORMER_X) / b.max(most, 1)) * half_x * 1.7, faces * front_at, eave + surface(front_at) - lift * .575)))
    # Places for chimneys near the ridge, on the roof's surface.
    away = b.seeded(.12, .34, CHIMNEY_OUT) * half_top
    b.feed(p.result["Chimney Places"], b.set_position(
        p.points(value("Chimneys"), {"seed": line["seed"], "storey": storey, "ridge": eave + top}),
        b.xyz(b.seeded(-.75, .75, CHIMNEY_X) * half_x, (b.gt(b.seeded(0, 1, CHIMNEY_SIDE), .5) * 2 - 1) * away, eave + surface(away))))
    return p.tree


def pick(p, k, *values):
    """The one of `values` that the whole number `k` picks."""
    return values[0] if len(values) == 1 else p.either(p.same(k, len(values) - 1), values[-1], pick(p, k, *values[:-1]))


def dormers(part):
    p = part(DORMERS, "Dormers on a roof: a little gabled house with a framed window at the places the roof hands on. The seed leaves one in five out, and a low or shallow roof gets none.")
    p.socket("Places", "geometry", "The places for dormers, as Roof hands them on.")
    p.socket("Mesh", "geometry", "The dormers, with the material slots Wall, Dormer Roof, Frame and Glass.", out=True)
    b = p.start()
    same, places = p.same, p.source["Places"]
    p.seeded_by(places)
    storey, front_at, room, k = p.fields("storey", "run", "rise", "k")
    slope = room / b.max(front_at, .01)
    tall = b.min(storey * DORMER[1], room * DORMER_ROOM)
    broad = b.min(storey * DORMER[0], tall * 1.1)
    # A low or shallow roof has no room for them.
    fits = b.gt(tall, storey * DORMER[1] * .5) * b.gt(slope, .35) * b.gt(DORMER_SHARE, b.seeded(0, 1, DORMER_IF))
    made = p.stamp(p.copies(p.keep(p.only(places, fits), {"foot": b.position()}), 4), b.add("GeometryNodeMeshCube").outputs["Mesh"])
    tx, ty, tz = b.split(b.attribute("house_t", vector=True))
    deep = b.min(front_at, tall / b.max(slope, .35) * 1.15)
    # The walls, the roof with its ridge running into the main roof, the window's frame and its glass.
    across = pick(p, k, broad, broad * 1.45 * b.gt(0, tz), broad * .84, broad * .6)
    start = pick(p, k, 0, .12, .03, .05)
    back = pick(p, k, deep, deep + .12 + broad * DORMER_RISE / b.max(slope, .35), .03, .03)
    low = pick(p, k, 0, tall - .01, tall * .1, tall * .2)
    high = pick(p, k, tall, broad * DORMER_RISE, tall * .8, tall * .6)
    # A dormer on the back is one on the front turned half round, not mirrored, so its faces keep looking outwards.
    ax, ay, _ = b.split(b.attribute("house_along", vector=True))
    u, d = tx * across, start - (ty + .5) * back
    made = b.set_position(made, b.attribute("house_foot", vector=True) + b.xyz(ax * u + ay * d, ay * u - ax * d, low + (tz + .5) * high))
    made = p.paint(p.paint(p.paint(p.paint(made, "Wall"), "Dormer Roof", same(k, 1)), "Frame", same(k, 2)), "Glass", same(k, 3))
    p.handed_on(made, "Mesh", keep=("part_*",))
    return p.tree


def chimneys(part):
    p = part(CHIMNEYS, "Chimney stacks on a roof: a stack through the roof with a cap, at the places the roof hands on, to over the ridge.")
    p.socket("Places", "geometry", "The places for chimneys, as Roof hands them on.")
    p.socket("Mesh", "geometry", "The stacks, with the material slot Chimney.", out=True)
    b = p.start()
    either, places = p.either, p.source["Places"]
    storey, ridge, k = p.fields("storey", "ridge", "k")
    made = p.stamp(p.copies(p.keep(places, {"foot": b.position()}), 2), b.add("GeometryNodeMeshCube").outputs["Mesh"])
    tx, ty, tz = b.split(b.attribute("house_t", vector=True))
    x, y, on_roof = b.split(b.attribute("house_foot", vector=True))
    wide = storey * CHIMNEY[0] * (1 + k * .28)
    under, over = on_roof - wide, ridge + storey * CHIMNEY[1]
    made = b.set_position(made, b.xyz(x + tx * wide, y + ty * wide, either(k, over + (tz + .5) * CHIMNEY_CAP, under + (tz + .5) * (over - under))))
    p.handed_on(p.paint(made, "Chimney"), "Mesh", keep=("part_*",))
    return p.tree


def join_parts(part):
    p = part(JOIN, "Joins the parts of a building into one mesh: faces of one material slot share it whichever part they came from, the parts' working fields are taken off and every face is flat.")
    for number in range(1, JOINED + 1):
        p.socket(f"Part {number}", "geometry", "A part's mesh, as a part group of this family hands it on. An unused input adds nothing.")
    p.socket("Mesh", "geometry", "The building, with a material slot per part: " + ", ".join(SLOTS) + ".", out=True)
    b = p.start()
    # A face of every slot first, so that the slots stand in one order whatever the parts bring; they are taken out again.
    sample = b.add("GeometryNodeMeshGrid")
    for key, number in (("Vertices X", len(SLOTS) + 1), ("Vertices Y", 2), ("Size X", len(SLOTS)), ("Size Y", 1)):
        sample.inputs[key].default_value = number
    slots = b.store(sample.outputs["Mesh"], "part_sample", 1, domain="FACE")
    for number, name in enumerate(SLOTS):
        made = b.add("GeometryNodeSetMaterial")
        b.feed(made.inputs["Geometry"], slots)
        b.feed(made.inputs["Selection"], p.same(b.index(), number))
        made.inputs["Material"].default_value = p.materials[name]
        slots = made.outputs["Geometry"]
    joined = p.painted_again(p.join([slots] + [p.source[f"Part {number}"] for number in range(1, JOINED + 1)]))
    p.handed_on(p.without(joined, b.attribute("part_sample"), mode="ALL"), "Mesh")
    return p.tree


def town_house(part, parts):
    """The parts wired together: what a graph of them in ProcGen Studio does, in one group."""
    p = part(HOUSE, "A town house shell: a ground floor, jettied timber-framed floors with evenly set windows, a door and a flared gable roof.")
    p.socket("Seed", "int", "Which house: where the windows, the door and the braces are, its lean and its roof.", 42, 0, 1000000)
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
        p.socket(name, "float", description, default, low, high)
    p.socket("Floors", "int", "Floors under the roof, with the ground floor.", 3, 1, 10)
    p.socket("Dormers", "int", "Places for a dormer on each side of the roof. The seed fills four in five.", 3, 0, 8)
    p.socket("Chimneys", "int", "Chimney stacks near the ridge.", 1, 0, 4)
    p.socket("Mesh", "geometry", "The house on the ground at the footprint's centre, its front towards -Y (glTF +Z), with a material slot per part: " + ", ".join(SLOTS) + ".", out=True)
    b = p.start()
    value = p.value

    def node(name, **inputs):
        """A part's node. An input by the name of one of the house's settings takes that setting."""
        made = b.add("GeometryNodeGroup")
        made.node_tree = parts[name]
        for socket in made.inputs:
            key = socket.name.replace(" ", "_")
            if key in inputs:
                b.feed(socket, inputs[key])
            elif socket.name in p.source and socket.type != "GEOMETRY":
                b.feed(socket, p.source[socket.name])
        return made.outputs

    plan = node(PLAN)
    roofed = node(ROOF, Eaves=plan["Eaves"])
    with_door = node(DOOR, Bays=plan["Bays"], Width=DOOR_WIDE, Height=DOOR_HEAD)
    # The house's windows are sized by its floor height: two panes by three, wide ones four by three, a gable's two by two.
    size = lambda share: value("Floor Height") * share
    sized = {"Height": size(TALL), "Frame": size(FRAME), "Bar": size(BAR)}
    one, wide, small = (
        node(WINDOW, Width=size(across), Panes_Across=panes[0], Panes_Down=panes[1], **sized)["Mesh"]
        for across, panes in ((WINDOW_WIDE, (2, 3)), (WIDE, (4, 3)), (WINDOW_WIDE, (2, 2))))
    glazed = node(WINDOWS, Bays=with_door["Bays"], Gable_Bays=roofed["Gable Bays"], Window=one, Wide_Window=wide, Gable_Window=small)
    bays = glazed["Bays"]
    made = [
        node(WALLS, Bays=bays)["Mesh"], with_door["Mesh"], glazed["Mesh"], node(TIMBER, Bays=bays)["Mesh"], node(STONES, Bays=bays)["Mesh"],
        node(BOXES, Sills=glazed["Sills"])["Mesh"], roofed["Mesh"], node(DORMERS, Places=roofed["Dormer Places"])["Mesh"],
        node(CHIMNEYS, Places=roofed["Chimney Places"])["Mesh"],
    ]
    b.feed(p.result["Mesh"], node(JOIN, **{f"Part_{number}": mesh for number, mesh in enumerate(made, 1)})["Mesh"])
    return p.tree


# Every part group and what builds it, in the order they are built. Town House is built last, from them.
PARTS = (
    (PLAN, house_plan), (DOOR, door), (WINDOW, window), (WINDOWS, windows), (WALLS, walls), (TIMBER, timber_frame), (STONES, wall_stones),
    (BOXES, flower_boxes), (ROOF, roof), (DORMERS, dormers), (CHIMNEYS, chimneys), (JOIN, join_parts),
)


def material(name, rgb):
    made = bpy.data.materials.new(name)
    made.diffuse_color = (*rgb, 1)
    if made.node_tree:
        shader = made.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = made.diffuse_color
        shader.inputs["Roughness"].default_value = .8
    return made
