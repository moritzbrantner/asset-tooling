"""Reusable garment surface textures (#846, mmorpg#1338), for the pinned Blender backend: the humanoid garment library's
texture layers. A texture is a surface, not a garment's painting: wool, linen, leather or metal that tiles, so any
material zone of its family on any garment mesh can wear it, at any colour.

Every surface is painted by the resident clothing recipe's tile painters (``resident_clothing.py``: ``cloth_tile``,
``leather_tile``, ``special_tile``, loaded as the ``resident`` input), except ``iron``, painted here from the same
tileable noise. The painters work on their 448 px tile; each tile is resampled to ``size`` in the frequency domain, so
it still tiles, and its normal map comes from its height field as the resident atlas's does.

The output is one small quad per texture, named after it, whose material carries its base-colour and normal images.
The garment library build neutralises the base colour (colour is the palette's) and stacks the quads' images into
each family's texture arrays. No randomness beyond a fixed seed per texture.
"""
import math

import bpy
import numpy as np

SEED = 846
# id: (painter, its name for the surface)
PAINTERS = {
    "wool": ("cloth", "wool"), "wool.poor": ("cloth", "wool.poor"), "wool.fine": ("cloth", "wool.fine"),
    "linen": ("cloth", "linen"), "linen.poor": ("cloth", "linen.poor"), "linen.fine": ("cloth", "linen.fine"),
    "leather": ("leather", "leather"), "leather.dark": ("leather", "leather.dark"),
    "brass": ("special", "brass"), "iron": ("iron", "iron"), "steel": ("steel", "steel"), "horn": ("horn", "horn"),
}
SIZES = (256, 512, 1024)


def validate(p, inputs):
    if type(p) is not dict or set(p) != {"schemaVersion", "size", "textures"} or p["schemaVersion"] != 1 or p["size"] not in SIZES:
        raise ValueError(f"garment textures take schemaVersion 1, a size of {SIZES} and textures")
    if type(p["textures"]) is not list or not p["textures"] or any(t not in PAINTERS for t in p["textures"]) or len(set(p["textures"])) != len(p["textures"]):
        raise ValueError(f"garment textures are distinct names from {sorted(PAINTERS)}")
    if set(inputs) != {"resident"}:
        raise ValueError("garment textures take exactly the input resident")


def resample(a, size):
    """A tileable (H, W[, C]) array resampled to (size, size[, C]) in the frequency domain, so it still tiles."""
    h, w = a.shape[:2]
    f = np.fft.fftshift(np.fft.fft2(a, axes=(0, 1)), axes=(0, 1))
    out = np.zeros((size, size) + a.shape[2:], complex)
    if size >= h:
        oy, ox = (size - h) // 2, (size - w) // 2
        out[oy:oy + h, ox:ox + w] = f
    else:
        sy, sx = (h - size) // 2, (w - size) // 2
        out[...] = f[sy:sy + size, sx:sx + size]
    return np.real(np.fft.ifft2(np.fft.ifftshift(out, axes=(0, 1)), axes=(0, 1))) * (size * size) / (h * w)


def iron_tile(resident, rng):
    """Hammered iron: dark grey, a fine grain and soft hammer dents."""
    grain = resident["tile_noise"](rng, 2)
    dents = resident["tile_noise"](rng, 14)
    colour = np.array((.3, .29, .28))[None, None, :] * (1 + .1 * grain + .08 * dents)[..., None]
    return colour, .5 + .15 * grain - .2 * np.abs(dents)


def steel_tile(resident, rng):
    """Polished plate steel (#846, mmorpg#1338 c): light grey, fine brushing along the plate and a few soft dents from
    the hammer, so it reads as smooth metal next to the hammered iron."""
    size = resident["TILE"]
    streak = np.repeat(resident["tile_noise"](rng, 1.2)[:, :1], size, 1) * .6 + np.repeat(resident["tile_noise"](rng, 6)[:, :1], size, 1) * .4
    grain = resident["tile_noise"](rng, 1.5)
    dents = resident["tile_noise"](rng, 40)
    colour = np.array((.6, .61, .63))[None, None, :] * (1 + .05 * streak + .03 * grain + .04 * dents)[..., None]
    return colour, .5 + .04 * streak + .02 * grain - .12 * np.abs(dents)


