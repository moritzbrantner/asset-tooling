"""Village kitchen gardens (docs/village-garden.md#kitchen-gardens, asset-tooling#1187): vegetable beds that a worldgen
settlement stretches to a plot's bed, and crop rows that scatter on their soil and sway in the wind.

Pieces (``PIECES``):

- ``bed.dug``: a dug bed, its tilled soil mounded in three ridges along +X, its edges falling to the path;
- ``bed.raised``: a raised bed, two oak boards high round its soil, posts at the corners;
- ``crop.cabbage``: a row of three cabbages, each a firm head in cupped outer leaves;
- ``crop.leek``: a row of leeks, their blades fanned flat, white at the foot;
- ``crop.beans``: runner beans up a row of three hazel poles, leaves and white flowers;
- ``crop.herbs``: a low clump of herbs, sprigs crossed every way.

Frame: metres, glTF axes (+Y up), right-handed; the origin on the ground under the piece's centre; a row runs along +X.
Beds sink ``SINK`` below the ground at their edges and declare ``soil`` (the soil's height and inset), where crop rows
stand. Crops are walk-through card scatter (the kit standard's scatter exception): no collision, ``default`` and
``lod1`` only. Every crop vertex carries ``_WIND`` (render-engine's ``WindWeights::Attribute``: x the bend weight, 0 at
the foot rising to the tips, y the leaf flutter, 1 on leaf cards, z a phase per plant, w 0); the builder packs it.

``level`` is ``0`` or ``1``. Declared inputs: ``common``, ``garden`` (village_garden.py, whose timber atlas and member
helpers the raised bed and the bean poles use), ``wood`` (the garden's), ``soil`` (Poly Haven Brown Mud 02, CC0).
Every variation is a SHA-256 of fixed keys; nothing is random. The crop atlas is painted here, no photograph.
"""
import math

import bpy
import numpy as np

RECIPE = "village-beds-v1"
LEVELS = (0, 1)
INPUTS = {"common", "garden", "wood", "soil"}
SINK = 0.04
SOIL = "village-garden-soil"
CROPS = "village-garden-crops"
SOIL_TONE = np.array((0.33, 0.26, 0.2))      # dug garden loam, sRGB: darker and browner than the path
SOIL_METRES = 1.0                             # one repeat of the soil texture

BED = {"length": 2.0, "width": 1.0, "mound": 0.07, "edge": 0.14, "ridges": 3, "ridge": 0.022,
       "stretch": {"x": (0.6, 1.8), "z": (0.7, 1.4)}}
RAISED = {"board": 0.14, "boards": 2, "thick": 0.035, "post": 0.06, "soil": 0.24}
GRID = {"bed.dug": {0: (20, 10), 1: (8, 4)}, "bed.raised": {0: (16, 8), 1: (6, 3)}}

# ---------------------------------------------------------------- the crop atlas (px, top-left origin)
ATLAS = 1024
GUTTER = 6
CELLS = {
    "cabbage-leaf": (0, 0, 512, 512), "cabbage-head": (512, 0, 256, 256), "herb": (768, 0, 256, 256),
    "leek": (512, 256, 128, 768), "bean": (640, 256, 384, 512),
}
COLOURS = {
    "cabbage-leaf": (0.42, 0.55, 0.46), "cabbage-vein": (0.72, 0.8, 0.68), "cabbage-head": (0.66, 0.74, 0.5),
    "leek": (0.4, 0.52, 0.36), "leek-foot": (0.86, 0.88, 0.76), "bean": (0.4, 0.58, 0.27), "flower": (0.95, 0.94, 0.88),
    "herb": (0.33, 0.52, 0.22), "stem": (0.34, 0.5, 0.24),
}
TRIANGLE_BUDGET = {"bed.dug": 420, "bed.raised": 500, "crop.cabbage": 300, "crop.leek": 160, "crop.beans": 400, "crop.herbs": 120}

G = {}
C = {}


def setup(garden, common):
    global G
    G = garden
    G["use_inputs"](common)
    C.clear()
    C.update(G["C"])


def rnd(*keys):
    return C["rnd"]("village-beds", *keys)


def between(lo, hi, *keys):
    return lo + (hi - lo) * rnd(*keys)


def v3(x, y, z):
    return np.array((x, y, z), dtype=float)


# ---------------------------------------------------------------- painting

def grid(w, h, s=2):
    """Cell coordinates at ``s`` times the cell's pixels: u across in [-1, 1], v up in [0, 1] (v = 0 at the bottom)."""
    y, x = np.mgrid[0:h * s, 0:w * s].astype(float)
    return (x + 0.5) / (w * s) * 2 - 1, 1 - (y + 0.5) / (h * s)


