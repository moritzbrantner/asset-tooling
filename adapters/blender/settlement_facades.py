"""Settlement façades (docs/settlement-facades.md, asset-tooling#1179): medieval wall pieces made for a top-down building
split. worldgen decides a building's footprint, floors and roof from its plot and splits each façade into floors and
bays (CGA shape grammar, Müller et al. 2006); these pieces fill the split: wall panels that tile or stretch, window and
door bays whose openings stay true while their piers stretch, outer corners and a plinth for the foundation.

Pieces (``PIECES``), ``<finish>.<role>``, for each finish ``plaster`` (lime-washed render), ``half-timber`` (an oak frame
with plastered infill) and ``stone`` (coursed rubble):

- ``wall``: a blank panel, a floor high, 1.0 m along +X, which tiles or stretches 0.75 to 1.5;
- ``window``: a window bay: an oak-framed casement with a mullion, dark glazing and two shutters folded open;
- ``door``: a door bay: a planked oak door in its frame, on a threshold;
- ``corner``: an outer corner: the end of a façade along +X meeting the next one along -Z;

and ``stone.plinth``, the stone footing under any finish, deep enough for a foundation of up to 1.3 m.

Frame: metres, glTF axes (+Y up), right-handed. A piece runs along +X from its pivot, its origin on the façade's outer
plane (z = 0) at its floor's level (y = 0); +Z is outside, the wall's body behind it to -Z. A corner's pivot is the
building's outer corner: its +X face ends there, its other face runs along -Z on the plane x = 0. Pieces are a floor
high (``FLOOR``) and scale along +Y with the floor height. Only what is seen is built: the outer face, the openings'
reveals and what stands proud of the face; neighbours, floors and the roof hide the rest.

``level`` is ``0``, ``1``, ``2`` (the coarse level that ends a LOD chain) or ``"source"``. The recipe builds with its
own instance of village_garden.py (a declared input): the garden's timber and stone atlases under this kit's names,
its members, sections and rubble faces; the plaster is Quaternius's Medieval Village MegaKit plaster, regraded to lime
wash. Declared inputs: ``common``, ``garden``, ``wood``, ``stone``, ``stoneHeight``, ``plaster``. Every variation is a
SHA-256 of fixed keys; nothing is random.
"""
import math

import bpy
import numpy as np

RECIPE = "settlement-facades-v1"
LEVELS = (0, 1, 2)
INPUTS = {"common", "garden", "wood", "stone", "stoneHeight", "plaster"}
TIMBER = "settlement-facades-timber"
STONE = "settlement-facades-stone"
PLASTER = "settlement-facades-plaster"
FINISHES = ("plaster", "half-timber", "stone")

FLOOR = 2.7                       # a floor's height, metres; pieces scale along +Y with the building's
FLOOR_STRETCH = (0.85, 1.2)
THICK = {"plaster": 0.3, "half-timber": 0.25, "stone": 0.55}
PLASTER_TONE = np.array((0.83, 0.8, 0.72))     # lime wash, sRGB, a little dirty
PLASTER_METRES = 2.0                           # one repeat of the plaster texture
PLASTER_STEP = {"source": 0.015, 0: 0.9, 1: 1.8, 2: 9.0}
PLASTER_RELIEF = {"source": 0.006, 0: 0.0, 1: 0.0, 2: 0.0}

WALL = {"length": 1.0, "stretch": (0.75, 1.5)}
WINDOW = {"length": 1.6, "width": (1.3, 2.4), "opening": 0.62, "sill": 0.85, "tall": 1.05, "frame": 0.08, "shutter": 0.31}
DOOR = {"length": 1.6, "width": (1.35, 2.4), "opening": 1.0, "tall": 2.05, "frame": 0.1}
CORNER = {"plaster": 0.6, "half-timber": 0.8, "stone": 0.42}
PLINTH = {"length": 1.0, "stretch": (0.75, 1.5), "top": 0.15, "foot": -1.3, "proud": 0.06}
BEAM = 0.18                        # half-timber members' face width
REVEAL = 0.14                      # how far a window or door frame stands back from the face

TRIANGLE_BUDGET = {"wall": 900, "window": 1600, "door": 1600, "corner": 1200, "plinth": 900}

G = {}
C = {}


def setup(garden, common):
    """Bind this recipe to its own instance of the garden recipe; its atlases take this kit's names."""
    global G
    G = garden
    G["use_inputs"](common)
    C.clear()
    C.update(G["C"])
    G["TIMBER"], G["STONE"] = TIMBER, STONE
    G["BURY"] = 0.0
    # A façade is a storey high: its rubble faces step coarser than a garden wall's (the bake carries the relief).
    G["FACE_STEP"] = {"source": 0.015, 0: 0.34, 1: 0.68, 2: 9.0}
    G["RELIEF"] = {"source": 0.05, 0: 0.025, 1: 0.012, 2: 0.0}


