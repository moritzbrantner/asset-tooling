"""Review renders of humanoid-equipment held items on the generic bodies (#857), headless:

    blender -b --factory-startup -P scripts/review-held-items.py -- <build dir> <bodies dir> <tiles dir> <items.json>

<build dir> is a `build-humanoid-equipment.ts --out` directory (its `held/<item>/held.glb` and
`archery/<label>/archery.glb` workspaces and the per-entry `*.humanoid-item-looks.json`), <bodies dir> holds the
`humanoid-body-male` and `humanoid-body-female` release tars unpacked into `male/` and `female/`, and <items.json> lists
the items to show: `[{key, glb, socket, clip, family}]`. The tiles and `tiles.json` written to <tiles dir> are composed
into sheets by `scripts/review-held-items-sheets.py`.

An item that replaces a shipped one (#1300) adds `before`, the replaced GLB. It is shown beside it instead: alone, as a
wireframe with its triangle count, and on the man, in the hand and at the game camera. `focus` ([low, high] metres up the
item) frames the near views on its business end and `hang` stands a carried item with +X down, as it hangs from the fist.

Each item is placed by the socket contract (`jointWorld x socket x inverse(grip)`, docs/humanoid-sockets.md) on the
body posed by its clip. The bodies render untextured (Blender cannot read KTX2), in one skin tone.
"""
import json
import math
import os
import re
import struct
import sys
import time

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Quaternion, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from review_wireframe import wireframe_tile

BUILD, BODIES, TILES, ITEMS = sys.argv[sys.argv.index("--") + 1:][:4]
C4 = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
GAME = {"distance": 12.0, "pitch": 0.42, "fov": 50.0, "size": (1280, 720)}
os.makedirs(TILES, exist_ok=True)
items = json.load(open(ITEMS))
scene = bpy.context.scene
tiles = []


def reset():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)


def setup_scene():
    for engine in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
        try:
            scene.render.engine = engine
            break
        except TypeError:
            continue
    if hasattr(scene, "eevee"):
        scene.eevee.taa_render_samples = 16
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in type(scene.view_settings).bl_rna.properties["view_transform"].enum_items] else "Standard"
    world = bpy.data.worlds.new("review") if scene.world is None else scene.world
    scene.world = world
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs[0].default_value = (0.42, 0.46, 0.52, 1)
    bg.inputs[1].default_value = 0.9


def add_light_and_ground():
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 3.2
    sun.rotation_euler = (math.radians(50), math.radians(10), math.radians(35))
    scene.collection.objects.link(sun)
    bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, 0))
    ground = bpy.context.active_object
    ground.name = "ground"
    mat = bpy.data.materials.new("ground")
    mat.use_nodes = True
    sh = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    sh.inputs["Base Color"].default_value = (0.16, 0.19, 0.12, 1)
    sh.inputs["Roughness"].default_value = 0.95
    ground.data.materials.append(mat)


def gltf_rest_worlds(path):
    data = open(path, "rb").read()
    doc = json.loads(data[20:20 + struct.unpack_from("<I", data, 12)[0]] if data[:4] == b"glTF" else data)
    nodes, worlds = doc["nodes"], {}

    def local(node):
        if "matrix" in node:
            m = node["matrix"]
            return Matrix([m[0:4], m[4:8], m[8:12], m[12:16]]).transposed()
        r = node.get("rotation", [0, 0, 0, 1])
        return Matrix.LocRotScale(Vector(node.get("translation", [0, 0, 0])), Quaternion((r[3], r[0], r[1], r[2])), Vector(node.get("scale", [1, 1, 1])))

    def walk(index, parent):
        world = parent @ local(nodes[index])
        if "name" in nodes[index]:
            worlds[nodes[index]["name"]] = world
        for child in nodes[index].get("children", []):
            walk(child, world)

    for root in doc["scenes"][doc.get("scene", 0)]["nodes"]:
        walk(root, Matrix.Identity(4))
    return worlds


def imported(path, **options):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path, **options)
    return [o for o in bpy.data.objects if o not in before]


