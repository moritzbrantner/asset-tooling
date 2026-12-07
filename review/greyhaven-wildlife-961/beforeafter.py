"""beforeafter.py out.jpg size before_dir after_dir: two labelled rows of close/side/front/rear/game."""
import sys
from PIL import Image, ImageDraw
out, size, before, after = sys.argv[1:]
size = int(size); views = ["close", "side", "front", "rear", "game"]
sheet = Image.new("RGB", (size * len(views), size * 2 + 20), (20, 20, 20))
for r, (label, d) in enumerate((("shipped", before), ("#961 redesign", after))):
    for c, v in enumerate(views):
        im = Image.open(f"{d}/{v}.png").convert("RGB")
        im = im.resize((size, size), Image.LANCZOS) if v != "game" else im.resize((size, size), Image.NEAREST)
        dr = ImageDraw.Draw(im); t = f"{label}: {v}" + (" (true 1080p pixels at 12 m, enlarged)" if v == "game" else "")
        dr.rectangle((0, 0, 7 * len(t) + 8, 14), fill=(0, 0, 0)); dr.text((3, 1), t, fill=(255, 255, 255))
        sheet.paste(im, (c * size, 20 + r * size))
ImageDraw.Draw(sheet).text((4, 4), "Greyhaven wildlife #961: shipped (top) vs redesign (bottom), Idle frame 0, EEVEE", fill=(255, 255, 255))
sheet.save(out, quality=88)
