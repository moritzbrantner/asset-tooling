"""Village garden (docs/village-garden.md, asset-tooling#1187): the boundaries a worldgen settlement strings along its
plots' edges. Fences and walls are runs of pieces along a polyline, so every piece here is made to be fitted, not placed
as a composition.

Families (``PIECES``):

- ``fence-rail``: riven oak posts with two split rails mortised through them (a post-and-rail fence);
- ``fence-wattle``: woven hazel hurdles between round stakes;
- ``fence-picket``: a paling of cleft oak pales nailed to two arris rails between posts;
- ``wall-dry``: a free-standing, battered dry-stone wall under upright cope stones ("cock and hen"), with a squared
  end, a corner pier and a gateway between two piers.

Each family has a ``segment`` (tiles and stretches along a run), a ``post`` or ``end`` (closes a run), a ``gate`` and,
for the wall, a ``corner``.

Frame: metres, glTF axes (+Y up), right-handed. A piece runs along +X from its pivot, the origin, on the ground (y = 0)
on the run's centre line (z = 0). A fence piece owns the post at x = 0 and none at x = length: the next piece's post
stands there, and a ``post`` closes the run's last vertex. Wall pieces own no post: segments meet end to end, an
``end`` closes an open end and a ``corner`` pier stands on a vertex where the run turns. Posts, stakes and the wall's
foot run ``BURY`` below the ground, so a piece sheared to the slope (``slope`` in the observations) stays rooted. Show
faces (pales, rails nailed on) face +Z; gates swing towards -Z.

``level`` is ``0`` (the game mesh the build bakes onto), ``1`` or ``2`` (coarser recipe levels, used only to size the
LOD chain), or ``"source"``: the same pieces with finer sections and rings, split and weathered timber and stone relief
on a 2 cm grid, which the build details further (``mesh.high-to-low.source@1``) and bakes onto level 0 in object
space (docs/kit-standard.md#high-to-low).

Materials: ``village-garden-timber`` (a 1024 px atlas: three weathered oak cells cut from Poly Haven's CC0
``old_planks_02`` photograph, hazel bark, woven hazel rods, end grain and iron) and ``village-garden-stone`` (a 2048 px
atlas from Poly Haven's CC0 ``broken_wall`` scan: its rubble face with the joints darkened into the voids of dry
stone, and the scan's stone surface without joints for copes and caps). The scan's height map is the faces' relief.
Both are base colour times ``COLOR_0`` on ``TEXCOORD_0``; the build adds each piece's bake on ``TEXCOORD_1``.

Declared inputs: ``common`` (kit_common.py), ``wood`` (the planks photograph), ``stone`` and ``stoneHeight`` (the
wall scan's colour and displacement). Every variation is a SHA-256 of fixed keys (``rnd``); nothing is random.
"""
import math

import bpy
import numpy as np

RECIPE = "village-garden-v1"
TIMBER = "village-garden-timber"
STONE = "village-garden-stone"
BURY = 0.3            # posts, stakes and the wall's foot below the ground
LEVELS = (0, 1, 2)
INPUTS = {"common", "wood", "stone", "stoneHeight"}

# ---------------------------------------------------------------- the timber atlas (px, top-left origin)
TIMBER_EDGE = 1024
TIMBER_GUTTER = 8
TIMBER_CELLS = {
    "oak-a": (0, 0, 256, 1024), "oak-b": (256, 0, 256, 1024), "oak-c": (512, 0, 256, 1024),
    "hazel": (768, 0, 256, 256), "wattle": (768, 256, 256, 256), "end": (768, 512, 256, 256), "iron": (768, 768, 256, 128),
    "straw": (768, 896, 256, 128),
}
# Metres one cell covers: (across the grain, along it). The oak strips are single boards of the photograph, which
# covers about 2 m (Poly Haven's real-world size); hazel tiles in both directions; a wattle cell is one band of four
# rods across and 0.5 m of their length along.
TIMBER_METRES = {"oak-a": (0.2, 2.0), "oak-b": (0.2, 2.0), "oak-c": (0.2, 2.0), "hazel": (0.12, 0.8), "wattle": (0.16, 0.9),
                 "end": (0.2, 0.2), "iron": (0.3, 0.15), "straw": (0.5, 0.25)}
WATTLE_RODS = 6
# Board columns of the photograph (px of 2048) cut for the oak cells: the middle of three boards, clear of the joints.
OAK_STRIPS = {"oak-a": 330, "oak-b": 1065, "oak-c": 1650}
OAK_STRIP_WIDTH = 200
OAK_GREY = np.array((0.42, 0.39, 0.35))     # weathered (silvered) oak, sRGB, the strips are regraded to it
HAZEL = np.array((0.47, 0.42, 0.35))

# ---------------------------------------------------------------- the stone atlas (px, top-left origin)
STONE_EDGE = 2048
STONE_CELLS = {"rubble": (0, 0, 2048, 1536), "stone": (0, 1536, 1024, 512), "lichen": (1024, 1536, 1024, 512)}
# The scan covers about 2.4 m (its stones are 0.1 to 0.35 m long, as a field wall's are); the rubble cell is its top
# three quarters, tiling along u. The stone cells are 1 m x 0.5 m of surface.
STONE_METRES = {"rubble": (2.4, 1.8), "stone": (1.0, 0.5), "lichen": (1.0, 0.5)}
STONE_TONE = np.array((0.43, 0.42, 0.40))    # the walls' mean colour, sRGB: Greyhaven's grey rock, a little darker
VOID = 0.22          # how dark the joints' voids are, as a share of the stone's colour
RELIEF = {"source": 0.07, 0: 0.05, 1: 0.03, 2: 0.0}   # metres of face relief (peak to peak) by level
FACE_STEP = {"source": 0.015, 0: 0.15, 1: 0.3, 2: 3.0}  # the coarse level: one quad a face
END_GRAIN = np.array((0.62, 0.55, 0.45))
IRON = np.array((0.16, 0.145, 0.13))
STRAW = np.array((0.58, 0.51, 0.37))   # a stack's weathered thatch, sRGB: duller and greyer than fresh straw
OAKS = ("oak-a", "oak-b", "oak-c")

# Vertex tints (sRGB multipliers): damp, greening feet; lighter, drier tops.
WHITE = (1.0, 1.0, 1.0)
DAMP = (0.62, 0.66, 0.54)
DAMP_RISE = 0.35
SUN = (1.06, 1.05, 1.02)

# ---------------------------------------------------------------- sizes (metres)
FENCE = {
    "fence-rail": {"length": 2.4, "height": 1.2, "post": (0.15, 0.13), "rails": (0.42, 0.92), "rail": (0.14, 0.085),
                   "stretch": (0.7, 1.4), "gate": 1.8},
    "fence-wattle": {"length": 1.8, "height": 1.05, "post": (0.06, 0.06), "sails": 9, "sail": 0.018, "bands": 6,
                     "band": 0.026, "weave": 0.026, "stretch": (0.7, 1.4), "gate": 1.0},
    "fence-picket": {"length": 2.0, "height": 1.1, "post": (0.12, 0.11), "rails": (0.3, 0.85), "rail": 0.085,
                     "pale": (0.085, 0.022), "gap": 0.055, "stretch": (0.7, 1.4), "gate": 1.0},
}
WALL = {"length": 2.0, "height": 0.95, "base": 0.62, "top": 0.38, "cope": (0.17, 0.29), "stretch": (0.7, 1.4),
        "end": 0.45, "corner": 0.8, "gate": 2.1, "pier": 0.45, "pierHeight": 1.3}
# How far a sheared piece may climb per metre of run before a run should step instead (rise / run).
MAX_GRADE = {"fence": 0.45, "wall": 0.3}

C = {}
ATLAS = {}  # the stone scan's height (rubble cell), by level: what the wall faces are displaced by


def use_inputs(common):
    C.clear()
    C.update({name: common[name] for name in common["NAMES"]})


def rnd(*keys):
    return C["rnd"]("village-garden", *keys)


def between(lo, hi, *keys):
    return lo + (hi - lo) * rnd(*keys)


