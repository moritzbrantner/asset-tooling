"""Build an editable Blender library from the catalogued Quaternius parts archive."""

import argparse
import hashlib
import json
import math
import sys
import tempfile
import zipfile
from pathlib import Path

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PACK = "quaternius.medieval-village-megakit-standard"
KINDS = {
    ".": "Wall",
    "C": "Casement",
    "A": "Arch",
    "D": "Entry",
    "P": "Portal",
    "S": "Shutters",
    "X": "Closed",
}
FINISHES = {"Lime": "Plaster", "Stone": "UnevenBrick"}
ROOFS = {4: (4, 6, 8), 6: (6, 8, 10, 12, 14), 8: (8, 10, 12, 14)}
SIDES = ("front", "right", "back", "left")


def dimensions(levels):
    # Strings run left to right when viewed from outdoors.
    if not isinstance(levels, list) or not levels:
        raise ValueError("Missing storeys")
    w, d = (len(levels[0][key]) for key in SIDES[:2])
    if 2 * d not in ROOFS.get(2 * w, ()):
        raise ValueError("No matching roof span and length")
    if len(levels) not in (1, 2) or (len(levels) == 2 and (w < 3 or d < 4)):
        raise ValueError("Upper storey needs stair and landing space")
    for index, level in enumerate(levels):
        if set(level) != {*SIDES, "finish"} or level["finish"] not in FINISHES:
            raise ValueError("Invalid facade specification")
        for side, size in zip(SIDES, (w, d, w, d)):
            row = level[side]
            if not isinstance(row, str) or len(row) != size or set(row) - KINDS.keys():
                raise ValueError(f"Invalid bays on {side}")
        doors = any(set(level[s]) & {"D", "P"} for s in SIDES)
        if doors != (index == 0):
            raise ValueError("Provide ground access only")
    if len(levels) == 2 and set(levels[0]["left"][d - 3 : d - 1]) & {"D", "P"}:
        raise ValueError("Keep the west stair run clear")
    return w, d


def modules():
    for finish, wall in FINISHES.items():
        prefix = "Wall_" + wall + "_"
        yield finish + " Wall", [prefix + "Straight"]
        for shape, window, door in (("Flat", "Casement", "Entry"), ("Round", "Arch", "Portal")):
            suffix = "2" if shape == "Flat" and finish == "Lime" else ""
            yield (
                finish + " " + window,
                [prefix + "Window_Wide_" + shape + suffix, "Window_Wide_" + shape + "1"],
            )
            shutter = "Open" if shape == "Round" else "Closed"
            variant = "Shutters" if shape == "Round" else "Closed"
            yield (
                finish + " " + variant,
                [
                    prefix + "Window_Wide_" + shape + suffix,
                    "Window_Wide_" + shape + "1",
                    f"WindowShutters_Wide_{shape}_{shutter}",
                ],
            )
            trim = "Brick" if finish == "Stone" else "WoodDark"
            yield finish + " " + door, [prefix + "Door_" + shape, f"DoorFrame_{shape}_{trim}"]


def load_parts(archive, names, directory):
    catalog = json.loads((ROOT / "catalog/sources.json").read_text())
    source = next(s["source"] for s in catalog["sources"] if s["id"] == PACK)
    with archive.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != source["sha256"]:
            raise ValueError("Wrong Medieval Village Standard archive")
        with zipfile.ZipFile(stream) as pack:
            for name in sorted(names):
                member = f"glTF/{name}.gltf"
                doc = json.loads(pack.read(member))
                for ref in [*doc["buffers"], *doc["images"]]:
                    path = "glTF/" + ref["uri"]
                    if not (directory / path).exists():
                        pack.extract(path, directory)
                path = pack.extract(member, directory)
                bpy.ops.import_scene.gltf(filepath=path, import_pack_images=True)
                (obj,) = bpy.context.selected_objects
                if obj.type != "MESH":
                    raise ValueError(name)
                yield name, obj


def collection(name, parent):
    child = bpy.data.collections.new(name)
    parent.children.link(child)
    return child


