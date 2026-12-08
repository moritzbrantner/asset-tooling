"""The high-to-low triptych sheet (#1030, docs/high-to-low.md) from scripts/review-triptych.py's renders.

    python3 scripts/review-triptych-sheet.py <dir> [<name>]

Reads <dir>/<name>.triptych.json (every one in <dir> when no name is given) and its tiles. Per look one sheet,
<dir>/<name>.<look>.jpg: the source, the game mesh without its maps and the game mesh with its maps as columns, the
game camera and eye level as rows. Game-camera tiles are the true pixels of the 1080p frame, scaled up by a whole
factor without filtering; eye-level tiles are as rendered. All on a mid-grey ground. Under each game-mesh tile, its
image error against the source from the same camera, as in scripts/review-ranger-lod-sheets.py: silhouette IoU
(alpha > 0.5) and the mean absolute colour difference inside the union (0-255). Writes the metrics to
<dir>/<name>.metrics.json and prints them as JSON.
"""
import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

GROUND = (150, 154, 158)
PAPER = (236, 236, 232)
INK = (24, 24, 24)
TILE_HEIGHT = 420  # game-camera tiles grow by whole factors up to this height
GAP = 12
COLUMNS = ("source", "plain", "mapped")
VIEWS = ("game", "eye")


def font(size):
    for path in ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/dejavu/DejaVuSans.ttf"):
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


SMALL, LABEL, TITLE = font(14), font(16), font(20)


def flat(image):
    """RGB over the ground and the alpha mask, as arrays."""
    rgba = np.asarray(image.convert("RGBA"), dtype=np.float64) / 255
    alpha = rgba[..., 3:4]
    rgb = rgba[..., :3] * alpha + np.array(GROUND) / 255 * (1 - alpha)
    return rgb * 255, rgba[..., 3] > 0.5


def error(candidate, source):
    (c, cm), (s, sm) = flat(candidate), flat(source)
    union = cm | sm
    iou = float((cm & sm).sum() / max(1, union.sum()))
    delta = float(np.abs(c - s).mean(axis=2)[union].mean()) if union.any() else 0.0
    return {"iou": round(iou, 4), "colourDifference": round(delta, 2)}


def column_titles(report, look):
    space = f"{report['normalSpace']}-space normal map"
    tris = report["triangles"]
    if look == "grey":
        return {"source": f"Source: {tris['source']:,} triangles, grey",
                "plain": f"Game mesh: {tris['game']:,} triangles, grey",
                "mapped": f"Game mesh, grey + its {space}"}
    return {"source": f"Source: {tris['source']:,} triangles, its material",
            "plain": f"Game mesh: {tris['game']:,} triangles, maps without normal",
            "mapped": f"Game mesh + its maps ({space})"}


def view_title(report, view, scale):
    v = report["views"][view]
    if view == "game":
        return (f"Game camera: {v['distance']:g} m, pitch {v['pitch']:g} rad, {v['fovDegrees']}° vertical FOV, "
                f"{v['frame'][0]}x{v['frame'][1]} frame, true pixels x{scale}")
    return f"Eye level: camera {v['height']:g} m above the ground, {v['distance']:.1f} m from the piece, {v['fovDegrees']}° vertical FOV"


def sheet(directory, report, look):
    tiles = {(view, column): Image.open(os.path.join(directory, report["tiles"][f"{look}.{view}.{column}"])).convert("RGBA")
             for view in VIEWS for column in COLUMNS}
    game = tiles[("game", "source")]
    scale = max(1, TILE_HEIGHT // game.height)
    shown = {}
    for (view, column), image in tiles.items():
        if view == "game" and scale > 1:
            image = image.resize((image.width * scale, image.height * scale), Image.NEAREST)
        flat_tile = Image.new("RGBA", image.size, GROUND + (255,))
        flat_tile.alpha_composite(image)
        shown[(view, column)] = flat_tile.convert("RGB")
    width = max(image.width for image in shown.values())
    heights = {view: max(shown[(view, c)].height for c in COLUMNS) for view in VIEWS}
    metrics = {view: {column: error(tiles[(view, column)], tiles[(view, "source")]) for column in COLUMNS[1:]} for view in VIEWS}
    titles = column_titles(report, look)
    top, row_title, caption = 40, 26, 24
    canvas = Image.new("RGB", (GAP + 3 * (width + GAP), top + sum(row_title + 22 + h + caption for h in heights.values()) + GAP), PAPER)
    draw = ImageDraw.Draw(canvas)
    draw.text((GAP, 10), f"{report['name']}: high to low, {look}", fill=INK, font=TITLE)
    y = top
    for view in VIEWS:
        draw.text((GAP, y), view_title(report, view, scale), fill=INK, font=LABEL)
        y += row_title
        for i, column in enumerate(COLUMNS):
            x = GAP + i * (width + GAP)
            draw.text((x, y), titles[column], fill=INK, font=SMALL)
            image = shown[(view, column)]
            canvas.paste(image, (x + (width - image.width) // 2, y + 22 + (heights[view] - image.height) // 2))
            if column != "source":
                m = metrics[view][column]
                draw.text((x, y + 22 + heights[view] + 4), f"against the source: IoU {m['iou']:.3f}, colour difference {m['colourDifference']:.1f}",
                          fill=INK, font=SMALL)
        y += 22 + heights[view] + caption
    path = os.path.join(directory, f"{report['name']}.{look}.jpg")
    canvas.save(path, quality=88, optimize=True)
    return path, metrics


def main():
    if len(sys.argv) not in (2, 3):
        raise SystemExit("usage: python3 scripts/review-triptych-sheet.py <dir> [<name>]")
    directory = os.path.abspath(sys.argv[1])
    names = [sys.argv[2]] if len(sys.argv) == 3 else sorted(f[:-len(".triptych.json")] for f in os.listdir(directory) if f.endswith(".triptych.json"))
    if not names:
        raise SystemExit(f"no *.triptych.json in {directory}")
    result = {}
    for name in names:
        with open(os.path.join(directory, f"{name}.triptych.json")) as handle:
            report = json.load(handle)
        out = {"name": name, "provenance": report["provenance"], "triangles": report["triangles"], "normalSpace": report["normalSpace"],
               "views": report["views"], "sheets": {}, "metrics": {}}
        for look in report["looks"]:
            path, metrics = sheet(directory, report, look)
            out["sheets"][look] = os.path.basename(path)
            out["metrics"][look] = metrics
        with open(os.path.join(directory, f"{name}.metrics.json"), "w") as handle:
            json.dump(out, handle, indent=1)
            handle.write("\n")
        result[name] = out
    print(json.dumps(result, indent=1))


main()
