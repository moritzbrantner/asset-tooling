"""The octahedral impostor gate (#1060, docs/impostors.md#the-gate): a piece's impostor against its mesh at the switch
distance, from 8 views, scored with FLIP.

    <blender 5.2.2> -b --factory-startup -P scripts/review-impostor.py -- --source <lod0.glb> --impostor <impostor.glb> \
        --distance <m> --out <dir> [--baseline <level.glb>] [--name <label>] [--descriptor <observations.json>]

``--source`` is the piece's LOD0 and ``--impostor`` its octahedral impostor (adapters/blender/lod_impostor.py's
``octahedral`` mode), both before the KTX2 pass, since Blender reads no KTX2. The impostor's layout comes from its
material's ``extras.octahedralImpostor`` (src/impostor.ts marks it), or from ``--descriptor``: the recipe's
observations, whose ``impostor`` holds it. ``--baseline`` adds another level scored the same way: the old crossed
planes (lod_impostor.py's planes mode), or the mesh level the impostor follows.

Each view looks at the piece from a bearing and a height at the reference field of view (60 degrees, 1080 px, the kit
LOD policy's), from ``distance`` metres, so the piece's bounding sphere covers exactly the pixels it does where the
impostor takes over:

* **mesh**: LOD0 rendered by lod_impostor.py's own renderer from that direction (albedo and object-space normal,
  Cycles, the same alpha cut-out), the reference;
* **impostor**: the view rebuilt from the atlas as a renderer draws it: the four frames around the view on the
  octahedral grid, weighted bilinearly, each sampled where the view's ray meets the surface its depth gives (two
  parallax steps), albedo and normal blended by coverage (as alpha to coverage or temporal anti-aliasing draws it);
* **baseline**: the other level, rendered like the mesh.

Every image is lit the same way (a sun from the upper left, a sky term) from its own normals and composited over a
sky grey, then scored against the mesh with FLIP (LDR-FLIP, a NumPy port of NVIDIA's reference implementation,
Andersson et al. 2020, at 67 pixels per degree: a 0.7 m wide 4K monitor at 0.7 m). Writes
``<out>/<name>.impostor.json`` (mean FLIP per view and over all) and ``<out>/<name>.impostor.png`` (rows: mesh,
impostor, its FLIP map, then the baseline; each view 4x enlarged). Nothing here is part of a release.
"""
import importlib.util
import json
import math
import os
import struct
import sys
import tempfile

import bpy
import numpy
from mathutils import Vector

ROOT = os.getcwd()
FOV_Y = math.radians(60)  # the kit LOD policy's reference field of view (KIT_LOD_CHAIN_FOV_Y)
HEIGHT_PX = 1080
# Eight views: every 45 degrees of bearing, half way between the atlas's frames, alternately low and raised.
VIEWS = [(22.5 + 45 * k, 5.0 if k % 2 == 0 else 25.0) for k in range(8)]
SUN = Vector((-0.45, 0.75, 0.48)).normalized()  # towards the sun, glTF axes
SKY = numpy.array([0.55, 0.62, 0.70])
SAMPLES = 16
SCALE = 4  # the sheet's enlargement


