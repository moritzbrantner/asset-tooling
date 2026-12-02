"""Review renders of the procedural shingle roof pilot (docs/procedural-materials.md#pilot-outpost-roof): the kit's
current shingle roof, the `roof.shingle` parity port and the `roof.shingle.rich` look side by side, from the Greyhaven
game camera and close up, pristine and worn, plus the slate variant against `roof.slate`.

    <blender 5.2.2> -b --factory-startup -P scripts/review-procedural-roof.py -- --pilot <pilot out> --out review/procedural-roof

<pilot out> is the --out directory of scripts/build-procedural-roof.ts; its `<variant>/roof*.glb` are the PNG GLBs before
the KTX2 pass (Blender reads no KTX2). Each panel is the same scene: two `outpost.kit.roof` modules (a 4 m run) over a
plain stand-in wall, on a stand-in ground under one sun and a sky colour, rendered with Cycles on the CPU. The game
camera is 12 m from the roof, pitched down 0.42 rad, with a 50 degree field of view; the close shot is 3.5 m away.
Panels are rendered one by one with the same framing and stitched left to right.

`shingle-dropped-<shot>.jpg` shows the wear-mask route a game shader takes instead of the baked `missing` (which can only
repeat its holes every metre): the kit's baked wear 1 on the left, then the pristine `roof.shingle` and
`roof.shingle.rich` modules whose material drops units itself. Per pixel it reads the unit id from the mask's R
(closest filtering), hashes it with the tile `floor(uv)` and the module's origin with the game's nested lowbias32
(`unit_hash`; shader nodes have no integer hash, so it is looked up from a table per module), and where that hash is
below 7 % of the wear (1 here) turns towards the dark brown recess by the mask's A (linear filtering), flat and rough
in the hole.
Only holes are shown; grime and moss are left out.
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector

PANEL = (640, 720)
SHOTS = {"game": (12.0, 0.42, 0.0), "close": (3.5, 0.5, 0.35)}   # distance, pitch, yaw
TARGET = {"game": (0, 0, 3.2), "close": (0.4, -1.6, 4.4)}          # Blender coordinates: the slope faces -Y
SHINGLE = (("current", "Kit today"), ("procedural-shingle", "roof.shingle"), ("procedural-shingle-rich", "roof.shingle.rich"))
SLATE = (("current", "roof.slate.glb"), ("procedural-slate", "roof.slate.glb"))
UNIT_IDS, MISSING_SHARE, RECESS_HOLE, WEAR = 64, 0.07, 0.75, 1.0


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    opts = dict(zip(argv[::2], argv[1::2]))
    if set(opts) != {"--pilot", "--out"}:
        raise SystemExit("usage: -- --pilot <directory> --out <directory>")
    return os.path.abspath(opts["--pilot"]), os.path.abspath(opts["--out"])


def flat_material(name, colour, roughness=0.95):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = colour + (1,)
    bsdf.inputs["Roughness"].default_value = roughness
    return mat


def box(name, lo, hi, mat):
    mesh = bpy.data.meshes.new(name)
    (x0, y0, z0), (x1, y1, z1) = lo, hi
    verts = [(x, y, z) for z in (z0, z1) for y in (y0, y1) for x in (x0, x1)]
    faces = [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)]
    mesh.from_pydata(verts, [], faces)
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def stage():
    scene = bpy.context.scene
    for obj in list(scene.objects):
        bpy.data.objects.remove(obj)
    ground = box("review-ground", (-40, -40, -0.1), (40, 40, 0), flat_material("review-ground", (0.16, 0.15, 0.11)))
    # A stand-in wall block under the roof: the 6 m span between the outer wall faces, 3.6 m high.
    wall = box("review-wall", (-2, -3, 0), (2, 3, 3.6), flat_material("review-wall", (0.62, 0.58, 0.5)))
    camera = bpy.data.objects.new("review-camera", bpy.data.cameras.new("review-camera"))
    camera.data.lens_unit = "FOV"
    camera.data.angle = math.radians(50)
    scene.collection.objects.link(camera)
    scene.camera = camera
    sun = bpy.data.objects.new("review-sun", bpy.data.lights.new("review-sun", "SUN"))
    sun.data.energy = 3.5
    sun.data.angle = math.radians(2)
    sun.rotation_euler = (math.radians(50), math.radians(10), math.radians(35))
    scene.collection.objects.link(sun)
    world = bpy.data.worlds.new("review-world")
    world.use_nodes = True
    background = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    background.inputs[0].default_value = (0.55, 0.62, 0.72, 1.0)
    background.inputs[1].default_value = 0.8
    scene.world = world
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.cycles.seed = 0
    scene.view_settings.view_transform = "AgX"
    scene.render.resolution_x, scene.render.resolution_y = PANEL
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    return scene, camera, {ground, wall, camera, sun}


def place(path, x):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = set(bpy.data.objects) - before
    for obj in new:
        if obj.parent is None:
            obj.location = (x, 0, 0)
    return new


def upstream_image(socket):
    """The image texture node a material input is fed from, through any colour factor nodes."""
    pending = [link.from_node for link in socket.links]
    while pending:
        n = pending.pop()
        if n.type == "TEX_IMAGE":
            return n
        pending += [link.from_node for i in n.inputs for link in i.links]
    raise SystemExit("the roof material has no base colour texture")


def lowbias32(v):
    """Chris Wellons' lowbias32, the game shader's avalanching integer hash (mmorpg web/src/world/outpost-wear.ts)."""
    v &= 0xFFFFFFFF
    v ^= v >> 16
    v = (v * 0x7FEB352D) & 0xFFFFFFFF
    v ^= v >> 15
    v = (v * 0x846CA68B) & 0xFFFFFFFF
    return v ^ (v >> 16)


def unit_hash(unit, tile_x, tile_y, placement):
    """One occurrence of a roof unit, as the game hashes it: nested, so the keys avalanche into each other. A XOR of
    the keys times constants is linear and drops units in lattices: runs and columns of holes."""
    return lowbias32(unit ^ lowbias32((tile_x + 32768) ^ lowbias32((tile_y + 32768) ^ lowbias32(placement))))


def placement_key(location):
    """The game's placement key: the module origin to the centimetre, in glTF axes (Blender's x, z, -y)."""
    x, y, z = (int(math.floor(c * 100.0 + 0.5)) & 0xFFFFFFFF for c in (location.x, location.z, -location.y))
    return ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) & 0xFFFFFFFF


def drop_table(mat, objects):
    """The drops of the module that uses ``mat``: per tile it covers and per unit id, whether the unit is gone at
    ``WEAR`` (R) and the recess's darkness (G, from a second hash of the same key)."""
    bpy.context.view_layer.update()
    meshes = [obj for obj in objects if obj.type == "MESH" and any(slot.material == mat for slot in obj.material_slots)]
    tiles = set()
    for obj in meshes:
        index = [i for i, slot in enumerate(obj.material_slots) if slot.material == mat]
        uvs = obj.data.uv_layers.active.data
        for poly in obj.data.polygons:
            if poly.material_index in index:
                for loop in poly.loop_indices:
                    u, v = uvs[loop].uv
                    tiles.add((math.floor(u), math.floor(1.0 - v)))
                    tiles.add((math.floor(u + 0.5), math.floor(1.0 - v)))
    tx0, ty0 = min(t[0] for t in tiles), min(t[1] for t in tiles)
    nx, ny = max(t[0] for t in tiles) - tx0 + 1, max(t[1] for t in tiles) - ty0 + 1
    placement = placement_key(meshes[0].matrix_world.translation)
    pixels = np.zeros((nx * ny, UNIT_IDS, 4), dtype=np.float32)
    pixels[..., 3] = 1
    for ty in range(ny):
        for tx in range(nx):
            for unit in range(UNIT_IDS):
                h = unit_hash(unit, tx0 + tx, ty0 + ty, placement)
                pixels[ty * nx + tx, unit, 0] = float((h >> 8) / 16777216.0 < MISSING_SHARE * WEAR)
                pixels[ty * nx + tx, unit, 1] = (lowbias32(h) & 255) / 255.0
    table = bpy.data.images.new(f"{mat.name}-drops", UNIT_IDS, nx * ny, alpha=False, float_buffer=True)
    table.colorspace_settings.name = "Non-Color"
    table.pixels.foreach_set(pixels.ravel())   # row 0 at the bottom: lookups use the same order
    return table, (tx0, ty0, nx, ny)


