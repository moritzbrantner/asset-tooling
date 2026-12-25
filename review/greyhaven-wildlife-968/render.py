"""The levels of detail and every clip of the marsh lurker, spider, river crayfish and doe (#968), in EEVEE at the angle of
mmorpg's game camera (0.42 rad down, 50 degrees):

blender -b --factory-startup -P render.py -- <build dir> <out dir>

<build dir> is the --out of build-greyhaven-wildlife.ts. Writes levels.png (LOD0 to lod3, shaded and as wireframes with their
triangle counts) and one strip per animal (clips-<animal>.png). The before and after sheets are scripts/review-creature.py's."""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "scripts"))
from review_wireframe import wireframe_tile  # noqa: E402

build, out = sys.argv[sys.argv.index("--") + 1:][:2]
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
TILE = os.path.join(out, "tile.png")


class Model:
    """One imported GLB: hidden until ``pose`` puts it in a clip's frame."""

    def __init__(self, path):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        objects = [o for o in bpy.data.objects if o not in before]
        self.rig = next(o for o in objects if o.type == "ARMATURE")
        self.meshes = [o for o in objects if o.type == "MESH" and o.find_armature() == self.rig]
        for o in objects:  # the importer's bone shape is a mesh too
            o.hide_render = True
        self.clips = {}
        for track in self.rig.animation_data.nla_tracks:
            track.mute = True
            self.clips[track.name.split(".")[0]] = track.strips[0].action

    def pose(self, clip, frame):
        self.rig.animation_data.action = self.clips[clip]
        self.rig.animation_data.action_slot = self.rig.animation_data.action_suitable_slots[0]
        scene.frame_set(frame)

    def shot(self, size, span, target, wire=False, yaw=60, pitch=0.42, distance=12):
        """The view ``span`` metres high; ``yaw`` 0 looks at its side, 90 at its face."""
        a = math.radians(yaw)
        d = Vector((math.cos(a) * math.cos(pitch), -math.sin(a) * math.cos(pitch), math.sin(pitch)))
        camera.location = Vector(target) + d * distance
        camera.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
        camera.data.angle_y = 2 * math.atan(span / 2 / distance)
        scene.render.resolution_x, scene.render.resolution_y = size
        for o in self.meshes:
            o.hide_render = False
        if wire:
            wireframe_tile(self.meshes, TILE)
        else:
            scene.render.filepath = TILE
            bpy.ops.render.render(write_still=True)
        for o in self.meshes:
            o.hide_render = True
        image = bpy.data.images.load(TILE, check_existing=False)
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


VIEW = {"doe": (2.1, (0, 0, 0.75))}
view = lambda animal: VIEW.get(animal, (1.0, (0, 0, 0.15)))
full = {animal: Model(os.path.join(build, f"animals/{animal}/{animal}.glb")) for animal in ANIMALS}

rows = []
for animal in ANIMALS:
    models = [full[animal]] + [Model(os.path.join(build, f"silhouettes/{animal}/level{level}.glb")) for level in (1, 2, 3)]
    for model in models:
        model.pose("Walk", 6)
    for wire in (False, True):
        rows.append([model.shot((360, 270), *view(animal), wire=wire) for model in models])
sheet("levels", rows)

FRAMES = 7
for animal in ANIMALS:
    model, (span, target) = full[animal], view(animal)
    rows = []
    for clip in sorted(model.clips, key=lambda name: (name.startswith("hit_"), name)):
        last = int(round(model.clips[clip].frame_range[1]))
        row = []
        for k in range(FRAMES):
            model.pose(clip, round(last * k / (FRAMES - 1)))
            row.append(model.shot((260, 180), span * 1.05, target))
        rows.append(row)
    sheet(f"clips-{animal}", rows)
os.remove(TILE)
