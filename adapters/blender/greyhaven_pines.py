"""Greyhaven pines for mmorpg (docs/greyhaven-pines.md, #569, #844, #1016): six upland conifers of the Bandit
Highlands, Greyfang Ridge and Hollowpine Reach, made to stand with the broadleaf ``greyhaven-trees``.

The recipe reuses its siblings rather than copying them. The declared inputs are:

* ``trees``: ``greyhaven_trees.py``. Its MTree skeleton from branch levels grows the Scots pines, the sapling and the snag, and
  its bark tubes (with the root flare buried below the ground), trunk collision tube and bark material serve every pine; every crown is shaded with its rays through the cards and bark, and its card mesh, sky
  measure and far hull core (``card_mesh``, ``sky_through``, ``lod2_core``) serve this kit's cards too;
* ``conifer``: ``conifer_crown.py``, the reworked ``greyhaven-nature`` fir, for its sprig cut-outs of the Poly Haven
  ``fir_tree_01`` twig atlas, which fill four needle cells;
* ``lod``: ``nature_lod.py``, for the far levels (cards, clump hulls and the fir envelope);
* ``bark``: the catalogued CC0 Quaternius ``Bark_NormalTree`` image, made a greyscale furrowed cell, and ``barkNormal``,
  its normal map, the cell's relief (#1023);
* ``needles`` and ``needleAlpha``: the catalogued CC0 Poly Haven ``fir_tree_01`` twig colour and alpha maps;
* ``mtree``: ``mtree_tree.py``, the kits' adapter to MTree (#1138), and ``mtreeArchive``, the pinned MTree release
  (``src/mtree.ts``): every tree grows with it.

So the kit has two materials: the opaque bark atlas (furrowed lower bark, flaky orange upper Scots pine bark,
silvery dead wood and a flat white cell for the far hulls) and the cut-out needle atlas (four fir sprig sprays, two
Scots pine tuft clusters and the sapling's two shoots). Both are greyscale and every colour comes from ``COLOR_0``; each
has a tangent-space normal map in its own layout (#1023): bark relief, and every painted needle rolled about its axis
and round.

The spruces and firs are grown with MTree (#1138), the owner's golden standard for the tree kits: its trunk, branch
and twig functions grow the tree, its manifold mesher makes the trunk and branches one connected, UV-mapped mesh in
which every branch grows out of its parent, its leaf distribution scatters the fir sprig cards over the twigs, and the
wind is read from its branch hierarchy. The trunk's foot is displaced under a spherical gradient, as the reference
video does. The Scots pines (#1016) grow from their branch levels: a few irregular limbs high on a trunk that is not quite
straight, their branches and shoots carrying needle-tuft clusters, gathered into pads with gaps between them. Their bark turns
from grey furrowed at the foot to orange flaking above over a band, along a ragged line. No crown has an opaque core.
Every card's normal bends towards the crown's overall shape, and its ``COLOR_0`` is the light reaching it through the
crown (darker deep inside and under the branches), from the species' shade to its sun colour. A crown of cards costs
overdraw where a core used to hide what lay behind it, so the cards are few and full, the dark ones deep inside are
dropped and the rest drawn from the crown's outside in.

The cathedral forest's old growth (#844, mmorpg#1302) adds four towering trees, 24 to 38 m, with clean boles, dead
limb stubs and buttress roots and their crowns high up, and ``needle-litter``, walk-through flat quads of two painted
litter cells in the needle atlas's top half (scatter levels 0 and 1 only). The sapling carries a clump
crown on its branches and the snag none.

``level`` picks the level of detail, built from the same skeleton in the same frame: ``1`` keeps a seeded share of
the cards (grown to keep the coverage) and only the thicker bark, with half the sides and rings; ``2`` replaces the
cards with ``nature_lod.py``'s clump hull (pines) or tier envelope (spruces), and keeps only trunk and limbs, minus
what the shell hides. A spruce's or fir's levels are MTree's same tree meshed with fewer sides (``MTREE_LODS``). The
snag's levels only thin its bark.

The arguments are ``piece``, ``level`` and optionally ``individual``. The origin is the trunk's foot on the ground.
Blender coordinates are Z up; the GLB is exported +Y up. Everything is seeded (``random.Random`` and
``numpy.random.RandomState``).
"""
import math
import random
import runpy

import bmesh
import bpy
import numpy
from mathutils import Color, Vector, noise
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

RECIPE = "greyhaven-pines-v2"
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
# The Scots pines' needle-tuft clusters (#1016), painted at true size on a cell ``TUFT_CELL`` metres across: a short
# ``stem`` (share of the cell) fanning out ``fan`` degrees each way into ``shoots`` shoots reaching up to ``reach`` of the
# cell, each carrying a brush of ``needles`` needle pairs (``needle`` m long, ``width`` pixels) along its last ``brush``
# share, ``spread`` degrees from it. A cluster's tone averages
# ``TUFT_TONE``; a faint halo of alpha ``HALO`` (below the cut-out's 0.5, so it never shows up close) around every
# tuft and sprig keeps them whole in the far mips, where averaging would otherwise drop them under the cut-out.
TUFT_CELL, TUFT_TONE, HALO = 0.62, 0.8, 0.4
# A fir sprig spray: under the main sprig, pairs of smaller sprigs branching from its stem, one to each side; per pair
# the height range (share of the cell) they branch at, how far they turn from it (degrees) and their length (share).
SPRAY = [(0.1, 0.22, (48, 64), (0.5, 0.6)), (0.3, 0.46, (28, 40), (0.55, 0.66))]
TUFTS = {"tuft": {"stem": 0.16, "shoots": 10, "fan": 74, "reach": 0.52, "needles": 90, "width": 2, "needle": (0.07, 0.11), "brush": 0.6, "spread": (20, 68)}}
# The sapling's painted shoots: needles per tuft, needle length (share of the cell) and spread (radians from the shoot).
SHORT_TUFT = {"needles": 170, "length": (0.32, 0.6), "spread": 0.95}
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
# Relief (#1023): both atlases carry a tangent-space normal map in their own layout, as greyhaven_trees.py's do. The
# furrowed bark cell's is the catalogued source's (``barkNormal``); the flaky and dead-wood cells' come from heights
# painted with their colour, ``flaky`` and ``deadwood`` texels deep. The painted pine tufts: every needle rolled about
# its own axis (a Gaussian slope, ``roll``) and round across it (``round``, the slope at its edges); the fir sprays (a
# photograph), the sapling's shoots and the litter, which have no geometry to draw from: their coverage blurred
# ``pillow`` px into round edges, ``depth`` texels high, plus their tone's own detail (lighter is higher, ``detail``
# texels per unit of tone; the litter ``litter``).
BARK_RELIEF = {"flaky": 8.0, "deadwood": 5.0}
NEEDLE_RELIEF = {"roll": 0.6, "round": 1.2, "pillow": 1, "depth": 3.0, "detail": 5.0, "litter": 8.0}
FLOAT = 0.01  # needle litter above the ground (m); each quad a millimetre above the one before
LITTER_LOD1 = {"keep": 0.4, "grow": 0.95}
# The sapling's clump crown: lod1 keeps ``keep`` of its cards and its bark with half the sides and rings; lod2 its
# hull (``LOD2["hull"]``, also the Scots pines' lod2) or, for a spruce, the tier envelope (``LOD2["envelope"]``) and
# its trunk alone (its limbs are under a pixel wide there, and ``lod1`` draws none).
LOD1 = {"keep": 0.3, "grow": 0.92, "sides": 0.5, "rings": 0.5, "minRadius": 0.045}
LOD2 = {"sides": 0.4, "maxLevel": 0, "hull": {"inflate": 0.8, "fit": 0.85, "hullTriangles": 440, "neighbours": 8, "coreShare": 0.4, "gain": 0.85, "underside": 0.6},
        "envelope": {"bands": 16, "sectors": 12, "fit": 0.8, "neighbours": 8, "coreShare": 0.25, "gain": 0.8, "underside": 0.55}}
PINE_DETAIL = 3  # a Scots pine grows in steps this many times finer than its segments, so its branches fork where MTree puts them
BARE_LODS = {1: {"sides": 0.5, "rings": 0.5, "minRadius": 0.06}, 2: {"sides": 0.34, "rings": 0.34, "minRadius": 0.12}}
# A spruce's or fir's levels (#1138): MTree's same tree meshed with ``radial`` of the trunk's sides, drawing wood to
# MTree's hierarchy ``depth`` (1: trunk and branches; the twigs only carry the cards) and no thinner than ``minRadius``
# of the trunk's foot radius (a branch's outer part lies under its sprays), the old growth's stubs and roots with
# ``extras`` of their sides. As game conifers are built (SpeedTree's fronds), real wood is the trunk and the thick inner
# limbs only and the cards carry the rest: a tenth of the trunk's radius frees about 900 of a spruce's triangles for
# cards (#1141). ``lod1`` keeps ``keep`` of the cards, grown; ``lod2`` the trunk alone under the tier envelope.
MTREE_LODS = {0: {"radial": 1.0, "depth": 1, "minRadius": 0.1, "extras": 1.0},
              1: {"radial": 0.5, "depth": 1, "minRadius": 0.16, "extras": 0.5, "keep": 0.36, "grow": 0.94},
              2: {"radial": 0.4, "depth": 0, "minRadius": 0.0, "extras": 0.4}}
# Crown shading (#1016): how far a card's normal bends towards the crown's outline normal (the rest is its own face),
# and its tone from shade (0) to sun (1): ``floor`` in no light, plus ``range`` times the light reaching it (rays through
# the crown), less ``depth`` of that deep inside the crown, plus ``top`` towards the crown's top.
CONE_NORMAL = 0.6
CROWN_TONE = {"floor": 0.2, "range": 0.72, "depth": 0.6, "top": 0.12}
BARK_SHADE = 0.35  # bark this much darker at the crown's heart

