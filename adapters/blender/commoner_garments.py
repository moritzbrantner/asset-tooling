"""Commoner garments and footwear for the humanoid garment library (#846 owner review, mmorpg#1338).

The owner asked for more commoner and peasant shapes than the Quaternius Peasant outfit gives (a long and a short tunic,
a vest, a laced bodice, a dress and a skirt, a coif and a cap, an apron) with modelled detail (seams, laces, cuffs,
collars, patches), and for footwear other than boots (turnshoes, ankle boots, leg wraps, sandals). Every piece here is
original: a parametric shell fitted to the generic body at rest on the one humanoid rig, built with the resident
clothing recipe's fitting tools (``resident_clothing.py``: ``torso``, ``sleeve``, ``skirt``, ``edge_band``,
``front_strip``, ``hanging_panel``, ``ring_band``, ``tube``, loaded as the ``resident`` input), so it takes the skin
weights of the body under it and moves with it.

Each face belongs to a material zone, and each zone's material is named after it: ``cloth`` (the garment's main
cloth), ``trim`` (collars, cuffs, bands, waistbands), ``lining`` (the facings turned inside at hems, cuffs and necks),
``patch`` (sewn-on patches), ``leather``, ``sole`` (soles and welts) and ``metal`` (eyelets, buckles). A zone's family
gives its textures (``ZONES``); the item picks a texture and a colour per zone. UVs are in metres along the cloth.

``arguments`` is ``{schemaVersion: 1, figure}``; the input ``dressed`` is the figure's composition (the one rig, the
generic body's head and regions, ``body.<region>``, and the outfits, which are ignored), as the library build composes
it. The output is the rig and one skinned mesh per piece, named ``commoner.<piece>`` / ``footwear.<piece>``. No
randomness beyond fixed seeds.
"""
import math
import os
import re

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

RECIPE = "commoner-garments-v1"
FIGURES = ("male", "female")
# The zones a piece's faces can be in, and the material family whose texture array each samples.
ZONES = {"cloth": "cloth", "trim": "cloth", "lining": "cloth", "patch": "cloth", "leather": "leather", "sole": "leather", "metal": "metal"}
# The body regions as the fitting tools' parts: the trunk (``body``), the arms, the legs and the feet.
REGION_PART = {"neck": "body", "torso": "body", "hips": "body", "upperarms": "arms", "forearms": "arms", "hands": "arms",
               "thighs": "legs", "shins": "legs", "feet": "feet"}
R = None  # the resident recipe's namespace, set by ``use_resident``


def use_resident(namespace):
    global R
    R = namespace


def validate(arguments, inputs):
    if type(arguments) is not dict or set(arguments) != {"schemaVersion", "figure"} or arguments["schemaVersion"] != 1 or arguments["figure"] not in FIGURES:
        raise ValueError("commoner garments take schemaVersion 1 and a figure (male or female)")
    if set(inputs) != {"resident", "dressed"}:
        raise ValueError("commoner garments take exactly the inputs resident and dressed")


# --- the fit target --------------------------------------------------------------------------------------------------

def base_name(name):
    return re.sub(r"\.\d{3}$", "", name)


class FitBody:
    """The resident recipe's ``Body`` built from arrays: the generic body's regions and head, and, for a layer worn over
    other garments, those garments as part of the trunk."""

    def __init__(self, arm, chunks):
        R_Body = R["Body"]
        self.arm = arm
        self.joints = [b.name for b in arm.data.bones]
        self.index = {n: i for i, n in enumerate(self.joints)}
        co, w, tris, part = [], [], [], []
        offset = 0
        for c, wt, t, p in chunks:
            co.append(c)
            w.append(wt)
            tris.append(np.asarray(t, int) + offset)
            part += [p] * len(c)
            offset += len(c)
        self.co, self.w, self.tris, self.part = np.concatenate(co), np.concatenate(w), np.concatenate(tris), np.array(part)
        self.bvh = BVHTree.FromPolygons([Vector(p) for p in self.co], [tuple(t) for t in self.tris], all_triangles=True)
        self.torso_co = self.co[self.part == "body"]
        core = self.tris[(self.part[self.tris] != "arms").all(1) & (self.part[self.tris] != "head").all(1)]
        self.core_tris = core
        self.core_bvh = BVHTree.FromPolygons([Vector(p) for p in self.co], [tuple(t) for t in core], all_triangles=True)
        for name in ("joint", "nearest", "weights", "section", "radius_profile"):
            setattr(self, name, getattr(R_Body, name).__get__(self))


def mesh_chunk(obj, joints):
    """A mesh object's rest vertices (world), normalised skin weights over ``joints`` and triangles."""
    mesh = obj.data
    mesh.calc_loop_triangles()
    co = np.empty(3 * len(mesh.vertices))
    mesh.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    index = {n: i for i, n in enumerate(joints)}
    w = np.zeros((len(co), len(joints)))
    for v in mesh.vertices:
        for g in v.groups:
            name = obj.vertex_groups[g.group].name
            if name in index:
                w[v.index, index[name]] += g.weight
    w /= np.maximum(w.sum(1), 1e-9)[:, None]
    return co, w, [tuple(t.vertices) for t in mesh.loop_triangles]


def piece_chunk(piece, part="body"):
    tris = []
    for vid, _, _, _ in piece.faces:
        if len(set(vid)) < 3:
            continue
        tris += [(vid[0], vid[1], vid[2]), (vid[0], vid[2], vid[3])] if len(vid) == 4 else [tuple(vid)]
    return np.array(piece.verts), np.array(piece.weights), tris, part


# --- pieces in zones -------------------------------------------------------------------------------------------------

def put(piece, grid, zone, facings=(), facing_depth=.03, lining="lining", band=None, flip=None, planar=False):
    """The resident ``Piece.add`` in a zone, UVs in metres; the facings turned inside at its open edges go to ``lining``
    (``facing``). ``planar`` maps the faces' UVs from x and y instead (a flat sole plate, whose rings close to a point)."""
    before = len(piece.faces)
    piece.add(grid, zone, zone, u_scale=1, v_scale=1, band=band, flip=flip)
    if planar:
        for k in range(before, len(piece.faces)):
            vid, uv, cell, material = piece.faces[k]
            piece.faces[k] = (vid, [(piece.verts[i][0], piece.verts[i][1]) for i in vid], cell, material)
    for which in facings:
        facing(piece, grid, which, facing_depth, lining or zone)


# --- finished edges, seams and patches ---------------------------------------------------------------------------------
#
# Everything laid on a garment sits along the cloth's own normals and takes the skin weights of the cloth under it
# (interpolated where it falls between rows), so it moves with the cloth in every pose and never sinks into it or lifts
# off; its rims dip just under the cloth, so no edge of it shows a gap or flickers against it.

def normals(grid):
    """Unit normals at a grid's points, out of the garment (away from its row centres, decided over the whole grid)."""
    P = grid.P
    du = np.roll(P, -1, 1) - np.roll(P, 1, 1) if grid.closed else np.gradient(P, axis=1)
    dv = np.gradient(P, axis=0)
    n = np.cross(du, dv)
    n /= np.maximum(np.linalg.norm(n, axis=2), 1e-12)[..., None]
    return -n if np.sum(n * (P - grid.centres[:, None, :])) < 0 else n


def along(grid, which, dist):
    """Per column, the point, skin weights and normal ``dist`` metres along the cloth from the grid's ``which`` edge."""
    P, W, N = grid.P, grid.W, normals(grid)
    rows = list(range(len(P))) if which == "bottom" else list(range(len(P) - 1, -1, -1))
    cols = P.shape[1]
    out_p, out_w, out_n = np.empty((cols, 3)), np.empty((cols, W.shape[2])), np.empty((cols, 3))
    for c in range(cols):
        left = dist
        for a, b in zip(rows[:-1], rows[1:]):
            seg = np.linalg.norm(P[b, c] - P[a, c])
            if seg >= left or b == rows[-1]:
                t = min(1.0, left / max(seg, 1e-9))
                out_p[c] = P[a, c] + (P[b, c] - P[a, c]) * t
                out_w[c] = W[a, c] + (W[b, c] - W[a, c]) * t
                n = N[a, c] + (N[b, c] - N[a, c]) * t
                out_n[c] = n / max(np.linalg.norm(n), 1e-9)
                break
            left -= seg
    return out_p, out_w, out_n


