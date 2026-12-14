"""The high-to-low triptych review (#1030, docs/high-to-low.md): a kit piece's detailed source, its game mesh without
its maps and its game mesh with its maps, rendered side by side at the Greyhaven game camera and at eye level.

    <blender> -b --factory-startup -P scripts/review-triptych.py -- files --source <mesh> --game <glb> --out <dir> [options]
    <blender> -b --factory-startup -P scripts/review-triptych.py -- nature-rock --out <dir> [--shape stratified] [options]
    <blender> -b --factory-startup -P scripts/review-triptych.py -- crag-outcrop --rock <name> --game <glb> --out <dir> [options]
    python3 scripts/review-triptych-sheet.py <dir>

``files`` reads the source from a .glb, .gltf, .obj, .ply, .stl or .blend (``--source-object <name>`` picks one object
from a .blend) and the game mesh from a .glb or .gltf with PNG or JPEG maps: a recipe's output before the KTX2 pass,
because Blender reads no KTX2. ``nature-rock`` rebuilds a Greyhaven nature rock with adapters/blender/nature_rock.py at
the kit's own seed, size and triangle budget (scripts/build-greyhaven-nature.ts): its sculpt is the source, its
decimated and Cycles-baked game mesh the candidate. It needs the four Poly Haven textures the kit declares:

    git lfs pull --include="assets/canonical/poly-haven.rock-boulder-dry-*,assets/canonical/poly-haven.mossy-rock-diff-2k-jpg/*"

``crag-outcrop`` rebuilds a crag kit outcrop's source, its CC0 scans with their materials (adapters/blender/crag.py's
``outcrop_source`` over rock_scan.py and scripts/build-crag-kit.ts's ``CRAG_OUTCROP_SOURCES``, #1139), and reads the game mesh
from ``--game``: the outcrop's level as the kit build baked it, before the atlas and the KTX2 pass.

Options:

* ``--normal-space tangent|object``: how the game mesh's normal map is encoded. ``object`` reads it as render-engine's
  ``NormalMapSpace::Object`` (moritzbrantner/render-engine#330): the mesh's local normal in glTF's +Y-up frame,
  RGB = n * 0.5 + 0.5. ``files`` defaults to tangent (glTF's own convention). ``nature-rock`` defaults to object: it
  re-bakes the sculpt's normal in object space onto the same game mesh, as the kit standard's rule asks; ``tangent``
  keeps the recipe's own MikkTSpace bake.
* ``--look material|grey|both`` (default both): ``material`` shows the source with its material, the game mesh with its
  maps except the normal map, then with all of them; ``grey`` shows one grey for all three, the source with its own
  shading normal (the bumps and normal maps its material feeds the BSDF, which a bake reads) and the third with only
  the normal map, so geometry and its bake are compared without colour.
* ``--name <label>``: the piece's name in the output (default: from the inputs).

Each view renders the three subjects alone on a transparent film under the same sun and sky (EEVEE):

* **game**: the Greyhaven game camera (``GREYHAVEN_CAMERA`` in src/browser/terrain-game-view.ts: 12 m, pitched down
  0.42 rad, a 50 degree vertical field of view), aimed at the centre of the piece's bounds rather than 1.2 m above the
  ground, in a 1920x1080 frame cropped to the piece, so each tile holds exactly the pixels a player gets;
* **eye**: eye level, the camera 1.7 m above the ground (z = 0), moved along the ground until the piece's projected
  bounds fill 86 % of a 640x480 frame.

Writes ``<out>/<name>.<look>.<view>.<column>.png`` (columns ``source``, ``plain`` and ``mapped``) and
``<out>/<name>.triptych.json``, which the sheet script reads. Nothing here is part of a release.
"""
import json
import math
import os
import runpy
import sys

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

