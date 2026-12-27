"""Review images of the Shade workshop kit (docs/shade-workshop.md#review), from the recipe's own GLB (before the KTX2 pass):

    <blender> -b --factory-startup -P adapters/blender/shade_workshop_review.py -- <workshop.glb> <out dir> [view ...]

Views: ``pieces-<group>`` (every piece of a group), ``figure`` (the lay figure's poses in the room and flattened on the
wall), ``room`` (a room as the game lays it out, from its camera, lit by the kit's lamp alone) and ``wall`` (the same,
square to the wall, where the shadow-player is), and ``works-<kind>`` (a lamp that moves by itself: ``trolley``, ``hoist``,
``pendulum``, ``lantern``), and ``moves-<carrier>-<moment>`` (what carries a cast in front of a still lamp, at three
moments of its way: ``cart``, ``hoist``, ``swing``, ``table``). Reads the normal maps in object space, as render-engine does. The lamp's
flame is this script's: the kit draws none. Nothing here is part of a release.
"""
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

AXES = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
GROUPS = {
    "cast": [("steps", 0, 0), ("arch", 2.6, 0), ("hand", 5.0, 0), ("drum", 6.9, 0), ("amphora", 7.7, 0.3), ("dress.mask", 8.35, 0), ("dress.shelf", 9.3, 0), ("frieze", 11.3, 0), ("wing", 13.1, 0)],
    "wood": [("crate", 0, 0), ("door.frame", 1.6, 0), ("window.frame", 2.7, 0), ("window.leaf", 4.15, 0), ("dress.tools", 5.3, 0), ("ledge.bracket", 6.0, 0), ("floor.board.0", 7.5, 0.6), ("floor.board.1", 7.5, 0.3), ("floor.board.2", 7.5, 0), ("floor.board.3", 7.5, -0.3)],
    "metal": [("lamp.stand", 0, 0), ("lamp.low", 0.55, 0), ("lamp.lantern", 1.0, 0), ("lamp.head", 1.5, 0), ("crank", 2.05, 0), ("window.pull", 2.55, 0), ("lamp.pole", 2.9, 0), ("rail.bar", 3.05, 0), ("rail.hanger", 4.2, 0), ("turntable", 5.6, 0)],
    "works": [("clockwork", 0, 0), ("clockwork.key", 0.45, 0), ("trolley.lamp", 1.05, 0), ("rail.stop", 1.5, 0), ("hoist.pulley", 1.9, 0), ("hoist.lamp", 2.8, 0), ("hoist.weight", 3.15, 0), ("hoist.stop", 3.4, 0),
              ("pendulum.pivot", 3.75, 0), ("pendulum.lamp", 4.25, 0), ("lantern.housing", 4.8, 0)],
    "carriers": [("cart", 0, 0), ("track.bar", 1.1, 0), ("track.sleeper", 2.4, 0), ("track.stop", 3.0, 0), ("table", 4.1, 0), ("table.base", 6.1, 0), ("cradle", 8.2, 0), ("cradle.frame", 10.2, 0), ("beam", 11.4, 0)],
    "armour": [("armour.stand", 0, 0), ("armour.legs", 0.8, 0), ("armour.breast", 1.5, 0), ("armour.helm", 2.2, 0), ("armour.shield", 2.9, 0)],
}
MOMENTS = 3
RAISED = {"dress.mask": 1.0, "dress.shelf": 0.9, "dress.tools": 1.0, "ledge.bracket": 0.8, "rail.bar": 0.6, "lamp.head": 0.5, "window.frame": 0.3, "window.leaf": 0.3, "clockwork.key": 0.5, "trolley.lamp": 0.45, "rail.stop": 0.5, "hoist.pulley": 0.75, "hoist.lamp": 0.45,
          "hoist.weight": 0.75, "hoist.stop": 0.5, "pendulum.pivot": 0.5, "pendulum.lamp": 0.45, "lantern.housing": 0.45, "cradle": 0.5, "cradle.frame": 0.7, "beam": 0.7}