def load_recipe():
    spec = importlib.util.spec_from_file_location("lod_impostor", os.path.join(ROOT, "adapters/blender/lod_impostor.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def read_glb(path):
    with open(path, "rb") as handle:
        data = handle.read()
    if data[:4] != b"glTF":
        raise ValueError(f"{path} is not a GLB")
    length = struct.unpack_from("<I", data, 12)[0]
    document = json.loads(data[20:20 + length])
    binary = data[20 + length + 8:]
    return document, binary


def glb_images(path):
    """The impostor material's maps by slot, as straight float RGBA rows from the top, and its layout."""
    document, binary = read_glb(path)
    material = document["materials"][0]
    pbr = material["pbrMetallicRoughness"]
    slots = {"albedo": pbr["baseColorTexture"]["index"], "normal": material["normalTexture"]["index"],
             "data": pbr["metallicRoughnessTexture"]["index"]}
    maps = {}
    work = tempfile.mkdtemp(prefix="impostor-review-")
    for name, texture in slots.items():
        image = document["images"][document["textures"][texture]["source"]]
        view = document["bufferViews"][image["bufferView"]]
        file = os.path.join(work, f"{name}.png")
        with open(file, "wb") as handle:
            handle.write(binary[view.get("byteOffset", 0):view.get("byteOffset", 0) + view["byteLength"]])
        loaded = bpy.data.images.load(file)
        loaded.colorspace_settings.name = "Non-Color"
        width, height = loaded.size
        pixels = numpy.empty(width * height * 4, dtype=numpy.float32)
        loaded.pixels.foreach_get(pixels)
        bpy.data.images.remove(loaded)
        maps[name] = pixels.reshape(height, width, 4)[::-1]
    return maps, material.get("extras", {}).get("octahedralImpostor")


def srgb_to_linear(c):
    return numpy.where(c <= 0.04045, c / 12.92, numpy.power((c + 0.055) / 1.055, 2.4))


def linear_to_srgb(c):
    c = numpy.clip(c, 0, 1)
    return numpy.where(c <= 0.0031308, c * 12.92, 1.055 * numpy.power(c, 1 / 2.4) - 0.055)


# ---------------------------------------------------------------- the impostor, rebuilt as a renderer draws it

def encode_grid(layout, frames, view):
    """The view's continuous position on the frame grid (col, row), the inverse of lod_impostor.frame_direction."""
    x, y, z = view
    if layout == "hemi-octahedral":
        y = max(y, 0.0)
        total = abs(x) + y + abs(z)
        x, z = x / total, z / total
        u, v = x + z, x - z
    else:
        total = abs(x) + abs(y) + abs(z)
        x, y, z = x / total, y / total, z / total
        if y >= 0:
            u, v = x, z
        else:
            u, v = (1 - abs(z)) * math.copysign(1, x), (1 - abs(x)) * math.copysign(1, z)
    return (u + 1) / 2 * frames - 0.5, (v + 1) / 2 * frames - 0.5


def sample(image, frame, cell, px, py):
    """Bilinear samples of ``image`` (rows from the top) within one frame at frame pixel coordinates, clamped to it."""
    col, row = frame
    px = numpy.clip(px - 0.5, 0, cell - 1)
    py = numpy.clip(py - 0.5, 0, cell - 1)
    x0, y0 = numpy.floor(px).astype(int), numpy.floor(py).astype(int)
    x1, y1 = numpy.minimum(x0 + 1, cell - 1), numpy.minimum(y0 + 1, cell - 1)
    fx, fy = (px - x0)[..., None], (py - y0)[..., None]
    ox, oy = col * cell, row * cell
    a = image[oy + y0, ox + x0] * (1 - fx) + image[oy + y0, ox + x1] * fx
    b = image[oy + y1, ox + x0] * (1 - fx) + image[oy + y1, ox + x1] * fx
    return a * (1 - fy) + b * fy


def rebuild(maps, descriptor, recipe, view, size):
    """The impostor seen along ``view`` (towards the viewer, glTF axes) in a ``size`` px square over its sphere."""
    layout, frames, cell = descriptor["layout"], descriptor["frames"], descriptor["frameSize"]
    centre, half = Vector(descriptor["center"]), descriptor["radius"]
    right, up = recipe.frame_basis(view)
    coords = (numpy.arange(size) + 0.5) / size * 2 * half - half
    xs, ys = numpy.meshgrid(coords, -coords)
    offset = xs[..., None] * numpy.array(right) + ys[..., None] * numpy.array(up)  # q - centre on the view's plane
    w = numpy.array(view)
    gx, gy = encode_grid(layout, frames, view)
    c0, r0 = math.floor(gx), math.floor(gy)
    fx, fy = gx - c0, gy - r0
    total_albedo = numpy.zeros((size, size, 3))
    total_normal = numpy.zeros((size, size, 3))
    coverage = numpy.zeros((size, size))
    for dc, dr, weight in ((0, 0, (1 - fx) * (1 - fy)), (1, 0, fx * (1 - fy)), (0, 1, (1 - fx) * fy), (1, 1, fx * fy)):
        col, row = min(max(c0 + dc, 0), frames - 1), min(max(r0 + dr, 0), frames - 1)
        if weight <= 0:
            continue
        fview = recipe.frame_direction(layout, frames, col, row)
        fright, fup = recipe.frame_basis(fview)
        fv, fr, fu = numpy.array(fview), numpy.array(fright), numpy.array(fup)
        point = offset
        for _ in range(2):  # the parallax step: move along the ray to where the frame's depth puts the surface
            px = (point @ fr + half) / (2 * half) * cell
            py = (half - point @ fu) / (2 * half) * cell
            depth = (sample(maps["normal"], (col, row), cell, px, py)[..., 3] - 0.5) * 2 * half
            along = numpy.dot(w, fv)
            if abs(along) < 1e-3:
                break
            step = (depth - offset @ fv) / along
            point = offset + step[..., None] * w
        px = (point @ fr + half) / (2 * half) * cell
        py = (half - point @ fu) / (2 * half) * cell
        albedo = sample(maps["albedo"], (col, row), cell, px, py)
        normal = sample(maps["normal"], (col, row), cell, px, py)
        a = albedo[..., 3] * weight
        total_albedo += srgb_to_linear(albedo[..., :3]) * a[..., None]
        total_normal += (normal[..., :3] * 2 - 1) * a[..., None]
        coverage += a
    safe = numpy.maximum(coverage, 1e-6)[..., None]
    normal = total_normal / safe
    normal /= numpy.maximum(numpy.linalg.norm(normal, axis=2, keepdims=True), 1e-6)
    return total_albedo / safe, normal, numpy.clip(coverage, 0, 1)


def rendered(recipe, path, view, size, centre, half):
    """A GLB rendered by the recipe's own renderer along ``view``: linear albedo, normal (glTF axes) and coverage."""
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.images):
        for item in list(block):
            block.remove(item)
    bpy.ops.import_scene.gltf(filepath=path)
    obj = next(o for o in bpy.context.scene.objects if o.type == "MESH")
    right, up = recipe.frame_basis(view)
    maps = recipe.render_maps(obj, centre, half, [(0, 0, view, right, up)], size, size, 1.0,
                              {"samples": SAMPLES})
    albedo, normal = maps["albedo"][::-1], maps["normal"][::-1]
    n = normal[..., :3] * 2 - 1
    n /= numpy.maximum(numpy.linalg.norm(n, axis=2, keepdims=True), 1e-6)
    return albedo[..., :3], n, albedo[..., 3]


def lit(albedo, normal, coverage):
    """Sun and sky on the albedo, over the sky grey, as sRGB."""
    light = 0.35 + 0.9 * numpy.clip(normal @ numpy.array(SUN), 0, 1)
    colour = albedo * light[..., None]
    colour = colour * coverage[..., None] + SKY * (1 - coverage[..., None])
    return linear_to_srgb(colour)


# ---------------------------------------------------------------- LDR-FLIP (Andersson et al. 2020)

def convolve(image, kernel):
    radius = kernel.shape[0] // 2
    padded = numpy.pad(image, ((radius, radius), (radius, radius)) + ((0, 0),) * (image.ndim - 2), mode="edge")
    out = numpy.zeros_like(image)
    for dy in range(kernel.shape[0]):
        for dx in range(kernel.shape[1]):
            out += kernel[dy, dx] * padded[dy:dy + image.shape[0], dx:dx + image.shape[1]]
    return out


def srgb_to_ycxcz(srgb_image):
    linear = srgb_to_linear(srgb_image)
    xyz = linear @ numpy.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]]).T
    white = numpy.array([0.950428545, 1.0, 1.088900371])
    xyz = xyz / white
    return numpy.stack([116 * xyz[..., 1] - 16, 500 * (xyz[..., 0] - xyz[..., 1]), 200 * (xyz[..., 1] - xyz[..., 2])], axis=-1)


