"""grid.py out.jpg cols size label=path ... : labelled grid."""
import sys
from PIL import Image, ImageDraw
out, cols, size, *items = sys.argv[1:]
cols, size = int(cols), int(size)
rows = (len(items) + cols - 1) // cols
sheet = Image.new("RGB", (cols * size, rows * size), (0, 0, 0))
for i, item in enumerate(items):
    label, path = item.split("=", 1)
    im = Image.open(path).convert("RGB").resize((size, size), Image.LANCZOS)
    d = ImageDraw.Draw(im); d.rectangle((0, 0, 7 * len(label) + 8, 14), fill=(0, 0, 0)); d.text((3, 1), label, fill=(255, 255, 255))
    sheet.paste(im, ((i % cols) * size, (i // cols) * size))
sheet.save(out, quality=88)
