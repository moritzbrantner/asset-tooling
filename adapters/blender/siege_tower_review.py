"""Review images of the Siege tower kit (docs/siege-tower.md), straight from its recipe:

    <blender> -b --factory-startup -P adapters/blender/siege_tower_review.py -- <out dir> [view ...]

Views: ``party`` (the stormer from all sides and moments of every clip), ``parts`` (every piece), ``states`` (the tower
whole, with one to three layers of hides, holed, staved and burnt), ``bridge`` (down on a wall with the party on it),
``toppling`` and ``far`` (the tower on its way from 60 m, as the game sees it). Nothing here is part of a release.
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
        return runpy.run_path(os.path.join(HERE, {"common": "kit_common.py", "atlas": "siege_tower_atlas.py", "garrison": "siege_garrison_atlas.py", "people": "siege_garrison.py", "figures": "wasteland_kit.py", "painting": "wasteland_atlas.py"}[name]))


KIT = runpy.run_path(os.path.join(HERE, "siege_tower.py"))
C, F, K = KIT["C"], KIT["F"], KIT["K"]


class Stage:
    def __init__(self):
        bpy.ops.object.select_all(action="SELECT")
        bpy.ops.object.delete(use_global=False)
        atlas = KIT["load"](Inputs())
        colour, packed = atlas["paint"]()
        self.images = [C["make_image"]("siege-tower-colour", colour, True), C["make_image"]("siege-tower-packed", packed, False)]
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

    def put(self, piece, at, yaw=0.0, clip=None, share=0.0, show=(), level=0, stretch=(1, 1, 1), tilt=None):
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
        if tilt:
            root.matrix_world = tilt @ Matrix.LocRotScale(root.location, root.rotation_euler, root.scale)
        made = {}
        for name, (data, parent, place) in self.known[key].items():
            if name in K["SHOWN"] and name not in show:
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
        _, _, frames = {**K["CLIPS"], **KIT["CLIPS"]}[clip]
        before = [frame for frame in frames if frame[0] <= share][-1]
        after = next((frame for frame in frames if frame[0] > share), before)
        part = 0 if after is before else (share - before[0]) / (after[0] - before[0])
        pose = {name: F["turned"](before[1].get(name, (0, 0, 0))).slerp(F["turned"](after[1].get(name, (0, 0, 0))), part) for name in K["LIMBS"]}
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


WHO = "person.stormer"
BASE = KIT["DECK"]


def party(s, out):
    for column, yaw in enumerate((90, 135, 0, -90)):
        s.put(WHO, (column * 1.2, 0, 0), yaw)
    s.put(WHO, (5.0, 0, 0), 120, show=("hurt.head", "hurt.arm"))
    s.put(WHO, (6.2, 0, 0), 100, level=1)
    for index, name in enumerate(("climb", "cross", "fight", "push", "watch", "fall", "lie", "yield")):
        for step, share in enumerate((0, 0.45, 0.65)):
            s.put(WHO, ((index % 4) * 4.6 + step * 1.35, 0.9 if name == "fall" else 0, 3.4 + 3.2 * (index // 4)), 40, clip=name, share=share)
    s.look((8.4, 12, 24), (8.4, 0.4, 3.4), (2000, 1000), out, 27)


def tower(s, at, yaw=0.0, height=6.6, states=("whole",) * 3, hides=0, burnt=False, bridge=None, tilt=None):
    """A tower put together as a game does it. ``bridge`` is how far it is let down, in degrees from upright."""
    x, y, z = at
    put = lambda piece, up=0.0, stretch=1.0: s.put(piece, (x, y + up, z), yaw, stretch=(1, stretch, 1), tilt=tilt)
    put("tower.base")
    turn = math.radians(yaw)
    ahead, right = Vector((math.cos(turn), 0, math.sin(turn))), Vector((-math.sin(turn), 0, math.cos(turn)))
    for a in (-KIT["AXLES"], KIT["AXLES"]):
        for b in (-KIT["TRACK"], KIT["TRACK"]):
            s.put("tower.wheel", Vector((x, y + KIT["WHEEL"], z)) + ahead * a + right * b, yaw, tilt=tilt)
    tall = (height - BASE) / 3
    for i, state in enumerate(states):
        put(f"tower.storey-{state}", BASE + tall * i, tall)
        if hides and state in ("whole", "holed"):
            put(f"tower.hides-{hides}", BASE + tall * i, tall)
    if hides:
        put(f"tower.curtain-{hides}")
    put("tower.top-burnt" if burnt else "tower.top-whole", height)
    if bridge is not None:
        hinge = Vector((x, y + height, z)) + ahead * 2.2
        axis = Vector(C["to_blender"](right))
        about = Matrix.Translation(C["to_blender"](hinge)) @ Matrix.Rotation(math.radians(bridge - 90) * -1, 4, axis) @ Matrix.Translation(-Vector(C["to_blender"](hinge)))
        s.put("tower.bridge", hinge, yaw, tilt=(tilt @ about) if tilt else about)
    return tall


def parts(s, out):
    names = [name for name in KIT["PIECES"] if name != WHO]
    for i, name in enumerate(names):
        lift = {"tower.wheel": 0.5, "arrow.fire": 0.6, "pot": 0.2, "tower.bridge": 0.2}.get(name, 0)
        s.put(name, ((i % 6) * 6.6 - (1.5 if name == "tower.bridge" else 0), lift, (i // 6) * 7.0), -50)
    s.look((16, 27, 40), (16, 0.3, 7), (2000, 1100), out, 32)


def states(s, out):
    for i, (kind, hides, burnt) in enumerate(((("whole",) * 3, 0, False), (("whole",) * 3, 1, False), (("whole",) * 3, 3, False), (("holed", "whole", "holed"), 2, False), (("whole", "staved", "holed"), 0, False), (("burnt",) * 3, 0, True))):
        tower(s, (i * 7.4, 0, 0), 55, states=kind, hides=hides, burnt=burnt, bridge=0 if not burnt else 70)
    s.look((18.5, 13, 42), (18.5, 3.7, 0), (2200, 760), out, 21)


def behind(s, out):
    tower(s, (0, 0, 0), -125, hides=2, bridge=0)
    tower(s, (9, 0, 0), -125, hides=0, bridge=0)
    s.look((4, 11, 22), (4.2, 3.2, 0), (1800, 900), out, 30)


def wall_before(s, x):
    """A wall 6 m high across the tower's way, its outside at ``x``."""
    s.box((x + 0.9, 2.7, 0), (1.8, 5.4, 26))
    for i in range(11):
        if i not in (5,):
            s.box((x + 0.3, 6.0, -12.5 + 2.5 * i), (0.6, 1.2, 1.25))


