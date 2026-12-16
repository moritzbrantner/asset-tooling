"""Greyhaven broadleaf trees for mmorpg (docs/greyhaven-trees.md, #568): eight trees of the Greyhaven woods.

Each crowned tree is grown here (#1015), so every species has its own silhouette and every individual its own:

* a scaffold (the trunk, on to the top as a leader for a leader species, and a decurrent species' first limbs) is grown
  out by space colonization (Runions et al. 2007) towards seeded attractors in the species' crown envelope, denser
  near its surface, with tropism and apical dominance; radii follow the pipe model from a tip radius to the
  species' trunk;
* every branch, nearly to its tip, becomes a bark tube (thin ones with few sides), with a root flare buried below the
  ground. Its texture is one cell of a generated bark atlas: the catalogued CC0 Quaternius ``Bark_NormalTree`` image
  turned into a greyscale, tileable furrowed cell (oak, alder, dead oak), plus generated smooth beech and white birch
  cells. ``COLOR_0`` tints it per species, darkens the foot and the bark deep in the crown;
* the thinner shoots carry twig-cluster cards, 0.3 to about 1.3 m across (larger towards the crown's heart), each starting
  on its shoot and lying mostly along the crown's surface, facing out: two dense cells per species in one generated
  atlas, twigs with leaves at their true size (oak about 10 cm, birch 5 cm), each card cut to its cell's hexagonal
  outline, and no opaque core behind them, so the sky shows through the crown and the branches inside it. The
  darkest cards deep in the crown are dropped and the rest drawn outermost first (#1020). Their normals bend
  towards the crown envelope's (and a little towards their cluster's outside), so the crown shades as one volume, and
  ``COLOR_0`` holds each corner's light (rays through the cards and bark around it) from the species' shade to its sun
  colour, with a tint per twig cluster;
* so the whole kit has two materials: the opaque bark atlas and the cut-out leaf atlas, each with a tangent-space normal
  map in its own layout (#1023): the furrowed cell's from the catalogued source's own (the declared input ``barkNormal``),
  the generated cells' from heights painted with their colour, and every leaf's tilt, fold, cup, midrib and veins;
  every vertex carries MikkTSpace tangents, and the crown is shaded as a volume (``CROWN_VOLUME``, ``shade_bark``).

``level`` picks the level of detail, built from the same skeleton in the same frame. ``1`` keeps a seeded share of the
cards, the open ones more likely (grown so the crown keeps most of its coverage), and only the thicker bark, with
half the sides and rings; ``2`` replaces
the cards with ``nature_lod.py``'s coloured hull (the declared input ``lod``) over a core of the twig clusters, and
keeps only the trunk and limbs, minus what the hull hides. The bare snag keeps its seeded random-walk skeleton (shared
with ``greyhaven_pines.py``, ``greyhaven_old_growth.py`` and ``greyhaven_deadwood.py``), and its levels only thin its
bark.

A ``simulated`` piece (the oak and beech, #1039: grown, not assembled) is grown season by season instead: a
self-organizing growth model (``tree_growth.py``, Palubicki et al. 2009: bud fates by light through a shadow-propagation
grid, apical control, phyllotaxis, gravitropism and sag under load, pipe-model radii from the leaf area carried,
self-pruning that leaves stubs and scars) grows a skeleton whose every internode knows its season; its wood is one fused
surface (``tree_wood.py``: a signed distance field of the skeleton with branch collars, buttress roots, stubs, healed
scars and bark relief deepening with age, meshed by OpenVDB), written whole by the ``stage: "wood"`` run so the kit
build simplifies it to the game budget and bakes its object-space normals and occlusion onto charts the recipe lays out
(the high-to-low module); its levels take that baked wood (``woodFull``) and carry twig cards at the buds of the last
two seasons' shoots. See "simulated trees" below.

``individual`` (1 when absent; the manifest says how many the kit builds) picks one of each species' individuals
(#987): the first is the species' own seed; the others grow from their own seed with their own height, lean, limb
count and crown width, inside the manifest's ``variation`` ranges, so a wood of one species repeats no silhouette.

The species are data (#1042): the manifest ``greyhaven-trees.json`` holds every piece and the family's settings, and
each run takes the piece it builds, resolved, as the declared input ``species`` (``read_piece``, ``tree_spec``).
Nothing here is specific to a species.

Every vertex carries the wind's hierarchy in the custom attribute ``_WIND`` (#987, render-engine's
``WindWeights::Attribute``), so ``COLOR_0`` keeps its tint: x the branch weight (0 on the trunk, rising along each
branch from its parent's weight where it forks, as it thins, to 1 at every shoot's end), y the leaf flutter (1 on leaf
cards, 0 else), z a phase (0..1, one per limb and shared by its twigs, so a limb moves as one), w 0. A card takes the
weight of its shoot, raised so leaves always move, on all four corners. Blender exports it as a float VEC4;
``pack_wind`` stores it as normalized UNSIGNED_BYTE VEC4.

The arguments are ``piece``, ``level`` and optionally ``individual``; the declared inputs ``bark``, ``barkNormal``,
``lod`` and ``species``. The origin is the trunk's foot on the ground.
Blender coordinates are Z up; the GLB is exported +Y up. Everything is seeded (``random.Random`` and
``numpy.random.RandomState``).

Schema 2 (#139, partial regeneration) builds a crowned tree as components, one run each, so an edit rebuilds only what
depends on it: ``structure`` (the grown skeleton and the factor fitting it to the species' height), ``bark`` (one
level's tubes from the structure), ``foliage`` (the cards on the structure, their light, and the light the crown lets
onto each level's bark) and ``assembly`` (one level's GLB from them, coloured with the palette). Three named seed
groups (``structure``, ``foliage``, ``palette``) feed fixed streams (``SEED_STREAMS``); with every group at the
individual's seed and no edits, the components assemble schema 1's tree. Schema 1 runs the same steps in one process.
Edits (``set``) are values by the manifest's keys over the piece's; the build hands each component the edits its own
components and the ones it reads own.
"""
import json
import math
import random
import runpy
import struct
from copy import deepcopy
from functools import cache

import bmesh
import bpy
import numpy
from mathutils import Color, Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

RECIPE = "greyhaven-trees-v1"
BARK_MATERIAL = "Greyhaven_Trees_Bark"
LEAF_MATERIAL = "Greyhaven_Trees_Leaves"
BARK_ATLAS = 1024  # 2 x 2 cells: furrowed, beech, birch, flat
BARK_CELLS = ("furrowed", "beech", "birch", "flat")
BARK_GUTTER = 16  # pixels around each cell, filled with the cell's own wrapped content
LEAF_ATLAS = (1024, 512)  # 4 x 2 cells of 256 px
LEAF_GUTTER = 10
BURY = 0.3  # metres of trunk below the ground
GOLDEN_ANGLE = 2.39996
TRUNK_UPRIGHT = 0.22  # how hard each trunk segment turns back to vertical, so trunks wander but do not lean over
KEY_LIGHT = Vector((0.35, -0.45, 0.82)).normalized()
# Relief (#1023): both atlases carry a tangent-space normal map in their own layout (glTF's ``normalTexture``: x along
# U, y along V up the image, the exported MikkTSpace tangents). The furrowed cell's is the catalogued source's own
# (``barkNormal``), its slopes times ``furrowed``; the generated cells' come from heights painted with their colour,
# in texels (``beech``, ``birch``: how many texels deep their deepest relief is).
BARK_RELIEF = {"furrowed": 2.0, "beech": 6.0, "birch": 2.6}
# A leaf's relief, as slopes (rise over run) in its own frame: its tilt (``pitch`` along it, ``roll`` across it, both
# Gaussian per leaf), its blade folded up from the midrib (``fold``) and cupped more towards its edge (``cup``), arched
# along its length (``arch``: rising from the stalk, falling to the tip), a rounded midrib ``rib`` high over the
# blade's ``ribWidth`` (a share of the leaf's half width), and the blade quilted between its veins (``veins``: the
# corrugation's height in leaf lengths). Twigs and stalks are round (``twig``: the slope at their edges).
LEAF_RELIEF = {"pitch": 0.5, "roll": 0.65, "fold": 0.35, "cup": 0.5, "arch": 0.45, "rib": 0.9, "ribWidth": 0.14,
               "veins": 0.006, "twig": 1.6}


def lin(value):
    """A hex sRGB colour as linear RGB."""
    channels = [int(value[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels)


# The leaf atlas's cells: two twig clusters per leaf kind (``TWIGS``).
LEAF_CELLS = [f"{kind}-{n}" for kind in ("oak", "beech", "birch", "alder") for n in (1, 2)]

# The species are data (#1042, docs/recipe-manifests.md): the manifest greyhaven-trees.json describes every piece
# (height, trunk, branch levels, crown growth, bark, palette) and the family's settings (the individuals' variation and
# seed step, a grown tree's levels of detail), and each run takes the one piece it builds, resolved by
# src/recipe-manifest.ts's ``recipePieceInput``, as the declared input ``species``. ``tree_spec`` reads it into the
# shapes the recipe grows from, each value once and with its type, so a value the recipe does not read fails as surely
# as one it is missing; the manifest's ranges are checked before Blender starts.
FAMILY = "greyhaven-trees"
MANIFEST_VERSION = 1
PIECE_SCHEMA = "recipe-piece-v1"
FORMS = ("grown", "bare", "simulated")
BARK_KINDS = ("furrowed", "beech", "birch")
# A grown crown's ``grow`` (#1015): the envelope (``base`` and ``top`` as shares of the height, ``radius`` as a share
# of the height times the ``profile``'s radius shares from base to top, seeded ``lobes``), its ``attractors`` (denser
# towards the surface by ``shell``), the space colonization (``step``, ``influence`` and ``kill`` in metres,
# ``tropism``, ``inertia`` the apical dominance), the share of the first level's limbs grown as a ``scaffold`` first,
# the pipe model's ``tip`` radius, exponent and ``taper``, the thinnest bark (``tube``), the shoots that carry cards
# (``foliage``), the cards (count, edge range, growing by ``inner`` towards the heart, the darkest ``cull`` share
# dropped, ``outward``, ``lift``, ``roll``, the ``clumping`` field and its wavelength ``clumpSize``, ``leaf`` kind),
# lod2's ``hull`` triangles and the palette from ``shade`` to ``sun`` (sRGB). The manifest's help says the rest.
GROW_NUMBERS = ("base", "top", "radius", "lobes", "shell", "step", "influence", "kill", "tropism", "inertia", "scaffold", "tip", "pipe",
                "taper", "tube", "foliage", "inner", "cull", "outward", "lift", "roll", "clumping", "clumpSize")
GROW_COUNTS = ("attractors", "iterations", "cards", "hull")


class Values:
    """A resolved piece's values by dotted key (``trunk.length``), each read once with its type: ``done`` fails on a key
    nothing read, every reader on a key that is missing or of the wrong type."""

    def __init__(self, values, where):
        if type(values) is not dict:
            raise ValueError(f"{where}: the values are an object")
        self.values, self.where, self.read = values, where, set()

    def has(self, group):
        return any(key.startswith(f"{group}.") for key in self.values)

    def get(self, key, check, expected):
        if key not in self.values:
            raise ValueError(f"{self.where}: missing '{key}'")
        self.read.add(key)
        value = self.values[key]
        if not check(value):
            raise ValueError(f"{self.where}: '{key}' is {json.dumps(value)}, not {expected}")
        return value

    def number(self, key, nullable=False):
        value = self.get(key, lambda v: (v is None and nullable) or type(v) in (int, float), "a number" + (" or null" if nullable else ""))
        return None if value is None else float(value)

    def integer(self, key):
        return self.get(key, lambda v: type(v) is int, "an integer")

    def flag(self, key):
        return self.get(key, lambda v: type(v) is bool, "true or false")

    def choice(self, key, options):
        return self.get(key, lambda v: v in options, f"one of {', '.join(options)}")

    def colour(self, key):
        return self.get(key, lambda v: type(v) is str and len(v) == 7 and v[0] == "#" and all(c in "0123456789abcdef" for c in v[1:]), "a lowercase #rrggbb colour")

    def pair(self, key, kind=float, nullable=False):
        allowed = (int,) if kind is int else (int, float)
        value = self.get(key, lambda v: (v is None and nullable) or (type(v) is list and len(v) == 2 and all(type(x) in allowed for x in v)),
                         f"two {'integers' if kind is int else 'numbers'}" + (" or null" if nullable else ""))
        return None if value is None else tuple(kind(x) for x in value)

    def triple(self, key):
        value = self.get(key, lambda v: type(v) is list and len(v) == 3 and all(type(x) in (int, float) for x in v), "three numbers")
        return tuple(float(x) for x in value)

    def curve(self, key):
        value = self.get(key, lambda v: type(v) is list and len(v) >= 2 and all(type(p) is list and len(p) == 2 and all(type(x) in (int, float) for x in p) for p in v),
                         "a list of [t, value] points")
        return [(float(t), float(v)) for t, v in value]

    def done(self):
        unread = sorted(set(self.values) - self.read)
        if unread:
            raise ValueError(f"{self.where}: {', '.join(unread)} {'is' if len(unread) == 1 else 'are'} not read by the recipe")


def read_piece(path, family, version, forms, piece):
    """The declared ``species`` input: one resolved piece of ``family``'s manifest (``recipe-piece-v1``), checked against
    the run (its schema, family, version, piece and form) before any value is read."""
    with open(path, encoding="utf-8") as handle:
        data = json.load(handle)
    keys = {"schema", "recipe", "version", "piece", "form", "levels", "seed", "params", "settings"}
    if type(data) is not dict or set(data) != keys:
        raise ValueError(f"{family}: the species input holds exactly {', '.join(sorted(keys))}")
    if data["schema"] != PIECE_SCHEMA:
        raise ValueError(f"{family}: the species input is {data['schema']!r}, not a {PIECE_SCHEMA} piece")
    if data["recipe"] != family:
        raise ValueError(f"{family}: the species input is a piece of {data['recipe']!r}")
    if data["version"] != version:
        raise ValueError(f"{family}: the species input is manifest version {data['version']!r}; this recipe builds version {version}")
    if data["piece"] != piece:
        raise ValueError(f"{family}: the species input is {data['piece']!r}, the run builds {piece!r}")
    if data["form"] not in forms:
        raise ValueError(f"{family}: {piece}'s form is {data['form']!r}, not one of {', '.join(forms)}")
    if type(data["seed"]) is not int or data["seed"] < 0:
        raise ValueError(f"{family}: {piece}'s seed is a whole number")
    if type(data["levels"]) is not list or not data["levels"] or any(type(level) is not int for level in data["levels"]):
        raise ValueError(f"{family}: {piece}'s levels are whole numbers")
    return data


def branch_level(values, group):
    """One level of the skeleton (``limbs``, ``branches``): see ``skeleton``."""
    return {"count": values.integer(f"{group}.count"), "span": values.pair(f"{group}.span"), "angle": values.pair(f"{group}.angle", int),
            "length": values.pair(f"{group}.length"), "radius": values.number(f"{group}.radius"), "bend": values.number(f"{group}.bend"),
            "lift": values.number(f"{group}.lift"), "sides": values.integer(f"{group}.sides"), "segs": values.integer(f"{group}.segs")}


def trunk_spec(values, seed):
    """What every tree reads: target height (m), trunk (length, base radius, lean, bend, sides, rings), leader, seed."""
    return {"height": values.number("height"), "leader": values.flag("leader"), "seed": seed,
            "trunk": (values.number("trunk.length"), values.number("trunk.radius"), values.number("trunk.lean"), values.number("trunk.bend"),
                      values.integer("trunk.sides"), values.integer("trunk.rings"))}


def grow_spec(values, numbers=GROW_NUMBERS, counts=GROW_COUNTS, leaves=None):
    g = {key: values.number(f"grow.{key}") for key in numbers}
    g.update({key: values.integer(f"grow.{key}") for key in counts})
    g.update(profile=values.curve("grow.profile"), card=values.pair("grow.card"), leaf=values.choice("grow.leaf", leaves or tuple(TWIGS)),
             shade=values.colour("grow.shade"), sun=values.colour("grow.sun"))
    return g


def variation_spec(settings):
    """The individuals' variation (#987) and seed step: every individual but the first grows from the piece's seed plus
    ``seedStep`` per individual, with its height and lean scaled within ``height`` and ``lean``, each branch level's
    count moved by at most ``count`` (never below 1; a snag's never down) and its crown's width scaled within ``crown``."""
    return ({"height": settings.pair("variation.height"), "lean": settings.pair("variation.lean"), "count": settings.integer("variation.count"),
             "crown": settings.pair("variation.crown")}, settings.integer("seedStep"))


def grown_lods(settings):
    """A grown tree's levels of detail, by level: the thinnest bark (m radius; ``None`` for the species' ``tube``, every
    shoot down to its tip) and, for the trunk and leader, ``trunk``, shares of tube sides and ring spacing, and (``lod2``)
    the deepest chain level kept."""
    lods = {}
    for level in (0, 1, 2):
        lods[level] = {field: settings.number(f"lod{level}.{field}", nullable=field in ("tube", "trunk")) for field in ("tube", "trunk", "sides", "rings")}
    lods[2]["maxLevel"] = settings.integer("lod2.maxLevel")
    return lods


def tree_spec(species, edits=None):
    """The piece's spec as the recipe grows it (``species``, with ``edits`` by key over its values), its individuals'
    variation and their seed step. A grown crown carries its levels of detail as ``lods``."""
    values = Values(dict(species["params"], **(edits or {})), f"{FAMILY} {species['piece']}")
    settings = Values(species["settings"], f"{FAMILY} settings")
    if species["form"] == "simulated":
        spec, variation, seed_step = simulated_spec(values, settings, species["seed"])
        values.done()
        settings.done()
        return spec, variation, seed_step
    spec = trunk_spec(values, species["seed"])
    spec["levels"] = [branch_level(values, "limbs")] + ([branch_level(values, "branches")] if values.has("branches") else [])
    spec["bark"] = (values.choice("bark.cell", BARK_KINDS), values.colour("bark.tint"))
    if values.has("twigBark"):
        spec["twigBark"] = (values.choice("twigBark.cell", BARK_KINDS), values.colour("twigBark.tint"), values.number("twigBark.radius"))
    if species["form"] == "grown":
        spec["grow"] = grow_spec(values)
        spec["lods"] = grown_lods(settings)
    else:
        spec.update(broken=values.flag("broken"), taper=values.number("trunk.taper"))
    variation, seed_step = variation_spec(settings)
    values.done()
    settings.done()
    return spec, variation, seed_step


# Level of detail of a bare snag: share of tube sides and rings, the thinnest branch kept (m radius), the deepest level.
BARE_LODS = {1: {"sides": 0.5, "rings": 0.5, "minRadius": 0.06}, 2: {"sides": 0.34, "rings": 0.34, "minRadius": 0.12, "maxLevel": 1}}
# Level of detail of a grown tree beyond its ``lods`` (the manifest's settings): ``lod1`` keeps about ``keep`` of the
# cards, the open ones more likely, grown to ``area`` of full detail's card area (#1020: a far crown is seen by its
# outside); ``lod2`` swaps the cards for ``nature_lod.py``'s coloured hull (``LOD2``, its triangles the species'
# ``hull``) over a metaball core (``LOD2_CORE`` faces) of the ``LOD2_CLUMPS`` largest twig clusters.
GROWN_LOD1_CARDS = {"keep": 0.3, "area": 0.6}
LOD2 = {"hull": {"inflate": 1.0, "fit": 0.9, "hullTriangles": 260, "neighbours": 8, "coreShare": 0.35, "gain": 0.8, "underside": 0.65}}
LOD2_CLUMPS, LOD2_CORE = 60, 380
# Crown shading: light a card passes on, where on the shade-to-sun range a corner in no light and one in full light
# sit (floor, floor + range), how far normals bend towards their own cluster's outside, and how much darker bark is
# at the crown's heart.
CARD_LIGHT, CROWN_FLOOR, CROWN_RANGE, CLUMP_NORMAL, BARK_SHADE = 0.45, 0.15, 0.62, 0.45, 0.35
# The crown as a volume (#1023; owner: "the trees also need to take care of the volume"): the share of a corner's light
# its depth in the crown takes away at the heart (``depth``); the outermost clusters warmer and lighter (``rim``: within
# ``width`` of the envelope's surface, the hue turned towards yellow by ``hue`` and the value raised by ``value``) and the
# heart cooler and darker (``core``: from ``from`` deep in, towards blue and down); and the bark's own occlusion
# (``bark``: how much darker bark gets where rays through the crown's cards and branches, and to the ground, find it
# covered, so limbs inside the crown and the trunk's foot darken).
CROWN_VOLUME = {"depth": 0.6, "rim": {"width": 0.3, "hue": -0.022, "value": 0.12},
                "core": {"from": 0.3, "hue": 0.03, "value": 0.22}, "bark": 0.45}
# The light under which a card among a crown's darkest ``cull`` share is dropped (``cull_hidden``).
CULL_LIGHT = 0.5
COLLISION_SIDES = 6
COLLISION_TOP = 3.0  # metres: the trunk's collision tube stops here or at the first fork
COLLISION_RING = 0.4  # metres: the least spacing of a simulated trunk's collision rings


# The wind's branch weight at the trunk's top (a leader carries leaves, so it moves more), and the least weight a
# leaf, core or hull vertex gets from its branch (leaves always move).
TRUNK_WIND = {"leader": 0.2, "other": 0.05}
LEAF_WIND = 0.4

# Component builds (#139, schema 2; docs/greyhaven-trees.md#partial-regeneration). Each seeded stream takes its seed
# group's seed plus a fixed offset: schema 1's offsets, so a stream never depends on which other streams ran or in what
# order, and with every group at the individual's seed a component build grows schema 1's tree. The structure group
# grows the skeleton and the bark; the foliage group places the cards and casts the rays that light them and shade the
# bark under them; the palette group tints each twig cluster. An edit (``set``: values by key over the piece's, #1042)
# reaches the component that owns it in the manifest and every component after it, so each component grows the piece
# as far as it reads it; the components it reads record the edits they were grown with, and a component given an input
# grown with other edits fails.
COMPONENTS = ("structure", "bark", "foliage", "assembly")
SEED_GROUPS = ("structure", "foliage", "palette")
SEED_STREAMS = {"skeleton": ("structure", 0), "bark": ("structure", 1), "cards": ("foliage", 2), "lod1": ("foliage", 3),
                "occlusion": ("foliage", 4), "tints": ("palette", 5), "barkShade": ("foliage", 6)}
COMPONENT_SCHEMAS = {"structure": "greyhaven-trees-structure-v2", "bark": "greyhaven-trees-bark-v2", "foliage": "greyhaven-trees-foliage-v2"}
# Per component: its arguments beyond schemaVersion, piece, individual and component, its seed groups and its inputs.
COMPONENT_ARGUMENTS = {"structure": {"seeds", "set"}, "bark": {"level", "set"}, "foliage": {"seeds", "set"}, "assembly": {"level", "seeds", "set"}}
COMPONENT_SEEDS = {"structure": {"structure"}, "foliage": {"foliage"}, "assembly": {"foliage", "palette"}}
COMPONENT_INPUTS = {"structure": {"species"}, "bark": {"structure", "species"}, "foliage": {"structure", "bark0", "bark1", "bark2", "species"},
                    "assembly": {"structure", "barkLevel", "foliage", "bark", "barkNormal", "lod", "species"}}
# What this run generated, for a component build's evidence that a reused component was not regrown (#139).
GENERATED = {"skeletons": 0, "cardSets": 0, "barkMeshes": 0, "lightRays": 0}


def validate(p, inputs):
    """The run's arguments and declared inputs; the piece itself is checked when it is read (``read_piece``,
    ``tree_spec``)."""
    if type(p) is dict and p.get("schemaVersion") == 2:
        return validate_component(p, inputs)
    if type(p) is not dict or set(p) - {"individual", "stage", "triangleBudget"} != {"schemaVersion", "piece", "level"} or p["schemaVersion"] != 1:
        raise ValueError("greyhaven trees require exactly schemaVersion 1, piece, level and optionally individual, stage or triangleBudget")
    if type(p["piece"]) is not str or type(p["level"]) is not int:
        raise ValueError("greyhaven trees: piece is a name, level a whole number")
    if type(p.get("individual", 1)) is not int or p.get("individual", 1) < 1:
        raise ValueError("greyhaven trees: individual is 1 or more")
    if "stage" in p and (p["stage"] not in ("wood", "game") or p["level"] != 0):
        raise ValueError("greyhaven trees: a stage is wood or game, at level 0 (a simulated piece's fused wood, then its game wood)")
    # A simulated piece (#1039) also takes its growth model and wood; its game stage the collapsed wood, and a level
    # full detail's baked wood.
    expected = ({"bark", "barkNormal", "species", "growth", "wood"} | ({"woodGame"} if p["stage"] == "game" else set()) if "stage" in p
                else {"bark", "barkNormal", "lod", "species", "growth", "wood", "woodFull"} if "woodFull" in set(inputs)
                else {"bark", "barkNormal", "lod", "species"})
    if "woodFull" in expected and p["level"] > 0:
        expected.add("woodTubes")
    if "triangleBudget" in p and ("mtree" not in inputs or type(p["triangleBudget"]) is not int or p["triangleBudget"] < 1):
        raise ValueError("MTree triangle budget must be a positive integer")
    if "mtree" in inputs and "growth" not in expected:
        expected.update(("mtree", "worldSources"))
    if set(inputs) != expected:
        raise ValueError(f"greyhaven trees take exactly the declared inputs {', '.join(sorted(expected))}")


def validate_component(p, inputs):
    """Schema 2 (#139): one component of one crowned tree, with exactly its own arguments and inputs."""
    component = p.get("component")
    if component not in COMPONENTS:
        raise ValueError(f"greyhaven tree components: component is one of {', '.join(COMPONENTS)}")
    expected = {"schemaVersion", "piece", "individual", "component"} | COMPONENT_ARGUMENTS[component]
    if set(p) != expected:
        raise ValueError(f"greyhaven tree component {component} takes exactly {', '.join(sorted(expected))}")
    if type(p["piece"]) is not str:
        raise ValueError("greyhaven tree components: piece is a name")
    if type(p["individual"]) is not int or p["individual"] < 1:
        raise ValueError("greyhaven tree components: individual is 1 or more")
    if "level" in p and (type(p["level"]) is not int or p["level"] not in (0, 1, 2)):
        raise ValueError("greyhaven tree components: level 0, 1 or 2")
    if "seeds" in p:
        seeds = p["seeds"]
        if type(seeds) is not dict or set(seeds) != COMPONENT_SEEDS[component]:
            raise ValueError(f"greyhaven tree component {component} takes exactly the seed groups {sorted(COMPONENT_SEEDS[component])}")
        for group, seed in seeds.items():
            if seed is not None and (type(seed) is not int or not 0 <= seed < 2 ** 31 - 16):
                raise ValueError(f"greyhaven tree components: seed group {group} is null (the individual's seed) or an integer 0 to {2 ** 31 - 17}")
    if type(p["set"]) is not dict:
        raise ValueError("greyhaven tree components: set is an object of values by parameter key")
    if set(inputs) != COMPONENT_INPUTS[component]:
        raise ValueError(f"greyhaven tree component {component} takes exactly the declared inputs {sorted(COMPONENT_INPUTS[component])}")


# ----------------------------------------------------------------------------------------------------------- skeleton


def perpendicular(d):
    p = d.cross(Vector((0, 0, 1)))
    if p.length < 1e-4:
        p = d.cross(Vector((1, 0, 0)))
    return p.normalized()


def grow(start, direction, length, radius, tip, segs, bend, lift, rng):
    """A branch polyline: points and radii from ``start`` along ``direction``, bending and lifting per segment."""
    points, radii = [start.copy()], [radius]
    d = direction.normalized()
    step = length / segs
    for i in range(1, segs + 1):
        wobble = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1)))
        d = (d + wobble * bend + Vector((0, 0, lift))).normalized()
        points.append(points[-1] + d * step)
        t = i / segs
        radii.append(radius + (tip - radius) * t ** 0.8)
    return {"points": points, "radii": radii}


