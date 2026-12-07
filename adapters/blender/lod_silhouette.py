"""Silhouette of each level of detail against LOD0 at its switch (asset-tooling#960, docs/levels-of-detail.md).

The declared input ``lod0`` is a piece's LOD0 GLB; every other declared input is one of its levels, named by
``arguments["levels"][i]["input"]``. For each level the recipe renders LOD0 and the level from each of ``views``
(``[yawDegrees, pitchDegrees]``) with an orthographic camera that fits LOD0's bounding sphere (the centre and half
diagonal of its box, as kit descriptors state it) into ``pixels`` x ``pixels``: the size the sphere has on screen at
the level's switch. Coverage is the render's alpha at 0.5, so alpha-cut cards and impostor planes count only where
they are opaque. The observation per level is the intersection over union of the two coverages, the lowest over
the views and per view. Single-sided materials are transparent from behind, as games cull them (Cycles itself
ignores backface culling).

Skinned pieces are measured in their rest pose: every armature's action is cleared and its pose reset first. The
output is a JSON file of the same numbers. Cycles renders on the CPU with a fixed seed and one thread, so the
numbers are deterministic. Blender coordinates are Z up.
"""
import json
import math
import os
import tempfile

import bpy
import numpy
from mathutils import Matrix, Vector

RECIPE = "lod-silhouette-v1"


def validate(p, inputs):
    if type(p) is not dict or p.get("schemaVersion") != 1 or set(p) != {"schemaVersion", "levels", "views", "samples"}:
        raise ValueError("lod silhouette takes schemaVersion 1, levels, views and samples")
    levels = p["levels"]
    if type(levels) is not list or not levels:
        raise ValueError("lod silhouette needs at least one level")
    for level in levels:
        if type(level) is not dict or set(level) != {"input", "pixels"} or type(level["pixels"]) is not int or not 8 <= level["pixels"] <= 2048:
            raise ValueError("each lod silhouette level is {input, pixels} with 8..2048 pixels")
    if set(inputs) != {"lod0", *(level["input"] for level in levels)} or len({level["input"] for level in levels}) != len(levels):
        raise ValueError("lod silhouette takes exactly the declared lod0 and one input per level")
    if type(p["views"]) is not list or not p["views"] or any(
            type(v) is not list or len(v) != 2 or not all(type(a) in (int, float) for a in v) or not -90 < v[1] < 90 for v in p["views"]):
        raise ValueError("lod silhouette views are [yawDegrees, pitchDegrees] pairs with pitch inside -90..90")
    if type(p["samples"]) is not int or not 1 <= p["samples"] <= 256:
        raise ValueError("lod silhouette samples must be 1..256")


def load(path, collection):
    """Import one GLB into its own collection, in its rest pose."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    created = [o for o in bpy.data.objects if o not in before]
    for obj in created:
        for owner in obj.users_collection:
            owner.objects.unlink(obj)
        collection.objects.link(obj)
        if obj.type == "ARMATURE":
            if obj.animation_data:
                obj.animation_data.action = None
            for bone in obj.pose.bones:
                bone.matrix_basis = Matrix.Identity(4)
    return created


def cull_back_faces():
    """Cycles ignores backface culling: make every single-sided glTF material transparent from behind, as games draw it."""
    for material in bpy.data.materials:
        if not (material.use_nodes and material.use_backface_culling):
            continue
        tree = material.node_tree
        out = next((n for n in tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
        if out is None or not out.inputs["Surface"].is_linked:
            continue
        shader = out.inputs["Surface"].links[0].from_socket
        facing = tree.nodes.new("ShaderNodeNewGeometry")
        transparent = tree.nodes.new("ShaderNodeBsdfTransparent")
        mix = tree.nodes.new("ShaderNodeMixShader")
        tree.links.new(facing.outputs["Backfacing"], mix.inputs["Fac"])
        tree.links.new(shader, mix.inputs[1])
        tree.links.new(transparent.outputs["BSDF"], mix.inputs[2])
        tree.links.new(mix.outputs["Shader"], out.inputs["Surface"])


def show(objects, visible):
    for obj in objects:
        obj.hide_render = not visible


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    p = arguments
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    scene = bpy.context.scene
    parts = {}
    for name in ["lod0", *(level["input"] for level in p["levels"])]:
        collection = bpy.data.collections.new(name)
        scene.collection.children.link(collection)
        parts[name] = load(inputs[name], collection)
    cull_back_faces()
    bpy.context.view_layer.update()
    corners = [o.matrix_world @ v.co for o in parts["lod0"] if o.type == "MESH" for v in o.data.vertices]
    if not corners:
        raise ValueError("lod0 has no mesh")
    lo = Vector([min(c[k] for c in corners) for k in range(3)])
    hi = Vector([max(c[k] for c in corners) for k in range(3)])
    centre, radius = (lo + hi) / 2, (hi - lo).length / 2

    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = p["samples"]
    scene.cycles.seed = 0
    scene.cycles.use_denoising = False
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.max_bounces = 0
    # Every alpha-cut card a ray passes through is a transparent bounce; past the limit Cycles returns opaque black.
    scene.cycles.transparent_max_bounces = 256
    scene.render.film_transparent = True
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 1
    scene.render.resolution_percentage = 100
    scene.render.pixel_aspect_x = scene.render.pixel_aspect_y = 1
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    camera_data = bpy.data.cameras.new("silhouette")
    camera_data.type = "ORTHO"
    camera_data.ortho_scale = 2 * radius
    camera_data.clip_start = 0.01
    camera_data.clip_end = 6 * radius + 10
    camera = bpy.data.objects.new("silhouette", camera_data)
    scene.collection.objects.link(camera)
    scene.camera = camera
    work = tempfile.mkdtemp(prefix="silhouette-")
    masks = {}

    def coverage(name, pixels, view):
        key = (name, pixels, view)
        if key not in masks:
            yaw, pitch = (math.radians(a) for a in p["views"][view])
            direction = Vector((math.cos(pitch) * math.cos(yaw), math.cos(pitch) * math.sin(yaw), math.sin(pitch)))
            camera.location = centre + direction * (3 * radius + 5)
            camera.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
            scene.render.resolution_x = scene.render.resolution_y = pixels
            for other, objects in parts.items():
                show(objects, other == name)
            scene.render.filepath = os.path.join(work, f"{name}-{pixels}-{view}.png")
            bpy.ops.render.render(write_still=True)
            image = bpy.data.images.load(scene.render.filepath)
            rgba = numpy.empty(pixels * pixels * 4, dtype=numpy.float32)
            image.pixels.foreach_get(rgba)
            bpy.data.images.remove(image)
            masks[key] = rgba.reshape(pixels, pixels, 4)[..., 3] >= 0.5
        return masks[key]

    levels = []
    for level in p["levels"]:
        ious = []
        for view in range(len(p["views"])):
            a, b = coverage("lod0", level["pixels"], view), coverage(level["input"], level["pixels"], view)
            union = numpy.count_nonzero(a | b)
            ious.append(round(numpy.count_nonzero(a & b) / union, 4) if union else 1.0)
        levels.append({"input": level["input"], "pixels": level["pixels"], "iou": min(ious), "views": ious})
    observations = {"recipe": RECIPE, "boundingSphere": {"radius": round(radius, 4)}, "levels": levels}
    with open(output_path, "w", encoding="utf-8") as out:
        json.dump(observations, out, indent=1, sort_keys=True)
        out.write("\n")
    return observations
