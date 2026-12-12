"""Review renders of the Greyhaven old growth's ancient trees (docs/greyhaven-old-growth.md): under each crown and beside
it, the build's trees beside an earlier build's (#1114).

    <blender> -b --factory-startup -P scripts/review-greyhaven-old-growth.py -- --kit <build out> [--before <build out>] --out <dir>

<build out> is the --out directory of scripts/build-greyhaven-old-growth.ts; its `pieces/<key>.<variant>/<variant>.glb`
are the PNG GLBs before the KTX2 pass (Blender reads no KTX2). Every shot is the same scene: one tree on a stand-in
ground under one sun and a sky colour, a 1.8 m capsule for scale, rendered with EEVEE. The foliage is drawn as
render-engine draws it: back faces keep the authored normal (#278) and a translucent lobe takes a quarter of the light.

    crown-under.jpg  under each ancient tree at head height (1.7 m), 4 m from the trunk, looking up 35 and 50 degrees;
                     with --before, the earlier build's left of this one's, a row per tree
    crown-side.jpg   each tree from beside it at head height, the whole crown in view; the same columns
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Euler, Vector

TREES = ["ancient-oak", "ancient-beech", "ancient-yew"]
SKY = (0.62, 0.69, 0.78)
GROUND = (0.17, 0.25, 0.11)
SUN = {"energy": 3.6, "elevation": 48, "azimuth": 35}
TRANSLUCENT = 0.25
EYE = 1.7
SIZE = (600, 400)


def arguments():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    options = dict(zip(args[::2], args[1::2]))
    if not {"--kit", "--out"} <= set(options) <= {"--kit", "--out", "--before"}:
        raise SystemExit("usage: blender -b --factory-startup -P scripts/review-greyhaven-old-growth.py -- --kit <build out> [--before <build out>] --out <dir>")
    return options["--kit"], options.get("--before"), options["--out"]


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    for engine in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
        try:
            scene.render.engine = engine
            break
        except TypeError:
            continue
    scene.render.resolution_x, scene.render.resolution_y = SIZE
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 88
    scene.view_settings.view_transform = "Standard"
    scene.eevee.taa_render_samples = 64
    world = bpy.data.worlds.new("sky")
    world.use_nodes = True
    background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs["Color"].default_value = (*SKY, 1.0)
    scene.world = world
    sun = bpy.data.lights.new("sun", "SUN")
    sun.energy = SUN["energy"]
    sun.angle = math.radians(2)
    light = bpy.data.objects.new("sun", sun)
    light.rotation_euler = Euler((math.radians(90 - SUN["elevation"]), 0, math.radians(SUN["azimuth"])))
    scene.collection.objects.link(light)
    bpy.ops.mesh.primitive_plane_add(size=2000)
    bpy.context.object.data.materials.append(flat("ground", GROUND))
    return scene


def flat(name, colour):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    bsdf = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*colour, 1.0)
    bsdf.inputs["Roughness"].default_value = 1.0
    return material


def foliage(material):
    """Back faces keep the authored normal (#278's ``keep``), and a translucent lobe of the same colour."""
    tree = material.node_tree
    out = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL")
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    geometry = tree.nodes.new("ShaderNodeNewGeometry")
    sign = tree.nodes.new("ShaderNodeMath")
    sign.operation = "MULTIPLY_ADD"  # 1 - 2 * backfacing
    sign.inputs[1].default_value = -2.0
    sign.inputs[2].default_value = 1.0
    tree.links.new(geometry.outputs["Backfacing"], sign.inputs[0])
    keep = tree.nodes.new("ShaderNodeVectorMath")
    keep.operation = "SCALE"
    tree.links.new(geometry.outputs["Normal"], keep.inputs[0])
    tree.links.new(sign.outputs[0], keep.inputs["Scale"])
    tree.links.new(keep.outputs[0], bsdf.inputs["Normal"])
    back = tree.nodes.new("ShaderNodeBsdfTranslucent")
    if bsdf.inputs["Base Color"].links:
        tree.links.new(bsdf.inputs["Base Color"].links[0].from_socket, back.inputs["Color"])
    tree.links.new(keep.outputs[0], back.inputs["Normal"])
    mix = tree.nodes.new("ShaderNodeMixShader")
    mix.inputs["Fac"].default_value = TRANSLUCENT
    tree.links.new(bsdf.outputs["BSDF"], mix.inputs[1])
    tree.links.new(back.outputs["BSDF"], mix.inputs[2])
    alpha = bsdf.inputs["Alpha"].links[0].from_socket if bsdf.inputs["Alpha"].links else None
    if alpha is not None:
        clear = tree.nodes.new("ShaderNodeBsdfTransparent")
        cut = tree.nodes.new("ShaderNodeMixShader")
        tree.links.new(alpha, cut.inputs["Fac"])
        tree.links.new(clear.outputs["BSDF"], cut.inputs[1])
        tree.links.new(mix.outputs["Shader"], cut.inputs[2])
        tree.links.new(cut.outputs["Shader"], out.inputs["Surface"])
    else:
        tree.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    material.surface_render_method = "DITHERED"


def place(kit, piece, variant="default"):
    path = os.path.join(kit, "pieces", f"greyhaven-old-growth.kit.{piece}.{variant}", f"{variant}.glb")
    if not os.path.exists(path):
        path = os.path.join(kit, "pieces", f"{piece}.{variant}", f"{variant}.glb")
    bpy.ops.import_scene.gltf(filepath=path)
    for material in bpy.data.materials:
        if material.name.startswith("Greyhaven_Old_Growth_Foliage") and not material.get("review"):
            material["review"] = True
            foliage(material)
    corners = [obj.matrix_world @ Vector(c) for obj in bpy.data.objects if obj.type == "MESH"
               and obj.name != "Plane" for c in obj.bound_box]
    return max(c.z for c in corners), max(max(abs(c.x), abs(c.y)) for c in corners)


def camera(scene, location, pitch, yaw, fov):
    data = bpy.data.cameras.new("camera")
    data.lens_unit = "FOV"
    data.angle = math.radians(fov)
    data.sensor_fit = "HORIZONTAL"
    data.clip_end = 2000
    obj = bpy.data.objects.new("camera", data)
    obj.location = location
    obj.rotation_euler = Euler((math.pi / 2 + pitch, 0, math.radians(yaw)))
    scene.collection.objects.link(obj)
    scene.camera = obj


def render(scene, path):
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return path


def shots(kit, piece, out, tag):
    """Under the crown at two pitches and one side view; their paths."""
    paths = []
    scene = reset()
    top, reach = place(kit, piece)
    bpy.ops.mesh.primitive_cylinder_add(radius=0.3, depth=1.8, location=(2.5, -3.6, 0.9))
    bpy.context.object.data.materials.append(flat("capsule", (0.8, 0.8, 0.8)))
    # 4 m south-west of the trunk, facing it (+Y, turned 30 degrees), looking up.
    for pitch in (35, 50):
        camera(scene, (2.0, -3.46, EYE), math.radians(pitch), 30, 70)
        paths.append(render(scene, os.path.join(out, f".{tag}-{piece}-under{pitch}.jpg")))
    # Beside it at head height, far enough that the whole tree fits the 50 degree view with a margin.
    fov = math.radians(50)
    vertical = 2 * math.atan(math.tan(fov / 2) * SIZE[1] / SIZE[0])
    away = 1.2 * max(top / (2 * math.tan(vertical / 2)), reach / math.tan(fov / 2)) + reach
    camera(scene, (0.0, -away, EYE), math.atan2(top * 0.5 - EYE, away), 0, 50)
    paths.append(render(scene, os.path.join(out, f".{tag}-{piece}-side.jpg")))
    return paths


def read(path):
    image = bpy.data.images.load(path)
    px = np.empty(image.size[0] * image.size[1] * 4, dtype=np.float32)
    image.pixels.foreach_get(px)
    result = px.reshape(image.size[1], image.size[0], 4)
    bpy.data.images.remove(image)
    return result


def sheet(rows, out):
    """``rows`` of image paths, top row first, left to right, stitched with a 6 px gutter into one JPEG."""
    gutter = 6
    lines = []
    for row in rows:
        panels = [read(p) for p in row]
        h = panels[0].shape[0]
        pad = np.ones((h, gutter, 4), dtype=np.float32)
        line = panels[0]
        for panel in panels[1:]:
            line = np.concatenate([line, pad, panel], axis=1)
        lines.append(line)
    width = lines[0].shape[1]
    pad = np.ones((gutter, width, 4), dtype=np.float32)
    pixels = lines[-1]
    for line in lines[-2::-1]:  # Blender's rows run bottom to top
        pixels = np.concatenate([pixels, pad, line], axis=0)
    result = bpy.data.images.new("sheet", width, pixels.shape[0])
    result.pixels.foreach_set(pixels.ravel())
    result.filepath_raw = out
    result.file_format = "JPEG"
    bpy.context.scene.render.image_settings.quality = 80
    result.save_render(out)


def main():
    kit, before, out = arguments()
    os.makedirs(out, exist_ok=True)
    rendered = {}
    for piece in TREES:
        rendered[piece] = {"after": shots(kit, piece, out, "after")}
        if before:
            rendered[piece]["before"] = shots(before, piece, out, "before")
    columns = ["before", "after"] if before else ["after"]
    # Under: per tree, before 35 and 50 degrees, then after 35 and 50.
    sheet([[p for c in columns for p in rendered[piece][c][:2]] for piece in TREES], os.path.join(out, "crown-under.jpg"))
    sheet([[rendered[piece][c][2] for c in columns] for piece in TREES], os.path.join(out, "crown-side.jpg"))
    for piece in TREES:
        for c in columns:
            for p in rendered[piece][c]:
                os.remove(p)


if __name__ == "__main__":
    main()
