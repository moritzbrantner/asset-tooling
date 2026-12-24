"""Measures small plants for the parity checks of the Plant and Flower groups (docs/oracle-parity.md), the oracle's and
the groups' with this one script, in the oracle's environment:

  <infinigen-env>/bin/python -I plant_measure.py <jobs.json>

A job is {name, mesh, parts} or {name, control, parts}: an .npz of plant_oracle.py, a .glb of a run, or the plain shape
"ball". `parts` says which material slots are which part, by index for an .npz and by material name for a .glb:
{"blade": [...], "stalk": [...]}. Prints one JSON object per name: how many blades, stalks and stems it has, its lowest
point (`bottom`), the stem's `foot` and the stem's own lowest point (`stemBottom`), its `size` along each axis, whether
every triangle of a part has UVs (`mapped`), of `each` blade the height of its foot and its angle, and the `metrics`
below.

A plant is taken apart by what is connected: every connected piece of the blade slots is one blade (a leaf without its
stalk, or a petal), and of the stalk slots the piece with the most triangles is the stem and the others are stalks.
A flower head is read the same way: its petals are the blades, its centre is the stem and the grains on it the stalks.
Two things differ, and a job says so: `"loose": true` where the stalks carry no blades, so a blade leaves the stem at
its own foot, and `"step"`, the degrees from one blade to the next round the stem (137.5, the golden angle, if not given).
Lengths are metres and angles degrees, in Blender's axes with Z up. Of every blade:
  foot, tip      its two ends along its longest direction, the foot being the one nearer the stem
  length, width  from foot to tip, and the most it is across that
  full           its area over length times width: about a half for a leaf that runs to a point, more for an oval
  arch           how far it bulges out of the straight line from foot to tip, upwards counted positive, over its length
  angle          of that line above level; footAngle, the same of its first third; roll, of its width against level
A plant has the mean of each over its blades, and:
  leaves, stalks, stems  how many blades, stalks and stems it has
  lengthVariety, angleVariety  how far its blades differ: the deviation of their lengths over the mean, and of their angles
  gapVariety     the deviation of the angles between neighbouring blades seen from above, over their mean
  spiral         how far the places where the blades leave the stem are from a spiral of the job's step from each to
                 the next, in degrees round the stem on average: 0 for blades laid out that way
  height, below  from its lowest to its highest point, and the share of that under the stem's foot
  reach          the furthest a blade gets from the stem's foot, seen from above
  area, cover    of all blades, in square metres and over the disc of that reach
  low, midLow, midHigh, high  the shares of that area in the four quarters of the blades' height
  stalkLength, stalkShare, stalkThick  a stalk's length, that over stalk and blade together, and its thickness
  firstLeaf      where on the stem the lowest leaf leaves it, as a share of the stem's length
  stemHeight, stemRadius, stemLean  of the stem: its height, its radius at the foot and how far its top leans from upright
  stemSpan       half of what the stem takes up across, seen from above: a flat centre's radius
  stemBow        how far the stem's points are from the straight line through its foot and top, over that radius: more
                 for a stem that bends
  triangles, bladeTriangles, stalkTriangles, stemTriangles  of the whole plant, of one blade, of one stalk and of the stem
"""
import json
import struct
import sys
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

GOLDEN = 137.5
FIRST = 1 / 3  # the share of a blade its foot's angle is read from
COMPONENTS = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTHS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def glb(path):
    """A run's mesh: positions in Blender's axes, triangles, each triangle's material name and whether it has a UV map."""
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

    positions, triangles, names, mapped = [], [], [], []
    for mesh in document["meshes"]:
        for primitive in mesh["primitives"]:
            faces = accessor(primitive["indices"]).reshape(-1, 3).astype(np.int64) + sum(len(part) for part in positions)
            x, y, z = accessor(primitive["attributes"]["POSITION"]).astype(float).T
            positions.append(np.column_stack([x, -z, y]))
            triangles.append(faces)
            names += [document["materials"][primitive["material"]]["name"] if "material" in primitive else None] * len(faces)
            mapped += ["TEXCOORD_0" in primitive["attributes"]] * len(faces)
    return np.concatenate(positions), np.concatenate(triangles), np.array(names, dtype=object), np.array(mapped)


