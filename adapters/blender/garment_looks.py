"""Looks: how a garment's cloth is dyed, trimmed and cut, painted once on its sewing pattern and worn by every body.

A look names a ``fabric``, a ``ground`` colour and any of

- ``halves`` (the wearer's left side in a second colour), ``sleeves`` (a second colour), ``stripes``, ``checks``, ``diamonds``,
  ``dip`` (a second dye up from the hem), ``patches`` sewn on knees and elbows, and a ``trim`` along its edges, with a
  ``stitch``ed border;
- ``cut``, which takes cloth away, in metres on the pattern, without another mesh: ``sleeve`` is how far down from the
  armhole's seam the sleeve ends (0 is sleeveless); ``hem`` how far the skirt is shortened, ``dags`` its edge cut into
  points or scallops, ``slit`` open at the front; ``neck`` how much lower the neckline sits, ``vee`` drawn to a point at the
  front; ``leg`` how far trousers are shortened;
- ``top`` or ``skirt``: anything of the above that differs on that piece.

The texture's alpha is the distance to the nearest edge, not a mask: half cover at the edge, rising over ``SLOPE`` inside. A game's
alpha test at 0.5 then draws a clean edge from a small, softly compressed texture, and a trim runs along whatever edge is left.
Colours are linear RGB. The weave runs with the panels' grain and is the resident recipe's.
"""
import numpy as np

import garment_patterns as gp

SIZE = 1024
SLOPE = .03   # metres over which the alpha rises from the edge to full
WHOLE = 9.0


def shows(look):
    """What of the body or the layer below a look's cuts lay bare: ``arms``, ``chest``, ``legs``."""
    cut = look.get("cut", {})
    bare = {"arms": "sleeve" in cut, "chest": "vee" in cut or cut.get("neck", 0) > .03, "legs": bool({"hem", "dags", "slit", "leg"} & set(cut))}
    return [region for region, open_ in bare.items() if open_]


def encode(linear):
    linear = np.clip(linear, 0, 1)
    return np.where(linear <= .0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - .055)


def band(x, width, soft=.0008):
    """1 where ``x`` is within ``width``, with a thread's softness at the edge."""
    return np.clip((width - x) / soft + .5, 0, 1)[..., None]


def left(field, kind, cut):
    """What a cut leaves: every texel's distance inside the nearest edge, below 0 where cloth is taken away."""
    if kind == "trousers":
        return field["cuff"] - cut.get("leg", 0)
    if kind == "top":
        neck = field["neck"] - cut.get("neck", 0)
        if "vee" in cut:
            # The point sits on the front's middle line and rises to the shoulders.
            deep = cut["vee"] - np.abs(field["across"]) * cut["vee"] / .085
            neck = np.where(field["front"] > .5, np.minimum(neck, (field["neck"] - deep) * .7), neck)
        return np.minimum(neck, field["cuff"] if "sleeve" not in cut else cut["sleeve"] - field["shoulder"])
    edge = field["hem"] - cut.get("hem", 0)
    if "dags" in cut:
        d = cut["dags"]
        t = np.abs((field["x"] / d["every"]) % 1 - .5) * 2
        edge = edge - d["deep"] * (t if d["shape"] == "points" else 1 - np.sqrt(np.clip(1 - t * t, 0, 1)))
    if "slit" in cut:
        s = cut["slit"]
        across = np.where(field["front"] > .5, np.abs(field["across"]), WHOLE)
        gap = across - s["wide"] / 2 * np.clip((s["high"] - field["hem"]) / s["high"], 0, 1)
        edge = np.where(field["hem"] < s["high"], np.minimum(edge, gap), edge)
    return edge


def chart(piece, pattern, kind, rig, size=SIZE):
    """What every texel of a pattern is: its place on the cloth in metres and its distance to each edge, read once from
    ``piece``, the garment on its reference body."""
    metres = float(pattern["size"])
    uv = np.array([d.uv[:] for d in piece.data.uv_layers[0].data])
    at = np.array([l.vertex_index for l in piece.data.loops])
    points = np.array([v.co[:] for v in piece.data.vertices])[at]
    names = ("neck", "hem", "cuff", "shoulder")
    known = gp.fields(piece, kind, rig)
    middle = rig.data.bones["upperarm_l"].head_local.y if kind == "top" else points[:, 1].mean()
    columns = [uv * metres, *(known[n][at][:, None] for n in names), points[:, :1], (points[:, 1:2] < middle).astype(float)]
    raw, mask = gp.raster(piece, np.concatenate(columns, 1), size)
    raw = gp.spread(raw, mask, 6)
    field = dict(zip(("x", "y", *names, "across", "front"), np.moveaxis(raw, -1, 0)))
    if kind == "trousers":  # Roomy legs overlap in the middle: a leg is known by its panel.
        u0, v0, u1, v1 = pattern["boxes"][0] * size
        columns, rows = np.meshgrid(np.arange(size), np.arange(size))
        field["across"] = np.where((columns > u0 - 6) & (columns < u1 + 6) & (rows > v0 - 6) & (rows < v1 + 6), 1.0, -1.0)
    spots = {}
    for joint, bone, away in (("knee", "calf", -.12), ("elbow", "lowerarm", .12)):  # The front of a knee, the back of an elbow.
        for side in "lr":
            at_joint = np.array(rig.data.bones[f"{bone}_{side}"].head_local) + np.array((0, away, 0))
            spots[f"{joint}_{side}"] = uv[np.linalg.norm(points - at_joint, axis=1).argmin()] * metres
    return {**field, "mask": mask, "kind": kind, "spots": spots}


