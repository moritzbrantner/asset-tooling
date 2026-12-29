"""The animal animation kit's game meshes (docs/animal-animations.md, docs/kit-standard.md#creatures-and-characters): few triangles,
laid as rings along the bones and fitted to a detailed source that is only ever baked from.

A recipe declares this file as the Python input ``skins`` and calls ``bind(rig, bake, bodies)``. ``game_mesh`` takes the source
(a CC0 animal on its profile, reshaped) and casts rays from the bones to it: the trunk with the neck and head as one tube, each leg as one
that starts inside the body, the tail, the ears and the horns. There are loops at every joint and nowhere else without need; what the rings
leave out (eyes, muscles, hooves' clefts, folds) reaches the animal through the maps. Weights are the source's own at the nearest place.
The left half is fitted and mirrored. Mirrored parts share their texels, one unit aside until ``settle_uvs`` puts them back.
"""
import heapq
import math

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

R = BAKE = BODIES = None


def bind(rig, bake, bodies):
    global R, BAKE, BODIES
    R, BAKE, BODIES = rig, bake, bodies


# Where the rings lie: (bone, share of its length). The trunk's first bone runs from the rump to the hips.
TRUNK = (("Rump", 0.3), ("Rump", 0.75), ("Body", 0.25), ("Body", 0.8), ("Spine", 0.5), ("Chest", 0.0), ("Chest", 0.6), ("Neck", 0.0), ("Neck2", 0.0), ("Neck3", 0.0), ("Neck3", 0.75),
         ("Head", 0.15), ("Head", 0.36), ("Head", 0.62), ("Head", 0.84), ("Head", 0.97))
# The same for a small animal, whose rings would crowd.
SMALL_TRUNK = (("Rump", 0.35), ("Body", 0.0), ("Body", 0.8), ("Spine", 0.6), ("Chest", 0.4), ("Neck", 0.2), ("Neck3", 0.0), ("Head", 0.1), ("Head", 0.38), ("Head", 0.66), ("Head", 0.92))
SMALL_LEG = (("Shoulder", 0.1), ("Shoulder", 0.62), ("Leg", 0.1), ("Leg", 0.7), ("Shin", 0.0), ("Shin", 0.35), ("Paw", 0.1), ("Paw", 1.0))
LEG = (("Shoulder", 0.15), ("Shoulder", 0.65), ("Leg", 0.1), ("Leg", 0.7), ("Shin", 0.0), ("Shin", 0.3), ("Shin", 0.85), ("Paw", 0.4), ("Paw", 1.0))


# What the kit itself added to a source: few triangles already, taken over as they are.
KEPT = ("horn", "antler", "udder", "beard", "wool")