# The species are data (#1042, docs/recipe-manifests.md): the manifest greyhaven-pines.json describes every piece and
# the family's settings, and each run takes the one piece it builds, resolved, as the declared input ``species``, read
# with greyhaven_trees.py's ``read_piece`` and ``Values`` (each value once, with its type). Five forms: a Scots pine's
# crown (``branches``, ``shoots`` and ``grow``: the needle pads of ``place_pads`` and the far levels), a spruce or
# fir grown with MTree (``crown`` and ``mtree``, #1138), the sapling's clump crown (``clump``, greyhaven_trees.py's
# ``build_crown``), the bare snag and the needle litter. The manifest's help says what each value does.
FAMILY = "greyhaven-pines"
MANIFEST_VERSION = 2
FORMS = ("grown", "mtree", "clump", "bare", "litter")
BARK_KINDS = ("furrowed", "flaky", "deadwood")
NEEDLE_KINDS = ("tuft", "sprig", "short")
# An MTree spruce's or fir's values (#1138): its crown (as the shading and levels read it) and MTree's own fields.
MTREE_CROWN = ("base", "reach", "cull")
MTREE_TRUNK = ("shape", "up", "randomness", "resolution", "endRadius")
MTREE_BRANCH = ("density", "radius", "endRadius", "gravity", "stiffness", "up", "flatness", "randomness", "split", "resolution", "phyllotaxis", "start", "end")
MTREE_FOOT = ("radius", "flare", "relief", "scale")
MTREE_SHAPES = {"conical": "Conical", "cylindrical": "Cylindrical", "tapered-cylindrical": "TaperedCylindrical", "tend-flame": "TendFlame", "flame": "Flame"}
# A Scots pine's needles and far levels (greyhaven_trees.py's ``grow_spec``) and its pads (``place_pads``).
GROW_NUMBERS = ("tip", "tube", "foliage", "cull", "outward", "roll", "crowd", "flat")
GROW_COUNTS = ("cards", "hull", "pads")
CLUMP_NUMBERS = ("along", "leaderFrom", "clump", "card", "inset")
CLUMP_COUNTS = ("hull", "fill", "cards", "core")


def pine_spec(trees, species):
    """The piece's spec as the recipe grows it, in greyhaven_trees.py's skeleton format (target height, trunk, leader,
    branch levels, seed) plus its bark (lower and upper, the share of the height where the upper takes over and, for a
    grown or MTree crown, the band over which it does), its crown and any old-growth ``stubs`` and ``roots``; its
    individuals' variation and their seed step (none for the litter, which has one)."""
    form = species["form"]
    values = trees["Values"](species["params"], f"{FAMILY} {species['piece']}")
    settings = trees["Values"](species["settings"], f"{FAMILY} settings")
    if form == "litter":
        spec = {"litter": {"length": values.number("litter.length"), "width": values.number("litter.width"), "quads": values.integer("litter.quads"),
                           "size": values.pair("litter.size")}, "seed": species["seed"]}
        values.done()
        settings.done()
        return spec, None, None
    spec = trees["trunk_spec"](values, species["seed"])
    spec["levels"] = [] if form == "mtree" else [trees["branch_level"](values, "limbs")]
    if form == "grown":
        spec["levels"] += [trees["branch_level"](values, group, tubes=False) for group in ("branches", "shoots")]
    lower = (values.choice("bark.lower.cell", BARK_KINDS), values.colour("bark.lower.tint"))
    upper = (values.choice("bark.upper.cell", BARK_KINDS), values.colour("bark.upper.tint"))
    spec["bark"] = (lower, upper, values.number("bark.share")) + ((values.number("bark.band"),) if form in ("grown", "mtree") else ())
    if form == "grown":
        spec["grow"] = trees["grow_spec"](values, GROW_NUMBERS, GROW_COUNTS, NEEDLE_KINDS)
        spec.update(sway=values.number("sway"), wind=values.number("wind"), lods=trees["grown_lods"](settings), taper=0.0)
    elif form == "mtree":
        crown = {key: values.number(f"crown.{key}") for key in MTREE_CROWN}
        crown.update(cards=values.integer("crown.cards"), card=values.pair("crown.card"), profile=values.pair("crown.profile", nullable=True),
                     shade=values.triple("crown.shade"), mid=values.triple("crown.mid"), sun=values.triple("crown.sun"),
                     envelope={"bands": values.integer("crown.envelope.bands"), "sectors": values.integer("crown.envelope.sectors")})
        limbs = {key: values.number(f"mtree.limbs.{key}") for key in MTREE_BRANCH if key != "start"}
        limbs.update(angle=values.pair("mtree.limbs.angle"), reach=values.pair("mtree.limbs.reach"),
                     shape=values.choice("mtree.limbs.shape", tuple(MTREE_SHAPES)),
                     angleVariation=values.number("mtree.limbs.angleVariation"))
        twigs = {key: values.number(f"mtree.twigs.{key}") for key in MTREE_BRANCH}
        twigs.update(angle=values.pair("mtree.twigs.angle"), length=values.pair("mtree.twigs.length"))
        spec["crown"] = crown
        spec["mtree"] = {"trunk": {key: values.number(f"mtree.trunk.{key}") for key in MTREE_TRUNK}, "limbs": limbs, "twigs": twigs,
                         "smooth": values.integer("mtree.smooth"),
                         "leaves": {"maxRadius": values.number("mtree.leaves.maxRadius"), "rotation": values.number("mtree.leaves.rotation"),
                                    "mode": values.integer("mtree.leaves.mode")}}
        spec["foot"] = {key: values.number(f"foot.{key}") for key in MTREE_FOOT}
        spec["foot"].update(lobes=values.integer("foot.lobes"), cuts=values.integer("foot.cuts"))
    elif form == "clump":
        crown = {key: values.number(f"clump.{key}") for key in CLUMP_NUMBERS}
        crown.update({key: values.integer(f"clump.{key}") for key in CLUMP_COUNTS})
        crown.update(leaf=values.choice("clump.leaf", NEEDLE_KINDS), shade=values.colour("clump.shade"), sun=values.colour("clump.sun"),
                     cone=values.flag("clump.cone"))
        spec.update(crown=crown, taper=values.number("trunk.taper"))
    else:
        spec.update(crown=None, broken=values.flag("broken"), taper=values.number("trunk.taper"))
    if values.has("stubs"):
        spec["stubs"] = {"count": values.integer("stubs.count"), "span": values.pair("stubs.span"), "length": values.pair("stubs.length"),
                         "radius": values.number("stubs.radius"), "tint": values.colour("stubs.tint")}
    if values.has("roots"):
        spec["roots"] = {"count": values.integer("roots.count"), "length": values.pair("roots.length"), "radius": values.number("roots.radius")}
    variation, seed_step = trees["variation_spec"](settings)
    values.done()
    settings.done()
    return spec, variation, seed_step


def validate(p, inputs):
    """The run's arguments and declared inputs; the piece itself is checked when it is read (``build``)."""
    if type(p) is not dict or set(p) - {"individual"} != {"schemaVersion", "piece", "level"} or p["schemaVersion"] != 1:
        raise ValueError("greyhaven pines require exactly schemaVersion 1, piece, level and optionally individual")
    if type(p["piece"]) is not str or type(p["level"]) is not int:
        raise ValueError("greyhaven pines: piece is a name, level a whole number")
    if type(p.get("individual", 1)) is not int or p.get("individual", 1) < 1:
        raise ValueError("greyhaven pines: individual is 1 or more")
    if set(inputs) != {"trees", "conifer", "lod", "bark", "barkNormal", "needles", "needleAlpha", "species", "mtree", "mtreeArchive"}:
        raise ValueError("greyhaven pines take exactly the declared inputs trees, conifer, lod, bark, barkNormal, needles, needleAlpha, species, mtree and mtreeArchive")


def individual_spec(trees, spec, individual, variation, seed_step):
    """The piece's spec for one individual (greyhaven_trees.py's ``vary_spec``), and every individual but the first its
    own crown width (``variation["crown"]``). The litter has one."""
    if "litter" in spec:
        return spec
    spec = trees["vary_spec"](spec, individual, variation, seed_step)
    vary = random.Random(spec["seed"] * 31 + 11)
    if spec.get("grow"):
        if individual > 1:
            wider = vary.uniform(*variation["crown"])
            limbs = dict(spec["levels"][0], length=tuple(share * wider for share in spec["levels"][0]["length"]))
            spec = dict(spec, levels=[limbs, *spec["levels"][1:]])
    elif spec.get("mtree") and individual > 1:
        spec = dict(spec, crown=dict(spec["crown"], reach=spec["crown"]["reach"] * vary.uniform(*variation["crown"])))
    return spec


# ----------------------------------------------------------------------------------------------------------- textures


def flaky_cell(trees, size, rng, relief=False):
    """Scots pine upper bark: thin papery plates, each a little lighter or darker, with fine dark rims between them.
    With ``relief``, also its height (#1023): each plate a layer of its own, lifting a little towards its rim, and the
    rims cracks between them; the random draws are the same either way, so the colour is too."""
    plates = trees["periodic_noise"](size, (70, 30), rng)
    fine = trees["periodic_noise"](size, (8, 4), rng)
    steps = numpy.floor(plates * 7) / 7
    edge = numpy.abs(plates * 7 - numpy.round(plates * 7)) < 0.08
    grey = 0.78 + 0.32 * (steps - 0.5) + 0.1 * (fine - 0.5)
    grey = numpy.clip(numpy.where(edge, grey * 0.5, grey), 0, 1)
    if not relief:
        return grey
    within = plates * 7 - numpy.floor(plates * 7)
    rim = numpy.clip(1 - numpy.abs(plates * 7 - numpy.round(plates * 7)) / 0.1, 0, 1)
    return grey, steps + 0.05 * within + 0.06 * fine - 0.12 * rim


def deadwood_cell(trees, size, rng, relief=False):
    """Weathered silver wood: grain streaks along the trunk and a few dark checks. With ``relief``, also its height
    (#1023): the grain raised and sunk with its streaks, the checks deep cracks; the random draws are the same either
    way, so the colour is too."""
    streaks = trees["periodic_noise"](size, (2, 90), rng)
    mottle = trees["periodic_noise"](size, (20, 20), rng)
    grey = 0.82 + 0.16 * (streaks - 0.5) + 0.06 * (mottle - 0.5)
    height = streaks + 0.2 * mottle
    yy, xx = numpy.mgrid[0:size, 0:size] / size
    for _ in range(9):
        cx, cy = rng.uniform(0, 1, 2)
        dx = (xx - cx + 0.5) % 1 - 0.5
        dy = (yy - cy + 0.5) % 1 - 0.5
        check = (numpy.abs(dx) < 0.004) & (numpy.abs(dy) < rng.uniform(0.08, 0.3))
        grey = numpy.where(check, grey * 0.45, grey)
        height = numpy.where(check, height - 0.6, height)
    grey = numpy.clip(grey, 0, 1)
    return (grey, height) if relief else grey


