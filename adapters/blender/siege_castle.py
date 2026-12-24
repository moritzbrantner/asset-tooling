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

RECIPE = "siege-castle-v2"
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
    table["bar"] = ("timber", [((0, 0, 0), (2.9, 0.22, 0.18))], 1.0)
    # An iron-shod grid; two thirds of it is air.
    table["portcullis"] = ("timber", [((0, 0, 0), (2.94, 2.36, 0.16))], 0.45)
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
    # The ram stands on its wheels, its head towards +Z; the beam hangs in it and is centred like the trebuchet's arm.
    table["ram-frame"] = ("engine", [((side * 1.2, 0.35, 0), (0.3, 0.7, 5.4)) for side in (-1, 1)] + [((x * 1.2, 1.65, z * 2.25), (0.26, 1.9, 0.26)) for x in (-1, 1) for z in (-1, 1)]
                          + [((0, 2.75, 0), (3.0, 0.3, 5.6)), ((0, 3.1, 0), (1.9, 0.4, 5.6)), ((0, 3.5, 0), (0.8, 0.4, 5.6))], 0.3)
    table["ram-beam"] = ("engine", [((0, 0, 0), (0.46, 0.46, 6.6))], 0.8)
    table["standard"] = ("timber", [((0, 0.2, 0), (1.1, 0.4, 1.1)), ((0, 2.7, 0), (0.14, 4.6, 0.14))], 1.0)
    return table


PARTS = parts()
# Kilograms per cubic metre: a part's mass is density x fill x the volume of its boxes.
DENSITY = {"limestone": 2200, "sandstone": 2000, "brick": 1800, "granite": 2600, "timber": 750, "tile": 900, "slate": 1000}
# The ram's beam hangs ``drop`` below its cross beams at ``hangs`` along the frame, its middle ``ahead`` of the frame's.
RAM = {"hangHeight": 2.85, "drop": 1.5, "hangs": (-1.0, 2.4), "ahead": 0.7, "wheel": 0.42, "wheels": ((-1.44, -1.9), (1.44, -1.9), (-1.44, 1.9), (1.44, 1.9))}
TREBUCHET = {"axle": 6.0, "longArm": 7.6, "shortArm": 2.0, "chestHalf": 0.65}

# How often a part comes in each material, so a wall does not repeat one block.
# The blocks of the plain bond are windows of the wall's masonry (siege_masonry.py), numbered by their place in it.
WINDOWS = {"stretcher": 16, "header": 16, **{f"voussoir-{n}": 8 for n in RINGS}}
VARIANTS = {"half": 2, "merlon": 2, "fragment": 3, "boulder": 2, "door": 2, **WINDOWS}
STONE_PARTS = [name for name, spec in PARTS.items() if spec[0] == "stone" and name not in WINDOWS]
# The same bodies dressed for their place: the battered foot of a wall, the corbelled course under its battlements, the
# squared stones of a corner. ``left`` and ``right`` say which end shows, seen from outside. dressed name -> part
DRESSED = {f"stretcher-{dress}": "stretcher" for dress in ("plinth", "plinth-left", "plinth-right", "quoin-left", "quoin-right", "string", "string-left", "string-right")}
DRESSED.update({"header-quoin": "header", "header-string": "header", "half-string": "half"})
DRESSED.update({f"voussoir-{n}-{dress}": f"voussoir-{n}" for n in RINGS for dress in ("plinth", "string")})
STONE_PARTS += list(DRESSED)
# What a ram does to a gate.
DAMAGED = {"door-split": "door", "door-broken": "door", "portcullis-broken": "portcullis"}
BASE = {**DRESSED, **DAMAGED}
ROOF_PARTS = [name for name, spec in PARTS.items() if spec[0] == "roof"]
DECKS = [name for name in PARTS if name.startswith("deck-")]
GROUPS = {
    "limestone": STONE_PARTS + ["fragment"], "sandstone": STONE_PARTS + ["fragment"], "brick": STONE_PARTS + ["fragment"],
    "granite": STONE_PARTS + ["fragment", "boulder"],
    "tile": ROOF_PARTS + ["fragment"], "slate": ROOF_PARTS + ["fragment"],
    "timber": ["door", "door-split", "door-broken", "bar", "portcullis", "portcullis-broken"] + DECKS + ["fragment"],
    "engine": ["trebuchet.frame", "trebuchet.arm", "trebuchet.chest", "trebuchet.pouch", "standard.pole", "standard.cloth", "ram.frame", "ram.beam", "ram.wheel"],
}
GROUPS.update({f"{stone}-wall": list(WINDOWS) for stone in STONES})
# A stone has two quarters: its wall's sheet, and the pieces baked from solids. A castle is built of one stone.
ATLASES = {"stone": ("limestone-wall", "limestone", "sandstone-wall", "sandstone"), "stone-dark": ("brick-wall", "brick", "granite-wall", "granite"),
           "carpentry": ("tile", "slate", "timber", "engine")}
MATERIALS = {"stone": "siege-castle-stone", "stone-dark": "siege-castle-stone-dark", "carpentry": "siege-castle-carpentry"}
# The detailed source's longest edge (metres), about the bake's texel.
EDGE = {"stone": 0.024, "stone-dark": 0.024, "carpentry": 0.034}
SEEDS = {"limestone": 100, "sandstone": 200, "granite": 300, "brick": 400}

# ---------------------------------------------------------------- colours (sRGB) and wear

