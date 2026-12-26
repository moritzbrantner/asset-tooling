"""The atlas of the Siege garrison kit (docs/siege-garrison.md): one 1024 px base colour page and its roughness and
metalness, painted with numpy.

Siege looks at its people from 15 m to 150 m above, mostly 40-70 m. Which side somebody is on has to be read from a coat
a few pixels wide: the garrison wears madder red under steel, the besiegers undyed linen and woad blue. The painter's
tools are those of the wasteland kit's atlas (wasteland_atlas.py, the input ``painting``).
"""

import numpy as np

EDGE = 1024
GUTTER = 8  # on every side of a cell, filled with the cell's own repeat

# name: x, y, width, height in pixels from the top left, the metres it repeats at, roughness, metalness.
CELLS = {
    "madder": (0, 0, 256, 256, 1.0, 0.94, 0.0),
    "woad": (256, 0, 256, 256, 1.0, 0.94, 0.0),
    "linen": (512, 0, 256, 256, 1.0, 0.95, 0.0),
    "mail": (768, 0, 256, 256, 0.6, 0.5, 0.45),
    "planks": (0, 256, 256, 256, 1.6, 0.88, 0.0),
    "oak": (256, 256, 256, 256, 1.8, 0.86, 0.0),
    "hide": (512, 256, 256, 256, 2.0, 0.92, 0.0),
    "wattle": (768, 256, 256, 256, 1.2, 0.95, 0.0),
    "stone": (0, 512, 256, 256, 1.2, 0.95, 0.0),
    "leather": (256, 512, 256, 256, 1.0, 0.72, 0.0),
}
# name: x, y, width, height in pixels, roughness.
DECALS = {
    "face": (512, 512, 128, 128, 0.8),
    "tower": (640, 512, 128, 128, 0.94),
    "bend": (768, 512, 128, 128, 0.94),
    "endgrain": (896, 512, 128, 128, 0.9),
    "feathers": (512, 640, 128, 128, 0.9),
    "coil": (640, 640, 128, 128, 0.95),
}
SWATCHES = (0, 768, 32, 32)  # x, y, patch edge, patches in a row
# name: sRGB, roughness, metalness.
PAINTS = {
    "steel": (0x9AA0A3, 0.38, 0.5),
    "dark-steel": (0x5A5F63, 0.45, 0.45),
    "iron": (0x3B3C3E, 0.6, 0.35),
    "black": (0x1F1E1D, 0.8, 0.0),
    "skin-1": (0xCB956E, 0.75, 0.0),
    "skin-2": (0x9A6A48, 0.75, 0.0),
    "hair-1": (0x3A2A1E, 0.9, 0.0),
    "hair-2": (0x8A6A40, 0.9, 0.0),
    "boot": (0x3A2C20, 0.85, 0.0),
    "strap": (0x5B3A22, 0.75, 0.0),
    "straw": (0xD8BC76, 0.95, 0.0),
    "hose-brown": (0x5E4934, 0.95, 0.0),
    "hose-grey": (0x67645C, 0.95, 0.0),
    "hood": (0x5D2A24, 0.95, 0.0),
    "blue-hood": (0x2F4A66, 0.95, 0.0),
    "white": (0xE9E5DA, 0.95, 0.0),
    "rope": (0xB59B6C, 0.95, 0.0),
    "yew": (0x8A5A2E, 0.7, 0.0),
    "ash-wood": (0xB79468, 0.8, 0.0),
    "fresh-cut": (0xD2AE78, 0.9, 0.0),
}

P = {}


def use_painting(namespace):
    P.update({name: namespace[name] for name in ("rgb", "noise", "spread", "grid", "pick", "mix", "lumps", "cracks", "Picture")})


def woven(size, ground, seed):
    """Homespun: a coarse weave, faded and stained unevenly."""
    x, y = P["grid"](size)
    weave = 0.95 + 0.05 * np.sin(2 * np.pi * x * 42) * np.sin(2 * np.pi * y * 42)
    faded = P["spread"](P["noise"](size, 4, seed, 4))
    folds = P["spread"](P["noise"](size, 5, seed + 5, 2, stretch=(2, 0.6)))
    image = np.ones((size, size, 3)) * P["rgb"](ground) * (weave * (0.82 + 0.26 * faded) * (0.86 + 0.24 * folds))[..., None]
    return P["mix"](image, 0x6B5A45, np.clip((faded - 0.86) / 0.14, 0, 1) * 0.3)


