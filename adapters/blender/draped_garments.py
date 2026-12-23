"""Garments with the folds of real cloth: cut roomy, draped once on the resting body by NeDO, and baked onto a light mesh.

A piece whose data has ``drape`` is made in two passes of ``anatomical_human.build``. In the first, ``stage`` writes the
fine sheet, the sealed body and the seams that are drawn in (a neckline onto the shoulders, a waist under its belt).
``adapters/python/nedo_simulate.py`` lets it fall. In the second, ``finish`` takes the fallen sheet as the detailed
source: the coarse sheet, whose vertices and UVs are the sewing pattern's (``garment_patterns``), takes its shape, and the
folds and the shade between them are baked onto it (the kit standard's high to low, in tangent space, since the mesh is
skinned). The colour is not baked: it is the look's, which every body shares.

A skirt keeps its fallen shape for the motion simulation too, so its folds are part of the cloth.
"""
import os

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

import nedo_cloth

FRAMES = 75      # the fall, at 30 frames a second
DRAWN = 25       # the frames over which a seam is drawn in
TEXTURE = 1024
MARGIN = 4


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


def in_order(mesh):
    """Numbers a bmesh's edges by their vertices. Blender finds a loaded mesh's edges on all processors at once, so their
    order, and with it that of the vertices a split adds, is the machine's own; a stored cloth is kept vertex by vertex."""
    mesh.verts.index_update()
    mesh.edges.sort(key=lambda e: min(v.index for v in e.verts) * len(mesh.verts) + max(v.index for v in e.verts))
    mesh.edges.index_update()


def refine(piece):
    """Splits every edge once more; the first vertices stay the coarse sheet's own."""
    mesh = bmesh.new()
    mesh.from_mesh(piece.data)
    in_order(mesh)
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
    ends = np.empty(len(piece.data.edges) * 2, np.int32)
    piece.data.edges.foreach_get("vertices", ends)
    own = np.array([v.co[:] for v in piece.data.vertices])
    long, was = (np.linalg.norm(p[ends[::2]] - p[ends[1::2]], axis=1).max() for p in (points, own))
    if long > 3 * was:  # Cloth hardly stretches: these points belong to other vertices.
        raise RuntimeError(f"{path} was kept for {piece.name} in another order: its longest edge would grow from {was:.3f} to {long:.3f} m")
    piece.data.vertices.foreach_set("co", points.astype(np.float32).ravel())
    piece.data.update()


def hem(low, thickness):
    """Turns the cloth's open edges in by its thickness. The fold is sharp, or the shading would puff the edge up."""
    mesh = bmesh.new()
    mesh.from_mesh(low.data)
    mesh.normal_update()
    inward = {v: v.normal.copy() for v in mesh.verts if v.is_boundary}
    edges = [e for e in mesh.edges if e.is_boundary]
    turned = bmesh.ops.extrude_edge_only(mesh, edges=edges)
    for e in edges:
        e.smooth = False
    for v in (x for x in turned["geom"] if isinstance(x, bmesh.types.BMVert)):
        source = min(inward, key=lambda u: (u.co - v.co).length_squared)
        v.co -= inward[source] * thickness
    mesh.to_mesh(low.data)
    mesh.free()


def shade(piece, values=None):
    """Notes how dark each vertex lies between folds, as the colour a game multiplies the look by."""
    layer = piece.data.color_attributes.new("shade", "FLOAT_COLOR", "POINT")
    values = np.ones(len(piece.data.vertices)) if values is None else values
    layer.data.foreach_set("color", np.column_stack([values, values, values, np.ones_like(values)]).astype(np.float32).ravel())


def folds(high, low, size=TEXTURE):
    """Bakes ``high``'s folds onto ``low``'s pattern as a normal map, and the shade between them onto its vertices."""
    scene = bpy.context.scene
    engine = scene.render.engine
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 16
    material = bpy.data.materials.new("folds")
    low.data.materials.clear()
    low.data.materials.append(material)
    for p in low.data.polygons:
        p.material_index = 0
    node = material.node_tree.nodes.new("ShaderNodeTexImage")
    material.node_tree.nodes.active = node
    bpy.ops.object.select_all(action="DESELECT")
    hidden = [o for o in bpy.data.objects if o not in (high, low) and not o.hide_render]
    for o in hidden:
        o.hide_render = True
    for o in (high, low):
        o.hide_render = False
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = low
    images, pixels = {}, {}
    for kind, how in (("shade", {"type": "AO"}), ("normal", {"type": "NORMAL", "normal_space": "TANGENT"})):
        image = bpy.data.images.new(f"{low.name}.{kind}", size, size, alpha=False)
        image.colorspace_settings.name = "Non-Color"
        node.image = images[kind] = image
        bpy.ops.object.bake(**how, use_selected_to_active=True, cage_extrusion=.02, max_ray_distance=.06, margin=MARGIN, use_clear=True)
        pixels[kind] = np.empty(size * size * 4, np.float32)
        image.pixels.foreach_get(pixels[kind])
        pixels[kind] = pixels[kind].reshape(size, size, 4)
    for o in hidden:
        o.hide_render = False
    scene.render.engine = engine
    # The vertices' shade: the mean over the corners that meet there. A ray can miss where cloth folds under itself.
    uv = np.array([d.uv[:] for d in low.data.uv_layers[0].data])
    at = np.clip((uv * size).astype(int), 0, size - 1)
    seen = pixels["shade"][at[:, 1], at[:, 0], 0]
    if seen.max() < .02:
        raise RuntimeError(f"nothing was baked onto {low.name}")
    seen = np.where(seen < .02, np.median(seen), seen)
    corners = np.array([l.vertex_index for l in low.data.loops])
    total, count = np.zeros(len(low.data.vertices)), np.zeros(len(low.data.vertices))
    np.add.at(total, corners, seen)
    np.add.at(count, corners, 1)
    values = total / count
    shade(low, np.clip(values / np.percentile(values, 90), .25, 1))
    normal = pixels["normal"]
    normal[normal[..., 2] < .6, :3] = (.5, .5, 1)  # Where it met a fold from behind, or nothing, it lies flat.
    images["normal"].pixels.foreach_set(normal.ravel())
    images["normal"].file_format = "PNG"
    images["normal"].pack()
    bpy.data.images.remove(images["shade"])
    bpy.data.materials.remove(material)
    return images["normal"]


def finish(piece, sheet, path):
    """The finished garment: the coarse ``sheet`` as it fell, with the folds of the fine one, ``piece``, which is removed.
    Its vertices and UVs are the pattern's. Returns it and its folds' normal map."""
    fall(piece, path)
    low = sheet.copy()
    low.data = sheet.data.copy()
    bpy.context.scene.collection.objects.link(low)
    fall(low, path, len(low.data.vertices))
    name = piece.name
    normal = folds(piece, low)
    bpy.data.objects.remove(piece)
    low.name = low.data.name = name
    return low, normal


def staged(directory, name):
    return os.path.join(directory, name + ".npz"), os.path.join(directory, name + ".cloth.npz")
