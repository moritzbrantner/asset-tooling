"""Village orchard (docs/village-garden.md#fruit-trees, asset-tooling#1187): apple, pear and plum trees, mature and
young, for worldgen's orchards and gardens.

The trees are grown with MTree (Modular Tree 5.6.0), the golden standard for tree kits, through the grown form of
``greyhaven_trees.py`` (the declared input ``trees``): its pinned MTree skeleton and manifold bark, folded leaf sprays,
crown light, wind and levels of detail, unchanged. This recipe gives that machinery the orchard's own species:

* **leaves**: MTree's leaf-shape generator (``LeafShapeGenerator``) with each species' blade (``BLADES``): the apple's
  ovate, serrate leaf, the pear's broad, finely crenate one, the plum's narrow, crenate one, painted into twig clusters
  at their true size (``TWIGS``: the apple's and pear's leaves bunched on spurs, the plum's alternate along its shoots);
* **fruit**: summer fruit in cut-out cards hung on the outside of the crown, most in its lower two thirds where fruit
  weighs the shoots down (``FRUIT``): rounded apples (red-flushed or green), pears tapering to their stalks, small
  oval plums with a bloom. The fruit cells are greyscale like the leaves; ``COLOR_0`` carries each fruit card's colour;
* **materials** under the kit's names: ``Village_Garden_Bark`` (greyhaven_trees.py's bark atlas, the Quaternius CC0
  bark cell) and ``Village_Garden_Leaves`` (the orchard's twig and fruit atlas).

The species are data: ``assets/recipes/village-orchard.json``, the greyhaven-trees manifest's grown form with these
pieces, each run taking its piece resolved as the input ``species`` (``read_piece``). Arguments: ``schemaVersion`` 1,
``piece``, ``level`` (0, 1, 2), ``triangleBudget`` and optionally ``individual``. Inputs as greyhaven_trees.py's MTree
runs (``bark``, ``barkNormal``, ``lod``, ``species``, ``mtree``, ``worldSources``) plus ``trees``.
"""
import math
import random

import bpy
import numpy
from mathutils import Vector

RECIPE = "village-orchard-v1"
FAMILY = "village-orchard"
MANIFEST_VERSION = 1
BARK_MATERIAL = "Village_Garden_Bark"
LEAF_MATERIAL = "Village_Garden_Leaves"
INPUTS = {"trees", "bark", "barkNormal", "lod", "species", "mtree", "worldSources"}
KINDS = ("apple", "pear", "plum")
LEAF_CELLS = ["apple-1", "apple-2", "pear-1", "pear-2", "plum-1", "plum-2", "fruit-round", "fruit-pear"]

