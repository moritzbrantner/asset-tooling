"""How much of each pixel a level of a plant covers against LOD0 at its switch (docs/levels-of-detail.md).

``lod_silhouette.py`` asks of every pixel whether at least half of it is covered. That tells a solid piece's outline, and
says nothing about leaves and twigs that are thinner than a pixel where a level takes over: a vine 3 m high covers
hundreds of pixels in part and two by half. This recipe compares the covered shares themselves: the sum over the pixels
of the smaller share over the sum of the larger, which for pixels that are covered whole or not at all is the same
intersection over union. Arguments, views, sizes and observations are those of ``lod_silhouette.py``, the declared
input ``silhouette``, which also loads the pieces and culls their back faces. Cycles renders on the CPU with a fixed
seed and one thread, so the numbers are deterministic.
"""
import json
import math
import os
import tempfile

import bpy
import numpy
from mathutils import Vector

RECIPE = "foliage-coverage-v1"


def shares(scene, path, pixels):
    """The scene's render as the covered share of each pixel."""
    scene.render.resolution_x = scene.render.resolution_y = pixels
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    image = bpy.data.images.load(path)
    rgba = numpy.empty(pixels * pixels * 4, dtype=numpy.float32)
    image.pixels.foreach_get(rgba)
    bpy.data.images.remove(image)
    return rgba.reshape(pixels, pixels, 4)[..., 3].astype(numpy.float64)


def generate(output_path, arguments, inputs):
    silhouette = inputs.load_source("silhouette")
    pieces = {name: inputs[name] for name in inputs if name != "silhouette"}
    silhouette["validate"](arguments, pieces)
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    scene = bpy.context.scene
    parts = {}
    for name in ["lod0", *(level["input"] for level in arguments["levels"])]:
        collection = bpy.data.collections.new(name)
        scene.collection.children.link(collection)
        parts[name] = silhouette["load"](pieces[name], collection)
    silhouette["cull_back_faces"]()
    bpy.context.view_layer.update()
    corners = numpy.array([obj.matrix_world @ vertex.co for obj in parts["lod0"] if obj.type == "MESH" for vertex in obj.data.vertices])
    if not len(corners):
        raise ValueError("lod0 has no mesh")
    low, high = corners.min(axis=0), corners.max(axis=0)
    centre, radius = Vector((low + high) / 2), float(numpy.linalg.norm(high - low)) / 2

    scene.render.engine = "CYCLES"
    cycles = scene.cycles
    cycles.device, cycles.samples, cycles.seed = "CPU", arguments["samples"], 0
    cycles.use_denoising = cycles.use_adaptive_sampling = False
    # Every cut-out leaf a ray passes through is a transparent bounce; past the limit Cycles returns opaque black.
    cycles.max_bounces, cycles.transparent_max_bounces = 0, 256
    render = scene.render
    render.film_transparent = True
    render.threads_mode, render.threads = "FIXED", 1
    render.resolution_percentage = 100
    render.pixel_aspect_x = render.pixel_aspect_y = 1
    render.image_settings.file_format, render.image_settings.color_mode = "PNG", "RGBA"
    data = bpy.data.cameras.new("coverage")
    data.type, data.ortho_scale = "ORTHO", 2 * radius
    data.clip_start, data.clip_end = .01, 6 * radius + 10
    camera = scene.camera = bpy.data.objects.new("coverage", data)
    scene.collection.objects.link(camera)
    work = tempfile.mkdtemp(prefix="coverage-")

    levels = []
    for level in arguments["levels"]:
        overlaps = []
        for yaw, pitch in arguments["views"]:
            yaw, pitch = math.radians(yaw), math.radians(pitch)
            direction = Vector((math.cos(pitch) * math.cos(yaw), math.cos(pitch) * math.sin(yaw), math.sin(pitch)))
            camera.location = centre + direction * (3 * radius + 5)
            camera.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
            covered = []
            for shown in ("lod0", level["input"]):
                for name, objects in parts.items():
                    silhouette["show"](objects, name == shown)
                covered.append(shares(scene, os.path.join(work, "view.png"), level["pixels"]))
            most = numpy.maximum(*covered).sum()
            overlaps.append(round(float(numpy.minimum(*covered).sum() / most), 4) if most else 0.0)
        levels.append({"input": level["input"], "pixels": level["pixels"], "iou": min(overlaps), "views": overlaps})
    observations = {"recipe": RECIPE, "boundingSphere": {"radius": round(radius, 4)}, "levels": levels}
    with open(output_path, "w", encoding="utf-8") as out:
        json.dump(observations, out, indent=1, sort_keys=True)
        out.write("\n")
    return observations
