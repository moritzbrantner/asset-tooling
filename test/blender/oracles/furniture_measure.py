"""Measures furniture for the parity checks of the furniture groups (docs/oracle-parity.md), the oracle's and the
groups' with this one script, in the oracle's environment:

  <infinigen-env>/bin/python -I furniture_measure.py <jobs.json>

A job is {name, kind, mesh, parts} or {name, kind, control, size, parts}: an .npz of furniture_oracle.py, a .glb of a
run, or the plain shape "box" of `size`, all of it the first part. `kind` says what it is measured as ("table", "chair", "bench" or "sofa"), and
`parts` which material slots are which part, by index for an .npz and by material name for a .glb. A job may leave
parts out with `without` (["base"] for a table with nothing under its top), and may name a second mesh as `same` (with
`sameParts`): the report then says how far the two are from being one mesh. Prints one JSON object per name:

  triangles, size   of the whole piece, the size along each axis in metres
  bottom, middle    its lowest point, and where the middle of its footprint is
  mapped            for each part whether every triangle of it has UVs; unassigned, the triangles of no part
  same              against the second mesh, both stood on the floor: `points`, the furthest a point of either is from
                    the nearest of the other; `mapped`, the same with each corner's UV beside its place (metres, and
                    UVs here are metres too); `triangles` of both, part by part. With `sameWithin`, metres, the UVs
                    are judged by themselves as well: `maps`, the furthest a corner's UV is from the nearest UV among
                    the other mesh's corners within that distance of its place, and `lone`, the corners of either
                    that have none there (none, where `points` is within that distance)
  through           with `through`, for a piece with a seat: metres that what stands on the floor rises above the
                    seat's upper face, at the most anywhere; less than 0 where it stays below the face everywhere.
                    The upper face is the seat's top with the upper half of a rounded edge
  metrics         the numbers below

Points in the same place are one, so a piece is what is connected. Lengths are metres, in Blender's axes with Z up and
the floor at the piece's lowest point. A table has a `top` and a `base`:
  height, length, depth, thickness  of the top: its upper face over the floor, and its own size
  loopX, loopY, loopZ  how far in from the top's sides its next points are, as shares of its length, depth and
                    thickness: the loops that say how round it gets when subdivided
  cornerCut, edgeCut  how far the top stops short of a box's corners seen from above, and of its edges seen from the
                    front: 0 for a box
  feet, stretchers  the pieces of the base that reach the floor (4 legs, 1 pedestal, 2 frames), and those that do not
  loops             how many closed rings the base's pieces have (a frame with a rail along the floor is one)
  standX, standY    how far out the base stands on the floor, as a share of half the top's length and depth
  holdX, holdY      the same where it meets the top
  girthLow, girthHigh  the outline of the base cut level at a quarter and at nine tenths of its height, all pieces
                    together: thin legs have a short one, a pedestal's foot a long one
  reachLow, reachHigh  how far those outlines are from the table's middle on average: splayed legs are further out low
  stretcherHeight   the stretchers' middle height as a share of the base's, 0 without
  baseArea          square metres of the base's surface
  triangles, topTriangles, baseTriangles
  open              edges with a triangle on one side only: 0 for closed pieces

A chair is taken apart by what is connected and not by its slots, which Infinigen deals out by seed: what stands on the
floor is its legs, the piece with the most level surface its seat, what is under the seat's upper face its stretchers
and what reaches over it its back, of which the highest piece is the rail and the others are slats:
  height            of the whole chair
  seatHeight, seatDepth, seatWidth, seatThickness  of the seat: its upper face over the floor, and its own size
  frontBow, rearBow how far its front and rear edges reach beyond its corners
  seatCorner, backCorner  how far seat and back stop short of the corners of the box round them, seen from above and
                    from the front: what rounding takes off
  backHeight, backWidth, backDepth  of the back: over the seat, across, and from front to rear at its foot
  backLean, backBow how far behind its foot its top is, and its middle behind the line between the two, over its height
  backPieces        the pieces of the back: 1 for a panel
  slatWidth, slatDepth, slatTriangles, railHeight  of a slat and of the rail, 0 for a panel
  railLoopX, railLoopY  metres from the rail's sides to its next points: its loops, while its edges are as built
  legs, stretchers, stretcherHeight, standX, standY, girthLow, girthHigh, reachLow, reachHigh  as a table's, of the
                    legs under the seat's lowest point
  triangles, open

A bench is measured as a chair, with one number more:
  loops             how many closed rings the pieces on the floor have (a frame with a rail along the floor is one)

A sofa is taken apart into its closed parts: what is connected, with parts that only touch taken apart again where
Infinigen's weld joined them. On the floor stand its two arms, the board behind the back cushions and the board under
the seat; off the floor are its seat cushions, its back cushions, the cords along their seams and a round arm's roll:
  depth, width, height  of the whole sofa
  seatHeight        the seat cushions' highest point over the floor
  cushions, backCushions  how many of each
  cushionDepth, cushionWidth, cushionThickness  of a seat cushion; seatSpan, how much of the sofa's width they take
  seatLoop, backLoop, boardLoop  metres from a side to the next points, of a seat cushion, a back cushion and the
                    board under the seat: the loops that say how round they get when subdivided
  seatCrown, backCrown  how far the middle of a seat cushion's upper face, and of a back cushion's faces, is over the rim
  backCushionHeight, backCushionThickness, backLean  of a back cushion: how high it reaches, how thick it is across
                    its longer direction, and how far that direction is from upright, in radians
  backHeight, backThickness  of the board behind the back cushions; boardHeight, of the one under the seat
  arms, armHeight, armThickness, armLength  the arms
  armFront          an arm's height over its front tenth against its rear tenth: under 1 where it falls to the front
  armFoot           an arm's width on the floor against at its top
  armTriangles      of an arm: 108 square, 428 round, 252 angular
  cords, cordThickness  the cords, and how thick the one that lies most level is from its lowest point to its highest
  triangles, open

A job may also give `sameShift`, metres to move the second mesh by before the two are compared: Infinigen's sofa has
its rear face on X = 0, the group's stands over the origin. And `sameMapShift`, metres to slide the first mesh's UVs by
before that: a control with its texture out of place.
"""
import json
import struct
import sys
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

