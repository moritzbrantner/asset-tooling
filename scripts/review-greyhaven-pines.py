"""Review renders of the Greyhaven pines (docs/greyhaven-pines.md): the kit's conifers from the Greyhaven game camera,
at eye level, from under a Scots pine's crown, side by side, level by level and individual by individual, and the
cathedral forest's old growth.

    <blender 5.2.2> -b --factory-startup -P scripts/review-greyhaven-pines.py -- --kit <build out> --out review/greyhaven-pines [--before <build out>]

<build out> is the --out directory of scripts/build-greyhaven-pines.ts; its `pieces/<key>.<variant>/<variant>.glb` are
the PNG GLBs before the KTX2 pass (Blender reads no KTX2). ``--before`` names a build of an earlier recipe: the game
camera and eye-level shots are then rendered from it too and stitched above this build's (``before-after-*.jpg``).
Every shot is the same scene: the trees on a stand-in ground under one sun and a sky colour, a 1.8 m capsule for
scale, rendered with EEVEE. The needle material gets a translucent lobe (a quarter of its light, as render-engine's
foliage translucency gives the kit's needles), so the crowns are judged lit from behind as in the game; everything
else is the GLB's material. The game camera is 12 m up, pitched down 0.42 rad, with a 50 degree field of view.

    game.jpg                the game camera over a stand of the upland conifers
    close.jpg               eye level (1.7 m) in the same stand, at a Scots pine's bark
    below.jpg               under a Scots pine's crown, looking up, as a player on foot sees it
    overview.jpg            the six upland pieces side by side
    lods.jpg                each upland tree at full detail, lod1 and lod2
    individuals.jpg         every tree's three individuals (the upland trees above, the old growth below)
    cathedral-game.jpg      the game camera in a stand of the old growth, the pole spruces and spruce, with needle litter
    cathedral-close.jpg     eye level at a spruce giant's buttress roots
    cathedral-stand.jpg     the same stand from 75 m
    cathedral-overview.jpg  the Scots pine, spruce, pole spruce and the three giants side by side over litter
    cathedral-lods.jpg      the four old-growth trees at full detail, lod1 and lod2
    before-after-game.jpg   (--before) game.jpg from the earlier build above this one
    before-after-close.jpg  (--before) close.jpg from the earlier build above this one
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Euler, Vector

UPLAND = ["scots-pine", "scots-pine-windswept", "spruce", "spruce-young", "pine-dead", "pine-sapling"]
OLD_GROWTH = ["spruce-giant", "silver-fir-giant", "scots-pine-giant", "spruce-pole"]
SKY = (0.62, 0.69, 0.78)
GROUND = (0.17, 0.25, 0.11)
FOREST_FLOOR = (0.09, 0.075, 0.055)
SUN = {"energy": 3.6, "elevation": 48, "azimuth": 35}
TRANSLUCENT = 0.25
LINEUP_GROUND = (2000, 40)  # a strip under a lineup, so the orthographic sheets show the sky behind it
SPACING = {"spruce-giant": 13, "silver-fir-giant": 13, "scots-pine-giant": 13, "scots-pine": 11, "spruce": 10, "spruce-pole": 9}


def arguments():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    options = dict(zip(args[::2], args[1::2]))
    if not {"--kit", "--out"} <= set(options) <= {"--kit", "--out", "--before"}:
        raise SystemExit("usage: blender -b --factory-startup -P scripts/review-greyhaven-pines.py -- --kit <build out> --out <dir> [--before <build out>]")
    return options["--kit"], options["--out"], options.get("--before")


def reset(size, ground=(2000, 2000), colour=GROUND):
    """An empty scene: EEVEE at ``size``, the sky colour, the sun and a ``ground`` (x and y extent, m)."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    for engine in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
        try:
            scene.render.engine = engine
            break
        except TypeError:
            continue
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 88
    scene.view_settings.view_transform = "Standard"
    scene.eevee.taa_render_samples = 64
    world = bpy.data.worlds.new("sky")
    world.use_nodes = True
    background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs["Color"].default_value = (*SKY, 1.0)
    background.inputs["Strength"].default_value = 1.0
    scene.world = world
    sun = bpy.data.lights.new("sun", "SUN")
    sun.energy = SUN["energy"]
    sun.angle = math.radians(2)
    light = bpy.data.objects.new("sun", sun)
    light.rotation_euler = Euler((math.radians(90 - SUN["elevation"]), 0, math.radians(SUN["azimuth"])))
    scene.collection.objects.link(light)
    bpy.ops.mesh.primitive_plane_add(size=1)
    plane = bpy.context.object
    plane.scale = (ground[0], ground[1], 1)
    plane.data.materials.append(flat("ground", colour))
    return scene


def flat(name, colour):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    bsdf = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*colour, 1.0)
    bsdf.inputs["Roughness"].default_value = 1.0
    return material


def capsule(x, y):
    bpy.ops.mesh.primitive_cylinder_add(radius=0.3, depth=1.8, location=(x, y, 0.9))
    bpy.context.object.data.materials.append(flat("capsule", (0.8, 0.8, 0.8)))


