"""The residents' hand tools (#1300): basket, broom, bucket, fishing rod, hammer, hoe, lantern, pitchfork, tankard, walking
stick and wood axe, each a simple game mesh with maps baked from a detailed source, an original scripted recipe.

One run builds one level of one item (``{schemaVersion: 1, item, level}``, level 0 to 3) for the pinned Blender script
backend. Level 0 also builds the source, bakes it and embeds the maps. A coarser level takes level 0's GLB as its input
``lod0`` and embeds the same image bytes. The Python inputs are ``bake`` (skinned_bake.py, whose tangent-space bake this
recipe uses) and ``noise`` (high_to_low.py, whose seeded noise paints the source).

Every tool keeps the frames, roles and length of the factor-only piece it replaces (held_items.py), so the humanoid
sockets and the residents' clips still fit: the grip frame is the origin, a tool's business end runs along +Y with its
edge or face toward +X, a staff's foot is 0.8 m below the grip, and a carried item hangs along +X from the fist.

A tool is made of ``Tool.solid``s, each a run of cross-sections along a path. From the same sections the solid draws:

- the game mesh: a few of the sections with a few corners each, one UV island round the solid and one per cap;
- the source (level 0 only): every section, interpolated, with about a millimetre between its points, rounded edges and
  the relief its paint returns (wood grain, forge dents, stave joints).

``Tool.strand`` and ``Tool.stud`` add what the source alone has: woven canes, straw, twine, hoops, frames and rivets.
A point's UV depends on which section and corner it is and not on the level, so a coarser level, which leaves out
sections and corners of level 0, samples the same texels: the levels share one set of maps.

Everything is in metres and glTF axes (+Y up). The noise is seeded; geometry, UVs and paint repeat exactly, and the bake
runs on one thread (see skinned_bake.py for the few texels that may differ).
"""
import hashlib
import json
import math
import os
import struct
import tempfile
from contextlib import contextmanager
from types import SimpleNamespace

import bpy
import numpy as np
from mathutils import Matrix, Vector

RECIPE = "hand-tools-v1"
FOOT = 0.8
LEVELS = 4
PAD = 4
SAMPLES = 16
CAGE = 0.012  # the bake's rays start this far outside the game mesh
MATERIAL = "hand.tool"
DIM = 0.002  # the glow of what does not: not quite black, which the bake takes for an unpainted texel
SHARP = math.cos(math.radians(40))
sb = hl = None  # the ``bake`` and ``noise`` inputs


# ---------------------------------------------------------------- sections

def round_corners(n):
    """An n-gon whose mean width is the circle's, as (s, t, u): the unit section point and its place round the island."""
    grow = math.pi / (n * math.sin(math.pi / n))
    return [(grow * math.cos(2 * math.pi * k / n), grow * math.sin(2 * math.pi * k / n), k / n) for k in range(n)]


def box_corners(n, rim):
    """A rectangle's four corners, with the middles of its two wide faces when n is 6. ``rim`` is the share of the
    perimeter one narrow side takes, the same along the whole solid so the corners' texture columns stay straight."""
    corners = [(1, -1, 0.0), (1, 1, rim), (0, 1, 0.25 + rim / 2), (-1, 1, 0.5), (-1, -1, 0.5 + rim), (0, -1, 0.75 + rim / 2)]
    return corners if n == 6 else [corners[k] for k in (0, 1, 3, 4)]


def along_y(profile, x=0.0, z=0.0):
    """Sections up +Y from [(y, r)] or [(y, half-width in x, half-depth in z)], the axis at (x, z)."""
    return [((x, p[0], z), (1, 0, 0), (0, 0, -1), p[1], p[-1], 0.0) for p in profile]


def along_x(profile, y=0.0, z=0.0):
    """Sections along +X from [(x, half-height in y, half-depth in z[, bow[, y offset]])]; ``bow`` pushes the middle of the
    section ahead of its corners."""
    return [((p[0], y + (p[4] if len(p) > 4 else 0.0), z), (0, 1, 0), (0, 0, 1), p[1], p[2], p[3] if len(p) > 3 else 0.0) for p in profile]


def along(path, radii, up=(0, 0, 1)):
    """Sections along a polyline; ``radii`` holds a radius or (across, along ``up``) per point."""
    out = []
    for k, (p, r) in enumerate(zip(path, radii)):
        t = (Vector(path[min(k + 1, len(path) - 1)]) - Vector(path[max(k - 1, 0)])).normalized()
        side = Vector(up).cross(t).normalized()
        a, b = r if isinstance(r, tuple) else (r, r)
        out.append((tuple(p), tuple(side), tuple(t.cross(side)), a, b, 0.0))
    return out


def curve(points, steps):
    """A Catmull-Rom curve through 3D ``points``, ``steps`` segments between each pair."""
    pts = [points[0], *points, points[-1]]
    out = []
    for i in range(1, len(pts) - 2):
        p = [np.array(q, dtype=float) for q in pts[i - 1:i + 3]]
        for s in range(steps):
            t = s / steps
            out.append(0.5 * (2 * p[1] + (p[2] - p[0]) * t + (2 * p[0] - 5 * p[1] + 4 * p[2] - p[3]) * t * t + (3 * p[1] - p[0] - 3 * p[2] + p[3]) * t ** 3))
    out.append(np.array(points[-1], dtype=float))
    return np.array(out)


def frames(path):
    """Two unit normals along a dense polyline, carried without twist."""
    tangent = np.gradient(path, axis=0)
    tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)
    side = np.empty_like(path)
    start = np.cross(tangent[0], (0.0, 0.0, 1.0) if abs(tangent[0][2]) < 0.9 else (1.0, 0.0, 0.0))
    side[0] = start / np.linalg.norm(start)
    for k in range(1, len(path)):
        v = side[k - 1] - tangent[k] * (side[k - 1] @ tangent[k])
        side[k] = v / np.linalg.norm(v)
    return side, np.cross(tangent, side)


def twist(path, radius, turns, strands, squash=1.0):
    """``strands`` paths wound round ``path`` at ``radius``: a rope's or a wickerwork border's strands."""
    side, other = frames(path)
    length = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
    length /= length[-1]
    out = []
    for k in range(strands):
        a = 2 * math.pi * (turns * length + k / strands)
        out.append(path + radius * (np.cos(a)[:, None] * side + squash * np.sin(a)[:, None] * other))
    return out


def ring(y, r, steps, phase=0.0):
    """A closed circle about +Y as a polyline whose last point repeats the first; ``y`` may vary round it."""
    a = phase + np.linspace(0, 2 * math.pi, steps + 1)
    return np.stack([r * np.cos(a), np.broadcast_to(y, a.shape), -r * np.sin(a)], 1)


# ---------------------------------------------------------------- the tool