NEAR = .01  # metres from the floor or from the top that still count as reaching it
CUTS = (.25, .9)  # of the base's height: below the lowest stretcher and above the highest
UP = np.sqrt(.5)  # of a face's normal along Z: more, and the face looks up more than sideways
COMPONENTS = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTHS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def glb(path):
    """A run's mesh: positions in Blender's axes, triangles, each triangle's material name and each corner's UV (as
    Blender has it, V upwards), NaN without a UV map."""
    data = Path(path).read_bytes()
    length = struct.unpack_from("<I", data, 12)[0]
    document, binary = json.loads(data[20:20 + length]), data[28 + length:]

    def accessor(index):
        made = document["accessors"][index]
        view = document["bufferViews"][made["bufferView"]]
        kind, width = np.dtype(COMPONENTS[made["componentType"]]), WIDTHS[made["type"]]
        start, step = view.get("byteOffset", 0) + made.get("byteOffset", 0), view.get("byteStride", kind.itemsize * width)
        rows = np.lib.stride_tricks.as_strided(np.frombuffer(binary, np.uint8, offset=start), (made["count"], kind.itemsize * width), (step, 1))
        return np.ascontiguousarray(rows).view(kind).reshape(made["count"], width)

    positions, triangles, names, maps = [], [], [], []
    for mesh in document["meshes"]:
        for primitive in mesh["primitives"]:
            local = accessor(primitive["indices"]).reshape(-1, 3).astype(np.int64)
            x, y, z = accessor(primitive["attributes"]["POSITION"]).astype(float).T
            if "TEXCOORD_0" in primitive["attributes"]:
                u, v = accessor(primitive["attributes"]["TEXCOORD_0"]).astype(float).T
                maps.append(np.column_stack([u, 1 - v])[local])
            else:
                maps.append(np.full((len(local), 3, 2), np.nan))
            triangles.append(local + sum(len(part) for part in positions))
            positions.append(np.column_stack([x, -z, y]))
            names += [document["materials"][primitive["material"]]["name"] if "material" in primitive else None] * len(local)
    return np.concatenate(positions), np.concatenate(triangles), np.array(names, dtype=object), np.concatenate(maps)


def box(size):
    """A box of `size` standing on the floor: a shape that is no furniture."""
    corners = np.array([[x, y, z] for x in (-.5, .5) for y in (-.5, .5) for z in (0, 1)]) * size
    quads = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return corners, np.array([face for a, b, c, d in quads for face in ((a, b, c), (a, c, d))])


def load(job, mesh="mesh", parts="parts"):
    """Positions, triangles, each triangle's part (None for no part) and each corner's UV."""
    if "control" in job and mesh == "mesh":
        points, faces = box(np.array(job["size"], dtype=float))
        return points, faces, np.array([next(iter(job["parts"]))] * len(faces), dtype=object), np.full((len(faces), 3, 2), np.nan)
    if job[mesh].endswith(".npz"):
        with np.load(job[mesh]) as data:
            points, faces, slots = data["positions"].astype(float), data["triangles"].astype(np.int64), data["slots"]
            maps = data["uv"].astype(float) if "uv" in data.files else np.full((len(faces), 3, 2), np.nan)
    else:
        points, faces, slots, maps = glb(job[mesh])
    part = np.array([None] * len(faces), dtype=object)
    for name, members in job[parts].items():
        part[np.isin(slots, members)] = name
    kept = ~np.isin(part, job.get("without", [])) if mesh == "mesh" else np.ones(len(faces), dtype=bool)
    return points, faces[kept], part[kept], maps[kept]


