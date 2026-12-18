"""Build an editable Blender library from the catalogued Quaternius parts archive."""

import argparse
import hashlib
import json
import math
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import NamedTuple

import bmesh
import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
if __package__:
    from . import village_envelope as envelope
    from . import village_outline as outline
else:
    sys.path.insert(0, str(HERE))
    import village_envelope as envelope
    import village_outline as outline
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


def dimensions(levels, roof="gable"):
    # Strings run left to right when viewed from outdoors.
    if not isinstance(levels, list) or not levels:
        raise ValueError("Missing storeys")
    if not all(
        isinstance(level, dict) and all(isinstance(level.get(s), str) for s in SIDES) for level in levels
    ):
        raise ValueError("Provide four wall strings for each level")
    w, d = (len(levels[0][key]) for key in SIDES[:2])
    if 2 * d not in ROOFS.get(2 * w, ()):
        raise ValueError("No matching roof span and length")
    if roof == "spire" and (w, d) != (2, 2):
        raise ValueError("Spire requires a square 4 m tower")
    if len(levels) not in (1, 2) or (len(levels) == 2 and roof != "spire" and (w < 3 or d < 4)):
        raise ValueError("Upper storey needs stair and landing space")
    for index, level in enumerate(levels):
        if set(level) != {*SIDES, "finish"} or level["finish"] not in FINISHES:
            raise ValueError("Invalid facade specification")
        for side, size in zip(SIDES, (w, d, w, d)):
            row = level[side]
            if (
                not isinstance(row, str)
                or len(row) != size
                or (set(row) - KINDS.keys() - (set() if index else {"O"}))
            ):
                raise ValueError(f"Invalid bays on {side}")
        doors = any(set(level[s]) & {"D", "P", "O"} for s in SIDES)
        if doors != (index == 0):
            raise ValueError("Provide ground access only")
    if len(levels) == 2 and roof != "spire" and set(levels[0]["left"][d - 3 : d - 1]) & {"D", "P", "O"}:
        raise ValueError("Keep the west stair run clear")
    return w, d


