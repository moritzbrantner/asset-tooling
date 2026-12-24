"""Siege castle kit (docs/siege-castle.md): the loose pieces a generated castle is stacked from and falls apart into, and the
trebuchet that knocks it down (asset-tooling#1357).

Every piece is one rigid body of the game: a wall block in four stones, a voussoir of a round tower, an arrow loop, a
merlon, a gate arch, a door leaf, a deck, a roof, a broken lump. ``PARTS`` states each part's solid boxes, and the same
boxes are its collision proxies in the descriptor, so what collides and what is drawn come from one table.

Built high to low (docs/kit-standard.md#high-to-low). A piece is a list of ``Solid``\\ s: convex hulls with worn, unevenly
knocked-off edges, bars and tiled roofs. Each solid gives a light game mesh and, split down to ``EDGE`` and displaced by its
material's relief, a detailed source that carries colour, roughness and metal per vertex. ``lod_bake.py``'s ``bake_level``
bakes a whole group's sources (one stone, or one roof covering, or the carpentry) onto its game meshes at once: unique
UVs, an object-space normal map, base colour and occlusion/roughness/metal. Four groups share an atlas, a quarter each.

``arguments`` are ``atlas`` (``stone`` or ``carpentry``: the kit's two materials, one run each), ``edge`` (the atlas's
edge in texels) and ``source`` (null, or a piece's name: export that piece's detailed source instead, for the review).
The output GLB has one node per piece, each about its own origin, all on the atlas's material.

Frame: metres, glTF axes (+Y up), right-handed. A part that is one box is centred on its origin; a part of several stands on
it. A block's worn outer face is towards +Z. Variation is a SHA-256 of fixed keys (``rnd``) and integer-hashed lattice
noise (high_to_low.py), so a rebuild gives the same pieces.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

RECIPE = "siege-castle-v1"
UNIT = 0.6  # the castles' grid: a block is 2 x 1 x 1 units
MARGIN = 4  # texels between UV islands
SAMPLES = 4
CAGE, REACH = 0.03, 0.10  # metres a bake ray starts out and reaches in: more than any relief here stands proud
GAP = 1.6  # metres between pieces while they are baked

# ---------------------------------------------------------------- the parts: what the game collides with (metres)

STONES = ("limestone", "sandstone", "brick", "granite")
COVERS = ("tile", "slate")
RINGS = (8, 10, 12)  # round towers: how many voussoirs make a course


def ring_radius(n):
    """A round tower's outer face, from its axis."""
    return UNIT / math.tan(math.pi / n) + UNIT


def tiers(base, height, depth=None):
    """A roof's solid boxes: three, each as wide as the roof is at its middle."""
    boxes = []
    for i in range(3):
        wide = round(base * (1 - (i + 0.5) / 3 * 0.92), 2)
        boxes.append(((0, round(height * (i + 0.5) / 3, 4), 0), (wide, math.floor(height / 3 * 1000) / 1000, depth or wide)))
    return boxes


def parts():
    """name -> (class, boxes [(centre, size)], how much of the boxes is solid)."""
    table = {}
    block = (2 * UNIT, UNIT, UNIT)
    for name, size in (("stretcher", block), ("header", (UNIT, UNIT, 2 * UNIT)), ("half", (UNIT, UNIT, UNIT)), ("loop", block), ("merlon", (1.2, 0.9, 0.4))):
        table[name] = ("stone", [((0, 0, 0), size)], 1.0)
    for n in RINGS:
        table[f"voussoir-{n}"] = ("stone", [((0, 0, 0), block)], 1.0)
    table["arch"] = ("stone", [((-1.65, 0.6, 0), (0.9, 1.2, 0.6)), ((1.65, 0.6, 0), (0.9, 1.2, 0.6)), ((0, 0.9, 0), (2.4, 0.6, 0.6))], 1.0)
    table["door"] = ("timber", [((0, 0, 0), (1.6, 3.3, 0.14))], 1.0)
    for n in RINGS:
        side = round((UNIT / math.tan(math.pi / n) + 0.15) * math.sqrt(2), 1)
        table[f"deck-r{n}"] = ("timber", [((0, 0, 0), (side, 0.18, side))], 1.0)
    for blocks in (2, 3, 4, 5):
        side = round((2 * blocks - 1) * UNIT + 0.3, 1)
        table[f"deck-s{blocks}"] = ("timber", [((0, 0, 0), (side, 0.18, side))], 1.0)
    for n in RINGS:
        r = ring_radius(n)
        table[f"roof-r{n}"] = ("roof", tiers(round(r * 1.8, 2), round(r * 1.5, 1)), 0.16)
    for blocks in (2, 3):
        base = (2 * blocks + 1) * UNIT
        table[f"roof-s{blocks}"] = ("roof", tiers(round(base + 0.3, 2), round(base * 0.75, 1)), 0.16)
    table["roof-bay"] = ("roof", tiers(6.0, 3.0, 1.79), 0.22)
    table["standard"] = ("timber", [((0, 0.2, 0), (1.1, 0.4, 1.1)), ((0, 2.7, 0), (0.14, 4.6, 0.14))], 1.0)
    return table


PARTS = parts()
# Kilograms per cubic metre: a part's mass is density x fill x the volume of its boxes.
DENSITY = {"limestone": 2200, "sandstone": 2000, "brick": 1800, "granite": 2600, "timber": 750, "tile": 900, "slate": 1000}
TREBUCHET = {"axle": 6.0, "longArm": 7.6, "shortArm": 2.0, "chestHalf": 0.65}

# How often a part comes in each material, so a wall does not repeat one block.
VARIANTS = {"stretcher": 4, "header": 2, "half": 2, "merlon": 2, "fragment": 3, "boulder": 2, "door": 2}
STONE_PARTS = [name for name, spec in PARTS.items() if spec[0] == "stone"]
ROOF_PARTS = [name for name, spec in PARTS.items() if spec[0] == "roof"]
DECKS = [name for name in PARTS if name.startswith("deck-")]
GROUPS = {
    "limestone": STONE_PARTS + ["fragment"], "sandstone": STONE_PARTS + ["fragment"], "brick": STONE_PARTS + ["fragment"],
    "granite": STONE_PARTS + ["fragment", "boulder"],
    "tile": ROOF_PARTS + ["fragment"], "slate": ROOF_PARTS + ["fragment"],
    "timber": ["door"] + DECKS + ["fragment"],
    "engine": ["trebuchet.frame", "trebuchet.arm", "trebuchet.chest", "trebuchet.pouch", "standard.pole", "standard.cloth"],
}
ATLASES = {"stone": ("limestone", "sandstone", "brick", "granite"), "carpentry": ("tile", "slate", "timber", "engine")}
MATERIALS = {"stone": "siege-castle-stone", "carpentry": "siege-castle-carpentry"}
# The detailed source's longest edge (metres), about the bake's texel.
EDGE = {"stone": 0.022, "carpentry": 0.034}

# ---------------------------------------------------------------- colours (sRGB) and wear

STONE = {
    # base and its light and dark variation, how far a block's own tone strays, relief (metres), roughness
    "limestone": dict(base=(0.735, 0.685, 0.575), dark=(0.52, 0.475, 0.385), light=(0.83, 0.79, 0.69), stray=0.08, amplitude=0.012, rough=0.86),
    "sandstone": dict(base=(0.715, 0.545, 0.36), dark=(0.53, 0.365, 0.225), light=(0.82, 0.68, 0.49), stray=0.10, amplitude=0.013, rough=0.9),
    "granite": dict(base=(0.52, 0.52, 0.515), dark=(0.31, 0.31, 0.325), light=(0.72, 0.71, 0.69), stray=0.09, amplitude=0.010, rough=0.74),
}
BRICK = dict(tones=((0.56, 0.27, 0.185), (0.49, 0.215, 0.155), (0.62, 0.33, 0.215), (0.43, 0.205, 0.17)), mortar=(0.66, 0.60, 0.51), rough=0.88,
             length=0.30, course=0.10, joint=0.016)