def individual_spec(spec, individual, variation, seed_step):
    """The species' spec for one individual: the original for the first, a varied copy with its own seed else; a grown
    crown's envelope also takes its own width (``variation["crown"]``) and, from the seed, its own lobes."""
    spec = vary_spec(spec, individual, variation, seed_step)
    if individual > 1 and spec.get("grow"):
        spec["grow"]["radius"] *= random.Random(spec["seed"] * 31 + 11).uniform(*variation["crown"])
    return spec


def vary_spec(spec, individual, variation, seed_step):
    """``spec`` for one individual (any recipe's piece spec with a seed, height, trunk and levels; greyhaven_pines.py
    varies its own): itself for the first, a copy with its own seed (``seed_step`` on per individual), height, lean and
    branch counts within ``variation`` (``variation_spec``) else."""
    if individual == 1:
        return spec
    seed = spec["seed"] + seed_step * (individual - 1)
    vary = random.Random(seed * 31 + 7)
    out = deepcopy(spec)
    out["seed"] = seed
    out["height"] = spec["height"] * vary.uniform(*variation["height"])
    length, radius, lean, bend, sides, segs = spec["trunk"]
    out["trunk"] = (length, radius, lean * vary.uniform(*variation["lean"]), bend, sides, segs)
    for lv in out["levels"]:
        # A snag keeps at least its limbs: with fewer, its top drops and the fit to its height swells its foot.
        least = 0 if spec.get("broken") else -variation["count"]
        lv["count"] = max(1, lv["count"] + vary.randint(least, variation["count"]))
    return out


def branch_weight(branch, share):
    """The wind's branch weight at ``share`` (0..1) along ``branch``."""
    return branch["wind"][0] + (branch["wind"][1] - branch["wind"][0]) * share ** 1.2


def skeleton(spec, rng):
    """Every branch of the tree, trunk first, each with its level and tube resolution.

    Each branch also carries the wind's hierarchy (``wind``: its branch weight where it forks and at its tip; ``phase``:
    one per limb, shared by its twigs). Neither draws from ``rng``, so the shapes stay those of the seed.
    """
    length, radius, lean, bend, sides, segs = spec["trunk"]
    angle = rng.uniform(0, math.tau)
    direction = Vector((math.cos(angle) * lean, math.sin(angle) * lean, 1))
    tip = radius * (0.12 if spec["leader"] else 0.55)
    trunk = grow(Vector((0, 0, -BURY)), direction, length + BURY, radius, tip, segs, bend, TRUNK_UPRIGHT, rng)
    trunk.update(level=0, sides=sides, broken=bool(spec.get("broken")))
    trunk.update(wind=(0.0, TRUNK_WIND["leader" if spec["leader"] else "other"]), phase=0.0)
    depths = max(1, len(spec["levels"]))
    branches, parents = [trunk], [trunk]
    for depth, lv in enumerate(spec["levels"], start=1):
        children = []
        for parent in parents:
            count = lv["count"]
            phase = rng.uniform(0, math.tau)
            pts, rad = parent["points"], parent["radii"]
            plen = sum((pts[i + 1] - pts[i]).length for i in range(len(pts) - 1))
            for c in range(count):
                share = lv["span"][0] + (lv["span"][1] - lv["span"][0]) * ((c + 0.5) / count if count > 1 else 1.0)
                share = min(1.0, max(0.0, share + rng.uniform(-0.04, 0.04)))
                f = share * (len(pts) - 1)
                i = min(len(pts) - 2, int(f))
                at = pts[i].lerp(pts[i + 1], f - i)
                pr = rad[i] + (rad[i + 1] - rad[i]) * (f - i)
                axis = (pts[i + 1] - pts[i]).normalized()
                around = phase + c * GOLDEN_ANGLE + rng.uniform(-0.3, 0.3)
                p1 = perpendicular(axis)
                p2 = axis.cross(p1)
                side = p1 * math.cos(around) + p2 * math.sin(around)
                a = math.radians(rng.uniform(*lv["angle"]))
                d = axis * math.cos(a) + side * math.sin(a)
                base_len = plen if depth == 1 else plen
                clen = base_len * rng.uniform(*lv["length"]) * (1.0 - spec.get("taper", 0.35) * share if spec["leader"] and depth == 1 else 1.0)
                cr = pr * lv["radius"]
                child = grow(at, d, clen, cr, cr * 0.2, lv["segs"], lv["bend"], lv["lift"], rng)
                child.update(level=depth, sides=lv["sides"], broken=False)
                # The wind: from the parent's weight where it forks to this depth's share of the way to 1; a limb
                # gets its own phase (golden-ratio spaced by its order), and its twigs stay close to it.
                w0 = branch_weight(parent, share)
                child["wind"] = (w0, min(1.0, max(depth / depths, w0 + 0.2)))
                order = len(branches) + len(children)
                child["phase"] = ((order * 0.6180339) % 1.0 if depth == 1
                                  else (parent["phase"] + 0.12 * ((order * 0.381966) % 1.0)) % 1.0)
                if spec.get("broken"):
                    # A snag: every limb snaps off short, leaving a blunt jagged end that its own children grow from.
                    keep = max(2, round(len(child["points"]) * rng.uniform(0.55, 0.85)))
                    child["points"], child["radii"] = child["points"][:keep], child["radii"][:keep]
                    child["broken"] = depth == 1
                children.append(child)
        branches += children
        parents = children
    return branches


def scale_tree(branches, clumps, factor):
    for b in branches:
        b["points"] = [Vector((p.x * factor, p.y * factor, (p.z + BURY) * factor - BURY)) for p in b["points"]]
        b["radii"] = [r * factor for r in b["radii"]]
    return [(Vector((c.x * factor, c.y * factor, (c.z + BURY) * factor - BURY)), r * factor, t) for c, r, t in clumps]


def crown_clumps(spec, branches, rng):
    """Clump centres, radii and tints on every outermost branch tip, plus a heart clump on each limb."""
    crown = spec["crown"]
    top_level = max(b["level"] for b in branches)
    result = []
    for b in branches:
        leafy = b["level"] >= max(1, top_level - 1) or (spec["leader"] and b["level"] == 0)
        if not leafy:
            continue
        # Clumps along the outer part of every leafy branch, growing towards its tip, so the crown is one mass that
        # follows the branching instead of separate balls.
        start = crown["along"] if b["level"] else crown["leaderFrom"]
        pts = b["points"]
        for i in range(1, len(pts)):
            share = i / (len(pts) - 1)
            if share < start:
                continue
            grow_t = (share - start) / max(1e-6, 1 - start)
            radius = crown["clump"] * (0.75 + 0.3 * grow_t) * rng.uniform(0.85, 1.15)
            at = pts[i]
            if i == len(pts) - 1:
                at = at + (pts[i] - pts[i - 1]).normalized() * crown["clump"] * 0.25
            result.append((at, radius, rng.uniform(-1, 1)))
    # Fill the crown's inside: clumps scattered in the envelope of the branch clumps (an ellipsoid, or a cone that
    # narrows to the top), so the outline stays lobed but no gaps open between the branches.
    lo = [min(c[k] for c, _r, _t in result) for k in range(3)]
    hi = [max(c[k] for c, _r, _t in result) for k in range(3)]
    mid = Vector([(lo[k] + hi[k]) / 2 for k in range(3)])
    half = Vector([max(0.3, (hi[k] - lo[k]) / 2) * 0.8 for k in range(3)])
    added = 0
    while added < crown["fill"]:
        p = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1)))
        if crown.get("cone"):
            # Wide at the base, a point at the top.
            reach = 1.0 - (p.z + 1) / 2
            if p.xy.length > reach:
                continue
        elif p.length > 1:
            continue
        at = Vector((mid.x + p.x * half.x, mid.y + p.y * half.y, mid.z + p.z * half.z))
        result.append((at, crown["clump"] * rng.uniform(1.15, 1.4), rng.uniform(-1, 1)))
        added += 1
    return result


# ------------------------------------------------------------------------------------------------------------- bark


def bark_cell_uv(cell, u, v):
    """Map ``u``, ``v`` in 0..1 into the named bark cell, inside its gutter."""
    index = BARK_CELLS.index(cell)
    row, col = divmod(index, 2)
    size = BARK_ATLAS / 2
    inner = (size - 2 * BARK_GUTTER) / BARK_ATLAS
    x0 = (col * size + BARK_GUTTER) / BARK_ATLAS
    y0 = (row * size + BARK_GUTTER) / BARK_ATLAS
    return (x0 + u * inner, y0 + v * inner)


def tube(branch, sides, ring_share, cell, tint, rng, buffers, flare):
    """Append one branch's tube to ``buffers``; faces never cross a texture repeat, so each stays inside its cell."""
    verts, faces, uvs, colours = buffers
    pts, rad = branch["points"], branch["radii"]
    # Fewer rings for far levels: keep every n-th point and the last.
    n = max(1, round(1 / ring_share))
    keep = list(range(0, len(pts), n))
    if keep[-1] != len(pts) - 1:
        keep.append(len(pts) - 1)
    pts, rad = [pts[i] for i in keep], [rad[i] for i in keep]
    circumference = max(0.25, math.tau * rad[0])
    s_total, s = [0.0], 0.0
    for i in range(1, len(pts)):
        s += (pts[i] - pts[i - 1]).length
        s_total.append(s)
    frames = []
    normal = perpendicular((pts[1] - pts[0]).normalized())
    for i in range(len(pts)):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        normal = (normal - d * normal.dot(d)).normalized()
        frames.append((d, normal, d.cross(normal)))
    u_span = min(1.0, circumference / max(0.25, math.tau * branch["radii"][0])) if branch["level"] else 1.0
    lobes = flare and branch["level"] == 0
    rings = []
    for i, (p, r, (d, n1, n2)) in enumerate(zip(pts, rad, frames)):
        ring = []
        for k in range(sides):
            a = math.tau * k / sides
            rr = r
            if lobes:
                # Root flare: wider and lobed at the foot, fading out by 1.2 m up.
                fade = max(0.0, 1.0 - (p.z + BURY) / (1.2 + BURY))
                rr = r * (1.0 + 0.55 * fade ** 2 * (0.75 + 0.25 * math.cos(5 * a + 0.7)))
            ring.append(len(verts))
            offset = n1 * math.cos(a) + n2 * math.sin(a)
            if lobes and i == 0:
                # The buried foot ring lies flat, so a trunk tilting at its foot never dips below the flare's depth.
                offset = Vector((offset.x, offset.y, 0.0)).normalized()
            verts.append(p + offset * rr)
        rings.append(ring)
    v_of = [st / circumference for st in s_total]
    def shade(z):
        foot = max(0.0, min(1.0, (z + BURY) / 1.6))
        return tuple(c * (0.55 + 0.45 * foot) for c in tint)
    for i in range(len(rings) - 1):
        base = math.floor(v_of[i] + 1e-6)
        v0, v1 = v_of[i] - base, v_of[i + 1] - base
        if v1 > 1.0:
            # Squeeze a segment that would cross a repeat into the cell: a slight stretch, no seam out of the cell.
            v0, v1 = max(0.0, 1.0 - (v_of[i + 1] - v_of[i])), 1.0
        for k in range(sides):
            k2 = (k + 1) % sides
            u0, u1 = k / sides * u_span, (k + 1) / sides * u_span
            face = (rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k])
            faces.append(face)
            uvs.append([bark_cell_uv(cell, u0, v0), bark_cell_uv(cell, u1, v0), bark_cell_uv(cell, u1, v1), bark_cell_uv(cell, u0, v1)])
            colours.append([shade(verts[j].z) for j in face])
    # Close the end: a point for a living tip, a jagged flat break for a snag.
    last = rings[-1]
    centre = pts[-1] + frames[-1][0] * (rad[-1] * (0.4 if not branch["broken"] else 0.0))
    ci = len(verts)
    verts.append(centre)
    for k in range(sides):
        if branch["broken"]:
            v = verts[last[k]]
            verts[last[k]] = v + frames[-1][0] * rad[-1] * rng.uniform(-0.6, 0.9)
        k2 = (k + 1) % sides
        faces.append((last[k], last[k2], ci))
        uvs.append([bark_cell_uv(cell, k / sides * u_span, 0.9), bark_cell_uv(cell, (k + 1) / sides * u_span, 0.9), bark_cell_uv(cell, (k + 0.5) / sides * u_span, 1.0)])
        colours.append([shade(verts[j].z) for j in (last[k], last[k2], ci)])


def bark_mesh(spec, branches, sides_share, ring_share, min_radius, max_level, rng):
    cell, tint_hex = spec["bark"]
    tint = lin(tint_hex)
    buffers = ([], [], [], [])
    for b in branches:
        if b["level"] > max_level or (b["level"] and b["radii"][0] < min_radius):
            continue
        sides = max(3, round(b["sides"] * sides_share))
        tube(b, sides, ring_share, cell, tint, rng, buffers, flare=True)
    verts, faces, uvs, colours = buffers
    mesh = bpy.data.meshes.new("bark")
    mesh.from_pydata([tuple(v) for v in verts], [], faces)
    uv = mesh.uv_layers.new(name="UVMap")
    col = mesh.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    for poly, fuv, fcol in zip(mesh.polygons, uvs, colours):
        poly.use_smooth = True
        for li, puv, pcol in zip(poly.loop_indices, fuv, fcol):
            uv.data[li].uv = puv
            col.data[li].color = (*pcol, 1.0)
    return mesh


def collision_mesh(branches):
    """Convex trunk to the first fork above shoulder height or COLLISION_TOP, in glTF coordinates."""
    trunk = branches[0]
    forks = [b["points"][0].z for b in branches if b["level"] == 1]
    top = min([COLLISION_TOP, trunk["points"][-1].z] + [z for z in forks if z > 1.65])
    rings = []
    for p, r in zip(trunk["points"], trunk["radii"]):
        if p.z <= top:
            rings.append((p, r))
    if rings[-1][0].z < top - 0.05:
        i = len(rings) - 1
        a, b = trunk["points"][i], trunk["points"][i + 1]
        t = (top - a.z) / max(1e-6, b.z - a.z)
        rings.append((a.lerp(b, t), trunk["radii"][i] + (trunk["radii"][i + 1] - trunk["radii"][i]) * t))
    # Fit a leaning hexagonal prism to the swept trunk discs. Translate identical
    # quantized rings so the side quads remain planar after millimetre rounding.
    foot, head = rings[0][0].copy(), rings[-1][0].copy()
    foot.z = -BURY
    reach = max(r + (p.xy - foot.lerp(head, (p.z - foot.z) / (head.z - foot.z)).xy).length for p, r in rings)
    n = COLLISION_SIDES
    radius = (reach + .002) / math.cos(math.pi / n)
    offsets = [(round(math.cos(math.tau*k/n)*radius, 3), round(math.sin(math.tau*k/n)*radius, 3)) for k in range(n)]
    verts = [(round(p.x, 3)+x, round(p.y, 3)+y, p.z) for p in (foot, head) for x, y in offsets]
    tris = []
    for i in range(n):
        j = (i + 1) % n
        tris.extend([[i, j, j+n], [i, j+n, i+n]])
    for i in range(1, n-1):
        tris.extend([[0, i+1, i], [n, n+i, n+i+1]])
    return {"shape": "triangle-mesh", "convex": True, "vertices": [[round(x, 3), round(z, 3), round(-y, 3)] for x, y, z in verts], "triangles": tris}


# --------------------------------------------------------------------------------------------------------- textures


def periodic_noise(size, scale, rng):
    """Tileable smooth noise in 0..1: random phases filtered in frequency space."""
    spectrum = rng.normal(size=(size, size)) + 1j * rng.normal(size=(size, size))
    fy = numpy.fft.fftfreq(size)[:, None]
    fx = numpy.fft.fftfreq(size)[None, :]
    falloff = numpy.exp(-((fx * scale[0]) ** 2 + (fy * scale[1]) ** 2))
    field = numpy.real(numpy.fft.ifft2(spectrum * falloff))
    field -= field.min()
    return field / max(1e-6, field.max())


def furrowed_cell(path, size):
    """The source bark as a tileable greyscale cell, normalised to a mean of 0.75 so COLOR_0 sets the colour."""
    image = bpy.data.images.load(path, check_existing=False)
    if image.size[0] != image.size[1]:
        raise ValueError("bark source must be square")
    image.scale(size, size)
    px = numpy.empty(size * size * 4, dtype=numpy.float32)
    image.pixels.foreach_get(px)
    px = px.reshape(size, size, 4)
    grey = px[:, :, :3] @ numpy.array([0.2126, 0.7152, 0.0722], dtype=numpy.float32)
    grey = grey / max(1e-6, float(grey.mean()))
    bpy.data.images.remove(image)
    # Deepen the furrows a little: the source is soft for a stylised look.
    return numpy.clip(0.75 * grey ** 1.6, 0, 1)


def beech_cell(size, rng, relief=False):
    """Smooth grey beech bark: soft mottling, faint horizontal rings and a few dark eye scars. With ``relief``, also
    its height (0..1, #1023): a gentle swell with the mottling, the rings a little raised, each eye sunk inside a raised
    rim; the random draws are the same either way, so the colour is too."""
    mottle = periodic_noise(size, (40, 25), rng)
    fine = periodic_noise(size, (6, 12), rng)
    grey = 0.86 + 0.12 * (mottle - 0.5) + 0.05 * (fine - 0.5)
    y = numpy.arange(size)[:, None] / size
    grey = grey - 0.025 * (numpy.sin(y * math.tau * 9) > 0.92)
    height = 0.45 * mottle + 0.12 * fine + 0.25 * numpy.clip((numpy.sin(y * math.tau * 9) - 0.75) / 0.25, 0, 1)
    yy, xx = numpy.mgrid[0:size, 0:size] / size
    for _ in range(3):
        cx, cy = rng.uniform(0, 1, 2)
        dx = (xx - cx + 0.5) % 1 - 0.5
        dy = (yy - cy + 0.5) % 1 - 0.5
        eye = (dx / 0.05) ** 2 + (dy / 0.02) ** 2
        grey = numpy.where(eye < 1, grey * (0.55 + 0.4 * eye), grey)
        height = height - 0.6 * numpy.clip(1 - eye, 0, 1) + 0.35 * numpy.exp(-((numpy.sqrt(eye) - 1.15) / 0.22) ** 2)
    grey = numpy.clip(grey, 0, 1)
    return (grey, height) if relief else grey


def birch_cell(size, rng, relief=False):
    """White birch bark: horizontal dark lenticel dashes and a few black patches, all tiling. With ``relief``, also its
    height (0..1, #1023): papery bands across the stem, each lenticel a shallow slit and each black patch a rough,
    sunken fissure; the random draws are the same either way, so the colour is too."""
    paper = periodic_noise(size, (30, 30), rng)
    grey = 0.93 + 0.06 * (paper - 0.5)
    yy, xx = numpy.mgrid[0:size, 0:size] / size
    height = 0.3 * paper + 0.2 * (0.5 + 0.5 * numpy.sin(yy * math.tau * 23 + 2.0 * paper))
    for _ in range(70):
        cx, cy = rng.uniform(0, 1, 2)
        w, h = rng.uniform(0.015, 0.085), rng.uniform(0.002, 0.006)
        dx = (xx - cx + 0.5) % 1 - 0.5
        dy = (yy - cy + 0.5) % 1 - 0.5
        ellipse = (dx / w) ** 2 + ((dy + .011 * (paper - .5)) / h) ** 2
        mask = ellipse < 1
        grey = numpy.where(mask, 0.18 + 0.15 * rng.uniform(), grey)
        height = height - 0.35 * numpy.clip(1 - ellipse, 0, 1) ** 0.5
    for _ in range(4):
        cx, cy = rng.uniform(0, 1, 2)
        w, h = rng.uniform(0.08, 0.18), rng.uniform(0.04, 0.09)
        dx = (xx - cx + 0.5) % 1 - 0.5
        dy = (yy - cy + 0.5) % 1 - 0.5
        diamond = numpy.abs(dx / w) + numpy.abs(dy / h) + 1.4 * (paper - .5)
        mask = diamond < 1
        grey = numpy.where(mask, 0.12, grey)
        height = numpy.where(mask, height - 0.45 * numpy.clip((1 - diamond) * 4, 0, 1) * (0.6 + 0.8 * (paper - 0.5)), height)
    grey = numpy.clip(grey, 0, 1)
    return (grey, height) if relief else grey


def slope_normals(height):
    """Tangent-space normals (-1..1; x along U, y along V) of a ``height`` field in texels (rows bottom up, as Blender
    stores pixels): periodic central differences, so a tileable field gives tileable normals."""
    dx = (numpy.roll(height, -1, 1) - numpy.roll(height, 1, 1)) / 2
    dy = (numpy.roll(height, -1, 0) - numpy.roll(height, 1, 0)) / 2
    n = numpy.stack([-dx, -dy, numpy.ones_like(height)], -1)
    return (n / numpy.linalg.norm(n, axis=-1, keepdims=True)).astype(numpy.float32)


def height_normals(height, depth):
    """``slope_normals`` of a tileable ``height`` field scaled to be ``depth`` texels from its lowest to its highest."""
    return slope_normals(height * (depth / max(1e-6, float(height.max() - height.min()))))


def flat_normals(rows, cols):
    """A flat tangent-space normal map: straight out of every texel."""
    n = numpy.zeros((rows, cols, 3), dtype=numpy.float32)
    n[:, :, 2] = 1.0
    return n


def furrowed_normals(path, size, strength):
    """The source bark's own normal map at ``furrowed_cell``'s size (#1023): the catalogued Quaternius
    ``Bark_NormalTree_Normal``, baked from the sculpt its colour was, so it matches the cell texel for texel. It is in
    DirectX's convention (+Y down the image, measured against the colour's furrows), so its y turns to glTF's (+Y up);
    its slopes are scaled by ``strength``."""
    image = bpy.data.images.load(path, check_existing=False)
    image.colorspace_settings.name = "Non-Color"
    if image.size[0] != image.size[1]:
        raise ValueError("bark normal source must be square")
    image.scale(size, size)
    px = numpy.empty(size * size * 4, dtype=numpy.float32)
    image.pixels.foreach_get(px)
    bpy.data.images.remove(image)
    n = px.reshape(size, size, 4)[:, :, :3] * 2 - 1
    n[:, :, 1] *= -1
    n[:, :, :2] *= strength
    n[:, :, 2] = numpy.maximum(n[:, :, 2], 0.05)
    return (n / numpy.linalg.norm(n, axis=-1, keepdims=True)).astype(numpy.float32)


def atlas_image(name, pixels, alpha=False, data=False):
    """A packed PNG image of ``pixels`` (rows bottom up, RGBA); ``data`` marks it non-colour (a normal map)."""
    image = bpy.data.images.new(name, pixels.shape[1], pixels.shape[0], alpha=alpha)
    if data:
        image.colorspace_settings.name = "Non-Color"
    image.pixels.foreach_set(pixels.ravel())
    image.file_format = "PNG"
    image.pack()
    return image


def bark_images(name, cells, normals):
    """The bark atlas and its normal map from four cells by ``BARK_CELLS`` slot (``cells`` greyscale, ``normals``
    tangent-space), each wrapped into its gutter so mips never bleed across cells and the relief tiles as the bark
    does."""
    size = BARK_ATLAS // 2
    pixels = numpy.ones((BARK_ATLAS, BARK_ATLAS, 4), dtype=numpy.float32)
    relief = numpy.ones((BARK_ATLAS, BARK_ATLAS, 4), dtype=numpy.float32)
    for index, slot in enumerate(BARK_CELLS):
        row, col = divmod(index, 2)
        rows, cols = slice(row * size, (row + 1) * size), slice(col * size, (col + 1) * size)
        pixels[rows, cols, :3] = numpy.pad(cells[slot], BARK_GUTTER, mode="wrap")[:, :, None]
        relief[rows, cols, :3] = numpy.pad(normals[slot] * 0.5 + 0.5, [(BARK_GUTTER, BARK_GUTTER)] * 2 + [(0, 0)], mode="wrap")
    return atlas_image(name, pixels), atlas_image(f"{name}-normal", relief, data=True)


def bark_atlas(bark_path, normal_path):
    """The opaque atlas: four greyscale cells, each wrapped into its gutter so mips never bleed across cells; and its
    tangent-space normal map in the same layout (#1023)."""
    size = BARK_ATLAS // 2
    inner = size - 2 * BARK_GUTTER
    rng = numpy.random.RandomState(5680)
    furrowed = furrowed_cell(bark_path, inner)
    beech, beech_height = beech_cell(inner, rng, relief=True)
    birch, birch_height = birch_cell(inner, rng, relief=True)
    cells = {"furrowed": furrowed, "beech": beech, "birch": birch, "flat": numpy.ones((inner, inner), dtype=numpy.float32)}
    normals = {
        "furrowed": furrowed_normals(normal_path, inner, BARK_RELIEF["furrowed"]),
        "beech": height_normals(beech_height, BARK_RELIEF["beech"]),
        "birch": height_normals(birch_height, BARK_RELIEF["birch"]),
        "flat": flat_normals(inner, inner),
    }
    return bark_images("greyhaven-trees-bark", cells, normals)


