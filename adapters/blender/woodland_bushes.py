"""Woodland-edge bushes (docs/woodland-bushes.md): six shrubs of one habitat, grown with MTree to stand beside the
Greyhaven trees (#1494).

A bush is a small tree of the tree kits' own making: their recipes, the declared inputs, grow its wood, paint, place
and light its leaves and thin its levels.

* ``trees`` (greyhaven_trees.py): MTree's skeleton (``skeleton``), the bark tubes and atlas, the folded twig sprays, the
  painted twig cells with their normal map, crown light and colour, ``_WIND``, the levels of detail and the crown's
  ellipsoid;
* ``orchard`` (village_orchard.py): a species' own cells and the fruit cards hung on a crown (``use_trees``, ``FRUIT``).

What is a bush's own is in the tables below and the few functions that feed them in:

* **several stems from one foot** (``KINDS``: ``stool``, ``levels``): MTree's trunk is a stool a hand high, and its first
  branch level the stems, so a stem is a limb to the wind and has a phase of its own;
* **leaves at their true size** (``TWIGS``, ``leaf_outline``): a twig cell spans ``cell`` metres, the size of its cards;
* **a fixed footprint** (``fit_wood``, ``frame``): each kind keeps its width, depth and height, at every level, with its
  footprint centred on the origin and its lowest point on the ground;
* **berries and blossom** (``FRUIT``, ``paint_fruit``) at their true size.

Arguments: ``schemaVersion`` 3, ``kind``, ``variant`` (1 or 2), ``level`` (0, 1 or 2), ``seed`` and ``spreadMultiplier``
(the horizontal extent; the height stays). Inputs: ``trees``, ``orchard``, ``lod``, ``bark``, ``barkNormal``, and MTree's
``mtreeTree`` and ``mtreeArchive``. Blender coordinates are Z up; the GLB is exported +Y up. Everything is seeded.
"""
import math
import random

import bpy
import numpy
from mathutils import Matrix, Vector

RECIPE = "woodland-bushes-v2"
INPUTS = {"trees", "orchard", "lod", "bark", "barkNormal", "mtreeTree", "mtreeArchive"}
# The kit's material names, the same at every level: the cut-out twig atlas, and the opaque wood (at ``lod2`` also the
# hull, which is why it keeps the name of the leaf core it was before #1494: consumers shade that by its prefix).
LEAF_MATERIAL = "Leaves_Bush_Woodland"
CORE_MATERIAL = "Leaves_Core_Woodland"
LEAF_ATLAS = (1024, 1024)  # 4 x 4 cells of 256 px, a card's size at a card's distance
BARK_ATLAS = 512  # stems are a few centimetres thick


def level(count, span, angle, length, radius, bend, lift, segs):
    """One branch level for greyhaven_trees.py's ``skeleton``: ``count`` branches over ``span`` of the parent, at ``angle``
    degrees from it (the last's and the first's), ``length`` as shares of the parent's (the last's and the first's; the
    stems' in metres), ``radius`` as a share of the parent's, wandering by ``bend`` and turning up by ``lift`` (below 0:
    arching over) a segment."""
    return {"count": count, "span": span, "angle": angle, "length": length, "radius": radius, "bend": bend, "lift": lift,
            "segs": segs, "sides": None}


