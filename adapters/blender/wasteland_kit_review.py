"""Review images of what tells the five peoples of the wasteland kit apart (docs/wasteland-kit.md#the-five-peoples):

    <blender> -b --factory-startup -P adapters/blender/wasteland_kit_review.py -- <out dir> [sheet ...]

Sheets: ``camps`` (the five camps as they stand in Dustline, seen from its camera), ``camps-grey`` (without their
colours), ``camps-far`` (the coarsest level), ``own`` (what only one of them has), ``left`` (its frames, ruins and wrecks),
``garb`` (a woman and a man of each, from ahead and behind) and ``banners``. Draws the recipe's own meshes with Cycles on the
CPU. The colours of the peoples are this script's: a game brings its own. Nothing here is part of a release.
"""
import math
import os
import runpy
import sys

import bpy
from mathutils import Vector

FOLDER = os.path.dirname(os.path.abspath(__file__))
COLOURS = {"lanternfolk": (1.0, 0.72, 0.10), "rustmarch": (0.85, 0.10, 0.05), "saltwalkers": (0.05, 0.62, 0.62), "thornwell": (0.42, 0.80, 0.08), "kestrels": (0.45, 0.22, 0.95)}
OWN = {"lanternfolk": "building.lantern-house", "rustmarch": "vehicle.ram", "saltwalkers": "vehicle.wain", "thornwell": "building.deep-well", "kestrels": "building.eyrie"}
CLANS = list(COLOURS)


def camps():
    for i, clan in enumerate(CLANS):
        x = (i - 2) * 19
        yield from (("building.camp", x, 0, clan, -30), (f"camp.{clan}", x, 0, clan, -30), (f"banner.{clan}", x + 7, 7, clan, -60), (OWN[clan], x - 3, 12, clan, -40))


def garb():
    for i, clan in enumerate(CLANS):
        for j, sex in enumerate(("woman", "man")):
            for trade, z, yaw in (("hand", 0, -60), ("soldier", 2.2, 120)) if sex == "woman" else (("farmer", 0, -60), ("driver", 2.2, 120)):
                x = (i - 2) * 3.6 + (j - 0.5) * 1.5
                yield from ((f"person.{trade}.{sex}", x, z, clan, yaw), (f"garb.{clan}.{sex}", x, z, clan, yaw))


def left():
    for i, piece in enumerate(("frame.lantern-house", "frame.deep-well", "frame.eyrie", "ruin.lantern-house", "ruin.deep-well", "ruin.eyrie", "wreck.ram", "wreck.wain")):
        yield piece, (i % 4 - 1.5) * 10, i // 4 * 11 - 5, CLANS[0], -35


# What stands there; where the camera looks, from how far, how steeply, how wide; height for width; level; coloured.
SHEETS = {
    "camps": (camps, (0, 2, 5), 88, 38, 62, 0.42, 0, True),
    "camps-grey": (camps, (0, 2, 5), 88, 38, 62, 0.42, 0, False),
    "camps-far": (camps, (0, 2, 5), 88, 38, 62, 0.42, 2, True),
    "own": (lambda: ((OWN[clan], (i - 2) * 10, 0, clan, -40) for i, clan in enumerate(CLANS)), (0, 2.5, 0), 46, 28, 60, 0.36, 0, True),
    "left": (left, (0, 1.5, 0), 52, 35, 46, 0.55, 0, True),
    "garb": (garb, (0, 0.9, 1), 20, 32, 50, 0.40, 0, True),
    "banners": (lambda: ((f"banner.{clan}", (i - 2) * 4.4, 0, clan, -70) for i, clan in enumerate(CLANS)), (0, 3, 0), 28, 20, 44, 0.40, 0, True),
}


def coat(base, layer, colour):
    """The kit's material as a game draws a layer: times the tribe's colour, or glowing."""
    made = base.copy()
    nodes, links = made.node_tree.nodes, made.node_tree.links
    shader = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
    source = shader.inputs["Base Color"].links[0].from_socket
    if layer == "tribe":
        mix = nodes.new("ShaderNodeMix")
        mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
        mix.inputs["Factor"].default_value = 1
        links.new(source, mix.inputs["A"])
        mix.inputs["B"].default_value = (*colour, 1)
        links.new(mix.outputs["Result"], shader.inputs["Base Color"])
    else:
        links.new(source, shader.inputs["Emission Color"])
        shader.inputs["Emission Strength"].default_value = 2.5
    return made


def surroundings(scene):
    bpy.ops.mesh.primitive_plane_add(size=600)
    ground = bpy.data.materials.new("ground")
    ground.use_nodes = True
    next(node for node in ground.node_tree.nodes if node.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (0.42, 0.30, 0.18, 1)
    bpy.context.object.data.materials.append(ground)
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy, sun.data.angle = 3.6, 0.03
    sun.rotation_euler = (math.radians(48), math.radians(8), math.radians(38))
    scene.collection.objects.link(sun)
    scene.world = bpy.data.worlds.new("sky")
    scene.world.use_nodes = True
    sky = scene.world.node_tree.nodes["Background"]
    sky.inputs[0].default_value, sky.inputs[1].default_value = (0.55, 0.66, 0.85, 1), 0.7


def draw(name, out):
    pieces, look, distance, steep, wide, shape, level, coloured = SHEETS[name]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    common, atlas, kit = (runpy.run_path(os.path.join(FOLDER, file)) for file in ("kit_common.py", "wasteland_atlas.py", "wasteland_kit.py"))
    atlas["use_common"](common)
    kit["use_common"](common)
    kit["use_atlas"](atlas)
    images = kit["pages"]()
    coats = {}
    for piece, x, z, clan, yaw in pieces():
        before = set(bpy.data.objects)
        root, _, _ = kit["build"](piece, scene.collection, level, images, clips=False)
        for obj in set(bpy.data.objects) - before:
            if obj.type != "MESH":
                continue
            obj.hide_render = obj.name.startswith("belly")
            for layer in ("tribe", "glow"):
                if f".{layer}" in obj.name:
                    if (layer, clan) not in coats:
                        coats[layer, clan] = coat(obj.data.materials[0], layer, COLOURS[clan] if coloured else (0.6, 0.6, 0.6))
                    obj.data.materials.clear()
                    obj.data.materials.append(coats[layer, clan])
        root.rotation_euler, root.location = (0, 0, math.radians(yaw)), (x, -z, 0)
    surroundings(scene)
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    scene.collection.objects.link(camera)
    scene.camera = camera
    target, up = Vector((look[0], -look[2], look[1])), math.radians(steep)
    camera.location = target + Vector((0, -math.cos(up), math.sin(up))) * distance
    camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.angle = math.radians(wide)
    render = scene.render
    render.engine = "CYCLES"
    scene.cycles.samples, scene.cycles.use_denoising, scene.cycles.max_bounces = 24, True, 3
    scene.view_settings.view_transform = "Standard"
    render.resolution_x, render.resolution_y = 1700, int(1700 * shape)
    render.image_settings.file_format, render.image_settings.quality = "JPEG", 82
    render.threads_mode, render.threads = "FIXED", 4
    render.filepath = os.path.join(out, f"{name}.jpg")
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    out, *wanted = sys.argv[sys.argv.index("--") + 1:]
    for sheet in wanted or SHEETS:
        draw(sheet, os.path.abspath(out))
