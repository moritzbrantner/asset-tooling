"""Arcania's board in the round (docs/arcania-board.md): miniatures in parts, beasts, engines, buildings and the ground they stand on.

``arguments`` are the schema version and ``part``: ``people`` (in parts), ``creatures`` (beasts and engines) or ``places`` (buildings,
marks and the rim of the board, and the hexes' faces). Everything of a run shares one picture. It holds no colours but how
light or dark a brush would leave each spot (``tone``: 0.4 linear is the slot's own colour), and ``COLOR_0`` names the colour
slot of a face, so a game paints a figure in any colours without another picture. Only the hexes' faces are in colour.
"""
import base64
import math
import os
import tempfile

import bpy
import numpy as np
from mathutils import Matrix

RECIPE = "arcania-board-v1"
# The colours a consumer gives a figure. A face's slot is an index into this list, in COLOR_0's red as index / 255.
SLOTS = ("cloth", "cloth2", "team", "trim", "plate", "steel", "leather", "dark", "skin", "hair", "wood", "glow", "stone", "moss", "ink", "eye")
MID = 0xAAAAAA  # 0.4 in linear light: a slot's own colour
BRUSH = {
    "cloth": ("cloth", {}), "cloth2": ("cloth", {}), "team": ("cloth", {}), "trim": ("metal", dict(sheen=.20)), "plate": ("metal", dict(sheen=.38)), "steel": ("metal", dict(sheen=.42)), "leather": ("leather", {}),
    "dark": ("leather", {}), "skin": ("skin", {}), "hair": ("hair", {}), "wood": ("wood", {}), "glow": ("skin", dict(edge=.5, under=.10, crease=.3)), "stone": ("stone", dict(edge=.62)), "moss": ("leaf", {}),
}
PARTS = ("people", "creatures", "places")


def paints():
    out = {slot: (MID, kind, dict(more)) for slot, (kind, more) in BRUSH.items()}
    out |= {f"{slot}.in": (0x6E6E6E, "cloth") for slot in ("cloth", "cloth2", "team", "hair")}
    # Eyes are dark and light whether they ship or are only baked; the rest here only the bake sees.
    return out | {"ink": (0x3C3C3C, "flat"), "eye": (0xF4F4F4, "flat"), "d.light": (0xDCDCDC, "metal"), "d.mid": (0x8E8E8E, "leather"), "d.dark": (0x3C3C3C, "flat"), "d.skin": (MID, "skin", dict(crease=.8)),
                  "iris": (0x4A4A4A, "flat"), "lip": (0x7C7C7C, "flat")}


def slot_of(paint):
    return SLOTS.index(paint.split(".")[0])


def slotted(obj, shape, order):
    """Writes each face's colour slot into COLOR_0."""
    mesh = obj.data
    layer = mesh.color_attributes.new("Color", "FLOAT_COLOR", "CORNER")
    mesh.color_attributes.active_color = layer
    mesh.attributes.default_color_name = "Color"
    for polygon in mesh.polygons:
        slot = slot_of(order[polygon.material_index])
        for loop in polygon.loop_indices:
            layer.data[loop].color = (slot / 255, 0, 0, 1)


def unwrap(objects, margin=.0011, angle=74):
    """Hundreds of small pieces in one picture: the gaps between them are a texel or two, or they would fill it."""
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=margin, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(margin=margin, rotate=True)
    bpy.ops.object.mode_set(mode="OBJECT")


