"""Facial controls and complexion review (#854, #855), rendered headless from a built generic body release:

    bun scripts/prepare-native-downloads.ts --index <release>/humanoid-body-<figure>.index.json \
        --entries humanoid.body.<figure>/default,humanoid.body.<figure>/skin.light,skin.complexion/default --out <native>
    # then copy Idle_Loop, Talk_Gesture_A and Walk_Loop from <native>/<key>.clips.native.glb onto each body entry by
    # joint name, as <native>/<key>.<variant>.anim.glb (glTF Transform)
    blender -b --factory-startup --python examples/face-controls/review.py -- <release> <native> <hair> <helm.glb> <clothing> \
        <out dir> [sheets|video|all]

``<release>`` is the build's output directory (its ``<key>.default.humanoid-*.json`` attachments), ``<native>`` the
entries and clips decoded for import as above, ``<hair>`` a directory of hair-kit pieces as ``<style>/hair-1.gltf``
with PNG textures (or GLB), ``<helm.glb>`` the decoded ``equipment.helm.ironcrest`` entry and ``<clothing>`` the
garment library's ``scenes/`` (``<entry>/<figure>.gltf``, untextured, bound to the body's joints by name). Every face is composed the
way a consumer would from the body's ``humanoid-appearance`` descriptor: control values through ``face.controls``
(lower or upper target weighted ``|value - 0.5| * 2``), feature options, skin tone along ``complexion.skinTone``, the
iris material's texture on the eye material and the overlays multiplied into the head's base colour. Lit like the
#377/#379 sheets (procedural sky at 0.06, a 3.5 sun), Cycles on the CPU.

Sheets: ``faces-closeup.png`` (eight faces, front and three-quarter, with hair or a helm), ``faces-12m.png`` (the
line-up at the mmorpg game camera: 12 m from a pivot 0.6 m up, pitched 0.42 rad, 50 degree field of view),
``faces-4m.png`` (the same at 4 m), ``controls-<group>.png`` (each control's lower, neutral and upper face, front and
three-quarter) and ``complexion.png`` (skin tones, irises and overlays). Video frames: ``turntable/`` (a turn of a
composed face, hair and then helm on) and ``sweep/`` (each control from lower to upper), and ``animation/`` (a strong
face through talk and idle clips); ``ffmpeg`` makes the MP4s.
"""
import json
import math
import os
import sys

import bpy
import numpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
review = {"__name__": "class_outfits_review"}
exec(open(os.path.join(ROOT, "examples", "class-outfits", "review.py")).read().rsplit("\nmain()", 1)[0], review)
review["ORDER"] = []