def surface(name, size):
    x, y = P["grid"](size)
    noise, spread, pick = P["noise"], P["spread"], P["pick"]
    if name == "madder":
        return woven(size, 0xA8362A, 11)
    if name == "woad":
        return woven(size, 0x3E6890, 21)
    if name == "linen":
        return woven(size, 0xCDBF9F, 31)
    if name == "mail":
        ring = np.sin(2 * np.pi * x * 20 + np.pi * np.floor(y * 40)) * np.sin(2 * np.pi * y * 20)
        return pick((0x4C5053, 0x8C9296, 0xB4B9BA), 0.5 + 0.35 * ring) * (0.85 + 0.25 * spread(noise(size, 5, 41, 3)))[..., None]
    if name in ("planks", "oak"):
        count = 6 if name == "planks" else 1
        random = np.random.RandomState(51)
        board = np.floor(x * count).astype(int) % count
        grain = spread(noise(size, 5, 53 + count, 4, stretch=(7, 1)))
        image = pick((0x6B5138, 0x8E6E4A, 0xA58560), 0.35 * random.rand(count)[board] + 0.65 * grain)
        image *= (1 - 0.35 * P["cracks"](size, 4, 57 + count, 0.03))[..., None]
        if count == 1:
            return image
        seam = np.minimum((x * count) % 1, 1 - (x * count) % 1) < 0.045
        nail = (np.abs((x * count) % 1 - 0.5) < 0.07) & (np.abs((y * 2) % 1 - 0.5) < 0.018)
        return np.where(seam[..., None], image * 0.4, np.where(nail[..., None], P["rgb"](0x35322F), image))
    if name == "hide":
        # Raw ox hides sewn edge to edge: brown, black and white, wet.
        patch = spread(noise(size, 2, 61, 3))
        image = pick((0x4A3222, 0x7A4E30, 0x9A6B42, 0xC9B08C), np.clip((patch - 0.15) * 1.25, 0, 1))
        image *= (0.86 + 0.24 * spread(noise(size, 14, 63, 3, stretch=(1, 0.4))))[..., None]
        fx, fy = (x * 2 + 0.03 * np.sin(2 * np.pi * y * 3)) % 1, (y * 2 + 0.03 * np.sin(2 * np.pi * x * 3)) % 1
        seam = np.minimum(np.minimum(fx, 1 - fx), np.minimum(fy, 1 - fy))
        image = np.where((seam < 0.022)[..., None], image * 0.42, image)
        stitch = (seam < 0.018) & (((x + y) * 60) % 1 < 0.45)
        return np.where(stitch[..., None], P["rgb"](0xCDBB94), image)
    if name == "wattle":
        rows, posts = 14, 5
        over = np.floor(y * rows).astype(int) % 2
        bend = np.abs(np.sin(np.pi * (x * posts + 0.5 * over)))
        round_ = np.sin(np.pi * ((y * rows) % 1))
        tone = spread(noise(size, 7, 71, 3, stretch=(1, 5)))
        image = pick((0x6A5134, 0x8F7046, 0xB08E5C), tone) * (0.35 + 0.65 * round_ * (0.45 + 0.55 * bend))[..., None]
        return image
    if name == "stone":
        tone = spread(noise(size, 5, 81, 5))
        image = pick((0x8F8874, 0xB0A78E, 0xC9C0A6), tone)
        return image * (1 - 0.35 * P["cracks"](size, 5, 83, 0.04))[..., None]
    if name == "leather":
        tone = spread(noise(size, 6, 91, 4))
        return pick((0x4E3220, 0x6E472B, 0x8A5D39), tone)
    raise ValueError(name)


