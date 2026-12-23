"""Review renders of the Greyhaven waterside masonry kit (docs/greyhaven-masonry.md); not part of the release.

Run headless from the repository root with the pinned Blender:

    blender -b --factory-startup --python adapters/blender/greyhaven_masonry_review.py -- pieces <out dir> [piece ...]
    blender -b --factory-startup --python adapters/blender/greyhaven_masonry_review.py -- brook <out dir>

``pieces`` renders each piece (all of them when none is named) at full detail from three angles, as
``<piece>.<angle>.png`` on a bed-coloured ground at the piece's foot. ``brook`` lays the kit out the way the owner's
reference does (docs/greyhaven-masonry/brook-style.png): a 3 m channel between 1.5 m walls, steps and a landing on the
near bank, the settlement props' footbridge on two abutments, a riffle, a cascade and boulders in the bed, fences on
both banks and the Outpost house on a foundation by the water, and renders it from the reference's angle, from the
Greyhaven game camera (12 m away, pitched 0.42 rad, 50 degree field of view) and from above. The house and the
footbridge come from their own recipes (outpost.py over ``assets/authored/outpost-kit.blend``, a Git LFS payload, and
settlement_props.py, whose fences need the planks photograph, another LFS payload). Cycles renders on the GPU when one is available.
"""
import math
import os
import runpy
import sys

import bpy
from mathutils import Vector

ROOT = os.getcwd()
ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
BLENDER = f"{ROOT}/adapters/blender"

KIT = runpy.run_path(f"{BLENDER}/greyhaven_masonry.py")
COMMON = runpy.run_path(f"{BLENDER}/kit_common.py")
KIT["use_common"](COMMON)
to_blender = COMMON["to_blender"]

# Piece views: direction from the piece towards the camera, in glTF axes (the water is +Z).
ANGLES = {"front": (-0.55, 0.42, 1.0), "low": (0.9, 0.12, 0.75), "above": (0.45, 1.6, 0.55)}
GRASS = (0.40, 0.49, 0.28)
GRAVEL = (0.33, 0.30, 0.25)


def material(name, colour, roughness=0.9, transmission=0.0, ior=1.45):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*[COMMON["srgb_to_linear"](c) for c in colour], 1)
    bsdf.inputs["Roughness"].default_value = roughness
    if transmission:
        bsdf.inputs["Transmission Weight"].default_value = transmission
        bsdf.inputs["IOR"].default_value = ior
    return mat


def plane(name, x0, x1, z0, z1, y, mat):
    """A horizontal rectangle in glTF axes."""
    mesh = bpy.data.meshes.new(name)
    corners = [(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)]
    mesh.from_pydata([tuple(to_blender(c)) for c in corners], [], [[0, 3, 2, 1]])
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def setup(width, height, samples):
    scene = bpy.context.scene
    try:
        scene.render.engine = "CYCLES"
    except TypeError as error:
        raise SystemExit(f"no Cycles: {error}")
    prefs = bpy.context.preferences.addons["cycles"].preferences
    device = "CPU"
    for kind in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            if any(d.type == kind for d in prefs.devices):
                for d in prefs.devices:
                    d.use = d.type == kind
                device = "GPU"
                break
        except TypeError:
            continue
    scene.cycles.device = device
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = width, height
    scene.render.film_transparent = False
    world = bpy.data.worlds.new("sky")
    world.use_nodes = True
    tree = world.node_tree
    background = next(n for n in tree.nodes if n.type == "BACKGROUND")
    sky = tree.nodes.new("ShaderNodeTexSky")
    try:
        sky.sky_type = "NISHITA"
    except TypeError:
        pass
    sky.sun_elevation = math.radians(28)
    sky.sun_rotation = math.radians(215)
    tree.links.new(sky.outputs["Color"], background.inputs["Color"])
    background.inputs["Strength"].default_value = 0.22
    scene.view_settings.exposure = -1.0
    scene.world = world
    sun = bpy.data.lights.new("sun", "SUN")
    sun.energy = 2.6
    sun.angle = math.radians(2.5)
    sun.color = (1.0, 0.93, 0.82)
    sun_obj = bpy.data.objects.new("sun", sun)
    sun_obj.rotation_euler = (math.radians(62), 0, math.radians(215))
    scene.collection.objects.link(sun_obj)
    cam = bpy.data.cameras.new("cam")
    cam_obj = bpy.data.objects.new("cam", cam)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    return scene, cam_obj