def welded(points, faces):
    """The same triangles on points of which no two are in the same place."""
    used, renumbered = np.unique(faces, return_inverse=True)
    _, first, same = np.unique(points[used].astype(np.float32), axis=0, return_index=True, return_inverse=True)
    faces = same.reshape(-1)[renumbered.reshape(-1, 3)]
    return points[used][first], faces[(faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])]


def pieces(points, faces):
    """The connected pieces of some triangles, each as (points, triangles)."""
    if not len(faces):
        return []
    points, faces = welded(points, faces)
    pairs = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]]])
    _, label = connected_components(coo_matrix((np.ones(len(pairs)), pairs.T), shape=(len(points), len(points))), directed=False)
    made = []
    for piece in np.unique(label[faces[:, 0]]):
        own = faces[label[faces[:, 0]] == piece]
        used, renumbered = np.unique(own, return_inverse=True)
        made.append((points[used], renumbered.reshape(-1, 3)))
    return made


def edges(faces):
    """Every edge of some triangles once, with how many triangles it is on."""
    sides = np.sort(np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]]), axis=1)
    return np.unique(sides, axis=0, return_counts=True)


def area(points, faces):
    a, b, c = (points[faces[:, corner]] for corner in range(3))
    return float(np.linalg.norm(np.cross(b - a, c - a), axis=1).sum() / 2)


def cut(points, faces, height):
    """A level cut through some triangles: the length of its outline, and how far that is from the Z axis on average."""
    above = points[faces][:, :, 2] > height
    crossed = faces[above.any(axis=1) & ~above.all(axis=1)]
    if not len(crossed):
        return 0.0, 0.0
    ends = []
    for first, second in ((0, 1), (1, 2), (2, 0)):
        a, b = points[crossed[:, first]], points[crossed[:, second]]
        through = (a[:, 2] > height) != (b[:, 2] > height)
        share = np.where(through, (height - a[:, 2]) / np.where(through, b[:, 2] - a[:, 2], 1), np.nan)
        ends.append(a + (b - a) * share[:, None])
    ends = np.stack(ends, axis=1)  # two of a triangle's three sides are cut
    order = np.argsort(np.isnan(ends[:, :, 0]), axis=1, kind="stable")[:, :2]
    start, end = (ends[np.arange(len(ends)), order[:, side]] for side in range(2))
    long = np.linalg.norm(end - start, axis=1)
    return float(long.sum()), float((long * np.linalg.norm((start + end)[:, :2] / 2, axis=1)).sum() / max(long.sum(), 1e-12))


def table(points, faces, part):
    floor = points[:, 2].min()
    top, base = points[np.unique(faces[part == "top"])], pieces(points, faces[part == "base"])
    if not len(top):
        raise ValueError("a table has a top")
    under = top[:, 2].min() - floor
    half = np.ptp(top[:, :2], axis=0) / 2
    middle = (top[:, :2].min(axis=0) + top[:, :2].max(axis=0)) / 2
    standing = [piece for piece in base if piece[0][:, 2].min() < floor + NEAR]
    hanging = [piece for piece in base if piece[0][:, 2].min() >= floor + NEAR]
    everything = np.concatenate([piece[0] for piece in base]) if base else np.zeros((0, 3))

    def out(level):
        """How far out the base's points at a level are, as shares of the top's half length and half depth."""
        near = everything[np.abs(everything[:, 2] - floor - level) < NEAR]
        return (np.abs(near[:, :2] - middle).max(axis=0) / half).tolist() if len(near) else [0.0, 0.0]

    whole = welded(points, faces[part == "base"]) if base else (np.zeros((0, 3)), np.zeros((0, 3), dtype=np.int64))
    centred = whole[0] - [*middle, 0]
    (girth_low, reach_low), (girth_high, reach_high) = (cut(centred, whole[1], floor + under * share) for share in CUTS)
    loops = 0
    for piece_points, piece_faces in base:
        loops += 1 - (len(piece_points) - len(edges(piece_faces)[0]) + len(piece_faces)) // 2
    sides, count = edges(welded(points, faces)[1])
    centre = (top.min(axis=0) + top.max(axis=0)) / 2
    off = np.abs(top - centre) / (np.ptp(top, axis=0) / 2)  # 0 at the top's middle, 1 on its sides

    def loop(axis):
        """How far in from a side the next points of the top are, as a share of its size that way."""
        inside = off[:, axis][off[:, axis] < 1 - 1e-6]
        return float((1 - inside.max()) / 2) if len(inside) else .5

    return {
        "height": float(top[:, 2].max() - floor), "length": float(half[0] * 2), "depth": float(half[1] * 2), "thickness": float(np.ptp(top[:, 2])),
        "loopX": loop(0), "loopY": loop(1), "loopZ": loop(2),
        # A box reaches its corners, where two of these are 1 at once: a rounded one stops short of them.
        "cornerCut": float(2 - (off[:, 0] + off[:, 1]).max()), "edgeCut": float(2 - (off[:, 0] + off[:, 2]).max()),
        "feet": float(len(standing)), "stretchers": float(len(hanging)), "loops": float(loops),
        "standX": out(0)[0], "standY": out(0)[1], "holdX": out(under)[0], "holdY": out(under)[1],
        "girthLow": girth_low, "girthHigh": girth_high, "reachLow": reach_low, "reachHigh": reach_high,
        "stretcherHeight": float(np.mean([piece[0][:, 2].mean() - floor for piece in hanging]) / under) if hanging else 0.0,
        "baseArea": area(*whole), "triangles": float(len(faces)), "topTriangles": float((part == "top").sum()), "baseTriangles": float((part == "base").sum()),
        "open": float((count == 1).sum()),
    }


