"""Contact sheets and silhouette metrics of the candidate review renders (#896).

python3 scripts/review-ranger-lod-sheets.py <render_dir> <out_dir> <distances.json> [<layout.json>]

<render_dir>/<pose>/<distance>__<level>.png from scripts/review-ranger-lod-render.py. Per pose one sheet: rows are
levels, columns distances, each tile the true-pixel crop at 1080p scaled up without filtering to a fixed height on a
mid-grey ground, so it shows exactly the pixels a player gets. Metrics against `lod0` at the same camera: silhouette
IoU (alpha > 0.5) and the mean absolute colour difference inside the union (0-255). Writes <out>/<pose>.jpg and
prints the metrics as JSON on stdout. An optional layout (#1002) orders the sheet's rows (`levels`) and adds
<out>/<pose>.before-after.jpg (`beforeAfter`: its `distances` as columns and `rows` of `{label, cells: {distance: level}}`).
"""
import json
import os
import sys

from PIL import Image, ImageDraw

render_dir, out_dir, distances_path = sys.argv[1], sys.argv[2], sys.argv[3]
layout = json.load(open(sys.argv[4])) if len(sys.argv) > 4 else {}
distance_m = {d["label"]: d["distance"] for d in json.load(open(distances_path))}
os.makedirs(out_dir, exist_ok=True)
TILE = 300
metrics = {}
for pose in sorted(os.listdir(render_dir)):
    folder = os.path.join(render_dir, pose)
    files = sorted(f for f in os.listdir(folder) if f.endswith(".png"))
    distances = sorted({f.split("__")[0] for f in files}, key=lambda d: distance_m[d])
    levels = sorted({f.split("__")[1][:-4] for f in files})
    rows = layout.get("levels", levels)
    tiles, widths = {}, {}
    metrics[pose] = {}
    for d in distances:
        base = Image.open(os.path.join(folder, f"{d}__lod0.png")).convert("RGBA")
        scale = TILE / base.height
        metrics[pose][d] = {"distanceM": distance_m[d], "cropPixels": list(base.size)}
        base_alpha = base.getchannel("A").point(lambda x: 255 if x > 127 else 0)
        for level in levels:
            im = Image.open(os.path.join(folder, f"{d}__{level}.png")).convert("RGBA")
            alpha = im.getchannel("A").point(lambda x: 255 if x > 127 else 0)
            inter = union = 0
            diff_sum = diff_n = 0
            for p, q, m, n in zip(base.getdata(), im.getdata(), base_alpha.getdata(), alpha.getdata()):
                if m and n:
                    inter += 1
                if m or n:
                    union += 1
                    diff_sum += abs(p[0] - q[0]) + abs(p[1] - q[1]) + abs(p[2] - q[2])
                    diff_n += 3
            if level != "lod0":
                metrics[pose][d][level] = {
                    "silhouetteIoU": round(inter / union, 4) if union else 1.0,
                    "meanColourDiff": round(diff_sum / diff_n, 2) if diff_n else 0.0,
                }
            size = (max(1, round(im.width * scale)), max(1, round(im.height * scale)))
            ground = Image.new("RGBA", im.size, (118, 124, 118, 255))
            ground.alpha_composite(im)
            tiles[(d, level)] = ground.convert("RGB").resize(size, Image.NEAREST)
            widths[d] = max(widths.get(d, 0), size[0])
    def save_sheet(columns, grid, name):
        """columns: distance labels; grid: (row label, {distance: level}) per row."""
        label_w, head_h = 120, 40
        sheet = Image.new("RGB", (label_w + sum(widths[d] + 8 for d in columns), head_h + len(grid) * (TILE + 8)), (40, 40, 40))
        draw = ImageDraw.Draw(sheet)
        x = label_w
        for d in columns:
            px = metrics[pose][d]["cropPixels"]
            draw.text((x + 4, 6), f"{distance_m[d]} m ({px[0]}x{px[1]} px)", fill=(230, 230, 230))
            for row, (_label, cells) in enumerate(grid):
                level = cells[d]
                y = head_h + row * (TILE + 8)
                sheet.paste(tiles[(d, level)], (x, y))
                if level != "lod0":
                    m = metrics[pose][d][level]
                    draw.text((x + 4, y + TILE - 14), f"{level} IoU {m['silhouetteIoU']:.3f} dC {m['meanColourDiff']:.1f}", fill=(255, 235, 120))
            x += widths[d] + 8
        for row, (label, _cells) in enumerate(grid):
            draw.text((6, head_h + row * (TILE + 8) + 6), label, fill=(230, 230, 230))
        draw.text((6, 6), pose, fill=(255, 255, 255))
        sheet.save(os.path.join(out_dir, name), quality=85)

    save_sheet(distances, [(level, {d: level for d in distances}) for level in rows], f"{pose}.jpg")
    if "beforeAfter" in layout:
        spec = layout["beforeAfter"]
        save_sheet(spec["distances"], [(row["label"], row["cells"]) for row in spec["rows"]], f"{pose}.before-after.jpg")
print(json.dumps(metrics, indent=1, sort_keys=True))