def lerp3(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def mul3(a, b):
    return tuple(a[i] * b[i] for i in range(3))


def smoothstep(lo, hi, x):
    t = np.clip((x - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- timber atlas

def periodic(w, h, cx, cy, seed):
    """Smooth value noise over a ``w`` x ``h`` image with ``cx`` x ``cy`` cells; it tiles along both axes."""
    grid = np.random.RandomState(seed).rand(cy, cx)
    def axis(n, c):
        t = (np.arange(n) + 0.5) * c / n
        i0 = np.floor(t).astype(int)
        f = t - i0
        return i0 % c, (i0 + 1) % c, f * f * (3 - 2 * f)
    x0, x1, fx = axis(w, cx)
    y0, y1, fy = axis(h, cy)
    a = grid[np.ix_(y0, x0)] * (1 - fx) + grid[np.ix_(y0, x1)] * fx
    b = grid[np.ix_(y1, x0)] * (1 - fx) + grid[np.ix_(y1, x1)] * fx
    return a * (1 - fy)[:, None] + b * fy[:, None]


def mix(a, b, t):
    return a * (1 - t[..., None]) + b * t[..., None]


def load_pixels(path):
    """An image's pixels, top-down rows, RGB in sRGB (Blender hands back linear values for colour images)."""
    image = bpy.data.images.load(path)
    size = tuple(image.size)
    data = np.array(image.pixels[:], dtype=np.float32).reshape(size[1], size[0], 4)[::-1, :, :3]
    # Byte images hand back their stored (sRGB) values; float images are linear.
    linear = image.is_float
    bpy.data.images.remove(image)
    if linear:
        data = np.where(data <= 0.0031308, data * 12.92, 1.055 * np.power(np.clip(data, 0, 1), 1 / 2.4) - 0.055)
    return data


def box_blur(field, radius):
    """A separable box blur that wraps along both axes."""
    if radius < 1:
        return field
    out = field
    for axis in (0, 1):
        out = sum(np.roll(out, s, axis) for s in range(-radius, radius + 1)) / (2 * radius + 1)
    return out


def oak_cell(photo, name, w, h):
    """One weathered oak board of the photograph, grain along v, regraded to ``OAK_GREY``: the strip divided by its own
    mean colour (keeping its grain, knots and checks) times the palette, slightly desaturated to silvered oak."""
    x0 = OAK_STRIPS[name] - OAK_STRIP_WIDTH // 2
    strip = photo[:, x0:x0 + OAK_STRIP_WIDTH]
    # Resample to the cell (nearest rows and columns of a 2048-row strip onto h x w).
    rows = (np.arange(h) * strip.shape[0] / h).astype(int)
    cols = (np.arange(w) * strip.shape[1] / w).astype(int)
    cell = strip[np.ix_(rows, cols)]
    grey = cell.mean(axis=2, keepdims=True)
    cell = cell * 0.55 + grey * 0.45
    cell = cell / cell.reshape(-1, 3).mean(axis=0) * OAK_GREY
    return np.clip(cell, 0, 1)


def hazel_cell(w, h):
    """Smooth hazel bark: grey-brown with a coppery cast and short pale lenticels across the rods (tiles both ways)."""
    streak = periodic(w, h, 3, 24, 7101)
    mottle = periodic(w, h, 6, 4, 7102)
    fine = periodic(w, h, 40, 160, 7103)
    lent = periodic(w, h, 60, 18, 7104)
    dots = smoothstep(0.72, 0.8, lent) * smoothstep(0.4, 0.6, periodic(w, h, 12, 48, 7105))
    colour = HAZEL * (0.86 + 0.22 * streak)[..., None] * (0.92 + 0.12 * fine)[..., None]
    colour = colour + (mottle - 0.5)[..., None] * np.array((0.06, 0.02, -0.02))
    colour = mix(colour, np.array((0.62, 0.58, 0.50)), dots * 0.7)
    return np.clip(colour, 0, 1)


def wattle_cell(w, h):
    """One band of ``WATTLE_RODS`` hazel rods side by side across u (each rounded, darker where it turns away), the
    dark gaps between them, grain and lenticels along v (the rods' length); tiles along v."""
    bark = hazel_cell(w, h)
    u = (np.arange(w) + 0.5) / w
    wander = (periodic(w, h, 1, 6, 7111) - 0.5) * 0.25
    t = (u[None, :] * WATTLE_RODS + wander) % 1.0
    across = np.abs(t - 0.5) * 2
    shade = np.sqrt(np.clip(1 - across ** 2, 0, 1))
    gap = smoothstep(0.86, 0.97, across)
    rod_tone = 0.86 + 0.2 * periodic(w, h, WATTLE_RODS, 3, 7112)
    colour = bark * (0.55 + 0.45 * shade)[..., None] * rod_tone[..., None]
    return np.clip(colour * (1 - 0.75 * gap)[..., None], 0, 1)


def end_cell(w, h):
    """Weathered end grain: growth rings round an off-centre pith, radial checks."""
    y, x = np.mgrid[0:h, 0:w].astype(float)
    cx, cy = w * 0.38, h * 0.55
    r = np.hypot(x - cx, y - cy) / w
    a = np.arctan2(y - cy, x - cx)
    rings = 0.5 + 0.5 * np.sin(r * 90 + 2.5 * periodic(w, h, 5, 5, 7201))
    check = smoothstep(0.985, 1.0, np.cos(a * 3 + 0.4)) * smoothstep(0.05, 0.25, r)
    colour = END_GRAIN * (0.84 + 0.16 * rings)[..., None] * (1 - 0.55 * check)[..., None]
    return np.clip(colour * (0.9 + 0.15 * periodic(w, h, 8, 8, 7202))[..., None], 0, 1)


def iron_cell(w, h):
    rust = smoothstep(0.55, 0.75, periodic(w, h, 6, 6, 7301))
    colour = IRON * (0.85 + 0.3 * periodic(w, h, 30, 30, 7302))[..., None]
    return np.clip(mix(colour, np.array((0.36, 0.2, 0.11)), rust * 0.6), 0, 1)


def straw_cell(w, h):
    """Combed straw, stems running down v (a stack's thatch, shed downwards), each its own tone and slant, dark
    between them; it tiles seamlessly in both directions, so faces can lay it edge to edge (u and v over 0..1)."""
    rng = np.random.RandomState(7401)
    tone = np.full((h, w), 0.38)
    for _ in range(w * h // 90):
        x, y = rng.rand() * w, rng.rand() * h
        length = int(h * (0.25 + 0.7 * rng.rand()))
        width = 1 + int(rng.rand() * 2.2)
        slant = (rng.rand() - 0.5) * 0.35
        bend = (rng.rand() - 0.5) * 6
        stem = 0.62 + 0.5 * rng.rand()
        t = np.arange(length)
        centre = np.rint(x + slant * t + bend * np.sin(math.pi * t / length)).astype(int)
        row = (int(y) + t) % h
        for j in range(-width, width + 1):
            cover = 1 - abs(j) / (width + 1)
            col = (centre + j) % w
            tone[row, col] = tone[row, col] * (1 - cover) + stem * cover * (0.9 + 0.1 * (j == 0))
    # No broad blotches: a piece lays the cell edge to edge over many faces, so its broad variation is the tint's.
    return np.clip(STRAW * tone[..., None], 0, 1)


def paint_timber(wood_path):
    photo = load_pixels(wood_path)
    edge, gutter = TIMBER_EDGE, TIMBER_GUTTER
    colour = np.zeros((edge, edge, 3))
    for name, (x, y, w, h) in TIMBER_CELLS.items():
        iw, ih = w - 2 * gutter, h - 2 * gutter
        if name in OAKS:
            # The strip tiles along the grain (the photograph is seamless), so only the sides take a gutter.
            pixels = oak_cell(photo, name, iw, h)
            colour[y:y + h, x:x + w] = np.pad(pixels, ((0, 0), (gutter, gutter), (0, 0)), mode="edge")
            continue
        pixels = {"hazel": hazel_cell, "wattle": wattle_cell, "end": end_cell, "iron": iron_cell, "straw": straw_cell}[name](iw, ih)
        colour[y:y + h, x:x + w] = np.pad(pixels, ((gutter, gutter), (gutter, gutter), (0, 0)), mode="wrap")
    return colour


def tinted_material(name, image, roughness):
    """An opaque material: ``image`` times the vertex tint (COLOR_0)."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    node = tree.nodes.new("ShaderNodeTexImage")
    node.image = image
    tint = tree.nodes.new("ShaderNodeVertexColor")
    tint.layer_name = "Col"
    multiply = tree.nodes.new("ShaderNodeMix")
    multiply.data_type = "RGBA"
    multiply.blend_type = "MULTIPLY"
    multiply.inputs[0].default_value = 1.0
    rgba_in = [s for s in multiply.inputs if s.type == "RGBA"]
    tree.links.new(node.outputs["Color"], rgba_in[0])
    tree.links.new(tint.outputs["Color"], rgba_in[1])
    tree.links.new(next(s for s in multiply.outputs if s.type == "RGBA"), bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    return mat


def timber_material(wood_path):
    return bpy.data.materials.get(TIMBER) or tinted_material(TIMBER, C["make_image"](f"{TIMBER}-colour", paint_timber(wood_path), True), 0.88)


def paint_stone(colour_path, height_path):
    """The stone atlas from the wall scan. The rubble cell is the scan's top three quarters, regraded to
    ``STONE_TONE`` (divided by its mean, times the palette), its joints (low in the height map) darkened to
    ``VOID``: a dry wall's gaps are shadow, not the scan's pale mortar. The stone cells keep the scan's detail finer
    than a stone (the colour over its own 24 px blur) on the palette, without joints; ``lichen`` adds pale lichen
    and moss. ``ATLAS`` keeps the rubble cell's height, blurred for each level, for the faces' relief."""
    photo = load_pixels(colour_path)
    height = load_pixels(height_path).mean(axis=2)
    lo, hi = np.percentile(height, (2, 98))
    height = np.clip((height - lo) / (hi - lo), 0, 1)
    edge = STONE_EDGE
    colour = np.zeros((edge, edge, 3))
    x, y, w, h = STONE_CELLS["rubble"]
    face = photo[:h, :w]
    relief = height[:h, :w]
    face = face / face.reshape(-1, 3).mean(axis=0) * STONE_TONE
    joint = smoothstep(0.18, 0.42, relief)
    face = face * (VOID + (1 - VOID) * joint)[..., None]
    colour[y:y + h, x:x + w] = np.clip(face, 0, 1)
    ATLAS.clear()
    for level, radius in (("source", 0), (0, 10), (1, 20), (2, 40)):
        ATLAS[level] = box_blur(relief, radius) if radius else relief
    detail = photo / np.maximum(box_blur(photo, 24), 1e-3)
    for name in ("stone", "lichen"):
        x, y, w, h = STONE_CELLS[name]
        crop = detail[200:200 + h, 300:300 + w] if name == "stone" else detail[900:900 + h, 1000:1000 + w]
        surface = np.clip(STONE_TONE * 1.08 * (0.55 + 0.45 * crop), 0, 1)
        if name == "lichen":
            moss = smoothstep(0.55, 0.7, periodic(w, h, 9, 5, 7401))
            spots = smoothstep(0.7, 0.78, periodic(w, h, 40, 20, 7402))
            surface = mix(surface, np.array((0.37, 0.40, 0.30)), moss * 0.45)
            surface = mix(surface, np.array((0.62, 0.63, 0.56)), spots * 0.35)
        colour[y:y + h, x:x + w] = surface
    return colour


def stone_material(colour_path, height_path):
    existing = bpy.data.materials.get(STONE)
    if existing is not None and ATLAS:
        return existing
    image = C["make_image"](f"{STONE}-colour", paint_stone(colour_path, height_path), True)
    return existing or tinted_material(STONE, image, 0.9)


def stone_uv(cell, u, v):
    """A cell-local (u, v) (v = 1 at the cell's top) as a stone atlas coordinate."""
    x, y, w, h = STONE_CELLS[cell]
    return ((x + u * w) / STONE_EDGE, 1 - (y + (1 - v) * h) / STONE_EDGE)


def stone_relief(level, u, v):
    """The rubble cell's height at (u, v) (u wraps), in [0, 1]."""
    field = ATLAS[level]
    h, w = field.shape
    return float(field[int(np.clip((1 - v) * h, 0, h - 1)), int((u % 1.0) * w) % w])


def timber_uv(cell, u, v):
    """A cell-local (u, v) in [0, 1] (v = 1 at the cell's top) as a timber atlas coordinate, inside the gutters."""
    x, y, w, h = TIMBER_CELLS[cell]
    g = TIMBER_GUTTER
    u = g + u * (w - 2 * g)
    v = (0 if cell in OAKS else g) + v * (h - (0 if cell in OAKS else 2 * g))
    return ((x + u) / TIMBER_EDGE, 1 - (y + h - v) / TIMBER_EDGE)


# ---------------------------------------------------------------- the mesh

class Part:
    """One piece at one level in glTF axes: per-corner UVs and tints, a material per face (0 timber, 1 stone). The
    masonry builders (wall faces, blocks) write into it too."""

    def __init__(self, piece, level):
        self.piece, self.source = piece, level == "source"
        self.level = 0 if self.source else level
        self.points, self.faces, self.uvs, self.tints, self.smooth, self.mats = [], [], [], [], [], []
        self.mat = 0

    def vertex(self, point):
        self.points.append(tuple(float(c) for c in point))
        return len(self.points) - 1

    def face(self, indices, uvs, tints, smooth, outward):
        pts = [np.array(self.points[i]) for i in indices]
        normal = np.zeros(3)
        for i in range(len(pts)):  # Newell's normal: right for any planar or near-planar polygon
            a, b = pts[i], pts[(i + 1) % len(pts)]
            normal += np.array(((a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])))
        if float(np.dot(normal, outward)) < 0:
            indices, uvs, tints = indices[::-1], uvs[::-1], tints[::-1]
        self.faces.append(list(indices))
        self.uvs.extend(uvs)
        self.tints.extend(tints)
        self.smooth.append(smooth)
        self.mats.append(self.mat)

    def triangles(self):
        return sum(len(f) - 2 for f in self.faces)

    def mesh(self, name, collection, materials):
        data = bpy.data.meshes.new(name)
        to_blender = C["to_blender"]
        data.from_pydata([tuple(to_blender(p)) for p in self.points], [], self.faces)
        data.uv_layers.new(name="UVMap")
        data.uv_layers[0].data.foreach_set("uv", np.array(self.uvs, dtype=np.float32).ravel())
        tint = data.color_attributes.new("Col", "FLOAT_COLOR", "CORNER")
        linear = np.array([tuple(C["srgb_to_linear"](min(c, 1.0)) for c in t) + (1.0,) for t in self.tints], dtype=np.float32)
        tint.data.foreach_set("color", linear.ravel())
        data.color_attributes.active_color = tint
        data.color_attributes.render_color_index = 0
        data.polygons.foreach_set("use_smooth", np.array(self.smooth, dtype=bool))
        used = sorted(set(self.mats))
        for index in used:
            data.materials.append(materials[index])
        data.polygons.foreach_set("material_index", np.array([used.index(m) for m in self.mats], dtype=np.int32))
        data.update()
        obj = bpy.data.objects.new(name, data)
        collection.objects.link(obj)
        return obj


def v3(x, y, z):
    return np.array((x, y, z), dtype=float)


def unit(v):
    n = float(np.linalg.norm(v))
    return v / n if n > 1e-9 else v


def perpendicular(t, hint):
    side = hint - t * float(np.dot(hint, t))
    if np.linalg.norm(side) < 1e-6:
        side = np.cross(t, v3(1, 0, 0) if abs(t[0]) < 0.9 else v3(0, 0, 1))
    return unit(side)


def noise1(key, s, scale):
    """Smooth deterministic 1-D noise in [-1, 1] along ``s`` with wavelength ``scale``."""
    t = s / scale
    i = math.floor(t)
    f = t - i
    f = f * f * (3 - 2 * f)
    a, b = rnd(key, "n", i) * 2 - 1, rnd(key, "n", i + 1) * 2 - 1
    return a + (b - a) * f


def ground_tint(y, top, key):
    """Damp and green at the foot (algae), lighter and drier on top, each member its own shade."""
    shade = between(0.86, 1.08, key, "shade")
    t = float(np.clip(1 - (y + 0.05) / DAMP_RISE, 0, 1))
    tint = lerp3(WHITE, DAMP, t * t)
    tint = lerp3(tint, SUN, float(np.clip((y - top + 0.3) / 0.3, 0, 1)))
    return tuple(c * shade for c in tint)


# ---------------------------------------------------------------- sections

def section(kind, w, d, key, source):
    """A cross-section as (across, out) points counter-clockwise round the member's axis, in metres: ``riven`` (a
    cleft oak post: four faces at uneven angles, the arrises worn round), ``half`` (a split rail: one flat face, one
    round), ``round`` (a hazel stake or rod), ``arris`` (a triangular cleft rail), ``board`` (a pale or sawn bar),
    ``sawn`` (a hewn gate bar). Source sections have rounded arrises and more points."""
    pts = []
    if kind == "round":
        n = 10 if source else 5
        for k in range(n):
            a = math.tau * (k + 0.5) / n
            r = 0.5 * w * (1 + (between(-0.06, 0.06, key, "r", k) if source else 0))
            pts.append((r * math.cos(a), r * math.sin(a)))
        return pts
    if kind == "half":
        n = 9 if source else 4
        pts.append((-0.5 * w, 0.0))
        pts.append((0.5 * w, 0.0))
        for k in range(1, n):
            a = math.pi * k / n
            pts.append((0.5 * w * math.cos(a), d * math.sin(a) ** 0.8 * (1 + between(-0.08, 0.08, key, "h", k))))
        return [(x, y - 0.5 * d) for x, y in pts]
    if kind == "arris":
        corners = [(-0.5 * w, -0.29 * w), (0.5 * w, -0.29 * w), (0.0, 0.58 * w)]
    else:
        jitter = {"riven": 0.18, "board": 0.08, "sawn": 0.03}[kind]
        # Four corners at uneven angles (a cleft section is never square), each nudged by its own hash.
        corners = [(-0.5 * w, -0.5 * d), (0.5 * w, -0.5 * d), (0.5 * w, 0.5 * d), (-0.5 * w, 0.5 * d)]
        corners = [(x + between(-jitter, jitter, key, "cx", i) * w * 0.5, y + between(-jitter, jitter, key, "cy", i) * d * 0.5)
                   for i, (x, y) in enumerate(corners)]
    if not source:
        return corners
    # Worn arrises: each corner cut back into a three-point round, each face a little hollow or proud.
    out = []
    n = len(corners)
    wear = {"riven": 0.22, "board": 0.18, "sawn": 0.1, "arris": 0.12}[kind]
    for i in range(n):
        p0, p1, p2 = (np.array(corners[(i + k) % n]) for k in (-1, 0, 1))
        a, b = p1 + (p0 - p1) * wear, p1 + (p2 - p1) * wear
        out += [tuple(a), tuple((a + b) / 2 * 0.55 + p1 * 0.45), tuple(b)]
        mid = (p1 + p2) / 2
        centre = np.zeros(2)
        bow = between(-0.04, 0.03, key, "bow", i) * float(np.linalg.norm(p2 - p1))
        normal = unit(mid - centre) if np.linalg.norm(mid) > 1e-6 else np.zeros(2)
        out.append(tuple(mid + normal * bow))
    return out


# ---------------------------------------------------------------- a timber member swept along its axis

def member(p, centres, sect, cell, key, *, hint=(0, 0, 1), scale=None, caps=("end", "end"), top=None, wobble=0.0,
           grain=None, flat=False):
    """A member along the polyline ``centres`` (glTF points) with the cross-section ``sect`` (``section``'s points),
    ``scale(s)`` its taper along the axis (metres), its local "out" axis turned towards ``hint``. UVs run the cell's
    grain along the member, across it once there and back (mirrored, so the seam never steps), and every face that
    crosses a repeat of the cell is split there. ``caps`` close the ends: ``end`` (end grain), ``slope`` (a post top
    cut to shed rain), ``point`` (a pale or stake point) or ``None`` (hidden in a neighbour). ``top`` is the member's
    highest point, for its tint. Source members wobble (``wobble`` metres of seeded bend) and their sections twist a
    little along the grain."""
    centres = [np.array(c, dtype=float) for c in centres]
    if p.level >= 2:
        coarse_member(p, centres, sect, cell, key, hint, caps, top, flat)
        return
    across, along = TIMBER_METRES[cell]
    v0 = between(0, 1, key, "v0")
    # Insert rings at every repeat of the cell along the member, and on a source every 3 cm.
    lengths = [0.0]
    for a, b in zip(centres, centres[1:]):
        lengths.append(lengths[-1] + float(np.linalg.norm(b - a)))
    total = lengths[-1]
    stops = set(lengths)
    # An oak cell spans the atlas's whole height and its photograph tiles along the grain, so its V runs on past 1 and
    # the sampler's repeat wraps it within the same column: no split. Other cells split at every repeat.
    wraps = cell in OAKS
    k = math.floor(v0 + 1e-9) + 1
    while not wraps and (k - v0) * along < total - 1e-4:
        stops.add((k - v0) * along)
        k += 1
    if p.source:
        steps = max(1, int(total / 0.03))
        stops.update(total * i / steps for i in range(steps + 1))
    stops = sorted(s for s in stops if 0 <= s <= total + 1e-9)
    # Drop near-duplicate stops (they would make slivers).
    merged = [stops[0]]
    for s in stops[1:]:
        if s - merged[-1] > 0.004:
            merged.append(s)
    merged[-1] = total
    def at(s):
        i = max(0, min(len(lengths) - 2, int(np.searchsorted(lengths, s, side="right") - 1)))
        t = 0.0 if lengths[i + 1] == lengths[i] else (s - lengths[i]) / (lengths[i + 1] - lengths[i])
        point = centres[i] + (centres[i + 1] - centres[i]) * t
        return point, unit(centres[i + 1] - centres[i])
    rings = []
    hint = np.array(hint, dtype=float)
    top_y = top if top is not None else max(c[1] for c in centres)
    for s in merged:
        point, tangent = at(s)
        out = perpendicular(tangent, hint)
        side = np.cross(out, tangent)
        f = scale(s) if scale else 1.0
        if p.source and wobble:
            point = point + side * wobble * noise1((key, "wx"), s, 0.6) + out * wobble * noise1((key, "wy"), s, 0.7)
        twist = 0.06 * noise1((key, "tw"), s, 0.9) if p.source else 0.0
        ring = []
        for j, (x, y) in enumerate(sect):
            c, sn = math.cos(twist), math.sin(twist)
            x, y = x * c - y * sn, x * sn + y * c
            grow = 1.0
            if p.source:
                # Checks and splits along the grain: a narrow dip that wanders round the member.
                grow += 0.035 * noise1((key, "g", j), s, 0.25) + 0.015 * noise1((key, "f", j), s, 0.07)
            ring.append(point + side * x * f * grow + out * y * f * grow)
        rings.append((s, ring))
    n = len(sect)
    perimeter = [0.0]
    ring0 = rings[0][1]
    for j in range(n):
        perimeter.append(perimeter[-1] + float(np.linalg.norm(ring0[(j + 1) % n] - ring0[j])))
    full = perimeter[-1]
    span = min(1.0, (full / 2) / across)
    u_shift = between(0, 1 - span, key, "u")
    def u_of(j):
        t = perimeter[j] / full
        return u_shift + span * (2 * t if t <= 0.5 else 2 * (1 - t))
    ids = [[p.vertex(pt) for pt in ring] for _, ring in rings]
    centre_axis = lambda r, j: rings[r][1][j] - (sum(rings[r][1]) / n)
    for r in range(len(rings) - 1):
        s_a, s_b = rings[r][0], rings[r + 1][0]
        rep = 0 if wraps else math.floor((s_a + s_b) / 2 / along + v0)
        va, vb = s_a / along + v0 - rep, s_b / along + v0 - rep
        for j in range(n):
            jj = (j + 1) % n
            corners = [(r, j), (r, jj), (r + 1, jj), (r + 1, j)]
            uj, ujj = u_of(j), u_of(j + 1)
            uvs = [timber_uv(cell, uj, va), timber_uv(cell, ujj, va), timber_uv(cell, ujj, vb), timber_uv(cell, uj, vb)]
            tints = [ground_tint(rings[a][1][b][1], top_y, key) for a, b in corners]
            outward = centre_axis(r, j) + centre_axis(r, jj)
            p.face([ids[a][b] for a, b in corners], uvs, tints, True, outward)
    for end, cap in ((0, caps[0]), (len(rings) - 1, caps[1])):
        if cap is None:
            continue
        ring = rings[end][1]
        centre = sum(ring) / n
        point, tangent = at(rings[end][0])
        outward = -tangent if end == 0 else tangent
        tints = [ground_tint(pt[1], top_y, key) for pt in ring]
        if cap == "end":
            uvs = [end_uv(pt - centre, tangent, hint, key) for pt in ring]
            p.face(ids[end], uvs, tints, False, outward)
            continue
        # ``slope`` and ``point``: an apex above the ring, the ring fanned up to it (a cleft point or a weathered top
        # cut to one side); the faces take the oak cell, grain running up to the tip.
        rise = {"slope": 0.06, "point": 0.11}[cap] * (1 if end else -1)
        lean = np.array((between(-0.4, 0.4, key, "ax"), 0.0, between(-0.4, 0.4, key, "az"))) * (0.03 if cap == "slope" else 0.012)
        apex = centre + outward * abs(rise) + lean
        apex_id = p.vertex(apex)
        rep = 0 if wraps else math.floor(rings[end][0] / along + v0)
        v_end = rings[end][0] / along + v0 - rep
        v_tip = v_end + abs(rise) / along * (1 if end else -1)
        for j in range(n):
            jj = (j + 1) % n
            uvs = [timber_uv(cell, u_of(j), v_end), timber_uv(cell, u_of(j + 1), v_end),
                   timber_uv(cell, (u_of(j) + u_of(j + 1)) / 2, v_tip if wraps else min(max(v_tip, 0.0), 1.0))]
            face_out = (ring[j] + ring[jj]) / 2 - centre + outward * 0.05
            p.face([ids[end][j], ids[end][jj], apex_id], uvs, [tints[j], tints[jj], ground_tint(apex[1], top_y, key)], False, face_out)


CAP_RISE = {"slope": 0.06, "point": 0.11}


def coarse_member(p, centres, sect, cell, key, hint, caps, top, flat=False):
    """A member on the coarse level, the far end of a piece's LOD chain: straight from its first centre to its last,
    run on to where its pointed or sloped top ended so it keeps its height, and no caps. A board (its section under a
    third as deep as it is wide) is one plane drawn from both sides, four triangles; anything stouter a three-sided
    prism over the section's extent, six."""
    a, b = np.array(centres[0], dtype=float), np.array(centres[-1], dtype=float)
    tangent = unit(b - a)
    if caps[0] in CAP_RISE:
        a = a - tangent * CAP_RISE[caps[0]]
    if caps[1] in CAP_RISE:
        b = b + tangent * CAP_RISE[caps[1]]
    out = perpendicular(tangent, np.array(hint, dtype=float))
    side = np.cross(out, tangent)
    xs, ys = [x for x, _ in sect], [y for _, y in sect]
    cx, cy, w, d = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2, max(xs) - min(xs), max(ys) - min(ys)
    centre = side * cx + out * cy
    top_y = top if top is not None else max(a[1], b[1])
    length = float(np.linalg.norm(b - a))
    along = TIMBER_METRES[cell][1]
    def quad(points, normal, us):
        ids = [p.vertex(q) for q in points]
        uvs = [timber_uv(cell, us[0], 0.0), timber_uv(cell, us[1], 0.0), timber_uv(cell, us[1], length / along), timber_uv(cell, us[0], length / along)]
        p.face(ids, uvs, [ground_tint(q[1], top_y, key) for q in points], True, normal)
    # Each coarse member keeps the section's mean width over every direction (Cauchy: perimeter / pi), so at its
    # switch, where members are a pixel wide, it covers about the pixels the full member covered.
    if flat or d < w / 3 or w < d / 3:
        # A board (or ``flat``): one plane across its wide side, from both sides, as wide as the section's perimeter / 2.
        across = (w + d) / 2
        wide = side * across if w >= d else out * across
        normal = out if w >= d else side
        plane = [a + centre - wide, a + centre + wide, b + centre + wide, b + centre - wide]
        quad(plane, normal, (0.1, 0.9))
        quad(plane, -normal, (0.1, 0.9))
        return
    grow = 2 * (w + d) / (w + 2 * math.hypot(w / 2, d))
    w, d = w * grow, d * grow
    corners = [side * (-w / 2) + out * (-d / 3), side * (w / 2) + out * (-d / 3), out * (2 * d / 3)]
    for j in range(3):
        c0, c1 = corners[j], corners[(j + 1) % 3]
        mid = (c0 + c1) / 2
        quad([a + centre + c0, a + centre + c1, b + centre + c1, b + centre + c0], mid, (0.1 + 0.27 * j, 0.37 + 0.27 * j))


def end_uv(offset, tangent, hint, key):
    out = perpendicular(tangent, np.array(hint, dtype=float))
    side = np.cross(out, tangent)
    across = TIMBER_METRES["end"][0]
    return timber_uv("end", float(np.clip(0.5 + float(np.dot(offset, side)) / across, 0, 1)),
                     float(np.clip(0.5 + float(np.dot(offset, out)) / across, 0, 1)))


def oak(key):
    return OAKS[int(rnd(key, "cell") * 3) % 3]


# ---------------------------------------------------------------- fence parts

def post(p, x, spec, key, height=None, kind="riven"):
    """A post at (x, 0, 0) from ``BURY`` below the ground to ``height``, leaning a little, its top cut to shed rain."""
    w, d = spec["post"]
    height = height or spec["height"]
    lean = (between(-0.012, 0.012, key, "lx"), between(-0.012, 0.012, key, "lz"))
    rings = 5 if p.level == 0 else 3
    ys = [-BURY + (height + BURY) * i / rings for i in range(rings + 1)]
    centres = [v3(x + lean[0] * (y + BURY), y, lean[1] * (y + BURY)) for y in ys]
    sect = section(kind, w, d, key, p.source)
    taper = lambda s: 1.0 - 0.06 * s / (height + BURY)
    member(p, centres, sect, oak(key), key, hint=(0, 0, 1), scale=taper, caps=("end", "slope" if kind != "round" else "point"),
           top=height, wobble=0.004)


def stake(p, x, spec, key, height=None):
    w = spec["post"][0]
    height = height or spec["height"] + 0.05
    centres = [v3(x, -BURY, 0), v3(x + between(-0.01, 0.01, key, "lx"), height, between(-0.01, 0.01, key, "lz"))]
    if p.level == 0 or p.source:
        centres.insert(1, (centres[0] + centres[1]) / 2)
    member(p, centres, section("round", w, w, key, p.source), "hazel", key, caps=("end", "end"), top=height, wobble=0.006, flat=True)


def rail(p, x0, x1, y, spec, key, kind="half", face=0.0):
    """A rail from x0 to x1 at height y, sagging and wandering a little, its ends tapered into the posts' mortises."""
    w, d = (spec["rail"], spec["rail"] * 0.62) if not isinstance(spec["rail"], tuple) else spec["rail"]
    segments = 6 if p.level == 0 else 3
    sag = between(0.006, 0.018, key, "sag")
    centres = []
    for i in range(segments + 1):
        t = i / segments
        x = x0 + (x1 - x0) * t
        centres.append(v3(x, y - sag * math.sin(math.pi * t) + between(-0.008, 0.008, key, "y", i) * (0 < i < segments),
                          face + between(-0.006, 0.006, key, "z", i) * (0 < i < segments)))
    length = x1 - x0
    taper = lambda s: 1.0 - 0.3 * max(0.0, 1 - min(s, length - s) / 0.14)
    member(p, centres, section(kind, w, d, key, p.source), oak(key), key, hint=(0, 1, 0), scale=taper, caps=("end", "end"),
           top=y, wobble=0.008)


def pale(p, x, spec, key, top, face, bottom=0.05):
    """A cleft pale nailed upright on the rails' show face (+Z): uneven width, a cleft point."""
    w, d = spec["pale"]
    w *= between(0.72, 1.25, key, "w")
    top += between(-0.06, 0.05, key, "t")
    lean = between(-0.03, 0.03, key, "lean")
    ys = [bottom, top - 0.09] if p.level else [bottom, (bottom + top) / 2, top - 0.09]
    centres = [v3(x + lean * (y - bottom), y, face + d / 2) for y in ys]
    member(p, centres, section("board", w, d, key, p.source), oak(key), key, hint=(0, 0, 1), caps=("end", "point"), top=top)


def hinge(p, x, y, z, length, key, toward=1.0):
    """A wrought strap hinge on a gate bar, its knuckle on the hanging post (none on the coarse level)."""
    p.mat = 0
    if p.level >= 2:
        return
    centres = [v3(x, y, z), v3(x + toward * length, y, z)]
    taper = lambda s: 1.0 - 0.5 * s / length
    member(p, centres, section("sawn", 0.045, 0.008, key, p.source), "iron", key, hint=(0, 0, 1), scale=taper, caps=("end", "end"), top=y)


# ---------------------------------------------------------------- fences

def fence_rail(p, length, spec, key, gate=False):
    post(p, 0.0, spec, (key, "post"))
    half = spec["post"][0] / 2
    if not gate:
        for i, y in enumerate(spec["rails"]):
            rail(p, -half * 0.3, length + half * 0.3, y + between(-0.02, 0.02, key, "ry", i), spec, (key, "rail", i))
        return
    # A ledged and braced field gate hung on the post: heel and head stiles, four bars, a brace rising from the heel's
    # foot to the head (it works in compression), strap hinges on the top and bottom bars.
    gap, leaf = 0.03, length - 2 * half - 0.06
    x0, x1 = half + gap, half + gap + leaf
    base, top = 0.1, spec["height"] - 0.1
    z = 0.0
    for name, x in (("heel", x0 + 0.04), ("head", x1 - 0.035)):
        member(p, [v3(x, base, z), v3(x, (base + top) / 2, z), v3(x, top + 0.03, z)], section("sawn", 0.075, 0.065, (key, name), p.source),
               oak((key, name)), (key, name), hint=(0, 0, 1), caps=("end", "end"), top=top)
    bars = [base + 0.05, base + (top - base) * 0.36, base + (top - base) * 0.66, top - 0.02]
    for i, y in enumerate(bars):
        member(p, [v3(x0, y, z), v3((x0 + x1) / 2, y + 0.004, z), v3(x1, y, z)], section("sawn", 0.085, 0.04, (key, "bar", i), p.source),
               oak((key, "bar", i)), (key, "bar", i), hint=(0, 1, 0), caps=("end", "end"), top=y)
    member(p, [v3(x0 + 0.08, bars[0] + 0.02, z - 0.035), v3(x1 - 0.1, bars[-1] - 0.03, z - 0.035)], section("sawn", 0.075, 0.035, (key, "brace"), p.source),
           oak((key, "brace")), (key, "brace"), hint=(0, 0, 1), caps=("end", "end"), top=top)
    for i, y in enumerate((bars[0], bars[-1])):
        hinge(p, x0 - 0.02, y, z + 0.025, 0.38, (key, "hinge", i))


def fence_wattle(p, length, spec, key, gate=False):
    """A hurdle: upright sails with rods woven through them in alternating bands, the rods twisted back round the
    end sails, lashed to a stake at the pivot."""
    stake(p, 0.0, spec, (key, "stake"), height=spec["height"] + (0.08 if gate else 0.05))
    x0, x1 = 0.05, length - 0.03 if not gate else length - 0.06
    height = spec["height"] if not gate else spec["height"] - 0.05
    sails = spec["sails"] if not gate else 6
    xs = [x0 + (x1 - x0) * i / (sails - 1) for i in range(sails)]
    bottom, top = 0.06, height
    # The sails: thicker at the ends, pushed into the ground, their tops trimmed.
    for i, x in enumerate(xs):
        r = spec["sail"] * (1.35 if i in (0, sails - 1) else 1.0)
        reach = top + between(0.02, 0.07, key, "st", i)
        centres = [v3(x, -0.18, 0), v3(x + between(-0.006, 0.006, key, "sx", i), reach, 0)]
        if p.level == 0 or p.source:
            centres.insert(1, (centres[0] + centres[1]) / 2)
        member(p, centres, section("round", r * 2, r * 2, (key, "sail", i), p.source), "hazel", (key, "sail", i), caps=("end", "end"), top=reach, flat=True)
    bands = spec["bands"] if not gate else 5
    band_h = (top - bottom) / bands
    if p.source:
        weave_rods(p, xs, bottom, top, bands, spec, key)
        return
    coarse = p.level >= 2
    if coarse:
        # The coarse level: one flat panel the hurdle's height, unwoven.
        bands, band_h = 1, top - bottom
    # The game mesh: each band of four or five rods is one woven strip, front, back and top, weaving in and out of
    # the sails (opposite in neighbouring bands); the bake carries the rods.
    per_bay = 1  # straight between the sails; the bake carries the curve
    xs_band = [xs[0], xs[-1]] if coarse else xs
    for b in range(bands):
        y0, y1 = bottom + band_h * b, bottom + band_h * (b + 1)
        samples = []
        for i in range(len(xs_band) - 1):
            for k in range(per_bay):
                samples.append(xs_band[i] + (xs_band[i + 1] - xs_band[i]) * k / per_bay)
        samples.append(xs[-1])
        # Split at every repeat of the wattle cell along the rods, so no face samples past its cell.
        repeat = TIMBER_METRES["wattle"][1]
        if not coarse:
            samples = sorted(set(samples) | {repeat * k for k in range(1, int(xs[-1] / repeat) + 1) if xs[0] < repeat * k < xs[-1]})
        def weave(x, b=b):
            if coarse:
                return 0.0
            phase = (x - xs[0]) / (xs[1] - xs[0])
            return spec["weave"] * math.cos(math.pi * (phase + b))
        half = spec["band"] / 2 + (spec["weave"] if coarse else 0.0)  # the coarse panel keeps the weave's depth
        cell = "wattle"
        rep_len = TIMBER_METRES[cell][1]
        for side in (1, -1):
            for i in range(len(samples) - 1):
                xa, xb = samples[i], samples[i + 1]
                za, zb = weave(xa) + side * half, weave(xb) + side * half
                corners = [v3(xa, y0, za), v3(xb, y0, zb), v3(xb, y1, zb), v3(xa, y1, za)]
                ids = [p.vertex(c) for c in corners]
                rep = math.floor((xa + xb) / 2 / rep_len)
                ua, ub = xa / rep_len - rep, xb / rep_len - rep
                uvs = [timber_uv(cell, 0.05, ua), timber_uv(cell, 0.05, ub), timber_uv(cell, 0.95, ub), timber_uv(cell, 0.95, ua)]
                tints = [ground_tint(c[1], top, (key, "band", b)) for c in corners]
                p.face(ids, uvs, tints, True, v3(0, 0, side))
            # The band's top (and the lowest band's underside): closes the steps where the weave changes sides.
        for i in range(len(samples) - 1):
            xa, xb = samples[i], samples[i + 1]
            for y, up in ((y1, 1),) + (((y0, -1),) if b == 0 else ()):
                corners = [v3(xa, y, weave(xa) + half), v3(xb, y, weave(xb) + half), v3(xb, y, weave(xb) - half), v3(xa, y, weave(xa) - half)]
                ids = [p.vertex(c) for c in corners]
                rep = math.floor((xa + xb) / 2 / rep_len)
                uvs = [timber_uv(cell, 0.0, xa / rep_len - rep), timber_uv(cell, 0.0, xb / rep_len - rep),
                       timber_uv(cell, 0.3, xb / rep_len - rep), timber_uv(cell, 0.3, xa / rep_len - rep)]
                p.face(ids, uvs, [ground_tint(y, top, (key, "band", b))] * 4, False, v3(0, up, 0))
        for x, out in ((xs[0], -1), (xs[-1], 1)):
            corners = [v3(x, y0, weave(x) - half), v3(x, y0, weave(x) + half), v3(x, y1, weave(x) + half), v3(x, y1, weave(x) - half)]
            ids = [p.vertex(c) for c in corners]
            uvs = [timber_uv(cell, 0.0, 0.0), timber_uv(cell, 0.2, 0.0), timber_uv(cell, 0.2, 0.3), timber_uv(cell, 0.0, 0.3)]
            p.face(ids, uvs, [ground_tint(c[1], top, (key, "end", b)) for c in corners], False, v3(out, 0, 0))


def weave_rods(p, xs, bottom, top, bands, spec, key):
    """The source's rods: four or five a band, each its own wandering, slightly tapering rod woven round the sails,
    bent back at the end sails."""
    band_h = (top - bottom) / bands
    spacing = xs[1] - xs[0]
    for b in range(bands):
        count = 5 if rnd(key, "count", b) < 0.5 else 4
        for r in range(count):
            y = bottom + band_h * (b + (r + 0.5) / count)
            radius = band_h / count * 0.5 * between(0.85, 1.05, key, "rr", b, r)
            steps = int((xs[-1] - xs[0]) / 0.03)
            centres = []
            for i in range(steps + 1):
                x = xs[0] + (xs[-1] - xs[0]) * i / steps
                phase = (x - xs[0]) / spacing
                z = (spec["weave"] + 0.004 * noise1((key, "wz", b, r), x, 0.3)) * math.cos(math.pi * (phase + b))
                centres.append(v3(x, y + 0.006 * noise1((key, "wy", b, r), x, 0.5), z))
            member(p, centres, section("round", radius * 2, radius * 2, (key, "rod", b, r), True), "hazel", (key, "rod", b, r),
                   hint=(0, 1, 0), caps=("end", "end"), top=top)


def fence_picket(p, length, spec, key, gate=False):
    post(p, 0.0, spec, (key, "post"))
    half = spec["post"][0] / 2
    rail_w = spec["rail"]
    face = 0.5 * spec["post"][1]
    if not gate:
        # The coarse level keeps the pales (each one plane) and drops the rails they hide.
        for i, y in enumerate(spec["rails"] if p.level < 2 else ()):
            rail(p, -half * 0.3, length + half * 0.3, y, {"rail": (rail_w, rail_w)}, (key, "rail", i), kind="arris", face=face - 0.25 * rail_w)
        x, i = half + 0.04, 0
        pitch = spec["pale"][0] + spec["gap"]
        count = max(1, int((length - half * 2 - 0.04) / pitch))
        pitch = (length - 2 * half - 0.06) / count
        for i in range(count):
            x = half + 0.03 + pitch * (i + 0.5)
            pale(p, x, spec, (key, "pale", i), spec["height"] - 0.04 * math.sin(math.pi * (i + 0.5) / count), face + 0.2 * rail_w)
        return
    # A ledged and braced wicket: pales on two ledges and a brace behind them (-Z), strap hinges on the ledges.
    x0, x1 = half + 0.03, length - 0.05
    ledges = (0.22, 0.86)
    z_ledge = 0.0
    for i, y in enumerate(ledges):
        member(p, [v3(x0, y, z_ledge), v3(x1, y, z_ledge)], section("sawn", 0.09, 0.028, (key, "ledge", i), p.source), oak((key, "ledge", i)), (key, "ledge", i),
               hint=(0, 1, 0), caps=("end", "end"), top=y)
    member(p, [v3(x0 + 0.06, ledges[0] + 0.04, z_ledge), v3(x1 - 0.06, ledges[1] - 0.04, z_ledge)], section("sawn", 0.08, 0.026, (key, "brace"), p.source),
           oak((key, "brace")), (key, "brace"), hint=(0, 0, 1), caps=("end", "end"), top=ledges[1])
    count = 6
    pitch = (x1 - x0) / count
    for i in range(count):
        pale(p, x0 + pitch * (i + 0.5), spec, (key, "pale", i), spec["height"] - 0.05, z_ledge + 0.014, bottom=0.12)
    for i, y in enumerate(ledges):
        hinge(p, x0 - 0.02, y, z_ledge + 0.04, 0.34, (key, "hinge", i))


# ---------------------------------------------------------------- the dry-stone wall

def batter():
    """How far each face leans in per metre of height (the wall is ``base`` wide at the ground, ``top`` under its
    copes): about 1 in 8, a field wall's batter."""
    return (WALL["base"] - WALL["top"]) / 2 / WALL["height"]


def rubble_face(p, key, plan, length, top, bottom, u0, tint_top):
    """One battered rubble face: ``plan(s, y)`` gives the face's point (x, z) and outward normal at ``s`` metres along it
    (0..``length``) and height ``y``. The grid is displaced along the normal by the scan's height (blurred for the
    level), fading to nothing within 0.1 m of either end, so faces meet in a clean arris and segments meet flush.
    Columns split at every repeat of the rubble cell, which starts ``u0`` of a repeat along."""
    level = "source" if p.source else p.level
    step, amplitude = FACE_STEP[level], RELIEF[level]
    repeat, tall = STONE_METRES["rubble"]
    count = max(1, int(round(length / step)))
    cuts = [length * i / count for i in range(count + 1)]
    k = math.floor(u0) + 1
    while (k - u0) * repeat < length - 1e-4:
        cuts.append((k - u0) * repeat)
        k += 1
    columns = sorted(set(round(c, 6) for c in cuts))
    rows = max(1, int(math.ceil((top - bottom) / step - 1e-6)))
    heights = [top - (top - bottom) * j / rows for j in range(rows + 1)]
    def position(s, y):
        xz, normal = plan(s, y)
        fade = float(np.clip(min(s, length - s) / 0.1, 0, 1))
        v = 1 - (top - y) / tall
        bump = amplitude * (stone_relief(level, u0 + s / repeat, v) - 0.55) * fade if amplitude else 0.0
        return v3(xz[0] + normal[0] * bump, y, xz[1] + normal[1] * bump), normal
    grid = [[position(s, y) for s in columns] for y in heights]
    ids = [[p.vertex(point) for point, _ in row] for row in grid]
    for j in range(rows):
        for i in range(len(columns) - 1):
            rep = math.floor(u0 + (columns[i] + columns[i + 1]) / 2 / repeat)
            corners = [(j, i), (j, i + 1), (j + 1, i + 1), (j + 1, i)]
            uvs = [stone_uv("rubble", u0 + columns[b] / repeat - rep, 1 - (top - heights[a]) / tall) for a, b in corners]
            tints = [ground_tint(heights[a], tint_top, (key, "tone")) for a, b in corners]
            normal = grid[j][i][1]
            p.face([ids[a][b] for a, b in corners], uvs, tints, True, v3(normal[0], 0, normal[1]))


def rubble_box(p, x0, x1, key, *, top, half_top, lean, ends=(None, None)):
    """The battered body between x0 and x1, from ``top`` down to ``BURY`` below the ground: its two sides
    (``half_top`` either side of the centre line at the top, leaning out by ``lean`` per metre down) and, where
    ``ends`` names a lean, a battered end face; an end without one is open (a segment's, met by its neighbour). A
    hearting course closes the top under the copes."""
    p.mat = 1
    bottom = -BURY
    half = lambda y: half_top + lean * (top - y)
    e0 = (lambda y: ends[0] * (top - y)) if ends[0] is not None else (lambda y: 0.0)
    e1 = (lambda y: ends[1] * (top - y)) if ends[1] is not None else (lambda y: 0.0)
    span = x1 - x0
    def side(sign):
        def plan(s, y):
            a, b = x0 - e0(y), x1 + e1(y)
            t = s / span
            x = a + (b - a) * (t if sign > 0 else 1 - t)
            return (x, sign * half(y)), (0.0, float(sign))
        return plan
    shift = between(0, 1, key, "u0")
    rubble_face(p, (key, "front"), side(1), span, top, bottom, shift, top)
    rubble_face(p, (key, "back"), side(-1), span, top, bottom, (shift + 0.43) % 1.0, top)
    width = 2 * half_top
    for index, (x_end, e, sign) in enumerate(((x0, e0, -1), (x1, e1, 1))):
        if ends[index] is None:
            continue
        def plan(s, y, x_end=x_end, e=e, sign=sign):
            h = half(y)
            z = (-h + 2 * h * s / width) * (1 if sign < 0 else -1)
            return (x_end + sign * e(y), z), (float(sign), 0.0)
        rubble_face(p, (key, "end", index), plan, width, top, bottom, between(0, 1, key, "eu", index), top)
    ids = [p.vertex(v3(x0, top, -half_top)), p.vertex(v3(x1, top, -half_top)), p.vertex(v3(x1, top, half_top)), p.vertex(v3(x0, top, half_top))]
    uvs = [stone_uv("stone", 0, 0), stone_uv("stone", min(1, span), 0), stone_uv("stone", min(1, span), 0.7), stone_uv("stone", 0, 0.7)]
    p.face(ids, uvs, [(0.7, 0.7, 0.68)] * 4, False, v3(0, 1, 0))


def slab_stone(p, xa, xb, width, base, tall, key, lean=0.0, cell="stone", cross=True):
    """A rough slab: a prism over its jittered plan from ``base``, its top three heights across the wall (``cross``:
    an upright cope stone, its crest uneven) or along it. Box-projected into a stone cell."""
    p.mat = 1
    zs = (-width / 2, between(-0.06, 0.06, key, "zm") * width, width / 2)
    jitter = lambda *k: between(-0.012, 0.012, key, *k)
    bottom = [v3(xa + jitter("b", 0), base, zs[0] + jitter("bz", 0)), v3(xb + jitter("b", 1), base, zs[0] + jitter("bz", 1)),
              v3(xb + jitter("b", 2), base, zs[2] + jitter("bz", 2)), v3(xa + jitter("b", 3), base, zs[2] + jitter("bz", 3))]
    crest = [tall * between(0.78, 0.98, key, "c", 0), tall * between(0.95, 1.08, key, "c", 1), tall * between(0.74, 0.96, key, "c", 2)]
    if not cross:
        crest = [tall * between(0.85, 0.95, key, "c", 0), tall, tall * between(0.85, 0.95, key, "c", 2)]
    inset = (xb - xa) * 0.08
    ta = [v3(xa + inset + lean + jitter("ta", i), base + crest[i], zs[i] * 0.97) for i in range(3)]
    tb = [v3(xb - inset + lean + jitter("tb", i), base + crest[i] + jitter("th", i), zs[i] * 0.97) for i in range(3)]
    ids = [p.vertex(q) for q in bottom + ta + tb]
    b0, b1, b2, b3, a0, a1, a2, c0, c1, c2 = ids
    shift = (between(0, 0.4, key, "su"), between(0, 0.3, key, "sv"))
    def uv(index, axes):
        q = (bottom + ta + tb)[index]
        a, b = axes
        return stone_uv(cell, min(shift[0] + (q[a] - xa + 0.5) * 0.6, 1.0), min(shift[1] + (q[b] - base) * 1.2, 1.0))
    tint = lerp3(WHITE, (0.9, 0.92, 0.86), rnd(key, "tone"))
    faces = [([b0, b3, a2, a1, a0], (2, 1), (-1, 0, 0)), ([b1, b2, c2, c1, c0], (2, 1), (1, 0, 0)),
             ([b0, b1, c0, a0], (0, 1), (0, 0, -1)), ([b3, b2, c2, a2], (0, 1), (0, 0, 1)),
             ([a0, c0, c1, a1], (0, 2), (0, 1, 0)), ([a1, c1, c2, a2], (0, 2), (0, 1, 0))]
    for face, axes, out in faces:
        p.face(face, [uv(ids.index(i), axes) for i in face], [tint] * len(face), False, v3(*out))


def copes(p, x0, x1, key, base):
    """Cope stones on edge along the top, "cock and hen": thin slabs stood across the wall, alternately taller and
    shorter, each leaning a little, a little wider than the top; one in three greened with lichen."""
    x, i = x0, 0
    width = WALL["top"] + 0.05
    if p.level >= 2:
        # The coarse level: the copes as one ridge of their mean height.
        slab_stone(p, x0, x1, width, base - 0.03, sum(WALL["cope"]) / 2 * 0.9, (key, "ridge"), cross=False)
        return
    while x < x1 - 0.02:
        thick = between(0.06, 0.18, key, "t", i)
        if x1 - (x + thick) < 0.06:
            thick = x1 - x
        tall = between(*WALL["cope"], key, "h", i) * (1.0 if i % 2 else 0.78)
        lichen = rnd(key, "lichen", i) < 0.35
        slab_stone(p, x + 0.004, x + thick - 0.004, width, base - 0.03, tall, (key, "cope", i), lean=between(-0.02, 0.02, key, "lean", i),
                   cell="lichen" if lichen else "stone")
        x += thick
        i += 1


def wall_segment(p, length, key):
    rubble_box(p, 0.0, length, key, top=WALL["height"], half_top=WALL["top"] / 2, lean=batter())
    copes(p, 0.0, length, (key, "copes"), WALL["height"])


def wall_end(p, length, key):
    """The last ``length`` of a run, its end face battered a little less than its sides (a wall head)."""
    rubble_box(p, 0.0, length, key, top=WALL["height"], half_top=WALL["top"] / 2, lean=batter(), ends=(None, batter() * 0.5))
    copes(p, 0.0, length, (key, "copes"), WALL["height"])


def pier(p, x0, x1, key, height, half_top):
    """A squared, battered pier under two flat cap stones."""
    rubble_box(p, x0, x1, key, top=height, half_top=half_top, lean=batter() * 0.6, ends=(batter() * 0.6, batter() * 0.6))
    over = 0.04
    mid = (x0 + x1) / 2 + between(-0.05, 0.05, key, "capsplit")
    for k, (a, b) in enumerate([(x0 - over, x1 + over)] if p.level >= 2 else [(x0 - over, mid), (mid, x1 + over)]):
        slab_stone(p, a + 0.004, b - 0.004, 2 * half_top + 2 * over, height - 0.01, 0.11, (key, "cap", k), cross=False, cell="lichen" if k else "stone")


def wall_corner(p, length, key):
    """A pier on a vertex where the run turns, centred on the pivot; segments stop ``setback`` short of it."""
    pier(p, -length / 2, length / 2, key, WALL["height"] + 0.12, length / 2 - 0.06)


def wall_gate(p, length, key):
    """A gateway: a pier at each end of the opening, taller than the wall under a cap slab, and a five-bar oak gate
    hung on the first pier's iron pins."""
    w = WALL["pier"]
    # Wide enough at every height to close the open end of the segment that meets it.
    half_top = WALL["base"] / 2 - batter() * 0.6 * WALL["pierHeight"] + 0.04
    pier(p, 0.0, w, (key, "pier", 0), WALL["pierHeight"], half_top)
    pier(p, length - w, length, (key, "pier", 1), WALL["pierHeight"], half_top)
    p.mat = 0
    x0, x1 = w + 0.03, length - w - 0.03
    base, top = 0.1, WALL["height"] + 0.05
    z = 0.0
    for name, x in (("heel", x0 + 0.04), ("head", x1 - 0.035)):
        member(p, [v3(x, base, z), v3(x, top + 0.03, z)] if p.level else [v3(x, base, z), v3(x, (base + top) / 2, z), v3(x, top + 0.03, z)],
               section("sawn", 0.075, 0.065, (key, name), p.source), oak((key, name)), (key, name), hint=(0, 0, 1), caps=("end", "end"), top=top)
    bars = [base + 0.05 + (top - base - 0.07) * i / 4 for i in range(5)]
    for i, y in enumerate(bars):
        member(p, [v3(x0, y, z), v3(x1, y, z)], section("sawn", 0.075, 0.035, (key, "bar", i), p.source), oak((key, "bar", i)), (key, "bar", i),
               hint=(0, 1, 0), caps=("end", "end"), top=y, flat=True)
    member(p, [v3(x0 + 0.08, bars[0] + 0.02, z - 0.03), v3(x1 - 0.1, bars[-1] - 0.03, z - 0.03)], section("sawn", 0.07, 0.03, (key, "brace"), p.source),
           oak((key, "brace")), (key, "brace"), hint=(0, 0, 1), caps=("end", "end"), top=top)
    for i, y in enumerate((bars[0], bars[-1])):
        hinge(p, x0 - 0.02, y, z + 0.022, 0.36, (key, "hinge", i))


# ---------------------------------------------------------------- the pieces: geometry and run metadata

def proxy(name, lo, hi):
    return C["proxy"](name, "solid", lo, hi)


def fence_proxies(length, spec, gate=False, post_half=None):
    w, d = spec["post"]
    half = post_half or max(w, d) / 2 + 0.02
    proxies = [proxy("post", (-half, -BURY, -half), (half, spec["height"] + 0.1, half))]
    proxies.append(proxy("gate" if gate else "panel", (half, 0.0, -0.06), (length - half, spec["height"], 0.06)))
    return proxies


def wall_proxies(x0, x1, height=None, name="wall"):
    half = WALL["base"] / 2
    return [proxy(name, (x0, -BURY, -half), (x1, (height or WALL["height"]) + WALL["cope"][1] * 0.8, half))]


def fence_run(family, role):
    spec = FENCE[family]
    length = {"segment": spec["length"], "gate": spec["gate"], "post": 0.0}[role]
    stretch = list(spec["stretch"]) if role == "segment" else [1.0, 1.0]
    run = {
        "family": family, "role": role, "length": length, "axis": "+X", "pivot": "start",
        "owns": {"segment": "the post at the pivot (x = 0); the next piece's post stands at x = length",
                 "gate": "the hanging post at the pivot; the leaf closes against the next piece's post at x = length",
                 "post": "a post on the pivot alone: it closes a run's last vertex"}[role],
        "stretch": {"axis": "x", "min": stretch[0], "max": stretch[1],
                    "rule": "scale along +X only; posts and pales keep their section within the range"},
        "slope": {"mode": "shear" if role != "post" else "none", "maxGrade": MAX_GRADE["fence"], "bury": BURY,
                  "rule": "y' = y + grade * x, grade = (ground at x = length - ground at x = 0) / length; posts stay plumb and the rails follow the ground"},
        "height": spec["height"], "joint": {"maxDeflectionDegrees": 90, "at": "post"},
    }
    if role == "gate":
        run["gate"] = {"opening": round(length - spec["post"][0] / 2 - 0.03, 3), "hinge": [round(spec["post"][0] / 2 + 0.01, 3), 0.0, 0.0],
                       "swing": "-Z", "stretch": False}
    return run


def wall_run(role):
    length = {"segment": WALL["length"], "end": WALL["end"], "corner": 0.0, "gate": WALL["gate"]}[role]
    run = {
        "family": "wall-dry", "role": role, "length": length, "axis": "+X",
        "pivot": "centre" if role == "corner" else "start",
        "owns": {"segment": "nothing at either end: segments meet end to end, their stone relief fading flush",
                 "end": "the last `length` of a run: place it at an open end with +X pointing back into the wall, and fill the rest with segments",
                 "corner": "a pier centred on a vertex where the run turns; the segments either side stop `setback` short of the vertex",
                 "gate": "a gateway between two piers over its whole length; segments meet it end to end"}[role],
        "stretch": {"axis": "x", "min": WALL["stretch"][0] if role == "segment" else 1.0, "max": WALL["stretch"][1] if role == "segment" else 1.0,
                    "rule": "scale along +X only"},
        "slope": {"mode": "shear" if role in ("segment", "gate") else "none", "maxGrade": MAX_GRADE["wall"], "bury": BURY,
                  "rule": "shear (y' = y + grade * x) up to maxGrade; steeper runs step: each segment level at its lower end, its foot buried"},
        "height": WALL["height"], "base": WALL["base"], "top": WALL["top"],
    }
    if role == "corner":
        run["setback"] = round(WALL["corner"] / 2 - 0.08, 3)
        run["joint"] = {"maxDeflectionDegrees": 100, "at": "corner"}
    else:
        run["joint"] = {"maxDeflectionDegrees": 12, "at": "segment ends: a steeper turn takes a corner"}
    if role == "gate":
        run["gate"] = {"opening": round(WALL["gate"] - 2 * WALL["pier"], 3), "hinge": [WALL["pier"] + 0.01, 0.0, 0.0], "swing": "-Z", "stretch": False}
    return run


def fence_piece(family, role):
    spec = FENCE[family]
    builder = {"fence-rail": fence_rail, "fence-wattle": fence_wattle, "fence-picket": fence_picket}[family]
    def build(p):
        p.mat = 0
        run = fence_run(family, role)
        if role == "post":
            (stake if family == "fence-wattle" else post)(p, 0.0, spec, (family, "post"))
            w = spec["post"][0] / 2 + 0.02
            proxies = [proxy("post", (-w, -BURY, -w), (w, spec["height"] + 0.1, w))]
        else:
            builder(p, run["length"], spec, (family, role), gate=role == "gate")
            proxies = fence_proxies(run["length"], spec, gate=role == "gate")
        return {"run": run, "collisionProxies": proxies}
    return build


def wall_piece(role):
    def build(p):
        run = wall_run(role)
        length = run["length"]
        if role == "segment":
            wall_segment(p, length, ("wall", role))
            proxies = wall_proxies(0.0, length)
        elif role == "end":
            wall_end(p, length, ("wall", role))
            proxies = wall_proxies(0.0, length)
        elif role == "corner":
            wall_corner(p, WALL["corner"], ("wall", role))
            half = WALL["corner"] / 2
            proxies = [proxy("pier", (-half, -BURY, -WALL["base"] / 2 - 0.02), (half, WALL["height"] + WALL["cope"][1] * 0.8, WALL["base"] / 2 + 0.02))]
        else:
            wall_gate(p, length, ("wall", role))
            proxies = wall_proxies(0.0, WALL["pier"], WALL["pierHeight"], "pier") + wall_proxies(length - WALL["pier"], length, WALL["pierHeight"], "pier")
            proxies.append(proxy("gate", (WALL["pier"], 0.0, -0.06), (length - WALL["pier"], WALL["height"] + 0.1, 0.06)))
        return {"run": run, "collisionProxies": proxies}
    return build


BUILDERS = {
    **{f"{family}.{role}": fence_piece(family, role) for family in FENCE for role in ("segment", "post", "gate")},
    **{f"wall-dry.{role}": wall_piece(role) for role in ("segment", "end", "corner", "gate")},
}
PIECES = tuple(BUILDERS)


def build(piece, collection, inputs_paths, level=0):
    """One piece as one mesh object (glTF axes), with its observations."""
    materials = [timber_material(inputs_paths["wood"]), stone_material(inputs_paths["stone"], inputs_paths["stoneHeight"])]
    part = Part(piece, level)
    info = BUILDERS[piece](part)
    obj = part.mesh(f"village-garden.{piece}", collection, materials)
    info["triangles"] = part.triangles()
    return obj, info


def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) != {"schemaVersion", "piece", "level"}:
        raise ValueError("village-garden arguments must be {schemaVersion: 1, piece, level}")
    if arguments["piece"] not in PIECES:
        raise ValueError(f"village-garden piece must be one of {', '.join(PIECES)}")
    if arguments["level"] != "source" and arguments["level"] not in LEVELS:
        raise ValueError("village-garden level is 0, 1, 2 or \"source\"")
    if set(inputs) != INPUTS:
        raise ValueError(f"village-garden takes exactly the inputs {sorted(INPUTS)}")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use_inputs(inputs.load_source("common"))
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    piece, level = arguments["piece"], arguments["level"]
    obj, info = build(piece, bpy.context.scene.collection, {name: inputs[name] for name in ("wood", "stone", "stoneHeight")}, level)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=False, export_vertex_color="ACTIVE", export_all_vertex_colors=False,
        export_image_format="AUTO", export_animations=False, export_skins=False, export_morph=False, export_cameras=False,
        export_lights=False, export_extras=False)
    return {"recipe": RECIPE, "piece": piece, "level": level, "unit": "meter", "axes": "right-handed-y-up", "bury": BURY,
            "triangleCount": info.pop("triangles"), **info}
