"""Hair kit review (#856), rendered headless from a built hair kit and the generic bodies:

    bun scripts/prepare-native-downloads.ts --index <humanoid-body-<figure> release>/humanoid-body-<figure>.index.json \\
        --entries humanoid.body.<figure>/default,humanoid.body.<figure>/skin.light --out <native>
    # then copy the review clips (CLIPS) from <native>/<key>.clips.native.glb onto each body entry by joint name, as
    # <native>/<key>.<variant>.anim.glb (glTF Transform), decode equipment.helm.ironcrest/default into <native> the same
    # way, and decode every hair kit entry to <pieces>/<key>/<variant>.glb with PNG textures
    blender -b --factory-startup --python examples/hair-kit/review.py -- <male release> <female release> <native> \\
        <pieces> <descriptor.json> <clothing scenes> <out dir> [sheet ...]

``<male release>``/``<female release>`` hold each body's ``<key>.default.humanoid-appearance.json`` and sockets
attachments and its ``default.gltf``; ``<clothing scenes>`` the garment library's ``<entry>/<figure>.gltf``. Pieces are
worn as a consumer wears them (the face controls review's ``Body``): the variant of the figure's fit under its
``head.hair`` or ``head.armor`` socket, tinted with a descriptor tint, the figure's face option, face control and build
weights applied to the body and the piece alike. Headwear hides the hair and keeps the beard, as mmorpg draws it.

Sheets (``SHEETS``): close-ups of every hairstyle on each head and every beard (front, three-quarter, side, back), the
line-ups at the mmorpg game camera (12 m from a pivot 0.6 m up, pitched 0.42 rad, 50 degree field of view, and at 4 m),
beards under the Ironcrest helm, the plate helm and the hood, the long styles and beards through representative clips,
the face and build extremes, and the tint palette. Lit like the #377/#379 sheets, Cycles on the CPU.
"""
import json
import math
import os
import sys

import bpy
import numpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
faces = {"__name__": "face_controls_review", "__file__": os.path.join(ROOT, "examples", "face-controls", "review.py")}
exec(open(faces["__file__"]).read().rsplit("\nmain()", 1)[0].rsplit("\nif __name__", 1)[0], faces)
review = faces["review"]
P = faces["P"]
Body = faces["Body"]

CLIPS = [("Idle_Loop", .0), ("Sprint_Loop", .3), ("Sword_Regular_Combo", .35), ("Hit_Head", .25), ("Emote_No", .45), ("Roll", .4),
         ("Bow_Aim_Loop", .5)]
FACES = [
    ("neutral", {}, []), ("face wide", {"faceWidth": 1}, []), ("face narrow", {"faceWidth": 0}, []), ("long face", {"faceLength": 1}, []),
    ("short face", {"faceLength": 0}, []), ("long chin", {"chinHeight": 1}, []), ("chin forward", {"chinProjection": 1}, []),
    ("broad jaw", {"jawAngle": 1}, ["face.broad"]), ("narrow jaw", {}, ["face.narrow"]), ("heavy", {}, []), ("lean", {}, []),
]
BUILDS = {"heavy": {"build.heavy": 1}, "lean": {"build.lean": 1}}
STATE = {}


def descriptor():
    return STATE["descriptor"]


def tint(name):
    return tuple(next(t for t in descriptor()["tints"] if t["id"] == name)["baseColorFactor"])


def variant_of(piece, fit):
    return piece["fits"][fit]["variants"][0] if fit in piece.get("fits", {}) else None


def wear_piece(body, piece, fit, rest, colour):
    path = os.path.join(STATE["pieces"], piece["entry"], f"{variant_of(piece, fit)}.glb")
    if piece["kind"] == "hair":
        # The eyebrows follow the hair tint (`eyebrows.followsHairTint`).
        brows = body.appearance["eyebrows"]
        for o, m in body.materials():
            if o.name.split(".")[0] in brows["nodes"] and m.name.split(".")[0] in brows["tintMaterials"]:
                faces["set_factor"](m, "f854_tint", colour)
    return body.wear(path, piece["socket"], rest, colour)


def figure_of(body):
    return body.appearance["character"].split(".")[-1]


