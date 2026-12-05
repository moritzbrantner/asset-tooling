"""Seed tool for the hair kit's #856 pieces: new hairstyles on both heads and new facial hair on the man's.

Not a build recipe. It authors original geometry once, in the hair kit's chunky-lock style, and writes it into
``assets/authored/hair-kit.blend`` (Decision 3.1.3), which the build reads through ``hair_kit.py``:

    blender -b --factory-startup --python adapters/blender/hair_kit_author.py -- \\
        <Superhero_Male_FullBody.gltf> <Superhero_Female_FullBody.gltf> (--preview <out.png> | --write <hair-kit.blend>)

The two glTFs are the catalogued CC0 Universal Base Characters bodies (each with its ``.bin`` beside it); they are the
fit targets, read for the head and shoulders and never written into the ``.blend``.

- Hairstyles (``NEW_HAIR``) are grown on each head from its own landmarks (``textured_hair.Head``: brows, ears,
  hairline, the face's width): a column of locks per azimuth runs from a part or a whorl over the scalp, and where the
  head curves away it falls straight down, kept outside the head, the neck and the upper back, to the style's hem.
  Tied, braided and bunned hair gathers to a point and continues as tubes. The male fit goes to collection
  ``hair.kit.hair`` as ``<id>``; the female fit to ``hair.kit.hair.female`` as ``<id>.female``.
- Facial hair (``NEW_BEARDS``) uses the beard and moustache grids of ``hair_beards.py`` on the male head, into
  ``hair.kit.beards``.

UVs run along the locks in the strand column of ``T_Hair_1`` (``hair_beards.strand_uv``, ping-ponged along long locks),
so the pack's ``MI_Hair_1`` and the hair tint apply. ``hair.tie`` is the leather of ties. All randomness is seeded.
"""
import json
import math
import os
import sys
import tempfile

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from numpy.random import RandomState

HERE = os.path.dirname(os.path.abspath(__file__))


def load(name):
    space = {"__name__": f"hair_kit_author.{name}", "__file__": os.path.join(HERE, name)}
    exec(compile(open(os.path.join(HERE, name)).read(), name, "exec"), space)
    return space


TH = load("textured_hair.py")
HB = load("hair_beards.py")
unit, smooth, drape, resample, frames = TH["unit"], TH["smooth"], TH["drape"], TH["resample"], TH["frames"]
U0, U1, V0, V1 = HB["STRANDS"]
HAIR, TIE = "MI_Hair_1", "hair.tie"


def strand_uv(across, along):
    """Across the locks u runs back and forth over the strand column; along them v runs back and forth too, so a lock
    of any length samples the column without a seam."""
    u = U0 + (U1 - U0) * (1 - abs(2 * (across % 1.0) - 1))
    v = V0 + (V1 - V0) * (1 - abs(2 * ((along * .5) % 1.0) - 1))
    return (u, v)


def lock(a, count, span=360.0):
    return .5 + .5 * math.cos(2 * math.pi * count * a / span)


# ------------------------------------------------------------------------------------------------------------- mesh

class Builder:
    """Accumulates shells and tubes into one mesh with UVs and material slots (0 hair, 1 tie)."""

    def __init__(self, name):
        self.name, self.bm = name, bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap")
        self.ties = False

    def face(self, verts, coords, mat=0):
        try:
            f = self.bm.faces.new(verts)
        except ValueError:
            return None
        f.smooth, f.material_index = True, mat
        for loop, uv in zip(f.loops, coords):
            loop[self.uv].uv = uv
        if mat:
            self.ties = True
        return f

    def grid(self, outer, inner, uvs, closed, mat=0):
        """A closed shell from row-major grids (rows along the locks, columns across), like hair_beards.build_shell."""
        bm = self.bm
        rows, cols = len(outer), len(outer[0])
        vo = [[bm.verts.new(tuple(p)) for p in row] for row in outer]
        vi = [[bm.verts.new(tuple(p)) for p in row] for row in inner]
        span = cols if closed else cols - 1

        def uv(i, j):
            return uvs[i][j % cols]
        for i in range(rows - 1):
            for j in range(span):
                k = (j + 1) % cols
                a, b, c, d = uv(i, j), uv(i, k), uv(i + 1, k), uv(i + 1, j)
                self.face((vo[i][j], vo[i][k], vo[i + 1][k], vo[i + 1][j]), (a, b, c, d), mat)
                self.face((vi[i + 1][j], vi[i + 1][k], vi[i][k], vi[i][j]), (d, c, b, a), mat)
        edges = []
        for j in range(span):
            k = (j + 1) % cols
            edges.append(((0, j), (0, k), True))
            edges.append(((rows - 1, j), (rows - 1, k), False))
        if not closed:
            for i in range(rows - 1):
                edges.append(((i, 0), (i + 1, 0), False))
                edges.append(((i, cols - 1), (i + 1, cols - 1), True))
        for (i0, j0), (i1, j1), forward in edges:
            quad = (vo[i0][j0], vo[i1][j1], vi[i1][j1], vi[i0][j0])
            coords = (uv(i0, j0), uv(i1, j1), uv(i1, j1), uv(i0, j0))
            if not forward:
                quad, coords = quad[::-1], coords[::-1]
            self.face(quad, coords, mat)

    def tube(self, path, radii, sides=8, mat=0, across=0.0, flat=1.0, period=.12, cap=True, up=None):
        """A tube along `path`; `flat` squashes it across its `up` side (default: the path's own frame)."""
        path = np.asarray(path, float)
        radii = np.broadcast_to(np.asarray(radii, float), len(path))
        t, u, w = frames(path)
        if up is not None:
            up = np.broadcast_to(np.asarray(up, float), path.shape)
            u = unit(up - t * np.sum(up * t, axis=1, keepdims=True))
            w = np.cross(t, u)
        arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
        rings = []
        for i, c in enumerate(path):
            ring = []
            for j in range(sides):
                th = math.tau * j / sides
                ring.append(self.bm.verts.new(tuple(c + (u[i] * math.cos(th) + w[i] * math.sin(th) * flat) * max(radii[i], 1e-4))))
            rings.append(ring)
        for i in range(len(path) - 1):
            for j in range(sides):
                k = (j + 1) % sides
                coords = [strand_uv(across + .5 * j / sides, arc[i] / period), strand_uv(across + .5 * k / sides, arc[i] / period),
                          strand_uv(across + .5 * k / sides, arc[i + 1] / period), strand_uv(across + .5 * j / sides, arc[i + 1] / period)]
                self.face((rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]), coords, mat)
        if cap:
            tip = self.bm.verts.new(tuple(path[-1] + t[-1] * radii[-1] * .5))
            for j in range(sides):
                k = (j + 1) % sides
                self.face((rings[-1][j], rings[-1][k], tip), [strand_uv(across, 1), strand_uv(across + .1, 1), strand_uv(across + .05, 1.05)], mat)
            self.face(rings[0][::-1], [strand_uv(across + .5 * j / sides, 0) for j in range(sides)][::-1], mat)

    def finish(self, materials):
        bm = self.bm
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new(self.name)
        bm.to_mesh(mesh)
        bm.free()
        names = [HAIR, TIE] if self.ties else [HAIR]
        for name in names:
            mesh.materials.append(materials[name])
        obj = bpy.data.objects.new(self.name, mesh)
        obj["hairkit"] = json.dumps({"materials": names})
        return obj