def with_clips(doc, clip_files, wanted):
    """Append the ``wanted`` animations of the unskinned clip glTFs to ``doc``, retargeted to its nodes by name, so the
    importer turns them into the armature's actions."""
    names = {node.get("name"): index for index, node in enumerate(doc["nodes"])}
    doc.setdefault("animations", [])
    for path in sorted(set(clip_files)):
        clip = json.load(open(path))
        keep = [a for a in clip.get("animations", []) if a.get("name") in wanted]
        if not keep:
            continue
        buffers, views, accessors = len(doc["buffers"]), len(doc.get("bufferViews", [])), len(doc.get("accessors", []))
        for buffer in clip["buffers"]:
            doc["buffers"].append({**buffer, "uri": os.path.abspath(os.path.join(os.path.dirname(path), buffer["uri"]))})
        for view in clip.get("bufferViews", []):
            doc.setdefault("bufferViews", []).append({**view, "buffer": view["buffer"] + buffers})
        for accessor in clip.get("accessors", []):
            doc.setdefault("accessors", []).append({**accessor, "bufferView": accessor["bufferView"] + views})
        for animation in keep:
            channels = []
            for channel in animation["channels"]:
                target = names.get(clip["nodes"][channel["target"]["node"]].get("name"))
                if target is not None:
                    channels.append({**channel, "target": {**channel["target"], "node": target}})
            samplers = [{**s, "input": s["input"] + accessors, "output": s["output"] + accessors} for s in animation["samplers"]]
            doc["animations"].append({"name": animation["name"], "channels": channels, "samplers": samplers})
    return doc


def untextured(path, out, clip_files=(), wanted=()):
    """A copy of the glTF at ``path`` without its KTX2 textures, which Blender cannot read, its buffers by absolute path
    and the ``wanted`` clips added."""
    doc = json.load(open(path))
    for key in ("images", "textures", "samplers"):
        doc.pop(key, None)
    for key in ("extensionsUsed", "extensionsRequired"):
        if key in doc:
            doc[key] = [e for e in doc[key] if e != "KHR_texture_basisu"] or None
            if doc[key] is None:
                del doc[key]
    for material in doc.get("materials", []):
        pbr = material.get("pbrMetallicRoughness", {})
        for key in ("baseColorTexture", "metallicRoughnessTexture"):
            pbr.pop(key, None)
        for key in ("normalTexture", "occlusionTexture", "emissiveTexture"):
            material.pop(key, None)
    for buffer in doc.get("buffers", []):
        buffer["uri"] = os.path.abspath(os.path.join(os.path.dirname(path), buffer["uri"]))
    doc.pop("animations", None)
    json.dump(with_clips(doc, clip_files, set(wanted)), open(out, "w"))
    return out