def level(piece):
    """How much of a piece's surface lies level: a seat's upper and lower faces."""
    a, b, c = (piece[0][piece[1][:, corner]] for corner in range(3))
    return float(np.abs(np.cross(b - a, c - a)[:, 2]).sum() / 2)


def seated(points, faces):
    """A piece with a seat taken apart by what is connected: what stands on the floor, the seat, and the rest."""
    floor = points[:, 2].min()
    every = pieces(points, faces)
    legs = [piece for piece in every if piece[0][:, 2].min() < floor + NEAR]
    rest = [piece for piece in every if piece[0][:, 2].min() >= floor + NEAR]
    if not rest:  # nothing but what stands on the floor: no chair, but it is measured as one
        rest, legs = legs, []
    seat = max(rest, key=level)
    return legs, seat, [piece for piece in rest if piece is not seat]


def merged(pieces_):
    """Several pieces as one (points, triangles)."""
    offsets = np.cumsum([0] + [len(piece[0]) for piece in pieces_[:-1]])
    return np.concatenate([piece[0] for piece in pieces_]), np.concatenate([piece[1] + offset for piece, offset in zip(pieces_, offsets)])


def reached(points, faces, at, chunk=1024):
    """How high some triangles reach over each of the places `at` (x, y), seen from above: NaN where none is over it."""
    a, b, c = (points[faces[:, corner]] for corner in range(3))
    first, second = (b - a)[:, :2], (c - a)[:, :2]
    twice = first[:, 0] * second[:, 1] - first[:, 1] * second[:, 0]
    seen = np.abs(twice) > 1e-14  # a triangle seen edge-on is over nothing
    twice = np.where(seen, twice, 1)
    made = [np.zeros(0)]
    for start in range(0, len(at), chunk):
        off = at[start:start + chunk, None] - a[None, :, :2]
        u = (off[..., 0] * second[:, 1] - off[..., 1] * second[:, 0]) / twice
        v = (first[:, 0] * off[..., 1] - first[:, 1] * off[..., 0]) / twice
        over = seen & (u >= -1e-9) & (v >= -1e-9) & (u + v <= 1 + 1e-9)
        made.append(np.where(over, a[:, 2] + u * (b - a)[:, 2] + v * (c - a)[:, 2], -np.inf).max(axis=1, initial=-np.inf))
    made = np.concatenate(made)
    return np.where(np.isfinite(made), made, np.nan)


def crossings(points, sides, other, other_sides, chunk=1024):
    """Where the edges of one mesh cross those of another, seen from above: the height of either's edge there."""
    q, along = other[other_sides[:, 0]], other[other_sides[:, 1]] - other[other_sides[:, 0]]
    mine, theirs = [np.zeros(0)], [np.zeros(0)]
    for start in range(0, len(sides), chunk):
        p, run = points[sides[start:start + chunk, 0]], points[sides[start:start + chunk, 1]] - points[sides[start:start + chunk, 0]]
        turn = run[:, None, 0] * along[None, :, 1] - run[:, None, 1] * along[None, :, 0]
        gap = q[None, :, :2] - p[:, None, :2]
        crossed = np.abs(turn) > 1e-14
        turn = np.where(crossed, turn, 1)
        s = (gap[..., 0] * along[None, :, 1] - gap[..., 1] * along[None, :, 0]) / turn
        t = (gap[..., 0] * run[:, None, 1] - gap[..., 1] * run[:, None, 0]) / turn
        i, j = np.nonzero(crossed & (s >= 0) & (s <= 1) & (t >= 0) & (t <= 1))
        mine.append(p[i, 2] + s[i, j] * run[i, 2])
        theirs.append(q[j, 2] + t[i, j] * along[j, 2])
    return np.concatenate(mine), np.concatenate(theirs)


