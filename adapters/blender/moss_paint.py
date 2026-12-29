"""Moss painted over coloured wood or stone in a texture cell: ``greyhaven_old_growth.py``'s declared input ``paint``.

The moss is the CC0 Poly Haven ``mossy_rock`` scan graded as ``moss.py`` grades it, laid where a cover field is positive
with a ragged, wandering edge that feathers into speckles, so it matches the ``moss`` kit. The first Greyhaven deadwood
painted its logs with it; since #1495 that kit bakes its moss from a sculpt. Callers pass the modules of
``greyhaven_trees.py`` (``trees``: tileable noise) and ``moss.py`` (``moss``) and a seeded ``numpy.random.RandomState``.
"""
import numpy

SCAN_TILE = 0.59  # metres per repeat of the moss scan (moss.py)


def to_linear(c):
    return numpy.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    c = numpy.clip(c, 0, 1)
    return numpy.where(c <= 0.0031308, c * 12.92, 1.055 * numpy.maximum(c, 1e-6) ** (1 / 2.4) - 0.055)


def smooth(lo, hi, x):
    t = numpy.clip((x - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def seamless(a):
    """Make a 2D (or 2D x channels) array tile by cross-fading it with its half-shifted copy."""
    h, w = a.shape[:2]
    wy = 1 - numpy.abs(numpy.arange(h) / h * 2 - 1)
    wx = 1 - numpy.abs(numpy.arange(w) / w * 2 - 1)
    weight = numpy.minimum(wy[:, None], wx[None, :])
    weight = smooth(0.0, 0.5, weight)
    if a.ndim == 3:
        weight = weight[:, :, None]
    shifted = numpy.roll(numpy.roll(a, h // 2, 0), w // 2, 1)
    return a * weight + shifted * (1 - weight)


def tiled(texture, n, repeats_x, repeats_y, offset=(0.0, 0.0)):
    """Sample a tileable texture into an ``n`` x ``n`` cell, ``repeats`` whole times across each axis (nearest)."""
    side_y, side_x = texture.shape[:2]
    ys = ((numpy.arange(n) + 0.5) / n * repeats_y + offset[1]) * side_y
    xs = ((numpy.arange(n) + 0.5) / n * repeats_x + offset[0]) * side_x
    return texture[(ys.astype(int) % side_y)[:, None], (xs.astype(int) % side_x)[None, :]]


def moss_scan(moss, path):
    """The moss scan, graded as moss.py grades it and made tileable: linear RGB, mean 1 relative to the palette."""
    small, mean = moss["scan"](path)
    target = moss["palette_linear"]()
    weights = numpy.array([0.2126, 0.7152, 0.0722])
    rgb = small * (target / mean)
    floor = float(target @ weights) * moss["CRACK_FLOOR"]
    rgb = rgb * numpy.maximum(1.0, floor / numpy.maximum(rgb @ weights, 1e-5))[..., None]
    return seamless(rgb)


def grey_linear(grey):
    """A greyscale bark cell (stored as sRGB values, as greyhaven-trees stores it) in linear light."""
    return to_linear(numpy.clip(grey, 0, 1))[:, :, None]


def moss_colour(moss, scan, n, metres, depth, offset):
    """Moss texels for a cell spanning ``metres``: the scan with hollow-to-crown shading by ``depth`` (0 edge, 1 deep)."""
    repeats = max(1, round(metres / SCAN_TILE))
    texel = tiled(scan, n, repeats, repeats, offset)
    hollow, crown = numpy.array(moss["HOLLOW"]), numpy.array(moss["CROWN"])
    return texel * (hollow + (crown - hollow) * depth[..., None])


def moss_cover(trees, n, rng, base, wander, ragged):
    """Positive where moss grows: ``base`` (an n x n field, positive inside) plus a wandering edge and ragged fringe."""
    broad = trees["periodic_noise"](n, (110, 110), rng) - 0.5
    mid = trees["periodic_noise"](n, (26, 26), rng) - 0.5
    fine = trees["periodic_noise"](n, (6, 6), rng) - 0.5
    return base + wander * 2 * broad + ragged * 2 * mid + 0.04 * 2 * fine


def mossed(trees, moss, scan, wood, cover, n, metres, offset, rng):
    """Lay moss over ``wood`` (linear RGB) where ``cover`` is positive, feathered into speckles at its edge."""
    speckle = trees["periodic_noise"](n, (2.5, 2.5), rng)
    rim = smooth(0.0, 0.07, cover)
    solid = rim * 2.4 > speckle + 0.05
    depth = smooth(0.0, 0.2, cover)
    green = moss_colour(moss, scan, n, metres, depth, offset)
    # Wood just outside the moss is a little darker and greener, where it stays damp.
    damp = smooth(-0.08, 0.0, cover)[..., None]
    wood = wood * (1 - 0.25 * damp) + damp * 0.06 * green
    return numpy.where(solid[..., None], green, wood)
