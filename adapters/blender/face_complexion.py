"""Iris colours and complexion overlays of the generic bodies (#854 male, #855 female), for the pinned Blender backend.

The declared input ``source`` is a figure's head part with its textures (the head mesh, ``Eyes`` and ``Eyebrows``);
``face`` is ``face_variants.py`` (its landmarks place every mark) and ``skins`` is ``skin_overlays.py`` (its texel
rasteriser and line painting). The output is one small quad per material, as the ``skin.head`` entry of #380:

- ``iris.<colour>``: the eye's own base-colour texture with the iris recoloured. The iris is found in the texture (the
  saturated disc round its darkest centre), keeps its painted detail (luminance, limbal ring, pupil and highlight) and
  takes the colour's hue. A consumer puts the material's base-colour texture on the ``Eyes`` material.
- ``overlay.<mark>``: a detail texture in the head's UV layout, painted at the texels' rest positions (like the head
  skins). Its sampled linear colour divided by the linear value of sRGB 128 grey (0.21404) is a factor a consumer
  multiplies into the head's base colour, blended by the mark's weight: ``base * mix(1, texel / 0.21404, weight)``.
  Grey leaves the skin alone, darker grey darkens and lighter grey lightens it, so one overlay fits every skin, skin
  tone and painted age skin. Overlays combine by multiplying. Marks: ``freckles`` (speckles over the nose and
  cheeks), ``wrinkles`` (the aged lines of the head skins: forehead, frown, crow's feet, under the eyes, folds),
  ``scar.cheek``, ``scar.brow``, ``scar.lip`` and ``scar.nose``.

Only a fixed seed is used.
"""
import math
import os

import bpy
import numpy

SEED = 854
# Iris colours: the target colour (sRGB) of the iris's mid tone. ``brown`` is the source texture unchanged.
IRISES = {
    "brown": None,
    "dark": (.12, .08, .05),
    "hazel": (.34, .27, .13),
    "amber": (.48, .32, .1),
    "green": (.22, .32, .17),
    "blue": (.2, .31, .46),
    "grey": (.34, .37, .4),
}
OVERLAYS = ("freckles", "wrinkles", "scar.cheek", "scar.brow", "scar.lip", "scar.nose")
NEUTRAL = .21404  # linear value of sRGB 0.5


def validate(p, inputs):
    if type(p) is not dict or set(p) != {"schemaVersion", "size"} or p["schemaVersion"] != 1 or p["size"] not in (512, 1024, 2048):
        raise ValueError("face complexion takes schemaVersion 1 and a size of 512, 1024 or 2048")
    if set(inputs) != {"source", "face", "skins"}:
        raise ValueError("face complexion takes exactly the inputs source, face and skins")


def to_linear(c):
    return numpy.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)


def to_srgb(c):
    c = numpy.clip(c, 0, 1)
    return numpy.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)


def image_rgba(image):
    w, h = image.size
    data = numpy.empty(w * h * 4, numpy.float32)
    image.pixels.foreach_get(data)
    return data.reshape(h, w, 4).astype(numpy.float64)


def recolour_iris(rgba, colour):
    """The eye texture (sRGB RGBA) with its iris taking ``colour``: hue and saturation from the colour, brightness from
    the painted iris relative to its median, so the pupil, highlight and ring stay."""
    rgb = rgba[..., :3]
    hi, lo = rgb.max(-1), rgb.min(-1)
    saturation = numpy.where(hi > 1e-6, (hi - lo) / numpy.maximum(hi, 1e-6), 0)
    h, w = saturation.shape
    ys, xs = numpy.mgrid[0:h, 0:w]
    dark = (saturation > .45) & (hi < .6)
    cy, cx = ys[dark].mean(), xs[dark].mean()
    r = numpy.hypot(ys - cy, xs - cx)
    radius = numpy.percentile(r[dark], 97)
    disc = numpy.clip((radius * 1.08 - r) / (radius * .12), 0, 1)
    # The iris proper: saturated texels; the pupil (dark, grey) and the highlight (bright, grey) are left out.
    weight = disc * numpy.clip((saturation - .25) / .25, 0, 1)
    lum = rgb @ numpy.array((.2126, .7152, .0722))
    reference = numpy.median(lum[weight > .5])
    target = numpy.array(colour)
    target_lum = target @ numpy.array((.2126, .7152, .0722))
    shaded = target[None, None, :] * numpy.clip(lum / reference, 0, 3)[..., None] * (target_lum / max(target_lum, 1e-6))
    out = rgba.copy()
    out[..., :3] = rgb * (1 - weight[..., None]) + numpy.clip(shaded, 0, 1) * weight[..., None]
    return out, {"centre": [round(float(cx), 2), round(float(cy), 2)], "radius": round(float(radius), 2)}