def bark_atlas(trees, bark_path, normal_path):
    """greyhaven_trees.py's 2 x 2 atlas layout with this kit's cells, each wrapped into its gutter, and its
    tangent-space normal map in the same layout (#1023)."""
    inner = trees["BARK_ATLAS"] // 2 - 2 * trees["BARK_GUTTER"]
    rng = numpy.random.RandomState(5690)
    furrowed = trees["furrowed_cell"](bark_path, inner)
    flaky, flaky_height = flaky_cell(trees, inner, rng, relief=True)
    deadwood, deadwood_height = deadwood_cell(trees, inner, rng, relief=True)
    cells = {"furrowed": furrowed, "flaky": flaky, "deadwood": deadwood, "flat": numpy.ones((inner, inner), dtype=numpy.float32)}
    normals = {
        "furrowed": trees["furrowed_normals"](normal_path, inner, trees["BARK_RELIEF"]["furrowed"]),
        "flaky": trees["height_normals"](flaky_height, BARK_RELIEF["flaky"]),
        "deadwood": trees["height_normals"](deadwood_height, BARK_RELIEF["deadwood"]),
        "flat": trees["flat_normals"](inner, inner),
    }
    return trees["bark_images"]("greyhaven-pines-bark", {slot: cells[name] for name, slot in BARK_SLOTS.items()},
                                {slot: normals[name] for name, slot in BARK_SLOTS.items()})


def sprig_crop(conifer, px, index):
    """Fir sprig ``index`` cut from the twig image (``px``, rows bottom up): its grey tone and alpha, stem at row 0. Its
    box's bottom corners hold only bits of neighbouring twigs, so they are cleared."""
    edge = px.shape[0]
    k = edge / 2048
    left, top, right, bottom = conifer["SPRIGS"][index]
    crop = px[round(edge - bottom * k):round(edge - top * k), round(left * k):round(right * k)]
    h, w = crop.shape[:2]
    rows, cols = numpy.mgrid[0:h, 0:w]
    alpha = numpy.where((rows < 0.3 * h) & (numpy.abs(cols - w / 2) > 0.2 * w), 0.0, crop[:, :, 3])
    return crop[:, :, 0], alpha


def paste(tone, alpha, source, anchor, height, angle, flip=False):
    """Paint a sprig (``source``: tone and alpha, stem at its bottom middle) under what ``tone`` and ``alpha`` hold, its
    stem at ``anchor`` (pixels), ``height`` pixels long, turned ``angle`` radians from straight up (anticlockwise)."""
    src_tone, src_alpha = source
    sh, sw = src_alpha.shape
    scale = height / sh
    n = alpha.shape[0]
    y, x = numpy.mgrid[0:n, 0:n].astype(numpy.float32)
    dx, dy = x - anchor[0], y - anchor[1]
    c, s = math.cos(-angle), math.sin(-angle)
    u = (dx * c - dy * s) / scale
    v = (dx * s + dy * c) / scale
    if flip:
        u = -u
    sx, sy = u + sw / 2, v
    inside = (sx >= 0) & (sx < sw - 1) & (sy >= 0) & (sy < sh - 1)
    x0, y0 = numpy.clip(sx.astype(int), 0, sw - 2), numpy.clip(sy.astype(int), 0, sh - 2)
    fx, fy = numpy.clip(sx - x0, 0, 1), numpy.clip(sy - y0, 0, 1)

    def sample(a):
        top = a[y0, x0] * (1 - fx) + a[y0, x0 + 1] * fx
        bottom = a[y0 + 1, x0] * (1 - fx) + a[y0 + 1, x0 + 1] * fx
        return numpy.where(inside, top * (1 - fy) + bottom * fy, 0.0)

    a, t = sample(src_alpha), sample(src_tone)
    under = a > alpha
    tone[under] = t[under]
    alpha[under] = a[under]


def sprig_spray(conifer, px, index, n, rng):
    """A fir sprig cell (#1016): sprig ``index`` as tall as the cell, with smaller sprigs branching from its stem to either
    side (``SPRAY``), so a card is a full spray rather than one sparse twig; grey tone and alpha, with a halo."""
    tone = numpy.full((n, n), 0.5, dtype=numpy.float32)
    alpha = numpy.zeros((n, n), dtype=numpy.float32)
    others = [i for i in range(len(conifer["SPRIGS"])) if i != index]
    for low, high, turn, length in SPRAY:
        for side in (1, -1):
            source = sprig_crop(conifer, px, others[rng.randrange(len(others))])
            at = (n / 2 + side * rng.uniform(0.0, 0.03) * n, rng.uniform(low, high) * n)
            paste(tone, alpha, source, at, rng.uniform(*length) * n, side * math.radians(rng.uniform(*turn)), flip=rng.random() < 0.5)
    main = numpy.zeros_like(alpha)
    main_tone = numpy.full_like(tone, 0.5)
    source = sprig_crop(conifer, px, index)
    paste(main_tone, main, source, (n / 2, 0.0), float(n - 1), 0.0)
    over = main >= numpy.minimum(alpha, 0.5)
    tone[over & (main > 0)] = main_tone[over & (main > 0)]
    alpha[:] = numpy.maximum(alpha, main)
    return tone, with_halo(conifer["blur"], alpha, n)


def paint_tuft(blur, size, rng):
    """The sapling's pine shoot seen from the side: long needles fanning up from a short stem, with the gaps closed so
    the tuft stays solid in the cut-out as it mips down."""
    p = SHORT_TUFT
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


def with_halo(blur, alpha, n):
    """``alpha`` with a faint halo (``HALO``) around its opaque parts: invisible under the cut-out up close, it keeps a
    sparse cell above the cut-out in the averaged far mips."""
    halo = (alpha >= 0.5).astype(numpy.float32)
    for _ in range(3):
        halo = blur(halo, max(1, round(0.02 * n)))
    out = alpha.copy()
    out[(alpha < HALO) & (halo > 0.12)] = HALO
    return out


def derived_normals(trees, blur, tone, alpha, detail):
    """Tangent-space normals (#1023) for a cut-out cell with no geometry to draw from (a photographed spray, the
    sapling's shoots, the litter): its coverage blurred ``pillow`` px into round edges ``depth`` texels high, plus
    ``detail`` texels per unit of its tone's own detail (lighter is higher); flat where it is transparent."""
    r = NEEDLE_RELIEF
    solid = (alpha >= 0.5).astype(numpy.float32)
    height = blur(solid, r["pillow"]) * r["depth"] + (tone - blur(tone, 3)) * detail
    normal = trees["slope_normals"](height)
    normal[alpha < 0.5] = (0.0, 0.0, 1.0)
    return normal


def paint_tuft_cluster(blur, n, rng, relief_rng):
    """A cluster of Scots pine shoots seen from the side (#1016), at true size on a ``TUFT_CELL`` m cell: a twig from the
    card's base (its bottom edge, on its shoot) forking into shoots, each ending in a brush of needles pointing forwards
    and out, the twig bare between them. Grey ``tone``, ``alpha`` and tangent-space ``normal`` (#1023: every needle
    rolled about its axis by a slope from ``relief_rng``, so ``rng``'s draws and the colour are what they were, and
    round across it, as is the wood); a faint halo keeps the cluster whole in the far mips."""
    p = TUFTS["tuft"]
    r = NEEDLE_RELIEF
    tone = numpy.zeros((n, n), dtype=numpy.float32)
    normal = numpy.zeros((n, n, 3), dtype=numpy.float32)
    normal[:, :, 2] = 1.0
    alpha = numpy.zeros((n, n), dtype=numpy.float32)
    brush = numpy.zeros((n, n), dtype=numpy.float32)

    def curve(start, angle, length, bend, segs=10):
        points, a = [start], angle
        for _ in range(segs):
            a += bend / segs
            x, y = points[-1]
            points.append((x + math.cos(a) * length / segs, y + math.sin(a) * length / segs))
        return points, a

    def line(a, b, value, width, mask=None, roll=0.0):
        steps = max(2, int(math.dist(a, b) * n * 2))
        # The strand's left: each stamped pixel's normal leans that way as far as it lies left of the band's middle.
        span = max(1e-9, math.dist(a, b))
        left = (-(b[1] - a[1]) / span, (b[0] - a[0]) / span)
        t = numpy.linspace(0, 1, steps)
        xs = (a[0] + (b[0] - a[0]) * t) * (n - 1)
        ys = (a[1] + (b[1] - a[1]) * t) * (n - 1)
        if numpy.ndim(value):
            shade = numpy.interp(numpy.linspace(0, 1, steps), numpy.linspace(0, 1, len(value)), value)
        else:
            shade = numpy.full(steps, value, dtype=numpy.float32)
        for ox in range(width):
            for oy in range(width):
                xi = numpy.clip(numpy.round(xs).astype(int) + ox, 0, n - 1)
                yi = numpy.clip(numpy.round(ys).astype(int) + oy, 0, n - 1)
                tone[yi, xi] = shade
                alpha[yi, xi] = 1.0
                if mask is not None:
                    mask[yi, xi] = 1.0
                across = ((xi - xs - (width - 1) / 2) * left[0] + (yi - ys - (width - 1) / 2) * left[1]) / (width / 2)
                lean = roll + r["round"] * numpy.clip(across, -1.0, 1.0)
                lit = numpy.stack([left[0] * lean, left[1] * lean, numpy.ones_like(lean)], -1)
                normal[yi, xi] = lit / numpy.linalg.norm(lit, axis=-1, keepdims=True)

    # A short stem fanning out into the shoots, the middle ones longest, each curving back up towards the light, so the
    # brushes fill the card and no bare stalk shows under them.
    stem, end = curve((0.5 + rng.uniform(-0.03, 0.03), 0.0), math.pi / 2 + rng.uniform(-0.1, 0.1), p["stem"], rng.uniform(-0.2, 0.2), 4)
    shoots = []
    count = p["shoots"]
    for k in range(count):
        fan = -1.0 + 2.0 * (k + rng.uniform(0.3, 0.7)) / count
        at = stem[min(len(stem) - 1, 1 + int(rng.random() * (len(stem) - 1)))]
        angle = math.pi / 2 + fan * math.radians(p["fan"])
        reach = p["reach"] * (1.0 - 0.35 * abs(fan)) * rng.uniform(0.82, 1.12)
        shoot, shoot_end = curve(at, angle, reach, -fan * rng.uniform(0.15, 0.45), 8)
        shoots.append((shoot, shoot_end, 0.85 + 0.15 * rng.random()))
    # The wood first, then the needles over it: each brush hides its shoot's tip, as a pine's does. Every needle is a
    # thin strand from the shoot, darker at its root and lighter at its tip, those near the bud pointing on, those
    # further back fanning out; the gaps between strands stay open (the halo keeps the far mips).
    for a, b in zip(stem, stem[1:]):
        line(a, b, 0.36, 3)
    for shoot, _end, _vigour in shoots:
        for a, b in zip(shoot, shoot[1:]):
            line(a, b, 0.38, 2)
    lo, hi = p["needle"]
    for shoot, shoot_end, vigour in shoots:
        for j in range(p["needles"]):
            s = 1.0 - p["brush"] * rng.random() ** 0.7
            f = s * (len(shoot) - 1)
            i = min(len(shoot) - 2, int(f))
            at = (shoot[i][0] + (shoot[i + 1][0] - shoot[i][0]) * (f - i), shoot[i][1] + (shoot[i + 1][1] - shoot[i][1]) * (f - i))
            along = math.atan2(shoot[i + 1][1] - shoot[i][1], shoot[i + 1][0] - shoot[i][0])
            side = 1 if j % 2 else -1
            back = (1.0 - s) / p["brush"]  # 0 at the bud, 1 at the brush's start
            angle = along + side * math.radians(rng.uniform(*p["spread"])) * (0.35 + 0.8 * back)
            length = rng.uniform(lo, hi) / TUFT_CELL * vigour * (1.0 - 0.3 * back)
            tip = (at[0] + math.cos(angle) * length, at[1] + math.sin(angle) * length)
            shade = numpy.linspace(0.5, 1.0, 8) * rng.uniform(0.82, 1.08)
            roll = relief_rng.gauss(0, r["roll"])
            line(at, tip, shade, p["width"], brush, roll)
            # Pairs: a second needle beside the first.
            line((at[0] + 0.6 / n, at[1]), (tip[0] + math.cos(angle + side * 0.08) * 0.6 / n, tip[1] + math.sin(angle + side * 0.08) * 0.6 / n), shade * 0.92, p["width"], brush, -roll)
        for _ in range(8):
            angle = shoot_end + rng.uniform(-0.3, 0.3)
            length = rng.uniform(lo, hi) / TUFT_CELL * 0.9 * vigour
            line(shoot[-1], (shoot[-1][0] + math.cos(angle) * length, shoot[-1][1] + math.sin(angle) * length), numpy.linspace(0.55, 1.0, 8), p["width"], brush, relief_rng.gauss(0, r["roll"]))
    y, x = numpy.mgrid[0:n, 0:n].astype(numpy.float32) / n
    weight = alpha.sum()
    cx, cy = (alpha * x).sum() / weight, (alpha * y).sum() / weight
    tone *= 0.8 + 0.2 * numpy.clip(numpy.hypot(x - cx, y - cy) / 0.4, 0, 1)
    opaque = alpha > 0
    tone[opaque] = numpy.clip(tone[opaque] * TUFT_TONE / float(tone[opaque].mean()), 0, 1)
    tone[~opaque] = TUFT_TONE
    return tone, with_halo(blur, alpha, n), normal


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


