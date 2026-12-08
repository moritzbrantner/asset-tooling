"""Greyhaven pines for mmorpg (docs/greyhaven-pines.md, #569, #844): six upland conifers of the Bandit Highlands,
Greyfang Ridge and Hollowpine Reach, made to stand with the broadleaf ``greyhaven-trees``.

The recipe reuses its siblings rather than copying them. The declared inputs are:

* ``trees``: ``greyhaven_trees.py``. Its seeded branch skeleton, bark tubes (with the root flare buried below the
  ground), trunk collision tube, bark material and the clump crown (a metaball core with cards over it) grow every
  pine here. Its card cells are swapped for this kit's needle tufts;
* ``conifer``: ``conifer_crown.py``, the reworked ``greyhaven-nature`` fir. Its tiered crown (opaque drooping skirts
  under fir sprig cards) makes the spruces, on a crown profile measured from the grown trunk, with this kit's tier
  count and a darker palette. Its sprig cut-outs of the Poly Haven ``fir_tree_01`` twig atlas fill four needle cells;
* ``lod``: ``nature_lod.py``, for the far levels (cards, clump hulls and the fir envelope);
* ``bark``: the catalogued CC0 Quaternius ``Bark_NormalTree`` image, made a greyscale furrowed cell;
* ``needles`` and ``needleAlpha``: the catalogued CC0 Poly Haven ``fir_tree_01`` twig colour and alpha maps.

So the kit has two materials: the opaque bark atlas (furrowed lower bark, flaky orange upper Scots pine bark,
silvery dead wood and a flat white cell for crown cores and hulls) and the cut-out needle atlas (four fir sprigs
and four generated pine tufts). Both are greyscale and every colour comes from ``COLOR_0``.

A Scots pine reads by its trunk: grey-brown furrowed at the foot, orange-red and flaky above, bare up to a flat,
irregular crown of needle pads high up. The spruces are dense dark cones to the ground.

The cathedral forest's old growth (#844, mmorpg#1302) adds four towering trees, 24 to 38 m, with clean boles, dead
limb stubs and buttress roots and their crowns high up, and ``needle-litter``, walk-through flat quads of two painted
litter cells in the needle atlas's top half (scatter levels 0 and 1 only).

``level`` picks the level of detail, built from the same skeleton in the same frame: ``1`` keeps a seeded 30 % of
the cards (grown to keep the coverage) and rebuilds the bark with half the sides and rings and without twigs; ``2``
replaces cards and core with ``nature_lod.py``'s clump hull (pines) or tier envelope (spruces), and keeps only trunk
and limbs, minus what the shell hides. The snag's levels only thin its bark.

The arguments are ``piece`` and ``level``. The origin is the trunk's foot on the ground. Blender coordinates are Z up;
the GLB is exported +Y up. Everything is seeded (``random.Random`` and ``numpy.random.RandomState``).
"""
import math
import random
import runpy

import bmesh
import bpy
import numpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

RECIPE = "greyhaven-pines-v1"
BARK_MATERIAL = "Greyhaven_Pines_Bark"
NEEDLE_MATERIAL = "Greyhaven_Pines_Needles"
# The bark atlas keeps greyhaven_trees.py's 2 x 2 layout, so its tube and cell mapping work unchanged; this kit's
# cells sit in that recipe's slots.
BARK_SLOTS = {"furrowed": "furrowed", "flaky": "beech", "deadwood": "birch", "flat": "flat"}
# 1024 px square: two rows of 256 px cells at the bottom (fir sprigs, then pine tufts) and two 512 px needle-litter
# cells above them (#844).
NEEDLE_ATLAS = (1024, 1024)
NEEDLE_CELL = 256
NEEDLE_GUTTER = 10
NEEDLE_CELLS = ["sprig-1", "sprig-2", "sprig-3", "sprig-4", "tuft-1", "tuft-2", "short-1", "short-2"]
# Pine tufts, painted: needles per tuft, needle length (share of the cell) and spread (radians from the shoot).
TUFTS = {"tuft": {"needles": 150, "length": (0.5, 0.9), "spread": 0.75}, "short": {"needles": 170, "length": (0.32, 0.6), "spread": 0.95}}
# Needle litter, painted in colour (the cards' COLOR_0 only varies it): a ragged mat of dark duff under fallen
# needles, with cones and twigs. Each cell is (x, y) of its 512 px corner (origin bottom left), a seed, and how many
# cones and twigs.
LITTER_CELL = 512
LITTER_CELLS = {"litter-needles": ((0, 512), 5811, 1, 3), "litter-cones": ((512, 512), 5812, 6, 1)}
LITTER_SPAN = 0.75  # metres a litter cell covers, for needle and cone sizes
LITTER = {
    "duff": ["#241b14", "#2b2119", "#32261c"],  # the dark humus between needles
    "needles": [("#5e4330", 0.32), ("#6b4c33", 0.22), ("#4f3c2c", 0.22), ("#776049", 0.1), ("#463a2e", 0.1), ("#4f5032", 0.04)],
    "cone": "#6b4628", "coneDark": "#3e2816", "twig": "#3b2c1e",
}


def level(count, span, angle, length, radius, bend, lift, sides, segs):
    return {"count": count, "span": span, "angle": angle, "length": length, "radius": radius, "bend": bend, "lift": lift, "sides": sides, "segs": segs}


