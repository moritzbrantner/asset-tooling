"""Two builds of the same trees side by side (docs/trees.md): each from the Greyhaven game camera, whole from the side, and
as a wireframe of that side with its triangle count.

    <blender> -b --factory-startup -P scripts/review-tree-growth.py -- --before <dir> --after <dir> --out <dir> [<name> ...]

``--before`` and ``--after`` hold the same trees as ``<name>.glb`` (a recipe's own GLB with PNG textures; Blender reads no
KTX2). Without names it takes every GLB both have. Writes ``<name>.jpg``: the earlier build in the left three tiles, the
later one in the right three. The game camera is 12 m up, pitched down 0.42 rad, with a 50 degree field of view, the tree
where the player stands; a 1.8 m capsule gives the scale. A foliage tile is the GLB's own material under one sun.
"""
import math
import os
import sys

import bpy
import numpy
from mathutils import Euler, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from review_wireframe import wireframe_tile

TILE = (480, 540)
SKY, GROUND = (0.62, 0.69, 0.78), (0.17, 0.25, 0.11)
CAMERA_HEIGHT, PITCH, FIELD = 12.0, 0.42, math.radians(50)


def arguments():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    options, names = {}, []
    while args:
        key = args.pop(0)
        if key in ("--before", "--after", "--out") and args:
            options[key] = os.path.abspath(args.pop(0))
        else:
            names.append(key)
    if len(options) != 3:
        raise SystemExit("usage: -- --before <dir> --after <dir> --out <dir> [<name> ...]")
    before, after = options["--before"], options["--after"]
    both = sorted({f[:-4] for f in os.listdir(before) if f.endswith(".glb")} & {f[:-4] for f in os.listdir(after) if f.endswith(".glb")})
    return before, after, options["--out"], names or both


def material(name, colour):
    mat = bpy.data.materials.new(name)
    shader = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = (*colour, 1)
    shader.inputs["Roughness"].default_value = 1.0
    return mat


def scene_with(path):
    """A fresh scene with the tree at ``path`` on the ground; its meshes, its height and its widest half."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x, scene.render.resolution_y = TILE
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "Standard"
    scene.eevee.taa_render_samples = 32
    world = bpy.data.worlds.new("sky")
    next(n for n in world.node_tree.nodes if n.type == "BACKGROUND").inputs["Color"].default_value = (*SKY, 1)
    scene.world = world
    light = bpy.data.lights.new("sun", "SUN")
    light.energy, light.angle = 3.6, math.radians(2)
    sun = bpy.data.objects.new("sun", light)
    sun.rotation_euler = Euler((math.radians(42), 0, math.radians(35)))
    scene.collection.objects.link(sun)
    bpy.ops.import_scene.gltf(filepath=path)
    tree = [obj for obj in scene.objects if obj.type == "MESH"]
    points = [obj.matrix_world @ v.co for obj in tree for v in obj.data.vertices]
    height, reach = max(p.z for p in points), max(max(abs(p.x), abs(p.y)) for p in points)
    bpy.ops.mesh.primitive_plane_add(size=400)
    bpy.context.object.data.materials.append(material("ground", GROUND))
    bpy.ops.mesh.primitive_cylinder_add(radius=0.25, depth=1.8, location=(1.6, -1.6, 0.9))
    bpy.context.object.data.materials.append(material("person", (0.6, 0.12, 0.1)))
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    scene.collection.objects.link(camera)
    scene.camera = camera
    return scene, camera, tree, height, reach


def shoot(scene, path):
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def tiles(path, height, reach, work):
    """The three tiles of the tree at ``path``, framed for a tree ``height`` tall and ``reach`` wide each way."""
    scene, camera, tree, _height, _reach = scene_with(path)
    camera.data.angle = FIELD
    camera.data.sensor_fit = "VERTICAL"
    camera.location = (0, -CAMERA_HEIGHT / math.tan(PITCH), CAMERA_HEIGHT)
    camera.rotation_euler = (math.pi / 2 - PITCH, 0, 0)
    out = [os.path.join(work, f"{name}.png") for name in ("game", "side", "wire")]
    shoot(scene, out[0])
    # From the side, far enough away that the lens flattens the tree.
    tall = max(height + 1.0, 2.2 * reach * TILE[1] / TILE[0])
    camera.data.angle = 2 * math.atan(tall / 2 / 300)
    camera.data.clip_end = 1000
    camera.location, camera.rotation_euler = Vector((0, -300, tall / 2 - 0.6)), (math.pi / 2, 0, 0)
    shoot(scene, out[1])
    wireframe_tile(tree, out[2])
    return [pixels(tile) for tile in out]


def pixels(path):
    image = bpy.data.images.load(path, check_existing=False)
    width, height = image.size
    data = numpy.empty(width * height * 4, dtype=numpy.float32)
    image.pixels.foreach_get(data)
    bpy.data.images.remove(image)
    return data.reshape(height, width, 4)


def main():
    before, after, out, names = arguments()
    work = os.path.join(out, ".tiles")
    os.makedirs(work, exist_ok=True)
    for name in names:
        paths = [os.path.join(folder, f"{name}.glb") for folder in (before, after)]
        # Both builds share one scale: the taller and the wider of the two set the frame.
        sizes = [scene_with(path)[3:] for path in paths]
        height, reach = (max(size[k] for size in sizes) for k in (0, 1))
        sheet = numpy.concatenate([tile for path in paths for tile in tiles(path, height, reach, work)], axis=1)
        sheet[:, 3 * TILE[0] - 2:3 * TILE[0] + 2] = 1.0
        image = bpy.data.images.new("sheet", sheet.shape[1], sheet.shape[0])
        image.pixels.foreach_set(sheet.ravel())
        settings = bpy.context.scene.render.image_settings
        settings.file_format, settings.quality = "JPEG", 88
        image.save_render(os.path.join(out, f"{name}.jpg"), scene=bpy.context.scene)
        print(f"wrote {name}.jpg", flush=True)
    for tile in os.listdir(work):
        os.remove(os.path.join(work, tile))
    os.rmdir(work)


main()