def ycxcz_to_linear_rgb(ycxcz):
    y = (ycxcz[..., 0] + 16) / 116
    x = ycxcz[..., 1] / 500 + y
    z = y - ycxcz[..., 2] / 200
    xyz = numpy.stack([x, y, z], axis=-1) * numpy.array([0.950428545, 1.0, 1.088900371])
    return xyz @ numpy.array([[3.2406, -1.5372, -0.4986], [-0.9689, 1.8758, 0.0415], [0.0557, -0.2040, 1.0570]]).T


def linear_rgb_to_lab(linear):
    xyz = linear @ numpy.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]]).T
    xyz = xyz / numpy.array([0.950428545, 1.0, 1.088900371])
    delta = 6 / 29
    f = numpy.where(xyz > delta ** 3, numpy.cbrt(numpy.maximum(xyz, 0)), xyz / (3 * delta ** 2) + 4 / 29)
    return numpy.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], axis=-1)


def hunt(lab):
    return numpy.stack([lab[..., 0], 0.01 * lab[..., 0] * lab[..., 1], 0.01 * lab[..., 0] * lab[..., 2]], axis=-1)


def hyab(a, b):
    return numpy.abs(a[..., 0] - b[..., 0]) + numpy.linalg.norm(a[..., 1:] - b[..., 1:], axis=-1)