# Per piece, in greyhaven_trees.py's skeleton format: target height (m), trunk (length, base radius, lean, bend, sides,
# rings), leader, child levels, seed. ``bark`` is the lower and upper bark (cell, sRGB tint) and the share of the trunk
# where the upper begins; limbs take the upper. ``crown`` is either a clump crown (greyhaven_trees.py's keys, with
# ``leaf`` naming the tuft cells) or ``tiers``: a fir crown from ``base`` (share of the height) with ``reach`` (m) at
# its foot, ``count`` tiers, ``cards`` sprig cards and a palette. ``wind`` shears the tree and cuts its upwind limbs.
PIECES = {
    "scots-pine": {
        "height": 17.0, "trunk": (15.6, 0.32, 0.03, 0.05, 10, 12), "leader": True, "taper": 0.2, "seed": 5691,
        "levels": [level(7, (0.78, 0.95), (78, 94), (0.2, 0.3), 0.42, 0.18, 0.04, 6, 4),
                   level(3, (0.35, 1.0), (45, 75), (0.3, 0.45), 0.5, 0.3, 0.0, 4, 2)],
        "crown": {"fill": 3, "along": 0.45, "leaderFrom": 1.0, "clump": 0.8, "card": 0.95, "cards": 1500, "core": 380, "leaf": "tuft", "shade": "#172c22", "sun": "#6f8a5a", "inset": 0.16},
        "bark": (("furrowed", "#6a5d52"), ("flaky", "#c8693e"), 0.38),
    },
    "scots-pine-windswept": {
        "height": 10.0, "trunk": (9.4, 0.28, 0.0, 0.08, 10, 10), "leader": True, "taper": 0.5, "seed": 5692, "wind": 0.32,
        "levels": [level(8, (0.55, 0.97), (74, 92), (0.22, 0.34), 0.45, 0.22, 0.02, 6, 4)],
        "crown": {"fill": 2, "along": 0.5, "leaderFrom": 0.9, "clump": 0.78, "card": 0.85, "cards": 1000, "core": 300, "leaf": "tuft", "shade": "#172c22", "sun": "#68845a", "inset": 0.14},
        "bark": (("furrowed", "#665a50"), ("flaky", "#b9643d"), 0.3),
    },
    "spruce": {
        "height": 15.0, "trunk": (14.8, 0.3, 0.0, 0.02, 9, 8), "leader": True, "seed": 5693, "levels": [],
        "crown": {"tiers": 14, "base": 0.125, "reach": 3.2, "cards": 2500,
                  "shade": (0.011, 0.034, 0.016), "mid": (0.028, 0.09, 0.04), "sun": (0.08, 0.19, 0.06), "core": (0.009, 0.028, 0.012)},
        "bark": (("furrowed", "#5f5149"), ("furrowed", "#5f5149"), 1.0),
    },
    "spruce-young": {
        "height": 5.0, "trunk": (4.9, 0.1, 0.0, 0.03, 7, 6), "leader": True, "seed": 5694, "levels": [],
        "crown": {"tiers": 7, "base": 0.17, "reach": 1.35, "cards": 1100,
                  "shade": (0.014, 0.042, 0.018), "mid": (0.036, 0.115, 0.045), "sun": (0.11, 0.25, 0.07), "core": (0.011, 0.033, 0.014)},
        "bark": (("furrowed", "#6a5a4f"), ("furrowed", "#6a5a4f"), 1.0),
    },
    "pine-dead": {
        "height": 11.0, "trunk": (11.0, 0.3, 0.03, 0.05, 10, 9), "leader": False, "seed": 5695, "broken": True,
        "levels": [level(11, (0.3, 0.95), (66, 92), (0.11, 0.2), 0.42, 0.22, 0.04, 5, 3)],
        "crown": None,
        "bark": (("furrowed", "#77706a"), ("deadwood", "#b3aca2"), 0.18),
    },
    "pine-sapling": {
        "height": 2.2, "trunk": (2.0, 0.04, 0.03, 0.08, 6, 6), "leader": True, "taper": 0.7, "seed": 5696,
        "levels": [level(10, (0.2, 0.88), (58, 72), (0.34, 0.46), 0.5, 0.2, 0.16, 4, 2)],
        "crown": {"hull": 60, "fill": 3, "along": 0.3, "leaderFrom": 0.5, "clump": 0.3, "card": 0.34, "cards": 280, "core": 90, "leaf": "short", "shade": "#203b22", "sun": "#7c9a52", "inset": 0.05},
        "bark": (("flaky", "#8a5a3e"), ("flaky", "#a2643f"), 0.5),
    },
    # The cathedral forest's old growth (#844, mmorpg#1302): towering trees whose long, clean boles are what the game
    # camera sees, with the canopy high above. ``stubs`` are the dead lower limbs a shaded bole keeps (count, share of
    # the height they run from and to, length and base radius in metres, bark tint); ``roots`` the buttress roots that
    # run out over the ground from the foot (count, length in metres, radius as a share of the trunk's). A fir crown's
    # ``profile`` is the exponent pair of its outline (radius = reach * (1 - h ** a) ** b, h up the crown; the
    # default is the pines' cone), ``sag`` scales how far its tiers droop and ``ragged`` how unevenly they reach.
    "spruce-giant": {
        "height": 36.0, "trunk": (35.6, 0.5, 0.0, 0.015, 12, 14), "leader": True, "seed": 5697, "levels": [],
        "crown": {"tiers": 21, "base": 0.4, "reach": 4.4, "cards": 2150, "profile": (1.0, 0.85), "sag": 1.1, "ragged": (0.72, 1.12),
                  "shade": (0.008, 0.028, 0.016), "mid": (0.018, 0.066, 0.038), "sun": (0.06, 0.16, 0.075), "core": (0.007, 0.024, 0.013)},
        "bark": (("furrowed", "#624d41"), ("furrowed", "#624d41"), 1.0),
        "stubs": {"count": 18, "span": (0.1, 0.4), "length": (0.3, 1.1), "radius": 0.06, "tint": "#6f675e"},
        "roots": {"count": 7, "length": (1.8, 3.0), "radius": 0.5},
    },
    "silver-fir-giant": {
        "height": 38.0, "trunk": (37.6, 0.55, 0.0, 0.012, 12, 14), "leader": True, "seed": 5698, "levels": [],
        "crown": {"tiers": 19, "base": 0.44, "reach": 4.2, "cards": 2200, "profile": (2.0, 0.75), "sag": 0.8, "ragged": (0.66, 1.14),
                  "shade": (0.007, 0.026, 0.022), "mid": (0.016, 0.06, 0.048), "sun": (0.05, 0.15, 0.1), "core": (0.006, 0.022, 0.018)},
        "bark": (("furrowed", "#6b6760"), ("flaky", "#8c8880"), 0.16),
        "stubs": {"count": 12, "span": (0.12, 0.44), "length": (0.25, 0.8), "radius": 0.055, "tint": "#7a756d"},
        "roots": {"count": 6, "length": (1.6, 2.8), "radius": 0.48},
    },
    "scots-pine-giant": {
        "height": 30.0, "trunk": (28.6, 0.48, 0.02, 0.035, 12, 16), "leader": True, "taper": 0.25, "seed": 5699,
        "levels": [level(8, (0.82, 0.97), (76, 92), (0.12, 0.18), 0.4, 0.18, 0.04, 6, 4),
                   level(3, (0.35, 1.0), (45, 75), (0.3, 0.45), 0.5, 0.3, 0.0, 4, 2)],
        "crown": {"fill": 3, "along": 0.45, "leaderFrom": 1.0, "clump": 0.95, "card": 1.05, "cards": 1700, "core": 400, "leaf": "tuft", "shade": "#162a21", "sun": "#6a8656", "inset": 0.18},
        "bark": (("furrowed", "#645649"), ("flaky", "#c2673d"), 0.3),
        "stubs": {"count": 7, "span": (0.3, 0.75), "length": (0.2, 0.6), "radius": 0.05, "tint": "#7d766c"},
        "roots": {"count": 5, "length": (1.3, 2.2), "radius": 0.45},
    },
    "spruce-pole": {
        "height": 24.0, "trunk": (23.8, 0.24, 0.0, 0.02, 10, 12), "leader": True, "seed": 5700, "levels": [],
        "crown": {"tiers": 17, "base": 0.3, "reach": 2.5, "cards": 1800, "profile": (1.0, 0.9), "sag": 1.0, "ragged": (0.8, 1.1),
                  "shade": (0.009, 0.03, 0.016), "mid": (0.022, 0.075, 0.04), "sun": (0.07, 0.18, 0.07), "core": (0.008, 0.026, 0.013)},
        "bark": (("furrowed", "#66544a"), ("furrowed", "#66544a"), 1.0),
        "stubs": {"count": 12, "span": (0.08, 0.3), "length": (0.25, 0.7), "radius": 0.04, "tint": "#6f675e"},
        "roots": {"count": 4, "length": (1.0, 1.6), "radius": 0.45},
    },
    # Walk-through needle litter (#844): ragged flat quads of the litter cells along a wandering spine, like
    # greyhaven-forest-floor's leaf litter, floating ``FLOAT`` above the ground. Scatter: two levels, no collision.
    "needle-litter": {"litter": {"length": 2.6, "width": 1.5, "quads": 10, "size": (0.75, 1.05)}, "seed": 5701},
}
LITTER_PIECES = {name for name, spec in PIECES.items() if "litter" in spec}
FLOAT = 0.01  # needle litter above the ground (m); each quad a millimetre above the one before
LITTER_LOD1 = {"keep": 0.4, "grow": 0.95}
LOD1 = {"keep": 0.3, "grow": 0.92, "sides": 0.5, "rings": 0.5, "minRadius": 0.045}
LOD2 = {"sides": 0.4, "maxLevel": 1, "hull": {"inflate": 0.8, "fit": 0.85, "hullTriangles": 440, "neighbours": 8, "coreShare": 0.4, "gain": 0.85, "underside": 0.6},
        "envelope": {"bands": 20, "sectors": 12, "fit": 0.8, "neighbours": 8, "coreShare": 0.4, "gain": 0.7, "underside": 0.5}}