def content_box(alpha, x, y):
    """The box (u0, v0, u1, v1, in atlas UV) round a cell's opaque content (``alpha`` at pixel ``x``, ``y``), from the
    cell's bottom edge (the stem) up, a pixel wider each way: a card maps just that, so no fragments go to the empty
    margins of its cell (#1016)."""
    rows, cols = numpy.nonzero(alpha >= 0.5)
    width, height = NEEDLE_ATLAS
    n = alpha.shape[0]
    left, right = max(0, cols.min() - 1), min(n, cols.max() + 2)
    top = min(n, rows.max() + 2)
    return ((x + left) / width, y / height, (x + right) / width, (y + top) / height)


def needle_atlas(trees, conifer, needles, needle_alpha):
    """Four fir sprig sprays (conifer_crown.py's cut-outs), two Scots pine tuft clusters and the sapling's two shoots,
    greyscale with alpha, and the two litter cells in colour; the content box of every sprig and tuft cell
    (``content_box``); and the atlas's tangent-space normal map (#1023, ``NEEDLE_RELIEF``), flat in the gutters."""
    width, height = NEEDLE_ATLAS
    size = width // 4
    inner = size - 2 * NEEDLE_GUTTER
    pixels = numpy.zeros((height, width, 4), dtype=numpy.float32)
    pixels[:, :, :3] = 0.5
    boxes = {}
    relief = numpy.ones((height, width, 4), dtype=numpy.float32)
    relief[:, :, :3] = trees["flat_normals"](height, width) * 0.5 + 0.5
    blur = conifer["blur"]
    twig = conifer["needle_image"](needles, needle_alpha)
    edge = twig.size[0]
    px = numpy.empty(edge * edge * 4, dtype=numpy.float32)
    twig.pixels.foreach_get(px)
    px = px.reshape(edge, edge, 4)
    bpy.data.images.remove(twig)
    for index in range(len(conifer["SPRIGS"])):
        tone, alpha = sprig_spray(conifer, px, index, inner, random.Random(5720 + index))
        x, y = index * size + NEEDLE_GUTTER, NEEDLE_GUTTER
        pixels[y:y + inner, x:x + inner, :3] = tone[:, :, None]
        pixels[y:y + inner, x:x + inner, 3] = alpha
        relief[y:y + inner, x:x + inner, :3] = derived_normals(trees, blur, tone, alpha, NEEDLE_RELIEF["detail"]) * 0.5 + 0.5
        boxes[NEEDLE_CELLS[index]] = content_box(alpha, x, y)
    for index, name in enumerate(NEEDLE_CELLS[4:]):
        x, y = index * size + NEEDLE_GUTTER, size + NEEDLE_GUTTER
        if name.startswith("tuft"):
            tone, alpha, normal = paint_tuft_cluster(blur, inner, random.Random(5710 + index), random.Random(5760 + index))
            boxes[name] = content_box(alpha, x, y)
        else:
            tone, alpha = paint_tuft(blur, inner, numpy.random.RandomState(5700 + index))
            normal = derived_normals(trees, blur, tone, alpha, NEEDLE_RELIEF["detail"])
        pixels[y:y + inner, x:x + inner, :3] = tone[:, :, None]
        pixels[y:y + inner, x:x + inner, 3] = alpha
        relief[y:y + inner, x:x + inner, :3] = normal * 0.5 + 0.5
    litter_inner = LITTER_CELL - 2 * NEEDLE_GUTTER
    for (x, y), seed, cones, twigs in LITTER_CELLS.values():
        colour, alpha = paint_litter(blur, cones, twigs, numpy.random.RandomState(seed))
        x, y = x + NEEDLE_GUTTER, y + NEEDLE_GUTTER
        pixels[y - NEEDLE_GUTTER:y + litter_inner + NEEDLE_GUTTER, x - NEEDLE_GUTTER:x + litter_inner + NEEDLE_GUTTER, :3] = colour[0, 0]
        pixels[y:y + litter_inner, x:x + litter_inner, :3] = colour
        pixels[y:y + litter_inner, x:x + litter_inner, 3] = alpha
        tone = colour @ numpy.array([0.2126, 0.7152, 0.0722], dtype=numpy.float32)
        relief[y:y + litter_inner, x:x + litter_inner, :3] = derived_normals(trees, blur, tone, alpha, NEEDLE_RELIEF["litter"]) * 0.5 + 0.5
    image = bpy.data.images.new("greyhaven-pines-needles", width, height, alpha=True)
    image.pixels.foreach_set(pixels.ravel())
    image.file_format = "PNG"
    image.pack()
    return image, boxes, trees["atlas_image"]("greyhaven-pines-needles-normal", relief, data=True)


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


