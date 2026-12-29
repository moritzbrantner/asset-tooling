"""Greyhaven old growth for mmorpg (docs/greyhaven-old-growth.md, #974): ancient hero trees with buttress roots, exposed
roots, mossy stones, pebbles, mossy branches and two fern species for the floor of the Greyhaven woods.

The recipe reuses its siblings rather than copying them. The declared inputs are:

* ``trees``: ``greyhaven_trees.py``. Its MTree skeleton from branch levels, clump crown (metaball core and surface sampling),
  tileable noise, colour helpers, furrowed and beech bark cells and trunk collision tube;
* ``pines``: ``greyhaven_pines.py``. Its flaky bark cell (the yew) and silver dead-wood cell (the branches);
* ``deadwood``: ``greyhaven_deadwood.py``. Its moss painting (a ragged, wandering moss cover over coloured wood),
  scan helpers and colour conversions, so the moss matches the deadwood and ``moss`` kits;
* ``moss``: ``moss.py``, which ``deadwood``'s moss grading reads;
* ``lod``: ``nature_lod.py``, for the trees' far levels (card thinning, the inflated core hull and its colour);
* ``mtree``: ``mtree_tree.py``, the kits' adapter to MTree, and ``mtreeArchive``, the pinned MTree release: the trees
  grow with it (docs/trees.md);
* ``bark``: the catalogued CC0 Quaternius ``Bark_NormalTree`` image (the furrowed cells);
* ``mossColour``: the catalogued CC0 Poly Haven ``mossy_rock`` colour map;
* ``stone``: the catalogued CC0 Poly Haven ``rock_boulder_dry`` colour map (stones and pebbles).

Two materials, both painted in colour (the owner asked for textures, not flat colours):

* ``Greyhaven_Old_Growth_Bark``, opaque: oak, beech and yew bark, mossy root and branch bark, a mossy stone, pebbles
  and a flat white cell for the crown cores and far hulls. ``COLOR_0`` only shades it (darker at the ground and in
  the buttress hollows) and colours the cores and hulls on the flat cell;
* ``Greyhaven_Old_Growth_Foliage``, cut-out, double-sided: oak and beech leaf clusters, yew sprigs, polypody fronds
  and hart's-tongue fronds. The colour is in the texture; ``COLOR_0`` is a mild per-card brightness (0.82 to 1).

Foliage follows render-engine's Phase 1 card conventions: **wind weights in ``COLOR_1``** (render-engine #273's
vertex-colour layout: red the branch weight, green the leaf flutter weight, blue the phase), so ``COLOR_0`` stays a
valid tint in every glTF viewer; **authored normals** that lean up and out, the same on both faces (#278's ``keep``
mode); and an **anti-aliased alpha** with colour bled into the transparent texels, for alpha-to-coverage (#276) and
the plain 0.5 cut-out alike.

``level`` picks the level of detail, built from the same seed in the same frame. Trees: ``1`` keeps 30 % of the
cards (grown to keep the coverage) and rebuilds the bark with half the sides and rings; ``2`` replaces cards and
core with ``nature_lod.py``'s coloured hull and keeps trunk, buttresses and limbs; ``3`` a coarser hull and the trunk
alone. Roots, stones and branches thin their sides and rings (stones decimate); the walk-through scatter (ferns,
pebbles) has only ``1``.

The arguments are ``piece`` and ``level``. Blender coordinates are Z up; the GLB is exported +Y up. Everything is
seeded (``random.Random`` and ``numpy.random.RandomState``).
"""
import math
import random
import runpy

import bmesh
import bpy
import numpy
from mathutils import Color, Vector, noise
from mathutils.bvhtree import BVHTree

RECIPE = "greyhaven-old-growth-v1"
BARK_MATERIAL = "Greyhaven_Old_Growth_Bark"
FOLIAGE_MATERIAL = "Greyhaven_Old_Growth_Foliage"
INPUTS = {"trees", "pines", "deadwood", "moss", "lod", "mtree", "mtreeArchive", "bark", "mossColour", "stone"}
COLOUR = "Col"  # COLOR_0
# The wind weights travel as two extra UV maps, TEXCOORD_1 (branch, 1 - flutter after glTF's v flip) and TEXCOORD_2
# (phase, unused): Blender's exporter cannot write a second colour attribute next to an active one (its "all vertex
# colours" path replaces COLOR_0 with white). The kit build packs them into COLOR_1 and drops them.
WIND_UVS = ("WindA", "WindB")

# The opaque atlas: 4 x 2 cells of 512 px, each with a 16 px gutter of its own wrapped content. Row 0 is the bottom.
BARK_ATLAS = (2048, 1024)
BARK_CELL = 512
BARK_GUTTER = 16
BARK_CELLS = ("oak", "beech", "yew", "root", "branch", "stone", "pebble", "flat")
CELL_METRES = {"oak": 1.8, "beech": 2.0, "yew": 1.5, "root": 0.9, "branch": 0.5}  # metres of bark one cell repeat covers
# The cut-out atlas, 1024 px square: two rows of 256 px cells at the bottom, four 256 x 512 px frond cells above.
FOLIAGE_ATLAS = 1024
FOLIAGE_GUTTER = 8
SMALL_CELLS = ["oak-1", "oak-2", "beech-1", "beech-2", "yew-1", "yew-2", "polypody-1", "polypody-2"]
TALL_CELLS = ["tongue-1", "tongue-2", "tongue-3", "tongue-4"]
SUPERSAMPLE = 2  # foliage cells are painted this much larger and box-filtered down, for an anti-aliased alpha
BLEED = 12  # texels of colour bled into the transparent ones, so mips and alpha-to-coverage never fringe

# Painted colours (sRGB). Bark tints multiply a greyscale cell; leaves and fronds ramp from shade to sun.
BARK = {
    "oak": {"tint": "#8a7d6e", "lichen": "#7c856a", "lichenShare": 0.12},
    "beech": {"tint": "#8a8983", "algae": "#5d6b47", "algaeShare": 0.3},
    "yew": {"tint": "#77513f", "grey": "#7d7670", "greyShare": 0.35},
    "root": {"tint": "#5b5249"},
    "branch": {"tint": "#6c6359"},
    "stone": {"tint": "#8b877f"},
}
LEAVES = {
    "oak": {"count": 30, "length": 0.3, "width": 0.42, "outline": "lobed",
            "ramp": [("#253d17", "#56702a", "#8a9a3f"), ("#1c3214", "#3f5a22", "#68803a")]},
    "beech": {"count": 34, "length": 0.26, "width": 0.4, "outline": "plain",
              "ramp": [("#23421a", "#5a8030", "#9cb047"), ("#1a3615", "#3c6226", "#6c8c38")]},
}
YEW = {"sprigs": 7, "needles": 26, "ramp": [("#132a17", "#25432a", "#4d6c3a"), ("#0f2414", "#1d3a22", "#3b5a31")]}
POLYPODY = {"pairs": 13, "ramp": [("#2b4a1f", "#4f7a2c", "#86a447"), ("#2a431d", "#47692a", "#768f3d")]}
TONGUE = {
    "tongue-1": {"ramp": ("#2f5a1c", "#5f8e2a", "#93b843"), "brown": 0.0, "width": 0.4},
    "tongue-2": {"ramp": ("#2a5219", "#557f27", "#84a83d"), "brown": 0.0, "width": 0.36},
    "tongue-3": {"ramp": ("#4a5a22", "#7a8034", "#a59a4c"), "brown": 0.35, "width": 0.38},  # an older, yellowing frond
    "tongue-4": {"ramp": ("#3a6620", "#6d9c30", "#a6c94d"), "brown": 0.0, "width": 0.3},  # a young one, lighter
}

# Per tree, in greyhaven_trees.py's skeleton format (see its ``PIECES``), plus: ``lobes`` (count, depth, fade height m)
# fluting the trunk, ``buttress`` roots (count, length m, radius share of the trunk's, flange height share, how high
# the trunk flares into them m), ``burls`` (count, size share of the radius), the bark cell and the crown palette.
def level(count, span, angle, length, radius, bend, lift, sides, segs):
    return {"count": count, "span": span, "angle": angle, "length": length, "radius": radius, "bend": bend, "lift": lift, "sides": sides, "segs": segs}