def through(points, faces):
    """How far what a seat stands on rises above the seat's upper face, in metres: the most anywhere that both are
    over the same place, so less than 0 where it stays below the face everywhere. None where nothing stands under
    a seat. Both are flat triangles, so the most is at a point of either or where two of their edges cross seen from
    above, and those are all looked at.

    The seat's upper face is what of it looks up more than sideways: its top, with the upper half of a rounded edge.
    The lower half is the seat's side. Infinigen makes a bench's frames as deep as its seat or deeper, so a frame's
    bar stands out of the seat's front side at the corners: that is beside the seat, and not on it."""
    legs, (seat, seat_faces), _ = seated(points, faces)
    if not legs:
        return None
    base, base_faces = merged(legs)
    a, b, c = (seat[seat_faces[:, corner]] for corner in range(3))
    facing = np.cross(b - a, c - a)
    up = seat_faces[facing[:, 2] > UP * np.maximum(np.linalg.norm(facing, axis=1), 1e-30)]
    top = np.unique(up)
    over_base, under_base = crossings(base, edges(base_faces)[0], seat, edges(up)[0])
    above = np.concatenate([base[:, 2] - reached(seat, up, base[:, :2]), reached(base, base_faces, seat[top, :2]) - seat[top, 2], over_base - under_base])
    return float(np.nanmax(above)) if np.isfinite(above).any() else None


def chair(points, faces, part):
    """A chair is taken apart by what is connected, not by its slots: Infinigen gives a chair's parts the same
    material as often as not."""
    floor = points[:, 2].min()
    legs, seat, rest = seated(points, faces)
    top, low = seat[0][:, 2].max(), seat[0][:, 2].min()
    stretchers = [piece for piece in rest if piece[0][:, 2].max() < top]
    back = [piece for piece in rest if piece[0][:, 2].max() >= top]
    lowest, highest = seat[0][:, :2].min(axis=0), seat[0][:, :2].max(axis=0)
    middle, half = (lowest + highest) / 2, (highest - lowest) / 2
    # The seat's corners are at its sides; its front and rear edges bow out beyond them.
    side = seat[0][np.abs(seat[0][:, 1] - middle[1]) > half[1] * .97]
    behind = np.concatenate([piece[0] for piece in back]) if back else np.zeros((0, 3))
    tall = float(behind[:, 2].max() - top) if back else 0.0

    def across(points_, least, most):
        """The middle along X of a back's points between two shares of its height over the seat."""
        band = points_[(points_[:, 2] >= top + tall * least) & (points_[:, 2] <= top + tall * most)]
        return float(band[:, 0].mean()) if len(band) else 0.0

    rail = max(back, key=lambda piece: piece[0][:, 2].max()) if back else None
    slats = [piece for piece in back if piece is not rail]

    def corner(flat):
        """How far a part stops short of the corners of the box round it, seen along one axis: 0 for a box."""
        off = np.abs(flat - (flat.min(axis=0) + flat.max(axis=0)) / 2) / np.maximum(np.ptp(flat, axis=0) / 2, 1e-12)
        return float(2 - off.sum(axis=1).max())

    def loop(along):
        """Metres from a box's side to its next points along one axis."""
        inside = along[along < along.max() - 1e-6]
        return float(along.max() - inside.max()) if len(inside) else 0.0


    under = np.concatenate([piece[0] for piece in legs + stretchers]) if legs or stretchers else np.zeros((0, 3))
    base_points = np.concatenate([piece[0] for piece in legs]) - [*middle, 0] if legs else np.zeros((0, 3))
    base_faces = np.concatenate([piece[1] + offset for piece, offset in zip(legs, np.cumsum([0] + [len(piece[0]) for piece in legs[:-1]]))]) if legs else np.zeros((0, 3), dtype=np.int64)
    (girth_low, reach_low), (girth_high, reach_high) = (cut(base_points, base_faces, floor + (low - floor) * share) for share in CUTS)
    feet = under[under[:, 2] < floor + NEAR]
    sides, count = edges(welded(points, faces)[1])
    return {
        "height": float(points[:, 2].max() - floor), "seatHeight": float(top - floor), "seatDepth": float(half[0] * 2), "seatWidth": float(half[1] * 2), "seatThickness": float(top - low),
        "frontBow": float(highest[0] - side[:, 0].max()), "rearBow": float(side[:, 0].min() - lowest[0]),
        "backHeight": tall, "backLean": (across(behind, -1, .15) - across(behind, .85, 2)) / tall if back else 0.0,
        "backWidth": float(np.ptp(behind[:, 1])) if back else 0.0, "backPieces": float(len(back)),
        "slatWidth": float(np.mean([np.ptp(piece[0][:, 1]) for piece in slats])) if slats else 0.0,
        "railHeight": float(np.ptp(rail[0][:, 2])) if slats else 0.0,
        "legs": float(len(legs)), "stretchers": float(len(stretchers)),
        "standX": float(np.abs(feet[:, 0] - middle[0]).max() / half[0]) if len(feet) else 0.0, "standY": float(np.abs(feet[:, 1] - middle[1]).max() / half[1]) if len(feet) else 0.0,
        "girthLow": girth_low, "girthHigh": girth_high, "reachLow": reach_low, "reachHigh": reach_high,
        "stretcherHeight": float(np.mean([piece[0][:, 2].mean() - floor for piece in stretchers]) / (low - floor)) if stretchers else 0.0,
        "seatCorner": corner(seat[0][:, :2]), "backCorner": corner(behind[:, 1:]) if back else 0.0,
        "backBow": (across(behind, .4, .6) - (across(behind, -1, .15) + across(behind, .85, 2)) / 2) / tall if back else 0.0,
        "backDepth": float(np.ptp(behind[behind[:, 2] <= top + tall * .15][:, 0])) if back else 0.0,
        "slatDepth": float(np.mean([np.ptp(piece[0][:, 0]) for piece in slats])) if slats else 0.0, "slatTriangles": float(np.mean([len(piece[1]) for piece in slats])) if slats else 0.0,
        "railLoopX": loop(rail[0][:, 0]) if slats else 0.0, "railLoopY": loop(rail[0][:, 1]) if slats else 0.0,
        "triangles": float(len(faces)), "open": float((count == 1).sum()),
    }