def ball():
    """A sphere a quarter of a metre across, standing on the ground: a shape that is no plant."""
    rows, columns = 16, 32
    across, round_ = np.meshgrid(np.linspace(0, np.pi, rows + 1), np.linspace(0, 2 * np.pi, columns, endpoint=False), indexing="ij")
    points = .125 * np.column_stack([(np.sin(across) * np.cos(round_)).ravel(), (np.sin(across) * np.sin(round_)).ravel(), 1 - np.cos(across).ravel()])
    at = lambda row, column: row * columns + column % columns
    faces = [face for row in range(rows) for column in range(columns)
             for face in ((at(row, column), at(row + 1, column), at(row + 1, column + 1)), (at(row, column), at(row + 1, column + 1), at(row, column + 1)))]
    return points, np.array(faces)


def load(job):
    """Positions, triangles and each triangle's part: "blade", "stalk" or None."""
    if "control" in job:
        points, faces = ball()
        return points, faces, np.array(["blade"] * len(faces), dtype=object), np.zeros(len(faces), dtype=bool)
    if job["mesh"].endswith(".npz"):
        with np.load(job["mesh"]) as data:
            points, faces, slots, mapped = data["positions"].astype(float), data["triangles"].astype(np.int64), data["slots"], "uv" in data.files
            mapped = np.ptp(data["uv"].reshape(len(faces), -1), axis=1) > 0 if mapped else np.zeros(len(faces), dtype=bool)
    else:
        points, faces, slots, mapped = glb(job["mesh"])
    part = np.array([None] * len(faces), dtype=object)
    for name, members in job["parts"].items():
        part[np.isin(slots, members)] = name
    return points, faces, part, mapped


def pieces(points, faces):
    """The connected pieces of some triangles, points in the same place being one: each as (points, triangles)."""
    if not len(faces):
        return []
    _, first, same = np.unique(points.astype(np.float32), axis=0, return_index=True, return_inverse=True)
    welded, faces = points[first], same.reshape(-1)[faces]
    faces = faces[(faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])]
    pairs = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]]])
    count, label = connected_components(coo_matrix((np.ones(len(pairs)), pairs.T), shape=(len(welded), len(welded))), directed=False)
    made = []
    for piece in np.unique(label[faces[:, 0]]):
        own = faces[label[faces[:, 0]] == piece]
        used, renumbered = np.unique(own, return_inverse=True)
        made.append((welded[used], renumbered.reshape(-1, 3)))
    return made


def areas(points, faces):
    a, b, c = (points[faces[:, corner]] for corner in range(3))
    return np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2, (a + b + c) / 3


def longest(points):
    """The direction a set of points is longest in."""
    return np.linalg.eigh(np.cov((points - points.mean(axis=0)).T))[1][:, -1]


def blade(points, faces, middle):
    area, centres = areas(points, faces)
    along = points @ longest(centres)
    ends = points[[along.argmin(), along.argmax()]]
    foot, tip = ends[np.argsort(np.linalg.norm(ends - middle, axis=1))]
    length = float(np.linalg.norm(tip - foot))
    forward = (tip - foot) / length
    off = (points - foot) - np.outer((points - foot) @ forward, forward)
    across = longest(off)
    out = np.cross(forward, across)
    out = out if out[2] >= 0 else -out
    bulge = off @ out
    width = float(np.ptp(off @ across))
    first = ((centres - foot) @ forward) < length * FIRST
    start = (centres[first] * area[first, None]).sum(axis=0) / area[first].sum() - foot if first.any() else forward
    degrees = lambda sine: float(np.degrees(np.arcsin(np.clip(sine, -1, 1))))
    return {
        "foot": foot, "tip": tip, "area": float(area.sum()), "z": centres[:, 2], "areas": area, "triangles": len(faces),
        "length": length, "width": width, "full": float(area.sum() / max(length * width, 1e-12)),
        "arch": float(bulge[np.abs(bulge).argmax()] / length), "angle": degrees(forward[2]), "footAngle": degrees(start[2] / max(np.linalg.norm(start), 1e-12)),
        "roll": degrees(abs(across[2])), "turn": float(np.degrees(np.arctan2(forward[1], forward[0]))),
    }


