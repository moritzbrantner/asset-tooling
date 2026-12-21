"""Settlement bridges (docs/settlement-bridges.md, asset-tooling#1181): the crossings a worldgen settlement road needs
where a river is too deep for a ford. A bridge is a run of pieces along the road, fitted to the crossing by rule, not a
fixed composition: bays tile across the water and stretch to its span, abutments stand on the banks.

Families (``PIECES``):

- ``stone-arch``: a medieval segmental-arch bridge. ``arch`` is one bay, pier centre to pier centre: half a pier with
  half its cutwaters at each end, a ring of voussoirs on both faces over a rubble barrel, rubble spandrels, a cobbled
  deck and parapets under flat copes. Bays meet at a pier centre and make a whole pier. ``abutment`` stands on a bank:
  the deck runs on over it, its wing walls splay out to the landward end, and the parapets end in a terminal block.
- ``timber-beam``: a trestle bridge. ``bay`` owns a bent at its pivot (four oak piles under a cap, cross-braced) and
  carries five stringers, a plank deck, kerbs and a post-and-rail railing to the next bent. ``bent`` closes the last
  bay. ``abutment`` is a battered dry-stone pier on the bank carrying the deck's first length.

Frame: metres, glTF axes (+Y up), right-handed. A piece runs along +X (the road) from its pivot, the origin, which is
on the road's centre line **at the deck's surface** (y = 0): the road meets a bridge at deck level, so worldgen places
a piece by the deck height it measured at each bank. Piers, piles and abutments run down to ``DROP`` below the deck;
the terrain buries what is below the river bed or the bank. The upstream and downstream faces are -Z and +Z.

``level`` is ``0`` (the game mesh the build bakes onto), ``1`` or ``2`` (coarser levels; the build uses ``2`` to end a
LOD chain), or ``"source"``: the same pieces with the rubble faces relieved on a 5 cm grid from the scan's height, which
the build details further (``mesh.high-to-low.source@1``) and bakes onto level 0 in object space
(docs/kit-standard.md#high-to-low).

Reuse: this recipe declares ``garden`` (adapters/blender/village_garden.py) as an input and builds with its atlases,
timber members, sections and rubble faces. The materials are the garden's atlases under this kit's names
(``settlement-bridges-timber``, ``settlement-bridges-stone``); its own module instance is set up for bridges (the foot
``DROP`` deep, a water-line tint instead of the garden's ground tint, coarser rubble steps for faces this large).

Declared inputs: ``common`` (kit_common.py), ``garden`` (village_garden.py), ``wood``, ``stone`` and ``stoneHeight``
(the garden's CC0 sources). Every variation is a SHA-256 of fixed keys; nothing is random.
"""
import math

import bpy
import numpy as np

RECIPE = "settlement-bridges-v1"
TIMBER = "settlement-bridges-timber"
STONE = "settlement-bridges-stone"
LEVELS = (0, 1, 2)
INPUTS = {"common", "garden", "wood", "stone", "stoneHeight"}
ERA = "medieval"

# ---------------------------------------------------------------- sizes (metres)
DROP = 5.0       # piers, piles and abutments reach this far below the deck
WATER = 2.4      # the water surface a bridge is drawn for, below the deck: only the tint (a damp band, green below)
ROAD = 4.0       # clear roadway between parapets or kerbs (worldgen's roads are 4 m)
MAX_GRADE = 0.06  # how far a sheared run may climb per metre (a gentle hump); steeper crossings level the deck

ARCH = {
    "length": 8.0, "stretch": (0.75, 1.5),   # pier centre to pier centre: 6 to 12 m a bay
    "pier": 1.6,          # a pier's width along the road; each bay owns half of it at either end
    "rise": 2.0,          # the arch's rise above its springing
    "crown": 0.8,         # deck surface to the intrados at the crown
    "ring": 0.5,          # voussoir depth (radial)
    "proud": 0.04,        # the ring stands this far proud of the spandrel face
    "voussoir": 0.34,     # nominal voussoir width on the intrados
    "half": ROAD / 2 + 0.38,  # the faces: half the overall width
    "parapet": (0.38, 0.95),  # thickness, height above the deck
    "cope": 0.12,
    "cutwater": 1.1,      # how far a cutwater points out of each face
    "cutwaterTop": -2.6,  # its sloped top, below the deck
    "abutment": 4.0,      # an abutment's length along the road
    "splay": 2.2,         # the wing walls splay over this last length of the abutment ...
    "wing": 0.9,          # ... out by this much each side at the landward end
}
BEAM = {
    "length": 5.0, "stretch": (0.7, 1.4),    # bent to bent: 3.5 to 7 m a bay
    "piles": (-1.9, -0.65, 0.65, 1.9), "pile": 0.3, "rake": 0.08,  # outer piles raked out 1 in 12
    "cap": (0.32, 0.3), "capHalf": 2.5,      # the bent's cap: width along x, depth; half its length across
    "stringers": (-1.75, -0.875, 0.0, 0.875, 1.75), "stringer": (0.2, 0.3),
    "plank": (0.26, 0.08), "deckHalf": 2.2,  # planks across the deck, of uneven width (``plankWidth``)
    "plankWidth": (0.2, 0.34), "plankGap": (0.008, 0.026),
    "runner": (0.3, 0.05), "runners": (-0.78, 0.78),  # wheel-track boards along the deck, their tops at the deck surface
    "runnerLength": (2.2, 3.6),
    "strap": (0.07, 0.014, 0.42),            # iron straps over each pile's head and the cap: width, thickness, reach down
    "kerb": (0.2, 0.14), "kerbZ": ROAD / 2 + 0.1,
    "rail": {"z": 2.33, "post": (0.16, 0.15), "height": 1.05, "rails": (0.55, 1.0), "section": (0.12, 0.07)},
    "abutment": 2.0, "sill": -0.43,
}
# Rubble grid steps (metres) and the face relief from the scan's height, by level; the coarse level follows outlines only.
STEP = {"source": 0.05, 0: 0.6, 1: 1.2, 2: None}
RELIEF = {"source": 0.06, 0: 0.0, 1: 0.0, 2: 0.0}
ARC_STEP = {"source": 0.08, 0: 0.45, 1: 0.9, 2: 1.8}   # along the intrados
TRIANGLE_BUDGET = {"stone-arch.arch": 4000, "stone-arch.abutment": 3500, "timber-beam.bay": 2600, "timber-beam.bent": 900,
                   "timber-beam.abutment": 2600}