# Per kind: width, depth and height (m); the leaf colours in shade and sun (sRGB; the ones the owner approved in the
# mockup of #532); the bark cell and tint; the stool (length and radius, m); the branch levels (stems, branches,
# twigs); a twig cell's span (m) and the cards' count and edge (m); how the cards lie (greyhaven_trees.py's ``grow``).
KINDS = {
    # Many straight rods from a coppiced stool, fanning out; big soft leaves.
    "hazel": {"size": (2.9, 2.7, 1.7), "shade": "#264d21", "sun": "#5c873c", "bark": ("beech", "#7c6a4f"), "stool": (0.14, 0.09),
              "levels": [level(9, (0.1, 0.95), (12, 70), (2.0, 1.7), 0.3, 0.05, 0.04, 6),
                         level(6, (0.12, 0.95), (38, 62), (0.3, 0.5), 0.5, 0.1, 0.02, 3), level(3, (0.25, 0.95), (35, 60), (0.35, 0.55), 0.6, 0.12, 0.0, 2)],
              "cell": 0.5, "cards": 350, "card": (0.4, 0.54), "lift": 0.1, "clumping": 0.9},
    # A dense, upright pyramid, dark and glossy, clothed to the ground.
    "holly": {"size": (1.9, 1.9, 2.1), "shade": "#14351d", "sun": "#3a6930", "bark": ("beech", "#777468"), "stool": (0.14, 0.075),
              "levels": [level(6, (0.1, 0.95), (4, 40), (2.2, 1.4), 0.36, 0.04, 0.06, 6),
                         level(9, (0.05, 0.95), (55, 78), (0.2, 0.46), 0.45, 0.08, 0.02, 3), level(3, (0.25, 0.95), (35, 60), (0.35, 0.55), 0.6, 0.12, 0.0, 2)],
              "cell": 0.4, "cards": 430, "card": (0.34, 0.46), "lift": 0.2, "clumping": 0.6},
    # Long canes arching out and down to the ground, a low tangled mound.
    "bramble": {"size": (2.2, 2.2, 1.05), "shade": "#1e4221", "sun": "#4c7735", "bark": ("beech", "#6d4a3c"), "stool": (0.08, 0.06),
                "levels": [level(13, (0.1, 0.95), (12, 62), (1.4, 1.9), 0.2, 0.06, -0.1, 8),
                           level(5, (0.15, 0.95), (45, 75), (0.16, 0.34), 0.6, 0.12, -0.04, 3)],
                "cell": 0.4, "cards": 420, "card": (0.34, 0.46), "lift": 0.0, "clumping": 0.7},
    # Crooked, much-forked and twiggy, wider than high.
    "hawthorn": {"size": (3.2, 2.8, 2.0), "shade": "#274b24", "sun": "#5d853f", "bark": ("furrowed", "#7a6f60"), "stool": (0.16, 0.1),
                 "levels": [level(7, (0.1, 0.95), (10, 70), (2.2, 1.8), 0.36, 0.16, 0.06, 7),
                            level(7, (0.1, 0.95), (45, 75), (0.24, 0.46), 0.5, 0.18, 0.03, 3), level(2, (0.3, 0.95), (45, 75), (0.3, 0.5), 0.6, 0.2, 0.0, 2)],
                 "cell": 0.42, "cards": 390, "card": (0.4, 0.56), "lift": 0.12, "clumping": 0.95},
    # A narrow column of ascending needled sprays.
    "juniper": {"size": (1.4, 1.4, 2.4), "shade": "#1c3e2a", "sun": "#557f50", "bark": ("furrowed", "#7b5b45"), "stool": (0.1, 0.05),
                "levels": [level(7, (0.1, 0.95), (3, 34), (2.4, 1.1), 0.45, 0.05, 0.1, 7),
                           level(10, (0.02, 0.95), (28, 62), (0.12, 0.38), 0.45, 0.08, 0.06, 3)],
                "cell": 0.4, "cards": 460, "card": (0.3, 0.42), "lift": 0.6, "clumping": 0.5},
    # A few thick, arching stems with sparse branches; long feathered leaves.
    "elder": {"size": (2.6, 2.6, 2.1), "shade": "#29522a", "sun": "#658f45", "bark": ("furrowed", "#8a7c68"), "stool": (0.16, 0.095),
              "levels": [level(8, (0.1, 0.95), (8, 62), (2.3, 1.8), 0.36, 0.07, 0.01, 7),
                         level(6, (0.08, 0.95), (35, 65), (0.24, 0.45), 0.5, 0.1, 0.02, 3), level(2, (0.35, 0.95), (35, 55), (0.35, 0.5), 0.6, 0.1, 0.0, 2)],
              "cell": 0.54, "cards": 350, "card": (0.46, 0.6), "lift": 0.05, "clumping": 0.9},
}
# Two cells per kind, then the fruit cells (village_orchard.py paints a cell named ``fruit-``* with ``paint_fruit``).
LEAF_CELLS = [f"{kind}-{n}" for kind in KINDS for n in (1, 2)] + ["fruit-holly", "fruit-bramble", "fruit-hawthorn"]
# The twig clusters, in greyhaven_trees.py's TWIGS format, on a cell of the kind's ``cell`` metres: leaf length in metres
# (hazel 9 cm, holly 5.5, a bramble leaflet 5, hawthorn 3.5, an elder leaflet 8; a juniper's needles are drawn at twice
# their 1.2 cm, about a pixel wide) and width (its share), and how the leaves sit on the twigs. A bramble's leaves are
# whorls of five leaflets at the end of their stalks; an elder's are the side twigs, ranked with leaflets to their tip.
TWIGS = {
    "hazel": {"length": 0.09, "width": 0.78, "pattern": "rank", "spacing": 0.62, "spread": (40, 70), "twigs": 6, "reach": 0.4, "droop": 0.0, "twiglets": 1},
    "holly": {"length": 0.056, "width": 0.56, "pattern": "rank", "spacing": 0.5, "spread": (35, 70), "twigs": 8, "reach": 0.4, "droop": 0.0, "twiglets": 1},
    "bramble": {"length": 0.052, "width": 0.56, "pattern": "tip", "spacing": 1.6, "spread": (50, 85), "twigs": 9, "reach": 0.42, "droop": 0.0, "twiglets": 0},
    "hawthorn": {"length": 0.036, "width": 0.86, "pattern": "rank", "spacing": 0.72, "spread": (35, 75), "twigs": 9, "reach": 0.44, "droop": 0.0, "twiglets": 2},
    "juniper": {"length": 0.024, "width": 0.17, "pattern": "rank", "spacing": 0.2, "spread": (30, 60), "twigs": 13, "reach": 0.4, "droop": 0.0, "twiglets": 4},
    "elder": {"length": 0.08, "width": 0.42, "pattern": "rank", "spacing": 0.36, "spread": (50, 72), "twigs": 6, "reach": 0.48, "droop": -0.2, "twiglets": 0},
}
# Fruit cards in village_orchard.py's FRUIT format: the cell, the card's edge (m), cards per leaf card, the colours and
# the share of the crown's height they hang between.
FRUIT = {
    "holly": {"cell": "fruit-holly", "card": 0.16, "share": 0.26, "colours": ("#b3231f", "#a01d1c", "#c23a26"), "height": (0.15, 0.95)},
    "bramble": {"cell": "fruit-bramble", "card": 0.2, "share": 0.16, "colours": ("#a82a2c", "#8f2626", "#40182a"), "height": (0.1, 0.95)},
    "hawthorn": {"cell": "fruit-hawthorn", "card": 0.22, "share": 0.26, "colours": ("#e6e1d2", "#ddd8c6", "#e8dcd3"), "height": (0.2, 1.0)},
}
# What a fruit cell shows: clusters, how many marks each holds and how far they lie from its middle, and a mark's radius
# (m, on the card's edge): a holly berry is 9 mm across, a blackberry 18, a hawthorn flower 15.
MARKS = {
    "fruit-holly": {"clusters": 3, "marks": (3, 6), "spread": 0.012, "radius": 0.0048},
    "fruit-bramble": {"clusters": 3, "marks": (2, 5), "spread": 0.026, "radius": 0.0095},
    "fruit-hawthorn": {"clusters": 4, "marks": (7, 11), "spread": 0.026, "radius": 0.0078},
}
# What every kind shares of greyhaven_trees.py's ``grow``, and its levels of detail: the thinnest wood drawn (m radius) and
# the shares of ring spacing and sides; ``lod2`` keeps only what stands out of its core.
GROW = {"base": 0.0, "tip": 0.0022, "tube": 0.0046, "foliage": 0.014, "inner": 0.25, "cull": 0.08, "outward": 0.55, "roll": 0.7,
        "clumpSize": 0.35, "hull": 90}