def rnd(*keys):
    return C["rnd"]("settlement-facades", *keys)


def between(lo, hi, *keys):
    return lo + (hi - lo) * rnd(*keys)


def v3(x, y, z):
    return np.array((x, y, z), dtype=float)


def level_of(p):
    return "source" if p.source else p.level


# ---------------------------------------------------------------- plaster

def plaster_material(path):
    mat = bpy.data.materials.get(PLASTER)
    if mat is not None:
        return mat
    photo = G["load_pixels"](path)
    size = 1024
    rows = (np.arange(size) * photo.shape[0] / size).astype(int)
    cols = (np.arange(size) * photo.shape[1] / size).astype(int)
    cell = photo[np.ix_(rows, cols)]
    grey = cell.mean(axis=2, keepdims=True)
    cell = cell * 0.5 + grey * 0.5
    cell = np.clip(cell / cell.reshape(-1, 3).mean(axis=0) * PLASTER_TONE, 0, 1)
    return G["tinted_material"](PLASTER, C["make_image"](f"{PLASTER}-colour", cell, True), 0.9)


def plaster_tint(y, key):
    """Lime wash greyed by splash at the foot and a little weather under the eaves."""
    foot = float(np.clip(1 - (y + 0.05) / 0.5, 0, 1))
    eave = float(np.clip((y - FLOOR + 0.35) / 0.35, 0, 1))
    shade = between(0.95, 1.03, key, "shade")
    return tuple(c * shade * (1 - 0.22 * foot * foot - 0.06 * eave) for c in (1.0, 0.99, 0.97))


def plaster_bump(x, y, key):
    """The render's trowel undulation and sand grain on the source (metres, along the face's normal)."""
    p0, p1, p2 = (math.tau * rnd(key, "phase", k) for k in range(3))
    return (0.5 * math.sin(3.1 * x + 1.7 * y + p0) * math.sin(2.3 * y - 1.1 * x + p1)
            + 0.3 * math.sin(11 * x + 7 * y + p2) * math.sin(13 * y - 5 * x)
            + 0.2 * math.sin(37 * x - 29 * y + p1))


def face_grid(p, x0, x1, y0, y1, key, *, z=0.0, mat=2, normal=(0.0, 0.0, 1.0), plane="xy", relief=True):
    """A flat face over [x0, x1] x [y0, y1] in its ``plane`` (``xy`` at z, facing ``normal``; ``zy`` at x = ``z``, along
    -Z from 0 by ``x0..x1``), gridded by the level's plaster step and displaced on the source. Plaster or (mat 0/1) a
    tinted cell face."""
    if x1 - x0 < 1e-4 or y1 - y0 < 1e-4:
        return
    level = level_of(p)
    step = PLASTER_STEP[level]
    nx, ny = max(1, int(math.ceil((x1 - x0) / step))), max(1, int(math.ceil((y1 - y0) / step)))
    amp = PLASTER_RELIEF[level] if relief else 0.0
    n = np.array(normal)
    p.mat = mat
    xs = [x0 + (x1 - x0) * i / nx for i in range(nx + 1)]
    ys = [y0 + (y1 - y0) * j / ny for j in range(ny + 1)]

    def point(s, y):
        fade = min(1.0, (s - x0) / 0.05, (x1 - s) / 0.05, (y - y0) / 0.05, (y1 - y) / 0.05) if amp else 0.0
        bump = amp * plaster_bump(s, y, key) * max(0.0, fade)
        if plane == "xy":
            return v3(s, y, z) + n * bump
        return v3(z, y, -s) + n * bump

    ids = [[p.vertex(point(s, y)) for s in xs] for y in ys]
    for j in range(ny):
        for i in range(nx):
            corners = [(j, i), (j, i + 1), (j + 1, i + 1), (j + 1, i)]
            uvs = [(xs[b] / PLASTER_METRES, ys[a] / PLASTER_METRES) for a, b in corners]
            p.face([ids[a][b] for a, b in corners], uvs, [plaster_tint(ys[a], key) for a, _ in corners], True, v3(*normal))


# ---------------------------------------------------------------- stone