# Vertex tints (sRGB multipliers): green and dark below the water, a dark damp band at it, lighter and drier on top.
WHITE = (1.0, 1.0, 1.0)
WET = (0.55, 0.6, 0.5)
DAMP = (0.74, 0.76, 0.68)
SUN = (1.05, 1.04, 1.01)

G = {}   # the garden recipe's module namespace (its own instance, from inputs.load_source("garden")); see setup
C = {}   # kit_common's helpers


def setup(garden, common):
    """Bind this recipe to its own instance of the garden recipe (``garden`` is that module's namespace, which its
    functions read their globals from, so the settings below reach them)."""
    global G
    G = garden
    G["use_inputs"](common)
    C.clear()
    C.update(G["C"])
    # This recipe's instance of the garden: its atlases under this kit's names, the foot DROP deep, the water-line
    # tint, and rubble faces stepped for a bridge's size (the bake carries the relief below a step).
    G["TIMBER"], G["STONE"] = TIMBER, STONE
    G["BURY"] = DROP
    G["ground_tint"] = water_tint
    G["FACE_STEP"] = {"source": STEP["source"], 0: STEP[0], 1: STEP[1], 2: 6.0}
    G["RELIEF"] = dict(RELIEF)


def rnd(*keys):
    return C["rnd"]("settlement-bridges", *keys)


def between(lo, hi, *keys):
    return lo + (hi - lo) * rnd(*keys)