LODS = {0: {"tube": None, "trunk": None, "sides": 1.0, "rings": 1.0}, 1: {"tube": 0.009, "trunk": None, "sides": 0.75, "rings": 0.5},
        2: {"tube": 0.016, "trunk": None, "sides": 0.6, "rings": 0.3, "maxLevel": 1}}
# ``lod1``'s cards: the share kept, and the share of full detail's card area they grow to cover.
LOD1_CARDS = {"keep": 0.4, "area": 0.72}
# ``lod2`` is greyhaven_trees.py's hull drawn in to a dark core, under the few cards that still make a bush's ragged
# outline; the hull alone reads as a smooth ball across a meadow.
LOD2_CARDS = {"keep": 0.16, "area": 0.75}
LOD2_MOST = 56
LOD2_CORE = 0.62  # the core's size, as a share of the hull's
LOD2_HULL = {"hull": {"inflate": 0.6, "fit": 0.5, "neighbours": 8, "coreShare": 0.5, "gain": 0.22,"underside": 0.65, "hullTriangles": 90}}
# A bush is thin and light gets into it, so less of its colour sinks to the shade than a tree's (0.15 and 0.62).
CROWN_FLOOR, CROWN_RANGE = 0.32, 0.85
FIT_PASSES = 4  # the cards' overhang barely changes with the wood under them, so a few passes settle the size
FRAME = {}  # the full-detail bush of this run, which every level is framed by


