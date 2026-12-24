"""Wall-space masonry for the Siege castle kit (docs/siege-castle.md#masonry): one stone's sheet of the atlas.

A castle's walls are stacked from equal rigid blocks, and drawn as equal blocks they read as tiles. Here a wall is one
piece of masonry instead: a ``PANEL`` of coursed stones, ``COLUMNS`` units long and ``COURSES`` high, that repeats without
a seam. A block shows the window of it that its place in the wall gives it, so stones and joints run across the borders of
blocks, and the grid the physics needs is nowhere in the picture.

A sheet is ``SIZE`` texels square and holds, in the frames of the faces that wear it:

- the panel as seen on a block's +Z face, a unit longer than it repeats, so every window is whole;
- the panel's odd courses on a header's other end (-Z), at half the density;
- the same for the round towers of each ring, bent round the tower: a cell a voussoir, two along by four courses;
- the core, for faces no one sees until the wall is broken: rubble in lime mortar, once for each direction.

The panel is a height field over the wall's own plane, so its maps are computed where a ray bake would only sample them:
object-space normals from the field's slope, occlusion from how far a texel lies under its neighbourhood, colour from the
stones. Noise is high_to_low.py's integer-hashed lattice, so a rebuild gives the same texels.
"""
import math

import numpy as np

UNIT = 0.6
COLUMNS, COURSES = 8, 4  # units the panel is long and high
SIZE = 1024
DENSE, ROUND, BACK, CORE = 180, 120, 90, 80  # texels a metre
FINE = 360  # the fields' own resolution: a multiple of all but the core's
EDGE = 8
ARC = 1.6  # metres of panel a voussoir shows
RINGS = (8, 10, 12)

H = {}


def use(high_to_low):
    H.update(high_to_low)


def smooth(lo, hi, x):
    return H["smoothstep"](lo, hi, x)


def mix(a, b, t):
    return np.asarray(a) * (1 - np.asarray(t)[..., None]) + np.asarray(b) * np.asarray(t)[..., None]


# ---------------------------------------------------------------- noise that repeats with the panel

def lattice(rows, columns, wide, high, frequency, seed, wrap):
    """Smooth value noise in [-1, 1] over ``wide`` by ``high`` metres of wall, ``rows`` by ``columns`` texels. Its cells
    are fitted to the wall, so it repeats with it."""
    across, up = (max(1, round(wide * frequency[0])), max(1, round(high * frequency[1])))
    ix, iy = np.meshgrid(np.arange(across + 1), np.arange(up + 1))
    if wrap:
        ix, iy = ix % across, iy % up
    values = H["hashed"](ix.astype(np.int64), iy.astype(np.int64), np.full(ix.shape, seed, dtype=np.int64)) * 2 - 1

    def weights(count, cells):
        at = (np.arange(count) + 0.5) / count * cells
        cell = np.minimum(at.astype(int), cells - 1)
        f = at - cell
        return cell, f * f * f * (f * (f * 6 - 15) + 10)
    column, fx = weights(columns, across)
    row, fy = weights(rows, up)
    lines = values[:, column] * (1 - fx) + values[:, column + 1] * fx
    return lines[row] * (1 - fy)[:, None] + lines[row + 1] * fy[:, None]


def noise_on(shape, wide, high, frequency, octaves, seed, stretch=(1.0, 1.0), wrap=True):
    """Fractal value noise in about [-1, 1] on the wall's texels."""
    total, share, gain = np.zeros(shape), 0.0, 1.0
    for octave in range(octaves):
        scale = frequency * 2 ** octave
        total += gain * lattice(*shape, wide, high, (scale * stretch[0], scale * stretch[1]), seed * 31 + octave, wrap)
        share += gain
        gain *= 0.5
    return total / share * 1.25


def rolls(seed, count):
    """``count`` numbers in [0, 1)."""
    index = np.arange(count, dtype=np.int64)
    return H["hashed"](index, np.full(count, seed, dtype=np.int64), np.zeros(count, dtype=np.int64))


# ---------------------------------------------------------------- bonds: which stone a texel is on, and how far inside it

