"""Generate editable Shooter gallery studies and placement manifests in the game's kit frame."""

import argparse
import json
import math
import runpy
import sys
from pathlib import Path

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import floorplan
import shooter_arena as kit
import village


def gallery(width):
    if type(width) is not int or width % 2 or not 12 <= width <= 32:
        raise ValueError("Gallery width must be even and between 12 and 32 m")
    plan = floorplan.solve(
        width, 20, run=12, lane=2, margin=0, landing=4, clear=8, rooms=1, sides=("left", "right")
    )
    placements = []
    paths = []

    def cm(x, y, z):
        return [round(100 * k) for k in (x, y, z)]

    def place(key, x, y, z, yaw=0):
        placements.append({"module": "arena." + key, "at": cm(x, y, z), "yaw": yaw})

    half = width // 2
    for x in range(1 - half, half, 2):
        for z in range(-9, 10, 2):
            place("floor", x, 0, z)
        for z in (-8, 8):
            place("walkway", x, 2.6, z)
            place("railing", x, 3, 9.95 if z > 0 else -9.95)
    for flight in plan.flights:
        x = (flight.left + flight.right - width) / 2
        foot = plan.depth / 2 - flight.start
        head = plan.depth / 2 - flight.end
        sign = 1 if foot > 0 else -1
        place("ramp-tall", x, 0, 0, 0 if sign == 1 else 180)
        paths.append(
            [cm(x, 0, 8 * sign), cm(x, 0, foot), cm(x, 3, head), cm(x, 3, -8 * sign), cm(0, 3, -8 * sign)]
        )
        place("support", 2 * sign, 0, 8 * sign)
        place("support", x, 0, -8 * sign)
        place("cover-low", sign * 2, 0, sign * 2, 90)
        place("crate", sign * 2, 0, sign * 3.6)
        place("generator", sign * (half - 3.1), 0, -sign * 3, 90)
        place("cover-low", sign * (half - 3), 3, sign * 6.4)
        for z in (-9, -7, 7, 9):
            place("railing", sign * (half - 0.05), 3, z, 90)
    for z in (-4, 0, 4):
        place("walkway", 0, 2.6, z)
        for x in (-0.95, 0.95):
            for dz in (-1, 1):
                place("railing", x, 3, z + dz, 90)
    paths.extend([[cm(0, h, -8), cm(0, h, 8)] for h in (0, 3)])
    return {
        "schema": 1,
        "kit": kit.RECIPE,
        "units": "cm",
        "up": "Y",
        "placements": placements,
        "routes": paths,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("out", type=Path)
    parser.add_argument("--width", type=int, nargs="+", default=[12, 16])
    parser.add_argument("--render", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    args.out.mkdir(exist_ok=True, parents=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    kit.use_sources(
        runpy.run_path(str(HERE / "combat_robot.py")), runpy.run_path(str(HERE / "kit_common.py"))
    )
    library = {}
    for i, width in enumerate(dict.fromkeys(args.width)):
        name = f"Gallery{width}"
        scene = bpy.context.scene if not i else bpy.data.scenes.new(name)
        scene.name = name
        bpy.context.window.scene = scene
        model = gallery(width)
        (args.out / (name + ".json")).write_text(json.dumps(model, indent=2) + "\n")
        groups = [
            village.collection(name + " · " + label, scene.collection)
            for label in ("Ground", "Upper", "Ramps")
        ]
        for item in model["placements"]:
            key = item["module"]
            x, y, z = item["at"]
            group = groups[2 if key == "arena.ramp-tall" else int(y > 0)]
            if key not in library:
                (obj,) = kit.build(key, group)
                library[key] = obj
            else:
                obj = library[key].copy()
                group.objects.link(obj)
            obj.location = (x / 100, -z / 100, y / 100)
            obj.rotation_euler.z = math.radians(item["yaw"])
            obj["village_asset"] = key
        village.stage(scene, [], active=obj)
        village.frame(scene, [], True)
        if args.render:
            for suffix, overhead in (("", False), ("-plan", True)):
                village.frame(scene, [], overhead)
                scene.render.filepath = str(args.out.resolve() / (name + suffix + ".png"))
                bpy.ops.render.render(write_still=True)
            camera = scene.camera
            camera.data.lens = 21
            scene.render.resolution_x = 1200
            scene.render.resolution_y = 675
            for suffix, position, target in (
                ("-approach", (1 - width / 2, -7.7, 1.65), (3 - width / 2, 4, 3.4)),
                ("-deck", (1.75, -8.25, 4.65), (-0.8, 2, 2.8)),
            ):
                camera.location = position
                camera.rotation_euler = (
                    (Vector(target) - camera.location).to_track_quat("-Z", "Y").to_euler()
                )
                scene.render.filepath = str(args.out.resolve() / (name + suffix + ".png"))
                bpy.ops.render.render(write_still=True)
            scene.render.resolution_x, scene.render.resolution_y = 800, 840
            camera.data.lens = 47
            village.frame(scene, [], True)
    bpy.context.window.scene = bpy.data.scenes[0]
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            area.spaces.active.region_3d.view_distance = 30
            area.spaces.active.region_3d.view_rotation = Vector((-0.5, 0.82, -0.82)).to_track_quat(
                "-Z", "Y"
            )
            area.spaces.active.overlay.show_overlays = False
            area.spaces.active.shading.color_type = "TEXTURE"
    bpy.ops.file.pack_all()
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(args.out.resolve() / "Galleries.blend"), compress=True)


if __name__ == "__main__":
    main()