ROOT = os.getcwd()
FOV = math.radians(50)
GAME = {"distance": 12.0, "pitch": 0.42, "frame": (1920, 1080)}
EYE = {"height": 1.7, "size": (640, 480), "fill": 0.86}  # the piece's projected bounds fill 86 % of the frame
YAW = math.radians(35)  # the cameras' bearing around the piece, from -Y (glTF +Z, the kits' front) towards +X
# The sun comes from the camera's upper left, raking across the faces the cameras see.
SUN = {"elevation": math.radians(40), "left": math.radians(60), "strength": 5.0, "angle": math.radians(1.5)}
SKY = ((0.52, 0.58, 0.66), 0.45)
GREY = (0.42, 0.42, 0.42)
SAMPLES = 32
MARGIN = 8  # pixels around the piece's projected bounds in the game frame

# Greyhaven nature rocks as scripts/build-greyhaven-nature.ts declares them (NATURE_MEMBERS, ROCK_TRIANGLES, ROCK_TEXTURES).
NATURE_ROCKS = {"stratified": (4511, [3.2, 3.0, 2.2]), "boulder": (4512, [3.0, 2.5, 1.9]), "slab": (4513, [3.4, 3.4, 2.3])}
ROCK_TRIANGLES = 2000
ROCK_TEXTURES = {
    "rockColour": "assets/canonical/poly-haven.rock-boulder-dry-diff-2k-jpg/rock_boulder_dry_diff_2k.jpg",
    "rockHeight": "assets/canonical/poly-haven.rock-boulder-dry-disp-2k-jpg/rock_boulder_dry_disp_2k.jpg",
    "rockRoughness": "assets/canonical/poly-haven.rock-boulder-dry-rough-2k-jpg/rock_boulder_dry_rough_2k.jpg",
    "mossColour": "assets/canonical/poly-haven.mossy-rock-diff-2k-jpg/mossy_rock_diff_2k.jpg",
}
# The crag outcrops' scans (scripts/build-crag-kit.ts CRAG_OUTCROP_SOURCES).
OUTCROP_TEXTURES = {
    "rockColour": "assets/canonical/poly-haven.rock-face-03-diff-2k-jpg/rock_face_03_diff_2k.jpg",
    "rockHeight": "assets/canonical/poly-haven.rock-face-03-disp-2k-jpg/rock_face_03_disp_2k.jpg",
    "grassColour": "assets/canonical/poly-haven.forrest-ground-01-diff-2k-jpg/forrest_ground_01_diff_2k.jpg",
    "gravelColour": "assets/canonical/poly-haven.rocks-ground-02-diff-2k-jpg/rocks_ground_02_col_2k.jpg",
    "mossColour": "assets/canonical/poly-haven.mossy-rock-diff-2k-jpg/mossy_rock_diff_2k.jpg",
}


def usage(message=""):
    raise SystemExit(f"{message}\nusage: -- files --source <mesh> --game <glb> --out <dir> [--source-object <name>] "
                     "[--normal-space tangent|object] [--look material|grey|both] [--name <label>]\n"
                     "       -- nature-rock --out <dir> [--shape stratified|boulder|slab] [--normal-space object|tangent] "
                     "[--look material|grey|both] [--name <label>]\n"
                     "       -- crag-outcrop --rock <name> --game <glb> --out <dir> [--normal-space object|tangent] "
                     "[--look material|grey|both] [--name <label>]")


def arguments():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if not argv or argv[0] not in ("files", "nature-rock", "crag-outcrop"):
        usage()
    mode, rest = argv[0], argv[1:]
    if len(rest) % 2:
        usage("options take one value each")
    opts = dict(zip(rest[::2], rest[1::2]))
    allowed = {"--out", "--normal-space", "--look", "--name"} | {
        "files": {"--source", "--game", "--source-object"}, "nature-rock": {"--shape"}, "crag-outcrop": {"--rock", "--game"}}[mode]
    required = {"files": {"--source", "--game"}, "nature-rock": set(), "crag-outcrop": {"--rock", "--game"}}[mode]
    if set(opts) - allowed or "--out" not in opts or not required <= set(opts):
        usage()
    if opts.get("--normal-space", "object") not in ("tangent", "object") or opts.get("--look", "both") not in ("material", "grey", "both"):
        usage("invalid --normal-space or --look")
    if opts.get("--shape", "stratified") not in NATURE_ROCKS:
        usage("invalid --shape")
    return mode, opts