TINTS = {"tint.brown": (.22, .14, .08, 1), "tint.black": (.04, .035, .03, 1), "tint.blond": (.75, .6, .36, 1), "tint.grey": (.6, .6, .6, 1)}
# Eight faces: control values (0..1, absent = 0.5), feature options, skin, tone (0..1), iris, overlays, hair or helm.
FACES = [
    {"label": "neutral", "controls": {}, "features": [], "tone": .2, "iris": "iris.brown", "overlays": {}, "hair": "hair.simple-parted", "tint": "tint.brown"},
    {"label": "stern", "preset": "face.preset.stern", "tone": .5, "iris": "iris.grey", "overlays": {"overlay.scar.brow": 1}, "helm": True, "tint": "tint.black"},
    {"label": "gentle", "preset": "face.preset.gentle", "tone": .1, "iris": "iris.blue", "overlays": {"overlay.freckles": .8}, "hair": "hair.swept", "tint": "tint.blond"},
    {"label": "gaunt", "preset": "face.preset.gaunt", "tone": .3, "iris": "iris.green", "overlays": {"overlay.wrinkles": .7}, "garment": "humanoid-clothing.plate.helm", "tint": "tint.grey"},
    {"label": "round", "preset": "face.preset.round", "tone": .7, "iris": "iris.dark", "overlays": {}, "hair": "hair.buzzed", "tint": "tint.black"},
    {"label": "angular", "preset": "face.preset.angular", "tone": .9, "iris": "iris.amber", "overlays": {"overlay.scar.cheek": 1}, "helm": True, "tint": "tint.black"},
    {"label": "youthful", "preset": "face.preset.youthful", "tone": .4, "iris": "iris.hazel", "overlays": {"overlay.freckles": .4}, "garment": "humanoid-clothing.hood", "tint": "tint.brown"},
    {"label": "weathered", "preset": "face.preset.weathered", "tone": .6, "iris": "iris.brown",
     "overlays": {"overlay.wrinkles": 1, "overlay.scar.lip": 1, "overlay.scar.nose": 1}, "hair": "hair.balding", "tint": "tint.grey"},
]
MALE_FACES = list(FACES)
# The woman's eight faces (#855): her presets, her own hairstyles, and the garment library's helm and hood.
FEMALE_FACES = [
    {"label": "neutral", "controls": {}, "features": [], "tone": .2, "iris": "iris.brown", "overlays": {}, "hair": "hair.long", "tint": "tint.brown"},
    {"label": "soft", "preset": "face.preset.soft", "tone": .1, "iris": "iris.blue", "overlays": {"overlay.freckles": .7}, "hair": "hair.buns", "tint": "tint.blond"},
    {"label": "elegant", "preset": "face.preset.elegant", "tone": .5, "iris": "iris.green", "overlays": {}, "hair": "hair.long", "tint": "tint.black"},
    {"label": "fierce", "preset": "face.preset.fierce", "tone": .7, "iris": "iris.amber", "overlays": {"overlay.scar.brow": 1}, "garment": "humanoid-clothing.plate.helm", "tint": "tint.black"},
    {"label": "round", "preset": "face.preset.round", "tone": .9, "iris": "iris.hazel", "overlays": {}, "hair": "hair.buns", "tint": "tint.black"},
    {"label": "regal", "preset": "face.preset.regal", "tone": .3, "iris": "iris.grey", "overlays": {}, "garment": "humanoid-clothing.hood", "tint": "tint.brown"},
    {"label": "youthful", "preset": "face.preset.youthful", "tone": .15, "iris": "iris.blue", "overlays": {"overlay.freckles": .45}, "hair": "hair.long", "tint": "tint.blond"},
    {"label": "weathered", "preset": "face.preset.weathered", "tone": .6, "iris": "iris.brown",
     "overlays": {"overlay.wrinkles": 1, "overlay.scar.cheek": 1}, "hair": "hair.buns", "tint": "tint.grey"},
]
SPACING = 1.2
# Per figure: the turntable's hair and helmet halves, and the animation check's hair.
TURNTABLE = {
    "male": ({"hair": "hair.simple-parted", "tint": "tint.brown"}, {"helm": True}, {"hair": "hair.buzzed", "tint": "tint.black"}),
    "female": ({"hair": "hair.long", "tint": "tint.brown"}, {"garment": "humanoid-clothing.plate.helm"}, {"hair": "hair.buns", "tint": "tint.black"}),
}


def x_of(i, n=len(FACES)):
    return (i - (n - 1) / 2) * SPACING


