"""Tile render.py's stills into the #966 contact sheet, each captioned with its rank, entry, triangles, signals and how
many pixels the full game camera (50° vertical field of view, 12 m, 1080 lines) gives it:
python3 sheet.py <shots.json> <ranked.json> <render_dir> <out.jpg>"""
import json
import math
import os
import sys

from PIL import Image, ImageDraw, ImageFont

shots_path, ranked_path, render, out = sys.argv[1:5]
shots = json.load(open(shots_path))
ranked = json.load(open(ranked_path))
rank = {r["key"]: (i + 1, r) for i, r in enumerate(ranked)}
sizes = json.load(open(os.path.join(render, "sizes.json")))
COLS, TW, TH, CAP = 6, 360, 300, 58
rows = math.ceil(len(shots) / COLS)
sheet = Image.new("RGB", (COLS * TW, rows * (TH + CAP) + 40), (24, 26, 30))
draw = ImageDraw.Draw(sheet)
font_path = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
bold_path = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
title, f1, f2 = ImageFont.truetype(bold_path, 20), ImageFont.truetype(bold_path, 14), ImageFont.truetype(font_path, 12)
draw.text((10, 8), "asset-tooling #966: worst shipped entries at the Greyhaven game camera's angle (12 m, 0.42 rad pitch, zoomed)", font=title, fill=(235, 235, 235))
view_height = 2 * 12 * math.tan(math.radians(25))
for i, shot in enumerate(shots):
    x, y = (i % COLS) * TW, 40 + (i // COLS) * (TH + CAP)
    sheet.paste(Image.open(os.path.join(render, f"{shot['name']}.png")).convert("RGB"), (x, y))
    n, r = rank[shot["name"]]
    px = round(max(sizes[shot["name"]]) / view_height * 1080)
    signals = "".join(c for c, _ in r["signals"])
    draw.rectangle((x, y + TH, x + TW - 1, y + TH + CAP - 1), fill=(36, 38, 44))
    draw.text((x + 6, y + TH + 4), f"#{n} {shot['name']}", font=f1, fill=(240, 220, 150))
    draw.text((x + 6, y + TH + 23), f"{r['tris']} tris · {signals} · {r['presence']}"[:58], font=f2, fill=(210, 210, 210))
    draw.text((x + 6, y + TH + 39), f"≈{px} px across at 1080p in the full game view", font=f2, fill=(160, 160, 170))
sheet.save(out, quality=88)
print(out, sheet.size)