BARE_LODS = {1: {"sides": 0.5, "rings": 0.5, "minRadius": 0.06}, 2: {"sides": 0.34, "rings": 0.34, "minRadius": 0.12}}


# Individuals per tree (#987), varied as greyhaven_trees.py varies its own (``vary_spec``); the litter has one.
INDIVIDUALS = 3


def validate(p, inputs):
    if type(p) is not dict or set(p) - {"individual"} != {"schemaVersion", "piece", "level"} or p["schemaVersion"] != 1:
        raise ValueError("greyhaven pines require exactly schemaVersion 1, piece, level and optionally individual")
    if p.get("individual", 1) not in range(1, (1 if p.get("piece") in LITTER_PIECES else INDIVIDUALS) + 1):
        raise ValueError(f"greyhaven pines: individual 1 to {INDIVIDUALS} (litter 1)")
    if p["piece"] not in PIECES or p["level"] not in ((0, 1) if p["piece"] in LITTER_PIECES else (0, 1, 2)):
        raise ValueError(f"greyhaven pines: piece in {sorted(PIECES)}, level 0, 1 or 2 (litter 0 or 1)")
    if set(inputs) != {"trees", "conifer", "lod", "bark", "needles", "needleAlpha"}:
        raise ValueError("greyhaven pines take exactly the declared inputs trees, conifer, lod, bark, needles and needleAlpha")


# ----------------------------------------------------------------------------------------------------------- textures


def flaky_cell(trees, size, rng):
    """Scots pine upper bark: thin papery plates, each a little lighter or darker, with fine dark rims between them."""
    plates = trees["periodic_noise"](size, (70, 30), rng)
    fine = trees["periodic_noise"](size, (8, 4), rng)
    steps = numpy.floor(plates * 7) / 7
    edge = numpy.abs(plates * 7 - numpy.round(plates * 7)) < 0.08
    grey = 0.78 + 0.32 * (steps - 0.5) + 0.1 * (fine - 0.5)
    return numpy.clip(numpy.where(edge, grey * 0.5, grey), 0, 1)


def deadwood_cell(trees, size, rng):
    """Weathered silver wood: grain streaks along the trunk and a few dark checks."""
    streaks = trees["periodic_noise"](size, (2, 90), rng)
    mottle = trees["periodic_noise"](size, (20, 20), rng)
    grey = 0.82 + 0.16 * (streaks - 0.5) + 0.06 * (mottle - 0.5)
    yy, xx = numpy.mgrid[0:size, 0:size] / size
    for _ in range(9):
        cx, cy = rng.uniform(0, 1, 2)
        dx = (xx - cx + 0.5) % 1 - 0.5
        dy = (yy - cy + 0.5) % 1 - 0.5
        grey = numpy.where((numpy.abs(dx) < 0.004) & (numpy.abs(dy) < rng.uniform(0.08, 0.3)), grey * 0.45, grey)
    return numpy.clip(grey, 0, 1)


def bark_atlas(trees, bark_path):
    """greyhaven_trees.py's 2 x 2 atlas layout with this kit's cells, each wrapped into its gutter."""
    atlas, gutter = trees["BARK_ATLAS"], trees["BARK_GUTTER"]
    size = atlas // 2
    inner = size - 2 * gutter
    rng = numpy.random.RandomState(5690)
    cells = {
        "furrowed": trees["furrowed_cell"](bark_path, inner),
        "flaky": flaky_cell(trees, inner, rng),
        "deadwood": deadwood_cell(trees, inner, rng),
        "flat": numpy.ones((inner, inner), dtype=numpy.float32),
    }
    pixels = numpy.ones((atlas, atlas, 4), dtype=numpy.float32)
    for name, slot in BARK_SLOTS.items():
        row, col = divmod(trees["BARK_CELLS"].index(slot), 2)
        tile = numpy.pad(cells[name], gutter, mode="wrap")
        pixels[row * size:(row + 1) * size, col * size:(col + 1) * size, :3] = tile[:, :, None]
    image = bpy.data.images.new("greyhaven-pines-bark", atlas, atlas, alpha=False)
    image.pixels.foreach_set(pixels.ravel())
    image.file_format = "PNG"
    image.pack()
    return image