class Net:
    """The game mesh while it is laid: vertices, triangles, texture places and which of them the mirror repeats."""

    def __init__(self, number):
        self.co, self.faces, self.uvs, self.chart = [], [], [], 40 * number

    def ring(self, points):
        self.co += [Vector(p) for p in points]
        return list(range(len(self.co) - len(points), len(self.co)))

    def face(self, corners, uvs, inside):
        pairs = list(zip(corners, uvs))
        if len(pairs) == 4:
            p = [self.co[c] for c in corners]
            pieces = ((0, 1, 2), (0, 2, 3)) if (p[0] - p[2]).length <= (p[1] - p[3]).length + 1e-9 else ((0, 1, 3), (1, 2, 3))
        else:
            pieces = ((0, 1, 2),)
        for piece in pieces:
            chosen = [pairs[i] for i in piece]
            if len({c for c, _ in chosen}) < 3:
                continue
            a, b, c = (self.co[v] for v, _ in chosen)
            if (b - a).cross(c - a).dot((a + b + c) / 3 - inside) < 0:
                chosen = chosen[::-1]
            self.faces.append(tuple(v for v, _ in chosen))
            self.uvs.append(tuple(tuple(uv) for _, uv in chosen))

    def tube(self, rows, middles, closed=True, seam=0):
        """Quads between rings of equally many vertices (or a single one). A ``closed`` ring is cut open at ``seam``; an open one is a
        half ring from the back to the belly."""
        self.chart += 1
        count = max(len(row) for row in rows)
        steps = count if closed else count - 1
        order = [(seam + k) % count for k in range(count + 1)] if closed else list(range(count))
        run, places = 0.0, []
        for r, row in enumerate(rows):
            run += (middles[r] - middles[r - 1]).length if r else 0.0
            arc = [0.0]
            for a, b in zip(order, order[1:]):
                arc.append(arc[-1] + ((self.co[row[b]] - self.co[row[a]]).length if len(row) > 1 else 0.0))
            places.append([Vector((self.chart * 5 + run, v - arc[-1] / 2)) for v in arc])
        for r in range(len(rows) - 1):
            inside = (middles[r] + middles[r + 1]) / 2
            for i in range(steps):
                a, b = order[i], order[i + 1]
                corners = [(rows[r][a % len(rows[r])], places[r][i]), (rows[r][b % len(rows[r])], places[r][i + 1]), (rows[r + 1][b % len(rows[r + 1])], places[r + 1][i + 1]), (rows[r + 1][a % len(rows[r + 1])], places[r + 1][i])]
                kept = []
                for corner in corners:
                    if corner[0] not in [c for c, _ in kept]:
                        kept.append(corner)
                if len(kept) > 2:
                    self.face([c for c, _ in kept], [u for _, u in kept], inside)

    def cap(self, row, hub, inside, closed=True):
        """Close a ring with a fan round ``hub``, an island of its own."""
        self.chart += 1
        middle = sum((self.co[v] for v in row), Vector()) / len(row)
        x = (self.co[row[0]] - middle).normalized()
        y = max(((self.co[v] - middle) - x * (self.co[v] - middle).dot(x) for v in row), key=lambda d: d.length).normalized()
        flat = lambda p: Vector((self.chart * 5 + (p - middle).dot(x), (p - middle).dot(y)))
        centre = self.ring([hub])[0]
        pairs = list(zip(row, row[1:] + (row[:1] if closed else [])))
        for a, b in pairs:
            self.face((a, b, centre), (flat(self.co[a]), flat(self.co[b]), flat(hub)), inside)


