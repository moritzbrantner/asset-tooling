"""Looks: how a garment's cloth is dyed, trimmed and cut, painted once on its sewing pattern and worn by every body.

A look names a fabric, a ``ground`` colour and any of ``stripes``, ``checks``, ``diamonds``, ``dip`` (a second dye up from the hem) and
a ``trim`` along its edges. ``cut`` takes cloth away, in metres on the pattern, without another mesh:

- ``sleeve``: how far down from the armhole's seam the sleeve ends; 0 is sleeveless.
- ``hem``: how far the skirt is shortened, ``dags`` its edge cut into points or scallops, ``slit`` open at the front.
- ``neck``: how much lower the neckline sits, ``vee`` drawn to a point at the front.

The texture's alpha is the distance to the nearest edge, not a mask: half cover at the edge, rising over ``SLOPE`` inside. A game's
alpha test at 0.5 then draws a clean edge from a small, softly compressed texture, and a trim runs along whatever edge is left.
Colours are linear RGB. The weave runs with the panels' grain and is the resident recipe's.
"""
import numpy as np

import garment_patterns as gp

SLOPE = .03   # metres over which the alpha rises from the edge to full
WHOLE = 9.0


def encode(linear):
    linear = np.clip(linear, 0, 1)
    return np.where(linear <= .0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - .055)


def band(x, width, soft=.0008):
    """1 where ``x`` is within ``width``, with a thread's softness at the edge."""
    return np.clip((width - x) / soft + .5, 0, 1)[..., None]


def left(field, kind, cut):
    """What a cut leaves: every texel's distance inside the nearest edge, below 0 where cloth is taken away."""
    x, front = field["x"], field["front"]
    neck = field["neck"] - cut.get("neck", 0) * (field["neck"] < WHOLE) if kind == "top" else np.full(x.shape, WHOLE)
    if kind == "top" and "vee" in cut:
        # The point sits on the front's middle line and rises to the shoulders.
        deep = cut["vee"] - np.abs(field["across"]) * cut["vee"] / .085
        neck = np.where(front > .5, np.minimum(neck, (field["neck"] - deep) * .7), neck)
    edge = neck
    if kind == "top":
        sleeve = field["cuff"] if "sleeve" not in cut else cut["sleeve"] - field["shoulder"]
        edge = np.minimum(edge, sleeve)
    else:
        hem = field["hem"] - cut.get("hem", 0)
        if "dags" in cut:
            d = cut["dags"]
            t = np.abs((field["x"] / d["every"]) % 1 - .5) * 2
            hem = hem - d["deep"] * (t if d.get("shape") == "points" else 1 - np.sqrt(np.clip(1 - t * t, 0, 1)))
        edge = np.minimum(edge, hem)
        if "slit" in cut:
            s = cut["slit"]
            gap = np.abs(field["across"]) - s["wide"] / 2 * np.clip((s["high"] - field["hem"]) / s["high"], 0, 1)
            edge = np.where(field["hem"] < s["high"], np.minimum(edge, gap), edge)
    return edge


def paint(piece, pattern, kind, look, rig, painters, size=1024):
    """The look's RGBA on ``piece``, the pattern's garment on its reference body."""
    metres = pattern["size"]
    loops = piece.data.loops
    uv = np.array([d.uv[:] for d in piece.data.uv_layers[0].data])
    at = np.array([l.vertex_index for l in loops])
    points = np.array([v.co[:] for v in piece.data.vertices])[at]
    names = ("neck", "hem", "cuff", "shoulder")
    known = gp.fields(piece, kind, rig)
    middle = points[:, 1].mean() if kind == "skirt" else rig.data.bones["upperarm_l"].head_local.y
    columns = [uv * metres, *(known[n][at][:, None] for n in names), points[:, :1], (points[:, 1:2] < middle).astype(float)]
    raw, mask = gp.raster(piece, np.concatenate(columns, 1), size)
    raw = gp.spread(raw, mask, 6)
    field = dict(zip(("x", "y", *names, "across", "front"), np.moveaxis(raw, -1, 0)))
    if kind == "skirt":
        field["across"] = np.where(field["front"] > .5, field["across"], WHOLE)
    x, y = field["x"], field["y"]
    edge = left(field, kind, look.get("cut", {}))
    painter, surface = {"wool": ("cloth_tile", "wool"), "linen": ("cloth_tile", "linen")}[look["fabric"]]
    tile, _ = painters[painter](np.random.RandomState(1), surface)[:2]
    tone = (tile / tile.mean(axis=(0, 1), keepdims=True)).mean(-1)
    n = tone.shape[0]
    weave = tone[(y / .12 * n).astype(int) % n, (x / .12 * n).astype(int) % n][..., None]
    colour = np.ones((size, size, 3)) * np.array(look["ground"])

    def lay(over, mix):
        nonlocal colour
        colour = colour * (1 - mix) + np.array(over) * mix

    def lines(t, every, width):
        return band(np.abs((t + every / 2) % every - every / 2), width / 2)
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
    alpha = np.clip(.5 + edge / (2 * SLOPE), 0, 1) if look.get("cut") else np.ones_like(edge)
    if look.get("cut"):
        # Only what a cut takes away ends in the texture; the mesh's own edges end by themselves.
        whole = left(field, kind, {})
        alpha = np.where(edge >= whole - 1e-6, 1, alpha)
    out = np.concatenate([encode(colour * weave), alpha[..., None]], -1)
    return gp.spread(out, mask)