STONE = {
    # base and its light and dark variation, how far a block's own tone strays, relief (metres), roughness
    "limestone": dict(base=(0.715, 0.675, 0.59), dark=(0.54, 0.50, 0.425), light=(0.80, 0.765, 0.68), stray=0.05, amplitude=0.010, rough=0.86),
    "sandstone": dict(base=(0.68, 0.575, 0.45), dark=(0.50, 0.40, 0.30), light=(0.76, 0.67, 0.55), stray=0.05, amplitude=0.011, rough=0.9),
    "granite": dict(base=(0.52, 0.52, 0.51), dark=(0.34, 0.34, 0.35), light=(0.66, 0.655, 0.635), stray=0.05, amplitude=0.009, rough=0.76),
    # What a brick castle's corners, copings and arches are cut from.
    "dressing": dict(base=(0.70, 0.655, 0.57), dark=(0.50, 0.46, 0.39), light=(0.78, 0.74, 0.655), stray=0.05, amplitude=0.009, rough=0.86),
}
BRICK = dict(tones=((0.545, 0.30, 0.225), (0.505, 0.265, 0.20), (0.585, 0.34, 0.255), (0.40, 0.235, 0.205)), mortar=(0.625, 0.575, 0.50), rough=0.88,
             length=0.30, course=0.10, joint=0.016)
LICHEN, GRIME = (0.60, 0.61, 0.44), (0.24, 0.215, 0.18)
WOOD = {"oak": ((0.275, 0.205, 0.14), (0.555, 0.435, 0.31)), "grey": ((0.32, 0.275, 0.22), (0.59, 0.525, 0.435)), "dark": ((0.195, 0.145, 0.10), (0.42, 0.32, 0.225))}
IRON = ((0.13, 0.125, 0.13), (0.33, 0.20, 0.13))
ROOFING = {
    "tile": dict(tones=((0.565, 0.36, 0.27), (0.515, 0.305, 0.225), (0.62, 0.415, 0.31), (0.455, 0.295, 0.245), (0.59, 0.37, 0.26)), course=0.30, wide=0.27, round=0.40, rough=0.84, lip=0.055),
    "slate": dict(tones=((0.375, 0.40, 0.435), (0.315, 0.34, 0.38), (0.445, 0.465, 0.49), (0.405, 0.39, 0.405), (0.35, 0.385, 0.40)), course=0.27, wide=0.30, round=0.0, rough=0.66, lip=0.042),
}
MOSS = (0.335, 0.37, 0.18)
HEMP, LEATHER = ((0.33, 0.255, 0.155), (0.62, 0.51, 0.335)), ((0.215, 0.13, 0.08), (0.42, 0.275, 0.17))
GULES, GOLD = (0.56, 0.035, 0.045), (0.86, 0.62, 0.13)

C, H, L, M = {}, {}, {}, {}


def use_modules(common, high_to_low, lod_bake, masonry=None):
    """Bind kit_common.py, high_to_low.py, lod_bake.py and siege_masonry.py. shade_workshop.py bakes its own pieces with
    this file and has no masonry."""
    C.update(common)
    H.update(high_to_low)
    L.update(lod_bake)
    if masonry:
        M.update(masonry)
        M["use"](high_to_low)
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

    def __init__(self, bm, frame, surface, low=True, high=True, edge=None, core=()):
        """``core`` names the directions whose faces only show when the wall is broken: they wear the sheet's rubble."""
        self.bm, self.frame, self.surface, self.low, self.high, self.edge, self.core = bm, frame, surface, low, high, edge, core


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

def stone_surface(material, key, face=None, broken=False, squared=None):
    """Dressed stone, worn: high_to_low's stone relief, and colour that follows it. ``face`` (width, height) dresses the
    outer and inner faces (+Z and -Z) as masons leave them: rough in the middle inside a chiselled margin. ``squared``
    (lowest, highest corner) dresses a corner's stone on every side: a flat margin round a pecked middle."""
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
        if squared:
            sides = np.argsort(-np.abs(n), axis=1)[:, 1:]
            rim = np.minimum(p - np.array(squared[0]), np.array(squared[1]) - p)
            inside = np.take_along_axis(rim, sides, 1).min(1)
            middle = smooth(0.028, 0.060, inside + 0.010 * H["fbm"](p, 9.0, 2, seed + 21))
            pecks = H["fbm"](p, 15.0, 3, seed + 22)
            d = d + middle * (0.009 + 0.011 * pecks + 0.006 * broad)
            colour = mix(colour, look["dark"], 0.40 * middle * np.clip(-pecks * 1.6, 0, 1))
            colour = mix(colour, look["light"], 0.25 * middle * np.clip(pecks * 1.4, 0, 1))
        # Hollows hold dirt, knocked edges show fresh stone, and lichen grows on what looks up.
        colour = mix(colour, GRIME, 0.6 * smooth(0.25, 1.0, -d / look["amplitude"] - 0.5) * (convex < 0.002))
        colour = mix(colour, look["light"], 0.35 * smooth(0.002, 0.008, convex))
        patch = smooth(0.16, 0.42, H["fbm"](p, 5.0, 3, seed + 15) + 0.16 * np.clip(n[:, 1], 0, 1))
        colour = mix(colour, LICHEN, (0.0 if broken else 0.28) * patch)
        if broken:  # fresh from the wall's inside, lime still on it
            colour = mix(colour, look["light"], 0.35)
            lime = smooth(0.02, 0.20, H["fbm"](p, 4.5, 3, seed + 19))
            colour = mix(colour, np.array((0.70, 0.665, 0.59)) * (0.9 + 0.14 * fine)[:, None], 0.75 * lime)
            d = d + 0.010 * lime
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


def dress(material, key, face=None, broken=False):
    return brick_surface(key) if material == "brick" else stone_surface(material, f"{material}-{key}", face, broken)


def cut_stone(material):
    """A brick castle's dressed stones are of stone."""
    return "dressing" if material == "brick" else material


HIDDEN = ("+y", "-y", "-z")


