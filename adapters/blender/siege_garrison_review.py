"""Review images of the Siege garrison kit (docs/siege-garrison.md#review), straight from its recipe:

    <blender> -b --factory-startup -P adapters/blender/siege_garrison_review.py -- <out dir> [view ...]

Views: ``people`` (every figure from before, beside and behind, whole and hurt), ``clips-<figure>`` (moments of every
clip), ``gear`` (the engine, covers and timber), ``wall`` (a garrison on a stretch of wall), ``camp`` (crews at work behind
mantlets) and ``far`` (both from 60 m, as the game sees them). Nothing here is part of a release.
"""
import math
import os
import runpy
import sys

import bpy
from mathutils import Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))


class Inputs(dict):
    def load_source(self, name):
        return runpy.run_path(os.path.join(HERE, {"common": "kit_common.py", "atlas": "siege_garrison_atlas.py", "figures": "wasteland_kit.py", "painting": "wasteland_atlas.py"}[name]))


KIT = runpy.run_path(os.path.join(HERE, "siege_garrison.py"))
C, F = KIT["C"], KIT["F"]


class Stage:
    def __init__(self):
        bpy.ops.object.select_all(action="SELECT")
        bpy.ops.object.delete(use_global=False)
        atlas = KIT["load"](Inputs())
        colour, packed = atlas["paint"]()
        self.images = [C["make_image"]("siege-garrison-colour", colour, True), C["make_image"]("siege-garrison-packed", packed, False)]
        scene = bpy.context.scene
        self.collection = scene.collection
        self.known = {}
        self.plain = {}
        bpy.ops.mesh.primitive_plane_add(size=600)
        self.ground = bpy.context.object
        self.ground.data.materials.append(self.paint((0.10, 0.13, 0.045)))
        sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
        sun.data.energy, sun.data.angle, sun.data.color = 4.2, 0.01, (1, 0.93, 0.82)
        sun.rotation_euler = (math.radians(52), 0, math.radians(-42))
        self.collection.objects.link(sun)
        world = scene.world or bpy.data.worlds.new("sky")
        scene.world = world
        world.use_nodes = True
        world.node_tree.nodes["Background"].inputs[0].default_value = (0.45, 0.60, 0.85, 1)
        world.node_tree.nodes["Background"].inputs[1].default_value = 0.75
        self.camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
        self.camera.data.sensor_fit = "VERTICAL"
        self.camera.data.angle = math.radians(45)
        self.collection.objects.link(self.camera)
        scene.camera = self.camera
        scene.render.engine, scene.cycles.device, scene.cycles.use_denoising = "CYCLES", "CPU", True
        scene.cycles.samples, scene.cycles.max_bounces = int(os.environ.get("SIEGE_REVIEW_SAMPLES", 16)), 2
        scene.view_settings.view_transform, scene.view_settings.look = "AgX", "AgX - Medium High Contrast"
        scene.render.image_settings.file_format, scene.render.image_settings.quality = "JPEG", 88
        self.placed = []

    def paint(self, colour):
        if colour not in self.plain:
            made = bpy.data.materials.new("plain")
            made.use_nodes = True
            shader = made.node_tree.nodes["Principled BSDF"]
            shader.inputs["Base Color"].default_value, shader.inputs["Roughness"].default_value = (*colour, 1), 1
            self.plain[colour] = made
        return self.plain[colour]

    def clear(self):
        for obj in self.placed:
            bpy.data.objects.remove(obj)
        self.placed = []

    def box(self, middle, size, colour=(0.42, 0.37, 0.27)):
        """A plain solid in glTF axes."""
        bpy.ops.mesh.primitive_cube_add(size=1, location=C["to_blender"](middle))
        obj = bpy.context.object
        obj.scale = (size[0], size[2], size[1])
        obj.data.materials.append(self.paint(colour))
        self.placed.append(obj)

    def put(self, piece, at, yaw=0.0, clip=None, share=0.0, show=(), level=0, stretch=(1, 1, 1)):
        """A piece at ``at`` (glTF axes), turned so that its +X looks along ``yaw`` degrees from +X towards +Z."""
        key = (piece, level)
        if key not in self.known:
            root, made, _ = KIT["build"](piece, self.collection, level, self.images)
            nodes = {name: (obj.data, obj.parent.name if obj.parent and obj.parent != root else None, obj.location.copy()) for name, obj in made.items()}
            names = {obj.name: name for name, obj in made.items()}
            self.known[key] = {name: (data, names.get(parent), place) for name, (data, parent, place) in nodes.items()}
            for obj in [*made.values(), root]:
                bpy.data.objects.remove(obj)
        root = bpy.data.objects.new("root", None)
        self.collection.objects.link(root)
        root.location = C["to_blender"](Vector(at))
        root.rotation_euler = (0, 0, -math.radians(yaw))
        root.scale = (stretch[0], stretch[2], stretch[1])
        self.placed.append(root)
        pose = self.moment(clip, share) if clip else {}
        made = {}
        for name, (data, parent, place) in self.known[key].items():
            if name in KIT["SHOWN"] and name not in show:
                continue
            obj = bpy.data.objects.new(name, data)
            self.collection.objects.link(obj)
            obj.parent = made.get(parent, root)
            obj.location = place
            obj.rotation_mode = "QUATERNION"
            if name in pose:
                obj.rotation_quaternion = pose[name]
            if name == "hips" and clip:
                obj.location = place + Vector(C["to_blender"](pose["root"]))
            made[name] = obj
            self.placed.append(obj)

    def moment(self, clip, share):
        _, _, frames = KIT["CLIPS"][clip]
        before = [frame for frame in frames if frame[0] <= share][-1]
        after = next((frame for frame in frames if frame[0] > share), before)
        part = 0 if after is before else (share - before[0]) / (after[0] - before[0])
        pose = {name: F["turned"](before[1].get(name, (0, 0, 0))).slerp(F["turned"](after[1].get(name, (0, 0, 0))), part) for name in KIT["LIMBS"]}
        roots = [Vector(frame[1].get("root", (0, 0, 0))) for frame in (before, after)]
        pose["root"] = roots[0].lerp(roots[1], part)
        return pose

    def look(self, eye, target, size, path, angle=45):
        self.camera.data.angle = math.radians(angle)
        eye, target = C["to_blender"](Vector(eye)), C["to_blender"](Vector(target))
        self.camera.location = eye
        self.camera.rotation_euler = (target - eye).to_track_quat("-Z", "Y").to_euler()
        render = bpy.context.scene.render
        render.resolution_x, render.resolution_y, render.filepath = *size, path
        bpy.ops.render.render(write_still=True)