def drop_units(mask_path):
    """Make every imported `outpost-shingle` material drop roof units by the wear mask, as a game shader would."""
    def node(tree, kind, **props):
        n = tree.nodes.new(kind)
        for key, value in props.items():
            setattr(n, key, value)
        return n

    def math(tree, op, a, b=None):
        n = node(tree, "ShaderNodeMath", operation=op)
        for i, value in enumerate((a, b)):
            if value is None:
                continue
            if isinstance(value, (int, float)):
                n.inputs[i].default_value = value
            else:
                tree.links.new(value, n.inputs[i])
        return n.outputs[0]

    image = bpy.data.images.load(mask_path, check_existing=True)
    image.colorspace_settings.name = "Non-Color"
    image.alpha_mode = "CHANNEL_PACKED"

    def apply(objects):
        for mat in {slot.material for obj in objects if obj.type == "MESH" for slot in obj.material_slots if slot.material}:
            if not mat.name.startswith("outpost-shingle") or mat.get("drops-units"):
                continue
            mat["drops-units"] = True
            tree = mat.node_tree
            bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
            colour_tex = upstream_image(bsdf.inputs["Base Color"])
            uv = colour_tex.inputs["Vector"].links[0].from_socket if colour_tex.inputs["Vector"].links else node(tree, "ShaderNodeTexCoord").outputs["UV"]
            ids = node(tree, "ShaderNodeTexImage", image=image, interpolation="Closest")
            cover = node(tree, "ShaderNodeTexImage", image=image, interpolation="Linear")
            tree.links.new(uv, ids.inputs["Vector"])
            tree.links.new(uv, cover.inputs["Vector"])
            rgb = node(tree, "ShaderNodeSeparateColor")
            tree.links.new(ids.outputs["Color"], rgb.inputs[0])
            unit = math(tree, "FLOOR", math(tree, "MULTIPLY", rgb.outputs[0], UNIT_IDS))
            # Shader nodes have no integer hash, so the module's drops come from a table the script fills with the
            # game's hash: one row per tile of the module, one column per unit id; R gone, G the recess darkness.
            table, (tx0, ty0, nx, ny) = drop_table(mat, objects)
            tile = node(tree, "ShaderNodeSeparateXYZ")
            tree.links.new(uv, tile.inputs[0])
            # The unit at the row's u = 0 straddles the tile seam: both its halves take the seam's tile, as in the game.
            seam_at = node(tree, "ShaderNodeCombineXYZ")
            seam_at.inputs[0].default_value = 0.5 / image.size[0]
            tree.links.new(tile.outputs[1], seam_at.inputs[1])
            seam = node(tree, "ShaderNodeTexImage", image=image, interpolation="Closest")
            tree.links.new(seam_at.outputs[0], seam.inputs["Vector"])
            seam_rgb = node(tree, "ShaderNodeSeparateColor")
            tree.links.new(seam.outputs["Color"], seam_rgb.inputs[0])
            seam_unit = math(tree, "FLOOR", math(tree, "MULTIPLY", seam_rgb.outputs[0], UNIT_IDS))
            straddles = node(tree, "ShaderNodeMath", operation="COMPARE")
            tree.links.new(unit, straddles.inputs[0])
            tree.links.new(seam_unit, straddles.inputs[1])
            straddles.inputs[2].default_value = 0.5
            column = node(tree, "ShaderNodeMix", data_type="FLOAT")
            tree.links.new(straddles.outputs[0], column.inputs[0])
            tree.links.new(math(tree, "FLOOR", tile.outputs[0]), column.inputs[2])
            tree.links.new(math(tree, "FLOOR", math(tree, "ADD", tile.outputs[0], 0.5)), column.inputs[3])
            tx = math(tree, "SUBTRACT", column.outputs[0], tx0)
            ty = math(tree, "SUBTRACT", math(tree, "FLOOR", math(tree, "SUBTRACT", 1.0, tile.outputs[1])), ty0)   # glTF's v
            lookup = node(tree, "ShaderNodeCombineXYZ")
            tree.links.new(math(tree, "DIVIDE", math(tree, "ADD", unit, 0.5), UNIT_IDS), lookup.inputs[0])
            tree.links.new(math(tree, "DIVIDE", math(tree, "ADD", math(tree, "ADD", math(tree, "MULTIPLY", ty, nx), tx), 0.5), nx * ny), lookup.inputs[1])
            drops = node(tree, "ShaderNodeTexImage", image=table, interpolation="Closest", extension="CLIP")
            tree.links.new(lookup.outputs[0], drops.inputs["Vector"])
            shade = node(tree, "ShaderNodeSeparateColor")
            tree.links.new(drops.outputs["Color"], shade.inputs[0])
            gone = math(tree, "GREATER_THAN", shade.outputs[0], 0.5)
            amount = math(tree, "MULTIPLY", gone, cover.outputs["Alpha"])
            hole = math(tree, "MULTIPLY", gone, math(tree, "GREATER_THAN", cover.outputs["Alpha"], RECESS_HOLE - 0.01))
            # The baked recess is 0.3-0.46 x the sRGB colour; shading is linear, so that is about 0.07-0.18 here.
            dark = math(tree, "ADD", math(tree, "MULTIPLY", shade.outputs[1], 0.11), 0.07)
            base = bsdf.inputs["Base Color"].links[0].from_socket
            recess = node(tree, "ShaderNodeMix", data_type="RGBA", blend_type="MULTIPLY")
            recess.inputs[0].default_value = 1.0
            tree.links.new(base, recess.inputs[6])
            tree.links.new(dark, recess.inputs[7])
            mix = node(tree, "ShaderNodeMix", data_type="RGBA")
            tree.links.new(amount, mix.inputs[0])
            tree.links.new(base, mix.inputs[6])
            tree.links.new(recess.outputs[2], mix.inputs[7])
            tree.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
            rough_in = bsdf.inputs["Roughness"]
            rough = rough_in.links[0].from_socket if rough_in.links else None
            rough_mix = node(tree, "ShaderNodeMix", data_type="FLOAT")
            tree.links.new(hole, rough_mix.inputs[0])
            if rough is not None:
                tree.links.new(rough, rough_mix.inputs[2])
            else:
                rough_mix.inputs[2].default_value = rough_in.default_value
            rough_mix.inputs[3].default_value = 0.95
            tree.links.new(rough_mix.outputs[0], rough_in)
            normal_map = next((n for n in tree.nodes if n.type == "NORMAL_MAP"), None)
            if normal_map is not None:
                strength = normal_map.inputs["Strength"].default_value
                tree.links.new(math(tree, "MULTIPLY", math(tree, "SUBTRACT", 1.0, hole), strength), normal_map.inputs["Strength"])
    return apply