def cell_uvs(boxes):
    """A card's corner UVs by its cell, for greyhaven_trees.py's ``card_mesh`` and ``sky_through`` (its
    ``leaf_cell_uvs``): a fir sprig's or Scots pine tuft's content box (``needle_atlas``), the sapling's shoots their
    whole cell; corners from the stem's left round to the tip's left."""
    def uvs(name):
        if name in boxes:
            u0, v0, u1, v1 = boxes[name]
            return [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
        return tuft_cell_uvs(name)
    return uvs


def aspect(boxes, name):
    """A cell's content box, width over height: a card ``size`` m long is ``size * aspect`` wide."""
    u0, v0, u1, v1 = boxes[name]
    return (u1 - u0) / (v1 - v0)


# ------------------------------------------------------------------------------------------------------------- shape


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
            stub = trees["bent_limb"](at + side * radius * 0.7, d, length + radius * 0.3, r, r * 0.5, 2, 0.08, -0.02, rng)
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
            root = trees["bent_limb"](start, side + Vector((0, 0, -0.1)), length, r, r * 0.3, 4, 0.1, -0.04, rng)
            # The axis no deeper than 0.4 m, and its underside no deeper than 0.48 m whatever the trunk's size (#987).
            root["points"] = [Vector((p.x, p.y, max(-0.4, -0.48 + rad, p.z))) for p, rad in zip(root["points"], root["radii"])]
            root.update(level=1, sides=5, broken=False, extra=True, bark=lower)
            out.append(root)
    return out


def split_trunk(spec, branches):
    """The sapling's and the snag's bark: the trunk changes from the lower to the upper bark at the split; limbs take
    the upper. The trunk becomes two tubes meeting at one ring."""
    lower, upper, share = spec["bark"][:3]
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


def smoothstep(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


def blended_tube(trees, branch, sides, ring_share, blend, rng, buffers):
    """The trunk's tube (greyhaven_trees.py's ``tube``, root flare and all) with its bark turning from the lower to the
    upper (#1016): over ``band`` metres around ``middle`` the faces switch cell along a ragged line, each column of the
    tube at its own height and each face a little above or below it, while the tint fades from the lower to the upper
    along the same line, so the change reads as bark plates breaking up rather than a ring. Rings are added through the
    band so the line has rings to follow."""
    (lower_cell, lower_tint), (upper_cell, upper_tint), middle, band = blend
    lower_rgb, upper_rgb = trees["lin"](lower_tint), trees["lin"](upper_tint)
    bury = trees["BURY"]
    verts, faces, uvs, colours = buffers
    pts, rad = branch["points"], branch["radii"]
    n = max(1, round(1 / ring_share))
    keep = list(range(0, len(pts), n))
    if keep[-1] != len(pts) - 1:
        keep.append(len(pts) - 1)
    pts, rad = [pts[i] for i in keep], [rad[i] for i in keep]
    step = band / (4 * ring_share)
    fine_p, fine_r = [pts[0]], [rad[0]]
    for a, b, ra, rb in zip(pts, pts[1:], rad, rad[1:]):
        inside = max(a.z, b.z) > middle - band and min(a.z, b.z) < middle + band
        k = max(1, math.ceil((b - a).length / step)) if inside else 1
        for j in range(1, k + 1):
            fine_p.append(a.lerp(b, j / k))
            fine_r.append(ra + (rb - ra) * j / k)
    pts, rad = fine_p, fine_r
    circumference = max(0.25, math.tau * rad[0])
    s_total, s = [0.0], 0.0
    for i in range(1, len(pts)):
        s += (pts[i] - pts[i - 1]).length
        s_total.append(s)
    frames = []
    normal = trees["perpendicular"]((pts[1] - pts[0]).normalized())
    for i in range(len(pts)):
        d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        normal = (normal - d * normal.dot(d)).normalized()
        frames.append((d, normal, d.cross(normal)))
    # The ragged line: each column's own height, two waves round the trunk and a little noise.
    p0, p1 = rng.uniform(0, math.tau), rng.uniform(0, math.tau)
    line = [middle + band * (0.32 * math.sin(math.tau * k / sides + p0) + 0.18 * math.sin(2 * math.tau * k / sides + p1) + rng.uniform(-0.22, 0.22))
            for k in range(sides)]
    rings, tint = [], {}
    for i, (p, r, (d, n1, n2)) in enumerate(zip(pts, rad, frames)):
        ring = []
        for k in range(sides):
            a = math.tau * k / sides
            fade = max(0.0, 1.0 - (p.z + bury) / (1.2 + bury))
            rr = r * (1.0 + 0.55 * fade ** 2 * (0.75 + 0.25 * math.cos(5 * a + 0.7)))
            offset = n1 * math.cos(a) + n2 * math.sin(a)
            if i == 0:
                offset = Vector((offset.x, offset.y, 0.0)).normalized()
            ring.append(len(verts))
            verts.append(p + offset * rr)
            f = smoothstep((p.z - line[k] + band * 0.5) / band)
            foot = max(0.0, min(1.0, (p.z + bury) / 1.6))
            tint[ring[-1]] = tuple((lo + (hi - lo) * f) * (0.55 + 0.45 * foot) for lo, hi in zip(lower_rgb, upper_rgb))
        rings.append(ring)
    v_of = [st / circumference for st in s_total]
    for i in range(len(rings) - 1):
        base = math.floor(v_of[i] + 1e-6)
        v0, v1 = v_of[i] - base, v_of[i + 1] - base
        if v1 > 1.0:
            v0, v1 = max(0.0, 1.0 - (v_of[i + 1] - v_of[i])), 1.0
        z = (pts[i].z + pts[i + 1].z) / 2
        for k in range(sides):
            k2 = (k + 1) % sides
            cell = BARK_SLOTS[upper_cell if z > line[k] + rng.uniform(-0.15, 0.15) * band else lower_cell]
            u0, u1 = k / sides, (k + 1) / sides
            face = (rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k])
            faces.append(face)
            uvs.append([trees["bark_cell_uv"](cell, u0, v0), trees["bark_cell_uv"](cell, u1, v0), trees["bark_cell_uv"](cell, u1, v1), trees["bark_cell_uv"](cell, u0, v1)])
            colours.append([tint[j] for j in face])
    last = rings[-1]
    ci = len(verts)
    verts.append(pts[-1] + frames[-1][0] * rad[-1] * 0.4)
    cell = BARK_SLOTS[upper_cell]
    for k in range(sides):
        k2 = (k + 1) % sides
        faces.append((last[k], last[k2], ci))
        uvs.append([trees["bark_cell_uv"](cell, k / sides, 0.9), trees["bark_cell_uv"](cell, (k + 1) / sides, 0.9), trees["bark_cell_uv"](cell, (k + 0.5) / sides, 1.0)])
        colours.append([tint[last[k]], tint[last[k2]], tint[last[k]]])


def bark_mesh(trees, branches, rng, shade=None):
    """Bark tubes for ``branches``, each on its own cell and tint (``bark``), with its own sides and ring share; a
    trunk with a ``blend`` changes bark over a band (``blended_tube``). ``shade`` (0..1 at a point) darkens the bark
    deep in a crown."""
    buffers = ([], [], [], [])
    for b in branches:
        if b.get("blend"):
            blended_tube(trees, b, b["sides"], b.get("rings", 1.0), b["blend"], rng, buffers)
        else:
            cell, tint = b["bark"]
            trees["tube"](b, b["sides"], b.get("rings", 1.0), BARK_SLOTS[cell], trees["lin"](tint), rng, buffers, True)
    verts, faces, uvs, colours = buffers
    mesh = bpy.data.meshes.new("bark")
    mesh.from_pydata([tuple(v) for v in verts], [], faces)
    uv = mesh.uv_layers.new(name="UVMap")
    col = mesh.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    for poly, fuv, fcol in zip(mesh.polygons, uvs, colours):
        poly.use_smooth = True
        for li, puv, pcol in zip(poly.loop_indices, fuv, fcol):
            uv.data[li].uv = puv
            if shade is not None:
                dark = 1.0 - BARK_SHADE * shade(Vector(verts[mesh.loops[li].vertex_index]))
                pcol = tuple(c * dark for c in pcol)
            col.data[li].color = (*pcol, 1.0)
    return mesh


def legacy_bark(trees, branches, sides_share, ring_share, min_radius, max_level, rng, extras=True):
    """The sapling's and the snag's bark tubes, as before #1016: each branch on its own cell and tint."""
    kept = [dict(b, sides=max(3, round(b["sides"] * sides_share)), rings=ring_share) for b in branches
            if not (b["level"] > max_level or (b["level"] and b["radii"][0] < min_radius) or (b.get("extra") and not extras))]
    return bark_mesh(trees, kept, rng)


class FirCrown:
    """A spruce's or fir's crown outline around the grown trunk: a cone (or the piece's ``profile``) from the crown base
    to the top, with its outward normal and how deep a point lies inside it."""

    def __init__(self, trunk, base, top, reach, profile=None):
        self.points = trunk["points"]
        self.zb, self.zt, self.reach = base, top, reach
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

    def height(self, p):
        return max(0.0, min(1.0, (p.z - self.zb) / (self.zt - self.zb)))

    def normal(self, p):
        a = self.axis(p.z)
        radial = Vector((p.x - a.x, p.y - a.y, 0.0))
        if radial.length < 1e-4:
            return Vector((0, 0, 1))
        slope = (self.radius(p.z + 0.25) - self.radius(p.z - 0.25)) / 0.5
        return (radial.normalized() - Vector((0, 0, slope))).normalized()

    def depth(self, p):
        """0 at the outline (or outside, fading out below the crown base), 1 on the axis."""
        a = self.axis(p.z)
        below = max(0.0, 1.0 - max(0.0, self.zb - p.z) / 1.5)
        return below * max(0.0, min(1.0, 1.0 - Vector((p.x - a.x, p.y - a.y)).length / max(0.2, self.radius(p.z))))


def above_ground(cards, floor=0.03, least=0.35):
    """A low branch's sprigs stop at the ground: a card that would dip below ``floor`` m is shrunk about its stem until it
    doesn't (texture and shape kept), and dropped if that leaves less than ``least`` of it."""
    kept = []
    for card in cards:
        stem = (card["corners"][0] + card["corners"][1]) / 2
        low = [c.z for c in card["corners"] if c.z < floor]
        if not low:
            kept.append(card)
            continue
        if stem.z <= floor:
            continue
        shrink = min((stem.z - floor) / (stem.z - z) for z in low)
        if shrink >= least:
            kept.append(dict(card, corners=[stem + (c - stem) * shrink for c in card["corners"]]))
    return kept


def crown_normals(crown, cards):
    """Each corner's normal: mostly the crown outline's there (``CONE_NORMAL``), so the crown shades as one cone, the
    rest the card's own face turned outwards, so each branch's top is lit and its hanging sprigs face out."""
    for card in cards:
        card["normals"] = []
        for corner in card["corners"]:
            outline = crown.normal(corner)
            face = card["face"] if card["face"].dot(outline) >= 0 else -card["face"]
            card["normals"].append((outline * CONE_NORMAL + face * (1 - CONE_NORMAL)).normalized())


def palette_of(trees, spec):
    """A crown's shade, mid and sun colours (linear): an MTree crown's own, a grown crown's from its two."""
    if spec.get("grow"):
        shade, sun = trees["lin"](spec["grow"]["shade"]), trees["lin"](spec["grow"]["sun"])
        return shade, tuple((a + b) / 2 for a, b in zip(shade, sun)), sun
    c = spec["crown"]
    return c["shade"], c["mid"], c["sun"]


def card_colours(trees, cards, light, depth, top, palette, rng):
    """Each corner's ``COLOR_0`` (#1016): the palette from shade to sun by the light reaching it through the crown
    (``light``, greyhaven_trees.py's rays), less deep inside the crown (``depth``), a little lighter towards its top
    (``top``), warmer at the crown's rim and cooler at its heart (greyhaven_trees.py's ``volume_tint``, #1023); each limb
    or twig cluster (``cluster``) its own tint."""
    shade, mid, sun = palette
    tints = {}
    for card, corner_light in zip(cards, light):
        if card["cluster"] not in tints:
            tints[card["cluster"]] = (rng.uniform(-1, 1), rng.uniform(0.86, 1.1))
        hue, value = tints[card["cluster"]]
        colours = []
        for corner, seen in zip(card["corners"], corner_light):
            tone = CROWN_TONE["floor"] + CROWN_TONE["range"] * seen * (1 - CROWN_TONE["depth"] * depth(corner)) + CROWN_TONE["top"] * top(corner)
            tone = max(0.0, min(1.0, tone))
            rgb = tuple(a + (b - a) * tone / 0.5 for a, b in zip(shade, mid)) if tone < 0.5 else tuple(a + (b - a) * (tone - 0.5) / 0.5 for a, b in zip(mid, sun))
            hsv = trees["volume_tint"](Color(rgb), depth(corner))
            hsv.h = (hsv.h + 0.016 * hue) % 1.0
            hsv.v *= value
            colours.append((hsv.r, hsv.g, hsv.b))
        card["colours"] = colours


def tree_cards(trees, cards, boxes):
    """This kit's cards in greyhaven_trees.py's card format (#1020): their corner UVs (``uvs``, for ``card_mesh``) and
    the ``frame`` its ``sky_through`` maps a hit by. That helper reads a frame against its own atlas's cell size from
    the cell's corner (``cell_uv``, which ``build`` points at this kit's content boxes), so a frame here is stretched by
    that size over its content box's, and the texel it finds is this kit's."""
    uv_of = cell_uvs(boxes)
    origin, corner = trees["cell_uv"]("oak-1", 0, 0), trees["cell_uv"]("oak-1", 1, 1)
    cell = (corner[0] - origin[0], corner[1] - origin[1])
    out = []
    for card in cards:
        c0, c1, _c2, c3 = card["corners"]
        u0, v0, u1, v1 = boxes[card["cell"]]
        frame = (c0, (c1 - c0) * (cell[0] / (u1 - u0)), (c3 - c0) * (cell[1] / (v1 - v0)))
        out.append(dict(card, uvs=uv_of(card["cell"]), frame=frame))
    return out


def thin_cards(cards, keep, grow, rng):
    """``lod1``'s cards: a seeded ``keep`` share, each grown by ``grow`` about its centre (normals and colours kept)."""
    kept = []
    for card in cards:
        if rng.random() < keep:
            centre = sum(card["corners"], Vector()) / 4
            kept.append(dict(card, corners=[centre + (c - centre) * grow for c in card["corners"]]))
    return kept


def write_card_wind(obj, cards):
    """``_WIND`` per card, in ``card_mesh``'s vertex order: every corner its shoot's or limb's weight there (raised to
    ``LEAF_WIND``), flutter 1 and its limb's phase, so a card moves as one."""
    values = []
    for card in cards:
        weight, phase = card["wind"]
        values += (weight, 1.0, phase, 0.0) * 4
    obj.data.attributes.new("_WIND", "QUATERNION", "POINT").data.foreach_set("value", values)


def spine(crown, colour, material, collection):
    """A thin strip of triangles up the crown's axis in ``colour``: the dark heart ``colour_hull`` mixes into a spruce's
    envelope (``coreShare``), where the opaque core used to be."""
    verts, faces = [], []
    steps = 24
    for k in range(steps):
        a = crown.axis(crown.zb + (crown.zt - crown.zb) * k / (steps - 1))
        base = len(verts)
        verts += [tuple(a + Vector((0.1, 0, 0))), tuple(a + Vector((-0.05, 0.08, 0))), tuple(a + Vector((-0.05, -0.08, 0)))]
        faces.append((base, base + 1, base + 2))
    mesh = bpy.data.meshes.new("crown_spine")
    mesh.from_pydata(verts, [], faces)
    mesh.materials.append(material)
    col = mesh.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    mesh.color_attributes.active_color = col
    for item in col.data:
        item.color = (*colour, 1.0)
    obj = bpy.data.objects.new("crown_spine", mesh)
    collection.objects.link(obj)
    return obj


# -------------------------------------------------------------------------------------------------------------- crowns


def mtree_tree_spec(trees, spec):
    """MTree's node chain for a spruce or fir (#1138), from the piece's ``mtree`` values: the trunk runs the tree's
    height plus the buried foot; its branches start at the crown's base (``crown.base``), MTree's length curve running
    from ``mtree.limbs.reach[0]`` of ``crown.reach`` at the lowest to ``[1]`` at the highest, times MTree's crown
    shape; the twigs grow on them and carry the sprig cards."""
    p, c, height = spec["mtree"], spec["crown"], spec["height"]
    total = height + trees["BURY"]
    start = (c["base"] * height + trees["BURY"]) / total
    limbs = dict(p["limbs"], length=tuple(c["reach"] * r for r in p["limbs"]["reach"]), start=start, crownBase=start, shape=MTREE_SHAPES[p["limbs"]["shape"]])
    trunk = dict(p["trunk"], length=total, radius=spec["trunk"][1])
    return {"trunk": trunk, "branches": [limbs, p["twigs"]]}


def mtree_cards(mtree, loaded, full, spec, boxes, conifer, collection):
    """The sprig cards (#1138): MTree's leaf distribution over the tree's thin wood, one fir sprig cell per card in
    ``conifer_crown.py``'s ``SPRIG_WEIGHTS``, sized from ``crown.card``."""
    c = spec["crown"]
    weights = conifer["SPRIG_WEIGHTS"]
    cells = [(f"sprig-{i + 1}", aspect(boxes, f"sprig-{i + 1}"), w / sum(weights)) for i, w in enumerate(weights)]
    lo, hi = c["card"]
    leaves = dict(spec["mtree"]["leaves"], count=c["cards"], scale=(lo + hi) / 2, scaleVariation=(hi - lo) / (hi + lo))
    return mtree["leaf_cards"](loaded, full, cells, leaves, spec["seed"] + 6, collection)


def card_wind(cards, field):
    """Each card's wind at its stem (``field``, from MTree's hierarchy) and its first-order branch (``cluster``, for its
    tint); the cards that would dip below the ground shrunk or dropped (``above_ground``)."""
    tree, points = field
    out = []
    for card in cards:
        c0, c1, _c2, c3 = card["corners"]
        _co, index, _distance = tree.find((c0 + c1) / 2)
        _p, weight, phase = points[index]
        out.append(dict(card, face=(c1 - c0).cross(c3 - c0).normalized(), cluster=round(phase * 1e6), wind=(weight, phase)))
    return above_ground(out)


def mtree_bark(trees, mtree, data, spec, crown, lod_level, extras, rng):
    """A level's bark from MTree's mesh (#1138), in place: the wood the level draws (``MTREE_LODS``), the trunk's foot
    displaced (``foot``), every face's UVs moved into its bark cell by whole repeats of MTree's own UVs (one repeat
    round each branch, as long as it is round) and its ``COLOR_0`` the tint, darker at the foot and deep in the crown
    (``BARK_SHADE``); a trunk with a ``blend`` turns from its lower to its upper bark along a ragged line, as
    ``blended_tube`` does. The old growth's stubs and roots (``extras``, greyhaven_trees.py's tubes) join it."""
    lp = MTREE_LODS[lod_level]
    caps = mtree["wood"](data, lp["depth"], lp["minRadius"] * spec["trunk"][1])
    foot = dict(spec["foot"], radius=spec["foot"]["radius"] * spec["trunk"][1])
    mtree["displace_foot"](data, Vector((0.0, 0.0, 0.0)), foot, spec["seed"])
    lower, upper, share, band = spec["bark"]
    height, bury = spec["height"], trees["BURY"]
    depth = mtree["attribute"](data, "hierarchy_depth")
    uv = data.uv_layers[0]
    col = data.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    line = share * height
    for poly in data.polygons:
        loops = list(poly.loop_indices)
        us = [uv.data[li].uv[0] for li in loops]
        vs = [uv.data[li].uv[1] for li in loops]
        us = [u - math.floor(min(us)) for u in us]
        vs = [v - math.floor(min(vs)) for v in vs]
        # A face crossing a repeat (only at a branch's collar) is squeezed back into the cell, as ``tube`` does.
        us = [max(0.0, u - max(0.0, max(us) - 1.0)) for u in us]
        vs = [max(0.0, v - max(0.0, max(vs) - 1.0)) for v in vs]
        centre = poly.center
        trunk_face = all(depth[v] < 0.5 for v in poly.vertices)
        cell, tint = lower
        mix = 0.0
        if band and trunk_face:
            ragged = line + band * (0.6 * noise.noise(Vector((sum(us) / len(us) * 3.0, centre.z * 0.15, spec["seed"] % 101))) + rng.uniform(-0.2, 0.2))
            if centre.z > ragged:
                cell = upper[0]
            mix = smoothstep((centre.z - line + band / 2) / band)
        rgb = tuple(a + (b - a) * mix for a, b in zip(trees["lin"](lower[1]), trees["lin"](upper[1] if band else lower[1])))
        for li, u, v in zip(loops, us, vs):
            uv.data[li].uv = trees["bark_cell_uv"](BARK_SLOTS[cell], u, v)
            p = data.vertices[data.loops[li].vertex_index].co
            dark = (0.55 + 0.45 * max(0.0, min(1.0, (p.z + bury) / 1.6))) * (1.0 - BARK_SHADE * crown.depth(p))
            col.data[li].color = (*(x * dark for x in rgb), 1.0)
    if extras:
        more = bark_mesh(trees, extras, rng, crown.depth)
        bm = bmesh.new()
        bm.from_mesh(data)
        bm.from_mesh(more)
        bm.to_mesh(data)
        bm.free()
        bpy.data.meshes.remove(more)
    return caps


def build_mtree(trees, conifer, needles, piece, spec, lod_level, collection, inputs, individual, observations):
    """A spruce or fir grown with MTree (#1138): its trunk, branches and twigs one connected, UV-mapped mesh, MTree's
    leaf distribution of fir sprig cards over the twigs, the wind from MTree's hierarchy. The crown is shaded and
    levelled as before (#1016, #1023): its outline normals, rays through it, the darkest cards culled, ``lod1`` a
    thinned share, ``lod2`` the tier envelope."""
    lod = runpy.run_path(inputs["lod"])
    mtree = runpy.run_path(inputs["mtree"])
    loaded = mtree["load"](inputs["mtreeArchive"])
    c, p = spec["crown"], spec["mtree"]
    bury = trees["BURY"]
    tree = mtree["grow"](loaded[0], mtree_tree_spec(trees, spec), spec["seed"])
    # The cards and the wind always come from full detail's mesh (twigs included), so every level shares them.
    full = mtree["mesh"](loaded, tree, spec["trunk"][4], p["smooth"], "mtree_full", bury)
    needle_image, boxes, needle_normals = needles
    raw = mtree_cards(mtree, loaded, full, spec, boxes, conifer, collection)
    # Fitted to its height, as greyhaven_trees.py fits its skeletons: MTree's trunk wanders and the leader's sprigs stand
    # above it, so the tree and its cards are scaled about the buried foot until their top is the tree's height.
    top = max([v.co.z for v in full.vertices] + [corner.z for card in raw for corner in card["corners"]])
    fit = (spec["height"] + bury) / (top + bury)
    mtree["scale"](full, fit, bury)
    foot = Vector((0.0, 0.0, -bury))
    raw = [dict(card, corners=[foot + (corner - foot) * fit for corner in card["corners"]]) for card in raw]
    trunk = mtree["trunk_axis"](full)
    trunk.update(wind=(0.0, trees["TRUNK_WIND"]["leader"]), phase=0.0, sides=spec["trunk"][4])
    crown = FirCrown(trunk, spec["height"] * c["base"], spec["height"] - 0.1, c["reach"], c.get("profile"))
    points, weights, phases = mtree["wind"](full, spec["height"], trees["TRUNK_WIND"]["leader"])
    field = trees["wind_field"]([{"points": points, "weights": weights, "phases": phases}])
    cards = card_wind(raw, field)
    limbs = mtree["limbs"](full)
    extras = old_growth(trees, spec, trunk, random.Random(spec["seed"] + 5))

    def bark_for(level_):
        radial = max(4, 2 * round(spec["trunk"][4] * MTREE_LODS[level_]["radial"] / 2))
        data = mtree["mesh"](loaded, tree, radial, p["smooth"], "bark", bury)
        mtree["scale"](data, fit, bury)
        kept = [b for b in extras if level_ == 0 or (level_ == 1 and b["radii"][0] >= LOD1["minRadius"])]
        caps = mtree_bark(trees, mtree, data, spec, crown, level_, [dict(b, sides=max(3, round(b["sides"] * MTREE_LODS[level_]["extras"]))) for b in kept],
                          random.Random(spec["seed"] + 1))
        return data, caps

    bark_image, bark_normals = bark_atlas(trees, inputs["bark"], inputs["barkNormal"])
    bark_mat = trees["bark_material"](bark_image, BARK_MATERIAL, bark_normals)
    bark, caps = bark_for(lod_level)
    bark.materials.append(bark_mat)
    bark_obj = bpy.data.objects.new(piece, bark)
    collection.objects.link(bark_obj)
    objects = [bark_obj]
    full_bark = bark if lod_level == 0 else bark_for(0)[0]
    crown_normals(crown, cards)
    light = trees["crown_occlusion"](cards, full_bark, random.Random(spec["seed"] + 4), reach=max(3.0, c["reach"]))
    trees["shade_bark"](bark, cards, full_bark, random.Random(spec["seed"] + 6))
    observations.update(limbs=len(limbs), cardsBefore=len(cards), mtree={"version": mtree["VERSION"], "caps": caps, "fit": round(fit, 4),
                        "woodTriangles": trees["triangles"](bark_obj)})
    cards, light = trees["cull_hidden"](cards, light, c["cull"])
    observations["culled"] = observations["cardsBefore"] - len(cards)
    card_colours(trees, cards, light, crown.depth, crown.height, palette_of(trees, spec), random.Random(spec["seed"] + 7))
    needle_mat = trees["leaf_material"](needle_image, needle_normals)
    needle_mat.name = NEEDLE_MATERIAL
    if lod_level == 0:
        observations["skyThrough"] = trees["sky_through"](tree_cards(trees, cards, boxes), bark, needle_image)
        observations["crown"] = trees["crown_ellipsoid"]([corner for card in cards for corner in card["corners"]])
    if full_bark is not bark:
        bpy.data.meshes.remove(full_bark)
    if lod_level < 2:
        keep, grow = MTREE_LODS[1]["keep"], MTREE_LODS[1]["grow"]
        kept = cards if lod_level == 0 else thin_cards(cards, keep, grow / math.sqrt(keep), random.Random(spec["seed"] + 3))
        leaves = bpy.data.objects.new("crown_leaves", trees["card_mesh"](tree_cards(trees, kept, boxes), needle_mat))
        collection.objects.link(leaves)
        write_card_wind(leaves, kept)
        observations["cards"] = len(kept)
        objects.append(leaves)
    else:
        leaves = bpy.data.objects.new("crown_leaves", trees["card_mesh"](tree_cards(trees, cards, boxes), needle_mat))
        collection.objects.link(leaves)
        cards_read = lod["read_cards"](leaves)
        grey = lod["card_grey"](leaves)
        heart = spine(crown, tuple(v * 0.6 for v in c["shade"]), bark_mat, collection)
        envelope = dict(LOD2["envelope"], **c.get("envelope", {}))
        shell = lod["envelope"](cards_read, heart, envelope, collection)
        flat = trees["bark_cell_uv"]("flat", 0.5, 0.5)
        uv = shell.data.uv_layers.new(name="UVMap")
        for item in uv.data:
            item.uv = flat
        lod["colour_hull"](shell, cards_read, heart, envelope, grey)
        observations["hullTriangles"] = trees["triangles"](shell)
        lod["drop_hidden"](bark_obj, shell)
        for gone in (leaves, heart):
            bpy.data.objects.remove(gone)
        trees["write_wind"](shell, field, "crown")
        objects.append(shell)
    trees["write_wind"](bark_obj, field, "bark")
    mtree["strip_attributes"](bark)
    if lod_level == 0:
        # The trunk's own tube up to its first branch above a metre (at most 3 m): the crown is walk-through.
        observations["collisionMesh"] = trees["collision_mesh"]([trunk] + limbs)
        observations["wood"] = trees["wood_axes"]([trunk] + limbs + extras)
    bpy.data.meshes.remove(full)
    return objects




def sway(nodes, spec, rng):
    """Bend a Scots pine's trunk (and the scaffold on it) out of the straight (#1016): two gentle waves up it, ``sway``
    of the height each way, none at the foot."""
    height = spec["height"]
    waves = [(rng.uniform(0.6, 1.4) * k, rng.uniform(0, math.tau), rng.uniform(0, math.tau)) for k in (1.0, 2.3)]
    for n in nodes:
        h = max(0.0, n["p"].z / height)
        dx = sum(math.sin(math.tau * f * h + px) / f for f, px, _py in waves)
        dy = sum(math.sin(math.tau * f * h + py) / f for f, _px, py in waves)
        n["p"] = n["p"] + Vector((dx, dy, 0.0)) * spec.get("sway", 0.0) * height * h


def grow_pine(trees, spec, inputs):
    """A Scots pine's tree (#1016), as greyhaven_trees.py's ``grow_tree`` gives it: its limbs, branches and shoots grown with
    MTree, the trunk swaying with everything on it. A windswept pine loses most of its upwind limbs, so its crown grows
    downwind."""
    g = spec["grow"]
    branches = trees["skeleton"](spec, runpy.run_path(inputs["mtree"]), inputs["mtreeArchive"], PINE_DETAIL)
    if spec.get("wind"):
        branches = downwind(branches, random.Random(spec["seed"] + 8))
    nodes, radii = trees["branch_nodes"](branches, g["tip"])
    sway(nodes, spec, random.Random(spec["seed"] + 9))
    tree_chains = trees["chains"](nodes, radii)
    weight, phase = trees["node_wind"](nodes, radii, tree_chains, spec, g)
    envelope = trees["CrownShape"]([n["p"] for n in nodes if not n["children"] and not n["trunk"]])
    return {"nodes": nodes, "radii": radii, "chains": tree_chains, "weight": weight, "phase": phase, "envelope": envelope}


def downwind(branches, rng):
    """``branches`` without most of the limbs that grow upwind (-X), and without what grows on those."""
    kept, moved = [], {-1: -1}
    for index, b in enumerate(branches):
        upwind = b["level"] == 1 and (b["points"][-1] - b["points"][0]).normalized().x < -0.2 and rng.random() > 0.15
        if b["parent"] in moved and not upwind:
            moved[index] = len(kept)
            kept.append(dict(b, parent=moved[b["parent"]]))
    return kept


def place_pads(spec, tree, boxes, rng):
    """A Scots pine's needle-tuft cards in pads (#1016): the thin shoots (below ``foliage`` m radius) gathered into
    ``pads`` groups (k-means on where they grow), each pad's share of the ``cards`` on its own shoots, crowded towards
    its middle (``crowd`` of its spread), so every pad is a dense, flattish mass and the sky and limbs show between pads. Each card starts at its
    shoot, grows outwards from its pad along the shoot, faces up and out (``flat``) and rolls a little."""
    g, nodes, radii = spec["grow"], tree["nodes"], tree["radii"]
    shoots = [i for i in range(len(nodes)) if radii[i] < g["foliage"] and nodes[i]["parent"] >= 0 and not nodes[i]["trunk"]]
    points = [nodes[i]["p"] for i in shoots]
    centres = [points[j].copy() for j in sorted(rng.sample(range(len(points)), min(len(points), g["pads"])))]
    for _ in range(10):
        near = KDTree(len(centres))
        for c, centre in enumerate(centres):
            near.insert(centre, c)
        near.balance()
        groups = [[] for _ in centres]
        for j, p in enumerate(points):
            groups[near.find(p)[1]].append(j)
        centres = [sum((points[j] for j in group), Vector()) / len(group) if group else centres[c] for c, group in enumerate(groups)]
    weights = [len(group) ** 0.8 for group in groups]
    total = sum(weights)
    envelope = tree["envelope"]
    up_axis = Vector((0, 0, 1))
    cards = []
    for pad, (centre, group) in enumerate(zip(centres, groups)):
        if not group:
            continue
        spread = max(0.3, sorted((points[j] - centre).length for j in group)[int(0.75 * (len(group) - 1))])
        crowd = [math.exp(-((points[j] - centre).length / (spread * g["crowd"])) ** 2) for j in group]
        out = envelope.normal(centre)
        expected = g["cards"] * weights[pad] / total
        for _ in range(int(expected) + (1 if rng.random() < expected - int(expected) else 0)):
            i = shoots[rng.choices(group, crowd)[0]]
            n = nodes[i]
            along = (n["p"] - nodes[n["parent"]]["p"]).normalized()
            away = n["p"] - centre
            away = away.normalized() if away.length > 1e-3 else out
            jitter = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1))) * 0.35
            face = (out * (1 - g["flat"]) + up_axis * g["flat"] + jitter).normalized()
            grow = along * 0.6 + away * 0.6 + out * g["outward"] + jitter
            grow = grow - face * grow.dot(face)
            grow = grow.normalized() if grow.length > 1e-3 else face.orthogonal().normalized()
            side = face.cross(grow).normalized()
            roll = rng.uniform(-g["roll"], g["roll"])
            side = (side * math.cos(roll) + face * math.sin(roll)).normalized()
            size = rng.uniform(*g["card"])
            cell = f"{g['leaf']}-{rng.randint(1, 2)}"
            half = size * aspect(boxes, cell) / 2
            base = n["p"] - grow * size * 0.3
            corners = [base - side * half, base + side * half, base + side * half + grow * size, base - side * half + grow * size]
            cards.append({"corners": corners, "node": i, "cluster": pad, "cell": cell})
    return cards


