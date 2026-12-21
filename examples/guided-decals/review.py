"""Review board for the guided decals: fill, saved guide over the fill, final mask, decal on a checkerboard and on a
ground backdrop, from the actual PNGs in .artifacts/guided-decals and the saved guide files. Run after build.ts."""
import base64
import json
from pathlib import Path
from PIL import Image, ImageDraw

here = Path(__file__).resolve().parent
folder = here.parents[1] / ".artifacts/guided-decals"
recipes = sorted((here / "recipes").glob("*.json"))
SCALE = 3
BACKDROPS = {"meadow-path-cut": (139, 110, 74), "chalk-arrow": (88, 90, 94), "mud-splash": (150, 146, 136)}


def guide_overlay(recipe, fill):
    overlay = fill.convert("RGBA").copy()
    declared = recipe["guides"][recipe["shape"]["guide"]]
    data = (here / "recipes" / declared["file"]).read_bytes()
    if declared["kind"] == "mask":
        doc = json.loads(data)
        pixels = base64.b64decode(doc["pixelsBase64"])
        tint = Image.new("RGBA", overlay.size, (255, 0, 255, 0))
        tint.putalpha(Image.frombytes("RGBA", overlay.size, pixels).getchannel("R").point(lambda v: v * 160 // 255))
        overlay.alpha_composite(tint)
        return overlay.resize((overlay.width * SCALE, overlay.height * SCALE), Image.Resampling.NEAREST)
    big = overlay.resize((overlay.width * SCALE, overlay.height * SCALE), Image.Resampling.NEAREST)
    points = [(x * SCALE, y * SCALE) for x, y in json.loads(data)["points"]]
    draw = ImageDraw.Draw(big)
    draw.line(points, fill=(255, 0, 255, 255), width=2)
    for x, y in points:
        draw.ellipse((x - 3, y - 3, x + 3, y + 3), outline=(255, 0, 255, 255))
    return big


def checker(size):
    image = Image.new("RGBA", size, "#eeeeee")
    draw = ImageDraw.Draw(image)
    for y in range(0, size[1], 12):
        for x in range(0, size[0], 12):
            if (x // 12 + y // 12) % 2:
                draw.rectangle((x, y, x + 11, y + 11), fill="#c8c8c8")
    return image


rows = []
for path in recipes:
    recipe = json.loads(path.read_text())
    rid = recipe["id"]
    fill = Image.open(folder / f"{rid}.fill.png").convert("RGBA")
    mask = Image.open(folder / f"{rid}.mask.png").convert("RGBA")
    decal = Image.open(folder / f"{rid}.decal.png").convert("RGBA")
    up = lambda im: im.resize((im.width * SCALE, im.height * SCALE), Image.Resampling.NEAREST)
    on_checker = checker(up(decal).size)
    on_checker.alpha_composite(up(decal))
    ground = Image.new("RGBA", up(decal).size, BACKDROPS.get(rid, (120, 120, 120)) + (255,))
    ground.alpha_composite(up(decal))
    rows.append((rid, [("fill (before)", up(fill)), ("saved guide over fill", guide_overlay(recipe, fill)), ("final mask", up(mask)),
                       ("decal (after)", on_checker), ("decal on ground", ground)]))

width = max(24 + sum(img.width + 16 for _, img in tiles) for _, tiles in rows)
height = 40 + sum(tiles[0][1].height + 44 for _, tiles in rows)
board = Image.new("RGB", (width, height), "#e8e6df")
draw = ImageDraw.Draw(board)
draw.text((16, 12), f"Guided decals (#140): actual PNGs at {SCALE}x nearest; magenta = saved guide", fill="#222222")
top = 40
for rid, tiles in rows:
    left = 16
    for label, image in tiles:
        draw.text((left, top), f"{rid}: {label}", fill="#222222")
        board.paste(image.convert("RGB"), (left, top + 16))
        left += image.width + 16
    top += tiles[0][1].height + 44
board.save(folder / "review.png")
print(folder / "review.png")