def aim(camera, target, distance, pitch, yaw=0.0):
    d = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    camera.location = Vector(target) + d * distance
    camera.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()


def render_panels(scene, camera, keep, glbs, shot, out, name, hooks=None):
    panels = []
    for index, glb in enumerate(glbs):
        for obj in list(scene.objects):
            if obj not in keep:
                bpy.data.objects.remove(obj)
        for x in (-1.0, 1.0):
            placed = place(glb, x)
            if hooks and hooks[index]:
                hooks[index](placed)
        aim(camera, TARGET[shot], *SHOTS[shot])
        scene.render.filepath = os.path.join(out, f".{name}-{index}.png")
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(scene.render.filepath)
        panels.append(np.array(image.pixels[:], dtype=np.float32).reshape(PANEL[1], PANEL[0], 4))
        bpy.data.images.remove(image)
        os.remove(scene.render.filepath)
    stitched = np.concatenate(panels, axis=1)
    for k in range(1, len(panels)):
        stitched[:, k * PANEL[0] - 1:k * PANEL[0] + 1, :3] = 1.0   # thin dividers
    image = bpy.data.images.new(name, stitched.shape[1], stitched.shape[0])
    image.pixels[:] = stitched.ravel()
    path = os.path.join(out, f"{name}.jpg")
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 88
    image.save_render(path, scene=scene)
    scene.render.image_settings.file_format = "PNG"
    print(f"wrote {path}")


def main():
    pilot, out = args()
    os.makedirs(out, exist_ok=True)
    scene, camera, keep = stage()
    only = os.environ.get("REVIEW_ONLY", "")
    for shot in SHOTS:
        for state, glb in (("pristine", "roof.glb"), ("worn", "roof.worn.glb")):
            name = f"shingle-{state}-{shot}"
            if only and only not in name:
                continue
            render_panels(scene, camera, keep, [os.path.join(pilot, side, glb) for side, _ in SHINGLE], shot, out, name)
        name = f"shingle-dropped-{shot}"
        if not only or only in name:
            sides = [side for side, _ in SHINGLE]
            glbs = [os.path.join(pilot, sides[0], "roof.worn.glb")] + [os.path.join(pilot, side, "roof.glb") for side in sides[1:]]
            hooks = [None] + [drop_units(os.path.join(pilot, side, "wear-mask.png")) for side in sides[1:]]
            render_panels(scene, camera, keep, glbs, shot, out, name, hooks)
        if not only or only in f"slate-{shot}":
            render_panels(scene, camera, keep, [os.path.join(pilot, side, glb) for side, glb in SLATE], shot, out, f"slate-{shot}")


main()