def stone_face(p, x0, x1, y0, y1, key, *, z=0.0, plane="xy"):
    """A coursed rubble face over [x0, x1] x [y0, y1] (``xy`` at z facing +Z; ``zy`` at x = z facing +X, running along
    -Z by x0..x1), in the garden's rubble cell. Unlike a garden wall a storey is taller than one repeat of the cell, so
    rows and columns both split at every repeat and the face tiles in both directions, anchored at the façade's origin
    (neighbouring pieces continue the coursing). The scan's height displaces it on the source and LOD0, fading at the
    face's edges so neighbours meet flush."""
    if x1 - x0 < 1e-4 or y1 - y0 < 1e-4:
        return
    level = level_of(p)
    step, amplitude = G["FACE_STEP"][level], G["RELIEF"][level]
    ru, rv = G["STONE_METRES"]["rubble"]
    du = 0.0

    def cuts(a, b, repeat, offset):
        n = max(1, int(math.ceil((b - a) / step - 1e-6)))
        out = {a + (b - a) * i / n for i in range(n + 1)}
        k = math.floor((a + offset) / repeat) + 1
        while k * repeat - offset < b - 1e-4:
            out.add(k * repeat - offset)
            k += 1
        return sorted(round(c, 6) for c in out)

    xs, ys = cuts(x0, x1, ru, du), cuts(y0, y1, rv, 0.0)
    normal = (0.0, 0.0, 1.0) if plane == "xy" else (1.0, 0.0, 0.0)

    def point(s, y):
        fade = float(np.clip(min(s - x0, x1 - s, y - y0, y1 - y) / 0.08, 0, 1))
        bump = amplitude * (G["stone_relief"](level, (s + du) / ru, (y / rv) % 1.0) - 0.55) * fade if amplitude else 0.0
        return v3(s, y, z + bump) if plane == "xy" else v3(z + bump, y, -s)

    ids = [[p.vertex(point(s, y)) for s in xs] for y in ys]
    p.mat = 1
    for j in range(len(ys) - 1):
        for i in range(len(xs) - 1):
            cu = math.floor(((xs[i] + xs[i + 1]) / 2 + du) / ru)
            cv = math.floor((ys[j] + ys[j + 1]) / 2 / rv)
            corners = [(j, i), (j, i + 1), (j + 1, i + 1), (j + 1, i)]
            uvs = [G["stone_uv"]("rubble", (xs[b] + du) / ru - cu, ys[a] / rv - cv) for a, b in corners]
            tints = [G["ground_tint"](ys[a], FLOOR, (key, "tone")) for a, _ in corners]
            p.face([ids[a][b] for a, b in corners], uvs, tints, True, v3(*normal))