def triangles(objects):
    total = 0
    for obj in objects:
        obj.data.calc_loop_triangles()
        total += len(obj.data.loop_triangles)
    return total


def meshes_since(before):
    return [obj for obj in bpy.data.objects if obj.name not in before and obj.type == "MESH"]


def import_mesh(path, object_name=None):
    """The mesh objects a file adds to the scene."""
    before = {obj.name for obj in bpy.data.objects}
    ext = os.path.splitext(path)[1].lower()
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=path)
    elif ext == ".ply":
        bpy.ops.wm.ply_import(filepath=path)
    elif ext == ".stl":
        bpy.ops.wm.stl_import(filepath=path)
    elif ext == ".blend":
        with bpy.data.libraries.load(path, link=False) as (source, target):
            names = [object_name] if object_name else [name for name in source.objects]
            missing = set(names) - set(source.objects)
            if missing:
                raise SystemExit(f"{path} has no object {sorted(missing)}")
            target.objects = names
        for obj in target.objects:
            if obj is not None and obj.type == "MESH":  # never the file's own cameras or lights
                bpy.context.scene.collection.objects.link(obj)
    else:
        raise SystemExit(f"unsupported mesh file {path}")
    objects = meshes_since(before)
    if not objects:
        raise SystemExit(f"{path} has no mesh")
    return objects


def bsdf_of(mat):
    return next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None) if mat and mat.node_tree else None


def grey_material():
    mat = bpy.data.materials.new("triptych-grey")
    mat.use_nodes = True
    bsdf = bsdf_of(mat)
    bsdf.inputs["Base Color"].default_value = (*GREY, 1)
    bsdf.inputs["Roughness"].default_value = 0.7
    bsdf.inputs["Metallic"].default_value = 0.0
    return mat


def without_normal(mat):
    """A copy of a material that ignores its normal map."""
    copy = mat.copy()
    bsdf = bsdf_of(copy)
    if bsdf:
        for link in list(bsdf.inputs["Normal"].links):
            copy.node_tree.links.remove(link)
    return copy


def grey_with_normal(mat):
    """A copy of a material that keeps only its normal map, over the plain grey."""
    copy = mat.copy()
    bsdf = bsdf_of(copy)
    if bsdf:
        for socket in bsdf.inputs:
            if socket.name != "Normal":
                for link in list(socket.links):
                    copy.node_tree.links.remove(link)
        bsdf.inputs["Base Color"].default_value = (*GREY, 1)
        bsdf.inputs["Roughness"].default_value = 0.7
        bsdf.inputs["Metallic"].default_value = 0.0
        bsdf.inputs["Alpha"].default_value = 1.0
        bsdf.inputs["Emission Strength"].default_value = 0.0
    return copy


def read_object_space(mat):
    """Reads a material's normal map as an object-space map in glTF's +Y-up frame (render-engine's NormalMapSpace::Object).

    Blender's object space is +Z up; glTF's (x, y, z) is Blender's (x, -z, y), so the map's (R, G, B) becomes
    (R, 1 - B, G) for Blender's Normal Map node in object space, which then applies the object's rotation and scale.
    """
    tree = mat.node_tree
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


def bake_object_normal(source, game, edge):
    """Cycles bakes ``source``'s normal onto ``game``'s UVs in object space, encoded in glTF's frame: the image's
    (R, G, B) = (x, z, -y) of Blender's object-space normal * 0.5 + 0.5. Reuses the scene's bake settings."""
    image = bpy.data.images.new(f"{game.name}_object_normal", edge, edge, alpha=False, float_buffer=False)
    image.colorspace_settings.is_data = True
    mat = game.data.materials[0]
    tree = mat.node_tree
    target = tree.nodes.new("ShaderNodeTexImage")
    target.image = image
    tree.nodes.active = target
    bpy.ops.object.select_all(action="DESELECT")
    source.select_set(True)
    game.select_set(True)
    bpy.context.view_layer.objects.active = game
    bpy.ops.object.bake(type="NORMAL", normal_space="OBJECT", normal_r="POS_X", normal_g="POS_Z", normal_b="NEG_Y")
    tree.nodes.remove(target)
    for normal_map in [n for n in tree.nodes if n.type == "NORMAL_MAP"]:
        texture = normal_map.inputs["Color"].links[0].from_node
        texture.image = image
    return image


