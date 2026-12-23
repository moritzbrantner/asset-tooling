"""Review renders of the marsh lurker, spider, river crayfish and doe (#968) in EEVEE, under the lights and camera angle of
review/provisional-models-966/render.py (mmorpg's game camera: 12 m away, 0.42 rad down, 50 degrees):

blender -b --factory-startup -P render.py -- <old bundle dir> <build dir> <out dir>

<old bundle dir> is the shipped greyhaven.wildlife.tar unpacked, <build dir> the --out of build-greyhaven-wildlife.ts.
Writes game-camera.png (each animal before and after: the camera's own 1080p pixels, then zoomed in), close.png (after, from
the front and behind), levels.png (LOD0 to lod3) and one strip per animal and clip group."""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

old, new, out = sys.argv[sys.argv.index("--") + 1:][:3]
os.makedirs(out, exist_ok=True)
ANIMALS = ("marsh-lurker", "spider", "river-crayfish", "doe")
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "BLENDER_EEVEE"
scene.render.fps = 24
scene.view_settings.view_transform = "Standard"
world = bpy.data.worlds.new("world")
bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
bg.inputs["Color"].default_value = (.32, .36, .42, 1)
bg.inputs["Strength"].default_value = 0.9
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
scene.collection.objects.link(camera)
scene.camera = camera
camera.data.sensor_fit = "VERTICAL"


class Model:
    """One imported GLB or glTF: hidden until ``pose`` puts it in a clip's frame."""

    def __init__(self, path):
        before, actions = set(bpy.data.objects), set(bpy.data.actions)
        bpy.ops.import_scene.gltf(filepath=path)
        self.objects = [o for o in bpy.data.objects if o not in before]
        self.rig = next(o for o in self.objects if o.type == "ARMATURE")
        self.meshes = [o for o in self.objects if o.type == "MESH" and o.find_armature() == self.rig]
        for o in self.objects:  # the importer's bone shape is a mesh too
            if o.type == "MESH" and o not in self.meshes:
                o.hide_render = True
        self.clips = {}
        for track in self.rig.animation_data.nla_tracks:
            track.mute = True
            self.clips[track.name.split(".")[0]] = track.strips[0].action
        self.show(False)

    def show(self, on):
        for o in self.meshes:
            o.hide_render = not on

    def pose(self, clip, frame):
        self.rig.animation_data.action = self.clips[clip]
        if self.rig.animation_data.action_suitable_slots:
            self.rig.animation_data.action_slot = self.rig.animation_data.action_suitable_slots[0]
        scene.frame_set(frame)

    def triangles(self):
        return sum(len(p.vertices) - 2 for o in self.meshes for p in o.data.polygons)

    def shot(self, size, span, yaw=60, pitch=0.42, target=(0, 0, 0.2), distance=12):
        """The view ``span`` metres high; ``yaw`` 0 looks at its side, 90 at its face."""
        a = math.radians(yaw)
        d = Vector((math.cos(a) * math.cos(pitch), -math.sin(a) * math.cos(pitch), math.sin(pitch)))
        camera.location = Vector(target) + d * distance
        camera.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
        camera.data.angle_y = 2 * math.atan(span / 2 / distance)
        scene.render.resolution_x, scene.render.resolution_y = size
        self.show(True)
        scene.render.filepath = os.path.join(out, "tile.png")
        bpy.ops.render.render(write_still=True)
        self.show(False)
        image = bpy.data.images.load(scene.render.filepath, check_existing=False)
        pixels = np.empty(size[0] * size[1] * 4, dtype=np.float32)
        image.pixels.foreach_get(pixels)
        bpy.data.images.remove(image)
        return pixels.reshape(size[1], size[0], 4)


def sheet(name, rows):
    pixels = np.concatenate([np.concatenate(row, axis=1) for row in reversed(rows)], axis=0)
    image = bpy.data.images.new(name, pixels.shape[1], pixels.shape[0])
    image.pixels.foreach_set(pixels.ravel())
    image.filepath_raw = os.path.join(out, f"{name}.png")
    image.file_format = "PNG"
    image.save()


before = {a: Model(os.path.join(old, f"scenes/greyhaven.wild.{a}/default.gltf")) for a in ANIMALS}
after = {a: Model(os.path.join(new, f"animals/{a}/{a}.glb")) for a in ANIMALS}
SPAN = {"marsh-lurker": 1.0, "spider": 1.0, "river-crayfish": 1.0, "doe": 2.1}
AIM = {"doe": (0, 0, 0.75)}
aim = lambda a: AIM.get(a, (0, 0, 0.15))
SCREEN = 2 * 12 * math.tan(math.radians(25))  # metres the game camera shows top to bottom at 12 m
rows = []
for a in ANIMALS:
    row = []
    for model in (before[a], after[a]):
        model.pose("Idle", 0)
        row += [model.shot((300, 300), SCREEN * 300 / 1080, target=aim(a)), model.shot((420, 300), SPAN[a], target=aim(a))]
    rows.append(row)
sheet("game-camera", rows)

rows = []
for a in ANIMALS:
    after[a].pose("Idle", 0)
    rows.append([after[a].shot((480, 360), SPAN[a] * 0.95, yaw=yaw, pitch=pitch, target=aim(a), distance=4) for yaw, pitch in ((55, 0.35), (5, 0.12), (-125, 0.5))])
sheet("close", rows)

rows = []
for a in ANIMALS:
    models = [after[a]] + [Model(os.path.join(new, f"silhouettes/{a}/level{level}.glb")) for level in (1, 2, 3)]
    row = []
    for model in models:
        model.pose("Walk", 6)
        row.append(model.shot((360, 270), SPAN[a], target=aim(a)))
        print("LEVEL", a, model.triangles())
    rows.append(row)
sheet("levels", rows)

FRAMES = 7
for a in ANIMALS:
    clips = after[a].clips
    rows = []
    for clip in sorted(clips, key=lambda n: (n.startswith("hit_"), n)):
        last = int(round(clips[clip].frame_range[1]))
        tiles = []
        for k in range(FRAMES):
            after[a].pose(clip, round(last * k / (FRAMES - 1)))
            tiles.append(after[a].shot((260, 180), SPAN[a] * 1.05, target=aim(a)))
        rows.append(tiles)
    print("STRIP", a, sorted(clips, key=lambda n: (n.startswith("hit_"), n)))
    sheet(f"clips-{a}", rows)
