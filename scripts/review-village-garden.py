"""Review renders of the village garden kit (docs/village-garden.md, #1187).

    <blender> -b --factory-startup -P scripts/review-village-garden.py -- --glbs <dir> --out <dir> [--shots plot,close,pieces,orchard]

``<dir>`` holds every level before the KTX2 pass and the descriptor, as ``ASSET_TOOLING_GARDEN_REVIEW=<dir> bun
scripts/build-village-garden.ts`` writes them. The ``plot`` and ``close`` shots lay out a cottage plot on sloping,
uneven ground and fit its boundaries by the descriptor's own run rule (``runs``: so many segments an edge, stretched
to fit, sheared to the ground, posts or corners on the vertices, a gate in an edge), with an orchard of the fruit trees
inside: ``plot`` from the Greyhaven game camera (12 m, pitched 0.42 rad, a 50 degree vertical field of view, 1920 x
1080), ``close`` at eye level. ``pieces`` shows every boundary piece on its own, ``orchard`` every fruit tree. Object-space
normal maps are read as render-engine reads them (scripts/review-triptych.py's ``read_object_space``). Writes JPEGs.
"""
import json
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

FOV = math.radians(50)
SUN = {"elevation": math.radians(42), "azimuth": math.radians(215), "strength": 4.5, "angle": math.radians(1.5)}
SKY = ((0.52, 0.58, 0.66), 0.5)
GROUND = (0.13, 0.17, 0.07)


def options():
    argv = sys.argv[sys.argv.index("--") + 1:]
    out = {"--shots": "plot,close,pieces,orchard"}
    while argv:
        key = argv.pop(0)
        out[key] = argv.pop(0)
    return out


OPTS = options()
GLBS, OUT = os.path.abspath(OPTS["--glbs"]), os.path.abspath(OPTS["--out"])
DESCRIPTOR = json.load(open(os.path.join(GLBS, "descriptor.json")))
ASSETS = {asset["key"]: asset for asset in DESCRIPTOR["assets"]}
KEY = "village-garden.kit."
CACHE = {}
STATE = {"flat": False}


def ground_height(x, y):
    """The review ground (Blender x, y): a slope rising 1 in 9 to +y with a gentle swell along x."""
    if STATE["flat"]:
        return 0.0
    return 0.11 * y + 0.35 * math.sin(x * 0.22) + 0.12 * math.sin(x * 0.7 + y * 0.4)


def read_object_space(mat):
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


def template(key, variant="default"):
    """The piece's meshes, imported once and hidden; placements copy them."""
    if (key, variant) in CACHE:
        return CACHE[(key, variant)]
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(GLBS, f"{key}.{variant}.glb"))
    objects = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
    for obj in objects:
        for slot in obj.material_slots:
            if slot.material and ".fence-" in slot.material.name or slot.material and ".wall-" in slot.material.name:
                if not slot.material.get("objectSpace"):
                    read_object_space(slot.material)
                    slot.material["objectSpace"] = True
        obj.hide_render = True
        obj.hide_viewport = True
    CACHE[(key, variant)] = objects
    return objects


def place(key, matrix, variant="default"):
    """A copy of the piece's meshes whose vertices take ``matrix`` (shear included: an object transform cannot hold it)."""
    for source in template(key, variant):
        mesh = source.data.copy()
        mesh.transform(matrix @ source.matrix_world)
        obj = bpy.data.objects.new(source.name, mesh)
        bpy.context.scene.collection.objects.link(obj)


def run_matrix(start, end_xy, length, stretch, shear=True):
    """Blender's matrix for one piece from ``start`` (x, y) towards ``end_xy``: yaw to the run, stretch along it, and the
    descriptor's shear (z' = z + grade * x) so it follows the ground while its posts stay plumb."""
    a, b = Vector((*start, 0)), Vector((*end_xy, 0))
    yaw = math.atan2(b.y - a.y, b.x - a.x)
    placed = (b - a).length
    za, zb = ground_height(a.x, a.y), ground_height(b.x, b.y)
    grade = (zb - za) / placed if shear and placed > 1e-6 else 0.0
    shear_m = Matrix.Identity(4)
    shear_m[2][0] = grade
    scale = Matrix.Diagonal((stretch, 1, 1, 1))
    return Matrix.Translation(Vector((a.x, a.y, za))) @ Matrix.Rotation(yaw, 4, "Z") @ shear_m @ scale