def info_for(release):
    found = {}
    for name in os.listdir(release):
        if name.endswith(".default.humanoid-appearance.json"):
            found["appearance"] = json.load(open(os.path.join(release, name)))
        elif name.endswith(".default.humanoid-sockets.json"):
            found["sockets"] = {s["id"]: s for s in json.load(open(os.path.join(release, name)))["sockets"]}
    return found


def views(body, distance=2.4, height=.0, angles=(0, 35, 90, 180)):
    """Front, three-quarter, side and back of the posed head: (location, target) pairs."""
    centre, forward = faces["eyes_of"](body)
    target = centre + Vector((0, 0, height - .02))
    side = Vector((-forward.y, forward.x, 0))
    out = []
    for degrees in angles:
        a = math.radians(degrees)
        d = forward * math.cos(a) - side * math.sin(a)
        out.append((tuple(target + d * distance + Vector((0, 0, .04))), tuple(target)))
    return out


def label_row(rows):
    return rows


def morph(body, controls=None, features=(), extra=None):
    weights = body.weights(controls or {}, list(features))
    weights.update(extra or {})
    body.morph(weights)


def closeups(out, body, fit, rest, ids, name, tints):
    scene, camera = STATE["scene"], STATE["camera"]
    camera.data.angle_y = math.radians(9)
    rows = []
    for k, piece in enumerate(ids):
        body.take_off()
        wear_piece(body, piece, fit, rest, tint(tints[k % len(tints)]))
        long = piece["id"] in ("hair.flowing", "hair.braid", "hair.ponytail", "hair.long", "beard.long", "beard.braided", "beard.forked")
        beard = piece["kind"] == "beard"
        rows.append(review["tiles"](scene, camera, os.path.join(out, "t"), views(body, 3.2 if long else 2.3, -.1 if long else (-.05 if beard else .045)),
                                    300, 340, 24))
        print(f"{name}: {piece['id']}", flush=True)
    body.take_off()
    review["save"](rows, os.path.join(out, f"{name}.png"))


def crop(source, target, width, height):
    image = bpy.data.images.load(source)
    w, h = image.size
    pixels = numpy.empty(w * h * 4, dtype=numpy.float32)
    image.pixels.foreach_get(pixels)
    bpy.data.images.remove(image)
    x0, y0 = (w - width) // 2, (h - height) // 2
    middle = pixels.reshape(h, w, 4)[y0:y0 + height, x0:x0 + width]
    out = bpy.data.images.new(os.path.basename(target), width, height, alpha=True)
    out.pixels.foreach_set(middle.ravel())
    out.filepath_raw, out.file_format = target, "PNG"
    out.save()
    bpy.data.images.remove(out)


def lineup(out, info, fit, rest, pieces, name, tints, beards=None):
    """The pieces side by side at the game camera (12 m) and at 4 m."""
    scene, camera = STATE["scene"], STATE["camera"]
    spacing = .85
    bodies = []
    for i, piece in enumerate(pieces):
        body = Body(info, (i - (len(pieces) - 1) / 2) * spacing)
        wear_piece(body, piece, fit, rest, tint(tints[i % len(tints)]))
        if beards:
            wear_piece(body, beards[i % len(beards)], "male", rest, tint(tints[i % len(tints)]))
        bodies.append(body)
    for body in bodies:
        frame = review["play"](body.rig, "Idle_Loop", 0)
    scene.frame_set(int(frame))
    camera.data.angle_y = math.radians(50)
    for distance, suffix in ((12, "12m"), (4, "4m")):
        for side, behind in ((-1, ""), (1, "-back")):
            faces["aim"](camera, (0, side * distance * math.cos(.42), .6 + distance * math.sin(.42)), (0, 0, .6))
            path = os.path.join(out, f"{name}-{suffix}{behind}.png")
            review["shoot"](scene, camera, path, 1920, 1080, 32)
            if distance == 12:
                # The figures at their true size in a 1080p frame: the middle of the frame, uncropped pixels.
                crop(path, os.path.join(out, f"{name}-{suffix}{behind}-crop.png"), 760, 300)
    for body in bodies:
        body.take_off()
        for o in body.objects:
            bpy.data.objects.remove(o)