class Source:
    """The detailed animal, cut into the parts the game mesh is laid over, with rays and weights to ask."""

    def __init__(self, obj, places, tags):
        self.names, self.held = BODIES.weights_of(obj)
        self.co = BODIES.coords(obj)
        mesh = obj.data
        self.faces = [tuple(p.vertices) for p in mesh.polygons]
        region = np.empty(len(self.faces), dtype=np.int32)
        mesh.attributes["region"].data.foreach_get("value", region)
        tag = [tags[i] for i in region]
        self.places = places
        share = lambda *names: self.held[:, [i for i, name in enumerate(self.names) if name.startswith(names)]].sum(1)
        leg = {side: self.held[:, [i for i, name in enumerate(self.names) if name[-2:] == side and name[:-2] in ("Shoulder", "Leg", "Shin", "Paw")]].sum(1) for side in ("FL", "HL", "FR", "HR")}
        self.lower = {side: self.held[:, [i for i, name in enumerate(self.names) if name[-2:] == side and name[:-2] in ("Leg", "Shin", "Paw")]].sum(1) for side in leg}
        ear, tail = {s: share(f"Ear{s}") for s in "LR"}, share("Tail")
        of = lambda values, face: sum(values[v] for v in face) / len(face)
        self.parts = {name: [] for name in ("trunk", "FL", "HL", "FR", "HR", "EarL", "EarR", "tail", "hornL", "hornR", "keptL", "keptR", "keptM", "other")}
        links = {}
        for face in self.faces:  # each loose piece of the source, to tell a middle one from one of a pair
            for v in face:
                links.setdefault(v, set()).update(face)
        piece = {}
        for v in links:
            if v not in piece:
                found, todo = {v}, [v]
                while todo:
                    for other in links[todo.pop()] - found:
                        found.add(other)
                        todo.append(other)
                piece.update({i: found for i in found})
        for face, name in zip(self.faces, tag):
            right = "R" if of(self.co[:, 1], face) < 0 else "L"
            if name in ("Horns",):
                part = "horn" + right
            elif name in KEPT:
                part = "keptM" if min(self.co[v][1] for v in piece[face[0]]) < -1e-6 < 1e-6 < max(self.co[v][1] for v in piece[face[0]]) else "kept" + right
            elif "Eye" in name:
                part = "other"
            elif of(tail, face) > 0.5:
                part = "tail"
            elif of(ear["L"], face) > 0.5 or of(ear["R"], face) > 0.5:
                part = "Ear" + right
            else:
                part = max(leg, key=lambda side: of(leg[side], face))
                part = part if of(leg[part], face) > 0.5 else "trunk"
            self.parts[part].append(face)
            if part in leg and max(of(self.lower[part], face), 0) < 0.5:  # shoulder and haunch belong to both: the leg starts inside the body
                self.parts["trunk"].append(face)
        self.points = [Vector(p) for p in self.co]
        self.trees = {}
        self.whole = BVHTree.FromPolygons(self.points, self.faces)

    def tree(self, part):
        if part not in self.trees:
            self.trees[part] = BVHTree.FromPolygons(self.points, self.parts[part])
        return self.trees[part]

    def out(self, part, centre, direction, reach):
        """How far the part's surface is from ``centre``: the last way out of it without a wide gap; None where there is none."""
        tree, start, found = self.tree(part), 0.0, None
        for _ in range(12):
            hit, normal, _, distance = tree.ray_cast(centre + direction * start, direction, reach - start)
            if hit is None:
                break
            at = start + distance
            if normal.dot(direction) > 0:
                if found is not None and at > 1.5 * found + 0.02 * reach:
                    break
                found = at
            start = at + 1e-5
            if start >= reach:
                break
        return found

    def section(self, part, at, along):
        """Where the plane through ``at`` across ``along`` cuts the part: points on its edges."""
        out = []
        for face in self.parts[part]:
            for a, b in zip(face, face[1:] + face[:1]):
                if a < b:
                    da, db = (self.points[a] - at).dot(along), (self.points[b] - at).dot(along)
                    if (da < 0) != (db < 0):
                        out.append(self.points[a].lerp(self.points[b], da / (da - db)))
        return out

    def weights(self, point):
        """The source's weights at the nearest place of its surface."""
        hit, _, index, _ = self.whole.find_nearest(point)
        face = self.faces[index]
        near = np.array([1 / max((hit - self.points[v]).length, 1e-6) for v in face])
        return (self.held[list(face)] * (near / near.sum())[:, None]).sum(0)


def filled(values, closed):
    """Radii with their gaps (None) bridged between the neighbours that have one."""
    count = len(values)
    known = [i for i, v in enumerate(values) if v is not None]
    if not known:
        return None
    out = []
    for i, value in enumerate(values):
        if value is None:
            ways = [(abs(i - k) if not closed else min(abs(i - k), count - abs(i - k)), values[k]) for k in known]
            ways.sort(key=lambda w: w[0])
            near = ways[:2]
            value = sum(v / d for d, v in near) / sum(1 / d for d, _ in near)
        out.append(value)
    return out


def path_places(path, stations):
    """(point, direction) for each (bone, share) along ``path``: bone -> (head, tail). Directions turn gently at the joints."""
    names = list(path)
    out = []
    for bone, t in stations:
        a, b = path[bone]
        i = names.index(bone)
        d = (b - a).normalized()
        if t < 0.5 and i:
            before = (path[names[i - 1]][1] - path[names[i - 1]][0]).normalized()
            d = before.lerp(d, 0.5 + t).normalized()
        elif t > 0.5 and i < len(names) - 1:
            after = (path[names[i + 1]][1] - path[names[i + 1]][0]).normalized()
            d = d.lerp(after, t - 0.5).normalized()
        out.append((a.lerp(b, t), d))
    turned = []
    for i, (at, d) in enumerate(out):  # and never so sharply that two rings cross
        before, after = out[max(i - 1, 0)][1], out[min(i + 1, len(out) - 1)][1]
        turned.append((at, (before + d * 2 + after).normalized()))
    return turned