def dressed_box(material, lo, hi, key, core=(), edge=(0.004, 0.012), squared=False, chips=0):
    centre, size = [(a + b) / 2 for a, b in zip(lo, hi)], [b - a for a, b in zip(lo, hi)]
    stone = cut_stone(material)
    bm = wear(hull(box_points(size, centre)), f"{material}-{key}", edge, tilt=0.04, chips=chips)
    return Solid(bm, HERE, stone_surface(stone, f"{stone}-{key}", squared=(lo, hi) if squared else None), core=core)


def ends(left, right):
    """Which of a stretcher's ends stay hidden."""
    return tuple(face for face, shown in (("-x", left), ("+x", right)) if not shown)


def quoin(material, key, left, right):
    """A corner's stone: squared, a little proud of the wall, one piece."""
    lo, hi = [-UNIT, -UNIT / 2, -UNIT / 2], [UNIT, UNIT / 2, UNIT / 2 + 0.018]
    lo[0] -= 0.018 * left
    hi[0] += 0.018 * right
    return [dressed_box(material, lo, hi, key, HIDDEN + ends(left, right), (0.003, 0.011), squared=True)]


def plinth(material, key, left, right):
    """The wall's foot: two stones that spread to a battered base."""
    stone, solids = cut_stone(material), []
    split = between(-0.18, 0.18, material, key, "split")
    for k, (a, b) in enumerate(((-UNIT, split), (split, UNIT))):
        points = []
        for y, out in ((-UNIT / 2, 0.17), (-0.03, 0.15), (UNIT / 2 - 0.02, 0.035), (UNIT / 2, 0.0)):
            x0, x1 = a - out * (left and k == 0), b + out * (right and k == 1)
            points += [Vector((x, y, z)) for x in (x0, x1) for z in (-UNIT / 2, UNIT / 2 + out)]
        core = HIDDEN + (("-x",) if k or not left else ()) + (("+x",) if not k or not right else ())
        solids.append(Solid(wear(hull(points), f"{material}-{key}-{k}", (0.003, 0.010), tilt=0.04), HERE, stone_surface(stone, f"{stone}-{key}-{k}"), core=core))
    return solids


def string(material, key, wide, deep, left=False, right=False, back=False):
    """The course under the battlements: a moulded band on corbels, and the walk's paving on top."""
    half, z = wide / 2, deep / 2
    faces = ("-y",) + (() if back else ("-z",)) + ends(left, right)
    solids = [dressed_box(material, (-half, -UNIT / 2, -z), (half, 0.10, z), f"{key}-body", faces + ("+y",), (0.002, 0.006))]
    out = 0.11
    lo, hi = [-half - out * left, 0.08, -z - out * back], [half + out * right, UNIT / 2, z + out]
    solids.append(dressed_box(material, lo, hi, f"{key}-band", (() if back else ("-z",)) + ends(left, right), (0.012, 0.024)))
    count = round(wide / 0.4)
    def corbel(x, z0, turn, k):
        profile = [(0.0, -0.16), (0.045, -0.15), (0.095, 0.0), (0.095, 0.085), (0.0, 0.085)]
        points = [Vector((x + s * 0.075, y, z0 + turn * d)) if turn else None for d, y in profile for s in (-1, 1)]
        return Solid(hull(points), HERE, stone_surface(cut_stone(material), f"{material}-{key}-corbel-{k}"))
    for k in range(count):
        x = -half + (k + 0.5) * wide / count
        solids.append(corbel(x, z, 1, k))
        if back:
            solids.append(corbel(x, -z, -1, f"b{k}"))
    for shown, side in ((left, -1), (right, 1)):
        if shown:
            points = [Vector((side * (half + d), y, s * 0.075)) for d, y in ((0.0, -0.16), (0.045, -0.15), (0.095, 0.0), (0.095, 0.085), (0.0, 0.085)) for s in (-1, 1)]
            solids.append(Solid(hull(points), HERE, stone_surface(cut_stone(material), f"{material}-{key}-corbel-{side}")))
    return solids