def headwear(out, body, rest, beards, name):
    """Beards under the Ironcrest helm, the plate helm and the hood (the hair hidden, as headwear hides it)."""
    scene, camera = STATE["scene"], STATE["camera"]
    camera.data.angle_y = math.radians(9)
    rows = []
    for piece in beards:
        row = []
        for wear in ({"helm": True}, {"garment": "humanoid-clothing.plate.helm"}, {"garment": "humanoid-clothing.hood"}):
            body.take_off()
            body.put_on(wear, rest)
            wear_piece(body, piece, "male", rest, tint("tint.brown"))
            row += review["tiles"](scene, camera, os.path.join(out, "h"), views(body, 2.4)[:3:2], 300, 340, 24)
        rows.append(row)
        print(f"{name}: {piece['id']}", flush=True)
    body.take_off()
    review["save"](rows, os.path.join(out, f"{name}.png"))


def helmets_female(out, body, rest, name):
    scene, camera = STATE["scene"], STATE["camera"]
    camera.data.angle_y = math.radians(9)
    row = []
    for wear in ({"garment": "humanoid-clothing.plate.helm"}, {"garment": "humanoid-clothing.hood"}, {"garment": "humanoid-clothing.commoner.cap"}):
        body.take_off()
        body.put_on(wear, rest)
        row += review["tiles"](scene, camera, os.path.join(out, "h"), views(body, 2.4)[:2], 300, 340, 24)
    body.take_off()
    review["save"]([row], os.path.join(out, f"{name}.png"))


def clips_sheet(out, body, fit, rest, pieces, name, tints):
    """Each piece through the review clips, from the three-quarter view that follows the head."""
    scene, camera = STATE["scene"], STATE["camera"]
    camera.data.angle_y = math.radians(14)
    rows = []
    for k, piece in enumerate(pieces):
        body.take_off()
        wear_piece(body, piece, fit if piece["kind"] == "hair" else "male", rest, tint(tints[k % len(tints)]))
        row = []
        for clip, fraction in CLIPS:
            frame = review["play"](body.rig, clip, fraction)
            scene.frame_set(int(frame))
            view = views(body, 2.4, -.05, (35,))[0] if piece["kind"] == "beard" else views(body, 3.8, -.1, (145,))[0]
            row += review["tiles"](scene, camera, os.path.join(out, "c"), [view], 260, 320, 20)
        rows.append(row)
        print(f"{name}: {piece['id']}", flush=True)
    body.take_off()
    body.rig.animation_data.action = None
    body.rig.data.pose_position = "REST"
    review["save"](rows, os.path.join(out, f"{name}.png"))


def morph_sheet(out, body, fit, rest, pieces, name, tints):
    """Each piece through the face option, face control and build extremes (front and side, side for the profile)."""
    scene, camera = STATE["scene"], STATE["camera"]
    camera.data.angle_y = math.radians(9)
    rows = []
    for k, piece in enumerate(pieces):
        body.take_off()
        wear_piece(body, piece, fit, rest, tint(tints[k % len(tints)]))
        row = []
        for label, controls, features in FACES:
            morph(body, controls, features, BUILDS.get(label))
            view = views(body, 2.3)
            row += review["tiles"](scene, camera, os.path.join(out, "m"), [view[1]], 240, 280, 20)
        morph(body)
        rows.append(row)
        print(f"{name}: {piece['id']}", flush=True)
    body.take_off()
    review["save"](rows, os.path.join(out, f"{name}.png"))


def tint_sheet(out, body, fit, rest, piece, name):
    scene, camera = STATE["scene"], STATE["camera"]
    camera.data.angle_y = math.radians(9)
    row = []
    for t in descriptor()["tints"]:
        body.take_off()
        wear_piece(body, piece, fit, rest, tuple(t["baseColorFactor"]))
        row += review["tiles"](scene, camera, os.path.join(out, "x"), [views(body, 2.5)[1]], 220, 260, 24)
    body.take_off()
    review["save"]([row], os.path.join(out, f"{name}.png"))


SHEETS = ("closeups", "headwear", "lineups", "clips", "morphs", "tints")