def layout(plan):
    """Compile the host and attached runs into one set of oriented, non-overlapping rectangles."""
    if isinstance(plan, dict) and "footprint" in plan:
        if plan.get("finish", "Lime") not in FINISHES or plan.get("tiles", "Clay") not in TILES:
            raise ValueError("Unknown material finish")
        edges = envelope.validate(plan)
        xs, ys = zip(*plan["footprint"], strict=True)
        return [
            Block(
                [plan],
                (max(xs) - min(xs)) / 2,
                (max(ys) - min(ys)) / 2,
                "envelope",
                0,
                0,
                0,
                {},
                edges,
                plan.get("pitch", 40),
            )
        ]
    if isinstance(plan, dict) and "outline" in plan:
        if plan.get("tiles", "Clay") not in TILES:
            raise ValueError("Unknown tile finish")
        edges = outline.validate(plan, KINDS, FINISHES)
        xs, ys = zip(*plan["outline"], strict=True)
        return [
            Block(
                plan["levels"],
                max(xs) - min(xs),
                max(ys) - min(ys),
                "hip",
                0,
                0,
                0,
                {},
                tuple(edges),
                plan.get("pitch", 40),
                tuple(plan.get("stair", ())),
            )
        ]
    if isinstance(plan, list):
        plan = {"levels": plan}
    if (
        not isinstance(plan, dict)
        or "levels" not in plan
        or set(plan) - {"levels", "wings", "roof", "dormers", "tiles"}
    ):
        raise ValueError("Unknown building feature")
    if plan.get("tiles", "Clay") not in TILES:
        raise ValueError("Unknown tile finish")
    levels = plan["levels"]
    roof = plan.get("roof", "gable")
    if roof not in ("gable", "spire"):
        raise ValueError("Unknown roof")
    w, d = dimensions(levels, roof)
    dormers = plan.get("dormers", {})
    if not isinstance(dormers, dict) or not isinstance(plan.get("wings", []), list):
        raise TypeError("Provide a dormer map and a list of wings")
    for side, slots in dormers.items():
        if side not in ("right", "left") or roof != "gable" or not isinstance(slots, list):
            raise ValueError("Dormers require a sloping flank")
        if any(type(slot) is not int or not 0 < slot < d - 1 for slot in slots):
            raise ValueError("Keep dormers clear of the gables")
        if any(slot + 1 in slots or slots.count(slot) > 1 for slot in slots):
            raise ValueError("Dormers need a spare bay between them")
    blocks = [Block(levels, w, d, roof, 0, 0, 0, dormers)]
    occupied = {s: set() for s in SIDES}
    for wing in plan.get("wings", []):
        if (
            len(levels) != 2
            or not isinstance(wing, dict)
            or set(wing) != {"side", "start", "finish", "front", "right", "left"}
        ):
            raise ValueError("A wing requires a two-level host and three exterior walls")
        side, start = wing["side"], wing["start"]
        if side not in SIDES or type(start) is not int or start < 0:
            raise ValueError("Invalid wing attachment")
        row = levels[0][side]
        joint = row[start : start + 2]
        if joint not in (".D", "D.", ".P", "P.") or levels[1][side][start : start + 2] != "..":
            raise ValueError("Each wing needs one host doorway, a wall and two solid upper bays")
        if side == "left" and roof != "spire" and set(range(start, start + 2)) & {d - 3, d - 2}:
            raise ValueError("Wing would meet the stairs")
        if occupied[side] & {start - 1, start, start + 1, start + 2}:
            raise ValueError("Leave a bay between adjacent roofs")
        occupied[side].update((start, start + 1))
        spec = {key: wing[key] for key in ("finish", "front", "right", "left")}
        # The host owns the common wall. Its opening supplies access.
        width, depth = dimensions([{**spec, "back": joint[::-1]}])
        turn = SIDES.index(side)
        u, v = start * 2 + 2 - len(row), -(d if turn % 2 == 0 else w) - depth
        x, y = [(u, v), (-v, u), (-u, -v), (v, -u)][turn]
        blocks.append(Block([spec], width, depth, "wing", x, y, turn, {}))
    if not any(
        code in "DPO" and i not in occupied[s] for s in SIDES for i, code in enumerate(levels[0][s])
    ):
        raise ValueError("Keep an exterior entrance on the main building")
    for i, side in enumerate(SIDES):
        if len(levels[0][side]) - 1 in occupied[side] and 0 in occupied[SIDES[(i + 1) % 4]]:
            raise ValueError("Wings cannot share a projecting eave at a corner")
    return blocks


class Block(NamedTuple):
    levels: list
    w: float
    d: float
    roof: str
    x: int
    y: int
    turn: int
    dormers: dict
    edges: tuple = ()
    pitch: float = 40
    stair: tuple = ()

    def point(self, x, y):
        dx, dy = [(x, y), (-y, x), (-x, -y), (y, -x)][self.turn]
        return self.x + dx, self.y + dy


def modules():
    yield "Open Arcade", ["Wall_Arch"]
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
        "Roof_Dormer_RoundTile",
        "Roof_Tower_RoundTiles",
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
        if key == "Open Arcade":
            # The pack supplies a 64 mm decorative trim. Extend the posts to wall depth.
            for vertex in obj.data.vertices:
                vertex.co.y = vertex.co.y * 4 + 0.20
            obj.data.update()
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


def trim_return(obj, depth):
    # Cut the rear overhang against the wall, keeping the shared source mesh intact.
    mesh = obj.data.copy()
    obj.data = mesh
    bm = bmesh.new()
    try:
        bm.from_mesh(mesh)
        bmesh.ops.bisect_plane(
            bm,
            geom=[*bm.verts, *bm.edges, *bm.faces],
            plane_co=(0, depth + 0.04, 0),
            plane_no=(0, 1, 0),
            clear_outer=True,
        )
        bm.to_mesh(mesh)
    finally:
        bm.free()