def nearer(points, middle):
    """Of a tube's two ends (the middles of the points at each end of its longest direction), the one nearer `middle`."""
    along = points @ longest(points)
    margin = np.ptp(along) * .05
    ends = [points[along <= along.min() + margin].mean(axis=0), points[along >= along.max() - margin].mean(axis=0)]
    return min(ends, key=lambda end: np.linalg.norm(end - middle))


def stem(points):
    """A stem's foot and top (the middles of its lowest and highest points), its radius at the foot, its lean and how
    far its points are from the straight line through foot and top, over that radius."""
    low, high = points[:, 2].min(), points[:, 2].max()
    margin = max((high - low) * .05, 1e-6)
    lowest, highest = points[points[:, 2] <= low + margin], points[points[:, 2] >= high - margin]
    foot, top = lowest.mean(axis=0), highest.mean(axis=0)
    lean = np.degrees(np.arctan2(np.linalg.norm((top - foot)[:2]), max(top[2] - foot[2], 1e-12)))
    radius = float(np.linalg.norm((lowest - foot)[:, :2], axis=1).mean())
    way = (top - foot) / max(np.linalg.norm(top - foot), 1e-12)
    bow = float(np.linalg.norm((points - foot) - np.outer((points - foot) @ way, way), axis=1).mean() / max(radius, 1e-12))
    return foot, top, radius, float(lean), bow


def spiral(roots, trunk, foot, top, step):
    """How far, in degrees on average, the places round the stem where the leaves leave it are from the nearest spiral
    of as many steps of `step` degrees, whichever leaf is its first. The stem's middle line is a parabola through its
    points."""
    if len(roots) < 3:
        return 0.0
    up = (top - foot) / np.linalg.norm(top - foot) if np.linalg.norm(top - foot) > 1e-9 else np.array([0.0, 0.0, 1.0])
    side = np.cross(up, [1.0, 0.0, 0.0] if abs(up[0]) < .9 else [0.0, 1.0, 0.0])
    side /= np.linalg.norm(side)
    powers = lambda points: np.vander((points - foot) @ up, 3)
    middle = powers(roots) @ np.linalg.lstsq(powers(trunk), trunk, rcond=None)[0]
    round_ = np.sort(np.degrees(np.arctan2((roots - middle) @ np.cross(up, side), (roots - middle) @ side)) % 360)
    best = 360.0
    for way in (1, -1):  # turning left or right
        wanted = np.sort((way * np.arange(len(roots)) * step) % 360)
        for shift in range(len(roots)):  # the same places, counted from any of them
            off = (round_ - np.roll(wanted, shift) + 180) % 360 - 180
            off = (off - off[0] + 180) % 360 - 180
            # Turned as a whole to where it fits best, which is by the middle one of what each place is off.
            best = min(best, float(np.abs(off - np.median(off)).mean()))
    return best