def fit_edge(family, a, b, gate_at=None):
    """The descriptor's run rule on one edge: n segments, each stretched to fit; a gate replaces the segment ``gate_at``."""
    segment = ASSETS[f"{KEY}{family}.segment"]["run"]
    length, lo, hi = segment["length"], segment["stretch"]["min"], segment["stretch"]["max"]
    a, b = Vector(a), Vector(b)
    edge = (b - a).length
    direction = (b - a) / edge
    pieces = []
    gate = ASSETS.get(f"{KEY}{family}.gate")
    fill = edge - (gate["run"]["length"] if gate_at is not None and gate else 0.0)
    n = max(1, math.ceil(fill / (length * hi) - 1e-9))  # the descriptor's run rule
    stretch = fill / (n * length)
    at = a.copy()
    for k in range(n + (1 if gate_at is not None else 0)):
        if gate_at is not None and k == gate_at:
            step = gate["run"]["length"]
            pieces.append((f"{family}.gate", at.copy(), at + direction * step, 1.0))
        else:
            step = length * stretch
            pieces.append((f"{family}.segment", at.copy(), at + direction * step, stretch))
        at = at + direction * step
    return pieces


def fence_run(family, points, gate=None):
    """A fence along ``points``: pieces on every edge, a ``post`` on the last vertex."""
    for i, (a, b) in enumerate(zip(points, points[1:])):
        for piece, start, end, stretch in fit_edge(family, a, b, gate[1] if gate and gate[0] == i else None):
            place(f"{KEY}{piece}", run_matrix(start, end, 0, stretch))
    last = Vector(points[-1])
    previous = Vector(points[-2])
    yaw = math.atan2(last.y - previous.y, last.x - previous.x)
    place(f"{KEY}{family}.post", Matrix.Translation(Vector((last.x, last.y, ground_height(last.x, last.y)))) @ Matrix.Rotation(yaw, 4, "Z"))


def wall_run(points, gate=None):
    """A wall along ``points``: corners on the inner vertices (segments set back from them), ends on both open ends."""
    setback = ASSETS[f"{KEY}wall-dry.corner"]["run"]["setback"]
    end = ASSETS[f"{KEY}wall-dry.end"]["run"]["length"]
    for i, (a, b) in enumerate(zip(points, points[1:])):
        a, b = Vector(a), Vector(b)
        direction = (b - a).normalized()
        start = a + direction * (end if i == 0 else setback)
        stop = b - direction * (end if i == len(points) - 2 else setback)
        for piece, s, e, stretch in fit_edge("wall-dry", start, stop, gate[1] if gate and gate[0] == i else None):
            place(f"{KEY}{piece}", run_matrix(s, e, 0, stretch))
        if i == 0:
            place(f"{KEY}wall-dry.end", run_matrix(start, a, 0, 1.0, shear=False))
        if i == len(points) - 2:
            place(f"{KEY}wall-dry.end", run_matrix(stop, b, 0, 1.0, shear=False))
        if i > 0:
            yaw = math.atan2(direction.y, direction.x)
            place(f"{KEY}wall-dry.corner", Matrix.Translation(Vector((a.x, a.y, ground_height(a.x, a.y)))) @ Matrix.Rotation(yaw, 4, "Z"))


def tree(key, x, y, yaw, scale):
    place(key, Matrix.Translation(Vector((x, y, ground_height(x, y)))) @ Matrix.Rotation(yaw, 4, "Z") @ Matrix.Diagonal((scale, scale, scale, 1)))


def setup():
    scene = bpy.context.scene
    try:
        scene.render.engine = "BLENDER_EEVEE"
    except TypeError:
        scene.render.engine = "BLENDER_EEVEE_NEXT"
    scene.eevee.taa_render_samples = 32
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 88
    scene.view_settings.view_transform = "AgX"
    world = bpy.data.worlds.new("sky")
    world.use_nodes = True
    background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs["Color"].default_value = (*SKY[0], 1)
    background.inputs["Strength"].default_value = SKY[1]
    scene.world = world
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy, sun.data.angle = SUN["strength"], SUN["angle"]
    direction = Vector((math.cos(SUN["azimuth"]) * math.cos(SUN["elevation"]), math.sin(SUN["azimuth"]) * math.cos(SUN["elevation"]), math.sin(SUN["elevation"])))
    sun.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(sun)
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    camera.data.sensor_fit = "VERTICAL"
    camera.data.angle_y = FOV
    camera.data.clip_start, camera.data.clip_end = 0.05, 1000
    scene.collection.objects.link(camera)
    scene.camera = camera
    return scene, camera


def ground(size=60.0, flat=False):
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=120, y_subdivisions=120, size=size, location=(0, 0, 0))
    obj = bpy.context.active_object
    if not flat:
        for v in obj.data.vertices:
            v.co.z = ground_height(v.co.x, v.co.y)
    mat = bpy.data.materials.new("ground")
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = (*GROUND, 1)
    bsdf.inputs["Roughness"].default_value = 1.0
    obj.data.materials.append(mat)
    obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))


def shoot(scene, camera, eye, target, name, size=(1920, 1080)):
    camera.location = eye
    camera.rotation_euler = (target - eye).to_track_quat("-Z", "Y").to_euler()
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.filepath = os.path.join(OUT, f"{name}.jpg")
    bpy.ops.render.render(write_still=True)