def nature_rock(shape):
    """The kit's rock: (sculpt, game mesh) as nature_rock.py's generate() builds them, before it drops the sculpt."""
    recipe = runpy.run_path(os.path.join(ROOT, "adapters", "blender", "nature_rock.py"))
    seed, size = NATURE_ROCKS[shape]
    args = {"schemaVersion": 1, "shape": shape, "seed": seed, "size": size, "triangles": ROCK_TRIANGLES}
    inputs = {key: os.path.join(ROOT, path) for key, path in ROCK_TEXTURES.items()}
    missing = [path for path in inputs.values() if not os.path.exists(path)]
    if missing:
        raise SystemExit(f"missing Git LFS payloads {missing}; see the docstring's git lfs pull")
    recipe["validate"](args, inputs)
    collection = bpy.context.scene.collection
    name = f"rock_{shape}"
    sculpted = recipe["sculpt"](f"{name}_sculpt", args, collection)
    sculpted.data.materials.append(recipe["sculpt_material"](f"{name}_sculpt", inputs, recipe["SHAPE"][shape], seed))
    low = recipe["game_mesh"](sculpted, ROCK_TRIANGLES, collection)
    recipe["bake"](sculpted, low, name)
    return sculpted, low, recipe["BAKE_EDGE"]


class _Inputs(dict):
    """Declared recipe inputs by path, with the script runner's ``load_source``."""

    def load_source(self, name):
        return runpy.run_path(self[name])


def crag_outcrop(rock):
    """The crag kit outcrop's source, its CC0 scans with their materials (crag.py's ``outcrop_source``, #1139), as the
    kit build bakes it."""
    blender = os.path.join(ROOT, "adapters", "blender")
    crag = runpy.run_path(os.path.join(blender, "crag.py"))
    if rock not in crag["OUTCROP_BOUNDS"]:
        raise SystemExit(f"unknown outcrop {rock}: one of {sorted(crag['OUTCROP_BOUNDS'])}")
    inputs = _Inputs({key: os.path.join(ROOT, path) for key, path in OUTCROP_TEXTURES.items()})
    for name in crag["outcrop_scan_inputs"]():
        scan, file = name.split(":")[1:]
        dashed = scan.replace("_", "-")
        folder = os.path.join(ROOT, "assets", "canonical", f"poly-haven.{dashed}-" + {
            "gltf": "model-1k-gltf", "bin": "model-bin", "diff": "diff-1k-jpg", "normal": "nor-gl-1k-jpg", "arm": "arm-1k-jpg", "rough": "rough-1k-jpg"}[file])
        inputs[name] = os.path.join(folder, sorted(os.listdir(folder))[0]) if os.path.isdir(folder) else folder
    inputs.update({"outcrop": os.path.join(blender, "cliff_outcrop.py"), "limestone": os.path.join(blender, "limestone_rocks.py"), "scan": os.path.join(blender, "rock_scan.py")})
    missing = [path for path in inputs.values() if not os.path.exists(path)]
    if missing:
        raise SystemExit(f"missing Git LFS payloads {missing}; see docs/crag-kit.md's git lfs pull")
    sculpted, cut = crag["outcrop_source"](rock, inputs, bpy.context.scene.collection)[:2]
    bpy.data.objects.remove(cut)
    return sculpted


def towards_camera():
    """The horizontal direction from the piece towards the cameras (Blender axes, Z up)."""
    return Vector((math.sin(YAW), -math.cos(YAW), 0))