TILES = {"Clay": None, "Blue": (0.34, 0.61, 0.92, 1), "Verdigris": (0.22, 0.74, 0.57, 1)}


def finish_tiles(group, finish):
    """Treat the original albedo as a value map. Preserve relief and roughness."""
    tint = TILES[finish]
    if tint is None:
        return
    name = "Village tiles · " + finish
    for obj in group.objects:
        for slot in obj.material_slots:
            if not slot.material.name.startswith("MI_RoundTiles"):
                continue
            material = bpy.data.materials.get(name)
            if material is None:
                material = slot.material.copy()
                material.name = name
                tree = material.node_tree
                surface = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
                base = surface.inputs["Base Color"]
                source = base.links[0].from_socket
                grey = tree.nodes.new("ShaderNodeRGBToBW")
                colour = tree.nodes.new("ShaderNodeMixRGB")
                grey.location = surface.location - Vector((490, -320))
                colour.location = surface.location - Vector((255, -320))
                colour.blend_type = "MULTIPLY"
                colour.inputs[0].default_value = 1
                colour.inputs[2].default_value = tint
                tree.links.new(source, grey.inputs[0])
                tree.links.new(grey.outputs[0], colour.inputs[1])
                tree.links.new(colour.outputs[0], base)
            slot.link = "OBJECT"
            slot.material = material


def assemble(name, blocks, assets, tiles, plan):
    scene = bpy.data.scenes.new(name)
    bpy.context.window.scene = scene
    roofs = collection(name + " · Roof", scene.collection)
    for i, block in enumerate(blocks):
        label = f"{name} wing {i}" if i else name
        build_block(scene, label, block, assets, roofs, index=i)
    for group in roofs.children:
        finish_tiles(group, tiles)
    scene["village_plan"] = json.dumps(plan if isinstance(plan, dict) else {"levels": plan})
    scene["village_origin"] = [0, 0]
    scene["village_name"] = name
    scene["village_count"] = len(scene.objects)
    for i, obj in enumerate(scene.objects):
        obj["village_piece"] = i
    return scene


