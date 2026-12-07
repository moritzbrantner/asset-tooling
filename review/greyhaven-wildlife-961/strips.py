"""strips.py plan <animal> <shots.json> | strips.py tile <animal> <render_dir> <out_dir>: per-clip review strips."""
import json, sys
from PIL import Image, ImageDraw
FRAMES = {
  "boar": {"Idle": 96, "Walk": 28, "Eat": 72, "Run": 16, "Attack_A": 20, "Attack_B": 24, "Hit": 8, "Death": 32, "Alert": 20,
           "hit_flinch_left": 14, "hit_flinch_right": 14, "hit_stagger": 22, "hit_knockback": 30},
  "bear": {"Idle": 96, "Walk": 32, "Eat": 72, "Run": 18, "Attack_A": 22, "Attack_B": 34, "Hit": 8, "Death": 36, "Alert": 24,
           "hit_flinch_left": 16, "hit_flinch_right": 16, "hit_stagger": 26, "hit_knockback": 34},
}
CONTACT = {"boar": {"Attack_A": 9, "Attack_B": 15}, "bear": {"Attack_A": 11, "Attack_B": 20}}
VIEWS = ("side", "front")
def frames(animal, clip):
    n = FRAMES[animal][clip]
    k = 10 if clip not in ("Idle", "Eat") else 8
    fs = sorted({round(i * n / (k - 1)) for i in range(k)} | ({CONTACT[animal][clip]} if clip in CONTACT.get(animal, {}) else set()))
    return fs
mode, animal = sys.argv[1], sys.argv[2]
if mode == "plan":
    shots = [{"name": f"{clip}-{view}-{f:03d}", "clip": clip, "frame": f, "view": view, "res": 260, "zoom": 1.5}
             for clip in FRAMES[animal] for f in frames(animal, clip) for view in VIEWS]
    json.dump(shots, open(sys.argv[3], "w"))
else:
    src, out = sys.argv[3], sys.argv[4]
    for clip in FRAMES[animal]:
        fs = frames(animal, clip)
        rows = []
        for view in VIEWS:
            tiles = [Image.open(f"{src}/{clip}-{view}-{f:03d}.png").convert("RGB") for f in fs]
            for f, t in zip(fs, tiles):
                d = ImageDraw.Draw(t)
                hit = clip in CONTACT.get(animal, {}) and f == CONTACT[animal][clip]
                d.rectangle((0, 0, 40, 14), fill=(200, 30, 30) if hit else (0, 0, 0)); d.text((3, 1), str(f), fill=(255, 255, 255))
            rows.append(tiles)
        w, h = rows[0][0].size
        sheet = Image.new("RGB", (w * len(fs), h * len(rows) + 18), (20, 20, 20))
        ImageDraw.Draw(sheet).text((4, 3), f"{animal} {clip} ({FRAMES[animal][clip]} frames @24fps; red = contact)", fill=(255, 255, 255))
        for r, tiles in enumerate(rows):
            for c, t in enumerate(tiles):
                sheet.paste(t, (c * w, 18 + r * h))
        sheet.save(f"{out}/{animal}-{clip}.jpg", quality=85)