def setup(scene):
    try:
        scene.render.engine = "BLENDER_EEVEE"
    except TypeError:
        scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.eevee.taa_render_samples = SAMPLES
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.resolution_percentage = 100
    world = bpy.data.worlds.new("triptych-sky")
    world.use_nodes = True
    background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs["Color"].default_value = (*SKY[0], 1)
    background.inputs["Strength"].default_value = SKY[1]
    scene.world = world
    sun = bpy.data.objects.new("triptych-sun", bpy.data.lights.new("triptych-sun", "SUN"))
    sun.data.energy = SUN["strength"]
    sun.data.angle = SUN["angle"]
    back, left = towards_camera(), Vector((-math.cos(YAW), -math.sin(YAW), 0))
    level = back * math.cos(SUN["left"]) + left * math.sin(SUN["left"])
    towards = level * math.cos(SUN["elevation"]) + Vector((0, 0, math.sin(SUN["elevation"])))
    sun.rotation_euler = (-towards).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(sun)
    camera = bpy.data.objects.new("triptych-camera", bpy.data.cameras.new("triptych-camera"))
    camera.data.sensor_fit = "VERTICAL"
    camera.data.angle_y = FOV
    camera.data.clip_start = 0.05
    camera.data.clip_end = 1000
    scene.collection.objects.link(camera)
    scene.camera = camera
    return camera


def bounds(objects):
    corners = [obj.matrix_world @ Vector(c) for obj in objects for c in obj.bound_box]
    lo = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
    hi = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
    return lo, hi, corners


def aim(camera, eye, target):
    camera.location = eye
    camera.rotation_euler = (target - eye).to_track_quat("-Z", "Y").to_euler()


def views(scene, camera, subjects):
    """The two camera set-ups, as functions that place the camera and set the frame, and their description."""
    lo, hi, corners = bounds(subjects)
    centre = (lo + hi) / 2
    radius = (hi - lo).length / 2
    back = towards_camera()

    def game():
        pitch = GAME["pitch"]
        aim(camera, centre + (back * math.cos(pitch) + Vector((0, 0, math.sin(pitch)))) * GAME["distance"], centre)
        scene.render.resolution_x, scene.render.resolution_y = GAME["frame"]
        bpy.context.view_layer.update()
        projected = [world_to_camera_view(scene, camera, c) for c in corners]
        w, h = GAME["frame"]
        x0 = max(0, math.floor(min(p.x for p in projected) * w) - MARGIN)
        x1 = min(w, math.ceil(max(p.x for p in projected) * w) + MARGIN)
        y0 = max(0, math.floor(min(p.y for p in projected) * h) - MARGIN)
        y1 = min(h, math.ceil(max(p.y for p in projected) * h) + MARGIN)
        scene.render.use_border = True
        scene.render.use_crop_to_border = True
        scene.render.border_min_x, scene.render.border_max_x = x0 / w, x1 / w
        scene.render.border_min_y, scene.render.border_max_y = y0 / h, y1 / h
        return {"distance": GAME["distance"], "pitch": pitch, "fovDegrees": 50, "frame": list(GAME["frame"]),
                "crop": [x0, h - y1, x1 - x0, y1 - y0]}

    def eye():
        scene.render.use_border = False
        scene.render.use_crop_to_border = False
        scene.render.resolution_x, scene.render.resolution_y = EYE["size"]
        across = radius / math.sin(FOV / 2)
        for _ in range(6):  # move along the ground until the projected bounds fill the frame
            position = Vector((centre.x, centre.y, EYE["height"])) + back * across
            aim(camera, position, centre)
            bpy.context.view_layer.update()
            projected = [world_to_camera_view(scene, camera, c) for c in corners]
            extent = 2.0 if any(p.z <= 0 for p in projected) else max(max(abs(p.x - 0.5), abs(p.y - 0.5)) * 2 for p in projected)
            across = max(0.5, across * extent / EYE["fill"])
        return {"height": EYE["height"], "distance": round((position - centre).length, 3), "fovDegrees": 50, "frame": list(EYE["size"])}

    return {"game": game, "eye": eye}


