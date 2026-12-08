"""Headless review renders of a production candidate's levels at the game camera (#896).

blender -b --factory-startup -P scripts/review-ranger-lod-render.py -- job.json out_dir

job.json: {"fov", "pitch", "yaw", "res": [w, h], "fps",
           "levels": [{"label", "glb"}],                        # LOD0 first
           "poses": [{"id", "clip", "timeSeconds"}],
           "distances": [{"label", "distance", "focusHeight"?}]}
For every pose, each level is imported once and rendered at every distance from the same camera and crop, framed on
LOD0's posed bounds, so the levels' silhouettes compare pixel for pixel. Writes <out>/<pose>/<distance>__<level>.png
(transparent film). Review evidence only: nothing here feeds the candidate's geometry.
"""
import json
import math
import os
import sys

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1:]
job = json.load(open(args[0]))
out_root = args[1]


def load(glb, clip, seconds):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = job["fps"]
    bpy.ops.import_scene.gltf(filepath=glb)
    action = next((a for a in bpy.data.actions if a.name == clip or a.name.startswith(clip)), None)
    if action is None:
        raise SystemExit(f"{glb} has no clip {clip}")
    for arm in (o for o in scene.objects if o.type == "ARMATURE"):
        arm.animation_data_create()
        arm.animation_data.action = action
        if hasattr(arm.animation_data, "action_slot") and len(action.slots):
            arm.animation_data.action_slot = action.slots[0]
    frame = action.frame_range[0] + seconds * job["fps"]
    scene.frame_set(int(math.floor(frame)), subframe=frame - math.floor(frame))
    bpy.context.view_layer.update()
    return scene, [o for o in scene.objects if o.type == "MESH"]


def world_points(meshes):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    points = []
    for obj in meshes:
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        used = {v for poly in mesh.polygons for v in poly.vertices}
        points += [evaluated.matrix_world @ mesh.vertices[i].co for i in sorted(used)]
        evaluated.to_mesh_clear()
    return points


def setup(scene):
    # "workbench" in the job (or REVIEW_RENDER_ENGINE=workbench) draws solid studio-lit material colours: far cheaper
    # on the GPU, enough for silhouettes and palettes (#1026).
    workbench = (job.get("engine") or os.environ.get("REVIEW_RENDER_ENGINE", "")).lower() == "workbench"
    for engine in (("BLENDER_WORKBENCH",) if workbench else ()) + ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES"):
        try:
            scene.render.engine = engine
            break
        except TypeError:
            continue
    if scene.render.engine == "BLENDER_WORKBENCH":
        scene.display.shading.light = "STUDIO"
        scene.display.shading.color_type = "TEXTURE"
        scene.display.render_aa = "16"
    elif scene.render.engine == "CYCLES":
        scene.cycles.samples = 24
    else:
        scene.eevee.taa_render_samples = 16
    scene.render.resolution_x, scene.render.resolution_y = job["res"]
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    world = bpy.data.worlds.new("w")
    world.use_nodes = True
    background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs[0].default_value = (0.55, 0.6, 0.66, 1)
    background.inputs[1].default_value = 0.9
    scene.world = world
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 3.5
    sun.rotation_euler = (math.radians(50), 0, math.radians(35))
    scene.collection.objects.link(sun)


def camera_for(scene, distance, target):
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    scene.collection.objects.link(cam)
    cam.data.sensor_fit = "VERTICAL"
    cam.data.angle = math.radians(job["fov"])
    cam.data.clip_start, cam.data.clip_end = 0.05, 2000
    pitch, yaw = job["pitch"], math.radians(job["yaw"])
    # glTF +Z (the figure's front) is Blender -Y.
    direction = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    cam.location = target + direction * distance
    cam.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    bpy.context.view_layer.update()
    return cam


for pose in job["poses"]:
    folder = os.path.join(out_root, pose["id"])
    os.makedirs(folder, exist_ok=True)
    framing = {}
    for level in job["levels"]:
        scene, meshes = load(level["glb"], pose["clip"], pose["timeSeconds"])
        setup(scene)
        if not framing:
            points = world_points(meshes)
            lo = Vector([min(p[i] for p in points) for i in range(3)])
            hi = Vector([max(p[i] for p in points) for i in range(3)])
            centre = (lo + hi) / 2
            for dist in job["distances"]:
                # A close view looks at one height of the figure (the hands, bracers and belts), the others at its centre.
                target = Vector((centre.x, centre.y, lo.z + dist["focusHeight"] * (hi.z - lo.z))) if "focusHeight" in dist else centre
                cam = camera_for(scene, dist["distance"], target)
                ndc = [world_to_camera_view(scene, cam, p) for p in points]
                xs, ys = [c.x for c in ndc], [c.y for c in ndc]
                pad_x, pad_y = (max(xs) - min(xs)) * 0.12 + 0.004, (max(ys) - min(ys)) * 0.12 + 0.006
                framing[dist["label"]] = (target, (max(0, min(xs) - pad_x), min(1, max(xs) + pad_x), max(0, min(ys) - pad_y), min(1, max(ys) + pad_y)))
        for dist in job["distances"]:
            target, border = framing[dist["label"]]
            camera_for(scene, dist["distance"], target)
            scene.render.use_border = True
            scene.render.use_crop_to_border = True
            scene.render.border_min_x, scene.render.border_max_x, scene.render.border_min_y, scene.render.border_max_y = border
            scene.render.filepath = os.path.join(folder, f"{dist['label']}__{level['label']}.png")
            bpy.ops.render.render(write_still=True)
