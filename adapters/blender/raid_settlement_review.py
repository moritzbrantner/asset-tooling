"""A picture of every Raid Defense settlement piece, put together as the game does it (docs/raid-settlement.md):

    blender -b --factory-startup -P adapters/blender/raid_settlement_review.py -- <out.png> [pieces|halls] [pixels wide]

It only draws for people; the kit's build does not use it.
"""
import math
import os
import sys

import bpy
from mathutils import Euler, Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import raid_settlement as kit  # noqa: E402
import raid_settlement_shapes as shapes  # noqa: E402

kit.S = shapes
TURNED_OVER = "turned over"


def facts(name):
    return kit.PIECES[name][1]


def tower(kind, level):
    """A tower with what aims on it: (piece, place, pitch in degrees, turned over)."""
    x, y, z = facts(f"{kind}-{level}")["head"]
    _, tilt, forward = facts(f"{kind}-head")["tilt"]
    at = (x, y + tilt, z + forward)
    parts = [(f"{kind}-{level}", (0, 0, 0)), (f"{kind}-head", (x, y, z))]
    if kind == "precision":
        arm, place = facts("precision-bow")["arm"], facts("precision-bow")["bolt"]
        parts += [("precision-bow", at), ("precision-arm", (arm[0], at[1] + arm[1], arm[2])), ("precision-arm", (-arm[0], at[1] + arm[1], arm[2]), 0, TURNED_OVER),
                  ("precision-bolt", (0, at[1] + place[1], 0.2))]
    elif kind == "siege":
        parts += [("siege-arm", at, 18), ("shot-boulder", (0, at[1] - 0.02, -0.42))]
    else:
        parts.append(({"arrow": "arrow-bow", "cannon": "cannon-barrel"}[kind], at, -5 if kind == "cannon" else 0))
    return parts


def stocked(name, stock, count, *more):
    return [(name, (0, 0, 0)), *((stock, tuple(place)) for place in facts(name)["slots"][:count]), *more]


def lineup():
    mill, forge, outpost, gate = facts("sawmill"), facts("workshop"), facts("outpost"), facts("raid-gate")
    rows = [
        [tower("arrow", level) for level in (1, 2, 3)] + [tower("cannon", level) for level in (1, 2, 3)] + [[("arrow-2-hurt", (0, 0, 0))], [("cannon-2-hurt", (0, 0, 0))]],
        [tower("precision", level) for level in (1, 2, 3)] + [tower("siege", level) for level in (1, 2, 3)] + [[("precision-2-hurt", (0, 0, 0))], [("siege-2-hurt", (0, 0, 0))]],
        [stocked("sawmill", "log", 5, ("saw-blade", mill["blade"]), ("saw-log", (mill["bed"][0] - 0.1, mill["bed"][1], 0.1))), stocked("storage", "bundle", 10), [("house", (0, 0, 0))],
         stocked("workshop", "ammunition", 4, ("grindstone", forge["wheel"])), [(name, (0, 0, 0)) for name in ("sawmill-hurt",)], [("storage-hurt", (0, 0, 0))], [("house-hurt", (0, 0, 0))], [("workshop-hurt", (0, 0, 0))]],
        [[("gate", (0, 0, 0)), ("gate-leaf", (-0.3, 0, 0)), ("gate-leaf", (0.3, 0, 0), 0, "turned round")], [("gate-hurt", (0, 0, 0))],
         stocked("outpost", "log", 3, ("flag", (0, outpost["flag"][1] + 0.36, 0))), [("outpost-hurt", (0, 0, 0))],
         [("raid-gate", (0, 0, 0)), *(("flame", tuple(place)) for place in gate["fires"])], [("loot", (0, 0, 0))], [("wild-pine", (0, 0, 0))], [("wild-round", (0, 0, 0))]],
        [stocked("site", "log", 4), [("frame-timber", (0, 0, 0)), ("scaffold", (0, 0, 0))], [("frame-stone", (0, 0, 0)), ("scaffold", (0, 0, 0))], [("outpost-walls", (0, 0, 0))],
         [("ruin-timber", (0, 0, 0))], [("ruin-stone", (0, 0, 0))], [("load", (0, 0.2, 0)), ("ammunition-load", (0, 0.2, 0.45))], [("campfire", (0, 0, 0)), ("flame", (0, 0.04, 0))]],
        [[(name, (0, 0, 0))] for name in kit.ROADS] + [[("shot-arrow", (-0.3, 0.2, 0)), ("shot-bolt", (-0.1, 0.2, 0)), ("shot-ball", (0.12, 0.2, 0)), ("shot-boulder", (0.4, 0.2, 0))], [("flag", (-0.3, 0.4, 0)), ("raid-flag", (0.2, 0.4, 0))]],
    ]
    return rows, 1.45