# The figure's joints and its poses, as the game's client sets them (radians).
HIP, KNEE, ASIDE, SHOULDER, SHOULDER_ASIDE, ELBOW, NECK = 0.70, 0.37, 0.075, 1.045, 0.155, 0.225, 1.12
POSES = {
    "stand": dict(thighs=(0.03, -0.03), knees=(0.05, 0.03), arms=(0.05, -0.04), elbows=(0.2, 0.24)),
    "walk": dict(lean=0.10, thighs=(0.62, -0.42), knees=(0.25, 0.75), arms=(-0.6, 0.6), elbows=(0.6, 0.6), tail=0.8),
    "jump": dict(lean=0.12, thighs=(0.95, -0.35), knees=(1.25, 0.45), arms=(1.5, -0.9), elbows=(0.5, 0.5), tail=1.2),
    "push": dict(lean=0.36, head=-0.22, thighs=(0.45, -0.35), knees=(0.3, 0.55), arms=(1.32, 1.32), elbows=(0.35, 0.35), tail=0.2),
    "carry": dict(lean=-0.05, thighs=(0.03, -0.03), knees=(0.05, 0.03), arms=(0.75, 0.75), elbows=(0.95, 0.95)),
}


def shift(x, y, z):
    return Matrix.Translation((x, y, z))


def turn(x=0.0, y=0.0, z=0.0):
    return Matrix.Rotation(y, 4, "Y") @ Matrix.Rotation(x, 4, "X") @ Matrix.Rotation(z, 4, "Z")


def posed(lean=0.0, head=0.0, thighs=(0, 0), knees=(0, 0), arms=(0, 0), elbows=(0, 0), tail=0.08):
    """[(part, its place in the figure's frame)]."""
    drop = HIP - max((HIP - KNEE) * math.cos(t) + KNEE * math.cos(t - k) for t, k in zip(thighs, knees))
    hips = shift(0, HIP - drop, 0)
    chest = hips @ turn(lean)
    skull = chest @ shift(0, NECK - HIP, 0) @ turn(head - 0.5 * lean)
    parts = [("hips", hips), ("chest", chest), ("head", skull), ("hat", skull), ("scarf", chest @ shift(0, NECK - HIP, 0)), ("tail", chest @ shift(-0.05, NECK - HIP - 0.03, -0.085) @ turn(tail + 0.1, 0.25))]
    for k, side in enumerate((1, -1)):
        upper = chest @ shift(side * SHOULDER_ASIDE, SHOULDER - HIP, 0) @ turn(-arms[k], 0, side * 0.13)
        thigh = hips @ shift(side * ASIDE, 0, 0) @ turn(-thighs[k])
        parts += [("arm", upper), ("forearm", upper @ shift(0, -ELBOW, 0) @ turn(-elbows[k])), ("thigh", thigh), ("shin", thigh @ shift(0, KNEE - HIP, 0) @ turn(knees[k]))]
    return parts


def object_space(material):
    """Rewire a material's normal map as the mesh's own normal, glTF's +Y-up frame turned into Blender's."""
    tree = material.node_tree
    for node in [n for n in tree.nodes if n.type == "NORMAL_MAP"]:
        node.space = "OBJECT"
        source = node.inputs["Color"].links[0].from_socket
        apart, together, flip = tree.nodes.new("ShaderNodeSeparateColor"), tree.nodes.new("ShaderNodeCombineColor"), tree.nodes.new("ShaderNodeMath")
        flip.operation, flip.inputs[0].default_value = "SUBTRACT", 1.0
        tree.links.new(source, apart.inputs[0])
        tree.links.new(apart.outputs[0], together.inputs[0])
        tree.links.new(apart.outputs[2], flip.inputs[1])
        tree.links.new(flip.outputs[0], together.inputs[1])
        tree.links.new(apart.outputs[1], together.inputs[2])
        tree.links.new(together.outputs[0], node.inputs["Color"])


def paint(name, colour, rough=0.9, glow=0.0):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    node = material.node_tree.nodes["Principled BSDF"]
    node.inputs["Base Color"].default_value = (*colour, 1)
    node.inputs["Roughness"].default_value = rough
    node.inputs["Emission Color"].default_value = (*colour, 1)
    node.inputs["Emission Strength"].default_value = glow
    return material