LICHEN, GRIME = (0.60, 0.61, 0.44), (0.24, 0.215, 0.18)
WOOD = {"oak": ((0.275, 0.205, 0.14), (0.555, 0.435, 0.31)), "grey": ((0.32, 0.275, 0.22), (0.59, 0.525, 0.435)), "dark": ((0.195, 0.145, 0.10), (0.42, 0.32, 0.225))}
IRON = ((0.13, 0.125, 0.13), (0.33, 0.20, 0.13))
ROOFING = {
    "tile": dict(tones=((0.565, 0.305, 0.21), (0.52, 0.265, 0.185), (0.60, 0.345, 0.24), (0.47, 0.245, 0.185)), course=0.21, wide=0.20, round=0.42, rough=0.82, lip=0.034),
    "slate": dict(tones=((0.265, 0.29, 0.335), (0.22, 0.24, 0.285), (0.33, 0.35, 0.385), (0.30, 0.285, 0.31)), course=0.19, wide=0.24, round=0.0, rough=0.62, lip=0.024),
}
MOSS = (0.335, 0.37, 0.18)
HEMP, LEATHER = ((0.33, 0.255, 0.155), (0.62, 0.51, 0.335)), ((0.215, 0.13, 0.08), (0.42, 0.275, 0.17))
GULES, GOLD = (0.56, 0.035, 0.045), (0.86, 0.62, 0.13)

C, H, L = {}, {}, {}


def use_modules(common, high_to_low, lod_bake):
    """Bind kit_common.py, high_to_low.py and lod_bake.py."""
    C.update(common)
    H.update(high_to_low)
    L.update(lod_bake)
    # The groups are laid out over tens of metres and their beams cross, so a cage measured from them would be far too wide.
    lod_bake["bake_level"].__globals__["reach"] = lambda low, highs: (CAGE, REACH)


def between(lo, hi, *keys):
    return lo + (hi - lo) * C["rnd"](*keys)


def linear(colour):
    colour = np.asarray(colour, dtype=np.float64)
    return np.where(colour <= 0.04045, colour / 12.92, ((np.maximum(colour, 0) + 0.055) / 1.055) ** 2.4)


def mix(a, b, t):
    t = np.asarray(t)[..., None] if np.ndim(t) else t
    return np.asarray(a) * (1 - t) + np.asarray(b) * t


def smooth(lo, hi, x):
    return H["smoothstep"](lo, hi, x)


# ---------------------------------------------------------------- solids

class Solid:
    """A convex or lathed body in its own frame, placed in its piece by ``frame`` (glTF axes). ``surface(p, n, convex)``
    gives relief, sRGB colour, roughness and metal at the source's vertices, in the solid's frame."""

    def __init__(self, bm, frame, surface, low=True, high=True, edge=None):
        self.bm, self.frame, self.surface, self.low, self.high, self.edge = bm, frame, surface, low, high, edge


def hull(points):
    """The convex hull of ``points``, coplanar triangles merged into faces."""
    bm = bmesh.new()
    verts = [bm.verts.new(p) for p in points]
    result = bmesh.ops.convex_hull(bm, input=verts, use_existing_faces=False)
    loose = [v for v in result["geom_interior"] if isinstance(v, bmesh.types.BMVert)]
    if loose:
        bmesh.ops.delete(bm, geom=loose, context="VERTS")
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(0.5), verts=bm.verts[:], edges=bm.edges[:])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return bm


def box_points(size, centre=(0, 0, 0)):
    return [Vector([centre[k] + s[k] * size[k] / 2 for k in range(3)]) for s in ((x, y, z) for x in (-1, 1) for y in (-1, 1) for z in (-1, 1))]