def lerp3(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def v3(x, y, z):
    return np.array((x, y, z), dtype=float)


def water_tint(y, top, key):
    """By height against the water the bridge is drawn for: green and dark below it, a damp band just above, drier
    and lighter towards the top; each member or stone its own shade."""
    shade = 0.9 + 0.16 * rnd(key, "shade")
    water = -WATER
    if y < water:
        tint = lerp3(DAMP, WET, min(1.0, (water - y) / 0.6))
    else:
        tint = lerp3(DAMP, WHITE, min(1.0, (y - water) / 0.9))
    tint = lerp3(tint, SUN, float(np.clip((y - top + 0.4) / 0.4, 0, 1)))
    return tuple(c * shade for c in tint)


# ---------------------------------------------------------------- rubble sheets

def band_of(h):
    return math.floor(h / G["STONE_METRES"]["rubble"][1] + 1e-9)


def band_shift(band):
    """Each band of the cell's height starts a different quarter of a repeat along, so bands never line up."""
    return ((band * 3) % 4) / 4


def rubble_uv(s, h, u0, band, rep):
    """The rubble cell at ``s`` metres along a face (tiling, repeat ``rep``) and ``h`` metres up it. The cell does not
    tile vertically: the face is cut into bands of its height, each shifted along by ``band_shift``."""
    repeat, tall = G["STONE_METRES"]["rubble"]
    v = h / tall - band
    return G["stone_uv"]("rubble", u0 + band_shift(band) + s / repeat - rep, v), v


def cuts(lo, hi, step, extra=()):
    """Stops from ``lo`` to ``hi`` at most ``step`` apart, plus ``extra`` stops inside."""
    count = 1 if step is None else max(1, int(math.ceil((hi - lo) / step - 1e-6)))
    stops = {lo + (hi - lo) * i / count for i in range(count + 1)}
    stops.update(e for e in extra if lo < e < hi)
    out = []
    for s in sorted(stops):
        if not out or s - out[-1] > 1e-4:
            out.append(s)
    out[-1] = hi
    return out


def rubble_sheet(p, key, s_stops, h_stops, place, lo=None, hi=None, u0=0.0, top=0.0, relief=True):
    """A rubble surface over ``s`` (metres along, tiling) and ``h`` (metres across: up a face, across a deck). ``place(s,
    h)`` gives the point and outward normal. ``lo(s)`` and ``hi(s)`` clip each column (a spandrel's foot on the arch):
    corners are clamped to them and quads squeezed to nothing are dropped. Columns are split at every repeat of the
    cell and rows at every band; source faces are relieved along the normal by the scan's height."""
    level = "source" if p.source else p.level
    repeat, tall = G["STONE_METRES"]["rubble"]
    # Split at every quarter repeat: each band's repeats start at a different quarter.
    k = math.floor(4 * (u0 + s_stops[0] / repeat)) + 1
    extra_s = []
    while (k / 4 - u0) * repeat < s_stops[-1] - 1e-4:
        extra_s.append((k / 4 - u0) * repeat)
        k += 1
    columns = sorted(set(round(s, 6) for s in list(s_stops) + extra_s))
    bands = [b * tall for b in range(math.floor(h_stops[0] / tall) + 1, math.ceil(h_stops[-1] / tall))]
    rows = sorted(set(round(h, 6) for h in list(h_stops) + bands))
    amplitude = RELIEF[level] if relief else 0.0
    p.mat = 1
    def corner(s, h):
        h = max(h, lo(s)) if lo else h
        h = min(h, hi(s)) if hi else h
        return h
    grid = []
    for h in rows:
        row = []
        for s in columns:
            hh = corner(s, h)
            point, normal = place(s, hh)
            if amplitude:
                band = band_of(hh)
                v = hh / tall - band
                fade = 1.0
                if lo:
                    fade = min(fade, float(np.clip((hh - lo(s)) / 0.12, 0, 1)))
                if hi:
                    fade = min(fade, float(np.clip((hi(s) - hh) / 0.12, 0, 1)))
                bump = amplitude * (G["stone_relief"]("source", u0 + band_shift(band) + s / repeat, v) - 0.55) * fade
                point = point + np.array(normal) * bump
            row.append((point, hh, np.array(normal, dtype=float)))
        grid.append(row)
    ids = {}
    def vid(a, b):
        if (a, b) not in ids:
            ids[(a, b)] = p.vertex(grid[a][b][0])
        return ids[(a, b)]
    for j in range(len(rows) - 1):
        for i in range(len(columns) - 1):
            corners = [(j, i), (j, i + 1), (j + 1, i + 1), (j + 1, i)]
            hs = [grid[a][b][1] for a, b in corners]
            # Columns the clamp pressed flat: both gone, skip; one gone, keep a triangle.
            flat_i, flat_next = abs(hs[0] - hs[3]) < 1e-5, abs(hs[1] - hs[2]) < 1e-5
            if flat_i and flat_next:
                continue
            kept = [corners[0], corners[1], corners[2]] if flat_i else [corners[0], corners[1], corners[3]] if flat_next else corners
            band = band_of((rows[j] + rows[j + 1]) / 2)
            rep = math.floor(u0 + band_shift(band) + (columns[i] + columns[i + 1]) / 2 / repeat)
            uvs = [rubble_uv(columns[b], grid[a][b][1], u0, band, rep)[0] for a, b in kept]
            tints = [water_tint(float(grid[a][b][0][1]), top, (key, "tone")) for a, b in kept]
            normal = sum(grid[a][b][2] for a, b in kept)
            p.face([vid(a, b) for a, b in kept], uvs, tints, relief, normal)


def stone_faces(p, pts, faces, key, cell="stone", top=0.95):
    """Faces (index lists into ``pts``, any polygon) of one stone, each box-projected into a stone cell along its
    dominant axis, the stone's own offset into the cell; its normal points away from the stone's centre."""
    p.mat = 1
    pts = [np.array(c, dtype=float) for c in pts]
    centre = sum(pts) / len(pts)
    ids = [p.vertex(q) for q in pts]
    shift = (between(0, 0.5, key, "su"), between(0, 0.4, key, "sv"))
    origin = pts[0]
    for face in faces:
        poly = [pts[i] for i in face]
        mid = sum(poly) / len(poly)
        normal = np.cross(poly[1] - poly[0], poly[-1] - poly[0])
        if float(np.linalg.norm(normal)) < 1e-12:
            normal = mid - centre
        normal = normal if float(np.dot(normal, mid - centre)) >= 0 else -normal
        axis = int(np.argmax(np.abs(normal)))
        a, b = [k for k in range(3) if k != axis]
        uvs = [G["stone_uv"](cell, float(np.clip(shift[0] + (q[a] - origin[a]) * 0.55 + 0.25, 0, 1)),
                             float(np.clip(shift[1] + (q[b] - origin[b]) * 0.55 + 0.25, 0, 1))) for q in poly]
        tints = [water_tint(float(q[1]), top, key) for q in poly]
        p.face([ids[i] for i in face], uvs, tints, False, normal)


def stone_block(p, corners8, key, cell="stone", skip=()):
    """A dressed block from its eight corners (bottom face a0..a3, top face b0..b3, both counter-clockwise seen from
    outside the bottom), each face box-projected into a stone cell. ``skip`` names faces left out (hidden ones)."""
    faces = {"bottom": (0, 3, 2, 1), "top": (4, 5, 6, 7), "f0": (0, 1, 5, 4), "f1": (1, 2, 6, 5), "f2": (2, 3, 7, 6), "f3": (3, 0, 4, 7)}
    stone_faces(p, corners8, [face for name, face in faces.items() if name not in skip], key, cell)


def cope_stone(p, a, b, sign, inner_at, outer_at, top, rise, key, level, cell):
    """One cope along x from ``a`` to ``b`` on the parapet on side ``sign``: a weathered slab, its arrises chamfered
    unevenly, its ends bevelled, the whole stone tilted a little and set a little off
    line. ``inner_at(x)`` and ``outer_at(x)`` are its faces' distances from the centre line. Every level has the same
    surface (the source only finer, for the high-to-low pass's relief), so the bake projects cleanly."""
    source = level == "source"
    # Set off line and turned a little: each end its own offset across the parapet.
    offs = (between(-0.025, 0.025, key, "off0"), between(-0.025, 0.025, key, "off1"))
    ch_in, ch_out = between(0.015, 0.045, key, "ci"), between(0.02, 0.055, key, "co")
    # Each end's own rise: the stone tilts along x, settled unevenly.
    ends = {0: rise * between(0.8, 1.12, key, "r0"), 1: rise * between(0.8, 1.12, key, "r1")}
    bevel = between(0.015, 0.05, key, "bev")
    across = 7 if source else 1      # points across the top between its chamfers
    along = max(2, int((b - a) / 0.03)) if source else 1

    rings = []
    for i in range(along + 1):
        u = i / along
        x = a + (b - a) * u
        r = ends[0] + (ends[1] - ends[0]) * u
        # The ends' top is bevelled back: the top runs from a + bevel to b - bevel while the faces run from a to b.
        x_top = a + bevel + (b - a - 2 * bevel) * u
        off = offs[0] + (offs[1] - offs[0]) * u
        din, dout = inner_at(x) - off, outer_at(x) - off
        ring = [(x, top, din), (x, top + r - ch_in, din)]
        for k in range(across + 1):
            t = k / across
            d = din + ch_in + (dout - ch_out - din - ch_in) * t
            ring.append((x_top, top + r, d))
        ring += [(x, top + r - ch_out, dout), (x, top, dout)]
        rings.append([v3(x, y, sign * d) for x, y, d in ring])
    n = len(rings[0])
    pts = [q for ring in rings for q in ring]
    faces = []
    for i in range(along):
        for j in range(n - 1):   # open underneath: the bottom lies on the parapet
            q = [i * n + j, i * n + j + 1, (i + 1) * n + j + 1, (i + 1) * n + j]
            faces.append(q if sign > 0 else q[::-1])
    faces.append(list(range(n))[::-1] if sign > 0 else list(range(n)))
    last = [along * n + j for j in range(n)]
    faces.append(last if sign > 0 else last[::-1])
    stone_faces(p, pts, faces, key, cell)


def mark(p):
    return len(p.points)


def shift(p, start, offset):
    for i in range(start, len(p.points)):
        p.points[i] = tuple(p.points[i][k] + offset[k] for k in range(3))


# ---------------------------------------------------------------- the stone arch

def arch_geometry(length):
    """The bay's segmental arch: its opening (x), the circle's centre and radius, the springing and crown heights."""
    a, b = ARCH["pier"] / 2, length - ARCH["pier"] / 2
    span, rise = b - a, ARCH["rise"]
    radius = (span * span / 4 + rise * rise) / (2 * rise)
    crown = -ARCH["crown"]
    centre = (length / 2, crown - radius)
    springing = crown - rise
    phi = math.asin((springing - centre[1]) / radius)
    return {"a": a, "b": b, "radius": radius, "centre": centre, "springing": springing, "crown": crown, "phi": phi}


def intrados(g, x):
    dx = x - g["centre"][0]
    return g["centre"][1] + math.sqrt(max(0.0, g["radius"] ** 2 - dx * dx))


def arc_angles(g, level):
    """Angles over the arch from springing to springing, at most ARC_STEP apart on the intrados."""
    sweep = math.pi - 2 * g["phi"]
    count = max(2, int(math.ceil(sweep * g["radius"] / ARC_STEP[level])))
    return [math.pi - g["phi"] - sweep * i / count for i in range(count + 1)]  # from x = a to x = b


def spandrel_faces(p, length, key, g, top):
    """Both faces of a bay over its whole length, from the foot (-DROP) or the intrados up to the parapet's cope: one
    rubble sheet each. Columns follow the arch's angles over the opening so the face meets the barrel's edge."""
    level = "source" if p.source else p.level
    half = ARCH["half"]
    xs_arch = [g["centre"][0] + g["radius"] * math.cos(t) for t in arc_angles(g, level)]
    s_stops = cuts(0.0, length, STEP[level], extra=xs_arch + [g["a"], g["b"]])
    h_stops = cuts(-DROP, top, STEP[level], extra=[g["springing"], g["crown"], 0.0])
    def lo(s):
        return intrados(g, s) if g["a"] < s < g["b"] else -DROP
    for sign in (1, -1):
        def place(s, h, sign=sign):
            x = s if sign > 0 else length - s
            return v3(x, h, sign * half), (0.0, 0.0, float(sign))
        if sign > 0:
            low = lo
        else:
            low = lambda s: lo(length - s)
        rubble_sheet(p, (key, "face", sign), s_stops if sign > 0 else [length - s for s in reversed(s_stops)], h_stops, place,
                     lo=low, u0=between(0, 1, key, "u0", sign), top=top)


def barrel(p, length, key, g):
    """The arch's soffit: a rubble barrel across the bridge, the cell's repeat along the arc."""
    level = "source" if p.source else p.level
    half = ARCH["half"]
    angles = arc_angles(g, level)
    arcs = [g["radius"] * (angles[0] - t) for t in angles]   # metres along the arc from x = a
    cx, cy = g["centre"]
    def place(s, h):
        t = angles[0] - s / g["radius"]
        point = v3(cx + g["radius"] * math.cos(t), cy + g["radius"] * math.sin(t), h - half)
        return point, (-math.cos(t), -math.sin(t), 0.0)
    rubble_sheet(p, (key, "barrel"), arcs, cuts(0.0, 2 * half, STEP[level] or 2 * half), place, u0=between(0, 1, key, "bu"), top=g["springing"])


def pier_faces(p, length, key, g):
    """The piers' faces into the opening, from the springing down to the foot."""
    level = "source" if p.source else p.level
    half = ARCH["half"]
    for index, (x, out) in enumerate(((g["a"], 1.0), (g["b"], -1.0))):
        def place(s, h, x=x, out=out):
            z = (s - half) * out
            return v3(x, h, z), (out, 0.0, 0.0)
        rubble_sheet(p, (key, "pier", index), cuts(0.0, 2 * half, STEP[level] or 2 * half), cuts(-DROP, g["springing"], STEP[level]),
                     place, u0=between(0, 1, key, "pu", index), top=g["springing"])


def voussoirs(p, key, g):
    """The arch ring on both faces: voussoirs radial to the arch, alternately long and short into the spandrel, a
    taller keystone, each its own block standing ``proud`` of the face. The coarse level keeps the ring as one band."""
    level = "source" if p.source else p.level
    half, proud, depth = ARCH["half"], ARCH["proud"], ARCH["ring"]
    cx, cy = g["centre"]
    r0 = g["radius"]
    sweep = math.pi - 2 * g["phi"]
    if level == 2:
        count = max(4, int(math.ceil(sweep * r0 / 1.6)))
    else:
        count = max(9, int(round(sweep * r0 / ARCH["voussoir"])))
        count += 1 - count % 2     # odd: a keystone at the crown
    gap = 0.0 if level == 2 else 0.008 / r0
    for sign in (1, -1):
        for i in range(count):
            t0 = math.pi - g["phi"] - sweep * i / count - gap
            t1 = math.pi - g["phi"] - sweep * (i + 1) / count + gap
            key_i = (key, "v", sign, i)
            keystone = level != 2 and i == count // 2
            r1 = r0 + depth * (1.12 if keystone else (1.0 if i % 2 else 0.82 + 0.06 * rnd(key_i, "d")))
            back = half - (0.2 + 0.25 * rnd(key_i, "b")) if level != 2 else half - 0.05
            front = half + proud
            def at(r, t, z):
                return v3(cx + r * math.cos(t), cy + r * math.sin(t), sign * z)
            # bottom face (intrados side) a0..a3 and top (extrados side) b0..b3.
            a = [at(r0, t0, back), at(r0, t1, back), at(r0, t1, front), at(r0, t0, front)]
            b = [at(r1, t0, back), at(r1, t1, back), at(r1, t1, front), at(r1, t0, front)]
            stone_block(p, a + b, key_i, cell="stone" if rnd(key_i, "l") > 0.25 else "lichen", skip=("f0",) if level == 2 else ())


def cutwaters(p, length, key):
    """Half a cutwater at each end of the bay on both faces: a pointed prism out of the pier with a sloped top; the
    neighbouring bay's half completes it."""
    level = "source" if p.source else p.level
    half, out, top = ARCH["half"], ARCH["cutwater"], ARCH["cutwaterTop"]
    w = ARCH["pier"] / 2
    for sign in (1, -1):
        for x0, dx in ((0.0, 1.0), (length, -1.0)):
            apex = lambda y: v3(x0, y, sign * (half + out))
            base = lambda y: v3(x0 + dx * w, y, sign * half)
            def place(s, h):
                t = s / math.hypot(w, out)
                point = apex(h) + (base(h) - apex(h)) * t
                normal = np.array((dx * out, 0.0, sign * w))
                return point, tuple(normal / np.linalg.norm(normal))
            rubble_sheet(p, (key, "cutwater", sign, x0), cuts(0.0, math.hypot(w, out), STEP[level]), cuts(-DROP, top, STEP[level]),
                         place, u0=between(0, 1, key, "cu", sign, x0), top=top)
            # The sloped cap: down from the pier face to the point.
            ids = [p.vertex(apex(top)), p.vertex(base(top)), p.vertex(v3(x0, top + out * 0.7, sign * half))]
            uvs = [G["stone_uv"]("lichen", 0.1, 0.1), G["stone_uv"]("lichen", 0.6, 0.1), G["stone_uv"]("lichen", 0.1, 0.8)]
            p.mat = 1
            p.face(ids, uvs, [water_tint(top, top, (key, "cap"))] * 3, False, v3(dx * 0.2, 1.0, sign * 0.6))


def deck(p, x0, x1, key, inner):
    """The cobbled road surface at y = 0 between the parapets: the rubble scan's stones read as setts, their voids as
    joints; ``inner(x)`` is half the width between the parapets' inner faces."""
    level = "source" if p.source else p.level
    def place(s, h):
        return v3(x0 + s, 0.0, (h - 0.5) * 2 * inner(x0 + s)), (0.0, 1.0, 0.0)
    rubble_sheet(p, (key, "deck"), cuts(0.0, x1 - x0, STEP[level] and STEP[level] * 2), cuts(0.0, 1.0, None if level != "source" else 0.05, extra=[0.5]),
                 place, u0=between(0, 1, key, "du"), top=0.0, relief=False)


def parapets(p, x0, x1, key, outer, sides=(1, -1)):
    """The parapets: an inner rubble face from the deck to the cope and flat cope slabs along the top. The outer face is
    the spandrel's (or the wing wall's); ``outer(x)`` is its distance from the centre line."""
    level = "source" if p.source else p.level
    thick, height, cope = ARCH["parapet"][0], ARCH["parapet"][1], ARCH["cope"]
    top = height - cope
    for sign in sides:
        def place(s, h, sign=sign):
            x = x0 + s if sign < 0 else x1 - s
            return v3(x, h, sign * (outer(x) - thick)), (0.0, 0.0, -float(sign))
        rubble_sheet(p, (key, "inner", sign), cuts(0.0, x1 - x0, STEP[level] and STEP[level] * 2), cuts(0.0, top, None), place,
                     u0=between(0, 1, key, "iu", sign), top=top, relief=level == "source")
        # Copes: flat slabs along the top, each a little proud of both faces.
        stops = [x0]
        if level == 2:
            stops.append(x1)
        else:
            while stops[-1] < x1 - 1e-6:
                stops.append(min(x1, stops[-1] + between(0.45, 1.15, key, "cope", sign, len(stops))))
            if x1 - stops[-2] < 0.35 and len(stops) > 2:
                stops.pop(-2)
        for k, (a, b) in enumerate(zip(stops, stops[1:])):
            ka = (key, "cope", sign, k)
            cell = "lichen" if rnd(ka, "l") < 0.4 else "stone"
            rise = cope * between(0.88, 1.08, ka, "h")
            if level == 2:
                lo_out, hi_out = outer(a) + 0.03, outer(b) + 0.03
                corners = [v3(a, top, sign * (lo_out - thick - 0.06)), v3(b, top, sign * (hi_out - thick - 0.06)),
                           v3(b, top, sign * hi_out), v3(a, top, sign * lo_out)]
                if sign < 0:
                    corners = [corners[0], corners[3], corners[2], corners[1]]
                stone_block(p, corners + [c + v3(0, rise, 0) for c in corners], ka, cell=cell, skip=("bottom",))
                continue
            # Open joints of uneven width between the copes.
            ga = 0.0 if k == 0 else between(0.004, 0.012, ka, "ga")
            gb = 0.0 if k == len(stops) - 2 else between(0.004, 0.012, ka, "gb")
            cope_stone(p, a + ga, b - gb, sign, lambda x: outer(x) - thick - 0.06, lambda x: outer(x) + 0.03, top, rise, ka, level, cell)


def arch_bay(p, length, key):
    g = arch_geometry(length)
    top = ARCH["parapet"][1] - ARCH["cope"]
    spandrel_faces(p, length, key, g, top)
    barrel(p, length, key, g)
    pier_faces(p, length, key, g)
    voussoirs(p, (key, "ring"), g)
    cutwaters(p, length, key)
    inner = ARCH["half"] - ARCH["parapet"][0]
    deck(p, 0.0, length, key, lambda x: inner)
    parapets(p, 0.0, length, key, lambda x: ARCH["half"])
    return g


def abutment_outer(x):
    """An abutment's face, from the centre line: straight beside the bay, splayed over the last ``splay`` to ``wing``."""
    t = float(np.clip((ARCH["splay"] - x) / ARCH["splay"], 0, 1))
    return ARCH["half"] + ARCH["wing"] * t * t * (3 - 2 * t) if t > 0 else ARCH["half"]


def stone_abutment(p, length, key):
    """On the bank: the body down to the foot, its wing walls splayed to the landward end (x = 0), the deck and
    parapets running on over it, the parapets ending in a squared terminal block. The face at x = length meets the
    first bay's half pier."""
    level = "source" if p.source else p.level
    top = ARCH["parapet"][1] - ARCH["cope"]
    xs = cuts(0.0, length, STEP[level], extra=[i * ARCH["splay"] / 6 for i in range(7)] if level != 2 else [ARCH["splay"] / 2, ARCH["splay"]])
    for sign in (1, -1):
        def place(s, h, sign=sign):
            x = s if sign > 0 else length - s
            # The face's normal turns with the splay.
            eps = 0.01
            dz = (abutment_outer(x + eps) - abutment_outer(x - eps)) / (2 * eps)
            n = np.array((-dz, 0.0, 1.0)) * np.array((1.0, 1.0, sign))
            return v3(x, h, sign * abutment_outer(x)), tuple(n / np.linalg.norm(n))
        stops = xs if sign > 0 else [length - x for x in reversed(xs)]
        rubble_sheet(p, (key, "face", sign), stops, cuts(-DROP, top, STEP[level], extra=[0.0]), place, u0=between(0, 1, key, "u0", sign), top=top)
    # The landward end, under the road: buried by the bank, closed so nothing shows through.
    half_end = abutment_outer(0.0)
    def end_place(s, h):
        return v3(0.0, h, s - half_end), (-1.0, 0.0, 0.0)
    rubble_sheet(p, (key, "end"), cuts(0.0, 2 * half_end, STEP[level] or 2 * half_end), cuts(-DROP, 0.0, STEP[level]), end_place,
                 u0=between(0, 1, key, "eu"), top=0.0, relief=False)
    thick = ARCH["parapet"][0]
    deck(p, 0.0, length, key, lambda x: abutment_outer(x) - thick)
    # The parapets start behind their terminal blocks.
    term = 0.5
    parapets(p, term, length, key, abutment_outer)
    for sign in (1, -1):
        kt = (key, "terminal", sign)
        o = abutment_outer(0.0) + 0.05
        i = o - thick - 0.12
        height = ARCH["parapet"][1] + 0.22
        lo = [v3(0.0, 0.0, sign * i), v3(term, 0.0, sign * i), v3(term, 0.0, sign * o), v3(0.0, 0.0, sign * o)]
        if sign < 0:
            lo = [lo[0], lo[3], lo[2], lo[1]]
        hi = [c + v3(0, height, 0) for c in lo]
        stone_block(p, lo + hi, kt, skip=("bottom",))
        cap = [c + v3(-0.04 if c[0] < term / 2 else 0.04, 0, sign * (0.04 if abs(c[2]) > abs(i) + 1e-6 else -0.04)) for c in hi]
        stone_block(p, cap + [c + v3(0, 0.1, 0) for c in cap], (kt, "cap"), cell="lichen", skip=("bottom",))


# ---------------------------------------------------------------- the timber trestle

def sawn(w, d, key, p):
    return G["section"]("sawn", w, d, key, p.source)


def oak(key):
    return G["oak"](key)


def timber(p, centres, sect, key, hint, top, caps=("end", "end"), flat=False):
    p.mat = 0
    G["member"](p, centres, sect, oak(key), key, hint=hint, caps=caps, top=top, flat=flat)


def bent(p, x, key):
    """A bent across the road at ``x``: four oak piles (the outer two raked out) from the foot to the cap, the cap
    beam across them, two braces crossed on the downstream face."""
    cap_w, cap_d = BEAM["cap"]
    cap_bottom = BEAM["sill"] - cap_d
    for i, z in enumerate(BEAM["piles"]):
        k = (key, "pile", i)
        rake = BEAM["rake"] * (1 if z > 0 else -1) if abs(z) > 1 else 0.0
        foot = v3(x + between(-0.02, 0.02, k, "x"), -DROP, z + rake * (cap_bottom + DROP))
        head = v3(x, cap_bottom + 0.02, z)
        centres = [foot, (foot + head) / 2, head] if p.level == 0 or p.source else [foot, head]
        p.mat = 0
        G["member"](p, centres, G["section"]("round", BEAM["pile"], BEAM["pile"], k, p.source), oak(k), k, hint=(0, 0, 1),
                    caps=("end", "end"), top=cap_bottom, wobble=0.01)
    half = BEAM["capHalf"]
    timber(p, [v3(x, BEAM["sill"] - cap_d / 2, -half), v3(x, BEAM["sill"] - cap_d / 2, half)], sawn(cap_w, cap_d, (key, "cap"), p), (key, "cap"),
           (0, 1, 0), BEAM["sill"])
    if p.level >= 2:
        return   # the coarse level: piles and cap only
    # Iron straps nailed down the cap and each pile's head, tying them together: one to a pile, on alternate faces.
    sw, st, reach = BEAM["strap"]
    for i, z in enumerate(BEAM["piles"]):
        for face in ((1,) if i % 2 == 0 else (-1,)):
            ks = (key, "strap", i, face)
            xf = x + face * (cap_w / 2 + st / 2)
            zz = z + between(-0.03, 0.03, ks, "z")
            G["member"](p, [v3(xf, cap_bottom - reach, zz), v3(xf, BEAM["sill"] + 0.004, zz)], G["section"]("sawn", sw, st, ks, p.source), "iron", ks,
                        hint=(1, 0, 0), caps=(None, None), top=BEAM["sill"])
    outer = BEAM["piles"][-1]
    low, high = -WATER + 0.25, cap_bottom - 0.15
    face = x + BEAM["pile"] / 2 + 0.04
    for j, (z0, z1) in enumerate(((-outer, outer), (outer, -outer))):
        r0 = BEAM["rake"] * (low - cap_bottom) * (1 if z0 > 0 else -1)
        timber(p, [v3(face, low, z0 - r0), v3(face, high, z1)], sawn(0.18, 0.08, (key, "brace", j), p), (key, "brace", j), (1, 0, 0), high)


def railing_post(p, x, sign, key, height=None):
    r = BEAM["rail"]
    w, d = r["post"]
    height = height or r["height"]
    z = sign * r["z"]
    timber(p, [v3(x, BEAM["sill"] + 0.05, z), v3(x, height * 0.5, z), v3(x, height, z)], G["section"]("sawn", w, d, key, p.source), key,
           (0, 0, 1), height, caps=("end", "slope"))


def railing(p, x0, x1, key, posts):
    r = BEAM["rail"]
    w, d = r["post"]
    coarse = p.level >= 2
    for sign in (1, -1):
        # The coarse level keeps the pivot's posts and the top rail.
        for k, x in enumerate(posts[:1] if coarse else posts):
            railing_post(p, x, sign, (key, "post", sign, k))
            if p.level < 2:
                # A knee brace from the post down to the cap's end or the stringer below.
                z = sign * (r["z"] + 0.02)
                timber(p, [v3(x + 0.02, 0.45, z), v3(x + 0.5, BEAM["sill"] + 0.05, sign * (r["z"] - 0.1))], sawn(0.09, 0.07, (key, "knee", sign, k), p),
                       (key, "knee", sign, k), (0, 0, 1), 0.45)
        rw, rd = r["section"]
        z = sign * (r["z"] + d / 2 + rd / 2)
        if not coarse:
            # A diagonal brace in each panel between the rails, alternately rising and falling.
            ends = list(posts) + [x1]
            for k, (xa, xb) in enumerate(zip(ends, ends[1:])):
                if xb - xa < 1.0:
                    continue
                kb = (key, "brace", sign, k)
                lo_y, hi_y = r["rails"][0] - 0.02, r["rails"][-1] + 0.02
                ya, yb = (lo_y, hi_y) if k % 2 == 0 else (hi_y, lo_y)
                zb = z + sign * 0.002
                timber(p, [v3(xa + w / 2, ya, zb), v3(xb - w / 2, yb, zb)], sawn(0.1, rd * 0.9, kb, p), kb, (0, 0, 1), hi_y, caps=(None, None))
        for i, y in enumerate(r["rails"]):
            if coarse and i < len(r["rails"]) - 1:
                continue
            kr = (key, "rail", sign, i)
            mids = 3 if p.level == 0 and not p.source else 1
            centres = [v3(x0 + (x1 - x0) * t / mids, y - 0.012 * math.sin(math.pi * t / mids) + between(-0.006, 0.006, kr, t) * (0 < t < mids), z)
                       for t in range(mids + 1)]
            timber(p, centres, sawn(rw, rd, kr, p), kr, (0, 1, 0), y)


def timber_box(p, x0, x1, y0, y1, half, key):
    """A plain box of oak along x (top, bottom and both sides; its ends meet its neighbours): the coarse deck."""
    p.mat = 0
    cell = oak(key)
    along = G["TIMBER_METRES"][cell][1]
    ids = {}
    def vid(x, y, z):
        if (x, y, z) not in ids:
            ids[(x, y, z)] = p.vertex(v3(x, y, z))
        return ids[(x, y, z)]
    for corners, normal in (
        ([(x0, y1, -half), (x0, y1, half), (x1, y1, half), (x1, y1, -half)], (0, 1, 0)),
        ([(x0, y0, -half), (x1, y0, -half), (x1, y0, half), (x0, y0, half)], (0, -1, 0)),
        ([(x0, y0, half), (x1, y0, half), (x1, y1, half), (x0, y1, half)], (0, 0, 1)),
        ([(x0, y0, -half), (x0, y1, -half), (x1, y1, -half), (x1, y0, -half)], (0, 0, -1)),
    ):
        # Across the grain: the box's width on the top and bottom, its depth on the sides.
        across = (lambda c: (c[2] + half) / (2 * half)) if normal[1] else (lambda c: (c[1] - y0) / (y1 - y0))
        uvs = [G["timber_uv"](cell, 0.1 + 0.8 * across(c), (c[0] - x0) / along) for c in corners]
        p.face([vid(*c) for c in corners], uvs, [water_tint(c[1], 0.0, key) for c in corners], False, v3(*normal))


def beam_deck(p, x0, x1, key):
    """Stringers from x0 to x1 on the caps, planks across them, kerbs along the edges. The coarse level draws them as
    one box."""
    sw, sd = BEAM["stringer"]
    if p.level >= 2:
        timber_box(p, x0, x1, BEAM["sill"], 0.0, BEAM["deckHalf"], (key, "deck"))
        return
    y = BEAM["sill"] + sd / 2
    for i, z in enumerate(BEAM["stringers"]):
        k = (key, "stringer", i)
        timber(p, [v3(x0, y, z), v3(x1, y, z)], sawn(sw, sd, k, p), k, (0, 1, 0), BEAM["sill"] + sd)
    pw, pd = BEAM["plank"]
    rw, rt = BEAM["runner"]
    half = BEAM["deckHalf"]
    # Planks of uneven width with uneven gaps, scaled to fill the length exactly; each sits a little proud or low and
    # a little askew, and its ends are ragged.
    widths, gaps, i = [], [], 0
    while sum(widths) + sum(gaps) < (x1 - x0) - 1e-6 or not widths:
        widths.append(between(*BEAM["plankWidth"], key, "pw", i))
        gaps.append(between(*BEAM["plankGap"], key, "pg", i))
        i += 1
    fit = (x1 - x0) / (sum(widths) + sum(gaps))
    x = x0
    for i, (w, gap) in enumerate(zip(widths, gaps)):
        k = (key, "plank", i)
        w, gap = w * fit, gap * fit
        xc = x + gap / 2 + w / 2
        x += w + gap
        za, zb = -half - between(0, 0.08, k, "a"), half + between(0, 0.08, k, "b")
        skew = between(-0.012, 0.012, k, "skew")
        ya, yb = (-rt - pd / 2 + between(-0.01, 0.004, k, end) for end in ("ya", "yb"))
        timber(p, [v3(xc - skew, ya, za), v3(xc + skew, yb, zb)], G["section"]("board", w, pd, k, p.source), k, (0, 1, 0), -rt)
    # Running boards for the wheels: two lines of boards along the deck, butt-jointed where they meet.
    for j, zr in enumerate(BEAM["runners"]):
        stops, n = [x0], 0
        while stops[-1] < x1 - 1e-6:
            stops.append(min(x1, stops[-1] + between(*BEAM["runnerLength"], key, "rl", j, n)))
            n += 1
        if len(stops) > 2 and x1 - stops[-2] < 0.8:
            stops.pop(-2)
        for n, (a, b) in enumerate(zip(stops, stops[1:])):
            k = (key, "runner", j, n)
            ga = 0.0 if n == 0 else 0.008
            zz = zr + between(-0.03, 0.03, k, "z")
            timber(p, [v3(a + ga, -rt / 2, zz), v3(b, -rt / 2 + between(-0.004, 0.0, k, "y"), zz)], G["section"]("board", rw, rt, k, p.source), k,
                   (0, 1, 0), 0.0)
    kw, kd = BEAM["kerb"]
    for sign in (1, -1):
        k = (key, "kerb", sign)
        timber(p, [v3(x0, kd / 2 - rt, sign * BEAM["kerbZ"]), v3(x1, kd / 2 - rt, sign * BEAM["kerbZ"])], sawn(kw, kd, k, p), k, (0, 1, 0), kd - rt)


def beam_bay(p, length, key):
    bent(p, 0.0, (key, "bent"))
    beam_deck(p, 0.0, length, key)
    railing(p, 0.0, length, key, [0.0] if length < 4.0 else [0.0, length / 2])


def beam_abutment(p, length, key):
    """A battered dry-stone pier on the bank (the garden's rubble body, ``DROP`` deep), the deck's first length on it
    and the railing's end posts at the landward end, taller than the rest."""
    p.mat = 1
    G["rubble_box"](p, 0.0, length, (key, "body"), top=BEAM["sill"], half_top=BEAM["capHalf"], lean=0.06, ends=(0.0, 0.06))
    beam_deck(p, 0.0, length, key)
    railing(p, 0.0, length, key, [length * 0.5])
    for sign in (1, -1):
        railing_post(p, 0.05, sign, (key, "end-post", sign), height=BEAM["rail"]["height"] + 0.15)


# ---------------------------------------------------------------- the pieces: geometry and run metadata

def proxy(name, lo, hi):
    return C["proxy"](name, "solid", lo, hi)


SPAN_RULE = ("bays fill the water span between the banks: n = max(1, ceil(W / (length * stretch.max))), each stretched "
             "along +X by W / (n * length); abutments stand on the banks outside it")


def run_of(family, role, length):
    stretch = (ARCH if family == "stone-arch" else BEAM)["stretch"] if role in ("arch", "bay") else (1.0, 1.0)
    deck_width = ROAD
    run = {
        "family": family, "role": role, "length": length, "axis": "+X", "pivot": "start", "era": ERA,
        "stretch": {"axis": "x", "min": stretch[0], "max": stretch[1], "rule": "scale along +X only"},
        "slope": {"mode": "shear" if role in ("arch", "bay") else "none", "maxGrade": MAX_GRADE,
                  "rule": "y' = y + grade * x with grade = (deck height at the far bank - at the near bank) / the bays' length; abutments stay level at their bank's deck height"},
        "deck": {"top": 0.0, "width": deck_width, "overall": round(2 * (ARCH["half"] if family == "stone-arch" else BEAM["rail"]["z"] + 0.12), 3)},
        "foot": -DROP,
        "snaps": ([{"name": "road", "at": [0.0, 0.0, 0.0], "heading": "-X", "rule": "the road meets the bridge here, at deck level"},
                   {"name": "bay", "at": [length, 0.0, 0.0], "heading": "+X", "rule": "the first bay's pivot"}]
                  if role == "abutment" else
                  [{"name": "start", "at": [0.0, 0.0, 0.0], "heading": "-X"}, {"name": "end", "at": [length, 0.0, 0.0], "heading": "+X"}]
                  if role in ("arch", "bay") else
                  [{"name": "bent", "at": [0.0, 0.0, 0.0], "heading": "+X", "rule": "on the last bay's far end"}]),
    }
    run["owns"] = {
        "arch": "half a pier (and half its cutwaters) at each end: bays meet at a pier centre and make a whole pier",
        "bay": "the bent at the pivot (x = 0); the next bay's bent, or a `bent`, stands at x = length",
        "bent": "a bent alone: it closes the last bay's far end",
        "abutment": "the bank's end of the bridge, x = 0 landward; place one at each bank with +X pointing across the river",
    }[role]
    if family == "stone-arch" and role == "arch":
        g = arch_geometry(length)
        run["arch"] = {"opening": [round(g["a"], 3), round(g["b"], 3)], "springing": round(g["springing"], 3), "crown": round(g["crown"], 3),
                       "rule": "under stretch s the opening's x values scale by s; heights stay"}
    return run


def arch_piece(role):
    def build(p):
        if role == "arch":
            length = ARCH["length"]
            arch_bay(p, length, ("arch", role))
            half, w = ARCH["half"], ARCH["pier"] / 2
            proxies = [proxy("deck", (0.0, -ARCH["crown"], -half), (length, 0.0, half)),
                       proxy("pier", (0.0, -DROP, -half), (w, -ARCH["crown"], half)),
                       proxy("pier", (length - w, -DROP, -half), (length, -ARCH["crown"], half))]
        else:
            length = ARCH["abutment"]
            stone_abutment(p, length, ("arch", role))
            half = abutment_outer(0.0)
            proxies = [proxy("body", (0.0, -DROP, -half), (length, 0.0, half))]
        inner = ARCH["half"] - ARCH["parapet"][0]
        for sign in (1, -1):
            lo, hi = sorted((sign * inner, sign * ARCH["half"]))
            proxies.append(proxy("parapet", (0.0, 0.0, lo), (length, ARCH["parapet"][1], hi)))
        return {"run": run_of("stone-arch", role, length), "collisionProxies": proxies}
    return build


def beam_piece(role):
    def build(p):
        length = {"bay": BEAM["length"], "bent": 0.0, "abutment": BEAM["abutment"]}[role]
        half, cap_w = BEAM["capHalf"], BEAM["cap"][0]
        rz = BEAM["rail"]["z"]
        if role == "bay":
            beam_bay(p, length, ("beam", role))
            proxies = [proxy("deck", (0.0, BEAM["sill"], -BEAM["deckHalf"]), (length, 0.0, BEAM["deckHalf"])),
                       proxy("bent", (-cap_w / 2, -DROP, -half), (cap_w / 2, BEAM["sill"], half))]
        elif role == "bent":
            bent(p, 0.0, ("beam", role))
            for sign in (1, -1):
                railing_post(p, 0.0, sign, ("beam", role, "post", sign))
            proxies = [proxy("bent", (-cap_w / 2, -DROP, -half), (cap_w / 2, BEAM["sill"], half))]
        else:
            beam_abutment(p, length, ("beam", role))
            proxies = [proxy("body", (0.0, -DROP, -half), (length, 0.0, half))]
        if role != "bent":
            for sign in (1, -1):
                lo, hi = sorted((sign * (rz - 0.1), sign * (rz + 0.15)))
                proxies.append(proxy("railing", (0.0, 0.0, lo), (length, BEAM["rail"]["height"], hi)))
        return {"run": run_of("timber-beam", role, length), "collisionProxies": proxies}
    return build


BUILDERS = {
    "stone-arch.arch": arch_piece("arch"), "stone-arch.abutment": arch_piece("abutment"),
    "timber-beam.bay": beam_piece("bay"), "timber-beam.bent": beam_piece("bent"), "timber-beam.abutment": beam_piece("abutment"),
}
PIECES = tuple(BUILDERS)


def build(piece, collection, inputs_paths, level=0):
    """One piece as one mesh object (glTF axes), with its observations. ``setup`` must have run."""
    materials = [G["timber_material"](inputs_paths["wood"]), G["stone_material"](inputs_paths["stone"], inputs_paths["stoneHeight"])]
    part = G["Part"](piece, level)
    info = BUILDERS[piece](part)
    obj = part.mesh(f"settlement-bridges.{piece}", collection, materials)
    info["triangles"] = part.triangles()
    if info["triangles"] > TRIANGLE_BUDGET[piece] and level != "source":
        raise ValueError(f"settlement-bridges {piece}: {info['triangles']} triangles at level {level}, over its budget of {TRIANGLE_BUDGET[piece]}")
    return obj, info


def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) != {"schemaVersion", "piece", "level"}:
        raise ValueError("settlement-bridges arguments must be {schemaVersion: 1, piece, level}")
    if arguments["piece"] not in PIECES:
        raise ValueError(f"settlement-bridges piece must be one of {', '.join(PIECES)}")
    if arguments["level"] != "source" and arguments["level"] not in LEVELS:
        raise ValueError("settlement-bridges level is 0, 1, 2 or \"source\"")
    if set(inputs) != INPUTS:
        raise ValueError(f"settlement-bridges takes exactly the inputs {sorted(INPUTS)}")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    setup(inputs.load_source("garden"), inputs.load_source("common"))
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
    return {"recipe": RECIPE, "piece": piece, "level": level, "unit": "meter", "axes": "right-handed-y-up", "drop": DROP,
            "triangleCount": info.pop("triangles"), **info}