class Stage:
    def __init__(self, path):
        bpy.ops.object.select_all(action="SELECT")
        bpy.ops.object.delete(use_global=False)
        bpy.ops.import_scene.gltf(filepath=path)
        self.kit = {obj.name: obj.data for obj in bpy.data.objects if obj.type == "MESH"}
        for material in {slot for mesh in self.kit.values() for slot in mesh.materials}:
            object_space(material)
        for obj in list(bpy.data.objects):
            bpy.data.objects.remove(obj)
        self.plaster, self.ground = paint("plaster", (0.62, 0.55, 0.45)), paint("ground", (0.055, 0.05, 0.048))
        self.brick, self.black, self.flame = paint("wall", (0.10, 0.075, 0.06)), paint("black", (0.004, 0.004, 0.006), 1.0), paint("flame", (1.0, 0.62, 0.25), glow=60)
        scene = bpy.context.scene
        self.camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
        self.camera.data.sensor_fit = "VERTICAL"
        scene.collection.objects.link(self.camera)
        scene.camera = self.camera
        scene.world = scene.world or bpy.data.worlds.new("sky")
        scene.world.use_nodes = True
        scene.render.engine, scene.cycles.device, scene.cycles.use_denoising = "CYCLES", "CPU", True
        scene.cycles.samples, scene.cycles.max_bounces = int(os.environ.get("SHADE_REVIEW_SAMPLES", 48)), 4
        scene.view_settings.view_transform, scene.view_settings.look = "AgX", "AgX - Medium High Contrast"
        scene.render.image_settings.file_format, scene.render.image_settings.quality = "JPEG", 88

    def clear(self, sky):
        for obj in [o for o in bpy.data.objects if o is not self.camera]:
            bpy.data.objects.remove(obj)
        node = bpy.context.scene.world.node_tree.nodes["Background"]
        node.inputs[0].default_value, node.inputs[1].default_value = (0.62, 0.72, 1.0, 1), sky

    def link(self, data, matrix, name="thing"):
        obj = bpy.data.objects.new(name, data)
        obj.matrix_world = AXES @ matrix @ AXES.inverted()
        bpy.context.scene.collection.objects.link(obj)
        return obj

    def put(self, name, at=(0, 0, 0), yaw=0.0, scale=(1, 1, 1)):
        return self.link(self.kit[name], shift(*at) @ turn(y=yaw) @ Matrix.Diagonal((*scale, 1)), name)

    def box(self, lo, hi, material):
        half = [(b - a) / 2 for a, b in zip(lo, hi)]
        mesh = bpy.data.meshes.new("box")
        at = [Vector((x, y, z)) for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)]
        mesh.from_pydata([AXES @ v for v in at], [], [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)])
        mesh.materials.append(material)
        return self.link(mesh, shift(*[(a + b) / 2 for a, b in zip(lo, hi)]) @ Matrix.Diagonal((*half, 1)), "box")

    def bulb(self, at, watts=260.0):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.05, location=AXES @ Vector(at))
        ball = bpy.context.object
        ball.data.materials.append(self.flame)
        ball.visible_shadow = False
        light = bpy.data.objects.new("lamp", bpy.data.lights.new("lamp", "POINT"))
        light.data.energy, light.data.color, light.data.shadow_soft_size = watts, (1, 0.76, 0.47), 0.02
        light.location = AXES @ Vector(at)
        bpy.context.scene.collection.objects.link(light)

    def studio(self):
        """Even light on a grey ground, for looking at pieces."""
        self.clear(0.45)
        self.box((-60, -0.1, -60), (60, 0, 60), self.ground)
        for watts, at in ((900, (3, 6, 7)), (380, (12, 4, 3))):
            light = bpy.data.objects.new("key", bpy.data.lights.new("key", "AREA"))
            light.data.energy, light.data.size, light.data.color = watts, 2.5, (1, 0.93, 0.84)
            light.matrix_world = AXES @ Matrix.Translation(at) @ (Vector((4, 0.6, 0)) - Vector(at)).to_track_quat("-Z", "Y").to_matrix().to_4x4()
            bpy.context.scene.collection.objects.link(light)

    def figure(self, pose, at, yaw=0.0, wall=None):
        """The figure in a pose; on a ``wall`` (its z) it is flattened and black, as the shadow-player."""
        place = shift(*at) @ turn(y=yaw)
        if wall is not None:
            place = shift(at[0], at[1], wall + 0.012) @ Matrix.Diagonal((1, 1, 0.015, 1)) @ turn(y=yaw)
        for part, joint in posed(**POSES[pose]):
            obj = self.link(self.kit[f"figure.{part}"], place @ joint, part)
            if wall is not None:
                obj.data = obj.data.copy()
                # An object's place cannot hold the shear that flattening a turned limb makes, so the mesh takes it.
                obj.data.transform(AXES @ place @ joint @ AXES.inverted())
                obj.matrix_world = Matrix.Identity(4)
                obj.data.materials.clear()
                obj.data.materials.append(self.black)
                obj.visible_shadow = False

    def look(self, eye, target, path, fov=35.0, size=(1280, 720)):
        eye, target = AXES @ Vector(eye), AXES @ Vector(target)
        self.camera.data.angle = math.radians(fov)
        self.camera.location, self.camera.rotation_euler = eye, (target - eye).to_track_quat("-Z", "Y").to_euler()
        render = bpy.context.scene.render
        render.resolution_x, render.resolution_y, render.filepath = *size, path
        render.resolution_percentage = int(os.environ.get("SHADE_REVIEW_PERCENT", 100))
        bpy.ops.render.render(write_still=True)