# ------------------------------------------------------------------------------------------------------- hairstyles

class Fit:
    """One head (textured_hair.Head) and the helpers the styles share."""

    def __init__(self, head, female):
        self.h, self.female = head, female
        self.c = head.center

    def d(self, a, e):
        return unit(self.h.direction(np.array(float(a)), np.array(float(e))))

    def cast(self, d):
        try:
            return self.h.cast(unit(d))
        except ValueError:
            return None

    def slerp(self, a, b, f):
        omega = math.acos(float(np.clip(a @ b, -1, 1)))
        if omega < 1e-6:
            return a.copy()
        return unit((math.sin((1 - f) * omega) * a + math.sin(f * omega) * b) / math.sin(omega))

    def hairline_z(self, a):
        return float(self.h.line(abs(((a + 180) % 360) - 180)))


def column(fit, start, a, *, thickness, end_e=-40.0, samples=90, hang=0.0, hem_z=None, fringe_z=None, clear=.0012,
           depth=.012, flare=.0, curl=.0, margin=.004, pull=.0, leave_z=None):
    """One column of locks: a list of (outer, inner) points from `start` (a unit direction) towards azimuth `a`.

    Over the scalp the outer point stands `thickness(s, z)` off it (s: 0 at the start, 1 at the hairline). `hang` (0..1)
    is how far the column falls freely once the head curves away: 0 stops at the hairline (or at `fringe_z` below it,
    lying on the forehead), 1 falls down to `hem_z`, `depth` thick, drawn in towards the nape and neck by `pull` and out
    by `flare` per metre, and curling in at the hem by `curl` metres."""
    h, c = fit.h, fit.c
    end = fit.d(a, end_e)
    line = fit.hairline_z(a)
    pts = []
    widest = -1.0
    scalp_z0 = None
    falls = hang > 0 and fringe_z is None
    for k in range(samples + 1):
        f = k / samples
        dk = fit.slerp(start, end, f)
        hit = fit.cast(dk)
        if hit is None:
            break
        p, n, r = hit
        if scalp_z0 is None:
            scalp_z0 = p[2]
        # s: 0 at the start, 1 at the hairline (by height), beyond it below.
        s = (scalp_z0 - p[2]) / max(scalp_z0 - line, 1e-3)
        t = thickness(min(max(s, 0), 1.3), p[2])
        below = p[2] < line
        if below and fringe_z is not None:
            if p[2] < fringe_z:
                break
            t = t + .004 * smooth(line, line - .03, p[2])
        elif below:
            break
        o = c + dk * (r + clear + t)
        i = c + dk * (r + clear * .5)
        rad = math.hypot(o[0] - c[0], o[1] - c[1])
        if falls and leave_z is not None:
            # A given height to leave the head at (matched across neighbouring columns), or the hairline.
            if p[2] < leave_z and pts:
                break
        elif falls:
            # Falling hair leaves the head where it curves away below the crown (the back of the skull), or at the
            # hairline at the latest.
            if rad >= widest - 1e-5:
                widest = rad
            elif p[2] < c[2] + .035 and pts:
                break
        pts.append((o, i))
    scalp = pts
    fall = []
    if falls and pts:
        top_o, top_i = pts[-1]
        hz = top_o[2] + (hem_z - top_o[2]) * hang if hem_z is not None else top_o[2] - .05
        horizontal = np.array([top_o[0] - c[0], top_o[1] - c[1], 0.0])
        hn = unit(horizontal) if np.linalg.norm(horizontal) > 1e-6 else np.array([0, 1.0, 0])
        z, step = top_o[2], .006
        xy = top_o[:2].copy()
        span = max(top_o[2] - hz, 1e-3)
        while z > hz + 1e-6:
            z = max(hz, z - step)
            drop = top_o[2] - z
            # Gravity draws the hair in towards the nape and the neck by `pull` per metre it falls; the head, the neck
            # and the upper back hold it out.
            o = np.array([xy[0], xy[1], z]) + hn * (flare - pull) * step
            o = h.outside(o, depth + margin)
            if pull <= 0 and (o[:2] - c[:2]) @ hn[:2] < (xy - c[:2]) @ hn[:2]:
                # Without pull it never comes back in: the curtain falls straight past the ear, the jaw and the nape.
                o[:2] = xy
            xy = o[:2].copy()
            shown = o - hn * curl * smooth(.75, 1.0, drop / span)
            # Locks thin towards their tips.
            dep = depth * (1 - .55 * smooth(.55, 1.0, drop / span))
            i = h.outside(shown - hn * dep, margin)
            if (shown - i) @ hn < dep * .35:
                i = shown - hn * dep * .35
            fall.append((shown, i))
    return scalp, fall


def resample_column(pts, rows):
    """`pts` resampled by arc length to rows + 1 points; returns outer, inner and the arc length of each."""
    if len(pts) < 2:
        o = pts[0][0] if pts else np.zeros(3)
        return [o] * (rows + 1), [o] * (rows + 1), [0.0] * (rows + 1), 0.0
    O = np.array([p[0] for p in pts])
    I = np.array([p[1] for p in pts])
    arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(O, axis=0), axis=1))])
    target = np.linspace(0, arc[-1], rows + 1)
    o = np.stack([np.interp(target, arc, O[:, k]) for k in range(3)], axis=1)
    i = np.stack([np.interp(target, arc, I[:, k]) for k in range(3)], axis=1)
    return list(o), list(i), list(target), float(arc[-1])