class Body:
    def __init__(self, sex):
        root = os.path.join(BODIES, sex)
        manifest = json.load(open(os.path.join(root, "manifest.json")))
        body = next(a for a in manifest["assets"] if a["key"] == f"humanoid.body.{sex}" and a["variant"] == "default")
        self.clips = {}
        for clip in manifest["assets"]:
            if clip["key"] == f"humanoid.body.{sex}.clips":
                for name in clip.get("observations", {}).get("animations", []):
                    self.clips[name] = os.path.join(root, clip["path"])
        wanted = {"Idle_Loop"} | {entry["clip"] for entry in items}
        self.path = untextured(os.path.join(root, body["path"]), os.path.join(TILES, f"body.{sex}.gltf"),
                               [self.clips[name] for name in wanted], wanted)
        sockets_path = next(a["path"] for a in body["attachments"] if a["name"] == "humanoid-sockets")
        self.sockets = {s["id"]: s for s in json.load(open(os.path.join(root, sockets_path)))["sockets"]}
        before = set(bpy.data.actions)
        self.objects = imported(self.path, bone_heuristic="BLENDER", guess_original_bind_pose=False)
        self.actions = {}
        for action in set(bpy.data.actions) - before:
            action.use_fake_user = True
            plain = re.sub(r"\.\d{3}$", "", action.name)
            for name in wanted:
                if (plain == name or plain.startswith(name + "_")) and name not in self.actions:
                    self.actions[name] = action
        missing = wanted - set(self.actions)
        if missing:
            raise KeyError(f"no actions for {sorted(missing)} among {sorted(a.name for a in set(bpy.data.actions) - before)}")
        self.rig = next(o for o in self.objects if o.type == "ARMATURE")
        skin = bpy.data.materials.new(f"skin.{sex}")
        skin.use_nodes = True
        sh = next(n for n in skin.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        sh.inputs["Base Color"].default_value = (0.55, 0.36, 0.26, 1)
        sh.inputs["Roughness"].default_value = 0.6
        for o in self.objects:
            if o.type == "MESH":
                for slot in o.material_slots:
                    slot.material = skin
        self.rest_gltf = gltf_rest_worlds(self.path)
        self.rest = {b.name: b.matrix_local.copy() for b in self.rig.data.bones}

    def pose(self, clip, fraction=0.25):
        action = self.actions[clip]
        self.rig.animation_data_create()
        for track in list(self.rig.animation_data.nla_tracks):
            self.rig.animation_data.nla_tracks.remove(track)
        self.rig.animation_data.action = action
        if getattr(action, "slots", None):
            self.rig.animation_data.action_slot = action.slots[0]
        start, end = action.frame_range
        frame = int(round(start + (end - start) * fraction))
        scene.frame_set(frame + 1)  # a changed frame, so the new action is evaluated
        scene.frame_set(frame)
        bpy.context.view_layer.update()

    def facing(self):
        """The posed chest's forward direction on the ground (the body faces -Y at rest)."""
        joint = "spine_03"
        turn = (self.rig.matrix_world @ self.rig.pose.bones[joint].matrix).to_3x3() @ self.rest[joint].to_3x3().inverted()
        forward = turn @ Vector((0, -1, 0))
        forward.z = 0
        return forward.normalized()

    def socket_world(self, socket):
        s = self.sockets[socket]
        r = s["rotation"]
        local = Matrix.LocRotScale(Vector(s["translation"]), Quaternion((r[3], r[0], r[1], r[2])), Vector(s.get("scale", [1, 1, 1])))
        joint = s["joint"]
        in_bone = self.rest[joint].inverted() @ C4 @ self.rest_gltf[joint] @ local
        return self.rig.matrix_world @ self.rig.pose.bones[joint].matrix @ in_bone

    def remove(self):
        for o in self.objects:
            bpy.data.objects.remove(o)


def load_item(entry):
    objects = imported(os.path.join(BUILD, entry["glb"]))
    roots = [o for o in objects if o.parent is None]
    for o in objects:
        for slot in getattr(o, "material_slots", []):
            if slot.material and not slot.material.name.startswith(entry["key"] + "/"):
                base = re.sub(r"\.\d{3}$", "", slot.material.name)
                copy = slot.material.copy()
                copy.name = f"{entry['key']}/{base}"
                slot.material = copy
    return objects, roots


def material_base(material):
    return re.sub(r"\.\d{3}$", "", material.name.split("/", 1)[1])


def apply_look(objects, look):
    for o in objects:
        for slot in getattr(o, "material_slots", []):
            if not slot.material:
                continue
            factors = look["materials"].get(material_base(slot.material))
            if not factors:
                continue
            sh = next(n for n in slot.material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
            sh.inputs["Base Color"].default_value = factors["baseColorFactor"]
            sh.inputs["Metallic"].default_value = factors["metallicFactor"]
            sh.inputs["Roughness"].default_value = factors["roughnessFactor"]
            if "emissiveFactor" in factors:
                sh.inputs["Emission Color"].default_value = (*factors["emissiveFactor"], 1)
                sh.inputs["Emission Strength"].default_value = 1.0


def place(roots, matrix):
    """Put the item's glTF scene frame (its grip) on ``matrix``."""
    for o in roots:
        o.matrix_world = matrix @ C4.inverted()


def stand(roots, at):
    """The item upright (its +Y up), broadside to a camera looking along +Y, its origin at ``at``."""
    place(roots, Matrix.Translation(at) @ C4)


def world_bounds(objects):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    points = []
    for o in objects:
        if o.type != "MESH":
            continue
        evaluated = o.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        points += [evaluated.matrix_world @ v.co for v in mesh.vertices]
        evaluated.to_mesh_clear()
    lo = Vector((min(p[i] for p in points) for i in range(3)))
    hi = Vector((max(p[i] for p in points) for i in range(3)))
    return lo, hi


def camera(name, location, target, fov=None, ortho=None):
    cam = bpy.data.objects.new(name, bpy.data.cameras.new(name))
    scene.collection.objects.link(cam)
    cam.location = location
    cam.rotation_euler = (Vector(target) - Vector(location)).to_track_quat("-Z", "Y").to_euler()
    if ortho:
        cam.data.type = "ORTHO"
        cam.data.ortho_scale = ortho
    else:
        cam.data.sensor_fit = "VERTICAL"
        cam.data.angle = math.radians(fov)
    cam.data.clip_end = 200
    scene.camera = cam
    return cam


def render(path, size):
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = path
    started = time.time()
    bpy.ops.render.render(write_still=True)
    print(f"[review] {os.path.basename(path)} {time.time() - started:.1f}s", flush=True)


def project(cam, point):
    p = world_to_camera_view(scene, cam, Vector(point))
    return [p.x, 1 - p.y]


def lineup(group, entries, male):
    """Every item of ``group`` standing upright on its foot in a row, broadside to the camera, beside the man and a
    1.8 m post."""
    placed, x, labels = [], 0.0, []
    for entry in entries:
        objects, roots = load_item(entry)
        stand(roots, (0, 0, 0))
        lo, hi = world_bounds(objects)
        width = hi.x - lo.x
        x += width / 2 + 0.12
        stand(roots, (x - (hi.x + lo.x) / 2, 0, -lo.z))
        placed += objects
        labels.append((entry["key"].removeprefix("equipment."), (x, 0, -0.04), round(max(hi - lo), 2)))
        x += width / 2
    male.pose("Idle_Loop")
    male.rig.location = (x + 0.6, 0.1, 0)
    post = bpy.data.objects.new("post", bpy.data.meshes.new("post"))
    scene.collection.objects.link(post)
    verts, faces, mats = [], [], []
    for k in range(18):
        z0, z1 = k * 0.1, (k + 1) * 0.1
        base = len(verts)
        verts += [(-0.02, -0.02, z0), (0.02, -0.02, z0), (0.02, 0.02, z0), (-0.02, 0.02, z0), (-0.02, -0.02, z1), (0.02, -0.02, z1), (0.02, 0.02, z1), (-0.02, 0.02, z1)]
        for f in ((0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)):
            faces.append(tuple(base + i for i in f))
            mats.append(k % 2)
    post.data.from_pydata(verts, [], faces)
    for colour in ((0.9, 0.9, 0.85, 1), (0.6, 0.05, 0.03, 1)):
        m = bpy.data.materials.new("post")
        m.use_nodes = True
        next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = colour
        post.data.materials.append(m)
    for poly, m in zip(post.data.polygons, mats):
        poly.material_index = m
    post.location = (-0.2, 0, 0)
    span = x + 1.4
    centre = Vector(((x + 0.9) / 2 - 0.25, 0, 1.15))
    height = max(2.6, span * 9 / 16 * 1.05)
    cam = camera("lineup", centre + Vector((0, -30, 1.5)), centre, ortho=max(span * 1.04, height * 16 / 9))
    path = os.path.join(TILES, f"lineup-{group}.png")
    render(path, (1920, 1080))
    tiles.append({"kind": "lineup", "group": group, "path": path,
                  "labels": [{"text": t, "length": length, "at": project(cam, p)} for t, p, length in labels],
                  "post": project(cam, (-0.2, 0, 1.8)), "postFoot": project(cam, (-0.2, 0, 0))})
    for o in placed + [post, cam]:
        bpy.data.objects.remove(o)
    male.rig.location = (0, 0, 0)


def close_up(entry):
    """The item alone, three-quarter from the front and above, filling the tile."""
    objects, roots = load_item(entry)
    stand(roots, (0, 0, 0))
    lo, hi = world_bounds(objects)
    stand(roots, (0, 0, 1.0 - (lo.z + hi.z) / 2))
    lo, hi = world_bounds(objects)
    centre = (lo + hi) / 2
    size = max(hi - lo)
    cam = camera("close", centre + Vector((0.55, -1.0, 0.35)).normalized() * (size * 2.2 + 0.3), centre, fov=30)
    path = os.path.join(TILES, f"close-{entry['key']}.png")
    render(path, (520, 640))
    tiles.append({"kind": "close", "key": entry["key"], "path": path})
    for o in objects + [cam]:
        bpy.data.objects.remove(o)


def looks_row(entry):
    """The item upright once per look, side by side."""
    looks = json.load(open(os.path.join(BUILD, f"{entry['key']}.default.humanoid-item-looks.json")))["looks"]
    placed, x = [], 0.0
    for look in looks:
        objects, roots = load_item(entry)
        for o in objects:
            for slot in getattr(o, "material_slots", []):
                if slot.material:
                    copy = slot.material.copy()
                    copy.name = f"{entry['key']}/{material_base(slot.material)}"
                    slot.material = copy
        apply_look(objects, look)
        stand(roots, (0, 0, 0))
        lo, hi = world_bounds(objects)
        width = max(hi.x - lo.x, (hi.z - lo.z) * 0.22)
        x += width / 2 + 0.06
        stand(roots, (x - (hi.x + lo.x) / 2, 0, -lo.z))
        placed.append((objects, look["id"], x))
        x += width / 2
    allobj = [o for objects, _, _ in placed for o in objects]
    lo, hi = world_bounds(allobj)
    centre = (lo + hi) / 2
    w, h = hi.x - lo.x + 0.15, hi.z - lo.z + 0.12
    aspect = 1600 / 360
    cam = camera("looks", centre + Vector((0.0, -20, 2.5)), centre, ortho=max(w, h * aspect))
    path = os.path.join(TILES, f"looks-{entry['key']}.png")
    render(path, (1600, 360))
    tiles.append({"kind": "looks", "key": entry["key"], "path": path,
                  "labels": [{"text": look, "at": project(cam, (cx, 0, lo.z))} for _, look, cx in placed]})
    for o in allobj + [cam]:
        bpy.data.objects.remove(o)


def replacement(entry):
    """The shipped item and the one that replaces it, each alone, and their wireframes, from one camera."""
    cam = None
    for state, glb in (("before", entry["before"]), ("after", entry["glb"])):
        objects, roots = load_item({**entry, "glb": glb})
        up = Matrix.Translation((0, 0, 1.0)) @ C4
        place(roots, up @ Matrix.Rotation(math.radians(-90), 4, "Z") if entry.get("hang") else up)
        if cam is None:
            lo, hi = world_bounds(objects)
            if "focus" in entry:
                lo.z, hi.z = (1.0 + z for z in entry["focus"])
            centre, size = (lo + hi) / 2, max(hi - lo)
            cam = camera("pair", centre + Vector((0.6, -1.0, 0.45)).normalized() * (size * 2.1 + 0.05), centre, fov=30)
        shaded = os.path.join(TILES, f"pair-{state}-{entry['key']}.png")
        render(shaded, (480, 480))
        wire = os.path.join(TILES, f"wire-{state}-{entry['key']}.png")
        wireframe_tile([o for o in objects if o.type == "MESH"], wire)
        tiles.append({"kind": "pair", "state": state, "key": entry["key"], "path": shaded, "wire": wire})
        for o in objects:
            bpy.data.objects.remove(o)
    bpy.data.objects.remove(cam)


def in_hand(entry, body, sex):
    """The item in its socket on the body posed by its clip: a near view, and the Greyhaven game camera at native
    pixels."""
    body.pose(entry["clip"], entry.get("fraction", 0.25))
    objects, roots = load_item(entry)
    place(roots, body.socket_world(entry["socket"]))
    lo, hi = world_bounds(objects + [o for o in body.objects if o.type == "MESH" and o.find_armature()])
    centre = (lo + hi) / 2
    size = max(hi.z - lo.z, (hi.x - lo.x) * 1.3, (hi.y - lo.y) * 1.3)
    # Three-quarter from the front on the holding hand's side, wherever the clip turns the chest.
    side = -35 if entry["socket"].startswith("hand_r") else 35
    facing = Matrix.Rotation(math.radians(side), 3, "Z") @ body.facing()
    direction = (facing + Vector((0, 0, 0.18))).normalized()
    cam = camera("near", centre + direction * (size * 1.85 + 0.4), centre, fov=32)
    near = os.path.join(TILES, f"hand-{sex}-{entry['key']}.png")
    render(near, (480, 600))
    eye = facing * GAME["distance"] * math.cos(GAME["pitch"])
    eye.z = GAME["distance"] * math.sin(GAME["pitch"])
    target = Vector((0, 0, 1.0))
    game = camera("game", target + eye, target, fov=GAME["fov"])
    far = os.path.join(TILES, f"game-{sex}-{entry['key']}.png")
    render(far, GAME["size"])
    tiles.append({"kind": "hand", "sex": sex, "key": entry["key"], "near": near, "game": far, "clip": entry["clip"],
                  "socket": entry["socket"], "gameCentre": project(game, centre)})
    for o in objects + [cam, game]:
        bpy.data.objects.remove(o)


reset()
setup_scene()
add_light_and_ground()
groups = {}
male = Body("male")
replacements = [entry for entry in items if "before" in entry]
items = [entry for entry in items if "before" not in entry]
for o in male.objects:
    o.hide_render = True
for entry in replacements:
    replacement(entry)
for o in male.objects:
    o.hide_render = False
for entry in replacements:
    in_hand({**entry, "glb": entry["before"], "key": f"before.{entry['key']}"}, male, "male")
    in_hand(entry, male, "male")
for entry in items:
    groups.setdefault(entry["family"], []).append(entry)
for group, entries in groups.items():
    lineup(group, entries, male)
for o in male.objects:
    o.hide_render = True
for entry in items:
    close_up(entry)
    looks_row(entry)
for o in male.objects:
    o.hide_render = False
for entry in items:
    in_hand(entry, male, "male")
male.remove()
if items:
    female = Body("female")
    for entry in items:
        in_hand(entry, female, "female")
json.dump(tiles, open(os.path.join(TILES, "tiles.json"), "w"), indent=1)
print(f"wrote {len(tiles)} tiles")