def main():
    args = sys.argv[sys.argv.index("--") + 1:]
    male_release, female_release, native, pieces, descriptor_path, clothing, out = args[:7]
    wanted = set(args[7:]) or set(SHEETS)
    os.makedirs(out, exist_ok=True)
    STATE.update(descriptor=json.load(open(descriptor_path)), pieces=pieces)
    P.update(native=native, clothing=clothing, helm=os.path.join(native, "equipment.helm.ironcrest.default.native.glb"), hair=pieces)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    scene = bpy.context.scene
    scene.render.threads_mode, scene.render.threads = "FIXED", 8
    camera = faces["stage"](scene)
    STATE.update(scene=scene, camera=camera)
    d = descriptor()
    hair = {p["id"]: p for p in d["hair"]}
    beards = {p["id"]: p for p in d["facialHair"]["options"]}
    new_hair = ["hair.bob", "hair.flowing", "hair.pixie", "hair.ponytail", "hair.bun", "hair.braid", "hair.topknot", "hair.crown-braid"]
    old_hair = ["hair.buzzed", "hair.simple-parted", "hair.long", "hair.balding", "hair.receding", "hair.swept", "hair.tied"]
    new_beards = ["beard.stubble", "beard.chinstrap", "beard.mutton-chops", "beard.van-dyke", "beard.handlebar", "beard.horseshoe", "beard.braided", "beard.forked"]
    old_beards = ["beard.short", "beard.full", "beard.long", "beard.goatee", "beard.moustache", "beard.walrus"]
    tints = ["tint.brown", "tint.black", "tint.auburn", "tint.blond", "tint.red", "tint.dark-brown", "tint.grey", "tint.strawberry-blond",
             "tint.chestnut", "tint.white", "tint.ash-blond"]
    for fit, release in (("male", male_release), ("female", female_release)):
        info = info_for(release)
        rest = review["gltf_rest_worlds"](os.path.join(release, f"{info['appearance']['character']}.default.gltf"))
        P["release"] = release
        body = Body(info, 0.0)
        own = [hair[i] for i in old_hair + new_hair if fit in hair[i]["fits"]]
        if "closeups" in wanted:
            closeups(out, body, fit, rest, [p for p in own if p["id"] in new_hair], f"hair-{fit}-new", tints)
            closeups(out, body, fit, rest, [p for p in own if p["id"] in old_hair], f"hair-{fit}-existing", tints[3:] + tints[:3])
            if fit == "male":
                closeups(out, body, fit, rest, [beards[i] for i in new_beards], "beards-new", tints)
                closeups(out, body, fit, rest, [beards[i] for i in old_beards], "beards-existing", tints)
        if "headwear" in wanted:
            if fit == "male":
                headwear(out, body, rest, [beards[i] for i in new_beards + old_beards], "headwear-beards-male")
            else:
                helmets_female(out, body, rest, "headwear-female")
        if "clips" in wanted:
            long = [hair[i] for i in ("hair.flowing", "hair.ponytail", "hair.braid", "hair.bob", "hair.topknot", "hair.crown-braid", "hair.tied")]
            clips_sheet(out, body, fit, rest, long, f"clips-hair-{fit}", tints)
            if fit == "male":
                clips_sheet(out, body, fit, rest, [beards[i] for i in ("beard.braided", "beard.forked", "beard.mutton-chops", "beard.handlebar")], "clips-beards-male", tints)
        if "morphs" in wanted:
            if fit == "male":
                morph_sheet(out, body, fit, rest, [beards[i] for i in ("beard.stubble", "beard.chinstrap", "beard.van-dyke", "beard.horseshoe", "beard.full", "beard.forked")],
                            "morphs-beards-male", tints)
            morph_sheet(out, body, fit, rest, [hair[i] for i in ("hair.bob", "hair.pixie", "hair.swept" if fit == "female" else "hair.receding")], f"morphs-hair-{fit}", tints)
        if "tints" in wanted:
            tint_sheet(out, body, fit, rest, hair["hair.flowing"] if fit == "female" else hair["hair.swept"], f"tints-{fit}")
            if fit == "male":
                tint_sheet(out, body, fit, rest, beards["beard.full"], "tints-beard")
        body.take_off()
        for o in body.objects:
            bpy.data.objects.remove(o)
        if "lineups" in wanted:
            lineup(out, info, fit, rest, [hair[i] for i in new_hair], f"game-{fit}-new-hair", tints)
            lineup(out, info, fit, rest, [hair[i] for i in old_hair if fit in hair[i]["fits"]], f"game-{fit}-existing-hair", tints[2:])
            if fit == "male":
                lineup(out, info, fit, rest, [hair[i] for i in ("hair.buzzed", "hair.balding", "hair.swept", "hair.receding", "hair.simple-parted", "hair.topknot", "hair.long", "hair.tied")],
                       "game-male-beards", tints, beards=[beards[i] for i in new_beards])


main()
