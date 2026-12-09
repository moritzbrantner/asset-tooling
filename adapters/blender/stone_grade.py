"""Greyhaven's stone grade (#1000): one grade for every stone albedo, so the rock and ruin kits read as one stone family.

The art direction (mmorpg ``docs/ART_DIRECTION.md``) wants stone "warm grey in sun and cool grey in shade, never
saturated", with no coloured speckle at play distance. The style conformance check (docs/style-conformance.md) reads
that as OKLCh chroma at most 0.035 on stone. ``STONE_GRADE`` does it in OKLab, on linear RGB:

- **Lightness is untouched**, so the value structure (joints, cavities, strata, streaks) and the large shapes stay.
- **Colour speckle softens:** a texture's a/b (its colour, not its lightness) is box-blurred over ``speckle`` of its
  edge first, wrapping, since the textures tile.
- **Colour pulls to the stone tint:** a/b keeps ``keep`` of itself and moves the rest towards ``tint``, the guide's
  warm-stone hue (85°) at a low chroma. A moss patch still leans olive, a sandy stone still leans warm.
- **Chroma has a soft ceiling:** ``chroma * tanh(C / chroma)`` keeps every texel below the check's limit.

Multipliers (vertex colours, tint textures over an already graded texture) take the same grade without the tint, so
the tint is not applied twice, and under half the ceiling (``multiplierChroma``), so their product with a graded
texture stays under the limit too. A multiplier keeps values above 1.

Plain numpy (float32, so a 4096 px atlas stays well under a gigabyte); the Blender helpers import ``bpy`` when called.
Recipes load the module as a declared input (``inputs.load_source``). No randomness.
"""
import numpy as np

STONE_GRADE = {"tint": {"chroma": 0.012, "hue": 85.0}, "keep": 0.35, "chroma": 0.03, "multiplierChroma": 0.015, "speckle": 1 / 128}

_M1 = np.array([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566],
                [0.0883024619, 0.2817188376, 0.6299787005]], dtype=np.float32)
_M2 = np.array([[0.2104542553, 0.7936177850, -0.0040720468], [1.9779984951, -2.4285922050, 0.4505937099],
                [0.0259040371, 0.7827717662, -0.8086757660]], dtype=np.float32)
_M1_INV, _M2_INV = np.linalg.inv(_M1).astype(np.float32), np.linalg.inv(_M2).astype(np.float32)


def to_oklab(rgb):
    return np.cbrt(np.clip(np.asarray(rgb, dtype=np.float32), 0.0, None) @ _M1.T) @ _M2.T


def from_oklab(lab):
    return ((np.asarray(lab, dtype=np.float32) @ _M2_INV.T) ** 3) @ _M1_INV.T


def _tint_ab():
    t = STONE_GRADE["tint"]
    h = np.radians(t["hue"])
    return np.array([t["chroma"] * np.cos(h), t["chroma"] * np.sin(h)], dtype=np.float32)


def _grade_lab(lab, multiplier):
    keep, ceiling = STONE_GRADE["keep"], STONE_GRADE["multiplierChroma" if multiplier else "chroma"]
    ab = lab[..., 1:] * keep + (0.0 if multiplier else (1 - keep) * _tint_ab())
    c = np.linalg.norm(ab, axis=-1, keepdims=True)
    ab *= np.where(c > 1e-9, ceiling * np.tanh(c / ceiling) / np.maximum(c, 1e-9), 1.0)
    lab[..., 1:] = ab
    return lab


def _finish(rgb, multiplier):
    return np.clip(rgb, 0.0, None if multiplier else 1.0).astype(np.float32)


def grade_linear(rgb, multiplier=False):
    """Linear RGB (..., 3) graded; ``multiplier`` grades a tint factor (no stone tint, half the ceiling, may exceed 1)."""
    return _finish(from_oklab(_grade_lab(to_oklab(rgb), multiplier)), multiplier)


def _box(a, radius, axis):
    """A wrapping box blur of ``2 * radius + 1`` texels along ``axis`` (prefix sums, so the cost is flat in radius)."""
    n = a.shape[axis]
    pad = np.concatenate([np.take(a, range(n - radius - 1, n), axis), a, np.take(a, range(radius), axis)], axis)
    s = np.cumsum(pad, axis=axis, dtype=np.float64)
    hi, lo = np.take(s, range(2 * radius + 1, n + 2 * radius + 1), axis), np.take(s, range(0, n), axis)
    return ((hi - lo) / (2 * radius + 1)).astype(np.float32)


def grade_image(rgb, multiplier=False):
    """A texture's linear RGB (rows, cols, 3) graded: colour speckle softened, then the grade of ``grade_linear``."""
    lab = to_oklab(rgb)
    radius = max(1, int(round(max(lab.shape[:2]) * STONE_GRADE["speckle"])))
    for axis in (0, 1):
        lab[..., 1:] = _box(lab[..., 1:], radius, axis)
    return _finish(from_oklab(_grade_lab(lab, multiplier)), multiplier)


def srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float32)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)


def linear_to_srgb(c):
    c = np.clip(np.asarray(c, dtype=np.float32), 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055).astype(np.float32)


def grade_srgb(colour, multiplier=False):
    """One sRGB colour (0..1 triple) graded, as an sRGB triple (for plain material colours)."""
    return tuple(round(float(v), 4) for v in linear_to_srgb(grade_linear(srgb_to_linear(colour), multiplier)))


def grade_blender_image(image):
    """Grade a colour ``bpy`` image in place (its pixels are sRGB-encoded) and repack it, so the GLB carries the
    graded bytes as PNG."""
    width, height = image.size
    px = np.empty(width * height * 4, dtype=np.float32)
    image.pixels.foreach_get(px)
    px = px.reshape(height, width, 4)
    px[..., :3] = linear_to_srgb(grade_image(srgb_to_linear(px[..., :3])))
    image.pixels.foreach_set(px.ravel())
    image.file_format = "PNG"
    image.update()
    image.pack()
    return image


def grade_atlas_colour(generate_atlas):
    """Make cliff_outcrop.py's ``generate_atlas`` pack a graded colour atlas: its baked rock, moss, gravel and grass
    leave through the stone grade. Patches the function's own module globals, so cliff_outcrop.py stays unchanged."""
    scope = generate_atlas.__globals__
    pack = scope["pack_map"]

    def graded(name, inputs, kind, edge, colour):
        image = pack(name, inputs, kind, edge, colour)
        return grade_blender_image(image) if kind == "colour" else image

    scope["pack_map"] = graded
