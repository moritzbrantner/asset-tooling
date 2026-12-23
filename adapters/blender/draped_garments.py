"""Garments with the folds of real cloth: cut roomy, draped once on the resting body by NeDO, and baked onto a light mesh.

A garment whose design has ``drape`` is made in two passes of ``anatomical_human.build``. In the first, ``stage`` writes the
fine sheet, the sealed body and the seams that are drawn in (a neckline onto the shoulders, a waist under its belt).
``adapters/python/nedo_simulate.py`` lets it fall. In the second, ``finish`` takes the fallen sheet as the detailed
source: a mesh at the garment's triangle budget is collapsed from it, and the folds, the weave, the colour and the
shade between folds are baked onto that mesh's own texture (the kit standard's high to low, in tangent space, since
the mesh is skinned).

A skirt keeps its fallen shape for the motion simulation too, so its folds are part of the cloth.
"""
import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

import nedo_cloth

FRAMES = 75      # the fall, at 30 frames a second
DRAWN = 25       # the frames over which a seam is drawn in
TEXTURE = 2048
MARGIN = 6


def even_rim(piece, passes=16):
    """Runs a cut edge smooth: it follows the body's edge loops in steps."""
    mesh = bmesh.new()
    mesh.from_mesh(piece.data)
    for _ in range(passes):
        moved = {}
        for v in mesh.verts:
            near = [e.other_vert(v).co for e in v.link_edges if e.is_boundary]
            if len(near) == 2:
                moved[v] = v.co.lerp((near[0] + near[1]) / 2, .5)
        for v, co in moved.items():
            v.co = co
    mesh.to_mesh(piece.data)
    mesh.free()


def refine(piece):
    """Splits every edge once more; the first vertices stay the coarse sheet's own."""
    mesh = bmesh.new()
    mesh.from_mesh(piece.data)
    bmesh.ops.subdivide_edges(mesh, edges=mesh.edges[:], cuts=1, use_grid_fill=True, smooth=.5)
    mesh.to_mesh(piece.data)
    mesh.free()


def loops(piece):
    """The sheet's open edges, each as its vertex indices."""
    edges = {}
    count = {}
    for p in piece.data.polygons:
        for key in p.edge_keys:
            count[key] = count.get(key, 0) + 1
    for (a, b), n in count.items():
        if n == 1:
            edges.setdefault(a, []).append(b)
            edges.setdefault(b, []).append(a)
    out, seen = [], set()
    for start in edges:
        if start in seen:
            continue
        ring, stack = [], [start]
        while stack:
            v = stack.pop()
            if v not in seen:
                seen.add(v)
                ring.append(v)
                stack += edges[v]
        out.append(ring)
    return out


def sealed(body, rig, skin, ease, below):
    """The whole body as one closed mesh, ``ease`` thicker ``below`` a height for what is worn under the garment."""
    mesh = bmesh.new()
    mesh.from_mesh(body.data)
    bmesh.ops.delete(mesh, geom=[v for v in mesh.verts if v.index not in skin], context="VERTS")
    bmesh.ops.holes_fill(mesh, edges=[e for e in mesh.edges if e.is_boundary], sides=0)
    mesh.normal_update()
    hands = [rig.data.bones[f"hand_{s}"].head_local for s in "lr"]
    for v, normal in [(v, v.normal.copy()) for v in mesh.verts]:
        if v.co.z < below and min((v.co - h).length for h in hands) > .25:
            v.co += normal * ease
    bmesh.ops.triangulate(mesh, faces=mesh.faces[:])
    mesh.verts.index_update()
    points = np.array([v.co[:] for v in mesh.verts])
    faces = np.array([[v.index for v in f.verts] for f in mesh.faces])
    open_edges = sum(e.is_boundary for e in mesh.edges)
    mesh.free()
    if open_edges:
        raise RuntimeError("the body is not closed")
    return points, faces