def lay_trunk(net, source, places, half, height, stations):
    """The trunk, neck and head: rings of ``half`` steps from the back to the belly on one side."""
    points = [Vector(p) for face in source.parts["trunk"] for p in (source.co[v] for v in face)]
    hips = places["Body"][0]
    rump = min(p.x for p in points)
    high = [p.z for p in points if p.x < rump + 0.12 * height]
    path = {"Rump": (Vector((rump, 0, 0.5 * (min(high) + max(high)))), hips), **{bone: places[bone] for bone in ("Body", "Spine", "Chest", "Neck", "Neck2", "Neck3", "Head")}}
    rows, middles = [], []
    Y = Vector((0, 1, 0))
    for (bone, _), (at, along) in zip(stations, path_places(path, stations)):
        along = Vector((along.x, 0, along.z)).normalized()
        up = along.cross(Y).normalized() * -1
        up = up if (up.z > 0 or (abs(up.z) < 1e-6 and up.x < 0)) else -up
        if along.z > 0.75:  # a steep neck: its back is behind it
            up = Vector((-abs(up.x), 0, up.z))
        reach = 0.6 * height
        for _ in range(3):
            above, below = source.out("trunk", at, up, reach), source.out("trunk", at, -up, reach)
            if above is None or below is None:
                break
            at = at + up * (above - below) / 2
        radii = []
        for k in range(half + 1):
            a = math.pi * k / half
            found = []
            for side in (1, -1):
                d = up * math.cos(a) + Y * side * math.sin(a)
                away = source.out("trunk", at, d, reach)
                if away is not None:
                    found.append(away)
            radii.append(sum(found) / len(found) if found else None)
        # where a leg or the tail is cut out of the source, the ring closes over the gap; a stray long ray is drawn in
        radii = filled(radii, False) or [0.05 * height] * (half + 1)
        middle = float(np.median(radii))
        radii = [min(r, 1.75 * middle) for r in radii]
        swell = 1 / math.cos(math.pi / half / 2) ** 0.8
        ring = [at + (up * math.cos(math.pi * k / half) + Y * math.sin(math.pi * k / half)) * radii[k] * (swell if 0 < k < half else 1) for k in range(half + 1)]
        for k in (0, half):
            ring[k].y = 0.0
        rows.append(ring)
        middles.append(at)
    laid = [net.ring(ring) for ring in rows]
    net.tube(laid, middles, closed=False)
    nose = places["Head"][1]
    ahead = (middles[-1] - middles[-2]).normalized()
    snout = max(((p - middles[-1]).dot(ahead) for p in points if p.x > middles[-1].x and abs((p - middles[-1]).z) < 0.1 * height), default=0.015 * height)
    net.cap(laid[0], Vector((rump, 0, middles[0].z)), middles[1], closed=False)
    net.cap(laid[-1], middles[-1] + ahead * max(snout, 0.0), middles[-2], closed=False)