def library(archive, plans, rig):
    with bpy.data.libraries.load(str(rig)) as (_, data):
        data.node_groups = ["Village • 2 m bay"]
    (graph,) = data.node_groups
    recipes = dict(modules())
    for w, d in plans:
        for name in (f"Roof_Front_Brick{2 * w}", f"Roof_RoundTiles_{2 * w}x{2 * d}"):
            recipes[name] = [name]
    for name in (
        "Floor_WoodDark",
        "Floor_Brick",
        "Corner_ExteriorWide_Wood",
        "Stair_Interior_Simple",
        "Stair_Interior_Rails",
        "Prop_Chimney2",
        "Prop_Vine1",
        "Prop_Vine4",
    ):
        recipes[name] = [name]
    with tempfile.TemporaryDirectory() as temp:
        parts = dict(load_parts(archive, {p for row in recipes.values() for p in row}, Path(temp)))
    assets = {}
    for key, names in recipes.items():
        bpy.ops.object.select_all(action="DESELECT")
        for name in names:
            obj = parts[name].copy()
            obj.data = obj.data.copy()
            bpy.context.collection.objects.link(obj)
            obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        if len(names) > 1:
            bpy.ops.object.join()
        assets[key] = obj
    for part in parts.values():
        bpy.data.objects.remove(part, do_unlink=True)
    for name, obj in assets.items():
        obj.name = name
        obj.asset_mark()
        obj.asset_data.author = "Quaternius · CC0"
        obj.asset_data.description = " + ".join(recipes[name])
        obj.asset_data.tags.new("Village")
        if name in graph.nodes:
            graph.nodes[name].inputs["Object"].default_value = obj
    adjustable = bpy.data.objects.new("Adjustable bay", bpy.data.meshes.new("Socket"))
    mod = adjustable.modifiers.new("Facade", "NODES")
    mod.node_group = graph
    mod.properties.inputs.Socket_2.value = "Lime Arch"
    adjustable.asset_mark()
    adjustable.asset_data.tags.new("Village")
    adjustable.asset_data.description = "2 m wall · choose Bay in the Facade modifier"
    assets[adjustable.name] = adjustable
    return assets


def assemble(name, levels, size, assets):
    w, d = size
    scene = bpy.data.scenes.new(name)
    bpy.context.window.scene = scene

    def place(key, x, y, z, turn=0):
        obj = assets[key].copy()
        obj.asset_clear()
        group.objects.link(obj)
        obj.location = (x, y, z)
        obj.rotation_euler.z = turn * math.pi / 2
        return obj

    for level, spec in enumerate(levels):
        z = level * 3
        group = collection(f"{name} · {level + 1} · Deck", scene.collection)
        for i in range(w):
            for j in range(d):
                if level and i == 0 and j in (1, 2):
                    continue
                place(
                    "Floor_WoodDark" if level or spec["finish"] == "Lime" else "Floor_Brick",
                    2 * i + 1 - w,
                    2 * j + 1 - d,
                    z,
                )
        if level:
            place("Stair_Interior_Simple", 1 - w, 2 - d, 0)
            place("Stair_Interior_Rails", 1 - w, 2 - d, 0)
        group = collection(f"{name} · {level + 1} · Envelope", scene.collection)
        for turn, (side, x, y, dx, dy) in enumerate(
            (
                ("front", -w, -d, 1, 0),
                ("right", w, -d, 0, 1),
                ("back", w, d, -1, 0),
                ("left", -w, d, 0, -1),
            )
        ):
            place("Corner_ExteriorWide_Wood", x, y, z, turn)
            for i, code in enumerate(spec[side]):
                bay = place("Adjustable bay", x + (2 * i + 1) * dx, y + (2 * i + 1) * dy, z, turn)
                bay.name = f"{name} {level + 1} {side} {i + 1}"
                mod = bay.modifiers["Facade"]
                mod.properties.inputs.Socket_2.value = spec["finish"] + " " + KINDS[code]
    group = collection(name + " · Roof", scene.collection)
    top = 3 * len(levels)
    place(f"Roof_RoundTiles_{2 * w}x{2 * d}", 0, 0, top)
    for turn, y in ((0, -d), (2, d)):
        place(f"Roof_Front_Brick{2 * w}", 0, y, top, turn)
    place("Prop_Chimney2", w - 1, d - 1.6, top + 0.6)
    return scene