class Body:
    """One composed body: its rig, meshes, materials and the descriptor; ``look`` sets a face."""

    def __init__(self, info, x=0.0, skin="skin.light"):
        self.info, self.appearance = info, info["appearance"]
        a = self.appearance
        key = a["character"]
        variant = next(s["variant"] for s in a["skins"] if s["id"] == skin)
        self.objects = review["imported"](os.path.join(P["native"], f"{key}.{variant}.anim.glb"))
        self.rig = next(o for o in self.objects if o.type == "ARMATURE")
        for o in [o for o in self.objects if o.type == "MESH" and "Icosphere" in o.name]:
            self.objects.remove(o)
            bpy.data.objects.remove(o)
        self.rig.data.pose_position = "REST"
        bpy.context.view_layer.update()
        self.meshes = [o for o in self.objects if o.type == "MESH"]
        # Every material this body draws is its own copy, so faces never share edits.
        for o in self.meshes:
            for slot, material in enumerate(o.data.materials):
                if material:
                    o.data.materials[slot] = material.copy()
        self.extras = []
        self.rig.location.x = x
        self.rest = {}

    def socket_world(self, socket_id, rest):
        from mathutils import Matrix, Quaternion
        s = self.info["sockets"][socket_id]
        qx, qy, qz, qw = s["rotation"]
        trs = Matrix.Translation(s["translation"]) @ Quaternion((qw, qx, qy, qz)).to_matrix().to_4x4()
        return review["A"] @ rest[s["joint"]] @ trs @ review["A"].inverted(), s["joint"]

    def wear(self, path, socket_id, rest, tint=None):
        self.rig.data.pose_position = "REST"
        location = self.rig.location.copy()
        self.rig.location = (0, 0, 0)
        bpy.context.view_layer.update()
        new = review["imported"](path)
        world, joint = self.socket_world(socket_id, rest)
        for o in [o for o in new if o.parent is None]:
            review["attach"](o, self.rig, joint, world @ o.matrix_world)
        if tint:
            for o in new:
                if o.type == "MESH":
                    for slot, m in enumerate(o.data.materials):
                        if m and m.name.startswith("MI_Hair"):
                            copy = m.copy()
                            review["tinted"](copy, tint)
                            o.data.materials[slot] = copy
        self.rig.location = location
        self.extras += new
        return new

    def dress(self, entry):
        """A garment library mesh of this figure, bound to the body's joints by name; plain colours per zone."""
        figure = self.appearance["character"].split(".")[-1]
        new = review["imported"](os.path.join(P["clothing"], entry, f"{figure}.gltf"))
        colours = {"metal": (.55, .56, .58, 1), "cloth": (.18, .24, .16, 1), "leather": (.3, .18, .1, 1), "lining": (.25, .2, .16, 1)}
        own_rig = next((o for o in new if o.type == "ARMATURE"), None)
        for o in [o for o in new if o.type == "MESH" and "Icosphere" in o.name]:
            new.remove(o)
            bpy.data.objects.remove(o)
        for o in [o for o in new if o.type == "MESH"]:
            # The garment sits on its own rig as the body sits on its rig; keep that placement on the body's rig.
            local = (own_rig.matrix_world.inverted() if own_rig else Matrix()) @ o.matrix_world
            o.parent = self.rig
            o.matrix_parent_inverse = Matrix()
            o.matrix_basis = local
            for modifier in o.modifiers:
                if modifier.type == "ARMATURE":
                    modifier.object = self.rig
            for slot, m in enumerate(o.data.materials):
                if m:
                    copy = m.copy()
                    shader = next(n for n in copy.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
                    shader.inputs["Base Color"].default_value = colours.get(m.name.split(".")[0], (.4, .4, .4, 1))
                    o.data.materials[slot] = copy
            self.extras.append(o)
        for o in [o for o in new if o.type != "MESH"]:
            bpy.data.objects.remove(o)

    def put_on(self, face, rest):
        """The face's head item: a hair-kit or own hairstyle, the Ironcrest helm or a garment library piece."""
        if face.get("helm"):
            self.wear(P["helm"], "head.armor", rest)
        elif face.get("garment"):
            self.dress(face["garment"])
        elif face.get("hair"):
            base = os.path.join(P["hair"], face["hair"], "hair-1")
            self.wear(base + (".gltf" if os.path.exists(base + ".gltf") else ".glb"), "head.hair", rest, TINTS[face["tint"]])

    def take_off(self):
        for o in self.extras:
            bpy.data.objects.remove(o)
        self.extras = []

    def weights(self, controls, features):
        a, weights = self.appearance, {}
        for feature in a["face"]["features"]:
            for choice in features:
                for o in feature["options"]:
                    if o["id"] == choice:
                        weights.update(o["morphs"])
        for control, value in controls.items():
            c = a["face"]["controls"][control]
            target = c["lower"] if value < .5 else c["upper"]
            weights[target] = min(1.0, weights.get(target, 0.0) + abs(value - .5) * 2)
        return weights

    def morph(self, weights):
        for o in self.meshes + [e for e in self.extras if e.type == "MESH"]:
            if o.data.shape_keys:
                for block in o.data.shape_keys.key_blocks[1:]:
                    block.value = weights.get(block.name, 0.0)

    def materials(self):
        return [(o, m) for o in self.meshes for m in o.data.materials if m]

    def look(self, face, complexion_images):
        a = self.appearance
        preset = next((p for p in a["face"].get("presets", []) if p["id"] == face.get("preset")), None)
        controls = dict(preset["controls"]) if preset else {}
        controls.update(face.get("controls", {}))
        features = list(preset["features"].values()) if preset else []
        features += face.get("features", [])
        self.morph(self.weights(controls, features))
        cx = a["complexion"]
        tone = tone_factor(cx["skinTone"], a["skinTones"]["tones"], face["tone"]) if "skinTone" in cx and "skinTones" in a else None
        brows = a["eyebrows"]
        for o, m in self.materials():
            base = m.name.split(".")[0]
            shader = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
            if base == cx["irises"]["material"].split(".")[0]:
                image_node(m).image = complexion_images[face["iris"]]
            if base == cx["overlays"]["material"].split(".")[0] and o.name.split(".")[0] == a["face"]["nodes"][0]:
                set_overlays(m, complexion_images, face["overlays"], cx["overlays"]["neutral"])
            if tone and base in cx["skinTone"]["materials"]:
                set_factor(m, "f854_tone", tone)
            if o.name.split(".")[0] in brows["nodes"] and base in brows["tintMaterials"]:
                set_factor(m, "f854_tint", TINTS[face["tint"]])


def tone_factor(section, tones, value):
    by_id = {t["id"]: t["baseColorFactor"] for t in tones}
    stops = [by_id[i] for i in section["stops"]]
    f = value * (len(stops) - 1)
    k = min(int(f), len(stops) - 2)
    t = f - k
    return tuple(stops[k][c] * (1 - t) + stops[k + 1][c] * t for c in range(4))


def image_node(material):
    shader = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    queue = [shader.inputs["Base Color"].links[0].from_node]
    while queue:
        node = queue.pop(0)
        if node.type == "TEX_IMAGE":
            return node
        queue += [i.links[0].from_node for i in node.inputs if i.is_linked]
    raise ValueError(material.name)


def set_factor(material, name, factor):
    """A named multiply on the base colour (added once, then updated)."""
    tree = material.node_tree
    node = tree.nodes.get(name)
    if node is None:
        shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
        base = shader.inputs["Base Color"]
        node = tree.nodes.new("ShaderNodeMix")
        node.name, node.data_type, node.blend_type = name, "RGBA", "MULTIPLY"
        node.inputs[0].default_value = 1.0
        tree.links.new(base.links[0].from_socket, node.inputs[6])
        tree.links.new(node.outputs[2], base)
    node.inputs[7].default_value = factor


def set_overlays(material, images, weights, neutral):
    """base * mix(1, overlay / neutral, weight) per overlay, chained before the shader."""
    tree = material.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    for node in [n for n in tree.nodes if n.name.startswith("f854_ov")]:
        if node.name.startswith("f854_ov_mix"):
            tree.links.new(node.inputs[6].links[0].from_socket, node.outputs[2].links[0].to_socket)
        tree.nodes.remove(node)
    for i, (overlay, weight) in enumerate(sorted(weights.items())):
        base = shader.inputs["Base Color"]
        texture = tree.nodes.new("ShaderNodeTexImage")
        texture.name, texture.image = f"f854_ov_tex{i}", images[overlay]
        uv = image_node(material).inputs["Vector"]
        if uv.is_linked:
            tree.links.new(uv.links[0].from_socket, texture.inputs["Vector"])
        scale = tree.nodes.new("ShaderNodeVectorMath")
        scale.name, scale.operation = f"f854_ov_scale{i}", "SCALE"
        scale.inputs[3].default_value = 1 / neutral
        tree.links.new(texture.outputs["Color"], scale.inputs[0])
        mix = tree.nodes.new("ShaderNodeMix")
        mix.name, mix.data_type, mix.blend_type = f"f854_ov_mix{i}", "RGBA", "MULTIPLY"
        mix.inputs[0].default_value = weight
        tree.links.new(base.links[0].from_socket, mix.inputs[6])
        tree.links.new(scale.outputs[0], mix.inputs[7])
        tree.links.new(mix.outputs[2], base)


def complexion_images(appearance):
    cx = appearance["complexion"]
    objects = review["imported"](os.path.join(P["native"], f"{cx['entry']}.default.native.glb"))
    names = [o["material"] for o in cx["irises"]["options"] + cx["overlays"]["options"]]
    found = {}
    for o in objects:
        if o.type == "MESH":
            material = o.data.materials[0]
            name = next(n for n in names if material.name == n or material.name.startswith(n + ".0"))
            image = image_node(material).image
            if name.startswith("overlay."):
                image.colorspace_settings.name = "sRGB"
            found[name] = image
        bpy.data.objects.remove(o)
    return found


def clips(appearance):
    """The review clips (Idle_Loop, Talk_Gesture_A, Walk_Loop) come with the body: ``<key>.<variant>.anim.glb`` is the
    decoded entry with those clips of the skeleton-only clips download copied onto its joints by name."""
    if "Idle_Loop" not in bpy.data.actions:
        raise ValueError("the body was imported without its review clips")


def attachments():
    """The appearance and sockets attachments the release writes beside its default entry."""
    found = {}
    for name in os.listdir(P["release"]):
        if name.endswith(".default.humanoid-appearance.json"):
            found["appearance"] = json.load(open(os.path.join(P["release"], name)))
        elif name.endswith(".default.humanoid-sockets.json"):
            found["sockets"] = {s["id"]: s for s in json.load(open(os.path.join(P["release"], name)))["sockets"]}
    return found


P = {}


def stage(scene):
    camera = review["stage"](scene)
    for o in [o for o in scene.objects if o.name.startswith("label.")]:
        bpy.data.objects.remove(o)
    # A key from the camera's side for the faces, so shape reads at the close-ups.
    key = bpy.data.objects.new("key", bpy.data.lights.new("key", "AREA"))
    key.data.energy, key.data.size = 120, 2.0
    key.location = (2.5, -3.5, 3.0)
    key.rotation_euler = (Vector((0, 0, 1.6)) - key.location).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(key)
    return camera


def aim(camera, location, target):
    camera.location = location
    camera.rotation_euler = (Vector(target) - Vector(location)).to_track_quat("-Z", "Y").to_euler()


def eyes_of(body):
    """The posed eyes' centre and the face's horizontal forward direction (from the neck joint to the eyes)."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eyes = next(o for o in body.meshes if o.name.split(".")[0] == "Eyes")
    evaluated = eyes.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    centre = sum((evaluated.matrix_world @ v.co for v in mesh.vertices), Vector()) / len(mesh.vertices)
    evaluated.to_mesh_clear()
    neck = body.rig.matrix_world @ body.rig.pose.bones["Head"].head
    forward = Vector((centre.x - neck.x, centre.y - neck.y, 0)).normalized()
    return centre, forward


def eye_views(body, distance=2.6, quarter_degrees=30, below=.03):
    """(front, three-quarter) camera (location, target) pairs at eye level, aimed a little below the eyes."""
    centre, forward = eyes_of(body)
    target = centre - Vector((0, 0, below))
    side = Vector((-forward.y, forward.x, 0))
    a = math.radians(quarter_degrees)
    quarter = forward * math.cos(a) - side * math.sin(a)
    return ((tuple(target + forward * distance + Vector((0, 0, .02))), tuple(target)),
            (tuple(target + quarter * distance + Vector((0, 0, .03))), tuple(target)))


def head_height(body):
    return 1.69 * (body.appearance["stature"]["meters"] / 1.8196)


def sheets(out, info):
    scene = bpy.context.scene
    camera = stage(scene)
    appearance = info["appearance"]
    images = complexion_images(appearance)
    rest = review["gltf_rest_worlds"](os.path.join(P["release"], f"{appearance['character']}.default.gltf"))
    bodies = []
    for i, face in enumerate(FACES):
        body = Body(info, x_of(i))
        body.put_on(face, rest)
        body.look(face, images)
        bodies.append(body)
    clips(appearance)
    for body in bodies:
        frame = review["play"](body.rig, "Idle_Loop", 0)
    scene.frame_set(int(frame))
    h = head_height(bodies[0])
    camera.data.angle_y = math.radians(7.5)
    pairs = [eye_views(body) for body in bodies]
    front = [pair[0] for pair in pairs]
    quarter = [pair[1] for pair in pairs]
    rows = [review["tiles"](scene, camera, os.path.join(out, "f"), front, 420, 480, 48),
            review["tiles"](scene, camera, os.path.join(out, "q"), quarter, 420, 480, 48)]
    review["save"](rows, os.path.join(out, "faces-closeup.png"))
    camera.data.angle_y = math.radians(50)
    for distance, name in ((12, "faces-12m.png"), (4, "faces-4m.png")):
        aim(camera, (0, -distance * math.cos(.42), .6 + distance * math.sin(.42)), (0, 0, .6))
        review["shoot"](scene, camera, os.path.join(out, name), 1920, 1080, 48)
    # Per-control strips on the neutral face (no hair, so the forehead shows): lower, neutral, upper.
    body = bodies[0]
    body.take_off()
    for other in bodies[1:]:
        other.rig.location.z = -50
    for o in bodies[0].meshes:
        o.hide_render = False
    body.look(FACES[0], images)
    groups = {}
    for control_id in appearance["face"]["controlOrder"]:
        groups.setdefault(appearance["face"]["controls"][control_id]["group"], []).append(control_id)
    camera.data.angle_y = math.radians(8)
    x = x_of(0)
    front_view, quarter_view = eye_views(body, distance=1.75, below=.03)
    views = {"front": front_view, "quarter": quarter_view}
    iris_view = eye_views(body, distance=1.2, below=-.004)[0]
    for group, ids in groups.items():
        rows = []
        for control_id in ids:
            row = []
            for view in ("front", "quarter"):
                for value in (0.0, .5, 1.0):
                    body.morph(body.weights({control_id: value}, []))
                    row += review["tiles"](scene, camera, os.path.join(out, "c"), [views[view]], 300, 340, 32)
            rows.append(row)
        body.morph({})
        review["save"](rows, os.path.join(out, f"controls-{group}.png"))
    # Complexion: skin tones along the ramp, then each iris, then each overlay.
    rows = []
    tones = [{**FACES[0], "tone": t} for t in (0, .2, .4, .6, .8, 1)]
    irises = [{**FACES[0], "iris": o["id"]} for o in appearance["complexion"]["irises"]["options"]][:6]
    overlays = [{**FACES[0], "overlays": {o["id"]: 1}} for o in appearance["complexion"]["overlays"]["options"]][:6]
    for faces, view in ((tones, views["front"]), (irises, iris_view), (overlays, views["front"])):
        row = []
        for face in faces:
            body.look(face, images)
            row += review["tiles"](scene, camera, os.path.join(out, "x"), [view], 300, 340, 32)
        rows.append(row)
    review["save"](rows, os.path.join(out, "complexion.png"))


def video(out, info):
    """Frames for the turntable, the control sweep and the animation check (512x512)."""
    scene = bpy.context.scene
    camera = stage(scene)
    appearance = info["appearance"]
    images = complexion_images(appearance)
    rest = review["gltf_rest_worlds"](os.path.join(P["release"], f"{appearance['character']}.default.gltf"))
    body = Body(info, 0.0)
    h = head_height(body)
    # EEVEE for the frames (Cycles on the CPU takes about 10 s a frame); Cycles where EEVEE is unavailable.
    try:
        scene.render.engine = "BLENDER_EEVEE"
        scene.eevee.taa_render_samples = 24
    except (TypeError, AttributeError):
        scene.render.engine = "CYCLES"
    scene.render.resolution_x = scene.render.resolution_y = 512
    camera.data.angle_y = math.radians(14)
    hair, helmet, talker = TURNTABLE[appearance["character"].split(".")[-1]]
    face = {**FACES[5], "helm": False, "garment": None, **hair}
    body.put_on(face, rest)
    body.look(face, images)
    os.makedirs(os.path.join(out, "turntable"), exist_ok=True)
    centre, _ = eyes_of(body)
    pivot = centre - Vector((0, 0, .05))
    frames = 72
    for k in range(frames):
        if k == frames // 2:
            body.take_off()
            body.put_on(helmet, rest)
            body.look(face, images)
        a = 2 * math.pi * k / frames
        aim(camera, (pivot.x + math.sin(a) * 1.7, pivot.y - math.cos(a) * 1.7, pivot.z + .1), tuple(pivot))
        review["shoot"](scene, camera, os.path.join(out, "turntable", f"{k:04d}.png"), 512, 512, 12)
    body.take_off()
    body.look(FACES[0], images)
    os.makedirs(os.path.join(out, "sweep"), exist_ok=True)
    camera.data.angle_y = math.radians(9)
    aim(camera, *eye_views(body, distance=2.0, quarter_degrees=25, below=.03)[1])
    render = scene.render
    render.use_stamp, render.use_stamp_note = True, True
    for field in ("date", "time", "render_time", "frame", "frame_range", "memory", "hostname", "camera", "lens", "scene", "filename",
                  "marker", "sequencer_strip", "sample"):
        if hasattr(render, f"use_stamp_{field}"):
            setattr(render, f"use_stamp_{field}", False)
    render.stamp_font_size = 18
    k = 0
    for control_id in appearance["face"]["controlOrder"]:
        for step in range(9):
            value = .5 + .5 * math.sin(2 * math.pi * step / 8)
            body.morph(body.weights({control_id: value}, []))
            render.stamp_note_text = f"{control_id}  {value:.2f}"
            review["shoot"](scene, camera, os.path.join(out, "sweep", f"{k:04d}.png"), 512, 512, 10)
            k += 1
    # Continuous combinations: blend from each whole-face preset to the next.
    presets = appearance["face"]["presets"]
    for p, q in zip(presets, presets[1:] + presets[:1]):
        for step in range(8):
            t = step / 8
            values = {c: p["controls"].get(c, .5) * (1 - t) + q["controls"].get(c, .5) * t
                      for c in set(p["controls"]) | set(q["controls"])}
            weights = body.weights(values, [])
            for option, weight in ((o, 1 - t) for o in p["features"].values()):
                weights[option] = weights.get(option, 0) + weight
            for option, weight in ((o, t) for o in q["features"].values()):
                weights[option] = weights.get(option, 0) + weight
            body.morph(weights)
            render.stamp_note_text = f"{p['id']} -> {q['id']}"
            review["shoot"](scene, camera, os.path.join(out, "sweep", f"{k:04d}.png"), 512, 512, 10)
            k += 1
    render.use_stamp = False
    # Animation: a strong face (stern preset, all its controls) speaking, then walking, at a three-quarter close-up
    # that follows the eyes.
    face = {**FACES[1], "helm": False, "garment": None, **talker}
    body.put_on(face, rest)
    body.look(face, images)
    clips(appearance)
    os.makedirs(os.path.join(out, "animation"), exist_ok=True)
    camera.data.angle_y = math.radians(16)
    k = 0
    for clip in ("Talk_Gesture_A", "Walk_Loop"):
        start = review["play"](body.rig, clip, 0)
        end = review["play"](body.rig, clip, 1)
        for f in numpy.linspace(start, end, 40):
            scene.frame_set(int(f))
            aim(camera, *eye_views(body, distance=2.2, quarter_degrees=35, below=.12)[1])
            review["shoot"](scene, camera, os.path.join(out, "animation", f"{k:04d}.png"), 512, 512, 12)
            k += 1


def main():
    args = sys.argv[sys.argv.index("--") + 1:]
    P.update(zip(("release", "native", "hair", "helm", "clothing"), args[:5]))
    out = args[5]
    mode = args[6] if len(args) > 6 else "all"
    os.makedirs(out, exist_ok=True)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    info = attachments()
    # Faces of the figure the release holds (FACES is read everywhere below).
    FACES[:] = FEMALE_FACES if info["appearance"]["character"].endswith(".female") else MALE_FACES
    if mode in ("sheets", "all"):
        sheets(out, info)
    if mode in ("video", "all"):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        video(out, info)
    print("[review] wrote", out)


main()
