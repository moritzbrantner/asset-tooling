"""Review renders of the procedural-wood crate pilot (docs/procedural-materials.md#pilot-settlement-crates): the current
crates on the left, the `procedural-wood` variant on the right, from the Greyhaven game camera and close up.

    <blender 5.2.2> -b --factory-startup -P scripts/review-procedural-crates.py -- --pilot <pilot out> --out review/procedural-crates

<pilot out> is the --out directory of scripts/build-procedural-crates.ts; its `current/*.glb` and `procedural-wood/*.glb`
are the PNG GLBs before the KTX2 pass (Blender reads no KTX2). The props stand on a plain stand-in ground under one sun
and a sky colour, rendered with Cycles on the CPU. The game camera is 12 m from the target, pitched down 0.42 rad,
with a 50 degree field of view; the close shot is 2.6 m away at eye level.
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

SIZE = (1600, 900)
DISTANCE, PITCH, FOV = 12.0, 0.42, 50.0
PROPS = (("crate-stack", -1.6, 0.6, 0.0), ("crate", 0.2, -0.3, 20.0), ("apple-crate", 1.3, 0.5, -15.0))
SIDES = {"current": -2.4, "procedural-wood": 2.4}   # Blender x of each group's centre: current left, procedural right


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    opts = dict(zip(argv[::2], argv[1::2]))
    if set(opts) != {"--pilot", "--out"}:
        raise SystemExit("usage: -- --pilot <directory> --out <directory>")
    return os.path.abspath(opts["--pilot"]), os.path.abspath(opts["--out"])


def place(path, x, y, yaw, collection):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    for obj in set(bpy.data.objects) - before:
        for c in obj.users_collection:
            c.objects.unlink(obj)
        collection.objects.link(obj)
        if obj.parent is None:
            obj.location = (x, y, 0)
            obj.rotation_euler = (0, 0, math.radians(yaw))


def aim(camera, target, distance, pitch, yaw=0.0):
    d = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    camera.location = Vector(target) + d * distance
    camera.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()


def main():
    pilot, out = args()
    os.makedirs(out, exist_ok=True)
    scene = bpy.context.scene
    for obj in list(scene.objects):
        bpy.data.objects.remove(obj)
    collection = scene.collection
    for side, cx in SIDES.items():
        for prop, x, y, yaw in PROPS:
            place(os.path.join(pilot, side, f"{prop}.glb"), cx + x, y, yaw, collection)
    ground = bpy.data.meshes.new("review-ground")
    ground.from_pydata([(-30, -30, 0), (30, -30, 0), (30, 30, 0), (-30, 30, 0)], [], [(0, 1, 2, 3)])
    mat = bpy.data.materials.new("review-ground")
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (0.16, 0.15, 0.11, 1)
    bsdf.inputs["Roughness"].default_value = 0.95
    ground.materials.append(mat)
    collection.objects.link(bpy.data.objects.new("review-ground", ground))
    camera = bpy.data.objects.new("review-camera", bpy.data.cameras.new("review-camera"))
    camera.data.lens_unit = "FOV"
    camera.data.angle = math.radians(FOV)
    collection.objects.link(camera)
    scene.camera = camera
    sun = bpy.data.objects.new("review-sun", bpy.data.lights.new("review-sun", "SUN"))
    sun.data.energy = 3.5
    sun.data.angle = math.radians(2)
    sun.rotation_euler = (math.radians(50), math.radians(10), math.radians(35))
    collection.objects.link(sun)
    world = bpy.data.worlds.new("review-world")
    world.use_nodes = True
    background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs[0].default_value = (0.55, 0.62, 0.72, 1.0)
    background.inputs[1].default_value = 0.8
    scene.world = world
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.cycles.seed = 0
    scene.view_settings.view_transform = "AgX"
    scene.render.resolution_x, scene.render.resolution_y = SIZE
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 88
    aim(camera, (0, 0, 0.4), DISTANCE, PITCH)
    scene.render.filepath = os.path.join(out, "game.jpg")
    bpy.ops.render.render(write_still=True)
    print(f"wrote {scene.render.filepath}")
    # Close: each side's group from 2.8 m at a slight angle, rendered as one half of the frame and stitched side by side.
    scene.render.resolution_x = SIZE[0] // 2
    halves = []
    for side, cx in SIDES.items():
        aim(camera, (cx - 0.1, 0.1, 0.45), 3.6, 0.3, 0.35)
        scene.render.filepath = os.path.join(out, f"close-{side}.png")
        scene.render.image_settings.file_format = "PNG"
        bpy.ops.render.render(write_still=True)
        halves.append(bpy.data.images.load(scene.render.filepath))
    w, h = SIZE[0] // 2, SIZE[1]
    rows = [np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4) for img in halves]
    stitched = np.concatenate(rows, axis=1)
    stitched[:, w - 1:w + 1, :3] = 1.0  # a thin divider
    image = bpy.data.images.new("close", SIZE[0], h)
    image.pixels[:] = stitched.ravel()
    image.filepath_raw = os.path.join(out, "close.jpg")
    image.file_format = "JPEG"
    scene.render.image_settings.file_format = "JPEG"
    image.save_render(image.filepath_raw, scene=scene)
    for img in halves:
        os.remove(img.filepath)
    print(f"wrote {image.filepath_raw}")


main()