def leaf_cell_uvs(name):
    row, col = divmod(LEAF_CELLS.index(name), 4)
    return [((col + du) / 4, (row + dv) / 2) for du, dv in ((0, 0), (1, 0), (1, 1), (0, 1))]


def leaf_material(image, normals=None):
    """The greyscale leaf atlas times COLOR_0; Round(alpha) exports as glTF alphaMode MASK. ``normals``: its normal
    map (``bark_material``)."""
    mat = bark_material(image, LEAF_MATERIAL, normals)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    tex = next(n for n in nodes if n.type == "TEX_IMAGE" and n.image == image)
    rnd = nodes.new("ShaderNodeMath")
    rnd.operation = "ROUND"
    links.new(tex.outputs["Alpha"], rnd.inputs[0])
    links.new(rnd.outputs[0], bsdf.inputs["Alpha"])
    bsdf.inputs["Roughness"].default_value = 0.9
    mat.use_backface_culling = False
    return mat


def bark_material(image, name=BARK_MATERIAL, normals=None):
    """The greyscale atlas ``image`` times COLOR_0; ``normals``, its tangent-space normal map (#1023), through a Normal
    Map node, which glTF exports as the material's ``normalTexture``."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    attr = nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    mul = nodes.new("ShaderNodeMix")
    mul.data_type = "RGBA"
    mul.blend_type = "MULTIPLY"
    mul.inputs[0].default_value = 1.0
    links.new(tex.outputs["Color"], mul.inputs[6])
    links.new(attr.outputs["Color"], mul.inputs[7])
    links.new(mul.outputs[2], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.92
    bsdf.inputs["Metallic"].default_value = 0.0
    if normals is not None:
        relief = nodes.new("ShaderNodeTexImage")
        relief.image = normals
        normal_map = nodes.new("ShaderNodeNormalMap")
        links.new(relief.outputs["Color"], normal_map.inputs["Color"])
        links.new(normal_map.outputs["Normal"], bsdf.inputs["Normal"])
    mat.use_backface_culling = True
    return mat


# -------------------------------------------------------------------------------------------------------------- crown


def core_mesh(centres, collection, faces, resolution):
    meta = bpy.data.metaballs.new("crown_meta")
    meta.resolution = meta.render_resolution = resolution
    meta.threshold = 0.6
    for centre, radius, _tint in centres:
        element = meta.elements.new()
        element.co = centre
        element.radius = radius * 1.25
        element.type = "ELLIPSOID"
        element.size_x = element.size_y = 1.0
        element.size_z = 0.85
    ball = bpy.data.objects.new("crown_meta", meta)
    collection.objects.link(ball)
    bpy.context.view_layer.update()
    mesh = bpy.data.meshes.new_from_object(ball.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(ball)
    bpy.data.metaballs.remove(meta)
    core = bpy.data.objects.new("crown_core", mesh)
    collection.objects.link(core)
    decimate = core.modifiers.new("decimate", "DECIMATE")
    decimate.ratio = min(1.0, faces / max(1, len(mesh.polygons)))
    decimate.use_collapse_triangulate = True
    with bpy.context.temp_override(object=core, active_object=core):
        bpy.ops.object.modifier_apply(modifier=decimate.name)
    for polygon in core.data.polygons:
        polygon.use_smooth = True
    return core


def sample_surface(core, count, rng):
    mesh = core.data
    mesh.calc_loop_triangles()
    tris, total = [], 0.0
    for tri in mesh.loop_triangles:
        total += tri.area
        tris.append((total, tri))
    out = []
    for _ in range(count):
        pick = rng.random() * total
        lo, hi = 0, len(tris) - 1
        while lo < hi:
            mid = (lo + hi) // 2
            if tris[mid][0] < pick:
                lo = mid + 1
            else:
                hi = mid
        tri = tris[lo][1]
        a, b = rng.random(), rng.random()
        if a + b > 1:
            a, b = 1 - a, 1 - b
        v = [mesh.vertices[i] for i in tri.vertices]
        point = v[0].co * (1 - a - b) + v[1].co * a + v[2].co * b
        normal = (v[0].normal * (1 - a - b) + v[1].normal * a + v[2].normal * b).normalized()
        out.append((point, normal))
    return out


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def build_crown(spec, clumps, rng, collection, material, leaf_mat):
    crown = spec["crown"]
    shade, sun = lin(crown["shade"]), lin(crown["sun"])
    resolution = max(0.08, crown["clump"] * 0.12)
    core = core_mesh(clumps, collection, crown["core"], resolution)
    zs = [v.co.z for v in core.data.vertices]
    zmin, zmax = min(zs), max(zs)
    centre = sum((c for c, _r, _t in clumps), Vector()) / len(clumps)
    samples = sample_surface(core, crown["cards"], rng)
    for v in core.data.vertices:
        v.co = v.co - v.normal * crown["inset"]
    layer = core.data.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    for loop in core.data.loops:
        t = max(0.0, min(1.0, (core.data.vertices[loop.vertex_index].co.z - zmin) / max(1e-6, zmax - zmin)))
        layer.data[loop.index].color = (*mix(tuple(c * 0.55 for c in shade), shade, 0.6 * t), 1.0)
    # The core's UVs all sit in the bark atlas's flat white cell.
    flat = bark_cell_uv("flat", 0.5, 0.5)
    uv = core.data.uv_layers.new(name="UVMap")
    for item in uv.data:
        item.uv = flat
    core.data.materials.append(material)

    verts, faces, normals, colours, uvs = [], [], [], [], []
    leaf = crown["leaf"]
    for point, normal in samples:
        size = crown["card"] * rng.uniform(0.82, 1.15)
        offset = crown["card"] * (-0.05 + 0.22 * rng.random())
        c = point + normal * offset
        jitter = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1)))
        facing = (normal + jitter * 0.55 + Vector((0, 0, 0.25))).normalized()
        tangent = facing.cross(Vector((0, 0, 1)))
        if tangent.length < 1e-3:
            tangent = Vector((1, 0, 0))
        tangent.normalize()
        bitangent = facing.cross(tangent).normalized()
        roll = rng.uniform(0, math.tau)
        u = tangent * math.cos(roll) + bitangent * math.sin(roll)
        w = facing.cross(u).normalized()
        half = size / 2
        base = len(verts)
        cell = leaf_cell_uvs(f"{leaf}-{rng.randint(1, 2)}")
        for (su, sv), cuv in zip(((-1, -1), (1, -1), (1, 1), (-1, 1)), cell):
            corner = c + u * (su * half) + w * (sv * half)
            verts.append(corner)
            radial = corner - centre
            radial.z *= 0.7
            normals.append((normal * 0.65 + radial.normalized() * 0.35).normalized())
            uvs.append(cuv)
        faces.append((base, base + 1, base + 2, base + 3))
        t = max(0.0, min(1.0, (c.z - zmin) / max(1e-6, zmax - zmin)))
        lit = max(0.0, normal.dot(KEY_LIGHT))
        up, down = max(0.0, normal.z), max(0.0, -normal.z)
        _, _, tint = min(clumps, key=lambda item: (item[0] - c).length / item[1])
        tone = 0.1 + 0.35 * t * t + 0.2 * lit + 0.22 * up - 0.35 * down + 0.6 * max(0.0, offset / crown["card"]) + 0.1 * tint
        tone = max(0.0, min(1.0, tone + rng.uniform(-0.1, 0.1)))
        hsv = Color(mix(shade, sun, tone))
        hsv.h = (hsv.h + 0.015 * tint + rng.uniform(-0.015, 0.015)) % 1.0
        hsv.v *= rng.uniform(0.9, 1.08)
        colours.append((hsv.r, hsv.g, hsv.b))
    mesh = bpy.data.meshes.new("crown_leaves")
    mesh.from_pydata([tuple(v) for v in verts], [], faces)
    uv_layer = mesh.uv_layers.new(name="UVMap")
    col = mesh.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    for poly, rgb in zip(mesh.polygons, colours):
        poly.use_smooth = True
        for li in poly.loop_indices:
            uv_layer.data[li].uv = uvs[mesh.loops[li].vertex_index]
            col.data[li].color = (*rgb, 1.0)
    mesh.normals_split_custom_set_from_vertices([tuple(n) for n in normals])
    mesh.materials.append(leaf_mat)
    leaves = bpy.data.objects.new("crown_leaves", mesh)
    collection.objects.link(leaves)
    return core, leaves


# ------------------------------------------------------------------------------------------------------ grown trees


def resample(points, step):
    """``points`` (a polyline) at ``step`` spacing, keeping its first and last point."""
    out, carry = [points[0].copy()], 0.0
    for a, b in zip(points, points[1:]):
        seg = (b - a).length
        at = step - carry
        while at <= seg + 1e-9:
            out.append(a.lerp(b, at / max(1e-9, seg)))
            at += step
        carry = seg - (at - step)
    if (out[-1] - points[-1]).length > step * 0.35:
        out.append(points[-1].copy())
    else:
        out[-1] = points[-1].copy()
    return out


def lerp_profile(profile, t):
    """The crown profile (pairs of height share and radius share) at height share ``t``."""
    for (t0, r0), (t1, r1) in zip(profile, profile[1:]):
        if t <= t1:
            f = (t - t0) / max(1e-9, t1 - t0)
            f = f * f * (3 - 2 * f)
            return r0 + (r1 - r0) * f
    return profile[-1][1]


class Envelope:
    """The species' crown envelope: a profile of revolution around the trunk top, with seeded lobes.

    ``inside`` and ``reach`` shape the attractors; ``normal`` and ``depth`` are an ellipsoid fitted to it, smooth
    everywhere, for the crown's one-volume shading.
    """

    def __init__(self, g, height, axis, rng):
        self.g, self.axis = g, Vector((axis.x, axis.y))
        self.base, self.top = g["base"] * height, g["top"] * height
        self.radius = g["radius"] * height
        self.lobes = [(rng.uniform(0.4, 1.0) * g["lobes"], rng.randint(2, 5), rng.uniform(0, math.tau), rng.uniform(-1.5, 1.5))
                      for _ in range(3)]
        widest = max(g["profile"], key=lambda item: item[1])[0]
        self.centre = Vector((axis.x, axis.y, self.base + widest * (self.top - self.base)))
        self.up = self.top - self.centre.z
        self.down = max(0.3, self.centre.z - self.base)
        self.across = self.radius * max(r for _t, r in g["profile"])

    def reach(self, z, angle):
        t = (z - self.base) / max(1e-6, self.top - self.base)
        if t < 0 or t > 1:
            return 0.0
        wave = sum(a * math.cos(k * angle + phase + bend * t * math.tau) for a, k, phase, bend in self.lobes)
        return self.radius * lerp_profile(self.g["profile"], t) * max(0.35, 1 + wave)

    def scaled(self, p):
        d = p - self.centre
        return Vector((d.x / self.across, d.y / self.across, d.z / (self.up if d.z > 0 else self.down)))

    def normal(self, p):
        s = self.scaled(p)
        n = Vector((s.x / self.across, s.y / self.across, s.z / (self.up if s.z > 0 else self.down)))
        return n.normalized() if n.length > 1e-6 else Vector((0, 0, 1))

    def depth(self, p):
        """0 at the envelope's surface (or outside), 1 at its centre."""
        return max(0.0, min(1.0, 1.0 - self.scaled(p).length))


def attractors(envelope, g, rng):
    """Seeded points in the envelope, denser towards its surface (``shell``): leaves grow where the light is."""
    out, tries = [], 0
    while len(out) < g["attractors"] and tries < g["attractors"] * 60:
        tries += 1
        t = rng.random()
        z = envelope.base + t * (envelope.top - envelope.base)
        angle = rng.uniform(0, math.tau)
        reach = envelope.reach(z, angle)
        rho = envelope.radius * (1 + 3 * g["lobes"]) * math.sqrt(rng.random())
        if reach <= 0 or rho > reach or rng.random() > (rho / reach) ** g["shell"]:
            continue
        out.append(Vector((envelope.axis.x + math.cos(angle) * rho, envelope.axis.y + math.sin(angle) * rho, z)))
    return out


def node(p, parent, direction, trunk=False):
    return {"p": p, "parent": parent, "dir": direction.normalized(), "children": [], "trunk": trunk}


def scaffold(spec, g, rng):
    """The scaffold the crown grows from: the trunk (on to the top as a leader for a leader species) and, for a
    decurrent species, the first limbs (``levels[0]``) grown ``scaffold`` of their length, as nodes ``step`` apart."""
    length, _radius, lean, bend, _sides, segs = spec["trunk"]
    angle = rng.uniform(0, math.tau)
    direction = Vector((math.cos(angle) * lean, math.sin(angle) * lean, 1))
    trunk = grow(Vector((0, 0, -BURY)), direction, length + BURY, 1.0, 1.0, segs, bend, TRUNK_UPRIGHT, rng)
    nodes = []
    for i, p in enumerate(resample(trunk["points"], g["step"])):
        nodes.append(node(p, i - 1 if i else -1, Vector((0, 0, 1)) if not i else p - nodes[-1]["p"], trunk=True))
        if i:
            nodes[i - 1]["children"].append(i)
    trunk_nodes = list(range(len(nodes)))
    if g["scaffold"] and spec["levels"]:
        lv = spec["levels"][0]
        phase = rng.uniform(0, math.tau)
        pts = [nodes[i]["p"] for i in trunk_nodes]
        for c in range(lv["count"]):
            share = lv["span"][0] + (lv["span"][1] - lv["span"][0]) * ((c + 0.5) / lv["count"] if lv["count"] > 1 else 1.0)
            share = min(1.0, max(0.0, share + rng.uniform(-0.04, 0.04)))
            at = min(len(pts) - 1, max(1, round(share * (len(pts) - 1))))
            axis = (pts[at] - pts[at - 1]).normalized()
            around = phase + c * GOLDEN_ANGLE + rng.uniform(-0.3, 0.3)
            p1 = perpendicular(axis)
            side = p1 * math.cos(around) + axis.cross(p1) * math.sin(around)
            a = math.radians(rng.uniform(*lv["angle"]))
            d = axis * math.cos(a) + side * math.sin(a)
            limb = grow(pts[at], d, length * rng.uniform(*lv["length"]) * g["scaffold"], 1.0, 1.0, lv["segs"], lv["bend"], lv["lift"], rng)
            parent = trunk_nodes[at]
            for p in resample(limb["points"], g["step"])[1:]:
                nodes.append(node(p, parent, p - nodes[parent]["p"]))
                nodes[parent]["children"].append(len(nodes) - 1)
                parent = len(nodes) - 1
    return nodes


def colonize(nodes, points, g):
    """Space colonization (Runions et al. 2007): every attractor pulls on its nearest node within ``influence``; each
    pulled node grows one ``step`` towards the mean pull, its own direction (``inertia``, the apical dominance) and the
    tropism; attractors within ``kill`` of a node are spent. Deterministic: no random draws."""
    step, influence, kill = g["step"], g["influence"], g["kill"]
    tropism = Vector((0, 0, g["tropism"]))
    alive = list(points)
    for _iteration in range(g["iterations"]):
        tree = KDTree(len(nodes))
        for index, n in enumerate(nodes):
            tree.insert(n["p"], index)
        tree.balance()
        pull, survivors = {}, []
        for a in alive:
            co, index, distance = tree.find(a)
            if distance < kill:
                continue
            survivors.append(a)
            if distance <= influence:
                pull[index] = pull.get(index, Vector()) + (a - co).normalized()
        alive = survivors
        grew = False
        for index in sorted(pull):
            n = nodes[index]
            if len(n["children"]) >= (3 if n["trunk"] else 2):
                continue
            d = pull[index].normalized() + n["dir"] * g["inertia"] + tropism
            if d.length < 1e-6:
                continue
            d.normalize()
            q = n["p"] + d * step
            if any((nodes[c]["p"] - q).length < step * 0.6 for c in n["children"]):
                continue
            nodes.append(node(q, index, d))
            n["children"].append(len(nodes) - 1)
            grew = True
        if not grew or not alive:
            break
    return nodes


def pipe_radii(nodes, spec, g):
    """Radii by the pipe model (a parent's radius^n is the sum of its children's), from ``tip`` at every shoot's end,
    tapering by ``taper`` per node; then remapped in log space so the trunk's foot has the species' radius."""
    n, tip = g["pipe"], g["tip"]
    radii = [0.0] * len(nodes)
    for i in range(len(nodes) - 1, -1, -1):
        kids = nodes[i]["children"]
        radii[i] = tip if not kids else sum(radii[c] ** n for c in kids) ** (1 / n) + g["taper"]
    foot = spec["trunk"][1]
    k = math.log(foot / tip) / math.log(max(radii[0], tip * 1.01) / tip)
    return [tip * (r / tip) ** k for r in radii]


def smooth(nodes, passes):
    """Relax the grown shoots' kinks; forks, ends and the scaffold stay put."""
    for _ in range(passes):
        moved = []
        for i, n in enumerate(nodes):
            if n["trunk"] or n["parent"] < 0 or len(n["children"]) != 1:
                continue
            moved.append((i, n["p"] * 0.5 + (nodes[n["parent"]]["p"] + nodes[n["children"][0]]["p"]) * 0.25))
        for i, p in moved:
            nodes[i]["p"] = p


def chains(nodes, radii):
    """The tree as chains of node indices, trunk first: each chain runs on through its thickest child, the others
    start chains one level deeper at the fork (whose node they share). A chain's ``limb`` is its level-1 ancestor."""
    out = [{"nodes": [], "level": 0, "limb": -1, "parent": -1}]
    i = 0
    while True:
        out[0]["nodes"].append(i)
        trunk_kids = [c for c in nodes[i]["children"] if nodes[c]["trunk"]]
        if not trunk_kids:
            break
        i = trunk_kids[0]
    stack = []
    for t in reversed(out[0]["nodes"]):
        for c in sorted((c for c in nodes[t]["children"] if not nodes[c]["trunk"]), key=lambda c: -radii[c]):
            stack.append((t, c, 1, 0))
    stack.reverse()
    while stack:
        fork, first, level, parent = stack.pop(0)
        chain = {"nodes": [fork], "level": level, "parent": parent}
        chain["limb"] = len(out) if level == 1 else out[parent]["limb"]
        out.append(chain)
        here = len(out) - 1
        i = first
        while True:
            chain["nodes"].append(i)
            kids = sorted(nodes[i]["children"], key=lambda c: (-radii[c], c))
            if not kids:
                break
            for c in kids[1:]:
                stack.append((i, c, level + 1, here))
            i = kids[0]
    return out


def node_wind(nodes, radii, tree_chains, spec, g):
    """Each node's wind weight and phase (#987's hierarchy): the trunk from 0 at the foot to ``TRUNK_WIND`` at its top;
    a branch from its fork's weight rising as it thins (by radius, in log space) to 1 at every shoot's end; one phase
    per limb, its twigs close to it."""
    weight, phase = [0.0] * len(nodes), [0.0] * len(nodes)
    trunk = tree_chains[0]["nodes"]
    top = TRUNK_WIND["leader" if spec["leader"] else "other"]
    for k, i in enumerate(trunk):
        weight[i] = top * (k / max(1, len(trunk) - 1)) ** 1.2
    span = math.log(max(radii[0], g["tip"] * 1.01) / g["tip"])
    for index, chain in enumerate(tree_chains[1:], start=1):
        if chain["level"] == 1:
            chain["phase"] = (index * 0.6180339) % 1.0
        else:
            chain["phase"] = (tree_chains[chain["parent"]]["phase"] + 0.12 * ((index * 0.381966) % 1.0)) % 1.0
        for i in chain["nodes"][1:]:
            thin = 1.0 - math.log(max(radii[i], g["tip"]) / g["tip"]) / span
            weight[i] = max(weight[nodes[i]["parent"]], min(1.0, max(0.0, thin)) ** 1.6)
            phase[i] = chain["phase"]
    for i in trunk:
        phase[i] = 0.0
    return weight, phase


