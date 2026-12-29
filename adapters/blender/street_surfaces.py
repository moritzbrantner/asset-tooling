"""What the street kit (street_kit.py, docs/street-kit.md) is painted with: numpy only, no image files.

Two kinds of page:

- **tiles** repeat both ways and are laid by the metre: roofs, asphalt, paving, setts and grass. They are nearly
  neutral, so that a game's vertex colours and tints say which roof and which road it is.
- **facades** is one page whose rows are storeys. A row repeats along a wall, one bay every ``BAY`` metres, and is
  ``STOREY`` metres high; a game stacks one row per storey. Plaster rows are nearly white for the game's tint, brick
  rows carry their own red.

``painter`` is railway_atlas.py, whose noise and courses are used again.
"""

import numpy as np

STOREY, BAY, BAYS = 3.0, 3.0, 16
ROW, WIDE = 128, 2048  # a storey's and the page's pixels
PIXELS = ROW / STOREY  # a metre's

P, C = {}, {}


def use(common, painter):
    C.update({name: common[name] for name in common["NAMES"]})
    painter["use_common"](common)
    P.update(painter)


def rgb(value):
    return np.array([(value >> shift & 255) / 255 for shift in (16, 8, 0)])


# -- facades ----------------------------------------------------------------------------------------------------------

GLASS, FRAME, SILL = 0x2B3842, 0xEFEDE6, 0xC9C5BA


class Wall:
    """One row: its colours and its roughness, and rectangles put on it in metres from a bay's left and the floor."""

    def __init__(self, ground, roughness, seed):
        self.colour = np.broadcast_to(ground, (ROW, WIDE, 3)).copy()
        self.rough = np.full((ROW, WIDE), roughness)
        self.random = np.random.RandomState(seed)

    def put(self, bay, x0, x1, y0, y1, value, rough=None, share=1.0):
        left, right = int(round((bay * BAY + x0) * PIXELS)), int(round((bay * BAY + x1) * PIXELS))
        top, bottom = int(round((STOREY - y1) * PIXELS)), int(round((STOREY - y0) * PIXELS))
        top, bottom, columns = max(top, 0), min(bottom, ROW), np.arange(left, right) % WIDE
        colour = rgb(value) if isinstance(value, int) else value
        part = self.colour[top:bottom, columns]
        self.colour[top:bottom, columns] = part * (1 - share) + colour * share
        if rough is not None:
            self.rough[top:bottom, columns] = rough

    def glass(self, bay, x0, x1, y0, y1):
        """A pane: dark below, some sky above, and now and then a curtain or a blind behind it."""
        tone = self.random.rand()
        for step in range(4):
            low, high = y0 + (y1 - y0) * step / 4, y0 + (y1 - y0) * (step + 1) / 4
            self.put(bay, x0, x1, low, high, rgb(GLASS) * (0.8 + 0.16 * step + 0.2 * tone), 0.15)
        inside = self.random.rand()
        if inside < 0.28:
            self.put(bay, x0, x0 + (x1 - x0) * 0.28, y0, y1, 0xB9B4A6, 0.3, 0.75)
            self.put(bay, x1 - (x1 - x0) * 0.28, x1, y0, y1, 0xB9B4A6, 0.3, 0.75)
        elif inside < 0.45:
            self.put(bay, x0, x1, y1 - (y1 - y0) * (0.3 + 0.4 * self.random.rand()), y1, 0xCFCBBE, 0.4, 0.85)

    def window(self, bay, middle, wide, low, high, panes=2, sill=True, frame=FRAME):
        x0, x1 = middle - wide / 2, middle + wide / 2
        # The reveal's shadow under the lintel, the frame, the panes, the sill.
        self.put(bay, x0 - 0.03, x1 + 0.03, low, high + 0.09, 0x000000, None, 0.35)
        self.put(bay, x0, x1, low, high, frame, 0.5)
        each = (wide - 0.07 * (panes + 1)) / panes
        for i in range(panes):
            left = x0 + 0.07 + i * (each + 0.07)
            self.glass(bay, left, left + each, low + 0.07, high - 0.07)
        if sill:
            self.put(bay, x0 - 0.08, x1 + 0.08, low - 0.09, low, SILL, 0.8)
            self.put(bay, x0 - 0.05, x1 + 0.05, low - 0.15, low - 0.09, 0x000000, None, 0.25)

    def door(self, bay, middle, wide, high, value):
        self.put(bay, middle - wide / 2 - 0.1, middle + wide / 2 + 0.1, 0, high + 0.12, 0xBDB8AC, 0.8)
        self.put(bay, middle - wide / 2, middle + wide / 2, 0.02, high, value, 0.5)
        self.glass(bay, middle - wide * 0.3, middle + wide * 0.3, high * 0.5, high * 0.88)
        self.put(bay, middle - 0.9, middle + 0.9, 0, 0.1, 0x8F8C84, 0.9)


