"""Game-camera review sheets of the Outpost house family (#1004, docs/outpost-house-recipe.md).

    <blender> -b --factory-startup -P scripts/review-outpost-house.py -- --out <dir> --sheet <name> [--views front,back] [--columns n] <label>=<glb> ...

Renders each GLB (a house level from ``bun scripts/build-outpost-house.ts build``, PNG textures) on a ground plane at
the Greyhaven game camera (``GREYHAVEN_CAMERA`` in src/browser/terrain-game-view.ts: 12 m from the house's centre,
pitched down 0.42 rad, a 50 degree vertical field of view, a 1920x1080 frame), from the front-right (``front``, the
bearing scripts/review-triptych.py uses), the back-left (``back``), or at 60 degrees towards the +X gable
(``chimney``), under the triptych's sun and sky (EEVEE).
Each render is cropped to the house plus a margin, so a tile holds the pixels a player gets. Writes
``<out>/<label>.<view>.png`` and ``<out>/<name>.jpg``: one cell per label and view, labels in rows of ``--columns``
(default: the views side by side, one label per row). Nothing here is part of a release.
"""
import math
import os
import sys

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

FOV = math.radians(50)
GAME = {"distance": 12.0, "pitch": 0.42, "frame": (1920, 1080)}
# From -Y (glTF +Z, the front) towards +X.
BEARINGS = {
    "front": math.radians(35),
    "back": math.radians(215),
    "chimney": math.radians(60),
}
SUN = {"elevation": math.radians(40), "left": math.radians(60), "strength": 5.0, "angle": math.radians(1.5)}
SKY = ((0.52, 0.58, 0.66), 0.45)
GROUND = (0.16, 0.2, 0.1)
SAMPLES = 32
MARGIN = 24
PAD = 8


def arguments():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    options, subjects = {"--views": "front,back"}, []
    while argv:
        head = argv.pop(0)
        if head.startswith("--"):
            options[head] = argv.pop(0)
        else:
            label, _, path = head.partition("=")
            subjects.append((label, os.path.abspath(path)))
    if "--out" not in options or "--sheet" not in options or not subjects:
        sys.exit("usage: ... -- --out <dir> --sheet <name> [--views front,back] [--columns n] <label>=<glb> ...")
    return options, subjects


def setup(scene):
    try:
        scene.render.engine = "BLENDER_EEVEE"
    except TypeError:
        scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.eevee.taa_render_samples = SAMPLES
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "AgX"
    world = bpy.data.worlds.new("review-sky")
    world.use_nodes = True
    background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs["Color"].default_value = (*SKY[0], 1)
    background.inputs["Strength"].default_value = SKY[1]
    scene.world = world
    sun = bpy.data.objects.new("review-sun", bpy.data.lights.new("review-sun", "SUN"))
    sun.data.energy = SUN["strength"]
    sun.data.angle = SUN["angle"]
    scene.collection.objects.link(sun)
    bpy.ops.mesh.primitive_plane_add(size=80, location=(0, 0, 0))
    ground = bpy.context.active_object
    mat = bpy.data.materials.new("review-ground")
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*GROUND, 1)
    bsdf.inputs["Roughness"].default_value = 1.0
    ground.data.materials.append(mat)
    camera = bpy.data.objects.new("review-camera", bpy.data.cameras.new("review-camera"))
    camera.data.sensor_fit = "VERTICAL"
    camera.data.angle_y = FOV
    camera.data.clip_start = 0.05
    camera.data.clip_end = 1000
    scene.collection.objects.link(camera)
    scene.camera = camera
    return camera, sun


def aim(obj, eye, target):
    obj.location = eye
    obj.rotation_euler = (target - eye).to_track_quat("-Z", "Y").to_euler()


def place(scene, camera, sun, objects, bearing):
    corners = [o.matrix_world @ Vector(c) for o in objects if o.type == "MESH" for c in o.bound_box]
    lo = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
    hi = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
    centre = (lo + hi) / 2
    back = Vector((math.sin(bearing), -math.cos(bearing), 0))
    left = Vector((-math.cos(bearing), -math.sin(bearing), 0))
    level = back * math.cos(SUN["left"]) + left * math.sin(SUN["left"])
    towards = level * math.cos(SUN["elevation"]) + Vector((0, 0, math.sin(SUN["elevation"])))
    sun.rotation_euler = (-towards).to_track_quat("-Z", "Y").to_euler()
    pitch = GAME["pitch"]
    aim(camera, centre + (back * math.cos(pitch) + Vector((0, 0, math.sin(pitch)))) * GAME["distance"], centre)
    w, h = GAME["frame"]
    scene.render.resolution_x, scene.render.resolution_y = w, h
    bpy.context.view_layer.update()
    projected = [world_to_camera_view(scene, camera, c) for c in corners]
    x0, x1 = max(0, math.floor(min(p.x for p in projected) * w) - MARGIN), min(w, math.ceil(max(p.x for p in projected) * w) + MARGIN)
    y0, y1 = max(0, math.floor(min(p.y for p in projected) * h) - MARGIN), min(h, math.ceil(max(p.y for p in projected) * h) + MARGIN)
    scene.render.use_border = True
    scene.render.use_crop_to_border = True
    scene.render.border_min_x, scene.render.border_max_x = x0 / w, x1 / w
    scene.render.border_min_y, scene.render.border_max_y = y0 / h, y1 / h


def pixels(path):
    image = bpy.data.images.load(path)
    w, h = image.size
    data = np.array(image.pixels[:], dtype=np.float32).reshape(h, w, 4)
    bpy.data.images.remove(image)
    return data


def sheet(cells, columns, path):
    """``cells`` (rows of RGBA float arrays, bottom-up as Blender keeps them) padded to one size, saved as a JPEG."""
    ch = max(c.shape[0] for row in cells for c in row) + 2 * PAD
    cw = max(c.shape[1] for row in cells for c in row) + 2 * PAD
    rows = len(cells)
    out = np.ones((rows * ch, columns * cw, 4), dtype=np.float32)
    out[..., :3] = 0.93
    for r, row in enumerate(cells):
        for c, cell in enumerate(row):
            h, w = cell.shape[:2]
            y = (rows - 1 - r) * ch + (ch - h) // 2
            x = c * cw + (cw - w) // 2
            out[y:y + h, x:x + w] = cell
    image = bpy.data.images.new("sheet", out.shape[1], out.shape[0], alpha=False)
    image.pixels.foreach_set(out.ravel())
    # The cells are the renders' display-referred bytes: saved as they are, with no second view transform.
    image.file_format = "JPEG"
    image.save(filepath=path, quality=85)


def main():
    options, subjects = arguments()
    out = os.path.abspath(options["--out"])
    os.makedirs(out, exist_ok=True)
    views = options["--views"].split(",")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    scene = bpy.context.scene
    camera, sun = setup(scene)
    rendered = []
    for label, path in subjects:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        objects = [o for o in bpy.data.objects if o not in before]
        own = []
        for view in views:
            place(scene, camera, sun, objects, BEARINGS[view])
            target = os.path.join(out, f"{label}.{view}.png")
            scene.render.filepath = target
            bpy.ops.render.render(write_still=True)
            own.append(pixels(target))
        rendered.append(own)
        for obj in objects:
            bpy.data.objects.remove(obj)
    columns = int(options.get("--columns", len(views)))
    flat = [cell for own in rendered for cell in own]
    rows = [flat[i:i + columns] for i in range(0, len(flat), columns)]
    sheet(rows, columns, os.path.join(out, f"{options['--sheet']}.jpg"))


main()