def coursed(x, y, wide, high, seed, heights, lengths, corner):
    """Squared stones in courses of uneven height; joints keep clear of those below. Returns (stone, metres inside)."""
    tops = np.cumsum(np.asarray(heights, dtype=np.float64))
    tops = tops / tops[-1] * high
    bottoms = np.concatenate([[0.0], tops[:-1]])
    row = np.clip(np.searchsorted(tops, y.ravel() % high, side="right"), 0, len(tops) - 1).reshape(y.shape)
    stone, inside = np.zeros(x.shape, dtype=np.int64), np.zeros(x.shape)
    before = np.array([])
    for r, (bottom, top) in enumerate(zip(bottoms, tops)):
        best = None
        for attempt in range(24):  # the first bond whose joints miss the course below, else the best one
            draw = rolls(seed + 101 * r + 7 * attempt, 64)
            tall = (top - bottom) / 0.3
            steps, total = [], 0.0
            for k in range(1, 60):
                step = (lengths[0] + (lengths[1] - lengths[0]) * draw[k] ** 1.3) * (0.65 + 0.35 * tall)
                steps.append(step)
                total += step
                if total >= wide - lengths[0] * 0.5:
                    break
            joints = np.sort((np.cumsum(steps) / total * wide + draw[0] * wide) % wide)
            if before.size:
                off = np.abs(joints[:, None] - before[None, :])
                clear = np.minimum(off, wide - off).min()
            else:
                clear = 1.0
            if best is None or clear > best[0]:
                best = (clear, joints)
            if clear > 0.07:
                break
        joints = before = best[1]
        here = row == r
        px = x[here] % wide
        k = np.searchsorted(joints, px, side="right")
        left = np.where(k == 0, joints[-1] - wide, joints[k - 1])
        right = np.where(k == len(joints), joints[0] + wide, joints[k % len(joints)])
        dx = np.minimum(px - left, right - px)
        dy = np.minimum(y[here] % high - bottom, top - y[here] % high)
        round_x, round_y = np.maximum(corner - dx, 0), np.maximum(corner - dy, 0)
        inside[here] = np.where((dx < corner) & (dy < corner), corner - np.hypot(round_x, round_y), np.minimum(dx, dy))
        stone[here] = 1000 * (r + 1) + k % len(joints)
    return stone, inside


def rubble(x, y, wide, high, seed, size, flat=1.35):
    """Fieldstones as they were found: a cell for each jittered point, wider than high. Returns (stone, metres inside)."""
    rows = max(2, round(high / (size / math.sqrt(flat))))
    columns = max(2, round(wide / (size * math.sqrt(flat))))
    spots = []
    draw = rolls(seed, rows * columns * 3)
    for r in range(rows):
        for c in range(columns):
            k = (r * columns + c) * 3
            spots.append(((c + 0.5 * (r % 2) + 0.5 + 0.62 * (draw[k] - 0.5)) / columns * wide, (r + 0.5 + 0.62 * (draw[k + 1] - 0.5)) / rows * high, 0.05 * (draw[k + 2] - 0.5)))
    first, second = np.full(x.shape, 1e9, dtype=np.float32), np.full(x.shape, 1e9, dtype=np.float32)
    stone = np.zeros(x.shape, dtype=np.int64)
    ax, ay = (x % wide).astype(np.float32), (y % high).astype(np.float32)
    for index, (sx, sy, grow) in enumerate(spots):
        dx, dy = np.abs(ax - np.float32(sx % wide)), np.abs(ay - np.float32(sy % high))
        dx, dy = np.minimum(dx, np.float32(wide) - dx) / np.float32(flat), np.minimum(dy, np.float32(high) - dy)
        # Between a circle and a square: stones with sides.
        far = np.cbrt(dx * dx * dx + dy * dy * dy) - np.float32(grow)
        nearer = far < first
        second = np.where(nearer, first, np.minimum(second, far))
        stone = np.where(nearer, index + 1, stone)
        first = np.where(nearer, far, first)
    return stone, (second - first) * 0.55


def bricks(x, y, wide, high, seed, length, course):
    """English bond of bricks: a course of stretchers, a course of headers."""
    row = np.floor(y / course).astype(np.int64)
    heads = row % 2 == 1
    size = np.where(heads, length / 2, length)
    along = x / size + np.where(heads, 0.5, 0.0) + np.where(row % 4 == 2, 0.5, 0.0)
    column = np.floor(along)
    count = np.round(wide / size)
    fx = np.minimum(along - column, 1 - (along - column)) * size
    fy = np.minimum(y / course - row, 1 - (y / course - row)) * course
    stone = (row % round(high / course)) * 1000 + (column % count).astype(np.int64) + 1
    return stone, np.minimum(fx, fy), heads