def aim(cam_obj, position, target, fov_degrees):
    cam_obj.location = Vector(position)
    cam_obj.rotation_euler = (Vector(target) - Vector(position)).to_track_quat("-Z", "Y").to_euler()
    cam_obj.data.angle = math.radians(fov_degrees)


def bounds(objects):
    points = [obj.matrix_world @ Vector(c) for obj in objects if obj.type == "MESH" for c in obj.bound_box]
    lo = Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)))
    hi = Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)))
    return lo, hi


def render(scene, path):
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def pieces(out, names):
    scene, cam = setup(480, 360, 48)
    gravel = material("gravel", GRAVEL, 1.0)
    collection = scene.collection
    for piece in names or KIT["PIECES"]:
        obj, info = KIT["build"](piece, collection, 0)
        lo, hi = bounds([obj])
        floor = plane("floor", -30, 30, -30, 30, 0.0, gravel)
        foot = {"wall": -info.get("module", {}).get("height", 0), "steps": -info.get("module", {}).get("height", KIT["RISE"]),
                "abutment": -info.get("module", {}).get("height", 0), "foundation": -KIT["FOUND_DEPTH"]}.get(KIT["family"](piece), 0.0)
        if piece.startswith("cap-"):
            foot = -KIT["CAP_H"]
        if piece == "landing":
            foot = -KIT["RISE"]
        floor.location.z = foot
        lo.z = max(lo.z, foot)
        centre = (lo + hi) / 2
        radius = (hi - lo).length / 2
        for angle, direction in ANGLES.items():
            d = to_blender(direction).normalized()
            distance = radius / math.sin(math.radians(36) / 2) * 1.05
            aim(cam, centre + d * distance, centre, 36)
            render(scene, f"{out}/{piece}.{angle}.png")
        for child in list(obj.children):
            bpy.data.objects.remove(child)
        bpy.data.objects.remove(obj)
        bpy.data.objects.remove(floor)


