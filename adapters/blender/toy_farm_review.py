"""Pictures of the toy farm for people (docs/toy-farm.md), as My Farm's camera sees it; the kit's build does not use this file.

    blender -b --factory-startup -P adapters/blender/toy_farm_review.py -- <out.png> <sheet or piece,piece,...> [pixels wide] [samples]

A sheet is ``animals`` or one of ``SHEETS``. Rendered with Cycles on the processor.
"""
import math
import os
import sys

import bpy
from mathutils import Euler, Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import farm_structures  # noqa: E402
import raid_settlement_shapes  # noqa: E402
import toy_farm as kit  # noqa: E402
import toy_farm_goods as goods  # noqa: E402

kit.bind(raid_settlement_shapes, goods, farm_structures)
fact = lambda name, key: (kit.PIECES.get(name) or goods.PIECES[name])[1][key]


def barn(tier):
    a, b = fact(f"barn-{tier}", "doors")
    return [(f"barn-{tier}", (0, 0, 0)), ("barn-door", tuple(a), -100), ("barn-door", (b[0], b[1], b[2]), 180 + 60)]


def car(name):
    return [(name, (0, 0, 0)), *(("car-wheel", tuple(at), 0 if at[2] > 0 else 180) for at in fact(name, "wheels"))]


def shop():
    return [("farm-shop", (0, 0, 0)), *((("crate", tuple(at)) for at in fact("farm-shop", "slots")[:3])), *((item, (at[0] + dx, at[1] + 0.03, at[2])) for item, at in zip(("item-carrot", "item-tomato", "item-potato"), fact("farm-shop", "slots")) for dx in (-0.055, 0.06)),
            *((item, tuple(at)) for item, at in zip(("item-bread", "item-milk"), fact("farm-shop", "slots")[3:]))]


SHEETS = {
    "farm": (3.6, [[[("farmhouse", (0, 0, 0))], [("silo", (0, 0, 0)), *(("silo-bin", tuple(p)) for p in kit.STRUCTURES["silo"][1]["bins"])], barn(0), barn(1), barn(2), barn(3)],
                   [[("chicken-coop", (0, 0, 0)), *(("item-egg", (x, y - 0.03, z)) for x, y, z in kit.COOP_NESTS)], [("cow-pasture", (0, 0, 0)), *(("milk-churn", tuple(p)) for p in fact("cow-pasture", "churns"))], shop(),
                    [("feed-mill", (-0.8, 0, 0)), ("feed-mill-sails", (-0.8, 0.94, 0.36)), ("item-chicken_feed", (-0.5, 0, 0.42)), ("delivery-board", (0.8, 0, 0)), *(("note", (x + 0.8, y, z)) for x, y, z in fact("delivery-board", "notes"))],
                    [("tool-shed", (-0.8, 0, 0)), ("farm-gate", (0.8, 0, 0))], [("pond", (0, 0, 0))]]]),
    "nature": (1.5, [[[(name, (0, 0, 0))] for name in ("tree-round", "tree-apple", "tree-poplar", "tree-pine", "well", "scarecrow", "sunflowers", "hay-roll")],
                     [[(name, (0, 0, 0))] for name in ("bush", "bush-roses", "flowers-daisy", "flowers-tulip", "grass-tuft", "rocks", "rail-fence", "path")], [car(name) for name in ("car-red", "car-yellow", "car-pickup", "car-van")] + [[("heart", (0, 0.3, 0))], [("puff", (0, 0.3, 0))]]]),
    "crops": (1.1, [[[(f"crop-{crop}-{stage}", (0, 0, 0))] for stage in ("early", "mature", "ready")] for crop in ("soybean", "carrot", "potato", "tomato")]),
    "goods": (0.42, [[[(f"item-{name}", (0, 0, 0))] for name in row] for row in (("wheat", "corn", "soybean", "carrot", "potato", "tomato"), ("chicken_feed", "cow_feed", "egg", "milk", "bread", "corn_bread"), ("potato_bread", "carrot_cake", "tomato_tart", "coin", "star"))]
              + [[[(name, (0, 0.05, 0))] for name in ("tool-mixing_bowl", "tool-oven_mitt", "tool-feed_bucket", "tool-collection_pail", "basket", "crate")], [[(name, (0, 0.36 if "hoe" in name else 0.1, 0))] for name in ("tool-hoe", "tool-sickle", "tool-wrench", "seed-pouch", "tray")]]),
    "home": (2.2, [[[(name, (0, 0, 0))] for name in ("home-bed", "home-table", "home-chair", "home-sofa", "home-rug")], [[(name, (0, 0, 0))] for name in ("home-plant", "home-cabinet", "home-lamp", "home-kitchen_counter", "home-oven")],
                   [[("home-oven-locked", (0, 0, 0))], [("home-door", (-0.3, 0, 0)), ("home-door-frame", (0, 0, 0))], [("home-wall-living", (-0.64, 0, 0)), ("home-wall-kitchen", (0, 0, 0)), ("home-wall-bedroom", (0.64, 0, 0)), ("home-window", (0, 1.15, 0)), ("home-picture", (0.64, 1.15, 0))],
                    [("home-floor-wood", (-0.64, 0.05, 0)), ("home-floor-tile", (0, 0.05, 0)), ("home-floor-carpet", (0.64, 0.05, 0))], [("home-stairs", (0, 0, 0))]]]),
}


