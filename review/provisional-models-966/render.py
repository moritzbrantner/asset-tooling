"""Render shipped entries at the Greyhaven game camera's angle (12 m, 0.42 rad pitch), zoomed onto each, in EEVEE under a
sun and a grey sky, as review/greyhaven-wildlife-779/render.py does (#966 inventory):
blender -b --factory-startup -P render.py -- <shots.json> <out_dir> <bundles_dir>

<bundles_dir> is mmorpg's web/public after scripts/fetch-bundles.sh. shots.json: [{"name": file stem, "glb": the shipped
.gltf/.glb, relative to <bundles_dir>, "yaw": optional degrees (60 = front three-quarter)}].
Skinned entries are posed at their `Idle` clip's first frame when they have one. Writes <name>.png and sizes.json (each
entry's world bounds), from which the sheet works out how tall the full 50° game camera draws it."""
import json
import math
import os
import sys

import bpy
from mathutils import Vector

shots_path, out, bundles = sys.argv[sys.argv.index("--") + 1:][:3]
shots = json.load(open(shots_path))
os.makedirs(out, exist_ok=True)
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
gm = bpy.data.materials.new("ground")
gm.use_nodes = True
next(n for n in gm.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (.22, .26, .14, 1)
ground.data.materials.append(gm)
scene.collection.objects.link(ground)
camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
scene.collection.objects.link(camera)
scene.camera = camera
camera.data.sensor_fit = "VERTICAL"
scene.render.resolution_x, scene.render.resolution_y = 360, 300
sizes = {}

for shot in shots:
    before, before_actions = set(bpy.data.objects), set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=os.path.join(bundles, shot["glb"]))
    objs = [o for o in bpy.data.objects if o not in before]
    rig = next((o for o in objs if o.type == "ARMATURE"), None)
    actions = {a.name.split(".")[0].split("|")[-1]: a for a in bpy.data.actions if a not in before_actions}
    if rig is not None:
        rig.animation_data_create()
        idle = next((a for n, a in actions.items() if n.lower().startswith("idle")), None)
        rig.animation_data.action = idle
        if idle is not None and hasattr(rig.animation_data, "action_slot") and idle.slots:
            rig.animation_data.action_slot = idle.slots[0]
    scene.frame_set(1)
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    lo, hi = Vector((1e9,) * 3), Vector((-1e9,) * 3)
    for o in objs:
        # The importer's bone-shape widget is a mesh outside the scene.
        if o.type != "MESH" or not o.users_collection or not o.visible_get():
            continue
        ev = o.evaluated_get(depsgraph)
        mesh = ev.to_mesh()
        for v in mesh.vertices:
            w = ev.matrix_world @ v.co
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
        ev.to_mesh_clear()
    # Stand it on the ground.
    roots = [o for o in objs if o.parent is None]
    for o in roots:
        o.location.z -= lo.z
    hi.z -= lo.z
    lo.z = 0
    center = (lo + hi) / 2
    dims = hi - lo
    sizes[shot["name"]] = [round(x, 3) for x in dims]
    a, p = math.radians(shot.get("yaw", 60)), .42
    d = Vector((math.cos(a) * math.cos(p), -math.sin(a) * math.cos(p), math.sin(p)))
    camera.location = center + d * 12
    camera.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    span = max(dims.z, max(dims.x, dims.y) * 0.75, 0.25) * 1.35
    camera.data.angle_y = 2 * math.atan(span / 2 / 12)
    camera.data.clip_end = 100
    scene.render.filepath = os.path.join(out, f"{shot['name']}.png")
    bpy.ops.render.render(write_still=True)
    for o in objs:
        bpy.data.objects.remove(o, do_unlink=True)

json.dump(sizes, open(os.path.join(out, "sizes.json"), "w"), indent=1)
