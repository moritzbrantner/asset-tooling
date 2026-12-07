"""Textured equipment (#969): the class two-handers, the leaf spear, the arrow and the Arcanist's tome, an original
scripted recipe with painted textures.

One run builds one level of one item (``{schemaVersion: 1, item, level}``, level 0 to 3) for the pinned Blender script
backend. Every item keeps the frames, roles and size of the factor-only piece it replaces (held_items.py, weapon.py's
``book.tome``, archery.py's ``arrow``), so the humanoid sockets, the clips' two-hand contacts and the measured strike
capsules (src/combat-clip-checks.ts) still fit:

- the great sword, great axe, great hammer and maul ride ``hand_r.weapon``: the grip frame is the centre of the right
  hand's contact, the business end along +Y, edges and striking faces toward +X, flats facing +-Z, and ``grip.offhand``
  0.22 m below the grip;
- the leaf spear rides ``hand_r.staff``: the shaft along +Y, its foot 0.8 m below the grip, ``grip.offhand`` 0.45 m up;
- the tome rides ``hand_l.shield``: the grip frame is the middle of the back cover, the spine along +Y, the book toward
  +Z;
- the arrow's origin is its nock, the shaft running toward +Z to the head.

Construction: hafts and grips are lathed, blades and axe or hammer heads are bevelled plates and lofted sections, so
edges catch the light; every part has its own UV island. The islands of one item share one atlas, packed at one texel
density, and each island is painted procedurally from its part's material and coordinates in metres: wood grain along a
haft, a helical leather wrap, forged iron with hammer marks, rust and worn edges, steel with scratches and honed edges,
tooled leather, brass with patina, page edges and feather barbs. The paint writes a base colour (sRGB), a
metallic-roughness map (glTF: G roughness, B metallic) and a tangent-space normal map from the painted height. Material
names stay the old palette's, each sampling the shared atlas, so a consumer that recolours by name still finds them.

Levels of detail: ``level`` 1 to 3 use fewer segments and drop small parts (rivets, risers, bands), with the same frames
and the same atlas: every part registers its island at every level, and the layout always comes from level 0, so all
levels of an item embed the same image bytes.

Geometry is built from explicit vertex lists and triangulated here, in a fixed order; the noise is a hashed lattice
noise with fixed seeds. There is no randomness, and a rebuild is byte-identical.
"""
import hashlib
import math
import os
import tempfile
from contextlib import contextmanager

import bpy
import numpy as np
from mathutils import Matrix, Vector, geometry

RECIPE = "textured-equipment-v1"
FOOT = 0.8
SHARP_ANGLE = math.radians(35)
PAD = 4
SEGMENTS = (1.0, 0.6, 0.4, 0.3)
LEVELS = 4
# The palette's names; the textures carry the colour, so each factor is white (the atlas is the material).
MATERIALS = ("steel", "iron", "leather", "wood", "wood.ash", "horn", "string", "feather", "cover", "parchment", "gold")


# ---------------------------------------------------------------- geometry

class Builder:
    """Vertices in glTF axes under a transform stack; triangles with a material, a UV island and per-corner island
    coordinates in metres."""

    def __init__(self, level):
        self.level = level
        self.verts, self.tris, self.islands = [], [], []
        self.m = Matrix.Identity(4)

    @contextmanager
    def at(self, matrix):
        old = self.m
        self.m = old @ matrix
        try:
            yield
        finally:
            self.m = old

    def seg(self, n, low=3):
        return max(low, int(round(n * SEGMENTS[self.level])))

    def thin(self, points, counts):
        """``points`` thinned to ``counts[level]`` (the last repeats) evenly spaced ones, the ends kept (None keeps all)."""
        count = counts[min(self.level, len(counts) - 1)]
        if count is None or count >= len(points):
            return list(points)
        return [points[round(k * (len(points) - 1) / (count - 1))] for k in range(count)]

    def draws(self, levels):
        return levels[0] <= self.level <= levels[1]

    def island(self, mat, w, h, kind, **params):
        self.islands.append({"mat": mat, "w": max(w, 0.004), "h": max(h, 0.004), "kind": kind, "params": params})
        return len(self.islands) - 1

    def add(self, point):
        self.verts.append(self.m @ Vector(point))
        return len(self.verts) - 1

    def poly(self, index, uvs, mat, island):
        if len(index) == 3:
            self.tris.append((index, uvs, mat, island))
            return
        if len(index) == 4:
            for t in ((0, 1, 2), (0, 2, 3)):
                self.tris.append(([index[i] for i in t], [uvs[i] for i in t], mat, island))
            return
        pts = [self.verts[i] for i in index]
        normal = Vector()
        for a, c in zip(pts, pts[1:] + pts[:1]):
            normal += Vector(((a.y - c.y) * (a.z + c.z), (a.z - c.z) * (a.x + c.x), (a.x - c.x) * (a.y + c.y)))
        for t in geometry.tessellate_polygon([pts]):
            if (pts[t[1]] - pts[t[0]]).cross(pts[t[2]] - pts[t[0]]).dot(normal) < 0:
                t = (t[0], t[2], t[1])
            self.tris.append(([index[i] for i in t], [uvs[i] for i in t], mat, island))

    def cap_frame(self, ring, flip):
        """A 2D frame for a cap: its plane's normal from the ring (Newell), the local +X (else the first point) as the
        cap's first axis; ``flip`` mirrors it so a bottom cap reads the right way round."""
        pts = [Vector(p) for p in ring]
        normal = Vector()
        for a, c in zip(pts, pts[1:] + pts[:1]):
            normal += Vector(((a.y - c.y) * (a.z + c.z), (a.z - c.z) * (a.x + c.x), (a.x - c.x) * (a.y + c.y)))
        normal = normal.normalized() if normal.length > 1e-12 else Vector((0, 0, 1))
        axis = Vector((1, 0, 0)) - normal * normal.x
        if axis.length < 1e-6:
            axis = Vector((0, 1, 0)) - normal * normal.y
        axis.normalize()
        other = normal.cross(axis)
        if flip:
            other = -other
        coords = [(p.dot(axis), p.dot(other)) for p in pts]
        lo = (min(c[0] for c in coords), min(c[1] for c in coords))
        hi = (max(c[0] for c in coords), max(c[1] for c in coords))
        return [(c[0] - lo[0], c[1] - lo[1]) for c in coords], hi[0] - lo[0], hi[1] - lo[1]

    def loft(self, rings, mat, kind, caps=(True, True), levels=(0, LEVELS - 1), cap_kind=None, cap_params=None, low_caps=None, **params):
        """Closed rings (lists of local points of equal length, or single apex points) along their travel direction,
        each wound so that ring point = A cos(a) + B sin(a) with A x B the travel direction; quads between neighbours,
        caps at open ends. The island runs around the rings (u, the longest ring's perimeter) and along them (v, the
        mean distance between neighbouring rings)."""
        def perimeter(ring):
            return sum((Vector(a) - Vector(c)).length for a, c in zip(ring, ring[1:] + ring[:1])) if len(ring) > 1 else 0.0

        def gap(lo, hi):
            if len(lo) == 1 or len(hi) == 1:
                one, many = (lo, hi) if len(lo) == 1 else (hi, lo)
                centre = sum((Vector(p) for p in many), Vector()) / len(many)
                return (Vector(one[0]) - centre).length
            return sum((Vector(a) - Vector(c)).length for a, c in zip(lo, hi)) / len(lo)

        # Wind every ring so its normal follows the travel (ring = A cos + B sin with A x B along it).
        first = next(r for r in rings if len(r) > 1)
        normal = Vector()
        for a, c in zip(first, first[1:] + first[:1]):
            a, c = Vector(a), Vector(c)
            normal += Vector(((a.y - c.y) * (a.z + c.z), (a.z - c.z) * (a.x + c.x), (a.x - c.x) * (a.y + c.y)))
        centres = [sum((Vector(p) for p in r), Vector()) / len(r) for r in rings]
        if normal.dot(centres[-1] - centres[0]) < 0:
            rings = [list(reversed(r)) if len(r) > 1 else r for r in rings]
        width = max(perimeter(r) for r in rings)
        vs = [0.0]
        for lo, hi in zip(rings, rings[1:]):
            vs.append(vs[-1] + gap(lo, hi))
        island = self.island(mat, width, vs[-1], kind, wrap=True, **params)
        cap_islands = []
        for end, ring in ((0, rings[0]), (1, rings[-1])):
            if caps[end] and len(ring) > 1:
                coords, cw, ch = self.cap_frame(ring, end == 0)
                cap_islands.append((end, coords, self.island(mat, cw, ch, cap_kind or kind, cap=True, poly=coords, **(cap_params or params))))
        if not self.draws(levels):
            return

        def us(ring):
            if len(ring) == 1:
                return None
            total, out = perimeter(ring), [0.0]
            for a, c in zip(ring, ring[1:] + ring[:1]):
                out.append(out[-1] + (Vector(a) - Vector(c)).length)
            return [width * x / total for x in out]

        index = [[self.add(p) for p in ring] for ring in rings]
        ucoords = [us(ring) for ring in rings]
        for k in range(len(rings) - 1):
            lo, hi, ulo, uhi, v0, v1 = index[k], index[k + 1], ucoords[k], ucoords[k + 1], vs[k], vs[k + 1]
            if len(lo) == 1:
                n = len(hi)
                for s in range(n):
                    self.poly([lo[0], hi[(s + 1) % n], hi[s]], [((uhi[s] + uhi[s + 1]) / 2, v0), (uhi[s + 1], v1), (uhi[s], v1)], mat, island)
            elif len(hi) == 1:
                n = len(lo)
                for s in range(n):
                    self.poly([lo[s], lo[(s + 1) % n], hi[0]], [(ulo[s], v0), (ulo[s + 1], v0), ((ulo[s] + ulo[s + 1]) / 2, v1)], mat, island)
            else:
                n = len(lo)
                for s in range(n):
                    self.poly([lo[s], lo[(s + 1) % n], hi[(s + 1) % n], hi[s]],
                              [(ulo[s], v0), (ulo[s + 1], v0), (uhi[s + 1], v1), (uhi[s], v1)], mat, island)
        drawn = caps if self.level == 0 or low_caps is None else low_caps
        for end, coords, cap in cap_islands:
            if not drawn[end]:
                continue
            loop = index[0 if end == 0 else -1]
            if end == 0:
                self.poly(list(reversed(loop)), list(reversed(coords)), mat, cap)
            else:
                self.poly(loop, coords, mat, cap)

    def lathe(self, profile, n, mat, kind, phase=0.0, squash=(1.0, 1.0), **options):
        """A solid of revolution about +Y from ``profile`` [(y, r)], bottom to top; r = 0 is a pole. The radius grows
        by pi / (n sin(pi / n)), so the polygon's mean width is the circle's whatever ``n`` a level uses."""
        rings = []
        grow = math.pi / (n * math.sin(math.pi / n))
        profile = [(y, r * grow) for y, r in profile]
        for y, r in profile:
            if r <= 1e-9:
                rings.append([(0.0, y, 0.0)])
            else:
                rings.append([(squash[0] * r * math.cos(phase + 2 * math.pi * s / n), y, -squash[1] * r * math.sin(phase + 2 * math.pi * s / n))
                              for s in range(n)])
        self.loft(rings, mat, kind, **options)

    def sweep(self, path, radii, n, mat, kind, phase=0.0, up=(0, 0, 1), **options):
        """Rings of ``radii`` around a polyline ``path`` (local points), in a frame that keeps ``up`` as its second
        axis where it can."""
        rings = []
        for k, (p, r) in enumerate(zip(path, radii)):
            p = Vector(p)
            a = Vector(path[min(k + 1, len(path) - 1)]) - Vector(path[max(k - 1, 0)])
            t = a.normalized()
            side = Vector(up).cross(t)
            if side.length < 1e-6:
                side = Vector((1, 0, 0)).cross(t)
            side.normalize()
            b = t.cross(side)
            if r <= 1e-9:
                rings.append([tuple(p)])
            else:
                # ring = A cos + B sin with A x B = t: A = side, B = t x side.
                rings.append([tuple(p + r * (side * math.cos(phase + 2 * math.pi * s / n) + b * math.sin(phase + 2 * math.pi * s / n))) for s in range(n)])
        self.loft(rings, mat, kind, **options)

    def slab(self, outline, mat, kind, thick=0.004, bevel=0.003, edge=0.0008, polish=None, rim=True, **options):
        """A bevelled plate in the local XY plane from a counter-clockwise ``outline``, faces toward +-Z: an edge band
        of half-thickness ``edge`` on the outline, a bevel of width ``bevel`` up to the inset faces at half-thickness
        ``thick`` (a number, or a function of the outline point). ``polish`` picks the outline points whose edges are
        honed (a function of the point). Below level 0 the plate is a plain prism of the same outline and thickness;
        with ``edge`` 0 the bevels meet in a sharp edge on the outline."""
        n = len(outline)
        if self.level >= 1:
            bevel, edge = 0.0, 0.0
        inset = []
        for i in range(n):
            p, a, c = Vector(outline[i]), Vector(outline[i - 1]), Vector(outline[(i + 1) % n])
            d0, d1 = (p - a).normalized(), (c - p).normalized()
            n0, n1 = Vector((-d0.y, d0.x)), Vector((-d1.y, d1.x))
            mid = n0 + n1
            scale = bevel / max(0.35, math.sqrt(max(0.0, (1 + n0.dot(n1)) / 2))) if mid.length > 1e-9 else bevel
            mid = mid.normalized() if mid.length > 1e-9 else n0
            inset.append(p + mid * min(scale, 2.5 * bevel))
        t = (lambda x, y: thick) if not callable(thick) else thick
        back = [(q.x, q.y, -t(q.x, q.y)) for q in inset]
        front = [(q.x, q.y, t(q.x, q.y)) for q in inset]
        rings = [back]
        if edge > 0:
            rings += [[(x, y, -edge) for x, y in outline], [(x, y, edge) for x, y in outline]]
        elif bevel > 0:
            rings.append([(x, y, 0.0) for x, y in outline])
        rings.append(front)
        if not rim:
            # A card: the outline alone, drawn from both sides (a feather vane).
            rings = [[(x, y, 0.0) for x, y in outline]]
        segments = []
        if polish:
            for i in range(n):
                a, c = outline[i], outline[(i + 1) % n]
                if polish(*a) and polish(*c):
                    segments.append((a, c))
        self.loft(rings, mat, kind, polish=segments, outline=[tuple(p) for p in outline], **options)

    def box(self, lo, hi, mat, kind, bevel=0.004, **options):
        """A chamfered box: a slab from a rectangle with cut corners, its faces at z lo..hi."""
        c = bevel
        (x0, y0, z0), (x1, y1, z1) = lo, hi
        outline = [(x0 + c, y0), (x1 - c, y0), (x1, y0 + c), (x1, y1 - c), (x1 - c, y1), (x0 + c, y1), (x0, y1 - c), (x0, y0 + c)]
        if self.level >= 2:
            outline = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        with self.at(Matrix.Translation((0, 0, (z0 + z1) / 2))):
            self.slab(outline, mat, kind, thick=(z1 - z0) / 2, bevel=c, edge=max(0.0005, (z1 - z0) / 2 - c), **options)

    def ball(self, centre, radius, mat, kind, n=8, rows=4, **options):
        profile = [(-radius, 0)] + [(-radius * math.cos(math.pi * k / rows), radius * math.sin(math.pi * k / rows)) for k in range(1, rows)] + [(radius, 0)]
        with self.at(Matrix.Translation(centre)):
            self.lathe(profile, n, mat, kind, **options)