TREES = {
    "ancient-oak": {
        "height": 17.0, "trunk": (4.2, 1.05, 0.06, 0.14, 16, 8), "leader": False, "seed": 9741,
        "levels": [level(6, (0.7, 1.0), (40, 66), (1.7, 2.1), 0.6, 0.3, 0.1, 11, 5),
                   level(3, (0.3, 1.0), (30, 58), (0.42, 0.56), 0.52, 0.34, 0.14, 7, 3),
                   level(2, (0.45, 1.0), (28, 52), (0.38, 0.5), 0.5, 0.38, 0.16, 4, 2)],
        "crown": {"fill": 18, "along": 0.5, "leaderFrom": 1.0, "clump": 1.85, "card": 1.3, "cards": 1500, "under": 180, "core": 440, "leaf": "oak", "inset": 0.26,
                  "shade": "#18300f", "core_colour": "#16290e"},
        "bark": "oak", "lobes": (5, 0.16, 2.2), "buttress": (7, (1.4, 2.2), 0.5, 1.9, 1.3), "burls": (7, 0.28),
    },
    "ancient-beech": {
        "height": 26.0, "trunk": (7.0, 1.0, 0.02, 0.05, 16, 9), "leader": False, "seed": 9742,
        "levels": [level(5, (0.84, 1.0), (22, 40), (1.2, 1.4), 0.72, 0.2, 0.05, 11, 5),
                   level(3, (0.3, 1.0), (28, 50), (0.42, 0.54), 0.5, 0.24, 0.08, 7, 3),
                   level(2, (0.4, 1.0), (30, 50), (0.36, 0.48), 0.5, 0.3, 0.1, 4, 2)],
        "crown": {"fill": 32, "along": 0.34, "leaderFrom": 1.0, "clump": 2.3, "card": 1.35, "cards": 1600, "under": 160, "core": 440, "leaf": "beech", "inset": 0.26,
                  "shade": "#17320f", "core_colour": "#142c0e"},
        "bark": "beech", "lobes": (6, 0.08, 3.5), "buttress": (6, (1.3, 2.0), 0.5, 2.6, 2.8), "burls": (0, 0.0),
    },
    "ancient-yew": {
        "height": 13.0, "trunk": (1.6, 2.0, 0.04, 0.1, 16, 5), "leader": False, "seed": 9743,
        "levels": [level(5, (0.55, 1.0), (12, 34), (4.0, 4.8), 0.62, 0.14, 0.12, 11, 5),
                   level(4, (0.25, 1.0), (40, 66), (0.32, 0.42), 0.5, 0.3, -0.02, 6, 3),
                   level(2, (0.4, 1.0), (35, 60), (0.4, 0.5), 0.5, 0.36, 0.0, 4, 2)],
        "crown": {"fill": 46, "along": 0.12, "leaderFrom": 1.0, "clump": 1.7, "card": 1.05, "cards": 1800, "under": 200, "core": 460, "leaf": "yew", "inset": 0.2,
                  "shade": "#0e1f10", "core_colour": "#0c1a0e"},
        "bark": "yew", "lobes": (7, 0.3, 4.0), "buttress": (5, (1.0, 1.6), 0.4, 1.4, 0.9), "burls": (5, 0.22),
    },
}
TREE_PIECES = tuple(TREES)
BURY = 0.3  # metres of trunk below the ground
# Levels: share of cards kept and their growth; share of tube sides and rings; thinnest branch kept (m radius);
# deepest branch level kept; the hull's triangles. Each level has at most half the triangles of the one before.
TREE_LODS = {
    1: {"keep": 0.3, "grow": 0.92, "sides": 0.5, "rings": 0.5, "minRadius": 0.05, "maxLevel": 99},
    2: {"sides": 0.4, "rings": 0.5, "minRadius": 0.12, "maxLevel": 1, "buttress": 0.5,
        "hull": {"inflate": 1.0, "fit": 0.9, "hullTriangles": 520, "neighbours": 8, "coreShare": 0.35, "gain": 0.9, "underside": 0.6}},
    3: {"sides": 0.3, "rings": 0.34, "minRadius": 0.3, "maxLevel": 0, "buttress": 0.0,
        "hull": {"inflate": 1.0, "fit": 0.9, "hullTriangles": 240, "neighbours": 8, "coreShare": 0.35, "gain": 0.9, "underside": 0.6}},
}
KEY_LIGHT = Vector((0.35, -0.45, 0.82)).normalized()
# The drawn crown core (levels 0 and 1) is open underneath (#1114): faces whose normal points further down than this
# are left out, so from under a crown the culled inside lets the limbs, the cards above and the sky show, not a dark
# mass. Each crown's ``under`` cards cover that underside instead. The far hulls inflate the whole, closed core.
CORE_OPEN = -0.1

# Ground pieces. Roots run over the ground (``rise`` the most they lift, ``flat`` their cross-section's height over
# width); ``ring`` is the inner radius the trunk-base roots leave free for a trunk.
# A stone's ``lods`` are its decimate ratios per level.
ROOTS = {
    "roots-trunk-ring": {"seed": 9751, "count": 7, "ring": 0.5, "reach": (1.6, 2.7), "radius": (0.11, 0.17), "rise": 0.16, "flat": 0.72, "forks": 4},
    "roots-sprawl": {"seed": 9752, "count": 3, "reach": (3.2, 4.6), "radius": (0.11, 0.17), "rise": 0.12, "flat": 0.75, "forks": 3},
    "roots-over-stone": {"seed": 9753, "count": 4, "reach": (2.5, 2.9), "radius": (0.08, 0.13), "rise": 0.08, "flat": 0.8, "forks": 0,
                         "stone": {"size": (1.4, 1.1, 1.0), "sink": 0.3, "rough": 0.2, "lods": {1: 0.45, 2: 0.22, 3: 0.1}}},
}
STONES = {"seed": 9754, "stones": [(0.5, 0.38, 0.33), (0.36, 0.3, 0.26), (0.24, 0.2, 0.19), (0.17, 0.14, 0.13), (0.12, 0.1, 0.09)], "sink": 0.32, "rough": 0.14,
          "lods": {1: 0.42, 2: 0.2, 3: 0.09}}
PEBBLES = {"seed": 9755, "count": 42, "span": (1.6, 1.0), "size": (0.035, 0.12), "lod1": {"keep": 0.5, "grow": 1.2}}
BRANCHES = {"seed": 9756, "branches": [(2.9, 0.11, 4), (2.2, 0.085, 3), (1.6, 0.065, 2)]}
FERNS = {
    "fern-hartstongue": {"seed": 9761, "fronds": 16, "length": (0.38, 0.55), "width": 0.11, "rise": (52, 74), "droop": 0.2, "segs": 5, "spread": 0.12, "patch": 0.0},
    "fern-hartstongue-small": {"seed": 9762, "fronds": 10, "length": (0.2, 0.3), "width": 0.075, "rise": (42, 66), "droop": 0.2, "segs": 4, "spread": 0.06, "patch": 0.0},
    "fern-polypody": {"seed": 9763, "fronds": 22, "length": (0.18, 0.32), "width": 0.15, "rise": (60, 82), "droop": 0.18, "segs": 3, "spread": 0.05, "patch": (1.0, 0.55)},
}
SCATTER_LOD1 = {"keep": 0.5, "grow": 1.8, "segs": 2}  # ferns: the longer half of the fronds, widened, bent once
GROUND_DARK = (0.5, 0.45)  # COLOR_0 at the ground for ground pieces, and the height (m) by which it reaches 1
TRUNK_DARK = (0.66, 1.6)  # the same for the trees' bark
# The roots' and branches' two scatter levels: share of tube sides and rings, and whether forks and twigs stay.
TUBE_LODS = {0: {"sides": 1.0, "rings": 1.0, "forks": True}, 1: {"sides": 0.5, "rings": 0.5, "forks": False}}
PIECES = (*TREE_PIECES, *ROOTS, "boulder-mossy", "stones-mossy", "pebbles", "branches-mossy", *FERNS)
# Walk-through scatter (the kit standard's exception): ferns, pebbles, and the thin roots and branches, which are under a
# pixel wide where a chain would switch, so a silhouette there measures noise. Two levels, drawn to 60 m.
SCATTER = {"pebbles", *ROOTS, "branches-mossy", *FERNS}
HULL_DIRECTIONS = 48  # support directions of the boulder's convex-hull collision: at most 48 vertices, 92 triangles


def validate(p, inputs):
    if type(p) is not dict or set(p) != {"schemaVersion", "piece", "level"} or p["schemaVersion"] != 1:
        raise ValueError("greyhaven old growth requires exactly schemaVersion 1, piece and level")
    levels = (0, 1) if p["piece"] in SCATTER else (0, 1, 2, 3)
    if p["piece"] not in PIECES or p["level"] not in levels:
        raise ValueError(f"greyhaven old growth: piece in {sorted(PIECES)}, level in {levels} for that piece")
    if set(inputs) != INPUTS:
        raise ValueError(f"greyhaven old growth takes exactly the declared inputs {', '.join(sorted(INPUTS))}")


# ----------------------------------------------------------------------------------------------------------- textures