def hash01(cells, salt):
    """A deterministic value in [0, 1) per integer cell."""
    k = numpy.array((127.1, 311.7, 74.7)) + salt
    v = numpy.sin(cells @ k) * 43758.5453
    return v - numpy.floor(v)


def freckles(pos, mask, lm, skins):
    """Speckles over the nose bridge and the cheeks: one jittered spot per 3.2 mm cell, present where the density allows."""
    x, y, z = pos[..., 0], pos[..., 1], pos[..., 2]
    eye, tip = lm["eyes"][0], lm["tip"]
    s = lm["scale"]
    smoothstep = skins["smoothstep"]
    density = numpy.exp(-((x / (.058 * s)) ** 2 + ((z - (tip.z + .012 * s)) / (.026 * s)) ** 2))
    density *= smoothstep(-.02, -.06, y) * smoothstep(eye.z - .002 * s, eye.z - .014 * s, z) * mask
    cell = .0032 * s
    total = numpy.zeros_like(x)
    for salt, offset in ((0., 0.), (17., .5)):
        cells = numpy.floor(pos / cell + offset)
        centre = (cells + .2 + .6 * numpy.stack([hash01(cells, salt + 3 * i) for i in range(3)], -1) - offset) * cell
        radius = (.00055 + .0005 * hash01(cells, salt + 11)) * s
        present = hash01(cells, salt + 23) < density * .95
        d = numpy.linalg.norm(pos - centre, axis=-1)
        total = numpy.maximum(total, numpy.exp(-(d / radius) ** 2) * present * (.55 + .45 * hash01(cells, salt + 29)))
    return total


def scars(pos, mask, lm, skins):
    """Four healed scars as (centre-line strength) fields: a cut across the left cheek, one through the right brow,
    one across the upper lip and one over the nose bridge."""
    x, y, z = pos[..., 0], pos[..., 1], pos[..., 2]
    s, eye, tip, mouth = lm["scale"], lm["eyes"][0], lm["tip"], lm["mouth"]
    polyline, smoothstep = skins["polyline"], skins["smoothstep"]
    front = smoothstep(-.02, -.05, y) * mask
    ex = abs(eye.x)
    lines = {
        "scar.cheek": polyline(x, z, [(ex + .022 * s, eye.z - .012 * s), (ex + .008 * s, tip.z - .008 * s), (ex - .002 * s, mouth.z + .008 * s)], .0019 * s),
        "scar.brow": polyline(x, z, [(-ex + .004 * s, eye.z + .036 * s), (-ex - .002 * s, eye.z + .022 * s), (-ex - .006 * s, eye.z + .012 * s)], .0017 * s),
        "scar.lip": polyline(x, z, [(.009 * s, tip.z - .006 * s), (.006 * s, mouth.z + .003 * s), (.004 * s, mouth.z - .006 * s)], .0013 * s),
        "scar.nose": polyline(x, z, [(-.012 * s, tip.z + .03 * s), (.001 * s, tip.z + .022 * s), (.013 * s, tip.z + .018 * s)], .0015 * s),
    }
    return {name: field * front for name, field in lines.items()}


def overlays(head, lm, size, skins):
    """Every overlay as linear multiply factors (H, W, 3)."""
    pos, mask = skins["positions"](head, size)
    painted = skins["paint"](pos, mask, lm)
    out = {}
    speck = freckles(pos, mask, lm, skins)
    out["freckles"] = 1 - speck[..., None] * (1 - numpy.array((.5, .36, .28)))
    lines = painted["aged"]["lines"]
    out["wrinkles"] = 1 - lines[..., None] * numpy.array((.3, .37, .42))
    for name, field in scars(pos, mask, lm, skins).items():
        # A pale, slightly pink centre with a darker, redder healed rim.
        core = skins["smoothstep"](.35, .85, field)[..., None]
        rim = (field[..., None] * (1 - core))
        out[name] = (1 + core * (numpy.array((1.45, 1.2, 1.18)) - 1)) * (1 - rim * numpy.array((.25, .42, .42)))
    return out