def mtree_skeleton(spec, inputs):
    """Recover the pinned BasicMesher axes for the shared bark, card, wind and LOD passes."""
    g, height = spec["grow"], spec["height"]
    # Fit the branch count to the kit budget, with at least seven samples per primary limb.
    spread = max(.01, g["radius"])
    density = 7 + min(spec.get("triangleBudget", 9000) / 650, 6 / spread)
    values = {"Height": height * .78, "Radius": spec["trunk"][1], "Base": g["base"],
              "Bend": spec["trunk"][3], "Angle": sum(spec["levels"][0]["angle"]) / 2,
              "Spread": height * spread, "Density": density / height,
              "Resolution": max(24, 7 / max(.1, spread)) / height}
    mt, wood, surface = runpy.run_path(inputs["worldSources"])["mtree_wood"](inputs["mtree"], values, spec["seed"])
    blades = mtree_blades(mt)
    mtree_atlas(blades, reference_kind=g["leaf"])
    rings = numpy.asarray(wood.get_vertices()).reshape(-1, 8, 3)
    faces = numpy.asarray(wood.get_polygons()).reshape(-1, 4)
    centres = rings.mean(axis=1)
    widths = numpy.linalg.norm(rings[:, 0] - centres, axis=1)
    # Quads join consecutive sections within an axis. A new axis starts with a
    # duplicate fork ring, sometimes partway along a parent segment.
    if not numpy.all(faces[:, 1] // 8 == faces[:, 0] // 8 + 1) or not numpy.isfinite(rings).all():
        raise ValueError("unexpected MTree branch topology")
    starts = numpy.setdiff1d(numpy.arange(len(rings)), faces[:, 1] // 8)
    nodes = [{"p": Vector((0, 0, -BURY)), "parent": -1, "children": [], "trunk": True, "dir": Vector((0, 0, 1))}]
    radii = [spec["trunk"][1]]
    indices = [0] * len(rings)
    for start, stop in zip(starts, [*starts[1:], len(rings)]):
        parent = 0
        if start:
            nearest = numpy.argmin(numpy.sum((centres[:start] - centres[start]) ** 2, axis=1))
            parent = indices[nearest]
            indices[start] = parent
        for i in range(start + int(bool(start)), stop):
            point = Vector(centres[i])
            direction = point - nodes[parent]["p"]
            if direction.length < .0001:
                indices[i] = parent
                continue
            nodes[parent]["children"].append(len(nodes))
            nodes.append({"p": point, "parent": parent, "children": [], "trunk": not start, "dir": direction.normalized()})
            radii.append(max(g["tip"], float(widths[i])))
            parent = indices[i] = len(nodes) - 1
    tips = [n["p"] for n in nodes if not n["children"] and not n["trunk"]]
    if len(tips) < 3:
        raise ValueError("MTree produced no usable crown")
    return nodes, radii, CrownShape(tips), {
        "blades": blades,
        **surface,
    }


def grow_tree(spec, rng, inputs=None):
    """The grown skeleton: nodes, radii, chains, per-node wind and the crown envelope."""
    GENERATED["skeletons"] += 1
    g = spec["grow"]
    surface = None
    if inputs and "mtree" in inputs:
        nodes, radii, envelope, surface = mtree_skeleton(spec, inputs)
    else:
        nodes = scaffold(spec, g, rng)
        trunk_top = [n["p"] for n in nodes if n["trunk"]][-1]
        envelope = Envelope(g, spec["height"], trunk_top, rng)
        nodes = colonize(nodes, attractors(envelope, g, rng), g)
        smooth(nodes, 2)
        radii = pipe_radii(nodes, spec, g)
    tree_chains = chains(nodes, radii)
    weight, phase = node_wind(nodes, radii, tree_chains, spec, g)
    return {"surface": surface, "nodes": nodes, "radii": radii, "chains": tree_chains, "weight": weight, "phase": phase, "envelope": envelope}


def simplify(indices, nodes, radii, max_turn, max_length):
    """A chain's nodes with the straight runs dropped: a node stays where the chain has turned ``max_turn`` radians or
    run ``max_length`` metres since the last kept one."""
    kept = [indices[0]]
    turn, run = 0.0, 0.0
    for a, b, c in zip(indices, indices[1:], indices[2:]):
        d0 = nodes[b]["p"] - nodes[a]["p"]
        d1 = nodes[c]["p"] - nodes[b]["p"]
        turn += d0.angle(d1, 0.0)
        run += d0.length
        if turn >= max_turn or run + d1.length > max_length:
            kept.append(b)
            turn, run = 0.0, 0.0
    if indices[-1] != kept[-1]:
        kept.append(indices[-1])
    return kept


def tube_sides(radius):
    """Tube sides for a branch this thick at its base (#1020: thin ones few, their smooth normals and the bark's
    detail normals in the engine make up for the facets)."""
    for least, sides in ((0.3, 10), (0.16, 8), (0.08, 6), (0.045, 4)):
        if radius >= least:
            return sides
    return 3


def tube_branches(tree, least, sides_share, ring_share, trunk_least):
    """The chains thick enough for bark at least ``least`` metres in radius (the trunk and leader ``trunk_least``), as
    ``tube`` branches: each runs to its first node below that (so it reaches into its foliage), its points simplified
    for the level of detail."""
    nodes, radii = tree["nodes"], tree["radii"]
    out = []
    for index, chain in enumerate(tree["chains"]):
        indices = chain["nodes"]
        cut = len(indices)
        for k, i in enumerate(indices[1:], start=1):
            if radii[i] < (least if index else trunk_least):
                cut = k + 1
                break
        indices = indices[:cut]
        if len(indices) < 2 or radii[indices[1]] < least * 0.75 and index:
            continue
        base = radii[indices[1] if index else indices[0]]
        # Thin shoots keep fewer rings (#1020): their kinks matter less than their count.
        long, turn = (1.4, 0.22) if base > 0.12 else (1.8, 0.32) if base > 0.04 else (2.4, 0.45)
        indices = simplify(indices, nodes, radii, turn / ring_share, long / ring_share)
        points = [nodes[i]["p"].copy() for i in indices]
        rad = [radii[i] for i in indices]
        if index:
            # A branch starts inside its parent: its first ring takes its own radius, not the fork's.
            rad[0] = rad[1]
        out.append({"points": points, "radii": rad, "level": chain["level"], "sides": max(3, round(tube_sides(base) * sides_share)),
                    "broken": False, "weights": [tree["weight"][i] for i in indices], "phases": [tree["phase"][i] for i in indices]})
    return out


# ----------------------------------------------------------------------------------------------------- twig clusters

# Per leaf kind, the twig cluster painted in its cells: leaf length (metres) and width (share of the length), outline,
# how the leaves sit (``tip``: most bunched at each twig's end, as oak leaves are; ``rank``: alternate along it, every
# ``spacing`` leaf lengths), how far they turn from their twig (degrees), side twigs per cluster, their longest reach
# (share of the cell) and how they bend (droop < 0). A cell spans ``TWIG_CELL`` metres, so on a card that size the
# leaves have their true size; a cluster's opaque tone averages ``TWIG_TONE``. Around and between its leaves a halo of
# alpha ``TWIG_HALO`` (below the cut-out's 0.5, so it never shows up close) keeps the cluster whole in the far mips,
# where averaging would otherwise drop sparse leaves under the cut-out and the crown would dissolve.
TWIG_CELL, TWIG_TONE, TWIG_HALO = 0.7, 0.8, 0.35
OUTLINE_SIDES = 6  # a card's outline (``twig_outline``)
TWIGS = {
    "oak": {"length": 0.105, "width": 0.62, "outline": "oak", "pattern": "tip", "spacing": 0.45, "spread": (30, 75), "twigs": 10, "reach": 0.33, "droop": 0.0, "twiglets": 3},
    "beech": {"length": 0.085, "width": 0.62, "outline": "beech", "pattern": "rank", "spacing": 0.32, "spread": (45, 75), "twigs": 10, "reach": 0.44, "droop": 0.0, "twiglets": 3},
    "birch": {"length": 0.055, "width": 0.75, "outline": "birch", "pattern": "rank", "spacing": 0.3, "spread": (30, 65), "twigs": 12, "reach": 0.42, "droop": -0.9, "twiglets": 3},
    "alder": {"length": 0.085, "width": 0.88, "outline": "alder", "pattern": "rank", "spacing": 0.36, "spread": (45, 80), "twigs": 10, "reach": 0.44, "droop": 0.0, "twiglets": 3},
}


def leaf_outline(u, shape):
    """A leaf's half width at ``u`` (0 at the stalk, 1 at the tip), as a share of its widest."""
    u = numpy.clip(u, 0, 1)
    if shape == "oak":
        body = numpy.sin(math.pi * u) ** 0.7 * (0.55 + 0.45 * u)
        return body * (0.62 + 0.38 * numpy.abs(numpy.cos(u * math.pi * 4.5)))
    if shape == "birch":
        body = numpy.where(u < 0.32, (u / 0.32) ** 0.55, ((1 - u) / 0.68) ** 1.15)
        return body * (0.88 + 0.12 * numpy.sign(numpy.sin(u * 46)))
    if shape == "alder":
        return numpy.sin(math.pi * u) ** 0.45 * (0.7 + 0.3 * u) * numpy.where(u > 0.94, 0.55, 1.0)
    return numpy.sin(math.pi * u) ** 0.85 * (1.0 - 0.12 * u) * (0.96 + 0.04 * numpy.sin(u * 38))


def paint_twig(kind, n, rng, relief_rng, blade=None, *, spray=False):
    """One twig cluster in an ``n`` px cell: grey ``tone``, ``alpha`` and tangent-space ``normal`` (#1023). Rows run from
    the card's base (where its stem enters, on its shoot) to its tip; side twigs carry leaves at true size, each shaded
    by its own tilt, a fold along its midrib and its veins, with soft shadows from the leaves over it and the cluster's
    heart darker. Each leaf's normals are its own relief (``LEAF_RELIEF``), drawn where its colour is, so the upper
    leaves lie over the lower in both; the twigs are round. ``relief_rng`` draws the leaves' tilts, so ``rng``'s draws,
    and with them the colour and alpha, are what they were without relief."""
    t = TWIGS[kind]
    if blade is not None:
        # Keep the branching visible between sprays, especially at the outside of a crown.
        if spray:
            t = dict(t, twigs=8, twiglets=2, spacing=t["spacing"] * 1.52)
        else:
            t = dict(t, twigs=7, twiglets=1, spacing=t["spacing"] * 1.45)
    r = LEAF_RELIEF
    y, x = numpy.mgrid[0:n, 0:n].astype(numpy.float32) / n
    tone = numpy.zeros((n, n), dtype=numpy.float32)
    alpha = numpy.zeros((n, n), dtype=numpy.float32)
    normal = flat_normals(n, n)
    scale = t["length"] / (1.38 if spray else 1.05 if blade is not None else TWIG_CELL)

    def tangent(slope_x, slope_y):
        """Unit normals of a surface rising ``slope_x`` per unit x and ``slope_y`` per unit y (up the cell)."""
        out = numpy.stack([-slope_x, -slope_y, numpy.ones_like(slope_x)], -1)
        return out / numpy.linalg.norm(out, axis=-1, keepdims=True)

    def window(ax, ay, bx, by, pad):
        """The rows and columns around the box from (ax, ay) to (bx, by), ``pad`` wider (cell units): every mask below
        is evaluated there only, which paints the same pixels as the whole cell would, much faster."""
        rows = slice(max(0, int((min(ay, by) - pad) * n)), min(n, int((max(ay, by) + pad) * n) + 2))
        cols = slice(max(0, int((min(ax, bx) - pad) * n)), min(n, int((max(ax, bx) + pad) * n) + 2))
        return rows, cols

    def stroke(points, w0, w1, value):
        for k, (a, b) in enumerate(zip(points, points[1:])):
            ax, ay = a
            dx, dy = b[0] - ax, b[1] - ay
            rows, cols = window(ax, ay, b[0], b[1], max(w0, w1) + 2 / n)
            px, py = x[rows, cols], y[rows, cols]
            seg = max(1e-6, dx * dx + dy * dy)
            s = numpy.clip(((px - ax) * dx + (py - ay) * dy) / seg, 0, 1)
            d = numpy.hypot(px - ax - s * dx, py - ay - s * dy)
            share = (k + s) / (len(points) - 1)
            width = w0 + (w1 - w0) * share
            mask = d < width
            tone[rows, cols][mask] = value
            alpha[rows, cols][mask] = 1.0
            # Round: the normal leans out to either side of the twig's axis, as far as ``twig`` at its edges.
            across = numpy.sign(dx * (py - ay) - dy * (px - ax)) * numpy.clip(d / numpy.maximum(width, 1e-6), 0, 1)
            length = math.sqrt(seg)
            lean = r["twig"] * across
            normal[rows, cols][mask] = tangent(lean * dy / length, -lean * dx / length)[mask]

    def curve(start, angle, length, bend, segs=8):
        points, a = [start], angle
        for _ in range(segs):
            a += bend / segs
            px, py = points[-1]
            points.append((px + math.cos(a) * length / segs, py + math.sin(a) * length / segs))
        return points, a

    def leaf(at, angle, size):
        length = scale * size
        bx, by = at
        c, s = math.cos(angle), math.sin(angle)
        sx, sy = max(1, int(0.012 * n)), max(1, int(0.02 * n))
        rows, cols = window(bx, by, bx + c * length, by + s * length, 0.5 * length + (sx + sy + 2) / n)
        px, py, tone_w, alpha_w = x[rows, cols], y[rows, cols], tone[rows, cols], alpha[rows, cols]
        normal_w = normal[rows, cols]
        u = ((px - bx) * c + (py - by) * s) / length - 0.08
        v = (-(px - bx) * s + (py - by) * c) / length
        if blade is None:
            half = 0.5 * t["width"] * leaf_outline(u / 0.92, t["outline"])
            mask = (u >= 0) & (u <= 0.92) & (numpy.abs(v) < half)
        else:
            width = t["width"]
            i = numpy.clip(u / .92 * len(blade), 0, len(blade) - 1).astype(int)
            left, right = blade[i, 0] * width, blade[i, 1] * width
            half = numpy.maximum(-left, right)
            mask = (u >= 0) & (u <= .92) & (v >= left) & (v <= right)

        stalk = (u > -0.08) & (u < 0.02) & (numpy.abs(v) < 0.6 / n / length)
        # The leaf's relief (#1023) as slopes along it (``rise_u``) and across it (``rise_v``), in leaf lengths: its
        # tilt, the arch along it, the blade folded up from the midrib and cupped towards its edge, the rounded midrib,
        # and the quilting between the veins the tone draws (where u * 7 - |v| * 6 is whole).
        side = numpy.where(v >= 0, 1.0, -1.0)
        widest = 0.5 * t["width"]
        rib_width = r["ribWidth"] * widest
        veins_at = math.tau * (u * 7 - numpy.abs(v) * 6)
        quilt = r["veins"] * math.tau * numpy.sin(veins_at)
        rise_u = relief_rng.gauss(0, r["pitch"]) + r["arch"] * 2 * (0.4 - u) + 7 * quilt
        rise_v = (relief_rng.gauss(0, r["roll"])
                  + numpy.where(numpy.abs(v) < rib_width, -r["rib"] * v / rib_width,
                                side * (r["fold"] + r["cup"] * numpy.clip(numpy.abs(v) / numpy.maximum(half, 1e-3), 0, 1) ** 2))
                  - 6 * side * quilt)
        leaf_normal = tangent(rise_u * c - rise_v * s, rise_u * s + rise_v * c)
        # Shadow on whatever lies under this leaf: its own mask shifted down and right.
        shadow = numpy.zeros_like(mask)
        shadow[:-sy, sx:] = mask[sy:, :-sx]
        shadow &= (alpha_w > 0) & ~mask
        tone_w[shadow] *= 0.8
        lit = rng.uniform(0.7, 1.0)
        fold = numpy.where(v > 0, 1.0, 0.86)
        rib = numpy.where((numpy.abs(v) < 0.6 / n / length + 0.006) & (u < 0.85), 0.8, 1.0)
        veins = numpy.where(numpy.abs(numpy.sin(math.pi * (u * 7 - numpy.abs(v) * 6))) < 0.14, 0.92, 1.0)
        edge = numpy.where(half - numpy.abs(v) < 1.2 / n / length, 0.88, 1.0)
        tone_w[mask] = (lit * fold * rib * veins * edge)[mask]
        alpha_w[mask] = 1.0
        normal_w[mask] = leaf_normal[mask]
        tone_w[stalk] = 0.5
        alpha_w[stalk] = 1.0
        normal_w[stalk] = (0.0, 0.0, 1.0)

    stem, _ = curve((0.5, 0.0), math.pi / 2 + rng.uniform(-0.12, 0.12), 0.95 - scale, rng.uniform(-0.3, 0.3), 12)
    twigs = [(stem, math.atan2(stem[-1][1] - stem[-2][1], stem[-1][0] - stem[-2][0]), 0.1)]

    def branch(parent, count, first, last, reach, angles, start):
        for k in range(count):
            share = first + (last - first) * (k + rng.uniform(0.2, 0.8)) / count
            i = min(len(parent) - 2, int(share * (len(parent) - 1)))
            at = parent[i]
            along = math.atan2(parent[i + 1][1] - at[1], parent[i + 1][0] - at[0])
            side = 1 if (k + rng.random() * 0.4) % 2 >= 1 else -1
            angle = along + side * math.radians(rng.uniform(*angles))
            length = reach * (1.0 - 0.62 * share) * rng.uniform(0.85, 1.15)
            # Droop bends a twig towards the cell's base (down), whichever side it grows to.
            twig, end = curve(at, angle, length, -side * rng.uniform(0.05, 0.35) + t["droop"] * math.cos(angle), 8)
            twigs.append((twig, end, start))
            yield twig

    for twig in list(branch(stem, t["twigs"], 0.08, 0.88, t["reach"], (35, 62), 0.12)):
        list(branch(twig, t["twiglets"], 0.2, 0.9, 0.45 * sum(math.dist(a, b) for a, b in zip(twig, twig[1:])) / 0.4, (30, 55), 0.0))
    # Leaves from the base up, so the upper ones lie over the lower; the twigs go over their stalks last.
    leaf_len = scale
    for twig, end, start in twigs:
        run = sum(math.dist(a, b) for a, b in zip(twig, twig[1:]))
        gap = leaf_len * t["spacing"] * (1.6 if t["pattern"] == "tip" else 1.0)
        count = max(1, int(run * (1 - start) / gap))
        for j in range(count):
            share = start + (1 - start) * (j + rng.uniform(0.3, 0.7)) / count
            i = min(len(twig) - 2, int(share * (len(twig) - 1)))
            at = twig[i]
            along = math.atan2(twig[i + 1][1] - at[1], twig[i + 1][0] - at[0])
            side = 1 if j % 2 else -1
            leaf(at, along + side * math.radians(rng.uniform(*t["spread"])), rng.uniform(0.75, 1.1) * (1.0 - 0.15 * share))
        if t["pattern"] == "tip":
            # A whorl at the twig's end, fanned around it.
            for j in range(5):
                leaf(twig[-1], end + (j - 2) * 0.55 + rng.uniform(-0.2, 0.2), rng.uniform(0.85, 1.15))
        else:
            leaf(twig[-1], end + rng.uniform(-0.2, 0.2), 1.0)
    for twig, _end, _start in twigs[1:]:
        stroke(twig, .004 if spray else .007, .003, .42)
    stroke(stem, .008 if blade is not None else .014, .003 if blade is not None else .004, .4)
    # The cluster's heart is darker: leaves there are shaded by the ones around them.
    weight = alpha.sum()
    cx, cy = (alpha * x).sum() / weight, (alpha * y).sum() / weight
    heart = numpy.clip(numpy.hypot(x - cx, y - cy) / 0.42, 0, 1)
    tone *= 0.78 + 0.22 * heart
    opaque = alpha > 0
    tone[opaque] = numpy.clip(tone[opaque] * TWIG_TONE / float(tone[opaque].mean()), 0, 1)
    halo = alpha.copy()
    for _ in range(3):
        halo = box_blur(halo, max(1, round(0.02 * n)))
    alpha[(alpha == 0) & (halo > 0.12)] = TWIG_HALO if blade is None else .16
    return tone, alpha, normal


def box_blur(field, radius):
    """``field`` averaged over a (2 radius + 1) square, edges clamped: three passes approach a Gaussian."""
    out = field
    for axis in (0, 1):
        padded = numpy.pad(out, [(radius + 1, radius) if a == axis else (0, 0) for a in (0, 1)], mode="edge")
        total = numpy.cumsum(padded, axis=axis)
        out = (numpy.take(total, range(2 * radius + 1, total.shape[axis]), axis=axis)
               - numpy.take(total, range(0, total.shape[axis] - 2 * radius - 1), axis=axis)) / (2 * radius + 1)
    return out


CELL_PAINT = {}


def mtree_blade(mt, preset, seed, samples=128):
    """Sample the two margins of a native MTree broadleaf along the petiole-to-tip axis."""
    shape = mt.LeafShapeGenerator()
    profile = mt.get_leaf_preset(preset)
    for key in ("a", "b", "m", "n1", "n2", "n3", "aspect_ratio", "margin_type",
                "tooth_count", "tooth_depth", "tooth_sharpness"):
        setattr(shape, key, getattr(profile, key))
    shape.seed = seed
    shape.contour_resolution = 64
    shape.enable_venation = False
    mesh = shape.generate()
    x, y, _ = numpy.asarray(mesh.get_vertices()).reshape(-1, 3).T
    # The outermost edge intersections on each scanline delimit a single broad blade.
    faces = numpy.asarray(mesh.get_polygons()).reshape(-1, 4)
    a, b = faces.ravel(), numpy.roll(faces, 1, axis=1).ravel()
    t = (y.max() - y) / numpy.ptp(y)
    rows = (numpy.arange(samples)[:, None] + .5) / samples
    cross = (t[a] > rows) != (t[b] > rows)
    hit = x[a] + (x[b] - x[a]) * (rows - t[a]) / numpy.where(cross, t[b] - t[a], 1)
    margin = numpy.stack([numpy.where(cross, hit, numpy.inf).min(1), numpy.where(cross, hit, -numpy.inf).max(1)], axis=1)
    if not numpy.isfinite(margin).all() or numpy.ptp(margin) <= 0:
        raise ValueError("MTree blade has no continuous silhouette")
    return (margin - margin.mean(axis=1, keepdims=True)) / (margin[:, 1] - margin[:, 0]).max()


def mtree_blades(mt):
    """Bake the same native leaf variants into the shared twig atlas for every individual."""
    blades = {}
    for index, name in enumerate(LEAF_CELLS):
        kind = name.rsplit("-", 1)[0]
        # MTree ships oak and birch broadleaf presets. Use the serrated blade for the oval species.
        blades[name] = mtree_blade(mt, "Oak" if kind == "oak" else "Birch", 5690 + index)
    return blades


def mtree_atlas(blades, *, reference_kind=None):
    """Keep the original twig outlines for wood fitting and bake the finer sprays for display."""
    for index, name in enumerate(LEAF_CELLS):
        kind = name.rsplit("-", 1)[0]
        if reference_kind and kind != reference_kind:
            continue
        CELL_PAINT[name] = paint_twig(kind, LEAF_ATLAS[0] // 4 - 2 * LEAF_GUTTER, random.Random(5690 + index),
                                      random.Random(5790 + index), blades[name], spray=reference_kind is None)


def cell_paint(name):
    """A twig cell's painted tone, alpha and normals (``paint_twig``, seeded by the cell), painted once per run."""
    if name not in CELL_PAINT:
        index = LEAF_CELLS.index(name)
        CELL_PAINT[name] = paint_twig(name.rsplit("-", 1)[0], LEAF_ATLAS[0] // 4 - 2 * LEAF_GUTTER, random.Random(5690 + index),
                                     random.Random(5790 + index))
    return CELL_PAINT[name]


def twig_atlas():
    """The cut-out atlas: two twig-cluster cells per leaf kind (``LEAF_CELLS``' layout), greyscale for ``COLOR_0``."""
    width, height = LEAF_ATLAS
    size = width // 4
    inner = size - 2 * LEAF_GUTTER
    pixels = numpy.zeros((height, width, 4), dtype=numpy.float32)
    pixels[:, :, :3] = 0.8
    for index, name in enumerate(LEAF_CELLS):
        row, col = divmod(index, 4)
        tone, alpha, _normal = cell_paint(name)
        y, x = row * size + LEAF_GUTTER, col * size + LEAF_GUTTER
        pixels[y:y + inner, x:x + inner, :3] = numpy.where(alpha > 0, tone, 0.8)[:, :, None]
        pixels[y:y + inner, x:x + inner, 3] = alpha
    image = bpy.data.images.new("greyhaven-trees-twigs", width, height, alpha=True)
    image.pixels.foreach_set(pixels.ravel())
    image.file_format = "PNG"
    image.pack()
    return image


def twig_normals():
    """The leaf atlas's tangent-space normal map (#1023), in its layout: every leaf's relief and the round twigs
    (``paint_twig``), flat around them and in the gutters."""
    width, height = LEAF_ATLAS
    size = width // 4
    inner = size - 2 * LEAF_GUTTER
    pixels = numpy.ones((height, width, 4), dtype=numpy.float32)
    pixels[:, :, :3] = flat_normals(height, width) * 0.5 + 0.5
    for index, name in enumerate(LEAF_CELLS):
        row, col = divmod(index, 4)
        y, x = row * size + LEAF_GUTTER, col * size + LEAF_GUTTER
        pixels[y:y + inner, x:x + inner, :3] = cell_paint(name)[2] * 0.5 + 0.5
    return atlas_image("greyhaven-trees-twigs-normal", pixels, data=True)


@cache
def twig_outline(name, sides=OUTLINE_SIDES):
    """The card's outline for a twig cell (#1020): the ``sides``-gon of half-planes at even angles (the first facing
    down, at the stem) hugging every pixel the cell paints, halo included, in the cell's own 0..1 (gutter included),
    counter-clockwise from its bottom left. A card cut to it draws about a third fewer fragments than the square
    cell, and nothing it shows is lost."""
    alpha = cell_paint(name)[1]
    n = alpha.shape[0]
    ys, xs = numpy.nonzero(alpha > 0)
    pad = 1.0 / n
    points = numpy.stack([(xs + 0.5) / n, (ys + 0.5) / n], 1)
    angles = [-math.pi / 2 + k * math.tau / sides for k in range(sides)]
    normals = numpy.array([[math.cos(a), math.sin(a)] for a in angles])
    support = (points @ normals.T).max(0) + pad
    cell = LEAF_ATLAS[0] // 4
    outline = []
    for k in range(sides):
        a, b = k - 1, k  # the vertex between the previous half-plane and this one; k = 0 is the bottom left
        u, v = numpy.linalg.solve(numpy.array([normals[a], normals[b]]), numpy.array([support[a], support[b]]))
        u, v = min(1.0, max(0.0, u)), min(1.0, max(0.0, v))
        outline.append(((LEAF_GUTTER + u * n) / cell, (LEAF_GUTTER + v * n) / cell))
    return outline


def cell_uv(name, u, v):
    """A point of a twig cell (0..1 across it, gutter included) in the atlas."""
    row, col = divmod(LEAF_CELLS.index(name), 4)
    return ((col + u) / 4, (row + v) / 2)


def place_cards(spec, tree, rng, *, sprays=False):
    """Twig-cluster cards on the thin shoots (below the bark's ``tube`` radius): each starts at its shoot, runs along
    it, turned outwards from the crown and rolled a little, ``card`` metres across (larger inside the crown); the
    shoots' ends carry the most.
    A seeded low-frequency field over the crown (``clumping``, with a wavelength of ``clumpSize`` times the height)
    gathers the cards into leaf masses with open gaps between them, as a real crown's are."""
    GENERATED["cardSets"] += 1
    g, nodes, radii = spec["grow"], tree["nodes"], tree["radii"]
    waves = [(Vector((rng.gauss(0, 1), rng.gauss(0, 1), rng.gauss(0, 1))).normalized(), rng.uniform(0, math.tau)) for _ in range(6)]
    wavelength = g["clumpSize"] * spec["height"]

    def density(p):
        field = sum(math.sin(d.dot(p) * math.tau / wavelength + phase) for d, phase in waves) / math.sqrt(len(waves))
        return max(0.05, 1 + g["clumping"] * field) ** 2

    owner = {}
    for index, chain in enumerate(tree["chains"]):
        for i in chain["nodes"][1:]:
            owner[i] = index
    shoots = [i for i in range(len(nodes)) if radii[i] < g["foliage"] and nodes[i]["parent"] >= 0 and not nodes[i]["trunk"]]
    if tree.get("surface"):
        shoots.extend(i for i, n in enumerate(nodes) if n["trunk"] and not n["children"])
    weights = [(1.0 if not nodes[i]["children"] else 0.55) * density(nodes[i]["p"]) for i in shoots]
    if sprays:
        # Keep low-density shoots from losing all their leaves. The same
        # clump field still determines where the denser groups grow.
        weights = [math.sqrt(w) for w in weights]
    total = sum(weights)
    envelope = tree["envelope"]
    cards = []
    for i, w in zip(shoots, weights):
        expected = g["cards"] * w / total
        count = int(expected) + (1 if rng.random() < expected - int(expected) else 0)
        if sprays:
            cards.extend({"node": i, "cell": f"{g['leaf']}-{rng.randint(1, 2)}"} for _ in range(count))
            continue
        n = nodes[i]
        along = (n["p"] - nodes[n["parent"]]["p"]).normalized()
        for _ in range(count):
            out = envelope.normal(n["p"])
            jitter = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1))) * 0.35
            # The card lies along the crown's surface and faces out (#1020): its axis is the shoot's direction (and
            # lift) with all but ``outward`` of its part along the crown's normal taken off, so from outside, and from
            # below, a card is seen nearly face-on and shows the most foliage for what it costs to draw.
            axis = along + Vector((0, 0, g["lift"])) + jitter
            up = axis - out * axis.dot(out) * (1 - g["outward"])
            up = up.normalized() if up.length > 1e-3 else perpendicular(out)
            side = up.cross(out)
            if side.length < 1e-3:
                side = perpendicular(up)
            side.normalize()
            roll = rng.uniform(-g["roll"], g["roll"])
            face = side.cross(up)
            side = (side * math.cos(roll) + face * math.sin(roll)).normalized()
            # Larger cards towards the crown's inside (``inner``), where they are seen only through gaps (#1020).
            size = rng.uniform(*g["card"]) * (1 + g["inner"] * envelope.depth(n["p"]))
            if tree.get("surface"):
                # Small terminal sprays, larger groups inside. Avoid an oversized wall at the tips.
                size *= .71 if not n["children"] else .80
            # Along the shoot's last step, so the cards of one shoot spread out instead of stacking on its node.
            base = nodes[n["parent"]]["p"].lerp(n["p"], rng.uniform(0.35, 1.0)) - up * size * 0.06
            cell = f"{g['leaf']}-{rng.randint(1, 2)}"
            # The card is its cell's outline (``twig_outline``) on the plane of ``side`` and ``up``, its stem at ``base``.
            origin, across, along_up = base - side * size / 2, side * size, up * size
            outline = twig_outline(cell)
            cards.append({"corners": [origin + across * u + along_up * v for u, v in outline],
                          "uvs": [cell_uv(cell, u, v) for u, v in outline], "frame": (origin, across, along_up),
                          "node": i, "cluster": owner.get(i, 0), "cell": cell})
    return cards


def fit_height(spec, tree, cards):
    """Scale the grown tree about its buried foot so its top (shoots and cards) stands at the species' height."""
    factor = fit_factor(spec, tree, cards)
    apply_fit(tree, cards, factor)
    return factor


def fit_factor(spec, tree, cards):
    """The factor ``fit_height`` scales by: the species' height over the top of the shoots and ``cards``."""
    top = max([n["p"].z for n in tree["nodes"]] + [c.z for card in cards for c in card["corners"]])
    return (spec["height"] + BURY) / (top + BURY)


def apply_fit(tree, cards, factor):
    """Scale ``tree`` (if any) and ``cards`` about the buried foot by ``factor``."""
    def scale(p):
        return Vector((p.x * factor, p.y * factor, (p.z + BURY) * factor - BURY))

    for card in cards:
        card["corners"] = [scale(c) for c in card["corners"]]
    if tree is None:
        return
    if tree.get("surface"):
        points = tree["surface"]["verts"]
        points *= factor
        points[:, 2] += BURY * (factor - 1)
        # MTree starts on the ground. Keep the root ring buried even on a sloped placement.
        points[points[:, 2] < BURY * (factor - 1) + .001, 2] = -BURY
    for n in tree["nodes"]:
        n["p"] = scale(n["p"])
    tree["radii"] = [r * factor for r in tree["radii"]]
    e = tree["envelope"]
    e.centre = scale(e.centre)
    e.axis = e.centre.xy
    e.up, e.down, e.across = e.up * factor, e.down * factor, e.across * factor


# Two sides hinged along the stem. Both have an affine UV map, so rays, bake
# and export use the same surface and no vertices are duplicated at the fold.
SPRAY_FACES = ((0, 1, 2, 3), (0, 3, 4, 5))
GOLDEN_ANGLE = math.pi * (3 - math.sqrt(5))