def measure(job):
    points, faces, part, mapped = load(job)
    blades, tubes = pieces(points, faces[part == "blade"]), pieces(points, faces[part == "stalk"])
    tubes.sort(key=lambda piece: -len(piece[1]))
    trunk, stalks = tubes[:1], tubes[1:]
    low, high = float(points[:, 2].min()), float(points[:, 2].max())
    if trunk:
        foot, top, radius, lean, bow = stem(trunk[0][0])
    else:
        foot = top = np.array([*points[:, :2].mean(axis=0), low])
        radius = lean = bow = 0.0
    leaves = [blade(*piece, (foot + top) / 2) for piece in blades]
    mean = lambda name: float(np.mean([leaf[name] for leaf in leaves])) if leaves else 0.0
    deviation = lambda values: float(np.std(values)) if len(values) > 1 else 0.0

    metrics = {"leaves": float(len(blades)), "stalks": float(len(stalks)), "stems": float(len(trunk))}
    metrics.update({name: mean(name) for name in ("length", "width", "full", "arch", "angle", "footAngle", "roll")})
    metrics["lengthVariety"] = deviation([leaf["length"] for leaf in leaves]) / max(metrics["length"], 1e-12)
    metrics["angleVariety"] = deviation([leaf["angle"] for leaf in leaves])
    turns = np.array([leaf["turn"] for leaf in leaves])
    gaps = np.diff(np.sort(turns), append=np.sort(turns)[:1] + 360) if len(turns) > 1 else np.array([360.0])
    metrics["gapVariety"] = float(np.std(gaps) / gaps.mean())
    # Where each leaf leaves the stem: its stalk's end there, or its blade's foot without stalks.
    carried = stalks and not job.get("loose")
    roots = np.array([nearer(piece[0], (foot + top) / 2) for piece in stalks] if carried else [leaf["foot"] for leaf in leaves]).reshape(-1, 3)
    metrics["spiral"] = spiral(roots, trunk[0][0] if trunk else points, foot, top, job.get("step", GOLDEN))
    tall = float(np.linalg.norm(top - foot))
    metrics["firstLeaf"] = float(((roots - foot) @ (top - foot)).min() / tall ** 2) if len(roots) and tall > 1e-9 else 0.0
    metrics["height"] = high - low
    metrics["below"] = float((foot[2] - low) / max(high - low, 1e-12))
    reach = max((float(np.linalg.norm((piece[0] - foot)[:, :2], axis=1).max()) for piece in blades), default=0.0)
    area = sum(leaf["area"] for leaf in leaves)
    metrics.update({"reach": reach, "area": area, "cover": area / max(np.pi * reach ** 2, 1e-12)})
    if leaves:
        z, weight = np.concatenate([leaf["z"] for leaf in leaves]), np.concatenate([leaf["areas"] for leaf in leaves])
        quarter = np.minimum(3, ((z - z.min()) / max(np.ptp(z), 1e-12) * 4).astype(int))
        shares = np.bincount(quarter, weights=weight, minlength=4) / weight.sum()
    else:
        shares = np.zeros(4)
    metrics.update(dict(zip(("low", "midLow", "midHigh", "high"), shares.tolist())))
    long = [float(np.ptp(piece[0] @ longest(piece[0]))) for piece in stalks]
    thick = [2 * float(np.linalg.norm((piece[0] - piece[0].mean(axis=0)) - np.outer((piece[0] - piece[0].mean(axis=0)) @ longest(piece[0]), longest(piece[0])), axis=1).mean())
             for piece in stalks]
    stalk = float(np.mean(long)) if long else 0.0
    metrics.update({
        "stalkLength": stalk, "stalkShare": stalk / max(stalk + metrics["length"], 1e-12), "stalkThick": float(np.mean(thick)) if thick else 0.0,
        "stemHeight": float(np.ptp(trunk[0][0][:, 2])) if trunk else 0.0, "stemRadius": radius, "stemLean": lean, "stemBow": bow,
        "stemSpan": float(np.ptp(trunk[0][0][:, :2], axis=0).max() / 2) if trunk else 0.0,
        "triangles": float(len(faces)), "bladeTriangles": mean("triangles"),
        "stalkTriangles": float(np.mean([len(piece[1]) for piece in stalks])) if stalks else 0.0, "stemTriangles": float(len(trunk[0][1])) if trunk else 0.0,
    })
    return {
        "blades": len(blades), "stalks": len(stalks), "stems": len(trunk), "bottom": low, "foot": foot.tolist(), "stemBottom": float(trunk[0][0][:, 2].min()) if trunk else low,
        "size": np.ptp(points, axis=0).tolist(), "mapped": {name: bool(mapped[part == name].all()) if (part == name).any() else None for name in ("blade", "stalk")},
        "unassigned": int((part == None).sum()),  # noqa: E711, an array of objects
        "each": {"z": [float(leaf["foot"][2]) for leaf in leaves], "angle": [leaf["angle"] for leaf in leaves]},
        "metrics": metrics,
    }


print(json.dumps({job["name"]: measure(job) for job in json.loads(Path(sys.argv[1]).read_text())}))