def block(p, lo, hi, key, cell="stone", mat=1):
    """A dressed block (quoin, lintel, sill, threshold) as a box with its back open, box-projected into a stone cell."""
    p.mat = mat
    (x0, y0, z0), (x1, y1, z1) = lo, hi
    faces = [((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1), (0, 0, 1)), ((x0, y1, z0), (x0, y1, z1), (x1, y1, z1), (x1, y1, z0), (0, 1, 0)),
             ((x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0), (-1, 0, 0)), ((x1, y0, z1), (x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (1, 0, 0)),
             ((x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1), (0, -1, 0))]
    su, sv = between(0, 0.5, key, "su"), between(0, 0.5, key, "sv")
    tint = G["lerp3"]((1.0, 1.0, 1.0), (0.88, 0.9, 0.85), rnd(key, "tone"))
    for *corners, normal in faces:
        ids = [p.vertex(v3(*c)) for c in corners]
        axis = [k for k in range(3) if normal[k] == 0]
        uvs = [G["stone_uv"](cell, min(1.0, su + abs(c[axis[0]] - lo[axis[0]]) * 0.9), min(1.0, sv + abs(c[axis[1]] - lo[axis[1]]) * 0.9)) for c in corners]
        p.face(ids, uvs, [tint] * 4, False, v3(*normal))


# ---------------------------------------------------------------- timber

OAK_TONE = (0.5, 0.4, 0.31)        # weathered oak frame timber: darker and warmer than the garden's silvered posts


def oak_tint(y, key):
    """Dark oak, a little greener at the foot and paler under the eaves, each member its own shade."""
    t = G["ground_tint"](y, FLOOR, key)
    shade = between(0.85, 1.12, key, "oak")
    return tuple(c * o * shade for c, o in zip(t, OAK_TONE))


def beam(p, a, b, key, *, w=BEAM, d=0.16, z=0.03, caps=(False, False), cell=None, plane="xy"):
    """A hewn oak member on the façade from ``a`` to ``b`` ((x, y) on the face): a box ``w`` wide, its front ``z`` proud
    of the face and ``d`` deep (the rest is in the wall), flat-shaded, the grain along it. ``caps`` close an end that
    shows (a member meeting another hides its end)."""
    p.mat = 0
    a, b = np.array(a[:2], dtype=float), np.array(b[:2], dtype=float)
    length = float(np.linalg.norm(b - a))
    if length < 1e-4:
        return
    t = (b - a) / length
    n = np.array((-t[1], t[0])) * w / 2
    cell = cell or G["oak"](key)
    along = G["TIMBER_METRES"][cell][1]
    off = rnd(key, "v")
    zf, zb = z, z - d
    def q(e, side, zz):
        x, y = (a if e == 0 else b) + side * n
        return v3(x, y, zz) if plane == "xy" else v3(zz, y, -x)
    turn = (lambda o: v3(*o)) if plane == "xy" else (lambda o: v3(o[2], o[1], -o[0]))
    uv = lambda u, e: G["timber_uv"](cell, u, off + (length if e else 0.0) / along)
    sides = [((-1, zf), (1, zf), (0, 0, 1), (0.15, 0.85)), ((1, zf), (1, zb), (*n / np.linalg.norm(n), 0), (0.85, 1.0)),
             ((-1, zb), (-1, zf), (*-n / np.linalg.norm(n), 0), (0.0, 0.15))]
    for (s0, z0), (s1, z1), out, (u0, u1) in sides:
        corners = [q(0, s0, z0), q(0, s1, z1), q(1, s1, z1), q(1, s0, z0)]
        ids = [p.vertex(c) for c in corners]
        p.face(ids, [uv(u0, 0), uv(u1, 0), uv(u1, 1), uv(u0, 1)], [oak_tint(c[1], key) for c in corners], False, turn(out))
    for e, show in enumerate(caps):
        if show:
            corners = [q(e, -1, zf), q(e, 1, zf), q(e, 1, zb), q(e, -1, zb)]
            out = (*(-t if e == 0 else t), 0)
            p.face([p.vertex(c) for c in corners], [G["timber_uv"]("end", u, v) for u, v in ((0.2, 0.2), (0.8, 0.2), (0.8, 0.8), (0.2, 0.8))],
                   [oak_tint(c[1], key) for c in corners], False, turn(out))


def board(p, lo, hi, key, cell=None, grain_y=True, tint=None):
    """A plank or frame board as a box with its back open, the grain along +Y (or +X)."""
    p.mat = 0
    (x0, y0, z0), (x1, y1, z1) = lo, hi
    cell = cell or G["oak"](key)
    along = G["TIMBER_METRES"][cell][1]
    off = rnd(key, "v")
    faces = [((x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1), (0, 0, 1)), ((x0, y1, z0), (x0, y1, z1), (x1, y1, z1), (x1, y1, z0), (0, 1, 0)),
             ((x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0), (-1, 0, 0)), ((x1, y0, z1), (x1, y0, z0), (x1, y1, z0), (x1, y1, z1), (1, 0, 0)),
             ((x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1), (0, -1, 0))]
    wraps = cell in G["OAKS"]
    for *corners, normal in faces:
        ids = [p.vertex(v3(*c)) for c in corners]
        def uv(c):
            a = (c[0] - x0) / max(1e-6, x1 - x0) if grain_y else (c[1] - y0) / max(1e-6, y1 - y0)
            b = (c[1] - y0) if grain_y else (c[0] - x0)
            # An oak cell tiles along its grain; another cell (iron) is clamped inside itself.
            return G["timber_uv"](cell, 0.1 + 0.8 * a, off + b / along if wraps else min(1.0, 0.1 + 0.8 * b / max(1e-6, (y1 - y0) if grain_y else (x1 - x0))))
        p.face(ids, [uv(c) for c in corners], [(tint or (lambda y, k: G["ground_tint"](y, FLOOR, k)))(c[1], key) for c in corners], False, v3(*normal))


# ---------------------------------------------------------------- surfaces by finish

def surface(p, finish, x0, x1, y0, y1, key):
    """The finish's face over a rectangle of the façade (no members)."""
    if finish == "stone":
        stone_face(p, x0, x1, y0, y1, key)
    else:
        face_grid(p, x0, x1, y0, y1, key, z=0.0 if finish == "plaster" else -0.005)


def frame(p, x0, x1, key, *, studs=True, braces=True, own_post=True):
    """A half-timber panel's oak frame between x0 and x1: sill and top plate the floor's length, the post at the pivot
    (``own_post``), studs about every 0.55 m and a brace down each outer bay."""
    lvl = level_of(p)
    top = FLOOR
    beam(p, (x0, BEAM / 2), (x1, BEAM / 2), (key, "sill"))
    beam(p, (x0, top - BEAM / 2), (x1, top - BEAM / 2), (key, "plate"))
    if own_post:
        beam(p, (x0 + BEAM / 2, BEAM), (x0 + BEAM / 2, top - BEAM), (key, "post"))
    if lvl == 2:
        return
    span = x1 - x0
    if studs:
        # Close studding with a rail at mid height: a panel looks the same tiled either way round; the braces stand
        # at the building's corners, as a frame's do.
        n = max(1, int(round(span / 0.5)))
        for k in range(1, n):
            x = x0 + span * k / n
            beam(p, (x, BEAM), (x, top - BEAM), (key, "stud", k), w=BEAM * 0.8)
        if braces:
            beam(p, (x0, top * 0.45), (x1, top * 0.45), (key, "rail"), w=BEAM * 0.8, z=0.025)


def wall_body(p, finish, x0, x1, key, *, own_post=True):
    """A blank stretch of façade from x0 to x1 in its finish."""
    surface(p, finish, x0, x1, 0.0, FLOOR, key)
    if finish == "half-timber":
        frame(p, x0, x1, key, own_post=own_post)


def with_opening(p, finish, length, ox0, ox1, oy0, oy1, key):
    """The façade round an opening [ox0, ox1] x [oy0, oy1]: piers either side, the breast below and the head above,
    and the reveals back to the frame. Half-timber puts studs at the opening's sides and rails above and below it."""
    surface(p, finish, 0.0, ox0, 0.0, FLOOR, (key, "left"))
    surface(p, finish, ox1, length, 0.0, FLOOR, (key, "right"))
    surface(p, finish, ox0, ox1, 0.0, oy0, (key, "breast"))
    surface(p, finish, ox0, ox1, oy1, FLOOR, (key, "head"))
    depth = REVEAL
    reveal_mat = 1 if finish == "stone" else 2
    if level_of(p) != 2:
        # Reveals: the jambs' and head's inner faces, back to the frame.
        for x, n in ((ox0, 1.0), (ox1, -1.0)):
            p.mat = reveal_mat
            ids = [p.vertex(v3(x, oy0, 0.0)), p.vertex(v3(x, oy0, -depth)), p.vertex(v3(x, oy1, -depth)), p.vertex(v3(x, oy1, 0.0))]
            if finish == "stone":
                uvs = [G["stone_uv"]("stone", u, v) for u, v in ((0, 0), (0.2, 0), (0.2, 0.9), (0, 0.9))]
            else:
                uvs = [(0, oy0 / PLASTER_METRES), (depth / PLASTER_METRES, oy0 / PLASTER_METRES), (depth / PLASTER_METRES, oy1 / PLASTER_METRES), (0, oy1 / PLASTER_METRES)]
            p.face(ids, uvs, [(0.8, 0.79, 0.76)] * 4, False, v3(n, 0, 0))
        p.mat = reveal_mat
        ids = [p.vertex(v3(ox0, oy1, 0.0)), p.vertex(v3(ox1, oy1, 0.0)), p.vertex(v3(ox1, oy1, -depth)), p.vertex(v3(ox0, oy1, -depth))]
        uvs = [G["stone_uv"]("stone", u, v) for u, v in ((0, 0), (0.9, 0), (0.9, 0.2), (0, 0.2))] if finish == "stone" else \
            [(ox0 / PLASTER_METRES, 0), (ox1 / PLASTER_METRES, 0), (ox1 / PLASTER_METRES, 0.07), (ox0 / PLASTER_METRES, 0.07)]
        p.face(ids, uvs, [(0.7, 0.69, 0.66)] * 4, False, v3(0, -1, 0))
    if finish == "half-timber":
        frame(p, 0.0, length, key, studs=False, braces=False)
        for x, side in ((ox0 - BEAM / 2, "l"), (ox1 + BEAM / 2, "r")):
            beam(p, (x, BEAM), (x, FLOOR - BEAM), (key, "jamb-stud", side))
        if oy0 > BEAM + 0.2:
            beam(p, (ox0 - BEAM, oy0 - BEAM / 2), (ox1 + BEAM, oy0 - BEAM / 2), (key, "rail-low"), w=BEAM * 0.9)
        if level_of(p) != 2:  # the coarse level: the head reads without its rail
            beam(p, (ox0 - BEAM, oy1 + BEAM / 2), (ox1 + BEAM, oy1 + BEAM / 2), (key, "rail-high"), w=BEAM * 0.9)
    elif finish == "stone" and level_of(p) != 2:
        # A dressed lintel over the opening and, under a window, a sill stone.
        block(p, (ox0 - 0.14, oy1, -0.02), (ox1 + 0.14, oy1 + 0.22, 0.015), (key, "lintel"))
        if oy0 > 0.3:
            block(p, (ox0 - 0.06, oy0 - 0.09, -0.02), (ox1 + 0.06, oy0, 0.06), (key, "sill-stone"))


def window(p, finish, length, key):
    w = WINDOW
    ox0 = (length - w["opening"]) / 2
    ox1 = ox0 + w["opening"]
    oy0, oy1 = w["sill"], w["sill"] + w["tall"]
    with_opening(p, finish, length, ox0, ox1, oy0, oy1, key)
    z = -REVEAL
    f = w["frame"]
    # Glazing: dark small panes, a little sheen (the iron cell, darkened by its tint).
    p.mat = 0
    ids = [p.vertex(v3(ox0, oy0, z)), p.vertex(v3(ox1, oy0, z)), p.vertex(v3(ox1, oy1, z)), p.vertex(v3(ox0, oy1, z))]
    p.face(ids, [G["timber_uv"]("iron", u, v) for u, v in ((0.1, 0.1), (0.9, 0.1), (0.9, 0.9), (0.1, 0.9))], [(0.42, 0.48, 0.52)] * 4, False, v3(0, 0, 1))
    if level_of(p) == 2:
        return
    # The frame: jambs, head, sill board (proud, shedding water) and a mullion.
    board(p, (ox0, oy0, z), (ox0 + f, oy1, z + 0.06), (key, "jamb", 0))
    board(p, (ox1 - f, oy0, z), (ox1, oy1, z + 0.06), (key, "jamb", 1))
    board(p, (ox0, oy1 - f, z), (ox1, oy1, z + 0.06), (key, "head"), grain_y=False)
    board(p, (ox0 - 0.04, oy0 - 0.05, z), (ox1 + 0.04, oy0, 0.05), (key, "sill"), grain_y=False)
    board(p, ((ox0 + ox1) / 2 - 0.03, oy0, z), ((ox0 + ox1) / 2 + 0.03, oy1, z + 0.05), (key, "mullion"))
    board(p, (ox0, (oy0 + oy1) / 2 - 0.025, z), (ox1, (oy0 + oy1) / 2 + 0.025, z + 0.04), (key, "transom"), grain_y=False)
    # Shutters folded back against the face either side: three boards and two ledges each.
    s = w["shutter"]
    for side, (sx0, sx1) in enumerate(((ox0 - s - 0.01, ox0 - 0.01), (ox1 + 0.01, ox1 + s + 0.01))):
        kk = (key, "shutter", side)
        zf = 0.02 if finish != "half-timber" else 0.05
        for b in range(3):
            bx0 = sx0 + (sx1 - sx0) * b / 3
            board(p, (bx0 + 0.004, oy0 + 0.02, zf), (bx0 + (sx1 - sx0) / 3 - 0.004, oy1 - 0.02, zf + 0.025), (kk, "board", b))
        for y in (oy0 + 0.18, oy1 - 0.18):
            board(p, (sx0 + 0.02, y - 0.04, zf + 0.025), (sx1 - 0.02, y + 0.04, zf + 0.045), (kk, "ledge", y), grain_y=False)


def door(p, finish, length, key):
    d = DOOR
    ox0 = (length - d["opening"]) / 2
    ox1 = ox0 + d["opening"]
    oy1 = d["tall"]
    with_opening(p, finish, length, ox0, ox1, 0.0, oy1, key)
    z = -REVEAL
    f = d["frame"]
    # The door: planks across the opening, two ledges and iron strap hinges.
    if level_of(p) == 2:
        # The coarse level: one board fills the whole opening (no frame, so no gap round it to see through).
        board(p, (ox0, 0.0, z - 0.02), (ox1, oy1, z + 0.02), (key, "plank", 0))
        return
    planks = 6
    for b in range(planks):
        bx0 = ox0 + f + (ox1 - ox0 - 2 * f) * b / planks
        bx1 = ox0 + f + (ox1 - ox0 - 2 * f) * (b + 1) / planks
        board(p, (bx0 + 0.003, 0.02, z - 0.02), (bx1 - 0.003, oy1 - f, z + 0.02), (key, "plank", b))
    for k, y in enumerate((0.35, oy1 - 0.45)):
        board(p, (ox0 + f + 0.03, y - 0.06, z + 0.02), (ox1 - f - 0.03, y + 0.06, z + 0.045), (key, "ledge", k), grain_y=False)
        board(p, (ox0 + f, y - 0.025, z + 0.045), (ox0 + f + 0.55, y + 0.025, z + 0.055), (key, "strap", k), cell="iron", grain_y=False)
    board(p, (ox0, 0.0, z), (ox0 + f, oy1, z + 0.08), (key, "jamb", 0))
    board(p, (ox1 - f, 0.0, z), (ox1, oy1, z + 0.08), (key, "jamb", 1))
    board(p, (ox0, oy1 - f, z), (ox1, oy1, z + 0.08), (key, "head"), grain_y=False)
    # A worn stone threshold, proud of the face.
    block(p, (ox0 - 0.05, -0.04, z), (ox1 + 0.05, 0.03, 0.12), (key, "threshold"))


def corner(p, finish, key):
    """An outer corner: the +X façade's last ``c`` metres to the corner and the -Z façade's first ``c``."""
    c = CORNER[finish]
    if finish == "stone":
        stone_face(p, -c, 0.0, 0.0, FLOOR, (key, "x"))
        stone_face(p, 0.0, c, 0.0, FLOOR, (key, "z"), z=0.0, plane="zy")
        if level_of(p) != 2:
            # Quoins: long and short dressed blocks alternating up the arris.
            courses = 8
            for k in range(courses):
                y0, y1 = FLOOR * k / courses + 0.006, FLOOR * (k + 1) / courses - 0.006
                long_x = k % 2 == 0
                lx = 0.42 if long_x else 0.24
                lz = 0.24 if long_x else 0.42
                block(p, (-lx, y0, -lz), (0.0, y1, 0.02), (key, "quoin", k))
                block(p, (0.0, y0, -lz), (0.02, y1, 0.0), (key, "quoin-side", k))
        return
    face_grid(p, -c, 0.0, 0.0, FLOOR, (key, "x"), z=0.0)
    face_grid(p, 0.0, c, 0.0, FLOOR, (key, "z"), z=0.0, plane="zy", normal=(1.0, 0.0, 0.0))
    if finish == "half-timber":
        # The corner post, its sill and plate stubs on both faces.
        # The corner post shows on both faces: its +Z face flush with the x-façade's members, its +X face with the
        # z-façade's; sill and plate stubs run to it on both faces.
        post = BEAM + 0.04
        board(p, (-post, 0.0, -post), (0.03, FLOOR, 0.03), (key, "post"), tint=oak_tint)
        for y in (BEAM / 2, FLOOR - BEAM / 2):
            beam(p, (-c, y), (-post, y), (key, "x", y))
            beam(p, (post, y), (c, y), (key, "z", y), plane="zy")
        if level_of(p) != 2:
            # The corner's braces, one up from each face's sill to the post.
            # Their feet stand in from the piece's end, so the slanted members stay inside its length.
            beam(p, (-c + BEAM * 0.6, BEAM), (-post, FLOOR * 0.55), (key, "brace-x"), w=BEAM * 0.75, d=0.14, z=0.025)
            beam(p, (c - BEAM * 0.6, BEAM), (post, FLOOR * 0.55), (key, "brace-z"), w=BEAM * 0.75, d=0.14, z=0.025, plane="zy")


def plinth(p, length, key):
    """The stone footing under a façade: a rubble face standing ``proud`` of the wall, down to ``foot`` (bury what the
    ground covers), its top a chamfered course meeting the wall at y = top."""
    t, foot, proud = PLINTH["top"], PLINTH["foot"], PLINTH["proud"]
    stone_face(p, 0.0, length, foot, t - 0.03, key, z=proud)
    ids = [p.vertex(v3(0.0, t - 0.03, proud)), p.vertex(v3(length, t - 0.03, proud)), p.vertex(v3(length, t, 0.0)), p.vertex(v3(0.0, t, 0.0))]
    span = min(1.0, length)
    p.face(ids, [G["stone_uv"]("stone", 0, 0), G["stone_uv"]("stone", span, 0), G["stone_uv"]("stone", span, 0.15), G["stone_uv"]("stone", 0, 0.15)],
           [(0.85, 0.85, 0.82)] * 4, False, v3(0, 1, 1))


# ---------------------------------------------------------------- pieces

def proxy(name, lo, hi):
    return C["proxy"](name, "solid", lo, hi)


def piece(finish, role):
    def build(p):
        key = ("facade", finish, role)
        t = THICK[finish]
        info = {"facade": {"finish": finish, "role": role, "era": "medieval", "floor": FLOOR, "thickness": t,
                           "floorStretch": {"min": FLOOR_STRETCH[0], "max": FLOOR_STRETCH[1], "rule": "scale along +Y with the floor's height"}}}
        if role == "wall":
            L = WALL["length"]
            wall_body(p, finish, 0.0, L, key)
            info["facade"].update(length=L, stretch={"axis": "x", "min": WALL["stretch"][0], "max": WALL["stretch"][1], "mode": "scale"})
            info["collisionProxies"] = [proxy("wall", (0.0, 0.0, -t), (L, FLOOR, 0.0))]
        elif role in ("window", "door"):
            spec = WINDOW if role == "window" else DOOR
            L = spec["length"]
            (window if role == "window" else door)(p, finish, L, key)
            ox0 = (L - spec["opening"]) / 2
            ox1 = ox0 + spec["opening"]
            rigid = (ox0 - (WINDOW["shutter"] + 0.03 if role == "window" else 0.16), ox1 + (WINDOW["shutter"] + 0.03 if role == "window" else 0.16))
            info["facade"].update(length=L, stretch={"axis": "x", "min": spec["width"][0] / L, "max": spec["width"][1] / L, "mode": "piers", "rigid": [round(rigid[0], 4), round(rigid[1], 4)]},
                                  opening={"x": [round(ox0, 4), round(ox1, 4)], "y": [0.0 if role == "door" else WINDOW["sill"], DOOR["tall"] if role == "door" else WINDOW["sill"] + WINDOW["tall"]]})
            oy0 = 0.0 if role == "door" else WINDOW["sill"]
            oy1 = DOOR["tall"] if role == "door" else WINDOW["sill"] + WINDOW["tall"]
            info["collisionProxies"] = [proxy("left", (0.0, 0.0, -t), (ox0, FLOOR, 0.0)), proxy("right", (ox1, 0.0, -t), (L, FLOOR, 0.0)),
                                        proxy("head", (ox0, oy1, -t), (ox1, FLOOR, 0.0))]
            if role == "window":
                info["collisionProxies"].append(proxy("breast", (ox0, 0.0, -t), (ox1, oy0, 0.0)))
            else:
                info["entrance"] = {"point": [round((ox0 + ox1) / 2, 4), 0.0, 0.0], "width": DOOR["opening"], "rule": "the door's threshold: a path or the street meets the façade here; the ground lifts to y = 0"}
        elif role == "corner":
            c = CORNER[finish]
            corner(p, finish, key)
            info["facade"].update(length=c, stretch=None, turn="outer: the façade along +X ends at the pivot, the next runs along -Z on x = 0")
            info["collisionProxies"] = [proxy("x", (-c, 0.0, -t), (0.0, FLOOR, 0.0)), proxy("z", (-t, 0.0, -c), (0.0, FLOOR, 0.0))]
        else:
            L = PLINTH["length"]
            plinth(p, L, key)
            info["facade"].update(role="plinth", length=L, floor=None, floorStretch=None,
                                  stretch={"axis": "x", "min": PLINTH["stretch"][0], "max": PLINTH["stretch"][1], "mode": "scale"},
                                  foot=PLINTH["foot"], top=PLINTH["top"],
                                  rule="under the ground floor along every façade, its top at the floor's level; bury what the ground covers (a foundation up to 1.3 m)")
            info["collisionProxies"] = [proxy("plinth", (0.0, PLINTH["foot"], -t), (L, PLINTH["top"], PLINTH["proud"]))]
        info["snaps"] = {"start": [0.0, 0.0, 0.0], "end": [round(info["facade"]["length"], 4) if role != "corner" else 0.0, 0.0, 0.0] if role != "corner" else [0.0, 0.0, -round(CORNER[finish], 4)],
                         "top": [0.0, FLOOR if role != "plinth" else PLINTH["top"], 0.0]}
        return info
    return build


BUILDERS = {f"{finish}.{role}": piece(finish, role) for finish in FINISHES for role in ("wall", "window", "door", "corner")}
BUILDERS["stone.plinth"] = piece("stone", "plinth")
PIECES = tuple(BUILDERS)


def build(name, collection, inputs_paths, level=0):
    materials = [G["timber_material"](inputs_paths["wood"]), G["stone_material"](inputs_paths["stone"], inputs_paths["stoneHeight"]),
                 plaster_material(inputs_paths["plaster"])]
    part = G["Part"](name, level)
    info = BUILDERS[name](part)
    obj = part.mesh(f"settlement-facades.{name}", collection, materials)
    info["triangles"] = part.triangles()
    budget = TRIANGLE_BUDGET[name.split(".")[1]]
    if level != "source" and info["triangles"] > budget:
        raise ValueError(f"settlement-facades {name}: {info['triangles']} triangles at level {level}, over its budget of {budget}")
    return obj, info


def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or set(arguments) != {"schemaVersion", "piece", "level"}:
        raise ValueError("settlement-facades arguments must be {schemaVersion: 1, piece, level}")
    if arguments["piece"] not in PIECES:
        raise ValueError(f"settlement-facades piece must be one of {', '.join(PIECES)}")
    if arguments["level"] != "source" and arguments["level"] not in LEVELS:
        raise ValueError("settlement-facades level is 0, 1, 2 or \"source\"")
    if set(inputs) != INPUTS:
        raise ValueError(f"settlement-facades takes exactly the inputs {sorted(INPUTS)}")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    setup(inputs.load_source("garden"), inputs.load_source("common"))
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    name, level = arguments["piece"], arguments["level"]
    obj, info = build(name, bpy.context.scene.collection, {k: inputs[k] for k in ("wood", "stone", "stoneHeight", "plaster")}, level)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=False, export_vertex_color="ACTIVE", export_all_vertex_colors=False,
        export_image_format="AUTO", export_animations=False, export_skins=False, export_morph=False, export_cameras=False,
        export_lights=False, export_extras=False)
    return {"recipe": RECIPE, "piece": name, "level": level, "unit": "meter", "axes": "right-handed-y-up",
            "triangleCount": info.pop("triangles"), **info}