def rot(axis, degrees):
    return Matrix.Rotation(math.radians(degrees), 4, axis)


def T(x, y, z):
    return Matrix.Translation((x, y, z))


def mirror_x(outline):
    """The outline mirrored across x = 0, still counter-clockwise."""
    return [(-x, y) for x, y in reversed(outline)]


def smooth_curve(points, steps):
    """A Catmull-Rom curve through ``points`` [(x, y)], ``steps`` segments between each pair (end points kept)."""
    out = []
    pts = [points[0]] + list(points) + [points[-1]]
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = (Vector(p) for p in pts[i - 1:i + 3])
        for s in range(steps):
            t = s / steps
            q = 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3)
            out.append((q.x, q.y))
    out.append(tuple(points[-1]))
    return out


# ---------------------------------------------------------------- shared parts
# Levels: every part names what each level keeps (``pick``) or the levels that draw it (``levels``); a part always
# registers its UV island, so the atlas is the same at every level.

def pick(b, *values):
    """The value for this builder's level: one per level 0..3 (the last repeats)."""
    return values[min(b.level, len(values) - 1)]


def haft_sides(b):
    """A haft's sides at each level: 10, then 8 from level 1, so its thin silhouette stays put from level to level."""
    return pick(b, 10, 8)


def wrap(b, y0, y1, r, pitch, mat="leather", levels=(0, 1), sides=None):
    """A helical leather wrap over a haft or grip from y0 to y1, bevelled down to the haft at both ends (level 0)."""
    profile = [(y0, r - 0.0025), (y0 + 0.003, r), (y1 - 0.003, r), (y1, r - 0.0025)] if b.level == 0 else [(y0, r), (y1, r)]
    b.lathe(profile, sides or haft_sides(b), mat, "wrap", caps=(False, False), pitch=pitch, levels=levels)


def haft_wood(b, y0, y1, r0, r1, mat="wood", tone="oak", levels=(0, 1), sides=None):
    b.lathe([(y0, r0), (y1, r1)], sides or haft_sides(b), mat, "wood", caps=(False, False), tone=tone, levels=levels)


def far_haft(b, profile, zones, mat="wood", levels=(2, LEVELS - 1), sides=None):
    """A far level's haft: one lathe along ``profile`` [(y, r)] (eight sides, six at level 3), keeping the wrap's width,
    its island at a third of the density and painted by ``zones`` [(y0, y1, kind, params)] along it: the wood, the wrap
    and the iron it replaces."""
    y0 = profile[0][0]
    b.lathe(profile, sides or pick(b, 8, 8, 10), mat, "zoned", caps=(False, False), levels=levels, scale=0.34,
            zones=[(a - y0, c - y0, kind, extra) for a, c, kind, extra in zones])


def butt_cap(b, y, r, levels=(0, 2), sides=None):
    profile = [(y - 0.032, 0.0), (y - 0.031, r * 0.62), (y - 0.024, r + 0.002), (y + 0.002, r + 0.0022), (y + 0.006, r * 0.98)]
    b.lathe(b.thin(profile, (None, 3, 2)), sides or haft_sides(b), "iron", "iron", caps=(False, False), levels=levels)