PEOPLE = list(KIT["PEOPLE"])


def people(s, out):
    for row, who in enumerate(PEOPLE):
        for column, yaw in enumerate((90, 135, 0, -90)):
            s.put(f"person.{who}", (column * 1.1 + row * 5.0, 0, 0), yaw)
        s.put(f"person.{who}", (4 * 1.1 - 1.1 + row * 5.0, 0, 1.6), 120, show=("hurt.head", "hurt.arm"))
        s.put(f"person.{who}", (row * 5.0, 0, 1.6), 100, level=1)
    s.look((11.5, 4.5, 19), (11.5, 0.7, 0.4), (2000, 560), out, 21)


def clips(who):
    def view(s, out):
        s.ground.location.z = 0
        for index, name in enumerate(KIT["CLIPS"]):
            for step, share in enumerate((0, 0.35, 0.6)):
                x, z = (index % 5) * 5.4 + step * 1.5, (index // 5) * 3.6
                show = {"draw": ("nock",), "carry": ("timber",)}.get(name, ())
                lift = 1.2 if name == "fall" else 0
                s.put(f"person.{who}", (x, lift, z), 40, clip=name, share=share, show=show)
        s.look((12.4, 13, 24), (12.4, 0.3, 4.2), (2000, 1000), out, 27)
    return view


def gear(s, out):
    x = 0.0
    for name, wide in (("thrower", 3.0), ("thrower.wreck", 3.0), ("mantlet.whole", 2.6), ("mantlet.pierced", 2.6), ("barricade", 3.6), ("prop", 2.6)):
        x += wide / 2 + 0.3
        if name == "thrower":
            s.put("thrower.base", (x, 0, 0), 60)
            s.put("thrower.stock", (x, 0, 0), 60)
            s.put("bolt", (x + 0.05, 1.25, 0.12), 60)
        else:
            s.put(name, (x, {"thrower.wreck": 0.6, "mantlet": 0.95}.get(name, 0.95 if name.startswith("mantlet") else 0), 0), 60)
        x += wide / 2
    for i in range(1, 5):
        s.put(f"hides.{i}", (i * 4.4 - 1.5, 0, -7), 60)
    s.put("timber", (0.5, 0, 5), 30)
    s.put("rock", (0.0, 0.3, 3.6), 0, stretch=(0.3, 0.3, 0.3))
    s.put("arrow", (0.6, 0.4, 3.2), 0)
    s.put("bolt", (0.6, 0.4, 3.8), 0)
    s.look((9.5, 10, 20), (9.5, 0.6, -1.5), (2000, 1000), out, 25)


def stretch_of_wall(s, x0=0.0, z=0.0):
    """Eighteen metres of a wall 6 m high whose outside looks to +Z, with its garrison."""
    top = 5.4
    s.box((x0 + 9, top / 2, z - 0.9), (18, top, 1.8))
    for i in range(8):
        s.box((x0 + 0.6 + 2.4 * i, top + 0.6, z - 0.3), (1.2, 1.2, 0.6))
    doing = [("archer", "draw", 1, ("nock",)), ("archer", "duck", 0, ()), ("guard", "watch", 0, ()), ("archer", "loose", 0.3, ()), ("archer", "draw", 0.2, ("nock",)),
             ("guard", "carry", 0.2, ("timber",)), ("archer", "watch", 0.5, ("hurt.head", "hurt.arm")), ("guard", "work", 0.55, ()), ("archer", "reel", 0, ("hurt.head",)), ("archer", "lie", 0, ("hurt.head",)), ("archer", "yield", 0.2, ())]
    for i, (who, clip, share, show) in enumerate(doing):
        s.put(f"person.{who}", (x0 + 1.3 + 1.5 * i, top, z - 1.05), 90 if clip != "carry" else 0, clip=clip, share=share, show=show)
    s.put("person.archer", (x0 + 12, 2.6, z + 1.3), 80, clip="fall", share=0.2)
    # A tower's deck with its engine.
    s.box((x0 + 21, 3.6, z - 0.6), (5.4, 7.2, 5.4))
    for dx in (-2.4, 0, 2.4):
        for dz in (-2.4, 2.4):
            s.box((x0 + 21 + dx, 7.7, z - 0.6 + dz), (0.9, 1.0, 0.5))
    s.put("thrower.base", (x0 + 21, 7.2, z - 0.6), 80)
    s.put("thrower.stock", (x0 + 21, 7.2, z - 0.6), 80)
    s.put("bolt", (x0 + 21, 8.45, z - 0.5), 80)
    for dx, clip in ((-1.3, "wind"), (1.3, "watch"), (-1.4, "watch")):
        s.put("person.gunner", (x0 + 21 + dx, 7.2, z - 1.8 - (dx < -1.35)), 90, clip=clip, share=0.4)


def crews(s, x0=0.0, z=0.0):
    """A crew behind mantlets, and the ram's under its hides, heading for -Z."""
    for x, dz in ((-2.3, -2), (2.3, -2), (-4.6, -1.6), (4.6, -1.6)):
        s.put("mantlet.whole", (x0 + x, 0.95, z + dz), -90)
    for i, (x, dz, clip, yaw) in enumerate(((2.1, 2.6, "wind", 180), (-2.1, 2.6, "wind", 0), (2.1, 3.8, "wind", 180), (-2.1, 3.8, "wind", 0), (2.6, -0.6, "work", 180), (-2.9, -0.4, "watch", -90))):
        s.put(f"person.crew-{1 + i % 2}", (x0 + x, 0, z + dz), yaw, clip=clip, share=0.2 * i % 1, show=("hurt.head", "hurt.arm") if i == 3 else ())
    s.put("hides.2", (x0 + 11, 0, z), -90)
    for i in range(8):
        s.put(f"person.crew-{1 + i % 2}", (x0 + 11 + (0.72 if i % 2 else -0.72), 0, z - 2 + 1.35 * (i // 2)), -90, clip="push" if i < 6 else "heave", share=(0.13 * i) % 1)


def wall(s, out):
    stretch_of_wall(s)
    s.look((9, 13, 20), (11.5, 5.4, -1), (2000, 900), out, 30)


def camp(s, out):
    crews(s)
    s.look((-3, 9, 15), (4, 0.5, 0.5), (2000, 900), out, 28)


def far(s, out):
    stretch_of_wall(s, -12, -18)
    crews(s, -6, 14)
    s.look((8, 36, 58), (0, 2, -2), (1600, 900), out)


VIEWS = {"people": people, **{f"clips-{who}": clips(who) for who in PEOPLE}, "gear": gear, "wall": wall, "camp": camp, "far": far}

if __name__ == "__main__":
    arguments = sys.argv[sys.argv.index("--") + 1:]
    os.makedirs(arguments[0], exist_ok=True)
    stage = Stage()
    for name in arguments[1:] or VIEWS:
        VIEWS[name](stage, os.path.abspath(os.path.join(arguments[0], f"{name}.jpg")))
        stage.clear()