class Tool:
    """One tool at one level: its game mesh, its islands and, when ``source``, its detailed source, all by part. A part's
    source is baked onto that part alone, so neighbouring parts never bleed into each other."""

    def __init__(self, level, source=False):
        self.level, self.source = level, source
        self.m = Matrix.Identity(4)
        self.verts, self.tris, self.islands, self.grids = [], [], [], {}
        self.name = None

    @contextmanager
    def at(self, matrix):
        old = self.m
        self.m = old @ matrix
        try:
            yield
        finally:
            self.m = old

    def part(self, name):
        self.name = name

    def pick(self, values):
        return values[min(self.level, len(values) - 1)]

    def solid(self, stations, kind, corners=(8,), keep=(None,), box=False, caps=(True, True), levels=(0, LEVELS - 1), scale=(1.0, 1.0),
              cap_levels=(LEVELS - 1, LEVELS - 1), cap_scale=1.0, cap_kind=None, soften=0.002, step=(0.0012, 0.0025), smooth=True, bare=False, **paint):
        """A solid through ``stations`` ((centre, side, other, a, b, bow), with side x other along the travel).

        ``corners`` and ``keep`` hold the game mesh's corner count and station indices per level (the last repeats, None
        keeps every station), ``levels`` the levels that draw it, ``caps`` which ends are closed
        and ``cap_levels`` the last level that closes each. ``box`` sections are
        rectangles, others ellipses. ``scale`` is the island's texel density round and along the solid. ``soften`` rounds
        the source's edges, ``step`` is the distance between its points, and ``smooth`` curves it between stations;
        ``bare`` leaves the source out (``strand``s stand in for it)."""
        centres = np.array([s[0] for s in stations], dtype=float)
        lengths = np.linalg.norm(np.diff(centres, axis=0), axis=1) + np.abs(np.diff([max(s[3], s[4]) for s in stations])) * 0.5
        v = np.concatenate([[0], np.cumsum(lengths)])
        total = v[-1]
        widest = max(range(len(stations)), key=lambda i: stations[i][3] + stations[i][4])
        a, b = stations[widest][3], stations[widest][4]
        round_length = 4 * (a + b) if box else math.pi * (a + b)
        rim = max(0.06, b / (2 * (a + b)))
        n = self.pick(corners)
        body = self.island(round_length, total, scale)
        cap_islands = [self.island(2.3 * stations[end][3], 2.3 * stations[end][4], (cap_scale, cap_scale)) if caps[k] else None for k, end in enumerate((0, -1))]
        if levels[0] <= self.level <= levels[1]:
            section = box_corners(n, rim) if box else round_corners(n)
            kept = self.pick(keep)
            kept = list(range(len(stations))) if kept is None else [i % len(stations) for i in kept]
            rows = []
            for i in kept:
                (c, s, t, sa, sb_, bow) = stations[i]
                c, s, t = Vector(c), Vector(s), Vector(t)
                ahead = s.cross(t)
                pts = [c + s * (x * sa) + t * (y * sb_) + ahead * (bow * (1 - min(1.0, x * x))) for x, y, _ in section]
                rows.append(([self.add(p) for p in pts], v[i] / total, pts))
            for (lo, v0, _), (hi, v1, _) in zip(rows, rows[1:]):
                for k in range(n):
                    q = (k + 1) % n
                    u0, u1 = section[k][2], section[q][2] if q else 1.0
                    for tri, uvs in (((lo[k], lo[q], hi[q]), ((u0, v0), (u1, v0), (u1, v1))), ((lo[k], hi[q], hi[k]), ((u0, v0), (u1, v1), (u0, v1)))):
                        self.triangle(tri, uvs, body, box)
            for end, island in enumerate(cap_islands):
                if island is None or self.level > cap_levels[end]:
                    continue
                pts = rows[-1 if end else 0][2]
                index = [self.add(p) for p in pts]
                uvs = [(0.5 + x / 2.3, 0.5 + y / 2.3) for x, y, _ in section]
                order = [(0, k, k + 1) if end else (0, k + 1, k) for k in range(1, n - 1)]
                if n == 6 and box:
                    order = [(0, 1, 2), (0, 2, 5), (5, 2, 3), (5, 3, 4)] if end else [(0, 2, 1), (0, 5, 2), (5, 3, 2), (5, 4, 3)]
                for tri in order:
                    self.triangle([index[i] for i in tri], [uvs[i] for i in tri], island, True)
        if self.source and not bare:
            self.sculpt(stations, v, kind, box, caps, cap_kind or kind, soften, step, smooth, paint)

    def sculpt(self, stations, v, kind, box, caps, cap_kind, soften, step, smooth, paint):
        total = v[-1]
        rows = max(3, int(math.ceil(total / step[1])))
        grid = np.linspace(0, total, rows + 1)
        ends = [np.array([0.0, 0.08, 0.3, 0.62]) * soften if caps[0] else [], total - np.array([0.0, 0.08, 0.3, 0.62]) * soften if caps[1] else []]
        grid = np.unique(np.concatenate([grid, *ends]))
        columns = [np.array([s[k] for s in stations], dtype=float).reshape(len(stations), -1) for k in range(6)]
        table = np.concatenate(columns, 1)
        values = resample(v, table, grid, smooth)
        c, s, t, a, b, bow = values[:, 0:3], values[:, 3:6], values[:, 6:9], values[:, 9], values[:, 10], values[:, 11]
        s, t = (x / np.linalg.norm(x, axis=1, keepdims=True) for x in (s, t))
        inset, edge = np.zeros(len(grid)), np.zeros(len(grid))
        for closed, d in ((caps[0], grid), (caps[1], total - grid)):
            if closed:
                x = np.clip(1 - d / soften, 0, 1)
                inset = np.maximum(inset, soften * (1 - np.sqrt(np.maximum(0, 1 - x * x))))
                edge = np.maximum(edge, x)
        a, b = np.maximum(a - inset, 1e-5), np.maximum(b - inset, 1e-5)
        widest = float(np.max(a + b))
        if box:
            x, y, corner = rectangle(a, b, soften, step[0])
        else:
            n = max(12, int(math.ceil(math.pi * widest / step[0])))
            angle = 2 * math.pi * np.arange(n) / n
            x, y, corner = a[:, None] * np.cos(angle), b[:, None] * np.sin(angle), np.zeros((len(a), n))
        n = x.shape[1]
        ahead = np.cross(s, t)
        reach = np.clip(1 - (x / np.maximum(a, 1e-6)[:, None]) ** 2, 0, 1)
        points = (c[:, None] + s[:, None] * x[..., None] + t[:, None] * y[..., None] + ahead[:, None] * (bow[:, None] * reach)[..., None])
        around = np.broadcast_to(np.arange(n) / n, x.shape)
        self.grid(points, kind, x, y, np.broadcast_to(grid[:, None], x.shape), around, total, np.maximum(corner, edge[:, None]), paint)
        for end, closed in enumerate(caps):
            if not closed:
                continue
            row = -1 if end else 0
            spokes = max(3, int(math.ceil(max(a[row], b[row]) / step[0])))
            shrink = np.linspace(1, 0, spokes + 1)[:, None]
            cx, cy = x[row] * shrink, y[row] * shrink
            pts = c[row] + s[row] * cx[..., None] + t[row] * cy[..., None] + ahead[row] * (bow[row] * np.clip(1 - (cx / max(a[row], 1e-6)) ** 2, 0, 1))[..., None]
            if not end:
                pts, cx, cy = pts[:, ::-1], cx[:, ::-1], cy[:, ::-1]
            rim = np.broadcast_to(np.clip(1 - (1 - shrink) * max(a[row], b[row]) / (2 * soften), 0, 1), cx.shape)
            self.grid(pts, cap_kind, cx, cy, np.full(cx.shape, grid[row]), around[0] * np.ones_like(shrink), total, rim, {**paint, "cap": True})

    def strand(self, path, radius, kind, n=6, flat=1.0, closed=False, **paint):
        """A tube of the source along a dense polyline: a cane, a straw, a twine, a hoop. ``flat`` squashes it along its
        second normal."""
        if not self.source:
            return
        path = np.asarray(path, dtype=float)
        side, other = frames(path)
        if closed:
            side[-1], other[-1] = side[0], other[0]
        radius = np.broadcast_to(np.asarray(radius, dtype=float), (len(path),))
        angle = 2 * math.pi * np.arange(n) / n
        x, y = radius[:, None] * np.cos(angle), flat * radius[:, None] * np.sin(angle)
        points = path[:, None] + side[:, None] * x[..., None] + other[:, None] * y[..., None]
        length = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
        self.grid(points, kind, x, y, np.broadcast_to(length[:, None], x.shape), np.broadcast_to(np.arange(n) / n, x.shape), length[-1], np.zeros(x.shape), paint)

    def stud(self, centre, normal, radius, kind, height=0.5, **paint):
        """A domed nail or rivet head of the source."""
        if not self.source:
            return
        normal = Vector(normal).normalized()
        side = normal.orthogonal().normalized()
        other = normal.cross(side)
        up = np.linspace(0, math.pi / 2, 5)
        angle = 2 * math.pi * np.arange(10) / 10
        x, y = radius * np.cos(up)[:, None] * np.cos(angle), radius * np.cos(up)[:, None] * np.sin(angle)
        rise = np.broadcast_to(height * radius * np.sin(up)[:, None], x.shape)
        points = np.array(centre) + x[..., None] * np.array(side) + y[..., None] * np.array(other) + rise[..., None] * np.array(normal)
        self.grid(points, kind, x, y, rise, np.broadcast_to(np.arange(10) / 10, x.shape), radius, np.full(x.shape, 0.4), paint)

    def grid(self, points, kind, x, y, v, u, length, edge, paint):
        """One closed-round sheet of the source, painted where it stands."""
        shape = points.shape[:2]
        flat = points.reshape(-1, 3)
        seed = paint.get("seed", 0) + 13 * sum(len(g) for g in self.grids.values())
        field = {"p": np.stack([x, v, y], -1).reshape(-1, 3), "at": flat, "u": np.array(u).reshape(-1), "v": np.array(v).reshape(-1), "length": length,
                 "edge": np.array(edge).reshape(-1), "radius": np.hypot(x, y).reshape(-1), "seed": seed, **{k: w for k, w in paint.items() if k != "seed"}}
        colour, rough, metal, height, glow = PAINTS[kind](field)
        m = np.array(self.m)
        world = flat @ m[:3, :3].T + m[:3, 3]
        self.grids.setdefault(self.name, []).append((shape, world, np.broadcast_to(colour, (len(flat), 3)), np.broadcast_to(rough, len(flat)),
                                                     np.broadcast_to(metal, len(flat)), np.broadcast_to(height, len(flat)), np.broadcast_to(np.maximum(glow, DIM), (len(flat), 3))))

    def island(self, w, h, scale):
        self.islands.append((max(w, 0.004) * scale[0], max(h, 0.004) * scale[1]))
        return len(self.islands) - 1

    def add(self, point):
        self.verts.append(self.m @ Vector(point))
        return len(self.verts) - 1

    def triangle(self, index, uvs, island, hard):
        self.tris.append((tuple(index), tuple(uvs), island, self.name, hard))


def resample(v, table, at, smooth):
    """``table``'s rows (one per position ``v``) at ``at``: linear, or a monotone cubic, which rounds the profile and never
    overshoots a station."""
    if not smooth or len(v) < 3:
        return np.stack([np.interp(at, v, column) for column in table.T], 1)
    gap = np.diff(v)
    slope = np.diff(table, axis=0) / gap[:, None]
    tangent = np.empty_like(table)
    tangent[0], tangent[-1] = slope[0], slope[-1]
    product = slope[:-1] * slope[1:]
    w0, w1 = (2 * gap[1:] + gap[:-1])[:, None], (gap[1:] + 2 * gap[:-1])[:, None]
    with np.errstate(divide="ignore", invalid="ignore"):
        harmonic = (w0 + w1) / (w0 / slope[:-1] + w1 / slope[1:])
    tangent[1:-1] = np.where(product > 0, np.nan_to_num(harmonic), 0)
    k = np.clip(np.searchsorted(v, at, side="right") - 1, 0, len(gap) - 1)
    h = gap[k][:, None]
    t = ((at - v[k]) / gap[k])[:, None]
    return ((1 + 2 * t) * (1 - t) ** 2 * table[k] + t * (1 - t) ** 2 * h * tangent[k] + t * t * (3 - 2 * t) * table[k + 1] + t * t * (t - 1) * h * tangent[k + 1])