def maps_apart(mine, theirs, within):
    """Two meshes' corners, each a place and a UV. The furthest a corner's UV is from the nearest UV among the other
    mesh's corners within `within` metres of its place (None where no corner has one there), and how many corners of
    either have none there. A place on a seam has a UV for each side, so the nearest of them is the one to judge by."""
    mine, theirs = (np.unique(corners.astype(np.float32), axis=0).astype(float) for corners in (mine, theirs))
    pairs = cKDTree(mine[:, :3]).sparse_distance_matrix(cKDTree(theirs[:, :3]), within, output_type="ndarray")
    off = np.linalg.norm(mine[pairs["i"], 3:] - theirs[pairs["j"], 3:], axis=1)
    nearest = [np.full(len(mine), np.inf), np.full(len(theirs), np.inf)]
    np.minimum.at(nearest[0], pairs["i"], off)
    np.minimum.at(nearest[1], pairs["j"], off)
    nearest = np.concatenate(nearest)
    found = np.isfinite(nearest)
    return float(nearest[found].max()) if found.any() else None, int((~found).sum())


def same(job, points, faces, part, maps):
    """How far a job's mesh and its second one are from being the same, both stood on the floor."""
    other, other_faces, other_part, other_maps = load(job, "same", "sameParts")
    other = other + np.array(job.get("sameShift", [0, 0, 0]), dtype=float)
    corners = lambda points, faces, maps: np.column_stack([(points - [0, 0, points[:, 2].min()])[faces].reshape(-1, 3), maps.reshape(-1, 2)])
    mine, theirs = corners(points, faces, maps), corners(other, other_faces, other_maps)
    mine[:, 3:] += np.array(job.get("sameMapShift", [0, 0]), dtype=float)
    furthest = lambda a, b: float(max(cKDTree(a).query(b)[0].max(), cKDTree(b).query(a)[0].max()))
    names = sorted(set(part) | set(other_part), key=str)
    mapped = not np.isnan(mine).any() and not np.isnan(theirs).any()
    report = {
        "points": furthest(mine[:, :3], theirs[:, :3]), "mapped": furthest(mine, theirs) if mapped else None,
        "triangles": {str(name): [int((part == name).sum()), int((other_part == name).sum())] for name in names},
    }
    if "sameWithin" in job:
        report["maps"], report["lone"] = maps_apart(mine, theirs, job["sameWithin"]) if mapped else (None, None)
    return report


