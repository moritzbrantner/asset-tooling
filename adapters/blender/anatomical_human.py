"""Anatomical humans: a clothed, rigged person from MakeHuman's CC0 base mesh (MPFB) and one design file.

The base mesh, targets, skins, eyes, hair and shoes are MakeHuman's CC0 assets, loaded through the MPFB add-on. The
clothes are cut here from the base mesh's own ``helper-tights`` and ``helper-skirt`` surfaces, which follow every body
shape and already carry the rig's weights, so a garment fits any design without refitting. The rig is MPFB's
``game_engine`` rig, whose joints have the motion libraries' names.

A person is data (``adapters/blender/anatomical-humans/*.json``):

- ``macro``: MakeHuman's gender, age, muscle, weight, height, proportions and race mix; ``targets``: extra shape targets.
- ``skin``, ``parts``: the skin and the eyes, brows, lashes, teeth, tongue, hair, beard and shoes; a part may be ``tint``ed (sRGB)
  and held to a number of ``triangles`` and a ``texture`` edge in pixels.
- ``garments``: what they wear. ``{"garment", "look"}`` is a garment every body shares (``garment_patterns``): cut by one
  sewing pattern, fallen as real cloth (``draped_garments``) and dyed, trimmed and cut open by its look (``garment_looks``).
  Anything plainer is cut from the helpers in place, with a ``cut`` (one of ``CUTS``), fabric, colour and ease in metres.

- ``apron``: made from the front of the dress or tunic; ``headwear``: caps, scarves, hoods and hats (``head_cloths``).

Body faces under a garment are removed, so nothing pokes through in motion. What some look of a worn garment lays bare is
kept as objects of its own (``UNDER``), to be shown with that look only.
"""
import importlib
import json
import math
import os
import runpy
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.kdtree import KDTree

import draped_garments
import garment_looks
import garment_patterns
import head_cloths
import skirt_motion
from garment_patterns import group_vertices
import limb_joints
from library_motion import joint_names, smooth

SEED = 1
FABRICS = {"wool": ("cloth_tile", "wool"), "linen": ("cloth_tile", "linen"), "leather": ("leather_tile", "leather")}
CUTS = ("top", "skirt", "trousers", "belt")
PEOPLE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "anatomical-humans", "people")


def mpfb(module, name):
    for loaded in list(sys.modules):
        if loaded.endswith("mpfb." + module):
            return getattr(importlib.import_module(loaded), name)
    raise RuntimeError("the MPFB add-on is not enabled")


def asset(kind, name):
    path = mpfb("services.assetservice", "AssetService").find_asset_absolute_path(name, asset_subdir=kind)
    if not path:
        raise RuntimeError(f"the MakeHuman assets have no {kind}/{name}")
    return path


# --- fabric ---------------------------------------------------------------------------------------------------------

def fabric_material(name, fabric, colour, painters, tile_cache={}):
    """A tiling cloth or leather in ``colour`` (linear RGB); the weave's relief is the painters'."""
    if fabric not in tile_cache:
        painter, surface = FABRICS[fabric]
        base, height = painters[painter](np.random.RandomState(SEED), surface)[:2]
        tile_cache[fabric] = (base / base.mean(axis=(0, 1), keepdims=True), height)
    tone, height = tile_cache[fabric]
    size = height.shape[0]
    grey = tone.mean(axis=-1, keepdims=True)
    # Image pixels of an sRGB image are display values: encode the linear colour.
    linear = np.clip(np.array(colour)[None, None, :] * grey, 0, 1)
    encoded = np.where(linear <= .0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - .055)
    gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * 1.6
    gy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * 1.6
    normal = np.stack([-gx, -gy, np.ones_like(height)], -1)
    normal /= np.linalg.norm(normal, axis=-1, keepdims=True)
    material = bpy.data.materials.new(name)
    tree = material.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Roughness"].default_value = .55 if fabric == "leather" else .92
    for pixels, suffix, socket in ((encoded, "colour", "Base Color"), (normal * .5 + .5, "normal", "Normal")):
        image = bpy.data.images.new(f"{name}.{suffix}", size, size, alpha=False)
        if suffix == "normal":
            image.colorspace_settings.name = "Non-Color"
        image.pixels.foreach_set(np.concatenate([pixels, np.ones((size, size, 1))], -1).astype(np.float32).ravel())
        image.file_format = "PNG"
        image.pack()
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = image
        if suffix == "normal":
            bump = tree.nodes.new("ShaderNodeNormalMap")
            tree.links.new(node.outputs["Color"], bump.inputs["Color"])
            tree.links.new(bump.outputs["Normal"], shader.inputs[socket])
        else:
            tree.links.new(node.outputs["Color"], shader.inputs[socket])
    return material


# --- cutting --------------------------------------------------------------------------------------------------------