def put_facing_out(piece, P, W, outward, zone, closed, centre=None, planar=False):
    """Rows ``P`` (rows x cols) with weights ``W`` as faces whose fronts face ``outward`` (one direction per column)."""
    P = np.asarray(P, float)
    nxt = np.roll(P[0], -1, 0) if closed else np.vstack([P[0][1:], P[0][-1:] + (P[0][-1] - P[0][-2])])
    n = np.cross(nxt - P[0], P[1] - P[0])
    flip = float(np.sum(n * outward)) < 0
    C = np.repeat((P.mean((0, 1)) if centre is None else centre)[None], len(P), 0)
    put(piece, R["Grid"](P, np.asarray(W, float), C, closed=closed), zone, lining=None, flip=flip, planar=planar)


def binding(piece, grid, which, height, zone="trim", out=.0022, roll=.0025):
    """A sewn binding over a grid's open edge: an even band ``height`` metres wide on the outside, ``out`` proud of
    the cloth, folded over the edge ``roll`` past it to the inside."""
    E, WE, NE = along(grid, which, 0)
    O, WO, NO = along(grid, which, height)
    a = O - E
    a -= NE * np.sum(a * NE, 1)[:, None]
    a /= np.maximum(np.linalg.norm(a, axis=1), 1e-9)[:, None]
    # Outside, then folded over the edge to the inside just past it: the edge itself never shows.
    rows = [O + NO * out, E + NE * out - a * roll * .5, E - NE * (out + .001) - a * roll * .5]
    weights = [WO, WE, WE]
    put_facing_out(piece, rows, weights, NE, zone, grid.closed)


def facing(piece, grid, which, depth, zone="lining", inset=.003):
    """The cloth turned inside at an open edge: from the edge ``depth`` metres back up, ``inset`` inside the cloth."""
    E, WE, NE = along(grid, which, 0)
    D, WD, ND = along(grid, which, depth)
    put_facing_out(piece, [E - NE * inset * .5, D - ND * inset], [WE, WD], NE, zone, grid.closed)


def rolled_hem(piece, grid, which, zone="cloth"):
    """A rolled hem: the edge rolled over a narrow band of the cloth itself, finished and even."""
    binding(piece, grid, which, .009, zone, out=.0018, roll=.002)


