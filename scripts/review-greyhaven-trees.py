"""Review renders of the Greyhaven trees (docs/greyhaven-trees.md): the kit's trees from the Greyhaven game camera, at
eye level, from under a crown, side by side, level by level and individual by individual.

    <blender 5.2.2> -b --factory-startup -P scripts/review-greyhaven-trees.py -- --kit <build out> --out review/greyhaven-trees

<build out> is the --out directory of scripts/build-greyhaven-trees.ts; its `pieces/<key>.<variant>/<variant>.glb` are
the PNG GLBs before the KTX2 pass (Blender reads no KTX2). Every shot is the same scene: the trees on a stand-in
ground under one sun and a sky colour, a 1.8 m capsule for scale, rendered with EEVEE. The leaf material gets a
translucent lobe (a quarter of its light, as render-engine's foliage translucency gives the kit's leaves), so the
crowns are judged lit from behind as in the game; everything else is the GLB's material. The game camera is 12 m up,
pitched down 0.42 rad, with a 50 degree field of view.

    game.jpg         the game camera over a stand of every species
    close.jpg        eye level (1.7 m) in the same stand
    below.jpg        under an oak's crown, looking up, as a player on foot sees it
    overview.jpg     all eight side by side
    lods.jpg         each piece at full detail, lod1 and lod2
    individuals.jpg  every species' three individuals (two rows stitched)
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Euler, Vector

PIECES = ["oak", "oak-young", "beech", "beech-young", "birch", "alder", "dead-oak", "sapling"]
SKY = (0.62, 0.69, 0.78)
GROUND = (0.17, 0.25, 0.11)
SUN = {"energy": 3.6, "elevation": 48, "azimuth": 35}
TRANSLUCENT = 0.25
LINEUP_GROUND = (2000, 40)  # a strip under a lineup, so the orthographic sheets show the sky behind it


def arguments():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    options = dict(zip(args[::2], args[1::2]))
    if set(options) != {"--kit", "--out"}:
        raise SystemExit("usage: blender -b --factory-startup -P scripts/review-greyhaven-trees.py -- --kit <build out> --out <dir>")
    return options["--kit"], options["--out"]


def reset(size, ground=(2000, 2000)):
    """An empty scene: EEVEE at ``size``, the sky colour, the sun and a ``ground`` (x and y extent, m) of grass."""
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
    plane.data.materials.append(flat("ground", GROUND))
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
    """Mix a translucent lobe into the leaf material: the same colour, lit from behind."""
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


def object_space(material):
    """A simulated tree's wood (#1039) carries its bake as an object-space normal map in glTF's +Y-up frame
    (render-engine's NormalMapSpace::Object); glTF's (x, y, z) is Blender's (x, -z, y), so (R, G, B) becomes
    (R, 1 - B, G) for Blender's Normal Map node in object space (scripts/review-triptych.py's ``read_object_space``)."""
    tree = material.node_tree
    for normal_map in [n for n in tree.nodes if n.type == "NORMAL_MAP"]:
        normal_map.space = "OBJECT"
        for link in list(normal_map.inputs["Color"].links):
            source = link.from_socket
            tree.links.remove(link)
            split = tree.nodes.new("ShaderNodeSeparateColor")
            flip = tree.nodes.new("ShaderNodeMath")
            flip.operation = "SUBTRACT"
            flip.inputs[0].default_value = 1.0
            join = tree.nodes.new("ShaderNodeCombineColor")
            tree.links.new(source, split.inputs["Color"])
            tree.links.new(split.outputs["Blue"], flip.inputs[1])
            tree.links.new(split.outputs["Red"], join.inputs["Red"])
            tree.links.new(flip.outputs["Value"], join.inputs["Green"])
            tree.links.new(split.outputs["Green"], join.inputs["Blue"])
            tree.links.new(join.outputs["Color"], normal_map.inputs["Color"])


def place(kit, key, variant, x, y, yaw=0.0):
    # A simulated tree's level as the kit ships it (its wood's bake attached), else the recipe's own GLB.
    finished = os.path.join(kit, "pieces", f"{key}.{variant}.glb")
    path = finished if os.path.exists(finished) else os.path.join(kit, "pieces", f"{key}.{variant}", f"{variant}.glb")
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    for obj in set(bpy.data.objects) - before:
        if obj.parent is None:
            obj.location = (x, y, 0)
            obj.rotation_euler = Euler((0, 0, math.radians(yaw)))
        for slot in getattr(obj, "material_slots", []):
            material = slot.material
            if material and material.name.startswith("Greyhaven_Trees_Leaves") and not material.get("review"):
                material["review"] = True
                translucent(material)
                material.surface_render_method = "DITHERED"
            if material and material.name.startswith("Greyhaven_Trees_Wood") and not material.get("review"):
                material["review"] = True
                object_space(material)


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


# A loose stand: (key, x, y, yaw).
STAND = [
    ("oak", -14, 34, 0), ("beech", 6, 44, 40), ("birch", -3, 24, 10), ("alder", 15, 30, 70), ("oak-young", -6, 14, 20),
    ("beech-young", 7, 18, 200), ("dead-oak", 22, 48, 0), ("sapling", 5, 13, 0), ("oak-2", -32, 50, 120), ("birch-3", 26, 22, 200),
    ("beech-2", -18, 60, 300), ("alder-2", 32, 40, 30),
]


def stand(kit):
    for key, x, y, yaw in STAND:
        place(kit, key, "default", x, y, yaw)
    capsule(0, 17)


def stitch(paths, out):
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
    for p in paths:
        os.remove(p)


def main():
    kit, out = arguments()
    os.makedirs(out, exist_ok=True)

    scene = reset((1280, 720))
    stand(kit)
    camera(scene, (0, -4, 12), -0.42, 0, 50)
    render(scene, os.path.join(out, "game.jpg"))
    camera(scene, (2, 6, 1.7), math.radians(8), 0, 60)
    render(scene, os.path.join(out, "close.jpg"))

    scene = reset((1280, 720))
    place(kit, "oak", "default", 0, 0)
    capsule(1.5, -1.0)
    camera(scene, (1.2, -2.5, 1.7), math.radians(62), 25, 75)
    render(scene, os.path.join(out, "below.jpg"))

    scene = reset((2400, 480), LINEUP_GROUND)
    x = 0.0
    for piece in PIECES:
        place(kit, piece, "default", x, 0)
        x += 17 if piece in ("oak", "beech") else 9
    capsule(x - 4, -2)
    lineup(scene)
    render(scene, os.path.join(out, "overview.jpg"))

    scene = reset((2400, 440), LINEUP_GROUND)
    x = 0.0
    for piece in ("oak", "beech", "birch", "alder", "oak-young"):
        for variant in ("default", "lod1", "lod2"):
            place(kit, piece, variant, x, 0)
            x += 17 if piece in ("oak", "beech") else 9
        x += 4
    lineup(scene)
    render(scene, os.path.join(out, "lods.jpg"))

    panels = []
    for row, pieces in enumerate((("oak", "beech", "birch", "alder"), ("oak-young", "beech-young", "dead-oak", "sapling"))):
        scene = reset((2400, 280), LINEUP_GROUND)
        x = 0.0
        for piece in pieces:
            for individual in (1, 2, 3):
                place(kit, piece if individual == 1 else f"{piece}-{individual}", "default", x, 0)
                x += 17 if piece in ("oak", "beech") else 9
            x += 6
        lineup(scene)
        panel = os.path.join(out, f".individuals-{row}.jpg")
        render(scene, panel)
        panels.append(panel)
    stitch(panels, os.path.join(out, "individuals.jpg"))


if __name__ == "__main__":
    main()