# ---------------------------------------------------------------- a stone's wall: height, colour, roughness

WALL = {
    # Hammer-dressed blocks in uneven courses, pale lime joints.
    "limestone": dict(heights=(0.31, 0.25, 0.36, 0.22, 0.33, 0.28, 0.38, 0.27), lengths=(0.24, 0.74), corner=0.030, joint=0.013, wobble=0.012, proud=0.020, dome=0.016,
                      tones=((0.70, 0.655, 0.565), (0.735, 0.69, 0.60), (0.665, 0.625, 0.55), (0.76, 0.725, 0.645), (0.70, 0.64, 0.53), (0.62, 0.59, 0.535)), mortar=(0.665, 0.63, 0.555), dirt=(0.36, 0.335, 0.285), rough=0.87),
    # Sawn-looking ashlar gone soft: longer blocks, thin joints, eroded beds.
    "sandstone": dict(heights=(0.36, 0.30, 0.34, 0.40, 0.28, 0.38, 0.34), lengths=(0.38, 0.92), corner=0.022, joint=0.009, wobble=0.008, proud=0.013, dome=0.012,
                      tones=((0.665, 0.545, 0.41), (0.70, 0.59, 0.455), (0.625, 0.495, 0.365), (0.71, 0.62, 0.50), (0.64, 0.525, 0.415), (0.585, 0.475, 0.375)), mortar=(0.60, 0.525, 0.425), dirt=(0.33, 0.27, 0.21), rough=0.91),
    # Boulders and fieldstones laid as they fit, in wide joints.
    "granite": dict(size=0.40, joint=0.017, wobble=0.020, proud=0.030, dome=0.030,
                    tones=((0.475, 0.475, 0.47), (0.53, 0.525, 0.51), (0.42, 0.425, 0.435), (0.565, 0.55, 0.52), (0.49, 0.465, 0.44), (0.385, 0.39, 0.40)), mortar=(0.555, 0.535, 0.485), dirt=(0.25, 0.245, 0.235), rough=0.78),
    "brick": dict(length=0.30, course=0.10, joint=0.0085, wobble=0.004, proud=0.007, dome=0.004,
                  tones=((0.545, 0.30, 0.225), (0.505, 0.265, 0.20), (0.585, 0.34, 0.255), (0.46, 0.245, 0.20), (0.56, 0.325, 0.265), (0.60, 0.375, 0.29)), burnt=(0.315, 0.22, 0.21), mortar=(0.625, 0.575, 0.50), dirt=(0.26, 0.20, 0.17), rough=0.88),
}
LICHEN = (0.56, 0.57, 0.45)