def lay_leg(net, source, places, leg, around, stations, height, flank):
    """A leg from inside the body to the ground."""
    path = {bone: places[bone + leg] for bone in ("Shoulder", "Leg", "Shin", "Paw")}
    ankle, toe = path["Paw"]
    points = [Vector(source.co[v]) for face in source.parts[leg] for v in face]
    foot = [p for p in points if p.z < 0.04 * height]
    middle = Vector(((min(p.x for p in foot) + max(p.x for p in foot)) / 2, (min(p.y for p in foot) + max(p.y for p in foot)) / 2, 0))
    path["Paw"] = (ankle, middle)
    X, Y = Vector((1, 0, 0)), Vector((0, 1, 0))
    rows, middles = [], []
    for r, ((bone, t), (at, along)) in enumerate(zip(stations, path_places(path, stations))):
        if bone == "Paw":
            along = Vector((0.15 * (1 - t), 0, -1)).normalized()
        ahead = (X - along * along.x).normalized()
        out = along.cross(ahead).normalized()
        out = out if out.y > 0 else -out
        at = at + Vector((0, 0, 0.012 * height)) if t == 1.0 and bone == "Paw" else at
        reach = (0.3 if bone in ("Shoulder", "Leg") else 0.12) * height
        cut = source.section(leg, at, along)
        if cut and not (bone == "Paw" and t == 1.0):  # stand in the middle of the limb, wherever the bone runs
            for axis in (ahead, out):
                values = [(p - at).dot(axis) for p in cut]
                at = at + axis * (min(values) + max(values)) / 2
        if r == 0:  # the first ring hides inside the body
            at = Vector((at.x, at.y * 0.55, at.z))
        directions = [ahead * math.cos(2 * math.pi * k / around) + out * math.sin(2 * math.pi * k / around) for k in range(around)]
        radii = [source.out(leg, at, d, reach) for d in directions]
        radii = filled(radii, True) or [0.05 * height] * around
        middle = float(np.median(radii))
        swell = 1 / math.cos(math.pi / around) ** 0.7
        shrink = 0.5 if r == 0 else 1.0
        ring = [at + d * min(radius, 1.6 * middle) * swell * shrink for d, radius in zip(directions, radii)]
        if bone == "Shoulder" and r:  # the muscle rises out of the flank instead of standing on it
            flush = []
            for p in ring:
                hit, normal, _, _ = flank.find_nearest(p)
                stands = (p - hit).dot(normal)
                flush.append(p - normal * 0.8 * stands if stands > 0 and normal.y > 0.35 and p.y > 0 else p)
            ring = flush
        if bone == "Paw" and t == 1.0:
            ring = [Vector((p.x, p.y, 0.0)) for p in ring]
            at = Vector((at.x, at.y, 0.0))
        rows.append(ring)
        middles.append(at)
    laid = [net.ring(ring) for ring in rows]
    seam = min(range(around), key=lambda k: rows[3][k].y)  # cut on the leg's inside
    net.tube(laid, middles, seam=seam)
    net.cap(laid[0], middles[0] - (middles[1] - middles[0]) * 0.15, middles[1])
    net.cap(laid[-1], middles[-1].copy(), middles[-2])


def along_mesh(source, part, root):
    """How far every vertex of a part is from its root along the mesh: what orders a curled tail or a horn."""
    links = {}
    for face in source.parts[part]:
        for a, b in zip(face, face[1:] + face[:1]):
            d = (source.points[a] - source.points[b]).length
            links.setdefault(a, []).append((b, d))
            links.setdefault(b, []).append((a, d))
    if not links:
        return {}
    near = min((source.points[v] - root).length for v in links)
    away = {v: (source.points[v] - root).length for v in links if (source.points[v] - root).length < near * 1.3 + 1e-4}
    queue = [(d, v) for v, d in away.items()]
    heapq.heapify(queue)
    while queue:
        d, v = heapq.heappop(queue)
        if d > away.get(v, math.inf):
            continue
        for other, step in links[v]:
            if d + step < away.get(other, math.inf):
                away[other] = d + step
                heapq.heappush(queue, (d + step, other))
    return away