def stage(scene, size):
    w, _d = size
    scene.world = bpy.data.worlds.new("Sky")
    scene.world.color = (0.65, 0.75, 0.9)
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 5
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 800
    scene.render.resolution_y = 840
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.exposure = 0.6
    group = collection(scene.name + " · Review", scene.collection)
    sun = bpy.data.lights.new("Morning", "SUN")
    sun.energy = 3.5
    sun.angle = 0.13
    light = bpy.data.objects.new("Morning", sun)
    group.objects.link(light)
    light.rotation_euler = Vector((-0.5, 0.8, -1)).to_track_quat("-Z", "Y").to_euler()
    camera = bpy.data.objects.new("Street", bpy.data.cameras.new("Street"))
    group.objects.link(camera)
    scene.camera = camera
    camera.location = (w * 4, -w * 6.7, w * 2.35)
    camera.rotation_euler = (Vector((0, 0, w * 1.52)) - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.lens = 47
    bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, -0.018))
    ground = bpy.context.object
    scene.collection.objects.unlink(ground)
    group.objects.link(ground)
    ground.hide_select = True
    mat = bpy.data.materials.new("Clay")
    mat.diffuse_color = (0.25, 0.215, 0.16, 1)
    next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs[
        "Base Color"
    ].default_value = mat.diffuse_color
    ground.data.materials.append(mat)
    bpy.ops.object.select_all(action="DESELECT")
    active = scene.objects[scene.name + " 1 front 1"]
    active.select_set(True)
    bpy.context.view_layer.objects.active = active


def thumbnails(assets):
    # Isolate each module. Keep the master origins at their intended snap points.
    scene = bpy.data.scenes.new("Thumbnails")
    bpy.context.window.scene = scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 2
    scene.world = bpy.data.worlds.new("Softbox")
    scene.world.color = (1, 1, 1)
    scene.render.film_transparent = True
    scene.render.resolution_x = scene.render.resolution_y = 160
    camera = bpy.data.objects.new("Detail", bpy.data.cameras.new("Detail"))
    scene.collection.objects.link(camera)
    scene.camera = camera
    camera.data.type = "ORTHO"
    direction = Vector((0.45, -1, 0.52))
    camera.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
    with tempfile.TemporaryDirectory() as temp:
        scene.render.filepath = str(Path(temp) / "part.png")
        for obj in assets.values():
            scene.collection.objects.link(obj)
            bpy.context.view_layer.update()
            center = sum((Vector(v) for v in obj.bound_box), Vector()) / 8
            camera.location = obj.matrix_world @ center + direction * 18
            camera.data.ortho_scale = obj.dimensions.length * 1.08
            bpy.ops.render.render(write_still=True)
            with bpy.context.temp_override(id=obj):
                bpy.ops.ed.lib_id_load_custom_preview(filepath=scene.render.filepath)
            scene.collection.objects.unlink(obj)
    bpy.data.scenes.remove(scene)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("archive", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--spec", type=Path, default=HERE / "village.json")
    parser.add_argument("--render", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    spec = json.loads(args.spec.read_text())
    rig = ROOT / "assets/authored/village-bay.blend"
    if spec["version"] != 1 or hashlib.sha256(rig.read_bytes()).hexdigest() != spec["rig"]:
        raise ValueError("Check spec version and hydrate the bay rig with Git LFS")
    plans = spec["plans"]
    sizes = {name: dimensions(levels) for name, levels in plans.items()}
    if not sizes or any(
        not name.isascii() or not name.isalnum() or len(name) > 24 or name == "Parts" for name in plans
    ):
        raise ValueError("Use short alphanumeric scene names")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    source = bpy.context.scene
    source.name = "Parts"
    assets = library(args.archive, sizes.values(), rig)
    for i, obj in enumerate(assets.values()):
        display = obj.copy()
        display.asset_clear()
        source.collection.objects.link(display)
        if obj.name in source.collection.objects:
            source.collection.objects.unlink(obj)
        display.location = ((i % 5) * 10, (i // 5) * 16, 0)
    thumbnails(assets)
    args.output.mkdir(parents=True, exist_ok=True)
    scenes = []
    for name, levels in plans.items():
        scene = assemble(name, levels, sizes[name], assets)
        stage(scene, sizes[name])
        scenes.append(scene)
    bpy.context.window.scene = scenes[0]
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            area.spaces.active.region_3d.view_perspective = "CAMERA"
            area.spaces.active.shading.color_type = "TEXTURE"
        if area.type == "PROPERTIES":
            area.spaces.active.context = "MODIFIER"
    bpy.ops.file.pack_all()
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(args.output.resolve() / "Village.blend"), compress=True)
    if args.render:
        for scene in scenes:
            bpy.context.window.scene = scene
            scene.render.filepath = str(args.output.resolve() / (scene.name + ".png"))
            bpy.ops.render.render(write_still=True)
            scene.collection.children[scene.name + " · Roof"].hide_render = True
            span, depth = sizes[scene.name]
            scene.camera.location = (span * 1.1, -depth * 1.4, depth * 3.5 + 5)
            scene.camera.rotation_euler = (
                (Vector((0, 0, 1.5)) - scene.camera.location).to_track_quat("-Z", "Y").to_euler()
            )
            scene.render.filepath = str(args.output.resolve() / (scene.name + "-open.png"))
            bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