def validate(p, inputs):
    if type(p) is not dict or p.get("schemaVersion") != 3 or set(p) != {"schemaVersion", "kind", "variant", "level", "seed", "spreadMultiplier"}:
        raise ValueError("woodland bushes take exactly schemaVersion 3, kind, variant, level, seed and spreadMultiplier")
    if type(p["kind"]) is not str or p["kind"] not in KINDS or type(p["variant"]) is not int or p["variant"] not in (1, 2):
        raise ValueError(f"woodland bushes: kind in {sorted(KINDS)}, variant 1 or 2")
    if type(p["level"]) is not int or p["level"] not in (0, 1, 2):
        raise ValueError("woodland bushes: level is 0, 1 or 2")
    if type(p["seed"]) is not int or not -4679 <= p["seed"] <= 15372:
        raise ValueError("seed must be an integer from -4679 to 15372")
    spread = p["spreadMultiplier"]
    if type(spread) not in (int, float) or not 0.75 <= spread <= 1.35:
        raise ValueError("spreadMultiplier must be a finite number from 0.75 to 1.35")
    if set(inputs) != INPUTS:
        raise ValueError(f"woodland bushes take exactly the declared inputs {', '.join(sorted(INPUTS))}")


def bush_spec(kind, seed, spread):
    """The kind as greyhaven_trees.py reads a grown tree: the stool as its trunk, the stems as its limbs."""
    k = KINDS[kind]
    w, d, h = k["size"]
    length, radius = k["stool"]
    stems = dict(k["levels"][0], length=tuple(metres / length for metres in k["levels"][0]["length"]))
    grow = dict(GROW, leaf=kind, **{key: k[key] for key in ("shade", "sun", "cards", "card", "lift", "clumping")})
    return {"size": (w * spread, d * spread, h), "height": h, "leader": False, "seed": seed, "trunk": (length, radius, 0.0, 0.03, None, 4),
            "levels": [stems, *k["levels"][1:]], "bark": k["bark"], "grow": grow, "lods": LODS}


# ------------------------------------------------------------------------------------------------------------- wood


def grow_wood(trees, spec, inputs):
    """The bush's nodes, radii and crown shape from MTree's axes, for greyhaven_trees.py's ``grow_tree``: the stool and
    every stem, branch and twig on it, arching no lower than the ground."""
    branches = trees["skeleton"](spec, inputs.load_source("mtreeTree"), inputs["mtreeArchive"])
    for branch in branches:
        if branch["level"]:
            # MTree ends a stem blunt, a finger thick; it thins out to a shoot instead.
            branch["radii"][-1] = spec["grow"]["tip"]
            branch["radii"][-2] *= 0.75
    nodes, radii = trees["branch_nodes"](branches, spec["grow"]["tip"])
    tips = [n["p"] for n in nodes if not n["children"] and not n["trunk"]]
    for n in nodes:
        n["p"].z = max(n["p"].z, 0.0 if n["trunk"] else 0.03)
    return nodes, radii, trees["CrownShape"](tips), {"blades": None, "verts": numpy.zeros((0, 3), dtype=numpy.float32)}