def spread_sprays(spec, tree, cards, bark, rng):
    """Grow lateral and terminal sprays around each shoot after fitting the approved wood."""
    surface = BVHTree.FromPolygons(bark["verts"], bark["faces"])
    g = spec["grow"]
    phases = {}
    # A narrow, drooping crown needs shorter lateral growth than a broad crown.
    reach = min(1.7, max(1, .083 * spec["height"] / (sum(g["card"]) * .5)))
    if g["lift"] < 0:
        reach = min(reach, 1.32)
    gutter = LEAF_GUTTER / (LEAF_ATLAS[0] // 4)
    for card in cards:
        i = card["node"]
        node = tree["nodes"][i]
        parent = tree["nodes"][node["parent"]]["p"]
        axis = (node["p"] - parent).normalized()
        tangent = perpendicular(axis)
        phase = phases.get(i, rng.uniform(0, math.tau))
        phases[i] = phase + GOLDEN_ANGLE
        radial = tangent * math.cos(phase) + axis.cross(tangent) * math.sin(phase)
        # Alternate lateral and terminal growth. Neighbours diverge around
        # the shoot instead of lying in the tangent plane of the crown.
        angle = rng.uniform(.38, 1.65)
        direction = axis * math.cos(angle) + radial * math.sin(angle)
        direction.z += g["lift"] * (.9 if g["lift"] < 0 else .35)
        out = tree["envelope"].normal(node["p"])
        direction -= out * direction.dot(out) * (1 - g["outward"]) * .35
        direction.normalize()
        side = axis.cross(direction)
        side = side.normalized() if side.length > .001 else perpendicular(direction)
        roll = rng.uniform(-g["roll"], g["roll"])
        side = side * math.cos(roll) + direction.cross(side) * math.sin(roll)
        normal = side.cross(direction)
        if normal.dot(out) < 0:
            side, normal = -side, -normal
        fold = rng.uniform(.42, .83) * rng.choice((-1, 1))
        anchor = parent.lerp(node["p"], rng.uniform(.16, 1))
        root = surface.find_nearest(anchor)[0]
        size = rng.uniform(*g["card"]) * rng.uniform(.94, 1.32)
        size *= reach * (.94 + .18 * g["inner"] * tree["envelope"].depth(root))
        # Extend into gaps and keep the exposed ends shorter and rounder.
        outward = max(0, direction.dot(out))
        length = direction * size * (1.08 - .24 * outward)
        width = size * rng.uniform(.96, 1.18)
        right = (side * math.cos(fold) + normal * math.sin(fold)) * width
        left = (side * math.cos(fold) - normal * math.sin(fold)) * width
        # Pendant shoots hang in narrow curtains, particularly on birch.
        if g["lift"] < 0:
            horizontal = max(.72, 1 + .4 * g["lift"])
            for vector in (length, right, left):
                vector.x *= horizontal
                vector.y *= horizontal
        # Leave space for the centre stem and taper toward the top of the atlas.
        outline = ((.5, gutter), (.97, .04), (.89, .98), (.5, .98), (.11, .98), (.03, .04))
        # Shorten shoots that would grow through the crown base. Scale all
        # three axes together so the crease and UV aspect survive pruning.
        floor = min(spec["height"] * g["base"], root.z - .05 * size)
        drop = max(-((right if u > .5 else left).z * (u - .5) + length.z * (v - gutter)) for u, v in outline)
        if drop > root.z - floor:
            scale = (root.z - floor) / drop
            for vector in (length, right, left):
                vector *= scale
        card["corners"] = [root + (right if u > .5 else left) * (u - .5) + length * (v - gutter) for u, v in outline]
        card["uvs"] = [cell_uv(card["cell"], u, v) for u, v in outline]
        card["faces"] = SPRAY_FACES
        card["frames"] = [(root - across * .5 - length * gutter, across, length) for across in (right, left)]
        card["cluster"] = i


def append_spray(verts, polys, card):
    """Append each planar face of a spray and return its number of faces."""
    start = len(verts)
    verts.extend(tuple(v) for v in card["corners"])
    faces = card.get("faces", (range(len(card["corners"])),))
    polys.extend(tuple(start + i for i in face) for face in faces)
    return len(faces)


def crown_occlusion(cards, bark, rng, rays=12, reach=3.0):
    """Per card corner, the share of light reaching it from the open hemisphere around the crown's normal there:
    rays through the cards (each card lets ``CARD_LIGHT`` through, the bark none), so a corner deep in the crown or
    under others is darker. Seeded, cosine-weighted directions."""
    GENERATED["lightRays"] += rays * sum(len(card["corners"]) for card in cards)
    verts, polys, card_of = [], [], []
    for index, card in enumerate(cards):
        card_of.extend([index] * append_spray(verts, polys, card))
    solid = len(polys)
    if bark is not None:
        for poly in bark.polygons:
            base = len(verts)
            verts += [tuple(bark.vertices[v].co) for v in poly.vertices]
            polys.append(tuple(range(base, base + len(poly.vertices))))
    bvh = BVHTree.FromPolygons(verts, polys)
    directions = []
    for k in range(rays):
        # A seeded cosine-weighted hemisphere around +Z, rotated onto each normal below.
        u, v = (k + rng.random()) / rays, rng.random()
        r, a = math.sqrt(u), math.tau * v
        directions.append(Vector((r * math.cos(a), r * math.sin(a), math.sqrt(max(0.0, 1 - u)))))
    out = []
    for index, card in enumerate(cards):
        light = []
        for corner, normal in zip(card["corners"], card["normals"]):
            frame = normal.to_track_quat("Z", "Y")
            seen = 0.0
            for d in directions:
                d = frame @ d
                origin, left, through = corner + d * 0.02, reach, 1.0
                while through > 0.05:
                    hit, _n, poly, distance = bvh.ray_cast(origin, d, left)
                    if hit is None:
                        break
                    if poly < solid and card_of[poly] == index:
                        pass
                    elif poly < solid:
                        through *= CARD_LIGHT
                    else:
                        through = 0.0
                    left -= distance + 0.01
                    origin = hit + d * 0.01
                    if left <= 0:
                        break
                seen += through
            light.append(seen / len(directions))
        out.append(light)
    return out


def exposure(light):
    """A card's mean light over its corners (``crown_occlusion``'s share of open sky)."""
    return sum(light) / len(light)


def cull_hidden(cards, light, share):
    """The cards worth drawing, outermost first (#1020): the darkest ``share`` of a crown's cards, if the occlusion
    rays also find them under half lit, lie deep behind its other cards from every side, so they would only cost
    overdraw; the rest are ordered by how open they are, so a crown's outside comes first in its mesh and the depth
    test drops much of what lies behind it. Returns the kept cards and their light."""
    ranked = sorted(zip(cards, light), key=lambda item: -exposure(item[1]))
    keep = len(ranked) - int(len(ranked) * share)
    kept = ranked[:keep] + [item for item in ranked[keep:] if exposure(item[1]) >= CULL_LIGHT]
    return [card for card, _seen in kept], [seen for _card, seen in kept]


def lod1_cards(cards, light, rng):
    """``lod1``'s cards: about ``keep`` of them, the open ones more likely (a far crown is seen by its outside), each
    grown about its centre so they cover ``area`` of full detail's card area; their light, normals and colour stay."""
    mean = sum(exposure(seen) for seen in light) / max(1, len(light))
    keep, grow = GROWN_LOD1_CARDS["keep"], math.sqrt(GROWN_LOD1_CARDS["area"] / GROWN_LOD1_CARDS["keep"])
    out = []
    for card, seen in zip(cards, light):
        if rng.random() < keep * exposure(seen) / max(1e-6, mean):
            centre = sum(card["corners"], Vector()) / len(card["corners"])
            out.append(dict(card, corners=[centre + (c - centre) * grow for c in card["corners"]]))
    return out


def volume_tint(hsv, depth):
    """``hsv`` (a ``Color``) moved by where its corner lies in the crown (``depth``: 0 at the envelope's surface, 1 at its
    heart, ``CROWN_VOLUME``): warmer and lighter at the rim, cooler and darker at the core."""
    rim, core = CROWN_VOLUME["rim"], CROWN_VOLUME["core"]
    outer = max(0.0, 1.0 - depth / rim["width"]) ** 2
    inner = max(0.0, min(1.0, (depth - core["from"]) / (1.0 - core["from"])))
    hsv.h = (hsv.h + rim["hue"] * outer + core["hue"] * inner) % 1.0
    hsv.v *= (1.0 + rim["value"] * outer) * (1.0 - core["value"] * inner)
    return hsv


def shade_bark(mesh, cards, bark, rng, rays=8, reach=3.0):
    """Darken ``mesh``'s bark (its ``Col``) by its own occlusion (#1023, ``CROWN_VOLUME``'s ``bark``): from each vertex,
    seeded cosine-weighted rays into the hemisphere round its normal, through ``cards`` (each passing ``CARD_LIGHT``
    on) and ``bark`` (the full-detail tubes, which stop them) and down to the ground (z = 0), so limbs inside the crown,
    the trunk under it and its foot darken. Every level is shaded against the same full-detail crown, so they match."""
    darken_bark(mesh, bark_exposure(mesh, cards, bark, rng, rays, reach))


def darken_bark(mesh, light):
    """Darken ``mesh``'s ``Col`` by each vertex's ``light`` (``bark_exposure``'s share of open sky)."""
    col = mesh.color_attributes["Col"]
    for loop, item in zip(mesh.loops, col.data):
        dark = 1.0 - CROWN_VOLUME["bark"] * (1.0 - light[loop.vertex_index])
        r, g, b, alpha = item.color
        item.color = (r * dark, g * dark, b * dark, alpha)


def bark_exposure(mesh, cards, bark, rng, rays=8, reach=3.0):
    """Each vertex of ``mesh``: the share of its hemisphere's rays that reach the sky through ``cards`` and past
    ``bark`` (``shade_bark``)."""
    GENERATED["lightRays"] += rays * len(mesh.vertices)
    verts, polys = [], []
    for card in cards:
        append_spray(verts, polys, card)
    solid = len(polys)
    for poly in bark.polygons:
        base = len(verts)
        verts += [tuple(bark.vertices[v].co) for v in poly.vertices]
        polys.append(tuple(range(base, base + len(poly.vertices))))
    bvh = BVHTree.FromPolygons(verts, polys)
    directions = []
    for k in range(rays):
        u, v = (k + rng.random()) / rays, rng.random()
        r, a = math.sqrt(u), math.tau * v
        directions.append(Vector((r * math.cos(a), r * math.sin(a), math.sqrt(max(0.0, 1 - u)))))
    light = []
    for vertex in mesh.vertices:
        frame = vertex.normal.to_track_quat("Z", "Y")
        seen = 0.0
        for d in directions:
            d = frame @ d
            if d.z < 0 and vertex.co.z < -d.z * reach:
                continue  # it reaches the ground
            origin, left, through = vertex.co + d * 0.02, reach, 1.0
            while through > 0.05 and left > 0.0:
                hit, _n, poly, distance = bvh.ray_cast(origin, d, left)
                if hit is None:
                    break
                through = through * CARD_LIGHT if poly < solid else 0.0
                left -= distance + 0.01
                origin = hit + d * 0.01
            seen += through
        light.append(seen / len(directions))
    return light


def crown_ellipsoid(points):
    """The crown's axis-aligned ellipsoid round ``points`` (its full-detail card corners, Blender's frame): from the 2nd
    to the 98th percentile on each axis, so a stray card does not stretch it; centre and radii in glTF's frame (+Y up),
    for the descriptor (render-engine#342 reads it for runtime crown-volume shading)."""
    xyz = numpy.array([tuple(p) for p in points], dtype=numpy.float64)
    lo, hi = numpy.percentile(xyz, 2, axis=0), numpy.percentile(xyz, 98, axis=0)
    centre, radii = (lo + hi) / 2, (hi - lo) / 2
    return {"center": [round(float(centre[0]), 3), round(float(centre[2]), 3), round(float(-centre[1]), 3)],
            "radii": [round(float(radii[0]), 3), round(float(radii[2]), 3), round(float(radii[1]), 3)]}


def crown_colours(spec, tree, cards, light, rng):
    """Each corner's ``COLOR_0``: the species' shade colour where little light gets in, its sun colour where it is
    open, less deep in the crown (``CROWN_VOLUME``'s ``depth``), a little lighter towards the top of the crown, warmer at
    its rim and cooler at its heart (``volume_tint``); each twig cluster (the shoot's chain) its own tint."""
    crown = spec["grow"]
    shade, sun = lin(crown["shade"]), lin(crown["sun"])
    envelope = tree["envelope"]
    tints = {}
    for card, corner_light in zip(cards, light):
        if card["cluster"] not in tints:
            tints[card["cluster"]] = (rng.uniform(-1, 1), rng.uniform(0.84, 1.12))
        hue, value = tints[card["cluster"]]
        colours = []
        for corner, seen in zip(card["corners"], corner_light):
            depth = envelope.depth(corner)
            top = max(0.0, envelope.scaled(corner).z)
            tone = max(0.0, min(1.0, CROWN_FLOOR + CROWN_RANGE * seen * (1 - CROWN_VOLUME["depth"] * depth) + 0.1 * top))
            hsv = volume_tint(Color(mix(shade, sun, tone)), depth)
            hsv.h = (hsv.h + 0.018 * hue) % 1.0
            hsv.v *= value
            if "faces" in card:
                hsv.v *= 1.18
            colours.append((hsv.r, hsv.g, hsv.b))
        card["colours"] = colours


def sky_through(cards, bark, image, grid=48, inner=0.6):
    """The share of the crown's body the sky shows through, from the side: rays along +X and +Y through the inner
    ``inner`` of the cards' bounding box that cross at least one card, counted open when every card they cross is
    transparent there (the atlas's alpha below 0.5 at the hit) and no bark stops them."""
    width, height = image.size
    px = numpy.empty(width * height * 4, dtype=numpy.float32)
    image.pixels.foreach_get(px)
    alpha = px.reshape(height, width, 4)[:, :, 3]
    verts, polys, frames = [], [], []
    for card in cards:
        append_spray(verts, polys, card)
        for frame in card["frames"] if "frames" in card else (card["frame"],):
            frames.append((*frame, cell_uv(card["cell"], 0, 0), (0.25, 0.5)))
    solid = len(polys)
    for poly in bark.polygons:
        base = len(verts)
        verts += [tuple(bark.vertices[v].co) for v in poly.vertices]
        polys.append(tuple(range(base, base + len(poly.vertices))))
    bvh = BVHTree.FromPolygons(verts, polys)
    corners = [c for card in cards for c in card["corners"]]
    lo = Vector([min(c[k] for c in corners) for k in range(3)])
    hi = Vector([max(c[k] for c in corners) for k in range(3)])
    crossed = opened = 0
    for axis, across in ((0, 1), (1, 0)):
        for i in range(grid):
            for j in range(grid):
                a = lo[across] + (hi[across] - lo[across]) * (0.5 + inner * ((i + 0.5) / grid - 0.5))
                z = lo.z + (hi.z - lo.z) * (0.5 + inner * ((j + 0.5) / grid - 0.5))
                origin = Vector((0, 0, z))
                origin[axis], origin[across] = lo[axis] - 1.0, a
                direction = Vector((0, 0, 0))
                direction[axis] = 1.0
                left, hits, blocked = hi[axis] - lo[axis] + 2.0, 0, False
                while not blocked:
                    hit, _n, poly, distance = bvh.ray_cast(origin, direction, left)
                    if hit is None:
                        break
                    if poly >= solid:
                        blocked = True
                        break
                    hits += 1
                    c0, e1, e2, uv0, size = frames[poly]
                    d = hit - c0
                    g11, g12, g22 = e1.dot(e1), e1.dot(e2), e2.dot(e2)
                    det = max(1e-9, g11 * g22 - g12 * g12)
                    s = (d.dot(e1) * g22 - d.dot(e2) * g12) / det
                    t = (d.dot(e2) * g11 - d.dot(e1) * g12) / det
                    x = min(width - 1, max(0, int((uv0[0] + s * size[0]) * width)))
                    y = min(height - 1, max(0, int((uv0[1] + t * size[1]) * height)))
                    blocked = alpha[y, x] >= 0.5
                    left -= distance + 1e-3
                    origin = hit + direction * 1e-3
                if hits:
                    crossed += 1
                    opened += not blocked
    return round(opened / max(1, crossed), 3)


def card_normals(tree, cards):
    """Each corner's normal: mostly the crown envelope's there, so the crown shades as one volume, bent a little
    towards its own twig cluster's outside (``CLUMP_NORMAL``)."""
    centres = {}
    for card in cards:
        total, count = centres.get(card["cluster"], (Vector(), 0))
        centres[card["cluster"]] = (total + sum(card["corners"], Vector()) / len(card["corners"]), count + 1)
    centres = {k: total / count for k, (total, count) in centres.items()}
    envelope = tree["envelope"]
    for card in cards:
        centre = centres[card["cluster"]]
        card["normals"] = []
        for corner in card["corners"]:
            clump = corner - centre
            clump = clump.normalized() if clump.length > 1e-4 else envelope.normal(corner)
            card["normals"].append((envelope.normal(corner) * (1 - CLUMP_NORMAL) + clump * CLUMP_NORMAL).normalized())


def card_mesh(cards, leaf_mat):
    verts, faces, normals, colours, uvs = [], [], [], [], []
    for card in cards:
        append_spray(verts, faces, card)
        normals += [tuple(n) for n in card["normals"]]
        colours += card["colours"]
        uvs += card["uvs"]
    mesh = bpy.data.meshes.new("crown_leaves")
    mesh.from_pydata(verts, [], faces)
    uv_layer = mesh.uv_layers.new(name="UVMap")
    col = mesh.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    for poly in mesh.polygons:
        poly.use_smooth = True
        for li in poly.loop_indices:
            v = mesh.loops[li].vertex_index
            uv_layer.data[li].uv = uvs[v]
            col.data[li].color = (*colours[v], 1.0)
    mesh.normals_split_custom_set_from_vertices(normals)
    mesh.materials.append(leaf_mat)
    return mesh


def tube_mesh(spec, branches, rng, envelope=None):
    """Bark tubes for ``branches`` (``tube``'s, as for the snag), darker inside the crown; branches thinner than a
    species' ``twigBark`` radius take its cell and tint (a birch's twigs are dark, not white)."""
    return bark_from_data(tube_data(spec, branches, rng, envelope))


def tube_data(spec, branches, rng, envelope=None):
    """``tube_mesh``'s bark as plain data: vertices, faces, and per face corner its UV and colour (darker inside the
    crown's ``envelope``), so a component build (#139) stores it and assembles it without growing it again."""
    GENERATED["barkMeshes"] += 1
    cell, tint_hex = spec["bark"]
    twig_cell, twig_hex, thinner = spec.get("twigBark", (cell, tint_hex, 0.0))
    buffers = ([], [], [], [])
    for b in branches:
        thin = b["level"] and b["radii"][0] < thinner
        tube(b, b["sides"], 1.0, twig_cell if thin else cell, lin(twig_hex if thin else tint_hex), rng, buffers, flare=True)
    verts, faces, uvs, colours = buffers
    if envelope is not None:
        colours = [[tuple(c * (1.0 - BARK_SHADE * envelope.depth(Vector(verts[v]))) for c in pcol) for v, pcol in zip(face, fcol)]
                   for face, fcol in zip(faces, colours)]
    return {"verts": [tuple(v) for v in verts], "faces": [tuple(face) for face in faces], "uvs": uvs, "colours": colours}


def bark_from_data(data, name="bark"):
    """A bark mesh from ``tube_data``'s data (or a component build's stored bark)."""
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(data["verts"], [], data["faces"])
    uv = mesh.uv_layers.new(name="UVMap")
    col = mesh.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    for poly, fuv, fcol in zip(mesh.polygons, data["uvs"], data["colours"]):
        poly.use_smooth = True
        for li, puv, pcol in zip(poly.loop_indices, fuv, fcol):
            uv.data[li].uv = puv
            col.data[li].color = (*pcol, 1.0)
    return mesh


def write_card_wind(obj, field, cards=None):
    """``_WIND`` per card: every corner of a card takes the weight and phase of the shoot nearest the card's base edge
    (raised to ``LEAF_WIND``) and flutter 1, so a card moves as one."""
    tree, points = field
    mesh = obj.data
    values = [0.0] * (4 * len(mesh.vertices))
    start = 0
    for card in (cards if cards is not None else mesh.polygons):
        if cards is None:
            indices = card.vertices
            anchor = (mesh.vertices[indices[0]].co + mesh.vertices[indices[1]].co) / 2
        else:
            indices = range(start, start + len(card["corners"]))
            start = indices.stop
            anchor = card["corners"][0]
        _co, index, _d = tree.find(obj.matrix_world @ anchor)
        _p, weight, phase = points[index]
        for v in indices:
            values[4 * v:4 * v + 4] = (LEAF_WIND + (1.0 - LEAF_WIND) * weight, 1.0, phase, 0.0)
    attribute = mesh.attributes.new("_WIND", "QUATERNION", "POINT")
    attribute.data.foreach_set("value", values)


def lod2_core(spec, tree, cards, collection, material, clumps=None):
    """The opaque core ``nature_lod.py``'s hull grows from (``lod2`` only): a metaball union of the twig clusters (or
    the given ``clumps``), coloured with the species' shade, which shows between the cards."""
    if clumps is None:
        clusters = {}
        for card in cards:
            clusters.setdefault(card["cluster"], []).append(sum(card["corners"], Vector()) / len(card["corners"]))
        clumps = []
        for centres in clusters.values():
            mid = sum(centres, Vector()) / len(centres)
            spread = max([(c - mid).length for c in centres] + [0.0])
            clumps.append((mid, max(spec["grow"]["card"][1], spread * 0.8), 0.0))
        clumps.sort(key=lambda item: (-item[1], round(item[0].x, 3), round(item[0].y, 3), round(item[0].z, 3)))
        # Many MTree twigs have identical radii. Taking the first N would cut
        # along X. Sample farthest first so every lobe contributes to the hull.
        if len(clumps) > LOD2_CLUMPS:
            xyz = numpy.array([tuple(c) for c, _, _ in clumps])
            distance = numpy.full(len(xyz), numpy.inf)
            chosen = []
            index = 0
            for _ in range(LOD2_CLUMPS):
                chosen.append(clumps[index])
                distance = numpy.minimum(distance, numpy.sum((xyz - xyz[index]) ** 2, axis=1))
                index = int(numpy.argmax(distance))
            clumps = chosen
    clumps = clumps[:LOD2_CLUMPS]
    resolution = max(0.08, max(r for _c, r, _t in clumps) * 0.12)
    core = core_mesh(clumps, collection, LOD2_CORE, resolution)
    shade = lin(spec["grow"]["shade"])
    layer = core.data.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    for loop in core.data.loops:
        layer.data[loop.index].color = (*shade, 1.0)
    uv = core.data.uv_layers.new(name="UVMap")
    flat = bark_cell_uv("flat", 0.5, 0.5)
    for item in uv.data:
        item.uv = flat
    core.data.materials.append(material)
    return core


def build_grown(piece, spec, lod_level, collection, inputs, individual):
    """A grown tree (#1015): skeleton, bark tubes and twig cards at one level of detail; the component steps (#139) in
    one process, every seed group at the individual's seed."""
    seeds = {group: spec["seed"] for group in SEED_GROUPS}
    tree, factor = grow_structure(spec, seeds, inputs)
    if tree.get("surface"):
        mtree_atlas(tree["surface"]["blades"])
    scaled = fitted(tree, factor)
    observations = grown_observations(piece, individual, lod_level, spec, tree)
    barks = {level: grown_bark(spec, scaled, level, seeds) for level in sorted({0, lod_level})}
    cards, light, bark_light = grow_foliage(spec, tree, scaled, factor, seeds, barks, [lod_level])
    if lod_level == 1 and scaled.get("surface"):
        # Decimation can stop early at connected forks. Preserve the half-cost
        # handover by fitting the folded (four triangle) sprays to what remains.
        full, _ = cull_hidden(cards, light, spec["grow"]["cull"])
        wood = [sum(len(face) - 2 for face in barks[i]["faces"]) for i in (0, 1)]
        barks[1]["sprayLimit"] = max(1, ((wood[0] + 4 * len(full)) // 2 - wood[1]) // 4)
    return assemble_grown(piece, spec, scaled, lod_level, barks[lod_level], cards, light, bark_light[lod_level], seeds,
                          collection, inputs, observations)


def seeded(seeds, stream):
    """The random stream ``stream`` (``SEED_STREAMS``): its seed group's seed plus its fixed offset."""
    group, offset = SEED_STREAMS[stream]
    return random.Random(seeds[group] + offset)


def grown_observations(piece, individual, level, spec, tree):
    return {"recipe": RECIPE, "piece": piece, "individual": individual, "level": level, "seed": spec["seed"],
            "height": round(spec["height"], 3), "nodes": len(tree["nodes"]), "branches": len(tree["chains"])}


def grow_structure(spec, seeds, inputs=None):
    """The primary structure (#139): the grown skeleton, unscaled, and the factor that fits it to the species' height.
    The factor is taken with the piece's own crown (its cards from the individual's seed), whatever the foliage
    group's seed or edits, so a foliage edit leaves the trunk and branches where they stand (its crown's top may then
    end a little above or below the species' height). ``spec`` is the piece's, without foliage edits."""
    tree = grow_tree(spec, seeded(seeds, "skeleton"), inputs)
    reference = place_cards(spec, tree, random.Random(spec["seed"] + SEED_STREAMS["cards"][1]))
    return tree, fit_factor(spec, tree, reference)


def fitted(tree, factor):
    """A copy of the unscaled ``tree`` fitted to its height with ``factor`` (``apply_fit``)."""
    scaled = deepcopy(tree)
    apply_fit(scaled, [], factor)
    return scaled


def root_flare(angle, height, radius, count, phase):
    """Continuous buttresses, sampled in metres so different LOD rings follow the same ridges."""
    t = min(1.0, max(0.0, 1 - height / (1.65 * radius)))
    a = angle + phase + 0.13 * math.sin(3 * angle + phase) + 0.12 * t
    ridge = (0.5 + 0.5 * math.cos(count * a)) ** 2
    strength = 0.58 + 0.18 * math.sin(2 * angle - phase)
    return 1 + t ** 2 * (0.14 + strength * ridge)


def flare_mtree_base(verts, faces, charts, colours, cell, seed, level, budget):
    """Extend the open MTree boundary down into soil, sharing its indices and UV seam."""
    foot = {i: p for i, p in enumerate(verts) if abs(p[2] + BURY) < .0001}
    edges = [(i, j, uv[k][0], uv[(k + 1) % len(face)][0])
             for face, uv in zip(faces, charts) for k, i in enumerate(face)
             if i in foot and (j := face[(k + 1) % len(face)]) in foot]
    if len(edges) != len(foot) or len(foot) < 3:
        raise ValueError("MTree needs one open stem boundary")
    radius = sum(math.hypot(x, y) for x, y, _ in foot.values()) / len(foot)
    shoulder = min(.09, radius * .55, min(z for i, (_, _, z) in enumerate(verts) if i not in foot) * .5)
    previous = None
    heights = [shoulder, -BURY] if level else [shoulder, 0, -BURY]
    if budget >= 2000:
        heights.insert(1, shoulder * .45)
    for z in heights:
        ring = {}
        for i, (x, y, _) in foot.items():
            scale = root_flare(math.atan2(y, x), z, radius, 4, seed % 31)
            point = (x * scale, y * scale, z)
            if previous is None:
                verts[i] = point
                ring[i] = i
            else:
                ring[i] = len(verts)
                verts.append(point)
                colours.append(tuple(c * (.68 + .32 * max(0, z / shoulder)) for c in colours[i]))
        v = bark_cell_uv(cell, 0, .34 * (z + BURY) / (shoulder + BURY))[1]
        if previous is not None:
            for i, j, u, w in edges:
                faces.append((previous[j], previous[i], ring[i], ring[j]))
                charts.append([(w, last_v), (u, last_v), (u, v), (w, v)])
        previous, last_v = ring, v


def manifold_bark(spec, tree, level):
    """Collapse MTree's shared fork topology as a whole, keeping its longitudinal UV charts."""
    GENERATED["barkMeshes"] += 1
    surface = tree["surface"]
    mesh = bpy.data.meshes.new("MTree forks")
    mesh.from_pydata(surface["verts"].tolist(), [], surface["faces"].tolist())
    mesh.uv_layers.new(name="UVMap").data.foreach_set("uv", surface["uv"].astype(numpy.float32).ravel())
    obj = bpy.data.objects.new("MTree wood", mesh)
    bpy.context.scene.collection.objects.link(obj)
    try:
        # Reserve four triangles per twig card. LOD1 retains under half the cards.
        cards = spec["grow"]["cards"]
        budget = spec.get("triangleBudget", 8 * cards)
        target = max(120, int(.82 * (budget - 4.05 * cards)))
        if level:
            target = int(target * .36)
        collapse = obj.modifiers.new("Reduce joined branches", "DECIMATE")
        # A low error on a straight stem can otherwise collapse it to a triangle.
        trunk = obj.vertex_groups.new(name="Stem")
        trunk.add([v.index for v in mesh.vertices if v.co.z < (.45 if budget >= 2000 else 0)], 1, "REPLACE")
        collapse.vertex_group = trunk.name
        collapse.invert_vertex_group = True
        collapse.vertex_group_factor = 1000
        collapse.ratio = min(1, target / (2 * len(mesh.polygons)))
        collapse.use_collapse_triangulate = True
        reduced = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    finally:
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(mesh)
    try:
        verts = [tuple(v.co) for v in reduced.vertices]
        faces = [tuple(p.vertices) for p in reduced.polygons]
        cell, tint = spec["bark"]
        base = lin(tint)
        colours = [tuple(c * (1 - BARK_SHADE * tree["envelope"].depth(v.co)) for c in base) for v in reduced.vertices]
        # Mirror repeat inside a single atlas cell. The same corner always gets
        # the same UV, so adjacent triangles can still share exported vertices.
        uv = reduced.uv_layers.active.data
        def bark_uv(index):
            u, v = uv[index].uv
            if cell == "birch":
                # Keep lenticels horizontal across decimated stem triangles.
                z = verts[reduced.loops[index].vertex_index][2]
                blend = min(1, max(0, z - 2))
                v = (1 - blend) * min(.66, max(0, z - .09) * .38) + blend * v
            else:
                v *= .45
            return bark_cell_uv(cell, 1 - abs(u % 2 - 1), 1 - abs((v + .34) % 2 - 1))

        charts = [[bark_uv(i) for i in poly.loop_indices] for poly in reduced.polygons]
        flare_mtree_base(verts, faces, charts, colours, cell, spec["seed"], level, budget)
        return {"verts": verts, "faces": faces, "uvs": charts, "colours": [[colours[i] for i in face] for face in faces]}
    finally:
        bpy.data.meshes.remove(reduced)


def grown_bark(spec, scaled, level, seeds):
    """One level's bark (#139's secondary geometry): its tubes as ``tube_data`` (the species' tint, darker at the foot
    and inside the crown's envelope), the points of the wind's field along its branches and, at full detail, the
    trunk's collision tube; plain data, so a component build stores it."""
    g, p = spec["grow"], spec["lods"][level]
    branches = tube_branches(scaled, p["tube"] or g["tube"], p["sides"], p["rings"], p["trunk"] or g["tube"])
    if level == 2:
        branches = [b for b in branches if b["level"] <= p["maxLevel"]]
    if scaled.get("surface") and level < 2:
        bark = manifold_bark(spec, scaled, level)
    else:
        bark = tube_data(spec, branches, seeded(seeds, "bark"), scaled["envelope"])
    bark["wind"] = [(tuple(point), weight, phase) for point, weight, phase in wind_field(branches)[1]]
    bark["branches"] = [{"level": b["level"], "sides": b["sides"], "rings": len(b["points"])} for b in branches]
    if level == 0:
        bark["collisionMesh"] = collision_mesh(branches)
    return bark


def grow_foliage(spec, tree, scaled, factor, seeds, barks, shade_levels):
    """The crown (#139's decorative placement and its light): twig cards placed on the unscaled skeleton from the
    foliage group's seed and fitted with the structure's factor, their normals, each corner's light through the crown
    and the full-detail bark (``barks[0]``), and per level in ``shade_levels`` the light the crown lets onto its bark."""
    cards = place_cards(spec, tree, seeded(seeds, "cards"), sprays=bool(scaled.get("surface")))
    if scaled.get("surface"):
        spread_sprays(spec, scaled, cards, barks[0], seeded(seeds, "cards"))
    else:
        apply_fit(None, cards, factor)
    card_normals(scaled, cards)
    meshes = {level: bark_from_data(barks[level], "occluder") for level in sorted({0, *shade_levels})}
    light = crown_occlusion(cards, meshes[0], seeded(seeds, "occlusion"))
    bark_light = {level: bark_exposure(meshes[level], cards, meshes[0], seeded(seeds, "barkShade")) for level in shade_levels}
    for mesh in meshes.values():
        bpy.data.meshes.remove(mesh)
    return cards, light, bark_light


def stored_field(points):
    """``wind_field``'s lookup from its points as ``grown_bark`` stores them."""
    tree = KDTree(len(points))
    field = []
    for index, (p, weight, phase) in enumerate(points):
        tree.insert(p, index)
        field.append((Vector(p), weight, phase))
    tree.balance()
    return tree, field


def smooth_bark_folds(mesh):
    """Keep averaged corner normals unless the face would shade from inside.

    A decimated fork can connect several narrow branches at a single vertex.
    Split only the affected loops, without touching shared positions or UVs.
    Keep the original smooth normals even across newly split fans.
    """
    normals = [tuple(c.vector) for c in mesh.corner_normals]
    corners = mesh.corner_normals
    for face in mesh.polygons:
        if sum(face.normal.dot(corners[i].vector) for i in face.loop_indices) < .01:
            for i in face.loop_indices:
                if face.normal.dot(corners[i].vector) < 0:
                    normals[i] = tuple(face.normal)
    mesh.normals_split_custom_set(normals)


def assemble_grown(piece, spec, scaled, lod_level, bark_data, cards, light, bark_light, seeds, collection, inputs, observations):
    """One level of a grown tree from its parts (#139): the bark from its data, darkened by the crown's light on it, and
    the cards coloured with the palette, culled, thinned for ``lod1`` or swapped for ``lod2``'s hull, with the wind's
    hierarchy. Nothing here grows a skeleton or a tube, places a card or casts a light ray (``GENERATED``)."""
    g = spec["grow"]
    bark_image, bark_normals = bark_atlas(inputs["bark"], inputs["barkNormal"])
    bark_mat = bark_material(bark_image, normals=bark_normals)
    bark = bark_from_data(bark_data)
    if scaled.get("surface") is not None and lod_level < 2:
        smooth_bark_folds(bark)
    bark.materials.append(bark_mat)
    bark_obj = bpy.data.objects.new(piece, bark)
    collection.objects.link(bark_obj)
    objects = [bark_obj]
    darken_bark(bark, bark_light)
    crown_colours(spec, scaled, cards, light, seeded(seeds, "tints"))
    observations["cardsGrown"] = len(cards)
    cards, light = cull_hidden(cards, light, g["cull"])
    if lod_level == 0:
        observations["crown"] = crown_ellipsoid([corner for card in cards for corner in card["corners"]])
    if lod_level == 1:
        cards = lod1_cards(cards, light, seeded(seeds, "lod1"))[:bark_data.get("sprayLimit")]
    atlas = twig_atlas()
    leaf_mat = leaf_material(atlas, twig_normals())
    leaves = bpy.data.objects.new("crown_leaves", card_mesh(cards, leaf_mat))
    collection.objects.link(leaves)
    observations["cards"] = len(cards)
    if lod_level == 0:
        observations["skyThrough"] = sky_through(cards, bark, atlas)
    lod = runpy.run_path(inputs["lod"])
    if lod_level < 2:
        objects.append(leaves)
    else:
        core = lod2_core(spec, scaled, cards, collection, bark_mat)
        cards_read = lod["read_cards"](leaves)
        grey = lod["card_grey"](leaves)
        hull = dict(LOD2["hull"], hullTriangles=g.get("hull", LOD2["hull"]["hullTriangles"]))
        shell = lod["inflated_core"](cards_read, core, hull, collection)
        lod["colour_hull"](shell, cards_read, core, hull, grey)
        observations["hullTriangles"] = triangles(shell)
        lod["drop_hidden"](bark_obj, shell)
        for gone in (leaves, core):
            bpy.data.objects.remove(gone)
        objects.append(shell)
    observations["barkTriangles"] = triangles(bark_obj)
    # The wind's hierarchy (#987) from the grown skeleton: bark from its own tubes, cards per card from their shoots,
    # the hull from every node.
    shoots = [{"points": [n["p"] for n in scaled["nodes"]], "weights": scaled["weight"], "phases": scaled["phase"]}]
    write_wind(bark_obj, stored_field(bark_data["wind"]), "bark")
    for obj in objects[1:]:
        if obj.name.startswith("crown_leaves"):
            write_card_wind(obj, wind_field(shoots), cards if scaled.get("surface") else None)
        else:
            write_wind(obj, wind_field(shoots), "crown")
    if lod_level == 0:
        observations["collisionMesh"] = bark_data["collisionMesh"]
    return objects, observations


# --------------------------------------------------------------------------------------------- components (#139)


def component_spec(arguments, species):
    """The piece's spec for one individual, with the component's edits (``set``) over the piece's values."""
    if species["form"] != "grown":
        raise ValueError(f"greyhaven tree components: {arguments['piece']} is a {species['form']} piece; only grown crowns build as components")
    spec, variation, seed_step = tree_spec(species, arguments["set"])
    return individual_spec(spec, arguments["individual"], variation, seed_step)


def check_edits(data, component, arguments):
    """A stored component grown with edits this component does not have, or has otherwise, belongs to another build."""
    differ = sorted(key for key, value in data["set"].items() if key not in arguments["set"] or arguments["set"][key] != value)
    if differ:
        raise ValueError(f"greyhaven tree components: the {component} input was grown with other edits ({', '.join(differ)})")


def component_seeds(arguments, spec):
    """The request's seed groups, a null one at the individual's own seed."""
    return {group: spec["seed"] if seed is None else seed for group, seed in arguments["seeds"].items()}


def write_component(path, data):
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(json.dumps(data, sort_keys=True, separators=(",", ":"), allow_nan=False))
        handle.write("\n")


def read_component(path, component, arguments):
    """A stored component of this piece and individual, or an error: a component build never mixes trees."""
    with open(path, encoding="utf-8") as handle:
        data = json.load(handle)
    if data.get("schema") != COMPONENT_SCHEMAS[component]:
        raise ValueError(f"greyhaven tree components: the {component} input is not a {COMPONENT_SCHEMAS[component]} component")
    if (data.get("piece"), data.get("individual")) != (arguments["piece"], arguments["individual"]):
        raise ValueError(f"greyhaven tree components: the {component} input belongs to {data.get('piece')} {data.get('individual')}, "
                         f"not {arguments['piece']} {arguments['individual']}")
    check_edits(data, component, arguments)
    return data


def structure_data(arguments, seeds, tree, factor):
    e = tree["envelope"]
    return {"schema": COMPONENT_SCHEMAS["structure"], "recipe": RECIPE, "piece": arguments["piece"], "individual": arguments["individual"],
            "seeds": seeds, "set": arguments["set"], "factor": factor,
            "nodes": [{"p": list(n["p"]), "parent": n["parent"], "children": n["children"], "trunk": n["trunk"]} for n in tree["nodes"]],
            "radii": tree["radii"], "chains": tree["chains"], "weight": tree["weight"], "phase": tree["phase"],
            "envelope": {"axis": list(e.axis), "base": e.base, "top": e.top, "radius": e.radius, "lobes": e.lobes,
                         "centre": list(e.centre), "up": e.up, "down": e.down, "across": e.across}}


def load_structure(path, spec, arguments):
    """The stored structure: its record and the unscaled tree, as ``grow_structure`` grew it."""
    data = read_component(path, "structure", arguments)
    nodes = [{"p": Vector(n["p"]), "parent": n["parent"], "children": list(n["children"]), "trunk": n["trunk"]} for n in data["nodes"]]
    stored = data["envelope"]
    envelope = Envelope.__new__(Envelope)
    envelope.g = spec["grow"]
    envelope.axis, envelope.centre = Vector(stored["axis"]), Vector(stored["centre"])
    envelope.base, envelope.top, envelope.radius = stored["base"], stored["top"], stored["radius"]
    envelope.lobes = [tuple(lobe) for lobe in stored["lobes"]]
    envelope.up, envelope.down, envelope.across = stored["up"], stored["down"], stored["across"]
    tree = {"nodes": nodes, "radii": data["radii"], "chains": data["chains"], "weight": data["weight"], "phase": data["phase"],
            "envelope": envelope}
    return data, tree


def foliage_data(arguments, seeds, cards, light, bark_light, top):
    return {"schema": COMPONENT_SCHEMAS["foliage"], "recipe": RECIPE, "piece": arguments["piece"], "individual": arguments["individual"],
            "seeds": seeds, "set": arguments["set"], "top": top,
            "cards": [{"corners": [list(c) for c in card["corners"]], "uvs": [list(uv) for uv in card["uvs"]],
                       "normals": [list(n) for n in card["normals"]], "frame": [list(v) for v in card["frame"]],
                       "node": card["node"], "cluster": card["cluster"], "cell": card["cell"]} for card in cards],
            "light": light, "barkLight": {str(level): values for level, values in bark_light.items()}}


def load_cards(data):
    cards = [{"corners": [Vector(c) for c in card["corners"]], "uvs": [tuple(uv) for uv in card["uvs"]],
              "normals": [Vector(n) for n in card["normals"]], "frame": tuple(Vector(v) for v in card["frame"]),
              "node": card["node"], "cluster": card["cluster"], "cell": card["cell"]} for card in data["cards"]]
    return cards, data["light"]


def generate_component(output_path, arguments, inputs, species):
    """Schema 2's structure, bark and foliage components (#139): each a JSON file the next ones and the assembly read."""
    component = arguments["component"]
    spec = component_spec(arguments, species)
    observations = {"recipe": RECIPE, "component": component, "piece": arguments["piece"], "individual": arguments["individual"]}
    if component == "structure":
        seeds = component_seeds(arguments, spec)
        tree, factor = grow_structure(spec, seeds)
        data = structure_data(arguments, seeds, tree, factor)
        observations.update(seeds=seeds, nodes=len(tree["nodes"]), branches=len(tree["chains"]), factor=round(factor, 6))
    else:
        structure, tree = load_structure(inputs["structure"], spec, arguments)
        scaled = fitted(tree, structure["factor"])
        if component == "bark":
            data = dict(grown_bark(spec, scaled, arguments["level"], structure["seeds"]), schema=COMPONENT_SCHEMAS["bark"],
                        recipe=RECIPE, piece=arguments["piece"], individual=arguments["individual"], level=arguments["level"],
                        set=arguments["set"])
            observations.update(level=arguments["level"], vertices=len(data["verts"]), faces=len(data["faces"]), tubes=len(data["branches"]))
        else:
            barks = {}
            for level in (0, 1, 2):
                barks[level] = read_component(inputs[f"bark{level}"], "bark", arguments)
                if barks[level]["level"] != level:
                    raise ValueError(f"greyhaven tree components: input bark{level} is level {barks[level]['level']}'s bark")
            seeds = component_seeds(arguments, spec)
            cards, light, bark_light = grow_foliage(spec, tree, scaled, structure["factor"], seeds, barks, [0, 1, 2])
            top = max([n["p"].z for n in scaled["nodes"]] + [c.z for card in cards for c in card["corners"]])
            data = foliage_data(arguments, seeds, cards, light, bark_light, top)
            observations.update(seeds=seeds, cards=len(cards), crownTop=round(top, 3),
                                heightDeviation=round(top - spec["height"], 3))
    write_component(output_path, data)
    observations["generated"] = dict(GENERATED)
    return observations


def assemble_component(arguments, collection, inputs, species):
    """Schema 2's assembly (#139): one level's tree from its stored structure, bark and foliage."""
    spec = component_spec(arguments, species)
    level = arguments["level"]
    structure, tree = load_structure(inputs["structure"], spec, arguments)
    bark = read_component(inputs["barkLevel"], "bark", arguments)
    if bark["level"] != level:
        raise ValueError(f"greyhaven tree components: the assembly of level {level} was given level {bark['level']}'s bark")
    foliage = read_component(inputs["foliage"], "foliage", arguments)
    seeds = dict(structure["seeds"], **component_seeds(arguments, spec))
    if foliage["seeds"]["foliage"] != seeds["foliage"]:
        raise ValueError("greyhaven tree components: the foliage input was grown from another foliage seed")
    cards, light = load_cards(foliage)
    observations = grown_observations(arguments["piece"], arguments["individual"], level, spec, tree)
    observations.update(component="assembly", seeds=seeds)
    objects, observations = assemble_grown(arguments["piece"], spec, fitted(tree, structure["factor"]), level, bark, cards, light,
                                           foliage["barkLight"][str(level)], seeds, collection, inputs, observations)
    observations["generated"] = dict(GENERATED)
    return objects, observations


# --------------------------------------------------------------------------------------- simulated trees (#1039)

# Grown, not assembled (#1039): a ``simulated`` piece's skeleton is grown season by season by Palubicki et al.'s
# self-organizing model (tree_growth.py, the declared input ``growth``), its wood is one fused surface of that skeleton
# with branch collars, root buttresses, stubs, scars and bark relief by age (tree_wood.py, ``wood``), simplified to the
# game budget and baked high to low by the kit build (mesh.high-to-low.simplify@1, bake@1), and its leaves sit at the
# buds of its last seasons' shoots. The run with ``stage: "wood"`` writes the fused source, with flow UVs for the
# tiling bark and its own bake charts; every level's run takes full detail's wood simplified and baked (``woodFull``):
# full detail draws it, lod1 and lod2 draw tubes of the thicker axes on the same charts, and every level's light is
# cast through it.
GROWTH_KEYS = ("years", "internode", "flush", "vigour", "apical", "leader", "leaderYears", "shadow", "falloff", "depth",
               "phototropism", "gravitropism", "trunkTropism", "inertia", "jitter", "divergence", "angle", "budLife", "shed",
               "stub", "stubYears", "tip", "pipe", "sag", "sagMax", "leafYears", "clearBole")
GROWTH_INTEGERS = ("years", "flush", "leaderYears", "depth", "budLife", "stubYears", "leafYears")
WOOD_NUMBERS = ("voxel", "least", "collar", "flare", "rootRadius", "buttress", "relief", "tile", "scar", "adaptivity")
WOOD_INTEGERS = ("roots", "reliefAge", "triangles")
SIMULATED_GROW = ("cards", "card", "inner", "cull", "outward", "lift", "roll", "leaf", "shade", "sun", "hull")
WOOD_TILE = 512  # the tiling wood colour, px (sampled with REPEAT)
WOOD_RELIEF_TILE = 256  # the bark's relief the field is pushed out by, px
WOOD_MATERIAL = "Greyhaven_Trees_Wood"
# Seeded streams of a simulated piece, offsets from its seed (the grown form's ``SEED_STREAMS`` where they match).
SIMULATED_STREAMS = {"growth": 0, "cards": 2, "lod1": 3, "occlusion": 4, "tints": 5, "barkShade": 6, "roots": 17}
# Bark by age: shoots younger than ``young`` seasons are lighter and warmer by ``lift``; a dead stub is greyed by ``dead``.
WOOD_AGE = {"young": 5, "lift": 0.18, "hue": -0.02, "dead": 0.35}
SMOOTH_PASSES = 2  # relaxation of the internodes' kinks along each axis
# The seasons' shoots whose buds carry twig cards: this year's and last year's (their spurs and short shoots keep
# leaves too), so the leaf mass follows the last two seasons' growth into the crown, not only its outermost tips.
FOLIAGE_SEASONS = 2
LOD2_CELL = 0.45  # the cells a simulated crown's lod2 hull's core groups its cards by, as a share of the crown's largest radius


def simulated_spec(values, settings, seed):
    """A simulated piece's spec: height and foot radius, bark, the growth model's parameters (``growth.*``), the wood's
    (``wood.*``), the crown's cards and palette (``grow.*``, as a grown crown's) and its coarser levels' thinnest wood
    (``lod1.wood``, ``lod2.wood``: radii in metres)."""
    spec = {"height": values.number("height"), "radius": values.number("trunk.radius"), "seed": seed, "leader": False,
            "bark": (values.choice("bark.cell", BARK_KINDS), values.colour("bark.tint"))}
    spec["growth"] = {key: (values.integer if key in GROWTH_INTEGERS else values.number)(f"growth.{key}") for key in GROWTH_KEYS}
    spec["wood"] = {key: values.number(f"wood.{key}") for key in WOOD_NUMBERS}
    spec["wood"].update({key: values.integer(f"wood.{key}") for key in WOOD_INTEGERS})
    g = {key: values.number(f"grow.{key}") for key in ("inner", "cull", "outward", "lift", "roll")}
    g.update(cards=values.integer("grow.cards"), hull=values.integer("grow.hull"), card=values.pair("grow.card"),
             leaf=values.choice("grow.leaf", tuple(TWIGS)), shade=values.colour("grow.shade"), sun=values.colour("grow.sun"))
    spec["grow"] = g
    spec["lods"] = {1: settings.number("lod1.wood"), 2: settings.number("lod2.wood")}
    variation = {"height": settings.pair("variation.height")}
    return spec, variation, settings.integer("seedStep")


def simulated_individual(spec, individual, variation, seed_step):
    """One individual of a simulated species: the first is the species' own seed; the others grow from their own seed
    (``seedStep`` on per individual), so their whole history differs, and stand ``variation.height`` taller or shorter."""
    if individual == 1:
        return spec
    out = deepcopy(spec)
    out["seed"] = spec["seed"] + seed_step * (individual - 1)
    out["height"] = spec["height"] * random.Random(out["seed"] * 31 + 7).uniform(*variation["height"])
    return out


class CrownShape(Envelope):
    """A simulated crown's shape for its one-volume shading: the axis-aligned ellipsoid round its leafy shoots (2nd to
    98th percentile on each axis), with ``Envelope``'s ``scaled``, ``normal`` and ``depth``."""

    def __init__(self, points):
        xyz = numpy.array([tuple(p) for p in points], dtype=numpy.float64)
        lo, hi = numpy.percentile(xyz, 2, axis=0), numpy.percentile(xyz, 98, axis=0)
        half = numpy.maximum((hi - lo) / 2, 0.3)
        self.centre = Vector(tuple((lo + hi) / 2))
        self.axis = self.centre.xy
        self.across = float(max(half[0], half[1]))
        self.up = self.down = float(half[2])


def simulated_tree(spec, inputs):
    """The grown skeleton (``tree_growth.grow``), fitted so its crown stands at the species' height (about its foot on
    the ground) and its pipe radii remapped in log space so the foot has the species' radius and every leafy shoot the
    model's ``tip``: per internode, live or not, as arrays, with the growth module, the scars and the final season."""
    growth = runpy.run_path(inputs["growth"])
    GENERATED["skeletons"] += 1
    raw = growth["grow"](spec["growth"], spec["seed"] + SIMULATED_STREAMS["growth"])
    state = raw.view("state").copy()
    live = state != growth["GONE"]
    top = float(raw.view("end")[live, 2].max())
    factor = (spec["height"] - 0.35 * sum(spec["grow"]["card"]) / 2) / max(1e-6, top)
    tip = spec["growth"]["tip"]
    pipe = raw.view("radius")
    k = math.log(spec["radius"] / tip) / math.log(max(float(pipe[0]), tip * 1.01) / tip)

    def remap(r):
        return tip * (numpy.maximum(r, tip) / tip) ** k

    radius = remap(pipe)
    main = raw.view("main").copy()
    start, end = raw.view("start") * factor, raw.view("end") * factor
    # Relax the kinks of the seasons' internodes along each axis (forks, ends and the trunk's foot stay), then join
    # every internode to its parent's end again.
    parent, side = raw.view("parent"), raw.view("side")
    inner = live & (main >= 0) & ~((side >= 0) & live[numpy.maximum(side, 0)])
    inner &= live[numpy.maximum(main, 0)]
    for _ in range(SMOOTH_PASSES):
        end = numpy.where(inner[:, None], end * 0.5 + (start + end[numpy.maximum(main, 0)]) * 0.25, end)
        start = numpy.where((parent >= 0)[:, None], end[numpy.maximum(parent, 0)], start)
    end_radius = numpy.where(main >= 0, radius[numpy.maximum(main, 0)], numpy.where(state == growth["STUB"], radius * 0.8, tip))
    scars = [dict(s, at=s["at"] * factor, radius=float(remap(numpy.array([s["radius"]]))[0])) for s in raw.scars]
    return {"growth": growth, "raw": raw, "n": raw.n, "state": state, "live": live, "parent": raw.view("parent").copy(),
            "main": main, "side": raw.view("side").copy(), "order": raw.view("order").copy(), "born": raw.view("born").copy(),
            "start": start, "end": end, "dir": raw.view("dir").copy(),
            "budDir": raw.view("budDir").copy(), "radius": radius, "endRadius": end_radius, "year": raw.year, "scars": scars,
            "factor": factor, "leafy": live & (state == growth["ALIVE"]) & (raw.view("born") > raw.year - FOLIAGE_SEASONS)}


def simulated_nodes(spec, sim):
    """The skeleton in the grown form's terms (``grow_tree``'s): node 0 the trunk's foot, node ``i + 1`` internode
    ``i``'s end, radii, chains (``chains``), the wind's weights and phases (``node_wind``) and the crown's shape."""
    index = {}
    nodes = [{"p": Vector(tuple(sim["start"][0])), "parent": -1, "dir": Vector((0, 0, 1)), "children": [], "trunk": True}]
    radii = [float(sim["radius"][0])]
    for i in numpy.nonzero(sim["live"])[0]:
        parent = sim["parent"][i]
        p = index[parent] if parent >= 0 else 0
        index[i] = len(nodes)
        nodes.append({"p": Vector(tuple(sim["end"][i])), "parent": p, "dir": Vector(tuple(sim["dir"][i])), "children": [],
                      "trunk": bool(sim["order"][i] == 0)})
        nodes[p]["children"].append(len(nodes) - 1)
        radii.append(float(sim["radius"][i]))
    tree_chains = chains(nodes, radii)
    weight, phase = node_wind(nodes, radii, tree_chains, spec, {"tip": spec["growth"]["tip"]})
    leafy = [Vector(tuple(p)) for p in sim["end"][sim["leafy"]]]
    return {"nodes": nodes, "radii": radii, "chains": tree_chains, "weight": weight, "phase": phase,
            "envelope": CrownShape(leafy), "index": index}


def wood_relief(cell, bark_path):
    """The bark's relief as a tileable height of mean 0 and range 1 (the furrowed bark's from its colour, the furrows
    dark; the generated cells' from the heights painted with them), and the tiling colour the wood draws with."""
    rng = numpy.random.RandomState(5680)
    if cell == "furrowed":
        colour = furrowed_cell(bark_path, WOOD_TILE)
        height = furrowed_cell(bark_path, WOOD_RELIEF_TILE)
        height = sum(numpy.roll(numpy.roll(height, dy, 0), dx, 1) for dy in (-1, 0, 1) for dx in (-1, 0, 1)) / 9
    elif cell == "beech":
        colour = beech_cell(WOOD_TILE, rng)
        height = beech_cell(WOOD_RELIEF_TILE, numpy.random.RandomState(5680), relief=True)[1]
    else:
        colour = birch_cell(WOOD_TILE, rng)
        height = birch_cell(WOOD_RELIEF_TILE, numpy.random.RandomState(5680), relief=True)[1]
    # Mean 0, and the 2nd to the 98th percentile a range of 1, so a few bright texels do not flatten the rest.
    lo, hi = numpy.percentile(height, (2, 98))
    height = numpy.clip((height - (lo + hi) / 2) / max(1e-6, float(hi - lo)), -0.6, 0.6)
    return colour, height - height.mean()


def simulated_wood(spec, sim, inputs, relief=None):
    """The wood as ``tree_wood.Wood``: a round cone per live internode at least ``wood.least`` thick, chain by chain
    (an axis runs on through its main children; a chain's collar is ``collar`` times its first radius), the trunk run
    on below the ground, ``roots`` buttress roots out and down from the foot (blended ``buttress`` times the foot's
    radius), and a knob for every scar at least ``scar`` thick. Each cone's age, its share of the bark's ``relief``
    (full by ``reliefAge`` seasons, never more than a third of its radius) and its flow coordinates (``tile`` metres of
    bark per repeat on the trunk) come with it. Also returns, per cone, the internode it is (-1 for roots and knobs)."""
    module = runpy.run_path(inputs["wood"])
    w = spec["wood"]
    growth, raw = sim["growth"], sim["raw"]
    year = sim["year"]
    a, b, ra, rb, chain_of, s0, age, frame, internode, dead, uvcone = [], [], [], [], [], [], [], [], [], [], []
    chain_meta = []
    s_end, chain_at, cone_at = {}, {}, {}

    def add_chain(points, radii, ages, internodes, s_start, collar, base, parent, stub=None, kind="axis", host=-1):
        """A chain of cones; ``parent`` is the wood chain it grows from (-1 for the trunk). Each chain's ``reach`` covers
        its own collar and the collars of every chain growing from it, so every block a blend touches sees both. A
        ``knob`` unrolls onto its ``host`` cone (it is a bump on its host's surface), a ``root`` at a smaller scale."""
        directions = [(q - p) / max(1e-9, numpy.linalg.norm(q - p)) for p, q in zip(points, points[1:])]
        frames = module["frames"](numpy.array(directions))
        repeats = max(1, round(math.tau * base / w["tile"]))
        chain_meta.append({"collar": collar, "reach": collar, "repeats": repeats, "scale": repeats / (math.tau * base), "kind": kind})
        if parent >= 0:
            chain_meta[parent]["reach"] = max(chain_meta[parent]["reach"], collar)
        s = s_start
        for k in range(len(points) - 1):
            a.append(points[k]), b.append(points[k + 1]), ra.append(radii[k]), rb.append(radii[k + 1])
            chain_of.append(len(chain_meta) - 1), s0.append(s), age.append(ages[k]), frame.append(frames[k])
            internode.append(internodes[k]), dead.append(bool(stub and stub[k]))
            uvcone.append(host if host >= 0 else len(a) - 1)
            s += float(numpy.linalg.norm(points[k + 1] - points[k]))
            if internodes[k] >= 0:
                s_end[internodes[k]] = s
                chain_at[internodes[k]] = len(chain_meta) - 1
                cone_at[internodes[k]] = len(a) - 1

    foot = sim["radius"][0]
    for chain in growth["chains"](raw):
        nodes = [i for i in chain["nodes"] if sim["live"][i]]
        kept = []
        for i in nodes:
            if sim["radius"][i] < w["least"]:
                break
            kept.append(i)
        if not kept:
            continue
        points = [sim["start"][kept[0]]] + [sim["end"][i] for i in kept]
        radii = [sim["radius"][i] for i in kept] + [max(float(sim["endRadius"][kept[-1]]), w["least"] * 0.6)]
        ages = [year - sim["born"][i] for i in kept]
        stub = [sim["state"][i] == growth["STUB"] for i in kept]
        if chain["parent"] < 0:
            points = [numpy.array([0.0, 0.0, -BURY - 0.05])] + points
            radii = [radii[0]] + radii
            ages, kept, stub = [year] + ages, [-1] + kept, [False] + stub
            add_chain(points, radii, ages, kept, -BURY - 0.05, 0.0, radii[1], -1, stub)
        elif chain["fork"] in chain_at:
            add_chain(points, radii, ages, kept, s_end[chain["fork"]], w["collar"] * radii[0], radii[0], chain_at[chain["fork"]], stub)
    # Buttress roots: out and down from the foot into the ground, blended into the trunk's foot.
    rng = numpy.random.RandomState(spec["seed"] + SIMULATED_STREAMS["roots"])
    phase = rng.uniform(0, math.tau)
    for k in range(w["roots"]):
        azimuth = phase + math.tau * (k + rng.uniform(-0.2, 0.2)) / w["roots"]
        out = numpy.array([math.cos(azimuth), math.sin(azimuth), 0.0])
        reach = w["flare"] * foot * rng.uniform(0.8, 1.2)
        r0 = w["rootRadius"] * foot * rng.uniform(0.85, 1.15)
        rise = 0.6 * foot * rng.uniform(0.8, 1.3)
        points = [out * 0.55 * foot + [0, 0, rise], out * 0.95 * foot + [0, 0, 0.45 * rise], out * (0.6 * reach) + [0, 0, 0.0],
                  out * reach + [0, 0, -BURY - 0.1]]
        add_chain(points, [r0, 0.85 * r0, 0.6 * r0, 0.35 * r0], [year] * 3, [-1] * 3, 0.0, w["buttress"] * foot, r0, 0, kind="root")
    # Healed scars: a knob where a shed branch was, out of the wood it grew from.
    for scar in sim["scars"]:
        r = scar["radius"]
        parent = scar["parent"]
        if r < w["scar"] or parent not in chain_at:
            continue
        host = float(sim["endRadius"][parent])
        d = scar["dir"] / max(1e-9, numpy.linalg.norm(scar["dir"]))
        at = scar["at"]
        add_chain([at + d * host * 0.5, at + d * (host + 0.35 * r)], [0.9 * r, 0.75 * r], [year - scar["year"]], [-1], 0.0, 1.2 * r, r,
                  chain_at[parent], kind="knob", host=cone_at[parent])
    cones = {"a": numpy.array(a), "b": numpy.array(b), "ra": numpy.array(ra), "rb": numpy.array(rb), "chain": numpy.array(chain_of),
             "s0": numpy.array(s0), "age": numpy.array(age, dtype=numpy.float64), "frame": numpy.array(frame),
             "uvcone": numpy.array(uvcone, dtype=numpy.int64)}
    depth = None
    if relief is not None:
        grown = numpy.clip(cones["age"] / max(1, w["reliefAge"]), 0.0, 1.0)
        depth = numpy.minimum(w["relief"] * grown * grown * (3 - 2 * grown), 0.33 * cones["ra"])
    wood = module["Wood"](cones, chain_meta, w["voxel"], BURY, relief=relief, depth=depth)
    wood.internode, wood.dead = numpy.array(internode), numpy.array(dead)
    return wood


def mesh_from_arrays(name, points, triangles, quads):
    """A Blender mesh of ``points`` with ``triangles`` and ``quads`` (OpenVDB's output, wound inwards: turned round so
    every face looks out), without Python lists per face."""
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(points))
    mesh.vertices.foreach_set("co", points.astype(numpy.float32).ravel())
    corners = numpy.concatenate([quads[:, ::-1].ravel(), triangles[:, ::-1].ravel()]).astype(numpy.int32)
    sizes = numpy.concatenate([numpy.full(len(quads), 4), numpy.full(len(triangles), 3)]).astype(numpy.int32)
    starts = numpy.concatenate([[0], numpy.cumsum(sizes)[:-1]]).astype(numpy.int32)
    mesh.loops.add(len(corners))
    mesh.loops.foreach_set("vertex_index", corners)
    mesh.polygons.add(len(sizes))
    mesh.polygons.foreach_set("loop_start", starts)
    mesh.update(calc_edges=True)
    mesh.validate()
    return mesh


def loop_arrays(mesh):
    """Each face corner's vertex and face."""
    corners = numpy.empty(len(mesh.loops), dtype=numpy.int64)
    mesh.loops.foreach_get("vertex_index", corners)
    starts = numpy.empty(len(mesh.polygons), dtype=numpy.int64)
    totals = numpy.empty(len(mesh.polygons), dtype=numpy.int64)
    mesh.polygons.foreach_get("loop_start", starts)
    mesh.polygons.foreach_get("loop_total", totals)
    face = numpy.repeat(numpy.arange(len(starts)), totals)
    return corners, face, starts, totals


def vertex_points(mesh):
    points = numpy.empty(len(mesh.vertices) * 3, dtype=numpy.float64)
    mesh.vertices.foreach_get("co", points)
    return points.reshape(-1, 3)


# The wood's own bake charts (``chart_layout``): ``edge`` px the bake is packed for, ``margin`` texels between charts,
# the axes at least ``thick`` metres thick that have charts (thinner ones are the twigs' primitive, unbaked), those at
# least ``full`` at full scale and thinner ones down to ``least`` of it (roots, mostly underground, at ``root`` of their
# scale), charts no longer than ``length`` metres, and ``pad`` of a chart's girth beyond its ends (the collars and tips
# the cones' ends round off).
WOOD_CHARTS = {"edge": 256, "margin": 2, "thick": 0.05, "full": 0.25, "least": 0.3, "root": 0.4, "length": 2.5, "pad": 1.0,
               "eye": 4.0, "high": 0.6}  # charts starting above ``eye`` metres (seen from below or afar) at ``high`` scale
TWIG_MATERIAL = "Greyhaven_Trees_Twigs"  # a simulated tree's thin wood: the tiling bark times COLOR_0, per bark cell


def chart_layout(wood):
    """The wood's unique UVs for its bake (``UV1``, TEXCOORD_1; the kit build bakes full detail onto them with
    high_to_low's ``keep-uv1``, and every level reads that one bake through them): every axis unrolled into charts of
    its own, round its axis by its thickest girth (so a tapering axis is a rectangle) and along it by its length, cut
    every ``length`` metres, a thinner axis at a smaller scale (thin wood is only ever seen from afar), shelf-packed into
    the unit square a few texels apart. A healed scar's knob has no chart: it unrolls onto its host's (``uvcone``). Laid
    out from the cones alone, so the fused source and the coarser levels' tubes land on the same charts. A smart
    projection of a whole crown's wood packs a sixth of the page; these most of it."""
    c = WOOD_CHARTS
    chains = wood.c["chain"]
    # Only the thick axes (and the roots, and the knobs on thick hosts) are baked: a thin axis keeps a few vertices
    # at the game budget, and a chart of its own would split nearly every one of them.
    base = numpy.zeros(len(wood.chains))
    numpy.maximum.at(base, chains, wood.c["ra"])
    thick = (base[chains] >= c["thick"]) | numpy.array([wood.chains[k].get("kind") == "root" for k in chains])
    own = (wood.c["uvcone"] == numpy.arange(len(chains))) & thick
    s_min = numpy.full(len(wood.chains), numpy.inf)
    numpy.minimum.at(s_min, chains[own], wood.c["s0"][own])
    piece = numpy.floor((wood.c["s0"] - numpy.where(own, s_min[chains], 0.0)) / c["length"]).astype(numpy.int64)
    keys = numpy.where(own, chains.astype(numpy.int64) * 100000 + piece, -1)
    unique, chart_of_cone = numpy.unique(keys[own], return_inverse=True)
    chart = numpy.full(len(chains), -1, dtype=numpy.int64)
    chart[own] = chart_of_cone
    chart = chart[wood.c["uvcone"]]
    count = len(unique)
    lengths = numpy.linalg.norm(wood.c["b"] - wood.c["a"], axis=1)
    start = numpy.full(count, numpy.inf)
    stop = numpy.full(count, -numpy.inf)
    numpy.minimum.at(start, chart[own], wood.c["s0"][own])
    numpy.maximum.at(stop, chart[own], wood.c["s0"][own] + lengths[own])
    # Each chart round its own thickest girth and at its own scale, so a long tapering axis (the trunk runs on to the
    # crown's top) is not as wide at its tip as at its foot.
    girth = numpy.zeros(count)
    numpy.maximum.at(girth, chart[own], numpy.maximum(wood.c["ra"], wood.c["rb"])[own])
    root = numpy.zeros(count, dtype=bool)
    root[chart[own]] = numpy.array([wood.chains[k].get("kind") == "root" for k in chains[own]])
    low = numpy.full(count, numpy.inf)
    numpy.minimum.at(low, chart[own], numpy.minimum(wood.c["a"][:, 2], wood.c["b"][:, 2])[own])
    k = (numpy.clip(numpy.sqrt(girth / c["full"]), c["least"], 1.0) * numpy.where(root, c["root"], 1.0)
         * numpy.where(low > c["eye"], c["high"], 1.0))
    pad = c["pad"] * girth
    widths = math.tau * girth * k * 1.06  # a face across the seam runs a little past one turn
    heights = (stop - start + 2 * pad) * k
    side = math.sqrt(float((widths * heights).sum()))
    best = None
    for _attempt in range(24):
        gap = c["margin"] * side / c["edge"]
        place, row_width, row_height, rows = {}, 0.0, 0.0, 0.0
        for index in sorted(range(count), key=lambda i: (-heights[i], i)):
            w, h = widths[index] + gap, heights[index] + gap
            if row_width + w > side and row_width > 0:
                rows += row_height
                row_width, row_height = 0.0, 0.0
            place[index] = (row_width, rows)
            row_width += w
            row_height = max(row_height, h)
        total = max(side, rows + row_height)
        if best is None or total < best[0]:
            best = (total, place, gap)
        side *= 1.04
    side, place, gap = best
    return {"chart": chart, "x": numpy.array([place[i][0] for i in range(count)]) + gap / 2,
            "y": numpy.array([place[i][1] for i in range(count)]) + gap / 2, "start": start - pad, "k": k, "girth": girth,
            "width": widths, "side": side, "coverage": round(float((widths * heights).sum()) / (side * side), 3), "count": count}


def chart_uv(wood, layout, cone, angle, along):
    """UV1 of points at ``angle`` (turns round their cone's axis, 0..1 and a little past at a seam) and ``along``
    (metres from the cone's start) on ``cone``s' charts."""
    chart = layout["chart"][cone]
    k = layout["k"][chart]
    x = layout["x"][chart] + layout["width"][chart] * 0.03 + angle * math.tau * layout["girth"][chart] * k
    y = layout["y"][chart] + (wood.c["s0"][cone] + along - layout["start"][chart]) * k
    return x / layout["side"], y / layout["side"]


def face_spread(face, count, values):
    """Per corner, how far its face's ``values`` spread (largest minus smallest)."""
    lo = numpy.full(count, numpy.inf)
    hi = numpy.full(count, -numpy.inf)
    numpy.minimum.at(lo, face, values)
    numpy.maximum.at(hi, face, values)
    return (hi - lo)[face], lo[face]


def wood_surface_uvs(mesh, wood, owner, layout):
    """The fused wood's two UV sets: ``UVMap`` (TEXCOORD_0), the flow the tiling bark repeats along (round each axis,
    and along the wood from the foot, continued from parent to child across every fork), and ``UV1`` (TEXCOORD_1), its
    own bake charts (``chart_layout``). Each vertex takes them on its owning cone (a knob's on its host's), continuous
    along an axis and across its joints, so the collapse to the game budget keeps the mesh whole. A face on a thick
    axis whose corners lie on different charts, or any face that straddles the seam round an axis, takes every corner on
    its first corner's cone, unwrapped within the face: the baked wood's seams are its forks', its charts' cuts and one
    along each axis. A face on a thin axis (no chart: the twigs' primitive) keeps its corners' own flow across forks,
    and its UV1 is one point (no texel of the bake)."""
    corners, face, starts, _totals = loop_arrays(mesh)
    points = vertex_points(mesh)
    cone_v = wood.c["uvcone"][owner]
    angle_v, along_v, _share = wood.coords(points, cone_v)
    chart_v = layout["chart"][cone_v]
    count = len(starts)
    loop_cone = cone_v[corners]
    thick = (chart_v[corners][starts] >= 0)[face]
    split = (thick & (face_spread(face, count, chart_v[corners].astype(numpy.float64))[0] > 0)) | (face_spread(face, count, angle_v[corners])[0] > 0.5)
    cone = loop_cone.copy()
    # A thick face whose corners lie on other charts takes them all onto its first corner's chart, each vertex on that
    # chart's cone nearest to it: one UV per vertex and chart, so neighbouring faces agree and the wood splits once per
    # chart at a vertex, not once per face.
    face_chart = numpy.where(thick, chart_v[corners][starts][face], -1)
    moved = numpy.nonzero(thick & (chart_v[corners] != face_chart))[0]
    if len(moved):
        charted = numpy.nonzero(layout["chart"] >= 0)[0]
        by_chart = {}
        for c in charted:
            by_chart.setdefault(int(layout["chart"][c]), []).append(int(c))
        for chart_id in numpy.unique(face_chart[moved]):
            loops = moved[face_chart[moved] == chart_id]
            candidates = numpy.array([c for c in by_chart[int(chart_id)] if wood.c["uvcone"][c] == c], dtype=numpy.int64)
            p = points[corners[loops]]
            a, b = wood.c["a"][candidates], wood.c["b"][candidates]
            ab = b - a
            t = numpy.clip(numpy.einsum("nmk,mk->nm", p[:, None, :] - a[None], ab) / numpy.maximum(numpy.sum(ab * ab, 1), 1e-12), 0.0, 1.0)
            nearest = numpy.linalg.norm(p[:, None, :] - (a[None] + t[..., None] * ab[None]), axis=2).argmin(1)
            cone[loops] = candidates[nearest]
    angle, along = angle_v[corners].copy(), along_v[corners].copy()
    recompute = numpy.nonzero(cone != loop_cone)[0]
    if len(recompute):
        a, s, _share = wood.coords(points[corners[recompute]], cone[recompute])
        angle[recompute], along[recompute] = a, s
    # A face straddling the seam round its axis unwraps within itself.
    spread, _low = face_spread(face, count, angle)
    angle = numpy.where((spread > 0.5) & (angle < 0.5), angle + 1.0, angle)
    length = numpy.linalg.norm(wood.c["b"][cone] - wood.c["a"][cone], axis=1)
    pad = WOOD_CHARTS["pad"] * numpy.maximum(wood.c["ra"][cone], wood.c["rb"][cone])
    along = numpy.clip(along, -pad, length + pad)
    u1, v1 = chart_uv(wood, layout, cone, angle, along)
    baked = thick & (layout["chart"][cone] >= 0)
    for name, (u, v) in (("UVMap", wood.flow_of(cone, angle, along)), ("UV1", (numpy.where(baked, u1, 0.0), numpy.where(baked, v1, 0.0)))):
        layer = mesh.uv_layers.new(name=name)
        layer.data.foreach_set("uv", numpy.stack([u, v], 1).astype(numpy.float32).ravel())
    mesh.uv_layers.active_index = 0
    return {"charts": layout["count"], "atlasMetres": round(layout["side"], 3), "coverage": layout["coverage"],
            "splitFaces": round(float(split[starts].mean()), 4), "bakedFaces": round(float(baked[starts].mean()), 4)}


def wood_colours(spec, sim, wood, mesh, owner, envelope):
    """``Col`` per corner: the species' bark tint, lighter and warmer on the last seasons' shoots, greyed on dead
    stubs, darker at the foot (as the tubes were) and deep in the crown (``BARK_SHADE``)."""
    corners, _face, _starts, _totals = loop_arrays(mesh)
    points = vertex_points(mesh)
    tint = numpy.array(lin(spec["bark"][1]))
    age = wood.c["age"][owner]
    youth = numpy.clip(1.0 - age / WOOD_AGE["young"], 0.0, 1.0)
    colour = numpy.repeat(tint[None], len(points), 0)
    hsv_shift = numpy.array([1.0 + WOOD_AGE["lift"] * 0.6, 1.0 + WOOD_AGE["lift"], 1.0 + WOOD_AGE["lift"] * 0.3])
    colour = colour * (1.0 + (hsv_shift - 1.0) * youth[:, None])
    grey = colour.mean(1, keepdims=True)
    colour = numpy.where(wood.dead[owner][:, None], colour + (grey * 1.25 - colour) * WOOD_AGE["dead"], colour)
    foot = numpy.clip((points[:, 2] + BURY) / 1.6, 0.0, 1.0)
    d = points - numpy.array(tuple(envelope.centre))
    scaled = d / numpy.stack([numpy.full(len(d), envelope.across)] * 2 + [numpy.where(d[:, 2] > 0, envelope.up, envelope.down)], 1)
    shade = 1.0 - BARK_SHADE * numpy.clip(1.0 - numpy.linalg.norm(scaled, axis=1), 0.0, 1.0)
    colour = colour * ((0.55 + 0.45 * foot) * shade)[:, None]
    rgba = numpy.concatenate([numpy.clip(colour, 0, 1), numpy.ones((len(points), 1))], 1)[corners]
    col = mesh.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    col.data.foreach_set("color", rgba.astype(numpy.float32).ravel())
    return col


def wood_material(image, name=WOOD_MATERIAL):
    """The tiling bark ``image`` (REPEAT, on TEXCOORD_0) times COLOR_0. The kit build gives it the bake's object-space
    normal map and occlusion on TEXCOORD_1."""
    mat = bark_material(image, name)
    tex = next(n for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
    tex.extension = "REPEAT"
    return mat


def generate_wood(output_path, arguments, inputs, species):
    """``stage: "wood"``: the simulated tree's fused wood at full density (the high-to-low source), with its flow UVs,
    colours and the tiling bark, as a GLB."""
    spec, variation, seed_step = tree_spec(species)
    individual = arguments.get("individual", 1)
    spec = simulated_individual(spec, individual, variation, seed_step)
    sim = simulated_tree(spec, inputs)
    tree = simulated_nodes(spec, sim)
    colour, relief = wood_relief(spec["bark"][0], inputs["bark"])
    wood = simulated_wood(spec, sim, inputs, relief)
    log = []
    points, tris, quads = wood.mesh(spec["wood"]["adaptivity"], log.append)
    mesh = mesh_from_arrays("wood", points, tris, quads)
    obj = bpy.data.objects.new(arguments["piece"], mesh)
    bpy.context.scene.collection.objects.link(obj)
    owner, _share = wood.owners(vertex_points(mesh))
    charts = wood_surface_uvs(mesh, wood, owner, chart_layout(wood))
    col = wood_colours(spec, sim, wood, mesh, owner, tree["envelope"])
    mesh.color_attributes.active_color = col
    mesh.shade_smooth()
    image = atlas_image(f"greyhaven-trees-wood-{spec['bark'][0]}", numpy.concatenate([numpy.repeat(colour[:, :, None], 3, 2), numpy.ones((*colour.shape, 1))], 2).astype(numpy.float32))
    mesh.materials.append(wood_material(image))
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True, export_normals=True,
        export_tangents=False, export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_animations=False,
        export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False, export_attributes=False)
    state = sim["state"]
    growth = sim["growth"]
    return {"recipe": RECIPE, "piece": arguments["piece"], "individual": individual, "stage": "wood", "seed": spec["seed"],
            "height": round(spec["height"], 3), "seasons": sim["year"], "internodes": int(sim["live"].sum()),
            "leafyShoots": int(sim["leafy"].sum()), "stubs": int((state == growth["STUB"]).sum()), "scars": len(sim["scars"]),
            "cones": len(wood.c["a"]), "chains": len(wood.chains), "roots": spec["wood"]["roots"], "voxel": spec["wood"]["voxel"],
            "field": log, "sourceTriangles": triangles(obj), "sourceVertices": len(mesh.vertices), "areaM2": round(face_area(mesh), 3),
            "charts": charts}


def generate_game_wood(output_path, arguments, inputs, species):
    """``stage: "game"``: the fused wood collapsed to the game budget (``woodGame``, mesh.high-to-low.simplify@1's)
    made whole again before its bake. A quadric collapse interpolates every face corner's UVs and normals on its own, so
    the collapsed wood splits at nearly every vertex; here its vertices are welded, both UV sets laid again on the same
    flow and charts as the source's (``wood_surface_uvs``, so the bake and the coarser levels' tubes read one mapping)
    and its normals smoothed per vertex. Seams remain only at forks, chart cuts and along each axis."""
    spec, variation, seed_step = tree_spec(species)
    individual = arguments.get("individual", 1)
    spec = simulated_individual(spec, individual, variation, seed_step)
    sim = simulated_tree(spec, inputs)
    tree = simulated_nodes(spec, sim)
    colour, _relief = wood_relief(spec["bark"][0], inputs["bark"])
    wood = simulated_wood(spec, sim, inputs)
    obj = import_mesh(inputs["woodGame"], arguments["piece"])
    mesh = obj.data
    before = len(mesh.vertices)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(mesh)
    bm.free()
    for layer in list(mesh.uv_layers):
        mesh.uv_layers.remove(layer)
    for attribute in list(mesh.color_attributes):
        mesh.color_attributes.remove(attribute)
    if mesh.has_custom_normals:
        with bpy.context.temp_override(object=obj, active_object=obj):
            bpy.ops.mesh.customdata_custom_splitnormals_clear()
    owner, _share = wood.owners(vertex_points(mesh))
    charts = wood_surface_uvs(mesh, wood, owner, chart_layout(wood))
    mesh.color_attributes.active_color = wood_colours(spec, sim, wood, mesh, owner, tree["envelope"])
    mesh.shade_smooth()
    image = atlas_image(f"greyhaven-trees-wood-{spec['bark'][0]}", numpy.concatenate([numpy.repeat(colour[:, :, None], 3, 2), numpy.ones((*colour.shape, 1))], 2).astype(numpy.float32))
    mesh.materials.append(wood_material(image))
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True, export_normals=True,
        export_tangents=False, export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_animations=False,
        export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False, export_attributes=False)
    return {"recipe": RECIPE, "piece": arguments["piece"], "individual": individual, "stage": "game", "triangles": triangles(obj),
            "verticesCollapsed": before, "verticesWelded": len(mesh.vertices), "charts": charts}


def face_area(mesh):
    areas = numpy.empty(len(mesh.polygons), dtype=numpy.float64)
    mesh.polygons.foreach_get("area", areas)
    return float(areas.sum())


def import_mesh(path, name):
    """The one mesh a GLB holds, as an object named ``name``."""
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    added = [o for o in bpy.context.scene.objects if o not in before]
    found = [o for o in added if o.type == "MESH"]
    for o in added:
        if o.type != "MESH":
            bpy.data.objects.remove(o)
    # The GLB's own materials and images go: the recipe gives the wood its own, by its own names.
    for o in found:
        for material in [m for m in o.data.materials if m is not None]:
            o.data.materials.clear()
            bpy.data.materials.remove(material)
    for image in [i for i in bpy.data.images if i.users == 0]:
        bpy.data.images.remove(image)
    if len(found) != 1:
        raise ValueError(f"greyhaven trees: {path} holds {len(found)} meshes, not one")
    obj = found[0]
    obj.name = name
    if obj.parent is not None:
        matrix = obj.matrix_world.copy()
        obj.parent = None
        obj.matrix_world = matrix
    return obj


def place_bud_cards(spec, sim, tree, rng):
    """Twig-cluster cards at the buds of the last seasons' shoots (#1039): every leafy internode's node carries cards in
    proportion to the light its shoot gets (the growth model's shadow at the last season), each starting at the node
    and running out along its leaves' direction (halfway between the shoot and its phyllotaxis bud), lying along the
    crown's surface and facing out (``outward``, ``lift``, ``roll``, ``card`` and ``inner`` as a grown crown's)."""
    GENERATED["cardSets"] += 1
    g = spec["grow"]
    growth = sim["growth"]
    leafy = numpy.nonzero(sim["leafy"])[0]
    ends = sim["end"][leafy]
    p = spec["growth"]
    light = growth["Light"](ends, p["internode"] * sim["factor"], p["shadow"], p["falloff"], p["depth"])
    exposure = numpy.clip(1.0 - (light.at(ends) - p["shadow"]), 0.0, 1.0)
    weights = 0.15 + exposure
    total = float(weights.sum())
    envelope = tree["envelope"]
    owner = {}
    for index, chain in enumerate(tree["chains"]):
        for node_index in chain["nodes"][1:]:
            owner[node_index] = index
    cards = []
    for i, w in zip(leafy, weights):
        expected = g["cards"] * w / total
        count = int(expected) + (1 if rng.random() < expected - int(expected) else 0)
        node_index = tree["index"][i]
        shoot = Vector(tuple(sim["dir"][i]))
        bud = Vector(tuple(sim["budDir"][i]))
        along = (shoot + bud).normalized()
        start, end = Vector(tuple(sim["start"][i])), Vector(tuple(sim["end"][i]))
        for _ in range(count):
            at = start.lerp(end, rng.uniform(0.4, 1.0))
            out = envelope.normal(at)
            jitter = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1))) * 0.3
            axis = along + Vector((0, 0, g["lift"])) + jitter
            up = axis - out * axis.dot(out) * (1 - g["outward"])
            up = up.normalized() if up.length > 1e-3 else perpendicular(out)
            side = up.cross(out)
            if side.length < 1e-3:
                side = perpendicular(up)
            side.normalize()
            roll = rng.uniform(-g["roll"], g["roll"])
            face = side.cross(up)
            side = (side * math.cos(roll) + face * math.sin(roll)).normalized()
            size = rng.uniform(*g["card"]) * (1 + g["inner"] * envelope.depth(at))
            base = at - up * size * 0.06
            cell = f"{g['leaf']}-{rng.randint(1, 2)}"
            origin, across, along_up = base - side * size / 2, side * size, up * size
            outline = twig_outline(cell)
            cards.append({"corners": [origin + across * u + along_up * v for u, v in outline],
                          "uvs": [cell_uv(cell, u, v) for u, v in outline], "frame": (origin, across, along_up),
                          "node": node_index, "cluster": owner.get(node_index, 0), "cell": cell})
    return cards