def animals(scene):
    """Every look of every animal from three sides, each at its own scale, and beside it the wireframe."""
    import json
    from types import SimpleNamespace
    import animal_behaviours, animal_birds, animal_clips, animal_rig, toy_animals
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "animal-gaits.json"), encoding="utf8") as file:
        toy_animals.bind(SimpleNamespace(rig=animal_rig, clips=animal_clips, behaviours=animal_behaviours, birds=animal_birds), json.load(file))
    plain, lines = (bpy.data.materials.new(name) for name in ("plain", "lines"))
    for mat, colour in ((plain, (0.55, 0.57, 0.6, 1)), (lines, (0.05, 0.05, 0.06, 1))):
        mat.use_nodes = True
        next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = colour
    rows = []
    for name, scale in (("cow", 1.0), ("calf", 1.15), ("dog", 2.0), ("cat", 2.7), ("hen", 2.7), ("chick", 10.0)):
        toy_animals.make(name, ["Idle"])
        root = bpy.data.objects[f"toy.{name}"]
        armature = root.children[0]
        row = []
        for obj in [child for child in armature.children if child.type == "MESH"]:
            print(f"{obj.name}: {len(obj.data.polygons)} faces")
            mesh = obj.data
            bpy.data.objects.remove(obj)
            row += [(mesh, yaw, scale) for yaw in (0, 65, 200)]
        grey = row[0][0].copy()
        grey.materials.clear()
        grey.materials.append(plain)
        row.insert(3, (grey, 0, scale))
        rows.append(row)
        bpy.data.objects.remove(armature)
        bpy.data.objects.remove(root)
    step = 1.75
    for r, row in enumerate(rows):
        for c, (mesh, yaw, scale) in enumerate(row):
            for wire in ((False, True) if mesh.materials[0] == plain else (False,)):
                obj = bpy.data.objects.new("animal", mesh.copy() if wire else mesh)
                scene.collection.objects.link(obj)
                if wire:
                    obj.data.materials.clear()
                    obj.data.materials.append(lines)
                    net = obj.modifiers.new("net", "WIREFRAME")
                    net.thickness, net.offset = 0.008 / scale, 1.0
                x, z = c * step * 0.7071 + r * step * 0.95, -c * step * 0.7071 + r * step * 0.95
                obj.matrix_world = Matrix.Translation((x, -z, 0)) @ Matrix.Rotation(math.radians(yaw - 90), 4, "Z") @ Matrix.Scale(scale, 4)
    return step, rows