def pushers(s, x=0.0, count=8):
    for i in range(count):
        side = -1 if i % 2 else 1
        s.put(WHO, (x - 3.1 if i < 4 else x - 1.6 + 1.2 * (i // 2 - 1), 0, side * (0.5 + 0.8 * (i // 2)) if i < 4 else side * 2.05), 0, clip="push", share=(0.23 * i) % 1)


def bridge_down(s, out):
    wall_before(s, 3.8)
    tower(s, (0, 0, 0), 0, height=6.6, hides=2, bridge=92)
    for i, (x, y, z, clip) in enumerate(((5.6, 5.4, 0.4, "fight"), (5.5, 5.4, -1.6, "fight"), (4.4, 6.5, -0.5, "cross"), (3.4, 6.55, 0.5, "cross"), (2.5, 6.6, -0.5, "cross"), (0.6, 6.6, 0.6, "watch"), (-0.6, 6.6, -0.7, "watch"))):
        s.put(WHO, (x, y, z), 0 if i else 60, clip=clip, share=0.2 * i % 1)
    s.put("pot", (4.0, 8.4, 2.6))
    s.put("arrow.fire", (3.0, 5.6, 5.0), 200)
    s.look((-7, 13, 15), (2.0, 4.4, 0), (1800, 1000), out, 32)


def toppling(s, out):
    lean = Matrix.Translation((0, 1.7, 0)) @ Matrix.Rotation(math.radians(-38), 4, "X") @ Matrix.Translation((0, -1.7, 0))
    tower(s, (0, 0, 0), 0, height=8.4, states=("staved", "holed", "whole"), hides=1, bridge=0, tilt=lean)
    for x, y, z in ((1, 5.5, 4.5), (-0.6, 3.6, 5.6)):
        s.put(WHO, (x, y, z), 70, clip="fall", share=0.3)
    s.look((15, 9, 24), (0, 3.6, 0.5), (1600, 900), out, 32)


def far(s, out):
    wall_before(s, 22)
    tower(s, (0, 0, 0), 0, hides=2, bridge=0)
    pushers(s)
    for i in range(5):
        s.put("arrow.fire", (6 + 3 * i, 7.5 - 0.2 * i, -1 + 0.8 * i), 184)
    s.look((-26, 34, 46), (7, 2.5, 0), (1600, 900), out, 28)


VIEWS = {"party": party, "parts": parts, "states": states, "behind": behind, "bridge": bridge_down, "toppling": toppling, "far": far}

if __name__ == "__main__":
    arguments = sys.argv[sys.argv.index("--") + 1:]
    os.makedirs(arguments[0], exist_ok=True)
    stage = Stage()
    for name in arguments[1:] or VIEWS:
        VIEWS[name](stage, os.path.abspath(os.path.join(arguments[0], f"{name}.jpg")))
        stage.clear()
