"""Sewing patterns: one cut, one mesh and one texture layout per garment, on every body.

MakeHuman's helper surfaces have the same faces on every person, so a garment is a list of those faces, chosen once on a
reference body. It is seamed and laid flat once, as a tailor would: front, back and sleeves of a top, a skirt opened at the
back, each panel upright and at true size. Every body's garment then has the same vertices, faces and UVs. What differs is
where the cloth fell: its shape, its folds' normal map and the shade between them. A look (``garment_looks``) is only a
texture, and one look fits all bodies.

A garment is data (``anatomical-humans/garments/<garment>.json``): its ``reference`` person, its ``pieces`` (each with a
``cut``, ease and drape) and its ``looks``. A person wears ``{"garment": "gown", "look": "madder"}``.
"""
import json
import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Vector

GAP = .012   # between panels, as a share of the sheet
GARMENTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "anatomical-humans", "garments")


def garment(name):
    with open(os.path.join(GARMENTS, name + ".json")) as file:
        return json.load(file)


def outfit(garments):
    """A design's ``garments`` with every named garment replaced by its pieces; each piece knows its ``garment`` and ``look``."""
    out = []
    for g in garments:
        out += [{**piece, "garment": g["garment"], "look": g["look"]} for piece in garment(g["garment"])["pieces"]] if "garment" in g else [g]
    return out


def group_vertices(body, name):
    index = body.vertex_groups[name].index
    return {v.index for v in body.data.vertices if any(g.group == index and g.weight > 0 for g in v.groups)}


def choose(body, source, keep):
    """The faces of ``body``'s ``source`` surface whose centre passes ``keep(co)``."""
    chosen = group_vertices(body, source)
    return [f.index for f in body.data.polygons if all(v in chosen for v in f.vertices) and keep(f.center)]


def panels(mesh, kind, rig):
    """Marks the seams of ``mesh`` (a bmesh of one garment on the reference body); returns each face's panel."""
    bones = rig.data.bones
    middle = sum(v.co.y for v in mesh.verts) / len(mesh.verts)
    part, turn = {}, {}
    for f in mesh.faces:
        c = f.calc_center_median()
        side, outer = ("l", 1) if c.x > 0 else ("r", -1)
        panel = 0
        if kind == "skirt":
            turn[f] = math.atan2(c.x, middle - c.y)   # cut open at the back
        elif kind == "trousers":
            hip, foot = (bones[f"{j}_{side}"].head_local for j in ("thigh", "foot"))
            turn[f] = around(c, hip, foot, Vector((outer, 0, 0)))   # along the inseam
            panel = 0 if side == "l" else 1
        else:
            shoulder, elbow, wrist = (bones[f"{j}_{side}"].head_local for j in ("upperarm", "lowerarm", "hand"))
            axis = (wrist - shoulder).normalized()
            if (c - shoulder).dot(axis) > .045 and abs(c.x) > abs(shoulder.x) * .98:
                panel = 2 if side == "l" else 3
                start, end = (elbow, wrist) if (c - elbow).dot(axis) > 0 else (shoulder, elbow)
                turn[f] = around(c, start, end, Vector((0, 0, 1)))   # along the underside
            else:
                panel = 0 if c.y < shoulder.y + .012 else 1
                turn[f] = 0
        part[f] = panel, turn[f] > 0
    tidy(mesh, part)
    for e in mesh.edges:
        if len(e.link_faces) == 2:
            a, b = e.link_faces
            behind = max(abs(turn[a]), abs(turn[b])) > math.pi / 2
            e.seam = part[a][0] != part[b][0] or (part[a][1] != part[b][1] and behind)
    return {f: p[0] for f, p in part.items()}


def around(point, start, end, up):
    """The angle of ``point`` about the limb from ``start`` to ``end``, 0 at ``up`` and half a turn opposite it."""
    bone = (end - start).normalized()
    out = (point - start) - bone * (point - start).dot(bone)
    up = (up - bone * bone.dot(up)).normalized()
    return math.atan2(out.dot(bone.cross(up)), out.dot(up))


def tidy(mesh, part, least=24):
    """Gives every scrap of fewer than ``least`` faces to the part it shares most of its edge with, so seams run clean."""
    seen = set()
    for start in list(mesh.faces):
        if start in seen:
            continue
        scrap, stack, beside = {start}, [start], {}
        while stack:
            for e in stack.pop().edges:
                for f in e.link_faces:
                    if f in scrap:
                        continue
                    if part[f] == part[start]:
                        scrap.add(f)
                        stack.append(f)
                    else:
                        beside[part[f]] = beside.get(part[f], 0) + 1
        seen |= scrap
        if len(scrap) < least and beside:
            into = max(beside, key=beside.get)
            part.update({f: into for f in scrap})