def rectangle(a, b, soften, step):
    """Rounded rectangles of half-sizes ``a`` x ``b`` (arrays), starting at the corner (a, -b) as ``box_corners`` does, and
    1 on their rounded corners."""
    r = np.minimum(soften, 0.9 * np.minimum(a, b))
    x, y, corner = [], [], []
    short, wide = (max(2, int(math.ceil(2 * float(np.max(q)) / step))) for q in (b, a))
    arc = np.linspace(0, math.pi / 2, 5)
    for cx, cy, turn, count, dx, dy in ((1, -1, -90, short, 0, 1), (1, 1, 0, wide, -1, 0), (-1, 1, 90, short, 0, -1), (-1, -1, 180, wide, 1, 0)):
        for angle in arc:
            q = math.radians(turn) + angle
            x.append(cx * (a - r) + r * math.cos(q))
            y.append(cy * (b - r) + r * math.sin(q))
            corner.append(math.sin(2 * angle) * 0.5 + 0.5)
        for f in np.linspace(0, 1, count + 1)[1:-1]:
            x.append(x[-1] * 0 + (cx * (a - r) + (r if dx == 0 else 0) * cx) + dx * 2 * (a - r) * f)
            y.append(y[-1] * 0 + (cy * (b - r) + (r if dy == 0 else 0) * cy) + dy * 2 * (b - r) * f)
            corner.append(0.0)
    return np.stack(x, 1), np.stack(y, 1), np.broadcast_to(np.array(corner), (len(a), len(corner)))


# ---------------------------------------------------------------- paint
# A paint takes the field of one sheet ("p" the point as (across, along, across), "at" in the tool's axes, "u" 0 to 1
# round, "v" metres along, "edge" 1 on a worn edge) and returns linear colour, roughness, metal, relief in metres and glow.

def mix(a, b, t):
    return np.asarray(a) * (1 - t[:, None]) + np.asarray(b) * t[:, None]


def fbm(f, scale, octaves=3, salt=0, key="p"):
    return hl.fbm(f[key] + 7.31, np.asarray(scale, dtype=float), octaves, f["seed"] + salt)


def step(a, b, x):
    return hl.smoothstep(a, b, x)


WOODS = {"oak": ((0.085, 0.045, 0.02), (0.27, 0.155, 0.075)), "ash": ((0.135, 0.079, 0.037), (0.36, 0.238, 0.125)),
         "dark": ((0.03, 0.017, 0.01), (0.115, 0.062, 0.034)), "stave": ((0.075, 0.043, 0.022), (0.25, 0.15, 0.08))}


def paint_wood(f):
    """Split and shaved wood: growth rings running along it, pores, long soft facets from the drawknife, a hand-polished
    grip (``grips``) and dirt at the foot (``soil``)."""
    dark, light = WOODS[f.get("tone", "ash")]
    p, v = f["p"], f["v"]
    warp = fbm(f, (22, 1.6, 22), 3)
    rings = np.hypot(p[:, 0] - 0.031, p[:, 2] - 0.017) + 0.008 * warp + 0.0016 * fbm(f, (120, 5, 120), 2, 3)
    late = step(0.2, 1.0, np.abs(np.sin(rings * math.pi * f.get("rings", 200.0)))) * np.clip(0.62 + 0.7 * fbm(f, (50, 3, 50), 2, 4), 0, 1)
    if f.get("cap"):
        late = late * 0.6
    pores = step(0.35, 0.7, fbm(f, (620, 22, 620), 2, 5))
    colour = mix(light, dark, late * f.get("grain", 0.68))
    colour = mix(colour, dark, pores * 0.35)
    colour = colour * (1 + 0.42 * fbm(f, (16, 3.5, 16), 3, 7))[:, None]
    height = -0.00012 * late - 0.00012 * pores + f.get("shave", 0.0005) * fbm(f, (70, 7, 70), 2, 9)
    rough = 0.74 + 0.1 * late
    for y0, y1 in f.get("grips", ()):
        worn = step(y0 - 0.05, y0 + 0.02, v) * step(y1 + 0.05, y1 - 0.02, v)
        colour = mix(colour, np.asarray(light) * (0.62, 0.5, 0.42), worn * 0.45)
        rough = rough - 0.22 * worn
    for y0, y1 in f.get("soil", ()):
        dirt = np.clip(step(y1, y0, v) + 0.4 * fbm(f, (45, 25, 45), 3, 11), 0, 1) * step(y1, 0.5 * (y0 + y1), v)
        colour = mix(colour, (0.05, 0.034, 0.02), dirt * 0.75)
        rough = rough + 0.12 * dirt
    grey = f.get("grey", 0.0)
    if grey:
        colour = mix(colour, np.asarray(light).mean() * np.array((0.95, 0.92, 0.84)), grey * (0.6 + 0.4 * fbm(f, (30, 4, 30), 3, 13)))
    colour = mix(colour, np.asarray(light) * 1.12, f["edge"] * 0.4)
    return colour, np.clip(rough, 0.3, 1), 0.0, height, 0.0


def paint_staves(f):
    """Coopered staves round a vessel: ``count`` boards with their own tone, sunk joints and a wet, dark foot."""
    count = f["count"]
    place = f["u"] * count + 0.08 * fbm(f, (8, 3, 8), 2, 21)
    board = np.floor(place) % count
    tone, cut = (hl.hashed(board, np.zeros_like(board), np.zeros_like(board), salt + f.get("wood", 0)) for salt in (40, 60))
    # Each board's own grain: across it, along it and a slice of its own through the log.
    width = 2 * math.pi * float(np.median(f["radius"])) / count
    own = np.stack([(place % 1) * width, f["v"] + 3 * cut, 0.02 + 0.09 * cut], 1)
    colour, rough, _, height, _ = paint_wood({**f, "p": own, "tone": "stave"})
    joint = np.minimum(place % 1, 1 - place % 1)
    gap = step(0.075, 0.02, joint)
    colour = colour * (0.72 + 0.6 * tone)[:, None]
    colour = mix(colour, (0.016, 0.009, 0.005), gap * 0.9)
    round_board = np.sqrt(np.clip(joint * 2, 0, 1))
    wet = f.get("wet", (0.0, 0.0))
    if wet[1]:
        damp = np.clip(step(wet[1], wet[0], f["v"]) + 0.35 * fbm(f, (25, 12, 25), 3, 23), 0, 1) * step(wet[1] * 1.3, wet[0], f["v"])
        colour = colour * (1 - 0.55 * damp)[:, None]
        rough = rough - 0.2 * damp
    return colour, np.clip(rough, 0.35, 1), 0.0, height + 0.0012 * round_board - 0.0016 * gap + 0.0006 * (tone - 0.5), 0.0


def paint_iron(f):
    """Forged iron: hammer facets, black scale with brown rust in the hollows, bright where it is worn (``edge``) and
    where it is ground (``ground``: metres back from the far end)."""
    dents = fbm(f, 65, 2, 1)
    cloud = fbm(f, 22, 3, 3)
    colour = mix((0.085, 0.08, 0.076), (0.26, 0.248, 0.236), np.clip(0.5 + 0.7 * cloud, 0, 1))
    rust = step(0.0, 0.7, fbm(f, 34, 5, 5)) * f.get("rust", 0.55)
    colour = mix(colour, (0.15, 0.076, 0.041), rust)
    rough = 0.52 + 0.1 * cloud + 0.3 * rust
    metal = 1 - 0.75 * rust
    wear = np.clip(f["edge"] * (0.75 + 0.5 * dents), 0, 1)
    ground = f.get("ground", 0.0)
    if ground:
        far = f["length"] - f["v"] + 0.006 * fbm(f, 40, 2, 9)
        wear = np.maximum(wear, step(ground, ground * 0.75, far) * (0.85 + 0.15 * fbm(f, (400, 20, 400), 2, 10)))
    polish = f.get("polish", 0.0)
    wear = np.maximum(wear, polish * step(-0.3, 0.4, cloud + 0.3))
    colour = mix(colour, (0.47, 0.465, 0.455), wear * 0.85)
    rough = rough * (1 - wear) + 0.3 * wear
    metal = metal * (1 - wear) + wear
    return colour, np.clip(rough, 0.2, 1), np.clip(metal, 0, 1), f.get("dent", 0.0009) * dents * (1 - 0.8 * wear), 0.0


def paint_brass(f):
    dull = step(-0.15, 0.45, fbm(f, 55, 3, 1))
    colour = mix((0.58, 0.39, 0.13), (0.2, 0.15, 0.06), dull * 0.7)
    colour = mix(colour, (0.85, 0.64, 0.28), f["edge"] * 0.5)
    return colour, 0.34 + 0.3 * dull, 1 - 0.4 * dull, 0.0004 * fbm(f, 60, 2, 3), 0.0


def tinted(dark, light, rough, relief=0.0):
    """A plain fibre (cane, straw, twine): every strand between two colours, streaked along its length."""
    def paint(f):
        base = float(hl.hashed(np.array([f["seed"]]), np.array([3]), np.array([5]), 77)[0])
        streak = fbm(f, (900, 30, 900), 2, 1)
        colour = mix(dark, light, np.clip(base + 0.3 * streak + f.get("tone", 0.0), 0, 1))
        return colour, rough, 0.0, relief * streak, 0.0
    return paint