def grain(cells, seed, strength):
    """Tileable unevenness of a row, as a factor."""
    field = C["periodic_noise"](WIDE, (cells, cells), seed)[:ROW] * 0.6 + C["periodic_noise"](WIDE, (cells * 4, cells * 4), seed + 1)[:ROW] * 0.4
    return (1 + strength * (field - 0.5))[..., None]


def plaster(seed):
    return rgb(0xEFEDE7) * grain(24, seed, 0.10)


def brick(seed):
    """Stretcher bond: a course is 7.5 cm, too fine for more than its joints and the bricks' own tones."""
    random = np.random.RandomState(seed)
    y, x = np.mgrid[0:ROW, 0:WIDE]
    courses = 40
    course = (y * courses // ROW).astype(int)
    count = WIDE // 10
    along = x / WIDE * count + 0.5 * (course % 2)
    tone = random.rand(courses, count)[course, np.floor(along).astype(int) % count]
    image = P["pick"]([0x7E3F30, 0x94503C, 0x8A4635, 0xA35F48], tone)
    joint = np.clip(1 - np.abs((along % 1) - 0.0) / 0.10, 0, 1) * 0.35 + np.clip(1 - ((y * courses / ROW) % 1) / 0.3, 0, 1) * 0.35
    return (image * (1 - joint[..., None]) + rgb(0xB9AEA0) * joint[..., None]) * grain(12, seed + 5, 0.16)


def flats(row, upper, seed):
    """Two windows a bay, or on the ground floor a door in every fourth."""
    for bay in range(BAYS):
        if upper or bay % 4 != 1:
            for middle in (0.78, 2.22):
                row.window(bay, middle, 0.98, 0.85, 2.35)
        else:
            row.door(bay, 1.5, 1.05, 2.2, [0x5B2E22, 0x2F4A3E, 0x34455E, 0x6B5B45][row.random.randint(4)])


def facade(name, seed):
    if name in ("plaster", "plaster-ground"):
        row = Wall(plaster(seed), 0.92, seed)
        flats(row, name == "plaster", seed)
        if name == "plaster-ground":
            for bay in range(BAYS):
                row.put(bay, 0, BAY, 0, 0.45, 0x8E8A82, 0.9, 0.55)
    elif name in ("brick", "brick-ground"):
        row = Wall(brick(seed), 0.9, seed)
        flats(row, name == "brick", seed)
        for bay in range(BAYS):
            for middle in (0.78, 2.22):
                if name == "brick" or bay % 4 != 1:
                    row.put(bay, middle - 0.62, middle + 0.62, 2.40, 2.60, 0x6E3427, 0.9, 0.7)
    elif name == "slab":
        # Flats of the sixties: a wide window and a balcony with its door by turns.
        row = Wall(plaster(seed), 0.9, seed)
        for bay in range(BAYS):
            if bay % 2:
                row.window(bay, 1.5, 2.1, 0.85, 2.35, 3)
            else:
                row.put(bay, 0.15, 2.85, 0.05, 2.65, 0x000000, None, 0.42)
                row.window(bay, 1.5, 2.2, 0.15, 2.35, 3, False)
                row.put(bay, 0.15, 2.85, 0.0, 1.05, [0xD8D4C8, 0xC5CDD0, 0xD5C6AE][bay // 2 % 3], 0.7)
                row.put(bay, 0.15, 2.85, 1.0, 1.08, 0x5D6164, 0.5)
    elif name == "office":
        # Ribbons of glass between bands.
        row = Wall(rgb(0xDFE1DF) * grain(12, seed, 0.06), 0.8, seed)
        for bay in range(BAYS):
            row.put(bay, 0, BAY, 0.8, 2.6, 0x8C9296, 0.4)
            for part in range(2):
                row.glass(bay, part * 1.5 + 0.04, part * 1.5 + 1.46, 0.86, 2.54)
            row.put(bay, 0, BAY, 0.72, 0.80, 0xB4B8B8, 0.5)
    elif name == "glass":
        row = Wall(np.broadcast_to(rgb(0x6F7A80), (ROW, WIDE, 3)), 0.4, seed)
        for bay in range(BAYS):
            for part in range(2):
                row.glass(bay, part * 1.5 + 0.03, part * 1.5 + 1.47, 0.7, 2.96)
                row.put(bay, part * 1.5 + 0.03, part * 1.5 + 1.47, 0.04, 0.64, rgb(0x4B5B64) * (0.9 + 0.2 * row.random.rand()), 0.25)
    elif name == "shop":
        row = Wall(plaster(seed), 0.9, seed)
        for bay in range(BAYS):
            row.put(bay, 0.1, 2.9, 0.0, 2.35, 0x3C4144, 0.5)
            row.glass(bay, 0.2, 1.75 if bay % 3 == 1 else 2.8, 0.35, 2.25)
            if bay % 3 == 1:
                row.glass(bay, 1.9, 2.8, 0.05, 2.25)
            row.put(bay, 0.05, 2.95, 2.42, 2.90, [0x8C2F27, 0x2C5A78, 0x3F6B4A, 0xB98A2E, 0x54585C, 0xD8D3C6][(bay * 5 + 2) % 6], 0.6)
            row.put(bay, 0.0, 3.0, 2.34, 2.42, 0x000000, None, 0.4)
    elif name == "school":
        row = Wall(plaster(seed), 0.9, seed)
        for bay in range(BAYS):
            row.window(bay, 1.5, 2.7, 0.9, 2.65, 4)
    elif name == "shed":
        # Trapezoidal sheet, with a strip of light under the eaves.
        x = np.arange(WIDE) / WIDE * BAYS * BAY / 0.3 % 1
        rib = 0.86 + 0.14 * np.clip(np.sin(x * 2 * np.pi) * 2, -1, 1)
        row = Wall(rgb(0xDCDEDD) * rib[None, :, None] * grain(10, seed, 0.08), 0.55, seed)
        for bay in range(BAYS):
            if bay % 4 == 2:
                row.put(bay, 0.2, 2.8, 0.0, 2.7, 0x9DA3A6, 0.6)
                for line in range(1, 6):
                    row.put(bay, 0.2, 2.8, line * 0.45, line * 0.45 + 0.05, 0x000000, None, 0.3)
    elif name == "shed-light":
        row = Wall(facade("shed", seed)[0], 0.55, seed)
        for bay in range(BAYS):
            row.glass(bay, 0.0, 3.0, 1.5, 2.6)
            for line in range(3):
                row.put(bay, line, line + 0.06, 1.5, 2.6, 0xC8CCCC, 0.5)
    elif name == "garage":
        row = Wall(plaster(seed), 0.9, seed)
        for bay in range(BAYS):
            row.put(bay, 0.25, 2.75, 0.0, 2.2, [0xD9D8D2, 0x7E8C86, 0x8A7D6B, 0xE3E2DC][row.random.randint(4)], 0.6)
            for line in range(1, 5):
                row.put(bay, 0.25, 2.75, line * 0.44, line * 0.44 + 0.04, 0x000000, None, 0.25)
            row.put(bay, 0.25, 2.75, 2.2, 2.3, 0x000000, None, 0.4)
    elif name == "church":
        row = Wall(rgb(0xD9CDB4) * grain(40, seed, 0.35), 0.92, seed)
        for bay in range(BAYS):
            row.put(bay, 1.0, 2.0, 0.0, 3.0, 0xB6AA92, 0.9)
            row.put(bay, 1.12, 1.88, 0.0, 3.0, 0x33404A, 0.3)
            for line in range(4):
                row.put(bay, 1.12, 1.88, line * 0.75, line * 0.75 + 0.05, 0x1E242A, 0.5)
            row.put(bay, 1.47, 1.53, 0.0, 3.0, 0x1E242A, 0.5)
    elif name == "plaster-blank":
        row = Wall(plaster(seed), 0.92, seed)
    elif name == "brick-blank":
        row = Wall(brick(seed), 0.9, seed)
    else:
        raise ValueError(name)
    return row.colour, row.rough


# From the top of the page. Rows that look alike lie side by side, because small mip levels mix neighbours.
FACADES = ("plaster", "plaster-ground", "plaster-blank", "school", "slab", "garage", "shop", "office", "glass", "shed", "shed-light", "church", "brick-blank", "brick", "brick-ground", "brick-blank-2")


def facades():
    colour, rough = [], []
    for index, name in enumerate(FACADES):
        c, r = facade(name.removesuffix("-2"), 400 + index)
        # The outermost pixels of a row are its neighbours' when it is seen from afar: keep them plain.
        colour.append(c)
        rough.append(r)
    colour, rough = np.concatenate(colour), np.concatenate(rough)
    packed = np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], -1)
    return np.clip(colour, 0, 1), packed[1::4, 1::4]


# -- tiles ------------------------------------------------------------------------------------------------------------

# name: the pixels of its edge, the metres it repeats at, roughness.
TILES = {
    "roof-tiles": (512, 4.0, 0.85),
    "roof-flat": (512, 12.0, 0.95),
    "asphalt": (512, 12.0, 0.93),
    "paving": (512, 6.0, 0.92),
    "setts": (512, 4.0, 0.9),
    "grass": (1024, 24.0, 0.97),
}


def tile(name):
    size, metres, _ = TILES[name]
    noise, grid, pick = P["noise"], P["grid"], P["pick"]
    x, y = grid(size)
    if name == "roof-tiles":
        # Pantiles: twelve courses of a third of a metre.
        image = P["roof"](size, 16, 12, [0xCFCBC4, 0xE4E0D8, 0xD8D3CB, 0xF0ECE4], 71, 0.42)
        return image * (0.9 + 0.12 * np.sin(2 * np.pi * (x * 16 % 1)))[..., None]
    if name == "roof-flat":
        # Bitumen sheets under gravel, their seams a metre and a half apart, and where water stood.
        image = pick([0xB9B7B1, 0xCFCDC6, 0xDAD8D2], 0.25 + 0.5 * noise(size, 6, 81, 4) + 0.35 * (noise(size, 96, 82, 2) - 0.5))
        seam = np.clip(1 - np.abs(y * 8 % 1 - 0.5) / 0.02, 0, 1)
        return image * (1 - 0.18 * seam)[..., None]
    if name == "asphalt":
        # Nothing in it stands out: whatever did would show again every twelve metres.
        value = 0.5 + 1.1 * (noise(size, 128, 91, 2) - 0.5) + 0.45 * (noise(size, 9, 92, 4) - 0.5)
        return pick([0xBCBDBE, 0xCDCECE, 0xDADAD8], value)
    if name == "paving":
        # Concrete slabs, thirty by thirty centimetres, laid straight.
        count = 20
        random = np.random.RandomState(101).rand(count, count)
        image = pick([0xC9C6BF, 0xD6D3CC, 0xE2DFD8], random[(y * count).astype(int) % count, (x * count).astype(int) % count] * 0.7 + 0.3 * noise(size, 4, 102, 3))
        near = np.minimum(np.minimum(x * count % 1, 1 - x * count % 1), np.minimum(y * count % 1, 1 - y * count % 1))
        return image * (1 - 0.28 * np.clip(1 - near / 0.07, 0, 1))[..., None]
    if name == "setts":
        return P["courses"](size, 24, 24, [0xB8B4AC, 0xCBC7BF, 0xD9D5CC, 0xC2BBB0], 0x8E8A82, 111, 0.13, 0.2)
    if name == "grass":
        # Mown, and even enough to be laid over a whole country; what makes a meadow of it is the game's colour.
        value = 0.5 + 0.45 * (noise(size, 12, 121, 4) - 0.5) + 0.9 * (noise(size, 128, 122, 3) - 0.5)
        return pick([0x7F9764, 0x8CA36E, 0x99AF79, 0xA6B985], value)
    raise ValueError(name)


def tiles():
    """Every tile's colour page; their roughness is one number each."""
    return {name: np.clip(tile(name), 0, 1) for name in TILES}
