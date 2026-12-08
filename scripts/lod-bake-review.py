"""Image error of baked levels of detail against LOD0 at their switches (#1024, docs/levels-of-detail.md#baked-levels).

  blender --background --factory-startup --python scripts/lod-bake-review.py -- <review dir>

``<review dir>/review.json`` (written by a kit build run with ASSET_TOOLING_LOD_BAKE_REVIEW=<review dir>) lists each
piece's LOD0 and, per baked level, the level as the kit ships it (``plain``), its baked variant (``baked``), where the
level starts on the high tier (``distance``, metres at the 60 degree reference) and the piece's bounding sphere.

Each is rendered with Cycles on the CPU from three sides, 15 degrees above the horizon, under one sun and a sky, at the
size it has where it starts: a crop of a 1920 x 1080 frame at the 60 degree reference (``scale`` 1, the high tier),
twice that (``scale`` 2: the low tier, which switches twice as soon) and four times (``scale`` 4: closer than any
tier draws it, where a difference shows). The error is the mean absolute difference
from LOD0 in 8-bit sRGB over the pixels either covers, composited over the sky colour. A material marked
``normalMapSpace: object`` (a glTF extra) reads its normal map in object space, swizzled back from the glTF's Y-up
frame; COLOR_0 multiplies every base colour, as glTF says. Writes ``errors.json`` and a sheet per piece
(``<key>.jpg``: per level, LOD0, the shipped level and the baked level 240 px tall, then as the low tier first draws
the level, each pixel enlarged).
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

VIEWPORT, FOV = 1080, math.radians(60)
AZIMUTHS = (20.0, 140.0, 260.0)
ELEVATION = math.radians(15)
SCALES = (1, 2, 4)
SKY = (0.42, 0.47, 0.55)
SAMPLES = 64
CLOSE = 240  # px: the sheet's close-ups, nearer than any tier draws a far level, to judge the maps


def object_space(material):
    """A normal map in glTF object space (Y up) read as Blender object space (Z up): (x, y, z) -> (x, -z, y)."""
    tree = material.node_tree
    for node in [n for n in tree.nodes if n.type == "NORMAL_MAP"]:
        if not node.inputs["Color"].is_linked:
            continue
        source = node.inputs["Color"].links[0].from_socket
        separate = tree.nodes.new("ShaderNodeSeparateColor")
        tree.links.new(source, separate.inputs[0])
        flip = tree.nodes.new("ShaderNodeMath")
        flip.operation, flip.inputs[0].default_value = "SUBTRACT", 1.0
        tree.links.new(separate.outputs[2], flip.inputs[1])
        combine = tree.nodes.new("ShaderNodeCombineColor")
        tree.links.new(separate.outputs[0], combine.inputs[0])
        tree.links.new(flip.outputs[0], combine.inputs[1])
        tree.links.new(separate.outputs[1], combine.inputs[2])
        tree.links.new(combine.outputs[0], node.inputs["Color"])
        node.space = "OBJECT"


def vertex_coloured(material, attribute):
    """Multiply the base colour by COLOR_0, unless the importer already did."""
    tree = material.node_tree
    if any(n.type == "VERTEX_COLOR" for n in tree.nodes):
        return
    bsdf = next((n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if not bsdf:
        return
    colour = tree.nodes.new("ShaderNodeVertexColor")
    colour.layer_name = attribute
    multiply = tree.nodes.new("ShaderNodeMix")
    multiply.data_type, multiply.blend_type = "RGBA", "MULTIPLY"
    multiply.inputs["Factor"].default_value = 1.0
    socket = bsdf.inputs["Base Color"]
    if socket.is_linked:
        tree.links.new(socket.links[0].from_socket, multiply.inputs["A"])
    else:
        multiply.inputs["A"].default_value = socket.default_value
    tree.links.new(colour.outputs["Color"], multiply.inputs["B"])
    tree.links.new(multiply.outputs["Result"], socket)


def load(path):
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    objects = [o for o in bpy.context.scene.objects if o not in before]
    for obj in objects:
        if obj.type != "MESH":
            continue
        attribute = obj.data.color_attributes[0].name if obj.data.color_attributes else None
        for material in obj.data.materials:
            if material is None or material.get("lod_review"):
                continue
            material["lod_review"] = True
            if material.get("normalMapSpace") == "object":
                object_space(material)
            if attribute:
                vertex_coloured(material, attribute)
        obj.hide_render = True
    return objects


def show(objects, visible):
    for obj in objects:
        obj.hide_render = not visible


def render(objects, centre, radius, distance, azimuth, size):
    """``objects`` from ``distance`` at ``azimuth``, in a ``size`` px square crop centred on the bounding sphere; RGBA floats."""
    scene = bpy.context.scene
    show(objects, True)
    camera = scene.camera
    direction = Vector((math.sin(math.radians(azimuth)) * math.cos(ELEVATION), -math.cos(math.radians(azimuth)) * math.cos(ELEVATION), math.sin(ELEVATION)))
    camera.location = centre + direction * distance
    camera.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
    camera.data.angle = 2 * math.atan(math.tan(FOV / 2) * size / VIEWPORT)
    camera.data.clip_start, camera.data.clip_end = max(0.01, distance - radius * 2), distance + radius * 2
    scene.render.resolution_x = scene.render.resolution_y = size
    path = os.path.join(bpy.app.tempdir, "lod_review.png")
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    show(objects, False)
    image = bpy.data.images.load(path, check_existing=False)
    values = np.empty(size * size * 4, dtype=np.float32)
    image.pixels.foreach_get(values)
    bpy.data.images.remove(image)
    return values.reshape(size, size, 4)[::-1]


def over_sky(rgba):
    alpha = rgba[..., 3:4]
    return rgba[..., :3] * alpha + np.array(SKY) ** (1 / 2.2) * (1 - alpha)  # the PNG is sRGB, straight alpha


def overlap(reference, candidate):
    """Silhouette overlap: intersection over union of the pixels each covers (alpha at 0.5), as lod_silhouette.py measures."""
    a, b = reference[..., 3] > 0.5, candidate[..., 3] > 0.5
    union = (a | b).sum()
    return float((a & b).sum() / union) if union else 1.0


def error(reference, candidate):
    covered = (reference[..., 3] > 0.01) | (candidate[..., 3] > 0.01)
    difference = np.abs(over_sky(reference) - over_sky(candidate)).mean(axis=-1) * 255
    return float(difference[covered].mean()) if covered.any() else 0.0


def setup():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device, scene.cycles.samples, scene.cycles.use_denoising, scene.cycles.seed = "CPU", SAMPLES, False, 0
    scene.render.film_transparent = True
    scene.render.image_settings.file_format, scene.render.image_settings.color_mode = "PNG", "RGBA"
    scene.view_settings.view_transform = "Standard"
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    scene.collection.objects.link(camera)
    scene.camera = camera
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    scene.collection.objects.link(sun)
    sun.data.energy, sun.data.angle = 3.5, math.radians(2)
    sun.rotation_euler = (math.radians(50), 0, math.radians(-40))
    scene.world = bpy.data.worlds.new("sky")
    scene.world.use_nodes = True
    background = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs[0].default_value, background.inputs[1].default_value = (*SKY, 1.0), 0.8


def sheet(path, rows):
    """One row per level: LOD0, the shipped level and the baked level close up, then the same where the low tier switches
    to the level, each pixel enlarged to a square, over the sky, saved as JPEG."""
    cell = CLOSE
    pixels = np.zeros((cell * len(rows), cell * 6, 3), dtype=np.float32) + np.array(SKY) ** (1 / 2.2)
    for row, images in enumerate(rows):
        for column, image in enumerate(images):
            factor = max(1, cell // image.shape[0])
            image = image.repeat(factor, axis=0).repeat(factor, axis=1)
            if image.shape[0] > cell:  # larger than a cell where the tier switches (the tall outcrops): its middle
                at = (image.shape[0] - cell) // 2
                image = image[at:at + cell, at:at + cell]
            size = image.shape[0]
            pixels[row * cell:row * cell + size, column * cell:column * cell + size] = over_sky(image)
    image = bpy.data.images.new("sheet", pixels.shape[1], pixels.shape[0], alpha=False)
    image.pixels.foreach_set(np.concatenate([pixels[::-1], np.ones((*pixels.shape[:2], 1), dtype=np.float32)], axis=-1).astype(np.float32).ravel())
    image.filepath_raw, image.file_format = path, "JPEG"
    bpy.context.scene.render.image_settings.quality = 88
    image.save()
    bpy.data.images.remove(image)


def main():
    directory = sys.argv[sys.argv.index("--") + 1]
    review = json.load(open(os.path.join(directory, "review.json")))
    setup()
    results = []
    for piece in review["pieces"]:
        centre, radius = Vector(piece["center"]).xzy * Vector((1, -1, 1)), piece["radius"]  # glTF (x, y, z) -> Blender (x, -z, y)
        lod0 = load(os.path.join(directory, piece["lod0"]))
        rows = []
        for level in piece["levels"]:
            plain, baked = load(os.path.join(directory, level["plain"])), load(os.path.join(directory, level["baked"]))
            entry = {"key": piece["key"], "level": level["level"], "distance": level["distance"], "scales": {}}
            for scale in SCALES:
                distance = level["distance"] / scale
                size = max(8, math.ceil(VIEWPORT * radius / (distance * math.tan(FOV / 2)) * 1.08) + 2)
                before, after, iou = [], [], []
                for azimuth in AZIMUTHS:
                    reference = render(lod0, centre, radius, distance, azimuth, size)
                    shipped, made = render(plain, centre, radius, distance, azimuth, size), render(baked, centre, radius, distance, azimuth, size)
                    before.append(error(reference, shipped))
                    after.append(error(reference, made))
                    iou.append(overlap(reference, made))
                mean = lambda values: round(sum(values) / len(values), 3 if values is iou else 2)
                entry["scales"][str(scale)] = {"pixels": size, "before": mean(before), "after": mean(after), "silhouette": mean(iou)}
            close = VIEWPORT * radius * 1.08 / ((CLOSE - 2) * math.tan(FOV / 2))
            switch = level["distance"] / 2
            tier = max(8, math.ceil(VIEWPORT * radius / (switch * math.tan(FOV / 2)) * 1.08) + 2)
            rows.append([render(objects, centre, radius, close, AZIMUTHS[0], CLOSE) for objects in (lod0, plain, baked)]
                        + [render(objects, centre, radius, switch, AZIMUTHS[0], tier) for objects in (lod0, plain, baked)])
            for obj in plain + baked:
                bpy.data.objects.remove(obj)
            print(f"{piece['key']} {level['level']}: {entry['scales']}", flush=True)
            results.append(entry)
        sheet(os.path.join(directory, f"{piece['key']}.jpg"), rows)
        for obj in lod0:
            bpy.data.objects.remove(obj)
    with open(os.path.join(directory, "errors.json"), "w") as out:
        json.dump(results, out, indent=1)


main()