def room(stage):
    """A room as the game lays one out: 9 m long, a plaster wall behind, the way out on a ledge."""
    stage.clear(0.16)
    stage.box((0, 0, -0.2), (9, 4.6, 0), stage.plaster)
    stage.box((-0.2, 0, -0.2), (0, 4.6, 6), stage.brick)
    stage.box((9, 0, -0.2), (9.2, 4.6, 6), stage.brick)
    stage.box((-0.2, -0.4, 0), (9.2, -0.055, 6), stage.ground)
    for row in range(25):
        for k in range(5):
            stage.put(f"floor.board.{(row * 3 + k * 5) % 4}", (0.9 + 1.8 * k, 0, 0.12 + 0.24 * row), 0, (0.9, 1, 1))
    for row in range(4):
        stage.put(f"floor.board.{row}", (8.0, 2.2, 0.12 + 0.24 * row))
    for x in (7.15, 8.85):
        stage.put("ledge.bracket", (x, 2.15, 0))
    stage.put("door.frame", (9, 2.2, 0.5), -math.pi / 2, (0.8, 0.9, 1))
    stage.put("crate", (3.3, 0, 2.0), 0.0)
    stage.put("steps", (5.6, 0, 1.6), 0.0)
    stage.put("drum", (1.5, 0, 1.5))
    stage.put("amphora", (3.3, 1.0, 2.0), 0.6)
    stage.put("lamp.stand", (3.9, 0, 4.4))
    stage.put("crank", (8.3, 0, 3.0), -0.5)
    stage.put("dress.tools", (0, 1.6, 2.6), math.pi / 2)
    stage.put("dress.shelf", (9, 1.5, 3.4), -math.pi / 2)
    stage.bulb((3.9, 1.6, 4.4))