def resample(a, h, w):
    """Bilinear resample of a 2D array to ``h`` x ``w``."""
    ys = numpy.clip((numpy.arange(h) + 0.5) * a.shape[0] / h - 0.5, 0, a.shape[0] - 1)
    xs = numpy.clip((numpy.arange(w) + 0.5) * a.shape[1] / w - 0.5, 0, a.shape[1] - 1)
    y0, x0 = numpy.floor(ys).astype(int), numpy.floor(xs).astype(int)
    y1, x1 = numpy.minimum(y0 + 1, a.shape[0] - 1), numpy.minimum(x0 + 1, a.shape[1] - 1)
    fy, fx = (ys - y0)[:, None], (xs - x0)[None, :]
    top = a[y0][:, x0] * (1 - fx) + a[y0][:, x1] * fx
    bottom = a[y1][:, x0] * (1 - fx) + a[y1][:, x1] * fx
    return top * (1 - fy) + bottom * fy


def sprig_box(conifer, index):
    """Where fir sprig ``index`` sits in its cell, in pixels: as tall as the cell, as wide as its aspect allows."""
    left, top, right, bottom = conifer["SPRIGS"][index]
    inner = NEEDLE_ATLAS[0] // 4 - 2 * NEEDLE_GUTTER
    w = round(inner * (right - left) / (bottom - top))
    x = index * (NEEDLE_ATLAS[0] // 4) + NEEDLE_GUTTER + (inner - w) // 2
    return x, NEEDLE_GUTTER, w, inner


def paint_tuft(blur, size, kind, rng):
    """A pine shoot seen from the side: long needles fanning up from a short stem, with the gaps closed so the tuft
    stays solid in the cut-out as it mips down."""
    p = TUFTS[kind]
    tone = numpy.zeros((size, size), dtype=numpy.float32)
    alpha = numpy.zeros((size, size), dtype=numpy.float32)
    for _ in range(p["needles"]):
        s = rng.uniform(0, 1)
        start = numpy.array([0.5 + rng.uniform(-0.03, 0.03), 0.05 + 0.4 * s])
        a = numpy.clip(rng.normal(0, p["spread"] * 0.55), -p["spread"] * 1.6, p["spread"] * 1.6) * (0.6 + 0.6 * s)
        length = rng.uniform(*p["length"]) * (1 - 0.45 * s) * (1 - 0.25 * abs(a))
        direction = numpy.array([math.sin(a), math.cos(a)])
        steps = max(2, int(length * size * 2))
        t = numpy.linspace(0, 1, steps)[:, None]
        pts = (start[None, :] + direction[None, :] * length * t) * (size - 1)
        shade = 0.62 + 0.25 * rng.uniform() + 0.13 * t[:, 0]
        for ox, oy in ((0, 0), (1, 0), (0, 1)):
            xi = numpy.clip(numpy.round(pts[:, 0]).astype(int) + ox, 0, size - 1)
            yi = numpy.clip(numpy.round(pts[:, 1]).astype(int) + oy, 0, size - 1)
            numpy.maximum.at(tone, (yi, xi), shade)
            alpha[yi, xi] = 1.0
    filled = blur(blur(alpha, 3), 3) > 0.3
    coverage = numpy.maximum(alpha, filled.astype(numpy.float32))
    return numpy.where(alpha > 0, tone, 0.5), coverage


def srgb(hex_colour):
    return numpy.array([int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5)], dtype=numpy.float32)


def stamp(rgb, alpha, xs, ys, colour, width):
    """Set the pixels under a polyline's samples (``xs``, ``ys`` in pixels), ``width`` pixels wide."""
    n = rgb.shape[0]
    for ox in range(width):
        for oy in range(width):
            xi = numpy.clip(numpy.round(xs).astype(int) + ox, 0, n - 1)
            yi = numpy.clip(numpy.round(ys).astype(int) + oy, 0, n - 1)
            rgb[yi, xi] = colour
            alpha[yi, xi] = 1.0