def spatial_filters(ppd):
    params = [(1, 0.0047, 0, 1e-5), (1, 0.0053, 0, 1e-5), (34.1, 0.04, 13.5, 0.025)]
    radius = int(math.ceil(3 * math.sqrt(0.04 / (2 * math.pi ** 2)) * ppd))
    x, y = numpy.meshgrid(numpy.arange(-radius, radius + 1), numpy.arange(-radius, radius + 1))
    z = (x / ppd) ** 2 + (y / ppd) ** 2
    filters = []
    for a1, b1, a2, b2 in params:
        g = a1 * math.sqrt(math.pi / b1) * numpy.exp(-math.pi ** 2 * z / b1) + a2 * math.sqrt(math.pi / b2) * numpy.exp(-math.pi ** 2 * z / b2)
        filters.append(g / g.sum())
    return filters


def feature_filters(ppd):
    sd = 0.5 * 0.082 * ppd
    radius = int(math.ceil(3 * sd))
    x, y = numpy.meshgrid(numpy.arange(-radius, radius + 1), numpy.arange(-radius, radius + 1))
    g = numpy.exp(-(x ** 2 + y ** 2) / (2 * sd * sd))
    edge = -x * g
    edge = numpy.where(edge < 0, edge / -edge[edge < 0].sum(), edge / edge[edge > 0].sum())
    point = (x * x / (sd * sd) - 1) * g
    point = numpy.where(point < 0, point / -point[point < 0].sum(), point / point[point > 0].sum())
    return edge, point


def flip(reference, test, ppd=67.0):
    """LDR-FLIP of two sRGB images (H x W x 3 in 0..1): the per-pixel error map in 0..1."""
    qc, qf, pc, pt = 0.7, 0.5, 0.4, 0.95
    ref, tst = srgb_to_ycxcz(reference), srgb_to_ycxcz(test)
    filtered = []
    for image in (ref, tst):
        channels = [convolve(image[..., k], f) for k, f in enumerate(spatial_filters(ppd))]
        linear = numpy.clip(ycxcz_to_linear_rgb(numpy.stack(channels, axis=-1)), 0, 1)
        filtered.append(hunt(linear_rgb_to_lab(linear)))
    green, blue = hunt(linear_rgb_to_lab(numpy.array([0.0, 1.0, 0.0]))), hunt(linear_rgb_to_lab(numpy.array([0.0, 0.0, 1.0])))
    cmax = hyab(green, blue) ** qc
    power = hyab(filtered[0], filtered[1]) ** qc
    colour = numpy.where(power < pc * cmax, pt / (pc * cmax) * power, pt + (power - pc * cmax) / (cmax - pc * cmax) * (1 - pt))
    edge, point = feature_filters(ppd)
    features = []
    for image in (ref, tst):
        y = (image[..., 0] + 16) / 116
        features.append((numpy.hypot(convolve(y, edge), convolve(y, edge.T)), numpy.hypot(convolve(y, point), convolve(y, point.T))))
    feature = (numpy.maximum(numpy.abs(features[0][0] - features[1][0]), numpy.abs(features[0][1] - features[1][1])) / math.sqrt(2)) ** qf
    return numpy.power(colour, 1 - feature)