def translucent(material):
    """Mix a translucent lobe into the needle material: the same colour, lit from behind."""
    tree = material.node_tree
    out = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL")
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    source = bsdf.inputs["Base Color"].links[0].from_socket if bsdf.inputs["Base Color"].links else None
    back = tree.nodes.new("ShaderNodeBsdfTranslucent")
    if source is not None:
        tree.links.new(source, back.inputs["Color"])
    if bsdf.inputs["Normal"].links:  # the leaves' normal map (#1023) bends the back lobe too
        tree.links.new(bsdf.inputs["Normal"].links[0].from_socket, back.inputs["Normal"])
    mix = tree.nodes.new("ShaderNodeMixShader")
    mix.inputs["Fac"].default_value = TRANSLUCENT
    tree.links.new(bsdf.outputs["BSDF"], mix.inputs[1])
    tree.links.new(back.outputs["BSDF"], mix.inputs[2])
    # Keep the cut-out: the alpha that went into the BSDF now chooses between transparency and the mix.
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


def place(kit, key, variant, x, y, yaw=0.0):
    path = os.path.join(kit, "pieces", f"{key}.{variant}", f"{variant}.glb")
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    for obj in set(bpy.data.objects) - before:
        if obj.parent is None:
            obj.location = (x, y, 0)
            obj.rotation_euler = Euler((0, 0, math.radians(yaw)))
        for slot in getattr(obj, "material_slots", []):
            material = slot.material
            if material and material.name.startswith("Greyhaven_Pines_Needles") and not material.get("review"):
                material["review"] = True
                translucent(material)
                material.surface_render_method = "DITHERED"


def camera(scene, location, pitch, yaw, fov):
    data = bpy.data.cameras.new("camera")
    data.lens_unit = "FOV"
    data.angle = math.radians(fov)
    data.sensor_fit = "VERTICAL"
    data.clip_end = 2000
    obj = bpy.data.objects.new("camera", data)
    obj.location = location
    obj.rotation_euler = Euler((math.pi / 2 + pitch, 0, math.radians(yaw)))
    scene.collection.objects.link(obj)
    scene.camera = obj


def lineup(scene, margin=1.04):
    """An orthographic camera, pitched down a little, framing every tree in the scene side by side."""
    bpy.context.view_layer.update()
    corners = [obj.matrix_world @ Vector(c) for obj in scene.objects if obj.type == "MESH" and obj.name != "Plane"
               and not obj.name.startswith("Cylinder") for c in obj.bound_box]
    lo = Vector([min(c[k] for c in corners) for k in range(3)])
    hi = Vector([max(c[k] for c in corners) for k in range(3)])
    aspect = scene.render.resolution_x / scene.render.resolution_y
    data = bpy.data.cameras.new("camera")
    data.type = "ORTHO"
    data.ortho_scale = max(hi.x - lo.x, (hi.z + 1.0) * aspect) * margin
    data.clip_end = 4000
    obj = bpy.data.objects.new("camera", data)
    pitch = math.radians(4)
    obj.location = ((lo.x + hi.x) / 2, -1000 * math.cos(pitch), hi.z / 2 - 0.4 + 1000 * math.sin(pitch))
    obj.rotation_euler = Euler((math.pi / 2 - pitch, 0, 0))
    scene.collection.objects.link(obj)
    scene.camera = obj


def render(scene, path):
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


# The upland stand and the old-growth stand: (key, x, y, yaw).
STAND = [
    ("scots-pine", -3, 22, 0), ("spruce", -14, 34, 40), ("spruce-young", 5, 14, 10), ("scots-pine-windswept", 14, 24, 0),
    ("spruce-2", 9, 42, 200), ("scots-pine-3", 20, 46, 120), ("spruce-young-3", -8, 17, 80), ("pine-sapling", 3, 11, 0),
    ("pine-dead", -22, 50, 0), ("spruce-3", -30, 56, 300), ("scots-pine-2", -12, 62, 30), ("spruce-young-2", 16, 16, 250),
]
CATHEDRAL = [
    ("spruce-giant", -9, 30, 0), ("silver-fir-giant", 8, 40, 60), ("scots-pine-giant", -20, 52, 120), ("spruce-pole", 2, 24, 30),
    ("spruce-giant-2", 22, 30, 200), ("silver-fir-giant-3", -2, 62, 300), ("spruce-pole-2", -14, 20, 90), ("spruce-giant-3", 16, 64, 20),
    ("scots-pine-giant-2", 30, 52, 250), ("spruce-pole-3", 12, 18, 180), ("spruce", -26, 34, 10), ("spruce-2", 26, 14, 140),
]
LITTER = [(x, y, yaw) for x, y, yaw in ((-6, 24, 0), (4, 20, 70), (-11, 33, 140), (9, 37, 30), (0, 14, 200), (-3, 44, 90),
                                          (14, 27, 300), (-18, 26, 45), (20, 40, 160), (-8, 18, 250))]