def shape(piece, offset, thickness):
    """Subdivides once, moves every vertex by ``offset(co, normal)`` and gives the cloth ``thickness`` at its hems."""
    mesh = bmesh.new()
    mesh.from_mesh(piece.data)
    # Even out a cut edge that steps between edge loops, then smooth the surface off the body's muscles.
    for _ in range(4):
        rim = [v for v in mesh.verts if any(e.is_boundary for e in v.link_edges)]
        moved = {}
        for v in rim:
            near = [e.other_vert(v).co for e in v.link_edges if e.is_boundary]
            if len(near) == 2:
                moved[v] = v.co.lerp((near[0] + near[1]) / 2, .5)
        for v, co in moved.items():
            v.co = co
    for _ in range(6):
        bmesh.ops.smooth_vert(mesh, verts=[v for v in mesh.verts if not v.is_boundary], factor=.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    draped_garments.in_order(mesh)
    bmesh.ops.subdivide_edges(mesh, edges=mesh.edges[:], cuts=1, use_grid_fill=True, smooth=.6)
    mesh.normal_update()
    normals = {v: v.normal.copy() for v in mesh.verts}
    for v, normal in normals.items():
        v.co += offset(v.co, normal)
    mesh.normal_update()
    rim = [e for e in mesh.edges if e.is_boundary]
    turned = bmesh.ops.extrude_edge_only(mesh, edges=rim) if thickness else {"geom": []}
    for v in (x for x in turned["geom"] if isinstance(x, bmesh.types.BMVert)):
        v.co -= Vector(normals.get(v, v.normal)) * thickness
    mesh.to_mesh(piece.data)
    mesh.free()


def project_uvs(piece, metres):
    """Box-projected UVs, one tile per ``metres``; a weave this fine hides the seams."""
    mesh = piece.data
    while mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    layer = mesh.uv_layers.new(name="UVMap")
    for polygon in mesh.polygons:
        n = [abs(x) for x in polygon.normal]
        axis = n.index(max(n))
        a, b = [(1, 2), (0, 2), (0, 1)][axis]
        for loop in polygon.loop_indices:
            co = mesh.vertices[mesh.loops[loop].vertex_index].co
            layer.data[loop].uv = (co[a] / metres, co[b] / metres)


def limb_ease(rig, amount, sleeve):
    """The ease at a point: ``amount`` on the trunk, ``sleeve`` out along the arms."""
    shoulder = abs(rig.data.bones["upperarm_l"].head_local.x)

    def ease(co):
        t = min(max((abs(co.x) - shoulder * .85) / .08, 0), 1)
        return amount + (sleeve - amount) * t
    return ease


def strap(rig, name, under, z, width, ease, count=48):
    """A level belt round the garments ``under`` it, with a buckle-less overlap at the front; weights from the cloth it
    lies on."""
    points = [(v.co.copy(), o, v.index) for o in under for v in o.data.vertices if abs(v.co.z - z) < width * .55 and abs(v.co.x) < .3]
    if not points:
        raise RuntimeError("a belt needs a garment at the waist")
    middle = Vector((0, sum(p[0].y for p in points) / len(points), z))
    radius = np.zeros(count)
    for co, _, _ in points:
        slot = int(round(math.atan2(co.y - middle.y, co.x) / math.tau * count)) % count
        radius[slot] = max(radius[slot], math.hypot(co.x, co.y - middle.y))
    filled = np.flatnonzero(radius)
    radius = np.interp(np.arange(count), filled, radius[filled], period=count)
    for _ in range(3):
        radius = np.maximum(radius, (np.roll(radius, 1) + np.roll(radius, -1)) / 2)
    rows = [(ease, -.5), (ease + .004, -.42), (ease + .004, .42), (ease, .5), (-.004, .5), (-.004, -.5)]
    verts, faces = [], []
    for i in range(count):
        a = math.tau * i / count
        verts += [middle + Vector((math.cos(a) * (radius[i] + out), math.sin(a) * (radius[i] + out), up * width)) for out, up in rows]
    n = len(rows)
    for i in range(count):
        for k in range(n):
            faces.append((i * n + k, ((i + 1) % count) * n + k, ((i + 1) % count) * n + (k + 1) % n, i * n + (k + 1) % n))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    piece = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(piece)
    near = KDTree(len(points))
    for i, (co, _, _) in enumerate(points):
        near.insert(co, i)
    near.balance()
    for v in mesh.vertices:
        sums = {}
        for _, i, _ in near.find_n(v.co, 4):
            _, source, index = points[i]
            for w in source.data.vertices[index].groups:
                joint = source.vertex_groups[w.group].name
                sums[joint] = sums.get(joint, 0) + w.weight / 4
        for joint, weight in sums.items():
            (piece.vertex_groups.get(joint) or piece.vertex_groups.new(name=joint)).add([v.index], weight, "REPLACE")
    piece.parent = rig
    piece.modifiers.new("Armature", "ARMATURE").object = rig
    return piece


def hold(o, joint, share):
    """Lets ``joint`` alone carry ``share(vertex)`` of each vertex; its other joints keep the rest."""
    group = o.vertex_groups.get(joint) or o.vertex_groups.new(name=joint)
    for v in o.data.vertices:
        part = share(v)
        if part <= 0:
            continue
        own = [(g.group, g.weight) for g in v.groups]
        for index, weight in own:
            o.vertex_groups[index].add([v.index], weight * (1 - part), "REPLACE")
        group.add([v.index], part * sum(w for _, w in own if w > 0), "ADD")


def gird(belt, tops, others, hips, z, width):
    """Draws the ``tops`` in under the ``belt``: flat beneath it, and blousing over it no further than its own edge. All that
    lies under it moves with the hips, as a skirt does, so nobody who bends down folds their tunic over it."""
    hold(belt, hips, lambda v: 1)
    for o in (*tops, *others):
        hold(o, hips, lambda v: smooth((.13 - (v.co.z - z)) / .11) * smooth((v.co.z - z + .11) / .08) if abs(v.co.x) < .3 else 0)
    points = np.array([v.co[:] for v in belt.data.vertices])
    middle = np.array((0, (points[:, 1].min() + points[:, 1].max()) / 2))
    count = 48
    outer = np.zeros(count)
    slot = np.round(np.arctan2(points[:, 1] - middle[1], points[:, 0]) / math.tau * count).astype(int) % count
    np.maximum.at(outer, slot, np.hypot(points[:, 0], points[:, 1] - middle[1]))
    filled = np.flatnonzero(outer)
    outer = np.interp(np.arange(count), filled, outer[filled], period=count)
    for o in tops:
        for v in o.data.vertices:
            above = v.co.z - z - width / 2
            if above > .05 or abs(v.co.x) > .3:
                continue
            x, y = v.co.x, v.co.y - middle[1]
            here = np.interp(math.atan2(y, x) / math.tau * count, np.arange(count), outer, period=count)
            most = here - .009 if above < .004 else here - .009 + (above - .004) * .55
            far = math.hypot(x, y)
            if far > most:
                v.co.x, v.co.y = x * most / far, y * most / far + middle[1]


def rule(rig, g):
    """Which helper surface the piece ``g`` is cut from, and which of its points stay."""
    bones = rig.data.bones
    waist = waist_of(rig, g)
    kind = g["cut"]
    if kind == "top":
        cuff = g.get("cuff", .02)
        hands = [bones[f"hand_{s}"].head_local for s in "lr"]
        # The neckline is a plane through the neck joint, tipped so the front sits lower than the nape.
        nape = bones["neck_01"].head_local.z - g.get("neckline", .05)
        slope = g.get("scoop", .5)
        return "helper-tights", lambda c: (min((c - h).length for h in hands) > cuff and (abs(c.x) > .3 or c.z > waist - .012)
                                           and (abs(c.x) > .13 or c.z < nape + slope * (c.y + .02)))
    if kind == "skirt":
        return "helper-skirt", lambda c: g["hem"] < c.z < waist + .015
    ankle = bones["foot_l"].head_local.z
    return "helper-tights", lambda c: ankle + g.get("cuff", .02) < c.z < waist and abs(c.x) < .32


def waist_of(rig, g):
    return rig.data.bones["spine_01"].head_local.z + g.get("waist", .03)


def tailor(body, rig, g, pattern=None, thickness=0):
    """The piece ``g`` on ``body``, roomy by its ease: cut anew by its ``rule``, or by a ``pattern`` drawn before."""
    kind, ease = g["cut"], g["ease"]
    faces = garment_patterns.choose(body, *rule(rig, g)) if pattern is None else pattern["faces"]
    piece = garment_patterns.take(body, rig, g["name"], faces, None if pattern is None else pattern["uv"])
    if kind == "top":
        at = limb_ease(rig, ease, g.get("sleeve", ease))
        shape(piece, lambda c, n: n * at(c), thickness)
    elif kind == "skirt":
        waist, folds = waist_of(rig, g), g.get("folds", 0)
        hem = min(v.co.z for v in piece.data.vertices)

        def hang(c, n):
            depth = min(max((waist - c.z) / max(waist - hem, .01), 0), 1)
            angle = math.atan2(c.y, c.x)
            wave = math.sin(angle * 11 + 1.3 * math.sin(angle * 3)) * folds * (.4 + .6 * depth)
            return Vector((n.x, n.y, 0)).normalized() * (ease + wave + g.get("flare", 0) * depth)
        shape(piece, hang, thickness)
    else:
        shape(piece, lambda c, n: n * ease, thickness)
    return piece


def finished(piece, material):
    piece.data.materials.clear()
    piece.data.materials.append(material)
    for polygon in piece.data.polygons:
        polygon.material_index = 0
        polygon.use_smooth = True
    return piece


def make_garment(body, rig, g, painters, under, wardrobe=None, drape=None):
    """``g`` as a mesh. ``under`` are the garments already made, which a belt lies on. A piece of a named garment is cut by
    the pattern in ``wardrobe`` and wears its look; ``drape`` names the directory of the draping pass
    (``draped_garments``), where it is staged, or finished from what fell there."""
    kind, name = g["cut"], g["name"]
    if kind not in CUTS:
        raise ValueError(f"a garment's cut is one of {CUTS}, not {kind!r}")
    if "garment" not in g:
        piece = (strap(rig, name, under, waist_of(rig, g), g.get("width", .045), g["ease"]) if kind == "belt"
                 else tailor(body, rig, g, thickness=g.get("thickness", .004)))
        project_uvs(piece, .12)
        return finished(piece, fabric_material(name, g["fabric"], g["colour"], painters))
    piece = tailor(body, rig, g, np.load(os.path.join(wardrobe, f"{g['garment']}.{kind}.npz")))
    draped_garments.even_rim(piece)
    folds = None
    if drape and g.get("drape"):
        sheet = piece.copy()
        sheet.data = piece.data.copy()
        draped_garments.refine(piece)
        staged, result = draped_garments.staged(drape, name)
        if not os.path.exists(result):
            draped_garments.stage(staged, piece, body, rig, group_vertices(body, "body"), g.get("over", 0), g["drape"]["seams"])
            bpy.data.objects.remove(sheet)
            return piece
        piece, folds = draped_garments.finish(piece, sheet, result)
        if g.get("chains"):  # The sheet the motion simulation moves is the fallen one.
            bpy.context.scene.collection.objects.link(sheet)
            sheet.name = sheet.data.name = "sim.cloth"
            draped_garments.fall(sheet, result, len(sheet.data.vertices))
    else:
        draped_garments.shade(piece)
    draped_garments.hem(piece, g.get("thickness", .004))
    picture = bpy.data.images.load(os.path.join(wardrobe, f"{g['garment']}.{g['look']}.{kind}.png"))
    picture.pack()
    return finished(piece, garment_looks.material(name, picture, folds))


def make_wardrobe(directory, wanted, painters):
    """Draws the pattern of every piece of the ``wanted`` garments on their reference bodies and paints their looks:
    ``<garment>.<cut>.npz`` and ``<garment>.<look>.<cut>.png``. ``wanted`` maps a garment to its looks' names."""
    bodies = {}
    for name, looks in wanted.items():
        data = garment_patterns.garment(name)
        person = data["reference"]
        if person not in bodies:
            with open(os.path.join(PEOPLE, person + ".json")) as file:
                bodies[person] = naked(json.load(file))
        body, rig = bodies[person]
        for g in data["pieces"]:
            kind = g["cut"]
            pattern = garment_patterns.draw(body, rig, kind, *rule(rig, g))
            np.savez(os.path.join(directory, f"{name}.{kind}.npz"), **pattern)
            piece = tailor(body, rig, g, pattern)
            draped_garments.even_rim(piece)
            chart = garment_looks.chart(piece, pattern, kind, rig)
            for look in looks:
                pixels = garment_looks.paint(chart, data["looks"][look], painters)
                image = bpy.data.images.new(look, garment_looks.SIZE, garment_looks.SIZE, alpha=True)
                image.pixels.foreach_set(pixels.astype(np.float32).ravel())
                image.filepath_raw = os.path.join(directory, f"{name}.{look}.{kind}.png")
                image.file_format = "PNG"
                image.save()
                bpy.data.images.remove(image)
            bpy.data.objects.remove(piece)


def apron(rig, given, garments, painters):
    """An apron over the dress or tunic ``garments``: their own front, a little further out. It has their joints, so it hangs,
    swings and folds with them. ``half`` is half its width, ``hem`` how far above the skirt's it ends, ``bib`` how far it
    reaches up the chest."""
    waist = rig.data.bones["spine_01"].head_local.z + .03
    parts = []
    for o in garments:
        zs = [v.co.z for v in o.data.vertices]
        low, high = (min(zs) + given["hem"], waist + .02) if min(zs) < waist - .2 else (waist - .03, waist + given.get("bib", 0))
        wide = given["half"] if min(zs) < waist - .2 else given.get("bibHalf", .11)
        middle = sum(v.co.y for v in o.data.vertices) / len(zs)
        chosen = {f.index for f in o.data.polygons if low < f.center.z < high and abs(f.center.x) < wide and f.center.y < middle and f.normal.y < .3}
        if not chosen:
            continue
        part = o.copy()
        part.data = o.data.copy()
        bpy.context.scene.collection.objects.link(part)
        normals = np.array([v.normal[:] for v in part.data.vertices])
        out = given.get("off", .007)
        for v in part.data.vertices:
            v.co += Vector(normals[v.index]) * out
        mesh = bmesh.new()
        mesh.from_mesh(part.data)
        bmesh.ops.delete(mesh, geom=[f for f in mesh.faces if f.index not in chosen], context="FACES")
        mesh.to_mesh(part.data)
        mesh.free()
        draped_garments.even_rim(part, 8)
        draped_garments.hem(part, .003)
        project_uvs(part, .12)
        while part.data.color_attributes:
            part.data.color_attributes.remove(part.data.color_attributes[0])
        for name in ("skirt_around", "skirt_down"):  # Those tell the skirt itself from what lies on it.
            if name in part.data.attributes:
                part.data.attributes.remove(part.data.attributes[name])
        parts.append(part)
    material = fabric_material("apron", given["fabric"], given["colour"], painters)
    for part in parts:
        finished(part, material)
    bpy.ops.object.select_all(action="DESELECT")
    for part in parts:
        part.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    parts[0].name = parts[0].data.name = "apron"
    return parts[0]


def split(piece, name, keep):
    """Parts ``piece``'s faces that pass ``keep(co)`` off as an object of their own; the shading runs on over the cut."""
    normals = np.array([v.normal[:] for v in piece.data.vertices])
    faces = {f.index for f in piece.data.polygons if keep(f.center)}
    if not faces:
        raise RuntimeError(f"{name} would be empty")
    part = piece.copy()
    part.data = piece.data.copy()
    part.name = part.data.name = name
    bpy.context.scene.collection.objects.link(part)
    for o, drop in ((piece, faces), (part, {f.index for f in piece.data.polygons} - faces)):
        remove_faces(o, drop, normals)
    return part


def remove_faces(o, drop, normals):
    """Deletes faces and gives what is left the vertex ``normals`` of the whole, so a cut never shows in its shading."""
    mesh = bmesh.new()
    mesh.from_mesh(o.data)
    kept = mesh.verts.layers.int.new("whole")
    for v in mesh.verts:
        v[kept] = v.index
    bmesh.ops.delete(mesh, geom=[f for f in mesh.faces if f.index in drop], context="FACES")
    bmesh.ops.delete(mesh, geom=[v for v in mesh.verts if not v.link_faces], context="VERTS")
    order = [v[kept] for v in mesh.verts]
    mesh.verts.layers.int.remove(kept)
    mesh.to_mesh(o.data)
    mesh.free()
    for polygon in o.data.polygons:
        polygon.use_smooth = True
    o.data.normals_split_custom_set_from_vertices(normals[order].tolist())


def tuck(body, rig, top, depth=.014):
    """Lets the skin beside the neckline dive a little under the cloth: with the arms forward, the fold between chest and
    shoulder would come through it there. ``top`` is the garment with that neckline."""
    shoulder, waist = rig.data.bones["upperarm_l"].head_local, rig.data.bones["spine_01"].head_local.z
    points = np.array([v.co[:] for v in top.data.vertices])
    rings = [points[r] for r in draped_garments.loops(top)]
    necks = [r for r in rings if r[:, 0].min() < 0 < r[:, 0].max()]
    if not necks:
        raise RuntimeError(f"{top.name} has no neckline: {len(points)} vertices from {points.min(0).round(3)} to {points.max(0).round(3)}, "
                           f"open edges at {[r.mean(0).round(3).tolist() for r in rings]}")
    rim = max(necks, key=lambda r: r[:, 2].mean())
    centre = rim.mean(0)
    skin = group_vertices(body, "body")
    for v in body.data.vertices:
        co = np.array(v.co)
        beside = smooth((abs(co[0]) - .06) / .04)
        if v.index not in skin or not beside or co[2] < waist or abs(co[0]) > shoulder.x:
            continue
        near = rim[((rim - co) ** 2).sum(1).argmin()]
        under = np.linalg.norm(co - centre) - np.linalg.norm(near - centre)
        move = v.normal * -(depth * beside * smooth(under / .025) * smooth((.12 - under) / .05))
        if move.length:
            for key in body.data.shape_keys.key_blocks if body.data.shape_keys else ():
                key.data[v.index].co += move
            v.co += move


UNDER = {"arms": "under.arms", "chest": "under.chest", "legs": "under.legs"}   # what a look can lay bare


def strip_body(body, rig, garments, shod, bare=()):
    """Removes the helpers and the skin the clothes cover, keeping a margin at the neck and the cuffs. The skin of the
    ``bare`` regions comes back as objects of its own, for the looks that show it."""
    skin = group_vertices(body, "body")
    covered = KDTree(sum(len(g.data.vertices) for g in garments) or 1)
    count = 0
    for g in garments:
        for v in g.data.vertices:
            covered.insert(v.co, count)
            count += 1
    covered.balance()
    # Keep the skin well below the front of the neckline, so its cut edge never shows.
    collar = min((max((v.co.z for v in g.data.vertices if abs(v.co.x) < .04 and v.co.y < 0), default=9)
                  for g in garments if max(v.co.z for v in g.data.vertices) > rig.data.bones["upperarm_l"].head_local.z), default=9)
    neck = collar - .07
    hands = [rig.data.bones[f"hand_{s}"].head_local for s in "lr"]
    ankle, waist = rig.data.bones["foot_l"].head_local.z, rig.data.bones["spine_01"].head_local.z
    knee = rig.data.bones["calf_l"].head_local.z
    shoulders = [rig.data.bones[f"upperarm_{s}"].head_local for s in "lr"]
    arm = {g.index for g in body.vertex_groups if g.name[:-2] in ("upperarm", "upperarm_twist_01", "lowerarm", "lowerarm_twist_01", "clavicle")}
    limbs = {v.index for v in body.data.vertices if sum(g.weight for g in v.groups if g.group in arm) > .04}
    regions, helpers, drop = {name: set() for name in UNDER}, set(), set()
    for f in body.data.polygons:
        c = f.center
        if not all(v in skin for v in f.vertices):
            helpers.add(f.index)
        elif shod and c.z < ankle + .05:
            drop.add(f.index)
        elif c.z < neck and (covered.find(c)[2] < .07 or c.z < waist) and min((c - h).length for h in hands) > .06 and not hand_side(c, rig):
            drop.add(f.index)
            # The arms' skin runs on inside an armhole, down the trunk's side.
            # Not towards the neck: a neckline lies close on the shoulders, and skin there would come through it.
            outside = abs(c.x) > abs(shoulders[0].x) - .055
            if c.z > waist and outside and (min((c - s).length for s in shoulders) < .17 or all(v in limbs for v in f.vertices)):
                regions["arms"].add(f.index)
            elif c.z > collar - .22 and c.y < 0:
                regions["chest"].add(f.index)
            elif c.z < knee + .1 and abs(c.x) < .32:
                regions["legs"].add(f.index)
    normals = np.array([v.normal[:] for v in body.data.vertices])
    everything = {f.index for f in body.data.polygons}
    parts = []
    for region in bare:
        part = body.copy()
        part.data = body.data.copy()
        part.shape_key_clear()
        part.name = part.data.name = UNDER[region]
        bpy.context.scene.collection.objects.link(part)
        remove_faces(part, everything - regions[region], normals)
        parts.append(part)
    remove_faces(body, helpers | drop, normals)
    return parts


def hand_side(co, rig):
    """Whether a point lies past the wrist, along the forearm's line."""
    side = "l" if co.x > 0 else "r"
    elbow, wrist = rig.data.bones[f"lowerarm_{side}"].head_local, rig.data.bones[f"hand_{side}"].head_local
    return abs(co.x) > .3 and (co - wrist).dot((wrist - elbow).normalized()) > -.045


# --- the person -----------------------------------------------------------------------------------------------------

def lighten(o, triangles):
    """Collapses a part MakeHuman models finer than a game needs, such as the teeth."""
    now = sum(len(p.vertices) - 2 for p in o.data.polygons)
    if now <= triangles:
        return
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    collapse = o.modifiers.new("lighten", "DECIMATE")
    collapse.ratio = triangles / now
    while o.modifiers[0] != collapse:
        bpy.ops.object.modifier_move_up(modifier=collapse.name)
    bpy.ops.object.modifier_apply(modifier=collapse.name)


SOCK = (.834, .735, 1, 1)     # where MakeHuman's first shoes have their ribbed sock on the texture
WOOL = (.44, .4, .34)


def dye(o, colour, area=(0, 0, 1, 1), contrast=1):
    """Recolours a part's texture, hair for instance, to ``colour`` (sRGB): its own light and shade stay. ``area`` limits it
    to a box of the texture; ``contrast`` below 1 evens out painted streaks."""
    for material in o.data.materials:
        for node in material.node_tree.nodes:
            if node.type != "TEX_IMAGE" or not node.image or node.image.colorspace_settings.name == "Non-Color":
                continue
            source = node.image
            image = bpy.data.images.new(f"{o.name}.dyed", *source.size, alpha=True)
            pixels = np.empty(len(source.pixels), np.float32)
            source.pixels.foreach_get(pixels)
            width, height = source.size
            u0, v0, u1, v1 = (round(x * n) for x, n in zip(area, (width, height, width, height)))
            box = pixels.reshape(height, width, 4)[v0:v1, u0:u1]
            light = box[..., :3] @ np.array([.3, .59, .11], np.float32)
            light = np.maximum(light, 1e-3) ** contrast
            light /= max(light[box[..., 3] > .5].mean(), 1e-3)
            light = np.where(light > 1, 1 + .7 * np.tanh((light - 1) / .7), light)  # A painted gleam is no light of its own.
            box[..., :3] = np.clip(light[..., None] * np.array(colour, np.float32), 0, 1)
            image.pixels.foreach_set(pixels.ravel())
            image.file_format = "PNG"
            image.pack()
            node.image = image


def shrink(o, edge):
    """Halves a part's textures until they fit ``edge`` pixels: nobody needs a tongue at 2048."""
    for material in o.data.materials:
        for node in material.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image and max(node.image.size) > edge:
                image = node.image.copy()
                width, height = image.size
                while max(width, height) > edge:
                    width, height = width // 2, height // 2
                image.scale(width, height)
                image.file_format = "PNG"
                image.pack()
                node.image = image


CUTOUT = ("hair", "beard")   # cut out at half cover: a game draws it like anything solid
SOFT = ("eyebrows", "eyelashes")  # blended: too fine to cut


def settle_alpha(o):
    """MakeHuman's materials all read alpha, which makes a game sort skin and shoes as glass. Only hair needs it."""
    kind = o.name.split(".")[0]
    if kind in SOFT:
        return
    for material in o.data.materials:
        tree = material.node_tree
        for shader in (n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"):
            socket = shader.inputs["Alpha"]
            if not socket.is_linked:
                continue
            source = socket.links[0].from_socket
            tree.links.remove(socket.links[0])
            socket.default_value = 1
            if kind in CUTOUT:
                cut = tree.nodes.new("ShaderNodeMath")
                cut.operation = "GREATER_THAN"
                cut.inputs[1].default_value = .5
                tree.links.new(source, cut.inputs[0])
                tree.links.new(cut.outputs[0], socket)


def bare_body(design):
    """The design's body on its rig, its shape still in MakeHuman's targets."""
    target = mpfb("services.targetservice", "TargetService")
    data = mpfb("services.locationservice", "LocationService").get_mpfb_data("targets")
    human = mpfb("services.humanservice", "HumanService")
    body = human.create_human(macro_detail_dict=design["macro"])
    for name, weight in design.get("targets", {}).items():
        target.load_target(body, os.path.join(data, name + ".target.gz"), weight=weight)
    rig = human.add_builtin_rig(body, "game_engine")
    limb_joints.add(body, rig, os.path.join(mpfb("services.locationservice", "LocationService").get_mpfb_data("rigs"), "standard"))
    return body, rig


def settle_shape(body):
    """The body's shape as plain vertices, with nothing but its rig left to move it."""
    mpfb("services.targetservice", "TargetService").bake_targets(body)
    for modifier in list(body.modifiers):
        if modifier.type != "ARMATURE":
            body.modifiers.remove(modifier)


def naked(design):
    """A body to cut patterns on: the shape and the rig, without skin, face or hair."""
    body, rig = bare_body(design)
    settle_shape(body)
    return body, rig


def build(design, painters, wardrobe=None, drape=None, stage_only=False):
    """Builds ``design`` in the current scene and returns ``(rig, meshes)``. ``wardrobe`` holds the patterns and looks of
    ``make_wardrobe``. With ``stage_only`` it stops once the garments to drape are staged in ``drape``."""
    human = mpfb("services.humanservice", "HumanService")
    target = mpfb("services.targetservice", "TargetService")
    location = mpfb("services.locationservice", "LocationService")
    worn = {g["garment"]: g["look"] for g in design["garments"] if "garment" in g}
    outfit = garment_patterns.outfit(design["garments"])
    body, rig = bare_body(design)
    human.set_character_skin(asset("skins", design["skin"]), body, skin_type="GAMEENGINE")
    parts = []
    for part in design["parts"]:
        before = set(bpy.data.objects)
        human.add_mhclo_asset(asset(part["kind"], part["file"]), body, asset_type=part["type"], subdiv_levels=0, material_type="GAMEENGINE")
        added = [o for o in bpy.data.objects if o not in before]
        for o in added:
            o.name = part.get("name", part["type"].lower())
            if part.get("triangles"):
                lighten(o, part["triangles"])
            if part.get("texture"):
                shrink(o, part["texture"])
            if part.get("tint"):
                dye(o, part["tint"], contrast=part.get("contrast", 1))
            if part["file"] == "shoes01.mhclo":
                dye(o, WOOL, SOCK)
        parts += added
    settle_shape(body)
    lips = group_vertices(body, "lips")
    rig["mouth"] = list(sum((body.data.vertices[i].co for i in lips), Vector()) / len(lips))
    add_morphs(body, [p for p in parts if not p.name.startswith(("hair", "shoes", "eyes"))], target, location)
    rig["leg_radii"] = leg_radii(body, rig, max((g["ease"] for g in outfit if g["cut"] == "trousers"), default=0))
    garments = []
    for g in outfit:
        # A belt lies under a bloused top, on what the legs wear.
        under = [x for x, made in zip(garments, outfit) if not (drape and made.get("drape") and made["cut"] == "top")]
        garments.append(make_garment(body, rig, g, painters, under, wardrobe, drape))
    if stage_only:
        return rig, garments
    for g, belt in zip(outfit, garments):
        if g["cut"] == "belt":
            worn_by = {cut: [x for x, made in zip(garments, outfit) if made["cut"] == cut] for cut in ("top", "trousers")}
            gird(belt, worn_by["top"], worn_by["trousers"], joint_names(rig)["pelvis"], waist_of(rig, g), g.get("width", .045))
    hanging = [g for g in outfit if g.get("chains")]
    stage = []
    if hanging:
        # For simulation: the sheet itself, and the whole body it lies on, with the trousers' ease on the legs.
        sheet = bpy.data.objects.get("sim.cloth")
        if not sheet:
            sheet = tailor(body, rig, {**hanging[0], "name": "sim.cloth"}, np.load(os.path.join(wardrobe, f"{hanging[0]['garment']}.skirt.npz")))
        ease = max((g["ease"] for g in outfit if g["cut"] == "trousers"), default=0)
        stage = [sheet, collider(body, rig, ease)]
    # What any look of these garments lays bare: skin, or the rest of a hose that ends under a long skirt.
    looks = {name: garment_patterns.garment(name)["looks"] for name in worn}
    cuts = [look.get("cut", {}) for name in worn for look in looks[name].values()]
    bare = [region for region in UNDER if any(region in garment_looks.shows({"cut": c}) for c in cuts) and (region != "legs" or any("leg" in c for c in cuts))]
    beneath = [split(piece, UNDER["legs"], lambda c, top=g["top"]: c.z > top) for g, piece in zip(outfit, garments) if g["cut"] == "trousers" and "top" in g]
    for g, piece in zip(outfit, garments):
        if g["cut"] == "top":
            tuck(body, rig, piece)
    beneath += strip_body(body, rig, garments, any(p["type"] == "Shoes" for p in design["parts"]), bare)
    shown = {UNDER[region] for name, look in worn.items() for region in garment_looks.shows(looks[name][look])}
    for o in beneath:
        o.hide_render = o.name not in shown
    rig["worn"] = worn
    body.name = "body"
    rig.name = design["id"]
    for o in [body, *parts]:
        settle_alpha(o)
    for o in [body, *parts, *beneath]:
        for polygon in o.data.polygons:
            polygon.use_smooth = True
        for modifier in list(o.modifiers):
            if modifier.type != "ARMATURE":
                o.modifiers.remove(modifier)
    for o in [body, *parts, *garments, *beneath, *stage]:
        clean_weights(o, rig)
    for o in stage:
        o.hide_render = True
        o.hide_set(True)
    for g, piece in zip(outfit, garments):
        if g.get("chains"):
            skirt_motion.rig_skirt(rig, piece, "skirt", *g["chains"])
    over = []
    if design.get("apron"):
        over.append(apron(rig, design["apron"], [x for x, made in zip(garments, outfit) if made["cut"] in ("top", "skirt")], painters))
    over += [head_cloths.make(rig, h, painters) for h in design.get("headwear", [])]
    return rig, [body, *parts, *garments, *over, *beneath]


def collider(body, rig, ease):
    """The undressed body as one mesh for cloth to lie on, ``ease`` thicker below the waist for what is worn under it."""
    skin = group_vertices(body, "body")
    piece = body.copy()
    piece.data = body.data.copy()
    piece.name = piece.data.name = "sim.body"
    bpy.context.scene.collection.objects.link(piece)
    piece.shape_key_clear()
    waist = rig.data.bones["spine_01"].head_local.z
    mesh = bmesh.new()
    mesh.from_mesh(piece.data)
    # Without the arms: a hand resting on a lap would catch the cloth and lift it with the next bite.
    arm = {g.index for g in body.vertex_groups if g.name[:-2] in ("upperarm", "lowerarm", "hand") or g.name in limb_joints.names() or "_0" in g.name and g.name[-2:] in ("_l", "_r")
           and not g.name.startswith("spine")}
    limbs = {v.index for v in body.data.vertices if sum(g.weight for g in v.groups if g.group in arm) > .5}
    chest = rig.data.bones["upperarm_l"].head_local.z - .12
    bmesh.ops.delete(mesh, geom=[v for v in mesh.verts if v.index not in skin or v.index in limbs or v.co.z > chest], context="VERTS")
    # Sealed, so the solver can tell its inside from its outside.
    bmesh.ops.holes_fill(mesh, edges=[e for e in mesh.edges if e.is_boundary], sides=0)
    if any(e.is_boundary for e in mesh.edges):
        raise RuntimeError("the cloth collider is not closed")
    mesh.normal_update()
    for v, normal in [(v, v.normal.copy()) for v in mesh.verts]:
        if v.co.z < waist:
            v.co += normal * ease
    mesh.to_mesh(piece.data)
    mesh.free()
    return piece


def leg_radii(body, rig, ease):
    """The leg's thickness at the hip, the knee and the ankle, clothed: what hanging cloth must stay outside of."""
    points = [body.data.vertices[i].co for i in group_vertices(body, "helper-tights")]
    out = []
    for upper, lower, t in (("thigh_l", "calf_l", .25), ("thigh_l", "calf_l", .97), ("calf_l", "foot_l", .85)):
        a, b = rig.data.bones[upper].head_local, rig.data.bones[lower].head_local
        along, centre = (b - a).normalized(), a.lerp(b, t)
        ring = [(p - centre) - along * (p - centre).dot(along) for p in points if abs((p - centre).dot(along)) < .02 and p.x > 0]
        ring = sorted(r.length for r in ring if r.length < .16)
        out.append(ring[int(len(ring) * .8)] + ease)
    return out


MORPHS = {
    "mouth.open": {"mouth-open": 1},
    "blink": {"eye-left-closure": 1, "eye-right-closure": 1},
    "smile": {"mouth-corner-puller": .8, "mouth-elevation": .2},
}


def rigid(before, after):
    """The rotation and shift that carry ``before`` nearest to ``after``."""
    a, b = before.mean(0), after.mean(0)
    u, _, v = np.linalg.svd((before - a).T @ (after - b))
    turn = v.T @ np.diag([1, 1, np.sign(np.linalg.det(v.T @ u.T))]) @ u.T
    return turn, b - turn @ a


def jaws(o, body, rest):
    """The teeth or tongue ``o`` as solid pieces: ``(vertices, helper vertices they move with)``. A tooth belongs whole
    to the upper or the lower jaw."""
    if o.name.startswith("tongue"):
        return [(range(len(o.data.vertices)), sorted(group_vertices(body, "helper-tongue")))]
    rows = {name: sorted(group_vertices(body, f"helper-{name}-teeth")) for name in ("upper", "lower")}
    root = list(range(len(o.data.vertices)))

    def find(i):
        while root[i] != i:
            root[i] = root[root[i]]
            i = root[i]
        return i
    for e in o.data.edges:
        a, b = (find(i) for i in e.vertices)
        root[a] = b
    teeth = {}
    for i in root:
        teeth.setdefault(find(i), [])
    for i in range(len(root)):
        teeth[find(i)].append(i)
    split = {name: [] for name in rows}
    for members in teeth.values():
        middle = np.mean([o.data.vertices[i].co for i in members], axis=0)
        near = min(rows, key=lambda name: np.linalg.norm(rest[rows[name]] - middle, axis=1).min())
        split[near] += members
    return [(split[name], rows[name]) for name in rows if split[name]]


def add_morphs(body, parts, target, location):
    """The face's morph targets on the body and, by the nearest face vertices, on the teeth, tongue, lashes and brows."""
    units = os.path.join(location.get_mpfb_data("targets"), "expression", "units", "caucasian")
    rest = np.array([v.co for v in body.data.vertices])
    tree = KDTree(len(rest))
    for i, co in enumerate(rest):
        tree.insert(co, i)
    tree.balance()
    moves = {}
    for name, mix in MORPHS.items():
        total = np.zeros_like(rest)
        for unit, weight in mix.items():
            target.load_target(body, os.path.join(units, unit + ".target.gz"), weight=0.0, name=unit)
            key = body.data.shape_keys.key_blocks[unit]
            total += weight * (np.array([d.co for d in key.data]) - rest)
            body.shape_key_remove(key)
        moves[name] = total
    for o in (body, *parts):
        if o is body:
            near = None
        else:
            near = [[(i, 1 / (d + 1e-4)) for _, i, d in tree.find_n(o.matrix_world @ v.co, 3)] for v in o.data.vertices]
        if not o.data.shape_keys:
            o.shape_key_add(name="Basis", from_mix=False)
        solid = jaws(o, body, rest) if o.name.startswith(("teeth", "tongue")) else None
        for name, total in moves.items():
            key = o.shape_key_add(name=name, from_mix=False)
            key.value = 0
            if solid:
                own = np.array([v.co for v in o.data.vertices])
                for members, helper in solid:
                    turn, shift = rigid(rest[helper], rest[helper] + total[helper])
                    for i in members:
                        key.data[i].co = Vector(turn @ own[i] + shift)
                continue
            for v in o.data.vertices:
                move = total[v.index] if near is None else sum(total[i] * w for i, w in near[v.index]) / sum(w for _, w in near[v.index])
                key.data[v.index].co = v.co + Vector(move)


def clean_weights(o, rig):
    """Keeps the four strongest joints of a vertex, normalised, and drops the modelling groups."""
    joints = {b.name for b in rig.data.bones}
    for group in [g for g in o.vertex_groups if g.name not in joints]:
        o.vertex_groups.remove(group)
    for v in o.data.vertices:
        ranked = sorted(((g.weight, g.group) for g in v.groups), reverse=True)
        total = sum(w for w, _ in ranked[:4]) or 1
        for rank, (weight, group) in enumerate(ranked):
            if rank < 4:
                o.vertex_groups[group].add([v.index], weight / total, "REPLACE")
            else:
                o.vertex_groups[group].remove([v.index])


def load_painters(directory):
    return runpy.run_path(os.path.join(directory, "resident_clothing.py"), run_name="painters")