def stage(path, piece, body, rig, skin, ease, seams):
    """Writes the fall of ``piece``. ``seams`` maps the kind of an open edge to how far off the skin it is drawn in;
    ``neck`` is the highest edge, ``waist`` the lowest on a top and the highest on a skirt, ``cuff`` both wrists. Other
    edges hang free."""
    waist = rig.data.bones["spine_01"].head_local.z
    points = np.array([v.co[:] for v in piece.data.vertices])
    solid, faces = sealed(body, rig, skin, ease, waist)
    tree = BVHTree.FromPolygons(solid.tolist(), faces.tolist())
    edges = loops(piece)
    rings = [r for r in edges if abs(points[r, 0].mean()) < .05]
    rings.sort(key=lambda r: points[r, 2].mean())
    named = {"neck": rings[-1]} if "neck" in seams else {}
    if "waist" in seams:
        named["waist"] = rings[0] if "neck" in seams else rings[-1]
    if "cuff" in seams:
        named.update({f"cuff.{i}": r for i, r in enumerate(r for r in edges if abs(points[r, 0].mean()) >= .05)})
    pins = np.zeros(len(points), bool)
    goal = points.copy()
    if "waist" in named and "neck" not in named:  # A skirt lies flat under the belt; its gathers start below it.
        middle = points[named["waist"]].mean(0)
        named["waist"] = [i for i in np.flatnonzero(points[:, 2] > middle[2] - .034)]
    for kind, ring in named.items():
        for i in ring:
            pins[i] = True
            near = tree.find_nearest(points[i])[0]
            away = Vector(points[i]) - near
            goal[i] = near + away.normalized() * seams[kind.split(".")[0]]
            if kind == "waist":
                goal[i][2] = points[i][2] + (.012 if "neck" in seams else 0)  # A top is tucked up, so it blouses over the belt.
    held = np.array([points[pins] * (1 - w) + goal[pins] * w for w in (min(k / DRAWN, 1) for k in range(FRAMES))])
    np.savez(path, rest=points, triangles=nedo_cloth.triangles(piece), pins=pins, pin_positions=held, body=np.repeat(solid[None], FRAMES, 0),
             body_triangles=faces, fps=30, first=FRAMES - 1, count=1)


def fall(piece, path, count=None):
    """Puts ``piece`` where the simulation left it."""
    points = np.load(path)["positions"][0]
    points = points[:count] if count else points
    if len(points) != len(piece.data.vertices):
        raise RuntimeError(f"{path} was simulated for another cut of {piece.name}")
    piece.data.vertices.foreach_set("co", points.astype(np.float32).ravel())
    piece.data.update()


def light(piece, triangles, thickness):
    """The game mesh: the fallen sheet collapsed to ``triangles``, uniquely unwrapped, its hems turned in."""
    low = piece.copy()
    low.data = piece.data.copy()
    low.name = low.data.name = piece.name + ".light"
    bpy.context.scene.collection.objects.link(low)
    bpy.ops.object.select_all(action="DESELECT")
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    collapse = low.modifiers.new("collapse", "DECIMATE")
    collapse.ratio = min(triangles / (2 * len(low.data.polygons)), 1)
    while low.modifiers[0] != collapse:
        bpy.ops.object.modifier_move_up(modifier=collapse.name)
    bpy.ops.object.modifier_apply(modifier=collapse.name)
    while low.data.uv_layers:
        low.data.uv_layers.remove(low.data.uv_layers[0])
    low.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(70), island_margin=MARGIN / TEXTURE, area_weight=.3)
    bpy.ops.object.mode_set(mode="OBJECT")
    for p in low.data.polygons:
        p.use_smooth = True
    return low


def hem(low, thickness):
    mesh = bmesh.new()
    mesh.from_mesh(low.data)
    mesh.normal_update()
    inward = {v: v.normal.copy() for v in mesh.verts}
    turned = bmesh.ops.extrude_edge_only(mesh, edges=[e for e in mesh.edges if e.is_boundary])
    for v in (x for x in turned["geom"] if isinstance(x, bmesh.types.BMVert)):
        source = min(inward, key=lambda u: (u.co - v.co).length_squared)
        v.co -= inward[source] * thickness
    mesh.to_mesh(low.data)
    mesh.free()