def bench(points, faces, part):
    """A bench is measured as a chair, which it is but for its width and for what it stands on: `legs` are 4 legs, 2
    frames or the 4 to 10 legs of a grid. `loops` tells a frame with a rail along the floor, as for a table."""
    floor = points[:, 2].min()
    standing = [piece for piece in pieces(points, faces) if piece[0][:, 2].min() < floor + NEAR]
    loops = sum(1 - (len(piece_points) - len(edges(piece_faces)[0]) + len(piece_faces)) // 2 for piece_points, piece_faces in standing)
    return {**chair(points, faces, part), "loops": float(loops)}


def parts(points, faces, least=12):
    """The closed parts some triangles were built of, each as (points, triangles). Infinigen welds a sofa's points
    that are in the same place, which joins parts that happen to touch: a round arm's roll to its block always, an
    arm's foot to a board's loop on a sofa in some thousands. A point with more than one fan of triangles round it is
    such a joint, and is taken apart into one point per fan. What is left of a face two parts shared, less than
    `least` triangles, is no part."""
    points, faces = welded(points, faces)
    sides = np.sort(np.stack([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]], axis=1), axis=2).reshape(-1, 2)
    first = np.stack([faces[:, 0], faces[:, 1], faces[:, 2]], axis=1).reshape(-1)  # the point a triangle's side starts at
    corner = np.arange(faces.size)  # a side's number is its first corner's; its second corner is the triangle's next
    after = corner - corner % 3 + (corner % 3 + 1) % 3
    order = np.lexsort(sides.T[::-1])
    key = sides[order]
    alike = (key[1:] == key[:-1]).all(axis=1)
    runs = np.concatenate([[0], np.cumsum(~alike)])
    twice = np.bincount(runs)[runs] == 2  # a side between exactly two triangles joins their fans at both its ends
    one, other = order[twice][0::2], order[twice][1::2]
    # Two triangles on one side run along it in opposite directions, or the same where one is turned over.
    same = first[one] == first[other]
    links = np.concatenate([
        np.stack([one, np.where(same, other, after[other])], axis=1),
        np.stack([after[one], np.where(same, after[other], other)], axis=1),
    ])
    _, fan = connected_components(coo_matrix((np.ones(len(links)), links.T), shape=(faces.size, faces.size)), directed=False)
    apart = fan.reshape(-1, 3)
    place = np.zeros((fan.max() + 1, 3))
    place[fan] = points[faces.reshape(-1)]
    pairs = np.concatenate([apart[:, [0, 1]], apart[:, [1, 2]]])
    _, label = connected_components(coo_matrix((np.ones(len(pairs)), pairs.T), shape=(len(place), len(place))), directed=False)
    made = []
    for piece in np.unique(label[apart[:, 0]]):
        own = apart[label[apart[:, 0]] == piece]
        if len(own) >= least:
            used, renumbered = np.unique(own, return_inverse=True)
            made.append((place[used], renumbered.reshape(-1, 3)))
    return made


