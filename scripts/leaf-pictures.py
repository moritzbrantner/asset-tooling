"""Make the pictures of Dress Leaves from CC0 leaf scans (docs/geometry-nodes.md#dress-leaves).

    uv run --with numpy==2.3.5 --with pillow==12.1.1 --with scipy==1.16.3 python scripts/leaf-pictures.py [--cache DIR]

Each picture is a square of 2 x 2 cells, one card's leaf or sprig to a cell, with its foot in the middle of the lower
edge: a PNG with the colour and the cut-out in its alpha, and one of half its size with the tangent-space normals
(glTF's, +Y up). A cell is as wide as it is high whatever the card is; `aspect` in leaf-pictures.json says how wide the
card must be for its length. Downloads are pinned by SHA-256. To add a kind, add its scan to SCANS and its picture to
`pictures`, then list it in LEAF_PICTURES of src/mesh-operations.ts.
"""
import argparse
import hashlib
import io
import json
import math
import pathlib
import urllib.request
import zipfile

import numpy as np
from PIL import Image
from scipy import ndimage

OUT = pathlib.Path(__file__).resolve().parent.parent / "adapters/blender/mesh_operations/leaf_pictures"
CELL = 512
SCANS = {
    "LeafSet014": "8065d616032cc3a2dfa7ff40ba716e483b7fc854ae8c8f03fa95ada2cb7fccc6",
    "LeafSet016": "70993c9ff7a002ec78cab759fe153d37f2918463c3c320c3b963e524cee877b3",
    "LeafSet017": "33a80b2ea270fa14db3b423c59cb339eb1d52b76e889d707d5f1bfa887650f4b",
}


def scan(name, cache):
    """Every leaf of a scan, upright, from the top down: its colour with alpha, and its normals."""
    path = cache / f"{name}_2K-JPG.zip"
    if not path.exists():
        request = urllib.request.Request(f"https://ambientcg.com/get?file={path.name}", headers={"User-Agent": "asset-fetch/1.0"})
        path.write_bytes(urllib.request.urlopen(request, timeout=120).read())
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != SCANS[name]:
        raise SystemExit(f"{path} is not the pinned scan")
    archive = zipfile.ZipFile(io.BytesIO(data))
    read = lambda kind, mode: np.asarray(Image.open(io.BytesIO(archive.read(f"{name}_2K-JPG_{kind}.jpg"))).convert(mode), np.float32) / 255
    colour, alpha, normal = read("Color", "RGB"), read("Opacity", "L"), read("NormalGL", "RGB")
    # Colour from the nearest pixel inside a leaf, so that no ground shines through at an edge.
    colour = colour[tuple(ndimage.distance_transform_edt(alpha < .9, return_distances=False, return_indices=True))]
    marks, _ = ndimage.label(alpha > .5)
    leaves = []
    for index, box in enumerate(ndimage.find_objects(marks)):
        own = marks[box] == index + 1
        if own.sum() >= 16000:
            leaves.append((np.dstack([colour[box], alpha[box] * ndimage.binary_dilation(own, iterations=2)]), normal[box]))
    return leaves


def tone(leaf, target, share=.7):
    """A leaf drawn `share` of the way towards one mean colour, so that leaves of one plant belong together."""
    rgba, normal = leaf
    mean = rgba[..., :3][rgba[..., 3] > .5].mean(0)
    return np.dstack([(rgba[..., :3] * (1 + share * (np.asarray(target) / 255 / mean - 1))).clip(0, 1), rgba[..., 3]]).astype(np.float32), normal


def turned(leaf, degrees):
    """A leaf turned against the clock, its normals with it."""
    rgba, normal = leaf
    spin = lambda a, mode="constant": np.clip(ndimage.rotate(a, degrees, reshape=True, order=1, mode=mode), 0, 1)
    out, (c, s) = spin(normal, "nearest"), (math.cos(math.radians(degrees)), math.sin(math.radians(degrees)))
    x, y = out[..., 0] * 2 - 1, out[..., 1] * 2 - 1
    return np.dstack([spin(rgba[..., :3], "nearest"), spin(rgba[..., 3])]), np.dstack([(x * c - y * s) / 2 + .5, (x * s + y * c) / 2 + .5, out[..., 2]])