def brook(out):
    scene, cam = setup(1600, 900, 96)
    outpost = runpy.run_path(f"{BLENDER}/outpost.py")
    outpost["use_common"](COMMON)
    outpost.update({name: COMMON[name] for name in COMMON["NAMES"]})  # run_path returned a copy of its globals
    outpost["use_geometry"](f"{ROOT}/assets/authored/outpost-kit.blend")
    settlement = runpy.run_path(f"{BLENDER}/settlement_props.py")
    settlement["use_kit"](outpost)
    settlement["use_fence"](runpy.run_path(f"{BLENDER}/settlement_fence.py"), runpy.run_path(f"{BLENDER}/village_garden.py"), COMMON,
                            f"{ROOT}/assets/canonical/poly-haven.old-planks-02-diff-2k-jpg/old_planks_02_diff_2k.jpg")
    col = scene.collection
    grass, gravel = material("grass", GRASS, 1.0), material("gravel", GRAVEL, 1.0)
    water = material("water", (0.55, 0.68, 0.62), 0.12, transmission=0.9, ior=1.33)
    height, half = 1.5, 1.5  # wall height; channel half width
    h = "h15"
    place = lambda piece, location, yaw=0.0: KIT["build"](piece, col, 0, location, yaw)
    # Near bank (-Z), its face line at z = -1.5 facing the water: walls, a flight with its landing, the abutment.
    near = [("wall-2m-" + h, -14), ("wall-2m-" + h, -12), ("wall-2m-" + h, -10), ("wall-1m-" + h, -8.5), ("wall-2m-" + h, -7), ("wall-2m-" + h, -5), ("steps-" + h, -3), ("wall-2m-" + h, -1),
            ("wall-2m-" + h, 1), ("wall-1m-" + h, 2.5), ("abutment-" + h, 4.5), ("wall-2m-" + h, 7), ("wall-2m-" + h, 9), ("wall-2m-" + h, 11), ("wall-2m-" + h, 13)]
    for piece, x in near:
        _, info = place(piece, (x, 0, -half))
        if piece.startswith("steps"):
            socket = next(s for s in info["sockets"] if s["name"] == "socket.attach.landing")
            place("landing", (x + socket["position"][0], socket["position"][1], -half + socket["position"][2]))
            cut = info["module"]["cut"]
    # Far bank (+Z), turned to face -Z.
    far = [("wall-2m-" + h, -14), ("wall-2m-" + h, -12), ("wall-2m-" + h, -10), ("wall-1m-" + h, -8.5), ("wall-2m-" + h, -7), ("wall-2m-" + h, -5), ("wall-2m-" + h, -3), ("wall-2m-" + h, -1),
           ("wall-2m-" + h, 1), ("wall-1m-" + h, 2.5), ("abutment-" + h, 4.5), ("wall-2m-" + h, 7), ("wall-2m-" + h, 9), ("wall-2m-" + h, 11), ("wall-2m-" + h, 13)]
    for piece, x in far:
        place(piece, (x, 0, half), 180)
    # The bed: a riffle, a cascade and boulders, all on the bed at y = -1.5.
    bed = -height
    place("cascade-3m", (-6.6, bed + 0.2, 0.0), 90)
    place("riffle-3m", (0.6, bed, 0.1), 95)
    place("riffle-2m", (7.6, bed, -0.2), 80)
    place("boulder-1", (-2.2, bed, 0.7), 20)
    place("boulder-2", (-4.4, bed, -0.9), 110)
    place("boulder-3", (2.0, bed, -0.95), 60)
    place("boulder-2", (8.8, bed, 0.95), 200)
    # Ground: the bed, the water a little over it, and the banks at the coping's height, leaving the flight's cut open.
    plane("bed", -16, 16, -half - 0.1, half + 0.1, bed, gravel)
    plane("water", -16, 16, -half - 0.05, half + 0.05, bed + 0.1, water)
    back = -half + cut["min"][2]
    plane("bank-near-a", -120, -4, -120, -half - 0.6, -0.02, grass)
    plane("bank-near-b", -2, 120, -120, -half - 0.6, -0.02, grass)
    plane("bank-near-c", -4, -2, -16, back, -0.02, grass)
    plane("bank-far", -120, 120, half + 0.6, 120, -0.02, grass)
    plane("end-west", -120, -15, -half - 0.6, half + 0.6, -0.02, grass)
    plane("end-east", 15, 120, -half - 0.6, half + 0.6, -0.02, grass)
    # The footbridge on its abutments, along Z; fences along both banks' paths.
    settlement["build"]("footbridge", col, (4.5, 0.0, 0.0), 0)
    for x in (-9, -7, -5, -1, 1, 8, 10):
        settlement["build"]("fence", col, (x, 0.0, -half - 0.9), 0)
    for x in (-9, -7, -1, 1, 8, 10):
        settlement["build"]("fence", col, (x, 0.0, half + 0.9), 180)
    # The Outpost house on a foundation by the water, its ground 1 m above the bank, back wall to the brook.
    lift = 1.0
    KIT["build"]("foundation-8x6", col, 0, (-4.5, lift, half + 4.3), 0)
    outpost["build_composition"]("house", col, (-4.5, lift, half + 4.3))
    shots = {
        "brook-reference": ((-11.0, 1.2, -0.9), (4.5, -1.0, 0.4), 55),
        "brook-game-camera": None,
        "brook-overview": ((-6.0, 17.0, -13.0), (0.5, -1.0, 1.0), 50),
    }
    pitch, distance, target = 0.42, 12.0, (0.0, -0.6, 0.0)
    yaw = math.radians(-35)
    game = (target[0] + distance * math.cos(pitch) * math.sin(yaw), target[1] + distance * math.sin(pitch), target[2] - distance * math.cos(pitch) * math.cos(yaw))
    shots["brook-game-camera"] = (game, target, 50)
    for name, (position, look, fov) in shots.items():
        aim(cam, to_blender(position), to_blender(look), fov)
        render(scene, f"{out}/{name}.png")


if __name__ == "__main__":
    mode, out = ARGS[0], os.path.abspath(ARGS[1])
    os.makedirs(out, exist_ok=True)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    if mode == "pieces":
        pieces(out, ARGS[2:])
    elif mode == "brook":
        brook(out)
    else:
        raise SystemExit("usage: -- pieces <out> [piece ...] | brook <out>")