def paint_leather(f):
    grain = fbm(f, 420, 3, 1)
    wear = step(0.0, 0.6, fbm(f, 40, 3, 3))
    colour = mix((0.045, 0.021, 0.011), (0.16, 0.08, 0.04), np.clip(0.4 + 0.4 * wear + 0.3 * grain, 0, 1))
    return mix(colour, (0.26, 0.15, 0.085), f["edge"] * 0.5), 0.72 - 0.15 * wear, 0.0, 0.00015 * grain, 0.0


def paint_cork(f):
    pits = step(0.25, 0.6, fbm(f, 260, 2, 1))
    colour = mix((0.4, 0.25, 0.13), (0.27, 0.155, 0.075), np.clip(0.5 + 0.9 * fbm(f, 90, 3, 3), 0, 1))
    grip = step(0.0, 0.5, fbm(f, (10, 6, 10), 2, 5) + 0.2)
    return mix(colour, (0.07, 0.038, 0.018), pits * 0.8) * (1 - 0.3 * grip)[:, None], 0.86, 0.0, -0.0005 * pits, 0.0


def paint_linen(f):
    """A homespun cloth: soft folds and a woven check at the rim."""
    fold = fbm(f, (17, 17, 17), 3, 1, "at")
    weave = np.sin(f["at"][:, 0] * 2600) * np.sin(f["at"][:, 2] * 2600)
    colour = mix((0.4, 0.35, 0.27), (0.66, 0.6, 0.49), np.clip(0.55 + 0.8 * fold, 0, 1))
    stripe = step(0.0014, 0.0006, np.abs(np.abs(f["radius"] - 0.135) - 0.0035))
    return mix(colour, (0.2, 0.045, 0.03), stripe * 0.8), 0.92, 0.0, 0.011 * fold + 0.0001 * weave, 0.0


def paint_apple(f):
    """A cooking apple along its own axis (v from the calyx to the stalk): streaked red over green, a russet dimple."""
    up = f["v"] / f["length"]
    streak = fbm(f, (75, 9, 75), 3, 1)
    red = np.clip(0.55 + 0.9 * streak + 0.7 * fbm(f, 16, 2, 3), 0, 1)
    colour = mix((0.34, 0.3, 0.06), (0.36, 0.028, 0.018), red) if f.get("ripe", True) else mix((0.42, 0.4, 0.1), (0.3, 0.32, 0.05), red)
    speck = step(0.62, 0.75, fbm(f, 420, 1, 5))
    colour = mix(colour, (0.5, 0.38, 0.16), speck * 0.5)
    return mix(colour, (0.16, 0.1, 0.04), step(0.93, 0.99, up)), 0.36, 0.0, 0.0008 * fbm(f, 30, 2, 7), 0.0


def paint_pane(f):
    """A lantern pane of scraped horn lit from behind: a bright flame low in the middle, smoke towards the top."""
    x, y, z = f["at"].T
    side = np.where(np.abs(x) > np.abs(z), z, x)
    height = (y - f["low"]) / (f["high"] - f["low"])
    flame = np.exp(-(side / 0.0085) ** 2 - ((height - 0.38 - 0.02) / 0.15) ** 2 * np.where(height > 0.4, 0.55, 1.5))
    halo = np.exp(-(side / 0.034) ** 2 - ((height - 0.42) / 0.36) ** 2)
    cloud = fbm(f, (60, 25, 60), 3, 1, "at")
    glow = halo[:, None] * np.array((0.95, 0.3, 0.045)) * (0.8 + 0.35 * cloud)[:, None] + flame[:, None] * np.array((1.0, 0.72, 0.3)) + np.array((0.12, 0.03, 0.004))
    colour = mix((0.5, 0.29, 0.1), (0.1, 0.055, 0.024), np.clip(step(0.72, 1.05, height) + 0.25 * cloud, 0, 1))
    return colour, 0.42, 0.0, 0.0005 * cloud, np.clip(glow, 0, 1)


def paint_float(f):
    red = f["at"][:, 1] > f["split"]
    return np.where(red[:, None], (0.42, 0.04, 0.025), (0.62, 0.56, 0.44)), 0.45, 0.0, 0.0, 0.0


PAINTS = {
    "wood": paint_wood, "staves": paint_staves, "iron": paint_iron, "brass": paint_brass, "leather": paint_leather, "cork": paint_cork,
    "linen": paint_linen, "apple": paint_apple, "pane": paint_pane, "float": paint_float,
    "cane": tinted((0.13, 0.07, 0.028), (0.4, 0.255, 0.115), 0.62, 0.0001), "straw": tinted((0.17, 0.1, 0.036), (0.52, 0.36, 0.15), 0.8),
    "twine": tinted((0.2, 0.14, 0.075), (0.42, 0.32, 0.19), 0.88), "red": tinted((0.2, 0.03, 0.02), (0.34, 0.05, 0.03), 0.8),
    "dark": tinted((0.03, 0.018, 0.009), (0.045, 0.028, 0.013), 0.95),
}


# ---------------------------------------------------------------- shared parts

def rot(axis, degrees):
    return Matrix.Rotation(math.radians(degrees), 4, axis)


def T(x, y, z):
    return Matrix.Translation((x, y, z))


def handle(t, profile, corners=(6,), keep=(None, (0, -1)), caps=(True, True), **options):
    """A wooden shaft up +Y; its island is stretched along the grain so a long shaft fits the atlas."""
    options = {"scale": (1.0, 0.3), "soften": 0.004, **options}
    t.solid(along_y(profile), "wood", corners=corners, keep=keep, caps=caps, **options)


def binding(t, y0, y1, r, kind="twine", thick=0.0011, squash=1.0):
    """A twine wrapped round a shaft from y0 to y1, turn beside turn."""
    if not t.source:
        return
    turns = (y1 - y0) / (2 * thick)
    a = np.linspace(0, 2 * math.pi * turns, int(turns * 18) + 1)
    t.strand(np.stack([(r + thick * 0.4) * np.cos(a), y0 + (y1 - y0) * a / a[-1], -squash * (r + thick * 0.4) * np.sin(a)], 1), thick, kind, n=6)


# ---------------------------------------------------------------- tools

def hammer(t):
    # A smith's cross-peen on an oval ash handle: a round, worn face toward +X, a square cheek with the handle wedged
    # through it and a peen that tapers to an edge across the handle.
    t.part("handle")
    t.solid(along_y([(-0.1, 0.0125, 0.0105), (-0.088, 0.0155, 0.0125), (-0.04, 0.0142, 0.0118), (0.03, 0.0125, 0.0105), (0.14, 0.0112, 0.0092),
                     (0.24, 0.0125, 0.0102), (0.29, 0.0125, 0.0102)]), "wood", corners=(8, 5), keep=((0, 1, 3, 4, 6), (0, 1, 4, 6)), scale=(1.0, 0.7),
            soften=0.003, tone="ash", grips=((0.02, 0.13),), caps=(True, True))
    t.part("head")
    with t.at(T(0, 0.27, 0)):
        t.solid(along_x([(-0.052, 0.004, 0.017), (-0.022, 0.0165, 0.017), (0.02, 0.0165, 0.0165), (0.034, 0.0135, 0.0135), (0.05, 0.019, 0.019), (0.07, 0.019, 0.019)]),
                "iron", corners=(4,), box=True, keep=(None, (0, 1, -1)), soften=0.0055, smooth=False, rust=0.35, ground=0.007, dent=0.0011)
        for z in (-1, 1):
            t.strand([(-0.013, 0, z * 0.0172), (0.0, 0.0, z * 0.0174), (0.013, 0, z * 0.0172)], 0.0012, "dark", n=5)


def wood_axe(t):
    # A felling axe for the woodpile: an ash haft with a swelled foot, a wedge-shaped forged head whose bit flares and
    # curves, ground bright behind the edge, and the haft's wedged end standing proud of the eye.
    t.part("haft")
    handle(t, [(-0.16, 0.0185, 0.015), (-0.142, 0.0225, 0.0175), (-0.1, 0.0178, 0.0148), (0.0, 0.0172, 0.0142), (0.3, 0.0178, 0.0145), (0.5, 0.019, 0.015), (0.62, 0.0185, 0.0145)],
           corners=(8, 5), keep=((0, 1, 2, 4, 6), (0, 2, -1)), scale=(1.0, 0.45), tone="ash", grips=((-0.12, 0.06),))
    t.part("head")
    with t.at(T(0, 0.55, 0)):
        t.solid(along_x([(-0.042, 0.031, 0.019), (-0.034, 0.033, 0.0225), (0.012, 0.033, 0.0235), (0.05, 0.0315, 0.0165), (0.1, 0.044, 0.0085, 0.004),
                         (0.148, 0.069, 0.0022, 0.012, 0.0)]),
                "iron", corners=(6,), box=True, keep=((0, 2, 3, 4, 5), (0, 3, 4, 5)), cap_levels=(0, 0), soften=0.004, ground=0.026, dent=0.0013, rust=0.5)