def lay_shoot(net, source, part, root, around, shares, height, middle=False, flat=False, detail_band=0.13):
    """A tail, an ear or a horn: rings round the middles of slices at ``shares`` of its length along the mesh, drawn to a point."""
    away = along_mesh(source, part, root)
    if not away:
        return
    longest = max(away.values())
    order = sorted(away.items())
    slices = []
    for share in shares:
        band = [source.points[v] for v, d in order if abs(d - share * longest) < detail_band * longest] or [source.points[order[-1][0]]]
        centre = sum(band, Vector()) / len(band)
        if middle:
            centre.y = 0
        slices.append((centre, band))
    tip = max(order, key=lambda item: item[1])[0]
    end = source.points[tip].copy()
    if middle:
        end.y = 0
    rows, middles = [], []
    for i, (centre, band) in enumerate(slices):
        after = slices[i + 1][0] if i + 1 < len(slices) else end
        before = slices[i - 1][0] if i else root
        along = (after - before).normalized() if (after - before).length > 1e-6 else Vector((0, 0, 1))
        spread = np.array([(p - centre) - along * (p - centre).dot(along) for p in band])
        _, _, axes = np.linalg.svd(spread, full_matrices=True)
        wide = Vector(axes[0])
        wide = (wide - along * wide.dot(along)).normalized()
        if middle:
            wide = Vector((0, 1, 0))
        deep = along.cross(wide).normalized()
        w = max(abs(Vector(p).dot(wide)) for p in spread)
        d = max(abs(Vector(p).dot(deep)) for p in spread)
        if middle:  # a tail's root spreads into the rump: the rings stay as thick as the tail is
            usual = 1.35 * float(np.median([min((q - c).length for c, _ in slices) for _, b in slices for q in b]))
            w, d = min(w, usual), min(d, usual)
        w, d = max(w, 0.004 * height), max(d, 0.004 * height)
        rows.append([centre + wide * w * math.cos(2 * math.pi * (k + (0.5 if around == 4 and not flat else 0)) / around) * (1.1 if around < 6 else 1) + deep * d * math.sin(2 * math.pi * (k + (0.5 if around == 4 and not flat else 0)) / around) * (1.1 if around < 6 else 1) for k in range(around)])
        middles.append(centre)
    if middle and slices:  # a tail starts inside the body
        first, away_from = slices[0][0], (root - slices[0][0])

        inward = away_from.normalized() * 0.05 * height if away_from.length > 1e-6 else Vector((0.05 * height, 0, 0))
        rows.insert(0, [first + (p - first) * 0.8 + inward for p in rows[0]])
        middles.insert(0, first + inward)
    laid = [net.ring(ring) for ring in rows]
    laid.append(net.ring([end]))
    middles.append(end)
    net.tube(laid, middles)


def lay_ear(net, source, places, shares, height):
    """An ear: a leaf of four corners a ring, straight along its bone."""
    root, tip = places["EarL"]
    points = [source.points[v] for v in dict.fromkeys(v for face in source.parts["EarL"] for v in face)]
    if not points:
        return
    along = (tip - root).normalized()
    reach = max((p - root).dot(along) for p in points)
    off = np.array([(p - root) - along * (p - root).dot(along) for p in points])
    _, _, axes = np.linalg.svd(off - off.mean(0), full_matrices=True)
    wide = Vector(axes[0])
    wide = (wide - along * wide.dot(along)).normalized()
    deep = along.cross(wide).normalized()
    rows, middles = [], []
    for share in shares:
        band = [p for p in points if abs((p - root).dot(along) - share * reach) < 0.16 * reach] or points
        w = [(p - root).dot(wide) for p in band]
        d = [(p - root).dot(deep) for p in band]
        at = root + along * share * reach + wide * (min(w) + max(w)) / 2 + deep * (min(d) + max(d)) / 2
        a, b = max((max(w) - min(w)) / 2, 0.006 * height), max((max(d) - min(d)) / 2, 0.005 * height)
        rows.append([at + wide * a, at + deep * b, at - wide * a, at - deep * b])
        middles.append(at)
    end = max(points, key=lambda p: (p - root).dot(along)).copy()
    laid = [net.ring(ring) for ring in rows] + [net.ring([end])]
    net.tube(laid, [*middles, end])


def keep_pieces(net, source, side):
    """The parts the kit itself added to the source (horns, antlers, an udder) as they are: ``side`` "L", or "M" for the middle ones."""
    faces = source.parts["kept" + side]
    if not faces:
        return
    index = {v: i for i, v in zip(range(len(net.co), len(net.co) + 10 ** 6), dict.fromkeys(v for face in faces for v in face))}
    net.co += [source.points[v].copy() for v in index]
    charts = {}
    for face in faces:
        a, b, c = (source.points[v] for v in face[:3])
        n = (b - a).cross(c - a)
        axis = max(range(3), key=lambda k: abs(n[k]))
        key = (axis, n[axis] > 0)

        if key not in charts:
            net.chart += 1
            charts[key] = net.chart
        u, v = [k for k in range(3) if k != axis]
        net.faces.append(tuple(index[i] for i in face))
        net.uvs.append(tuple((charts[key] * 5 + source.points[i][u], source.points[i][v]) for i in face))