def weave_of(fabric, painters, known={}):
    if fabric not in known:
        tile = painters["cloth_tile"](np.random.RandomState(1), fabric)[0]
        known[fabric] = (tile / tile.mean(axis=(0, 1), keepdims=True)).mean(-1)
    return known[fabric]


def paint(field, look, painters):
    """The look's RGBA on a pattern's ``chart``."""
    kind = field["kind"]
    look = {**look, **look.get(kind, {})}
    x, y = field["x"], field["y"]
    cut = look.get("cut", {})
    edge = left(field, kind, cut)
    tone = weave_of(look["fabric"], painters)
    n = tone.shape[0]
    weave = tone[(y / .12 * n).astype(int) % n, (x / .12 * n).astype(int) % n][..., None]
    colour = np.ones((*x.shape, 3)) * np.array(look["ground"])

    def lay(over, mix):
        nonlocal colour
        colour = colour * (1 - mix) + np.array(over) * mix

    def lines(t, every, width):
        return band(np.abs((t + every / 2) % every - every / 2), width / 2)
    if "halves" in look:
        lay(look["halves"], band(-field["across"], 0))
    if "sleeves" in look and kind == "top":
        lay(look["sleeves"], band(-field["shoulder"], 0))
    if "stripes" in look:
        s = look["stripes"]
        lay(s["colour"], lines(y if s.get("along") == "round" else x, s["every"], s["width"]))
    if "checks" in look:
        c = look["checks"]
        for t in (x, y):
            lay(c["colour"], .5 * lines(t, c["every"], c["width"]))
            lay(c["line"], .8 * band(np.abs(t % c["every"] - c["every"] / 2), .0022))
    if "diamonds" in look:
        d = look["diamonds"]
        a, b = (x / d["every"]) % 1 - .5, (y / d["every"] / 1.5) % 1 - .5
        lay(d["colour"], band(np.abs(a) + np.abs(b), d["size"] / 2, .02))
    if "dip" in look and kind == "skirt":
        d = look["dip"]
        lay(d["colour"], np.clip((d["high"] - field["hem"]) / (d["high"] * .55), 0, 1)[..., None])
    if "patches" in look:
        p = look["patches"]
        for i, place in enumerate(p["on"]):
            centre = field["spots"][place]
            turn = .14 if i % 2 else -.1
            a = (x - centre[0]) * np.cos(turn) + (y - centre[1]) * np.sin(turn)
            b = (y - centre[1]) * np.cos(turn) - (x - centre[0]) * np.sin(turn)
            inside = p["size"] / 2 - np.maximum(np.abs(a), np.abs(b) / 1.15)
            lay(p["colour"], band(-inside, 0))
            dashes = ((a + b) % .012 < .007)[..., None]
            lay(p["stitch"], band(np.abs(inside - .006), .0012) * dashes)
    if "trim" in look:
        t = look["trim"]
        lay(t["colour"], band(edge, t["width"]))
        if "stitch" in t:  # A row of diamonds between two cords, as a tablet-woven band has.
            along = x + y if kind == "top" else x
            half = t["width"] / 2
            diamond = np.abs(edge - half) + np.abs(along % (t["width"] * .9) - t["width"] * .45) * .8
            lay(t["stitch"], band(np.abs(diamond - half * .42), .0016))
            for share in (.12, .88):
                lay(t["stitch"], band(np.abs(edge - t["width"] * share), .0014))
    alpha = np.ones_like(edge)
    if cut:
        # Only what a cut takes away ends in the texture; the mesh's own edges end by themselves.
        alpha = np.where(edge >= left(field, kind, {}) - 1e-6, 1, np.clip(.5 + edge / (2 * SLOPE), 0, 1))
    out = np.concatenate([encode(colour * weave), alpha[..., None]], -1)
    return gp.spread(out, field["mask"])


def material(name, picture, folds=None, roughness=.92):
    """A garment's material: the look's ``picture``, darkened by the mesh's ``shade`` between folds, and its body's ``folds``."""
    import bpy
    made = bpy.data.materials.new(name)
    tree = made.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Roughness"].default_value = roughness
    colour = tree.nodes.new("ShaderNodeTexImage")
    colour.image = picture
    shade = tree.nodes.new("ShaderNodeVertexColor")
    shade.layer_name = "shade"
    both = tree.nodes.new("ShaderNodeMix")
    both.data_type, both.blend_type = "RGBA", "MULTIPLY"
    both.inputs[0].default_value = 1
    tree.links.new(colour.outputs["Color"], both.inputs[6])
    tree.links.new(shade.outputs["Color"], both.inputs[7])
    tree.links.new(both.outputs[2], shader.inputs["Base Color"])
    pixels = np.empty(len(picture.pixels), np.float32)
    picture.pixels.foreach_get(pixels)
    if pixels[3::4].min() < .5:
        test = tree.nodes.new("ShaderNodeMath")
        test.operation = "GREATER_THAN"
        test.inputs[1].default_value = .5
        tree.links.new(colour.outputs["Alpha"], test.inputs[0])
        tree.links.new(test.outputs[0], shader.inputs["Alpha"])
    if folds:
        normal = tree.nodes.new("ShaderNodeTexImage")
        normal.image = folds
        bump = tree.nodes.new("ShaderNodeNormalMap")
        tree.links.new(normal.outputs["Color"], bump.inputs["Color"])
        tree.links.new(bump.outputs["Normal"], shader.inputs["Normal"])
    return made