def main(out, what="farm", width="1800", samples="24"):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    material = kit.material()
    step, rows = animals(scene) if what == "animals" else SHEETS[what] if what in SHEETS else (3.0, [[[(name, (0, 0, 0))] for name in what.split(",")]])
    made, upright = {}, Matrix.Rotation(math.radians(90), 4, "X")
    for r, row in enumerate(rows if what != "animals" else []):
        for c, parts in enumerate(row):
            for name, place, *turned in parts:
                if name not in made:
                    obj = kit.build(name, scene.collection, material, 24)
                    made[name] = obj.data
                    bpy.data.objects.remove(obj)
                    print(f"{name}: {len(made[name].polygons)} triangles")
                obj = bpy.data.objects.new(name, made[name])
                scene.collection.objects.link(obj)
                turn = Euler((0, math.radians(turned[0] if turned else 0), 0)).to_matrix().to_4x4()
                # Rows and columns run across the picture of a camera that looks from +X +Z.
                x, z = c * step * 0.7071 + r * step * 0.95, -c * step * 0.7071 + r * step * 0.95
                obj.matrix_world = upright @ Matrix.Translation((x + place[0], place[1], z + place[2])) @ turn @ upright.inverted()
    print("all", sum(len(mesh.polygons) for mesh in made.values()))
    ground = bpy.data.meshes.new("ground")
    ground.from_pydata([(-30, -30, -0.012), (40, -40, -0.012), (40, 30, -0.012), (-30, 40, -0.012)], [], [(0, 1, 2, 3)])
    grass = bpy.data.materials.new("grass")
    grass.use_nodes = True
    next(n for n in grass.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (0.24, 0.42, 0.12, 1)
    ground.materials.append(grass)
    scene.collection.objects.link(bpy.data.objects.new("ground", ground))
    light = bpy.data.lights.new("sun", "SUN")
    light.energy, light.angle = 3.2, 0.03
    sun = bpy.data.objects.new("sun", light)
    sun.rotation_euler = Vector((7, -6, 12)).to_track_quat("Z", "Y").to_euler()
    scene.collection.objects.link(sun)
    scene.world = bpy.data.worlds.new("sky")
    scene.world.use_nodes = True
    sky = next(n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND")
    sky.inputs[0].default_value, sky.inputs[1].default_value = (0.75, 0.85, 0.95, 1), 0.85
    lens = bpy.data.cameras.new("camera")
    camera = bpy.data.objects.new("camera", lens)
    scene.collection.objects.link(camera)
    scene.camera = camera
    columns, lines = max(map(len, rows)) - 1, len(rows) - 1
    middle = Vector((columns * step * 0.3536 + lines * step * 0.475, columns * step * 0.3536 - lines * step * 0.475, 0.4 * min(1.0, step / 2)))
    towards = Vector((1, -1, 1)).normalized()
    lens.type, lens.ortho_scale, lens.sensor_fit = "ORTHO", (columns + 1.05) * step, "HORIZONTAL"
    camera.location = middle + towards * 60
    camera.rotation_euler = towards.to_track_quat("Z", "Y").to_euler()
    scene.render.engine = "CYCLES"
    scene.cycles.device, scene.cycles.samples, scene.cycles.use_denoising = "CPU", int(samples), False
    scene.render.threads_mode, scene.render.threads = "FIXED", 8
    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(int(width) * (lines * step * 0.95 * 1.4142 * 0.5774 + step * (1.5 if what in ("animals", "nature") else 1.15)) / lens.ortho_scale)
    scene.view_settings.view_transform = "Standard"
    scene.render.filepath = os.path.abspath(out)
    bpy.ops.render.render(write_still=True)


main(*sys.argv[sys.argv.index("--") + 1:])