def to_object(piece, arm, materials):
    """The piece as a skinned mesh object: one material per zone it uses, UVs in metres."""
    bm = bmesh.new()
    verts = [bm.verts.new(p) for p in piece.verts]
    uv_layer = bm.loops.layers.uv.new("UVMap")
    used = [z for z in ZONES if any(f[3] == z for f in piece.faces)]
    for vid, uv, _, zone in piece.faces:
        if len(set(vid)) < 3:
            continue
        try:
            face = bm.faces.new([verts[i] for i in vid])
        except ValueError:
            continue
        face.material_index = used.index(zone)
        face.smooth = True
        for loop, t in zip(face.loops, uv):
            loop[uv_layer].uv = (float(t[0]), float(t[1]))
    for v in [v for v in bm.verts if not v.link_faces]:
        bm.verts.remove(v)
    mesh = bpy.data.meshes.new(piece.name)
    keep = [i for i, v in enumerate(verts) if v.is_valid]
    bm.to_mesh(mesh)
    bm.free()
    for zone in used:
        mesh.materials.append(materials[zone])
    obj = bpy.data.objects.new(piece.name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    W = np.array(piece.weights)[keep]
    joints = piece.body.joints
    groups = {}
    for i, w in enumerate(W):
        top = np.argsort(-w)[:4]
        total = w[top].sum()
        for j in top:
            if total > 0 and w[j] / total > 1e-3:
                name = joints[j]
                if name not in groups:
                    groups[name] = obj.vertex_groups.new(name=name)
                groups[name].add([i], float(round(w[j] / total, 5)), "REPLACE")
    obj.parent = arm
    obj.modifiers.new("Armature", "ARMATURE").object = arm
    return obj


def zone_materials():
    out = {}
    for zone, family in ZONES.items():
        m = bpy.data.materials.get(zone) or bpy.data.materials.new(zone)
        m.use_nodes = True
        bsdf = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        bsdf.inputs["Metallic"].default_value = 1.0 if family == "metal" else 0.0
        bsdf.inputs["Roughness"].default_value = .45 if family == "metal" else .85
        out[zone] = m
    return out


# --- small shapes ----------------------------------------------------------------------------------------------------

def patch(piece, grid, row, col, rows, cols, zone="patch", out=.0025, inset=.004):
    """A sewn-on patch over the grid's cells [row, row+rows] x [col, col+cols] (columns wrap on a closed grid): its
    cloth ``out`` proud of the garment along its normals, drawn in ``inset`` from the cells' outline, and a rim folded
    down under the garment's surface, so its edge is even and it never sinks into the cloth."""
    N = grid.shape[1]
    cs = [(col + k) % N for k in range(cols + 1)]
    P, W, NN = grid.P[row:row + rows + 1][:, cs], grid.W[row:row + rows + 1][:, cs], normals(grid)[row:row + rows + 1][:, cs]
    # Pull the outline in toward the patch's middle, so a patch never ends exactly on a garment row or column.
    mid = P.mean((0, 1))
    k = np.linspace(-1, 1, P.shape[1])
    j = np.linspace(-1, 1, P.shape[0])
    edge = np.maximum(np.abs(k)[None, :], np.abs(j)[:, None])
    toward = mid - P
    toward /= np.maximum(np.linalg.norm(toward, axis=2), 1e-9)[..., None]
    top = P + toward * (inset * edge)[..., None] + NN * out
    put_facing_out(piece, [top[r] for r in range(len(top))], W, NN[0], zone, False)
    loop = [(0, c) for c in range(P.shape[1])] + [(r, P.shape[1] - 1) for r in range(1, P.shape[0])] + \
           [(P.shape[0] - 1, c) for c in range(P.shape[1] - 2, -1, -1)] + [(r, 0) for r in range(P.shape[0] - 2, 0, -1)]
    upper = np.array([top[r, c] for r, c in loop])
    lower = np.array([P[r, c] + toward[r, c] * inset * edge[r, c] * .6 - NN[r, c] * .001 for r, c in loop])
    w = np.array([W[r, c] for r, c in loop])
    outward = upper - upper.mean(0)
    put_facing_out(piece, [upper, lower], [w, w], outward, zone, True)


def placket(piece, grid, width, zone="trim", out=.0018, z_min=-1.0, skip_top=1):
    """A strip down the front centre of a closed grid (a placket, a lacing panel): ``out`` proud along the cloth's
    normals, its long edges folded down just under the surface."""
    R_, N = grid.shape
    front = N // 2
    NN = normals(grid)
    rows, weights = [], []
    for r in [r for r in range(R_ - skip_top) if grid.P[r, front, 2] >= z_min]:
        p, n = grid.P[r, front], NN[r, front]
        side = np.array([1.0, 0, 0]) - n * n[0]
        side /= max(np.linalg.norm(side), 1e-9)
        rows.append([p - side * (width / 2 + .002) - n * .0006, p - side * width / 2 + n * out, p + side * width / 2 + n * out, p + side * (width / 2 + .002) - n * .0006])
        weights.append([grid.W[r, front]] * 4)
    put_facing_out(piece, np.array(rows), weights, np.repeat(NN[0, front][None], 4, 0), zone, False)


def eyelets(piece, grid, width, out, z_min, z_max, count, radius=.0045):
    """Metal eyelets in two rows either side of a front opening, with laces crossing between them (leather)."""
    N = grid.shape[1]
    front = N // 2
    zs = np.linspace(z_min, z_max, count)
    left, right = [], []
    NN = normals(grid)
    for z in zs:
        r = int(np.argmin(np.abs(grid.P[:, front, 2] - z)))
        p, w = grid.P[r, front], grid.W[r, front]
        o = NN[r, front]
        for sx, side in ((1, left), (-1, right)):
            q = p + np.array([sx * width / 2, 0, 0]) + o * out
            side.append((q, w))
            rings, centres = R["tube"]([q - o * .002, q + o * .002], radius, 8)
            put(piece, R["Grid"](rings, np.repeat(np.repeat(w[None, None, :], 2, 0), 8, 1), centres), "metal", lining=None)
    # The laces cross from each eyelet to the next one on the other side.
    for k in range(count - 1):
        for a, b in ((left[k], right[k + 1]), (right[k], left[k + 1])):
            pts = [a[0] + (b[0] - a[0]) * t for t in np.linspace(0, 1, 5)]
            o = np.array([0, -1.0, 0])
            pts = [p + o * .002 * math.sin(math.pi * t) for p, t in zip(pts, np.linspace(0, 1, 5))]
            rings, centres = R["tube"](pts, .0022, 6)
            w = (a[1] + b[1]) / 2
            put(piece, R["Grid"](rings, np.repeat(np.repeat(w[None, None, :], len(rings), 0), 6, 1), centres), "leather", lining=None)


def seam(piece, grid, col, out=.0016, width=.006, zone="cloth", rows=None):
    """A raised seam down one column of a closed grid (a back, side or shoulder seam): a ridge of the cloth itself
    ``out`` proud along its normals, rising from just under the surface, so it reads by its relief and never flickers."""
    rows = list(rows or range(len(grid.P)))
    N = grid.shape[1]
    NN = normals(grid)
    P, W = [], []
    for r in rows:
        p, n = grid.P[r, col % N], NN[r, col % N]
        side = grid.P[r, (col + 1) % N] - grid.P[r, (col - 1) % N]
        side -= n * np.dot(side, n)
        side /= max(np.linalg.norm(side), 1e-9)
        P.append([p - side * width * .6 - n * .0006, p + n * out, p + side * width * .6 - n * .0006])
        W.append([grid.W[r, col % N]] * 3)
    P = np.array(P)
    put_facing_out(piece, P, W, np.repeat(NN[rows[0], col % N][None], 3, 0), zone, False)


# --- body garments ---------------------------------------------------------------------------------------------------

def follow_knees(body, lm, grid, hem, stride, blend, calf, front=.35):
    """A long skirt's front below the hips follows each thigh more (``front`` more stride at the front centre, and the
    sides blending over a narrower middle), so a knee raised in a run, a strike or a crouch carries the cloth forward
    instead of pushing through it. The back and everything above the hips keep the resident weights."""
    s = lm["height"] / 1.76
    hip = lm["pelvis"] + .02 * s
    top = min(float(grid.P[-1, :, 2].mean()), hip)
    width = lm["hip_x"] * blend
    d = R["hdir"](R["ring_angles"](grid.shape[1]))
    for r in range(len(grid.P) - 1):
        for c in range(grid.shape[1]):
            x, _, z = grid.P[r, c]
            f = R["smooth"](0, .8, -d[c, 1])
            if f <= 0 or z >= hip:
                continue
            w = R["skirt_weights"](body, x, z, top, hem, min(.97, stride * (1 + front * f)), width * (1 - .45 * f), calf)
            k = R["smooth"](hip, hip - .1 * s, z)
            grid.W[r, c] = grid.W[r, c] * (1 - k) + w * k

def shirt(body, lm, ctx):
    """A linen shirt to the hip: a collar band, a laced neck slit, long sleeves gathered into cuffs, a shoulder seam."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "commoner.shirt")
    bottom = lm["pelvis"] - .085 * s
    top = R["torso"](body, lm, 32, bottom, R["neck_round"](.03 * s, .006 * s, .26), clearance=.009, ease=R["blouse"](lm, .008, .016 * s, lm["waist"] + .05 * s),
                     collar=.018 * s, rows_per_m=16, top_rows=6)
    put(piece, top, "cloth", facings=("bottom",), facing_depth=.025)
    rolled_hem(piece, top, "bottom")
    binding(piece, top, "top", .02 * s)
    for side in (1, -1):
        sl = R["sleeve"](body, lm, side, 10, -.2, 1.94, .01, lambda f: .004 + .012 * R["smooth"](.5, 1.5, f) * (1 - R["smooth"](1.75, 1.94, f)), rows_per_m=14)
        put(piece, sl, "cloth", facings=("top",), facing_depth=.02)
        binding(piece, sl, "top", .035 * s)
    # The neck slit: a placket down the front from the collar, laced across.
    placket(piece, top, .026 * s, z_min=lm["neck_top"] - .16 * s, skip_top=0)
    eyelets(piece, top, .026 * s, .003, lm["neck_top"] - .13 * s, lm["neck_top"] - .045 * s, 4, radius=.0032)
    ctx["shirt"] = piece
    return piece


def tunic_short(body, lm, ctx):
    """A wool tunic to mid-thigh with elbow sleeves: a trimmed neck and hem, side seams, sewn patches on the hip and
    the elbows."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "commoner.tunic.short")
    waist = lm["waist"]
    top = R["torso"](body, lm, 64, waist, R["neck_round"](.035 * s, .005 * s, .3), clearance=.012, ease=R["blouse"](lm, .008, .02 * s, waist + .07 * s))
    hem = lm["pelvis"] - .3 * (lm["pelvis"] - lm["knee"])
    folds, _ = R["tube_folds"](10, .045, 41, pleats=32, pleat_depth=.02, pleat_until=.3)
    # Its skirt hangs over the commoner skirt, so it can be worn over it: that skirt counts as body here.
    over = FitBody(body.arm, ctx["regions"] + [piece_chunk(ctx["skirt"])])
    lower = R["skirt"](over, lm, top.P[0], top.W[0], hem, lambda t: .085 * s * t ** .8, folds, stride=.9, rows=8, blend=.6, clear=.03)
    put(piece, lower, "cloth", facings=("bottom",), facing_depth=.03)
    put(piece, top, "cloth", facings=("top",), facing_depth=.02)
    binding(piece, lower, "bottom", .04 * s)
    binding(piece, top, "top", .025 * s)
    for side in (1, -1):
        sl = R["sleeve"](body, lm, side, 16, -.2, 1.05, .012, lambda f: .006 + .012 * R["smooth"](.3, 1.05, f))
        put(piece, sl, "cloth", facings=("top",), facing_depth=.025)
        binding(piece, sl, "top", .03 * s)
        rows = len(sl.P)
        patch(piece, sl, int(rows * .55), 9, max(2, rows // 6), 4)
    lr = len(lower.P)
    patch(piece, lower, 2, 40, max(2, lr // 3), 6)
    seam(piece, top, 0)
    ctx["tunic.short"] = piece
    return piece


def tunic_long(body, lm, ctx):
    """A wool tunic to mid-calf, fuller, with long sleeves: trimmed neck, cuffs and an embroidered hem band, lined."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "commoner.tunic.long")
    waist = lm["waist"]
    top = R["torso"](body, lm, 40, waist, R["neck_round"](.025 * s, .006 * s, .38), clearance=.011, ease=R["blouse"](lm, .007, .018 * s, waist + .07 * s),
                     rows_per_m=16, top_rows=6)
    hem = lm["ankle"] + .4 * (lm["knee"] - lm["ankle"])
    folds, _ = R["tube_folds"](15, .07, 43, pleats=20, pleat_depth=.03, pleat_until=.35)
    lower = R["skirt"](body, lm, top.P[0], top.W[0], hem, lambda t: .12 * s * t ** .9, folds, stride=.85, rows=9, blend=1.15, calf=.7, clear=.06)
    follow_knees(body, lm, lower, hem, .85, 1.15, .7)
    put(piece, lower, "cloth", facings=("bottom",), facing_depth=.05)
    put(piece, top, "cloth", facings=("top",), facing_depth=.025)
    binding(piece, lower, "bottom", .07 * s)
    binding(piece, top, "top", .03 * s)
    for side in (1, -1):
        sl = R["sleeve"](body, lm, side, 12, -.2, 1.95, .011, lambda f: .004 + .016 * R["smooth"](.6, 1.6, f) * (1 - R["smooth"](1.8, 1.95, f)), rows_per_m=16)
        put(piece, sl, "cloth", facings=("top",), facing_depth=.04)
        binding(piece, sl, "top", .045 * s)
    seam(piece, top, 0)
    ctx["tunic.long"] = piece
    return piece


def dress(body, lm, ctx):
    """A kirtle: a fitted bodice laced at the front through metal eyelets, a gathered skirt to the ankle, elbow sleeves
    with turned-back cuffs, a trimmed scoop neck and hem band."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "commoner.dress")
    waist = lm["waist"]
    top = R["torso"](body, lm, 96, waist, R["neck_scoop"](.07 * s, .5, .02 * s), clearance=.009, ease=R["constant"](.004))
    hem = lm["ankle"] + .015 * s
    folds, valleys = R["tube_folds"](17, .085, 47, pleats=72, pleat_depth=.045, pleat_until=.25)
    lower = R["skirt"](body, lm, top.P[0], top.W[0], hem, lambda t: .13 * s * t ** .7, folds, stride=.85, rows=16, hem_lift=lambda a: .018 * s * valleys(a),
                       blend=1.15, calf=.7, clear=.075)
    follow_knees(body, lm, lower, hem, .85, 1.15, .7)
    put(piece, lower, "cloth", facings=("bottom",), facing_depth=.05)
    put(piece, top, "cloth", facings=("top",), facing_depth=.02)
    binding(piece, lower, "bottom", .06 * s)
    binding(piece, top, "top", .022 * s)
    for side in (1, -1):
        sl = R["sleeve"](body, lm, side, 16, -.2, .98, .013, lambda f: .004 + .01 * R["smooth"](.4, .98, f))
        put(piece, sl, "cloth", facings=("top",), facing_depth=.02)
        # The cuff turned back over the sleeve shows its lining.
        binding(piece, sl, "top", .05 * s, "lining", out=.0035)
    placket(piece, top, .03 * s, skip_top=2)
    eyelets(piece, top, .03 * s, .003, waist + .03 * s, lm["armpit"] - .01 * s, 6)
    ctx["dress"] = piece
    return piece


def skirt(body, lm, ctx):
    """A gathered wool skirt from a waistband to the ankle, with a darned patch and a lined hem."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "commoner.skirt")
    waist = lm["waist"] - .02 * s
    cols = 40
    angles = R["ring_angles"](cols)
    cy, rx, ryf, ryb = body.section(waist, .02 * s, .5, body.torso_co)
    ring = R["ellipse"](angles, waist, cy, rx, ryf, ryb, 1.0)
    ring, w = R["fit_onto"](body, ring[None], .012)
    ring, w = ring[0], w[0]
    hem = lm["ankle"] + .03 * s
    folds, valleys = R["tube_folds"](15, .08, 53, pleats=20, pleat_depth=.04, pleat_until=.2)
    lower = R["skirt"](body, lm, ring, w, hem, lambda t: .12 * s * t ** 1.0, folds, stride=.85, rows=9, hem_lift=lambda a: .02 * s * valleys(a), blend=1.15, calf=.7, clear=.07)
    follow_knees(body, lm, lower, hem, .85, 1.15, .7)
    put(piece, lower, "cloth", facings=("bottom", "top"), facing_depth=.04)
    rolled_hem(piece, lower, "bottom")
    # The waistband: a band over the gathered top edge, from 1.5 cm down the skirt to 2.5 cm above it, rolled inside.
    E, WE, NE = along(lower, "top", 0)
    D, WD, ND = along(lower, "top", .015 * s)
    up = np.array([0, 0, .025 * s])
    out = .003
    put_facing_out(piece, [D + ND * out, E + NE * out + up, E + up * 1.12, E - NE * out + up, E - NE * out], [WD, WE, WE, WE, WE], NE, "trim", True)
    rows = len(lower.P)
    patch(piece, lower, rows // 3, 26, max(2, rows // 5), 4)
    ctx["skirt"] = piece
    return piece


def vest(body, lm, ctx):
    """A sleeveless vest over the shirt or a tunic: a standing collar, armholes and hem lined, the front laced through
    metal eyelets, a back seam."""
    s = lm["height"] / 1.76
    over = FitBody(body.arm, ctx["regions"] + [piece_chunk(ctx[n]) for n in ("shirt", "tunic.short", "tunic.long", "dress")])
    piece = R["Piece"](over, "commoner.vest")
    bottom = lm["pelvis"] - .04 * s
    grid = R["torso"](over, lm, 64, bottom, R["neck_round"](.06 * s, 0, .32), clearance=.008, ease=R["constant"](.003), collar=.02 * s)
    put(piece, grid, "cloth", facings=("bottom", "top"), facing_depth=.02)
    binding(piece, grid, "bottom", .025 * s)
    binding(piece, grid, "top", .016 * s)
    placket(piece, grid, .02 * s, skip_top=3)
    eyelets(piece, grid, .045 * s, .004, bottom + .06 * s, lm["armpit"] - .02 * s, 5)
    seam(piece, grid, 0)
    for col in (16, 48):
        seam(piece, grid, col, width=.005)
    return piece


def bodice(body, lm, ctx):
    """A laced bodice over the shirt or dress: from the hip to under the arms with shoulder straps, a trimmed top edge,
    tabs at the hem and front lacing through metal eyelets."""
    s = lm["height"] / 1.76
    # Worn over the shirt or the dress and over the skirt's waistband.
    over = FitBody(body.arm, ctx["regions"] + [piece_chunk(ctx[n]) for n in ("shirt", "dress", "skirt")])
    piece = R["Piece"](over, "commoner.bodice")
    bottom = lm["pelvis"] - .02 * s
    grid = R["torso"](over, lm, 72, bottom, R["neck_scoop"](.11 * s, .9, .05 * s), clearance=.009, ease=R["constant"](.002), top_rows=4)
    put(piece, grid, "cloth", facings=("bottom", "top"), facing_depth=.015)
    binding(piece, grid, "top", .018 * s)
    rolled_hem(piece, grid, "bottom")
    eyelets(piece, grid, .05 * s, .003, bottom + .05 * s, grid.P[-1, 36, 2] - .02 * s, 6)
    for col in (9, 27, 45, 63):
        seam(piece, grid, col, width=.005)
    # Shoulder straps from the top edge over each shoulder to the back.
    layers = R["Layers"](over, [])
    N = grid.shape[1]
    for sx in (1, -1):
        cf = int(N / 2 + sx * N * .14) % N
        cb = int(-sx * N * .1) % N
        front, back = grid.P[-1, cf], grid.P[-1, cb]
        x = lm["shoulder_x"] * .42 * sx
        path = [front, [x, front[1] * .3 + lm["neck_cy"] * .7, lm["shoulder_z"] + .03 * s], [x, lm["neck_cy"] + .06 * s, lm["shoulder_z"] + .015 * s], back]
        put(piece, R["strap"](over, lm, layers, path, .03 * s, .005, 20), "cloth", lining=None)
    return piece


def apron(body, lm, ctx):
    """A linen half-apron tied at the waist, over a tunic, the dress or the skirt: a waistband with hanging ties and a
    sewn pocket."""
    s = lm["height"] / 1.76
    layers = R["Layers"](body, [ctx[n] for n in ("tunic.short", "tunic.long", "dress", "skirt")])
    piece = R["Piece"](body, "commoner.apron")
    waist = lm["waist"]
    hem = lm["knee"] - .08 * s
    folds, _ = R["tube_folds"](7, .03, 59)
    # It follows the thighs closely (stride 0.75), as the skirts under it do at the front, so a raised knee carries it.
    lower = R["hanging_panel"](body, lm, layers, waist, hem, 1.0, 22, 9, .016, .75, flare=.02, folds=lambda a, t: folds(a * 3.2, t))
    put(piece, lower, "cloth", facings=("bottom",), facing_depth=.02)
    rolled_hem(piece, lower, "bottom")
    ties, _, _ = R["ring_band"](body, lm, layers, waist, .03 * s, .004)
    put(piece, ties, "trim", lining=None)
    patch(piece, lower, 2, 12, 3, 6)
    # Two hanging tie ends at the back.
    back = ties.P[:, 0].mean(0)
    w = body.weights({"pelvis": 1.0})
    for dx, length in ((-.015, .22), (.02, .18)):
        rows = [[back + [dx * s - .008, .004, -length * s * t], back + [dx * s + .008, .004, -length * s * t]] for t in np.linspace(0, 1, 6)]
        rows = np.array(rows)
        C = rows.mean(1) - [0, .03, 0]
        put(piece, R["Grid"](rows, np.repeat(np.repeat(w[None, None, :], len(rows), 0), 2, 1), C, closed=False), "trim", lining=None)
    return piece


# --- headwear --------------------------------------------------------------------------------------------------------

def head_shell(body, lm, name, low, rows, cols, clearance, lift=0.0):
    """A shell over the head: columns round it (from the back), rows from the edge ``low(azimuth)`` (elevation in radians
    about the head's centre) up to the crown, cast onto the head plus ``clearance``."""
    head_tris = body.tris[(body.part[body.tris] == "head").all(1)]
    bvh = BVHTree.FromPolygons([Vector(p) for p in body.co], [tuple(t) for t in head_tris], all_triangles=True)
    hv = body.co[body.part == "head"]
    centre = np.array([0.0, (hv[:, 1].min() + hv[:, 1].max()) / 2, lm["head"] + .55 * (hv[:, 2].max() - lm["head"])])
    az = R["ring_angles"](cols)
    lows = low(az)
    P, W, C = [], [], []
    for k in range(rows + 1):
        t = k / rows
        ring, wr = [], []
        el = lows + (math.pi / 2 - .02 - lows) * (1 - (1 - t) ** 1.4)
        for a, e in zip(az, el):
            d = np.array([math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)])
            start = centre + d * .3
            hit, normal, _, _ = bvh.ray_cast(Vector(start), Vector(-d), .3)
            p = (np.array(hit) if hit is not None else centre + d * .1) + d * (clearance + lift * t)
            ring.append(p)
            wr.append(body.weights({"Head": 1.0}))
        P.append(ring)
        W.append(wr)
        C.append(centre)
    grid = R["Grid"](np.array(P), np.array(W), np.array(C))
    grid.P = R["relax"](grid.P, 3, fixed_rows=(0,), strength=.4)
    return grid, centre


def coif(body, lm, ctx):
    """A linen coif: a close cap over the hair and ears, tied under the chin, with a seam over the crown and its edge
    turned back."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "commoner.coif")

    def low(az):
        front = np.maximum(0, -np.cos(az - math.pi))  # 1 at the front
        side = np.abs(np.sin(az))
        return .42 * front ** 1.5 - .62 * side ** 2 * (1 - front) - .62 * (1 - side) * (1 - front)

    grid, centre = head_shell(body, lm, "coif", low, 12, 48, .012 * s)
    put(piece, grid, "cloth", facings=("bottom",), facing_depth=.018)
    binding(piece, grid, "bottom", .016 * s, "lining")
    seam(piece, grid, 0, rows=range(0, len(grid.P) - 1))
    seam(piece, grid, 24, rows=range(0, len(grid.P) - 1))
    # Ties from below each ear to a knot under the chin.
    w = body.weights({"Head": .6, "neck_01": .4})
    chin = np.array([0, centre[1] - .075 * s, lm["neck_top"] - .005 * s])
    for k in (12, 36):
        start = grid.P[0, k]
        pts = [start + (chin + [.006 * np.sign(start[0]), 0, 0] - start) * t for t in np.linspace(0, 1, 6)]
        rings, centres = R["tube"](pts, .0035, 6)
        put(piece, R["Grid"](rings, np.repeat(np.repeat(w[None, None, :], len(rings), 0), 6, 1), centres), "trim", lining=None)
    return piece


def cap(body, lm, ctx):
    """A wool cap: a soft crown gathered to a button on top, sitting over the brow, with a rolled brim."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "commoner.cap")

    def low(az):
        front = np.maximum(0, -np.cos(az - math.pi))
        return .3 * front - .1 * (1 - front)

    grid, centre = head_shell(body, lm, "cap", low, 10, 48, .012 * s, lift=.02 * s)
    put(piece, grid, "cloth", facings=("bottom",), facing_depth=.02)
    # The rolled brim: a tube round the edge.
    edge = grid.P[0]
    out = edge - centre
    out[:, 2] = 0
    out /= np.maximum(np.linalg.norm(out, axis=1), 1e-9)[:, None]
    rings, centres = R["tube"](edge + out * .008 * s, .011 * s, 8, closed_path=True)
    w = body.weights({"Head": 1.0})
    put(piece, R["Grid"](rings, np.repeat(np.repeat(w[None, None, :], len(rings), 0), 8, 1), centres), "trim", lining=None)
    top = grid.P[-1].mean(0)
    rings, centres = R["tube"]([top - [0, 0, .004], top + [0, 0, .012 * s]], .008 * s, 8)
    put(piece, R["Grid"](rings, np.repeat(np.repeat(w[None, None, :], len(rings), 0), 8, 1), centres), "trim", facings=("top",), facing_depth=.006, lining="trim")
    for col in (0, 12, 24, 36):
        seam(piece, grid, col, rows=range(1, len(grid.P) - 1), zone="cloth", out=.002)
    return piece


# --- footwear --------------------------------------------------------------------------------------------------------

def side_bvh(body, side):
    """One leg and foot alone, so a ray cast toward a foot never stops on the other one."""
    cache = body.__dict__.setdefault("_side_bvh", {})
    if side not in cache:
        legs = (body.part == "feet") | (body.part == "legs")
        own = legs & (np.sign(body.co[:, 0]) == side)
        tris = body.tris[own[body.tris].all(1)]
        cache[side] = BVHTree.FromPolygons([Vector(p) for p in body.co], [tuple(t) for t in tris], all_triangles=True)
    return cache[side]


def foot_rings(body, side, heights, clearance, smooth_iterations=3, cols=40):
    """Rings round one foot (and ankle) at the given heights, cast onto the foot from outside plus ``clearance``."""
    sfx = "l" if side > 0 else "r"
    ankle = body.joint(f"foot_{sfx}")
    feet = body.co[((body.part == "feet") | (body.part == "legs")) & (np.sign(body.co[:, 0]) == side)]
    angles = R["ring_angles"](cols)
    d = R["hdir"](angles)
    rings, centres = [], []
    for z in heights:
        sec = feet[np.abs(feet[:, 2] - z) < .012]
        if len(sec) < 6:
            sec = feet[np.abs(feet[:, 2] - z) < .03]
        c = np.array([(sec[:, 0].min() + sec[:, 0].max()) / 2, (sec[:, 1].min() + sec[:, 1].max()) / 2, z])
        ring = []
        for j in range(cols):
            reach = .35
            start = c + d[j] * reach
            hit, normal, _, _ = side_bvh(body, side).ray_cast(Vector(start), Vector(-d[j]), reach)
            if hit is None or abs(hit[2] - z) > .05:
                ring.append(c + d[j] * .03)
            else:
                ring.append(np.array([hit[0], hit[1], z]) + d[j] * clearance)
        rings.append(ring)
        centres.append(c)
    P = np.array(rings)
    for _ in range(smooth_iterations):
        P = R["relax"](P, 1, fixed_rows=tuple(range(len(P))), strength=.5)
    W = np.array([[body.nearest(p)[2] for p in ring] for ring in P])
    return R["Grid"](P, W, np.array(centres)), ankle


def sole(piece, body, grid, thickness, zone="sole", spread=.006):
    """A sole under a foot grid's bottom ring: a welt round it and a flat plate underneath."""
    ring, w, c = grid.P[0], grid.W[0], grid.centres[0]
    out = ring - c
    out[:, 2] = 0
    out /= np.maximum(np.linalg.norm(out, axis=1), 1e-9)[:, None]
    rim = ring + out * spread
    lo = rim.copy()
    lo[:, 2] = 0.0
    hi = rim.copy()
    hi[:, 2] = thickness
    side = R["Grid"](np.array([lo, hi]), np.array([w, w]), np.array([[c[0], c[1], 0], [c[0], c[1], thickness]]))
    put(piece, side, zone, lining=None)
    # The plate: rings shrinking to the centre, at the ground.
    plate = [lo + (np.array([c[0], c[1], 0]) - lo) * t for t in (0, .5, .85, 1)]
    cen = np.array([[c[0], c[1], .05]] * 4)
    put(piece, R["Grid"](np.array(plate), np.array([w] * 4), cen), zone, lining=None, planar=True)
    top = [hi + (np.array([c[0], c[1], thickness]) - hi) * t for t in (0, .6, 1)]
    put(piece, R["Grid"](np.array(top), np.array([w] * 3), np.array([[c[0], c[1], -.05]] * 3)), zone, lining=None, planar=True)


def shoe_upper(piece, body, lm, side, top, clearance, zone="leather"):
    s = lm["height"] / 1.76
    heights = np.concatenate([np.linspace(.012, .05 * s, 5), np.linspace(.05 * s, top, max(3, int((top - .05 * s) / .018) + 2))[1:]])
    grid, ankle = foot_rings(body, side, heights, clearance, cols=24)
    put(piece, grid, zone, facings=("top",), facing_depth=.012)
    sole(piece, body, grid, .013)
    return grid


def leg_skin(body, side):
    """One leg's and foot's skin, welded where its region meshes meet: positions, triangles and outward normals."""
    cache = body.__dict__.setdefault("_leg_skin", {})
    if side not in cache:
        own = ((body.part == "feet") | (body.part == "legs")) & (np.sign(body.co[:, 0]) == side)
        tris = body.tris[own[body.tris].all(1)]
        idx = np.unique(tris)
        _, first, inverse = np.unique(np.round(body.co[idx] / 2e-4).astype(np.int64), axis=0, return_index=True, return_inverse=True)
        remap = np.full(len(body.co), -1)
        remap[idx] = inverse.reshape(-1)
        co = body.co[idx][first]
        t = remap[tris]
        t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
        fn = np.cross(co[t[:, 1]] - co[t[:, 0]], co[t[:, 2]] - co[t[:, 0]])
        if np.sum(fn * (co[t].mean(1) - co.mean(0))) < 0:
            t, fn = t[:, ::-1], -fn
        vn = np.zeros_like(co)
        for k in range(3):
            np.add.at(vn, t[:, k], fn)
        vn /= np.maximum(np.linalg.norm(vn, axis=1), 1e-12)[:, None]
        cache[side] = co, t, vn
    return cache[side]


def skin_shell(body, side, clearance, cuts, z_max=.7, notches=(), relax=0):
    """The skin of one foot and leg moved ``clearance`` out along its normals, then cut by planes: each cut, a (point,
    normal), removes what lies on the normal's side, so the shell keeps exactly the foot's shape with clean cut edges.
    A notch, two such planes, removes only what lies on the normal's side of both."""
    co, t, vn = leg_skin(body, side)
    bm = bmesh.new()
    vs = [bm.verts.new(p + n * clearance) for p, n in zip(co, vn)]
    for tri in t:
        if co[tri, 2].min() < z_max:
            try:
                bm.faces.new([vs[i] for i in tri])
            except ValueError:
                pass
    for v in [v for v in bm.verts if not v.link_faces]:
        bm.verts.remove(v)
    if relax:
        relax_shell(bm, body, side, clearance, relax)
    for point, normal in cuts:
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-6, plane_co=point, plane_no=normal, clear_outer=True)
    for planes in notches:
        for point, normal in planes:
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-6, plane_co=point, plane_no=normal)
        inside = [f for f in bm.faces if all(np.dot(np.array(f.calc_center_median()) - np.array(p), n) > 0 for p, n in planes)]
        bmesh.ops.delete(bm, geom=inside, context="FACES")
    for v in [v for v in bm.verts if not v.link_faces]:
        bm.verts.remove(v)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=2e-4)
    bm.normal_update()
    return bm


def decimate(bm, ratio):
    """A shell with about ``ratio`` of its faces (Blender's collapse decimation), keeping its outline."""
    mesh = bpy.data.meshes.new("decimate")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("decimate", mesh)
    bpy.context.scene.collection.objects.link(obj)
    mod = obj.modifiers.new("decimate", "DECIMATE")
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    out = bmesh.new()
    out.from_mesh(evaluated.to_mesh())
    evaluated.to_mesh_clear()
    bpy.data.objects.remove(obj)
    bpy.data.meshes.remove(mesh)
    out.normal_update()
    return out


def thicken(bm, thickness):
    """A shell made solid: an inner surface ``thickness`` in along the vertex normals, joined to it round the open
    edges (a plain offset, so a sliver never throws a spike)."""
    if not thickness:
        return bm
    bm.normal_update()
    verts, faces = bm.verts[:], bm.faces[:]
    rims = []
    for e in [e for e in bm.edges if e.is_boundary]:
        f = e.link_faces[0]
        loop = next(l for l in f.loops if l.edge == e)
        rims.append((loop.vert, loop.link_loop_next.vert))
    inner = {v: bm.verts.new(v.co - v.normal * thickness) for v in verts}
    for f in faces:
        bm.faces.new([inner[v] for v in reversed(f.verts)])
    for a, b in rims:
        bm.faces.new([b, a, inner[a], inner[b]])
    bm.normal_update()
    return bm


def relax_shell(bm, body, side, clearance, iterations):
    """Smooths a shell over the skin (rounding a toe box over the toes) while keeping it ``clearance`` off the skin."""
    co, _, vn = leg_skin(body, side)
    tree = KDTree(len(co))
    for i, p in enumerate(co):
        tree.insert(Vector(p), i)
    tree.balance()
    bvh = side_bvh(body, side)
    for k in range(iterations + 2):
        if k < iterations:
            bmesh.ops.smooth_vert(bm, verts=bm.verts[:], factor=.6, use_axis_x=True, use_axis_y=True, use_axis_z=True)
        for v in bm.verts:
            loc, normal, _, _ = bvh.find_nearest(v.co)
            if loc is None:
                continue
            n = Vector(normal)
            if n.dot(Vector(vn[tree.find(loc)[1]])) < 0:
                n = -n
            d = (v.co - loc).dot(n)
            if d < clearance:
                v.co += n * (clearance - d)
    bm.normal_update()


def add_mesh(piece, body, bm, zone):
    """A bmesh's faces into the piece, skinned like the body under each vertex, with UVs in metres (projected along
    each face's main axis)."""
    index = {}
    for v in bm.verts:
        index[v] = len(piece.verts)
        piece.verts.append(np.array(v.co))
        piece.weights.append(body.nearest(np.array(v.co))[2])
    for f in bm.faces:
        axis = int(np.argmax(np.abs(np.array(f.normal))))
        keep = [k for k in range(3) if k != axis]
        piece.faces.append(([index[v] for v in f.verts], [(v.co[keep[0]], v.co[keep[1]]) for v in f.verts], zone, zone))
    bm.free()


def edge_loops(bm):
    """The shell's open edges as closed loops of points, lowest first."""
    edges = [e for e in bm.edges if e.is_boundary]
    nxt = {}
    for e in edges:
        a, b = e.verts
        nxt.setdefault(a, []).append(b)
        nxt.setdefault(b, []).append(a)
    loops, seen = [], set()
    for start in nxt:
        if start in seen:
            continue
        loop, prev, cur = [], None, start
        while cur not in seen:
            seen.add(cur)
            loop.append(np.array(cur.co))
            step = [v for v in nxt[cur] if v is not prev and v not in seen]
            if not step:
                break
            prev, cur = cur, step[0]
        if len(loop) > 5:
            loops.append(np.array(loop))
    return sorted(loops, key=lambda loop: loop[:, 2].mean())


def plan_outline(points, count=64):
    """The outline in plan (x, y) of points round a foot, as the outermost point in each of ``count`` directions from
    their middle (a footprint is star-shaped from it)."""
    pts = np.asarray(points, float)
    c = pts[:, :2].mean(0)
    rel = pts[:, :2] - c
    ang = np.arctan2(rel[:, 1], rel[:, 0])
    rad = np.linalg.norm(rel, axis=1)
    out = []
    for a in np.linspace(-math.pi, math.pi, count, endpoint=False):
        d = np.abs((ang - a + math.pi) % (2 * math.pi) - math.pi)
        near = d < 2.5 * math.pi / count
        r = rad[near].max() if near.any() else 0
        out.append([c[0] + r * math.cos(a), c[1] + r * math.sin(a), 0])
    out = np.array(out)
    r = np.linalg.norm(out[:, :2] - c, axis=1)
    r = np.maximum(r, (np.roll(r, 1) + np.roll(r, -1)) / 2)
    return np.stack([c[0] + r * np.cos(np.linspace(-math.pi, math.pi, count, endpoint=False)), c[1] + r * np.sin(np.linspace(-math.pi, math.pi, count, endpoint=False)), np.zeros(count)], -1)


def resample(loop, count, closed=True):
    pts = np.vstack([loop, loop[:1]]) if closed else loop
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    t = np.concatenate([[0], np.cumsum(seg)])
    ts = np.linspace(0, t[-1], count, endpoint=not closed)
    return np.array([np.interp(ts, t, pts[:, k]) for k in range(3)]).T


def sole_slab(piece, body, outline, z0, z1, spread, zone="sole", count=24):
    """A sole: the foot's outline (points round it, any height) spread ``spread`` metres out in plan, as a slab from
    ``z0`` to ``z1`` with rounded edges and flat faces under and over it."""
    ring = resample(outline, count)
    ring[:, 2] = 0
    for _ in range(3):
        ring = ring * .5 + (np.roll(ring, 1, 0) + np.roll(ring, -1, 0)) * .25
    if sum(np.cross(ring[k] - ring.mean(0), ring[(k + 1) % count] - ring.mean(0))[2] for k in range(count)) < 0:
        ring = ring[::-1]
    tangent = np.roll(ring, -1, 0) - np.roll(ring, 1, 0)
    outward = np.stack([tangent[:, 1], -tangent[:, 0], np.zeros(count)], -1)
    outward /= np.maximum(np.linalg.norm(outward, axis=1), 1e-9)[:, None]
    rim = ring + outward * spread
    centre = rim.mean(0)
    w = [body.nearest(np.array([p[0], p[1], .02]))[2] for p in ring]
    bevel = min(.0025, (z1 - z0) / 4)
    rows = [rim - outward * bevel + [0, 0, z0], rim + [0, 0, z0 + bevel], rim + [0, 0, z1 - bevel], rim - outward * bevel + [0, 0, z1]]
    put_facing_out(piece, rows, [w] * 4, outward, zone, True)
    for z, down in ((z0, True), (z1, False)):
        edge = rim - outward * bevel
        plate = [edge + (centre - edge) * f + [0, 0, z] for f in (0, .6, 1)]
        for p in plate:
            p[:, 2] = z
        put_facing_out(piece, plate, [w] * 3, np.repeat([[0, 0, -1.0 if down else 1.0]], count, 0), zone, True, planar=True)


def foot_frame(body, lm, side):
    """The foot's toe and heel (y), its centre line (x) and its instep's top height at ``y``."""
    feet = body.co[(body.part == "feet") & (np.sign(body.co[:, 0]) == side)]
    y_toe, y_heel = feet[:, 1].min(), feet[:, 1].max()
    cx = float(np.median(feet[:, 0]))

    def top(y):
        near = feet[np.abs(feet[:, 1] - y) < .012]
        return float(near[:, 2].max()) if len(near) else lm["ankle"]
    return y_toe, y_heel, cx, top


def turnshoe(piece, body, lm, side, clearance, sole_top, throat=.4, heel_top=None, flat_top=None, binding=True):
    """A turnshoe on one foot: the upper is the foot's own skin ``clearance`` out, cut level at ``sole_top`` and along
    its topline: from the throat of the vamp (``throat`` of the way from toe to heel, a little under the instep) rising
    to ``heel_top`` behind the ankle, or level at ``flat_top``. A rolled binding finishes the topline (unless something
    covers it), a welt covers the seam to the sole. Returns the sole's outline and the topline loop."""
    s = lm["height"] / 1.76
    y_toe, y_heel, cx, top = foot_frame(body, lm, side)
    cuts, notches = [((0, 0, sole_top), (0, 0, -1))], []
    if flat_top is not None:
        cuts.append(((0, 0, flat_top), (0, 0, 1)))
    else:
        # The vamp stays whole over the toes; behind its edge at the throat the topline runs back, rising to the heel.
        y0 = y_toe + (y_heel - y_toe) * throat
        z0 = top(y0) - .012 * s
        z1 = heel_top if heel_top is not None else lm["ankle"] + .008 * s
        k = (z1 - z0) / (y_heel - y0)
        cuts.append(((0, 0, z1 + .05 * s), (0, 0, 1)))
        notches.append([((0, y0, z0), (0, -k, 1)), ((0, y0, z0), (0, 1, .35))])
    # Under wraps (no binding) little of it shows, so it can be coarser.
    shell = decimate(skin_shell(body, side, clearance, cuts, z_max=.3, notches=notches, relax=6), .15 if binding else .1)
    topline = edge_loops(shell)[-1]
    bottom = plan_outline([v.co for v in shell.verts if v.co.z < sole_top + .004], 48)
    add_mesh(piece, body, shell, "leather")
    if binding:
        # The rolled binding round the topline, which also hides the leather's raw edge.
        ring = resample(topline, 24)
        rings, centres = R["tube"](ring, .0028 * s, 4, closed_path=True)
        W = np.array([[body.nearest(p)[2]] * 4 for p in ring])
        put(piece, R["Grid"](rings, np.vstack([W, W[:1]]), centres), "leather", lining=None)
    # The welt where the upper is turned onto the sole.
    welt = resample(bottom, 24)
    welt[:, 2] = sole_top + .0015
    rings, centres = R["tube"](welt, .003 * s, 4, closed_path=True)
    W = np.array([[body.nearest(np.array([p[0], p[1], .02]))[2]] * 4 for p in welt])
    put(piece, R["Grid"](rings, np.vstack([W, W[:1]]), centres), "sole", lining=None)
    return bottom, topline


def shoes(body, lm, ctx):
    """Turnshoes: soft leather shoes closed over the toes and the instep to just under the ankle bone, the vamp open at
    the throat, a rolled binding round the topline, a seam over the toes, a welt and a stitched sole about 1 cm thick."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "footwear.shoes")
    sole_top = .009 * s
    for side in (1, -1):
        bottom, topline = turnshoe(piece, body, lm, side, .0055 * s, sole_top)
        sole_slab(piece, body, bottom, -.002, sole_top + .002, .003 * s)
        # The seam over the toes, from the throat to the toe: a ridge laid on the vamp.
        y_toe, y_heel, cx, top = foot_frame(body, lm, side)
        throat = topline[np.argmin(topline[:, 1])]
        pts = []
        for f in np.linspace(0, .92, 12):
            y = throat[1] + (y_toe - throat[1]) * f
            hit = shell_hit(body, side, np.array([cx, y, .3]), np.array([0, 0, -1.0]), .0055 * s + .0012)
            if hit is not None:
                pts.append(hit)
        if len(pts) > 3:
            rings, centres = R["tube"](pts, .0016 * s, 6)
            W = np.array([[body.nearest(p)[2]] * 6 for p in pts])
            put(piece, R["Grid"](rings, W, centres), "leather", lining=None)
    return piece


def shell_hit(body, side, start, direction, clearance):
    """Where a ray from ``start`` first meets one leg's skin, ``clearance`` out along the skin's normal."""
    hit, normal, _, _ = side_bvh(body, side).ray_cast(Vector(start), Vector(direction), 1.0)
    if hit is None:
        return None
    n = np.array(normal)
    if np.dot(n, -direction) < 0:
        n = -n
    return np.array(hit) + n * clearance


def ankleboots(body, lm, ctx):
    """Ankle boots to above the ankle: laced up the front through metal eyelets, a turned-down cuff showing the lining,
    a heel seam and a stitched sole."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "footwear.ankleboots")
    for side in (1, -1):
        top = lm["ankle"] + .055 * s
        grid = shoe_upper(piece, body, lm, side, top, .007)
        put(piece, R["edge_band"](grid, "top", .03 * s, .004), "lining", lining=None)
        seam(piece, grid, 0, zone="leather")
        put(piece, R["front_strip"](grid, .018 * s, .0015, z_min=lm["ankle"] * .55, skip_top=1), "leather", lining=None)
        eyelets(piece, grid, .026 * s, .002, lm["ankle"] * .7, top - .02 * s, 4, radius=.003)
    return piece


def leg_surface(grid):
    """A function giving, at a height and an angle round the leg (``ring_angles``' convention), the point on a
    ``foot_rings`` grid, its outward direction and its skin weights (bilinear between rings and columns)."""
    P, W, C = grid.P, grid.W, grid.centres
    zs = C[:, 2]
    cols = P.shape[1]

    def at(z, theta):
        r = float(np.clip(np.interp(z, zs, np.arange(len(zs))), 0, len(zs) - 1.001))
        r0, fr = int(r), r - int(r)
        j = ((theta - math.pi) / (2 * math.pi) * cols) % cols
        c0, fc = int(j), j - int(j)
        c1 = (c0 + 1) % cols
        p = (P[r0, c0] * (1 - fc) + P[r0, c1] * fc) * (1 - fr) + (P[r0 + 1, c0] * (1 - fc) + P[r0 + 1, c1] * fc) * fr
        w = (W[r0, c0] * (1 - fc) + W[r0, c1] * fc) * (1 - fr) + (W[r0 + 1, c0] * (1 - fc) + W[r0 + 1, c1] * fc) * fr
        c = C[r0] * (1 - fr) + C[r0 + 1] * fr
        o = p - c
        o[2] = 0
        return p, o / max(np.linalg.norm(o), 1e-9), w
    return at


def wraps(body, lm, ctx):
    """Leg wraps over soft low shoes: a long cloth strip wound up the shin from the ankle to under the knee, each turn
    overlapping the one under it (its lower edge lying on top, folded under), cross-gartered with two leather thongs
    and tied off under the knee with a garter."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "footwear.wraps")
    for side in (1, -1):
        sole_top = .009 * s
        bottom, _ = turnshoe(piece, body, lm, side, .009 * s, sole_top, flat_top=lm["ankle"] + .02 * s, binding=False)
        sole_slab(piece, body, bottom, -.002, sole_top + .002, .003 * s)
        start, end = lm["ankle"] - .004 * s, lm["knee"] - .035 * s
        heights = np.arange(start - .03 * s, end + .05 * s, .008)
        grid, _ = foot_rings(body, side, heights, .0035, cols=48)
        at = leg_surface(grid)
        width, pitch = .05 * s, .036 * s
        turns = (end - start - width) / pitch
        n = int(turns * 18) + 1
        thetas = math.pi + side * np.linspace(0, 2 * math.pi * turns, n)
        # Across the strip: its lower edge folded under, then proud over the turn below, sloping in to its upper edge,
        # which the next turn covers.
        across = ((-.5, -.0006), (-.46, .0034), (0, .0022), (.5, .0006))
        rows, weights, outward = [], [], []
        for v, lift in across:
            row, wr = [], []
            for k, theta in enumerate(thetas):
                zc = start + width / 2 + (end - start - width) * k / (n - 1)
                # A little unevenness per turn, as hand-wound strips have.
                wobble = .0012 * math.sin(theta * 1.7 + side) + .001 * math.sin(theta * .37)
                p, o, w = at(zc + v * width + wobble, theta)
                row.append(p + o * lift)
                wr.append(w)
                if v == across[0][0]:
                    outward.append(o)
            rows.append(row)
            weights.append(wr)
        put_facing_out(piece, np.array(rows)[::-1], np.array(weights)[::-1], np.array(outward), "cloth", False)
        # Cross-gartering: two thongs wound the opposite ways, crossing over the shin and the calf.
        for hand in (1, -1):
            pts, ws = [], []
            cross_turns = 2.25
            for k, t in enumerate(np.linspace(0, 1, 36)):
                theta = math.pi + hand * 2 * math.pi * cross_turns * t
                p, o, w = at(start + .01 * s + (end - start - .02 * s) * t, theta)
                pts.append(p + o * .0062)
                ws.append(w)
            rings, centres = R["tube"](pts, .0021 * s, 4)
            put(piece, R["Grid"](rings, np.repeat(np.array(ws)[:, None, :], 4, 1), centres), "leather", lining=None)
        # The garter under the knee, tied at the outside with two hanging ends.
        zg = end - .006 * s
        ring_p, ring_o, ring_w = zip(*[at(zg + dz, th) for dz in (-.009 * s, .009 * s) for th in R["ring_angles"](48)])
        ring_p, ring_w, ring_o = np.array(ring_p).reshape(2, 48, 3), np.array(ring_w).reshape(2, 48, -1), np.array(ring_o).reshape(2, 48, 3)
        lift = .0055
        rows = [ring_p[0] + ring_o[0] * .0005, ring_p[0] + ring_o[0] * lift, ring_p[1] + ring_o[1] * lift, ring_p[1] + ring_o[1] * .0005]
        put_facing_out(piece, rows, [ring_w[0], ring_w[0], ring_w[1], ring_w[1]], ring_o[0], "trim", True)
        knot_theta = math.pi + side * math.pi / 2
        p, o, w = at(zg, knot_theta)
        knot = p + o * (lift + .004)
        put(piece, R["box"](knot, (.016 * s, .008, .014 * s), w, facing=-o), "trim", lining=None)
        for dx, length in ((-.006, .06), (.007, .045)):
            tangent = np.cross([0, 0, 1], o)
            pts = [knot + tangent * dx * s + o * .002 * math.sin(math.pi * t) + [0, 0, -length * s * t] for t in np.linspace(0, 1, 6)]
            rings, centres = R["tube"](pts, .0032 * s, 6)
            put(piece, R["Grid"](rings, np.repeat(np.repeat(w[None, None, :], 6, 1), len(pts), 0), centres), "trim", lining=None)
    return piece


def sandals(body, lm, ctx):
    """Sandals: a sole under the bare foot, a toe strap, an instep strap and an ankle strap joined at the heel, with a
    metal buckle."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "footwear.sandals")
    clearance, thick = .003 * s, .0022 * s
    for side in (1, -1):
        y_toe, y_heel, cx, top = foot_frame(body, lm, side)
        length = y_heel - y_toe
        sole_top = .007 * s
        # The sole under the bare foot: the footprint's outline (the foot's skin just above the ground), spread out.
        co, _, _ = leg_skin(body, side)
        sole_slab(piece, body, plan_outline(co[co[:, 2] < .016 * s]), -.003, sole_top, .006 * s)

        def strap(cuts, zone="leather"):
            shell = skin_shell(body, side, clearance, [((0, 0, sole_top - .002), (0, 0, -1))] + cuts, z_max=.3)
            if len(shell.faces):
                add_mesh(piece, body, thicken(decimate(shell, .4), thick), zone)
            else:
                shell.free()

        # Over the toes' roots, and over the instep (slanting back as it rises), each from the sole to the sole.
        for t, half, tilt in ((.2, .009 * s, 0.0), (.5, .011 * s, .55)):
            y = y_toe + length * t
            n = np.array([0, math.cos(tilt), math.sin(tilt)])
            strap([((0, y + half, sole_top), n), ((0, y - half, sole_top), -n), ((0, 0, lm["ankle"]), (0, 0, 1))])
        # Round the ankle, over the instep's top.
        za = lm["ankle"] - .002 * s
        strap([((0, 0, za + .008 * s), (0, 0, 1)), ((0, 0, za - .008 * s), (0, 0, -1))])
        # Up the heel from the sole to the ankle strap.
        strap([((cx + .009 * s, 0, 0), (1, 0, 0)), ((cx - .009 * s, 0, 0), (-1, 0, 0)), ((0, y_heel - .045 * s, 0), (0, -1, 0)), ((0, 0, za + .004 * s), (0, 0, 1))])
        # The buckle on the outside of the ankle strap.
        hit = shell_hit(body, side, np.array([cx + side * .2, y_heel - .045 * s, za]), np.array([-side, 0, 0.0]), clearance + thick + .002)
        if hit is not None:
            o = np.array([side, 0, 0.0])
            put(piece, R["box"](hit, (.016 * s, .004, .018 * s), body.nearest(hit)[2], facing=-o), "metal", lining=None)
    return piece


# --- the run ---------------------------------------------------------------------------------------------------------

# The pieces in output order; ``build`` builds the skirt first, then the rest in this order (layers after what they cover).
PIECES = (("commoner.shirt", shirt), ("commoner.tunic.short", tunic_short), ("commoner.tunic.long", tunic_long), ("commoner.dress", dress),
          ("commoner.skirt", skirt), ("commoner.vest", vest), ("commoner.bodice", bodice), ("commoner.apron", apron),
          ("commoner.coif", coif), ("commoner.cap", cap),
          ("footwear.shoes", shoes), ("footwear.ankleboots", ankleboots), ("footwear.wraps", wraps), ("footwear.sandals", sandals))


def fit_target(objects, arm):
    """The generic body's regions and head as fitting chunks; the outfits are left out."""
    joints = [b.name for b in arm.data.bones]
    chunks = []
    for obj in sorted(objects, key=lambda o: o.name):
        if obj.type != "MESH":
            continue
        name = base_name(obj.name)
        if name.startswith("body."):
            part = REGION_PART[name[len("body."):]]
        elif re.match(r"^(Male|Female)_", name) or name.startswith("Icosphere"):
            continue
        else:
            part = "head"
        co, w, tris = mesh_chunk(obj, joints)
        chunks.append((co, w, tris, part))
    return chunks


def build(arm, objects, only=None):
    """Every piece for the figure whose rig is ``arm`` and whose meshes are ``objects`` (world-space rest)."""
    chunks = fit_target(objects, arm)
    body = FitBody(arm, chunks)
    lm = R["landmarks"](body)
    ctx = {"regions": chunks}
    mats = zone_materials()
    pieces = {}
    # Built so that a layer worn over another comes after it (the short tunic hangs over the skirt), output in order.
    for name, builder in sorted(PIECES, key=lambda entry: entry[0] != "commoner.skirt"):
        pieces[name] = builder(body, lm, ctx)
    built = [to_object(pieces[name], arm, mats) for name, _ in PIECES if only is None or name in only]
    return built, lm


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use_resident(inputs.load_source("resident"))
    files = {os.path.basename(str(p)): os.path.abspath(str(p)) for p in inputs.values()}
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=files["dressed.glb"])
    parts = [o for o in bpy.data.objects if o not in before]
    arm = next(o for o in parts if o.type == "ARMATURE")
    meshes = [o for o in parts if o.type == "MESH"]
    for o in meshes:
        o.data.transform(o.matrix_world)
        o.matrix_world.identity()
    objects, lm = build(arm, meshes)
    for o in meshes:
        bpy.data.objects.remove(o)
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    for obj in objects:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True, export_normals=True, export_tangents=False,
        export_skins=True, export_morph=False, export_animations=False, export_cameras=False, export_lights=False, export_extras=False, export_def_bones=False,
        export_apply=False, export_image_format="AUTO")
    return {
        "recipe": RECIPE, "figure": arguments["figure"], "landmarks": {k: round(v, 5) for k, v in lm.items()},
        "pieces": [{"node": o.name, "zones": [m.name for m in o.data.materials], "triangles": sum(len(p.vertices) - 2 for p in o.data.polygons)} for o in objects],
    }