# Twig clusters per leaf kind, in greyhaven_trees.py's TWIGS format (leaf length and width in metres on its 0.7 m cell).
TWIGS = {
    "apple": {"length": 0.075, "width": 0.6, "outline": "beech", "pattern": "tip", "spacing": 0.38, "spread": (35, 72), "twigs": 10, "reach": 0.36, "droop": 0.0, "twiglets": 3},
    "pear": {"length": 0.066, "width": 0.74, "outline": "alder", "pattern": "tip", "spacing": 0.42, "spread": (40, 75), "twigs": 10, "reach": 0.4, "droop": 0.0, "twiglets": 3},
    "plum": {"length": 0.068, "width": 0.5, "outline": "beech", "pattern": "rank", "spacing": 0.32, "spread": (40, 70), "twigs": 11, "reach": 0.42, "droop": -0.25, "twiglets": 3},
}
# MTree leaf blades, over its Birch preset (an entire-to-serrate broadleaf): aspect ratio (width / length), the
# superformula's b and exponents, the margin and its teeth.
BLADES = {
    "apple": {"aspect_ratio": 0.6, "b": 0.78, "n2": 6.0, "n3": 6.0, "margin": "Serrate", "tooth_count": 30, "tooth_depth": 0.03},
    "pear": {"aspect_ratio": 0.74, "b": 0.88, "n2": 5.0, "n3": 5.0, "margin": "Crenate", "tooth_count": 36, "tooth_depth": 0.014},
    "plum": {"aspect_ratio": 0.5, "b": 0.62, "n2": 7.0, "n3": 7.0, "margin": "Crenate", "tooth_count": 28, "tooth_depth": 0.022},
}
# Summer fruit: the cell, fruit across the cell (share of its painted width), fruit per cell, the card's size (m),
# fruit cards per leaf card, and its colours (sRGB, each card a seeded mix between them).
FRUIT = {
    "apple": {"cell": "fruit-round", "card": 0.28, "share": 0.12, "colours": ("#a8402f", "#b5553a", "#a7a842", "#9a9a3e"), "height": (0.1, 0.8)},
    "pear": {"cell": "fruit-pear", "card": 0.34, "share": 0.14, "colours": ("#a9a447", "#b8a64a", "#8f9a3c"), "height": (0.1, 0.75)},
    "plum": {"cell": "fruit-round", "card": 0.2, "share": 0.22, "colours": ("#3a1c3a", "#4b2349", "#5a2c50"), "height": (0.1, 0.8)},
}
FRUIT_SEED = 31  # the fruit's stream, an offset from the individual's seed
T = {}  # greyhaven_trees.py's live namespace
ORIGINAL = {}


# ---------------------------------------------------------------- the orchard's atlas: blades, twigs and fruit

def mtree_blade(mt, kind, seed, samples=128):
    """greyhaven_trees.py's ``mtree_blade`` for a species' own blade: MTree's Birch preset with ``BLADES[kind]`` over it."""
    shape = mt.LeafShapeGenerator()
    profile = mt.get_leaf_preset("Birch")
    for key in ("a", "b", "m", "n1", "n2", "n3", "aspect_ratio", "margin_type", "tooth_count", "tooth_depth", "tooth_sharpness"):
        setattr(shape, key, getattr(profile, key))
    blade = BLADES[kind]
    for key in ("aspect_ratio", "b", "n2", "n3", "tooth_count", "tooth_depth"):
        setattr(shape, key, blade[key])
    shape.margin_type = getattr(mt.MarginType, blade["margin"])
    shape.seed = seed
    shape.contour_resolution = 64
    shape.enable_venation = False
    mesh = shape.generate()
    x, y, _ = numpy.asarray(mesh.get_vertices()).reshape(-1, 3).T
    faces = numpy.asarray(mesh.get_polygons()).reshape(-1, 4)
    a, b = faces.ravel(), numpy.roll(faces, 1, axis=1).ravel()
    t = (y.max() - y) / numpy.ptp(y)
    rows = (numpy.arange(samples)[:, None] + .5) / samples
    cross = (t[a] > rows) != (t[b] > rows)
    hit = x[a] + (x[b] - x[a]) * (rows - t[a]) / numpy.where(cross, t[b] - t[a], 1)
    margin = numpy.stack([numpy.where(cross, hit, numpy.inf).min(1), numpy.where(cross, hit, -numpy.inf).max(1)], axis=1)
    if not numpy.isfinite(margin).all() or numpy.ptp(margin) <= 0:
        raise ValueError(f"MTree {kind} blade has no continuous silhouette")
    return (margin - margin.mean(axis=1, keepdims=True)) / (margin[:, 1] - margin[:, 0]).max()


def leaf_cells():
    return [name for name in LEAF_CELLS if not name.startswith("fruit-")]


def mtree_blades(mt):
    return {name: mtree_blade(mt, name.rsplit("-", 1)[0], 5690 + LEAF_CELLS.index(name)) for name in leaf_cells()}


