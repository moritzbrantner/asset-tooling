"""Compose the tiles of scripts/review-held-items.py into labelled review sheets (#857):

    python3 scripts/review-held-items-sheets.py <tiles dir> <items.json> <out dir>

Writes JPEGs: `lineup-<family>.jpg`, `close-<family>.jpg`, `hand-<family>.jpg` (the man and the woman), `game-<family>.jpg`
(Greyhaven camera crops at native pixels) and `looks-<family>.jpg`. Items that replace a shipped one (`before` in
<items.json>) go into `before-after-<family>.jpg` instead: a row each, the shipped item left of its replacement.
"""
import json
import os
import sys

from PIL import Image, ImageDraw, ImageFont

TILES, ITEMS, OUT = sys.argv[1:4]
os.makedirs(OUT, exist_ok=True)
tiles = json.load(open(os.path.join(TILES, "tiles.json")))
items = json.load(open(ITEMS))
families = list(dict.fromkeys(entry["family"] for entry in items))
BG = (34, 36, 40)
INK = (235, 235, 230)


def font(size):
    for path in ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/dejavu/DejaVuSans.ttf"):
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


SMALL, LABEL, TITLE = font(13), font(16), font(22)


def short(key):
    return key.removeprefix("equipment.")


def save(image, name):
    image.convert("RGB").save(os.path.join(OUT, name), quality=85, optimize=True)
    print(name, image.size)


def titled(image, title):
    sheet = Image.new("RGB", (image.width, image.height + 36), BG)
    sheet.paste(image, (0, 36))
    ImageDraw.Draw(sheet).text((12, 6), title, fill=INK, font=TITLE)
    return sheet


def grid(cells, columns, cell_size, label_height=22):
    w, h = cell_size
    rows = (len(cells) + columns - 1) // columns
    sheet = Image.new("RGB", (columns * w, rows * (h + label_height)), BG)
    draw = ImageDraw.Draw(sheet)
    for index, (image, label) in enumerate(cells):
        x, y = (index % columns) * w, (index // columns) * (h + label_height)
        if image is not None:
            sheet.paste(image.resize((w, h)) if image.size != (w, h) else image, (x, y + label_height))
        draw.text((x + 6, y + 3), label, fill=INK, font=LABEL)
    return sheet


def by(kind, **match):
    return [t for t in tiles if t["kind"] == kind and all(t.get(k) == v for k, v in match.items())]


def game_crop(tile, half, scale=1):
    frame = Image.open(tile["game"]).convert("RGB")
    cx, cy = tile["gameCentre"][0] * frame.width, tile["gameCentre"][1] * frame.height
    crop = frame.crop((int(cx - half), int(cy - half), int(cx + half), int(cy + half)))
    return crop.resize((crop.width * scale, crop.height * scale), Image.NEAREST)


for family in families:
    replaced = [entry["key"] for entry in items if entry["family"] == family and "before" in entry]
    cells = []
    for key in replaced:
        pairs = [by("pair", key=key, state=state)[0] for state in ("before", "after")]
        hands = [by("hand", key=name)[0] for name in (f"before.{key}", key)]
        cells += [(Image.open(pair["path"]).convert("RGB"), f"{short(key)}: {pair['state']}") for pair in pairs]
        cells += [(Image.open(pair["wire"]).convert("RGB"), f"{pair['state']}, wireframe") for pair in pairs]
        for tile, state in zip(hands, ("before", "after")):
            near = Image.open(tile["near"]).convert("RGB")
            cells.append((near.crop((0, (near.height - near.width) // 2, near.width, (near.height + near.width) // 2)), f"{state}, {tile['clip']}"))
        cells += [(game_crop(tile, 75, 2), f"{state}, game camera, 2x") for tile, state in zip(hands, ("before", "after"))]
    if cells:
        save(titled(grid(cells, 8, (300, 300)), f"{family}: shipped (before) and replacement (after); Greyhaven game camera 12 m, 0.42 rad, 50 deg, 1280x720"),
             f"before-after-{family}.jpg")
    keys = [entry["key"] for entry in items if entry["family"] == family and "before" not in entry]
    if not keys:
        continue
    # The lineup: every item standing on its foot beside the man and a 1.8 m post (0.1 m bands).
    lineup = by("lineup", group=family)[0]
    image = Image.open(lineup["path"]).convert("RGB")
    draw = ImageDraw.Draw(image)
    for k, label in enumerate(lineup["labels"]):
        x, y = label["at"][0] * image.width, label["at"][1] * image.height
        text = f"{label['text']}  {label['length']:.2f} m"
        draw.text((x, y + 6 + 18 * (k % 2)), text, fill=INK, font=SMALL, anchor="ma")
    px, py = lineup["post"][0] * image.width, lineup["post"][1] * image.height
    draw.text((px, py - 22), "1.8 m", fill=INK, font=LABEL, anchor="ma")
    save(titled(image, f"#857 {family}: lineup, broadside, on the ground beside the man and a 1.8 m post (0.1 m bands)"), f"lineup-{family}.jpg")
    # Close-ups.
    cells = [(Image.open(by("close", key=key)[0]["path"]), short(key)) for key in keys]
    save(titled(grid(cells, min(6, len(cells)), (390, 480)), f"#857 {family}: close-ups"), f"close-{family}.jpg")
    # In the hand on both bodies, posed by the clip, near.
    cells = []
    for key in keys:
        for sex in ("male", "female"):
            tile = by("hand", key=key, sex=sex)[0]
            cells.append((Image.open(tile["near"]), f"{short(key)} · {sex} · {tile['clip']}"))
    save(titled(grid(cells, 6, (360, 450)), f"#857 {family}: in the hand by the socket contract (jointWorld x socket x inverse(grip))"),
         f"hand-{family}.jpg")
    # The Greyhaven camera: 12 m, 0.42 rad pitch, 50 deg FOV at 1280x720; crops at native pixels.
    cells = []
    for key in keys:
        for sex in ("male", "female"):
            tile = by("hand", key=key, sex=sex)[0]
            frame = Image.open(tile["game"]).convert("RGB")
            cx, cy = tile["gameCentre"][0] * frame.width, tile["gameCentre"][1] * frame.height
            crop = frame.crop((int(cx - 110), int(cy - 140), int(cx + 110), int(cy + 140)))
            cells.append((crop, f"{short(key)} {sex[0]}"))
    save(titled(grid(cells, 8, (220, 280)), f"#857 {family}: Greyhaven game camera (12 m, 0.42 rad, 50 deg, 1280x720), native-pixel crops"),
         f"game-{family}.jpg")
    # Material looks: one mesh, several looks, by item data.
    rows = []
    for key in keys:
        tile = by("looks", key=key)[0]
        image = Image.open(tile["path"]).convert("RGB")
        draw = ImageDraw.Draw(image)
        draw.text((10, 8), short(key), fill=INK, font=LABEL)
        for label in tile["labels"]:
            draw.text((label["at"][0] * image.width, min(image.height - 18, label["at"][1] * image.height + 4)), label["text"], fill=INK,
                      font=SMALL, anchor="ma")
        rows.append(image)
    sheet = Image.new("RGB", (rows[0].width, sum(r.height for r in rows)), BG)
    y = 0
    for row in rows:
        sheet.paste(row, (0, y))
        y += row.height
    save(titled(sheet, f"#857 {family}: material looks from the humanoid-item-looks attachment"), f"looks-{family}.jpg")