# ---------------------------------------------------------------- the gate

def view_direction(bearing, height):
    """Towards the viewer, glTF axes: bearing from +Z towards +X, height above the horizon (degrees)."""
    b, h = math.radians(bearing), math.radians(height)
    return Vector((math.sin(b) * math.cos(h), math.sin(h), math.cos(b) * math.cos(h))).normalized()


def write_png(path, rows):
    height, width = rows.shape[:2]
    image = bpy.data.images.new(os.path.basename(path), width, height, alpha=False)
    rgba = numpy.concatenate([numpy.clip(rows, 0, 1), numpy.ones((height, width, 1))], axis=2)[::-1]
    image.pixels.foreach_set(rgba.astype(numpy.float32).ravel())
    image.filepath_raw = path
    image.file_format = "PNG"
    image.save()


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    options = dict(zip(argv[::2], argv[1::2]))
    for required in ("--source", "--impostor", "--distance", "--out"):
        if required not in options:
            raise SystemExit(f"usage: review-impostor.py -- --source <glb> --impostor <glb> --distance <m> --out <dir> [--baseline <glb>] [--name <label>] [--descriptor <json>]; missing {required}")
    recipe = load_recipe()
    maps, descriptor = glb_images(options["--impostor"])
    if "--descriptor" in options:
        with open(options["--descriptor"]) as handle:
            descriptor = json.load(handle)["impostor"]
    if descriptor is None:
        raise SystemExit("the impostor carries no extras.octahedralImpostor; pass --descriptor <observations.json>")
    distance = float(options["--distance"])
    half = descriptor["radius"]
    size = max(8, round(2 * half / (2 * distance * math.tan(FOV_Y / 2)) * HEIGHT_PX))
    name = options.get("--name", os.path.splitext(os.path.basename(options["--source"]))[0])
    centre = Vector(descriptor["center"])
    rows, results = {"mesh": [], "impostor": [], "flip": [], "baseline": []}, []
    for bearing, height in VIEWS:
        view = view_direction(bearing, height)
        reference = lit(*rendered(recipe, options["--source"], view, size, centre, half))
        impostor = lit(*rebuild(maps, descriptor, recipe, view, size))
        error = flip(reference, impostor)
        entry = {"bearing": bearing, "height": height, "flip": round(float(error.mean()), 4)}
        rows["mesh"].append(reference)
        rows["impostor"].append(impostor)
        rows["flip"].append(numpy.repeat(error[..., None], 3, axis=2))
        if "--baseline" in options:
            baseline = lit(*rendered(recipe, options["--baseline"], view, size, centre, half))
            entry["baselineFlip"] = round(float(flip(reference, baseline).mean()), 4)
            rows["baseline"].append(baseline)
        results.append(entry)
    summary = {
        "name": name, "distance": distance, "pixels": size, "views": results,
        "flip": round(sum(r["flip"] for r in results) / len(results), 4),
        **({"baselineFlip": round(sum(r["baselineFlip"] for r in results) / len(results), 4)} if "--baseline" in options else {}),
        "descriptor": descriptor,
    }
    os.makedirs(options["--out"], exist_ok=True)
    with open(os.path.join(options["--out"], f"{name}.impostor.json"), "w") as handle:
        json.dump(summary, handle, indent=2)
    sheet = numpy.concatenate([numpy.concatenate(rows[key], axis=1) for key in ("mesh", "impostor", "flip", "baseline") if rows[key]], axis=0)
    write_png(os.path.join(options["--out"], f"{name}.impostor.png"), numpy.kron(sheet, numpy.ones((SCALE, SCALE, 1))))
    print(json.dumps({k: summary[k] for k in ("name", "pixels", "flip", "baselineFlip") if k in summary}))


main()