def rivets(b, points, r=0.0035):
    for p in points:
        b.ball(p, r, "iron", "iron", n=6, rows=2, levels=(0, 0))


def langets(b, y0, y1, r, n_rivets=2):
    """Iron strips down both sides (+-X) of a haft below a head, each with rivets (levels 0 and 1)."""
    for side in (1, -1):
        with b.at(T(side * (r + 0.0022), 0, 0) @ rot("Y", 90 * side)):
            b.slab([(-0.008, y0), (0.008, y0), (0.008, y1 - 0.01), (0.0, y1), (-0.008, y1 - 0.01)], "iron", "iron",
                   thick=0.0022, bevel=0.0015, edge=0.0007, levels=(0, 1))
        rivets(b, [(side * (r + 0.0045), y0 + (y1 - y0) * (k + 0.5) / n_rivets, 0) for k in range(n_rivets)], 0.0032)


def two_hand_haft(b, top, langet=(0.72, 0.84), far_top=None, far3=None, far3_sides=None, wrap_t=0.003, taper=0.97):
    """The great axe's and hammer's haft: an iron butt cap, a leather wrap ``wrap_t`` thick over both hands, then oak
    from ``taper`` of its radius at the wrap to its full radius at ``top``. ``far3`` and ``far3_sides`` override level
    3's far haft."""
    r = 0.019
    butt_cap(b, -0.33, r, sides=8)
    haft_wood(b, -0.33, -0.296, r * 0.95, r * 0.955, sides=8)
    wrap(b, -0.3, 0.06, r + wrap_t, 0.024, sides=8)
    haft_wood(b, 0.057, 0.5, r * taper, r * (1 + taper) / 2, sides=8)
    haft_wood(b, 0.5, top, r * (1 + taper) / 2, r, sides=8)
    end = far_top or top
    far_haft(b, [(-0.362, r + wrap_t), (0.06, r + wrap_t), (0.06, r * taper), (end, r)] if b.level < 3 else far3 or [(-0.362, r + 0.0005), (end, r * 0.98)],
             [(-0.362, -0.3, "iron", {}), (-0.3, 0.06, "wrap", {"pitch": 0.024}), (0.06, end, "wood", {"tone": "oak"})],
             sides=far3_sides if b.level == 3 and far3_sides else 8)
    langets(b, langet[0], langet[1], r)


# ---------------------------------------------------------------- items

def blade_ring(b, y, w, t, fuller):
    """A blade section at height y: edges at +-w along X, flats toward +-Z, a fuller groove of depth ``fuller`` (0 to
    1 of t) down the middle; level 3 a plain lozenge."""
    if b.level >= 3:
        return [(w, y, 0), (0, y, -t), (-w, y, 0), (0, y, t)]
    f = 1 - 0.45 * fuller
    xz = [(w, 0), (0.6 * w, -0.72 * t), (0.25 * w, -t), (0, -t * f), (-0.25 * w, -t), (-0.6 * w, -0.72 * t),
          (-w, 0), (-0.6 * w, 0.72 * t), (-0.25 * w, t), (0, t * f), (0.25 * w, t), (0.6 * w, 0.72 * t)]
    return [(x, y, z) for x, z in xz]


def sword_great(b):
    # A zweihander: a pear pommel, a long leather-wrapped grip with iron ferrules, a forged guard block with octagonal
    # quillons sweeping up to knobbed ends, a leather-covered ricasso with parrying lugs and a broad fullered blade.
    n = haft_sides(b)
    pommel = [(-0.412, 0.0), (-0.409, 0.013), (-0.399, 0.027), (-0.383, 0.0335), (-0.366, 0.031), (-0.352, 0.022), (-0.343, 0.0155),
              (-0.336, 0.0145)]
    b.lathe(b.thin(pommel, (None, 5, 4)) if b.level < 3 else [pommel[0], pommel[3], pommel[7]], pick(b, n, n, n, 6), "iron", "iron", caps=(False, False))
    b.lathe([(-0.338, 0.0165), (-0.334, 0.0182), (-0.325, 0.0182), (-0.321, 0.0168)], n, "iron", "iron", caps=(False, False), levels=(0, 0))
    grip = [(-0.322, 0.0158), (-0.318, 0.0178), (-0.2, 0.0193), (-0.1, 0.0197), (0.05, 0.0186), (0.082, 0.0178), (0.086, 0.0158)]
    b.lathe(b.thin(grip, (None, 4)) if b.level < 2 else [(-0.322, 0.0188), (0.086, 0.0188)], n, "leather", "wrap", caps=(False, False), squash=(1.0, 0.86), pitch=0.021)
    for y in (-0.21, -0.03):
        b.lathe([(y - 0.005, 0.019), (y - 0.002, 0.0208), (y + 0.002, 0.0208), (y + 0.005, 0.019)], n, "leather", "wrap",
                caps=(False, False), squash=(1.0, 0.86), pitch=0.021, levels=(0, 0))
    b.lathe([(0.084, 0.0168), (0.088, 0.0184), (0.098, 0.0184), (0.1, 0.017)], n, "iron", "iron", caps=(False, False), levels=(0, 0))
    b.box((-0.032, 0.098, -0.02), (0.032, 0.136, 0.02), "iron", "iron", bevel=0.005)
    q = pick(b, 8, 6, 6, 4)
    for side in (1, -1):
        path = [(side * 0.028, 0.117, 0), (side * 0.1, 0.116, 0), (side * 0.16, 0.12, 0), (side * 0.2, 0.132, 0), (side * 0.228, 0.148, 0),
                (side * 0.244, 0.166, 0)]
        radii = [0.0165 - 0.0055 * k / (len(path) - 1) for k in range(len(path))]
        keep = b.thin(list(range(len(path))), (None, 4, 3))
        b.sweep([path[k] for k in keep], [radii[k] for k in keep], q, "iron", "iron", phase=math.pi / q, caps=(False, True))
        b.ball((side * 0.249, 0.172, 0), 0.0135, "iron", "iron", n=pick(b, 8, 6, 6, 4), rows=pick(b, 3, 2))
    # The ricasso: a rounded leather cover over the blade's unsharpened base.
    def superellipse(a):
        c, s = math.cos(a), math.sin(a)
        return math.copysign(abs(c) ** 0.6, c), math.copysign(abs(s) ** 0.6, s)

    m = b.seg(10, 4)
    rounded = [(0.026 * superellipse(2 * math.pi * s / m)[0], -0.0125 * superellipse(2 * math.pi * s / m)[1]) for s in range(m)]
    b.loft([[(x, y, z) for x, z in rounded] for y in (0.136, 0.27)], "leather", "wrap", caps=(False, True), pitch=0.016, low_caps=(False, False), levels=(0, 2))
    lug = [(0.024, 0.266), (0.052, 0.276), (0.08, 0.29), (0.09, 0.299), (0.08, 0.306), (0.05, 0.31), (0.024, 0.314)]
    lug = b.thin(lug, (None, None, 4, 3))
    b.slab(lug, "steel", "steel", thick=0.0055, bevel=0.002, edge=0.0008)
    b.slab(mirror_x(lug), "steel", "steel", thick=0.0055, bevel=0.002, edge=0.0008)
    us = pick(b, [k / 14 for k in range(15)], [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.86, 0.93, 1.0], [0, 0.3, 0.6, 0.86, 1.0], [-0.146, 0, 0.86, 1.0])
    rings = []
    for u in us:
        y = 0.27 + 0.92 * u
        if u >= 1:
            rings.append([(0.0, y, 0.0)])
            continue
        w = 0.034 * (1 - 0.2 * u)
        if u > 0.86:
            w *= ((1 - u) / 0.14) ** 0.75
        t = 0.0088 * (1 - 0.62 * u)
        if u < 0:
            # Level 3 runs the blade down over the ricasso, which it leaves out.
            w, t = 0.026, 0.0125
        fuller = max(0.0, min(1.0, (0.62 - u) / 0.12)) * min(1.0, u / 0.04)
        rings.append(blade_ring(b, y, w, t, fuller))
    b.loft(rings, "steel", "blade", caps=(True, False))


