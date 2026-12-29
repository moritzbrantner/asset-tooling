"""What the Raid Defense settlement is made of (docs/raid-settlement.md): beams, logs, boards, shingles and stones as low-poly
toys, with a colour per face, rounded edges in the normals and soft shade in the vertex colours.

``raid_settlement.py`` declares this file as its Python input ``shapes``.

Everything is written in glTF's frame: metres, +Y up, a front looks along +Z, +X to the right of who looks at it from the
front. A ``Shape`` collects *parts*. A part is one beam, one shingle, one stone: what can break off. ``hurt`` breaks a share
of the loose parts and blackens the rest, so a damaged building is the same building.

There is no randomness: ``wobble`` turns names and numbers into the small differences between neighbours.
"""
import math

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

UP = np.array((0.0, 1.0, 0.0))


def v(*p):
    return np.array(p, float)


def unit(a):
    a = np.asarray(a, float)
    n = np.linalg.norm(a)
    return a / n if n > 1e-9 else a


def turn(axis, degrees):
    """A 3x3 turn about ``x``, ``y``, ``z`` or a vector."""
    axis = {"x": (1, 0, 0), "y": (0, 1, 0), "z": (0, 0, 1)}.get(axis, axis) if isinstance(axis, str) else axis
    return np.array(Matrix.Rotation(math.radians(degrees), 3, Vector(axis)))


def wobble(*key):
    """A number from -1 to 1 that is always the same for the same key."""
    h = 2166136261
    for part in key:
        for byte in str(part).encode():
            h = ((h ^ byte) * 16777619) & 0xFFFFFFFF
    h ^= h >> 16
    h = (h * 0x85EBCA6B) & 0xFFFFFFFF
    h ^= h >> 13
    h = (h * 0xC2B2AE35) & 0xFFFFFFFF
    h ^= h >> 16
    return h / 0xFFFFFFFF * 2 - 1


def linear(value):
    """0xRRGGBB to linear light."""
    c = np.array([((value >> s) & 255) / 255 for s in (16, 8, 0)])
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


class Part:
    """One piece of material: points with a normal each, triangles with a colour each corner."""

    def __init__(self, loose, name):
        self.points, self.normals, self.colours, self.triangles = [], [], [], []
        self.loose, self.name, self.glow = loose, name, 0.0
        # Without shade of its own, so that neighbouring cells go on without a seam.
        self.flat = False