def mane(b, fit, *, start, thickness, azimuths, closed, rows=16, fall_rows=0, locks=30, ridge=.45, hang=lambda a: 0.0,
         hem=None, fringe=None, depth=lambda a: .012, flare=0.0, curl=0.0, clump=.0, period=.14, mat=0, pull=0.0, smoothing=0):
    """A shell of columns over `azimuths`: start(a) is each column's root direction (a whorl or a part). `rows` rows
    over the scalp, `fall_rows` more down the falling part, so neighbouring columns' rows stay at matching heights."""
    # The lock ridges are sampled by the columns: at least four columns to a lock, or the ridges alias into a
    # thick-thin alternation whose beat folds the shell into ledges. (The texture keeps `locks` across.)
    da = float(np.median(np.abs([wrap(y - x) for x, y in zip(azimuths, azimuths[1:])]))) if len(azimuths) > 1 else 360.0
    ridges = max(1, min(locks, int(360.0 / max(da, 1e-6)) // 4))

    def run(a, leave_z=None):
        crest = lock(a, ridges)
        thick = (lambda s, z, a=a, crest=crest: thickness(a, s, z) * (1 - ridge * (1 - crest)))
        hz = hem(a) - clump * crest ** 2 if hem else None
        fz = fringe(a) - clump * .5 * crest ** 2 if fringe and fringe(a) is not None else None
        return column(fit, start(a), a, thickness=thick, hang=hang(a) if fall_rows else 0.0, hem_z=hz, fringe_z=fz,
                      depth=depth(a) * (1 - ridge * .6 * (1 - crest)), flare=flare(a) if callable(flare) else flare, curl=curl,
                      pull=pull(a) if callable(pull) else pull, leave_z=leave_z)

    leaves = [None] * len(azimuths)
    if fall_rows:
        # Each column leaves the head where the skull curves away under it; smoothed round the ring so neighbouring
        # columns leave at nearly the same height and their rows stay matched (unmatched rows fold the shell).
        natural = []
        for a in azimuths:
            scalp = run(a)[0]
            natural.append(scalp[-1][0][2] if scalp else fit.c[2])
        lv = np.array(natural)
        # Only falling columns take part; the ones that stop at the hairline keep their own line.
        falling = np.array([hang(a) > 0 and not (fringe and fringe(a) is not None) for a in azimuths], float)
        n = len(lv)
        for _ in range(12):
            prev = lv.copy()
            for j in range(n):
                if not falling[j]:
                    continue
                # An open ring's end columns take their one neighbour only, so they twist no more than the rest.
                left = falling[(j - 1) % n] * (closed or j > 0)
                right = falling[(j + 1) % n] * (closed or j < n - 1)
                w = np.array([.25 * left, .5, .25 * right])
                lv[j] = (w @ np.array([prev[(j - 1) % n], prev[j], prev[(j + 1) % n]])) / w.sum()
        leaves = list(lv)
    cols = []
    for a, leave_z in zip(azimuths, leaves):
        scalp, fall = run(a, leave_z)
        so, si, sa, length = resample_column(scalp, rows)
        if fall_rows:
            fo, fi, fa, _ = resample_column(([scalp[-1]] if scalp else []) + fall, fall_rows)
            so, si, sa = so + fo[1:], si + fi[1:], sa + [length + x for x in fa[1:]]
        cols.append((so, si, sa))
    total = rows + fall_rows
    outer = [[cols[j][0][i] for j in range(len(cols))] for i in range(total + 1)]
    inner = [[cols[j][1][i] for j in range(len(cols))] for i in range(total + 1)]
    n = len(azimuths)
    # The falling part, smoothed across the columns (heights kept) so the body's hollows leave no creases, then held
    # outside the body again.
    for grid, margin in ((outer, .008), (inner, .004)):
        for i in range(rows + 1, total + 1):
            row = [np.array(p, float) for p in grid[i]]
            for _ in range(smoothing):
                prev = [p.copy() for p in row]
                for j in range(n):
                    if not closed and j in (0, n - 1):
                        continue
                    left, right = prev[(j - 1) % n], prev[(j + 1) % n]
                    row[j][:2] = .25 * left[:2] + .5 * prev[j][:2] + .25 * right[:2]
            grid[i] = [fit.h.outside(p, margin) for p in row]
    uvs = [[strand_uv(locks * j / n * 2, cols[j][2][i] / period) for j in range(n)] for i in range(total + 1)]
    b.grid(outer, inner, uvs, closed, mat)


def ring(n, lo=-180.0, hi=180.0, closed=True):
    return [lo + (hi - lo) * (j + (.5 if closed else 0)) / (n if closed else n - 1) for j in range(n)]


def whorl(fit, a=180.0, e=78.0):
    d = fit.d(a, e)
    return lambda _: d


def part(fit, side=0.0, front_e=None, back=(180.0, 72.0)):
    """A part line from the front hairline over the top to the crown, `side` degrees to the figure's left (+)."""
    fe = front_e if front_e is not None else math.degrees(math.asin(np.clip((fit.hairline_z(side) + .012 - fit.c[2]) / .1, -1, 1)))
    front = fit.d(side, fe)
    crown = fit.d(*back)

    def start(a):
        return fit.slerp(front, crown, min(1.0, abs(((a - side + 180) % 360) - 180) / 180) ** .9)
    return start


def gathered(b, fit, gather_dir, *, thickness, locks=28, cols=48, rows=12, ridge=.4, keep=None, clear=.0012):
    """A close cap whose locks all run from the hairline (or the line `keep(a)` gives, in metres above it) to
    `gather_dir`: hair drawn back to a tie or a bun. thickness(a, s, z) with s 0 at the gather, 1 at the hairline."""
    h, c = fit.h, fit.c
    given = keep

    def keep(a):
        # Hair drawn back goes over the ear: from the sideburn to behind the ear the cap's edge rises above the ear's
        # top. Locks from the sideburn would otherwise run straight back through the ear and cross the locks that start
        # behind it, folding the cap into a shelf.
        phi = abs(a)
        over = max(0.0, h.ear_top + .008 - float(h.line(a))) * float(smooth(h.ear_front - 30, h.ear_front - 16, phi)) \
            * (1 - float(smooth(h.ear_back + 4, h.ear_back + 14, phi)))
        return max(given(a) if given else 0.0, over)
    # Columns spaced evenly along the hairline itself, not by azimuth: where the line drops steeply behind the ear,
    # columns an even azimuth apart start centimetres apart in height, and the flat quads between them sink into the
    # skull.
    fine = ring(240)
    starts = {}
    for a in fine:
        e = h.edge_elevation(a, keep(a))
        starts[a] = (e, fit.cast(fit.d(a, e))[0])
    line = np.array([starts[a][1] for a in fine] + [starts[fine[0]][1]])
    along = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))])
    unwrapped = np.array(fine + [fine[0] + 360.0])
    azimuths = [wrap(float(np.interp(x, along, unwrapped))) for x in (np.arange(cols) + .5) / cols * along[-1]]
    grid_o, grid_i, arcs = [], [], []
    for j, a in enumerate(azimuths):
        # The lock ridges follow the columns (spaced along the hairline), four or more columns to a lock (see mane).
        crest = lock(j, max(1, min(locks, cols // 4)), cols)
        e0 = h.edge_elevation(a, keep(a))
        d0 = fit.d(a, e0)
        samples = []
        for k in range(48 + 1):
            dk = fit.slerp(d0, gather_dir, k / 48)
            hit = fit.cast(dk)
            if hit is not None:
                samples.append((k, dk, hit[0], hit[2]))
        # A ray passing behind the ear meets the ear, not the skull: drop samples that stand well out from the skull
        # line through their neighbours, so the cap runs over the skull behind the ear instead of bridging out to it.
        # Only samples where the ear is: elsewhere (the forehead) the skull's own radius changes this fast.
        radii = np.array([sample[3] for sample in samples])
        base = np.array([np.min(radii[max(0, i - 7):i + 8]) for i in range(len(radii))])

        def near_ear(p):
            phi = math.degrees(math.atan2(abs(p[0] - c[0]), -(p[1] - c[1])))
            return h.ear_front - 10 < phi < h.ear_back + 25 and h.ear_bottom - .01 < p[2] < h.ear_top + .01
        keep_k = [i for i in range(len(samples)) if radii[i] - base[i] < .006 or not near_ear(samples[i][2])]
        known = np.array([samples[i][0] for i in keep_k], float)
        skull = np.array([radii[i] for i in keep_k])
        pts = []
        for k, dk, p, r in samples:
            r = float(np.interp(k, known, skull)) if len(known) else r
            p = c + dk * r
            s = 1 - k / 48
            t = thickness(a, s, p[2]) * (1 - ridge * (1 - crest))
            pts.append((c + dk * (r + clear + max(t, .0006)), c + dk * (r + clear * .5)))
        o, i, arc, _ = resample_column(pts[::-1], rows)
        grid_o.append(o)
        grid_i.append(i)
        arcs.append(arc)
    outer = [[grid_o[j][r] for j in range(cols)] for r in range(rows + 1)]
    inner = [[grid_i[j][r] for j in range(cols)] for r in range(rows + 1)]
    uvs = [[strand_uv(locks * j / cols * 2, arcs[j][r] / .16) for j in range(cols)] for r in range(rows + 1)]
    b.grid(outer, inner, uvs, True)


def point_on(fit, d, lift):
    p, n, _ = fit.cast(d)
    return p + n * lift, n


def tail_locks(b, fit, root, axis, *, count, length, radius, seed, spread=.006, fan=.5, seg=.02, margin=.006, across=0.0):
    """Locks bundled at `root` falling along `axis` under gravity, outside the body; returns the centre path."""
    rng = RandomState(seed)
    side = unit(np.cross(axis, np.array([0, 0, 1.0]))) if abs(axis[2]) < .95 else np.array([1.0, 0, 0])
    back = unit(np.cross(side, axis))
    paths = []
    for k in range(count):
        ang = (k + .5) / count * math.tau + rng.uniform(-.2, .2)
        off = (math.cos(ang) * side + math.sin(ang) * back) * spread
        start = root + off
        direction = unit(axis + off / max(spread, 1e-6) * fan * .25 + rng.normal(0, .05, 3))
        rope = drape(fit.h, start, direction, length * rng.uniform(.88, 1.04), seg, margin + radius, steps=120, pinned=2)
        path = resample(rope, seg)[0]
        x = np.linspace(0, 1, len(path))
        radii = radius * (1 - .85 * x ** 1.8) + .0006
        b.tube(path, radii, sides=6, across=across + k * .37, flat=.8, period=.12)
        paths.append(path)
    return paths


def tie(b, center, axis, radius, length=.012, sides=12):
    path = np.array([center + axis * (length * f - length / 2) for f in np.linspace(0, 1, 3)])
    b.tube(path, radius, sides=sides, mat=1, cap=True, up=None)


def plait(b, path, radius, *, period=.034, across=0.0, taper=True, normal=None):
    """A three-strand plait along `path` (resampled finely): three tubes crossing in a figure of eight."""
    given = np.asarray(path, float)
    path, length = resample(given, .004)
    t, u, w = frames(path)
    if normal is not None:
        normal = np.asarray(normal, float)
        if normal.ndim == 2 and len(normal) == len(given) and len(given) != len(path):
            # Normals per given point, carried to the resampled points by arc length.
            src = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(given, axis=0), axis=1))])
            dst = np.linspace(0, src[-1], len(path))
            normal = unit(np.stack([np.interp(dst, src, normal[:, k]) for k in range(3)], axis=1))
        normal = np.broadcast_to(normal, path.shape)
        u = unit(normal - t * np.sum(normal * t, axis=1, keepdims=True))
        w = np.cross(t, u)
    arc = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))])
    x = arc / max(arc[-1], 1e-6)
    scale = (1 - .45 * smooth(.75, 1.0, x)) if taper else np.ones_like(x)
    for k in range(3):
        theta = arc / period * math.tau + k * math.tau / 3
        r = radius * scale
        strand = path + w * (r * .62 * np.sin(theta))[:, None] + u * (r * .3 * np.sin(2 * theta))[:, None]
        strand, _ = resample(strand, .0085)
        xs = np.linspace(0, 1, len(strand))
        rs = radius * .56 * ((1 - .45 * smooth(.75, 1.0, xs)) if taper else 1)
        b.tube(strand, rs, sides=5, across=across + k * .33, flat=.78, period=.05)