def wall_fields(material, wide, high, seed):
    """Height (metres), sRGB colour and roughness of ``wide`` by ``high`` metres of wall, ``FINE`` texels a metre; repeats."""
    look = WALL[material]
    columns, rows = round(wide * FINE), round(high * FINE)
    x, y = np.meshgrid((np.arange(columns) + 0.5) / FINE, (np.arange(rows) + 0.5) / FINE)
    noise = lambda frequency, octaves, k, stretch=(1.0, 1.0): noise_on(x.shape, wide, high, frequency, octaves, seed + k, stretch)
    wx, wy = noise(3.5, 3, 1), noise(3.5, 3, 2)
    px, py = (x + look["wobble"] * wx * 2) % wide, (y + look["wobble"] * wy * 2) % high
    heads = None
    if material == "granite":
        stone, inside = rubble(px, py, wide, high, seed + 5, look["size"])
    elif material == "brick":
        stone, inside, heads = bricks(px, py, wide, high, seed + 5, look["length"], look["course"])
    else:
        stone, inside = coursed(px, py, wide, high, seed + 5, look["heights"], look["lengths"], look["corner"])
    zero = np.zeros_like(stone)
    own = lambda k: H["hashed"](stone, zero + seed, zero + k)
    fine, grain, broad = noise(38.0, 3, 3), noise(11.0, 3, 4), noise(0.8, 3, 5)
    face = smooth(look["joint"] * 0.45, look["joint"] * 1.3, inside + 0.004 * fine)
    soft = smooth(0.0, 0.075 if material != "brick" else 0.02, inside)
    # Each stone stands a little proud or back, leans, and swells to its middle.
    lean = (own(11) - 0.5) * np.sin(2 * math.pi * (px / 1.2)) * 0.006 if material != "brick" else 0.0
    height = look["proud"] * (own(12) - 0.25) + look["dome"] * soft + lean + 0.0045 * grain + 0.0016 * fine
    height = face * height + (1 - face) * (-0.016 + 0.004 * grain + 0.0015 * fine)
    tones = np.array(look["tones"])
    pick = own(13)
    colour = tones[(pick * len(tones)).astype(int) % len(tones)] * (0.93 + 0.14 * own(14))[..., None]
    if material == "sandstone":
        # Bedding: each block was turned its own way in the quarry, and weathers back along its beds.
        bed = np.sin(2 * math.pi * (py / (0.05 + 0.05 * own(15)) + 0.8 * grain + 5 * own(16)))
        colour = mix(colour, np.array(look["dirt"]) * 1.7, 0.16 * np.clip(bed, 0, 1))
        height -= face * 0.0030 * np.clip(bed, 0, 1) ** 2
    if material == "granite":
        crystal, dark = noise(75.0, 1, 21), noise(75.0, 1, 22)
        colour = mix(colour, (0.70, 0.69, 0.67), 0.30 * smooth(0.25, 0.7, crystal))
        colour = mix(colour, (0.20, 0.20, 0.21), 0.30 * smooth(0.3, 0.75, dark))
    if material == "limestone":
        pit = smooth(0.38, 0.75, noise(30.0, 2, 6))
        colour = mix(colour, look["dirt"], 0.22 * pit * face)
        height -= 0.003 * pit * face
    if material == "brick":
        burnt = (own(17) < np.where(heads, 0.22, 0.05)) * face
        colour = mix(colour, look["burnt"], 0.85 * burnt)
        spalled = (own(18) < 0.035) * face
        height -= 0.010 * spalled
        colour = mix(colour, tones[2] * 1.12, 0.6 * spalled)
    colour = colour * (1 + 0.10 * grain + 0.09 * fine)[..., None]
    mortar = np.array(look["mortar"]) * (0.92 + 0.10 * grain + 0.10 * fine)[..., None]
    colour = mix(mortar, colour, face)
    # Weather, slower than the stones: rain-washed and sooty stretches, streaks below the joints, lichen.
    streak = noise(1.0, 3, 7, (5.0, 0.55))
    colour = mix(colour, look["dirt"], np.clip(0.13 * smooth(0.02, 0.55, streak) + 0.13 * smooth(0.05, 0.6, -broad), 0, 0.5))
    colour = colour * (1 + 0.07 * broad)[..., None]
    lichen = smooth(0.24, 0.5, noise(3.2, 4, 8)) * smooth(-0.1, 0.3, broad)
    colour = mix(colour, LICHEN, 0.22 * lichen)
    # The joints' upper edge keeps the dirt.
    colour = mix(colour, look["dirt"], 0.30 * (1 - smooth(0.0, look["joint"] * 2.6, inside)) * face)
    return height, np.clip(colour, 0, 1), np.clip(look["rough"] + 0.05 * grain, 0.05, 1)


def core_fields(material, wide, high, seed):
    """The wall's inside: broken stone in lime mortar, fresh where it broke; does not repeat."""
    look = WALL[material]
    grid = CORE * 4
    x, y = np.meshgrid((np.arange(round(wide * grid)) + 0.5) / grid, (np.arange(round(high * grid)) + 0.5) / grid)
    noise = lambda frequency, octaves, k: noise_on(x.shape, wide, high, frequency, octaves, seed + k, wrap=False)
    stone, inside = rubble((x + 0.03 * noise(5.0, 3, 1)) % wide, (y + 0.03 * noise(5.0, 3, 2)) % high, wide, high, seed, 0.19, 1.25)
    zero = np.zeros_like(stone)
    grain, fine = noise(9.0, 3, 3), noise(34.0, 3, 4)
    small = 0.012 + 0.030 * H["hashed"](stone, zero + seed, zero + 1)
    face = smooth(small * 0.7, small * 1.3, inside + 0.012 * grain)
    tones = np.array(look["tones"])
    tint = tones[(H["hashed"](stone, zero + seed, zero + 2) * len(tones)).astype(int) % len(tones)] * (0.94 + 0.16 * H["hashed"](stone, zero + seed, zero + 3))[..., None]
    lime = np.array((0.68, 0.645, 0.57)) * (0.88 + 0.16 * grain + 0.14 * fine)[..., None]
    colour = mix(lime, tint * (1 + 0.14 * grain + 0.10 * fine)[..., None], face)
    height = 0.035 * face * smooth(0.0, 0.05, inside) + 0.016 * grain + 0.004 * fine
    return height, np.clip(colour, 0, 1), np.full(x.shape, 0.94)