def horn_tile(resident, rng):
    """Bone and horn (#846, mmorpg#1338 c): pale and smooth, with fine growth bands and a few darker blotches, for
    beads, spikes, antler and horn trim."""
    size = resident["TILE"]
    y, x = np.mgrid[0:size, 0:size].astype(float)
    warp = resident["tile_noise"](rng, 20)
    bands = np.sin(2 * math.pi * 9 * y / size + 2.5 * warp) * .5 + np.sin(2 * math.pi * 23 * y / size + 1.5 * warp) * .25
    blotch = resident["tile_noise"](rng, 30)
    grain = resident["tile_noise"](rng, 1.5)
    colour = np.array((.82, .77, .64))[None, None, :] * (1 + .05 * bands + .1 * blotch + .03 * grain)[..., None]
    return colour, .5 + .06 * bands + .02 * grain


def paint(resident, name, rng):
    painter, surface = PAINTERS[name]
    if painter == "steel":
        return steel_tile(resident, rng)
    if painter == "horn":
        return horn_tile(resident, rng)
    if painter == "cloth":
        return resident["cloth_tile"](rng, surface)
    if painter == "leather":
        return resident["leather_tile"](rng, surface)
    if painter == "special":
        return resident["special_tile"](rng, surface)
    return iron_tile(resident, rng)


def image(name, pixels, size, colour):
    img = bpy.data.images.new(name, size, size, alpha=False)
    if not colour:
        img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(np.concatenate([pixels, np.ones((size, size, 1))], -1).astype(np.float32).ravel())
    img.file_format = "PNG"
    img.pack()
    return img


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    resident = inputs.load_source("resident")
    size = arguments["size"]
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    quads, made = [], []
    for index, name in enumerate(arguments["textures"]):
        rng = np.random.RandomState(SEED + sorted(PAINTERS).index(name))
        colour, height = paint(resident, name, rng)
        colour = np.clip(resample(colour, size), 0, 1)
        height = resample(height, size)
        # Normals from the height, x right, y up (OpenGL, as glTF expects); the resident atlas takes its gradient at half
        # its size, so at full size the step is doubled.
        gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * 2.8 * resident["TILE"] / size
        gy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * 2.8 * resident["TILE"] / size
        n = np.stack([-gx, -gy, np.ones_like(height)], -1)
        n /= np.linalg.norm(n, axis=-1, keepdims=True)
        base = image(f"{name}.baseColor", colour, size, True)
        normal = image(f"{name}.normal", n * .5 + .5, size, False)
        material = bpy.data.materials.new(name)
        material.use_nodes = True
        tree = material.node_tree
        shader = next(node for node in tree.nodes if node.type == "BSDF_PRINCIPLED")
        tex = tree.nodes.new("ShaderNodeTexImage")
        tex.image = base
        tree.links.new(tex.outputs["Color"], shader.inputs["Base Color"])
        ntex = tree.nodes.new("ShaderNodeTexImage")
        ntex.image = normal
        normal_map = tree.nodes.new("ShaderNodeNormalMap")
        tree.links.new(ntex.outputs["Color"], normal_map.inputs["Color"])
        tree.links.new(normal_map.outputs["Normal"], shader.inputs["Normal"])
        mesh = bpy.data.meshes.new(name)
        x = index * .02
        mesh.from_pydata([(x, 0, 0), (x + .01, 0, 0), (x + .01, 0, .01), (x, 0, .01)], [], [(0, 1, 2, 3)])
        uv = mesh.uv_layers.new(name="UVMap")
        for loop, coord in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))):
            loop.uv = coord
        mesh.materials.append(material)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        quads.append(obj)
        made.append({"id": name, "painter": PAINTERS[name][0], "seed": SEED + sorted(PAINTERS).index(name),
                     "meanColour": [round(float(c), 4) for c in colour.reshape(-1, 3).mean(0)]})
    bpy.ops.object.select_all(action="DESELECT")
    for o in quads:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True,
        export_normals=True, export_tangents=False, export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False, export_image_format="AUTO")
    return {"recipe": "garment-textures-v1", "size": size, "tile": resident["TILE"], "textures": made}