def works(stage, kind):
    """A lamp that moves by itself, as the game hangs it, at one end of its way: what drives it, how far it goes, and
    the shadow it moves."""
    top = 5.2
    stage.clear(0.16)
    stage.box((0, 0, -0.2), (9, top, 0), stage.plaster)
    stage.box((-0.2, 0, -0.2), (0, top, 6), stage.brick)
    stage.box((9, 0, -0.2), (9.2, top, 6), stage.brick)
    stage.box((-0.2, -0.4, 0), (9.2, -0.055, 6), stage.ground)
    for row in range(25):
        for k in range(5):
            stage.put(f"floor.board.{(row * 3 + k * 5) % 4}", (0.9 + 1.8 * k, 0, 0.12 + 0.24 * row), 0, (0.9, 1, 1))
    stage.put("crate", (4.6, 0, 1.9))
    stage.put("clockwork", (7.6, 0, 4.3))
    stage.put("clockwork.key", (7.6, 0.72, 4.47))
    z = 4.2
    if kind == "trolley":
        a, b, y = 1.8, 6.6, 2.4
        at = (2.4, y, z)
        stage.put("rail.bar", (a - 0.25, y + 0.17, z), 0, (b - a + 0.5, 1, 1))
        for x in (a - 0.2, b + 0.2):
            stage.put("rail.hanger", (x, y + 0.17, z), 0, (1, top - y - 0.17, 1))
        for x in (a - 0.16, b + 0.16):
            stage.put("rail.stop", (x, y + 0.17, z))
        stage.put("trolley.lamp", at)
    elif kind == "hoist":
        low, high, x = 0.8, 3.2, 3.6
        at = (x, 1.5, z)
        stage.put("hoist.pulley", (x, top, z))
        stage.put("hoist.guide", (x, low - 0.12, z - 0.12), 0, (1, top - low + 0.12, 1))
        stage.put("hoist.stop", (x, low - 0.12, z - 0.12))
        stage.put("hoist.lamp", at)
        stage.put("hoist.cord", (x, at[1] + 0.17, z), 0, (1, top - at[1] - 0.17, 1))
        other = low + high - at[1]
        stage.put("hoist.weight", (x + 0.42, other, z))
        stage.put("hoist.cord", (x + 0.42, other, z), 0, (1, top - other, 1))
    elif kind == "pendulum":
        pivot, long, lean = (4.4, top - 0.2, z), 2.9, -0.55
        at = (pivot[0] + long * math.sin(lean), pivot[1] - long * math.cos(lean), z)
        stage.put("pendulum.pivot", pivot)
        stage.link(stage.kit["pendulum.rod"], shift(*pivot) @ turn(z=lean) @ Matrix.Diagonal((1, long - 0.17, 1, 1)))
        stage.link(stage.kit["pendulum.lamp"], shift(*at) @ turn(z=lean))
    else:
        at = (3.9, 1.7, z)
        stage.put("rail.hanger", (at[0], at[1] + 0.27, z), 0, (1, top - at[1] - 0.27, 1))
        stage.put("lantern.housing", at, math.pi - 0.35)
    stage.bulb(at)


def carrier(stage, kind, moment):
    """A cast on what moves it, as the game lays it out, in front of a lamp that stands still; ``moment`` of its way from
    one end to the other."""
    top = 5.2
    stage.clear(0.16)
    stage.box((0, 0, -0.2), (9, top, 0), stage.plaster)
    stage.box((-0.2, 0, -0.2), (0, top, 6), stage.brick)
    stage.box((9, 0, -0.2), (9.2, top, 6), stage.brick)
    stage.box((-0.2, -0.4, 0), (9.2, -0.055, 6), stage.ground)
    for row in range(25):
        for k in range(5):
            stage.put(f"floor.board.{(row * 3 + k * 5) % 4}", (0.9 + 1.8 * k, 0, 0.12 + 0.24 * row), 0, (0.9, 1, 1))
    share, z = moment / (MOMENTS - 1), 1.7
    stage.put("clockwork", (7.8, 0, 3.4))
    stage.put("clockwork.key", (7.8, 0.72, 3.57))
    if kind == "cart":
        a, b = 1.7, 6.3
        x = a + (b - a) * share
        stage.put("track.bar", (a - 0.75, 0, z), 0, (b - a + 1.5, 1, 1))
        for k in range(int((b - a + 1.5) / 0.6) + 1):
            stage.put("track.sleeper", (a - 0.7 + 0.6 * k, 0, z))
        stage.put("track.stop", (a - 0.75, 0, z))
        stage.put("track.stop", (b + 0.75, 0, z), math.pi)
        stage.put("cart", (x, 0, z))
        stage.put("steps", (x, 0.24, z))
    elif kind == "table":
        stage.put("table.base", (4.2, 0, z))
        stage.put("table", (4.2, 0, z), share * math.pi / 2)
        stage.put("frieze", (4.2, 0.24, z), share * math.pi / 2)
    else:
        x, y = (4.2, 0.25 + 1.5 * share) if kind == "hoist" else (4.2 + 3.6 * math.sin(0.42 * (2 * share - 1)), 4.35 - 3.6 * math.cos(0.42 * (2 * share - 1)))
        above = 4.2 if kind == "hoist" else x
        stage.put("beam", (0, top - 0.18, z), 0, (9, 1, 1))
        stage.put("cradle.frame", (4.2, top - 0.33, z))
        for dx in (-0.7, 0.7):
            for dz in (-0.5, 0.5):
                foot, head = Vector((x + dx, y + 0.1, z + dz)), Vector((4.2 + dx, top - 0.33, z + dz))
                lean = math.atan2(foot.x - head.x, head.y - foot.y)
                stage.link(stage.kit["cradle.rope"], shift(*foot) @ turn(z=lean) @ Matrix.Diagonal((1, (head - foot).length, 1, 1)))
        stage.put("cradle", (x, y, z))
        stage.put("wing" if kind == "swing" else "hand", (x, y + 0.1, z))
    stage.put("lamp.stand", (4.2, 0, 4.6))
    stage.bulb((4.2, 1.6, 4.6))