def swept(ring, profile, reach=1.0, segments=4, middle=0.0):
    """``profile`` (metres out from the drum's face, height) carried round ``reach`` of a voussoir."""
    inner, radius = UNIT / math.tan(math.pi / ring), M["arc_radius"](ring)
    bm = bmesh.new()
    rings = []
    for k in range(segments + 1):
        angle = (middle + (k / segments * 2 - 1) * reach) * math.pi / ring
        line = []
        for out, y in profile:
            r = radius + out if out is not None else None
            if r is None:  # the flat back, at the block's inner face
                share = (middle + (k / segments * 2 - 1) * reach)
                line.append(bm.verts.new((share * UNIT, y, -UNIT / 2)))
            else:
                line.append(bm.verts.new((r * math.sin(angle), y, r * math.cos(angle) - inner - UNIT / 2)))
        rings.append(line)
    count = len(profile)
    for a, b in zip(rings, rings[1:]):
        for i in range(count):
            j = (i + 1) % count
            bm.faces.new((a[i], b[i], b[j], a[j]))
    bm.faces.new(rings[0])
    bm.faces.new(rings[-1][::-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return bm


def round_dressed(material, key, ring, what):
    """A round tower's foot or the course under its battlements."""
    stone, solids = cut_stone(material), []
    surface = lambda k: stone_surface(stone, f"{stone}-{key}-{k}")
    h = UNIT / 2
    if what == "plinth":
        for k, middle in enumerate((-0.5, 0.5)):
            bm = swept(ring, [(0.17, -h), (0.15, -0.03), (0.035, h - 0.02), (0.0, h), (None, h), (None, -h)], 0.496, 2, middle)
            solids.append(Solid(bm, HERE, surface(k), core=HIDDEN + ("+x", "-x")))
        return solids
    solids.append(Solid(swept(ring, [(0.0, -h), (0.0, 0.10), (None, 0.10), (None, -h)]), HERE, surface("body"), core=HIDDEN + ("+x", "-x")))
    solids.append(Solid(swept(ring, [(0.09, 0.08), (0.11, 0.10), (0.11, h - 0.015), (0.095, h), (None, h), (None, 0.08)]), HERE, surface("band"), core=("-z", "+x", "-x")))
    count = 4 if ring == 8 else 4
    for k in range(count):
        middle = -1 + (k + 0.5) * 2 / count
        solids.append(Solid(swept(ring, [(0.0, -0.16), (0.045, -0.15), (0.095, 0.0), (0.095, 0.085), (0.0, 0.085)], 0.095, 1, middle), HERE, surface(f"corbel-{k}")))
    return solids


def dressed_piece(material, part, key):
    name = DRESSED[part]
    what = part[len(name) + 1:]
    left, right = what.endswith("left"), what.endswith("right")
    if name.startswith("voussoir"):
        return round_dressed(material, key, int(name.split("-")[1]), what)
    if what == "quoin" and name == "header":  # a gate's jamb shows all round
        return [dressed_box(material, (-UNIT / 2, -UNIT / 2, -UNIT), (UNIT / 2, UNIT / 2, UNIT + 0.018), key, ("+y", "-y"), (0.003, 0.011), squared=True)]
    if what.startswith("quoin"):
        return quoin(material, key, left, right)
    if what.startswith("plinth"):
        return plinth(material, key, left, right)
    (wide, _, deep) = PARTS[name][1][0][1]
    return string(material, key, wide, deep, left, right, back=name == "header")


def block(material, size, key, chips, edge=(0.006, 0.026), centre=(0, 0, 0)):
    return Solid(wear(hull(box_points(size, centre)), f"{material}-{key}", edge, chips=chips), HERE, dress(material, key, size[:2] if not any(centre) else None))


def stone_piece(material, part, variant):
    key = f"{part}-{variant}"
    if part in DRESSED:
        return dressed_piece(material, part, key)
    if part == "fragment":
        # About a cube of half extent 0.25, broken all round; exported four times as large, for half extents of 1.
        bm = hull(box_points((0.5, 0.5, 0.5)))
        wear(bm, f"{material}-{key}", (0.02, 0.075), tilt=0.5, chips=5, chip=(0.05, 0.15))
        return [Solid(bm, HERE, dress(material, key, broken=True))]
    if part == "boulder":
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=3, radius=0.35)
        for v in bm.verts:
            p = np.array([tuple(v.co)])
            v.co *= 1 + 0.085 * float(H["fbm"](p, 4.0, 2, 500 + variant)[0]) + 0.02 * float(H["fbm"](p, 11.0, 2, 520 + variant)[0])
        return [Solid(bm, HERE, dress(material, key))]
    if part == "loop":
        # Two jambs, the slit narrow outside and splayed inside, with a round oillet halfway up.
        solids = []
        for side in (-1, 1):
            points = [Vector((side * x, y * UNIT / 2, z * UNIT / 2)) for z, near in ((1, 0.055), (0.55, 0.055), (-1, 0.26)) for x in (near, UNIT) for y in (-1, 1)]
            solids.append(Solid(wear(hull(points), f"{material}-{key}-{side}", (0.003, 0.011)), HERE, dress(cut_stone(material), f"{key}-{side}"), core=("+y", "-y", "+x" if side > 0 else "-x")))
        return solids
    if part == "merlon":
        w, h, t = PARTS[part][1][0][1]
        body = block(material, (w - 0.05, h - 0.17, t - 0.05), f"{key}-body", 1, centre=(0, -0.085, 0))
        cap = [Vector((x * w / 2, y, z * t / 2)) for y in (h / 2 - 0.17, h / 2 - 0.075) for x in (-1, 1) for z in (-1, 1)]
        cap += [Vector((x * (w / 2 - 0.03), h / 2, z * 0.05)) for x in (-1, 1) for z in (-1, 1)]
        return [body, Solid(wear(hull(cap), f"{material}-{key}-cap", (0.006, 0.02), chips=1), HERE, dress(cut_stone(material), f"{key}-cap"))]
    if part == "arch":
        return arch(material, key)
    return [block(material, PARTS[part][1][0][1], key, variant % 3)]


def arch(material, key):
    """A segmental arch of wedge stones in its spandrels: 4.2 m wide, 1.2 high, open 2.4 m below."""
    material = cut_stone(material)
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
    (w, h, t) = PARTS[BASE.get(part, part)][1][0][1]
    if part in ("door-split", "door-broken"):
        return battered_door(part == "door-broken", key)
    if part == "bar":
        solids = [Solid(wear(hull(box_points((w, h, t))), key, (0.012, 0.03), tilt=0.02), HERE, timber_surface("oak", key))]
        for x in (-0.95, 0.0, 0.95):
            solids.append(Solid(hull(box_points((0.09, h + 0.02, t + 0.02), (x, 0, 0))), HERE, iron_surface(f"{key}-{x}")))
        return solids
    if part.startswith("portcullis"):
        return portcullis(w, h, t, part.endswith("broken"), key)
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


def plank(x, foot, head, key, wide=0.26, thick=0.10, torn=(False, False), lean=0.0, out=0.0):
    """A door's board from ``foot`` to ``head``; a torn end is a splintered wedge."""
    points = []
    for end, y in enumerate((foot, head)):
        sign = 1 if end else -1
        for side in (-1, 1):
            for z in (-1, 1):
                jag = between(0.02, 0.30, key, end, side) * (1 if z > 0 else 0.55) if torn[end] else 0.0
                points.append(Vector((y - sign * jag, -(x + side * wide / 2), z * thick / 2)))
    upright = Matrix.Translation((0, 0, out)) @ Matrix(((0, -1, 0, 0), (1, 0, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1))) @ Matrix.Rotation(lean, 4, "Z")
    return Solid(wear(hull(points), key, (0.004, 0.012), tilt=0.05), upright, timber_surface("oak", key))


def battered_door(broken, key):
    """A leaf the ram has been at: split boards bent inwards, or a hole with the boards hanging round it. The blows come from
    +Z, about a foot below the middle."""
    solids, boards = [], 6
    for k in range(boards):
        x = -0.8 + (k + 0.5) * 1.6 / boards
        lean, near = between(-0.018, 0.018, key, k, "lean"), 1 - abs(k - 2.5) / 3
        if broken and 1 <= k <= 4:
            low, high = -0.75 + between(-0.45, 0.15, key, k, "low"), 0.35 + between(-0.15, 0.55, key, k, "high")
            solids.append(plank(x, -1.63, low, f"{key}-{k}-a", torn=(False, True), lean=2.5 * lean, out=-0.02 * near))
            solids.append(plank(x, high, 1.63, f"{key}-{k}-b", torn=(True, False), lean=2.5 * lean, out=-0.03 * near))
        elif not broken and k in (2, 3):
            at = -0.3 + between(-0.2, 0.2, key, k, "at")
            solids.append(plank(x, -1.63, at + 0.10, f"{key}-{k}-a", torn=(False, True), lean=lean, out=-0.035))
            solids.append(plank(x, at - 0.10, 1.63, f"{key}-{k}-b", torn=(True, False), lean=-lean, out=-0.015))
        else:
            solids.append(plank(x, -1.63, 1.63, f"{key}-{k}", lean=lean, out=-0.01 * near))
    for k, y in enumerate((-1.25, 0.0, 1.25)):
        for z in (0.05, -0.05):
            if broken and k == 1:
                for side in (-1, 1):  # the middle strap has parted
                    frame = Matrix.Translation((side * 0.56, y - 0.05, z - 0.02)) @ Matrix.Rotation(side * 0.35, 4, "Z")
                    solids.append(Solid(hull(box_points((0.46, 0.12, 0.03))), frame, iron_surface(f"{key}-{k}-{side}-{z}")))
            else:
                solids.append(Solid(hull(box_points((1.56, 0.13, 0.03))), Matrix.Translation((0, y, z)) @ Matrix.Rotation(0.02 * (k - 1), 4, "Z"), iron_surface(f"{key}-{k}-{z}")))
    return solids


def portcullis(w, h, t, broken, key):
    """Oak bars crossed and pinned with iron, shod with spikes; broken, its middle is stove in."""
    solids = []
    count = 7
    for k in range(count):
        x = -w / 2 + 0.09 + k * (w - 0.18) / (count - 1)
        gone = broken and 2 <= k <= 4
        spans = [(-h / 2 + 0.16, h / 2)] if not gone else [(-h / 2 + 0.16, -0.42 + between(-0.25, 0.15, key, k, "a")), (0.42 + between(-0.1, 0.3, key, k, "b"), h / 2)]
        for j, (lo, hi) in enumerate(spans):
            solids.append(plank(x, lo, hi, f"{key}-{k}-{j}", 0.13, 0.085, (gone and j == 1, gone and j == 0), lean=between(-0.05, 0.05, key, k, j) if gone else 0.0, out=0.035))
        solids.append(Solid(bar_mesh((x, -h / 2 + 0.18, 0.035), (x, -h / 2, 0.035), 0.062, 0.008, 4)[0], bar_mesh((x, -h / 2 + 0.18, 0.035), (x, -h / 2, 0.035), 0.062, 0.008, 4)[1], iron_surface(f"{key}-tip-{k}")))
    rows = 5
    for k in range(rows):
        y = -h / 2 + 0.34 + k * (h - 0.44) / (rows - 1)
        spans = [(-w / 2, w / 2)] if not (broken and k in (1, 2)) else [(-w / 2, -0.62 + between(-0.2, 0.2, key, k, "l")), (0.62 + between(-0.2, 0.2, key, k, "r"), w / 2)]
        for j, (lo, hi) in enumerate(spans):
            bm = wear(hull(box_points((hi - lo, 0.12, 0.075), ((lo + hi) / 2, y, -0.04))), f"{key}-r{k}{j}", (0.004, 0.012), tilt=0.03)
            solids.append(Solid(bm, HERE, timber_surface("oak", f"{key}-r{k}{j}")))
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
        # The ridge sags between its trusses, and the slopes with it.
        bm, stations = bmesh.new(), 5
        rings = []
        for k in range(stations):
            at = k / (stations - 1) * 2 - 1
            sag = 1 - at * at
            line = [(-3.12, -0.10), (3.12, -0.10), (3.12, 0.0), (1.56, top / 2 - 0.10 * sag), (0, top - 0.09 * sag), (-1.56, top / 2 - 0.07 * sag), (-3.12, 0.0)]
            rings.append([bm.verts.new((x, y, at * long / 2)) for x, y in line])
        for one, two in zip(rings, rings[1:]):
            for i in range(len(one)):
                j = (i + 1) % len(one)
                bm.faces.new((one[i], two[i], two[j], one[j]))
        bm.faces.new(rings[0])
        bm.faces.new(rings[-1][::-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        return [Solid(bm, HERE, roof_surface(cover, key, 0))]
    if part.startswith("roof-r"):
        sides = int(part[6:])
        apothem = ring_radius(sides) + 0.22
    else:
        sides = 4
        apothem = (2 * int(part[6:]) + 1) * UNIT / 2 + 0.25
    bm = bmesh.new()
    rings = []
    # The eaves sweep out: the foot is flatter than the spire.
    for y, share in ((-0.07, 0.985), (0.0, 1.0), (0.09 * top, 0.85), (0.24 * top, 0.675), (0.58 * top, 0.355), (0.94 * top, 0.052)):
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


def hide_surface(key):
    """Raw hides, soaked against fire, stitched over the roof's boards: some brown, some pale, hair side out."""
    seed = int(C["rnd"]("hide", key) * 1e6)
    tones = np.array(((0.36, 0.245, 0.16), (0.27, 0.18, 0.12), (0.50, 0.385, 0.27), (0.42, 0.29, 0.19), (0.30, 0.235, 0.185), (0.56, 0.47, 0.36)))

    def surface(p, n, convex):
        warp = p + 0.10 * np.stack([H["fbm"](p, 2.2, 3, seed + k) for k in range(3)], -1)
        f1, f2, ids = H["cells"](warp, 0.95, seed + 5)
        seam = 1 - smooth(0.012, 0.045, f2 - f1)
        hair, blotch = H["fbm"](p * np.array((22.0, 5.0, 5.0)), 1.0, 3, seed + 6), H["fbm"](p, 2.6, 3, seed + 7)
        colour = tones[(ids * len(tones)).astype(int) % len(tones)] * (1 + 0.20 * hair + 0.12 * blotch)[:, None]
        colour = mix(colour, (0.72, 0.64, 0.52), 0.5 * smooth(0.22, 0.4, H["fbm"](p, 3.4, 2, seed + 8)) * (ids > 0.55))
        colour = mix(colour, (0.10, 0.07, 0.05), 0.75 * seam)
        d = 0.030 * H["fbm"](p, 2.0, 3, seed + 9) + 0.006 * hair - 0.022 * seam
        return d, colour, 0.72 + 0.12 * hair, np.zeros(len(p))
    return surface


def ram_frame():
    """The ram's house on its axles: sills, posts, braces, cross beams the beam hangs from, and a steep roof under hides. Its
    head goes towards +Z."""
    solids, count = [], 0
    def add(a, b, width, depth, wood="oak", up=None):
        nonlocal count
        count += 1
        solids.append(beam(a, b, width, depth, f"ram-{count}", up=up, wood=wood))
    eaves, ridge = 2.62, 3.72
    for x in (-1.2, 1.2):
        side = math.copysign(1, x)
        add((x, 0.52, -2.7), (x, 0.52, 2.7), 0.26, 0.30)
        for z in (-2.25, 0.35, 2.25):
            add((x, 0.6, z), (x, eaves, z), 0.24, 0.24)
        add((x, eaves + 0.04, -2.8), (x, eaves + 0.04, 2.8), 0.22, 0.22, "dark")
        for a, b in ((-2.15, 0.25), (2.15, 0.45)):
            add((x + side * 0.10, 0.70, a), (x + side * 0.10, 2.45, b), 0.13, 0.17, "dark")
        # Planks to the height of a man's shoulder; the crew looks out over them.
        for k in range(3):
            solids.append(beam((x + side * 0.15, 0.80 + k * 0.29, -2.5), (x + side * 0.15, 0.80 + k * 0.29, 2.5), 0.06, 0.27, f"ram-side-{side}-{k}", up=(0, 1, 0), wood="grey"))
    for z in RAM["hangs"]:
        add((-1.35, RAM["hangHeight"], z), (1.35, RAM["hangHeight"], z), 0.24, 0.26, "dark")
        for x in (-0.30, 0.30):
            solids.append(bar((x - 0.07, RAM["hangHeight"], z), (x + 0.07, RAM["hangHeight"], z), 0.185, 0.185, 10, rope_surface(f"hang-{x}")))
    for z in (-1.9, 1.9):
        solids.append(bar((-1.62, RAM["wheel"], z), (1.62, RAM["wheel"], z), 0.085, 0.085, 8, timber_surface("dark", f"axle-{z}")))
        add((-1.2, 0.52, z * 1.36), (1.2, 0.52, z * 1.36), 0.2, 0.22, "dark")
    for z in (-2.7, -0.9, 0.9, 2.7):
        for side in (-1, 1):
            add((side * 1.42, eaves + 0.05, z), (0, ridge - 0.06, z), 0.11, 0.13, "grey", up=(0, 1, 0))
    # The roof: boards inside, hides outside, hanging a little between the rafters and over the eaves.
    for side in (-1, 1):
        bm, along, down = bmesh.new(), 9, 4
        skins = []
        for lift in (0.075, 0.0):
            grid = []
            for i in range(along):
                z = -2.95 + 5.9 * i / (along - 1)
                line = []
                for j in range(down + 1):
                    t = j / down
                    sag = 0.045 * math.sin(math.pi * t) * abs(math.sin(math.pi * (z + 2.7) / 1.8)) + 0.03 * between(-1, 1, "hide", side, i, j)
                    x, y = 1.62 * t, ridge + 0.05 - (ridge - eaves + 0.14) * t - 0.10 * t ** 6
                    line.append(bm.verts.new((side * (x + lift * 0.55), y + lift * 0.8 - sag * (0 < j), z)))
                grid.append(line)
            skins.append(grid)
        top, under = skins
        for i in range(along - 1):
            for j in range(down):
                bm.faces.new((top[i][j], top[i + 1][j], top[i + 1][j + 1], top[i][j + 1]))
                bm.faces.new((under[i][j + 1], under[i + 1][j + 1], under[i + 1][j], under[i][j]))
        for i in range(along - 1):
            for j in (0, down):
                bm.faces.new((top[i][j], under[i][j], under[i + 1][j], top[i + 1][j]))
        for i in (0, along - 1):
            for j in range(down):
                bm.faces.new((top[i][j], top[i][j + 1], under[i][j + 1], under[i][j]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        solids.append(Solid(bm, HERE, hide_surface(f"roof-{side}")))
    solids.append(bar((0, ridge + 0.09, -2.98), (0, ridge + 0.09, 2.98), 0.085, 0.085, 8, timber_surface("dark", "ridge")))
    return solids


def ram_beam():
    """A tree trunk shod with iron, its middle at the origin, its head towards +Z."""
    solids = [bar((0, 0, -3.3), (0, 0, 2.55), 0.205, 0.235, 12, timber_surface("oak", "trunk", amplitude=0.012))]
    for k, z in enumerate((-3.05, -0.2, 1.1, 2.35)):
        r = 0.205 + (z + 3.3) / 5.85 * 0.03
        solids.append(bar((0, 0, z - 0.06), (0, 0, z + 0.06), r + 0.022, r + 0.022, 12, iron_surface(f"ram-band-{k}")))
    # Where it hangs, and the crew's handles.
    for z in (hang - RAM["ahead"] for hang in RAM["hangs"]):
        solids.append(bar((0, 0, z - 0.15), (0, 0, z + 0.15), 0.262, 0.262, 12, rope_surface(f"ram-sling-{z}")))
    for k, z in enumerate((-2.75, -2.25, -1.25, -0.75, 0.35, 0.8)):
        solids.append(bar((-0.62, 0, z), (0.62, 0, z), 0.032, 0.032, 6, timber_surface("grey", f"handle-{k}")))
    # The head: a socket, a brow and a blunt snout, with curled horns.
    solids.append(bar((0, 0, 2.45), (0, 0, 2.95), 0.262, 0.275, 12, iron_surface("socket")))
    solids.append(bar((0, 0.01, 2.90), (0, -0.02, 3.12), 0.275, 0.225, 12, iron_surface("brow")))
    solids.append(bar((0, -0.02, 3.08), (0, -0.05, 3.30), 0.225, 0.150, 12, iron_surface("snout")))
    for side in (-1, 1):
        last = None
        for k in range(8):
            angle = 0.5 + k * 0.62
            r = 0.17 - 0.012 * k
            at = Vector((side * (0.235 + 0.012 * k), 0.10 + r * math.sin(angle), 2.86 - r * math.cos(angle)))
            if last is not None:
                solids.append(bar(last, at, 0.062 - 0.006 * k, 0.056 - 0.006 * k, 6, iron_surface(f"horn-{side}-{k}")))
            last = at
    return solids


def ram_wheel():
    """A plank wheel with an iron tyre, about the X axis."""
    r = RAM["wheel"]
    solids = [bar((-0.065, 0, 0), (0.065, 0, 0), r - 0.02, r - 0.02, 16, timber_surface("grey", "wheel", planks=(1, 0.21))),
              bar((-0.05, 0, 0), (0.05, 0, 0), r, r, 16, iron_surface("tyre")),
              bar((-0.13, 0, 0), (0.13, 0, 0), 0.12, 0.10, 10, timber_surface("dark", "hub"))]
    for z in (-0.17, 0.17):
        solids.append(Solid(hull(box_points((0.17, 0.60, 0.075), (0, 0, z))), HERE, timber_surface("dark", f"cleat-{z}")))
    return solids


ENGINE = {"ram.frame": ram_frame, "ram.beam": ram_beam, "ram.wheel": ram_wheel, "trebuchet.frame": trebuchet_frame, "trebuchet.arm": trebuchet_arm, "trebuchet.chest": trebuchet_chest, "trebuchet.pouch": trebuchet_pouch,
          "standard.pole": standard_pole, "standard.cloth": standard_cloth}
# Pieces built smaller than they are used, so they take their share of the atlas: name -> what they are scaled by after the bake.
AFTER = {"fragment": 4.0, "boulder": 1 / 0.35, "trebuchet.pouch": 1 / 0.34}


def piece_names(group):
    """[(name, part, variant)] of a group: ``limestone.stretcher.0``, ``tile.roof-r8.0``, ``trebuchet.arm.0``."""
    stone = group.removesuffix("-wall")
    return [(f"{part}.{v}" if group == "engine" else f"{stone}.{part}.{v}", part, v) for part in GROUPS[group] for v in range(VARIANTS.get(part, 1))]


def solids_of(group, part, variant):
    if group == "engine":
        return ENGINE[part]()
    if group == "timber":
        return timber_piece(part, variant)
    if group in COVERS:
        return roof_piece(group, part, variant)
    if group.endswith("-wall"):
        raise ValueError("the wall's sheet is computed, not baked from a source")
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
    obj = as_object(solid.bm, name, collection)
    H["split_to"](obj, edge)
    mesh = obj.data
    if solid.core:  # no ray ever looks at them; only now, because open borders are not split
        bm = bmesh.new()
        bm.from_mesh(mesh)
        strip_core(bm, solid.core, "FACES")
        bm.to_mesh(mesh)
        bm.free()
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


def build_piece(name, group, part, variant, index, place, collection, atlas, want_low=True, hidden=None):
    """The game mesh and the source of one piece, standing at ``place`` (glTF axes). Faces that only show in a breach go
    to ``hidden``."""
    lows, highs = [], []
    for k, solid in enumerate(solids_of(group, part, variant)):
        world = AXES @ Matrix.Translation(place) @ solid.frame
        if solid.high:
            obj = source_of(solid, f"high.{name}.{k}", collection, EDGE[atlas])
            obj.matrix_world = world
            highs.append(obj)
        if solid.low and want_low:
            if solid.core:
                hidden += strip_core(solid.bm, solid.core)
            low = as_object(solid.bm, f"low.{name}.{k}", collection)
            attribute = low.data.attributes.new("piece", "INT", "FACE")
            attribute.data.foreach_set("value", np.full(len(low.data.polygons), index, dtype=np.int32))
            low.data.transform(world)
            lows.append(low)
        solid.bm.free()
    bpy.context.view_layer.update()
    return lows, highs


def strip_core(bm, core, context="FACES_ONLY"):
    """Take the faces that only show in a breach off a game mesh; returns them as [(corners, sheet uvs)]."""
    bm.normal_update()
    taken, faces = [], []
    for face in bm.faces:
        for name in core:
            if face.normal.dot(Vector(M["FACES"][name][2])) > 0.93:
                corners = [tuple(v.co) for v in face.verts]
                faces.append((corners, [M["core_uv"](p, name) for p in corners]))
                taken.append(face)
                break
    bmesh.ops.delete(bm, geom=taken, context=context)
    return faces


def add_faces(bm, faces, quarter):
    """Faces in the piece's frame with coordinates in another quarter of the atlas, ``quarter`` away."""
    layer = bm.loops.layers.uv.active or bm.loops.layers.uv.new("UVMap")
    for corners, uvs in faces:
        face = bm.faces.new([bm.verts.new(AXES @ Vector(corner)) for corner in corners])
        for loop, (u, v) in zip(face.loops, uvs):
            loop[layer].uv = (u + quarter[0], v + quarter[1])


def sheet_group(group, size):
    """A stone's wall: its sheet, and the blocks that are windows of it."""
    stone = group.removesuffix("-wall")
    maps = M["sheet"](stone, SEEDS[stone], size)
    meshes = []
    for name, part, variant in piece_names(group):
        faces = M["curved"](int(part.split("-")[1]), variant, C["rnd"]) if part.startswith("voussoir") else M["straight"](part, variant, C["rnd"])
        bm = bmesh.new()
        add_faces(bm, faces, (0, 0))
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        data = bpy.data.meshes.new(name)
        bm.to_mesh(data)
        bm.free()
        meshes.append((name, group, part, variant, data))
    return meshes, maps, {"group": group, "size": size, "computed": True, "triangles": sum(len(m[-1].polygons) for m in meshes)}


def layout(pieces, group):
    """Where each piece stands while its group is baked: in rows, clear of each other."""
    places, x, z, deep = [], 0.0, 0.0, 0.0
    for name, part, _ in pieces:
        if BASE.get(part, part) in PARTS:
            size = [max(abs(c[k]) + s[k] / 2 for c, s in PARTS[BASE.get(part, part)][1]) * 2 + 0.8 for k in range(3)]
        else:
            size = {"trebuchet.frame": (7.5, 7, 13.5), "trebuchet.arm": (1, 1, 11), "ram.frame": (4.4, 4, 6.8), "ram.beam": (1.8, 1, 7.4), "trebuchet.chest": (2, 2, 2), "standard.cloth": (5.2, 2, 1), "standard.pole": (1.5, 5, 1.5)}.get(part, (1, 1, 1))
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


def bake_group(group, atlas, size, collection, sheet=(0, 0)):
    """Bake one group onto a ``size`` texel square; ``sheet`` is how far away the quarter with its core is. Returns its
    pieces' meshes and the three maps' pixels, bottom-up."""
    pieces = piece_names(group)
    places = layout(pieces, group)
    lows, highs, source, cores = [], [], 0, []
    for index, ((name, part, variant), place) in enumerate(zip(pieces, places)):
        cores.append([])
        low, high = build_piece(name, group, part, variant, index, place, collection, atlas, hidden=cores[-1])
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
        if cores[index]:
            add_faces(bm, cores[index], sheet)
            bmesh.ops.triangulate(bm, faces=bm.faces[:])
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
        column, row = quarter % 2, quarter // 2
        if group.endswith("-wall"):
            meshes, group_maps, observations = sheet_group(group, half)
        else:  # a stone's sheet is the quarter before its own
            meshes, group_maps, observations = bake_group(group, atlas, half, collection, (-1, 0))
        bakes.append(observations)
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
    if len(objects) <= 100:
        for obj in objects:
            obj.data.materials.append(material)
        return objects, infos, bakes
    # The validator reports at most a hundred issues, and warns of every mesh whose normal map comes without tangents. So
    # a file of more pieces has the material on one, a stand-in with the colour alone on the others, and the build puts
    # the material on them all.
    stand_in = bpy.data.materials.new(f"{MATERIALS[atlas]}-stand-in")
    stand_in.use_nodes = True
    tree = stand_in.node_tree
    image = tree.nodes.new("ShaderNodeTexImage")
    image.image = bpy.data.images[f"{MATERIALS[atlas]}-colour"]
    tree.links.new(image.outputs["Color"], next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"])
    for index, obj in enumerate(objects):
        obj.data.materials.append(stand_in if index else material)
    return objects, infos, bakes


def info(name, group, part, variant, data):
    """What the descriptor says of a piece."""
    entry = {"name": name, "part": BASE.get(part, part), "variant": variant, "triangles": len(data.polygons)}
    group = group.removesuffix("-wall")
    if group != "engine":
        entry["material"] = group
    if part in BASE:
        entry["dress"] = part[len(BASE[part]) + 1:]
        part = BASE[part]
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
    elif part in ("ram.frame", "ram.beam"):
        kind, boxes, fill = PARTS[part.replace(".", "-")]
        entry["class"], entry["fill"] = kind, fill
        entry["collisionProxies"] = [C["proxy"](f"{part}-{k}", "moving", [c - s / 2 for c, s in zip(*box)], [c + s / 2 for c, s in zip(*box)]) for k, box in enumerate(boxes)]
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
        entry["class"] = "engine" if part.startswith(("trebuchet", "ram")) else "cloth"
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
    names = [name for name in names if name.split(".")[1] not in WINDOWS]
    if arguments["source"] is not None and arguments["source"] not in names:
        raise ValueError("siege-castle source must be null or a piece of the atlas")
    if set(inputs) != {"common", "highlow", "lodbake", "masonry"}:
        raise ValueError("siege-castle takes exactly the inputs 'common' (kit_common.py), 'highlow' (high_to_low.py), 'lodbake' (lod_bake.py) and 'masonry' (siege_masonry.py)")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use_modules(inputs.load_source("common"), inputs.load_source("highlow"), inputs.load_source("lodbake"), inputs.load_source("masonry"))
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