def axe_great(b):
    # A long-hafted bearded great axe: an oak haft with a leather wrap over both hands and riveted langets, a forged head
    # with a ground, honed edge sweeping into a deep beard, a socketed eye, a back spike and a top spike.
    # Level 3 keeps the eye and both spikes, which carry the silhouette when the head is seen almost edge-on, and
    # thins the head and the haft.
    two_hand_haft(b, 0.97, far3=[(-0.362, 0.0205), (0.97, 0.019)], wrap_t=0.0015, taper=0.985)
    with b.at(T(0, 0.9, 0)):
        eye = [(-0.076, 0.0215), (-0.07, 0.0265), (0.07, 0.0265), (0.076, 0.0215)]
        b.lathe(eye if b.level <= 1 else [eye[1], eye[2]], 8, "iron", "iron", phase=math.pi / 8, caps=(True, True),
                low_caps=(b.level == 2, b.level == 2))
        steps = pick(b, 4, 3, 1, 1)
        edge = smooth_curve([(0.25, -0.27), (0.276, -0.19), (0.285, -0.1), (0.284, 0.0), (0.274, 0.08), (0.25, 0.13)], steps)
        beard = smooth_curve([(0.25, 0.13), (0.19, 0.098), (0.12, 0.068), (0.06, 0.052)], steps)
        under = smooth_curve([(0.06, -0.052), (0.11, -0.1), (0.155, -0.19), (0.205, -0.25), (0.25, -0.27)], steps)
        outline = [(0.0, -0.05)] + under[:-1] + edge[:-1] + beard + [(0.0, 0.05)]
        if b.level == 3:
            outline = [(0.0, -0.05), (0.11, -0.1), (0.205, -0.25), (0.25, -0.27), (0.285, -0.1), (0.25, 0.13), (0.12, 0.068), (0.0, 0.05)]

        def thickness(x, y):
            return 0.0035 + 0.0085 * max(0.0, 1 - max(x, 0.0) / 0.2) ** 1.3

        b.slab(outline, "steel", "axe", thick=thickness, bevel=0.009, edge=0.0, polish=lambda x, y: x > 0.2)
        b.sweep([(-0.02, 0, 0), (-0.07, -0.006, 0), (-0.13, -0.02, 0)] if b.level < 3 else [(-0.02, 0, 0), (-0.13, -0.02, 0)],
                [0.017, 0.011, 0.0] if b.level < 3 else [0.017, 0.0], pick(b, 4, 6, 4, 4), "iron", "iron", phase=math.pi / 4,
                caps=(False, False))
        rivets(b, [(0, 0.045, 0.026), (0, -0.045, 0.026), (0, 0.045, -0.026), (0, -0.045, -0.026)], 0.0035)
    spike = [(0.965, 0.0185), (0.982, 0.0185), (0.99, 0.015), (1.1, 0.0)]
    b.lathe(spike if b.level <= 1 else [spike[0], spike[2], spike[3]] if b.level < 3 else [spike[0], spike[3]], pick(b, 4, 4, 6, 4), "iron", "iron",
            phase=math.pi / 4, caps=(True, False),
            low_caps=(False, False))


def hammer_great(b):
    # A lucerne hammer: an oak haft with wrap and langets, a chamfered socket, a four-pronged hammer face toward +X, a
    # long fluke curving down behind and a square top spike, all forged steel.
    two_hand_haft(b, 0.87, langet=(0.72, 0.87), far_top=1.03)
    with b.at(T(0, 0.95, 0)):
        socket = [(-0.083, 0.021), (-0.077, 0.0265), (0.077, 0.0265), (0.083, 0.021)]
        b.lathe(socket if b.level <= 1 else [socket[1], socket[2]], 8, "iron", "iron", phase=math.pi / 8, caps=(True, True), low_caps=(False, False))
        b.box((0.018, -0.04, -0.04), (0.112, 0.04, 0.04), "steel", "steel", bevel=0.007)
        for dy in (-0.022, 0.022):
            for dz in (-0.022, 0.022):
                b.sweep([(0.11, dy, dz), (0.153, dy * 1.15, dz * 1.15)], [0.015, 0.0], 4, "steel", "steel", phase=math.pi / 4,
                        caps=(False, False), up=(0, 1, 0), levels=(0, 2))
        path = [(-0.02, 0.0, 0), (-0.075, -0.004, 0), (-0.125, -0.018, 0), (-0.17, -0.04, 0), (-0.2, -0.065, 0), (-0.222, -0.092, 0)]
        radii = [0.024 * (1 - k / (len(path) - 1)) ** 0.8 for k in range(len(path))]
        keep = b.thin(list(range(len(path))), (None, None, 3))
        b.sweep([path[k] for k in keep], [radii[k] for k in keep], 4, "steel", "steel", phase=math.pi / 4, caps=(False, False))
        rivets(b, [(0, 0.06, 0.0265), (0, -0.06, 0.0265), (0, 0.06, -0.0265), (0, -0.06, -0.0265)], 0.0035)
    spike = [(1.028, 0.02), (1.04, 0.02), (1.05, 0.016), (1.2, 0.0)]
    b.lathe(spike if b.level == 0 else [spike[0], spike[2], spike[3]] if b.level == 2 else [spike[0], spike[3]], 4, "steel", "steel", phase=math.pi / 4, caps=(True, False), low_caps=(False, False))


def warhammer_maul(b):
    # A maul: an oak haft with a small iron butt cap and a leather grip, riveted langets, a forged iron head with
    # chamfered edges, two iron bands and hardened, chamfered steel striking faces.
    r = 0.019
    cap = [(-0.3, 0.0), (-0.299, 0.012), (-0.292, 0.0195), (-0.268, 0.0198), (-0.264, 0.018)]
    # The maul's haft stays in its parts through level 2 and is one far haft at level 3; from level 2 the head is one
    # block over the striking faces' extent.
    b.lathe(b.thin(cap, (None, 3)), haft_sides(b), "iron", "iron", caps=(False, False), levels=(0, 2))
    haft_wood(b, -0.266, -0.197, r * 0.95, r * 0.955, levels=(0, 2))
    wrap(b, -0.2, 0.2, r + 0.003, 0.024, levels=(0, 2))
    haft_wood(b, 0.197, 0.63, r * 0.97, r, levels=(0, 2))
    far_haft(b, [(-0.3, r + 0.003), (0.2, r + 0.003), (0.63, r)],
             [(-0.3, -0.264, "iron", {}), (-0.2, 0.2, "wrap", {"pitch": 0.024}), (0.2, 0.63, "wood", {"tone": "oak"}),
              (-0.264, -0.2, "wood", {"tone": "oak"})], levels=(3, 3), sides=6)
    langets(b, 0.5, 0.62, r)
    with b.at(T(0, 0.68, 0)):
        if b.level >= 2:
            b.box((-0.117, -0.068, -0.062), (0.117, 0.068, 0.062), "iron", "iron", bevel=0.009)
        else:
            b.box((-0.105, -0.06, -0.055), (0.105, 0.06, 0.055), "iron", "iron", bevel=0.009)
        for side in (1, -1):
            with b.at(T(side * 0.1095, 0, 0) @ rot("Y", 90 * side)):
                c = 0.018
                face = [(-0.062 + c, -0.068), (0.062 - c, -0.068), (0.062, -0.068 + c), (0.062, 0.068 - c), (0.062 - c, 0.068), (-0.062 + c, 0.068),
                        (-0.062, 0.068 - c), (-0.062, -0.068 + c)]
                b.slab(face, "steel", "steel", thick=0.0075, bevel=0.004, edge=0.003, levels=(0, 1))
            # An iron band round the head, its sides closed down onto the head's faces.
            x0, x1 = side * 0.055 - 0.007, side * 0.055 + 0.007

            def band(x, grow):
                Y, Z, c = 0.06 + grow, 0.055 + grow, 0.009
                return [(x, y, z) for y, z in ((Y, Z - c), (Y - c, Z), (-Y + c, Z), (-Y, Z - c), (-Y, -Z + c), (-Y + c, -Z), (Y - c, -Z), (Y, -Z + c))]

            b.loft([band(x0, 0.0), band(x0, 0.0035), band(x1, 0.0035), band(x1, 0.0)], "iron", "iron", caps=(False, False), levels=(0, 0))


def spear_leaf(b):
    # A leaf spear: an ash shaft with a short leather grip, an iron butt ferrule, a socket with two forged collars and a
    # rivet, and a leaf blade with a raised midrib and honed edges.
    n = haft_sides(b)
    ferrule = [(-0.835, 0.0), (-0.832, 0.0075), (-0.818, 0.0158), (-0.782, 0.0166), (-0.776, 0.0152)]
    b.lathe(b.thin(ferrule, (None, 3, 2)), n, "iron", "iron", caps=(False, False), levels=(0, 2))
    haft_wood(b, -0.778, -0.12, 0.0152, 0.0156, mat="wood.ash", tone="ash")
    wrap(b, -0.12, 0.12, 0.0185, 0.02)
    haft_wood(b, -0.12, 0.5, 0.0156, 0.0158, mat="wood.ash", tone="ash")
    haft_wood(b, 0.5, 1.085, 0.0158, 0.016, mat="wood.ash", tone="ash")
    far_haft(b, [(-0.8, 0.0157), (1.2, 0.0157)], [(-0.8, -0.776, "iron", {}), (-0.776, 1.08, "wood", {"tone": "ash"}), (-0.12, 0.12, "wrap", {"pitch": 0.02}),
                                    (1.08, 1.2, "iron", {})], mat="wood.ash", sides=8)
    socket = [(1.08, 0.0166), (1.086, 0.0192), (1.094, 0.0192), (1.098, 0.0178), (1.104, 0.0186), (1.11, 0.0186), (1.115, 0.0172),
              (1.165, 0.0148), (1.2, 0.0112), (1.212, 0.0085)]
    b.lathe(b.thin(socket, (None, 4, 2)), n, "iron", "iron", caps=(False, False), levels=(0, 2))
    rivets(b, [(0, 1.135, 0.0165), (0, 1.135, -0.0165)], 0.003)
    leaf = [(0.0, 0.0085), (0.06, 0.016), (0.2, 0.025), (0.34, 0.0268), (0.48, 0.0245), (0.64, 0.0185), (0.8, 0.0105), (0.92, 0.0045), (1.0, 0.0)]
    leaf = pick(b, leaf, leaf, [leaf[0], leaf[2], leaf[4], leaf[6], leaf[8]], [leaf[0], leaf[3], leaf[8]])
    rings = []
    for u, w in leaf:
        y = 1.205 + 0.255 * u
        if w <= 0:
            rings.append([(0.0, y, 0.0)])
            continue
        t = 0.0082 * (1 - 0.65 * u)
        if b.level >= 2:
            rings.append([(w, y, 0), (0, y, -t), (-w, y, 0), (0, y, t)])
        elif b.level == 1:
            rings.append([(w, y, 0), (0.4 * w, y, -0.45 * t), (0, y, -t), (-0.4 * w, y, -0.45 * t), (-w, y, 0), (-0.4 * w, y, 0.45 * t), (0, y, t),
                          (0.4 * w, y, 0.45 * t)])
        else:
            rings.append([(w, y, 0), (0.4 * w, y, -0.45 * t), (0.08 * w, y, -0.85 * t), (0, y, -t), (-0.08 * w, y, -0.85 * t), (-0.4 * w, y, -0.45 * t),
                          (-w, y, 0), (-0.4 * w, y, 0.45 * t), (-0.08 * w, y, 0.85 * t), (0, y, t), (0.08 * w, y, 0.85 * t), (0.4 * w, y, 0.45 * t)])
    b.loft(rings, "steel", "blade", caps=(True, False))