def write_png(rgb, path, colorspace="sRGB"):
    h, w = rgb.shape[:2]
    image = bpy.data.images.new(os.path.basename(path), w, h, alpha=False)
    rgba = numpy.ones((h, w, 4), numpy.float32)
    rgba[..., :3] = rgb
    image.pixels.foreach_set(rgba.ravel())
    image.filepath_raw, image.file_format = path, "PNG"
    image.save()
    bpy.data.images.remove(image)
    loaded = bpy.data.images.load(path)
    loaded.colorspace_settings.name = colorspace
    loaded.pack()
    return loaded


def base_image(material):
    shader = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    queue = [shader.inputs["Base Color"].links[0].from_node]
    while queue:
        node = queue.pop(0)
        if node.type == "TEX_IMAGE":
            return node.image
        queue += [i.links[0].from_node for i in node.inputs if i.is_linked]
    raise ValueError(f"{material.name}: no base-colour texture")


def quads(images, output_path):
    """One 1 cm quad per material, named after it, with its base-colour image."""
    objects = []
    for index, (name, image) in enumerate(sorted(images.items())):
        material = bpy.data.materials.new(name)
        material.use_nodes = True
        tree = material.node_tree
        shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
        texture = tree.nodes.new("ShaderNodeTexImage")
        texture.image = image
        tree.links.new(texture.outputs["Color"], shader.inputs["Base Color"])
        shader.inputs["Roughness"].default_value = .6
        mesh = bpy.data.meshes.new(name)
        x = index * .02
        mesh.from_pydata([(x, 0, 0), (x + .01, 0, 0), (x + .01, 0, .01), (x, 0, .01)], [], [(0, 1, 2, 3)])
        uv = mesh.uv_layers.new(name="UVMap")
        for loop, coord in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))):
            loop.uv = coord
        mesh.materials.append(material)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        objects.append(obj)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True,
        export_normals=True, export_tangents=False, export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False, export_image_format="AUTO")


def generate(output_path, arguments, inputs):
    import tempfile
    validate(arguments, inputs)
    face = inputs.load_source("face")
    skins = inputs.load_source("skins")
    size = arguments["size"]
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    out_dir = tempfile.mkdtemp(prefix="face-complexion-")
    bpy.ops.import_scene.gltf(filepath=inputs["source"], bone_heuristic="BLENDER", guess_original_bind_pose=False)
    objects = list(bpy.context.scene.objects)
    for obj in objects:
        if obj.type == "ARMATURE":
            obj.data.pose_position = "REST"
    bpy.context.view_layer.update()
    meshes = {o.name: o for o in objects if o.type == "MESH" and not o.name.startswith("Icosphere")}
    eyes = meshes.pop("Eyes")
    meshes.pop("Eyebrows")
    (head,) = meshes.values()
    lm = face["landmarks"](head, eyes)
    images, observations = {}, {"irises": {}, "head": head.name}
    eye_rgba = image_rgba(base_image(eyes.data.materials[0]))
    for colour, target in IRISES.items():
        if target is None:
            rgba, found = eye_rgba, {}
        else:
            rgba, found = recolour_iris(eye_rgba, target)
        # Blender's pixels are bottom-up linear floats of the sRGB file values for a byte sRGB image.
        images[f"iris.{colour}"] = write_png(rgba[..., :3], os.path.join(out_dir, f"iris.{colour}.png"))
        observations["irises"][colour] = found
    for name, factor in overlays(head, lm, size, skins).items():
        images[f"overlay.{name}"] = write_png(to_srgb(factor * NEUTRAL), os.path.join(out_dir, f"overlay.{name}.png"))
    for obj in objects:
        bpy.data.objects.remove(obj)
    quads(images, output_path)
    return {"recipe": "face-complexion-v1", "size": size, "materials": sorted(images), **observations}
