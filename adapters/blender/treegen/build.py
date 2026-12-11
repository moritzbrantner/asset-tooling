"""Build the TreeGen library into the open Blender file, optionally with a review scene.

Inside Blender:    import sys; sys.path.insert(0, "<treegen>"); import build; build.build(scene=True)
Headless:          blender -b -P build.py -- --out treegen.blend [--manifest library.json] [--scene]
"""
import math
import os
import sys

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import graph  # noqa: E402
import materials  # noqa: E402
import nodes  # noqa: E402

SPECIES_DIR = os.path.join(HERE, "species")


def build(scene=False):
    materials.build_all()
    nodes.build_all()
    species = [graph.build_species(graph.load(p)) for p in graph.species_files(SPECIES_DIR)]
    if scene:
        setup_world()
        ground()
        showcase()
    return species


# ------------------------------------------------------------------ scene
def setup_world():
    sc = bpy.context.scene
    for eng in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        try:
            sc.render.engine = eng
            break
        except TypeError:
            pass
    sc.view_settings.view_transform = "AgX"
    for k, v in (("use_raytracing", True), ("use_shadows", True), ("taa_render_samples", 64)):
        try:
            setattr(sc.eevee, k, v)
        except (AttributeError, TypeError):
            pass
    w = bpy.data.worlds.get("TreeGen Sky") or bpy.data.worlds.new("TreeGen Sky")
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    sky = nt.nodes.new("ShaderNodeTexSky")
    for k, v in (("sky_type", "NISHITA"), ("sun_elevation", math.radians(32)), ("sun_rotation", math.radians(140)),
                 ("sun_disc", False)):
        try:
            setattr(sky, k, v)
        except (AttributeError, TypeError):
            pass
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.25
    o = nt.nodes.new("ShaderNodeOutputWorld")
    nt.links.new(sky.outputs[0], bg.inputs[0])
    nt.links.new(bg.outputs[0], o.inputs[0])
    sun = bpy.data.objects.get("TreeGen Sun")
    if not sun:
        sun = bpy.data.objects.new("TreeGen Sun", bpy.data.lights.new("TreeGen Sun", "SUN"))
        sc.collection.objects.link(sun)
    sun.data.energy, sun.data.angle, sun.data.color = 4.5, math.radians(1.2), (1.0, 0.95, 0.86)
    sun.rotation_euler = (math.radians(58), 0, math.radians(-40))


def ground():
    g = bpy.data.objects.get("TreeGen Ground")
    if not g:
        me = bpy.data.meshes.new("TreeGen Ground")
        s = 300
        me.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
        g = bpy.data.objects.new("TreeGen Ground", me)
        bpy.context.scene.collection.objects.link(g)
    m = bpy.data.materials.get("TreeGen Ground") or bpy.data.materials.new("TreeGen Ground")
    m.use_nodes = True
    nt = m.node_tree
    p = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    p.inputs["Base Color"].default_value = (0.06, 0.075, 0.03, 1)
    p.inputs["Roughness"].default_value = 1.0
    g.data.materials.clear()
    g.data.materials.append(m)


def camera(loc, target, lens=35, name="TreeGen Camera"):
    cam = bpy.data.objects.get(name)
    if not cam:
        cam = bpy.data.objects.new(name, bpy.data.cameras.new(name))
        bpy.context.scene.collection.objects.link(cam)
    cam.location = Vector(loc)
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens, cam.data.clip_end = lens, 3000
    bpy.context.scene.camera = cam
    return cam


def collection(name):
    coll = bpy.data.collections.get(name) or bpy.data.collections.new(name)
    if coll.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(coll)
    return coll


def tree(species, seed, loc, coll, **values):
    name = f"{species} {seed}"
    old = bpy.data.objects.get(name)
    if old:
        bpy.data.objects.remove(old, do_unlink=True)
    ob = bpy.data.objects.new(name, bpy.data.meshes.new(name))
    coll.objects.link(ob)
    ob.location = loc
    mod = ob.modifiers.new("Tree", "NODES")
    mod.node_group = bpy.data.node_groups[graph.SPECIES_PREFIX + species]
    vals = {"Seed": seed, **values}
    for item in mod.node_group.interface.items_tree:
        if getattr(item, "in_out", None) == "INPUT" and item.name in vals:
            getattr(mod.properties.inputs, item.identifier).value = vals[item.name]
    return ob


ROW = {"Oak": 0.0, "Beech": 15.0, "Birch": 27.0, "Scots Pine": 38.0, "Spruce": 50.0}


def showcase(seed=1):
    coll = collection("TreeGen Showcase")
    for o in list(coll.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    obs = [tree(sp, seed, (x, 0, 0), coll) for sp, x in ROW.items()]
    camera((25, -55, 6), (25, 0, 9.5), 32)
    return obs


def variations(seeds=(2, 3, 4, 5), dx=14.0, dy=18.0, y0=40.0):
    coll = collection("TreeGen Variations")
    for o in list(coll.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    return [tree(sp, seed, (c * dx, y0 + r * dy, 0), coll)
            for r, sp in enumerate(ROW) for c, seed in enumerate(seeds)]


def export_glb(ob, path):
    """GLB as a Studio step would hand it on: shoots as EXT_mesh_gpu_instancing, Col as COLOR_0."""
    for o in bpy.context.selected_objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.export_scene.gltf(filepath=path, use_selection=True, export_apply=True, export_gn_mesh=True,
                              export_gpu_instances=True, export_vertex_color="NAME", export_vertex_color_name="Col",
                              export_all_vertex_colors=False, export_attributes=True, export_materials="EXPORT")
    return path


if __name__ == "__main__" and "--" in sys.argv:
    args = sys.argv[sys.argv.index("--") + 1:]
    want_scene = "--scene" in args
    build(scene=want_scene)
    if "--manifest" in args:
        graph.write_manifest(args[args.index("--manifest") + 1])
    if "--out" in args:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(args[args.index("--out") + 1]))