def decal(name, width, height):
    p = P["Picture"](width, height, 0xCB956E, 3)
    if name == "face":
        # Shadowed eyes under a brow: all a pixel or two can say.
        p.box(0.1, 0.52, 0.9, 0.68, 0x8A5C3F)
        p.box(0.2, 0.55, 0.4, 0.64, 0x2A1D16)
        p.box(0.6, 0.55, 0.8, 0.64, 0x2A1D16)
        p.box(0.44, 0.3, 0.56, 0.56, 0xDBA880)
        p.box(0.3, 0.18, 0.7, 0.24, 0x8E5A44)
        return p.pixels
    if name == "tower":
        # The garrison's badge: a white tower on red.
        p = P["Picture"](width, height, 0xA8362A, 5)
        p.box(0.30, 0.12, 0.70, 0.72, 0xEDE7D8)
        for x in (0.24, 0.44, 0.64):
            p.box(x, 0.72, x + 0.13, 0.90, 0xEDE7D8)
        p.box(0.24, 0.66, 0.77, 0.74, 0xEDE7D8)
        p.box(0.43, 0.12, 0.57, 0.38, 0x5A1D16)
        return p.pixels * (0.86 + 0.2 * p.wear)[..., None]
    if name == "bend":
        # The besiegers' badge: a white band across blue.
        p = P["Picture"](width, height, 0x3E6890, 7)
        p.fill(np.abs(p.y - p.x) < 0.16, 0xEDE7D8)
        return p.pixels * (0.86 + 0.2 * p.wear)[..., None]
    if name == "endgrain":
        p = P["Picture"](width, height, 0xC49F6C, 9)
        far = np.hypot(p.x - 0.46, p.y - 0.53)
        p.pixels *= (0.84 + 0.16 * np.sin(far * 70 + 3 * p.wear))[..., None]
        p.fill(far > 0.47, 0x6B5138)
        return p.pixels
    if name == "feathers":
        p = P["Picture"](width, height, 0x6E472B, 11)
        for i in range(6):
            x = 0.06 + 0.155 * i
            p.box(x, 0.1, x + 0.11, 0.95, 0xE9E5DA if i % 2 else 0xB9483A)
            p.box(x + 0.045, 0.0, x + 0.065, 1.0, 0x8A6A40)
        return p.pixels
    if name == "coil":
        p = P["Picture"](width, height, 0xB59B6C, 13)
        p.pixels *= (0.62 + 0.38 * np.abs(np.sin(np.pi * p.y * 9 + 0.6 * p.x)))[..., None]
        return p.pixels
    raise ValueError(name)


def swatch(name):
    """The pixel rectangle of a paint, or of a cell's mean colour."""
    index = (list(PAINTS) + list(CELLS)).index(name)
    x, y, edge, columns = SWATCHES
    return x + index % columns * edge, y + index // columns * edge, edge


def paint():
    """The base colour page and the packed roughness and metalness page, as top-down RGB in [0, 1]."""
    rgb = P["rgb"]
    colour = np.ones((EDGE, EDGE, 3)) * 0.4
    packed = np.ones((EDGE, EDGE, 3)) * np.array([1.0, 0.9, 0.0])
    for name, (x, y, width, height, _, roughness, metal) in CELLS.items():
        inner = surface(name, width - 2 * GUTTER)
        colour[y:y + height, x:x + width] = np.pad(inner, ((GUTTER, GUTTER), (GUTTER, GUTTER), (0, 0)), mode="wrap")
        packed[y:y + height, x:x + width] = (1.0, roughness, metal)
        sx, sy, edge = swatch(name)
        colour[sy:sy + edge, sx:sx + edge] = inner.mean((0, 1))
        packed[sy:sy + edge, sx:sx + edge] = (1.0, roughness, metal)
    for name, (x, y, width, height, roughness) in DECALS.items():
        inner = decal(name, width - 2 * GUTTER, height - 2 * GUTTER)
        colour[y:y + height, x:x + width] = np.pad(inner, ((GUTTER, GUTTER), (GUTTER, GUTTER), (0, 0)), mode="edge")
        packed[y:y + height, x:x + width, 1] = roughness
    for name, (value, roughness, metal) in PAINTS.items():
        sx, sy, edge = swatch(name)
        colour[sy:sy + edge, sx:sx + edge] = rgb(value)
        packed[sy:sy + edge, sx:sx + edge] = (1.0, roughness, metal)
    # The packed page holds flat areas only: a quarter of the size keeps all of it.
    return np.clip(colour, 0, 1), packed[2::4, 2::4]