def stand(kit):
    for key, x, y, yaw in STAND:
        place(kit, key, "default", x, y, yaw)
    capsule(0, 17)


def cathedral(kit):
    for key, x, y, yaw in CATHEDRAL:
        place(kit, key, "default", x, y, yaw)
    for x, y, yaw in LITTER:
        place(kit, "needle-litter", "default", x, y, yaw)
    capsule(0, 17)


def stitch(paths, out, keep=False):
    """Stack the rendered panels top to bottom into one JPEG."""
    images = [bpy.data.images.load(p) for p in paths]
    width = images[0].size[0]
    rows = []
    for image in images:
        px = np.empty(image.size[0] * image.size[1] * 4, dtype=np.float32)
        image.pixels.foreach_get(px)
        rows.append(px.reshape(image.size[1], image.size[0], 4))
    pixels = np.concatenate(rows[::-1], axis=0)
    result = bpy.data.images.new("stitched", width, pixels.shape[0])
    result.pixels.foreach_set(pixels.ravel())
    result.filepath_raw = out
    result.file_format = "JPEG"
    bpy.context.scene.render.image_settings.quality = 88
    result.save_render(out)
    if not keep:
        for p in paths:
            os.remove(p)


def eye_shots(kit, out, prefix=""):
    """The game camera and eye-level shots of the upland stand."""
    scene = reset((1280, 720))
    stand(kit)
    camera(scene, (0, -4, 12), -0.42, 0, 50)
    render(scene, os.path.join(out, f"{prefix}game.jpg"))
    camera(scene, (-1.5, 15, 1.7), math.radians(14), 0, 60)
    render(scene, os.path.join(out, f"{prefix}close.jpg"))


def lineup_row(kit, pieces, out, size, variants=("default",), individuals=(1,), ground=LINEUP_GROUND):
    scene = reset(size, ground)
    x = 0.0
    for piece in pieces:
        for individual in individuals:
            for variant in variants:
                place(kit, piece if individual == 1 else f"{piece}-{individual}", variant, x, 0)
                x += SPACING.get(piece, 8)
        x += 3 if len(variants) > 1 or len(individuals) > 1 else 0
    lineup(scene)
    render(scene, out)


def main():
    kit, out, before = arguments()
    os.makedirs(out, exist_ok=True)

    eye_shots(kit, out)
    if before:
        eye_shots(before, out, ".before-")
        for shot in ("game", "close"):
            stitch([os.path.join(out, f".before-{shot}.jpg"), os.path.join(out, f"{shot}.jpg")], os.path.join(out, f"before-after-{shot}.jpg"), keep=True)
            os.remove(os.path.join(out, f".before-{shot}.jpg"))

    scene = reset((1280, 720))
    place(kit, "scots-pine", "default", 0, 0, 30)
    capsule(1.5, -1.0)
    camera(scene, (1.4, -2.2, 1.7), math.radians(64), 20, 75)
    render(scene, os.path.join(out, "below.jpg"))

    lineup_row(kit, UPLAND, os.path.join(out, "overview.jpg"), (2400, 480))
    lineup_row(kit, ["scots-pine", "scots-pine-windswept", "spruce", "spruce-young", "pine-sapling"], os.path.join(out, "lods.jpg"), (2400, 440),
               variants=("default", "lod1", "lod2"))
    panels = []
    for row, pieces in enumerate((UPLAND, OLD_GROWTH)):
        panel = os.path.join(out, f".individuals-{row}.jpg")
        lineup_row(kit, pieces, panel, (2400, 300), individuals=(1, 2, 3))
        panels.append(panel)
    stitch(panels, os.path.join(out, "individuals.jpg"))

    scene = reset((1280, 720), colour=FOREST_FLOOR)
    cathedral(kit)
    camera(scene, (0, -4, 12), -0.42, 0, 50)
    render(scene, os.path.join(out, "cathedral-game.jpg"))
    camera(scene, (-5.5, 25.5, 1.7), math.radians(18), -35, 60)
    render(scene, os.path.join(out, "cathedral-close.jpg"))
    camera(scene, (0, -36, 14), math.radians(6), 0, 50)
    render(scene, os.path.join(out, "cathedral-stand.jpg"))

    scene = reset((2400, 560), LINEUP_GROUND, FOREST_FLOOR)
    x = 0.0
    for piece in ["scots-pine", "spruce", "spruce-pole", "spruce-giant", "silver-fir-giant", "scots-pine-giant"]:
        place(kit, piece, "default", x, 0)
        place(kit, "needle-litter", "default", x + 1.5, -2.0, 40)
        x += SPACING.get(piece, 8)
    lineup(scene)
    render(scene, os.path.join(out, "cathedral-overview.jpg"))
    lineup_row(kit, OLD_GROWTH, os.path.join(out, "cathedral-lods.jpg"), (2400, 520), variants=("default", "lod1", "lod2"))


if __name__ == "__main__":
    main()