def render(scene, path):
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def main():
    mode, opts = arguments()
    out = os.path.abspath(opts["--out"])
    os.makedirs(out, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    if mode == "files":
        space = opts.get("--normal-space", "tangent")
        source = import_mesh(os.path.abspath(opts["--source"]), opts.get("--source-object"))
        game = import_mesh(os.path.abspath(opts["--game"]))
        name = opts.get("--name") or os.path.splitext(os.path.basename(opts["--game"]))[0]
        provenance = {"source": opts["--source"], "game": opts["--game"]}
        if space == "object":
            for mat in {m for obj in game for m in obj.data.materials if m}:
                read_object_space(mat)
    elif mode == "crag-outcrop":
        space = opts.get("--normal-space", "object")
        source = [crag_outcrop(opts["--rock"])]
        game = import_mesh(os.path.abspath(opts["--game"]))
        name = opts.get("--name") or f"crag.kit.outcrop-{opts['--rock']}"
        provenance = {"recipe": "adapters/blender/cliff_outcrop.py", "rock": opts["--rock"], "game": opts["--game"]}
        if space == "object":
            for mat in {m for obj in game for m in obj.data.materials if m}:
                read_object_space(mat)
    else:
        space = opts.get("--normal-space", "object")
        shape = opts.get("--shape", "stratified")
        sculpted, low, edge = nature_rock(shape)
        if space == "object":
            bake_object_normal(sculpted, low, edge)
            read_object_space(low.data.materials[0])
        source, game = [sculpted], [low]
        name = opts.get("--name") or f"greyhaven.nature.rock-{shape}"
        provenance = {"recipe": "adapters/blender/nature_rock.py", "shape": shape, "seed": NATURE_ROCKS[shape][0],
                      "size": NATURE_ROCKS[shape][1], "triangles": ROCK_TRIANGLES, "bakeEdge": edge}
    camera = setup(scene)
    looks = ["material", "grey"] if opts.get("--look", "both") == "both" else [opts["--look"]]
    grey = grey_material()
    own = {obj.name: list(obj.data.materials) for obj in source + game}
    columns = {
        "material": {
            "source": lambda obj: [m or grey for m in own[obj.name]] or [grey],
            "plain": lambda obj: [without_normal(m) if m else grey for m in own[obj.name]] or [grey],
            "mapped": lambda obj: [m or grey for m in own[obj.name]] or [grey],
        },
        "grey": {
            "source": lambda obj: [grey_with_normal(m) if m else grey for m in own[obj.name]] or [grey],
            "plain": lambda obj: [grey] * max(1, len(own[obj.name])),
            "mapped": lambda obj: [grey_with_normal(m) if m else grey for m in own[obj.name]] or [grey],
        },
    }
    cameras = views(scene, camera, source + game)
    report = {"schema": "triptych-review-v1", "name": name, "normalSpace": space, "provenance": provenance,
              "triangles": {"source": triangles(source), "game": triangles(game)}, "looks": looks, "views": {}, "tiles": {}}
    for view, place in cameras.items():
        report["views"][view] = place()
        for look in looks:
            for column, materials in columns[look].items():
                subjects = source if column == "source" else game
                for obj in source + game:
                    obj.hide_render = obj not in subjects
                for obj in subjects:
                    assigned = materials(obj)
                    if not obj.data.materials:
                        obj.data.materials.append(assigned[0])
                    for i, mat in enumerate(assigned):
                        obj.data.materials[i] = mat
                tile = f"{name}.{look}.{view}.{column}.png"
                render(scene, os.path.join(out, tile))
                report["tiles"][f"{look}.{view}.{column}"] = tile
    with open(os.path.join(out, f"{name}.triptych.json"), "w") as handle:
        json.dump(report, handle, indent=1)
        handle.write("\n")
    print(json.dumps({"out": out, "triangles": report["triangles"], "views": report["views"]}))


main()