def book_tome(b):
    # The Arcanist's tome: oxblood leather boards over a rounded spine with four raised bands, a parchment page block
    # with a slightly hollow fore-edge, brass corners and a brass boss on the front, and two leather clasp straps
    # across the fore-edge.
    w0, w1, h = -0.081, 0.085, 0.115
    c = 0.006
    corners = []
    for (cx, cy, a0) in ((w1 - c, -h + c, -90), (w1 - c, h - c, 0), (w0 + c, h - c, 90), (w0 + c, -h + c, 180)):
        for k in range(3):
            a = math.radians(a0 + 45 * k)
            corners.append((cx + c * math.cos(a), cy + c * math.sin(a)))
    if b.level >= 2:
        corners = [(w1, -h), (w1, h), (w0, h), (w0, -h)]
    for z in (0.013, 0.062):
        with b.at(T(0, 0, z)):
            b.slab(corners, "cover", "leather", thick=0.003, bevel=0.0015, edge=0.0012, tooled=True)
    # The spine: a rounded leather back from the back board to the front one, raised bands where the cords run.
    arc = pick(b, 6, 4, 3, 2)

    def spine_ring(y, swell):
        pts = [(-0.079, y, 0.0105)]
        for k in range(arc + 1):
            a = math.pi * k / arc
            pts.append((-0.081 - 0.0115 * swell * math.sin(a), y, 0.0375 - 0.027 * math.cos(a)))
        pts.append((-0.079, y, 0.0645))
        return pts

    ys = [(-0.115, 1.0)]
    if b.level == 0:
        for centre in (-0.066, -0.022, 0.022, 0.066):
            ys += [(centre - 0.006, 1.0), (centre - 0.0035, 1.17), (centre + 0.0035, 1.17), (centre + 0.006, 1.0)]
    ys.append((0.115, 1.0))
    b.loft([spine_ring(y, s) for y, s in ys], "cover", "leather", spine=True)
    # The page block: its cross-section in X-Z extruded along Y; the fore-edge (+X) is slightly hollow.
    section = [(-0.0795, 0.016), (0.0795, 0.016), (0.081, 0.024), (0.0785, 0.0375), (0.081, 0.051), (0.0795, 0.059), (-0.0795, 0.059)]
    if b.level >= 2:
        section = [section[0], section[1], section[3], section[5], section[6]]
    b.loft([[(x, y, z) for x, z in section] for y in (-0.111, 0.111)], "parchment", "pages", cap_kind="pages", cap_params={"lines": "v"}, lines="u")
    # Brass corners on the front board and a boss in the middle.
    leg = 0.03
    for sx, sy in ((1, 1), (-1, 1), (-1, -1), (1, -1)):
        x = w1 if sx > 0 else w0
        y = h * sy
        tri = [(x, y), (x - sx * leg, y), (x, y - sy * leg)]
        if sx * sy < 0:
            tri = list(reversed(tri))
        with b.at(T(0, 0, 0.0665)):
            b.slab(tri, "gold", "brass", thick=0.0015, bevel=0.0012, edge=0.0006, levels=(0, 2))
    with b.at(T(0.002, 0, 0.065) @ rot("X", 90)):
        boss = [(0.0, 0.021), (0.0012, 0.0205), (0.0028, 0.013), (0.0042, 0.0)]
        b.lathe(boss if b.level == 0 else [boss[0], boss[2], boss[3]], b.seg(12, 6), "gold", "brass", levels=(0, 1))
    # Two clasp straps from the back board around the fore-edge onto the front, each ending in a brass plate.
    for yc in (-0.06, 0.06):
        path = [(0.064, 0.0098), (0.082, 0.0092), (0.0895, 0.017), (0.0918, 0.0375), (0.0895, 0.058), (0.082, 0.0658), (0.054, 0.0662)]
        path = b.thin(path, (None, 5, 3))
        rings = []
        for k, (x, z) in enumerate(path):
            a, c2 = path[max(k - 1, 0)], path[min(k + 1, len(path) - 1)]
            tx, tz = c2[0] - a[0], c2[1] - a[1]
            norm = math.hypot(tx, tz)
            tx, tz = tx / norm, tz / norm
            # The outward normal of the path, which runs round the fore-edge from the back board to the front one.
            nx, nz = tz, -tx
            hw, th = 0.008, 0.0011
            rings.append([(x, yc + hw, z), (x + nx * th, yc, z + nz * th), (x, yc - hw, z), (x - nx * th, yc, z - nz * th)]
                         if b.level >= 1 else
                         [(x + nx * th * 0.4, yc + hw, z + nz * th * 0.4), (x + nx * th, yc + hw * 0.6, z + nz * th), (x + nx * th, yc - hw * 0.6, z + nz * th),
                          (x + nx * th * 0.4, yc - hw, z + nz * th * 0.4), (x - nx * th, yc - hw * 0.6, z - nz * th), (x - nx * th, yc + hw * 0.6, z - nz * th)])
        b.loft(rings, "cover", "leather", levels=(0, 2))
        with b.at(T(0, 0, 0.0668)):
            b.slab([(0.044, yc - 0.0095), (0.062, yc - 0.0095), (0.066, yc), (0.062, yc + 0.0095), (0.044, yc + 0.0095)], "gold", "brass",
                   thick=0.0013, bevel=0.0012, edge=0.0005, levels=(0, 1))


def arrow(b):
    # An arrow, built along local +Y and turned so the shaft runs toward +Z: a horn nock with its slot, a tapered shaft,
    # sinew bindings at both ends of the fletching, three shaped fletchings (the cock feather dyed) and a socketed
    # leaf broadhead.
    with b.at(rot("X", 90)):
        # Six sides at every level, so the thin shaft's silhouette does not change from level to level.
        n = 6
        shaft = [(0.0, 0.0044), (0.012, 0.0043), (0.2, 0.0047), (0.5, 0.0046), (0.698, 0.004)]
        b.lathe(shaft if b.level == 0 else [shaft[0], shaft[4]], n, "wood", "wood", caps=(False, False), tone="pine")
        nock = [(-0.002, 0.0036), (0.0, 0.0044), (0.012, 0.0044), (0.016, 0.0042)]
        b.lathe(nock if b.level == 0 else [nock[0], nock[3]], n, "horn", "horn", caps=(True, False), levels=(0, 1))
        for x0, x1 in ((0.0013, 0.0041), (-0.0041, -0.0013)):
            with b.at(Matrix.Identity(4)):
                b.slab([(x0, -0.0085), (x1, -0.0085), (x1, -0.0015), (x0, -0.0015)], "horn", "horn", thick=0.0036, bevel=0.0, edge=0.0, levels=(0, 0))
        for y0, y1 in ((0.022, 0.032), (0.132, 0.143)):
            b.lathe([(y0, 0.0052), (y1, 0.0052)], n, "string", "sinew", caps=(False, False), levels=(0, 0))
        vane = [(0.0, 0.03), (0.0, 0.132), (0.004, 0.127), (0.0105, 0.113), (0.0142, 0.09), (0.0142, 0.062), (0.011, 0.043), (0.0045, 0.032)]
        vane = vane if b.level == 0 else [vane[0], vane[1], vane[3], vane[4], vane[5], vane[7]]
        for k in range(3):
            angle = 90 + 120 * k
            with b.at(rot("Y", -angle) @ T(0.0046, 0, 0)):
                b.slab(vane, "feather", "feather", thick=0.00035, bevel=0.0, edge=0.0, rim=False, dyed=(k == 0))
        b.lathe([(0.694, 0.0046), (0.698, 0.0057), (0.712, 0.0055), (0.718, 0.0043)], n, "iron", "iron", caps=(False, True), levels=(0, 1))
        head = smooth_curve([(0.0, 0.714), (0.0105, 0.719), (0.0135, 0.73), (0.0095, 0.744), (0.0035, 0.755), (0.0, 0.76)], pick(b, 2, 1, 1))
        outline = [(0.0, 0.714)] + head[1:-1] + [(0.0, 0.76)] + mirror_x(head[1:-1])
        if b.level >= 2:
            outline = [(0.0, 0.714), (0.0135, 0.73), (0.0, 0.76), (-0.0135, 0.73)]
        b.slab(outline, "iron", "steel", thick=lambda x, y: 0.0005 + 0.0011 * max(0.0, 1 - abs(x) / 0.012), bevel=0.0028, edge=0.0,
               polish=lambda x, y: True)