def lay_flat(piece, kind, rig):
    """Seams and unwraps the reference garment; returns the UVs per loop, metres per UV unit and each panel's box on it."""
    data = piece.data
    while data.uv_layers:
        data.uv_layers.remove(data.uv_layers[0])
    data.uv_layers.new(name="UVMap")
    mesh = bmesh.new()
    mesh.from_mesh(data)
    panel = {f.index: p for f, p in panels(mesh, kind, rig).items()}
    mesh.to_mesh(data)
    mesh.free()
    bpy.ops.object.select_all(action="DESELECT")
    piece.select_set(True)
    bpy.context.view_layer.objects.active = piece
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=0)
    bpy.ops.object.mode_set(mode="OBJECT")
    uv = np.array([d.uv[:] for d in data.uv_layers[0].data])
    out, sheets = np.zeros_like(uv), []
    for p in sorted(set(panel.values())):
        loops = [l for f in data.polygons if panel[f.index] == p for l in f.loop_indices]
        points = np.array([data.vertices[data.loops[l].vertex_index].co[:] for l in loops])
        flat = uv[loops]
        # True size, and upright: the direction in which the cloth hangs points down the sheet.
        if kind == "top" and p >= 2:
            side = "l" if p == 2 else "r"
            axis = np.array(rig.data.bones[f"upperarm_{side}"].head_local - rig.data.bones[f"hand_{side}"].head_local)
        else:
            axis = np.array((0, 0, 1.0))
        height = points @ (axis / np.linalg.norm(axis))
        a = np.concatenate([flat - flat.mean(0), np.ones((len(flat), 1))], 1)
        slope = np.linalg.lstsq(a, height - height.mean(), rcond=None)[0][:2]
        angle = math.atan2(slope[0], slope[1])
        turn = np.array([[math.cos(angle), -math.sin(angle)], [math.sin(angle), math.cos(angle)]])
        flat = (flat - flat.mean(0)) @ turn.T
        area3 = sum(f.area for f in data.polygons if panel[f.index] == p)
        at, area2 = 0, 0
        for f in data.polygons:
            if panel[f.index] == p:
                n = len(f.loop_indices)
                q = flat[at:at + n]
                area2 += .5 * (np.dot(q[:, 0], np.roll(q[:, 1], -1)) - np.dot(q[:, 1], np.roll(q[:, 0], -1)))
                at += n
        if area2 < 0:  # Laid face down: turn it over, or lettering would read backwards.
            flat[:, 0] *= -1
        flat *= math.sqrt(area3 / abs(area2))
        sheets.append((p, loops, flat - flat.min(0)))
    # Shelves, tallest first, on the smallest square that holds them.
    order = sorted(sheets, key=lambda s: -s[2][:, 1].max())
    size = math.sqrt(sum(np.prod(s[2].max(0)) for s in sheets))
    while True:
        gap, x, y, shelf, places = size * GAP, size * GAP, size * GAP, 0, {}
        for p, _, flat in order:
            w, h = flat.max(0)
            if x + w + gap > size:
                x, y, shelf = gap, y + shelf + gap, 0
            places[p] = (x, y)
            x, shelf = x + w + gap, max(shelf, h)
            if x > size + 1e-9:
                break
        if x <= size + 1e-9 and y + shelf + gap <= size:
            break
        size *= 1.01
    for p, loops, flat in sheets:
        out[loops] = (flat + places[p]) / size
    boxes = [[*places[p], *(places[p] + flat.max(0))] for p, _, flat in sheets]
    return out, size, np.array(boxes) / size


def draw(body, rig, kind, source, keep):
    """The pattern of the faces of ``source`` that pass ``keep`` on the reference body."""
    faces = choose(body, source, keep)
    piece = take(body, rig, "pattern", faces)
    uv, size, boxes = lay_flat(piece, kind, rig)
    bpy.data.objects.remove(piece)
    return {"faces": np.array(faces), "uv": uv, "size": size, "boxes": boxes}


def take(body, rig, name, faces, uv=None):
    """``body``'s ``faces`` as a garment of its own, with the pattern's UVs; weights come along."""
    piece = body.copy()
    piece.data = body.data.copy()
    piece.name = piece.data.name = name
    bpy.context.scene.collection.objects.link(piece)
    piece.shape_key_clear()
    for modifier in list(piece.modifiers):
        if modifier.type != "ARMATURE":
            piece.modifiers.remove(modifier)
    wanted = {int(f) for f in faces}
    if not wanted:
        raise RuntimeError(f"the {name} cut is empty")
    mesh = bmesh.new()
    mesh.from_mesh(piece.data)
    bmesh.ops.delete(mesh, geom=[f for f in mesh.faces if f.index not in wanted], context="FACES")
    bmesh.ops.delete(mesh, geom=[v for v in mesh.verts if not v.link_faces], context="VERTS")
    mesh.to_mesh(piece.data)
    mesh.free()
    piece.parent = rig
    if uv is not None:
        while piece.data.uv_layers:
            piece.data.uv_layers.remove(piece.data.uv_layers[0])
        piece.data.uv_layers.new(name="UVMap").data.foreach_set("uv", np.asarray(uv, np.float32).ravel())
    return piece


