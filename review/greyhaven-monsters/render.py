"""Review renders of the greyhaven-monsters GLBs (#971), in EEVEE under a sun and a grey sky:
blender -b --factory-startup -P render.py -- <out_dir> <shots.json>

shots.json: [{"name": file stem, "glb": path, "clip": clip name, "frames": [frame, ...] (optional, default 8 across the
clip), "yaw": degrees (0 = the monster's front, 90 its left side), "camera": "game" (the Greyhaven game camera: 12 m,
0.42 rad pitch, 50 degrees vertical field of view, cropped round the monster) or "close" (a 3 m three-quarter view),
"height": metres the crop frames (default the monster's idle height times 1.4)}]. Each shot renders its frames side by
side into <name>.png.
"""
import json
import math
import os
import sys

import bpy
from mathutils import Vector

out, shots_path = sys.argv[sys.argv.index("--") + 1:][:2]
shots = json.load(open(shots_path))
os.makedirs(out, exist_ok=True)


def setup():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    for engine in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        try:
            scene.render.engine = engine
            break
        except TypeError:
            pass
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("world")
    world.use_nodes = True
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
    mat = bpy.data.materials.new("ground")
    mat.use_nodes = True
    next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (.22, .26, .14, 1)
    ground.data.materials.append(mat)
    scene.collection.objects.link(ground)
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    scene.collection.objects.link(camera)
    scene.camera = camera
    camera.data.sensor_fit = "VERTICAL"
    camera.data.clip_end = 100
    return scene, camera


def load(glb):
    before, before_actions = set(bpy.data.objects), set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=glb)
    objs = [o for o in bpy.data.objects if o not in before]
    rig = next(o for o in objs if o.type == "ARMATURE")
    def clip_name(action):
        name = action.name.split("|")[-1]
        stem, _, suffix = name.rpartition(".")
        return stem if stem and suffix.isdigit() else name
    actions = {clip_name(a): a for a in bpy.data.actions if a not in before_actions}
    return objs, rig, actions


def play(rig, action):
    anim = rig.animation_data or rig.animation_data_create()
    anim.action = action
    if hasattr(anim, "action_slot") and action.slots:
        anim.action_slot = action.slots[0]


scene, camera = setup()
loaded = {}
for shot in shots:
    if shot["glb"] not in loaded:
        for objs, _, _ in loaded.values():
            for o in objs:
                o.hide_render = True
        loaded[shot["glb"]] = load(shot["glb"])
    objs, rig, actions = loaded[shot["glb"]]
    for o in objs:
        o.hide_render = o.type != "MESH" or not o.users_collection
    action = actions[shot["clip"]]
    play(rig, action)
    start, end = (int(round(v)) for v in action.frame_range)
    frames = shot.get("frames") or [round(start + (end - start) * i / 7) for i in range(8)]
    height = shot.get("height", 2.4)
    yaw, cam = math.radians(shot.get("yaw", 30)), shot.get("camera", "game")
    tiles = []
    for frame in frames:
        scene.frame_set(frame)
        centre = Vector((shot.get("x", 0.0), shot.get("y", 0.0), height * 0.42))
        if cam == "game":
            pitch, dist, w, h = 0.42, 12.0, 220, 300
        else:
            pitch, dist, w, h = 0.18, 3.0, 420, 520
        d = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
        camera.location = centre + d * dist
        camera.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
        camera.data.angle_y = 2 * math.atan(height / 2 / dist) if cam == "game" else 2 * math.atan(height / 2 / dist)
        scene.render.resolution_x, scene.render.resolution_y = w, h
        path = os.path.join(out, f"_tile_{len(tiles)}.png")
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        tiles.append(path)
    # tile side by side with Blender's own image API
    imgs = [bpy.data.images.load(p) for p in tiles]
    tw, th = imgs[0].size
    sheet = bpy.data.images.new(shot["name"], tw * len(imgs), th, alpha=False)
    import numpy as np
    pixels = np.zeros((th, tw * len(imgs), 4), dtype=np.float32)
    for i, img in enumerate(imgs):
        px = np.array(img.pixels[:], dtype=np.float32).reshape(th, tw, 4)
        pixels[:, i * tw:(i + 1) * tw] = px
    sheet.pixels[:] = pixels.reshape(-1)
    sheet.filepath_raw = os.path.join(out, f"{shot['name']}.png")
    sheet.file_format = "PNG"
    sheet.save()
    for img in imgs:
        bpy.data.images.remove(img)
    for p in tiles:
        os.remove(p)