def game_eye(target, bearing, distance=12.0, pitch=0.42):
    back = Vector((math.sin(bearing), -math.cos(bearing), 0))
    return target + (back * math.cos(pitch) + Vector((0, 0, math.sin(pitch)))) * distance


def plot_scene():
    """A cottage plot about 14 x 11 m: a picket front with its gate (to -y, downhill), a dry-stone wall up the right
    side and along the back with a gateway, wattle hurdles on the left, a post-and-rail paddock fence beyond, and an
    orchard of the fruit trees inside."""
    fence_run("fence-picket", [(-7, -5.5), (7, -5.5)], gate=(0, 3))
    wall_run([(7.5, -5.0), (7.5, 5.5), (-6.5, 5.5)], gate=(1, 3))
    fence_run("fence-wattle", [(-7.4, 5.0), (-7.4, -5.2)])
    fence_run("fence-rail", [(-9.5, 7.5), (8.5, 7.5), (12.5, 2.0)])
    trees = [k for k in ASSETS if ASSETS[k].get("kind") in ("apple", "pear", "plum")]
    spots = [(-4.0, 2.8), (0.0, 3.2), (4.2, 2.6), (-3.2, -1.2), (1.6, -0.6), (5.0, -1.6), (-5.6, -3.2), (3.0, 0.9)]
    for index, (x, y) in enumerate(spots):
        if trees:
            tree(trees[index % len(trees)], x, y, index * 1.7, 0.95 + 0.06 * (index % 3))


def pieces_scene():
    boundaries = [k for k in ASSETS if "run" in ASSETS[k]]
    families = {}
    for key in boundaries:
        families.setdefault(ASSETS[key]["family"], []).append(key)
    y = 0.0
    for family, keys in families.items():
        x = 0.0
        for key in keys:
            run = ASSETS[key]["run"]
            offset = 0.5 if run["pivot"] == "centre" else 0.0
            place(key, Matrix.Translation(Vector((x + offset, y, 0))))
            x += max(run["length"], 0.8) + 0.9
        y -= 2.4
    return Vector((5.5, y / 2, 0.6))


def orchard_scene():
    """The fruit trees side by side: a column per species and individual, the mature trees behind the young."""
    trees = sorted(k for k in ASSETS if ASSETS[k].get("kind") in ("apple", "pear", "plum"))
    kinds = ["apple", "pear", "plum"]
    for key in trees:
        asset = ASSETS[key]
        column = kinds.index(asset["kind"]) * 2 + asset["individual"] - 1
        row = 0 if asset["age"] == "mature" else 1
        place(key, Matrix.Translation(Vector((column * 7.5, -row * 7.0, 0))))
    return trees


def clear():
    for obj in list(bpy.data.objects):
        if obj.type in ("MESH",) and not obj.hide_render:
            bpy.data.objects.remove(obj)


def main():
    os.makedirs(OUT, exist_ok=True)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    scene, camera = setup()
    shots = OPTS["--shots"].split(",")
    if "plot" in shots or "close" in shots:
        ground()
        plot_scene()
        centre = Vector((0.5, 0.5, ground_height(0.5, 0.5) + 1.0))
        if "plot" in shots:
            shoot(scene, camera, game_eye(centre, math.radians(20), distance=21.0), centre, "plot")
            shoot(scene, camera, game_eye(Vector((2.0, -5.0, ground_height(2, -5) + 0.6)), math.radians(15)), Vector((2.0, -5.0, ground_height(2, -5) + 0.6)), "game")
        if "close" in shots:
            eye = Vector((4.6, -9.2, ground_height(4.6, -9.2) + 1.7))
            shoot(scene, camera, eye, Vector((7.2, -3.0, ground_height(7.2, -3.0) + 0.6)), "close")
            eye = Vector((-10.5, -2.0, ground_height(-10.5, -2.0) + 1.7))
            shoot(scene, camera, eye, Vector((-7.4, 1.5, ground_height(-7.4, 1.5) + 0.6)), "close-wattle")
        clear()
    if "pieces" in shots:
        for obj in list(bpy.data.objects):
            if obj.name.startswith("Grid"):
                bpy.data.objects.remove(obj)
        STATE["flat"] = True
        ground(flat=True)
        centre = pieces_scene()
        shoot(scene, camera, centre + Vector((-1.5, -9.5, 4.5)), centre, "pieces")
        clear()
    if "orchard" in shots:
        trees = orchard_scene()
        if trees:
            ground(size=120.0, flat=True)
            centre = Vector((5 * 7.5 / 2, -3.5, 2.8))
            shoot(scene, camera, centre + Vector((0, -30, 6.5)), centre, "orchard")


main()