def cut(bm, point, normal):
    """Take off what lies beyond the plane, and close the cut."""
    result = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-6, plane_co=point, plane_no=normal, clear_outer=True)
    border = [e for e in result["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
    if len(border) >= 3:
        bmesh.ops.contextual_create(bm, geom=border)


def wear(bm, key, edge=(0.008, 0.03), tilt=0.12, chips=0, chip=(0.05, 0.11)):
    """Knock a hull's edges off unevenly, each by its own plane, and ``chips`` of its corners deeper."""
    planes = []
    bm.normal_update()
    for index, e in enumerate(sorted(bm.edges, key=lambda e: tuple(round(c, 4) for v in sorted(tuple(v.co) for v in e.verts) for c in v))):
        if len(e.link_faces) != 2 or e.calc_face_angle(0) < math.radians(25):
            continue
        normal = (e.link_faces[0].normal + e.link_faces[1].normal).normalized()
        along = (e.verts[1].co - e.verts[0].co).normalized()
        if along.dot(Vector((0.9, 0.7, 0.5))) < 0:
            along = -along
        middle = (e.verts[0].co + e.verts[1].co) / 2
        depth = between(*edge, key, index, "edge")
        length = (e.verts[1].co - e.verts[0].co).length
        lean = min(tilt, 1.6 * depth / max(length, 0.05)) * between(-1, 1, key, index, "tilt")
        planes.append((middle - normal * depth, (normal + along * lean).normalized()))
    corners = sorted((tuple(round(c, 5) for c in v.co) for v in bm.verts))
    centre = sum((Vector(c) for c in corners), Vector()) / len(corners)
    for k in range(chips):
        corner = Vector(corners[int(C["rnd"](key, k, "corner") * len(corners)) % len(corners)])
        out = (corner - centre).normalized()
        normal = Vector([out[a] + between(-0.45, 0.45, key, k, a) for a in range(3)]).normalized()
        planes.append((corner - normal * between(*chip, key, k, "chip"), normal))
    for point, normal in planes:
        cut(bm, point, normal)
    return bm


def bar_mesh(a, b, ra, rb, sides):
    """A round bar from ``a`` to ``b`` along the local X axis of the returned frame."""
    a, b = Vector(a), Vector(b)
    length = (b - a).length
    bm = bmesh.new()
    rings = []
    for x, r in ((0, ra), (length, rb)):
        rings.append([bm.verts.new((x, r * math.cos(2 * math.pi * (i + 0.5) / sides), r * math.sin(2 * math.pi * (i + 0.5) / sides))) for i in range(sides)])
    for i in range(sides):
        j = (i + 1) % sides
        bm.faces.new((rings[0][i], rings[1][i], rings[1][j], rings[0][j]))
    bm.faces.new(rings[0])
    bm.faces.new(rings[1][::-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return bm, frame_along(a, b, (0, 1, 0))


def frame_along(a, b, up):
    """A frame at ``a`` with X towards ``b`` and Y as near to ``up`` as it can be."""
    x = (Vector(b) - Vector(a)).normalized()
    up = Vector(up)
    if abs(x.dot(up.normalized())) > 0.98:
        up = Vector((1, 0, 0)) if abs(x.x) < 0.9 else Vector((0, 0, 1))
    z = x.cross(up).normalized()
    y = z.cross(x)
    return Matrix.Translation(Vector(a)) @ Matrix((x, y, z)).transposed().to_4x4()


# ---------------------------------------------------------------- surfaces: relief, colour, roughness, metal

def stone_surface(material, key, face=None):
    """Dressed stone, worn: high_to_low's stone relief, and colour that follows it. ``face`` (width, height) dresses the
    outer and inner faces (+Z and -Z) as masons leave them: rough in the middle inside a chiselled margin."""
    look = STONE[material]
    seed = int(C["rnd"](material, key, "seed") * 1e6)
    tone = 1 + between(-1, 1, key, "tone") * look["stray"]
    warm = between(-0.03, 0.03, key, "warm")
    lean = (math.cos(between(0.5, 1.1, key, "lean")), math.sin(between(0.5, 1.1, key, "lean")))

    def surface(p, n, convex):
        axis = np.array((1.0, 0.0, 0.0))
        d = H["relief"]("stone", p, n, convex, EDGE["stone"], look["amplitude"], seed, axis)
        broad, fine = H["fbm"](p, 2.2, 3, seed + 11), H["fbm"](p, 26.0, 3, seed + 12)
        colour = mix(look["base"], look["light"], np.clip(broad * 0.9 + fine * 0.45, 0, 1))
        colour = mix(colour, look["dark"], np.clip(-broad * 0.75 - fine * 0.35, 0, 0.85))
        if material == "sandstone":  # bedding planes
            band = np.sin(2 * math.pi * (p[:, 1] / 0.13 + 0.7 * H["fbm"](p, 1.6, 2, seed + 13)))
            colour = mix(colour, look["dark"], 0.28 * np.clip(band, 0, 1) ** 2)
            d = d - 0.004 * np.clip(band, 0, 1) ** 3
        if material == "granite":  # crystals
            f1, _, ids = H["cells"](p, 0.022, seed + 14)
            colour = mix(colour, (0.80, 0.79, 0.77), 0.55 * (ids > 0.8) * (f1 < 0.011))
            colour = mix(colour, (0.15, 0.15, 0.16), 0.65 * (ids < 0.17) * (f1 < 0.010))
        # Pits, and the point's furrows on a dressed face.
        f1, _, ids = H["cells"](p, 0.05, seed + 16)
        pit = (ids < 0.45) * np.clip(1 - (f1 / (0.010 + 0.018 * ids)) ** 2, 0, 1)
        d = d - 0.007 * pit
        colour = mix(colour, look["dark"], 0.55 * pit)
        if face:
            inside = np.minimum(face[0] / 2 - np.abs(p[:, 0]), face[1] / 2 - np.abs(p[:, 1]))
            boss = smooth(0.045, 0.085, inside + 0.010 * fine) * (np.abs(n[:, 2]) > 0.7)
            rows = np.sin(2 * math.pi * ((p[:, 0] * lean[0] + p[:, 1] * lean[1]) / 0.052 + 0.5 * H["fbm"](p, 7.0, 2, seed + 17)))
            d = d + boss * (0.012 + 0.010 * H["fbm"](p, 6.5, 3, seed + 18) + 0.0035 * rows)
            colour = mix(colour, look["dark"], 0.30 * boss * np.clip(-rows, 0, 1))
            groove = smooth(0.030, 0.050, inside) * (1 - smooth(0.060, 0.090, inside)) * (np.abs(n[:, 2]) > 0.7)
            colour = mix(colour, GRIME, 0.30 * groove)
        # Hollows hold dirt, knocked edges show fresh stone, and lichen grows on what looks up.
        colour = mix(colour, GRIME, 0.6 * smooth(0.25, 1.0, -d / look["amplitude"] - 0.5) * (convex < 0.002))
        colour = mix(colour, look["light"], 0.35 * smooth(0.002, 0.008, convex))
        patch = smooth(0.16, 0.42, H["fbm"](p, 5.0, 3, seed + 15) + 0.16 * np.clip(n[:, 1], 0, 1))
        colour = mix(colour, LICHEN, 0.42 * patch)
        colour = colour * tone * np.array((1 + warm, 1.0, 1 - warm))
        return d, colour, np.full(len(p), look["rough"]) + 0.06 * fine, np.zeros(len(p))
    return surface


def brick_surface(key):
    """Brickwork in running bond on every face, the block a lump of wall."""
    seed = int(C["rnd"]("brick", key, "seed") * 1e6)
    tone = 1 + between(-0.07, 0.07, key, "tone")
    shift = int(between(0, 40, key, "shift"))

    def surface(p, n, convex):
        up = np.abs(n[:, 1]) > 0.7
        side = np.abs(n[:, 0]) > np.abs(n[:, 2])
        u = np.where(up, p[:, 0], np.where(side, p[:, 2], p[:, 0])) + 30.0
        v = np.where(up, p[:, 2], p[:, 1]) + 30.0
        wobble = 0.004 * H["fbm"](p, 9.0, 2, seed)
        row = np.floor((v + wobble) / BRICK["course"])
        along = (u + wobble) / BRICK["length"] + 0.5 * (row % 2)
        col = np.floor(along)
        fu = np.minimum(along - col, 1 - (along - col)) * BRICK["length"]
        fv = (v + wobble) / BRICK["course"] - row
        fv = np.minimum(fv, 1 - fv) * BRICK["course"]
        inside = np.minimum(fu, fv)
        face = smooth(BRICK["joint"] * 0.3, BRICK["joint"] * 0.75, inside)
        pick = H["hashed"](col.astype(np.int64), row.astype(np.int64) + shift, side.astype(np.int64) + 2 * up, seed)
        tones = np.array(BRICK["tones"])
        colour = tones[(pick * len(tones)).astype(int) % len(tones)] * (0.88 + 0.24 * ((pick * 7.31) % 1))[:, None]
        fine, broad = H["fbm"](p, 34.0, 3, seed + 1), H["fbm"](p, 2.4, 3, seed + 2)
        colour = colour * (1 + 0.16 * fine + 0.10 * broad)[:, None]
        mortar = np.array(BRICK["mortar"]) * (1 + 0.14 * fine)[:, None]
        colour = mix(mortar, colour, face)
        colour = mix(colour, GRIME, 0.35 * smooth(0.1, 0.5, -broad))
        colour = mix(colour, (0.75, 0.70, 0.62), 0.30 * smooth(0.24, 0.5, H["fbm"](p, 4.0, 3, seed + 3)))  # efflorescence
        # Some bricks have spalled back.
        spalled = (H["hashed"](col.astype(np.int64), row.astype(np.int64) + shift, side.astype(np.int64) + 2 * up, seed + 9) < 0.08) & (face > 0.5)
        worn = H["relief"]("stone", p, n, convex, EDGE["stone"], 0.007, seed + 4, np.array((1.0, 0.0, 0.0)))
        d = 0.7 * worn - 0.011 * (1 - face) - 0.012 * spalled
        return d, colour * tone, np.full(len(p), BRICK["rough"]), np.zeros(len(p))
    return surface


def timber_surface(wood, key, planks=None, amplitude=0.007):
    """Hewn or sawn wood, the grain along X. ``planks`` = (axis, width): joints across a face made of boards."""
    dark, light = WOOD[wood]
    seed = int(C["rnd"](wood, key, "seed") * 1e6)
    tone = 1 + between(-0.12, 0.12, key, "tone")

    def surface(p, n, convex):
        q, board, joint = p, np.zeros(len(p)), np.zeros(len(p))
        if planks:
            axis, width = planks
            along = p[:, axis] / width + 40.0
            board = np.floor(along)
            off = np.minimum(along - board, 1 - (along - board)) * width
            joint = 1 - smooth(0.004, 0.017, off)
            q = p + np.stack([board * 3.7, board * 1.3 * (axis != 1), board * 2.1 * (axis != 2)], -1)
        d = H["relief"]("timber", q, n, convex, EDGE["carpentry"], amplitude, seed, np.array((1.0, 0.0, 0.0)))
        streak = H["fbm"](q * np.array((1.4, 34.0, 34.0)), 1.0, 3, seed + 21)
        broad = H["fbm"](q * np.array((0.7, 3.0, 3.0)), 1.0, 3, seed + 22)
        own = H["hashed"](board.astype(np.int64), np.zeros(len(p), dtype=np.int64), np.zeros(len(p), dtype=np.int64), seed + 23)
        colour = mix(dark, light, np.clip(0.52 + 0.75 * streak + 0.35 * broad, 0, 1)) * (0.80 + 0.40 * own if planks else np.ones(len(p)))[:, None]
        ends = np.abs(n[:, 0]) > 0.75  # end grain is darker
        colour = mix(colour, dark, 0.45 * ends)
        colour = mix(colour, light, 0.35 * smooth(0.003, 0.010, convex))
        colour = mix(colour, (0.06, 0.045, 0.03), 0.75 * joint)
        d = d - 0.016 * joint + (0.006 * (own - 0.5) if planks else 0)
        return d, colour * tone, 0.80 + 0.08 * streak, np.zeros(len(p))
    return surface


def iron_surface(key):
    seed = int(C["rnd"]("iron", key) * 1e6)

    def surface(p, n, convex):
        rust = smooth(-0.05, 0.4, H["fbm"](p, 7.0, 3, seed))
        colour = mix(IRON[0], IRON[1], 0.8 * rust) * (1 + 0.2 * H["fbm"](p, 40.0, 2, seed + 1))[:, None]
        colour = mix(colour, (0.42, 0.41, 0.40), 0.5 * smooth(0.002, 0.008, convex))
        return 0.002 * H["fbm"](p, 18.0, 2, seed + 2), colour, 0.5 + 0.35 * rust, 0.85 * (1 - 0.8 * rust)
    return surface


def rope_surface(key, turns=0.045):
    """Rope wound side by side round a bar along X."""
    def surface(p, n, convex):
        lay = np.abs(np.sin(math.pi * p[:, 0] / turns))
        twist = np.sin(2 * math.pi * (p[:, 0] / turns * 0.5 + np.arctan2(p[:, 2], p[:, 1]) * 1.6))
        colour = mix(HEMP[0], HEMP[1], np.clip(0.25 + 0.55 * lay + 0.2 * twist, 0, 1))
        return 0.012 * (lay ** 0.6 - 0.6), colour, np.full(len(p), 0.95), np.zeros(len(p))
    return surface


def leather_surface(key):
    seed = int(C["rnd"]("leather", key) * 1e6)

    def surface(p, n, convex):
        f = H["fbm"](p, 9.0, 4, seed)
        colour = mix(LEATHER[0], LEATHER[1], np.clip(0.45 + f + 6 * convex, 0, 1))
        seam = np.abs(np.abs(p[:, 0]) - 0.17) < 0.012
        return 0.006 * f - 0.006 * seam, mix(colour, LEATHER[0], 0.7 * seam), np.full(len(p), 0.72), np.zeros(len(p))
    return surface


def roof_surface(cover, key, sides, gable=None):
    """Courses of tiles or slates, each lapping the one below. ``sides`` is the pyramid's (0: a gabled bay along Z).
    Surfaces that look down are the rafters and boards; a bay's ends are boarded gables."""
    look = ROOFING[cover]
    seed = int(C["rnd"](cover, key, "seed") * 1e6)
    boards = timber_surface("dark", f"{cover}-{key}-boards", planks=(2, 0.24))
    gables = timber_surface("oak", f"{cover}-{key}-gable", planks=(0, 0.22))

    def surface(p, n, convex):
        if sides:
            turn = np.round(np.arctan2(n[:, 0], n[:, 2]) / (2 * math.pi / sides))
            angle = turn * 2 * math.pi / sides
            out = np.stack([np.sin(angle), np.zeros(len(p)), np.cos(angle)], -1)
            u = p[:, 0] * np.cos(angle) - p[:, 2] * np.sin(angle)
            slope = np.hypot(np.sum(p * out, axis=1), p[:, 1])  # measured in from the eaves below
        else:
            turn = np.sign(n[:, 0])
            out = np.stack([turn, np.zeros(len(p)), np.zeros(len(p))], -1)
            u = p[:, 2]
        down = np.maximum(np.hypot(n[:, 1], np.sum(n * out, axis=1)), 1e-6)
        fall = (np.sum(p * out, axis=1) * n[:, 1] - p[:, 1] * np.sum(n * out, axis=1)) / down  # grows down the slope
        s = fall / look["course"] + 60.0
        wide = look["wide"]
        def tile(course):
            across = u / wide + 0.5 * (course % 2) + 0.06 * (H["hashed"](course.astype(np.int64), turn.astype(np.int64), seed) - 0.5) + 60.0
            index = np.floor(across)
            return index, across - index
        # A course's lower edge is rounded (tiles) or a little ragged (slates): what is past it belongs to the next one.
        course = np.floor(s)
        index, f = tile(course)
        bow = look["round"] * (1 - np.sqrt(np.clip(1 - (2 * f - 1) ** 2, 0, 1)))
        ragged = 0.10 * H["hashed"](index.astype(np.int64), course.astype(np.int64), turn.astype(np.int64), seed + 1)
        below = s - course > 1 - bow - ragged
        course = np.where(below, course + 1, course)
        index, f = tile(course)
        within = np.where(below, s - course + 1, s - course)  # 0 under the course above, 1 at its own edge
        within = np.where(below, np.clip(s - course + 1, 0, 1) * 0.12, within)
        gap = np.minimum(f, 1 - f) * wide
        joint = 1 - smooth(0.003, 0.013, gap)
        ident = (index.astype(np.int64), course.astype(np.int64), turn.astype(np.int64))
        pick, lift = H["hashed"](*ident, seed + 2), H["hashed"](*ident, seed + 3)
        tones = np.array(look["tones"])
        fine = H["fbm"](p, 30.0, 2, seed + 4)
        colour = tones[(pick * len(tones)).astype(int) % len(tones)] * (0.86 + 0.28 * lift)[:, None] * (1 + 0.14 * fine)[:, None]
        shade = smooth(0.0, 0.28, within)  # the shadow and dirt under a course
        colour = colour * (0.45 + 0.55 * shade)[:, None]
        colour = mix(colour, (0.08, 0.065, 0.055), 0.6 * joint)
        moss = smooth(0.22, 0.45, H["fbm"](p, 1.7, 4, seed + 5) + 0.10 * (1 - shade))
        colour = mix(colour, MOSS, 0.55 * moss)
        d = look["lip"] * (within - 0.55) + 0.010 * (lift - 0.5) * within - 0.010 * joint
        rough, metal = np.full(len(p), look["rough"]) + 0.1 * moss, np.zeros(len(p))
        for where, other, turned in ((n[:, 1] < -0.5, boards, (2, 1, 0)), ((np.abs(n[:, 2]) > 0.8) & (not sides), gables, (1, 0, 2))):
            if where.any():
                od, oc, orough, _ = other(p[where][:, turned], n[where][:, turned], convex[where])
                d[where], colour[where], rough[where] = od, oc, orough
        return d, colour, rough, metal
    return surface


def cloth_surface(p, n, convex):
    """The banner: gules, a tower or between two bars, worked in the cloth's own metres (0..2.3 by 0..1.35)."""
    x, y = p[:, 0], -p[:, 1]
    gold = ((np.abs(y - 0.16) < 0.045) | (np.abs(y - 1.19) < 0.045)) & (x < 2.0)
    cx, foot = 0.78, 1.02
    body = (np.abs(x - cx) < 0.20) & (y > 0.48) & (y < foot)
    head = (np.abs(x - cx) < 0.27) & (y > 0.40) & (y < 0.55)
    crenel = (np.abs(x - cx) < 0.27) & (y > 0.31) & (y < 0.41) & (np.abs(((x - cx + 0.27) / 0.108) % 2 - 0.5) < 0.5)
    base = (np.abs(x - cx) < 0.26) & (y > 0.95) & (y < foot)
    door = (np.abs(x - cx) < 0.075) & (y > 0.80) & (y < foot) | (np.hypot(x - cx, y - 0.80) < 0.075)
    slit = (np.abs(x - cx) < 0.022) & (y > 0.58) & (y < 0.70)
    charge = (body | head | crenel | base) & ~door & ~slit
    weave = 0.5 + 0.5 * np.sin(x * 420) * np.sin(y * 420)
    colour = mix(GULES, GOLD, (gold | charge).astype(float)) * (0.92 + 0.08 * weave)[:, None]
    colour = colour * (1 - 0.18 * smooth(0.1, 0.5, H["fbm"](p, 2.0, 3, 77)))[:, None]
    colour = mix(colour, (0.25, 0.02, 0.03), 0.5 * (x < 0.035))
    return np.zeros(len(p)), colour, np.full(len(p), 0.9), np.zeros(len(p))


# ---------------------------------------------------------------- pieces

HERE = Matrix.Identity(4)


def dress(material, key, face=None):
    return brick_surface(key) if material == "brick" else stone_surface(material, f"{material}-{key}", face)


def block(material, size, key, chips, edge=(0.006, 0.026), centre=(0, 0, 0)):
    return Solid(wear(hull(box_points(size, centre)), f"{material}-{key}", edge, chips=chips), HERE, dress(material, key, size[:2] if not any(centre) else None))


def stone_piece(material, part, variant):
    key = f"{part}-{variant}"
    if part == "fragment":
        # About a cube of half extent 0.25, broken all round; exported four times as large, for half extents of 1.
        bm = hull(box_points((0.5, 0.5, 0.5)))
        wear(bm, f"{material}-{key}", (0.02, 0.075), tilt=0.5, chips=5, chip=(0.05, 0.15))
        return [Solid(bm, HERE, dress(material, key))]
    if part == "boulder":
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=3, radius=0.35)
        for v in bm.verts:
            p = np.array([tuple(v.co)])
            v.co *= 1 + 0.085 * float(H["fbm"](p, 4.0, 2, 500 + variant)[0]) + 0.02 * float(H["fbm"](p, 11.0, 2, 520 + variant)[0])
        return [Solid(bm, HERE, dress(material, key))]
    if part.startswith("voussoir"):
        n = int(part.split("-")[1])
        spread = math.tan(math.pi / n)
        outer = UNIT * (1 + spread)
        points = [Vector((x * wide, y * UNIT / 2, z)) for z, wide in ((-UNIT / 2, UNIT), (UNIT / 2, outer)) for x in (-1, 1) for y in (-1, 1)]
        return [Solid(wear(hull(points), f"{material}-{key}", (0.006, 0.026), chips=1), HERE, dress(material, key, (outer * 2, UNIT)))]
    if part == "loop":
        # Two jambs, the slit narrow outside and splayed inside, with a round oillet halfway up.
        solids = []
        for side in (-1, 1):
            points = [Vector((side * x, y * UNIT / 2, z * UNIT / 2)) for z, near in ((1, 0.055), (0.55, 0.055), (-1, 0.26)) for x in (near, UNIT) for y in (-1, 1)]
            solids.append(Solid(wear(hull(points), f"{material}-{key}-{side}", (0.006, 0.022), chips=1), HERE, dress(material, f"{key}-{side}")))
        return solids
    if part == "merlon":
        w, h, t = PARTS[part][1][0][1]
        body = block(material, (w - 0.05, h - 0.17, t - 0.05), f"{key}-body", 1, centre=(0, -0.085, 0))
        cap = [Vector((x * w / 2, y, z * t / 2)) for y in (h / 2 - 0.17, h / 2 - 0.075) for x in (-1, 1) for z in (-1, 1)]
        cap += [Vector((x * (w / 2 - 0.03), h / 2, z * 0.05)) for x in (-1, 1) for z in (-1, 1)]
        return [body, Solid(wear(hull(cap), f"{material}-{key}-cap", (0.006, 0.02), chips=1), HERE, dress(material, f"{key}-cap"))]
    if part == "arch":
        return arch(material, key)
    return [block(material, PARTS[part][1][0][1], key, variant % 3)]


def arch(material, key):
    """A segmental arch of wedge stones in its spandrels: 4.2 m wide, 1.2 high, open 2.4 m below."""
    half, high, deep, span, rise = 2.1, 1.2, UNIT / 2, 1.2, 0.6
    radius = (span ** 2 + rise ** 2) / (2 * rise)
    centre = rise - radius
    lean = math.asin(span / radius)
    solids = []
    count = 7
    ring = 0.40
    def at(angle, r):
        return (r * math.sin(angle), centre + r * math.cos(angle))
    for i in range(count):
        a, b = (-lean + 2 * lean * k / count for k in (i, i + 1))
        outer = radius + ring + (0.12 if i == count // 2 else 0)
        profile = [at(a, radius), at(b, radius), at(b, outer), at(a, outer)]
        proud = deep if i != count // 2 else deep
        points = [Vector((x, min(y, high), z)) for x, y in profile for z in (-proud, proud)]
        solids.append(Solid(wear(hull(points), f"{material}-{key}-{i}", (0.006, 0.02)), HERE, dress(material, f"{key}-{i}")))
    # The spandrels' stones stand a little back from the ring.
    back = deep - 0.025
    for side in (-1, 1):
        for level, (lo, hi) in enumerate(((0.0, 0.6), (0.6, 1.2))):
            inner = 1.2 if level == 0 else 1.0
            edges = [inner, half] if level == 0 else [inner - 0.75, inner + 0.3, half]
            for k, (x0, x1) in enumerate(zip(edges, edges[1:])):
                points = [Vector((side * x, y, z)) for x in (x0, x1) for y in (lo, hi) for z in (-back, back)]
                solids.append(Solid(wear(hull(points), f"{material}-{key}-s{side}{level}{k}", (0.006, 0.02)), HERE, dress(material, f"{key}-s{side}{level}{k}")))
    points = [Vector((x, y, z)) for x in (-0.25, 0.25) for y in (0.95, high) for z in (-back, back)]
    solids.append(Solid(hull(points), HERE, dress(material, f"{key}-top")))
    return solids


def strap(lo, hi, key, frame=HERE):
    centre, size = [(a + b) / 2 for a, b in zip(lo, hi)], [b - a for a, b in zip(lo, hi)]
    return Solid(hull(box_points(size, centre)), frame, iron_surface(key), low=False)


def timber_piece(part, variant):
    key = f"{part}-{variant}"
    if part == "fragment":
        bm = wear(hull(box_points((0.5, 0.5, 0.5))), f"timber-{key}", (0.01, 0.03), tilt=0.3, chips=3, chip=(0.05, 0.16))
        return [Solid(bm, HERE, timber_surface("oak", key, planks=(2, 0.25)))]
    (w, h, t) = PARTS[part][1][0][1]
    if part == "door":
        # Boards up and down, three iron straps with studs, a ring; the worn face towards +Z.
        upright = Matrix(((0, -1, 0, 0), (1, 0, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1)))
        solids = [Solid(wear(hull(box_points((h, w, t - 0.03))), key, (0.004, 0.012)), upright, timber_surface("oak", key, planks=(1, 0.267)))]
        for k, y in enumerate((-1.25, 0.0, 1.25)):
            for z, side in ((t / 2 - 0.018, 1), (-t / 2 + 0.018, -1)):
                solids.append(strap((-w / 2 + 0.03, y - 0.065, z - 0.02), (w / 2 - 0.03, y + 0.065, z + 0.02), f"{key}-{k}-{side}"))
                for i in range(6):
                    x = -w / 2 + 0.13 + i * (w - 0.26) / 5
                    stud = bmesh.new()
                    bmesh.ops.create_icosphere(stud, subdivisions=2, radius=0.038)
                    solids.append(Solid(stud, Matrix.Translation((x, y, z + side * 0.018)), iron_surface(f"{key}-stud-{k}-{i}"), low=False))
        return solids
    # Decks: boards on the tower's joists, a trapdoor in one corner.
    lay = Matrix(((1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1)))
    solids = [Solid(wear(hull(box_points((w, h, t))), key, (0.006, 0.02)), lay, timber_surface("grey", key, planks=(2, 0.24)))]
    x, z = w / 2 - 0.65, t / 2 - 0.65
    for k in (-1, 1):
        solids.append(strap((x - 0.40, h / 2 - 0.03, z + k * 0.27 - 0.035), (x + 0.36, h / 2 + 0.014, z + k * 0.27 + 0.035), f"{key}-{k}"))
    return solids


def roof_piece(cover, part, variant):
    key = f"{part}-{variant}"
    if part == "fragment":
        bm = wear(hull(box_points((0.5, 0.5, 0.5))), f"{cover}-{key}", (0.01, 0.05), tilt=0.4, chips=4, chip=(0.05, 0.15))
        return [Solid(bm, HERE, roof_surface(cover, key, 0))]
    boxes = PARTS[part][1]
    top = boxes[-1][0][1] + boxes[-1][1][1] / 2
    if part == "roof-bay":
        long = boxes[0][1][2]
        points = [Vector((x, y, z * long / 2)) for x, y in ((-3.12, -0.10), (3.12, -0.10), (3.12, 0.0), (-3.12, 0.0), (0, top)) for z in (-1, 1)]
        return [Solid(hull(points), HERE, roof_surface(cover, key, 0))]
    if part.startswith("roof-r"):
        sides = int(part[6:])
        apothem = ring_radius(sides) + 0.22
    else:
        sides = 4
        apothem = (2 * int(part[6:]) + 1) * UNIT / 2 + 0.25
    bm = bmesh.new()
    rings = []
    # The eaves sweep out: the foot is flatter than the spire.
    for y, share in ((-0.06, 0.985), (0.0, 1.0), (0.20 * top, 0.735), (0.94 * top, 0.052)):
        r = apothem * share / math.cos(math.pi / sides)
        rings.append([bm.verts.new((r * math.sin(2 * math.pi * (i + 0.5) / sides), y, r * math.cos(2 * math.pi * (i + 0.5) / sides))) for i in range(sides)])
    for lower, upper in zip(rings, rings[1:]):
        for i in range(sides):
            j = (i + 1) % sides
            bm.faces.new((lower[i], lower[j], upper[j], upper[i]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    cap, frame = bar_mesh((0, 0.92 * top, 0), (0, top + 0.12, 0), apothem * 0.085, 0.025, 6)
    ball = bmesh.new()
    bmesh.ops.create_icosphere(ball, subdivisions=1, radius=0.085)
    return [Solid(bm, HERE, roof_surface(cover, key, sides)), Solid(cap, frame, iron_surface(f"{cover}-{key}-cap")),
            Solid(ball, Matrix.Translation((0, top + 0.16, 0)), iron_surface(f"{cover}-{key}-ball"))]


def beam(a, b, width, depth, key, up=None, wood="oak"):
    """A hewn beam from ``a`` to ``b``, ``width`` across and ``depth`` along ``up``."""
    a, b = Vector(a), Vector(b)
    if up is None:
        up = (1, 0, 0) if abs((b - a).y) > 1.0 else (0, 1, 0)
        if abs((b - a).y) > 1.0:
            width, depth = depth, width
    length = (b - a).length
    bm = wear(hull(box_points((length, depth, width), (length / 2, 0, 0))), key, (0.010, 0.028), tilt=0.02)
    return Solid(bm, frame_along(a, b, up), timber_surface(wood, key))


def bar(a, b, ra, rb, sides, surface):
    bm, frame = bar_mesh(a, b, ra, rb, sides)
    return Solid(bm, frame, surface)


def trebuchet_frame():
    """Two trestles on a sledge with a trough and a windlass. The beam swings between them, its long end towards +Z when
    it is down; the hinge is ``axle`` above the origin."""
    top = TREBUCHET["axle"]
    solids = []
    count = 0
    def add(a, b, width, depth, wood="oak"):
        nonlocal count
        count += 1
        solids.append(beam(a, b, width, depth, f"frame-{count}", wood=wood))
    for x in (-1.25, 1.25):
        side = math.copysign(1, x)
        out = x * 1.25
        add((out, 0.18, -4.2), (out, 0.18, 6.6), 0.38, 0.36)
        for z in (-3.2, 3.2):
            add((out, 0.3, z), (x, top - 0.1, z * 0.05), 0.28, 0.32)
        add((out, 0.3, 0.0), (x, top - 0.25, 0.0), 0.26, 0.28)
        for height, reach in ((0.36, 2.05), (0.66, 1.12)):
            lean = out + (x - out) * height
            add((lean + side * 0.13, top * height, -reach - 0.18), (lean + side * 0.13, top * height, reach + 0.18), 0.14, 0.22, "dark")
            for z in (-reach, 0.0, reach):  # pegs through the braces
                solids.append(bar((lean + side * 0.05, top * height, z), (lean + side * 0.25, top * height, z), 0.035, 0.03, 6, timber_surface("grey", f"peg-{side}-{height}-{z}")))
        add((x * 2.6, 0.15, 0.0), (x * 1.05, top * 0.72, 0.0), 0.2, 0.22)
        add((x * 2.72, 0.12, 0.0), (out, 0.12, 0.0), 0.26, 0.24)
        add((x, top + 0.02, -0.55), (x, top + 0.02, 0.55), 0.32, 0.36, "dark")
        bearing = Vector((x, top, 0))
        step = Vector((side, 0, 0))
        solids.append(bar(bearing - step * 0.21, bearing + step * 0.30, 0.25, 0.25, 12, iron_surface(f"bearing-{side}")))
        # Lashings where the legs meet the head, and at their feet.
        for z in (-1, 1):
            foot, head = Vector((out, 0.3, z * 3.2)), Vector((x, top - 0.1, z * 0.16))
            way = (head - foot).normalized()
            solids.append(bar(foot + way * 0.42, foot + way * 0.72, 0.235, 0.235, 8, rope_surface("foot")))
            solids.append(bar(head - way * 0.95, head - way * 0.62, 0.235, 0.235, 8, rope_surface("head")))
    for z in (-3.9, -2.2, 2.9, 4.6, 6.3):
        add((-1.78, 0.32, z), (1.78, 0.32, z), 0.24, 0.2, "dark")
    for k, x in enumerate((-0.45, -0.15, 0.15, 0.45)):
        solids.append(beam((x, 0.06, -3.6), (x, 0.06, 6.4), 0.285, 0.09, f"trough-{k}", up=(0, 1, 0), wood="grey"))
    solids.append(bar((-1.5, top, 0), (1.5, top, 0), 0.13, 0.13, 12, iron_surface("axle")))
    drum = Vector((0, 0.95, 6.1))
    for x in (-1.56, 1.56):
        add((x, 0.3, 6.1), (x, 1.32, 6.1), 0.26, 0.4)
    solids.append(bar(drum - Vector((1.75, 0, 0)), drum + Vector((1.75, 0, 0)), 0.15, 0.15, 10, timber_surface("grey", "drum")))
    solids.append(bar(drum - Vector((0.55, 0, 0)), drum + Vector((0.55, 0, 0)), 0.205, 0.205, 12, rope_surface("winding")))
    for x in (-1.95, 1.95):
        hub = Vector((x, drum.y, drum.z))
        for turn in range(4):
            angle = turn * math.pi / 2 + 0.4
            solids.append(bar(hub, hub + Vector((0, math.sin(angle), math.cos(angle))) * 0.8, 0.052, 0.036, 6, timber_surface("grey", f"spike-{x}-{turn}")))
        solids.append(bar(hub - Vector((math.copysign(0.23, x), 0, 0)), hub + Vector((math.copysign(0.1, x), 0, 0)), 0.22, 0.22, 10, timber_surface("dark", f"hub-{x}")))
    return solids


def trebuchet_arm():
    """The throwing beam along Z about its middle, the counterweight's end towards -Z."""
    half = (TREBUCHET["longArm"] + TREBUCHET["shortArm"]) / 2
    hinge = -half + TREBUCHET["shortArm"]
    solids = []
    def spar(a, b, width, depth, key):
        solids.append(beam((0, 0, a), (0, 0, b), width, depth, f"arm-{key}", up=(0, 1, 0)))
    spar(-half - 0.15, hinge + 1.4, 0.44, 0.56, 1)
    spar(-half + 0.1, hinge + 3.4, 0.34, 0.42, 2)
    spar(-half + 0.4, half, 0.22, 0.27, 3)
    for k, (at, width, depth) in enumerate(((-half + 0.2, 0.47, 0.59), (hinge - 0.55, 0.47, 0.59), (hinge + 0.55, 0.47, 0.59))):
        solids.append(Solid(hull(box_points((width, depth, 0.11), (0, 0, at))), HERE, iron_surface(f"band-{k}")))
    for k, (at, r, long) in enumerate(((hinge + 1.25, 0.345, 0.34), (hinge + 2.35, 0.255, 0.28), (hinge + 3.2, 0.255, 0.28), (half - 0.6, 0.165, 0.22))):
        solids.append(bar((0, 0, at - long / 2), (0, 0, at + long / 2), r, r, 10, rope_surface(f"arm-{k}")))
    solids.append(bar((0, 0, half - 0.02), (0, 0.03, half + 0.24), 0.045, 0.026, 8, iron_surface("prong")))
    solids.append(bar((-0.32, 0, -half), (0.32, 0, -half), 0.07, 0.07, 8, iron_surface("pin")))
    return solids


def trebuchet_chest():
    """The counterweight: a planked chest of half extent ``chestHalf``, heaped with earth and stones."""
    r = TREBUCHET["chestHalf"]
    solids = [Solid(wear(hull(box_points((2 * r, 2 * r, 2 * r))), "chest", (0.008, 0.02)), HERE, timber_surface("oak", "chest", planks=(1, 2 * r / 5)))]
    for x in (-0.8, 0.8):
        solids.append(Solid(hull(box_points((0.10, 2 * r + 0.045, 2 * r + 0.045), (r * x, 0, 0))), HERE, iron_surface(f"chest-{x}")))
        solids.append(bar((r * x, r, 0), (r * x, r + 0.09, 0), 0.07, 0.045, 8, iron_surface(f"eye-{x}")))
    heap = bmesh.new()
    bmesh.ops.create_icosphere(heap, subdivisions=2, radius=1)
    for v in heap.verts:
        v.co = Vector((v.co.x * r * 0.72, max(v.co.y, -0.2) * 0.17, v.co.z * r * 0.9))
    solids.append(Solid(heap, Matrix.Translation((0, r - 0.02, 0)), stone_surface("limestone", "heap")))
    return solids


def trebuchet_pouch():
    """The sling's leather cup, for a stone of radius 1; open towards -Y. Built at a third of its size."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=0.34)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-5, plane_co=(0, 0.0, 0), plane_no=(0, -1, 0), clear_outer=True)
    border = [e for e in bm.edges if len(e.link_faces) == 1]
    bmesh.ops.contextual_create(bm, geom=border)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return [Solid(bm, HERE, leather_surface("pouch"))]


def standard_pole():
    solids = [Solid(wear(hull(box_points((1.1, 0.26, 1.1), (0, 0.13, 0))), "plinth", (0.01, 0.03), chips=1), HERE, stone_surface("limestone", "plinth")),
              Solid(wear(hull(box_points((0.78, 0.16, 0.78), (0, 0.32, 0))), "plinth-2", (0.01, 0.025)), HERE, stone_surface("limestone", "plinth-2")),
              bar((0, 0.38, 0), (0, 5.0, 0), 0.072, 0.05, 8, timber_surface("grey", "pole")),
              bar((0, 0.40, 0), (0, 0.62, 0), 0.11, 0.095, 8, iron_surface("socket"))]
    for y, r0, r1, long in ((5.0, 0.085, 0.085, 0.05), (5.05, 0.055, 0.005, 0.30)):
        solids.append(bar((0, y, 0), (0, y + long, 0), r0, r1, 8, iron_surface(f"finial-{y}")))
    return solids


def standard_cloth():
    """The banner flat in the XY plane from the pole at x = 0.07, its top at y = 4.9: a grid the game waves. Two-sided by
    its two skins, and swallow-tailed."""
    bm = bmesh.new()
    long, high = 12, 6
    skins = []
    for z in (0.004, -0.004):
        grid = []
        for row in range(high + 1):
            line = []
            for col in range(long + 1):
                u, v = col / long, row / high
                tail = 1.0 - 0.28 * (1.0 - abs(v * 2 - 1)) * u
                line.append(bm.verts.new((u * 2.3 * tail, -v * 1.35, z)))
            grid.append(line)
        skins.append(grid)
        for row in range(high):
            for col in range(long):
                quad = (grid[row + 1][col], grid[row + 1][col + 1], grid[row][col + 1], grid[row][col])
                bm.faces.new(quad if z > 0 else quad[::-1])
    return [Solid(bm, Matrix.Translation((0.07, 4.9, 0)), cloth_surface)]


ENGINE = {"trebuchet.frame": trebuchet_frame, "trebuchet.arm": trebuchet_arm, "trebuchet.chest": trebuchet_chest, "trebuchet.pouch": trebuchet_pouch,
          "standard.pole": standard_pole, "standard.cloth": standard_cloth}
# Pieces built smaller than they are used, so they take their share of the atlas: name -> what they are scaled by after the bake.
AFTER = {"fragment": 4.0, "boulder": 1 / 0.35, "trebuchet.pouch": 1 / 0.34}


def piece_names(group):
    """[(name, part, variant)] of a group: ``limestone.stretcher.0``, ``tile.roof-r8.0``, ``trebuchet.arm.0``."""
    return [(f"{part}.{v}" if group == "engine" else f"{group}.{part}.{v}", part, v) for part in GROUPS[group] for v in range(VARIANTS.get(part, 1))]


def solids_of(group, part, variant):
    if group == "engine":
        return ENGINE[part]()
    if group == "timber":
        return timber_piece(part, variant)
    if group in COVERS:
        return roof_piece(group, part, variant)
    return stone_piece(group, part, variant)


# ---------------------------------------------------------------- meshes

AXES = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))  # glTF to Blender


def as_object(bm, name, collection):
    bm.normal_update()
    data = bpy.data.meshes.new(name)
    bm.to_mesh(data)
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    return obj


def source_material():
    """Colour, roughness and metal from the source's own vertices."""
    mat = bpy.data.materials.get("siege-source")
    if mat:
        return mat
    mat = bpy.data.materials.new("siege-source")
    mat.use_nodes = True
    tree = mat.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    colour, surface = tree.nodes.new("ShaderNodeVertexColor"), tree.nodes.new("ShaderNodeVertexColor")
    colour.layer_name, surface.layer_name = "Colour", "Surface"
    tree.links.new(colour.outputs["Color"], bsdf.inputs["Base Color"])
    separate = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(surface.outputs["Color"], separate.inputs["Color"])
    tree.links.new(separate.outputs["Green"], bsdf.inputs["Roughness"])
    tree.links.new(separate.outputs["Blue"], bsdf.inputs["Metallic"])
    return mat


def source_of(solid, name, collection, edge):
    """The solid's detailed source: its hull split to ``edge``, displaced and coloured by its surface, in its own frame."""
    obj = as_object(solid.bm.copy(), name, collection)
    H["split_to"](obj, edge)
    mesh = obj.data
    count = len(mesh.vertices)
    p, n = np.empty(count * 3), np.empty(count * 3)
    mesh.vertices.foreach_get("co", p)
    mesh.vertices.foreach_get("normal", n)
    p, n = p.reshape(-1, 3), n.reshape(-1, 3)
    edges, degree = H["neighbourhood"](mesh)
    convex = H["convexity"](p, n, edges, degree)
    d, colour, rough, metal = solid.surface(p, n, convex)
    mesh.vertices.foreach_set("co", (p + n * np.asarray(d)[:, None]).ravel())
    for layer, values in (("Colour", linear(np.clip(colour, 0.0, 1.0))), ("Surface", np.stack([np.ones(count), np.clip(rough, 0.05, 1), np.clip(metal, 0, 1)], -1))):
        attribute = mesh.color_attributes.new(layer, "FLOAT_COLOR", "POINT")
        attribute.data.foreach_set("color", np.concatenate([values, np.ones((count, 1))], -1).astype(np.float32).ravel())
    mesh.shade_smooth()
    mesh.materials.append(source_material())
    return obj


def build_piece(name, group, part, variant, index, place, collection, atlas, want_low=True):
    """The game mesh and the source of one piece, standing at ``place`` (glTF axes)."""
    lows, highs = [], []
    for k, solid in enumerate(solids_of(group, part, variant)):
        world = AXES @ Matrix.Translation(place) @ solid.frame
        if solid.high:
            obj = source_of(solid, f"high.{name}.{k}", collection, EDGE[atlas])
            obj.matrix_world = world
            highs.append(obj)
        if solid.low and want_low:
            low = as_object(solid.bm, f"low.{name}.{k}", collection)
            attribute = low.data.attributes.new("piece", "INT", "FACE")
            attribute.data.foreach_set("value", np.full(len(low.data.polygons), index, dtype=np.int32))
            low.data.transform(world)
            lows.append(low)
        solid.bm.free()
    bpy.context.view_layer.update()
    return lows, highs


def layout(pieces, group):
    """Where each piece stands while its group is baked: in rows, clear of each other."""
    places, x, z, deep = [], 0.0, 0.0, 0.0
    for name, part, _ in pieces:
        if part in PARTS:
            size = [max(abs(c[k]) + s[k] / 2 for c, s in PARTS[part][1]) * 2 + 0.8 for k in range(3)]
        else:
            size = {"trebuchet.frame": (7.5, 7, 13.5), "trebuchet.arm": (1, 1, 11), "trebuchet.chest": (2, 2, 2), "standard.cloth": (5.2, 2, 1), "standard.pole": (1.5, 5, 1.5)}.get(part, (1, 1, 1))
        if x + size[0] > 24 and x > 0:
            x, z, deep = 0.0, z + deep + GAP, 0.0
        places.append(Vector((x + size[0] / 2, 0, z + size[2] / 2)))
        x += size[0] + GAP
        deep = max(deep, size[2])
    return places


def remove(objects):
    meshes = [obj.data for obj in objects]
    for obj in objects:
        bpy.data.objects.remove(obj)
    for mesh in meshes:
        if mesh.users == 0:
            bpy.data.meshes.remove(mesh)


def bake_group(group, atlas, size, collection):
    """Bake one group onto a ``size`` texel square. Returns its pieces' meshes and the three maps' pixels, bottom-up."""
    pieces = piece_names(group)
    places = layout(pieces, group)
    lows, highs, source = [], [], 0
    for index, ((name, part, variant), place) in enumerate(zip(pieces, places)):
        low, high = build_piece(name, group, part, variant, index, place, collection, atlas)
        lows += low
        highs += high
        source += sum(len(obj.data.polygons) for obj in high)
    # One source object bakes faster than hundreds.
    with bpy.context.temp_override(active_object=highs[0], object=highs[0], selected_editable_objects=highs):
        bpy.ops.object.join()
    highs = highs[:1]
    low, images, observations = L["bake_level"](lows, highs, size, SAMPLES, MARGIN, occlusion=True)
    maps = {kind: L["pixels"](image)[..., :3].copy() for kind, image in images.items()}
    for image in images.values():
        bpy.data.images.remove(image)
    remove(highs)
    of = np.empty(len(low.data.polygons), dtype=np.int32)
    low.data.attributes["piece"].data.foreach_get("value", of)
    meshes = []
    for index, ((name, part, variant), place) in enumerate(zip(pieces, places)):
        bm = bmesh.new()
        bm.from_mesh(low.data)
        bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[bm.faces[i] for i in np.nonzero(of != index)[0]], context="FACES")
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        bm.transform(Matrix.Scale(AFTER.get(part, 1.0), 4) @ Matrix.Translation(-(AXES @ place)))
        data = bpy.data.meshes.new(name)
        bm.to_mesh(data)
        bm.free()
        data.materials.clear()
        meshes.append((name, group, part, variant, data))
    remove([low])
    observations.update(group=group, source=source)
    return meshes, maps, observations


def atlas_material(name, colour, normal, orm):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")

    def texture(kind, pixels, is_colour):
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = C["make_image"](f"{name}-{kind}", pixels[::-1], is_colour)
        return node
    tree.links.new(texture("colour", colour, True).outputs["Color"], bsdf.inputs["Base Color"])
    normal_map = tree.nodes.new("ShaderNodeNormalMap")  # exported as normalTexture; the build marks it object space
    tree.links.new(texture("normal", normal, False).outputs["Color"], normal_map.inputs["Color"])
    tree.links.new(normal_map.outputs["Normal"], bsdf.inputs["Normal"])
    separate = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(texture("orm", orm, False).outputs["Color"], separate.inputs["Color"])
    tree.links.new(separate.outputs["Red"], L["occlusion_socket"](mat))
    tree.links.new(separate.outputs["Green"], bsdf.inputs["Roughness"])
    tree.links.new(separate.outputs["Blue"], bsdf.inputs["Metallic"])
    return mat


def build_atlas(atlas, edge, collection):
    """Every piece of an atlas's four groups, and their one material."""
    half = edge // 2
    maps = {kind: np.zeros((edge, edge, 3), dtype=np.float32) for kind in ("colour", "normal", "orm")}
    objects, infos, bakes = [], [], []
    for quarter, group in enumerate(ATLASES[atlas]):
        meshes, group_maps, observations = bake_group(group, atlas, half, collection)
        bakes.append(observations)
        column, row = quarter % 2, quarter // 2
        for kind, pixels in group_maps.items():
            maps[kind][row * half:(row + 1) * half, column * half:(column + 1) * half] = pixels
        for name, group, part, variant, data in meshes:
            uvs = np.empty(len(data.loops) * 2, dtype=np.float32)
            data.uv_layers[0].data.foreach_get("uv", uvs)
            uvs = (uvs.reshape(-1, 2) + (column, row)) / 2
            data.uv_layers[0].data.foreach_set("uv", uvs.astype(np.float32).ravel())
            for layer in [a.name for a in data.attributes if a.name == "piece"]:
                data.attributes.remove(data.attributes[layer])
            white = data.color_attributes.new("COLOR_0", "BYTE_COLOR", "POINT")
            white.data.foreach_set("color", np.ones(len(data.vertices) * 4, dtype=np.float32))
            obj = bpy.data.objects.new(name, data)
            collection.objects.link(obj)
            objects.append(obj)
            infos.append(info(name, group, part, variant, data))
    material = atlas_material(MATERIALS[atlas], maps["colour"], maps["normal"], maps["orm"])
    for obj in objects:
        obj.data.materials.append(material)
    return objects, infos, bakes


def info(name, group, part, variant, data):
    """What the descriptor says of a piece."""
    entry = {"name": name, "part": part, "variant": variant, "triangles": len(data.polygons)}
    if group != "engine":
        entry["material"] = group
    if part in PARTS or part == "standard.pole":
        kind, boxes, fill = PARTS["standard" if part == "standard.pole" else part]
        entry["class"] = kind
        entry["fill"] = fill
        entry["collisionProxies"] = [C["proxy"](f"{part}-{k}", "solid", [c - s / 2 for c, s in zip(*box)], [c + s / 2 for c, s in zip(*box)]) for k, box in enumerate(boxes)]
        if group != "engine":
            volume = sum(math.prod(size) for _, size in boxes)
            entry["density"] = DENSITY[group]
            entry["mass"] = round(volume * fill * DENSITY[group], 1)
    elif part == "fragment":
        entry["class"] = "rubble"
        entry["collisionProxies"] = [C["proxy"]("fragment", "solid", (-1, -1, -1), (1, 1, 1))]
    elif part == "boulder":
        entry["class"] = "projectile"
        entry["collisionSphere"] = {"center": [0, 0, 0], "radius": 1}
    elif part == "trebuchet.chest":
        r = TREBUCHET["chestHalf"]
        entry["class"] = "engine"
        entry["collisionProxies"] = [C["proxy"]("chest", "moving", (-r, -r, -r), (r, r, r))]
    elif part == "trebuchet.arm":
        half = (TREBUCHET["longArm"] + TREBUCHET["shortArm"]) / 2
        entry["class"] = "engine"
        entry["collisionProxies"] = [C["proxy"]("arm", "moving", (-0.22, -0.28, -half), (0.22, 0.28, half))]
    elif part == "trebuchet.frame":
        entry["class"] = "engine"
        entry["collisionProxies"] = [C["proxy"]("frame", "solid", (-1.95, 0, -4.2), (1.95, TREBUCHET["axle"] + 0.2, 6.6))]
    else:
        entry["class"] = "engine" if part.startswith("trebuchet") else "cloth"
        entry["collision"] = "none"
    return entry


# ---------------------------------------------------------------- the recipe

def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) != {"schemaVersion", "atlas", "edge", "source"}:
        raise ValueError("siege-castle arguments must be {schemaVersion: 1, atlas, edge, source}")
    if arguments["atlas"] not in ATLASES:
        raise ValueError(f"siege-castle atlas must be one of {', '.join(ATLASES)}")
    if arguments["edge"] not in (256, 512, 1024, 2048):
        raise ValueError("siege-castle edge must be 256, 512, 1024 or 2048")
    names = [name for group in ATLASES[arguments["atlas"]] for name, _, _ in piece_names(group)]
    if arguments["source"] is not None and arguments["source"] not in names:
        raise ValueError("siege-castle source must be null or a piece of the atlas")
    if set(inputs) != {"common", "highlow", "lodbake"}:
        raise ValueError("siege-castle takes exactly the inputs 'common' (kit_common.py), 'highlow' (high_to_low.py) and 'lodbake' (lod_bake.py)")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use_modules(inputs.load_source("common"), inputs.load_source("highlow"), inputs.load_source("lodbake"))
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    collection, atlas = bpy.context.scene.collection, arguments["atlas"]
    if arguments["source"] is not None:
        group, (name, part, variant) = next((g, piece) for g in ATLASES[atlas] for piece in piece_names(g) if piece[0] == arguments["source"])
        _, objects = build_piece(name, group, part, variant, 0, Vector((0, 0, 0)), collection, atlas, want_low=False)
        infos, bakes = [], []
    else:
        objects, infos, bakes = build_atlas(atlas, arguments["edge"], collection)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True, export_normals=True, export_tangents=False,
        export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_image_format="AUTO",
        export_animations=False, export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": RECIPE, "atlas": atlas, "material": MATERIALS[atlas], "unit": "meter", "axes": "right-handed-y-up", "pieces": infos, "bakes": bakes,
            "triangleCount": sum(len(obj.data.polygons) for obj in objects)}