def shear_tree(tree, cards, wind, height):
    """Lean a windswept pine downwind (+X), more towards the top: its nodes, cards and envelope."""
    def move(p):
        return Vector((p.x + wind * height * max(0.0, p.z / height) ** 1.6, p.y, p.z))
    for n in tree["nodes"]:
        n["p"] = move(n["p"])
    for card in cards:
        card["corners"] = [move(c) for c in card["corners"]]
    e = tree["envelope"]
    e.centre = move(e.centre)
    e.axis = e.centre.xy


def build_pine(trees, conifer, needles, piece, spec, lod_level, collection, inputs, individual, observations):
    """A Scots pine (#1016): grown limbs high on a swaying trunk, carrying needle-tuft clusters in pads."""
    lod = runpy.run_path(inputs["lod"])
    g = spec["grow"]
    tree = grow_pine(trees, spec, inputs)
    needle_image, boxes, needle_normals = needles
    cards = place_pads(spec, tree, boxes, random.Random(spec["seed"] + 2))
    trees["fit_height"](spec, tree, cards)
    if spec.get("wind"):
        shear_tree(tree, cards, spec["wind"], spec["height"])
    for card in cards:
        weight = tree["weight"][card["node"]]
        card["wind"] = (trees["LEAF_WIND"] + (1.0 - trees["LEAF_WIND"]) * weight, tree["phase"][card["node"]])
    observations.update(nodes=len(tree["nodes"]), branches=len(tree["chains"]), cardsBefore=len(cards))
    lower, upper, share, band = spec["bark"]
    blend = (lower, upper, share * spec["height"], band)

    def tubes_for(level_):
        p = spec["lods"][level_]
        tubes = trees["tube_branches"](tree, p["tube"] or g["tube"], p["sides"], p["rings"], p["trunk"] or g["tube"])
        if level_ == 2:
            tubes = [b for b in tubes if b["level"] <= p["maxLevel"]]
        return tubes

    full = tubes_for(0)
    extras = old_growth(trees, spec, full[0], random.Random(spec["seed"] + 5))

    def bark_for(level_, tubes):
        parts = [dict(tubes[0], bark=lower, blend=blend)] + [dict(b, bark=upper) for b in tubes[1:]]
        if level_ < 2:
            p = BARE_LODS.get(level_, {"sides": 1.0, "rings": 1.0})
            parts += [dict(b, sides=max(3, round(b["sides"] * p["sides"])), rings=p["rings"]) for b in extras
                      if level_ == 0 or b["radii"][0] >= LOD1["minRadius"]]
        return bark_mesh(trees, parts, random.Random(spec["seed"] + 1), tree["envelope"].depth)

    tubes = full if lod_level == 0 else tubes_for(lod_level)
    bark_image, bark_normals = bark_atlas(trees, inputs["bark"], inputs["barkNormal"])
    bark_mat = trees["bark_material"](bark_image, BARK_MATERIAL, bark_normals)
    bark = bark_for(lod_level, tubes)
    bark.materials.append(bark_mat)
    bark_obj = bpy.data.objects.new(piece, bark)
    collection.objects.link(bark_obj)
    objects = [bark_obj]
    full_bark = bark if lod_level == 0 else bark_for(0, full)
    trees["card_normals"](tree, cards)
    light = trees["crown_occlusion"](cards, full_bark, random.Random(spec["seed"] + 4))
    trees["shade_bark"](bark, cards, full_bark, random.Random(spec["seed"] + 6))
    envelope = tree["envelope"]
    cards, light = trees["cull_hidden"](cards, light, g["cull"])
    observations["culled"] = observations["cardsBefore"] - len(cards)
    card_colours(trees, cards, light, envelope.depth, lambda p: max(0.0, envelope.scaled(p).z), palette_of(trees, spec), random.Random(spec["seed"] + 7))
    needle_mat = trees["leaf_material"](needle_image, needle_normals)
    needle_mat.name = NEEDLE_MATERIAL
    if lod_level == 0:
        observations["skyThrough"] = trees["sky_through"](tree_cards(trees, cards, boxes), bark, needle_image)
        observations["crown"] = trees["crown_ellipsoid"]([corner for card in cards for corner in card["corners"]])
    if full_bark is not bark:
        bpy.data.meshes.remove(full_bark)
    if lod_level < 2:
        kept = cards if lod_level == 0 else trees["lod1_cards"](cards, light, random.Random(spec["seed"] + 3))
        leaves = bpy.data.objects.new("crown_leaves", trees["card_mesh"](tree_cards(trees, kept, boxes), needle_mat))
        collection.objects.link(leaves)
        write_card_wind(leaves, kept)
        observations["cards"] = len(kept)
        objects.append(leaves)
    else:
        leaves = bpy.data.objects.new("crown_leaves", trees["card_mesh"](tree_cards(trees, cards, boxes), needle_mat))
        collection.objects.link(leaves)
        core = trees["lod2_core"](spec, tree, cards, collection, bark_mat)
        cards_read = lod["read_cards"](leaves)
        grey = lod["card_grey"](leaves)
        hull = dict(LOD2["hull"], hullTriangles=g.get("hull", LOD2["hull"]["hullTriangles"]))
        shell = lod["inflated_core"](cards_read, core, hull, collection)
        lod["colour_hull"](shell, cards_read, core, hull, grey)
        observations["hullTriangles"] = trees["triangles"](shell)
        lod["drop_hidden"](bark_obj, shell)
        for gone in (leaves, core):
            bpy.data.objects.remove(gone)
        shoots = [{"points": [n["p"] for n in tree["nodes"]], "weights": tree["weight"], "phases": tree["phase"]}]
        trees["write_wind"](shell, trees["wind_field"](shoots), "crown")
        objects.append(shell)
    trees["write_wind"](bark_obj, trees["wind_field"](tubes + extras), "bark")
    if lod_level == 0:
        observations["collisionMesh"] = trees["collision_mesh"](full)
        observations["wood"] = trees["wood_axes"](full + extras)
    return objects


