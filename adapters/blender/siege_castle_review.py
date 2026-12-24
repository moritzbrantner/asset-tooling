"""Review images of the Siege castle kit (docs/siege-castle.md#review), from the recipe's own GLBs (before the KTX2 pass):

    <blender> -b --factory-startup -P adapters/blender/siege_castle_review.py -- <stone.glb> <stone-dark.glb> <carpentry.glb> <out dir> [view ...]

Views: ``pieces-<group>`` (every piece of a group in rows), ``castle-<stone>`` (a wall, a round tower and a gate stacked as
the game stacks them, from Siege's camera about 45 m away), ``close-<stone>`` (the same from about 12 m),
``trebuchet``, ``ram`` (the ram before a closed gate) and ``gate`` (the doors and the portcullis whole, battered, broken). Reads the normal maps in object space, as render-engine does. Nothing here is part of a release.
"""
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

UNIT = 0.6
AXES = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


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


class Stage:
    def __init__(self, paths):
        bpy.ops.object.select_all(action="SELECT")
        bpy.ops.object.delete(use_global=False)
        for path in paths:
            bpy.ops.import_scene.gltf(filepath=path)
        self.kit = {obj.name: obj.data for obj in bpy.data.objects if obj.type == "MESH"}
        for material in {slot for mesh in self.kit.values() for slot in mesh.materials}:
            object_space(material)
        for obj in list(bpy.data.objects):
            bpy.data.objects.remove(obj)
        self.placed = []
        self.count = 0
        ground = bpy.data.materials.new("ground")
        ground.use_nodes = True
        ground.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.13, 0.16, 0.06, 1)
        ground.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 1
        bpy.ops.mesh.primitive_plane_add(size=400)
        bpy.context.object.data.materials.append(ground)
        self.ground = bpy.context.object
        sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
        sun.data.energy, sun.data.angle, sun.data.color = 4.2, 0.01, (1, 0.93, 0.82)
        sun.rotation_euler = (math.radians(52), 0, math.radians(-42))
        bpy.context.scene.collection.objects.link(sun)
        world = bpy.context.scene.world or bpy.data.worlds.new("sky")
        bpy.context.scene.world = world
        world.use_nodes = True
        world.node_tree.nodes["Background"].inputs[0].default_value = (0.45, 0.60, 0.85, 1)
        world.node_tree.nodes["Background"].inputs[1].default_value = 0.75
        self.camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
        self.camera.data.sensor_fit = "VERTICAL"
        self.camera.data.angle = math.radians(45)
        bpy.context.scene.collection.objects.link(self.camera)
        scene = bpy.context.scene
        scene.camera = self.camera
        scene.render.engine, scene.cycles.device, scene.cycles.samples, scene.cycles.use_denoising = "CYCLES", "CPU", int(os.environ.get("SIEGE_REVIEW_SAMPLES", 24)), True
        scene.cycles.max_bounces = 3
        scene.view_settings.view_transform = "AgX"
        scene.view_settings.look = "AgX - Medium High Contrast"
        scene.render.image_settings.file_format, scene.render.image_settings.quality = "JPEG", 88

    def clear(self):
        for obj in self.placed:
            bpy.data.objects.remove(obj)
        self.placed = []

    def put(self, name, at, yaw=0.0):
        """A piece (its next variant, unless the name ends in one) at ``at``, turned ``yaw`` about +Y (glTF axes)."""
        if name not in self.kit:
            variants = sum(key.rsplit(".", 1)[0] == name for key in self.kit)
            if not variants:  # only one of the atlases was given
                return
            self.count += 1
            name = f"{name}.{(self.count * 7 + self.count // 3) % variants}"
        obj = bpy.data.objects.new(name, self.kit[name])
        obj.matrix_world = AXES @ Matrix.Translation(at) @ Matrix.Rotation(yaw, 4, "Y") @ AXES.inverted()
        bpy.context.scene.collection.objects.link(obj)
        self.placed.append(obj)

    def look(self, eye, target, path, size=(1280, 720)):  # SIEGE_REVIEW_SAMPLES=8 for a quick look
        eye, target = AXES @ Vector(eye), AXES @ Vector(target)
        self.camera.location = eye
        self.camera.rotation_euler = (target - eye).to_track_quat("-Z", "Y").to_euler()
        render = bpy.context.scene.render
        render.resolution_x, render.resolution_y, render.filepath = *size, path
        render.resolution_percentage = int(os.environ.get("SIEGE_REVIEW_PERCENT", 100))
        bpy.ops.render.render(write_still=True)