def mirrored(leaf):
    rgba, normal = leaf
    return rgba[:, ::-1], normal[:, ::-1] * (-1, 1, 1) + (1, 0, 0)


def resized(array, width, height):
    size = (max(1, round(width)), max(1, round(height)))
    return np.dstack([np.asarray(Image.fromarray(array[..., k].astype(np.float32)).resize(size, Image.LANCZOS)) for k in range(array.shape[2])]).clip(0, 1)


def sized(leaf, height):
    h, w = leaf[0].shape[:2]
    return tuple(resized(array, w * height / h, height) for array in leaf)


class Cell:
    """One card's picture while it is laid together, in the card's own proportions."""

    def __init__(self, wide, high):
        self.wide, self.high = wide, high
        self.rgb, self.alpha = np.zeros((high, wide, 3), np.float32), np.zeros((high, wide), np.float32)
        self.normal = np.full((high, wide, 3), (.5, .5, 1), np.float32)

    def lay(self, rgb, normal, alpha, x, y):
        """Lay a piece with its upper left corner at (x, y). One without normals only darkens what is there."""
        x, y, (h, w) = round(x), round(y), alpha.shape
        x0, y0, x1, y1 = max(0, x), max(0, y), min(self.wide, x + w), min(self.high, y + h)
        if x1 <= x0 or y1 <= y0:
            return
        to, of = (slice(y0, y1), slice(x0, x1)), (slice(y0 - y, y1 - y), slice(x0 - x, x1 - x))
        cover = alpha[of][..., None]
        self.rgb[to] = self.rgb[to] * (1 - cover) + rgb[of] * cover
        if normal is not None:
            self.normal[to] = self.normal[to] * (1 - cover) + normal[of] * cover
            self.alpha[to] = np.maximum(self.alpha[to], alpha[of])

    def leaf(self, leaf, x, y, shade=1.0):
        rgba, normal = leaf
        shadow = ndimage.gaussian_filter(np.pad(rgba[..., 3], 12), 5) * .45
        self.lay(np.zeros((*shadow.shape, 3), np.float32), None, shadow, x - 8, y - 6)
        self.lay((rgba[..., :3] * shade).clip(0, 1), normal, rgba[..., 3], x, y)

    def twig(self, points, start, end, colour):
        """A round twig along points, from `start` to `end` pixels thick."""
        yy, xx = np.mgrid[0:self.high, 0:self.wide].astype(np.float32)
        for k, (a, b) in enumerate(zip(points, points[1:])):
            d = np.subtract(b, a)
            s = np.clip(((xx - a[0]) * d[0] + (yy - a[1]) * d[1]) / float(d @ d), 0, 1)
            half = (start + (end - start) * (k + s) / (len(points) - 1)) / 2
            off = np.hypot(xx - a[0] - s * d[0], yy - a[1] - s * d[1])
            light = 1 - .35 * np.clip(off / np.maximum(half, .5), 0, 1)
            self.lay(np.asarray(colour) * light[..., None], self.normal, np.clip(half - off + .5, 0, 1), 0, 0)

    def done(self):
        """The cell as a square: colour and normals run on under the cut-out, for the smaller mips."""
        near = tuple(ndimage.distance_transform_edt(self.alpha < .5, return_distances=False, return_indices=True))
        return [resized(array, CELL, CELL) for array in (self.rgb[near], self.alpha[..., None], self.normal[near])]