def coil(b, center, normal, radius, height, turns=2.6, thick=.011, seed=0, across=0.0):
    """A coiled bun: a lock wound round `normal` from the scalp out, each turn smaller and higher."""
    n = unit(normal)
    x = unit(np.cross(n, np.array([0, 0, 1.0]))) if abs(n[2]) < .95 else np.array([1.0, 0, 0])
    y = np.cross(n, x)
    pts = []
    total = turns * math.tau
    for k in range(int(turns * 24) + 1):
        th = k / 24 * math.tau
        f = th / total
        rho = radius * (1 - .78 * f ** 1.1)
        pts.append(center + (x * math.cos(th) + y * math.sin(th)) * rho + n * height * math.sqrt(f))
    pts = np.array(pts)
    radii = thick * (1 - .4 * np.linspace(0, 1, len(pts)) ** 2)
    b.tube(pts, radii, sides=8, across=across, flat=.85, period=.09, up=np.tile(n, (len(pts), 1)))


# Each style: (fit, builder) -> None. Heights come from the head's own landmarks, so both fits share one definition.

def hair_bob(b, fit):
    h = fit.h
    jaw = h.brow - .118

    def thickness(a, s, z):
        return (.006 + .007 * smooth(0, .5, s)) * (.25 + .75 * smooth(0, .12, s))

    def hem(a):
        phi = abs(a)
        # A slight A-line: longest at the jaw in front of the ears, shorter towards the nape.
        return jaw + .02 * smooth(90, 180, phi) - .006 * (1 - smooth(60, 110, phi))
    curtain(b, fit, start=part(fit, side=11), thickness=thickness, front=(62, 54), rows=10, fall_rows=10, locks=28, hem=hem,
            depth=lambda a: .013, flare=lambda a: .08 * float(smooth(56, 84, abs(a))), curl=.012, clump=.007, ridge=.4, smoothing=3)


def wrap(a):
    return ((a + 180) % 360) - 180