def main():
    path, out, *views = sys.argv[sys.argv.index("--") + 1:]
    stage = Stage(path)
    for view in views or ["pieces-cast", "pieces-wood", "pieces-metal", "pieces-works", "works-trolley", "works-hoist", "works-pendulum", "works-lantern",
                          "pieces-carriers", "pieces-armour", *(f"moves-{kind}-{k}" for kind in ("cart", "hoist", "swing", "table") for k in range(MOMENTS)), "figure", "room", "wall"]:
        target = f"{out}/{view}.jpg"
        if view.startswith("pieces-"):
            stage.studio()
            row = GROUPS[view[7:]]
            for name, x, z in row:
                stage.put(name, (x, RAISED.get(name, 0.0), z), 0.35 if name in ("crate", "lamp.lantern") else 0.0)
            for name, height in (("lamp.stand", 1.6), ("lamp.low", 0.6), ("lamp.lantern", 0.2), ("lamp.head", 0.5), ("trolley.lamp", 0.45), ("hoist.lamp", 0.45), ("pendulum.lamp", 0.45), ("lantern.housing", 0.45)):
                for piece, x, z in row:
                    if piece == name:
                        stage.bulb((x, height, z), 0.5)
            middle = (min(x for _, x, _ in row) + max(x for _, x, _ in row)) / 2 + 0.1
            wide = max(x for _, x, _ in row) - min(x for _, x, _ in row) + (0.9 if view == "pieces-works" else 2.4 if view == "pieces-cast" else 2.0)
            away = wide / 2 / math.tan(math.radians(12)) / (16 / 9)
            stage.look((middle + away * 0.12, 0.8 + away * 0.24, away), (middle, 0.72, 0), target, 24.0)
        elif view.startswith("works-"):
            works(stage, view[6:])
            stage.figure("walk", (6.9, 0, 3.4), -math.pi / 2)
            stage.look((4.5, 4.4, 14.6), (4.5, 2.1, 1.6), target, 28.0)
        elif view.startswith("moves-"):
            _, kind, moment = view.split("-")
            carrier(stage, kind, int(moment))
            stage.figure("stand", (6.9, 0, 3.6), -math.pi / 2)
            stage.look((4.5, 4.4, 14.6), (4.5, 2.1, 1.6), target, 28.0)
        elif view == "figure":
            stage.studio()
            stage.box((-3, 0, -1.3), (12, 3, -1.2), stage.plaster)
            for k, pose in enumerate(POSES):
                stage.figure(pose, (1.1 * k, 0, 0), 0.7)
                stage.figure(pose, (1.1 * k + 0.35, 0.0, 0), math.pi / 2, wall=-1.2)
            stage.look((2.4, 1.6, 6.6), (2.35, 0.72, -0.3), target, 24.0)
        else:
            room(stage)
            if view == "room":
                stage.figure("push", (3.95, 0, 2.05), -math.pi / 2)
                stage.look((4.5, 4.4, 14.6), (4.5, 1.7, 1.6), target, 28.0)
            else:
                stage.figure("walk", (4.6, 1.02, 0), math.pi / 2, wall=0.0)
                stage.look((4.5, 2.2, 30), (4.5, 2.2, 0), target, 9.0)


main()