def paint_litter(blur, cones, twigs, rng):
    """A ragged mat of fallen conifer needles in colour: dark duff showing between layered needles (the lower layers
    darker), a few spruce cones with their shadows, and twigs. Painted at twice the size and averaged down; the
    outline is the duff's ragged edge and the needles straying over it."""
    S = 2
    n = (LITTER_CELL - 2 * NEEDLE_GUTTER) * S
    per_m = n / LITTER_SPAN
    rgb = numpy.zeros((n, n, 3), dtype=numpy.float32)
    alpha = numpy.zeros((n, n), dtype=numpy.float32)
    yy, xx = (numpy.mgrid[0:n, 0:n].astype(numpy.float32) + 0.5) / n * 2 - 1
    r, a = numpy.hypot(xx, yy), numpy.arctan2(yy, xx)
    phases = rng.uniform(0, math.tau, 3)
    reach = 0.84 + 0.1 * numpy.sin(3 * a + phases[0]) + 0.07 * numpy.sin(5 * a + phases[1]) + 0.04 * numpy.sin(11 * a + phases[2])
    fine = blur(rng.uniform(0, 1, (n, n)).astype(numpy.float32), 6)
    ragged = reach * (0.92 + 0.5 * (fine - fine.mean()))
    duff = r < ragged
    mottle = blur(rng.uniform(0, 1, (n, n)).astype(numpy.float32), 24)
    mottle = ((mottle - mottle.min()) / max(1e-6, float(numpy.ptp(mottle))))[..., None]
    d0, d1, d2 = (srgb(c) for c in LITTER["duff"])
    base = numpy.where(mottle < 0.5, d0 + (d1 - d0) * (mottle * 2), d1 + (d2 - d1) * (mottle * 2 - 1))
    rgb[duff] = base[duff]
    alpha[duff] = 1.0
    colours = [srgb(c) for c, _w in LITTER["needles"]]
    weights = numpy.array([w for _c, w in LITTER["needles"]])
    weights = weights / weights.sum()
    count = int(3600 * (n / 984) ** 2)
    for i in range(count):
        # Needles fall densest in the middle; a few stray past the duff's edge.
        while True:
            x, y = rng.uniform(-1, 1, 2)
            edge = reach[min(n - 1, int((y + 1) / 2 * n)), min(n - 1, int((x + 1) / 2 * n))] * 1.08
            rr = math.hypot(x, y)
            if rr < edge and rng.uniform() > (rr / edge) ** 4:
                break
        length = rng.uniform(0.028, 0.048) * per_m
        turn, bend = rng.uniform(0, math.tau), rng.uniform(-0.15, 0.15)
        t = numpy.linspace(-0.5, 0.5, max(4, int(length)))
        cx, cy = (x + 1) / 2 * n, (y + 1) / 2 * n
        depth = 0.55 + 0.45 * (i / count)  # the lower layers sit in shade
        colour = colours[rng.choice(len(colours), p=weights)] * depth * rng.uniform(0.85, 1.12)
        stamp(rgb, alpha, cx + numpy.cos(turn + bend * t) * t * length, cy + numpy.sin(turn + bend * t) * t * length, numpy.clip(colour, 0, 1), 2)
    twig = srgb(LITTER["twig"])
    for _ in range(twigs):
        cx, cy = rng.uniform(0.25, 0.75, 2) * n
        turn, length = rng.uniform(0, math.tau), rng.uniform(0.18, 0.32) * per_m
        t = numpy.linspace(-0.5, 0.5, int(length))
        wobble = numpy.cumsum(rng.normal(0, 0.02, len(t)))
        xs, ys = cx + numpy.cos(turn + wobble) * t * length, cy + numpy.sin(turn + wobble) * t * length
        stamp(rgb, alpha, xs, ys, twig * rng.uniform(0.8, 1.1), 5)
        for _k in range(rng.randint(1, 4)):  # side shoots
            j = rng.randint(len(t) // 5, len(t) - 1)
            side = turn + wobble[j] + rng.choice([-1, 1]) * rng.uniform(0.5, 0.9)
            s = numpy.linspace(0, 1, int(length * 0.25)) * length * 0.25
            stamp(rgb, alpha, xs[j] + numpy.cos(side) * s, ys[j] + numpy.sin(side) * s, twig * 0.9, 3)
    px, py = (xx + 1) / 2 * n, (yy + 1) / 2 * n
    for _ in range(cones):
        # A spruce cone lying on its side: an ellipse of overlapping scales, narrowing to its tip, its shadow under it.
        cx, cy = rng.uniform(0.22, 0.78, 2) * n
        turn = rng.uniform(0, math.tau)
        half_l, half_w = rng.uniform(0.05, 0.075) * per_m, rng.uniform(0.016, 0.022) * per_m
        c, s = math.cos(turn), math.sin(turn)
        u, v = (px - cx) * c + (py - cy) * s, -(px - cx) * s + (py - cy) * c
        shape = (u / half_l) ** 2 + (v / (half_w * (1 - 0.35 * numpy.clip(u / half_l, 0, 1)))) ** 2
        shadow = (shape < 1.9) & (shape >= 1.0)
        rgb[shadow] *= 0.5
        alpha[shadow & (r < ragged * 1.1)] = 1.0
        body = shape < 1.0
        scales = 0.5 + 0.5 * numpy.cos(u / (half_l * 0.09) + numpy.abs(v) / (half_w * 0.35) * 2.2)
        shade = (0.55 + 0.45 * scales) * (1.0 - 0.45 * shape) * (0.9 + 0.1 * numpy.sign(-v))
        dark, light = srgb(LITTER["coneDark"]), srgb(LITTER["cone"])
        cone = dark + (light - dark) * shade[..., None]
        rgb[body] = cone[body]
        alpha[body] = 1.0
    # Average down: a texel is solid when most of its samples are, and transparent texels take the mean colour, so
    # mips don't fringe dark.
    m = n // S
    cover = alpha.reshape(m, S, m, S).sum(axis=(1, 3))
    colour = (rgb * alpha[..., None]).reshape(m, S, m, S, 3).sum(axis=(1, 3)) / numpy.maximum(1e-6, cover)[..., None]
    solid = cover >= S * S / 2
    colour[~solid] = colour[solid].mean(axis=0)
    return numpy.clip(colour, 0, 1), solid.astype(numpy.float32)


def needle_atlas(conifer, needles, needle_alpha):
    """Four fir sprigs (conifer_crown.py's cut-outs, aspect kept) and four painted pine tufts, greyscale with alpha."""
    width, height = NEEDLE_ATLAS
    size = width // 4
    inner = size - 2 * NEEDLE_GUTTER
    pixels = numpy.zeros((height, width, 4), dtype=numpy.float32)
    pixels[:, :, :3] = 0.5
    twig = conifer["needle_image"](needles, needle_alpha)
    edge = twig.size[0]
    px = numpy.empty(edge * edge * 4, dtype=numpy.float32)
    twig.pixels.foreach_get(px)
    px = px.reshape(edge, edge, 4)
    bpy.data.images.remove(twig)
    k = edge / 2048
    for index, (left, top, right, bottom) in enumerate(conifer["SPRIGS"]):
        crop = px[round(edge - bottom * k):round(edge - top * k), round(left * k):round(right * k)]
        x, y, w, h = sprig_box(conifer, index)
        for channel in (0, 3):
            block = resample(crop[:, :, channel], h, w)
            if channel == 0:
                pixels[y:y + h, x:x + w, :3] = block[:, :, None]
            else:
                pixels[y:y + h, x:x + w, 3] = block
    for index, name in enumerate(NEEDLE_CELLS[4:]):
        tone, alpha = paint_tuft(conifer["blur"], inner, name.split("-")[0], numpy.random.RandomState(5700 + index))
        x, y = index * size + NEEDLE_GUTTER, size + NEEDLE_GUTTER
        pixels[y:y + inner, x:x + inner, :3] = tone[:, :, None]
        pixels[y:y + inner, x:x + inner, 3] = alpha
    litter_inner = LITTER_CELL - 2 * NEEDLE_GUTTER
    for (x, y), seed, cones, twigs in LITTER_CELLS.values():
        colour, alpha = paint_litter(conifer["blur"], cones, twigs, numpy.random.RandomState(seed))
        x, y = x + NEEDLE_GUTTER, y + NEEDLE_GUTTER
        pixels[y - NEEDLE_GUTTER:y + litter_inner + NEEDLE_GUTTER, x - NEEDLE_GUTTER:x + litter_inner + NEEDLE_GUTTER, :3] = colour[0, 0]
        pixels[y:y + litter_inner, x:x + litter_inner, :3] = colour
        pixels[y:y + litter_inner, x:x + litter_inner, 3] = alpha
    image = bpy.data.images.new("greyhaven-pines-needles", width, height, alpha=True)
    image.pixels.foreach_set(pixels.ravel())
    image.file_format = "PNG"
    image.pack()
    return image


def tuft_cell_uvs(name):
    """greyhaven_trees.py's card corners for a tuft cell (its ``leaf_cell_uvs``, on this atlas)."""
    row, col = divmod(NEEDLE_CELLS.index(name), 4)
    width, height = NEEDLE_ATLAS
    return [((col + du) * NEEDLE_CELL / width, (row + dv) * NEEDLE_CELL / height) for du, dv in ((0, 0), (1, 0), (1, 1), (0, 1))]


def litter_cell_uv(name):
    """A litter cell's inner corners (u0, v0, u1, v1), inside its gutter."""
    (x, y), *_rest = LITTER_CELLS[name]
    width, height = NEEDLE_ATLAS
    return ((x + NEEDLE_GUTTER) / width, (y + NEEDLE_GUTTER) / height, (x + LITTER_CELL - NEEDLE_GUTTER) / width, (y + LITTER_CELL - NEEDLE_GUTTER) / height)


# ------------------------------------------------------------------------------------------------------------- shape


def windswept(spec, branches, rng):
    """Cut the upwind limbs short and lean the tree downwind (+X), more towards the top: a crag pine's flag shape."""
    for b in branches[1:]:
        reach = b["points"][-1] - b["points"][0]
        if reach.x < -0.25 * reach.xy.length:
            keep = rng.uniform(0.3, 0.55)
            start = b["points"][0]
            b["points"] = [start + (p - start) * keep for p in b["points"]]
            b["radii"] = [r * (0.6 + 0.4 * keep) for r in b["radii"]]


def shear(branches, clumps, wind, height):
    def move(p):
        return Vector((p.x + wind * height * max(0.0, p.z / height) ** 1.6, p.y, p.z))
    for b in branches:
        b["points"] = [move(p) for p in b["points"]]
    return [(move(c), r, t) for c, r, t in clumps]


def trunk_at(trunk, z):
    """The trunk's axis point and radius at height ``z``."""
    pts, rad = trunk["points"], trunk["radii"]
    for i in range(len(pts) - 1):
        if pts[i + 1].z >= z:
            t = (z - pts[i].z) / max(1e-6, pts[i + 1].z - pts[i].z)
            return pts[i].lerp(pts[i + 1], t), rad[i] + (rad[i + 1] - rad[i]) * t
    return pts[-1].copy(), rad[-1]


def old_growth(trees, spec, trunk, rng):
    """The old growth's extra wood (#844): dead limb stubs up the clean bole and buttress roots running out over the
    ground from the foot. Each is a level-1 branch marked ``extra`` with its own bark; neither joins the collision."""
    out = []
    stubs, roots = spec.get("stubs"), spec.get("roots")
    if stubs:
        height = spec["height"]
        for k in range(stubs["count"]):
            share = stubs["span"][0] + (stubs["span"][1] - stubs["span"][0]) * (k + rng.uniform(0.1, 0.9)) / stubs["count"]
            at, radius = trunk_at(trunk, share * height)
            around = k * trees["GOLDEN_ANGLE"] + rng.uniform(-0.4, 0.4)
            side = Vector((math.cos(around), math.sin(around), 0))
            droop = math.radians(rng.uniform(-8, 22))
            d = (side * math.cos(droop) - Vector((0, 0, math.sin(droop)))).normalized()
            r = stubs["radius"] * rng.uniform(0.6, 1.1) * (1.0 - 0.4 * share)
            length = rng.uniform(*stubs["length"]) * (1.0 - 0.3 * share)
            stub = trees["grow"](at + side * radius * 0.7, d, length + radius * 0.3, r, r * 0.5, 2, 0.08, -0.02, rng)
            stub.update(level=1, sides=4, broken=True, extra=True, bark=("deadwood", stubs["tint"]))
            out.append(stub)
    if roots:
        lower = spec["bark"][0]
        base = trunk["radii"][0]
        phase = rng.uniform(0, math.tau)
        for k in range(roots["count"]):
            around = phase + math.tau * k / roots["count"] + rng.uniform(-0.25, 0.25)
            side = Vector((math.cos(around), math.sin(around), 0))
            r = base * roots["radius"] * rng.uniform(0.75, 1.15)
            length = rng.uniform(*roots["length"])
            # Half sunk: the root leaves the flare at its own radius above the ground and dives gently as it runs out.
            start = Vector((0, 0, r * rng.uniform(0.3, 0.6))) + side * base * 0.35
            root = trees["grow"](start, side + Vector((0, 0, -0.1)), length, r, r * 0.3, 4, 0.1, -0.04, rng)
            # The axis no deeper than 0.4 m, and its underside no deeper than 0.48 m whatever the trunk's size (#987).
            root["points"] = [Vector((p.x, p.y, max(-0.4, -0.48 + rad, p.z))) for p, rad in zip(root["points"], root["radii"])]
            root.update(level=1, sides=5, broken=False, extra=True, bark=lower)
            out.append(root)
    return out


def split_trunk(spec, branches):
    """Give every branch its bark: the trunk changes from the lower to the upper bark at the split; limbs take the
    upper. The trunk becomes two tubes meeting at one ring."""
    lower, upper, share = spec["bark"]
    trunk = branches[0]
    out = []
    pts, rad = trunk["points"], trunk["radii"]
    cut = round(share * (len(pts) - 1))
    if 0 < cut < len(pts) - 1:
        out.append(dict(trunk, points=pts[:cut + 1], radii=rad[:cut + 1], broken=False, bark=lower))
        out.append(dict(trunk, points=pts[cut:], radii=rad[cut:], bark=upper))
    else:
        out.append(dict(trunk, bark=lower if cut else upper))
    return out + [dict(b, bark=b.get("bark", upper)) for b in branches[1:]]


def bark_mesh(trees, branches, sides_share, ring_share, min_radius, max_level, rng, extras=True):
    """greyhaven_trees.py's bark tubes, each branch on its own cell and tint; ``extras`` keeps stubs and roots."""
    buffers = ([], [], [], [])
    for b in branches:
        if b["level"] > max_level or (b["level"] and b["radii"][0] < min_radius) or (b.get("extra") and not extras):
            continue
        cell, tint = b["bark"]
        sides = max(3, round(b["sides"] * sides_share))
        trees["tube"](b, sides, ring_share, BARK_SLOTS[cell], trees["lin"](tint), rng, buffers, True)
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


class FirCrown:
    """The crown profile conifer_crown.py's tiers read (its ``Crown``), measured from the grown trunk: a cone from the
    crown base to the top."""

    def __init__(self, trunk, base, top, reach, profile=None):
        self.points = trunk["points"]
        self.zb, self.zt, self.reach = base, top, reach
        self.radii = [reach]
        self.profile = profile

    def axis(self, z):
        pts = self.points
        for a, b in zip(pts, pts[1:]):
            if b.z >= z:
                t = (z - a.z) / max(1e-6, b.z - a.z)
                return Vector((a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, z))
        return Vector((pts[-1].x, pts[-1].y, z))

    def radius(self, z):
        h = max(0.0, min(1.0, (z - self.zb) / (self.zt - self.zb)))
        if self.profile:
            a, b = self.profile
            return self.reach * (1.0 - h ** a) ** b + 0.15
        return self.reach * (1.0 - h) ** 0.9 + 0.15


def fir_crown(conifer, trees, spec, trunk, collection, bark_mat, needle_mat, needle_image, seed):
    """conifer_crown.py's tiered crown with this kit's tier count, palette and needle cells; the skirts go on the bark
    atlas's flat cell."""
    crown = spec["crown"]
    g = conifer["build_crown"].__globals__
    g.update(TIERS=crown["tiers"], CROWN_FLOOR=0.0, NEEDLE_SHADE=crown["shade"], NEEDLE_MID=crown["mid"], NEEDLE_SUN=crown["sun"], CORE=crown["core"])
    g["sprig_uv"] = lambda region: fir_sprig_uv(conifer, region)
    if crown.get("sag", 1.0) != 1.0 or "ragged" in crown:
        # The old growth's tiers (#844): ``sag`` scales their droop, and ``ragged`` (least and most share of the
        # tier's reach) shortens some whorls and lengthens others, and each branch in them, so a tall crown is an
        # uneven stack rather than regular discs.
        whorls = g["tiers"]
        uneven = random.Random(seed + 7)

        def old_tiers(profile, rng):
            levels = whorls(profile, rng)
            for tier in levels:
                tier.sag *= crown.get("sag", 1.0)
                if "ragged" in crown:
                    f = uneven.uniform(*crown["ragged"])
                    tier.arms = [(a, length * f * uneven.uniform(0.8, 1.12)) for a, length in tier.arms]
                    tier.reach = max(length for _a, length in tier.arms)
            return levels
        g["tiers"] = old_tiers
    profile = FirCrown(trunk, spec["height"] * crown["base"], spec["height"] - 0.1, crown["reach"], crown.get("profile"))
    core, needles = conifer["build_crown"](profile, needle_image, seed, crown["cards"], collection)
    for obj, mat in ((core, bark_mat), (needles, needle_mat)):
        old = list(obj.data.materials)
        obj.data.materials.clear()
        obj.data.materials.append(mat)
        for m in old:
            if m and m.users == 0:
                bpy.data.materials.remove(m)
    flat = trees["bark_cell_uv"]("flat", 0.5, 0.5)
    uv = core.data.uv_layers.new(name="UVMap")
    for item in uv.data:
        item.uv = flat
    return core, needles


def fir_sprig_uv(conifer, region):
    """conifer_crown.py's ``sprig_uv`` on this atlas: the sprig's box in its cell, with the sprig's own aspect."""
    index = conifer["SPRIGS"].index(region)
    left, top, right, bottom = region
    x, y, w, h = sprig_box(conifer, index)
    width, height = NEEDLE_ATLAS
    return (x / width, y / height, (x + w) / width, (y + h) / height), (right - left) / (bottom - top)


def litter_mesh(spec, lod_level):
    """Needle litter: flat quads of the litter cells strung along a wandering spine, each a millimetre above the one
    before and ``FLOAT`` above the ground, turned at random. ``lod1`` keeps a seeded share of them, grown to cover the
    same ground."""
    p = spec["litter"]
    rng = random.Random(spec["seed"])
    phase, wander = rng.uniform(0, math.tau), rng.uniform(0.2, 0.35)
    quads = []
    for k in range(p["quads"]):
        s = (k + rng.uniform(0.1, 0.9)) / p["quads"] - 0.5
        x = s * p["length"]
        y = wander * p["width"] * math.sin(phase + s * 4.2) + rng.uniform(-0.3, 0.3) * p["width"]
        quads.append((x, y, rng.uniform(*p["size"]), rng.uniform(0, math.tau), rng.choice(sorted(LITTER_CELLS)), rng.uniform(0.86, 1.0)))
    if lod_level == 1:
        picked = sorted(random.Random(spec["seed"] + 3).sample(range(len(quads)), round(len(quads) * LITTER_LOD1["keep"])))
        kept = [quads[i] for i in picked]
        grow = LITTER_LOD1["grow"] / math.sqrt(len(kept) / len(quads))
        quads = [(x, y, size * grow, turn, cell, grey) for x, y, size, turn, cell, grey in kept]
    verts, faces, uvs, colours = [], [], [], []
    for i, (x, y, size, turn, cell, grey) in enumerate(quads):
        u0, v0, u1, v1 = litter_cell_uv(cell)
        c, s = math.cos(turn) * size / 2, math.sin(turn) * size / 2
        z = FLOAT + 0.001 * i
        start = len(verts)
        for (du, dv), uv in zip(((-1, -1), (1, -1), (1, 1), (-1, 1)), ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
            verts.append((x + du * c - dv * s, y + du * s + dv * c, z))
            uvs.append(uv)
        faces.append((start, start + 1, start + 2, start + 3))
        colours.append((grey, grey * rng.uniform(0.97, 1.0), grey * rng.uniform(0.94, 1.0)))
    mesh = bpy.data.meshes.new("needle-litter")
    mesh.from_pydata(verts, [], faces)
    uv = mesh.uv_layers.new(name="UVMap")
    col = mesh.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    for poly, colour in zip(mesh.polygons, colours):
        for li in poly.loop_indices:
            uv.data[li].uv = uvs[mesh.loops[li].vertex_index]
            col.data[li].color = (*colour, 1.0)
    return mesh, len(quads)


# -------------------------------------------------------------------------------------------------------------- build


def build(piece, lod_level, collection, inputs, individual=1):
    """Build one individual of a piece at one level into ``collection``; return its objects (bark first) and
    observations."""
    trees = runpy.run_path(inputs["trees"])
    spec = trees["vary_spec"](PIECES[piece], individual)
    conifer = runpy.run_path(inputs["conifer"])
    if "litter" in spec:
        needle_mat = trees["leaf_material"](needle_atlas(conifer, inputs["needles"], inputs["needleAlpha"]))
        needle_mat.name = NEEDLE_MATERIAL
        mesh, quads = litter_mesh(spec, lod_level)
        mesh.materials.append(needle_mat)
        # Litter lies still on the ground: _WIND all zero, as every piece carries it (#987).
        mesh.attributes.new("_WIND", "QUATERNION", "POINT")
        obj = bpy.data.objects.new(piece, mesh)
        collection.objects.link(obj)
        return [obj], {"recipe": RECIPE, "piece": piece, "level": lod_level, "seed": spec["seed"], "litterQuads": quads}
    trees["build_crown"].__globals__["leaf_cell_uvs"] = tuft_cell_uvs
    rng = random.Random(spec["seed"])
    branches = trees["skeleton"](spec, rng)
    if spec.get("wind"):
        windswept(spec, branches, rng)
    crown = spec["crown"]
    tufted = bool(crown) and "tiers" not in crown
    clumps = trees["crown_clumps"](spec, branches, rng) if tufted else []
    bury = trees["BURY"]
    if clumps:
        top = max(c.z + r * 1.05 for c, r, _t in clumps) + crown["card"] * 0.3
    else:
        top = max(p.z for b in branches for p in b["points"])
    clumps = trees["scale_tree"](branches, clumps, (spec["height"] + bury) / (top + bury))
    if spec.get("wind"):
        clumps = shear(branches, clumps, spec["wind"], spec["height"])
    bark_mat = trees["bark_material"](bark_atlas(trees, inputs["bark"]), BARK_MATERIAL)
    observations = {"recipe": RECIPE, "piece": piece, "individual": individual, "level": lod_level, "seed": spec["seed"],
                    "height": round(spec["height"], 3), "branches": len(branches)}
    collision = trees["collision_mesh"](branches) if lod_level == 0 else None
    branches = branches + old_growth(trees, spec, branches[0], random.Random(spec["seed"] + 5))
    barked = split_trunk(spec, branches)
    bark_rng = random.Random(spec["seed"] + 1)
    if lod_level == 0:
        bark = bark_mesh(trees, barked, 1.0, 1.0, 0.0, 99, bark_rng)
    elif not crown:
        p = BARE_LODS[lod_level]
        bark = bark_mesh(trees, barked, p["sides"], p["rings"], p["minRadius"], 99, bark_rng)
    elif lod_level == 1:
        bark = bark_mesh(trees, barked, LOD1["sides"], LOD1["rings"], LOD1["minRadius"], 99, bark_rng)
    else:
        bark = bark_mesh(trees, barked, LOD2["sides"], 0.5, 0.0, LOD2["maxLevel"], bark_rng, extras=False)
    bark.materials.append(bark_mat)
    bark_obj = bpy.data.objects.new(piece, bark)
    collection.objects.link(bark_obj)
    objects = [bark_obj]
    if crown:
        needle_image = needle_atlas(conifer, inputs["needles"], inputs["needleAlpha"])
        needle_mat = trees["leaf_material"](needle_image)
        needle_mat.name = NEEDLE_MATERIAL
        if tufted:
            core, leaves = trees["build_crown"](spec, clumps, random.Random(spec["seed"] + 2), collection, bark_mat, needle_mat)
        else:
            core, leaves = fir_crown(conifer, trees, spec, branches[0], collection, bark_mat, needle_mat, needle_image, spec["seed"] + 2)
        observations.update(coreTriangles=trees["triangles"](core), cardsBefore=len(leaves.data.polygons))
        if lod_level == 0:
            objects += [core, leaves]
        else:
            lod = runpy.run_path(inputs["lod"])
            cards = lod["read_cards"](leaves)
            if lod_level == 1:
                keep_rng = random.Random(spec["seed"] + 3)
                kept = [card for card in cards if keep_rng.random() < LOD1["keep"]]
                lod["write_cards"](leaves, kept, LOD1["grow"] / math.sqrt(LOD1["keep"]))
                observations["cardsAfter"] = len(kept)
                objects += [core, leaves]
            else:
                grey = lod["card_grey"](leaves)
                if tufted:
                    p = dict(LOD2["hull"], hullTriangles=crown.get("hull", LOD2["hull"]["hullTriangles"]))
                    shell = lod["inflated_core"](cards, core, p, collection)
                else:
                    p = LOD2["envelope"]
                    shell = lod["envelope"](cards, core, p, collection)
                    flat = trees["bark_cell_uv"]("flat", 0.5, 0.5)
                    uv = shell.data.uv_layers.new(name="UVMap")
                    for item in uv.data:
                        item.uv = flat
                lod["colour_hull"](shell, cards, core, p, grey)
                observations["hullTriangles"] = trees["triangles"](shell)
                # Bark wholly inside the shell is never seen.
                bm = bmesh.new()
                bm.from_mesh(shell.data)
                bvh = BVHTree.FromBMesh(bm)
                bm.free()
                bm = bmesh.new()
                bm.from_mesh(bark)
                hidden = [f for f in bm.faces if all(lod["inside"](bvh, v.co) for v in f.verts)]
                bmesh.ops.delete(bm, geom=hidden, context="FACES")
                bm.to_mesh(bark)
                bm.free()
                for gone in (leaves, core):
                    bpy.data.objects.remove(gone)
                objects.append(shell)
    observations["barkTriangles"] = trees["triangles"](bark_obj)
    # The wind's hierarchy on every vertex (#987): bark and Scots pine tufts from their branches, as greyhaven_trees.py
    # does; a spruce's tiers, which grow from the trunk alone, by their reach (``fir_wind``).
    field = trees["wind_field"](branches)
    for obj in objects:
        role = "bark" if obj is bark_obj else "leaves" if crown and obj is leaves else "crown"
        if role != "bark" and not tufted:
            fir_wind(obj, branches[0], role, trees["LEAF_WIND"])
        else:
            trees["write_wind"](obj, field, role)
    if collision:
        observations["collisionMesh"] = collision
    return objects, observations


def fir_wind(obj, trunk, role, leaf_wind):
    """``_WIND`` on a spruce's tiers (#987), which grow from the trunk alone: the branch weight by how far out from the
    trunk a vertex reaches (raised to at least ``leaf_wind``), flutter on the sprig cards, and a phase per tier band and
    sector of the crown, so each tier's limb moves as one."""
    reach = []
    for v in obj.data.vertices:
        co = obj.matrix_world @ v.co
        axis, _radius = trunk_at(trunk, co.z)
        offset = Vector((co.x - axis.x, co.y - axis.y))
        reach.append((offset.length, math.atan2(offset.y, offset.x), co.z))
    widest = max((r for r, _a, _z in reach), default=1.0) or 1.0
    values = []
    for r, angle, z in reach:
        weight = leaf_wind + (1.0 - leaf_wind) * min(1.0, r / widest) ** 1.1
        sector = int((angle + math.pi) / (math.tau / 12)) % 12
        values += (weight, 1.0 if role == "leaves" else 0.0, ((int(z / 1.2) * 7 + sector) * 0.6180339) % 1.0, 0.0)
    obj.data.attributes.new("_WIND", "QUATERNION", "POINT").data.foreach_set("value", values)


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    piece, lod_level = arguments["piece"], arguments["level"]
    objects, observations = build(piece, lod_level, bpy.context.scene.collection, inputs, arguments.get("individual", 1))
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
    result.data.calc_loop_triangles()
    observations["triangles"] = len(result.data.loop_triangles)
    bpy.ops.object.select_all(action="DESELECT")
    result.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=False, export_vertex_color="ACTIVE",
        export_all_vertex_colors=False, export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False, export_attributes=True)
    runpy.run_path(inputs["trees"])["pack_wind"](output_path)
    return observations