def dressed(course, courses):
    return "-plinth" if course == 0 else "-string" if course == courses - 1 else ""


def stretcher(stage, stone, at, course, courses, along, yaw=0.0):
    """The block of the plain bond that shows its place's window of the wall's masonry, or its course's dress."""
    dress = dressed(course, courses)
    stage.put(f"{stone}.stretcher{dress}.0" if dress else f"{stone}.stretcher.{course % 4 * 4 + int(along // 2) % 4}", at, yaw)


def wall(stage, stone, x0, units, courses, z=0.0):
    for course in range(courses):
        y = (course + 0.5) * UNIT
        x = 0
        if course % 2:
            stage.put(f"{stone}.half", (x0 + UNIT / 2, y, z))
            x = 1
        while x < units:
            if units - x == 1:
                stage.put(f"{stone}.half", (x0 + (x + 0.5) * UNIT, y, z))
                x += 1
            else:
                at = (x0 + (x + 1) * UNIT, y, z)
                if course == 5 and x % 8 == 5:
                    stage.put(f"{stone}.loop", at)
                else:
                    stretcher(stage, stone, at, course, courses, x)
                x += 2
    for k in range(units // 3):
        stage.put(f"{stone}.merlon", (x0 + (3 * k + 1.5) * UNIT, courses * UNIT + 0.45, z + 0.1))


def tower(stage, stone, cover, sides, courses, centre):
    middle = UNIT / math.tan(math.pi / sides) + UNIT / 2
    step = 2 * math.pi / sides
    for course in range(courses):
        for k in range(sides):
            angle = (k + 0.5 * (course % 2)) * step
            dress = dressed(course, courses)
            window = f"{dress}.0" if dress else f".{course % 4 * 2 + k % 2}"
            stage.put(f"{stone}.voussoir-{sides}{window}", (centre[0] + middle * math.sin(angle), (course + 0.5) * UNIT, centre[2] + middle * math.cos(angle)), angle)
    stage.put(f"{cover}.roof-r{sides}", (centre[0], courses * UNIT, centre[2]))


def gate(stage, stone, x, z=0.0):
    for side in (-1, 1):
        for course in range(4):
            stage.put(f"{stone}.header", (x + side * 3 * UNIT, (course + 0.5) * UNIT, z))
        stage.put("timber.door", (x + side * 0.81, 1.66, z - 0.69))
    for dz, yaw in ((0.3, 0), (-0.3, math.pi)):
        stage.put(f"{stone}.arch", (x, 4 * UNIT, z + dz), yaw)
    # The bay is seven units wide; its courses run a half longer at one end, then at the other.
    for course in (6, 7):
        hand = 1 if course % 2 else -1
        for dz, yaw in ((0.3, 0), (-0.3, math.pi)):
            for k in range(3):
                stretcher(stage, stone, (x + hand * (2 * k - 2.5) * UNIT, (course + 0.5) * UNIT, z + dz), course, 8, 2 * k, yaw)
            stage.put(f"{stone}.half", (x + hand * 3 * UNIT, (course + 0.5) * UNIT, z + dz), yaw)
    for side in (-1, 1):
        stage.put(f"{stone}.merlon", (x + side * 2 * UNIT, 8 * UNIT + 0.45, z + 0.4))


def castle(stage, stone, cover):
    stage.clear()
    wall(stage, stone, -12.9, 18, 8)
    gate(stage, stone, 0.0)
    wall(stage, stone, 2.1, 14, 8)
    tower(stage, stone, cover, 10, 11, (-15.4, 0, -0.6))
    tower(stage, stone, cover, 8, 10, (12.2, 0, -0.6))
    for k, (x, z, yaw) in enumerate(((5.0, 2.2, 0.4), (6.1, 3.0, 1.9), (7.2, 1.9, 2.6), (5.8, 1.6, 0.9), (8.0, 3.4, 0.2))):
        stage.put(f"{stone}.fragment", (x, 0, z), yaw)
        half = (0.28, 0.22, 0.30)
        stage.placed[-1].matrix_world = stage.placed[-1].matrix_world @ Matrix.Diagonal((half[k % 3], half[(k + 1) % 3], half[(k + 2) % 3], 1))
        stage.placed[-1].location.z = 0.2


def pieces(stage, group):
    """Every piece of a group, tall ones behind. Returns the width taken."""
    stage.clear()
    names = sorted(name for name in stage.kit if name.startswith(f"{group}."))
    x, z, deep, widest = 0.0, 0.0, 0.0, 0.0
    for name in names:
        box = [Vector(c) for c in bpy.data.meshes[stage.kit[name].name].vertices and [v.co for v in stage.kit[name].vertices]]
        lo, hi = [min(c[k] for c in box) for k in range(3)], [max(c[k] for c in box) for k in range(3)]
        shrink = 0.3 if name.split(".")[1] in ("fragment", "boulder", "pouch") else 1.0
        w, d = (hi[0] - lo[0]) * shrink, (hi[1] - lo[1]) * shrink
        if x + w > (24 if group in ("tile", "slate", "timber") else 15) and x:
            x, z, deep = 0.0, z - deep - 0.7, 0.0
        stage.put(name, (x + w / 2, -lo[2] * shrink, z - d / 2))
        if shrink != 1:
            stage.placed[-1].matrix_world = stage.placed[-1].matrix_world @ Matrix.Scale(shrink, 4)
        x, deep, widest = x + w + 0.45, max(deep, d), max(widest, x + w)
    return widest, -(z - deep)


def main():
    *glbs, out = sys.argv[sys.argv.index("--") + 1:][:4]
    views = sys.argv[sys.argv.index("--") + 1:][4:]
    stage = Stage([path for path in glbs if path != "-"])
    covers = {"limestone": "tile", "sandstone": "slate", "brick": "tile", "granite": "slate"}
    for view in views or [f"pieces-{g}" for g in (*covers, "tile", "slate", "timber")] + [f"castle-{s}" for s in covers] + ["close-limestone", "close-brick", "trebuchet", "ram", "gate"]:
        kind, _, what = view.partition("-")
        path = f"{out}/{view}.jpg"
        if kind == "pieces":
            wide, deep = pieces(stage, what)
            away = max(wide * 0.64, deep * 0.8)
            stage.look((wide / 2 + away * 0.25, away * 0.85, away * 0.80), (wide / 2, 0.2, -deep / 2), path)
        elif kind in ("castle", "close"):
            castle(stage, what, covers[what])
            if kind == "castle":
                stage.look((7, 12, 25), (-1.6, 3.6, 0), path)
            else:
                stage.look((6.5, 5.0, 11.5), (0.5, 2.3, 0), path)
        elif kind == "ram":
            castle(stage, "limestone", "tile")
            stage.put("ram.frame", (0, 0, 5.2), math.pi)
            stage.put("ram.beam", (0, 1.35, 4.5), math.pi)
            for side in (-1, 1):
                for along in (-1.9, 1.9):
                    stage.put("ram.wheel", (side * 1.44, 0.42, 5.2 + along))
            stage.look((9.5, 4.6, 11.5), (0, 1.9, 3.2), path)
        elif kind == "gate":
            stage.clear()
            for k, doors in enumerate((("door.0", "door.1"), ("door-split.0", "door-split.0"), ("door-broken.0", "door-broken.0"))):
                for side, door in zip((-1, 1), doors):
                    stage.put(f"timber.{door}", (4.2 * (k - 1) + side * 0.81, 1.66, 0), 0 if side < 0 else math.pi)
            for k, name in enumerate(("portcullis", "portcullis-broken")):
                stage.put(f"timber.{name}.0", (7.7 + 3.4 * k, 1.2, 0))
            stage.put("timber.bar.0", (0, 0.12, 1.6))
            stage.look((2.2, 3.0, 14.5), (2.9, 1.3, 0), path)
        elif kind == "trebuchet":
            stage.clear()
            stage.put("trebuchet.frame", (0, 0, 0))
            tilt = math.atan2(6.0 - 0.7, 7.6)
            middle = Matrix.Translation((0, 6.0, 0)) @ Matrix.Rotation(tilt, 4, "X") @ Matrix.Translation((0, 0, 2.8))
            stage.put("trebuchet.arm", (0, 0, 0))
            stage.placed[-1].matrix_world = AXES @ middle @ AXES.inverted()
            end = middle @ Vector((0, 0, -4.8))
            stage.put("trebuchet.chest", (end.x, end.y - 1.5, end.z))
            stage.put("standard.pole", (4.5, 0, -2))
            stage.put("standard.cloth", (4.5, 0, -2))
            stage.look((13, 7.5, 13), (0.8, 3.6, 0.5), path)


main()