def bounds(points):
    xyz = numpy.array([tuple(p) for p in points], dtype=numpy.float64)
    return xyz.min(axis=0), xyz.max(axis=0)


def fit_wood(trees, spec, seeds, inputs):
    """greyhaven_trees.py's ``grow_structure`` for a bush: the wood scaled about its foot, each axis on its own, until the
    bush with its cards has the kind's size. Returned at scale 1, so nothing scales it again."""
    tree = trees["grow_tree"](spec, seeds["structure"], inputs)
    size = numpy.array(spec["size"])
    for _ in range(FIT_PASSES):
        points = [n["p"] for n in tree["nodes"]]
        cards = trees["place_cards"](spec, tree, trees["seeded"](seeds, "cards"), sprays=True)
        trees["spread_sprays"](spec, tree, cards, trees["grown_bark"](spec, tree, 0, seeds), trees["seeded"](seeds, "cards"))
        low, high = bounds(points)
        full_low, full_high = bounds([*points, *(c for card in cards for c in card["corners"])])
        wood = high - low
        scale = numpy.maximum(0.2, (wood + size - (full_high - full_low)) / wood)
        for p in points:
            p.x, p.y, p.z = p.x * scale[0], p.y * scale[1], p.z * scale[2]
        tree["envelope"] = trees["CrownShape"]([n["p"] for n in tree["nodes"] if not n["children"] and not n["trunk"]])
    FRAME["tree"] = tree
    return tree, 1.0


def far_cards(trees, seed, collection):
    """``lod2``'s cards over its core, with the wind of their shoots."""
    tree = FRAME["tree"]
    cards = trees["lod1_cards"](FRAME["leaves"], FRAME["light"], random.Random(seed + 7))[:LOD2_MOST]
    leaves = bpy.data.objects.new("far_leaves", trees["card_mesh"](cards, bpy.data.materials[LEAF_MATERIAL]))
    collection.objects.link(leaves)
    trees["write_card_wind"](leaves, trees["wind_field"]([{"points": [n["p"] for n in tree["nodes"]], "weights": tree["weight"], "phases": tree["phase"]}]), cards)
    return leaves, len(cards)


# ----------------------------------------------------------------------------------------------------------- foliage


def leaf_outline(u, kind):
    """greyhaven_trees.py's ``leaf_outline`` for the bushes: a leaf's half width at ``u`` (0 at the stalk, 1 at the tip), as
    a share of its widest."""
    u = numpy.clip(u, 0, 1)
    saw = (u * 13) % 1
    if kind == "hazel":  # nearly round, heart-shaped at the stalk, drawn out to a short point, doubly toothed
        body = numpy.where(u < 0.8, numpy.sin(math.pi * u ** 0.85) ** 0.5, 0.82 * ((1 - u) / 0.2) ** 0.9)
        return numpy.clip(body, 0, 1) * (1 - 0.13 * saw)
    if kind == "holly":  # an ellipse drawn out into spines, hollow between them
        return numpy.sin(math.pi * u) ** 0.75 * (0.58 + 0.42 * (1 - numpy.abs(numpy.sin(math.pi * 4.5 * u)) ** 0.6))
    if kind == "bramble":  # egg-shaped, pointed, coarsely toothed
        return numpy.where(u < 0.4, (u / 0.4) ** 0.5, ((1 - u) / 0.6) ** 0.8) * (1 - 0.16 * saw)
    if kind == "hawthorn":  # a wedge from the stalk, cut into deep lobes
        return numpy.sin(math.pi * u ** 1.3) ** 0.6 * (0.42 + 0.58 * numpy.abs(numpy.cos(math.pi * (2.6 * u - 0.45))) ** 0.7)
    if kind == "elder":  # a long egg, finely toothed, with a drawn-out point
        return numpy.sin(math.pi * u ** 0.8) ** numpy.where(u < 0.42, 0.7, 1.25) * (1 - 0.08 * ((u * 20) % 1))
    return numpy.sin(math.pi * u) ** 0.4  # a juniper's needle