def curtain(b, fit, *, start, thickness, front, rows, fall_rows, locks, hem, cap_cols=24, cols=48, **fall):
    """Hair that falls at the sides and back and stops at the hairline over the face, as two shells that overlap at the
    temples: a cap over the front (|azimuth| up to front[0]) ending at the hairline, and a curtain from front[1] round
    the back whose every column falls to `hem`. One shell with a partial fall between them shears its rows into folds."""
    kw = {k: v for k, v in fall.items() if k not in ("pull", "smoothing", "flare", "curl")}
    # The cap thins out over its last columns, so its open ends vanish under the curtain instead of showing a cut face.
    def cap(a, s, z):
        return thickness(a, s, z) * (1 - .85 * float(smooth(front[1], front[0], abs(a))))
    mane(b, fit, start=start, thickness=cap, azimuths=ring(cap_cols, -front[0], front[0], closed=False), closed=False,
         rows=rows, locks=locks, **{k: v for k, v in kw.items() if k in ("ridge", "period", "clump")})
    # Over the scalp the curtain thins out towards its front edge too: its columns start at the part, where a full
    # thickness would end in a cut face over the temple.
    mane(b, fit, start=start, thickness=lambda a, s, z: (thickness(a, s, z) + .0006) * (.2 + .8 * float(smooth(front[1], front[1] + 10, abs(a)))),
         azimuths=[wrap(x) for x in ring(cols, front[1], 360 - front[1], closed=False)], closed=False, rows=rows,
         fall_rows=fall_rows, locks=locks, hang=lambda a: 1.0, hem=hem, **fall)


def hair_flowing(b, fit):
    h = fit.h

    def thickness(a, s, z):
        return (.005 + .006 * smooth(0, .45, s)) * (.25 + .75 * smooth(0, .1, s))

    def hem(a):
        phi = abs(a)
        # Past the shoulders: shortest beside the face, longest down the middle of the back.
        return h.ear_bottom - .13 - .2 * smooth(75, 180, phi) ** 1.3
    # Clear of the face: the hair falls from behind the temples, over the ears.
    curtain(b, fit, start=part(fit), thickness=thickness, front=(78, 70), rows=10, fall_rows=17, locks=30, hem=hem,
            cols=52, depth=lambda a: .014, flare=.0, curl=.004, clump=.025, ridge=.45, period=.18,
            pull=lambda a: .3 * float(smooth(115, 165, abs(a))), smoothing=4)


def hair_pixie(b, fit):
    h = fit.h

    def thickness(a, s, z):
        phi = abs(a)
        top = .004 + .012 * (1 - smooth(.35, 1.0, s)) * (1 - .55 * smooth(60, 150, phi))
        return top * (.2 + .8 * smooth(0, .1, s)) + .002 * (1 - smooth(70, 110, phi)) * smooth(.6, 1.0, s)

    def fringe(a):
        # A side-swept fringe: low over the figure's right brow, lifting to the left temple.
        return h.brow + .03 + .022 * smooth(-30, 40, a) if abs(a) < 42 else None
    mane(b, fit, start=whorl(fit, 150, 74), thickness=thickness, azimuths=ring(60), closed=True, rows=14, locks=26,
         fringe=fringe, clump=.008, ridge=.5, period=.12)


def hair_ponytail(b, fit):
    h = fit.h
    e = 34.0
    gather = fit.d(180, e)
    gathered(b, fit, gather, thickness=lambda a, s, z: (.0042 + .002 * (1 - s)) * (.2 + .8 * smooth(0, .1, 1 - s)))
    root, n = point_on(fit, gather, .011)
    axis = unit(n * .55 + np.array([0, .25, -1.0]))
    tie(b, root + n * .002, n, .0155, length=.014)
    tail_locks(b, fit, root + n * .012, axis, count=10, length=.3, radius=.0145, seed=11, spread=.009, margin=.008)


def hair_bun(b, fit):
    h = fit.h
    # Low on the back of the head, but above the line the hair crosses over the ears, so the locks from above the ears
    # sweep up and back to it instead of running along that line.
    e = math.degrees(math.asin(np.clip((h.ear_top + .024 - fit.c[2]) / .1, -1, 1)))
    gather = fit.d(180, e)
    gathered(b, fit, gather, thickness=lambda a, s, z: (.004 + .0025 * (1 - s)) * (.2 + .8 * smooth(0, .1, 1 - s)))
    root, n = point_on(fit, gather, .002)
    coil(b, root, unit(n + np.array([0, 0, .2])), .03, .05, turns=2.3, thick=.0165, seed=5)


def hair_braid(b, fit):
    h = fit.h
    e = math.degrees(math.asin(np.clip((h.ear_bottom + .01 - fit.c[2]) / .1, -1, 1)))
    gather = fit.d(180, e)
    # Gathered low at the nape, the locks from the front spread far apart over the crown: more columns keep the cap
    # closed there.
    gathered(b, fit, gather, thickness=lambda a, s, z: (.0042 + .002 * (1 - s)) * (.2 + .8 * smooth(0, .1, 1 - s)), cols=80)
    root, n = point_on(fit, gather, .01)
    rope = drape(h, root, unit(n * .4 + np.array([0, .15, -1.0])), .36, .02, .02, steps=140, pinned=2)
    plait(b, rope, .016, period=.045)
    end = rope[-1]
    t = unit(rope[-1] - rope[-2])
    tie(b, end - t * .004, t, .0085, length=.01, sides=10)
    tail_locks(b, fit, end + t * .002, t, count=4, length=.05, radius=.0055, seed=3, spread=.003, seg=.01, margin=.004)


def hair_topknot(b, fit):
    h = fit.h
    under = h.ear_top + .028

    def close(a, s, z):
        return .0016 * (.3 + .7 * smooth(0, .1, s))
    # The shaved sides and back: a close crop over the whole scalp. Its locks are short, so the strand texture runs
    # long along them (a short period tiles it into a weave).
    mane(b, fit, start=whorl(fit, 180, 80), thickness=lambda a, s, z: close(a, 1 - s, z), azimuths=ring(48), closed=True,
         rows=9, locks=20, ridge=.25, period=.3)
    knot = fit.d(180, 64)

    def keep(a):
        # The undercut line: the hairline over the forehead, rising smoothly over the temples to a level line above
        # the ears and round the back.
        return max(0.0, under - fit.hairline_z(a)) * float(smooth(28, 75, abs(a)))
    # The top hair, from the undercut line (the hairline in front), drawn back to the knot.
    gathered(b, fit, knot, thickness=lambda a, s, z: (.0035 + .003 * (1 - s)) * (.3 + .7 * smooth(0, .08, 1 - s)),
             keep=keep, locks=24, cols=64, rows=14)
    # The knot: the gathered hair bound at the crown and wound into a tight bun sitting on the tie.
    root, n = point_on(fit, knot, .006)
    tie(b, root + n * .003, n, .0105, length=.01)
    coil(b, root + n * .005, unit(n + np.array([0, .08, .25])), .024, .03, turns=2.4, thick=.0125, seed=8)