# ---------------------------------------------------------------- maps from a field

def blurred(field, sigma):
    """A Gaussian blur of a field that repeats."""
    fy, fx = np.fft.fftfreq(field.shape[0]), np.fft.rfftfreq(field.shape[1])
    kernel = np.exp(-2 * (math.pi * sigma) ** 2 * (fy[:, None] ** 2 + fx[None, :] ** 2))
    return np.fft.irfft2(np.fft.rfft2(field) * kernel, field.shape)


def lit(height, colour, rough, grid):
    """Slope along and up, occlusion, linear colour, roughness of a height field with ``grid`` texels a metre."""
    along = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * grid / 2
    up = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * grid / 2
    under = np.maximum(blurred(height, 0.012 * grid) - height, 0) * 26 + np.maximum(blurred(height, 0.05 * grid) - height, 0) * 14
    occlusion = np.clip(1 - under, 0.30, 1)
    linear = np.where(colour <= 0.04045, colour / 12.92, ((colour + 0.055) / 1.055) ** 2.4)
    return np.concatenate([np.stack([along, up, occlusion, rough], -1), linear], -1)


def shrunk(values, factor):
    rows, columns, depth = values.shape
    return values.reshape(rows // factor, factor, columns // factor, factor, depth).mean((1, 3))


def window(values, column, row, columns, rows):
    """A window of values that repeat."""
    return values[np.arange(row, row + rows) % values.shape[0]][:, np.arange(column, column + columns) % values.shape[1]]


# ---------------------------------------------------------------- the sheet

FACES = {"+y": ((1, 0, 0), (0, 0, -1), (0, 1, 0)), "-y": ((1, 0, 0), (0, 0, 1), (0, -1, 0)), "-z": ((-1, 0, 0), (0, 1, 0), (0, 0, -1)),
         "+x": ((0, 0, -1), (0, 1, 0), (1, 0, 0)), "-x": ((0, 0, 1), (0, 1, 0), (-1, 0, 0))}
BLEED = 3  # texels an island goes on past its edge


def places():
    """Where each island's own texels start in the sheet (columns, rows from the bottom)."""
    table = {"front": (EDGE, EDGE)}
    y = EDGE + round(COURSES * UNIT * DENSE) + EDGE
    wide, high = round(ARC * ROUND) + 8, round(UNIT * ROUND) + 8
    cells = [(ring, course, cell) for ring in RINGS for course in range(4) for cell in range(2)]
    for index, key in enumerate(cells):
        table[key] = (EDGE + index % 5 * wide, y + index // 5 * high)
    y += math.ceil(len(cells) / 5) * high
    for index in range(2):
        table[("back", index)] = (EDGE + index * (round(COLUMNS * UNIT * BACK) + 10), y)
    y += round(UNIT * BACK) + 8
    x = EDGE
    for face in FACES:
        table[face] = (x, y)
        x += round(2 * UNIT * CORE) + 8
    return table


PLACES = places()


def sheet(material, seed, size):
    """The colour (sRGB), normal (0..1) and ORM maps of a stone's sheet, ``size`` texels square, bottom-up."""
    maps = {kind: np.zeros((SIZE, SIZE, 3), dtype=np.float32) for kind in ("colour", "normal", "orm")}
    maps["normal"][:] = (0.5, 0.5, 1.0)
    maps["orm"][:] = (1.0, 0.9, 0.0)

    def put(place, values, axes):
        """``axes`` are the directions along, up and out in the piece's frame, each a vector or a map of them."""
        along, up, out = (np.asarray(axis, dtype=np.float64) for axis in axes)
        normal = out - along * values[..., :1] - up * values[..., 1:2]
        normal = normal / np.linalg.norm(normal, axis=-1, keepdims=True)
        rows, columns = values.shape[:2]
        x, y = place[0] - BLEED, place[1] - BLEED
        at = (slice(y, y + rows), slice(x, x + columns))
        shown = np.clip(values[..., 4:], 0, 1)
        maps["colour"][at] = np.where(shown <= 0.0031308, shown * 12.92, 1.055 * shown ** (1 / 2.4) - 0.055)
        maps["normal"][at] = normal * 0.5 + 0.5
        maps["orm"][at] = np.stack([values[..., 2], values[..., 3], np.zeros((rows, columns))], -1)

    more = 2 * BLEED
    panel = lit(*wall_fields(material, COLUMNS * UNIT, COURSES * UNIT, seed), FINE)
    dense = shrunk(panel, FINE // DENSE)
    front = window(dense, -BLEED, -BLEED, round((COLUMNS + 1) * UNIT * DENSE) + more, round(COURSES * UNIT * DENSE) + more)
    put(PLACES["front"], front, ((1, 0, 0), (0, 1, 0), (0, 0, 1)))
    half = shrunk(panel, FINE // BACK)
    for index, course in enumerate((1, 3)):
        strip = window(half, -BLEED, round(course * UNIT * BACK) - BLEED, round(COLUMNS * UNIT * BACK) + more, round(UNIT * BACK) + more)
        put(PLACES[("back", index)], strip, FACES["-z"])
    drum = shrunk(lit(*wall_fields(material, 2 * ARC, COURSES * UNIT, seed + 50), FINE), FINE // ROUND)
    cell_wide = round(ARC * ROUND)
    for ring in RINGS:
        for course in range(4):
            for cell in range(2):
                start = cell * cell_wide + (course % 2) * cell_wide // 2
                values = window(drum, start - BLEED, round(course * UNIT * ROUND) - BLEED, cell_wide + more, round(UNIT * ROUND) + more)
                angle = ((np.arange(cell_wide + more) - BLEED + 0.5) / cell_wide - 0.5) * 2 * math.pi / ring
                sin, cos, zero = np.sin(angle), np.cos(angle), np.zeros(len(angle))
                put(PLACES[(ring, course, cell)], values, (np.stack([cos, zero, -sin], -1)[None], (0, 1, 0), np.stack([sin, zero, cos], -1)[None]))
    wide = 2 * UNIT + more / CORE
    for index, face in enumerate(FACES):
        high = wide if face.endswith("y") else UNIT + more / CORE
        put(PLACES[face], shrunk(lit(*core_fields(material, wide, high, seed + 70 + index), CORE * 4), 4), FACES[face])
    if size != SIZE:  # a small atlas, for tests
        step = SIZE // size
        maps = {kind: values.reshape(size, step, size, step, 3).mean((1, 3)) for kind, values in maps.items()}
    return maps


# ---------------------------------------------------------------- texture coordinates, 0..1 over the sheet

def front_uv(x, y, column, course):
    """A point ``x`` metres right of a window's left edge and ``y`` above its foot."""
    at = PLACES["front"]
    return (at[0] + (column * UNIT + x) * DENSE) / SIZE, (at[1] + (course * UNIT + y) * DENSE) / SIZE


def back_uv(x, y, column, index):
    at = PLACES[("back", index)]
    return (at[0] + (column * UNIT + x) * BACK) / SIZE, (at[1] + y * BACK) / SIZE


def round_uv(share, y, ring, course, cell):
    """``share`` 0..1 across the voussoir."""
    at = PLACES[(ring, course, cell)]
    return (at[0] + share * ARC * ROUND) / SIZE, (at[1] + y * ROUND) / SIZE


def core_uv(p, face):
    """A point of a hidden face, in the piece's frame."""
    along, up, _ = FACES[face]
    at = PLACES[face]
    reach = UNIT if face.endswith("y") else UNIT / 2
    u = min(max(sum(a * b for a, b in zip(p, along)), -UNIT), UNIT) + UNIT
    v = min(max(sum(a * b for a, b in zip(p, up)), -reach), reach) + reach
    return (at[0] + u * CORE) / SIZE, (at[1] + v * CORE) / SIZE


# ---------------------------------------------------------------- the blocks that wear it: [(corners, uvs)], in the piece's frame

def dented(corners, face, key, rnd, depth=0.03):
    """A hidden face as a fan round its middle, which has crumbled a little way in."""
    out = FACES[face][2]
    middle = [sum(c[k] for c in corners) / len(corners) - out[k] * depth * rnd(key, face, "dent") for k in range(3)]
    fan = [(corners[k], corners[(k + 1) % len(corners)], middle) for k in range(len(corners))]
    return [(list(triangle), [core_uv(p, face) for p in triangle]) for triangle in fan]


def straight(part, variant, rnd):
    """A stretcher or a header of the wall's bond: its faces flush with its neighbours', its inside rough."""
    header = part == "header"
    half, deep = (UNIT / 2, UNIT) if header else (UNIT, UNIT / 2)
    high = UNIT / 2
    if header:
        index, column = divmod(variant, COLUMNS)
        course = 2 * index + 1
    else:
        course, column = variant // 4, variant % 4 * 2 + (variant // 4) % 2
    key = f"{part}-{variant}"
    front = [(-half, -high, deep), (half, -high, deep), (half, high, deep), (-half, high, deep)]
    faces = [(front, [front_uv(x + half, y + high, column, course) for x, y, _ in front])]
    if header:
        back = [(half, -high, -deep), (-half, -high, -deep), (-half, high, -deep), (half, high, -deep)]
        faces.append((back, [back_uv(half - x, y + high, COLUMNS - 1 - column, index) for x, y, _ in back]))
        back = [back[1], back[0], back[3], back[2]]
    else:
        back = []
        for k, (x, y, _) in enumerate(front):
            pull = lambda axis: 1 - 0.09 * rnd(key, k, axis)
            back.append((x * (1 - (1 - pull(0)) / 2), y * pull(1), -deep + 0.03 * rnd(key, k, 2)))
        faces += dented([back[1], back[0], back[3], back[2]], "-z", key, rnd)
    a, b, c, d = front
    e, f, g, h = back
    for face, corners in (("-y", (e, f, b, a)), ("+x", (b, f, g, c)), ("+y", (d, c, g, h)), ("-x", (e, a, d, h))):
        faces += dented(corners, face, key, rnd)
    return faces


def arc_radius(ring):
    """The circle a round tower is drawn as: between the polygon its blocks make and the one round their corners."""
    return UNIT / math.tan(math.pi / ring) + UNIT + 0.05


def curved(ring, variant, rnd):
    """A round tower's block: its outer face on the tower's circle, so the courses make a drum and not a stack of prisms."""
    course, cell = divmod(variant, 2)
    inner, radius, high = UNIT / math.tan(math.pi / ring), arc_radius(ring), UNIT / 2
    key, segments = f"voussoir-{ring}-{variant}", 4
    angles = [(k / segments * 2 - 1) * math.pi / ring for k in range(segments + 1)]
    foot = [(radius * math.sin(a), -high, radius * math.cos(a) - inner - UNIT / 2) for a in angles]
    head = [(x, high, z) for x, _, z in foot]
    faces = []
    for k in range(segments):
        corners = [foot[k], foot[k + 1], head[k + 1], head[k]]
        uvs = [round_uv(share, y, ring, course, cell) for share, y in ((k / segments, 0), ((k + 1) / segments, 0), ((k + 1) / segments, UNIT), (k / segments, UNIT))]
        faces.append((corners, uvs))
    back = [(x * (1 - 0.04 * rnd(key, x, y)), y * (1 - 0.08 * rnd(key, y, x)), -UNIT / 2 + 0.03 * rnd(key, x, y, 2)) for x, y in ((-UNIT, -high), (UNIT, -high), (UNIT, high), (-UNIT, high))]
    e, f, g, h = back
    faces += dented([f, e, h, g], "-z", key, rnd)
    faces += dented([e, f] + foot[::-1], "-y", key, rnd) + dented(head + [g, h], "+y", key, rnd)
    return faces + dented([foot[-1], f, g, head[-1]], "+x", key, rnd) + dented([e, foot[0], head[0], h], "-x", key, rnd)