def write_wood_wind(obj, wood, owner, share, sim, tree):
    """``_WIND`` on the wood (#987's hierarchy): each vertex takes its owning cone's internode, its weight and phase
    between the node it starts from and the node it ends at by its share along it; roots and knobs stay still."""
    weight, phase = tree["weight"], tree["phase"]
    values = numpy.zeros((len(owner), 4))
    for v, (cone, t) in enumerate(zip(owner, share)):
        i = wood.internode[cone]
        if i < 0:
            continue
        end = tree["index"][i]
        start = tree["nodes"][end]["parent"]
        values[v] = (weight[start] + (weight[end] - weight[start]) * t, 0.0, phase[end], 0.0)
    attribute = obj.data.attributes.new("_WIND", "QUATERNION", "POINT")
    attribute.data.foreach_set("value", values.astype(numpy.float32).ravel())


def simulated_collision(sim, tree):
    """The trunk's collision tube (``collision_mesh``) from the trunk's chain, up to its first real fork (a limb at
    least a third of the trunk's radius there)."""
    trunk = tree["chains"][0]["nodes"]
    # A ring at least ``COLLISION_RING`` metres from the last: the trunk's internodes are far shorter.
    kept = [trunk[0]]
    for i in trunk[1:]:
        if (tree["nodes"][i]["p"] - tree["nodes"][kept[-1]]["p"]).length >= COLLISION_RING or i == trunk[-1]:
            kept.append(i)
    trunk = kept
    points = [Vector((0, 0, -BURY))] + [tree["nodes"][i]["p"] for i in trunk]
    radii = [tree["radii"][trunk[0]]] + [tree["radii"][i] for i in trunk]
    branches = [{"points": points, "radii": radii, "level": 0}]
    for chain in tree["chains"][1:]:
        if chain["parent"] == 0 and tree["radii"][chain["nodes"][1]] >= tree["radii"][chain["nodes"][0]] / 3:
            branches.append({"points": [tree["nodes"][chain["nodes"][0]]["p"]], "level": 1})
    return collision_mesh(branches)


