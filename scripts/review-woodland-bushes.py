"""Review renders of the woodland bushes (docs/woodland-bushes.md) beside a tree of the greyhaven-trees kit, the standard
they are held to (#1494).

    <blender> -b --factory-startup -P scripts/review-woodland-bushes.py -- --kit <build out> --tree <tree.glb> --out <dir>
        [--only hazel-1,holly-2] [--shots eye,game,lods,overview]

<build out> is the --out directory of scripts/build-woodland-bushes.ts; its `pieces/<kind>-<n>.<variant>/<variant>.glb`
are the PNG GLBs before the KTX2 pass (Blender reads no KTX2); a shipped piece decoded to PNG works too, as .gltf.
<tree.glb> is a full-detail tree of the greyhaven-trees kit, from a build or decoded the same way. Cycles on
the CPU, so it needs no GPU. The leaves get a translucent lobe (a quarter of their light, as render-engine's foliage
translucency gives the kits' leaves).

    eye-<piece>.jpg  one bush from eye level (1.65 m), 2.5 m in front of it, the tree behind
    game.jpg         the Greyhaven game camera (12 m away, pitched 0.42 rad, 50 degrees) over a stand of every kind
    overview.jpg     every piece side by side, with a 1.8 m capsule
    lods.jpg         every kind at full detail, lod1 and lod2
"""
import math
import os
import sys

import bpy
from mathutils import Euler, Vector

KINDS = ["hazel", "holly", "bramble", "hawthorn", "juniper", "elder"]
SKY, GROUND = (0.62, 0.69, 0.78), (0.1, 0.16, 0.055)
SUN = {"energy": 3.6, "elevation": 48, "azimuth": 35}
TRANSLUCENT = 0.25


def arguments():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    options = {"--only": "", "--shots": "eye,game,overview,lods", "--samples": "48", **dict(zip(args[::2], args[1::2]))}
    if {"--kit", "--tree", "--out"} - set(options):
        raise SystemExit("usage: blender -b --factory-startup -P scripts/review-woodland-bushes.py -- --kit <build out> --tree <glb> --out <dir>")
    return options


def reset(size, samples):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples, scene.cycles.use_denoising = samples, True
    scene.cycles.transparent_max_bounces = 48
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 88
    scene.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("sky")
    world.use_nodes = True
    background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs["Color"].default_value = (*SKY, 1.0)
    scene.world = world
    sun = bpy.data.lights.new("sun", "SUN")
    sun.energy, sun.angle = SUN["energy"], math.radians(2)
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


def translucent(material):
    """Mix a translucent lobe into a cut-out material's surface."""
    nodes, links = material.node_tree.nodes, material.node_tree.links
    bsdf = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None or not bsdf.inputs["Alpha"].is_linked or not bsdf.inputs["Base Color"].is_linked:
        return
    lobe, mix = nodes.new("ShaderNodeBsdfTranslucent"), nodes.new("ShaderNodeMixShader")
    clear, cut = nodes.new("ShaderNodeBsdfTransparent"), nodes.new("ShaderNodeMixShader")
    links.new(bsdf.inputs["Base Color"].links[0].from_socket, lobe.inputs["Color"])
    alpha = bsdf.inputs["Alpha"].links[0].from_socket
    links.remove(bsdf.inputs["Alpha"].links[0])
    bsdf.inputs["Alpha"].default_value = 1.0
    out = next(n for n in nodes if n.type == "OUTPUT_MATERIAL")
    mix.inputs[0].default_value = TRANSLUCENT
    links.new(bsdf.outputs[0], mix.inputs[1])
    links.new(lobe.outputs[0], mix.inputs[2])
    links.new(alpha, cut.inputs[0])
    links.new(clear.outputs[0], cut.inputs[1])
    links.new(mix.outputs[0], cut.inputs[2])
    links.new(cut.outputs[0], out.inputs["Surface"])