class Shape:
    def __init__(self, name):
        self.name = name
        self.parts = []
        self.frame = np.eye(4)
        self.loose = False
        self.vary = 0.07

    # -- placing

    def at(self, origin=(0, 0, 0), rotation=None, scale=1.0):
        """What follows is drawn in this frame, until the next call."""
        self.frame = np.eye(4)
        self.frame[:3, :3] = (np.eye(3) if rotation is None else rotation) * scale
        self.frame[:3, 3] = origin
        return self

    def part(self, colour, loose=None, glow=0.0, vary=None):
        """Starts a part and returns it with its colour, a little off its neighbours'."""
        part = Part(self.loose if loose is None else loose, f"{self.name}:{len(self.parts)}")
        part.glow = glow
        self.parts.append(part)
        share = self.vary if vary is None else vary
        return part, linear(colour) * (1 + (0 if glow else share) * 1.6 * wobble(part.name, "tone"))

    def put(self, part, points, normals, colour, faces):
        """Adds points in the present frame. ``colour`` is one for all or one per point."""
        base = len(part.points)
        turned = self.frame[:3, :3]
        colours = np.broadcast_to(np.asarray(colour, float), (len(points), 3))
        for p, n, c in zip(points, normals, colours):
            part.points.append(turned @ np.asarray(p, float) + self.frame[:3, 3])
            part.normals.append(unit(turned @ np.asarray(n, float)))
            part.colours.append(np.array(c))
        for face in faces:
            for k in range(1, len(face) - 1):
                part.triangles.append((base + face[0], base + face[k], base + face[k + 1]))

    # -- shapes

    def box(self, centre, size, colour, rotation=None, bevel=0.0, taper=(1.0, 1.0), loose=None, glow=0.0, skip="", top=None):
        """A beam or a block. With a ``bevel`` its edges are cut and catch the light, though it has no more points.
        ``taper`` narrows its top along x and z. ``skip`` names faces nobody sees: any of ``x X y Y z Z`` (small is minus)."""
        part, c = self.part(colour, loose, glow)
        turned = np.eye(3) if rotation is None else rotation
        half = np.asarray(size, float) / 2
        b = min(bevel, half.min() * 0.7)
        points, normals, colours, ids = [], [], [], {}
        for axis in range(3):
            for side in (-1, 1):
                if "xXyYzZ"[axis * 2 + (side > 0)] in skip and not b:
                    continue
                normal = np.zeros(3)
                normal[axis] = side
                for corner in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                    p = np.zeros(3)
                    p[axis] = side * half[axis]
                    others = [i for i in range(3) if i != axis]
                    signs = np.zeros(3)
                    signs[axis] = side
                    for i, s in zip(others, corner):
                        p[i] = s * (half[i] - b)
                        signs[i] = s
                    if p[1] > 0:
                        p[0] *= taper[0]
                        p[2] *= taper[1]
                    ids[axis, tuple(signs)] = len(points)
                    points.append(np.asarray(centre) + turned @ p)
                    normals.append(turned @ normal)
                    colours.append(linear(top) if top is not None and axis == 1 and side > 0 else c)
        faces = []

        def face(corners):
            # Outward, whichever way round they came.
            p = [points[i] for i in corners]
            middle = sum(p) / len(p) - np.asarray(centre)
            across = np.cross(p[1] - p[0], p[2] - p[0])
            faces.append(corners if across @ middle > 0 else corners[::-1])
        for axis in range(3):
            for side in (-1, 1):
                if "xXyYzZ"[axis * 2 + (side > 0)] in skip:
                    continue
                key = [k for k in ids if k[0] == axis and k[1][axis] == side]
                face([ids[k] for k in key])
        if b:
            for a in range(3):
                for bb in range(a + 1, 3):
                    c_ = 3 - a - bb
                    for sa in (-1, 1):
                        for sb in (-1, 1):
                            if any("xXyYzZ"[k * 2 + (s > 0)] in skip for k, s in ((a, sa), (bb, sb))):
                                continue
                            s1, s2 = np.zeros(3), np.zeros(3)
                            s1[a], s1[bb], s1[c_] = sa, sb, -1
                            s2[a], s2[bb], s2[c_] = sa, sb, 1
                            face([ids[a, tuple(s1)], ids[a, tuple(s2)], ids[bb, tuple(s2)], ids[bb, tuple(s1)]])
            for signs in np.ndindex(2, 2, 2):
                s = tuple(np.array(signs) * 2.0 - 1)
                if any("xXyYzZ"[k * 2 + (s[k] > 0)] in skip for k in range(3)):
                    continue
                face([ids[0, s], ids[1, s], ids[2, s]])
        self.put(part, points, normals, colours, faces)
        return part

    def rod(self, start, end, radius, colour, sides=6, ends=None, caps=(True, True), loose=None, glow=0.0, start_turn=0.0):
        """A log, a post or a shaft. ``radius`` may be a pair, ``ends`` is the colour of the cut wood."""
        part, c = self.part(colour, loose, glow)
        cut = c if ends is None else linear(ends)
        start, end = np.asarray(start, float), np.asarray(end, float)
        r0, r1 = (radius, radius) if np.isscalar(radius) else radius
        along = unit(end - start)
        side = unit(np.cross(along, v(0, 0, 1) if abs(along[2]) < 0.9 else v(1, 0, 0)))
        other = np.cross(along, side)
        slope = (r0 - r1) / max(1e-6, np.linalg.norm(end - start))
        points, normals, faces = [], [], []
        for i in range(sides):
            t = math.tau * (i + start_turn) / sides
            d = side * math.cos(t) + other * math.sin(t)
            points += [start + d * r0, end + d * r1]
            normals += [d + along * slope] * 2
        for i in range(sides):
            j = (i + 1) % sides
            faces.append([2 * i, 2 * j, 2 * j + 1, 2 * i + 1])
        self.put(part, points, normals, c, faces)
        for k, (centre, sign) in enumerate(((start, -1), (end, 1))):
            r = (r0, r1)[k]
            if caps[k] and r > 1e-4:
                ring = [points[2 * i + k] for i in range(sides)]
                self.put(part, ring, [along * sign] * sides, cut, [list(range(sides))[::-1] if sign < 0 else list(range(sides))])
        return part

    def lathe(self, profile, colour, sides=10, origin=(0, 0, 0), loose=None, glow=0.0, soft=True, colours=None, cap=True, start=0.0):
        """Turns (radius, height) pairs about Y. ``colours`` gives each band its own. Hard-edged between bands with
        ``soft=False``."""
        part, c = self.part(colour, loose, glow)
        o = np.asarray(origin, float)
        for k in range(len(profile) - 1):
            (r0, y0), (r1, y1) = profile[k], profile[k + 1]
            tone = c if colours is None else linear(colours[k]) * (1 + self.vary * wobble(part.name, k))
            points, normals, faces = [], [], []
            for i in range(sides):
                t = math.tau * (i + start) / sides
                d = v(math.cos(t), 0, math.sin(t))
                n = unit(d * (y1 - y0) + UP * (r0 - r1)) if abs(y1 - y0) + abs(r0 - r1) > 1e-9 else UP
                if not soft:
                    n = n
                points += [o + d * r0 + UP * y0, o + d * r1 + UP * y1]
                normals += [n, n]
            for i in range(sides):
                j = (i + 1) % sides
                a, b, e, f = 2 * i, 2 * j, 2 * j + 1, 2 * i + 1
                if r1 < 1e-5:
                    faces.append([a, f, b])
                elif r0 < 1e-5:
                    faces.append([a, f, e])
                else:
                    faces.append([a, f, e, b])
            self.put(part, points, normals, tone, faces)
        if cap and profile[-1][0] > 1e-5:
            r, y = profile[-1]
            ring = [o + v(math.cos(math.tau * (i + start) / sides) * r, y, math.sin(math.tau * (i + start) / sides) * r) for i in range(sides)]
            tone = c if colours is None else linear(colours[-1])
            self.put(part, ring, [UP] * sides, tone, [list(range(sides))[::-1]])
        return part

    def ball(self, centre, radius, colour, sides=7, rows=4, loose=None, glow=0.0, dent=0.0):
        """A round stone or a puff; ``dent`` makes it uneven."""
        part, c = self.part(colour, loose, glow)
        r = np.broadcast_to(np.asarray(radius, float), (3,))
        points, normals, faces = [], [], []
        for k in range(rows + 1):
            t = math.pi * k / rows
            for i in range(1 if k in (0, rows) else sides):
                a = math.tau * (i + 0.5 * (k % 2)) / sides
                d = v(math.sin(t) * math.cos(a), math.cos(t), math.sin(t) * math.sin(a))
                points.append(np.asarray(centre) + d * r * (1 + dent * wobble(part.name, k, i)))
                normals.append(d / r)
        def index(k, i):
            return 0 if k == 0 else 1 + (rows - 1) * sides if k == rows else 1 + (k - 1) * sides + i % sides
        for k in range(rows):
            for i in range(sides):
                a, b, e, f = index(k, i), index(k, i + 1), index(k + 1, i + 1), index(k + 1, i)
                corners = list(dict.fromkeys([a, b, e, f]))
                if len(corners) < 3:
                    continue
                p = [points[q] for q in corners]
                across = np.cross(p[1] - p[0], p[2] - p[0])
                faces.append(corners if across @ (sum(p) / len(p) - np.asarray(centre)) > 0 else corners[::-1])
        self.put(part, points, normals, c, faces)
        return part

    def slab(self, outline, thickness, colour, origin=(0, 0, 0), rotation=None, loose=None, glow=0.0, edge=None):
        """A board of any outline in its XY plane, ``thickness`` along Z."""
        part, c = self.part(colour, loose, glow)
        turned = np.eye(3) if rotation is None else rotation
        o = np.asarray(origin, float)
        p = [np.array((x, y, 0.0)) for x, y in outline]
        if sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(p, p[1:] + p[:1])) < 0:
            p = p[::-1]
        n = len(p)
        for sign in (1, -1):
            shift = v(0, 0, sign * thickness / 2)
            self.put(part, [o + turned @ (q + shift) for q in p], [turned @ v(0, 0, sign)] * n, c, [list(range(n)) if sign > 0 else list(range(n))[::-1]])
        rim = c if edge is None else linear(edge)
        for i in range(n):
            a, b = p[i], p[(i + 1) % n]
            out = unit(np.cross(b - a, v(0, 0, 1)))
            shift = v(0, 0, thickness / 2)
            self.put(part, [o + turned @ q for q in (a - shift, b - shift, b + shift, a + shift)], [turned @ out] * 4, rim, [[0, 1, 2, 3]])
        return part

    # -- what a settlement is built of

    def boards(self, low, high, count, colour, axis="x", gap=0.006, bevel=0.0, loose=True, skip=""):
        """Boards side by side that fill the box from ``low`` to ``high``, laid out along ``axis``."""
        low, high = np.asarray(low, float), np.asarray(high, float)
        k = "xyz".index(axis)
        step = (high[k] - low[k]) / count
        for i in range(count):
            a, b = low.copy(), high.copy()
            a[k], b[k] = low[k] + step * i + gap / 2, low[k] + step * (i + 1) - gap / 2
            grow = 0.012 * wobble(self.name, len(self.parts), "length")
            longest = max((j for j in range(3) if j != k), key=lambda j: high[j] - low[j])
            if longest != 1:
                a[longest] -= grow
                b[longest] += grow
            self.box((a + b) / 2, b - a, colour, bevel=bevel, loose=loose, skip=skip)

    def roof(self, width, depth, eaves, ridge, colour, courses=4, tiles=4, thick=0.035, over=0.06, ridge_colour=None, gable=None, wall=None):
        """A gable roof whose ridge runs along X. ``width`` and ``depth`` are the walls'; the courses overlap from the eaves up.
        ``gable`` boards the two ends in that colour, ``wall`` is how far in they stand."""
        half = depth / 2 + over
        rise = ridge - eaves
        slope = math.hypot(half, rise)
        low = eaves - over * rise / (depth / 2 + over)
        for side in (1, -1):
            down = unit(v(0, -(ridge - low), side * half))
            out = unit(v(0, half, side * (ridge - low)))
            length = math.hypot(half, ridge - low)
            step = length / courses
            for course in range(courses):
                shift = 0.5 if course % 2 else 0.0
                span = width + 2 * over
                edges = [0.0] + [(i + shift) / tiles for i in range(1 if shift == 0 else 0, tiles + 1) if 0 < (i + shift) / tiles < 1] + [1.0]
                for e0, e1 in zip(edges, edges[1:]):
                    x0, x1 = (e0 - 0.5) * span + 0.004, (e1 - 0.5) * span - 0.004
                    lift = thick * (1.0 + 0.35 * wobble(self.name, side, course, e0, "lift"))
                    top = v(0, ridge, 0) + down * (length - step * (course + 1))
                    foot = v(0, ridge, 0) + down * (length - step * course)
                    part, c = self.part(colour)
                    a, b = top + out * thick * 0.25, foot + out * lift
                    back = foot + out * 0.0
                    p = [v(x0, 0, 0) + a, v(x1, 0, 0) + a, v(x1, 0, 0) + b, v(x0, 0, 0) + b]
                    order = [0, 3, 2, 1] if side > 0 else [0, 1, 2, 3]
                    shade = [c * 0.9, c * 0.9, c * 1.08, c * 1.08]
                    self.put(part, p, [out] * 4, shade, [order])
                    lip = [v(x0, 0, 0) + b, v(x1, 0, 0) + b, v(x1, 0, 0) + back, v(x0, 0, 0) + back]
                    self.put(part, lip, [down] * 4, c * 0.85, [[0, 3, 2, 1] if side > 0 else [0, 1, 2, 3]])
                    for x, s in ((x0, -1), (x1, 1)):
                        if e0 == 0.0 and s < 0 or e1 == 1.0 and s > 0:
                            q = [v(x, 0, 0) + a, v(x, 0, 0) + b, v(x, 0, 0) + back, v(x, 0, 0) + top]
                            flip = (s > 0) == (side > 0)
                            self.put(part, q, [v(s, 0, 0)] * 4, c * 0.8, [[0, 1, 2, 3][::-1] if flip else [0, 1, 2, 3]])
            # What one sees from below.
            part, c = self.part(0x5B3F29, loose=False)
            x0, x1 = -width / 2 - over + 0.01, width / 2 + over - 0.01
            q = [v(x0, ridge - 0.01, 0), v(x1, ridge - 0.01, 0), v(x1, low - 0.005, side * half), v(x0, low - 0.005, side * half)]
            self.put(part, q, [-out] * 4, c, [[0, 1, 2, 3] if side > 0 else [0, 3, 2, 1]])
            self.put(part, q, [out] * 4, linear(0x2C201A), [[0, 3, 2, 1] if side > 0 else [0, 1, 2, 3]])
        self.rod((-width / 2 - over - 0.02, ridge + thick * 0.4, 0), (width / 2 + over + 0.02, ridge + thick * 0.4, 0), thick * 1.1, ridge_colour or colour, 6, loose=False)
        if gable is not None:
            inset = width / 2 - (wall or 0.0)
            for s in (1, -1):
                part, c = self.part(gable, loose=False)
                q = [v(s * inset, eaves - 0.02, depth / 2), v(s * inset, eaves - 0.02, -depth / 2), v(s * inset, ridge - 0.02, 0)]
                self.put(part, q, [v(s, 0, 0)] * 3, c, [[0, 1, 2] if s > 0 else [0, 2, 1]])

    def hip(self, half, eaves, peak, colour, courses=4, sides=4, thick=0.03, tip=0xE0B13E, start=0.5):
        """A pointed roof on ``sides`` sides, course over course, with a knob. ``half`` is the distance to a side."""
        radius = half / math.cos(math.pi / sides)
        for course in range(courses):
            t0, t1 = course / courses, (course + 1) / courses
            y0, y1 = eaves + (peak - eaves) * t0, eaves + (peak - eaves) * t1
            r0, r1 = radius * (1 - t0) + thick, radius * (1 - t1) + thick * 0.2
            for i in range(sides):
                a0, a1 = (math.tau * (i + start + k) / sides for k in (0, 1))
                part, c = self.part(colour)
                d0, d1 = v(math.cos(a0), 0, math.sin(a0)), v(math.cos(a1), 0, math.sin(a1))
                out = unit(unit(d0 + d1) * (peak - eaves) + UP * half)
                p = [d0 * r0 + UP * y0, d1 * r0 + UP * y0, d1 * r1 + UP * y1, d0 * r1 + UP * y1]
                self.put(part, p, [out] * 4, [c * 1.08, c * 1.08, c * 0.9, c * 0.9], [[0, 3, 2, 1]])
                inner = [d0 * (r0 - thick) + UP * (y0 - thick * 0.6), d1 * (r0 - thick) + UP * (y0 - thick * 0.6)]
                self.put(part, [p[0], p[1], inner[1], inner[0]], [unit(d0 + d1) * 0.6 - UP * 0.8] * 4, c * 0.75, [[0, 1, 2, 3]])
        part, c = self.part(0x5B3F29, loose=False)
        ring = [v(math.cos(math.tau * (i + start) / sides), 0, math.sin(math.tau * (i + start) / sides)) * radius + UP * eaves for i in range(sides)]
        self.put(part, ring, [-UP] * sides, c, [list(range(sides))])
        dark = linear(0x2C201A)
        for i in range(sides):
            a, b = ring[i] * (0.97, 1, 0.97), ring[(i + 1) % sides] * (0.97, 1, 0.97)
            self.put(part, [a, b, v(0, peak - 0.03, 0)], [unit(a + b)] * 3, dark, [[0, 2, 1]])
        if tip is not None:
            self.lathe([(0.0, peak - 0.03), (0.035, peak + 0.01), (0.0, peak + 0.07)], tip, 6, loose=False, cap=False)

    def masonry(self, half, low, high, colour, courses=4, sides=8, taper=0.92, joint=0x6F6A62, start=0.5, bevel=0.012):
        """A round or square foot of dressed stones, one ring over the other, set half a stone off."""
        radius = half / math.cos(math.pi / sides) if sides <= 6 else half
        step = (high - low) / courses
        for course in range(courses):
            y0, y1 = low + step * course, low + step * (course + 1)
            r0 = radius * (1 + (taper - 1) * course / courses)
            r1 = radius * (1 + (taper - 1) * (course + 1) / courses)
            for i in range(sides):
                if sides <= 6:
                    a0, a1 = (math.tau * (i + start + k) / sides for k in (0, 1))
                    d0, d1 = v(math.cos(a0), 0, math.sin(a0)), v(math.cos(a1), 0, math.sin(a1))
                    cuts = [0, 0.5, 1] if course % 2 else [0, 0.28, 0.72, 1]
                    spans = [(d0 + (d1 - d0) * a, d0 + (d1 - d0) * b) for a, b in zip(cuts, cuts[1:])]
                else:
                    a0, a1 = (math.tau * (i + start + 0.5 * (course % 2) + k) / sides for k in (0, 1))
                    spans = [(v(math.cos(a0), 0, math.sin(a0)), v(math.cos(a1), 0, math.sin(a1)))]
                for e0, e1 in spans:
                    out = unit(e0 + e1) if sides > 6 else unit(np.cross(UP, e1 - e0)) * (1 if np.cross(UP, e1 - e0) @ (e0 + e1) > 0 else -1)
                    part, c = self.part(colour, vary=0.1)
                    bulge = out * (0.012 + 0.008 * wobble(part.name, "bulge"))
                    along = unit(e1 - e0)
                    b = bevel
                    p = [e0 * r0 + UP * (y0 + b) + along * b, e1 * r0 + UP * (y0 + b) - along * b, e1 * r1 + UP * (y1 - b) - along * b, e0 * r1 + UP * (y1 - b) + along * b]
                    q = [e0 * r0 + UP * y0, e1 * r0 + UP * y0, e1 * r1 + UP * y1, e0 * r1 + UP * y1]
                    face = [x + bulge for x in p]
                    self.put(part, face, [out - along * 0.35 - UP * 0.25, out + along * 0.35 - UP * 0.25, out + along * 0.35 + UP * 0.35, out - along * 0.35 + UP * 0.35], c, [[0, 3, 2, 1]])
                    dark = linear(joint)
                    self.put(part, [*face, *q], [out - along, out + along, out + along, out - along] * 2, [c * 0.92] * 4 + [dark] * 4,
                             [[4, 0, 1, 5], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]])

    def flag(self, root, length, height, colour, second, tail=0.35):
        """Cloth that flies along +X from its pole, waved, with a cut end and a stripe along its middle."""
        part, c = self.part(colour, loose=False)
        columns = 5
        rows = (0.5, 0.15, -0.15, -0.5)
        for band in range(3):
            tone = linear(second) if band == 1 else c
            points, normals, faces = [], [], []
            for i in range(columns):
                t = i / (columns - 1)
                z = 0.15 * length * math.sin(t * 5.2) * t
                slope = math.cos(t * 5.2) * 0.5 * t
                for y in rows[band:band + 2]:
                    x = t * length - (tail * length * (1 - abs(y) * 2) if i == columns - 1 else 0)
                    points.append(np.asarray(root, float) + v(x, y * height * (1 - 0.15 * t), z))
                    normals.append(unit(v(-slope, 0.15, 1)))
            for i in range(columns - 1):
                faces.append([i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2])
            self.put(part, points, normals, tone, faces)
            self.put(part, points, [-n for n in normals], tone * 0.85, [f[::-1] for f in faces])

    # -- damage

    def hurt(self, share=0.28, soot=0.8):
        """The same building after a fight: three burnt wounds in its sides and roof, loose parts gone or hanging round them, and
        soot on the rest."""
        everything = np.array([p for part in self.parts for p in part.points])
        top = everything[:, 1].max()
        wide = min(1.5, np.percentile(np.abs(everything[:, [0, 2]]), 90))
        wounds = [v(math.cos(a) * wide * 0.85, top * y, math.sin(a) * wide * 0.85) for a, y in
                  ((0.9 + 0.35 * wobble(self.name, "front"), 0.78), (-0.35 + 0.3 * wobble(self.name, "side"), 0.5), (2.3 + 0.4 * wobble(self.name, "left"), 0.62))]
        reach = 0.62 * max(wide / 0.45, 1.0) ** 0.6
        kept = []
        for part in self.parts:
            points = np.array(part.points)
            middle = points.mean(axis=0)
            near = max(0.0, 1 - min(np.linalg.norm(middle - w) for w in wounds) / reach)
            chance = (wobble(part.name, "fate") + 1) / 2
            if part.loose and chance < share * (0.2 + 2.6 * near):
                continue
            if part.loose and chance < share * (0.7 + 4.0 * near):
                spin = turn(unit(v(wobble(part.name, 1), 0.3, wobble(part.name, 2))), 24 * wobble(part.name, "spin"))
                points = (points - middle) @ spin.T + middle - UP * 0.03
                points[:, 1] = np.maximum(points[:, 1], -0.02)
                part.points = list(points)
                part.normals = [spin @ n for n in part.normals]
            if part.glow:
                part.glow = 0.0
                part.colours = [linear(0x241C18)] * len(part.colours)
            grime = 0.2 + 0.14 * wobble(part.name, "soot")
            for i, p in enumerate(points):
                burn = max(grime, soot * min(1.0, 1.7 * max(0.0, 1 - min(np.linalg.norm(p - w) for w in wounds) / reach)))
                part.colours[i] = part.colours[i] * (1 - burn) + linear(0x241B17) * burn
            kept.append(part)
        self.parts = kept
        return self

    # -- to Blender

    def object(self, collection, material, ground=True, shade=0.85, rays=40):
        """One mesh with normals, shaded vertex colours and the glow in the colours' alpha."""
        points, normals, colours, glow, flat, triangles = [], [], [], [], [], []
        for part in self.parts:
            base = len(points)
            points += part.points
            normals += part.normals
            colours += part.colours
            glow += [part.glow] * len(part.points)
            flat += [part.flat] * len(part.points)
            triangles += [tuple(base + i for i in t) for t in part.triangles]
        points, normals, colours = np.array(points), np.array(normals), np.array(colours)
        # Leave out what has no size.
        def area(t):
            a, b, c = points[list(t)]
            return np.linalg.norm(np.cross(b - a, c - a))
        triangles = [t for t in triangles if area(t) > 1e-9]
        light = np.where(flat, 0.93, occlusion(points, normals, triangles, ground, rays))
        shaded = colours * (1 - shade * (1 - light))[:, None]
        # Creases turn warm and deep, not grey.
        shaded = shaded * (1 + (1 - light)[:, None] * np.array((0.10, -0.02, -0.06)))
        lit = np.array(glow)[:, None]
        shaded = np.clip(shaded * (1 - lit) + colours * lit, 0, 1)
        mesh = bpy.data.meshes.new(self.name)
        mesh.from_pydata([(p[0], -p[2], p[1]) for p in points.tolist()], [], triangles)
        mesh.polygons.foreach_set("use_smooth", [True] * len(triangles))
        mesh.normals_split_custom_set_from_vertices([(n[0], -n[2], n[1]) for n in normals.tolist()])
        layer = mesh.color_attributes.new("Color", "FLOAT_COLOR", "POINT")
        layer.data.foreach_set("color", np.concatenate([shaded, 1 - lit], axis=1).ravel().tolist())
        mesh.materials.append(material)
        obj = bpy.data.objects.new(self.name, mesh)
        collection.objects.link(obj)
        return obj