def build_simulated(piece, spec, lod_level, collection, inputs, individual):
    """One level of a simulated tree (#1039): its wood (full detail's simplified and baked, ``woodFull``, or a coarser
    level's tubes on its charts, ``wood_tubes``), coloured and given the wind, and the cards at its buds, lit through
    full detail's wood, culled, thinned for ``lod1`` or swapped for ``lod2``'s hull, as a grown crown's are."""
    g = spec["grow"]
    sim = simulated_tree(spec, inputs)
    tree = simulated_nodes(spec, sim)
    wood = simulated_wood(spec, sim, inputs)
    colour, _relief = wood_relief(spec["bark"][0], inputs["bark"])
    seeds = {stream: random.Random(spec["seed"] + offset) for stream, offset in SIMULATED_STREAMS.items()}
    observations = {"recipe": RECIPE, "piece": piece, "individual": individual, "level": lod_level, "seed": spec["seed"],
                    "height": round(spec["height"], 3), "seasons": sim["year"], "internodes": int(sim["live"].sum()), "branches": len(tree["chains"])}
    full = import_mesh(inputs["woodFull"], piece if lod_level == 0 else "wood_full")
    if lod_level == 0:
        bark_obj = full
        mesh = bark_obj.data
        owner, share = wood.owners(vertex_points(mesh))
    else:
        tubes = inputs.load_source("woodTubes")
        mesh, owner, share = tubes["wood_tubes"](
            wood, chart_layout(wood), lod_level, spec["lods"][lod_level],
            tube_sides=tube_sides, loop_arrays=loop_arrays, chart_uv=chart_uv)
        bark_obj = bpy.data.objects.new(piece, mesh)
        collection.objects.link(bark_obj)
        observations["tubes"] = len(set(wood.c["chain"][owner]))
    for attribute in list(mesh.color_attributes):
        mesh.color_attributes.remove(attribute)
    wood_colours(spec, sim, wood, mesh, owner, tree["envelope"])
    image = atlas_image(f"greyhaven-trees-wood-{spec['bark'][0]}", numpy.concatenate([numpy.repeat(colour[:, :, None], 3, 2), numpy.ones((*colour.shape, 1))], 2).astype(numpy.float32))
    mesh.materials.clear()
    mesh.materials.append(wood_material(image))
    # The thin wood (faces with no texel of the bake: one point on UV1) is the twigs' primitive, its tiling bark alone.
    mesh.materials.append(wood_material(image, f"{TWIG_MATERIAL}.{spec['bark'][0]}"))
    corners, face, starts, _totals = loop_arrays(mesh)
    bake_uv = numpy.empty(len(corners) * 2, dtype=numpy.float32)
    mesh.uv_layers[1].data.foreach_get("uv", bake_uv)
    spread = face_spread(face, len(starts), numpy.abs(bake_uv.reshape(-1, 2)).sum(1))
    thin = (spread[0] == 0) & (spread[1] == 0)
    mesh.polygons.foreach_set("material_index", thin[starts].astype(numpy.int32))
    observations["twigFaces"] = int(thin[starts].sum())
    mesh.shade_smooth()
    cards = place_bud_cards(spec, sim, tree, seeds["cards"])
    card_normals(tree, cards)
    light = crown_occlusion(cards, full.data, seeds["occlusion"])
    bark_light = bark_exposure(mesh, cards, full.data, seeds["barkShade"])
    if full is not bark_obj:
        bpy.data.objects.remove(full)
    darken_bark(mesh, bark_light)
    crown_colours(spec, tree, cards, light, seeds["tints"])
    observations["cardsGrown"] = len(cards)
    cards, light = cull_hidden(cards, light, g["cull"])
    if lod_level == 0:
        observations["crown"] = crown_ellipsoid([corner for card in cards for corner in card["corners"]])
    if lod_level == 1:
        cards = lod1_cards(cards, light, seeds["lod1"])
    atlas = twig_atlas()
    leaves = bpy.data.objects.new("crown_leaves", card_mesh(cards, leaf_material(atlas, twig_normals())))
    collection.objects.link(leaves)
    observations["cards"] = len(cards)
    if lod_level == 0:
        observations["skyThrough"] = sky_through(cards, mesh, atlas)
    objects = [bark_obj]
    shoots = [{"points": [n["p"] for n in tree["nodes"]], "weights": tree["weight"], "phases": tree["phase"]}]
    if lod_level < 2:
        objects.append(leaves)
    else:
        lod = runpy.run_path(inputs["lod"])
        # The hull draws as a grown crown's does, with the kit's bark atlas on its flat cell (its colour COLOR_0 alone),
        # never through the wood's bake, whose charts it has no place on.
        bark_image, bark_normals = bark_atlas(inputs["bark"], inputs["barkNormal"])
        # A simulated crown's clusters are its last shoots' chains (hundreds; the leader's runs through the whole
        # crown), so the hull's core is a ball per cell of the crown, the fullest cells, each reaching its neighbours.
        cell = LOD2_CELL * max(tree["envelope"].across, tree["envelope"].up)
        cells = {}
        for card in cards:
            centre = sum(card["corners"], Vector()) / len(card["corners"])
            cells.setdefault(tuple(int(math.floor(x / cell)) for x in centre), []).append(centre)
        clumps = sorted(((sum(c, Vector()) / len(c), cell * 0.75, 0.0, len(c)) for c in cells.values()),
                        key=lambda item: (-item[3], round(item[0].x, 3), round(item[0].y, 3), round(item[0].z, 3)))
        core = lod2_core(spec, tree, cards, collection, bark_material(bark_image, normals=bark_normals), [c[:3] for c in clumps])
        cards_read = lod["read_cards"](leaves)
        grey = lod["card_grey"](leaves)
        hull = dict(LOD2["hull"], hullTriangles=g["hull"])
        shell = lod["inflated_core"](cards_read, core, hull, collection)
        lod["colour_hull"](shell, cards_read, core, hull, grey)
        observations["hullTriangles"] = triangles(shell)
        lod["drop_hidden"](bark_obj, shell)
        for gone in (leaves, core):
            bpy.data.objects.remove(gone)
        objects.append(shell)
        owner, share = wood.owners(vertex_points(mesh))
    observations["barkTriangles"] = triangles(bark_obj)
    write_wood_wind(bark_obj, wood, owner, share, sim, tree)
    for obj in objects[1:]:
        if obj.name.startswith("crown_leaves"):
            write_card_wind(obj, wind_field(shoots))
        else:
            write_wind(obj, wind_field(shoots), "crown")
    if lod_level == 0:
        observations["collisionMesh"] = simulated_collision(sim, tree)
    return objects, observations


