"""Tile a reel that render.py rendered into one strip per reaction: python3 sheet.py <reel_dir> <out_dir> <label> [step]

Each strip has a row per angle (side, front, game) and a column every ``step`` frames (default 2) of the clip, its last
frame always included, each tile stamped with its frame number."""
import json
import os
import sys

from PIL import Image, ImageDraw

reel_dir, out, label, *rest = sys.argv[1:]
step = int(rest[0]) if rest else 2
reel = json.load(open(os.path.join(reel_dir, "reel.json")))
angles = ("side", "front", "game")
os.makedirs(out, exist_ok=True)
for clip in dict.fromkeys(c for c, _ in reel if c.startswith("hit_")):
    frames = [(i, f) for i, (c, f) in enumerate(reel) if c == clip]
    picked = frames[::step] + ([frames[-1]] if (len(frames) - 1) % step else [])
    first = Image.open(os.path.join(reel_dir, "side", f"{picked[0][0]:04d}.png"))
    w, h = first.size[0] // 2, first.size[1] // 2
    sheet = Image.new("RGB", (w * len(picked), h * len(angles)), "white")
    for row, angle in enumerate(angles):
        for col, (i, f) in enumerate(picked):
            tile = Image.open(os.path.join(reel_dir, angle, f"{i:04d}.png")).convert("RGB").resize((w, h))
            ImageDraw.Draw(tile).text((4, 3), str(f), fill="white")
            sheet.paste(tile, (col * w, row * h))
    sheet.save(os.path.join(out, f"{label}-{clip.replace('_', '-')}.jpg"), quality=85)