def directions(count):
    """Evenly spread directions of the upper half, more of them near the pole."""
    out = []
    for i in range(count):
        r = math.sqrt((i + 0.5) / count)
        a = i * math.pi * (3 - math.sqrt(5))
        out.append((r * math.cos(a), r * math.sin(a), math.sqrt(max(0.0, 1 - r * r))))
    return out


def occlusion(points, normals, triangles, ground, rays, reach=0.55):
    """How much of the sky each point sees, 0.3 to 1, with the ground below it."""
    tree = BVHTree.FromPolygons([Vector(p) for p in points.tolist()], [list(t) for t in triangles])
    middles = np.zeros_like(points)
    counts = np.zeros(len(points))
    for t in triangles:
        centre = points[list(t)].mean(axis=0)
        for i in t:
            middles[i] += centre
            counts[i] += 1
    middles = np.where(counts[:, None] > 0, middles / np.maximum(counts, 1)[:, None], points)
    around = directions(rays)
    out = np.ones(len(points))
    known = {}
    for i, (p, n) in enumerate(zip(points, normals)):
        key = (*np.round(p, 4), *np.round(n, 2), *np.round(middles[i], 2))
        if key in known:
            out[i] = known[key]
            continue
        n = unit(n)
        side = unit(np.cross(n, v(0, 1, 0) if abs(n[1]) < 0.9 else v(1, 0, 0)))
        other = np.cross(n, side)
        # A corner lies on its neighbours' faces: look from a little inside the face.
        start = p + (middles[i] - p) * 0.12 + n * 0.006
        open_ = 0.0
        for x, y, z in around:
            d = side * x + other * y + n * z
            hit = tree.ray_cast(Vector(start), Vector(d), reach)[3]
            far = reach if hit is None else hit
            if ground and d[1] < -1e-6:
                far = min(far, max(0.0, start[1]) / -d[1])
            open_ += min(1.0, far / reach) ** 0.7
        known[key] = out[i] = 0.3 + 0.7 * open_ / rays
    return out