# -------------------------------------------------------------------------------------------------------------- build


def triangles(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def wind_field(branches):
    """Every branch point with its wind weight and phase, for the nearest-point lookups of ``write_wind``."""
    # A grown branch carries its points' own weights and phases; branches without the wind's hierarchy (a caller's
    # own stubs and roots) stay still.
    points = [(p, b["weights"][i], b["phases"][i]) if "weights" in b
              else (p, branch_weight(b, i / max(1, len(b["points"]) - 1)) if "wind" in b else 0.0, b.get("phase", 0.0))
              for b in branches for i, p in enumerate(b["points"])]
    tree = KDTree(len(points))
    for index, (p, _w, _phase) in enumerate(points):
        tree.insert(p, index)
    tree.balance()
    return tree, points


def write_wind(obj, field, role):
    """The ``_WIND`` attribute on every vertex of ``obj``: the nearest branch point's weight and phase; ``role`` is
    ``bark`` (that weight), ``crown`` (raised to at least ``LEAF_WIND``) or ``leaves`` (raised, and flutter 1).
    Blender keeps a QUATERNION attribute's four floats as written and exports it as a float VEC4."""
    tree, points = field
    values = []
    for v in obj.data.vertices:
        _co, index, _distance = tree.find(obj.matrix_world @ v.co)
        _p, weight, phase = points[index]
        if role != "bark":
            weight = LEAF_WIND + (1.0 - LEAF_WIND) * weight
        values += (weight, 1.0 if role == "leaves" else 0.0, phase, 0.0)
    attribute = obj.data.attributes.new("_WIND", "QUATERNION", "POINT")
    attribute.data.foreach_set("value", values)


def build(piece, spec, lod_level, collection, inputs, individual=1):
    """Build one individual (``spec``, ``individual_spec``'s) of a piece at one level into ``collection``; return its
    objects (bark first) and observations. A crowned piece is grown (``build_grown``); the bare snag keeps its
    random-walk skeleton."""
    if spec.get("grow"):
        return build_grown(piece, spec, lod_level, collection, inputs, individual)
    rng = random.Random(spec["seed"])
    branches = skeleton(spec, rng)
    # Fit the snag to its height: its tallest point.
    top = max(p.z for b in branches for p in b["points"])
    scale_tree(branches, [], (spec["height"] + BURY) / (top + BURY))
    bark_image, bark_normals = bark_atlas(inputs["bark"], inputs["barkNormal"])
    bark_mat = bark_material(bark_image, normals=bark_normals)
    observations = {"recipe": RECIPE, "piece": piece, "individual": individual, "level": lod_level, "seed": spec["seed"],
                    "height": round(spec["height"], 3), "branches": len(branches)}
    if lod_level == 0:
        bark = bark_mesh(spec, branches, 1.0, 1.0, 0.0, 99, random.Random(spec["seed"] + 1))
    else:
        p = BARE_LODS[lod_level]
        bark = bark_mesh(spec, branches, p["sides"], p["rings"], p["minRadius"], p.get("maxLevel", 99), random.Random(spec["seed"] + 1))
    bark.materials.append(bark_mat)
    bark_obj = bpy.data.objects.new(piece, bark)
    collection.objects.link(bark_obj)
    observations["barkTriangles"] = triangles(bark_obj)
    # The wind's hierarchy on every level's every vertex (#987), from the scaled skeleton.
    write_wind(bark_obj, wind_field(branches), "bark")
    if lod_level == 0:
        observations["collisionMesh"] = collision_mesh(branches)
    return [bark_obj], observations


def pack_wind(path):
    """Store ``_WIND`` as normalized UNSIGNED_BYTE VEC4, its contract, a quarter of the float VEC4 Blender exports: the
    binary chunk is laid out again view by view (Blender writes one view per accessor), the wind's views packed."""
    data = open(path, "rb").read()
    json_length = struct.unpack_from("<I", data, 12)[0]
    gltf = json.loads(data[20:20 + json_length])
    binary_start = 20 + json_length + 8
    binary = data[binary_start:binary_start + struct.unpack_from("<I", data, 20 + json_length)[0]]
    packed_views = {}
    for mesh in gltf["meshes"]:
        for primitive in mesh["primitives"]:
            index = primitive["attributes"].get("_WIND")
            accessor = None if index is None else gltf["accessors"][index]
            if accessor is None or accessor["componentType"] != 5126:
                continue
            view = gltf["bufferViews"][accessor["bufferView"]]
            # Only a view of its own and not interleaved (as Blender writes it); else it stays float.
            if "byteStride" in view or sum(a.get("bufferView") == accessor["bufferView"] for a in gltf["accessors"]) != 1:
                continue
            start = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
            floats = struct.unpack_from(f"<{4 * accessor['count']}f", binary, start)
            packed_views[accessor["bufferView"]] = bytes(max(0, min(255, round(value * 255))) for value in floats)
            accessor.update(byteOffset=0, componentType=5121, normalized=True)
            accessor.pop("min", None)
            accessor.pop("max", None)
    if not packed_views:
        return
    out = bytearray()
    for index, view in enumerate(gltf["bufferViews"]):
        chunk = packed_views.get(index)
        if chunk is None:
            chunk = binary[view.get("byteOffset", 0):view.get("byteOffset", 0) + view["byteLength"]]
        while len(out) % 4:
            out.append(0)
        view["byteOffset"], view["byteLength"] = len(out), len(chunk)
        out += chunk
    while len(out) % 4:
        out.append(0)
    gltf["buffers"][0]["byteLength"] = len(out)
    text = json.dumps(gltf, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    total = 12 + 8 + len(text) + 8 + len(out)
    with open(path, "wb") as handle:
        handle.write(struct.pack("<4sII", b"glTF", 2, total))
        handle.write(struct.pack("<I4s", len(text), b"JSON") + text)
        handle.write(struct.pack("<I4s", len(out), b"BIN\x00") + bytes(out))


def repair_tangents(path):
    """Give every vertex of the GLB at ``path`` a unit ``TANGENT`` (#1023). MikkTSpace orthogonalises a vertex's tangent
    against its normal, and a card's normal is bent towards the crown's (``card_normals``), so where it happens to lie
    along the card's U the tangent comes out zero, which glTF forbids. Such a vertex takes its own triangles' U
    direction (or, if that is its normal too, their V turned a quarter about it) made perpendicular to its normal, with
    the exporter's handedness; every other tangent is left as written, bit for bit."""
    data = bytearray(open(path, "rb").read())
    json_length = struct.unpack_from("<I", data, 12)[0]
    gltf = json.loads(data[20:20 + json_length])
    binary_start = 20 + json_length + 8

    def view(index, width, fmt):
        accessor = gltf["accessors"][index]
        buffer_view = gltf["bufferViews"][accessor["bufferView"]]
        if "byteStride" in buffer_view:
            raise ValueError("repair_tangents reads tightly packed accessors only")
        start = binary_start + buffer_view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
        count = accessor["count"]
        return start, [struct.unpack_from(f"<{width}{fmt}", data, start + k * width * struct.calcsize(fmt)) for k in range(count)]

    repaired = 0
    for mesh in gltf["meshes"]:
        for primitive in mesh["primitives"]:
            attributes = primitive["attributes"]
            if "TANGENT" not in attributes:
                continue
            start, tangents = view(attributes["TANGENT"], 4, "f")
            bad = [k for k, t in enumerate(tangents) if not 0.99 < math.sqrt(t[0] ** 2 + t[1] ** 2 + t[2] ** 2) < 1.01]
            if not bad:
                continue
            _s, positions = view(attributes["POSITION"], 3, "f")
            _s, normals = view(attributes["NORMAL"], 3, "f")
            _s, uvs = view(attributes["TEXCOORD_0"], 2, "f")
            kind = {5121: "B", 5123: "H", 5125: "I"}[gltf["accessors"][primitive["indices"]]["componentType"]]
            _s, flat = view(primitive["indices"], 1, kind)
            corners = [flat[k][0] for k in range(len(flat))]
            wanted = set(bad)
            du, dv = {k: Vector() for k in bad}, {k: Vector() for k in bad}
            for f in range(0, len(corners), 3):
                tri = corners[f:f + 3]
                if wanted.isdisjoint(tri):
                    continue
                p0, p1, p2 = (Vector(positions[i]) for i in tri)
                (s0, t0), (s1, t1), (s2, t2) = (uvs[i] for i in tri)
                e1, e2 = p1 - p0, p2 - p0
                a1, b1, a2, b2 = s1 - s0, t1 - t0, s2 - s0, t2 - t0
                det = a1 * b2 - a2 * b1
                if abs(det) < 1e-12:
                    continue
                for i in tri:
                    if i in wanted:
                        du[i] += (e1 * b2 - e2 * b1) / det
                        dv[i] += (e2 * a1 - e1 * a2) / det
            for k in bad:
                n = Vector(normals[k]).normalized()
                t = du[k] - n * n.dot(du[k])
                if t.length < 1e-6:
                    t = dv[k].cross(n) if dv[k].length > 1e-9 else perpendicular(n)
                    t = t - n * n.dot(t)
                t.normalize()
                # The exporter's handedness: the bitangent runs up the image, against glTF's V.
                w = -1.0 if n.cross(t).dot(dv[k]) >= 0 else 1.0
                struct.pack_into("<4f", data, start + k * 16, t.x, t.y, t.z, w)
                repaired += 1
    if repaired:
        with open(path, "wb") as handle:
            handle.write(data)
    return repaired


def triangulate(obj):
    """Split every face of ``obj`` into triangles, as the glTF exporter does (quads along their first diagonal, polygons
    by ear clipping): Blender computes the exported MikkTSpace tangents (#1023) on triangles and quads only, and the
    cards are hexagons. Every attribute (``Col``, ``_WIND``, the UVs) carries over."""
    modifier = obj.modifiers.new("triangulate", "TRIANGULATE")
    modifier.quad_method = "FIXED"
    modifier.ngon_method = "CLIP"
    with bpy.context.temp_override(object=obj, active_object=obj):
        bpy.ops.object.modifier_apply(modifier=modifier.name)


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    piece = arguments["piece"]
    species = read_piece(inputs["species"], FAMILY, MANIFEST_VERSION, FORMS, piece)
    if "level" in arguments and arguments["level"] not in species["levels"]:
        raise ValueError(f"greyhaven trees: {piece} builds levels {', '.join(map(str, species['levels']))}, not {arguments['level']}")
    simulated = species["form"] == "simulated"
    if arguments["schemaVersion"] == 1 and simulated != ("growth" in set(inputs)):
        raise ValueError(f"greyhaven trees: {piece} is a {species['form']} piece; a simulated piece, and only one, takes growth and wood")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    if arguments.get("stage") == "wood":
        return generate_wood(output_path, arguments, inputs, species)
    if arguments.get("stage") == "game":
        return generate_game_wood(output_path, arguments, inputs, species)
    if arguments["schemaVersion"] == 2 and arguments["component"] != "assembly":
        return generate_component(output_path, arguments, inputs, species)
    if arguments["schemaVersion"] == 2:
        objects, observations = assemble_component(arguments, bpy.context.scene.collection, inputs, species)
    else:
        individual = arguments.get("individual", 1)
        spec, variation, seed_step = tree_spec(species)
        if "triangleBudget" in arguments:
            spec["triangleBudget"] = arguments["triangleBudget"]
        if simulated:
            spec = simulated_individual(spec, individual, variation, seed_step)
            objects, observations = build_simulated(piece, spec, arguments["level"], bpy.context.scene.collection, inputs, individual)
        else:
            spec = individual_spec(spec, individual, variation, seed_step)
            objects, observations = build(piece, spec, arguments["level"], bpy.context.scene.collection, inputs, individual)
    result = objects[0]
    if len(objects) > 1:
        bpy.ops.object.select_all(action="DESELECT")
        for obj in objects:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = result
        with bpy.context.temp_override(active_object=result, selected_editable_objects=objects):
            bpy.ops.object.join()
    result.name = piece
    colours = result.data.color_attributes
    colours.active_color = colours["Col"]
    colours.render_color_index = colours.active_color_index
    observations["triangles"] = triangles(result)
    triangulate(result)
    bpy.ops.object.select_all(action="DESELECT")
    result.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=True, export_vertex_color="ACTIVE",
        export_all_vertex_colors=False, export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False, export_attributes=True)
    pack_wind(output_path)
    repair_tangents(output_path)
    return observations