def srgb_linear(hex_colour):
    channels = numpy.array([int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    return numpy.where(channels <= 0.04045, channels / 12.92, ((channels + 0.055) / 1.055) ** 2.4)


def ramp(colours, t):
    """A three-stop colour ramp (sRGB hex, mixed in linear light) over ``t`` in 0..1 (any array shape)."""
    a, b, c = (srgb_linear(h) for h in colours)
    t = numpy.clip(t, 0, 1)[..., None]
    low = a + (b - a) * numpy.clip(t * 2, 0, 1)
    return numpy.where(t < 0.5, low, b + (c - b) * numpy.clip(t * 2 - 1, 0, 1))


def load_scan(path, n, deadwood):
    """A colour scan in linear light, tileable, resampled to ``n`` px and divided by its mean."""
    image = bpy.data.images.load(path, check_existing=False)
    width, height = image.size
    data = numpy.empty(width * height * 4, dtype=numpy.float32)
    image.pixels.foreach_get(data)
    bpy.data.images.remove(image)
    rgb = deadwood["to_linear"](data.reshape(height, width, 4)[:, :, :3].astype(numpy.float64))
    side = min(width, height)
    shrink = max(1, side // n)
    small = rgb[:n * shrink, :n * shrink].reshape(n, shrink, n, shrink, 3).mean(axis=(1, 3))
    return deadwood["seamless"](small / small.reshape(-1, 3).mean(axis=0))


def bark_cells(mods, inputs, inner):
    """Every opaque cell in linear RGB: coloured bark (moss on the root and branch cells), stone and pebbles."""
    trees, pines, deadwood, moss = mods["trees"], mods["pines"], mods["deadwood"], mods["moss"]
    rng = numpy.random.RandomState(9740)
    scan = deadwood["moss_scan"](moss, inputs["mossColour"])
    stone = load_scan(inputs["stone"], inner, deadwood)
    # The source bark does not tile along the trunk: cross-fade it with its half-shifted copy, so a trunk's repeats
    # show no seam (the root and branch cells derive from it too).
    furrowed = deadwood["seamless"](trees["furrowed_cell"](inputs["bark"], inner))
    grey = deadwood["grey_linear"]
    noise_field = trees["periodic_noise"]
    u = (numpy.arange(inner) + 0.5) / inner
    v = u[:, None]

    oak = grey(furrowed) * srgb_linear(BARK["oak"]["tint"])
    lichen = (noise_field(inner, (60, 60), rng) > 1 - BARK["oak"]["lichenShare"]) & (furrowed > furrowed.mean())
    oak = numpy.where(lichen[..., None], oak * 0.45 + srgb_linear(BARK["oak"]["lichen"]) * 0.55 * grey(furrowed) / grey(furrowed).mean(), oak)

    beech_grey = trees["beech_cell"](inner, rng)
    beech = grey(beech_grey) * srgb_linear(BARK["beech"]["tint"])
    algae = deadwood["smooth"](1 - BARK["beech"]["algaeShare"] - 0.1, 1 - BARK["beech"]["algaeShare"] + 0.1, noise_field(inner, (90, 45), rng))
    beech = beech * (1 - 0.6 * algae[..., None]) + srgb_linear(BARK["beech"]["algae"]) * 0.6 * algae[..., None] * grey(beech_grey) / grey(beech_grey).mean()

    flaky = pines["flaky_cell"](trees, inner, rng)
    yew = grey(flaky) * srgb_linear(BARK["yew"]["tint"])
    patches = deadwood["smooth"](0.6, 0.7, noise_field(inner, (50, 70), rng))[..., None]
    yew = yew * (1 - patches) + grey(flaky) * srgb_linear(BARK["yew"]["grey"]) * patches

    def banded(wood, band, seed, metres):
        base = numpy.broadcast_to(band - numpy.abs(u - 0.5)[None, :], (inner, inner))
        cover = deadwood["moss_cover"](trees, inner, rng, base, 0.1, 0.06)
        return deadwood["mossed"](trees, moss, scan, wood, cover, inner, metres, (0.13 * seed, 0.29 * seed), rng)

    root_grey = 0.75 + (furrowed - 0.75) * 0.6  # a root's bark: the oak's furrows, softer
    root = banded(grey(root_grey) * srgb_linear(BARK["root"]["tint"]), 0.07, 21, CELL_METRES["root"])
    silver = pines["deadwood_cell"](trees, inner, rng)
    branch = banded(grey(0.5 * silver + 0.5 * root_grey) * srgb_linear(BARK["branch"]["tint"]), 0.11, 22, CELL_METRES["branch"])

    # The stone: v from the buried foot (0) to the top (1); moss over the top, creeping lower on one side.
    grey_stone = stone @ numpy.array([0.2126, 0.7152, 0.0722])
    rock = (grey_stone[..., None] * 0.75 + stone * 0.25) * srgb_linear(BARK["stone"]["tint"])
    base = numpy.broadcast_to(v - 0.58 + 0.08 * numpy.cos(u * math.tau)[None, :], (inner, inner)).copy()
    cover = deadwood["moss_cover"](trees, inner, rng, base, 0.2, 0.08)
    rock = rock * (0.6 + 0.4 * deadwood["smooth"](0.0, 0.3, v))  # damp and dark at the foot
    rock = deadwood["mossed"](trees, moss, scan, rock, cover, inner, 1.6, (0.31, 0.77), rng)

    # Pebbles: the stone scan in a few river-stone tints, a pebble maps to a small square of it.
    tints = numpy.array([srgb_linear(h) for h in ("#5e5850", "#4f4b46", "#6d655a", "#57524c", "#6a5e50")])
    pick = (noise_field(inner, (18, 18), rng) * len(tints) * 0.999).astype(int)
    pebble = (0.8 + 0.2 * grey_stone[..., None] + 0.1 * (stone - 1)) * tints[pick]  # the scan only roughens the tint

    return {"oak": oak, "beech": beech, "yew": yew, "root": root, "branch": branch, "stone": rock, "pebble": pebble,
            "flat": numpy.ones((inner, inner, 3))}


def bark_atlas(mods, inputs):
    width, height = BARK_ATLAS
    inner = BARK_CELL - 2 * BARK_GUTTER
    cells = bark_cells(mods, inputs, inner)
    pixels = numpy.ones((height, width, 4), dtype=numpy.float32)
    to_srgb = mods["deadwood"]["to_srgb"]
    for index, name in enumerate(BARK_CELLS):
        row, col = divmod(index, 4)
        tile = numpy.pad(to_srgb(cells[name]), ((BARK_GUTTER, BARK_GUTTER), (BARK_GUTTER, BARK_GUTTER), (0, 0)), mode="wrap")
        pixels[row * BARK_CELL:(row + 1) * BARK_CELL, col * BARK_CELL:(col + 1) * BARK_CELL, :3] = tile
    image = bpy.data.images.new("greyhaven-old-growth-bark", width, height, alpha=False)
    image.pixels.foreach_set(pixels.ravel())
    image.file_format = "PNG"
    image.pack()
    return image


def bark_uv(cell, u, v):
    """Map ``u``, ``v`` in 0..1 into the named opaque cell, inside its gutter."""
    row, col = divmod(BARK_CELLS.index(cell), 4)
    width, height = BARK_ATLAS
    inner = BARK_CELL - 2 * BARK_GUTTER
    return ((col * BARK_CELL + BARK_GUTTER + u * inner) / width, (row * BARK_CELL + BARK_GUTTER + v * inner) / height)


def box(a, k):
    """Box-filter a 2D or 3D array down by ``k``."""
    h, w = a.shape[0] // k, a.shape[1] // k
    return a[:h * k, :w * k].reshape(h, k, w, k, *a.shape[2:]).mean(axis=(1, 3))


def bleed(rgb, alpha, steps):
    """Fill transparent texels with the mean colour of their opaque neighbours, ``steps`` rings out, then the rest
    with the cell's mean, so neither mips nor alpha-to-coverage fringe the cut-out edge."""
    filled = alpha > 0.5
    rgb = rgb.copy()
    for _ in range(steps):
        total = numpy.zeros_like(rgb)
        count = numpy.zeros(alpha.shape)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, -1), (1, -1), (-1, 1)):
            shifted = numpy.roll(numpy.roll(filled, dy, 0), dx, 1)
            total += numpy.roll(numpy.roll(rgb * filled[..., None], dy, 0), dx, 1)
            count += shifted
        grow = (~filled) & (count > 0)
        rgb[grow] = total[grow] / count[grow][:, None]
        filled = filled | grow
    if filled.any():
        rgb[~filled] = rgb[filled].mean(axis=0)
    return rgb


def stamp_line(tone, alpha, x0, y0, x1, y1, width, value, xs, ys):
    """Paint a capsule from (x0, y0) to (x1, y1) of half-width ``width`` (cell units) into ``tone`` and ``alpha``."""
    dx, dy = x1 - x0, y1 - y0
    length2 = max(1e-9, dx * dx + dy * dy)
    t = numpy.clip(((xs - x0) * dx + (ys - y0) * dy) / length2, 0, 1)
    d = numpy.hypot(xs - (x0 + t * dx), ys - (y0 + t * dy))
    mask = d < width
    tone[mask] = value if numpy.isscalar(value) else value[mask]
    alpha[mask] = 1.0
    return mask


def paint_yew(n, rng):
    """Yew sprigs radiating from the middle: a twig with two flat rows of short, dark, curved needles."""
    tone, alpha = numpy.zeros((n, n)), numpy.zeros((n, n))
    ys, xs = (numpy.mgrid[0:n, 0:n] + 0.5) / n
    for s in range(YEW["sprigs"]):
        angle = rng.uniform(0, math.tau)
        start = numpy.array([0.5, 0.5]) + rng.uniform(0.0, 0.12) * numpy.array([math.cos(angle + 2), math.sin(angle + 2)])
        length = rng.uniform(0.3, 0.44)
        direction = numpy.array([math.cos(angle), math.sin(angle)])
        side = numpy.array([-direction[1], direction[0]])
        curve = rng.uniform(-0.35, 0.35)
        shade = rng.uniform(0.35, 0.8)
        for k in range(YEW["needles"]):
            t = (k + 0.5) / YEW["needles"]
            bend = direction + side * curve * t
            at = start + bend * length * t
            for sign in (-1, 1):
                reach = 0.07 * (1 - 0.45 * t) * rng.uniform(0.85, 1.1)
                tip_dir = numpy.array(side) * sign * 0.85 + direction * 0.5
                tip = at + tip_dir / numpy.linalg.norm(tip_dir) * reach
                young = t > 0.7
                value = numpy.clip(shade + (0.3 if young else 0.0) + rng.uniform(-0.08, 0.08) + 0.15 * (sign > 0), 0, 1)
                stamp_line(tone, alpha, at[0], at[1], tip[0], tip[1], 0.0085, value, xs, ys)
        end = start + (direction + side * curve) * length
        stamp_line(tone, alpha, start[0], start[1], end[0], end[1], 0.006, 0.12, xs, ys)
    return tone, alpha


def paint_polypody(n, rng):
    """One polypody frond, base at the bottom: a thin rachis with blunt, strap-like pinnae, longest low down."""
    tone, alpha = numpy.zeros((n, n)), numpy.zeros((n, n))
    ys, xs = (numpy.mgrid[0:n, 0:n] + 0.5) / n
    bend = rng.uniform(-0.08, 0.08)
    rachis = lambda t: (0.5 + bend * t * t, 0.04 + 0.92 * t)  # noqa: E731
    for k in range(POLYPODY["pairs"]):
        t = 0.1 + 0.86 * k / POLYPODY["pairs"]
        x, y = rachis(t)
        length = 0.4 * (1 - t) ** 0.65 * (0.75 + 0.25 * min(1.0, t * 6)) + 0.02
        for sign in (-1, 1):
            angle = math.radians(64 - 20 * t) * sign
            dx, dy = math.sin(angle) * length, math.cos(angle) * length * 0.55
            value = numpy.clip(0.45 + 0.35 * (1 - t) + rng.uniform(-0.1, 0.1) + (0.08 if sign > 0 else -0.05), 0, 1)
            mask = stamp_line(tone, alpha, x, y, x + dx, y + dy, 0.03 * (1 - 0.35 * t) + 0.008, value, xs, ys)
            # A pale midvein along each pinna.
            stamp_line(tone, alpha, x, y, x + dx * 0.9, y + dy * 0.9, 0.004, value * 0.75, xs, ys)
            del mask
    top = rachis(1.0)
    stamp_line(tone, alpha, 0.5, 0.0, top[0], top[1] - 0.02, 0.007, 0.25, xs, ys)
    return tone, alpha


def paint_tongue(w, h, spec, rng):
    """A hart's-tongue frond, base at the bottom: an undivided, wavy-edged strap from heart-shaped lobes to a blunt
    tip, a strong midrib and fine side veins. ``tone`` runs dark at the base to light at the tip, veins darker."""
    tone, alpha = numpy.zeros((h, w)), numpy.zeros((h, w))
    ys, xs = (numpy.mgrid[0:h, 0:w] + 0.5)
    v, x = ys / h, xs / w * 2 - 1  # v up the frond, x across it (-1..1)
    half = spec["width"] * 2
    phase = rng.uniform(0, math.tau)
    env = numpy.where(v < 0.12, 0.55 + 0.45 * numpy.sin(numpy.clip(v / 0.12, 0, 1) * math.pi / 2) + 0.25 * numpy.exp(-((v - 0.09) / 0.03) ** 2), 1.0)
    env = env * numpy.where(v > 0.62, numpy.sqrt(numpy.clip((1.0 - v) / 0.38, 0, 1)) * 0.9 + 0.1 * numpy.clip((0.98 - v) / 0.36, 0, 1), 1.0)
    edge = half * env * (1 + 0.07 * numpy.sin(v * 46 + phase) + 0.04 * numpy.sin(v * 17 + 2 * phase))
    blade = (numpy.abs(x) < edge) & (v > 0.06) & (v < 0.985)
    stipe = (numpy.abs(x) < 0.05) & (v <= 0.08)
    veins = 0.5 + 0.5 * numpy.sin((numpy.abs(x) * 60 - v * 140))
    shade = 0.25 + 0.6 * v ** 0.8 + 0.12 * (x > 0) - 0.12 * (numpy.abs(x) / numpy.maximum(edge, 1e-3)) ** 3
    shade = shade - 0.08 * (veins > 0.85)
    midrib = numpy.abs(x) < 0.035 + 0.02 * (1 - v)
    shade = numpy.where(midrib, shade * 0.7 + 0.18, shade)
    tone[blade] = numpy.clip(shade, 0, 1)[blade]
    alpha[blade] = 1.0
    tone[stipe] = -1.0  # the brown stipe, coloured below
    alpha[stipe] = 1.0
    return tone, alpha


def leaf_outline(u, shape):
    """The leaf's half width at ``u`` along it, as a share of its widest."""
    body = numpy.sin(math.pi * numpy.clip(u, 0, 1)) ** 0.8
    if shape == "lobed":
        return body * (0.68 + 0.32 * numpy.abs(numpy.sin(u * 9)))
    return body


def paint_leaves(tone, alpha, spec, rng):
    """A cluster of leaves radiating from the cell's middle into ``tone`` and ``alpha`` (one cell, coordinates 0..1)."""
    n = tone.shape[0]
    y, x = numpy.mgrid[0:n, 0:n] / n
    for _ in range(spec["count"]):
        a = rng.uniform(0, math.tau)
        reach = rng.uniform(0.05, 0.36)
        cx, cy = 0.5 + math.cos(a) * reach, 0.5 + math.sin(a) * reach
        turn = a + rng.uniform(-0.6, 0.6)
        length = spec["length"] * rng.uniform(0.8, 1.15)
        dx, dy = x - cx, y - cy
        u = (dx * math.cos(turn) + dy * math.sin(turn)) / length + 0.5
        v = -dx * math.sin(turn) + dy * math.cos(turn)
        mask = (u >= 0) & (u <= 1) & (numpy.abs(v) < spec["width"] * length * leaf_outline(u, spec["outline"]))
        shade = rng.uniform(0.62, 1.0)
        tone[mask] = (shade * numpy.where(v > 0, 1.0, 0.9) * numpy.where(numpy.abs(v) < 0.007, 0.72, 1.0))[mask]
        alpha[mask] = 1.0


def foliage_atlas(mods):
    """The cut-out atlas in colour, with an anti-aliased alpha; returns the image and each cell's mean opaque colour
    (linear), which colours the far hulls."""
    size = FOLIAGE_ATLAS
    small = size // 4
    pixels = numpy.zeros((size, size, 4), dtype=numpy.float32)
    means = {}
    to_srgb = mods["deadwood"]["to_srgb"]

    def put(name, rgb, alpha, y, x):
        h, w = alpha.shape
        rgb = bleed(rgb, alpha, BLEED)
        opaque = alpha > 0.5
        means[name] = tuple(float(c) for c in rgb[opaque].mean(axis=0)) if opaque.any() else (0.1, 0.2, 0.1)
        pixels[y:y + h, x:x + w, :3] = to_srgb(rgb)
        pixels[y:y + h, x:x + w, 3] = alpha

    inner = small - 2 * FOLIAGE_GUTTER
    big = inner * SUPERSAMPLE
    for index, name in enumerate(SMALL_CELLS):
        kind, variant = name.rsplit("-", 1)
        rng = numpy.random.RandomState(9770 + index)
        if kind in LEAVES:
            tone, alpha = numpy.full((big, big), 0.85), numpy.zeros((big, big))
            paint_leaves(tone, alpha, LEAVES[kind], rng)
            colours = LEAVES[kind]["ramp"][int(variant) - 1]
        elif kind == "yew":
            tone, alpha = paint_yew(big, rng)
            colours = YEW["ramp"][int(variant) - 1]
        else:
            tone, alpha = paint_polypody(big, rng)
            colours = POLYPODY["ramp"][int(variant) - 1]
        # A soft hue wander across the cluster, so no two leaves of a shade are the same colour.
        wander = mods["trees"]["periodic_noise"](big, (big / 6, big / 6), rng)
        rgb = ramp(colours, tone * (0.85 + 0.3 * wander))
        rgb, alpha = box(rgb * alpha[..., None], SUPERSAMPLE), box(alpha, SUPERSAMPLE)
        rgb = rgb / numpy.maximum(alpha, 1e-6)[..., None]
        row, col = divmod(index, 4)
        put(name, rgb, alpha, row * small + FOLIAGE_GUTTER, col * small + FOLIAGE_GUTTER)
    tall_w, tall_h = small - 2 * FOLIAGE_GUTTER, 2 * small - 2 * FOLIAGE_GUTTER
    for index, name in enumerate(TALL_CELLS):
        spec = TONGUE[name]
        rng = numpy.random.RandomState(9780 + index)
        tone, alpha = paint_tongue(tall_w * SUPERSAMPLE, tall_h * SUPERSAMPLE, spec, rng)
        rgb = ramp(spec["ramp"], tone)
        if spec["brown"]:
            # The older frond browns from its tip and margins.
            hh, ww = tone.shape
            v = ((numpy.arange(hh) + 0.5) / hh)[:, None]
            x = numpy.abs((numpy.arange(ww) + 0.5) / ww * 2 - 1)[None, :]
            brown = numpy.clip((v - 0.75) / 0.2 + (x - 0.55) * 1.5 * spec["brown"], 0, 1) * spec["brown"] * 2
            rgb = rgb * (1 - brown[..., None]) + srgb_linear("#6b5330") * brown[..., None]
        rgb[tone < 0] = srgb_linear("#3b2a1c")
        rgb, alpha = box(rgb * alpha[..., None], SUPERSAMPLE), box(alpha, SUPERSAMPLE)
        rgb = rgb / numpy.maximum(alpha, 1e-6)[..., None]
        put(name, rgb, alpha, 2 * small + FOLIAGE_GUTTER, index * small + FOLIAGE_GUTTER)
    # Gutters take each row's mean colour rather than black.
    empty = pixels[:, :, 3] == 0
    pixels[empty, :3] = pixels[~empty, :3].mean(axis=0)
    image = bpy.data.images.new("greyhaven-old-growth-foliage", size, size, alpha=True)
    image.pixels.foreach_set(pixels.ravel())
    image.file_format = "PNG"
    image.alpha_mode = "STRAIGHT"
    image.pack()
    return image, means


def foliage_uvs(name):
    """The four corner UVs (bottom left, bottom right, top right, top left) of a foliage cell, inside its gutter."""
    size, small, g = FOLIAGE_ATLAS, FOLIAGE_ATLAS // 4, FOLIAGE_GUTTER
    if name in SMALL_CELLS:
        row, col = divmod(SMALL_CELLS.index(name), 4)
        x0, y0, x1, y1 = col * small + g, row * small + g, (col + 1) * small - g, (row + 1) * small - g
    else:
        col = TALL_CELLS.index(name)
        x0, y0, x1, y1 = col * small + g, 2 * small + g, (col + 1) * small - g, size - g
    return [(x0 / size, y0 / size), (x1 / size, y0 / size), (x1 / size, y1 / size), (x0 / size, y1 / size)]


def bark_material(image):
    """The opaque atlas times COLOR_0."""
    mat = bpy.data.materials.new(BARK_MATERIAL)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    attr = nodes.new("ShaderNodeVertexColor")
    attr.layer_name = COLOUR
    mul = nodes.new("ShaderNodeMix")
    mul.data_type = "RGBA"
    mul.blend_type = "MULTIPLY"
    mul.inputs[0].default_value = 1.0
    links.new(tex.outputs["Color"], mul.inputs[6])
    links.new(attr.outputs["Color"], mul.inputs[7])
    links.new(mul.outputs[2], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.92
    bsdf.inputs["Metallic"].default_value = 0.0
    mat.use_backface_culling = True
    return mat


def foliage_material(image):
    """The coloured cut-out atlas times COLOR_0 (a mild brightness); Round(alpha) exports as glTF alphaMode MASK."""
    mat = bark_material(image)
    mat.name = FOLIAGE_MATERIAL
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    tex = next(n for n in nodes if n.type == "TEX_IMAGE")
    rnd = nodes.new("ShaderNodeMath")
    rnd.operation = "ROUND"
    links.new(tex.outputs["Alpha"], rnd.inputs[0])
    links.new(rnd.outputs[0], bsdf.inputs["Alpha"])
    bsdf.inputs["Roughness"].default_value = 0.85
    mat.use_backface_culling = False
    return mat


# -------------------------------------------------------------------------------------------------------------- meshes


def wind_layers(mesh):
    """The mesh's two wind UV maps (created empty if missing), with ``UVMap`` kept first and active."""
    layers = [mesh.uv_layers.get(name) or mesh.uv_layers.new(name=name, do_init=False) for name in WIND_UVS]
    base = mesh.uv_layers.get("UVMap")
    if base is not None:
        mesh.uv_layers.active = base
        base.active_render = True
    return layers


class Buffers:
    """Faces with per-corner UVs, COLOR_0 and (for foliage) COLOR_1 wind weights and custom normals."""

    def __init__(self):
        self.verts, self.faces, self.uvs, self.cols, self.wind, self.normals = [], [], [], [], [], []

    def face(self, corners, uvs, cols, wind=None, normals=None):
        base = len(self.verts)
        self.verts += [tuple(c) for c in corners]
        self.faces.append(tuple(range(base, base + len(corners))))
        self.uvs.append(uvs)
        self.cols.append(cols)
        self.wind.append(wind or [(0.0, 0.0, 0.0)] * len(corners))
        if normals is not None:
            self.normals += [tuple(n) for n in normals]

    def mesh(self, name, material, collection, shared=True):
        """The buffers as one object; ``shared`` welds coincident corners (tubes), cards keep their own corners."""
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.verts, [], self.faces)
        uv = mesh.uv_layers.new(name="UVMap")
        col = mesh.color_attributes.new(COLOUR, "BYTE_COLOR", "CORNER")
        wind_a, wind_b = wind_layers(mesh)
        for poly, fuv, fcol, fwind in zip(mesh.polygons, self.uvs, self.cols, self.wind):
            poly.use_smooth = True
            for li, puv, pcol, pwind in zip(poly.loop_indices, fuv, fcol, fwind):
                uv.data[li].uv = puv
                col.data[li].color = (*pcol, 1.0)
                wind_a.data[li].uv = pwind[:2]
                wind_b.data[li].uv = (pwind[2], 0.0)
        if self.normals:
            mesh.normals_split_custom_set_from_vertices(self.normals)
        mesh.color_attributes.active_color = col
        mesh.materials.append(material)
        obj = bpy.data.objects.new(name, mesh)
        collection.objects.link(obj)
        if shared:
            bm = bmesh.new()
            bm.from_mesh(mesh)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
            bm.to_mesh(mesh)
            bm.free()
        return obj


def frames(pts, up=Vector((0, 0, 1))):
    """Per point: direction, and two perpendiculars. A lying tube's second perpendicular leans towards ``up`` (its
    top, where the moss grows); a standing one's are carried along by parallel transport, so its rings never twist.
    ``side x top`` is ``-d``: ``tube`` winds its faces for that handedness."""
    dirs = [(pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized() for i in range(len(pts))]
    lying = sum(abs(d.z) for d in dirs) / len(dirs) < 0.6
    out = []
    side = None
    for d in dirs:
        if lying or side is None:
            fresh = d.cross(up)
            if fresh.length < 1e-3:
                fresh = d.cross(Vector((1, 0, 0)))
            side = fresh.normalized()
        else:
            side = (side - d * side.dot(d)).normalized()
        top = side.cross(d).normalized()
        out.append((d, side, top))
    return out


def tube(buf, pts, radii, sides, cell, *, shape=None, flat=1.0, shade=None, cap="point", repeats=None, metres=None):
    """A tube along ``pts`` into an opaque cell: ``u`` round it (the top of a lying tube at 0.5), ``v`` along it, no
    face crossing a texture repeat. ``shape(point, offset_dir, share)`` scales a ring vertex's radius (``share`` runs
    0..1 along the tube); ``flat`` squashes the cross-section's height; ``shade(point)`` is COLOR_0's grey."""
    metres = metres or CELL_METRES.get(cell, 1.0)
    circumference = math.tau * max(radii)
    around = repeats or max(1, round(circumference / metres))
    while sides % around:
        around -= 1
    # A ring at every texture repeat along the tube, so each face's v stays inside one repeat and the tileable bark
    # runs on across it without a seam.
    lengths = [0.0]
    for i in range(1, len(pts)):
        lengths.append(lengths[-1] + (pts[i] - pts[i - 1]).length)
    split_pts, split_radii, along = [pts[0]], [radii[0]], [0.0]
    for i in range(1, len(pts)):
        a0, a1 = lengths[i - 1] / metres, lengths[i] / metres
        for m in range(math.floor(a0) + 1, math.ceil(a1 - 1e-6)):
            t = (m - a0) / (a1 - a0)
            if 1e-3 < t < 1 - 1e-3:
                split_pts.append(pts[i - 1].lerp(pts[i], t))
                split_radii.append(radii[i - 1] + (radii[i] - radii[i - 1]) * t)
                along.append(float(m))
        split_pts.append(pts[i])
        split_radii.append(radii[i])
        along.append(a1)
    pts, radii = split_pts, split_radii
    fr = frames(pts)
    rings = []
    fill = (math.pi / sides) / math.sin(math.pi / sides)  # a polygon of this many sides, widened to the circle's area
    total = max(1e-6, along[-1])
    for i, (p, r, (_d, side, top)) in enumerate(zip(pts, radii, fr)):
        ring = []
        for k in range(sides):
            theta = math.tau * k / sides - math.pi / 2
            offset = side * math.cos(theta) + top * math.sin(theta) * flat
            scale = shape(p, offset, along[i] / total) if shape else 1.0
            ring.append(p + offset * r * scale * fill)
        rings.append(ring)
    grey = shade or (lambda point: 1.0)
    for i in range(len(rings) - 1):
        base = math.floor(along[i] + 1e-6)
        v0, v1 = along[i] - base, min(1.0, along[i + 1] - base)
        for k in range(sides):
            k2 = (k + 1) % sides
            per = sides // around
            u0, u1 = (k % per) / per, (k % per + 1) / per
            # ``k`` runs clockwise seen down the tube (``frames`` gives ``side x top = -d``), so this order winds the
            # face counter-clockwise seen from outside.
            corners = (rings[i][k], rings[i + 1][k], rings[i + 1][k2], rings[i][k2])
            uvs = [bark_uv(cell, u0, v0), bark_uv(cell, u0, v1), bark_uv(cell, u1, v1), bark_uv(cell, u1, v0)]
            buf.face(corners, uvs, [(grey(c),) * 3 for c in corners])
    if cap:
        last = rings[-1]
        tip = pts[-1] + fr[-1][0] * radii[-1] * (0.6 if cap == "point" else 0.05)
        for k in range(sides):
            k2 = (k + 1) % sides
            corners = (last[k], tip, last[k2])
            uvs = [bark_uv(cell, k / sides, 0.9), bark_uv(cell, (k + 0.5) / sides, 1.0), bark_uv(cell, (k + 1) / sides, 0.9)]
            buf.face(corners, uvs, [(grey(c),) * 3 for c in corners])


def resample(pts, radii, share):
    """Every n-th ring and the last, for a coarser level."""
    n = max(1, round(1 / share))
    keep = list(range(0, len(pts), n))
    if keep[-1] != len(pts) - 1:
        keep.append(len(pts) - 1)
    return [pts[i] for i in keep], [radii[i] for i in keep]


def ground_shade(lo=GROUND_DARK[0], reach=GROUND_DARK[1]):
    return lambda p: lo + (1 - lo) * max(0.0, min(1.0, p.z / reach))


# --------------------------------------------------------------------------------------------------------------- trees


def wrap(a):
    return (a + math.pi) % math.tau - math.pi


def tree_shape(spec, trunk_axis, buttresses, burls):
    """The trunk's radius multiplier at a point: lobes (flutes), flaring into the buttresses near the ground, burls."""
    count, depth, fade = spec["lobes"]
    _n, _length, _radius, flange, flare_height = spec["buttress"]

    def shape(point, offset, _i):
        h = point.z + BURY
        angle = math.atan2(offset.y, offset.x)
        s = 1.0 + depth * (0.5 + 0.5 * math.cos(count * angle + 0.7)) * max(0.0, 1.0 - h / fade)
        flare = max(0.0, 1.0 - h / (flare_height + BURY)) ** 2.2
        for a, strength in buttresses:
            s += flare * flange * 0.55 * strength * math.exp(-(wrap(angle - a) / 0.55) ** 2)
        s += flare * 0.25
        for z, a, size in burls:
            s += size * math.exp(-((point.z - z) / 0.45) ** 2 - (wrap(angle - a) / 0.5) ** 2)
        return s
    return shape


def buttress_roots(spec, trunk, rng):
    """Buttress roots running out over the ground from the trunk's flanges: (angle, strength) per root and the root
    branches, each a flattened tube that starts tall at the trunk and sinks as it goes."""
    count, length, radius_share, flange, _height = spec["buttress"]
    base = trunk["radii"][0]
    phase = rng.uniform(0, math.tau)
    angles, roots = [], []
    for k in range(count):
        angle = phase + math.tau * k / count + rng.uniform(-0.3, 0.3)
        strength = rng.uniform(0.7, 1.15)
        angles.append((angle, strength))
        side = Vector((math.cos(angle), math.sin(angle), 0))
        reach = rng.uniform(*length) * strength
        r0 = base * radius_share * strength
        pts, radii = [], []
        steps = 7
        wander = rng.uniform(-0.35, 0.35)
        for i in range(steps + 1):
            t = i / steps
            d = Vector((math.cos(angle + wander * t), math.sin(angle + wander * t), 0))
            # From inside the trunk's flange out over the ground, thick and blunt, diving as it goes.
            at = d * (base * 0.7 + reach * t)
            r = r0 * (1 - 0.6 * t)
            at.z = r * (0.65 - 1.2 * t)
            pts.append(at)
            radii.append(r)
        roots.append({"points": pts, "radii": radii, "flange": flange})
    return angles, roots


def tree_bark(spec, branches, roots, angles, burls, lod, collection, material):
    buf = Buffers()
    cell = spec["bark"]
    trunk_shade = ground_shade(TRUNK_DARK[0], TRUNK_DARK[1])
    p = TREE_LODS.get(lod, {"sides": 1.0, "rings": 1.0, "minRadius": 0.0, "maxLevel": 99, "buttress": 1.0})
    for b in branches:
        if b["level"] > p["maxLevel"] or (b["level"] and b["radii"][0] < p["minRadius"]):
            continue
        sides = max(4 if b["level"] else 6, round(b["sides"] * p["sides"]))
        if b["level"] == 0:
            sides = max(6, sides - sides % 2)
        pts, radii = resample(b["points"], b["radii"], p["rings"])
        shape = tree_shape(spec, None, angles, burls) if b["level"] == 0 else None
        tube(buf, pts, radii, sides, cell, shape=shape, shade=trunk_shade, cap="point" if b["level"] else "flat",
             repeats=max(1, round(math.tau * b["radii"][0] / CELL_METRES[cell])) if b["level"] == 0 else None)
    keep = p.get("buttress", 1.0)
    if keep:
        for root in roots:
            sides = max(4, round(8 * keep))
            pts, radii = resample(root["points"], root["radii"], 1.0 if keep >= 1 else 0.5)
            # A ridge standing up from the root where it leaves the trunk, round where it dives into the ground.
            def shape(point, offset, t):
                return 1.0 + 0.7 * (1 - t) ** 1.5 * max(0.0, offset.z)
            tube(buf, pts, radii, sides, cell, shape=shape, flat=0.85, shade=trunk_shade, cap="point")
    return buf.mesh("bark", material, collection, shared=True)


def tree_crown(mods, spec, clumps, rng, collection, bark_mat, leaf_mat, means):
    """greyhaven_trees.py's crown (metaball core, cards over it) on this kit's cells: each card picks a sun or shade
    cell by where it sits, and its COLOR_0 holds the cell's mean colour until the wind weights are written. Besides
    ``cards`` over the whole core, ``under`` more sit on its underside (where ``open_core`` leaves it open), drawn from
    their own seed after the others, so the other cards stay where they were."""
    trees = mods["trees"]
    crown = spec["crown"]
    core = trees["core_mesh"](clumps, collection, crown["core"], max(0.08, crown["clump"] * 0.12))
    zs = [v.co.z for v in core.data.vertices]
    zmin, zmax = min(zs), max(zs)
    centre = sum((c for c, _r, _t in clumps), Vector()) / len(clumps)
    samples = trees["sample_surface"](core, crown["cards"], rng)
    under_rng = random.Random(spec["seed"] + 5)
    under = [s for s in trees["sample_surface"](core, 12 * crown["under"], under_rng) if s[1].z < CORE_OPEN][:crown["under"]]
    if len(under) < crown["under"]:
        raise ValueError(f"{spec['crown']['leaf']}: only {len(under)} of {crown['under']} underside cards found")
    for v in core.data.vertices:
        v.co = v.co - v.normal * crown["inset"]
    core_dark = tuple(float(c) for c in srgb_linear(crown["core_colour"]))
    shade_lin = tuple(float(c) for c in srgb_linear(crown["shade"]))
    layer = core.data.color_attributes.new(COLOUR, "BYTE_COLOR", "CORNER")
    for loop in core.data.loops:
        t = max(0.0, min(1.0, (core.data.vertices[loop.vertex_index].co.z - zmin) / max(1e-6, zmax - zmin)))
        layer.data[loop.index].color = (*[a + (b - a) * 0.6 * t for a, b in zip(core_dark, shade_lin)], 1.0)
    core.data.color_attributes.active_color = layer
    flat = bark_uv("flat", 0.5, 0.5)
    uv = core.data.uv_layers.new(name="UVMap")
    for item in uv.data:
        item.uv = flat
    core.data.materials.append(bark_mat)

    buf = Buffers()
    leaf = crown["leaf"]
    for point, normal in samples + under:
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
        t = max(0.0, min(1.0, (c.z - zmin) / max(1e-6, zmax - zmin)))
        lit = max(0.0, normal.dot(KEY_LIGHT))
        tone = 0.15 + 0.35 * t + 0.25 * lit + 0.2 * max(0.0, normal.z) - 0.3 * max(0.0, -normal.z) + rng.uniform(-0.18, 0.18)
        cell = f"{leaf}-{1 if tone > 0.45 else 2}"
        brightness = rng.uniform(0.82, 1.0) * (0.86 + 0.14 * min(1.0, max(0.0, tone)))
        albedo = tuple(m * brightness for m in means[cell])
        corners, normals = [], []
        for su, sv in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
            corner = c + u * (su * size / 2) + w * (sv * size / 2)
            corners.append(corner)
            radial = corner - centre
            radial.z *= 0.7
            normals.append((normal * 0.65 + radial.normalized() * 0.35).normalized())
        buf.face(corners, foliage_uvs(cell), [albedo] * 4, normals=normals)
    leaves = buf.mesh("crown_leaves", leaf_mat, collection, shared=False)
    return core, leaves


def open_core(core):
    """Leave out the drawn core's faces that point down past ``CORE_OPEN`` (#1114); return how many."""
    bm = bmesh.new()
    bm.from_mesh(core.data)
    gone = [f for f in bm.faces if f.normal.z < CORE_OPEN]
    bmesh.ops.delete(bm, geom=gone, context="FACES")
    bm.to_mesh(core.data)
    bm.free()
    return len(gone)


def cell_at(uv):
    """The foliage cell a UV lies in."""
    for name in SMALL_CELLS + TALL_CELLS:
        (x0, y0), _b, (x1, y1), _d = foliage_uvs(name)
        if x0 - 1e-4 <= uv[0] <= x1 + 1e-4 and y0 - 1e-4 <= uv[1] <= y1 + 1e-4:
            return name
    raise ValueError(f"UV {tuple(uv)} lies in no foliage cell")


def card_wind(leaves, clumps, axis, reach, height, means):
    """The wind weights per card: the branch weight (out from the trunk and up the crown), the flutter (1 on every
    card) and a phase shared by the cards of one clump. COLOR_0 goes from the albedo it held (for the far hulls) to
    the card's brightness against its cell's mean."""
    mesh = leaves.data
    wind_a, wind_b = wind_layers(mesh)
    col = mesh.color_attributes[COLOUR]
    uv = mesh.uv_layers["UVMap"]
    phases = [((i * 0.618034) % 1.0) for i in range(len(clumps))]
    for poly in mesh.polygons:
        centre = poly.center
        out = (Vector((centre.x, centre.y)) - axis).length / max(1e-3, reach)
        up = max(0.0, centre.z) / max(1e-3, height)
        branch = max(0.0, min(1.0, 0.25 + 0.6 * out ** 1.2 + 0.15 * up))
        nearest = min(range(len(clumps)), key=lambda i: (clumps[i][0] - centre).length / clumps[i][1])
        mean = means[cell_at(uv.data[poly.loop_indices[0]].uv)]
        for li in poly.loop_indices:
            wind_a.data[li].uv = (branch, 1.0)
            wind_b.data[li].uv = (phases[nearest], 0.0)
            brightness = sum(col.data[li].color[:3]) / max(1e-6, sum(mean))
            col.data[li].color = (*([max(0.7, min(1.0, brightness))] * 3), 1.0)


def grow_tree(spec, mods, archive):
    """A tree's MTree skeleton (``greyhaven_trees.py``'s), crown clumps, buttress roots and burls."""
    trees, rng = mods["trees"], random.Random(spec["seed"])
    branches = trees["skeleton"](spec, mods["mtree"], archive)
    clumps = trees["crown_clumps"](spec, branches, rng)
    top = max(c.z + r * 1.05 for c, r, _t in clumps) + spec["crown"]["card"] * 0.3
    clumps = trees["scale_tree"](branches, clumps, (spec["height"] + BURY) / (top + BURY))
    rng2 = random.Random(spec["seed"] + 1)
    angles, roots = buttress_roots(spec, branches[0], rng2)
    count, size = spec["burls"]
    burls = [(rng2.uniform(0.4, 2.2), rng2.uniform(-math.pi, math.pi), size * rng2.uniform(0.6, 1.0)) for _ in range(count)]
    return branches, clumps, angles, roots, burls


def build_tree(piece, lod, collection, mods, archive, mats, means):
    trees, lod_mod = mods["trees"], mods["lod"]
    spec = TREES[piece]
    branches, clumps, angles, roots, burls = grow_tree(spec, mods, archive)
    bark_mat, leaf_mat = mats
    bark = tree_bark(spec, branches, roots, angles, burls, lod, collection, bark_mat)
    core, leaves = tree_crown(mods, spec, clumps, random.Random(spec["seed"] + 2), collection, bark_mat, leaf_mat, means)
    observations = {"branches": len(branches), "buttresses": len(roots), "cardsBefore": len(leaves.data.polygons), "coreTriangles": triangles(core)}
    axis = Vector((0.0, 0.0))
    reach = max((Vector((c.x, c.y)) - axis).length + r for c, r, _t in clumps)
    objects = [bark]
    if lod in (0, 1):
        if lod == 1:
            cards = lod_mod["read_cards"](leaves)
            keep_rng = random.Random(spec["seed"] + 3)
            kept = [card for card in cards if keep_rng.random() < TREE_LODS[1]["keep"]]
            lod_mod["write_cards"](leaves, kept, TREE_LODS[1]["grow"] / math.sqrt(TREE_LODS[1]["keep"]))
            observations["cardsAfter"] = len(kept)
        card_wind(leaves, clumps, axis, reach, spec["height"], means)
        observations["coreOpened"] = open_core(core)
        objects += [core, leaves]
    else:
        cards = lod_mod["read_cards"](leaves)
        hull_spec = TREE_LODS[lod]["hull"]
        shell = lod_mod["inflated_core"](cards, core, hull_spec, collection)
        lod_mod["colour_hull"](shell, cards, core, hull_spec, 1.0)
        observations["hullTriangles"] = triangles(shell)
        bm = bmesh.new()
        bm.from_mesh(shell.data)
        bvh = BVHTree.FromBMesh(bm)
        bm.free()
        bm = bmesh.new()
        bm.from_mesh(bark.data)
        hidden = [f for f in bm.faces if all(lod_mod["inside"](bvh, v.co) for v in f.verts)]
        bmesh.ops.delete(bm, geom=hidden, context="FACES")
        bm.to_mesh(bark.data)
        bm.free()
        for gone in (leaves, core):
            bpy.data.objects.remove(gone)
        objects.append(shell)
    if lod == 0:
        observations["collisionMesh"] = trees["collision_mesh"](branches)
    return objects, observations


# --------------------------------------------------------------------------------------------------------- ground wood


def ground_path(start, heading, length, steps, rng, wiggle, rise, radius, dive=0.0, over=None):
    """A root or branch's centre line over the ground: wandering in plan, arching ``rise`` above it in humps and
    diving at the end; ``over`` (a BVH) lifts it onto a stone it crosses."""
    pts = []
    angle = heading
    at = Vector(start)
    hump_phase = rng.uniform(0, math.tau)
    humps = rng.uniform(0.8, 1.6)
    for i in range(steps + 1):
        t = i / steps
        r = radius[i] if isinstance(radius, list) else radius
        base_z = -r * 0.1 + rise * max(0.0, math.sin(hump_phase + t * humps * math.pi)) - dive * t ** 2
        if over is not None:
            hit = over.ray_cast(Vector((at.x, at.y, 5.0)), Vector((0, 0, -1)))
            if hit[0] is not None:
                base_z = max(base_z, hit[0].z + r * 0.45)
        pts.append(Vector((at.x, at.y, base_z)))
        angle += rng.uniform(-wiggle, wiggle)
        at = at + Vector((math.cos(angle), math.sin(angle), 0)) * (length / steps)
    return pts


def smooth_z(pts, passes=2):
    for _ in range(passes):
        zs = [p.z for p in pts]
        for i in range(1, len(pts) - 1):
            pts[i].z = (zs[i - 1] + 2 * zs[i] + zs[i + 1]) / 4
    return pts


def build_roots(piece, lod, collection, mat, mods):
    spec = ROOTS[piece]
    buf = Buffers()
    p = TUBE_LODS[lod]
    shade = ground_shade()
    bvh = None
    if "stone" in spec:
        # The roots drape over ``boulder-mossy`` at full detail, the same at every level; the boulder is its own piece.
        stone_obj = boulder(0, collection, mat)
        bm = bmesh.new()
        bm.from_mesh(stone_obj.data)
        bvh = BVHTree.FromBMesh(bm)
        bm.free()
        bpy.data.objects.remove(stone_obj)
    paths = []
    for k in range(spec["count"]):
        # One stream per root, so a level that drops forks keeps every root where LOD0 has it.
        rng = random.Random(spec["seed"] * 100 + k)
        if piece == "roots-trunk-ring":
            angle = math.tau * k / spec["count"] + rng.uniform(-0.25, 0.25)
            start = Vector((math.cos(angle), math.sin(angle), 0)) * spec["ring"]
            heading = angle
        elif piece == "roots-over-stone":
            # From a tree standing upslope (-X): roots grip the stone and run on beyond it.
            y = (k - (spec["count"] - 1) / 2) * 0.32 + rng.uniform(-0.08, 0.08)
            start, heading = Vector((-1.9, y * 1.6, 0)), rng.uniform(-0.12, 0.12) - y * 0.25
        else:
            start = Vector((rng.uniform(-1.6, -1.2), (k - 1) * 0.55 + rng.uniform(-0.15, 0.15), 0))
            heading = rng.uniform(-0.3, 0.3)
        length = rng.uniform(*spec["reach"])
        steps = max(10, round(length / 0.12))
        r0 = rng.uniform(*spec["radius"])
        radii = [r0 * (1 - 0.78 * (i / steps) ** 0.9) for i in range(steps + 1)]
        pts = ground_path(start, heading, length, steps, rng, 0.2, spec["rise"], radii, dive=r0 * 1.2, over=bvh)
        if piece == "roots-trunk-ring":
            for i, pt in enumerate(pts):
                t = i / steps
                pt.z += r0 * 1.1 * (1 - t) ** 2  # leaving the trunk's flare, then down to the ground
        smooth_z(pts)
        paths.append((pts, radii, 8))
        for _fork in range(1 if p["forks"] and k < spec["forks"] else 0):  # the first ``forks`` roots fork once
            at = rng.randint(steps // 3, (2 * steps) // 3)
            side = rng.choice((-1, 1)) * rng.uniform(0.45, 0.8)
            sub = max(5, steps // 2)
            sr = radii[at] * 0.6
            sub_radii = [sr * (1 - 0.8 * (i / sub)) for i in range(sub + 1)]
            d = pts[min(at + 1, steps)] - pts[at]
            heading2 = math.atan2(d.y, d.x) + side
            sub_pts = ground_path(pts[at], heading2, length * 0.4, sub, rng, 0.2, spec["rise"] * 0.6, sub_radii, dive=sr, over=bvh)
            sub_pts[0] = pts[at].copy()
            smooth_z(sub_pts)
            paths.append((sub_pts, sub_radii, 6))
    for pts, radii, sides in paths:
        sides = max(3, round(sides * p["sides"]))
        pts, radii = resample(pts, radii, p["rings"])
        tube(buf, pts, radii, sides, "root", flat=spec["flat"], shade=shade, cap="point")
    roots = buf.mesh(piece, mat, collection, shared=True)
    observations = {"roots": len(paths)}
    objects = [roots]
    return objects, observations


def boulder(lod, collection, mat):
    """The mossy boulder ``roots-over-stone`` grips, as its own chained piece with collision."""
    spec = ROOTS["roots-over-stone"]
    return stone_mesh(spec["stone"], random.Random(spec["seed"] + 7), lod, "boulder-mossy", collection, mat)


def build_boulder(lod, collection, mat):
    obj = boulder(lod, collection, mat)
    observations = {"collisionMesh": hull_of(obj)} if lod == 0 else {}
    return [obj], observations


def build_branches(lod, collection, mat):
    buf = Buffers()
    p = TUBE_LODS[lod]
    shade = ground_shade()
    for index, (length, radius, twigs) in enumerate(BRANCHES["branches"]):
        rng = random.Random(BRANCHES["seed"] * 100 + index)  # one stream per branch: dropping twigs moves nothing
        start =Vector((rng.uniform(-1.4, -0.6), (index - 1) * 0.8 + rng.uniform(-0.2, 0.2), 0))
        heading = rng.uniform(-0.35, 0.35)
        steps = max(8, round(length / 0.16))
        radii = [radius * (1 - 0.6 * i / steps) for i in range(steps + 1)]
        pts = ground_path(start, heading, length, steps, rng, 0.12, radius * 0.4, radii)
        for pt, r in zip(pts, radii):
            pt.z = r * 0.82  # lying on the ground, barely sunk
        sides = max(3, round(9 * p["sides"]))
        tp, tr = resample(pts, radii, p["rings"])
        tube(buf, tp, tr, sides, "branch", shade=shade, cap="flat")
        if not p["forks"]:
            continue
        for t in range(twigs):
            at = rng.randint(2, steps - 2)
            d = pts[at + 1] - pts[at]
            angle = math.atan2(d.y, d.x) + rng.choice((-1, 1)) * rng.uniform(0.5, 1.0)
            tl = length * rng.uniform(0.18, 0.32)
            sub = 4
            tr0 = radii[at] * 0.5
            twig_radii = [tr0 * (1 - 0.7 * i / sub) for i in range(sub + 1)]
            twig = [pts[at] + Vector((math.cos(angle), math.sin(angle), 0)) * tl * i / sub for i in range(sub + 1)]
            for i, pt in enumerate(twig):
                pt.z = max(twig_radii[i] * 0.9, pts[at].z + (0.05 * i / sub) * rng.uniform(-1, 1))
            tube(buf, twig, twig_radii, 5, "branch", shade=shade, cap="point")
    return [buf.mesh("branches-mossy", mat, collection, shared=True)], {"branches": len(BRANCHES["branches"])}


# -------------------------------------------------------------------------------------------------------------- stones


def stone_mesh(spec, rng, lod, name, collection, mat, at=Vector((0, 0, 0))):
    """A rounded, lumpy stone: a displaced icosphere, squashed to ``size``, sunk by ``sink`` of its height, on the
    stone cell with moss over its top (``v`` from its buried foot to its top); decimated for coarser levels."""
    sx, sy, sz = spec["size"]
    bm = bmesh.new()
    level = spec["lods"].get(lod) if lod else None
    subdivisions = 4 if max(sx, sy, sz) > 0.4 else 3  # bmesh counts from the icosahedron: 4 is 1,280 faces, 3 is 320
    bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=1.0)
    offset = Vector((rng.uniform(-50, 50), rng.uniform(-50, 50), rng.uniform(-50, 50)))
    for v in bm.verts:
        d = v.co.normalized()
        bump = noise.noise(d * 1.1 + offset) * 0.6 + noise.noise(d * 2.7 + offset * 1.7) * 0.3 + noise.noise(d * 6.0 + offset * 2.3) * 0.1
        flat = 1.0 - 0.15 * max(0.0, d.z) ** 4  # a slightly flattened top
        v.co = d * (1 + spec["rough"] * bump) * flat
        v.co = Vector((v.co.x * sx / 2, v.co.y * sy / 2, v.co.z * sz / 2 + sz / 2 * (1 - 2 * spec["sink"])))
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if all(v.co.z < -0.08 for v in f.verts)], context="FACES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    obj.location = at
    with bpy.context.temp_override(object=obj, active_object=obj, selected_editable_objects=[obj]):
        bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
    if isinstance(level, float):
        dec = obj.modifiers.new("decimate", "DECIMATE")
        dec.ratio = level
        dec.use_collapse_triangulate = True
        with bpy.context.temp_override(object=obj, active_object=obj):
            bpy.ops.object.modifier_apply(modifier=dec.name)
    stone_uvs(obj, at)
    mesh.materials.append(mat)
    return obj


def stone_uvs(obj, centre):
    """Per corner: ``u`` a planar projection across the stone's dominant side, ``v`` up it, leaning on the normal."""
    mesh = obj.data
    zs = [v.co.z for v in mesh.vertices]
    lo, hi = min(zs), max(zs)
    xs, ys = [v.co.x for v in mesh.vertices], [v.co.y for v in mesh.vertices]
    span = max(max(xs) - min(xs), max(ys) - min(ys), 1e-3) * 1.05
    uv = mesh.uv_layers.new(name="UVMap")
    col = mesh.color_attributes.new(COLOUR, "BYTE_COLOR", "CORNER")
    mesh.color_attributes.active_color = col
    shade = ground_shade()
    for poly in mesh.polygons:
        poly.use_smooth = True
        n = poly.normal
        top = abs(n.z) > max(abs(n.x), abs(n.y))
        across = (lambda co: co.y - centre.y) if abs(n.x) > abs(n.y) else (lambda co: co.x - centre.x)
        for li in poly.loop_indices:
            vert = mesh.vertices[mesh.loops[li].vertex_index]
            height = (vert.co.z - lo) / max(1e-3, hi - lo)
            v = 0.2 + 0.45 * height + 0.3 * vert.normal.z
            if top:
                # Faces looking up take a plan projection, so their texels are not stretched along one line.
                u = 0.5 + (vert.co.x - centre.x) / span
                v = max(v, 0.62) + 0.3 * (vert.co.y - centre.y) / span
            else:
                u = 0.5 + across(vert.co) / span
            u, v = max(0.0, min(1.0, u)), max(0.0, min(1.0, v))
            uv.data[li].uv = bark_uv("stone", u, v)
            g = shade(vert.co) * (0.75 + 0.25 * max(0.0, vert.normal.z))
            col.data[li].color = (g, g, g, 1.0)


def hull_of(obj, directions=HULL_DIRECTIONS):
    """The convex hull of ``obj``'s support points in ``directions`` evenly spread directions (as the nature rocks'
    proxies): at most that many vertices and 2n - 4 triangles, on or inside the mesh's own hull, wound outward, in
    glTF axes."""
    golden = math.pi * (3 - math.sqrt(5))
    support = {}
    for k in range(directions):
        z = 1 - 2 * (k + 0.5) / directions
        r = math.sqrt(1 - z * z)
        d = Vector((math.cos(golden * k) * r, math.sin(golden * k) * r, z))
        best = max(obj.data.vertices, key=lambda v: v.co.dot(d))
        support[best.index] = best.co.copy()
    bm = bmesh.new()
    for index in sorted(support):
        bm.verts.new(support[index])
    result = bmesh.ops.convex_hull(bm, input=list(bm.verts))
    bmesh.ops.delete(bm, geom=[v for v in result["geom_interior"] + result["geom_unused"] if isinstance(v, bmesh.types.BMVert)], context="VERTS")
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.verts.index_update()
    verts = [[round(v.co.x, 4), round(v.co.z, 4), round(-v.co.y, 4)] for v in bm.verts]
    tris = [[v.index for v in f.verts] for f in bm.faces]
    bm.free()
    return {"shape": "triangle-mesh", "vertices": verts, "triangles": tris}


def build_stones(lod, collection, mat):
    rng = random.Random(STONES["seed"])
    objects = []
    placed = []
    for index, (sx, sy, sz) in enumerate(STONES["stones"]):
        for _ in range(60):
            at = Vector((rng.uniform(-0.75, 0.75), rng.uniform(-0.45, 0.45), 0)) if index else Vector((0, 0, 0))
            if all((at - q).length > (r + max(sx, sy) / 2) * 0.92 for q, r in placed):
                break
        placed.append((at, max(sx, sy) / 2))
        spec = {"size": (sx, sy, sz), "sink": STONES["sink"], "rough": STONES["rough"], "lods": STONES["lods"]}
        objects.append(stone_mesh(spec, random.Random(STONES["seed"] * 10 + index), lod, f"stone-{index}", collection, mat, at))
    return objects, {"stones": len(objects)}


def build_pebbles(lod, collection, mat):
    """Low, rounded pebbles half sunk in a patch; each a hexagonal dome, mapped onto a small square of the pebble
    cell for its own tint. ``lod1`` keeps the larger half, a fifth larger, as simple cones."""
    rng = random.Random(PEBBLES["seed"])
    buf = Buffers()
    shade = ground_shade()
    pebbles = []
    w, d = PEBBLES["span"]
    for _ in range(PEBBLES["count"]):
        r = rng.uniform(*PEBBLES["size"]) * (1.0 if rng.random() > 0.3 else 0.6)
        # Clustered towards the middle of a wandering patch.
        x = rng.gauss(0, w / 4)
        y = rng.gauss(0, d / 4) + 0.12 * math.sin(x * 2.2)
        pebbles.append((x, y, r, rng.uniform(0, math.tau), rng.uniform(0.75, 1.25), rng.uniform(0.0, 0.75), rng.uniform(0.0, 0.75), rng.uniform(0.45, 0.7)))
    if lod == 1:
        # The larger half stays, a little larger, so the patch keeps its coverage.
        kept = sorted(pebbles, key=lambda p: -p[2])[:round(len(pebbles) * PEBBLES["lod1"]["keep"])]
        pebbles = [(x, y, r * PEBBLES["lod1"]["grow"], *rest) for x, y, r, *rest in kept]
    for x, y, r, turn, stretch, cu, cv, rise in pebbles:
        h = r * rise
        ring0, ring1 = [], []
        for k in range(6):
            a = turn + math.tau * k / 6
            wob = 1 + 0.12 * math.sin(3 * a + turn)
            ring0.append(Vector((x + math.cos(a) * r * stretch * wob, y + math.sin(a) * r * wob, -0.15 * h)))
            ring1.append(Vector((x + math.cos(a) * r * stretch * 0.72 * wob, y + math.sin(a) * r * 0.72 * wob, 0.62 * h)))
        apex = Vector((x, y, h))

        def uv(co):
            return bark_uv("pebble", cu + 0.25 * (0.5 + (co.x - x) / (2.4 * r * stretch)), cv + 0.25 * (0.5 + (co.y - y) / (2.4 * r)))
        for k in range(6):
            k2 = (k + 1) % 6
            if lod == 0:
                quad = (ring0[k], ring0[k2], ring1[k2], ring1[k])
                buf.face(quad, [uv(c) for c in quad], [(shade(c) * 0.85,) * 3 for c in quad])
                tri = (ring1[k], ring1[k2], apex)
            else:
                tri = (ring0[k], ring0[k2], apex)
            buf.face(tri, [uv(c) for c in tri], [(shade(c),) * 3 for c in tri])
    return [buf.mesh("pebbles", mat, collection, shared=True)], {"pebbles": len(pebbles)}


# --------------------------------------------------------------------------------------------------------------- ferns


def build_fern(piece, lod, collection, mat):
    """A clump (or a low patch) of fronds: each a strip arching out from the crown, its width level across it, on a
    frond cell. COLOR_1: red the bend weight (0 at the foot, 1 at the tip), green the flutter, blue a phase per frond.
    Normals lean up and out, the same on both faces."""
    spec = FERNS[piece]
    rng = random.Random(spec["seed"])
    buf = Buffers()
    fronds = []
    for k in range(spec["fronds"]):
        if spec["patch"]:
            pw, pd = spec["patch"]
            t = (k + rng.uniform(0, 1)) / spec["fronds"]
            root = Vector((pw * (t - 0.5) + rng.uniform(-0.08, 0.08), rng.gauss(0, pd / 4) + 0.08 * math.sin(t * 7), 0))
            azimuth = rng.uniform(0, math.tau)
            cell = f"polypody-{rng.randint(1, 2)}"
        else:
            root = Vector((rng.gauss(0, spec["spread"] / 2), rng.gauss(0, spec["spread"] / 2), 0))
            azimuth = math.tau * k / spec["fronds"] + rng.uniform(-0.35, 0.35)
            cell = rng.choice(["tongue-1", "tongue-1", "tongue-2", "tongue-2", "tongue-3", "tongue-4"]) if piece == "fern-hartstongue" else rng.choice(["tongue-2", "tongue-4", "tongue-4"])
        fronds.append((root, azimuth, rng.uniform(*spec["length"]), math.radians(rng.uniform(*spec["rise"])), cell, rng.random(), rng.uniform(0.85, 1.0), rng.uniform(-0.25, 0.25)))
    segs, width_scale = spec["segs"], 1.0
    if lod == 1:
        # The longer fronds stay, in their places round the crown, widened so the clump keeps its coverage.
        longest = sorted(range(len(fronds)), key=lambda i: -fronds[i][2])[:max(1, math.ceil(len(fronds) * SCATTER_LOD1["keep"]))]
        fronds = [fronds[i] for i in sorted(longest)]
        segs, width_scale = SCATTER_LOD1["segs"], SCATTER_LOD1["grow"]
    for root, azimuth, length, rise, cell, phase, brightness, twist in fronds:
        out = Vector((math.cos(azimuth), math.sin(azimuth), 0))
        across = Vector((-out.y, out.x, 0))
        pts = [root - Vector((0, 0, 0.02))]
        elevation = rise
        step = length / segs
        for i in range(segs):
            elevation -= spec["droop"] * math.pi * (1.0 / segs) * (1 + i / segs)
            pts.append(pts[-1] + (out * math.cos(elevation) + Vector((0, 0, math.sin(elevation)))) * step)
        width = spec["width"] * width_scale
        uvs = foliage_uvs(cell)
        (u0, v0), (u1, _), (_, v1) = uvs[0], uvs[1], uvs[2]
        for i in range(segs):
            t0, t1 = i / segs, (i + 1) / segs
            sides = []
            for t, p in ((t0, pts[i]), (t1, pts[i + 1])):
                tw = twist * t
                side = (across * math.cos(tw) + Vector((0, 0, 1)) * math.sin(tw)).normalized()
                sides.append((p - side * width / 2, p + side * width / 2))
            corners = (sides[0][0], sides[0][1], sides[1][1], sides[1][0])
            vv0, vv1 = v0 + (v1 - v0) * t0, v0 + (v1 - v0) * t1
            face_uvs = [(u0, vv0), (u1, vv0), (u1, vv1), (u0, vv1)]
            d = (pts[i + 1] - pts[i]).normalized()
            face_normal = across.cross(d).normalized()
            if face_normal.z < 0:
                face_normal = -face_normal
            normal = (face_normal * 0.4 + Vector((0, 0, 0.6)) + out * 0.25).normalized()
            wind = [(t ** 1.5, t, phase) for t in (t0, t0, t1, t1)]
            buf.face(corners, face_uvs, [(brightness,) * 3] * 4, wind=wind, normals=[normal] * 4)
    obj = buf.mesh(piece, mat, collection, shared=False)
    return [obj], {"fronds": len(fronds)}


# -------------------------------------------------------------------------------------------------------------- build


def triangles(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def load_mods(inputs):
    return {name: runpy.run_path(inputs[name]) for name in ("trees", "pines", "deadwood", "moss", "lod", "mtree")}


def build(piece, lod, collection, inputs):
    """Build one piece at one level into ``collection``; return its objects and observations."""
    mods = load_mods(inputs)
    observations = {"recipe": RECIPE, "piece": piece, "level": lod}
    bark_mat = bark_material(bark_atlas(mods, inputs))
    if piece in TREES or piece in FERNS:
        image, means = foliage_atlas(mods)
        leaf_mat = foliage_material(image)
    if piece in TREES:
        objects, extra = build_tree(piece, lod, collection, mods, inputs["mtreeArchive"], (bark_mat, leaf_mat), means)
    elif piece in ROOTS:
        objects, extra = build_roots(piece, lod, collection, bark_mat, mods)
    elif piece == "boulder-mossy":
        objects, extra = build_boulder(lod, collection, bark_mat)
    elif piece == "stones-mossy":
        objects, extra = build_stones(lod, collection, bark_mat)
    elif piece == "pebbles":
        objects, extra = build_pebbles(lod, collection, bark_mat)
    elif piece == "branches-mossy":
        objects, extra = build_branches(lod, collection, bark_mat)
    else:
        objects, extra = build_fern(piece, lod, collection, leaf_mat)
    observations.update(extra)
    return objects, observations


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    piece, lod = arguments["piece"], arguments["level"]
    objects, observations = build(piece, lod, bpy.context.scene.collection, inputs)
    result = objects[0]
    for obj in objects:
        if COLOUR not in obj.data.color_attributes:
            layer = obj.data.color_attributes.new(COLOUR, "BYTE_COLOR", "CORNER")
            for item in layer.data:
                item.color = (1.0, 1.0, 1.0, 1.0)
        wind_layers(obj.data)  # zero where no weights were written, so the join keeps them
    if len(objects) > 1:
        bpy.ops.object.select_all(action="DESELECT")
        for obj in objects:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = result
        with bpy.context.temp_override(active_object=result, selected_editable_objects=objects):
            bpy.ops.object.join()
    result.name = piece
    colours = result.data.color_attributes
    colours.active_color = colours[COLOUR]
    colours.render_color_index = colours.active_color_index
    observations["triangles"] = triangles(result)
    bpy.ops.object.select_all(action="DESELECT")
    result.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=False, export_vertex_color="ACTIVE",
        export_all_vertex_colors=False, export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False)
    return observations