def hoe(t):
    # A draw hoe: a long ash shaft, a forged ring socket, a swan neck and a broad blade hanging forward (+Z), its lower
    # edge worn bright by the soil.
    t.part("shaft")
    handle(t, [(-FOOT, 0.0155), (-0.78, 0.0159), (0.0, 0.0162), (0.5, 0.0158), (0.74, 0.0154)], keep=((0, 1, 4), (0, -1)), tone="ash",
           grips=((-0.12, 0.12), (0.38, 0.6)), soil=((0.0, 0.16),))
    t.part("iron")
    t.solid(along_y([(0.655, 0.0185), (0.668, 0.0205), (0.735, 0.0195), (0.742, 0.0185)]), "iron", corners=(6,), keep=((0, 1, 3),), levels=(0, 0), rust=0.6)
    neck = [(0, 0.712, 0.012), (0, 0.726, 0.034), (0, 0.722, 0.056), (0, 0.704, 0.0665)]
    t.solid(along(neck, [(0.012, 0.009), (0.0095, 0.007), (0.012, 0.006), (0.02, 0.005)], up=(1, 0, 0)), "iron", corners=(4,), box=True,
            keep=(None, (0, 1, 3)), caps=(False, False), soften=0.002, rust=0.6)
    # The blade's sections run down it: wide across X, thin through Z, curved forward.
    stations = [((0, 0.716, 0.0655), (1, 0, 0), (0, 0, 1), 0.044, 0.0036, 0.0), ((0, 0.7, 0.0672), (1, 0, 0), (0, 0, 1), 0.066, 0.0034, 0.0),
                ((0, 0.65, 0.0725), (1, 0, 0), (0, 0, 1), 0.0755, 0.0028, 0.0), ((0, 0.6, 0.0805), (1, 0, 0), (0, 0, 1), 0.0805, 0.0014, 0.0)]
    t.part("blade")
    t.solid(stations, "iron", corners=(4,), box=True, keep=(None, (0, 1, 3)), soften=0.0016, ground=0.03, rust=0.65, dent=0.0016)


def pitchfork(t):
    # A hay fork: an ash shaft in a riveted iron ferrule, and three tines drawn from one bar, the outer two springing
    # from a curved shoulder, all bending a little forward to their points.
    t.part("shaft")
    handle(t, [(-FOOT, 0.0155), (-0.78, 0.0159), (0.0, 0.0162), (0.6, 0.0158), (0.94, 0.0154), (0.985, 0.012)], corners=(6, 6, 5), keep=((0, 1, 4), (0, 4), (0, 5)), caps=(True, False), cap_levels=(1, 1), tone="ash",
           grips=((-0.14, 0.14), (0.4, 0.62)), soil=((0.0, 0.1),))
    t.part("iron")
    t.solid(along_y([(0.865, 0.0165), (0.872, 0.0185), (0.93, 0.0185), (0.975, 0.0145), (0.985, 0.009)]), "iron", corners=(6,), keep=((0, 1, 2, 4), (1, 3)), caps=(True, False),
            levels=(0, 1), rust=0.45, soften=0.0015)
    for z in (-1, 1):
        t.stud((0, 0.9, z * 0.0182), (0, 0, z), 0.0042, "iron")
    t.part("middle")
    t.solid(along([(0, 0.968, 0), (0, 1.03, 0.0), (0, 1.13, 0.004), (0, 1.24, 0.015)], [0.0085, 0.0072, 0.006, 0.0014]), "iron", corners=(4, 3),
            keep=((0, 2, 3), (0, 2, 3), (0, -1)), caps=(False, False), scale=(1.4, 0.5), rust=0.25, polish=0.35)
    t.part("outer")
    for side in (-1, 1):
        path = [(side * 0.002, 0.972, 0), (side * 0.034, 0.977, 0), (side * 0.064, 0.993, 0), (side * 0.0775, 1.03, 0), (side * 0.082, 1.13, 0.004), (side * 0.088, 1.24, 0.015)]
        t.solid(along(path, [0.0088, 0.0086, 0.0082, 0.0074, 0.006, 0.0014]), "iron", corners=(4, 3), keep=(None, (0, 2, 3, 5), (0, 2, 5)),
                caps=(False, False), scale=(1.4, 0.5), rust=0.25, polish=0.35)


def broom(t):
    # A besom: a hazel handle driven into a bundle of birch twigs and straw, bound twice with twine and cut ragged.
    t.part("handle")
    handle(t, [(-0.56, 0.0148), (-0.2, 0.0152), (0.1, 0.0148), (0.4, 0.0145), (0.65, 0.0147)], keep=((0, 2, 4), (0, -1)), caps=(False, True), tone="oak",
           grips=((0.44, 0.7), (0.9, 1.12)), shave=0.0011)
    t.part("twigs")
    profile = [(-FOOT, 0.082, 0.07), (-0.73, 0.083, 0.069), (-0.645, 0.067, 0.056), (-0.565, 0.0385, 0.0355), (-0.545, 0.034, 0.032), (-0.5, 0.032, 0.03), (-0.462, 0.0185, 0.0185)]
    stations = along_y(profile)
    t.solid(stations, "straw", corners=(8, 6), keep=((0, 1, 2, 4, 5, 6), (0, 2, 3, 6)), caps=(True, False), bare=True, scale=(1.0, 0.9))
    if t.source:
        y = np.array([p[0] for p in profile])
        ax, az = np.array([p[1] for p in profile]), np.array([p[2] for p in profile])
        # A dark core behind the twigs, then the twigs: rings of them, the outermost last, each bending with the bundle.
        t.sculpt(along_y([(q[0], q[1] - 0.007, q[2] - 0.007) for q in profile]), np.concatenate([[0], np.cumsum(np.diff(y))]), "dark", False, (True, True), "dark", 0.002, (0.004, 0.006), True, {})
        count = 0
        for depth, number in ((0.35, 34), (0.62, 60), (0.84, 88), (0.95, 120), (1.0, 150)):
            for k in range(number):
                h = hl.hashed(np.arange(6) + 11 * count, np.arange(6) * 3 + 1, np.zeros(6), 91)
                count += 1
                foot = -FOOT - 0.004 + (0.028 * h[0] if depth > 0.9 else 0.012 * h[0])
                top = -0.47 - 0.03 * h[1]
                at = np.linspace(foot, top, 12)
                a = 2 * math.pi * (k + 0.8 * h[2]) / number + (h[3] - 0.5) * 0.5 * np.linspace(1, 0, 12) ** 2
                radius = depth - 0.03 * h[4]
                rx, rz = np.interp(at, y, ax) - 0.0022, np.interp(at, y, az) - 0.0022
                path = np.stack([radius * rx * np.cos(a), at, -radius * rz * np.sin(a)], 1)
                t.strand(path, np.linspace(0.0011, 0.0021, 12) * (0.8 + 0.6 * h[5]), "straw", n=5, tone=-0.25 if h[5] > 0.7 else 0.0)
    binding(t, -0.562, -0.546, 0.0365, thick=0.0017, squash=0.93)
    binding(t, -0.516, -0.5, 0.0325, thick=0.0017, squash=0.94)


def bucket(t):
    # A coopered water bucket: tapering oak staves with two raised ears, two riveted iron hoops, and an iron bail with a
    # turned wooden grip. It hangs from the fist, so it is built upright below the origin and turned.
    with t.at(T(-0.04, 0, 0) @ rot("Z", 90)):
        t.part("staves")
        count = 14
        t.solid(along_y([(-0.42, 0.112), (-0.27, 0.134), (-0.12, 0.1545)]), "staves", corners=(14, 8), keep=((0, -1),), caps=(True, False), cap_scale=0.5, smooth=False, cap_kind="wood",
                count=count, wet=(0.0, 0.07), soften=0.004, step=(0.0018, 0.003))
        for y, r in ((-0.375, 0.1187), (-0.185, 0.1462)):
            hoop(t, y, r, 0.013, 0.0024, 0.15)
        t.part("inside")
        # Down the inside from the rim: the rings run inwards, so the wall faces the axis.
        inner = along_y([(-0.12, 0.1545), (-0.121, 0.1435), (-0.27, 0.123), (-0.395, 0.105)])
        t.solid(inner, "staves", corners=(14, 8), keep=((0, 1, 3), (0, 3)), caps=(False, False), smooth=False, levels=(0, 1), count=count, wet=(0.32, 0.1), step=(0.002, 0.0035),
                scale=(0.7, 0.7))
        t.part("floor")
        # Far away the wall inside is left out and the floor comes up under the rim: one dark disc.
        with t.at(Matrix.Identity(4) if t.level < 2 else T(0, 0.27, 0) @ Matrix.Diagonal((1.45, 1, 1.45, 1))):
            t.solid(along_y([(-0.402, 0.105), (-0.395, 0.106)]), "wood", corners=(14, 8), keep=((1,),), caps=(False, True), cap_scale=0.5, tone="dark", scale=(0.3, 0.3))
        t.part("ears")
        for side in (-1, 1):
            t.solid([((side * 0.148, -0.14, 0), (0, 0, 1), (1, 0, 0), 0.028, 0.0072, 0.0), ((side * 0.1525, -0.1, 0), (0, 0, 1), (1, 0, 0), 0.026, 0.0072, 0.0),
                     ((side * 0.154, -0.086, 0), (0, 0, 1), (1, 0, 0), 0.017, 0.0068, 0.0)], "wood", corners=(4,), box=True, keep=((0, 1, 2), (0, -1)), caps=(False, True),
                    levels=(0, 1), tone="stave", soften=0.003)
            t.stud((side * 0.161, -0.1035, 0), (side, 0.1, 0), 0.0062, "iron")
        t.part("bail")
        path = [(-0.163, -0.1035, 0), (-0.166, -0.075, 0), (-0.147, -0.03, 0), (-0.1, -0.004, 0), (-0.05, 0.0, 0), (0.05, 0.0, 0), (0.1, -0.004, 0), (0.147, -0.03, 0),
                (0.166, -0.075, 0), (0.163, -0.1035, 0)]
        t.solid(along(path, [0.0052, 0.0052, 0.005, 0.005, 0.005, 0.005, 0.005, 0.005, 0.0052, 0.0052]), "iron", corners=(4, 4, 3), keep=(None, (0, 1, 3, 6, 8, 9)),
                caps=(False, False), scale=(1.3, 0.6), rust=0.4)
        t.part("grip")
        t.solid(along_x([(-0.052, 0.0095, 0.0095), (-0.044, 0.0125, 0.0125), (0.0, 0.0135, 0.0135), (0.044, 0.0125, 0.0125), (0.052, 0.0095, 0.0095)]), "wood",
                corners=(6,), keep=((0, 2, 4), (0, -1)), levels=(0, 1), tone="ash", grips=((0.01, 0.09),))