def down(field, s=2):
    h, w = field.shape[:2]
    return field.reshape(h // s, s, w // s, s, *field.shape[2:]).mean(axis=(1, 3))


def noise(shape, cx, cy, seed):
    h, w = shape
    return G["periodic"](w, h, cx, cy, seed)


def finish(colour, alpha, s=2):
    """Average the supersampled cell down, colour weighted by coverage; uncovered texels take the cell's mean colour so
    mips do not fringe."""
    a = down(alpha, s)
    c = down(colour * alpha[..., None], s) / np.maximum(a, 1e-6)[..., None]
    mean = (c * a[..., None]).sum(axis=(0, 1)) / max(1e-6, a.sum())
    c = np.where(a[..., None] > 0, c, mean)
    return np.clip(c, 0, 1), a


def cabbage_leaf(w, h):
    u, v = grid(w, h)
    half = 0.97 * np.sin(np.pi * np.clip(v, 0, 1) ** 0.75) ** 0.6 * (1 + 0.05 * np.sin(31 * v + 4 * u))
    blade = (np.abs(u) < half) & (v > 0.12)
    stalk = (np.abs(u) < 0.07 + 0.25 * np.clip(v - 0.05, 0, 1)) & (v <= 0.2)
    alpha = (blade | stalk).astype(float)
    mid = np.abs(u) < 0.035 + 0.04 * (1 - v)
    side = (np.abs(((v - 0.55 * np.abs(u)) * 7) % 1 - 0.5) < 0.05) & (np.abs(u) < half * 0.9)
    vein = np.clip(mid + 0.7 * side, 0, 1)
    base = np.array(COLOURS["cabbage-leaf"]) * (0.86 + 0.22 * noise(u.shape, 6, 6, 8101))[..., None]
    base = base * (0.8 + 0.25 * np.clip(np.abs(u) / np.maximum(half, 1e-3), 0, 1))[..., None]  # the cup darkens to the rib
    colour = G["mix"](base, np.array(COLOURS["cabbage-vein"]), vein * 0.8)
    return finish(colour, alpha)


def cabbage_head(w, h):
    u, v = grid(w, h)
    # Overlapping leaf edges: arcs of lighter rims over a darker body.
    rims = np.zeros(u.shape)
    for k in range(9):
        cx, cy, r = between(-0.8, 0.8, "head", k, "x"), between(0.1, 0.9, "head", k, "y"), between(0.35, 0.7, "head", k, "r")
        d = np.hypot(u - cx, (v - cy) * 2) - r
        rims = np.maximum(rims, np.clip(1 - np.abs(d) / 0.05, 0, 1) * (d < 0.06))
    colour = np.array(COLOURS["cabbage-head"]) * (0.82 + 0.2 * noise(u.shape, 5, 5, 8111))[..., None]
    colour = G["mix"](colour * 0.85, np.array(COLOURS["cabbage-vein"]) * 1.05, rims * 0.6)
    return finish(colour, np.ones(u.shape))


def leek(w, h):
    u, v = grid(w, h)
    half = 0.85 * np.clip((1 - v) / 0.1, 0, 1) ** 0.6 * (1 - 0.2 * v)
    alpha = (np.abs(u) < half).astype(float)
    foot = G["smoothstep"](0.32, 0.16, v)
    stripes = 0.92 + 0.1 * np.sin(u * 22)
    colour = G["mix"](np.array(COLOURS["leek"]) * stripes[..., None], np.array(COLOURS["leek-foot"]), foot)
    colour = colour * (0.85 + 0.2 * (1 - np.abs(u) / np.maximum(half, 1e-3)))[..., None]  # the fold catches the light
    return finish(colour, alpha)


def ellipse(u, v, cx, cy, rx, ry, angle):
    c, s = math.cos(angle), math.sin(angle)
    x, y = (u - cx) * c + (v - cy) * s, -(u - cx) * s + (v - cy) * c
    return (x / rx) ** 2 + (y / ry) ** 2 <= 1


def bean(w, h):
    """A runner bean's vine up the cell: a wandering stem, trifoliate leaves to either side, white flower sprays."""
    u, v = grid(w, h)
    aspect = h / w
    stem_x = 0.12 * np.sin(v * 9)
    stem = np.abs(u - stem_x) < 0.014
    alpha = stem.astype(float)
    leaf = np.zeros(u.shape, dtype=bool)
    vein = np.zeros(u.shape, dtype=bool)
    flower = np.zeros(u.shape, dtype=bool)
    for k in range(5):
        y = 0.08 + 0.19 * k
        side = 1 if k % 2 else -1
        x0 = 0.12 * math.sin(y * 9)
        for j, (dx, dy, ang) in enumerate(((0.42, 0.08, 0.3), (0.3, -0.07, -0.6), (0.3, 0.2, 1.1))):
            cx = x0 + side * dx * between(0.85, 1.1, "bean", k, j)
            cy = y + dy / aspect
            leaf |= ellipse(u, v * aspect, cx, cy * aspect, 0.24, 0.17 * aspect * 0.55, side * ang)
            vein |= ellipse(u, v * aspect, cx, cy * aspect, 0.2, 0.012, side * ang)
        if k == 2:   # one small spray of white flowers a card
            for j in range(3):
                fx, fy = x0 - side * (0.22 + 0.07 * j), y + (0.04 + 0.025 * j)
                flower |= ellipse(u, v * aspect, fx, fy * aspect, 0.045, 0.045, 0)
    alpha = np.clip(alpha + leaf + flower, 0, 1)
    colour = np.array(COLOURS["bean"]) * (0.8 + 0.35 * noise(u.shape, 8, 10, 8121))[..., None]
    colour = np.where(vein[..., None], colour * 1.25, colour)
    colour = np.where(stem[..., None], np.array(COLOURS["stem"]), colour)
    colour = np.where(flower[..., None], np.array(COLOURS["flower"]), colour)
    return finish(colour, alpha)


def herb(w, h):
    """A sprig: a forked stem with many small rounded leaflets towards its top."""
    u, v = grid(w, h)
    alpha = np.zeros(u.shape)
    stems = np.zeros(u.shape, dtype=bool)
    for k in range(3):
        lean = (k - 1) * 0.35
        x = lean * v ** 1.3
        stems |= (np.abs(u - x) < 0.025) & (v < 0.92 - 0.12 * abs(k - 1))
        for j in range(9):
            t = 0.3 + 0.07 * j
            if t > 0.92 - 0.12 * abs(k - 1):
                continue
            for side in (-1, 1):
                cx = lean * t ** 1.3 + side * between(0.1, 0.18, "herb", k, j, side)
                alpha = np.maximum(alpha, ellipse(u, v, cx, t + 0.02 * side, between(0.1, 0.15, "herb", k, j, "r"), 0.06, side * 0.5))
    alpha = np.maximum(alpha, stems)
    colour = np.array(COLOURS["herb"]) * (0.8 + 0.35 * noise(u.shape, 9, 9, 8131))[..., None]
    colour = np.where(stems[..., None], np.array(COLOURS["stem"]), colour)
    return finish(colour, alpha)


PAINTERS = {"cabbage-leaf": cabbage_leaf, "cabbage-head": cabbage_head, "leek": leek, "bean": bean, "herb": herb}


def paint_crops():
    rgba = np.zeros((ATLAS, ATLAS, 4))
    for name, (x, y, w, h) in CELLS.items():
        iw, ih = w - 2 * GUTTER, h - 2 * GUTTER
        colour, alpha = PAINTERS[name](iw, ih)
        cell = np.concatenate([colour, alpha[..., None]], axis=-1)
        rgba[y:y + h, x:x + w] = np.pad(cell, ((GUTTER, GUTTER), (GUTTER, GUTTER), (0, 0)), mode="edge")
        rgba[y:y + h, x:x + w, 3] = np.pad(alpha, GUTTER)  # no coverage in the gutter
    return rgba


def crop_uv(cell, u, v):
    """A cell-local (u, v) in [0, 1] (v = 1 at the cell's top) as an atlas coordinate inside the gutters."""
    x, y, w, h = CELLS[cell]
    return ((x + GUTTER + u * (w - 2 * GUTTER)) / ATLAS, 1 - (y + h - GUTTER - v * (h - 2 * GUTTER)) / ATLAS)


def crops_material():
    mat = bpy.data.materials.get(CROPS)
    if mat is not None:
        return mat
    pixels = paint_crops()
    image = bpy.data.images.new(f"{CROPS}-colour", ATLAS, ATLAS, alpha=True)
    image.colorspace_settings.name = "sRGB"
    image.pixels.foreach_set(pixels[::-1].astype(np.float32).ravel())
    image.file_format = "PNG"
    image.pack()
    mat = bpy.data.materials.new(CROPS)
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    tint = nodes.new("ShaderNodeVertexColor")
    tint.layer_name = "Col"
    mul = nodes.new("ShaderNodeMix")
    mul.data_type, mul.blend_type = "RGBA", "MULTIPLY"
    mul.inputs[0].default_value = 1.0
    rgba_in = [s for s in mul.inputs if s.type == "RGBA"]
    links.new(tex.outputs["Color"], rgba_in[0])
    links.new(tint.outputs["Color"], rgba_in[1])
    links.new(next(s for s in mul.outputs if s.type == "RGBA"), bsdf.inputs["Base Color"])
    cut = nodes.new("ShaderNodeMath")
    cut.operation = "ROUND"  # Round(alpha) exports as glTF alphaMode MASK
    links.new(tex.outputs["Alpha"], cut.inputs[0])
    links.new(cut.outputs[0], bsdf.inputs["Alpha"])
    bsdf.inputs["Roughness"].default_value = 0.8
    mat.use_backface_culling = False
    return mat


def soil_material(soil_path):
    mat = bpy.data.materials.get(SOIL)
    if mat is not None:
        return mat
    photo = G["load_pixels"](soil_path)
    size = 512
    rows = (np.arange(size) * photo.shape[0] / size).astype(int)
    cols = (np.arange(size) * photo.shape[1] / size).astype(int)
    cell = photo[np.ix_(rows, cols)]
    grey = cell.mean(axis=2, keepdims=True)
    cell = cell * 0.7 + grey * 0.3
    cell = np.clip(cell / cell.reshape(-1, 3).mean(axis=0) * SOIL_TONE, 0, 1)
    return G["tinted_material"](SOIL, C["make_image"](f"{SOIL}-colour", cell, True), 0.95)


# ---------------------------------------------------------------- beds

def soil_height(x, z, length, width, top, ridges, key):
    """The tilled surface over a bed of ``length`` x ``width`` centred on the origin: ``top`` inside, falling to
    -SINK over the edge band, ridged along +X, with clods."""
    e = BED["edge"]
    inside = min(1.0, max(0.0, (length / 2 - abs(x)) / e)) * min(1.0, max(0.0, (width / 2 - abs(z)) / e))
    inside = inside * inside * (3 - 2 * inside)
    p0, p1 = (math.tau * rnd(key, "clod", k) for k in range(2))
    ridge = BED["ridge"] * math.cos(math.tau * ridges * (z + width / 2) / width) if ridges else 0.0
    clod = 0.008 * math.sin(17 * x + 5 * z + p0) * math.sin(11 * z - 7 * x + p1)
    return -SINK + (top + SINK + ridge + clod) * inside


def soil_tint(y, ridge_phase):
    """Moist in the furrows, drier and paler on the ridges."""
    dry = 0.5 + 0.5 * ridge_phase
    return tuple(c * (0.82 + 0.26 * dry) for c in (1.0, 0.98, 0.95))


def soil(p, length, width, top, nx, nz, ridges, key, inset=0.0):
    p.mat = 1
    xs = [-length / 2 + inset + (length - 2 * inset) * i / nx for i in range(nx + 1)]
    zs = [-width / 2 + inset + (width - 2 * inset) * j / nz for j in range(nz + 1)]
    ids = [[p.vertex(v3(x, soil_height(x, z, length - 2 * inset, width - 2 * inset, top, ridges, key) if not inset
                        else top + BED["ridge"] * 0.6 * math.cos(math.tau * ridges * (z + width / 2 - inset) / (width - 2 * inset)), z))
            for x in xs] for z in zs]
    for j in range(nz):
        for i in range(nx):
            corners = [(j, i), (j, i + 1), (j + 1, i + 1), (j + 1, i)]
            uvs = [(xs[b] / SOIL_METRES, zs[a] / SOIL_METRES) for a, b in corners]
            tints = [soil_tint(0, math.cos(math.tau * ridges * (zs[a] + width / 2) / width) if ridges else 0.0) for a, _ in corners]
            p.face([ids[a][b] for a, b in corners], uvs, tints, True, v3(0, 1, 0))


def board_box(p, lo, hi, key, along_x):
    """An oak board or post as a box (no underside), the grain along its length."""
    p.mat = 0
    oak = G["oak"](key)
    (x0, y0, z0), (x1, y1, z1) = lo, hi
    length = (x1 - x0) if along_x else (z1 - z0) if (z1 - z0) > (y1 - y0) else (y1 - y0)
    along = G["TIMBER_METRES"]["oak-a"][1]
    off = rnd(key, "v")
    faces = [((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1), (0, 0, 1)), ((x1, y0, z0), (x0, y0, z0), (x0, y1, z0), (x1, y1, z0), (0, 0, -1)),
             ((x0, y1, z0), (x0, y1, z1), (x1, y1, z1), (x1, y1, z0), (0, 1, 0)), ((x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0), (-1, 0, 0)),
             ((x1, y0, z1), (x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (1, 0, 0))]
    for *corners, normal in faces:
        ids = [p.vertex(v3(*c)) for c in corners]
        uvs = [G["timber_uv"](oak, 0.1 + 0.8 * k, off + length / along * t) for k, t in ((0, 0), (1, 0), (1, 1), (0, 1))]
        p.face(ids, uvs, [G["ground_tint"](c[1], hi[1], key) for c in corners], False, v3(*normal))


def raised_bed(p, key):
    level = p.level
    L, W = BED["length"], BED["width"]
    t, b = RAISED["thick"], RAISED["board"]
    top = RAISED["boards"] * b
    rows = RAISED["boards"] if level == 0 else 1
    for k in range(rows):
        y0 = -SINK if k == 0 else k * b
        y1 = top if k == rows - 1 else (k + 1) * b
        for side in (-1, 1):
            board_box(p, (-L / 2, y0, side * W / 2 - (t if side > 0 else 0)), (L / 2, y1, side * W / 2 + (0 if side > 0 else t)), (key, "long", k, side), True)
            board_box(p, (side * L / 2 - (t if side > 0 else 0), y0, -W / 2 + t), (side * L / 2 + (0 if side > 0 else t), y1, W / 2 - t), (key, "short", k, side), False)
    if level == 0:
        s = RAISED["post"]
        for sx in (-1, 1):
            for sz in (-1, 1):
                cx, cz = sx * (L / 2 - t - s / 2), sz * (W / 2 - t - s / 2)
                board_box(p, (cx - s / 2, -SINK, cz - s / 2), (cx + s / 2, top + 0.04, cz + s / 2), (key, "post", sx, sz), False)
    nx, nz = GRID["bed.raised"][level]
    soil(p, L, W, RAISED["soil"], nx, nz, BED["ridges"], key, inset=t)


# ---------------------------------------------------------------- crop cards (Blender axes: +Z up)

class Cards:
    """Quads with UVs, per-corner tint, per-vertex wind, a material per face (0 crops, 1 timber) and up-leaning
    normals, in Blender's +Z-up frame."""

    def __init__(self):
        self.verts, self.faces, self.uvs, self.cols, self.normals, self.wind, self.mats = [], [], [], [], [], [], []

    def quad_strip(self, rows, cell, tint, wind_of, flutter, phase, normal_of, uv_of=None, mat=0):
        """A strip of quads through ``rows`` (each a (left, right, t) pair of points and its share up the cell)."""
        start = len(self.verts)
        for left, right, _t in rows:
            self.verts += [left, right]
            for point in (left, right):
                self.wind.append((wind_of(point), flutter, phase, 0.0))
        for k in range(len(rows) - 1):
            a = start + 2 * k
            self.faces.append((a, a + 1, a + 3, a + 2))
            self.mats.append(mat)
            for index, s, row in ((a, 0, k), (a + 1, 1, k), (a + 3, 1, k + 1), (a + 2, 0, k + 1)):
                t = rows[row][2]
                self.uvs.append(uv_of(s, t) if uv_of else crop_uv(cell, s, t))
                self.cols.append(tuple(c * (0.8 + 0.25 * t) for c in tint))
                self.normals.append(normal_of(self.verts[index], t))
        return 2 * (len(rows) - 1)

    def triangles(self):
        return sum(len(f) - 2 for f in self.faces)

    def mesh(self, name, materials, collection):
        from mathutils import Vector
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([tuple(v) for v in self.verts], [], self.faces)
        uv = mesh.uv_layers.new(name="UVMap")
        uv.data.foreach_set("uv", np.array(self.uvs, dtype=np.float32).ravel())
        col = mesh.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
        linear = np.array([tuple(C["srgb_to_linear"](min(c, 1.0)) for c in t) + (1.0,) for t in self.cols], dtype=np.float32)
        col.data.foreach_set("color", linear.ravel())
        mesh.color_attributes.active_color = col
        mesh.color_attributes.render_color_index = 0
        used = sorted(set(self.mats))
        for index in used:
            mesh.materials.append(materials[index])
        mesh.polygons.foreach_set("material_index", np.array([used.index(m) for m in self.mats], dtype=np.int32))
        mesh.polygons.foreach_set("use_smooth", np.ones(len(self.faces), dtype=bool))
        mesh.normals_split_custom_set([tuple(Vector(n).normalized()) for n in self.normals])
        wind = mesh.attributes.new("_WIND", "QUATERNION", "POINT")
        wind.data.foreach_set("value", np.array(self.wind, dtype=np.float32).ravel())
        obj = bpy.data.objects.new(name, mesh)
        collection.objects.link(obj)
        return obj


def bz(x, y, z):
    """A glTF-frame (x, y up, z) offset in Blender's frame."""
    return np.array((x, -z, y), dtype=float)


def unit(v):
    n = float(np.linalg.norm(v))
    return v / n if n > 1e-9 else v


def up_normal(lean=0.7):
    return lambda point, t: unit(np.array((0, 0, 1.0)) * lean + np.array((0, 0, 0.0)))


def card(cards, foot, yaw, width, height, cell, tint, phase, *, bend=0.0, segs=1, flutter=1.0, wind_height=0.5, mat=0, pitch=0.0):
    """A vertical card from ``foot`` (Blender axes) facing ``yaw``, ``segs`` rows bending ``bend`` metres outwards at
    its tip along its facing, pitched ``pitch`` radians back from vertical."""
    d = np.array((math.cos(yaw), math.sin(yaw), 0.0))
    out = np.array((-d[1], d[0], 0.0))
    rows = []
    for k in range(segs + 1):
        t = k / segs
        rise = height * t * math.cos(pitch)
        lean = height * t * math.sin(pitch) + bend * t * t
        centre = np.array(foot, dtype=float) + np.array((0, 0, rise - (SINK if k == 0 else 0))) + out * lean
        rows.append((centre - d * width / 2, centre + d * width / 2, t))
    wind = lambda point: min(1.0, max(0.0, (point[2] / wind_height))) ** 1.3
    return cards.quad_strip(rows, cell, tint, wind, flutter, phase, lambda point, t: unit(np.array((0, 0, 0.75)) + out * 0.35), mat=mat)


def cabbage(cards, centre, key, level):
    phase = rnd(key, "phase")
    r = between(0.1, 0.13, key, "r")
    hy = r * 1.4
    tint = tuple(between(0.9, 1.08, key, "t") * c for c in (1.0, 1.0, 1.0))
    # The head: a squashed lathe of the head cell, rings bottom to top.
    n, m = (8, 4) if level == 0 else (6, 2)
    cx, cy = centre[0], centre[1]
    profile = [(r * 0.75, 0.0)] + [(r * math.sin(math.pi * (0.25 + 0.75 * j / m)) + 0.001, hy * (0.15 + 0.85 * (1 - math.cos(math.pi * j / m)) / 2) * 1.05) for j in range(1, m + 1)]
    for i in range(n):
        a0, a1 = math.tau * i / n, math.tau * (i + 1) / n
        rows = []
        for j, (rr, y) in enumerate(profile):
            rows.append((np.array((cx + rr * math.cos(a0), cy + rr * math.sin(a0), y)), np.array((cx + rr * math.cos(a1), cy + rr * math.sin(a1), y)), j / m))
        mid = (a0 + a1) / 2
        cards.quad_strip(rows, "cabbage-head", tint, lambda p: 0.15 * min(1.0, p[2] / hy), 0.0, phase,
                         lambda p, t: unit(np.array((p[0] - cx, p[1] - cy, (p[2] - hy * 0.4) * 1.2))),
                         uv_of=lambda s, t, i=i: crop_uv("cabbage-head", (i + s) / n, t))
    leaves = 7 if level == 0 else 5
    for k in range(leaves):
        yaw = math.tau * (k + rnd(key, "yaw", k) * 0.6) / leaves
        d = np.array((math.cos(yaw), math.sin(yaw), 0.0))
        foot = np.array((cx, cy, 0.0)) + d * r * 0.4
        length = between(0.26, 0.34, key, "len", k)
        width = length * 0.95
        # A cupped leaf rising from under the head and curling out: rows along its length, two segments at full detail.
        segs = 2 if level == 0 else 1
        side = np.array((-d[1], d[0], 0.0))
        rows = []
        for j in range(segs + 1):
            t = j / segs
            angle = math.radians(65 - 45 * t)  # steep at the foot, opening out at the tip
            reach = length * (0.55 * t + 0.45 * t * t)
            rise = length * 0.62 * math.sin(math.radians(65)) * t - length * 0.18 * t * t
            centre = foot + d * reach + np.array((0, 0, max(-SINK, rise - (SINK if j == 0 else 0))))
            half = width / 2 * (0.35 + 0.65 * min(1.0, t * 1.8)) if segs > 1 else width / 2 * (0.4 + 0.6 * t)
            rows.append((centre - side * half, centre + side * half, t))
        cards.quad_strip(rows, "cabbage-leaf", tint, lambda p: min(1.0, p[2] / 0.25 + 0.3), 1.0, phase,
                         lambda p, t: unit(np.array((0, 0, 0.8)) + d * 0.3))


def leek_plant(cards, foot, key, level):
    phase = rnd(key, "phase")
    yaw = between(-0.35, 0.35, key, "yaw") + math.pi / 2   # fanned across the row
    blades = 4 if level == 0 else 2
    tint = tuple(between(0.9, 1.08, key, "t") * c for c in (1.0, 1.0, 1.0))
    for k in range(blades):
        side = (k - (blades - 1) / 2) / max(1, blades - 1) * 2   # -1..1 across the fan
        height = between(0.36, 0.5, key, "h", k) * (1 - 0.15 * abs(side))
        card(cards, foot, yaw + side * 0.08, 0.05, height, "leek", tint, phase, bend=side * 0.12 + 0.03, segs=2 if level == 0 else 1,
             wind_height=0.5, pitch=side * 0.25)


def bean_pole(cards, foot, key, level):
    """A hazel pole (timber atlas, material 1) with the vine's cards climbing round it."""
    phase = rnd(key, "phase")
    top = between(1.85, 2.05, key, "top")
    lean = np.array((between(-0.05, 0.05, key, "lx"), between(-0.05, 0.05, key, "ly"), 0.0))
    sides = 5 if level == 0 else 3
    radius = 0.022
    for i in range(sides):
        a0, a1 = math.tau * i / sides, math.tau * (i + 1) / sides
        rows = []
        for j, t in enumerate((0.0, 1.0)):
            c = np.array(foot, dtype=float) + np.array((0, 0, -0.12 + (top + 0.12) * t)) + lean * t
            rows.append((c + radius * np.array((math.cos(a0), math.sin(a0), 0)), c + radius * np.array((math.cos(a1), math.sin(a1), 0)), t))
        mid = (a0 + a1) / 2
        cards.quad_strip(rows, None, (0.95, 0.95, 0.95), lambda p: 0.12 * min(1.0, max(0.0, p[2]) / 2.0), 0.0, phase,
                         lambda p, t, mid=mid: np.array((math.cos(mid), math.sin(mid), 0.0)),
                         uv_of=lambda s, t, i=i: G["timber_uv"]("hazel", s, t * 0.99), mat=1)
    count = 9 if level == 0 else 4
    tint = tuple(between(0.92, 1.06, key, "t") * c for c in (1.0, 1.0, 1.0))
    for k in range(count):
        t = (k + 0.4 + 0.3 * rnd(key, "h", k)) / count
        yaw = k * 2.2 + rnd(key, "yaw") * math.tau
        h = 0.5 if level == 0 else 0.75
        z = max(0.0, t * (top - h * 0.8) - 0.05)
        out = np.array((math.cos(yaw + math.pi / 2), math.sin(yaw + math.pi / 2), 0.0)) * 0.05
        base = np.array(foot, dtype=float) + lean * (z / top) + out + np.array((0, 0, z))
        card(cards, base, yaw, h * 0.75, h, "bean", tint, phase, bend=0.04, flutter=1.0, wind_height=2.0)


def herb_clump(cards, key, level):
    phase = rnd(key, "phase")
    count = 12 if level == 0 else 5
    tint_kind = rnd(key, "kind")
    for k in range(count):
        a = math.tau * rnd(key, "a", k)
        r = 0.16 * math.sqrt(rnd(key, "r", k))
        foot = np.array((r * math.cos(a), r * math.sin(a), 0.0))
        yaw = a + math.pi / 2 + between(-0.5, 0.5, key, "yaw", k)
        size = between(0.2, 0.28, key, "s", k) * (1.25 if level == 1 else 1.0)
        grey = 0.25 if (tint_kind < 0.5) == (k % 3 == 0) else 0.0   # a sage among the parsley
        tint = tuple((1 - grey) * c + grey * g for c, g in zip((between(0.9, 1.1, key, "t", k),) * 3, (1.1, 1.15, 1.2)))
        card(cards, foot, yaw, size, size, "herb", tint, phase, bend=0.03, wind_height=0.3, pitch=between(-0.35, 0.35, key, "p", k))


def crop(cards, name, level, key):
    """A crop row along +X in Blender's frame (glTF +X), centred on the origin."""
    if name == "crop.cabbage":
        for i, x in enumerate((-0.36, 0.0, 0.36)):
            cabbage(cards, (x + between(-0.04, 0.04, key, i, "x"), between(-0.04, 0.04, key, i, "y")), (key, i), level)
        return {"row": {"length": 1.08, "spacing": 0.36, "width": 0.6}}
    if name == "crop.leek":
        n = 7
        for i in range(n):
            x = -0.42 + 0.84 * i / (n - 1) + between(-0.02, 0.02, key, i, "x")
            leek_plant(cards, (x, between(-0.02, 0.02, key, i, "y"), 0.0), (key, i), level)
        return {"row": {"length": 0.98, "spacing": 0.14, "width": 0.3}}
    if name == "crop.beans":
        for i, x in enumerate((-0.5, 0.0, 0.5)):
            bean_pole(cards, (x, 0.0, 0.0), (key, i), level)
        return {"row": {"length": 1.2, "spacing": 0.5, "width": 0.5}}
    herb_clump(cards, key, level)
    return {"row": {"length": 0.45, "spacing": 0.45, "width": 0.45}}


# ---------------------------------------------------------------- pieces

PLACEMENT = {
    "bed.dug": "in a kitchen garden or by a house's back, its rows (+X) along the plot; stretch it to the bed, crop rows on its soil",
    "bed.raised": "in a kitchen garden, beside a path; stretch it to the bed, crop rows on its soil",
    "crop.cabbage": "in rows along a bed's +X on its soil, about 0.6 m between rows",
    "crop.leek": "in rows along a bed's +X on its soil, about 0.3 m between rows",
    "crop.beans": "one row along a bed's +X on its soil, often at its north end",
    "crop.herbs": "scattered at a bed's ends or by a house's door",
}
PIECES = tuple(PLACEMENT)


def build(name, collection, inputs_paths, level=0):
    timber = G["timber_material"](inputs_paths["wood"])
    key = ("beds", name)
    info = {"placement": {"origin": "the ground under the piece's centre", "rule": PLACEMENT[name], "front": "+Z", "sink": SINK}}
    if name.startswith("bed."):
        part = G["Part"](name, level)
        L, W = BED["length"], BED["width"]
        if name == "bed.dug":
            nx, nz = GRID[name][level]
            soil(part, L, W, BED["mound"], nx, nz, BED["ridges"], key)
            info["soil"] = {"top": BED["mound"], "inset": BED["edge"]}
            info["collision"] = "none"
        else:
            raised_bed(part, key)
            info["soil"] = {"top": RAISED["soil"], "inset": RAISED["thick"]}
            t, top = RAISED["thick"], RAISED["boards"] * RAISED["board"]
            proxy = lambda n, lo, hi: C["proxy"](n, "solid", lo, hi)
            info["collisionProxies"] = [proxy(f"side-{s}", (-L / 2, 0.0, s * W / 2 - t / 2 - t / 2 * s), (L / 2, top, s * W / 2 + t / 2 - t / 2 * s)) for s in (-1, 1)] + \
                [proxy(f"end-{s}", (s * L / 2 - t / 2 - t / 2 * s, 0.0, -W / 2), (s * L / 2 + t / 2 - t / 2 * s, top, W / 2)) for s in (-1, 1)]
        info["stretch"] = {"x": {"min": BED["stretch"]["x"][0], "max": BED["stretch"]["x"][1]}, "z": {"min": BED["stretch"]["z"][0], "max": BED["stretch"]["z"][1]},
                           "rule": "scale X and Z independently to the plot's bed (a length of 2.0 m and a width of 1.0 m unscaled); the soil's top stays"}
        obj = part.mesh(f"village-garden.{name}", collection, [timber, soil_material(inputs_paths["soil"])])
        info["triangles"] = part.triangles()
    else:
        cards = Cards()
        info.update(crop(cards, name, level, key))
        info["collision"] = "none"
        info["wind"] = {"attribute": "_WIND", "rule": "x bend weight (0 at the foot, 1 at the tips), y leaf flutter (1 on leaves), z phase per plant, w 0"}
        obj = cards.mesh(f"village-garden.{name}", [crops_material(), timber], collection)
        info["triangles"] = cards.triangles()
    if info["triangles"] > TRIANGLE_BUDGET[name]:
        raise ValueError(f"village-beds {name}: {info['triangles']} triangles at level {level}, over its budget of {TRIANGLE_BUDGET[name]}")
    return obj, info


def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) != {"schemaVersion", "piece", "level"}:
        raise ValueError("village-beds arguments must be {schemaVersion: 1, piece, level}")
    if arguments["piece"] not in PIECES:
        raise ValueError(f"village-beds piece must be one of {', '.join(PIECES)}")
    if arguments["level"] not in LEVELS:
        raise ValueError("village-beds level is 0 or 1")
    if set(inputs) != INPUTS:
        raise ValueError(f"village-beds takes exactly the inputs {sorted(INPUTS)}")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    setup(inputs.load_source("garden"), inputs.load_source("common"))
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    name, level = arguments["piece"], arguments["level"]
    obj, info = build(name, bpy.context.scene.collection, {k: inputs[k] for k in ("wood", "soil")}, level)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=False, export_vertex_color="ACTIVE", export_all_vertex_colors=False,
        export_image_format="AUTO", export_animations=False, export_skins=False, export_morph=False, export_cameras=False,
        export_lights=False, export_extras=False, export_attributes=name.startswith("crop."))
    return {"recipe": RECIPE, "piece": name, "level": level, "unit": "meter", "axes": "right-handed-y-up",
            "triangleCount": info.pop("triangles"), **info}