def bake(high, low, size=TEXTURE):
    """Bakes ``high``'s folds, weave, colour and occlusion onto ``low``'s unwrap and gives it the material."""
    scene = bpy.context.scene
    engine = scene.render.engine
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 16
    material = bpy.data.materials.new(low.name.removesuffix(".light"))
    low.data.materials.clear()
    low.data.materials.append(material)
    for p in low.data.polygons:
        p.material_index = 0
    tree = material.node_tree
    node = tree.nodes.new("ShaderNodeTexImage")
    tree.nodes.active = node
    bpy.ops.object.select_all(action="DESELECT")
    high.hide_render = False
    high.hide_set(False)
    high.select_set(True)
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    hidden = [o for o in bpy.data.objects if o not in (high, low) and not o.hide_render]
    for o in hidden:
        o.hide_render = True
    images = {}
    for kind, how in (("colour", {"type": "DIFFUSE", "pass_filter": {"COLOR"}}), ("shade", {"type": "AO"}), ("normal", {"type": "NORMAL", "normal_space": "TANGENT"})):
        image = bpy.data.images.new(f"{material.name}.{kind}", size, size, alpha=False)
        if kind != "colour":
            image.colorspace_settings.name = "Non-Color"
        node.image = images[kind] = image
        low.hide_render = False
        bpy.ops.object.bake(**how, use_selected_to_active=True, cage_extrusion=.02, max_ray_distance=.06, margin=MARGIN, use_clear=True)
    for o in hidden:
        o.hide_render = False
    scene.render.engine = engine
    pixels = {k: np.empty(size * size * 4, np.float32) for k in ("colour", "shade", "normal")}
    for k, values in pixels.items():
        images[k].pixels.foreach_get(values)
    # Where cloth folds under itself a ray can miss it: those texels take the plain cloth,
    missed = pixels["colour"].reshape(-1, 4)[:, :3].sum(1) < 1e-3
    if missed.all():
        raise RuntimeError(f"nothing was baked onto {material.name}")
    pixels["colour"].reshape(-1, 4)[missed, :3] = pixels["colour"].reshape(-1, 4)[~missed, :3].mean(0)
    pixels["shade"].reshape(-1, 4)[missed, :3] = .7
    normal = pixels["normal"].reshape(-1, 4)
    normal[missed | (normal[:, 2] < .6), :3] = (.5, .5, 1)  # and those where it met a fold from behind lie flat
    images["normal"].pixels.foreach_set(pixels["normal"])
    # The shade between folds goes into the colour, softly: the games' lights have no occlusion of their own.
    shade = np.clip(pixels["shade"].reshape(-1, 4)[:, :1], 0, 1)
    colour = pixels["colour"].reshape(-1, 4)
    colour[:, :3] *= .45 + .55 * shade
    images["colour"].pixels.foreach_set(colour.ravel())
    bpy.data.images.remove(images.pop("shade"))
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    source = next(n for n in high.data.materials[0].node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Roughness"].default_value = source.inputs["Roughness"].default_value
    for kind, image in images.items():
        image.file_format = "PNG"
        image.pack()
        node = node if kind == "colour" else tree.nodes.new("ShaderNodeTexImage")
        node.image = image
        if kind == "normal":
            bump = tree.nodes.new("ShaderNodeNormalMap")
            tree.links.new(node.outputs["Color"], bump.inputs["Color"])
            tree.links.new(bump.outputs["Normal"], shader.inputs["Normal"])
        else:
            tree.links.new(node.outputs["Color"], shader.inputs["Base Color"])


def finish(piece, path, triangles, thickness=.004):
    """The finished garment for the dressed and coloured fine sheet ``piece``; the sheet itself is removed."""
    fall(piece, path)
    low = light(piece, triangles, thickness)
    bake(piece, low)
    hem(low, thickness)
    name = piece.name
    bpy.data.objects.remove(piece)
    low.name = low.data.name = name
    return low


def staged(directory, name):
    return os.path.join(directory, name + ".npz"), os.path.join(directory, name + ".cloth.npz")