def single(leaf, wide, high):
    """One leaf to a card, as large as fits, its foot below in the middle."""
    h, w = leaf[0].shape[:2]
    leaf = sized(leaf, min(high * .98, wide * .98 * h / w))
    h, w = leaf[0].shape[:2]
    foot = np.argwhere(leaf[0][-max(3, h // 40):, :, 3] > .3)[:, 1].mean()
    cell = Cell(wide, high)
    cell.leaf(leaf, min(max(0, wide / 2 - foot), wide - w), high - h)
    return cell.done()


def sprig(leaves, wide, high, count, length, rng):
    """A twig with `count` leaves in turn left and right and one at its end, `length` of the card long."""
    cell, angle, bend, steps = Cell(wide, high), math.pi / 2, rng.uniform(-.25, .25), 14
    stem, reach = [(wide / 2, high - 1)], high * (.97 - length)  # the last leaf ends below the upper edge
    for _ in range(steps):
        angle += bend / steps
        stem.append((stem[-1][0] + math.cos(angle) * reach / steps, stem[-1][1] - math.sin(angle) * reach / steps))
    cell.twig(stem, high * .014, high * .005, (.36, .29, .17))
    places = []
    for k in range(count):
        share = .16 + .8 * k / (count - 1)
        i = min(steps - 1, int(share * steps))
        at = np.add(stem[i], np.multiply(np.subtract(stem[i + 1], stem[i]), share * steps - i))
        places.append((at, (1 if k % 2 else -1) * rng.uniform(42, 66) * (1 - .35 * share), length * rng.uniform(.82, 1.05) * (1 - .22 * abs(share - .5))))
    places.append((stem[-1], rng.uniform(-8, 8), length))
    for at, lean, size in places:
        leaf = turned(sized(leaves[rng.integers(len(leaves))], high * size), lean)
        h, w = leaf[0].shape[:2]
        half, side = high * size / 2, math.radians(lean)
        cell.leaf(leaf, at[0] - w / 2 - math.sin(side) * half, at[1] - h / 2 - math.cos(side) * half, rng.uniform(.86, 1.06))
    return cell.done()


def save(name, cells):
    colour, alpha, normal = (np.concatenate([np.concatenate([cells[2 * row + column][part] for column in range(2)], 1) for row in range(2)]) for part in range(3))
    byte = lambda array: (array * 255 + .5).astype(np.uint8)
    Image.fromarray(byte(np.dstack([colour, alpha])), "RGBA").save(OUT / f"{name}.png", optimize=True)
    # PNG, because render-engine reads no JPEG. The relief is soft, so half the size is enough.
    Image.fromarray(byte(normal), "RGB").resize((CELL, CELL), Image.BOX).save(OUT / f"{name}-normal.png", optimize=True)
    return round(float((alpha > .5).mean()), 3)


def main():
    options = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    options.add_argument("--cache", type=pathlib.Path, default=pathlib.Path(__file__).resolve().parent.parent / ".asset-tooling/leaf-scans")
    cache = options.parse_args().cache
    cache.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    hornbeam = [tone(leaf, (120, 150, 66)) for leaf in scan("LeafSet014", cache)]
    # Only the leaves that insects have left whole.
    oak = [tone(leaf, (124, 150, 62)) for index, leaf in enumerate(scan("LeafSet016", cache)) if index in (0, 3, 5)]
    ivy = [tone(leaf, (62, 92, 50)) for index, leaf in enumerate(scan("LeafSet017", cache)) if index in (0, 2, 3)]
    rng = np.random.default_rng(7)
    pictures = {
        "hornbeam-sprig": ("LeafSet014", (620, 820), lambda size: [sprig(hornbeam, *size, 9, .4, rng) for _ in range(4)]),
        "oak-sprig": ("LeafSet016", (620, 820), lambda size: [sprig(oak, *size, 8, .38, rng) for _ in range(4)]),
        "ivy-leaf": ("LeafSet017", (700, 648), lambda size: [single(leaf, *size) for leaf in (ivy[0], ivy[1], ivy[2], mirrored(ivy[1]))]),
    }
    record = {}
    for name, (source, size, make) in pictures.items():
        covers = save(name, make(size))
        record[name] = {"aspect": round(size[0] / size[1], 4), "covers": covers, "source": f"https://ambientcg.com/a/{source}", "sha256": SCANS[source], "license": "CC0-1.0"}
        print(name, record[name])
    (OUT / "leaf-pictures.json").write_text(json.dumps(record, indent=2) + "\n")


if __name__ == "__main__":
    main()
