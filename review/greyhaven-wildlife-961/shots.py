"""Render stills of a wildlife GLB: blender -b --factory-startup -P shots.py -- <animal.glb> <out_dir> <shots.json>

shots.json: [{"name": "...", "clip": "Idle", "frame": 0, "view": "close"|"side"|"front"|"game"|"top", "res": 480}].
"close"/"side"/"front" frame the beast tightly; "game" is mmorpg's camera (50 deg vertical fov, 0.42 rad pitch, 12 m
from the beast) rendered at true 1080p pixel size and cropped around the beast, so it shows what a player sees.
"""
import json
import math
import os
import sys

import bpy
from mathutils import Vector

glb, out, shots_path = sys.argv[sys.argv.index("--") + 1:]
shots = json.load(open(shots_path))
os.makedirs(out, exist_ok=True)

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
    scene.eevee.taa_render_samples = 24
    for attr in ("use_shadows", "use_gtao"):
        if hasattr(scene.eevee, attr):
            setattr(scene.eevee, attr, True)
scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in bpy.types.ColorManagedViewSettings.bl_rna.properties["view_transform"].enum_items] else "Standard"
world = bpy.data.worlds.new("world")
world.use_nodes = True
background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
background.inputs["Color"].default_value = (.42, .5, .62, 1)
background.inputs["Strength"].default_value = 0.8
scene.world = world
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
sun.data.energy = 3.6
sun.data.angle = math.radians(3)
sun.rotation_euler = (math.radians(50), 0, math.radians(35))
scene.collection.objects.link(sun)

ground = bpy.data.objects.new("ground", bpy.data.meshes.new("ground"))
ground.data.from_pydata([(-40, -40, 0), (40, -40, 0), (40, 40, 0), (-40, 40, 0)], [], [(0, 1, 2, 3)])
material = bpy.data.materials.new("ground")
material.use_nodes = True
nodes, links = material.node_tree.nodes, material.node_tree.links
bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
coords, grid = nodes.new("ShaderNodeTexCoord"), nodes.new("ShaderNodeTexBrick")
grid.inputs["Scale"].default_value = 1.0
grid.inputs["Mortar Size"].default_value = 0.01
grid.inputs["Brick Width"].default_value = 0.5
grid.inputs["Row Height"].default_value = 0.5
grid.offset = 0.0
grid.inputs["Color1"].default_value = grid.inputs["Color2"].default_value = (.24, .29, .15, 1)
grid.inputs["Mortar"].default_value = (.15, .18, .1, 1)
links.new(coords.outputs["Object"], grid.inputs["Vector"])
links.new(grid.outputs["Color"], bsdf.inputs["Base Color"])
bsdf.inputs["Roughness"].default_value = 0.95
ground.data.materials.append(material)
scene.collection.objects.link(ground)

camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
scene.collection.objects.link(camera)
scene.camera = camera
camera.data.sensor_fit = "VERTICAL"
camera.data.clip_start = 0.05

before, before_actions = set(bpy.data.objects), set(bpy.data.actions)
bpy.ops.import_scene.gltf(filepath=glb)
objs = [o for o in bpy.data.objects if o not in before]
rig = next(o for o in objs if o.type == "ARMATURE")
rig.animation_data_create()
actions = {a.name.split(".")[0]: a for a in bpy.data.actions if a not in before_actions}
meshes = [o for o in objs if o.type == "MESH" and o.find_armature()]


def pose(clip, frame):
    action = actions[clip]
    rig.animation_data.action = action
    if hasattr(rig.animation_data, "action_slot") and action.slots:
        rig.animation_data.action_slot = action.slots[0]
    scene.frame_set(int(frame))
    bpy.context.view_layer.update()


def corners():
    dg = bpy.context.evaluated_depsgraph_get()
    pts = []
    for o in meshes:
        ev = o.evaluated_get(dg)
        m = ev.to_mesh()
        pts += [o.matrix_world @ v.co for v in m.vertices]
        ev.to_mesh_clear()
    return pts


pose("Idle", 0)
idle = corners()
length = max(max(c.y for c in idle) - min(c.y for c in idle), max(c.x for c in idle) - min(c.x for c in idle))
height = max(c.z for c in idle)
VIEWS = {"close": (35.0, 0.12), "side": (0.0, 0.05), "front": (60.0, 0.15), "back": (200.0, 0.2), "game": (35.0, 0.42),
         "top": (0.0, 1.45), "rear": (150.0, 0.12), "front0": (90.0, 0.08)}

for shot in shots:
    pose(shot["clip"], shot.get("frame", 0))
    yaw, pitch = VIEWS[shot["view"]]
    yaw += shot.get("yaw", 0.0)
    a = math.radians(yaw)
    # The glTF import turns +Z (glTF forward) into -Y; the beast faces -Y in Blender.
    d = Vector((math.cos(a) * math.cos(pitch), -math.sin(a) * math.cos(pitch), math.sin(pitch)))
    d = Vector((d.x, d.y, d.z))
    res = shot.get("res", 480)
    if shot["view"] == "game":
        centre = Vector((0, 0, height * 0.5))
        camera.location = centre + d * 12
        camera.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
        camera.data.angle_y = math.radians(50)
        scene.render.resolution_x, scene.render.resolution_y = 1920, 1080
        # Crop the true 1080p frame to a box around the beast.
        half = 0.5 * max(length, height) * 1.3
        px = half / (12 * math.tan(math.radians(25))) * 540
        scene.render.use_border = True
        scene.render.use_crop_to_border = True
        scene.render.border_min_x, scene.render.border_max_x = 0.5 - px / 1920, 0.5 + px / 1920
        scene.render.border_min_y, scene.render.border_max_y = 0.5 - px / 1080, 0.5 + px / 1080
    else:
        pts = corners()
        lo = Vector((min(p.x for p in pts), min(p.y for p in pts), 0))
        hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
        centre = (lo + hi) / 2
        span = max(length, height) * shot.get("zoom", 1.25)
        camera.location = centre + d * 8
        camera.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
        camera.data.angle_y = 2 * math.atan(span / 2 / 8)
        scene.render.resolution_x = scene.render.resolution_y = res
        scene.render.use_border = False
    scene.render.filepath = os.path.join(out, f"{shot['name']}.png")
    bpy.ops.render.render(write_still=True)