def hoop(t, y, r, half, thick, rust, kind="iron"):
    """A flat riveted band of the source round a vessel, its ends lapped."""
    if not t.source:
        return
    n = 220
    a = np.linspace(0, 2 * math.pi, n, endpoint=False)
    flare = 0.146 * half if kind == "iron" else 0.03 * half
    section = [(-half, -0.002, -flare), (-half, thick * 0.7, -flare), (-half * 0.75, thick, -flare * 0.7), (0, thick, 0), (half * 0.75, thick, flare * 0.7), (half, thick * 0.7, flare),
               (half, -0.002, flare)]
    points = np.array([[((r + d + f) * math.cos(q), y + h, -(r + d + f) * math.sin(q)) for q in a] for h, d, f in section])
    shape = points.shape[:2]
    v = np.broadcast_to(np.array([s[0] + half for s in section])[:, None], shape)
    edge = np.broadcast_to(np.array([0, 0.9, 0.5, 0, 0.5, 0.9, 0])[:, None], shape)
    around = np.broadcast_to(r * a, shape)
    t.grid(points, kind, around, np.zeros(shape), v, np.broadcast_to(a / (2 * math.pi), shape), 2 * half, edge, {"rust": rust * 3, "dent": 0.0006})
    for q in (0.9, 1.02):
        t.stud(((r + thick) * math.cos(q), y, -(r + thick) * math.sin(q)), (math.cos(q), 0, -math.sin(q)), half * 0.32, kind)


def tankard(t):
    # A coopered tankard with two brass bands and a bent-wood handle; empty, since the carry clips hold it on its side.
    with t.at(T(0.075, 0, 0)):
        t.part("staves")
        t.solid(along_y([(-0.07, 0.0515), (0.0, 0.0495), (0.07, 0.052)]), "staves", corners=(10, 8), keep=((0, -1),), caps=(True, False), count=11, wood=3, cap_kind="wood",
                tone="stave", soften=0.0025, grain=0.4)
        hoop(t, -0.05, 0.0512, 0.0085, 0.0014, 0.0, kind="brass")
        hoop(t, 0.048, 0.0512, 0.0065, 0.0014, 0.0, kind="brass")
        t.part("inside")
        inner = along_y([(0.07, 0.052), (0.0695, 0.0458), (-0.055, 0.043)])
        t.solid(inner, "staves", corners=(10, 8), keep=(None, (0, 2)), caps=(False, False), smooth=False, count=11, wood=3, wet=(0.13, 0.03), scale=(0.7, 0.7))
        t.part("floor")
        t.solid(along_y([(-0.059, 0.043), (-0.055, 0.0435)]), "wood", corners=(10, 8), keep=((1,),), caps=(False, True), tone="dark", scale=(0.3, 0.3))
    t.part("handle")
    path = [(0.031, 0.052, 0), (0.012, 0.0555, 0), (-0.004, 0.046, 0), (-0.0075, 0.012, 0), (-0.006, -0.025, 0), (0.008, -0.047, 0), (0.031, -0.05, 0)]
    t.solid(along(path, [(0.0075, 0.0095)] * 7), "wood", corners=(6, 3), keep=((0, 1, 2, 4, 5, 6), (0, 2, 4, 6)), caps=(False, False), tone="stave", scale=(1.0, 0.8),
            grips=((0.03, 0.1),))


def walking_stick(t):
    # A blackthorn stick: knobbed where the side shoots were trimmed, a burr for a handle and an iron ferrule.
    t.part("stick")
    knots = [(-0.71, 0.0135), (-0.52, 0.0142), (-0.33, 0.0148), (-0.17, 0.0152), (0.105, 0.0158)]
    # The first section, under the ferrule, is the far levels' foot.
    profile = [(-0.878, 0.0105), (-0.85, 0.0112), (-0.72, 0.0122), (-0.5, 0.013), (-0.3, 0.0138), (-0.1, 0.0142), (0.1, 0.0146), (0.146, 0.0155), (0.163, 0.0205), (0.183, 0.0262), (0.199, 0.0205), (0.2065, 0.009)]
    # A little bowed, straight where the fist holds it.
    lean = (0.0035, 0.0035, 0.0, -0.0035, -0.002, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)
    stations = [((x, y, 0.6 * x), (1, 0, 0), (0, 0, -1), r, r, 0.0) for (y, r), x in zip(profile, lean)]
    t.solid(stations, "wood", corners=(6, 5), keep=((1, 3, 5, 7, 9, 10, 11), (0, 3, 7, 9, 11)), caps=(False, True), scale=(1.0, 0.45), tone="dark", shave=0.0016, rings=300.0,
            grips=((1.0, 1.1),), soften=0.003)
    if t.source:
        for k, (y, r) in enumerate(knots):
            for turn in (0.0, 2.4):
                a = 1.9 * k + turn
                n = (math.cos(a), 0.35, -math.sin(a))
                x = float(np.interp(y, [q[0] for q in profile], lean))
                t.stud((x + (r - 0.003) * n[0], y + 0.02 * turn, 0.6 * x + (r - 0.003) * n[2]), n, 0.0085, "wood", height=0.7, tone="oak")
    t.part("ferrule")
    t.solid(along_y([(-0.88, 0.0085), (-0.876, 0.0115), (-0.835, 0.0128), (-0.832, 0.012)], 0.0035, 0.0021), "iron", corners=(6,), keep=((0, 2),), caps=(True, False), levels=(0, 0), rust=0.3)


def fishing_rod(t):
    # A hazel rod: a cork butt with a turned brass winder, thread whippings at the joints, and a line with a painted float.
    t.part("butt")
    t.solid(along_y([(-0.32, 0.0145), (-0.31, 0.0155), (-0.12, 0.0145), (0.073, 0.0145), (0.08, 0.0125)]), "cork", corners=(6,), keep=((0, 1, 3, 4), (0, 3)), scale=(1.0, 0.6),
            caps=(True, False), levels=(0, 1), soften=0.003)
    t.part("rod")
    # Two lengths, spliced under the middle whipping, so that each fits across the atlas at a useful density.
    for profile, keep in (([(-0.32, 0.0145), (0.07, 0.0118), (0.6, 0.0092), (1.22, 0.0072)], ((1, 3), (1, 3), (0, 3))), ([(1.22, 0.0072), (1.8, 0.005), (2.3, 0.0028)], ((0, 2),))):
        t.solid(along_y(profile), "wood", corners=(6,), keep=keep, caps=(False, False), scale=(1.6, 0.3), tone="oak", shave=0.0009, step=(0.0012, 0.005))
    for y, r in ((0.085, 0.012), (0.62, 0.0094), (1.22, 0.0074), (1.8, 0.0052), (2.27, 0.0032)):
        binding(t, y - 0.014, y + 0.014, r, "red", 0.0009)
    t.part("winder")
    t.solid(along_y([(-0.06, 0.03), (-0.056, 0.0305), (-0.05, 0.0195), (-0.03, 0.0195), (-0.024, 0.0305), (-0.02, 0.03)]), "brass", corners=(8, 6), keep=((0, 2, 3, 5), (0, -1)), cap_levels=(0, 1),
            smooth=False, levels=(0, 1), soften=0.0015)
    binding(t, -0.0485, -0.0315, 0.0205, "twine", 0.0011)
    t.part("line")
    drop = [(0.003, 2.3, 0), (0.05, 2.12, 0.008), (0.12, 1.895, 0.02)]
    t.solid(along(drop, [0.0015] * 3), "twine", corners=(3,), keep=((0, -1),), caps=(False, False), scale=(3.0, 0.1), levels=(0, 1), step=(0.0008, 0.01))
    t.part("float")
    with t.at(T(0.12, 1.88, 0.02)):
        t.solid(along_y([(-0.022, 0.0025), (-0.006, 0.0115), (0.004, 0.0125), (0.014, 0.0055), (0.02, 0.002)]), "float", corners=(6, 3), keep=((0, 2, 4),), caps=(False, False),
                split=0.001)