def raster(piece, values, size):
    """``values`` per loop of ``piece``, (loops, channels), drawn over its UVs at ``size`` pixels; and where cloth is.
    The nearest cloth is carried on past every edge, so filtering never reads the background."""
    data = piece.data
    uv = np.array([d.uv[:] for d in data.uv_layers[0].data]) * size - .5
    out, mask = np.zeros((size, size, values.shape[1])), np.zeros((size, size), bool)
    data.calc_loop_triangles()
    for t in data.loop_triangles:
        a, b, c = uv[list(t.loops)]
        va = values[list(t.loops)]
        x0, y0 = np.floor(np.min([a, b, c], 0)).astype(int) - 1
        x1, y1 = np.ceil(np.max([a, b, c], 0)).astype(int) + 2
        gx, gy = np.meshgrid(np.arange(max(x0, 0), min(x1, size)), np.arange(max(y0, 0), min(y1, size)))
        area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(area) < 1e-9:
            continue
        w1 = ((gx - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (gy - a[1])) / area
        w2 = ((b[0] - a[0]) * (gy - a[1]) - (gx - a[0]) * (b[1] - a[1])) / area
        w0 = 1 - w1 - w2
        inside = (w0 >= -.02) & (w1 >= -.02) & (w2 >= -.02)
        out[gy[inside], gx[inside]] = w0[inside, None] * va[0] + w1[inside, None] * va[1] + w2[inside, None] * va[2]
        mask[gy[inside], gx[inside]] = True
    return out, mask


def spread(image, mask, steps=10):
    image, mask = image.copy(), mask.copy()
    for _ in range(steps):
        total, count = np.zeros_like(image), np.zeros(mask.shape)
        for axis, by in ((0, 1), (0, -1), (1, 1), (1, -1)):
            near = np.roll(mask, by, axis)
            total += np.roll(image, by, axis) * near[..., None]
            count += near
        new = ~mask & (count > 0)
        image[new] = total[new] / count[new][:, None]
        mask |= new
    return image


def fields(piece, kind, rig):
    """Where every vertex lies in its garment, in metres: from the ``neck``, from the ``hem`` (the lowest edge) and, on a
    sleeve or trouser leg, up from the ``cuff`` and down from the ``shoulder``. A look cuts and trims by these."""
    import draped_garments
    points = np.array([v.co[:] for v in piece.data.vertices])
    rings = draped_garments.loops(piece)
    if kind == "trousers":
        cuff = np.full(len(points), 9.0)
        for ring in rings:
            if abs(points[ring, 0].mean()) > .05:
                leg = points[:, 0] * points[ring, 0].mean() > 0
                cuff[leg] = points[leg, 2] - points[ring, 2].mean()
        return {"neck": np.full(len(points), 9.0), "hem": np.full(len(points), 9.0), "cuff": cuff, "shoulder": np.full(len(points), -9.0)}
    middle = sorted((r for r in rings if abs(points[r, 0].mean()) < .05), key=lambda r: points[r, 2].mean())

    def far(ring):
        return np.array([np.sqrt(((points[ring] - p) ** 2).sum(1).min()) for p in points])
    out = {"neck": far(middle[-1]), "hem": far(middle[0]), "cuff": np.full(len(points), 9.0), "shoulder": np.full(len(points), -9.0)}
    if kind == "top":
        mesh = bmesh.new()
        mesh.from_mesh(piece.data)
        panel = {f: p for f, p in panels(mesh, kind, rig).items()}
        for p, side in ((2, "l"), (3, "r")):
            on = np.array([any(panel[f] == p for f in v.link_faces) for v in mesh.verts])
            seam = on & np.array([any(panel[f] != p for f in v.link_faces) for v in mesh.verts])
            off = far(np.flatnonzero(seam))
            shoulder, elbow, wrist = (np.array(rig.data.bones[f"{j}_{side}"].head_local) for j in ("upperarm", "lowerarm", "hand"))
            upper, fore = elbow - shoulder, wrist - elbow
            reach = np.linalg.norm(upper), np.linalg.norm(fore)
            a, b = (points - shoulder) @ (upper / reach[0]), (points - elbow) @ (fore / reach[1])
            # The elbow is a little bent: the upper arm's measure passes into the forearm's over a hand's breadth.
            bend = np.clip((a - reach[0] + b) / .16 + .5, 0, 1)
            along = a * (1 - bend) + (reach[0] + b) * bend
            # Beside the armhole a sleeve is measured from the plane its seam lies in, since the seam itself steps from
            # face to face; further down, along the arm. On the trunk the armhole is as far as its seam.
            armhole = points[seam].mean(0)
            normal = np.linalg.svd(points[seam] - armhole)[2][2]
            plane = (points - armhole) @ (normal * np.sign(normal @ upper))
            down = np.clip((off - .03) / .05, 0, 1)
            sleeve = plane * (1 - down) + np.maximum(along - along[seam].mean(), off * .6) * down
            near = np.clip((off - .02) / .03, 0, 1)
            trunk = np.where(near < 1, np.minimum(plane, .02) * (1 - near) - off * near, -off)
            out["shoulder"] = np.where(on, sleeve, np.maximum(out["shoulder"], trunk))
            end = next(r for r in rings if on[r].all())
            out["cuff"][on] = (along[end].mean() - along)[on]
        mesh.free()
    return out