def build_block(scene, name, block, assets, roofs, make_group=collection, index=0):
    w, d, levels = block.w, block.d, block.levels
    if block.roof == "envelope":
        count = levels[0].get("storeys", 1)
        for level in range(count):
            label = name + (" · Envelope" if not level else f" · Floor {level + 1}")
            envelope.build(make_group(label, scene.collection), block, assets, level)
        outline.roof_mesh(
            make_group(name + " · Cover", roofs),
            block.edges,
            block.pitch,
            assets,
            count * levels[0].get("height", 3),
        )
        return
    wing = block.roof == "wing"

    def place(key, x, y, z, turn=0):
        obj = assets[key].copy()
        obj.asset_clear()
        obj["village_asset"] = key
        group.objects.link(obj)
        obj.location = (*block.point(x, y), z)
        obj.rotation_mode = "XYZ"
        obj.rotation_euler.z = (block.turn + turn) * math.pi / 2
        return obj

    for level, spec in enumerate(levels):
        z = level * 3
        if not level or block.roof != "spire":
            group = make_group(f"{name} · {level + 1} · Deck", scene.collection)
            cells = (
                outline.cells(block.edges) if block.edges else ((i, j) for i in range(w) for j in range(d))
            )
            ox, oy = (0, 0) if block.edges else (-w, -d)
            sx, sy = block.stair or (0, 0)
            for i, j in cells:
                if level and i == sx and j - sy in (1, 2):
                    continue
                place(
                    "Floor_WoodDark" if level or spec["finish"] == "Lime" else "Floor_Brick",
                    2 * i + 1 + ox,
                    2 * j + 1 + oy,
                    z,
                )
            if level:
                group = make_group(name + " · Stairs", scene.collection)
                for key in ("Stair_Interior_Simple", "Stair_Interior_Rails"):
                    place(key, 2 * sx + 1 + ox, 2 * sy + 2 + oy, 0)
        group = make_group(f"{name} · {level + 1} · Envelope", scene.collection)
        walls = [(0, "front", -w, -d), (1, "right", w, -d), (2, "back", w, d), (3, "left", -w, d)]
        if block.edges:
            walls = [(e.turn, str(i), 2 * e.x, 2 * e.y) for i, e in enumerate(block.edges)]
        for turn, side, x, y in walls:
            dx, dy = outline.DIRECTIONS[turn]
            if wing and side == "back":
                continue
            if not wing or turn < 2:
                place("Corner_ExteriorWide_Wood", x, y, z, turn)
            for i, code in enumerate(spec[side]):
                bay = place("Adjustable bay", x + (2 * i + 1) * dx, y + (2 * i + 1) * dy, z, turn)
                bay.name = f"{name} {level + 1} {side} {i + 1}"
                bay["village_row"] = f"{index}:{level}:{side}:{i}"
                mod = bay.modifiers["Facade"]
                mod.properties.inputs.Socket_2.value = (
                    "Open Arcade" if code == "O" else spec["finish"] + " " + KINDS[code]
                )
    group = make_group(name + " · Cover", roofs)
    top = 3 * len(levels)
    if block.edges:
        outline.roof_mesh(group, block.edges, block.pitch, assets, top)
        return
    if block.roof == "spire":
        place("Roof_Tower_RoundTiles", 0, 0, top)
        return
    tiles = place(f"Roof_RoundTiles_{2 * w}x{2 * d}", 0, 0, top)
    front = place(f"Roof_Front_Brick{2 * w}", 0, -d, top)
    if wing:
        trim_return(tiles, d)
        # Keep the entire ridge under the upper eaves, including the ridge caps.
        tiles.scale.z = front.scale.z = 0.60
        return
    place(f"Roof_Front_Brick{2 * w}", 0, d, top, 2)
    for side, slots in block.dormers.items():
        sign = 1 if side == "right" else -1
        for slot in slots:
            place(
                "Roof_Dormer_RoundTile",
                sign * (w - 1.86),
                sign * (slot * 2 + 1 - d),
                top + 1.03,
                0 if sign == 1 else 2,
            )
    chimney_side = -1 if d - 2 in block.dormers.get("right", []) else 1
    if d - 2 not in block.dormers.get("left" if chimney_side == -1 else "right", []):
        place("Prop_Chimney2", chimney_side * (w - 1), d - 1.6, top + 0.6)


def frame(scene, blocks, overhead=False):
    # Fit the projected bounds including asymmetric wings, long eaves and finials.
    camera = scene.camera
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    bounds = [
        obj.matrix_world @ Vector(v)
        for obj in scene.objects
        if "village_asset" in obj
        for v in obj.evaluated_get(dg).bound_box
    ]
    direction = Vector((0.18, -0.34, 1) if overhead else (0.64, -1, 0.37))
    if not overhead and len(blocks) > 1 and all(b.turn == 1 for b in blocks[1:]):
        direction = Vector((1, -0.48, 0.37) if len(blocks) == 2 else (1, -0.38, 0.46))
    rotation = (-direction).to_track_quat("-Z", "Y")
    local = [rotation.inverted() @ p for p in bounds]
    centre = Vector([(min(a) + max(a)) / 2 for a in zip(*local, strict=True)])
    distance = max(
        p.z - centre.z + max(abs(p.x - centre.x), abs(p.y - centre.y)) * camera.data.lens / 16
        for p in local
    )
    camera.location = rotation @ (centre + Vector((0, 0, distance)))
    camera.rotation_euler = rotation.to_euler()