def generate(output_path, arguments, inputs):
    if set(arguments) != {"schemaVersion", "part", "texture", "samples"} or arguments["schemaVersion"] != 1 or arguments["part"] not in PARTS:
        raise ValueError(f"arcania-board arguments must be {{schemaVersion: 1, part: {PARTS}, texture, samples}}")
    S = inputs.load_source("shapes")
    figures = inputs.load_source("figures")
    figures["use"](S)
    S["unwrap"] = unwrap
    S["fresh"]()
    bpy.context.scene.render.bake.margin_type = "EXTEND"  # what lies between the pieces is grey too, for the smaller levels of the picture
    S["use_paints"](paints(), height=1.0, foot=.70, crease=.20)
    kinds = {}
    groups = []  # (name of the skeleton, its joints, {piece: (shape, detail)})
    if arguments["part"] == "places":
        places = inputs.load_source("places")
        places["use"](S, figures)
        groups.append((None, None, {name: build() for name, build in places["PIECES"].items()}))
    else:
        people = inputs.load_source("people")
        people["use"](S, figures)
        if arguments["part"] == "people":
            groups.append(("people", people["BONES"], {name: build() for name, build in people["PARTS"].items()}))
        else:
            creatures = inputs.load_source("creatures")
            creatures["use"](S, figures, people)
            for name, build in creatures["CREATURES"].items():
                kinds[name], bones, pieces = build()
                groups.append((name, bones, pieces))
    lows, details, moved, facts = [], [], [], {}
    for rig_name, bones, pieces in groups:
        rig = S["armature"](f"rig.{rig_name}", bones) if bones else None
        for name, (shape, detail) in pieces.items():
            order = sorted(set(shape.M))
            obj = shape.object(name, rig)
            slotted(obj, shape, order)
            obj.data.set_sharp_from_angle(angle=math.radians(50))
            # Every piece in a place of its own while light and shade are painted.
            offset = (len(lows) % 16) * 4.0, (len(lows) // 16) * 4.0
            both = [obj]
            if detail.F:
                more = detail.object(f"{name}.detail")
                more.data.set_sharp_from_angle(angle=math.radians(50))
                details.append(more)
                both.append(more)
            for one in both:
                one.data.transform(Matrix.Translation((offset[0], offset[1], 0)))
            moved.append((obj, offset))
            lows.append(obj)
            facts[name] = {"rig": rig_name, "triangles": S["triangles"](obj)}
    material = S["paint_bake"](lows, details, "tone", arguments["texture"], None, samples=arguments["samples"], extrusion=.012)
    for obj, offset in moved:
        obj.data.transform(Matrix.Translation((-offset[0], -offset[1], 0)))
    image = next(node.image for node in material.node_tree.nodes if node.type == "TEX_IMAGE")
    # The picture travels beside the scene, as the grey it is.
    pixels = np.empty(len(image.pixels), np.float32)
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(-1, 4)
    pixels[:, :3] = (pixels[:, :3] @ np.array([.2126, .7152, .0722], np.float32))[:, None]
    image.pixels.foreach_set(pixels.ravel())
    image.update()
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, "tone.webp")
        settings = bpy.context.scene.render.image_settings
        settings.file_format, settings.color_mode, settings.quality = "WEBP", "RGB", 80
        image.save_render(path)
        with open(path, "rb") as file:
            tone = base64.b64encode(file.read()).decode()
    everything = [obj for obj in bpy.data.objects if obj.type in ("MESH", "ARMATURE")]
    S["select"](everything, everything[0])
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True, export_normals=True, export_tangents=False, export_vertex_color="ACTIVE", export_all_vertex_colors=False,
        export_active_vertex_color_when_no_material=True, export_image_format="JPEG", export_jpeg_quality=80, export_skins=True, export_influence_nb=4, export_def_bones=False, export_morph=False, export_animations=False, export_cameras=False, export_lights=False, export_extras=False)
    made = {"recipe": RECIPE, "unit": "meter", "axes": "right-handed-y-up", "slots": list(SLOTS), "pieces": facts, "tone": {"webp": tone, "edge": arguments["texture"], "slotColour": .4}}
    if arguments["part"] != "places":
        return made | {"rigs": kinds}
    scene = places["paint_ground"](arguments["texture"], arguments["samples"])
    with tempfile.TemporaryDirectory() as folder:
        scene.render.filepath = os.path.join(folder, "ground.webp")
        scene.render.use_file_extension = False
        bpy.ops.render.render(write_still=True)
        with open(scene.render.filepath, "rb") as file:
            made["ground"] = {"webp": base64.b64encode(file.read()).decode(), "edge": arguments["texture"], "faces": list(places["GROUND"]), "span": 1.16}
    return made