def place(path, at, turn=0.0):
    before, materials = set(bpy.data.objects), set(bpy.data.materials)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    root = bpy.data.objects.new("placed", None)
    bpy.context.scene.collection.objects.link(root)
    for obj in new:
        if obj.parent is None:
            obj.parent = root
    root.location, root.rotation_euler = (*at, 0.0), (0, 0, turn)
    for material in set(bpy.data.materials) - materials:
        translucent(material)
    bpy.context.view_layer.update()
    meshes = [o for o in new if o.type == "MESH"]
    return max((o.dimensions for o in meshes), key=lambda d: d.length) if meshes else Vector()


def shoot(eye, target, fov, path, ortho=None):
    scene = bpy.context.scene
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    camera.location = eye
    camera.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat("-Z", "Y").to_euler()
    camera.data.sensor_fit, camera.data.angle = "VERTICAL", math.radians(fov)
    if ortho:
        camera.data.type, camera.data.sensor_fit, camera.data.ortho_scale = "ORTHO", "HORIZONTAL", ortho
    scene.collection.objects.link(camera)
    scene.camera = camera
    scene.render.filepath = os.path.abspath(path)
    bpy.ops.render.render(write_still=True)


def capsule(at):
    bpy.ops.mesh.primitive_cylinder_add(radius=0.25, depth=1.8, location=(*at, 0.9))
    bpy.context.object.data.materials.append(flat("capsule", (0.45, 0.35, 0.28)))


def main():
    options = arguments()
    out, samples = options["--out"], int(options["--samples"])
    os.makedirs(out, exist_ok=True)

    def glb(piece, variant="default"):
        path = os.path.join(options["--kit"], "pieces", f"{piece}.{variant}", variant)
        return next(path + end for end in (".glb", ".gltf") if os.path.exists(path + end))

    only = options["--only"].split(",") if options["--only"] else [f"{kind}-1" for kind in KINDS]
    shots = options["--shots"].split(",")
    if "eye" in shots:
        for piece in only:
            reset((1200, 900), samples)
            size = place(glb(piece), (0, 0), 0.4)
            place(options["--tree"], (-3.4, 5.5))
            shoot((0.3, -(2.5 + size.y / 2), 1.65), (-0.5, 0.0, 1.05), 50, os.path.join(out, f"eye-{piece}.jpg"))
    if "game" in shots:
        reset((1600, 900), samples)
        spots = [(-4.6, 0.4), (-1.6, -1.6), (1.1, -2.2), (4.4, -0.6), (0.6, 2.2), (4.6, 3.6)]
        for index, (kind, at) in enumerate(zip(KINDS, spots)):
            place(glb(f"{kind}-{1 + index % 2}" if not options["--only"] else f"{kind}-1"), at, 1.3 * index)
        place(options["--tree"], (-2.6, 5.6))
        capsule((-0.3, 0.6))
        target = Vector((0, 0.8, 0.8))
        shoot(target + Vector((0, -12 * math.cos(0.42), 12 * math.sin(0.42))), target, 50, os.path.join(out, "game.jpg"))
    if "overview" in shots:
        reset((2400, 760), samples)
        pieces = [f"{kind}-{n}" for kind in KINDS for n in (1, 2)]
        for index, piece in enumerate(pieces):
            place(glb(piece), (3.3 * (index % 6 - 2.5), 6 * (index // 6)))
        capsule((-10.2, 0))
        shoot((0, -60, 14), (0, 3, 1.2), 0, os.path.join(out, "overview.jpg"), ortho=21.5)
    if "lods" in shots:
        reset((2400, 1100), samples)
        for column, kind in enumerate(KINDS):
            for row, variant in enumerate(("default", "lod1", "lod2")):
                place(glb(f"{kind}-1", variant), (3.4 * (column - 2.5), 7 * row))
        shoot((0, -60, 25), (0, 7, 0.8), 0, os.path.join(out, "lods.jpg"), ortho=21.5)


main()