def hair_crown_braid(b, fit):
    h = fit.h
    # Everything combed back first, then a plait round the head like a band.
    cap = .0045
    gathered(b, fit, fit.d(180, 30), thickness=lambda a, s, z: (cap - .0007 + .0015 * (1 - s)) * (.2 + .8 * smooth(0, .1, 1 - s)), cols=64)
    # A band lying on the head like a hairband: just behind the front hairline, above the ears, round the back of the
    # skull above the nape. Its elevation changes gently with azimuth, so the band never climbs the crown where the
    # skull turns horizontal.
    e_front, e_side, e_back = h.edge_elevation(0, .016), h.edge_elevation(90, .024), h.edge_elevation(180, .05)
    radius = .0118
    # The plait's centre stands over the cap by about half its height, so its underside presses into the cap.
    lift = cap + radius * .42
    coarse = []
    for k in range(144):
        a = -180 + 360 * k / 144
        phi = abs(a)
        e = e_front + (e_side - e_front) * float(smooth(0, 90, phi)) if phi <= 90 else e_side + (e_back - e_side) * float(smooth(90, 180, phi))
        coarse.append(fit.cast(fit.d(a, e))[0])
    coarse.append(coarse[0])
    fine, _ = resample(np.array(coarse), .004)
    # Every resampled point projected back onto the scalp along its own ray, so the band follows the skull's curve
    # between the coarse samples and its normals match the points they frame.
    path, normals = [], []
    for p in fine:
        q, n, _ = fit.cast(unit(p - fit.c))
        path.append(q + n * lift)
        normals.append(n)
    plait(b, np.array(path), radius, period=.036, taper=False, normal=np.array(normals))


NEW_HAIR = {
    "hair.bob": hair_bob,
    "hair.flowing": hair_flowing,
    "hair.pixie": hair_pixie,
    "hair.ponytail": hair_ponytail,
    "hair.bun": hair_bun,
    "hair.braid": hair_braid,
    "hair.topknot": hair_topknot,
    "hair.crown-braid": hair_crown_braid,
}


# ----------------------------------------------------------------------------------------------------- facial hair

def beard_grid(head, spec, theta=None, hem_fn=None, top_fn=None, rows=16):
    """hair_beards.beard over an azimuth range `theta` (default the symmetric reach), with optional hem and top
    functions of |azimuth| / reach in place of the spec's ramps."""
    reach = spec["reach"]
    lo, hi = theta if theta else (-reach, reach)
    cols = max(6, int((hi - lo) / 3.6))
    thetas = [lo + (hi - lo) * j / cols for j in range(cols + 1)]
    hem_low = min(spec["hem"][0], spec.get("hem_min", spec["hem"][0]))
    zs = [hem_low - spec["clump"] - .02 + .003 * k for k in range(int((1.725 - hem_low + spec["clump"] + .02) / .003) + 1)]
    columns = []
    for az in thetas:
        hv = Vector((math.sin(math.radians(az)), -math.cos(math.radians(az)), 0))
        columns.append((hv, [head.radial(Vector((0, HB["CENTRE"].y, z)), hv) for z in zs]))
    grid_o, grid_i, uvs = [], [], []
    span = hi - lo
    for i in range(rows + 1):
        v = i / rows
        o_row, i_row, uv_row = [], [], []
        for j, az in enumerate(thetas):
            k = min(1.0, abs(az) / reach)
            crest = lock(az - lo, spec["locks"], span)
            hem = hem_fn(k, az) if hem_fn else spec["hem"][0] + (spec["hem"][1] - spec["hem"][0]) * k ** .7
            hem -= spec["clump"] * crest ** 2 * (1 - .6 * k)
            top = top_fn(k, az) if top_fn else spec["top"][0] + (spec["top"][1] - spec["top"][0]) * k ** 1.6
            z = hem + (top - hem) * v
            hv, skin = columns[j]
            if theta:
                edge = 1 - .8 * (1 - float(smooth(0, .15, min(az - lo, hi - az) / max(span, 1))))
            else:
                edge = 1 - .8 * float(smooth(.85, 1.0, k))
            depth = spec["depth"] * (1 - HB["smooth"]((v - .5) / .5) * .93) * edge
            depth *= 1 - .45 * (1 - crest)
            # A close crop thins out to the skin at its hem too, instead of ending in a cut edge.
            depth *= 1 - spec.get("hem_taper", 0.0) * (1 - float(smooth(0, .3, v)))
            radii = [s + .0012 + depth for s in skin]
            for n in range(len(zs) - 2, -1, -1):
                radii[n] = max(radii[n], radii[n + 1] - spec["slope"] * (zs[n + 1] - zs[n]))
            r = HB["interp"](z, zs, radii)
            s = HB["interp"](z, zs, skin)
            inner = max(s + .0006, r - max(depth, .02 * (1 - HB["smooth"]((v - .3) / .3))))
            base = Vector((0, HB["CENTRE"].y, z))
            o_row.append(np.array(base + hv * r))
            i_row.append(np.array(base + hv * min(inner, r - .0004)))
            uv_row.append(strand_uv(spec["locks"] * (az - lo) / span / 2 + .25, v))
        grid_o.append(o_row)
        grid_i.append(i_row)
        uvs.append(uv_row)
    return grid_o, grid_i, uvs


def moustache_grid(head, spec, rows=8, cols=26, lift=None):
    o, i, uv, _ = HB["moustache"](head, spec, cols=cols, rows=rows)
    o = [[np.array(p) for p in row] for row in o]
    i = [[np.array(p) for p in row] for row in i]
    if lift:
        for grid in (o, i):
            for row in grid:
                for j, p in enumerate(row):
                    az = -spec["reach"] + 2 * spec["reach"] * j / cols
                    p[2] += lift(abs(az) / spec["reach"])
    return o, i, [[strand_uv(u * 4, v) for (u, v) in row] for row in uv]


def smoothstep(a, b, x):
    return float(smooth(a, b, x))


def beard_stubble(b, head):
    # A close shadow: on the skin from the jaw's lower edge up the cheeks to the sideburns, thinning out at every edge,
    # and over the upper lip. The jaw line, not a hanging hem, is its lower edge, so it never stands off under the chin.
    spec = {"reach": 85, "top": (1.6, 1.69), "hem": (1.556, 1.606), "depth": .0019, "slope": 8.0, "clump": .001, "locks": 18,
            "hem_taper": .7}
    b.grid(*beard_grid(head, spec, hem_fn=lambda k, az: jaw(head, az) - .002 + .01 * smoothstep(.85, 1.0, k)), False)
    b.grid(*moustache_grid(head, {"reach": 40, "rows": (1.622, 1.643), "droop": .01, "depth": .0018, "clump": .001, "locks": 8}), False)


JAWS = {}