# item: (builder, roles, frames beyond grip, node name, base colour atlas size (data maps at half), triangle budget)
ITEMS = {
    "sword.great": (sword_great, ["one-hand-weapon", "two-hand-weapon"], {"grip.offhand": (0, -0.22, 0)}, "sword.great", 512, 3000),
    "axe.great": (axe_great, ["one-hand-weapon", "two-hand-weapon"], {"grip.offhand": (0, -0.22, 0)}, "axe.great", 512, 3000),
    "hammer.great": (hammer_great, ["one-hand-weapon", "two-hand-weapon"], {"grip.offhand": (0, -0.22, 0)}, "hammer.great", 512, 3000),
    "warhammer.maul": (warhammer_maul, ["one-hand-weapon", "two-hand-weapon"], {"grip.offhand": (0, -0.22, 0)}, "warhammer.maul", 512, 3000),
    "spear.leaf": (spear_leaf, ["staff", "spear"], {"grip.offhand": (0, 0.45, 0)}, "spear.leaf", 512, 2500),
    "book.tome": (book_tome, ["book"], {}, "book.tome", 512, 2500),
    "arrow": (arrow, ["arrow"], {}, "arrow", 256, 800),
}


# ---------------------------------------------------------------- paint

def _hash(ix, iy, iz, seed):
    h = (ix.astype(np.uint64) * np.uint64(73856093)) ^ (iy.astype(np.uint64) * np.uint64(19349663)) ^ (iz.astype(np.uint64) * np.uint64(83492791))
    h = (h + np.uint64(seed) * np.uint64(2654435761)) & np.uint64(0xFFFFFFFF)
    h = (h ^ (h >> np.uint64(15))) * np.uint64(2246822519) & np.uint64(0xFFFFFFFF)
    h = (h ^ (h >> np.uint64(13))) * np.uint64(3266489917) & np.uint64(0xFFFFFFFF)
    h = h ^ (h >> np.uint64(16))
    return (h & np.uint64(0xFFFF)).astype(np.float64) / 65535.0


def noise(x, y, z, seed):
    """Value noise on the integer lattice, smoothly interpolated, in 0..1."""
    fx, fy, fz = np.floor(x), np.floor(y), np.floor(z)
    ix, iy, iz = (fx.astype(np.int64) + (1 << 20), fy.astype(np.int64) + (1 << 20), fz.astype(np.int64) + (1 << 20))
    tx, ty, tz = x - fx, y - fy, z - fz
    tx, ty, tz = (t * t * t * (t * (6 * t - 15) + 10) for t in (tx, ty, tz))
    out = 0.0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                weight = (tx if dx else 1 - tx) * (ty if dy else 1 - ty) * (tz if dz else 1 - tz)
                out = out + weight * _hash(ix + dx, iy + dy, iz + dz, seed)
    return out


DENSITY = [1000.0]


def fq(frequency):
    """A pattern's frequency (cycles per metre), held below a quarter of the atlas's texel density so it cannot alias."""
    return min(frequency, DENSITY[0] / 4)


def fbm(p, scale, seed, octaves=4):
    """Fractal noise at ``scale`` (cycles per metre on each axis), about 0..1; octaves finer than a third of the texel
    density are left out, so the paint does not alias."""
    total, amp, norm = 0.0, 1.0, 0.0
    sx, sy, sz = scale
    for o in range(octaves):
        f = 2 ** o
        if o and max(sx, sy, sz) * f > DENSITY[0] / 3:
            break
        # Each octave on a turned lattice, so thresholds do not show the grid.
        x, y, z = p[0] * sx * f, p[1] * sy * f, p[2] * sz * f
        x, y, z = 0.8 * x - 0.6 * z + 0.31 * o, y + 0.17 * o, 0.6 * x + 0.8 * z + 0.53 * o
        total = total + amp * noise(x, y, z, seed + 17 * o)
        norm += amp
        amp *= 0.5
    return total / norm


