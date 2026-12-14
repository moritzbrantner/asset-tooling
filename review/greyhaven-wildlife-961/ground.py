"""blender -b -P ground.py -- <animal.glb>: per clip, the lowest mesh point over the clip and at its last frame (metres)."""
import sys, bpy
glb = sys.argv[sys.argv.index("--") + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
before = set(bpy.data.actions)
bpy.ops.import_scene.gltf(filepath=glb)
rig = next(o for o in bpy.data.objects if o.type == "ARMATURE")
meshes = [o for o in bpy.data.objects if o.type == "MESH" and o.find_armature()]
rig.animation_data_create()
for action in sorted((a for a in bpy.data.actions if a not in before), key=lambda a: a.name):
    rig.animation_data.action = action
    if action.slots: rig.animation_data.action_slot = action.slots[0]
    start, end = (int(round(v)) for v in action.frame_range)
    lows = []
    for f in range(start, end + 1):
        bpy.context.scene.frame_set(f)
        dg = bpy.context.evaluated_depsgraph_get()
        low = min(min((o.matrix_world @ v.co).z for v in o.evaluated_get(dg).to_mesh().vertices) for o in meshes)
        lows.append(low)
    print(f"GROUND {action.name:18s} min {min(lows):+.3f} at {lows.index(min(lows))}  max-low {max(lows):+.3f} at {lows.index(max(lows))}  first {lows[0]:+.3f} last {lows[-1]:+.3f}")