def paint_fruit(name, n, box_blur):
    """A fruit cell of ``n`` px as greyscale ``tone``, ``alpha`` and tangent-space normals: clusters of round berries, a
    blackberry's of drupelets, or a hawthorn's flat heads of five-petalled flowers, each on a short stalk."""
    spec = MARKS[name]
    kind = name.removeprefix("fruit-")
    rng = random.Random(9200 + LEAF_CELLS.index(name))
    y, x = numpy.mgrid[0:n, 0:n].astype(numpy.float32) / n
    tone = numpy.full((n, n), 0.5, dtype=numpy.float32)
    alpha = numpy.zeros((n, n), dtype=numpy.float32)
    normal = numpy.zeros((n, n, 3), dtype=numpy.float32)
    normal[..., 2] = 1.0
    light = numpy.array((-0.4, 0.55, 0.73))
    metre = 1.0 / FRUIT[kind]["card"]
    radius, spread = spec["radius"] * metre, spec["spread"] * metre

    def dome(cx, cy, r, bright):
        """A ball of radius ``r``, lit from the upper left with a small highlight."""
        dx, dy = (x - cx) / r, (y - cy) / r
        inside = dx * dx + dy * dy < 1
        up = numpy.stack([dx, dy, numpy.sqrt(numpy.clip(1 - dx * dx - dy * dy, 0, 1))], -1)
        lit = numpy.clip(up @ light, 0, 1)
        tone[inside] = (bright * (0.5 + 0.4 * lit) + 0.35 * lit ** 24)[inside]
        alpha[inside] = 1.0
        normal[inside] = up[inside]

    def flower(cx, cy, r, turn):
        """Five round petals about a darker eye."""
        dx, dy = (x - cx) / r, (y - cy) / r
        away, angle = numpy.hypot(dx, dy), numpy.arctan2(dy, dx) + turn
        petal = numpy.abs(numpy.cos(2.5 * angle)) ** 0.5
        inside = away < 0.45 + 0.55 * petal
        tone[inside] = (0.98 - 0.14 * (1 - petal) - 0.45 * numpy.exp(-(away / 0.26) ** 2) - 0.1 * away)[inside]
        alpha[inside] = 1.0
        lean = 0.35 * away
        normal[inside] = numpy.stack([dx * lean, dy * lean, numpy.ones_like(dx)], -1)[inside]

    placed = []
    for _ in range(spec["clusters"]):
        for _attempt in range(60):
            cx, cy = rng.uniform(0.16, 0.84), rng.uniform(0.16, 0.84)
            if all(math.hypot(cx - px, cy - py) > 0.24 for px, py in placed):
                break
        placed.append((cx, cy))
        marks = []
        for _ in range(rng.randint(*spec["marks"])):
            for _attempt in range(30):
                a, away = rng.uniform(0, math.tau), spread * math.sqrt(rng.random())
                at = (cx + math.cos(a) * away, cy + math.sin(a) * away)
                if all(math.hypot(at[0] - px, at[1] - py) > 1.25 * radius for px, py in marks):
                    break
            marks.append(at)
        # Stalks first, from the cluster's foot to each mark.
        for px, py in marks:
            dx, dy = px - cx, py - (cy - spread - radius)
            run = max(1e-6, dx * dx + dy * dy)
            s = numpy.clip(((x - cx) * dx + (y - cy + spread + radius) * dy) / run, 0, 1)
            stalk = numpy.hypot(x - cx - s * dx, y - cy + spread + radius - s * dy) < 0.7 / n
            tone[stalk], alpha[stalk] = 0.4, 1.0
        for px, py in sorted(marks, key=lambda m: -m[1]):
            r = radius * rng.uniform(0.85, 1.1)
            if kind == "bramble":
                # Drupelets over a round body, the outer ones first.
                dome(px, py, r, 0.6)
                for ring, count in ((0.72, 9), (0.36, 5), (0.0, 1)):
                    turn = rng.uniform(0, math.tau)
                    for k in range(count):
                        a = turn + k * math.tau / count
                        dome(px + math.cos(a) * ring * r, py + math.sin(a) * ring * r, 0.34 * r, rng.uniform(0.75, 1.0))
            elif kind == "hawthorn":
                flower(px, py, r, rng.uniform(0, math.tau))
            else:
                dome(px, py, r, rng.uniform(0.85, 1.05))
    # A faint halo keeps a cluster whole in the far mips, as greyhaven_trees.py's twigs do.
    halo = box_blur(alpha, max(1, n // 48))
    alpha[(alpha == 0) & (halo > 0.12)] = 0.16
    return numpy.clip(tone, 0, 1), alpha, normal / numpy.linalg.norm(normal, axis=-1, keepdims=True)


def on_the_ground(bark):
    """A copy of ``bark`` with the ground under it, so the low foliage takes no light from below."""
    mesh = bpy.data.meshes.new("occluder on the ground")
    verts = [tuple(v.co) for v in bark.vertices]
    base = len(verts)
    verts += [(x, y, -0.02) for x, y in ((-9, -9), (9, -9), (9, 9), (-9, 9))]
    mesh.from_pydata(verts, [], [tuple(p.vertices) for p in bark.polygons] + [(base, base + 1, base + 2, base + 3)])
    return mesh


def use_trees(trees, orchard, lod):
    """Give greyhaven_trees.py's live namespace, through village_orchard.py's, the bushes' cells, blades, wood and fruit.
    The trees' own functions do the rest, unchanged."""
    own = {name: trees[name] for name in ("place_cards", "crown_occlusion", "cull_hidden")}

    def cell_uv(name, u, v):
        row, col = divmod(LEAF_CELLS.index(name), 4)
        return ((col + u) / 4, (row + v) * 256 / LEAF_ATLAS[1])

    def place_cards(spec, tree, rng, *, sprays=False):
        # Two more at every stem's end: the seeded draw leaves some bare, and they would stand as sticks above the leaves.
        cards = own["place_cards"](spec, tree, rng, sprays=sprays)
        ends = [chain["nodes"][-1] for chain in tree["chains"] if chain["level"] == 1]
        return cards + [{"node": i, "cell": f"{spec['grow']['leaf']}-{n}"} for i in ends for n in (1, 2)]

    def crown_occlusion(cards, bark, rng, **options):
        ground = on_the_ground(bark)
        light = own["crown_occlusion"](cards, ground, rng, **options)
        bpy.data.meshes.remove(ground)
        return light

    def cull_hidden(cards, light, share):
        kept, seen = own["cull_hidden"](cards, light, share)
        FRAME["cards"] = kept
        if lod == 2:
            # Fruit is too small to see that far, and it would colour the core.
            kept, seen = (list(part) for part in zip(*((card, light) for card, light in zip(kept, seen) if "fruit" not in card)))
        FRAME.update(leaves=kept, light=seen)
        return kept, seen

    def manifold_bark(spec, tree, at, seed):
        # Stems a few centimetres thick: a tube each costs a tenth of MTree's joined wood and shows no fork open.
        p = spec["lods"][at]
        branches = trees["tube_branches"](tree, p["tube"] or spec["grow"]["tube"], p["sides"], p["rings"], spec["grow"]["tube"])
        data = trees["tube_data"](spec, branches, random.Random(seed + 1), tree["envelope"])
        if at == 0:
            FRAME["wood"] = data["verts"]
        return data

    # Lengths on the trees' own cell span, so each kind's cells span its own ``cell``.
    twigs = {kind: dict(t, outline=kind, length=t["length"] * trees["TWIG_CELL"] / KINDS[kind]["cell"]) for kind, t in TWIGS.items()}
    orchard.update(LEAF_CELLS=LEAF_CELLS, TWIGS=twigs, FRUIT=FRUIT,
                   paint_fruit=lambda name, n: paint_fruit(name, n, trees["box_blur"]))
    trees.update(
        leaf_outline=leaf_outline, cell_uv=cell_uv, place_cards=place_cards, crown_occlusion=crown_occlusion, cull_hidden=cull_hidden,
        manifold_bark=manifold_bark, LEAF_ATLAS=LEAF_ATLAS, BARK_ATLAS=BARK_ATLAS, BURY=0.0, TWIG_HALO=0.16, GROWN_LOD1_CARDS=LOD1_CARDS if lod < 2 else LOD2_CARDS,
        LEAF_MATERIAL=LEAF_MATERIAL, CROWN_FLOOR=CROWN_FLOOR, CROWN_RANGE=CROWN_RANGE,
        LOD2=LOD2_HULL,
        tube_sides=lambda radius: 6 if radius >= 0.03 else 5 if radius >= 0.016 else 4 if radius >= 0.008 else 3,
        mtree_skeleton=lambda spec, seed, declared: grow_wood(trees, spec, declared),
        grow_structure=lambda spec, seeds, declared: fit_wood(trees, spec, seeds, declared),
        collision_mesh=lambda branches: None,  # walk-through
        sky_through=lambda cards, bark, image: None,  # reads the trees' own atlas layout
    )
    orchard["use_trees"](trees)
    trees["mtree_atlas"] = lambda blades, **options: None  # the cells paint themselves, with this recipe's leaves


# --------------------------------------------------------------------------------------------------------------- run


def frame(size):
    """The matrix that puts every level on its footprint: the full-detail bush centred on the origin, standing on the
    ground, and brought from within a few per cent of its kind's size to exactly it."""
    low, high = bounds([*FRAME["wood"], *(c for card in FRAME["cards"] for c in card["corners"])])
    scale = numpy.array(size) / (high - low)
    middle = (low + high) / 2
    return Matrix.Diagonal((*scale, 1.0)) @ Matrix.Translation((-middle[0], -middle[1], -low[2])), scale


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    trees, orchard = inputs.load_source("trees"), inputs.load_source("orchard")
    use_trees(trees, orchard, arguments["level"])
    spec = bush_spec(arguments["kind"], arguments["seed"], arguments["spreadMultiplier"])
    objects, observations = trees["build"]("bush", spec, arguments["level"], bpy.context.scene.collection, inputs)
    if arguments["level"] == 2:
        leaves, observations["cards"] = far_cards(trees, spec["seed"], bpy.context.scene.collection)
        objects.append(leaves)
        core = objects[1].data
        middle = FRAME["tree"]["envelope"].centre * 0.4  # drawn in towards the foot, so it stands on the ground
        for vertex in core.vertices:
            vertex.co = middle.lerp(vertex.co, LOD2_CORE)
    observations = {"recipe": RECIPE, "kind": arguments["kind"], "variant": arguments["variant"],
                    **{key: value for key, value in observations.items() if key not in ("recipe", "piece", "individual", "collisionMesh", "skyThrough")}}
    result = objects[0]
    with bpy.context.temp_override(active_object=result, selected_editable_objects=objects):
        bpy.ops.object.join()
    result.name = result.data.name = f"woodland-bushes.kit.{arguments['kind']}-{arguments['variant']}"
    placed, scale = frame(spec["size"])
    result.data.transform(placed)
    observations["fit"] = [round(float(s), 4) for s in scale]
    if "crown" in observations:
        # The crown's ellipsoid is in glTF's frame (x, z, -y).
        (x, y, z), radii = observations["crown"]["center"], observations["crown"]["radii"]
        centre = placed @ Vector((x, -z, y))
        observations["crown"] = {"center": [round(centre.x, 3), round(centre.z, 3), round(-centre.y, 3)],
                                 "radii": [round(r * float(scale[k]), 3) for r, k in zip(radii, (0, 2, 1))]}
    for slot in result.material_slots:
        if slot.material.name.startswith(trees["BARK_MATERIAL"]):
            slot.material.name = CORE_MATERIAL
        for node in slot.material.node_tree.nodes:
            if node.type == "TEX_IMAGE":
                node.image.name = node.image.name.replace("greyhaven-trees", "woodland-bushes")
    colours = result.data.color_attributes
    colours.active_color = colours["Col"]
    colours.render_color_index = colours.active_color_index
    observations["triangles"] = trees["triangles"](result)
    trees["triangulate"](result)
    bpy.ops.object.select_all(action="DESELECT")
    result.select_set(True)
    bpy.context.view_layer.objects.active = result
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=True, export_vertex_color="ACTIVE",
        export_all_vertex_colors=False, export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False, export_attributes=True)
    trees["pack_wind"](output_path)
    trees["repair_tangents"](output_path)
    return observations