def lantern(t):
    # A horn lantern: an iron tray and hipped roof with a smoke cap, four corner posts and barred frames over panes of
    # scraped horn, lit from inside, and an iron loop for the fist. The glow is in the emissive map.
    with t.at(rot("Z", 90)):
        t.part("body")
        low, high = -0.3, -0.1
        pane = 0.0525
        # The panes stand a little behind the frames; the game mesh is one box over the frames.
        t.solid(along_y([(-0.3, 0.0585), (-0.1, 0.0585)]), "pane", corners=(4,), box=True, keep=((0, -1),), caps=(False, False), smooth=False, bare=True)
        if t.source:
            t.sculpt(along_y([(-0.302, pane), (-0.098, pane)]), np.array([0, 0.204]), "pane", True, (False, False), "pane", 0.001, (0.0016, 0.0016), False, {"low": low, "high": high})
            for sx in (-1, 1):
                for sz in (-1, 1):
                    t.sculpt(along_y([(-0.302, 0.0062), (-0.098, 0.0062)], sx * 0.0523, sz * 0.0523), np.array([0, 0.204]), "iron", True, (False, False), "iron", 0.0016,
                             (0.0012, 0.0025), False, {"rust": 0.35})
            for turn in range(4):
                a = turn * math.pi / 2
                f, s = np.array((math.cos(a), 0, math.sin(a))), np.array((-math.sin(a), 0, math.cos(a)))
                for y in (-0.294, -0.234, -0.166, -0.106):
                    t.strand([f * 0.0545 + s * k * 0.05 + np.array((0, y, 0)) for k in (-1, -0.5, 0, 0.5, 1)], 0.0042 if y in (-0.294, -0.106) else 0.0024, "iron", n=8, rust=0.3)
                t.strand([f * 0.0545 + np.array((0, y, 0)) for y in (-0.3, -0.25, -0.2, -0.15, -0.1)], 0.0024, "iron", n=8, rust=0.3)
        t.part("tray")
        t.solid(along_y([(-0.32, 0.058), (-0.314, 0.0655), (-0.302, 0.0655), (-0.3, 0.0585)]), "iron", corners=(4,), box=True, keep=((0, 1, 2, 3), (0, 3)), caps=(True, False),
                smooth=False, soften=0.0025, rust=0.4)
        t.part("roof")
        t.solid(along_y([(-0.1, 0.0585), (-0.1005, 0.0715), (-0.095, 0.0725), (-0.066, 0.031), (-0.064, 0.0225), (-0.05, 0.0225), (-0.049, 0.029), (-0.041, 0.012)]), "iron", corners=(4,), box=True,
                keep=((0, 2, 3, 5, 6, 7), (0, 2, 3, 7)), caps=(False, True), smooth=False, soften=0.0025, rust=0.45)
        if t.source:
            for turn in range(4):
                a = turn * math.pi / 2
                for k in (-1, 1):
                    t.stud((0.0225 * math.cos(a) + 0.008 * k * math.sin(a), -0.057, 0.0225 * math.sin(a) + 0.008 * k * math.cos(a)), (math.cos(a), 0, math.sin(a)), 0.0036, "dark")
        t.part("loop")
        path = [(-0.012, -0.046, 0), (-0.045, -0.036, 0), (-0.05, -0.014, 0), (-0.036, 0.0, 0), (0.036, 0.0, 0), (0.05, -0.014, 0), (0.045, -0.036, 0), (0.012, -0.046, 0)]
        t.solid(along(path, [0.0045, 0.0045, 0.005, 0.0065, 0.0065, 0.005, 0.0045, 0.0045]), "iron", corners=(4, 3), keep=(None, (0, 3, 4, 7)), caps=(False, False),
                scale=(1.3, 0.8), rust=0.25)


def basket(t):
    # A willow basket: canes woven round upright stakes, a plaited rim and foot, a twisted hoop handle, and apples on a
    # linen cloth. The cloth closes it below the rim, so there is no inside to draw.
    with t.at(rot("Z", 90)):
        t.part("weave")
        wall = [(-0.34, 0.139), (-0.275, 0.156), (-0.205, 0.1765), (-0.193, 0.185)]  # the last section only far away, for the rim
        t.solid(along_y(wall), "cane", corners=(12, 9, 7), keep=((0, 1, 2), (0, 2), (0, 3)), caps=(True, False), cap_scale=0.6, bare=True, smooth=False)
        if t.source:
            t.sculpt(along_y([(y, r - 0.0075) for y, r in wall[:3]]), np.array([0, 0.067, 0.14]), "dark", False, (True, False), "dark", 0.002, (0.004, 0.006), False, {})
            stakes, rows, a = 22, 17, np.linspace(0, 2 * math.pi, 265)
            for k in range(stakes):
                q = 2 * math.pi * k / stakes
                y = np.linspace(-0.34, -0.2, 10)
                r = np.interp(y, [w[0] for w in wall], [w[1] for w in wall]) - 0.002
                t.strand(np.stack([r * math.cos(q), y, -r * math.sin(q)], 1), 0.0034, "cane", n=8, tone=-0.1)
            for k in range(rows):
                y = -0.326 + 0.114 * k / (rows - 1)
                r = np.interp(y, [w[0] for w in wall], [w[1] for w in wall])
                wave = 0.0036 * np.cos(a * stakes / 2 + math.pi * k)
                t.strand(np.stack([(r - 0.001 + wave) * np.cos(a), y + 0.0008 * np.sin(3 * a + k), -(r - 0.001 + wave) * np.sin(a)], 1), 0.0037, "cane", n=7, flat=0.8, closed=True)
            for path in twist(ring(-0.336, 0.1385, 400), 0.0034, 40, 2):
                t.strand(path, 0.0042, "cane", n=7, closed=True, tone=-0.15)
            for q in range(stakes):
                e = 2 * math.pi * q / stakes
                t.strand([(s * math.cos(e), -0.3405 - 0.0008 * (q % 2), -s * math.sin(e)) for s in (0.0, 0.05, 0.1, 0.137)], 0.0032, "cane", n=6, tone=-0.1)
            for k in range(26):
                r = 0.012 + 0.0047 * k
                t.strand(np.stack([r * np.cos(a), -0.3415 + 0.002 * np.cos(a * stakes / 2 + math.pi * k), -r * np.sin(a)], 1), 0.0025, "cane", n=6, closed=True)
        t.part("rim")
        t.solid(along_y([(-0.208, 0.1765), (-0.2, 0.1845), (-0.191, 0.1795), (-0.206, 0.163)]), "cane", corners=(12, 9), keep=((0, 1, 3),),
                caps=(False, False), bare=True, levels=(0, 1))
        if t.source:
            for path in twist(ring(-0.2, 0.1745, 520), 0.0052, 30, 3, 0.85):
                t.strand(path, 0.0052, "cane", n=8, closed=True)
        t.part("cloth")
        # Far away the plaited rim is left out, and the cloth spreads to the wall instead.
        with t.at(Matrix.Identity(4) if t.level < 2 else Matrix.Diagonal((1.12, 0.94, 1.12, 1))):
            t.solid(along_y([(-0.228, 0.164), (-0.213, 0.1635), (-0.206, 0.1)]), "linen", corners=(12, 9, 7), keep=((1, 2), (1,)), caps=(False, True), scale=(0.6, 0.6),
                    cap_scale=0.6, step=(0.0022, 0.0022))
        t.part("apples")
        for k, (x, z, r, lean, ripe) in enumerate(((0.052, 0.028, 0.047, 14, True), (-0.058, -0.03, 0.045, -22, True), (0.004, -0.076, 0.041, 9, False), (-0.022, 0.07, 0.042, 25, False))):
            with t.at(T(x, -0.2 + 0.012, z) @ rot("X", lean) @ rot("Z", -lean)):
                t.solid(along_y([(-0.9 * r, 0.3 * r), (-0.62 * r, 0.78 * r), (0.05 * r, 1.02 * r), (0.62 * r, 0.76 * r), (0.83 * r, 0.36 * r), (0.7 * r, 0.06 * r)]), "apple", corners=(6, 4),
                        keep=((1, 2, 3, 5), (1, 2, 5), (2, 5)), caps=(False, True), ripe=ripe, seed=5 * k, levels=(0, 1))
                t.strand([(0, 0.6 * r, 0), (0.001, 0.8 * r, 0), (0.004, 1.02 * r, 0)], 0.0014, "dark", n=5)
        t.part("handle")
        arch = curve([(-0.176, -0.212, 0), (-0.166, -0.13, 0), (-0.125, -0.066, 0), (-0.065, -0.028, 0), (0, -0.018, 0), (0.065, -0.028, 0), (0.125, -0.066, 0), (0.166, -0.13, 0), (0.176, -0.212, 0)], 12)
        t.solid(along([tuple(arch[k]) for k in (0, 14, 30, 48, 66, 82, 96)], [0.0088] * 7), "cane", corners=(6, 3), caps=(False, False), bare=True,
                scale=(1.2, 0.8))
        if t.source:
            for path in twist(arch, 0.0044, 9, 3):
                t.strand(path, 0.0046, "cane", n=8)


# item: (builder, roles, frames beyond grip, colour map edge)
ITEMS = {
    "tool.basket": (basket, ["one-hand-weapon", "carried"], {}, 512),
    "tool.broom": (broom, ["staff", "tool"], {"grip.offhand": (0, 0.45, 0)}, 256),
    "tool.bucket": (bucket, ["one-hand-weapon", "carried"], {}, 512),
    "tool.fishing-rod": (fishing_rod, ["staff", "tool"], {}, 256),
    "tool.hammer": (hammer, ["one-hand-weapon", "tool"], {}, 256),
    "tool.hoe": (hoe, ["staff", "tool"], {"grip.offhand": (0, 0.5, 0)}, 256),
    "tool.lantern": (lantern, ["one-hand-weapon", "carried"], {}, 256),
    "tool.pitchfork": (pitchfork, ["staff", "tool"], {"grip.offhand": (0, 0.5, 0)}, 256),
    "tool.tankard": (tankard, ["one-hand-weapon", "carried"], {}, 256),
    "tool.walking-stick": (walking_stick, ["staff", "tool"], {}, 256),
    "tool.wood-axe": (wood_axe, ["one-hand-weapon", "tool"], {"grip.offhand": (0, -0.12, 0)}, 256),
}
GLOWS = ("tool.lantern",)


# ---------------------------------------------------------------- meshes, atlas and bake

