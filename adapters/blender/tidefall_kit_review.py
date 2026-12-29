"""Pictures of the Tidefall kit (docs/tidefall-kit.md):

    <blender> -b --factory-startup -P adapters/blender/tidefall_kit_review.py -- <directory>/pieces review/tidefall-kit

``figures.jpg`` has a row per figure: both teams from the front and from the game's camera, and the wireframe with its triangle
count. ``buildings.jpg`` has a row per building: whole, broken, half down, down, and the wireframe."""
import math
import os
import sys
import tempfile

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "scripts"))
from review_wireframe import wireframe_tile  # noqa: E402

pieces, out = sys.argv[sys.argv.index("--") + 1:]
TILE = 380
GAME = Vector((0, -15, 22))


def stage():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = scene.render.resolution_y = TILE
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("sky")
    sky = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    sky.inputs["Color"].default_value, sky.inputs["Strength"].default_value = (.55, .68, .85, 1), .8
    scene.world = world
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy, sun.data.color = 3.0, (1, .93, .8)
    sun.rotation_euler = (math.radians(40), math.radians(-25), 0)
    scene.collection.objects.link(sun)
    ground = bpy.data.objects.new("ground", bpy.data.meshes.new("ground"))
    ground.data.from_pydata([(-60, -60, 0), (60, -60, 0), (60, 60, 0), (-60, 60, 0)], [], [(0, 1, 2, 3)])
    grass = bpy.data.materials.new("grass")
    next(n for n in grass.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (.24, .34, .14, 1)
    ground.data.materials.append(grass)
    scene.collection.objects.link(ground)
    scene.camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    scene.collection.objects.link(scene.camera)
    return scene


def load(name):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(pieces, name, "tidefall.glb"))
    new = [o for o in bpy.data.objects if o not in before]
    for obj in new:
        obj.hide_render = obj.name.startswith("Icosphere")
    return next(o for o in new if o.type == "ARMATURE"), [o for o in new if o.type == "MESH" and not o.hide_render]


def aim(scene, way, middle, tall):
    way = Vector(way).normalized() * 30
    scene.camera.location = Vector((0, 0, middle)) + way
    scene.camera.rotation_euler = (-way).to_track_quat("-Z", "Y").to_euler()
    scene.camera.data.angle = 2 * math.atan(tall * .62 / 30)


def read(path):
    image = bpy.data.images.load(path)
    pixels = np.array(image.pixels).reshape(TILE, TILE, 4)[::-1]
    bpy.data.images.remove(image)
    os.remove(path)
    return pixels


def shot(scene, wire=None):
    path = tempfile.mktemp(".png")
    if wire:
        wireframe_tile(wire, path)
        return read(path)
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return read(path)


def save(rows, name):
    sheet = np.concatenate([np.concatenate(row, 1) for row in rows], 0)
    image = bpy.data.images.new(name, sheet.shape[1], sheet.shape[0])
    image.pixels.foreach_set(sheet[::-1].astype(np.float32).ravel())
    image.filepath_raw, image.file_format = os.path.join(out, name), "JPEG"
    image.save()


rows = []
for figure, tall in (("vale", 2.4), ("orin", 2.4), ("guard", 1.6), ("archer", 1.7)):
    row = []
    for team in ("tide", "ember"):
        scene = stage()
        rig, meshes = load(f"figure.{figure}.{team}")
        rig.rotation_mode = "XYZ"
        # Arms down a little: the T the joints rest in says little about a silhouette.
        for side, sign in (("l", 1), ("r", -1)):
            bone = rig.pose.bones[f"upperarm_{side}"]
            rest = bone.bone.matrix_local.to_3x3()
            turn = (rest.inverted() @ __import__("mathutils").Matrix.Rotation(math.radians(48 * sign), 3, "Y") @ rest).to_quaternion()
            bone.rotation_mode, bone.rotation_quaternion = "QUATERNION", turn
        for way in ((.45, -1, .22), GAME):
            aim(scene, way, tall * .46, tall)
            row.append(shot(scene))
    aim(scene, (.45, -1, .22), tall * .46, tall)
    row.append(shot(scene, meshes))
    rows.append(row)
save(rows, "figures.jpg")
rows = []
for building, tall in (("tower", 4.4), ("core", 5.6)):
    for team in ("tide", "ember"):
        scene, row = stage(), []
        rig, meshes = load(f"building.{building}.{team}")
        for track in rig.animation_data.nla_tracks:
            track.mute = True
        for clip, share in (("idle", 0), ("wound", 1), ("collapse", .28), ("collapse", 1)):
            action = next(a for a in bpy.data.actions if a.name.split("_")[0] == clip)
            rig.animation_data.action = action
            rig.animation_data.action_slot = action.slots[0]
            first, last = action.frame_range
            scene.frame_set(round(first + (last - first) * share))
            aim(scene, (.35, -1, .75), tall * .36, tall)
            row.append(shot(scene))
        scene.frame_set(0)
        rig.animation_data.action = None
        for bone in rig.pose.bones:
            bone.location, bone.rotation_quaternion = (0, 0, 0), (1, 0, 0, 0)
        row.append(shot(scene, meshes))
        rows.append(row)
save(rows, "buildings.jpg")