def build_legacy(trees, conifer, needles, piece, spec, lod_level, collection, inputs, individual, observations):
    """The sapling (a clump crown, greyhaven_trees.py's ``build_crown``) and the snag, as before #1016."""
    crown = spec["crown"]
    rng = random.Random(spec["seed"])
    branches = trees["skeleton"](spec, runpy.run_path(inputs["mtree"]), inputs["mtreeArchive"])
    clumps = trees["crown_clumps"](spec, branches, rng) if crown else []
    bury = trees["BURY"]
    if clumps:
        top = max(c.z + r * 1.05 for c, r, _t in clumps) + crown["card"] * 0.3
    else:
        top = max(p.z for b in branches for p in b["points"])
    clumps = trees["scale_tree"](branches, clumps, (spec["height"] + bury) / (top + bury))
    bark_image, bark_normals = bark_atlas(trees, inputs["bark"], inputs["barkNormal"])
    bark_mat = trees["bark_material"](bark_image, BARK_MATERIAL, bark_normals)
    observations["branches"] = len(branches)
    collision = trees["collision_mesh"](branches) if lod_level == 0 else None
    barked = split_trunk(spec, branches)
    bark_rng = random.Random(spec["seed"] + 1)
    if lod_level == 0:
        bark = legacy_bark(trees, barked, 1.0, 1.0, 0.0, 99, bark_rng)
    elif not crown:
        p = BARE_LODS[lod_level]
        bark = legacy_bark(trees, barked, p["sides"], p["rings"], p["minRadius"], 99, bark_rng)
    elif lod_level == 1:
        bark = legacy_bark(trees, barked, LOD1["sides"], LOD1["rings"], LOD1["minRadius"], 99, bark_rng)
    else:
        bark = legacy_bark(trees, barked, LOD2["sides"], 0.5, 0.0, LOD2["maxLevel"], bark_rng, extras=False)
    bark.materials.append(bark_mat)
    bark_obj = bpy.data.objects.new(piece, bark)
    collection.objects.link(bark_obj)
    objects = [bark_obj]
    leaves = None
    if crown:
        needle_mat = trees["leaf_material"](needles[0], needles[2])
        needle_mat.name = NEEDLE_MATERIAL
        core, leaves = trees["build_crown"](spec, clumps, random.Random(spec["seed"] + 2), collection, bark_mat, needle_mat)
        if lod_level == 0:
            observations["crown"] = trees["crown_ellipsoid"]([leaves.matrix_world @ v.co for v in leaves.data.vertices])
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
                p = dict(LOD2["hull"], hullTriangles=crown.get("hull", LOD2["hull"]["hullTriangles"]))
                shell = lod["inflated_core"](cards, core, p, collection)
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
    # The wind's hierarchy on every vertex (#987): bark and tufts from their branches, as greyhaven_trees.py does.
    field = trees["wind_field"](branches)
    for obj in objects:
        trees["write_wind"](obj, field, "bark" if obj is bark_obj else "leaves" if obj is leaves else "crown")
    if collision:
        observations["collisionMesh"] = collision
        observations["wood"] = trees["wood_axes"](branches)
    return objects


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
    species = trees["read_piece"](inputs["species"], FAMILY, MANIFEST_VERSION, FORMS, piece)
    if lod_level not in species["levels"]:
        raise ValueError(f"greyhaven pines: {piece} builds levels {', '.join(map(str, species['levels']))}, not {lod_level}")
    if species["form"] == "litter" and individual != 1:
        raise ValueError(f"greyhaven pines: {piece} has one individual")
    base, variation, seed_step = pine_spec(trees, species)
    conifer = runpy.run_path(inputs["conifer"])
    needles = needle_atlas(trees, conifer, inputs["needles"], inputs["needleAlpha"])
    # greyhaven_trees.py's cards read this kit's atlas: the sapling's clump crown (``build_crown``) by its
    # ``leaf_cell_uvs``, ``sky_through`` by its ``cell_uv`` (a point of a cell, here of its content box).
    boxes, tree_cell_uv = needles[1], trees["cell_uv"]

    def content_uv(name, u, v):
        if name not in boxes:
            return tree_cell_uv(name, u, v)
        u0, v0, u1, v1 = boxes[name]
        return (u0 + u * (u1 - u0), v0 + v * (v1 - v0))
    trees["card_mesh"].__globals__.update(leaf_cell_uvs=cell_uvs(boxes), cell_uv=content_uv)
    spec = individual_spec(trees, base, individual, variation, seed_step)
    if "litter" in spec:
        needle_mat = trees["leaf_material"](needles[0], needles[2])
        needle_mat.name = NEEDLE_MATERIAL
        mesh, quads = litter_mesh(spec, lod_level)
        mesh.materials.append(needle_mat)
        # Litter lies still on the ground: _WIND all zero, as every piece carries it (#987).
        mesh.attributes.new("_WIND", "QUATERNION", "POINT")
        obj = bpy.data.objects.new(piece, mesh)
        collection.objects.link(obj)
        return [obj], {"recipe": RECIPE, "piece": piece, "level": lod_level, "seed": spec["seed"], "litterQuads": quads}
    observations = {"recipe": RECIPE, "piece": piece, "individual": individual, "level": lod_level, "seed": spec["seed"],
                    "height": round(spec["height"], 3)}
    if spec.get("grow"):
        make = build_pine
    elif spec.get("mtree"):
        make = build_mtree
    else:
        make = build_legacy
    objects = make(trees, conifer, needles, piece, spec, lod_level, collection, inputs, individual, observations)
    observations["barkTriangles"] = trees["triangles"](objects[0])
    return objects, observations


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
    runpy.run_path(inputs["trees"])["triangulate"](result)
    bpy.ops.object.select_all(action="DESELECT")
    result.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=True, export_vertex_color="ACTIVE",
        export_all_vertex_colors=False, export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False, export_attributes=True)
    trees = runpy.run_path(inputs["trees"])
    trees["pack_wind"](output_path)
    trees["repair_tangents"](output_path)
    return observations