def halls():
    hall = facts("town-hall")
    return [[stocked("town-hall", "bundle", 6, ("flag", tuple(hall["flag"])), ("campfire", tuple(hall["fire"]))), [("town-hall-hurt", (0, 0, 0))], [("town-hall-ruin", (0, 0, 0))]]], 3.4


def main(out, which="pieces", width="2000"):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    material = kit.material()
    made = {}
    rows, step = halls() if which == "halls" else lineup()
    # glTF's frame to Blender's.
    upright = Matrix.Rotation(math.radians(90), 4, "X")
    for r, row in enumerate(rows):
        for c, parts in enumerate(row):
            for name, place, *how in parts:
                if name not in made:
                    made[name] = kit.build(name, scene.collection, material).data
                    bpy.data.objects.remove(bpy.data.objects[name])
                obj = bpy.data.objects.new(name, made[name])
                scene.collection.objects.link(obj)
                pitch, turned = (how + [0, None])[:2] if how else (0, None)
                turn = Euler((math.radians(pitch), math.pi if turned == "turned round" else 0, math.pi if turned == TURNED_OVER else 0)).to_matrix().to_4x4()
                obj.matrix_world = Matrix.Translation((c * step, -r * step * 1.45, 0)) @ upright @ Matrix.Translation(place) @ turn @ upright.inverted()
    ground = bpy.data.meshes.new("ground")
    ground.from_pydata([(-60, -60, 0), (60, -60, 0), (60, 60, 0), (-60, 60, 0)], [], [(0, 1, 2, 3)])
    grass = bpy.data.materials.new("grass")
    grass.use_nodes = True
    next(n for n in grass.node_tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Base Color"].default_value = (0.2, 0.33, 0.1, 1)
    ground.materials.append(grass)
    scene.collection.objects.link(bpy.data.objects.new("ground", ground))
    light = bpy.data.lights.new("sun", "SUN")
    light.energy, light.angle = 3.0, 0.02
    sun = bpy.data.objects.new("sun", light)
    sun.rotation_euler = (math.radians(42), 0, math.radians(-40))
    scene.collection.objects.link(sun)
    scene.world = bpy.data.worlds.new("sky")
    scene.world.use_nodes = True
    sky = scene.world.node_tree.nodes["Background"]
    sky.inputs[0].default_value, sky.inputs[1].default_value = (0.7, 0.8, 0.95, 1), 0.8
    lens = bpy.data.cameras.new("camera")
    camera = bpy.data.objects.new("camera", lens)
    scene.collection.objects.link(camera)
    scene.camera = camera
    wide, deep = (max(map(len, rows)) - 1) * step, (len(rows) - 1) * step * 1.45
    towards = Vector((0.22, -1, 0.92)).normalized()
    lens.type, lens.ortho_scale = "ORTHO", wide + step * 2.6
    camera.location = Vector((wide / 2, -deep / 2, 0.5)) + towards * 40
    camera.rotation_euler = (-towards).to_track_quat("-Z", "Y").to_euler()
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = int(width)
    scene.render.resolution_y = int(int(width) * (deep * 0.68 + step * 2.9) / lens.ortho_scale)
    scene.view_settings.view_transform = "Standard"
    scene.render.filepath = os.path.abspath(out)
    bpy.ops.render.render(write_still=True)


main(*sys.argv[sys.argv.index("--") + 1:])