def stage(scene, blocks, active=None):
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
    camera.data.lens = 47
    frame(scene, blocks)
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
    if active is None and blocks[0].roof == "envelope":
        active = next(o for o in scene.objects if o.get("village_asset") == "Envelope Shell")
    elif active is None:
        active = scene.objects[scene.name + (" 1 0 1" if blocks[0].edges else " 1 front 1")]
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
    parser.add_argument("--skeleton", type=Path)
    parser.add_argument("--render", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    spec = json.loads(args.spec.read_text())
    rig = ROOT / "assets/authored/village-bay.blend"
    if spec["version"] != 1 or hashlib.sha256(rig.read_bytes()).hexdigest() != spec["rig"]:
        raise ValueError("Check spec version and hydrate the bay rig with Git LFS")
    plans = spec["plans"]
    layouts = {name: layout(levels) for name, levels in plans.items()}
    if args.skeleton:
        outline.solver = outline.load_solver(args.skeleton)
    elif any(blocks[0].edges for blocks in layouts.values()):
        raise ValueError("Provide --skeleton for outline plans")
    if not layouts or any(
        not name.isascii() or not name.isalnum() or len(name) > 24 or name == "Parts" for name in plans
    ):
        raise ValueError("Use short alphanumeric scene names")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    source = bpy.context.scene
    source.name = "Parts"
    assets = library(
        args.archive,
        [(w // 2, d // 2) for w, depths in ROOFS.items() for d in depths],
        rig,
    )
    for i, obj in enumerate(assets.values()):
        display = obj.copy()
        display.asset_clear()
        source.collection.objects.link(display)
        if obj.name in source.collection.objects:
            source.collection.objects.unlink(obj)
        display.location = ((i % 5) * 10, (i // 5) * 16, 0)
    thumbnails(assets)
    args.output.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(args.output / "village_resize.zip", "w", zipfile.ZIP_DEFLATED) as addon:
        addon.write(HERE / "village_resize.py", "village_resize/__init__.py")
        addon.write(HERE / "village_outline.py", "village_resize/village_outline.py")
        if args.skeleton:
            addon.write(args.skeleton, "village_resize/" + outline.WHEEL)
        for module in ("floorplan", "village_interior"):
            addon.write(HERE / (module + ".py"), "village_resize/" + module + ".py")
        addon.write(HERE / "village_envelope.py", "village_resize/village_envelope.py")
        addon.write(HERE / "village.py", "village_resize/village.py")
    (args.output / "open_village.py").write_text((HERE / "village_session.py").read_text())
    scenes = []
    for name, blocks in layouts.items():
        plan = plans[name]
        tiles = plan.get("tiles", "Clay") if isinstance(plan, dict) else "Clay"
        scene = assemble(name, blocks, assets, tiles, plan)
        stage(scene, blocks)
        scenes.append(scene)
    bpy.context.window.scene = scenes[0]
    # Open in a working view with clearance for the drag handles on all four sides.
    camera = scenes[0].camera
    bounds = [o.location for o in scenes[0].objects if "village_asset" in o]
    target = Vector([(min(a) + max(a)) / 2 for a in zip(*bounds, strict=True)])
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            view = area.spaces.active.region_3d
            view.view_perspective = "ORTHO"
            view.view_rotation = Vector((-0.5, 0.82, -0.82)).to_track_quat("-Z", "Y")
            view.view_location = target
            view.view_distance = max(18, (camera.location - target).length * 0.78)
            area.spaces.active.overlay.show_overlays = False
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
            for group in scene.collection.children:
                if len(layouts[scene.name]) > 1 and " · 2 · " in group.name:
                    group.hide_render = True
            count = layouts[scene.name][0].levels[0].get("storeys", 1)
            for floor in range(count, 1, -1):
                frame(scene, layouts[scene.name], True)
                scene.render.filepath = str(args.output.resolve() / f"{scene.name}-floor{floor}.png")
                bpy.ops.render.render(write_still=True)
                scene.collection.children[f"{scene.name} · Floor {floor}"].hide_render = True
            frame(scene, layouts[scene.name], True)
            scene.render.filepath = str(args.output.resolve() / (scene.name + "-open.png"))
            bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