def mtree_atlas(blades, *, reference_kind=None):
    """greyhaven_trees.py's ``mtree_atlas`` over the orchard's leaf cells (the fruit cells paint themselves)."""
    size = T["LEAF_ATLAS"][0] // 4 - 2 * T["LEAF_GUTTER"]
    for name in leaf_cells():
        index = LEAF_CELLS.index(name)
        kind = name.rsplit("-", 1)[0]
        if reference_kind and kind != reference_kind:
            continue
        T["CELL_PAINT"][name] = T["paint_twig"](kind, size, random.Random(5690 + index), random.Random(5790 + index), blades[name],
                                                spray=reference_kind is None)


def paint_fruit(name, n):
    """A cluster of two to four fruit in an ``n`` px cell, as greyscale ``tone``, ``alpha`` and tangent-space normals:
    each fruit a shaded body (round, or a pear tapering to its stalk) with a highlight, hanging from a short dark stalk
    from the top of the cell; plums and apples share the round cell (the card's size makes them small or large)."""
    rng = random.Random(9100 + LEAF_CELLS.index(name))
    y, x = numpy.mgrid[0:n, 0:n].astype(numpy.float32) / n  # rows run up the cell (v)
    tone = numpy.zeros((n, n), dtype=numpy.float32)
    alpha = numpy.zeros((n, n), dtype=numpy.float32)
    normal = numpy.zeros((n, n, 3), dtype=numpy.float32)
    normal[..., 2] = 1.0
    light = numpy.array((-0.45, 0.55, 0.7))
    light /= numpy.linalg.norm(light)
    pear = name == "fruit-pear"
    count = 3
    placed = []
    for k in range(count):
        for _attempt in range(40):
            r = rng.uniform(0.15, 0.19) if not pear else rng.uniform(0.13, 0.16)
            cx = rng.uniform(0.2 + r * 0.6, 0.8 - r * 0.6)
            cy = rng.uniform(0.22 + r, 0.62)
            if all(math.hypot(cx - px, cy - py) > (r + pr) * 0.82 for px, py, pr in placed):
                break
        placed.append((cx, cy, r))
    # Draw back to front: the lowest fruit last, over the others.
    for cx, cy, r in sorted(placed, key=lambda f: -f[1]):
        dy = (y - cy) / r
        if pear:
            # Wide at the base, narrowing to the neck towards the stalk.
            width = numpy.where(dy < 0, 1.0, numpy.clip(1.0 - 0.45 * dy, 0.4, 1.0))
            dy = numpy.where(dy < 0, dy, dy / 1.55)
        else:
            width = 1.0
            dy = dy * 1.06
        dx = (x - cx) / (r * width)
        d2 = dx * dx + dy * dy
        inside = d2 < 1.0
        nz = numpy.sqrt(numpy.clip(1.0 - d2, 0, 1))
        n_world = numpy.stack([dx, dy, nz], -1)
        lambert = numpy.clip(n_world @ light, 0, 1)
        spec = numpy.clip(n_world @ ((light + numpy.array((0, 0, 1))) / numpy.linalg.norm(light + numpy.array((0, 0, 1)))), 0, 1) ** 28
        shade = 0.45 + 0.55 * lambert + 0.25 * spec
        # A dimple where the stalk enters (apple), a dark eye at the base.
        stalk_at = cy + r * (0.95 if not pear else 1.5)
        dimple = numpy.exp(-(((x - cx) / (0.18 * r)) ** 2 + ((y - (cy + r * (0.82 if not pear else 1.4))) / (0.1 * r)) ** 2))
        shade = shade * (1 - 0.35 * dimple)
        tone = numpy.where(inside, shade, tone)
        normal = numpy.where(inside[..., None], n_world, normal)
        alpha = numpy.where(inside, 1.0, alpha)
        # The stalk: a short dark stroke up from the fruit to the cell's top half.
        top = min(stalk_at + 0.12, 0.98)
        stalk = (numpy.abs(x - (cx + (y - stalk_at) * 0.25)) < 0.012) & (y > stalk_at - 0.02) & (y < top)
        tone = numpy.where(stalk & ~inside, 0.25, tone)
        alpha = numpy.where(stalk & ~inside, 1.0, alpha)
    # A faint halo keeps a cluster whole in the far mips, as greyhaven_trees.py's twigs do.
    halo = T["box_blur"](alpha, max(1, n // 48))
    alpha = numpy.where((alpha == 0) & (halo > 0.12), 0.16, alpha)
    norm = numpy.linalg.norm(normal, axis=-1, keepdims=True)
    return tone, alpha, normal / numpy.maximum(norm, 1e-6)


def cell_paint(name):
    if name.startswith("fruit-") and name not in T["CELL_PAINT"]:
        T["CELL_PAINT"][name] = paint_fruit(name, T["LEAF_ATLAS"][0] // 4 - 2 * T["LEAF_GUTTER"])
    return ORIGINAL["cell_paint"](name)


# ---------------------------------------------------------------- fruit cards

def add_fruit(spec, tree, cards, light, rng):
    """Fruit cards on the outside of the crown (``FRUIT``): beside seeded leaf cards whose light is in the brighter
    half, between ``height`` of the crown's height, each hung just outside its host on the crown's normal, upright,
    facing out, its colour a seeded mix of the species' colours times its host's light."""
    fruit = FRUIT.get(spec["grow"]["leaf"])
    if not fruit or not cards:
        return
    envelope = tree["envelope"]
    centres = [sum(card["corners"], Vector()) / len(card["corners"]) for card in cards]
    zs = [c.z for c in centres]
    low, high = min(zs), max(zs)
    exposures = [T["exposure"](seen) for seen in light]
    median = sorted(exposures)[len(exposures) // 2]
    candidates = [i for i, c in enumerate(centres)
                  if exposures[i] >= median and fruit["height"][0] <= (c.z - low) / max(high - low, 1e-6) <= fruit["height"][1]]
    count = min(len(candidates), max(4, int(len(cards) * fruit["share"])))
    chosen = rng.sample(candidates, count)
    lin = [Vector(T["lin"](c)) for c in fruit["colours"]]
    gutter = T["LEAF_GUTTER"] / (T["LEAF_ATLAS"][0] // 4)
    square = ((gutter, gutter), (1 - gutter, gutter), (1 - gutter, 1 - gutter), (gutter, 1 - gutter))
    for index in chosen:
        host, centre = cards[index], centres[index]
        out = envelope.normal(centre)
        out.z *= 0.3
        out = out.normalized() if out.length > 1e-4 else Vector((1, 0, 0))
        size = fruit["card"] * rng.uniform(0.85, 1.15)
        up = Vector((rng.uniform(-0.12, 0.12), rng.uniform(-0.12, 0.12), 1.0)).normalized()
        side = up.cross(out)
        side = side.normalized() if side.length > 1e-4 else Vector((1, 0, 0))
        base = centre + out * rng.uniform(0.04, 0.1) - up * size * 0.55
        corners = [base + side * (u - 0.5) * size + up * v * size for u, v in square]
        a, b = rng.sample(range(len(lin)), 2)
        colour = lin[a].lerp(lin[b], rng.uniform(0, 1))
        seen = light[index]
        value = 0.55 + 0.55 * T["exposure"](seen)
        cards.append({"corners": corners, "uvs": [T["cell_uv"](fruit["cell"], u, v) for u, v in square],
                      "normals": [out.copy() for _ in corners], "colours": [tuple(colour * value) for _ in corners],
                      "frame": (base - side * 0.5 * size, side * size, up * size),
                      "node": host["node"], "cluster": host["cluster"], "cell": fruit["cell"], "fruit": True})
        light.append(list(seen))


def crown_colours(spec, tree, cards, light, rng):
    ORIGINAL["crown_colours"](spec, tree, cards, light, rng)
    add_fruit(spec, tree, cards, light, random.Random(spec["seed"] + FRUIT_SEED))


def use_trees(trees):
    """Give greyhaven_trees.py's live namespace the orchard's cells, twigs, blades and fruit."""
    T.clear()
    T.update({"namespace": trees})
    for name in ("cell_paint", "crown_colours"):
        ORIGINAL[name] = trees[name]
    trees["LEAF_CELLS"] = LEAF_CELLS
    trees["TWIGS"].update(TWIGS)
    trees["mtree_blades"] = mtree_blades
    trees["mtree_atlas"] = mtree_atlas
    trees["cell_paint"] = cell_paint
    trees["crown_colours"] = crown_colours
    trees["CELL_PAINT"].clear()
    T.update(trees)


# ---------------------------------------------------------------- the run

def validate(p, inputs):
    if type(p) is not dict or p.get("schemaVersion") != 1 or set(p) - {"individual"} != {"schemaVersion", "piece", "level", "triangleBudget"}:
        raise ValueError("village orchard arguments are schemaVersion 1, piece, level, triangleBudget and optionally individual")
    if type(p["level"]) is not int or p["level"] not in (0, 1, 2):
        raise ValueError("village orchard: level is 0, 1 or 2")
    if type(p.get("individual", 1)) is not int or p.get("individual", 1) < 1:
        raise ValueError("village orchard: individual is 1 or more")
    if type(p["triangleBudget"]) is not int or p["triangleBudget"] < 1:
        raise ValueError("village orchard: triangleBudget is a positive integer")
    if set(inputs) != INPUTS:
        raise ValueError(f"village orchard takes exactly the declared inputs {', '.join(sorted(INPUTS))}")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    trees = inputs.load_source("trees")
    use_trees(trees)
    piece = arguments["piece"]
    species = trees["read_piece"](inputs["species"], FAMILY, MANIFEST_VERSION, ("grown",), piece)
    if species["params"].get("grow.leaf") not in KINDS:
        raise ValueError(f"village orchard: {piece}'s leaf is {species['params'].get('grow.leaf')!r}, not one of {', '.join(KINDS)}")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    individual = arguments.get("individual", 1)
    spec, variation, seed_step = trees["tree_spec"](species)
    spec["triangleBudget"] = arguments["triangleBudget"]
    spec = trees["individual_spec"](spec, individual, variation, seed_step)
    objects, observations = trees["build"](piece, spec, arguments["level"], bpy.context.scene.collection, inputs, individual)
    observations["recipe"] = RECIPE
    observations["fruit"] = {"kind": spec["grow"]["leaf"], "cell": FRUIT[spec["grow"]["leaf"]]["cell"]}
    result = objects[0]
    if len(objects) > 1:
        bpy.ops.object.select_all(action="DESELECT")
        for obj in objects:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = result
        with bpy.context.temp_override(active_object=result, selected_editable_objects=objects):
            bpy.ops.object.join()
    result.name = piece
    for slot in result.material_slots:
        material = slot.material
        if material is None:
            continue
        if material.name.startswith("Greyhaven_Trees_Bark"):
            material.name = BARK_MATERIAL
        elif material.name.startswith("Greyhaven_Trees_Leaves"):
            material.name = LEAF_MATERIAL
        for node in material.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image is not None:
                node.image.name = node.image.name.replace("greyhaven-trees", "village-garden")
    colours = result.data.color_attributes
    colours.active_color = colours["Col"]
    colours.render_color_index = colours.active_color_index
    observations["triangles"] = trees["triangles"](result)
    trees["triangulate"](result)
    bpy.ops.object.select_all(action="DESELECT")
    result.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=True, export_vertex_color="ACTIVE",
        export_all_vertex_colors=False, export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False, export_attributes=True)
    trees["pack_wind"](output_path)
    trees["repair_tangents"](output_path)
    return observations