def sofa(points, faces, part):
    """A sofa is taken apart into its closed parts (`parts`), as Infinigen gives all of it one material. Of the parts
    on the floor the two furthest out to either side are the arms, the one of the others that ends nearest the rear is
    the board behind the back cushions, and the last is the board under the seat. Of the parts off the floor those
    with a hole through them are the cords along the seams and those over an arm are its roll; the others are
    cushions, the lower half of them seat cushions."""
    floor = points[:, 2].min()
    every = parts(points, faces)
    low, high = points[np.unique(faces)].min(axis=0), points[np.unique(faces)].max(axis=0)
    size = high - low
    bounds = lambda piece: (piece[0].min(axis=0), piece[0].max(axis=0))
    extent = lambda piece, axis: float(np.ptp(piece[0][:, axis]))
    holes = lambda piece: 1 - (len(piece[0]) - len(edges(piece[1])[0]) + len(piece[1])) // 2
    middle = lambda piece: sum(bounds(piece)) / 2
    standing = sorted((piece for piece in every if piece[0][:, 2].min() < floor + NEAR), key=lambda piece: abs(middle(piece)[1] - (low[1] + high[1]) / 2))
    arms, boards = (standing[-2:], standing[:-2]) if len(standing) >= 4 else ([], standing)
    boards = sorted(boards, key=lambda piece: piece[0][:, 0].max())
    behind, under = (boards[0] if len(boards) > 1 else None), (boards[-1] if boards else None)
    lifted = [piece for piece in every if piece[0][:, 2].min() >= floor + NEAR]
    cords = [piece for piece in lifted if holes(piece) > 0]
    over = lambda piece, arm: bounds(arm)[0][1] <= middle(piece)[1] <= bounds(arm)[1][1]
    rolls = [piece for piece in lifted if holes(piece) <= 0 and any(over(piece, arm) for arm in arms)]
    def together(some):
        """Several parts as one."""
        starts = np.cumsum([0] + [len(piece[0]) for piece in some[:-1]])
        return np.concatenate([piece[0] for piece in some]), np.concatenate([piece[1] + start for piece, start in zip(some, starts)])

    # An arm is measured with its roll.
    arms = [together([arm] + [roll for roll in rolls if over(roll, arm)]) for arm in arms]
    cushions = sorted((piece for piece in lifted if holes(piece) <= 0 and not any(piece is roll for roll in rolls)), key=lambda piece: middle(piece)[2])
    seats, backs = cushions[:(len(cushions) + 1) // 2], cushions[(len(cushions) + 1) // 2:]
    mean = lambda values: float(np.mean(values)) if len(values) else 0.0

    def loop(piece, axis):
        """Metres from a piece's side to its next points along one axis: its loop."""
        along = piece[0][:, axis]
        inside = along[along < along.max() - 1e-6]
        return float(along.max() - inside.max()) if len(inside) else 0.0

    def crown(piece):
        """How far the middle of a seat cushion's upper face is over its rim."""
        own = piece[0]
        rim = own[own[:, 1] > own[:, 1].max() - 1e-6]
        return float(own[:, 2].max() - rim[:, 2].max())

    def lean(piece):
        """A back cushion's longer direction seen from the side, in radians from upright; its thickness across that;
        and how far the middle of its faces stands over their rims, which is half of what its side is thinner by."""
        own = piece[0]
        flat = own[:, [0, 2]] - own[:, [0, 2]].mean(axis=0)
        _, _, axes = np.linalg.svd(flat, full_matrices=False)
        across = flat @ axes[1]
        return float(np.arctan2(abs(axes[0][0]), abs(axes[0][1]))), float(np.ptp(across)), float((np.ptp(across) - np.ptp(across[own[:, 1] > own[:, 1].max() - 1e-6])) / 2)

    def front(piece):
        """How high an arm is over its front tenth against over its rear tenth: less than 1 where it falls to the front."""
        own = piece[0]
        along = (own[:, 0] - own[:, 0].min()) / max(np.ptp(own[:, 0]), 1e-12)
        return float(own[along > .9][:, 2].max() / max(own[along < .1][:, 2].max(), 1e-12))

    def foot(piece):
        """How wide an arm is on the floor against at its top: more than 1 where it is wider below."""
        own = piece[0]
        return float(np.ptp(own[own[:, 2] < floor + NEAR][:, 1]) / max(np.ptp(own[own[:, 2] > own[:, 2].max() - NEAR][:, 1]), 1e-12))

    leans = [lean(piece) for piece in backs]
    sides, count = edges(welded(points, faces)[1])
    return {
        "depth": float(size[0]), "width": float(size[1]), "height": float(size[2]),
        "seatHeight": float(max(piece[0][:, 2].max() for piece in seats) - floor) if seats else 0.0,
        "cushions": float(len(seats)), "backCushions": float(len(backs)),
        "cushionDepth": mean([extent(piece, 0) for piece in seats]), "cushionWidth": mean([extent(piece, 1) for piece in seats]), "cushionThickness": mean([extent(piece, 2) for piece in seats]),
        "seatSpan": float((max(bounds(piece)[1][1] for piece in seats) - min(bounds(piece)[0][1] for piece in seats)) / size[1]) if seats else 0.0,
        "seatLoop": mean([loop(piece, 1) for piece in seats]), "seatCrown": mean([crown(piece) for piece in seats]),
        "backCushionHeight": mean([extent(piece, 2) for piece in backs]), "backCushionThickness": mean([thick for _, thick, _ in leans]), "backLean": mean([angle for angle, _, _ in leans]),
        "backLoop": mean([loop(piece, 1) for piece in backs]), "backCrown": mean([bulge for _, _, bulge in leans]),
        "backHeight": float(behind[0][:, 2].max() - floor) if behind else 0.0, "backThickness": extent(behind, 0) if behind else 0.0,
        "boardHeight": float(under[0][:, 2].max() - floor) if under else 0.0, "boardLoop": loop(under, 1) if under else 0.0,
        "arms": float(len(arms)), "armHeight": mean([piece[0][:, 2].max() - floor for piece in arms]), "armThickness": mean([extent(piece, 1) for piece in arms]), "armLength": mean([extent(piece, 0) for piece in arms]),
        "armFront": mean([front(piece) for piece in arms]), "armFoot": mean([foot(piece) for piece in arms]), "armTriangles": mean([len(piece[1]) for piece in arms]),
        "cords": float(len(cords)), "cordThickness": float(min(min(extent(piece, axis) for axis in range(3)) for piece in cords)) if cords else 0.0,
        "triangles": float(len(faces)), "open": float((count == 1).sum()),
    }


MEASURES = {"table": table, "chair": chair, "bench": bench, "sofa": sofa}


def measure(job):
    points, faces, part, maps = load(job)
    low, high = points[np.unique(faces)].min(axis=0), points[np.unique(faces)].max(axis=0)
    report = {
        "triangles": len(faces), "size": (high - low).tolist(), "bottom": float(low[2]), "middle": ((low + high) / 2)[:2].tolist(),
        "mapped": {name: bool(not np.isnan(maps[part == name]).any() and (np.ptp(maps[part == name].reshape(-1, 6), axis=1) > 0).all()) for name in job["parts"] if (part == name).any()},
        "unassigned": int((part == None).sum()),  # noqa: E711, an array of objects
        "metrics": MEASURES[job["kind"]](points, faces, part),
    }
    if "same" in job:
        report["same"] = same(job, points, faces, part, maps)
    if job.get("through"):
        report["through"] = through(points, faces)
    return report


print(json.dumps({job["name"]: measure(job) for job in json.loads(Path(sys.argv[1]).read_text())}))
