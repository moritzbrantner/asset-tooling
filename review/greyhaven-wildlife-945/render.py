"""Render a wildlife GLB's hit reactions (#945) frame by frame from three angles, for the review videos and strips:
blender -b --factory-startup -P render.py -- <animal.glb> <out_dir> [clip:frame,...]

Without a frame list it renders the reel: two idle frames, then hit_flinch_left, hit_flinch_right, hit_stagger and
hit_knockback, each followed by six idle frames, every frame at 24 fps, into <out_dir>/<angle>/%04d.png. With a list
(e.g. hit_knockback:0,hit_knockback:8) it renders those frames into <out_dir>/<angle>-<clip>-<frame>.png.

Angles: "side" (from the beast's left, low), "front" (three-quarter from ahead, where its attacker stands) and "game"
(the mmorpg game camera's 0.42 rad pitch from 12 m, from behind the attacker's shoulder). Lit in EEVEE under a sun and a
grey sky, on a ground plane with a 0.5 m grid so a slide or a sink shows."""
import json
import math
import os
import sys

import bpy
from mathutils import Vector

glb, out, *frames = sys.argv[sys.argv.index("--") + 1:]
REEL = ("hit_flinch_left", "hit_flinch_right", "hit_stagger", "hit_knockback")
ANGLES = {"side": (0.0, 0.18), "front": (50.0, 0.3), "game": (105.0, 0.42)}

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = 24
for engine in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
    try:
        scene.render.engine = engine
        break
    except TypeError:
        pass
if hasattr(scene, "eevee"):
    scene.eevee.taa_render_samples = 16
scene.view_settings.view_transform = "Standard"
world = bpy.data.worlds.new("world")
world.use_nodes = True
background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
background.inputs["Color"].default_value = (.32, .36, .42, 1)
background.inputs["Strength"].default_value = 0.9
scene.world = world
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
sun.data.energy = 3.2
sun.rotation_euler = (math.radians(45), 0, math.radians(30))
scene.collection.objects.link(sun)

# A ground plane with a darker line every half metre.
ground = bpy.data.objects.new("ground", bpy.data.meshes.new("ground"))
ground.data.from_pydata([(-30, -30, 0), (30, -30, 0), (30, 30, 0), (-30, 30, 0)], [], [(0, 1, 2, 3)])
material = bpy.data.materials.new("ground")
material.use_nodes = True
nodes, links = material.node_tree.nodes, material.node_tree.links
bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
coords, grid, ramp = nodes.new("ShaderNodeTexCoord"), nodes.new("ShaderNodeTexBrick"), nodes.new("ShaderNodeValToRGB")
grid.inputs["Scale"].default_value = 1.0
grid.inputs["Mortar Size"].default_value = 0.012
grid.inputs["Brick Width"].default_value = 0.5
grid.inputs["Row Height"].default_value = 0.5
grid.offset = 0.0
grid.inputs["Color1"].default_value = grid.inputs["Color2"].default_value = (.22, .26, .14, 1)
grid.inputs["Mortar"].default_value = (.13, .15, .09, 1)
links.new(coords.outputs["Object"], grid.inputs["Vector"])
links.new(grid.outputs["Color"], bsdf.inputs["Base Color"])
ground.data.materials.append(material)
scene.collection.objects.link(ground)

camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
scene.collection.objects.link(camera)
scene.camera = camera
camera.data.sensor_fit = "VERTICAL"
scene.render.resolution_x, scene.render.resolution_y = 400, 340

before, before_actions = set(bpy.data.objects), set(bpy.data.actions)
bpy.ops.import_scene.gltf(filepath=glb)
objs = [o for o in bpy.data.objects if o not in before]
root = next(o for o in objs if o.parent is None)
rig = next(o for o in objs if o.type == "ARMATURE")
rig.animation_data_create()
actions = {a.name.split(".")[0]: a for a in bpy.data.actions if a not in before_actions}
rest = "Idle"


def pose(clip, frame):
    action = actions[clip]
    rig.animation_data.action = action
    if hasattr(rig.animation_data, "action_slot") and action.slots:
        rig.animation_data.action_slot = action.slots[0]
    scene.frame_set(int(frame))
    bpy.context.view_layer.update()


# Frame the beast from its idle size: the view spans its length and a half, centred a little above its middle.
pose(rest, 0)
corners = [o.matrix_world @ Vector(c) for o in objs if o.type == "MESH" and o.find_armature() for c in o.bound_box]
size = max(max(c.y for c in corners) - min(c.y for c in corners), max(c.z for c in corners))
centre = Vector((0, 0, max(c.z for c in corners) * 0.4))
span = size * 1.2


def shoot(angle, path):
    yaw, pitch = ANGLES[angle]
    a = math.radians(yaw)
    d = Vector((math.cos(a) * math.cos(pitch), -math.sin(a) * math.cos(pitch), math.sin(pitch)))
    camera.location = centre + d * 12
    camera.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    camera.data.angle_y = 2 * math.atan(span / 2 / 12)
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


if frames:
    shots = [(clip, int(frame)) for clip, frame in (item.split(":") for item in ",".join(frames).split(","))]
    for clip, frame in shots:
        pose(clip, frame)
        for angle in ANGLES:
            shoot(angle, os.path.join(out, f"{angle}-{clip}-{frame:02d}.png"))
else:
    reel = [(rest, 0), (rest, 0)]
    for clip in REEL:
        start, end = (int(round(v)) for v in actions[clip].frame_range)
        reel += [(clip, f) for f in range(start, end + 1)] + [(rest, f) for f in range(1, 7)]
    json.dump(reel, open(os.path.join(out, "reel.json"), "w"))
    for angle in ANGLES:
        os.makedirs(os.path.join(out, angle), exist_ok=True)
    for i, (clip, frame) in enumerate(reel):
        pose(clip, frame)
        for angle in ANGLES:
            shoot(angle, os.path.join(out, angle, f"{i:04d}.png"))
