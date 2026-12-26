"""Review sheet of a skinned creature or character (#1324, docs/kit-standard.md#creatures-and-characters) at mmorpg's game
camera (12 m away, 0.42 rad down, 50 degrees):

    <blender> -b --factory-startup -P scripts/review-creature.py -- --out <sheet.png> [--clip Idle] [--frame 0] [--yaw 60] [--strips 10] <glb> [<glb> ...]

One row per GLB, for example before and after. The columns: the camera's own 1080p pixels; the same view zoomed in; zoomed in
without the normal map (mmorpg's native client draws creatures so, mmorpg#1962); and the wireframe with the triangle count.
``--strips N`` shows every clip of each GLB instead, one row of N frames per clip, under the clip's name and the frame numbers.
``--yaw`` 0 looks at the side, 90 at the face. Blender reads no KTX2: give a recipe's own GLB, not a packed bundle's."""
import argparse
import math
import os
import sys
import tempfile

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from review_wireframe import label, wireframe_tile  # noqa: E402

DISTANCE, PITCH, FOV, LINES = 12.0, 0.42, math.radians(50), 1080

parser = argparse.ArgumentParser(prog="review-creature.py")
parser.add_argument("--out", required=True)
parser.add_argument("--clip", default="Idle")
parser.add_argument("--frame", type=int, default=0)
parser.add_argument("--yaw", type=float, default=60)
parser.add_argument("--strips", type=int, default=0)
parser.add_argument("--lift", type=float, default=0, help="metres to raise a flier, whose origin is its centre, off the ground")
parser.add_argument("files", nargs="+")
options = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
TILE = (230, 180) if options.strips else (420, 440)
FILL = 0.8  # of the zoomed tile

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "BLENDER_EEVEE"
scene.render.fps = 24
scene.render.resolution_x, scene.render.resolution_y = TILE
scene.view_settings.view_transform = "Standard"
world = bpy.data.worlds.new("world")
sky = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
sky.inputs["Color"].default_value, sky.inputs["Strength"].default_value = (.32, .36, .42, 1), 0.9
scene.world = world
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
sun.data.energy = 3.2
sun.rotation_euler = (math.radians(45), 0, math.radians(30))
scene.collection.objects.link(sun)
ground = bpy.data.objects.new("ground", bpy.data.meshes.new("ground"))
ground.data.from_pydata([(-60, -60, 0), (60, -60, 0), (60, 60, 0), (-60, 60, 0)], [], [(0, 1, 2, 3)])
soil = bpy.data.materials.new("ground")
next(n for n in soil.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (.22, .26, .14, 1)
ground.data.materials.append(soil)
scene.collection.objects.link(ground)
camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
camera.data.sensor_fit = "VERTICAL"
scene.collection.objects.link(camera)
scene.camera = camera
tile = os.path.join(tempfile.mkdtemp(prefix="review-creature-"), "tile.png")


def pixels():
    image = bpy.data.images.load(tile, check_existing=False)
    out = np.empty(TILE[0] * TILE[1] * 4, dtype=np.float32)
    image.pixels.foreach_get(out)
    bpy.data.images.remove(image)
    return out.reshape(TILE[1], TILE[0], 4)


def shaded():
    scene.render.filepath = tile
    bpy.ops.render.render(write_still=True)
    return pixels()


def play(rig, action):
    rig.animation_data.action = action
    rig.animation_data.action_slot = rig.animation_data.action_suitable_slots[0]


def load(path):
    """The skinned meshes of a GLB, posed in the clip and hidden, its rig and its clips by name."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    added = [o for o in bpy.data.objects if o not in before]
    rig = next(o for o in added if o.type == "ARMATURE")
    meshes = [o for o in added if o.type == "MESH" and o.find_armature() == rig]
    clips = {}
    for track in rig.animation_data.nla_tracks:
        track.mute = True
        clips[track.name] = track.strips[0].action
    play(rig, clips[options.clip])
    for obj in added:
        obj.hide_render = True
        if not obj.parent:
            obj.location.z += options.lift
    return meshes, rig, clips


def shown(action):
    """The frames of a clip its strip shows."""
    first, last = action.frame_range
    return [round(first + (last - first) * i / (options.strips - 1)) for i in range(options.strips)]


def corners(meshes):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    points = []
    for obj in meshes:
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        points += [evaluated.matrix_world @ v.co for v in mesh.vertices]
        evaluated.to_mesh_clear()
    return points


def without_normal_maps(meshes):
    """Cut the normal maps; returns what puts them back."""
    cut = []
    for tree in {slot.material.node_tree for obj in meshes for slot in obj.material_slots}:
        for link in [l for l in tree.links if l.to_socket.name == "Normal" and l.to_node.type == "BSDF_PRINCIPLED"]:
            cut.append((tree, link.from_socket, link.to_socket))
            tree.links.remove(link)
    return lambda: [tree.links.new(source, socket) for tree, source, socket in cut]


loaded = [load(path) for path in options.files]
creatures = [meshes for meshes, _, _ in loaded]
scene.frame_set(options.frame)
yaw = math.radians(options.yaw)
away = Vector((math.cos(yaw) * math.cos(PITCH), -math.sin(yaw) * math.cos(PITCH), math.sin(PITCH)))
turn = (-away).to_track_quat("-Z", "Y")
points = []
for meshes, rig, clips in loaded:
    if options.strips:  # room for every pose the strips show
        for action in clips.values():
            play(rig, action)
            for frame in shown(action):
                scene.frame_set(frame)
                points += corners(meshes)
    else:
        points += corners(meshes)
low, high = (Vector(f(p[k] for p in points) for k in range(3)) for f in (min, max))
target = (low + high) / 2
camera.rotation_euler = turn.to_euler()
camera.location = target + away * DISTANCE
right, up = turn @ Vector((1, 0, 0)), turn @ Vector((0, 1, 0))
spread = [2 * max(abs((p - target).dot(axis)) for p in points) for axis in (right, up)]
zoomed = max(spread[1], spread[0] * TILE[1] / TILE[0]) / FILL
angle = lambda span: 2 * math.atan(span / 2 / DISTANCE)
own = 2 * DISTANCE * math.tan(FOV / 2) * TILE[1] / LINES  # what this many of the game's lines show

rows = []
if options.strips:
    camera.data.angle_y = angle(zoomed)
    for meshes, rig, clips in loaded:
        for obj in meshes:
            obj.hide_render = False
        for name in sorted(clips, key=str.lower):
            play(rig, clips[name])
            row = []
            for i, frame in enumerate(shown(clips[name])):
                scene.frame_set(frame)
                text = label(scene, f"{name} {frame}" if i == 0 else str(frame), 0.09)
                row.append(shaded())
                bpy.data.objects.remove(text)
            rows.append(np.concatenate(row, axis=1))
        for obj in meshes:
            obj.hide_render = True
for path, meshes in zip(options.files, creatures if not options.strips else ()):
    for obj in meshes:
        obj.hide_render = False
    camera.data.angle_y = angle(own)
    row = [shaded()]
    camera.data.angle_y = angle(zoomed)
    row.append(shaded())
    restore = without_normal_maps(meshes)
    row.append(shaded())
    restore()
    count = wireframe_tile(meshes, tile)
    row.append(pixels())
    print("CREATURE", path, count, "triangles,", len({s.material.name for o in meshes for s in o.material_slots}), "materials")
    for obj in meshes:
        obj.hide_render = True
    rows.append(np.concatenate(row, axis=1))
sheet = np.concatenate(rows[::-1], axis=0)
image = bpy.data.images.new("sheet", sheet.shape[1], sheet.shape[0])
image.pixels.foreach_set(sheet.ravel())
image.filepath_raw = os.path.abspath(options.out)
image.file_format = "PNG"
image.save()