def layout(islands, size):
    """Shelf-pack the islands at the largest density (texels per metre) that fits, ``PAD`` texels round each, turned when
    taller than wide: (x, y, w, h, turned) in texels, the padding excluded."""
    density = 4000.0
    while density > 10:
        boxes = []
        for index, (w, h) in enumerate(islands):
            w, h = max(2, math.ceil(w * density)), max(2, math.ceil(h * density))
            turned = h > w
            boxes.append((index, h if turned else w, w if turned else h, turned))
        rects, x, y, row, fits = {}, 0, 0, 0, True
        for index, w, h, turned in sorted(boxes, key=lambda box: (-box[2], -box[1], box[0])):
            if x + w + 2 * PAD > size:
                x, y, row = 0, y + row, 0
            if w + 2 * PAD > size or y + h + 2 * PAD > size:
                fits = False
                break
            rects[index] = (x + PAD, y + PAD, w, h, turned)
            x += w + 2 * PAD
            row = max(row, h + 2 * PAD)
        if fits:
            return density, rects
        density *= 0.97
    raise ValueError("the islands do not fit the atlas")


def low_object(tool, rects, size, name, part=None):
    """The game mesh (of one part), in Blender's axes: smooth round a shaft, hard along a box's edges and round a cap."""
    tris = [t for t in tool.tris if part is None or t[3] == part]
    used = sorted({i for t in tris for i in t[0]})
    index = {v: k for k, v in enumerate(used)}
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(tool.verts[i].x, -tool.verts[i].z, tool.verts[i].y) for i in used], [], [[index[i] for i in t[0]] for t in tris])
    uv = mesh.uv_layers.new(name="UVMap")
    for polygon, (_, uvs, island, _, _) in zip(mesh.polygons, tris):
        polygon.use_smooth = True
        x, y, w, h, turned = rects[island]
        for loop, (u, v) in zip(polygon.loop_indices, uvs):
            iu, iv = (v, u) if turned else (u, v)
            uv.data[loop].uv = ((x + iu * w) / size, (y + iv * h) / size)
    edges = {}
    for polygon, tri in zip(mesh.polygons, tris):
        if tri[4]:
            for key in polygon.edge_keys:
                edges.setdefault(key, []).append(polygon.normal.copy())
    for edge in mesh.edges:
        faces = edges.get(edge.key, ())
        edge.use_edge_sharp = len(faces) == 2 and faces[0].dot(faces[1]) < SHARP
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def high_object(grids, name):
    """One part's source: its sheets displaced by their relief, painted, with its own occlusion in the colour and the
    packed map."""
    verts, faces, data = [], [], [[], [], [], [], []]
    base = 0
    for (rows, columns), points, *values in grids:
        verts.append(points[:, (0, 2, 1)] * (1, -1, 1))
        a = np.arange(rows - 1)[:, None] * columns + np.arange(columns)[None]
        b = np.arange(rows - 1)[:, None] * columns + (np.arange(columns)[None] + 1) % columns
        faces.append(np.stack([a, b, b + columns, a + columns], -1).reshape(-1, 4) + base)
        base += rows * columns
        for store, value in zip(data, values):
            store.append(value)
    colour, rough, metal, height, glow = (np.concatenate(d) for d in data)
    verts, faces = np.concatenate(verts), np.concatenate(faces)
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(verts))
    mesh.vertices.foreach_set("co", verts.ravel())
    mesh.loops.add(faces.size)
    mesh.loops.foreach_set("vertex_index", faces.ravel())
    mesh.polygons.add(len(faces))
    mesh.polygons.foreach_set("loop_start", np.arange(len(faces)) * 4)
    mesh.update(calc_edges=True)
    mesh.shade_smooth()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    sb.displace(obj, height)
    openness = sb.occlusion(obj, 0.03, 10)
    sb.paint(obj, colour * (0.42 + 0.58 * openness)[:, None], rough, metal, glow=glow, ao=False, openness=openness)
    mesh.materials.append(sb.high_material(f"{name}_bake", "smooth"))
    return obj


def baked(item, size):
    """Level 0: the tool, its source and its material with the baked maps."""
    tool = Tool(0, source=True)
    ITEMS[item][0](tool)
    density, rects = layout(tool.islands, size)
    parts = []
    for name in tool.grids:
        parts.append(sb.Part(name, high_object(tool.grids[name], f"{name}_high"), low_object(tool, rects, size, f"{name}_low", name), "smooth", sculpted=True))
    material = sb.bake(parts, MATERIAL, size, SAMPLES, CAGE, glow=item in GLOWS, occlusion=True)
    return tool, density, rects, parts, material


def embedded(path, directory):
    """The images of level 0's GLB as the material of a coarser level: the same bytes, by their use."""
    data = open(path, "rb").read()
    length = struct.unpack_from("<I", data, 12)[0]
    doc = json.loads(data[20:20 + length])
    blob = data[28 + length:]
    source = doc["materials"][0]
    images = {}
    for use, reference in (("color", source["pbrMetallicRoughness"]["baseColorTexture"]), ("surface", source["pbrMetallicRoughness"]["metallicRoughnessTexture"]),
                           ("normal", source["normalTexture"]), ("glow", source.get("emissiveTexture"))):
        if reference is None:
            continue
        image = doc["images"][doc["textures"][reference["index"]]["source"]]
        view = doc["bufferViews"][image["bufferView"]]
        start = view.get("byteOffset", 0)
        file = os.path.join(directory, f"{image['name']}.png")
        with open(file, "wb") as out:
            out.write(blob[start:start + view["byteLength"]])
        images[use] = bpy.data.images.load(file)
        images[use].name = image["name"]
        images[use].colorspace_settings.is_data = use in ("surface", "normal")
    return images


def game_material(images):
    """The one glTF material: base colour, tangent-space normal, packed occlusion-roughness-metallic and, on the lantern,
    the glow."""
    material = bpy.data.materials.new(MATERIAL)
    material.use_nodes = True
    tree = material.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")

    def texture(use):
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = images[use]
        return node.outputs["Color"]

    tree.links.new(texture("color"), shader.inputs["Base Color"])
    normal = tree.nodes.new("ShaderNodeNormalMap")
    tree.links.new(texture("normal"), normal.inputs["Color"])
    tree.links.new(normal.outputs["Normal"], shader.inputs["Normal"])
    split = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(texture("surface"), split.inputs["Color"])
    tree.links.new(split.outputs[1], shader.inputs["Roughness"])
    tree.links.new(split.outputs[2], shader.inputs["Metallic"])
    tree.links.new(split.outputs[0], sb.occlusion_socket(tree))
    if "glow" in images:
        tree.links.new(texture("glow"), shader.inputs["Emission Color"])
        shader.inputs["Emission Strength"].default_value = 1.0
    return material


# ---------------------------------------------------------------- run

def validate(arguments, inputs):
    if (type(arguments) is not dict or set(arguments) != {"schemaVersion", "item", "level"} or arguments["schemaVersion"] != 1
            or arguments["item"] not in ITEMS or type(arguments["level"]) is not int or not 0 <= arguments["level"] < LEVELS):
        raise ValueError(f"hand tools take schemaVersion 1, an item of {sorted(ITEMS)} and a level 0..{LEVELS - 1}")
    if set(inputs) != ({"bake", "noise", "lod0"} if arguments["level"] else {"bake", "noise"}):
        raise ValueError("hand tools take the inputs bake and noise, and a level above 0 also lod0")


def generate(output_path, arguments, inputs):
    global sb, hl
    validate(arguments, inputs)
    sb, hl = (SimpleNamespace(**inputs.load_source(name)) for name in ("bake", "noise"))
    item, level = arguments["item"], arguments["level"]
    _builder, roles, extra, size = ITEMS[item]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if level == 0:
        tool, density, rects, parts, material = baked(item, size)
        for part in parts:
            bpy.data.objects.remove(part.high)
            bpy.data.objects.remove(part.low)
    else:
        reference, tool = Tool(0), Tool(level)
        ITEMS[item][0](reference)
        ITEMS[item][0](tool)
        if tool.islands != reference.islands:
            raise ValueError(f"{item} level {level} lays out other islands than level 0")
        density, rects = layout(reference.islands, size)
        material = game_material(embedded(inputs["lod0"], tempfile.mkdtemp(prefix="hand-tools-")))
    obj = low_object(tool, rects, size, item)
    obj.data.name = f"{item}-geometry"
    obj.data.materials.append(material)
    grip = bpy.data.objects.new("grip", None)
    bpy.context.scene.collection.objects.link(grip)
    bpy.ops.object.select_all(action="DESELECT")
    for o in (obj, grip):
        o.select_set(True)
    bpy.context.view_layer.objects.active = obj
    lows = [min(v[i] for v in tool.verts) for i in range(3)]
    highs = [max(v[i] for v in tool.verts) for i in range(3)]
    geometry_bytes = b"".join(float(c).hex().encode("ascii") + b"\n" for v in obj.data.vertices for c in v.co)
    geometry_bytes += b"".join((",".join(str(i) for i in f.vertices) + "\n").encode("ascii") for f in obj.data.polygons)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_image_format="AUTO",
        export_yup=True, export_texcoords=True, export_normals=True, export_tangents=True,
        export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": RECIPE, "item": item, "level": level, "roles": roles,
            "frames": {k: list(v) for k, v in extra.items()},
            "unit": "meter", "axes": "right-handed-y-up", "origin": "grip", "gripNode": "grip", "triangleCount": len(tool.tris),
            "bounds": {"min": [round(c, 6) for c in lows], "max": [round(c, 6) for c in highs]},
            "materials": [MATERIAL], "islands": len(tool.islands), "texelDensity": round(density, 3),
            "geometrySha256": hashlib.sha256(geometry_bytes).hexdigest()}