def jaw(head, az):
    """The height of the jaw's lower edge at azimuth `az`: the chin's underside, measured in front where the skin falls
    away under it, rising along the jawbone to the angle of the jaw below the ear."""
    if "chin" not in JAWS:
        hv = Vector((0, -1, 0))
        ref = head.radial(Vector((0, HB["CENTRE"].y, 1.6)), hv)
        z = 1.6
        while z > 1.5 and head.radial(Vector((0, HB["CENTRE"].y, z)), hv) > ref - .014:
            z -= .001
        JAWS["chin"] = z
    chin = JAWS["chin"]
    return chin + (1.606 - chin) * min(1.0, abs(az) / 88) ** 1.7


def beard_chinstrap(b, head):
    spec = {"reach": 85, "top": (1.6, 1.7), "hem": (1.55, 1.6), "depth": .0055, "slope": 6.0, "clump": .003, "locks": 16}

    def hem(k, az):
        return jaw(head, az) - .003 + .05 * smoothstep(.82, 1.0, k)

    def top(k, az):
        # A strap about two centimetres wide along the jaw, up the sideburn at the ears.
        return jaw(head, az) + .02 + .05 * smoothstep(.75, 1.0, k) ** 1.5
    b.grid(*beard_grid(head, spec, hem_fn=hem, top_fn=top), False)


def beard_mutton_chops(b, head):
    spec = {"reach": 96, "top": (1.6, 1.705), "hem": (1.57, 1.6), "depth": .0085, "slope": 5.0, "clump": .006, "locks": 6,
            "hem_taper": .35}
    # In front of the ears (their front edge is about 91 degrees round), never over them.
    for lo, hi in ((-87, -40), (40, 87)):
        b.grid(*beard_grid(head, spec, theta=(lo, hi), hem_fn=lambda k, az: jaw(head, az) - .004 + .03 * smoothstep(.8, 1.0, k),
                           top_fn=lambda k, az: 1.632 + .074 * k ** 1.4), False)


def beard_van_dyke(b, head):
    spec = {"reach": 24, "top": (1.6, 1.6), "hem": (1.52, 1.55), "depth": .0095, "slope": .6, "clump": .008, "locks": 3}
    b.grid(*beard_grid(head, spec, hem_fn=lambda k, az: 1.527 + .034 * k ** 1.3, top_fn=lambda k, az: 1.602 - .012 * k), False)
    b.grid(*moustache_grid(head, {"reach": 44, "rows": (1.618, 1.645), "droop": -.004, "depth": .0068, "clump": .004, "locks": 5},
                           lift=lambda k: .008 * k ** 3), False)


def beard_handlebar(b, head):
    o, i, uv = moustache_grid(head, {"reach": 50, "rows": (1.617, 1.645), "droop": .0, "depth": .0085, "clump": .003, "locks": 6},
                              lift=lambda k: .012 * k ** 3)
    b.grid(o, i, uv, False)
    # Waxed ends curling up and out.
    for side in (-1, 1):
        j = 1 if side < 0 else -2
        tip = (np.array(o[3][j], float) + np.array(i[3][j], float)) / 2
        path = []
        for t in np.linspace(0, 1, 14):
            # Out past the cheek, then a tight curl upwards and back in.
            ang = t * 1.6 * math.pi
            path.append(tip + np.array([side * (.016 * t + .009 * math.sin(ang)), -.004 * t, .012 * (1 - math.cos(ang)) * (.4 + .6 * t)]))
        b.tube(np.array(path), np.linspace(.0055, .0014, 14), sides=7, across=.2 * side)


def beard_horseshoe(b, head):
    o, i, uv = moustache_grid(head, {"reach": 34, "rows": (1.62, 1.647), "droop": .006, "depth": .0085, "clump": .003, "locks": 5})
    b.grid(o, i, uv, False)
    spec = {"reach": 40, "top": (1.63, 1.63), "hem": (1.538, 1.538), "depth": .0085, "slope": 4.0, "clump": .004, "locks": 2,
            "hem_taper": .3}
    # Bars down either side of the mouth to the jaw line, hugging the chin rather than hanging past it.
    for lo, hi in ((-38, -25), (25, 38)):
        b.grid(*beard_grid(head, spec, theta=(lo, hi), rows=18, hem_fn=lambda k, az: jaw(head, az) - .006, top_fn=lambda k, az: 1.632), False)


def beard_braided(b, head):
    spec = {"reach": 96, "top": (1.6, 1.7), "hem": (1.5, 1.6), "depth": .015, "slope": .26, "clump": .016, "locks": 8}
    b.grid(*beard_grid(head, spec), False)
    b.grid(*moustache_grid(head, {"reach": 46, "rows": (1.61, 1.646), "droop": .03, "depth": .008, "clump": .007, "locks": 6}), False)
    top = np.array([0, -.118, 1.53])
    path = np.array([top + np.array([0, -.012 * f * f, -.16 * f]) for f in np.linspace(0, 1, 24)])
    plait(b, path, .0135, period=.036)
    t = unit(path[-1] - path[-2])
    tie(b, path[-1] - t * .003, t, .0075, length=.01, sides=10)
    tip = path[-1]
    for k, dx in enumerate((-.004, 0, .004)):
        lock_path = np.array([tip + np.array([dx * (1 + f), -.002 * f, -.035 * f]) for f in np.linspace(0, 1, 8)])
        b.tube(lock_path, np.linspace(.0045, .0008, 8), sides=6, across=k * .3)


def beard_forked(b, head):
    spec = {"reach": 96, "top": (1.6, 1.7), "hem": (1.4, 1.58), "hem_min": 1.39, "depth": .017, "slope": .3, "clump": .02, "locks": 10}

    def hem(k, az):
        # The long beard's hem with two points either side of the chin and a notch between them.
        base = 1.39 + .19 * k ** .7
        return base + .055 * math.exp(-(az / 7) ** 2) - .012 * math.exp(-((abs(az) - 13) / 6) ** 2)
    b.grid(*beard_grid(head, spec, hem_fn=hem), False)
    b.grid(*moustache_grid(head, {"reach": 46, "rows": (1.61, 1.646), "droop": .035, "depth": .009, "clump": .008, "locks": 6}), False)


NEW_BEARDS = {
    "beard.stubble": beard_stubble,
    "beard.chinstrap": beard_chinstrap,
    "beard.mutton-chops": beard_mutton_chops,
    "beard.van-dyke": beard_van_dyke,
    "beard.handlebar": beard_handlebar,
    "beard.horseshoe": beard_horseshoe,
    "beard.braided": beard_braided,
    "beard.forked": beard_forked,
}


# ---------------------------------------------------------------------------------------------------------- driver

def placeholder(name, color):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    shader = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = color
    shader.inputs["Roughness"].default_value = .6
    m.diffuse_color = color
    return m