def game_mesh(obj, places, tags, spec):
    """The game mesh over the source ``obj``, with its weights, its texture layout and the mirrored half one unit aside."""
    height = spec["height"]
    source = Source(obj, places, tags)
    detail = spec.get("net", {})
    half, around = detail.get("trunk", 4), detail.get("leg", 5 if detail.get("small") else 6)
    left, halves, whole = Net(0), Net(1), Net(2)
    lay_trunk(halves, source, places, half, height, SMALL_TRUNK if detail.get("small") else TRUNK)
    flank = BVHTree.FromPolygons(halves.co, halves.faces)
    for leg in ("FL", "HL"):
        lay_leg(left, source, places, leg, around, SMALL_LEG if detail.get("small") else LEG, height, flank)
    lay_ear(left, source, places, detail.get("ear", (0.04, 0.42)), height)
    keep_pieces(left, source, "L")
    if source.parts["hornL"]:
        lay_shoot(left, source, "hornL", Vector((places["Head"][0].x, 0.02 * height, places["Head"][0].z + 0.05 * height)), 4, (0.1, 0.45, 0.75), height)
    lay_shoot(whole, source, "tail", places["Tail"][0], detail.get("tail_around", 4), detail.get("tail", (0.08, 0.4, 0.72)), height, middle=True, detail_band=0.13 if len(detail.get("tail", (1, 1, 1))) < 5 else 0.06)
    keep_pieces(whole, source, "M")
    return assembled(obj, source, halves, left, whole, spec)


def assembled(obj, source, halves, left, whole, spec):
    """Join the nets and their mirror images, lay the islands into one atlas and take the weights. The twin of a mirrored part uses
    the same texels; it lies one unit aside for the bake. A coat of patches (``asymmetric``) gives the trunk's right side its own."""
    co, faces, uvs, twin = [], [], [], []

    def take(net, mirrored=False, weld=False):
        base = len(co)
        co.extend(net.co)
        faces.extend(tuple(base + v for v in face) for face in net.faces)
        uvs.extend(net.uvs)
        twin.extend([False] * len(net.faces))
        if not mirrored:
            return
        other = {}
        for i, p in enumerate(net.co):
            if weld and abs(p.y) < 1e-7:
                other[i] = base + i
            else:
                other[i] = len(co)
                co.append(Vector((p.x, -p.y, p.z)))
        own = weld and spec.get("asymmetric")
        for face, corners in zip(net.faces, net.uvs):
            faces.append(tuple(other[v] for v in reversed(face)))
            uvs.append(tuple((u, v + FAR) if own else (u, v) for u, v in reversed(corners)))
            twin.append(not own)
    take(halves, True, True)
    take(left, True)
    take(whole)

    def mesh_of(name, chosen):
        used = {v: i for i, v in enumerate(dict.fromkeys(v for f in chosen for v in faces[f]))}
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata([tuple(co[v]) for v in used], [], [tuple(used[v] for v in faces[f]) for f in chosen])
        layer = mesh.uv_layers.new(name="UVMap")
        for polygon, f in zip(mesh.polygons, chosen):
            for loop, uv in zip(polygon.loop_indices, uvs[f]):
                layer.data[loop].uv = uv
        made = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(made)
        return made, used
    first = [f for f in range(len(faces)) if not twin[f]]
    holder, _ = mesh_of("pack", first)
    BAKE.pack_shelves([holder], 0.006)
    placed, layer = {}, holder.data.uv_layers[0]
    for polygon, f in zip(holder.data.polygons, first):
        for loop, uv in zip(polygon.loop_indices, uvs[f]):
            placed[uv] = tuple(layer.data[loop].uv)
    bpy.data.objects.remove(holder)
    low, used = mesh_of(obj.name + ".game", range(len(faces)))
    layer = low.data.uv_layers[0]
    for polygon in low.data.polygons:
        for loop, uv in zip(polygon.loop_indices, uvs[polygon.index]):
            u, v = placed[uv]
            layer.data[loop].uv = (u + (1.0 if twin[polygon.index] else 0.0), v)
    BODIES.set_weights(low, source.names, np.array([source.weights(co[v]) for v in used]))
    return low


FAR = 400.0


def settle_uvs(low):
    """After the bake: the twins' texture places back over the half they repeat."""
    for corner in low.data.uv_layers[0].data:
        if corner.uv.x >= 1:
            corner.uv.x -= 1
