"""Review renders of the procedural shingle roof pilot (docs/procedural-materials.md#pilot-outpost-roof): the kit's
current shingle roof, the `roof.shingle` parity port and the `roof.shingle.rich` look side by side, from the Greyhaven
game camera and close up, pristine and worn, plus the slate variant against `roof.slate`.

    <blender 5.2.2> -b --factory-startup -P scripts/review-procedural-roof.py -- --pilot <pilot out> --out review/procedural-roof

<pilot out> is the --out directory of scripts/build-procedural-roof.ts; its `<variant>/roof*.glb` are the PNG GLBs before
the KTX2 pass (Blender reads no KTX2). Each panel is the same scene: two `outpost.kit.roof` modules (a 4 m run) over a
plain stand-in wall, on a stand-in ground under one sun and a sky colour, rendered with Cycles on the CPU. The game
camera is 12 m from the roof, pitched down 0.42 rad, with a 50 degree field of view; the close shot is 3.5 m away.
Panels are rendered one by one with the same framing and stitched left to right.
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

PANEL = (640, 720)
SHOTS = {"game": (12.0, 0.42, 0.0), "close": (3.5, 0.5, 0.35)}   # distance, pitch, yaw
TARGET = {"game": (0, 0, 3.2), "close": (0.4, -1.6, 4.4)}          # Blender coordinates: the slope faces -Y
SHINGLE = (("current", "Kit today"), ("procedural-shingle", "roof.shingle"), ("procedural-shingle-rich", "roof.shingle.rich"))
SLATE = (("current", "roof.slate.glb"), ("procedural-slate", "roof.slate.glb"))


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    opts = dict(zip(argv[::2], argv[1::2]))
    if set(opts) != {"--pilot", "--out"}:
        raise SystemExit("usage: -- --pilot <directory> --out <directory>")
    return os.path.abspath(opts["--pilot"]), os.path.abspath(opts["--out"])


def flat_material(name, colour, roughness=0.95):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = colour + (1,)
    bsdf.inputs["Roughness"].default_value = roughness
    return mat


def box(name, lo, hi, mat):
    mesh = bpy.data.meshes.new(name)
    (x0, y0, z0), (x1, y1, z1) = lo, hi
    verts = [(x, y, z) for z in (z0, z1) for y in (y0, y1) for x in (x0, x1)]
    faces = [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)]
    mesh.from_pydata(verts, [], faces)
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def stage():
    scene = bpy.context.scene
    for obj in list(scene.objects):
        bpy.data.objects.remove(obj)
    ground = box("review-ground", (-40, -40, -0.1), (40, 40, 0), flat_material("review-ground", (0.16, 0.15, 0.11)))
    # A stand-in wall block under the roof: the 6 m span between the outer wall faces, 3.6 m high.
    wall = box("review-wall", (-2, -3, 0), (2, 3, 3.6), flat_material("review-wall", (0.62, 0.58, 0.5)))
    camera = bpy.data.objects.new("review-camera", bpy.data.cameras.new("review-camera"))
    camera.data.lens_unit = "FOV"
    camera.data.angle = math.radians(50)
    scene.collection.objects.link(camera)
    scene.camera = camera
    sun = bpy.data.objects.new("review-sun", bpy.data.lights.new("review-sun", "SUN"))
    sun.data.energy = 3.5
    sun.data.angle = math.radians(2)
    sun.rotation_euler = (math.radians(50), math.radians(10), math.radians(35))
    scene.collection.objects.link(sun)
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
    scene.render.resolution_x, scene.render.resolution_y = PANEL
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    return scene, camera, {ground, wall, camera, sun}


def place(path, x):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = set(bpy.data.objects) - before
    for obj in new:
        if obj.parent is None:
            obj.location = (x, 0, 0)
    return new


def aim(camera, target, distance, pitch, yaw=0.0):
    d = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    camera.location = Vector(target) + d * distance
    camera.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()


def render_panels(scene, camera, keep, glbs, shot, out, name):
    panels = []
    for index, glb in enumerate(glbs):
        for obj in list(scene.objects):
            if obj not in keep:
                bpy.data.objects.remove(obj)
        place(glb, -1.0)
        place(glb, 1.0)
        aim(camera, TARGET[shot], *SHOTS[shot])
        scene.render.filepath = os.path.join(out, f".{name}-{index}.png")
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(scene.render.filepath)
        panels.append(np.array(image.pixels[:], dtype=np.float32).reshape(PANEL[1], PANEL[0], 4))
        bpy.data.images.remove(image)
        os.remove(scene.render.filepath)
    stitched = np.concatenate(panels, axis=1)
    for k in range(1, len(panels)):
        stitched[:, k * PANEL[0] - 1:k * PANEL[0] + 1, :3] = 1.0   # thin dividers
    image = bpy.data.images.new(name, stitched.shape[1], stitched.shape[0])
    image.pixels[:] = stitched.ravel()
    path = os.path.join(out, f"{name}.jpg")
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 88
    image.save_render(path, scene=scene)
    scene.render.image_settings.file_format = "PNG"
    print(f"wrote {path}")


def main():
    pilot, out = args()
    os.makedirs(out, exist_ok=True)
    scene, camera, keep = stage()
    only = os.environ.get("REVIEW_ONLY", "")
    for shot in SHOTS:
        for state, glb in (("pristine", "roof.glb"), ("worn", "roof.worn.glb")):
            name = f"shingle-{state}-{shot}"
            if only and only not in name:
                continue
            render_panels(scene, camera, keep, [os.path.join(pilot, side, glb) for side, _ in SHINGLE], shot, out, name)
        if not only or only in f"slate-{shot}":
            render_panels(scene, camera, keep, [os.path.join(pilot, side, glb) for side, glb in SLATE], shot, out, f"slate-{shot}")


main()
