"""The atlas of the Siege tower kit (docs/siege-tower.md): one 1024 px base colour page and its roughness and metalness.

Cloth, mail, timber and hides are the garrison kit's (siege_garrison_atlas.py, the input ``garrison``), so that its
people and this kit's look alike side by side. What it adds is timber after a fire, embers, and clay.
"""

import numpy as np

EDGE = 1024
GUTTER = 8

# name: x, y, width, height in pixels from the top left, the metres it repeats at, roughness, metalness.
CELLS = {
    "planks": (0, 0, 256, 256, 1.6, 0.88, 0.0),
    "oak": (256, 0, 256, 256, 1.8, 0.86, 0.0),
    "hide": (512, 0, 256, 256, 2.0, 0.92, 0.0),
    "charred": (768, 0, 256, 256, 1.6, 0.97, 0.0),
    "woad": (0, 256, 256, 256, 1.0, 0.94, 0.0),
    "linen": (256, 256, 256, 256, 1.0, 0.95, 0.0),
    "mail": (512, 256, 256, 256, 0.6, 0.5, 0.45),
    "leather": (768, 256, 256, 256, 1.0, 0.72, 0.0),
    "wattle": (0, 512, 256, 256, 1.2, 0.95, 0.0),
    "clay": (256, 512, 256, 256, 1.0, 0.85, 0.0),
}
# name: x, y, width, height in pixels, roughness.
DECALS = {
    "face": (512, 512, 128, 128, 0.8),
    "bend": (640, 512, 128, 128, 0.94),
    "endgrain": (768, 512, 128, 128, 0.9),
    "shield": (512, 640, 128, 128, 0.8),
}
SWATCHES = (0, 768, 32, 32)  # x, y, patch edge, patches in a row
PAINTS = {}

G, P = {}, {}


def use_garrison(namespace):
    """The garrison kit's atlas, whose painting helpers are in place."""
    G.update(namespace)
    P.update(namespace["P"])
    PAINTS.update(namespace["PAINTS"])
    PAINTS.update({"ember": (0xFF7A1E, 0.9, 0.0), "flame": (0xFFC24A, 0.9, 0.0), "ash": (0x8D8880, 0.98, 0.0), "pitch": (0x16110E, 0.35, 0.0)})


def surface(name, size):
    noise, spread, pick = P["noise"], P["spread"], P["pick"]
    if name == "charred":
        # Burnt boards: black, cracked across the grain like a log in a hearth, grey where the ash lies, glowing in a few cracks.
        x, y = P["grid"](size)
        grain = spread(noise(size, 5, 201, 4, stretch=(6, 1)))
        image = pick((0x0E0C0B, 0x231D19, 0x3B322B), grain)
        scale = P["cracks"](size, 9, 203, 0.05)
        image *= (1 - 0.6 * scale)[..., None]
        ash = np.clip((spread(noise(size, 4, 207, 4)) - 0.72) / 0.28, 0, 1)
        image = P["mix"](image, 0x8D8880, 0.45 * ash)
        glow = scale * np.clip((spread(noise(size, 3, 209, 2)) - 0.74) / 0.2, 0, 1)
        image = P["mix"](image, 0xF0641A, np.clip(glow, 0, 1) * 0.9)
        seam = np.minimum((x * 5) % 1, 1 - (x * 5) % 1) < 0.05
        return np.where(seam[..., None], image * 0.3, image)
    if name == "clay":
        tone = spread(noise(size, 4, 221, 4))
        return pick((0x7C4A30, 0x9A5F3E, 0xB67A52), tone)
    return G["surface"](name, size)


def decal(name, width, height):
    if name != "shield":
        return G["decal"](name, width, height)
    # A round board: blue under a white bend, an iron boss.
    p = P["Picture"](width, height, 0x3E6890, 15)
    far = np.hypot(p.x - 0.5, p.y - 0.5)
    p.fill(np.abs(p.y - p.x) < 0.13, 0xEDE7D8)
    p.pixels *= (0.86 + 0.2 * p.wear)[..., None]
    p.fill(far > 0.43, 0x5B3A22)
    p.fill(far < 0.13, 0x6E7275)
    return p.pixels


def swatch(name):
    """The pixel rectangle of a paint, or of a cell's mean colour."""
    index = (list(PAINTS) + list(CELLS)).index(name)
    x, y, edge, columns = SWATCHES
    return x + index % columns * edge, y + index // columns * edge, edge


def paint():
    """The base colour page and the packed roughness and metalness page, as top-down RGB in [0, 1]."""
    colour = np.ones((EDGE, EDGE, 3)) * 0.4
    packed = np.ones((EDGE, EDGE, 3)) * np.array([1.0, 0.9, 0.0])

    def flat(name, value, roughness, metal):
        x, y, edge = swatch(name)
        colour[y:y + edge, x:x + edge] = value
        packed[y:y + edge, x:x + edge] = (1.0, roughness, metal)

    for name, (x, y, width, height, _, roughness, metal) in CELLS.items():
        inner = surface(name, width - 2 * GUTTER)
        colour[y:y + height, x:x + width] = np.pad(inner, ((GUTTER, GUTTER), (GUTTER, GUTTER), (0, 0)), mode="wrap")
        packed[y:y + height, x:x + width] = (1.0, roughness, metal)
        flat(name, inner.mean((0, 1)), roughness, metal)
    for name, (x, y, width, height, roughness) in DECALS.items():
        inner = decal(name, width - 2 * GUTTER, height - 2 * GUTTER)
        colour[y:y + height, x:x + width] = np.pad(inner, ((GUTTER, GUTTER), (GUTTER, GUTTER), (0, 0)), mode="edge")
        packed[y:y + height, x:x + width, 1] = roughness
    for name, (value, roughness, metal) in PAINTS.items():
        flat(name, P["rgb"](value), roughness, metal)
    return np.clip(colour, 0, 1), packed[2::4, 2::4]