def reference(blend):
    """The kit's existing pieces from `blend`, for side-by-side previews (male fit)."""
    with bpy.data.libraries.load(blend, link=False) as (source, target):
        target.collections = [n for n in ("hair.kit.hair", "hair.kit.beards") if n in source.collections]
    out = []
    for coll in target.collections:
        for o in sorted(coll.all_objects, key=lambda o: o.name):
            if not o.name.endswith(".female") and (o.name in ("hair.balding", "hair.receding", "hair.swept", "hair.tied") or o.name.startswith("beard.")) \
                    and o.name not in NEW_HAIR and o.name not in NEW_BEARDS:
                for slot in o.material_slots:
                    if slot.material:
                        slot.material.diffuse_color = (.2, .12, .06, 1)
                o.name = "ref." + o.name
                out.append(o)
    return out


def build_all(male_gltf, female_gltf, only=None):
    """Imports both bodies and builds every new piece; returns (pieces by collection, imported body objects)."""
    materials = {HAIR: placeholder(HAIR, (.2, .12, .06, 1)), TIE: placeholder(TIE, (.06, .03, .015, 1))}
    out = {"hair.kit.hair": [], "hair.kit.hair.female": [], "hair.kit.beards": []}
    imported = {}
    for fit_name, path in (("male", male_gltf), ("female", female_gltf)):
        new, body, brows = TH["import_body"](path, path[:-5] + ".bin")
        imported[fit_name] = new
        for o in new:
            if o.type == "ARMATURE":
                o.data.pose_position = "REST"
        bpy.context.view_layer.update()
        fit = Fit(TH["Head"](body, brows), fit_name == "female")
        for name, style in NEW_HAIR.items():
            if only and name not in only:
                continue
            b = Builder(name if fit_name == "male" else f"{name}.female")
            style(b, fit)
            out["hair.kit.hair" if fit_name == "male" else "hair.kit.hair.female"].append(b.finish(materials))
        if fit_name == "male":
            head = HB["Head"](body)
            for name, make in NEW_BEARDS.items():
                if only and name not in only:
                    continue
                b = Builder(name)
                make(b, head)
                out["hair.kit.beards"].append(b.finish(materials))
    return out, imported


def preview(out_dir, pieces, imported):
    """Quick Workbench tiles (front, side, back, three-quarter) of each piece on its head, listed in tiles.json."""
    os.makedirs(out_dir, exist_ok=True)
    scene = bpy.context.scene
    for coll in pieces.values():
        for o in coll:
            scene.collection.objects.link(o)
    try:
        scene.render.engine = "BLENDER_WORKBENCH"
    except TypeError:
        pass
    scene.display.shading.light = "STUDIO"
    scene.display.shading.color_type = "MATERIAL"
    scene.render.resolution_x, scene.render.resolution_y = 260, 300
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam.data.lens = 85
    bodies = imported
    tiles = []
    views = [(0, 0), (90, 0), (180, 0), (35, 12)]
    order = [(o, "male") for o in pieces["hair.kit.hair"]] + [(o, "female") for o in pieces["hair.kit.hair.female"]] + [(o, "male") for o in pieces["hair.kit.beards"]]
    for obj, fit in order:
        for coll in pieces.values():
            for o in coll:
                o.hide_render = o is not obj
        for name, objs in bodies.items():
            for o in objs:
                o.hide_render = name != fit or o.type != "MESH"
        top = 1.72 if fit == "male" else 1.67
        base = obj.name.removeprefix("ref.")
        long = base.startswith(("hair.flowing", "hair.braid", "hair.ponytail", "beard.braided", "beard.forked", "beard.long"))
        z = top - (.12 if long else .03)
        dist = 1.25 if long else .85
        if base.startswith("beard."):
            z, dist = (1.6, .62) if not long else (1.56, .8)
        row = []
        for az, el in views:
            a, e = math.radians(az), math.radians(el)
            target = Vector((0, .01, z))
            cam.location = target + Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * dist
            cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
            path = os.path.join(out_dir, f"{obj.name}_{az}.png")
            scene.render.filepath = path
            bpy.ops.render.render(write_still=True)
            row.append(path)
        tiles.append((obj.name, row))
    with open(os.path.join(out_dir, "tiles.json"), "w") as f:
        json.dump({"size": [scene.render.resolution_x, scene.render.resolution_y], "tiles": tiles}, f)


def write(blend, pieces):
    """Writes the pieces into `blend`'s collections, replacing pieces of the same names; no third-party data."""
    staging = os.path.join(tempfile.mkdtemp(), "pieces.blend")
    objects = [o for coll in pieces.values() for o in coll]
    groups = {name: [o.name for o in coll] for name, coll in pieces.items()}
    bpy.data.libraries.write(staging, set(objects), fake_user=False)
    bpy.ops.wm.open_mainfile(filepath=blend)
    kept = {m.name: m for m in bpy.data.materials}
    for names in groups.values():
        for name in names:
            old = bpy.data.objects.get(name)
            if old is not None:
                mesh = old.data
                bpy.data.objects.remove(old, do_unlink=True)
                if mesh.users == 0:
                    bpy.data.meshes.remove(mesh)
    with bpy.data.libraries.load(staging, link=False) as (source, target):
        target.objects = [n for names in groups.values() for n in names]
    for coll_name, names in groups.items():
        coll = bpy.data.collections.get(coll_name)
        if coll is None:
            coll = bpy.data.collections.new(coll_name)
            bpy.context.scene.collection.children.link(coll)
        for name in names:
            obj = bpy.data.objects[name]
            obj.use_fake_user = False
            coll.objects.link(obj)
            for slot, material in enumerate(obj.data.materials):
                base = material.name.split(".0")[0] if material else None
                for wanted in (HAIR, TIE):
                    if base == wanted and wanted in kept and material is not kept[wanted]:
                        obj.data.materials[slot] = kept[wanted]
    for material in list(bpy.data.materials):
        if material.users == 0 and material.name not in kept:
            bpy.data.materials.remove(material)
    bpy.ops.wm.save_mainfile(filepath=blend, compress=True)


def main():
    argv = sys.argv[sys.argv.index("--") + 1:]
    male, female, mode, target = argv[:4]
    only = set(argv[4].split(",")) if len(argv) > 4 else None
    bpy.ops.wm.read_factory_settings(use_empty=True)
    pieces, imported = build_all(male, female, only)
    for coll in pieces.values():
        for o in coll:
            print(f"{o.name}: {len(o.data.vertices)} vertices, {sum(len(p.vertices) - 2 for p in o.data.polygons)} triangles")
    if mode == "--preview":
        if os.environ.get("HAIR_KIT_REFERENCE"):
            pieces["hair.kit.beards"] = reference(os.environ["HAIR_KIT_REFERENCE"]) + pieces["hair.kit.beards"]
        preview(target, pieces, imported)
    elif mode == "--write":
        write(target, pieces)
    else:
        raise SystemExit("mode must be --preview or --write")


if __name__ == "__main__":
    main()