def smoothstep(a, c, x):
    t = np.clip((x - a) / (c - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def mix(a, c, t):
    t = t[..., None] if np.ndim(t) else t
    return np.asarray(a) * (1 - t) + np.asarray(c) * t


def segment_distance(U, V, segments):
    out = np.full(U.shape, 1e9)
    for (ax, ay), (cx, cy) in segments:
        dx, dy = cx - ax, cy - ay
        length = dx * dx + dy * dy
        t = np.clip(((U - ax) * dx + (V - ay) * dy) / length, 0, 1) if length > 0 else 0.0
        out = np.minimum(out, np.hypot(U - (ax + t * dx), V - (ay + t * dy)))
    return out


def edge_distance(U, V, island):
    """Distance in metres to the island's border: a cap's polygon, else its rectangle (an unwrapped island's ends)."""
    params = island["params"]
    if params.get("cap") and params.get("poly"):
        poly = params["poly"]
        return segment_distance(U, V, list(zip(poly, poly[1:] + poly[:1])))
    if params.get("wrap"):
        return np.minimum(V, island["h"] - V)
    return np.minimum(np.minimum(U, island["w"] - U), np.minimum(V, island["h"] - V))


def paint_island(island, P, U, V, seed):
    """(linear colour, roughness, metallic, height in metres) for one island's texels."""
    kind, params, W, H = island["kind"], island["params"], island["w"], island["h"]
    shape = U.shape
    if kind == "zoned":
        # A merged far haft: each zone [v0, v1) of the island painted as its own kind.
        out = None
        for v0, v1, sub, extra in params["zones"]:
            painted = [np.broadcast_to(np.asarray(a, dtype=np.float64), shape + ((3,) if i == 0 else ())).copy()
                       for i, a in enumerate(paint_island({**island, "kind": sub, "params": {**params, **extra}}, P, U, V, seed))]
            if out is None:
                out = painted
            else:
                inside = (V >= v0) & (V < v1)
                for i in range(4):
                    out[i][inside] = painted[i][inside]
        return tuple(out)
    edge = edge_distance(U, V, island)
    if kind in ("steel", "blade", "axe"):
        # Forged steel: a cloudy grey body, fine brushing (along a blade's length), a few soft pits, honed edges.
        mottle = fbm(P, (9, 9, 9), seed, 4)
        streak = fbm(P, (fq(260), 3, fq(260)), seed + 3, 2) if kind == "blade" else fbm(P, (fq(120), fq(120), 12), seed + 3, 3)
        pits = smoothstep(0.8, 0.86, fbm(P, (45, 45, 45), seed + 5, 3)) * 0.6
        colour = mix([0.3, 0.31, 0.325], [0.5, 0.51, 0.53], mottle)
        colour = colour * (0.92 + 0.16 * streak)[..., None]
        colour = mix(colour, [0.13, 0.115, 0.1], pits)
        rough = 0.34 + 0.12 * (mottle - 0.5) - 0.08 * (streak - 0.5) + 0.3 * pits
        metal = 1 - 0.3 * pits
        height = -0.00003 * streak - 0.00015 * pits
        if kind == "blade" and not params.get("cap"):
            # The honed edges at u = 0, W/2 and W (the blade's two edges), polished bright.
            du = np.minimum(np.minimum(np.abs(U), np.abs(U - W / 2)), np.abs(U - W))
            hone = smoothstep(0.007, 0.002, du)
            colour = mix(colour, [0.8, 0.81, 0.82], hone * 0.9)
            rough = rough * (1 - hone) + 0.14 * hone
            # The fuller and the flats darker toward the hilt, where the forge scale was left on.
            flats = np.minimum(np.abs(U - W / 4), np.abs(U - 3 * W / 4))
            fuller = smoothstep(0.006, 0.0, flats) * smoothstep(0.7 * H, 0.5 * H, V)
            colour = mix(colour, [0.2, 0.2, 0.21], fuller * 0.55)
            scale = smoothstep(0.16, 0.0, V) * smoothstep(0.4, 0.7, fbm(P, (30, 30, 30), seed + 9, 3))
            colour = mix(colour, [0.08, 0.075, 0.07], scale * 0.8)
            rough = rough + 0.25 * scale
        polish = params.get("polish") or []
        if polish and not params.get("cap"):
            # The bevel band of a plate: honed where the outline segment is a cutting edge.
            outline = params["outline"]
            lengths = [0.0]
            for a, c in zip(outline, outline[1:] + outline[:1]):
                lengths.append(lengths[-1] + math.dist(a, c))
            total = lengths[-1]
            mask = np.zeros(shape)
            for i, (a, c) in enumerate(zip(outline, outline[1:] + outline[:1])):
                if (a, c) in polish:
                    u0, u1 = W * lengths[i] / total, W * lengths[i + 1] / total
                    mask = np.maximum(mask, smoothstep(0.002, 0.0, np.maximum(u0 - U, U - u1)))
            colour = mix(colour, [0.82, 0.83, 0.84], mask * 0.85)
            rough = rough * (1 - mask) + 0.15 * mask
            if kind == "axe":
                # Away from the bit the head's rim is as black from the forge as its faces.
                colour = mix(mix([0.055, 0.05, 0.048], [0.13, 0.12, 0.11], mottle), colour, mask)
                rough = rough * mask + (0.62 + 0.12 * mottle) * (1 - mask)
        if kind == "axe" and params.get("cap"):
            # The ground bevel shows as a bright band along the cutting edge of each face.
            poly = params["poly"]
            xs = [p[0] for p in poly]
            # The head is left black from the forge; only the ground band along the bit is bright steel, its border
            # wavy where the grinding stopped.
            wobble = 0.012 * (fbm(P, (30, 30, 30), seed + 11, 2) - 0.5)
            band = smoothstep(max(xs) - 0.07, max(xs) - 0.055, U + wobble)
            forged = mix([0.055, 0.05, 0.048], [0.13, 0.12, 0.11], mottle)
            colour = mix(forged, colour * 1.25, band)
            rough = rough * band + (0.62 + 0.12 * mottle) * (1 - band)
            hammer = fbm(P, (fq(90), fq(90), 9), seed + 13, 2)
            height = height + 0.00025 * (hammer - 0.5) * (1 - band)
        wear = smoothstep(0.004, 0.0, edge) * 0.45
        colour = mix(colour, [0.7, 0.71, 0.72], wear)
        return colour, np.clip(rough, 0.08, 1), np.clip(metal, 0, 1), height
    if kind == "iron":
        mottle = fbm(P, (25, 25, 25), seed, 4)
        dents = fbm(P, (70, 70, 70), seed + 1, 3)
        rust = smoothstep(0.66, 0.76, fbm(P, (14, 14, 14), seed + 2, 4)) * smoothstep(0.55, 0.4, dents) * 0.6
        colour = mix([0.075, 0.07, 0.066], [0.19, 0.18, 0.17], mottle)
        colour = mix(colour, [0.13, 0.055, 0.025], rust)
        wear = smoothstep(0.005, 0.0, edge)
        colour = mix(colour, [0.42, 0.41, 0.39], wear * 0.65)
        rough = 0.55 + 0.15 * (mottle - 0.5) + 0.3 * rust - 0.2 * wear
        metal = 1 - 0.8 * rust
        height = 0.0003 * (dents - 0.5) - 0.0001 * rust
        return colour, np.clip(rough, 0.1, 1), np.clip(metal, 0, 1), height
    if kind == "wood":
        tone = {"oak": ([0.1, 0.055, 0.026], [0.25, 0.15, 0.075]), "ash": ([0.34, 0.25, 0.15], [0.56, 0.44, 0.29]),
                "pine": ([0.36, 0.25, 0.13], [0.55, 0.41, 0.24])}[params.get("tone", "oak")]
        warp = fbm(P, (30, 1.2, 30), seed, 3)
        rings = np.hypot(P[0] - 0.05, P[2] - 0.031) + 0.006 * warp + 0.0015 * fbm(P, (90, 4, 90), seed + 1, 2)
        late = smoothstep(0.55, 0.9, np.abs(np.sin(rings * 2 * math.pi * fq(120))))
        pores = smoothstep(0.6, 0.75, fbm(P, (500, 14, 500), seed + 2, 2))
        colour = mix(tone[1], tone[0], late * 0.75)
        colour = mix(colour, tone[0], pores * 0.35)
        colour = colour * (0.85 + 0.3 * fbm(P, (8, 2, 8), seed + 4, 2))[..., None]
        rough = 0.72 + 0.1 * late
        height = -0.00009 * late - 0.00005 * pores
        return colour, rough, np.zeros(shape), height
    if kind == "wrap":
        pitch = params.get("pitch", 0.022)
        phase = (V / pitch + U / W) % 1.0
        ridge = smoothstep(0.0, 0.16, phase) * smoothstep(1.0, 0.8, phase)
        grain = fbm(P, (220, 220, 220), seed, 3)
        colour = mix([0.03, 0.015, 0.008], [0.13, 0.066, 0.034], ridge)
        colour = colour * (0.8 + 0.4 * grain)[..., None]
        shine = ridge * smoothstep(0.55, 0.8, fbm(P, (12, 12, 12), seed + 1, 2))
        colour = mix(colour, [0.24, 0.13, 0.07], shine * 0.45)
        rough = 0.82 - 0.22 * ridge * (0.5 + shine)
        height = 0.00045 * ridge + 0.00005 * grain
        return colour, rough, np.zeros(shape), height
    if kind == "leather":
        # Oxblood leather: a fine grain, soft darker creases, scuffed lighter at the edges; a board's outer face is
        # blind-tooled with a double border and a lozenge, the lines filled with gilt.
        grain = fbm(P, (fq(220), fq(220), fq(220)), seed, 3)
        cloud = fbm(P, (14, 14, 14), seed + 1, 3)
        colour = mix([0.045, 0.011, 0.008], [0.095, 0.026, 0.016], 0.6 * grain + 0.4 * cloud)
        height = 0.00008 * grain
        metal = np.zeros(shape)
        gilt = np.zeros(shape)
        if params.get("tooled") and params.get("cap"):
            lines = smoothstep(0.0011, 0.0003, np.abs(edge - 0.008)) + smoothstep(0.0011, 0.0003, np.abs(edge - 0.0115))
            cx, cy = W / 2, H / 2
            lozenge = np.abs(U - cx) / (W * 0.3) + np.abs(V - cy) / (H * 0.32)
            lines = lines + smoothstep(0.016, 0.005, np.abs(lozenge - 1.0))
            lines = lines + smoothstep(0.03, 0.01, np.abs(lozenge - 0.55))
            gilt = np.clip(lines, 0, 1) * (0.75 + 0.25 * grain)
            colour = mix(colour, [0.5, 0.34, 0.1], gilt)
            metal = 0.85 * gilt
            height = height - 0.00035 * gilt
        scuff = smoothstep(0.007, 0.0, edge) * (0.5 + 0.5 * grain)
        if params.get("spine") and not params.get("cap"):
            scuff = scuff + 0.35 * smoothstep(0.6, 0.8, fbm(P, (40, 40, 40), seed + 2, 2))
        scuff = np.clip(scuff, 0, 1) * (1 - gilt)
        colour = mix(colour, [0.2, 0.085, 0.05], scuff * 0.6)
        rough = 0.6 + 0.15 * grain - 0.12 * scuff - 0.25 * gilt
        return colour, rough, metal, height
    if kind == "brass":
        patina = smoothstep(0.5, 0.75, fbm(P, (60, 60, 60), seed, 4))
        colour = mix([0.6, 0.42, 0.15], [0.16, 0.15, 0.07], patina * 0.8)
        wear = smoothstep(0.003, 0.0, edge)
        colour = mix(colour, [0.85, 0.66, 0.3], wear * 0.6)
        rough = 0.35 + 0.35 * patina - 0.15 * wear
        metal = 1 - 0.6 * patina
        height = -0.0001 * patina
        return colour, np.clip(rough, 0.1, 1), metal, height
    if kind == "pages":
        coord = U if params.get("lines") == "u" else V
        span = W if params.get("lines") == "u" else H
        stripes = fbm((coord, np.zeros(shape), np.zeros(shape)), (fq(400), 0, 0), seed, 2)
        stripes = stripes * 0.6 + 0.4 * noise(coord * fq(900), V * 3 if params.get("lines") == "u" else U * 3, np.zeros(shape), seed + 1)
        colour = mix([0.42, 0.36, 0.24], [0.68, 0.6, 0.43], stripes)
        dirt = smoothstep(0.012, 0.0, np.minimum(coord, span - coord)) if params.get("lines") == "u" else smoothstep(0.012, 0.0, np.minimum(V, H - V))
        colour = mix(colour, [0.3, 0.24, 0.14], dirt * 0.5)
        return colour, 0.9 - 0.05 * stripes, np.zeros(shape), 0.00012 * stripes
    if kind == "feather":
        # The vane: barbs from the shaft (v = 0) back and out, with darker bars across.
        barbs = np.abs(np.sin((U * 0.55 - V) * 2 * math.pi * fq(400)))
        bars = smoothstep(0.45, 0.7, np.abs(np.sin(U * 2 * math.pi * fq(45) + 6 * fbm(P, (40, 40, 40), seed, 2))))
        base = [0.44, 0.06, 0.035] if params.get("dyed") else [0.62, 0.6, 0.55]
        dark = [0.2, 0.025, 0.015] if params.get("dyed") else [0.3, 0.28, 0.25]
        colour = mix(base, dark, bars * 0.55)
        colour = colour * (0.82 + 0.18 * barbs)[..., None]
        return colour, 0.85 + 0.05 * barbs, np.zeros(shape), 0.00005 * barbs
    if kind == "sinew":
        bands = np.abs(np.sin(V * 2 * math.pi * fq(700)))
        colour = mix([0.36, 0.27, 0.15], [0.55, 0.44, 0.27], bands * fbm(P, (300, 300, 300), seed, 2))
        return colour, 0.7, np.zeros(shape), 0.00008 * bands
    if kind == "horn":
        streak = fbm(P, (400, 30, 400), seed, 3)
        colour = mix([0.03, 0.025, 0.02], [0.16, 0.12, 0.08], streak)
        return colour, 0.4, np.zeros(shape), 0.00002 * streak
    raise ValueError(f"unknown paint kind {kind}")


def island_points(island, U, V):
    """3D noise coordinates: a wrapped island samples a cylinder of its perimeter, so its seam does not show."""
    if island["params"].get("wrap"):
        radius = island["w"] / (2 * math.pi)
        theta = 2 * math.pi * U / island["w"]
        return (radius * np.cos(theta), V, radius * np.sin(theta))
    # A flat island samples a plane turned 30 degrees, so lattice thresholds do not line up with its edges.
    return (0.866 * U - 0.5 * V, 0.5 * U + 0.866 * V, np.full(U.shape, 0.37))


def layout(islands, size):
    """Shelf-pack every island at the largest texel density (px per metre) that fits; each rectangle is (x, y, w, h,
    turned) in pixels with ``PAD`` on every side, turned when the island is taller than wide."""
    density = 1600.0
    while density > 10:
        boxes = []
        for index, island in enumerate(islands):
            w = max(1, math.ceil(island["w"] * density * island["params"].get("scale", 1.0))) + 2 * PAD
            h = max(1, math.ceil(island["h"] * density * island["params"].get("scale", 1.0))) + 2 * PAD
            turned = h > w
            boxes.append((index, h if turned else w, w if turned else h, turned))
        order = sorted(boxes, key=lambda box: (-box[2], -box[1], box[0]))
        rects, x, y, row = [None] * len(islands), 0, 0, 0
        fits = True
        for index, w, h, turned in order:
            if w > size:
                fits = False
                break
            if x + w > size:
                x, y, row = 0, y + row, 0
            if y + h > size:
                fits = False
                break
            rects[index] = (x, y, w, h, turned)
            x += w
            row = max(row, h)
        if fits:
            return density, rects
        density *= 0.94
    raise ValueError("islands do not fit the atlas")


def paint_atlas(islands, size):
    density, rects = layout(islands, size)
    DENSITY[0] = density
    colour = np.zeros((size, size, 3))
    colour[:] = [0.2, 0.18, 0.16]
    rough = np.full((size, size), 0.8)
    metal = np.zeros((size, size))
    height = np.zeros((size, size))
    for index, (island, (x, y, w, h, turned)) in enumerate(zip(islands, rects)):
        px = np.arange(w) + 0.5 - PAD
        py = np.arange(h) + 0.5 - PAD
        scale = density * island["params"].get("scale", 1.0)
        DENSITY[0] = scale
        gx, gy = np.meshgrid(px / scale, py / scale)
        U, V = (gy, gx) if turned else (gx, gy)
        P = island_points(island, U, V)
        c, r, m, hgt = paint_island(island, P, U, V, 101 + 7 * index)
        # Height in metres per pixel of this island's own density, so the normal map's slope is the same everywhere.
        hgt = hgt * scale / density
        colour[y:y + h, x:x + w] = c
        rough[y:y + h, x:x + w] = r
        metal[y:y + h, x:x + w] = m
        height[y:y + h, x:x + w] = hgt
    return density, rects, colour, rough, metal, height


def downsample(a, factor):
    if factor == 1:
        return a
    h, w = a.shape[:2]
    return a.reshape(h // factor, factor, w // factor, factor, *a.shape[2:]).mean(axis=(1, 3))


def to_srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, 12.92 * c, 1.055 * np.power(c, 1 / 2.4) - 0.055)


def save_png(name, rgb, colour_space, directory):
    h, w = rgb.shape[:2]
    rgba = np.concatenate([rgb, np.ones((h, w, 1))], axis=2)
    # 8-bit quantised first, so the PNG holds exactly these bytes.
    rgba = np.round(np.clip(rgba, 0, 1) * 255) / 255
    image = bpy.data.images.new(name, w, h, alpha=False, float_buffer=False)
    image.colorspace_settings.name = colour_space
    image.pixels.foreach_set(rgba.astype(np.float32).ravel())
    path = os.path.join(directory, f"{name}.png")
    image.filepath_raw = path
    image.file_format = "PNG"
    image.save()
    return image


def textures(islands, size, directory, item):
    density, rects, colour, rough, metal, height = paint_atlas(islands, size)
    gy, gx = np.gradient(height)
    strength = density  # metres of height per pixel step -> slope
    normal = np.stack([-gx * strength, -gy * strength, np.ones(gx.shape)], axis=2)
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    data = size // 2
    normal = downsample(normal, 2)
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    orm = np.stack([np.ones((size, size)), np.clip(rough, 0, 1), np.clip(metal, 0, 1)], axis=2)
    base = save_png(f"{item}.base", to_srgb(colour), "sRGB", directory)
    orm_image = save_png(f"{item}.orm", downsample(orm, 2), "Non-Color", directory)
    normal_image = save_png(f"{item}.normal", normal * 0.5 + 0.5, "Non-Color", directory)
    return density, rects, {"baseColor": [size, size], "metallicRoughness": [data, data], "normal": [data, data]}, (base, orm_image, normal_image)


def material(name, images):
    base, orm, normal = images
    result = bpy.data.materials.new(name)
    result.use_nodes = True
    nodes, links = result.node_tree.nodes, result.node_tree.links
    shader = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = base
    links.new(tex.outputs["Color"], shader.inputs["Base Color"])
    tex_orm = nodes.new("ShaderNodeTexImage")
    tex_orm.image = orm
    split = nodes.new("ShaderNodeSeparateColor")
    links.new(tex_orm.outputs["Color"], split.inputs["Color"])
    links.new(split.outputs[1], shader.inputs["Roughness"])
    links.new(split.outputs[2], shader.inputs["Metallic"])
    tex_normal = nodes.new("ShaderNodeTexImage")
    tex_normal.image = normal
    normal_map = nodes.new("ShaderNodeNormalMap")
    links.new(tex_normal.outputs["Color"], normal_map.inputs["Color"])
    links.new(normal_map.outputs["Normal"], shader.inputs["Normal"])
    return result


# ---------------------------------------------------------------- run

def validate(arguments, inputs):
    if (type(arguments) is not dict or set(arguments) != {"schemaVersion", "item", "level"} or arguments["schemaVersion"] != 1
            or arguments["item"] not in ITEMS or type(arguments["level"]) is not int or not 0 <= arguments["level"] < LEVELS):
        raise ValueError(f"textured equipment takes schemaVersion 1, an item of {sorted(ITEMS)} and a level 0..{LEVELS - 1}")
    if inputs:
        raise ValueError("textured equipment takes no inputs")


def build(item, level):
    builder = Builder(level)
    ITEMS[item][0](builder)
    return builder


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    item, level = arguments["item"], arguments["level"]
    _builder, roles, frames, node, size, budget = ITEMS[item]
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    reference = build(item, 0)
    builder = reference if level == 0 else build(item, level)
    if [(i["mat"], i["kind"]) for i in builder.islands] != [(i["mat"], i["kind"]) for i in reference.islands]:
        raise ValueError(f"{item} level {level} registers other islands than level 0")
    directory = tempfile.mkdtemp(prefix="textured-equipment-")
    density, rects, sizes, images = textures(reference.islands, size, directory, item)
    count = len(builder.tris)
    if count > budget:
        raise ValueError(f"textured item {item} level {level} has {count} triangles, over its budget of {budget}")
    names = [m for m in MATERIALS if any(t[2] == m for t in builder.tris)]
    mesh = bpy.data.meshes.new(f"{node}-geometry")
    mesh.from_pydata([(v.x, -v.z, v.y) for v in builder.verts], [], [t[0] for t in builder.tris])
    for name in names:
        mesh.materials.append(material(name, images))
    uv = mesh.uv_layers.new(name="UVMap")
    for polygon, (index, uvs, mat, island) in zip(mesh.polygons, builder.tris):
        polygon.material_index = names.index(mat)
        polygon.use_smooth = True
        x, y, w, h, turned = rects[island]
        scale = density * reference.islands[island]["params"].get("scale", 1.0)
        for loop, (u, v) in zip(polygon.loop_indices, uvs):
            iu, iv = (v, u) if turned else (u, v)
            uv.data[loop].uv = ((x + PAD + iu * scale) / size, (y + PAD + iv * scale) / size)
    mesh.set_sharp_from_angle(angle=SHARP_ANGLE)
    mesh.validate()
    obj = bpy.data.objects.new(node, mesh)
    grip = bpy.data.objects.new("grip", None)
    for o in (obj, grip):
        bpy.context.scene.collection.objects.link(o)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    grip.select_set(True)
    bpy.context.view_layer.objects.active = obj
    verts = builder.verts
    lows = [min(v[i] for v in verts) for i in range(3)]
    highs = [max(v[i] for v in verts) for i in range(3)]
    geometry_bytes = b"".join(float(c).hex().encode("ascii") + b"\n" for v in mesh.vertices for c in v.co)
    geometry_bytes += b"".join((",".join(str(i) for i in f.vertices) + ":" + str(f.material_index) + "\n").encode("ascii") for f in mesh.polygons)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_image_format="AUTO",
        export_yup=True, export_texcoords=True, export_normals=True, export_tangents=False,
        export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": RECIPE, "item": item, "level": level, "roles": roles,
            "frames": {k: list(v) for k, v in frames.items()},
            "unit": "meter", "axes": "right-handed-y-up", "origin": "grip", "gripNode": "grip", "triangleCount": count,
            "bounds": {"min": [round(c, 6) for c in lows], "max": [round(c, 6) for c in highs]},
            "materials": names, "islands": len(reference.islands), "texelDensity": round(density, 3), "textures": sizes,
            "geometrySha256": hashlib.sha256(geometry_bytes).hexdigest()}
