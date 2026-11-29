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

def put(piece, grid, zone, facings=(), facing_depth=.03, lining="lining", band=None, flip=None):
    """The resident ``Piece.add`` in a zone, UVs in metres; the facings it turns inside go to ``lining``."""
    before = len(piece.faces)
    piece.add(grid, zone, zone, facings=facings, facing_depth=facing_depth, u_scale=1, v_scale=1, band=band, flip=flip)
    rows, cols = grid.shape
    main = (rows - 1) * (cols if grid.closed else cols - 1)
    if lining:
        for k in range(before + main, len(piece.faces)):
            vid, uv, _, _ = piece.faces[k]
            piece.faces[k] = (vid, uv, lining, lining)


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

def patch(body, grid, row, col, rows, cols, out=.0025):
    """A sewn-on patch: the grid's cells [row, row+rows) x [col, col+cols) lifted ``out`` metres off it."""
    P = grid.P[row:row + rows + 1, col:col + cols + 1].copy()
    C = grid.centres[row:row + rows + 1]
    for r in range(len(P)):
        o = P[r] - C[r]
        P[r] += o / np.maximum(np.linalg.norm(o, axis=1), 1e-9)[:, None] * out
    return R["Grid"](P, grid.W[row:row + rows + 1, col:col + cols + 1], C, closed=False)


def eyelets(piece, grid, width, out, z_min, z_max, count, radius=.0045):
    """Metal eyelets in two rows either side of a front opening, with laces crossing between them (leather)."""
    N = grid.shape[1]
    front = N // 2
    zs = np.linspace(z_min, z_max, count)
    left, right = [], []
    for z in zs:
        r = int(np.argmin(np.abs(grid.P[:, front, 2] - z)))
        p, w, c = grid.P[r, front], grid.W[r, front], grid.centres[r]
        o = p - c
        o[2] = 0
        o /= max(np.linalg.norm(o), 1e-9)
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


def seam(piece, grid, col, out=.0015, width=.006, zone="trim", rows=None):
    """A raised seam ridge down one column of a closed grid (a back or shoulder seam)."""
    rows = rows or range(len(grid.P))
    N = grid.shape[1]
    P, W, C = [], [], []
    for r in rows:
        p = grid.P[r, col % N]
        nxt, prv = grid.P[r, (col + 1) % N], grid.P[r, (col - 1) % N]
        side = nxt - prv
        side /= max(np.linalg.norm(side), 1e-9)
        o = p - grid.centres[r]
        o -= side * np.dot(o, side)
        o /= max(np.linalg.norm(o), 1e-9)
        P.append([p - side * width / 2 + o * out * .3, p + o * out, p + side * width / 2 + o * out * .3])
        W.append([grid.W[r, col % N]] * 3)
        C.append(grid.centres[r])
    put(piece, R["Grid"](np.array(P), np.array(W), np.array(C), closed=False), zone, lining=None)


# --- body garments ---------------------------------------------------------------------------------------------------

def shirt(body, lm, ctx):
    """A linen shirt to the hip: a collar band, a laced neck slit, long sleeves gathered into cuffs, a shoulder seam."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "commoner.shirt")
    bottom = lm["pelvis"] - .085 * s
    top = R["torso"](body, lm, 64, bottom, R["neck_round"](.03 * s, .006 * s, .26), clearance=.009, ease=R["blouse"](lm, .008, .016 * s, lm["waist"] + .05 * s),
                     collar=.018 * s)
    put(piece, top, "cloth", facings=("bottom",), facing_depth=.025)
    put(piece, R["edge_band"](top, "top", .02 * s, .0015), "trim", lining=None, band=(0, .02 * s))
    for side in (1, -1):
        sl = R["sleeve"](body, lm, side, 16, -.2, 1.94, .01, lambda f: .004 + .012 * R["smooth"](.5, 1.5, f) * (1 - R["smooth"](1.75, 1.94, f)))
        put(piece, sl, "cloth", facings=("top",), facing_depth=.02)
        put(piece, R["edge_band"](sl, "top", .035 * s, .002), "trim", lining=None, band=(0, .035 * s))
    # The neck slit: a placket down the front from the collar, laced across.
    put(piece, R["front_strip"](top, .026 * s, .0016, z_min=lm["neck_top"] - .16 * s, skip_top=0), "trim", lining=None)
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
    put(piece, R["edge_band"](lower, "bottom", .04 * s, .0025), "trim", lining=None, band=(0, .04 * s))
    put(piece, R["edge_band"](top, "top", .025 * s, .002), "trim", lining=None, band=(0, .025 * s))
    for side in (1, -1):
        sl = R["sleeve"](body, lm, side, 16, -.2, 1.05, .012, lambda f: .006 + .012 * R["smooth"](.3, 1.05, f))
        put(piece, sl, "cloth", facings=("top",), facing_depth=.025)
        put(piece, R["edge_band"](sl, "top", .03 * s, .002), "trim", lining=None, band=(0, .03 * s))
        rows = len(sl.P)
        put(piece, patch(body, sl, int(rows * .55), 9, max(2, rows // 6), 4, .0022), "patch", lining=None)
    lr = len(lower.P)
    put(piece, patch(body, lower, 1, 40, max(2, lr // 3), 6, .002), "patch", lining=None)
    seam(piece, top, 0)
    ctx["tunic.short"] = piece
    return piece


def tunic_long(body, lm, ctx):
    """A wool tunic to mid-calf, fuller, with long sleeves: trimmed neck, cuffs and an embroidered hem band, lined."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "commoner.tunic.long")
    waist = lm["waist"]
    top = R["torso"](body, lm, 72, waist, R["neck_round"](.025 * s, .006 * s, .38), clearance=.011, ease=R["blouse"](lm, .007, .018 * s, waist + .07 * s))
    hem = lm["ankle"] + .4 * (lm["knee"] - lm["ankle"])
    folds, _ = R["tube_folds"](15, .07, 43, pleats=40, pleat_depth=.03, pleat_until=.35)
    lower = R["skirt"](body, lm, top.P[0], top.W[0], hem, lambda t: .12 * s * t ** .9, folds, stride=.85, rows=15, blend=1.15, calf=.7, clear=.05)
    put(piece, lower, "cloth", facings=("bottom",), facing_depth=.05)
    put(piece, top, "cloth", facings=("top",), facing_depth=.025)
    put(piece, R["edge_band"](lower, "bottom", .07 * s, .003), "trim", lining=None, band=(0, .07 * s))
    put(piece, R["edge_band"](top, "top", .03 * s, .002), "trim", lining=None, band=(0, .03 * s))
    for side in (1, -1):
        sl = R["sleeve"](body, lm, side, 18, -.2, 1.95, .011, lambda f: .004 + .016 * R["smooth"](.6, 1.6, f) * (1 - R["smooth"](1.8, 1.95, f)))
        put(piece, sl, "cloth", facings=("top",), facing_depth=.04)
        put(piece, R["edge_band"](sl, "top", .045 * s, .0022), "trim", lining=None, band=(0, .045 * s))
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
                       blend=1.15, calf=.7, clear=.065)
    put(piece, lower, "cloth", facings=("bottom",), facing_depth=.05)
    put(piece, top, "cloth", facings=("top",), facing_depth=.02)
    put(piece, R["edge_band"](lower, "bottom", .06 * s, .003), "trim", lining=None, band=(0, .06 * s))
    put(piece, R["edge_band"](top, "top", .022 * s, .002), "trim", lining=None, band=(0, .022 * s))
    for side in (1, -1):
        sl = R["sleeve"](body, lm, side, 16, -.2, .98, .013, lambda f: .004 + .01 * R["smooth"](.4, .98, f))
        put(piece, sl, "cloth", facings=("top",), facing_depth=.02)
        # The cuff turned back over the sleeve shows its lining.
        put(piece, R["edge_band"](sl, "top", .05 * s, .004), "lining", lining=None, band=(0, .05 * s))
    put(piece, R["front_strip"](top, .03 * s, .0015, skip_top=2), "trim", lining=None)
    eyelets(piece, top, .03 * s, .003, waist + .03 * s, lm["armpit"] - .01 * s, 6)
    ctx["dress"] = piece
    return piece


def skirt(body, lm, ctx):
    """A gathered wool skirt from a waistband to the ankle, with a darned patch and a lined hem."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "commoner.skirt")
    waist = lm["waist"] - .02 * s
    cols = 80
    angles = R["ring_angles"](cols)
    cy, rx, ryf, ryb = body.section(waist, .02 * s, .5, body.torso_co)
    ring = R["ellipse"](angles, waist, cy, rx, ryf, ryb, 1.0)
    ring, w = R["fit_onto"](body, ring[None], .012)
    ring, w = ring[0], w[0]
    hem = lm["ankle"] + .03 * s
    folds, valleys = R["tube_folds"](15, .08, 53, pleats=60, pleat_depth=.04, pleat_until=.2)
    lower = R["skirt"](body, lm, ring, w, hem, lambda t: .12 * s * t ** 1.0, folds, stride=.85, rows=15, hem_lift=lambda a: .02 * s * valleys(a), blend=1.15, calf=.7, clear=.06)
    put(piece, lower, "cloth", facings=("bottom", "top"), facing_depth=.04)
    band = R["Grid"](np.array([lower.P[-1] + [0, 0, -.004], lower.P[-1] + [0, 0, .035 * s]]), np.array([lower.W[-1]] * 2),
                     np.array([lower.centres[-1], lower.centres[-1] + [0, 0, .035 * s]]))
    band.P[1, :, :2] = band.P[0, :, :2]
    put(piece, band, "trim", facings=("top",), facing_depth=.01, band=(0, .035 * s))
    rows = len(lower.P)
    put(piece, patch(body, lower, rows // 3, 52, max(2, rows // 5), 7, .002), "patch", lining=None)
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
    put(piece, R["edge_band"](grid, "bottom", .025 * s, .002), "trim", lining=None, band=(0, .025 * s))
    put(piece, R["front_strip"](grid, .02 * s, .0015, skip_top=3), "trim", lining=None)
    eyelets(piece, grid, .045 * s, .004, bottom + .06 * s, lm["armpit"] - .02 * s, 5)
    seam(piece, grid, 0)
    for col in (16, 48):
        seam(piece, grid, col, width=.005)
    return piece


def bodice(body, lm, ctx):
    """A laced bodice over the shirt or dress: from the hip to under the arms with shoulder straps, a trimmed top edge,
    tabs at the hem and front lacing through metal eyelets."""
    s = lm["height"] / 1.76
    over = FitBody(body.arm, ctx["regions"] + [piece_chunk(ctx[n]) for n in ("shirt", "dress")])
    piece = R["Piece"](over, "commoner.bodice")
    bottom = lm["pelvis"] - .02 * s
    grid = R["torso"](over, lm, 72, bottom, R["neck_scoop"](.11 * s, .9, .05 * s), clearance=.006, ease=R["constant"](.002), top_rows=4)
    put(piece, grid, "cloth", facings=("bottom", "top"), facing_depth=.015)
    put(piece, R["edge_band"](grid, "top", .018 * s, .0015), "trim", lining=None, band=(0, .018 * s))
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
    lower = R["hanging_panel"](body, lm, layers, waist, hem, 1.0, 22, 9, .012, .55, flare=.02, folds=lambda a, t: folds(a * 3.2, t))
    put(piece, lower, "cloth", facings=("bottom",), facing_depth=.02)
    ties, _, _ = R["ring_band"](body, lm, layers, waist, .03 * s, .004)
    put(piece, ties, "trim", lining=None, band=(0, .03 * s))
    put(piece, patch(body, lower, 2, 12, 3, 6, .002), "patch", lining=None)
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
    put(piece, R["edge_band"](grid, "bottom", .016 * s, .002), "lining", lining=None, band=(0, .016 * s))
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
    put(piece, R["Grid"](np.array(plate), np.array([w] * 4), cen), zone, lining=None)
    top = [hi + (np.array([c[0], c[1], thickness]) - hi) * t for t in (0, .6, 1)]
    put(piece, R["Grid"](np.array(top), np.array([w] * 3), np.array([[c[0], c[1], -.05]] * 3)), zone, lining=None)


def shoe_upper(piece, body, lm, side, top, clearance, zone="leather"):
    s = lm["height"] / 1.76
    heights = np.concatenate([np.linspace(.012, .05 * s, 7), np.linspace(.05 * s, top, max(3, int((top - .05 * s) / .01) + 2))[1:]])
    grid, ankle = foot_rings(body, side, heights, clearance)
    put(piece, grid, zone, facings=("top",), facing_depth=.012)
    sole(piece, body, grid, .013)
    return grid


def shoes(body, lm, ctx):
    """Turnshoes: low leather shoes over the instep to just below the ankle bone, a strap over the instep with a metal buckle, a seam up the heel."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "footwear.shoes")
    for side in (1, -1):
        grid = shoe_upper(piece, body, lm, side, lm["ankle"] * .92, .013)
        put(piece, R["edge_band"](grid, "top", .012 * s, .0015), "trim", lining=None, band=(0, .012 * s))
        seam(piece, grid, 0, zone="leather")
        # The instep strap: across the front at two thirds of the shoe's height, with a buckle on the outside.
        r = len(grid.P) * 2 // 3
        N = grid.shape[1]
        cols = [k % N for k in range(N // 2 - 7, N // 2 + 8)]
        strap_rows = []
        for dz in (-.008 * s, .008 * s):
            row = grid.P[r, cols] + [0, 0, dz]
            out = row - grid.centres[r]
            out[:, 2] = 0
            row = row + out / np.maximum(np.linalg.norm(out, axis=1), 1e-9)[:, None] * .003
            strap_rows.append(row)
        g = R["Grid"](np.array(strap_rows), np.array([grid.W[r, cols]] * 2), np.array([grid.centres[r]] * 2), closed=False)
        put(piece, g, "leather", lining=None)
        b = grid.P[r, (N // 2 - 7 * side) % N]
        o = b - grid.centres[r]
        o[2] = 0
        o /= np.linalg.norm(o)
        put(piece, R["box"](b + o * .006, (.016 * s, .005, .02 * s), grid.W[r, (N // 2 - 7 * side) % N], facing=-o), "metal", lining=None)
    return piece


def ankleboots(body, lm, ctx):
    """Ankle boots to above the ankle: laced up the front through metal eyelets, a turned-down cuff showing the lining,
    a heel seam and a stitched sole."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "footwear.ankleboots")
    for side in (1, -1):
        top = lm["ankle"] + .055 * s
        grid = shoe_upper(piece, body, lm, side, top, .007)
        put(piece, R["edge_band"](grid, "top", .03 * s, .004), "lining", lining=None, band=(0, .03 * s))
        seam(piece, grid, 0, zone="leather")
        put(piece, R["front_strip"](grid, .018 * s, .0015, z_min=lm["ankle"] * .55, skip_top=1), "leather", lining=None)
        eyelets(piece, grid, .026 * s, .002, lm["ankle"] * .7, top - .02 * s, 4, radius=.003)
    return piece


def wraps(body, lm, ctx):
    """Leg wraps: cloth bands wound round the shin from a soft leather shoe to below the knee, tied off with a band."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "footwear.wraps")
    for side in (1, -1):
        shoe = shoe_upper(piece, body, lm, side, lm["ankle"] * .7, .005)
        sfx = "l" if side > 0 else "r"
        start, end = lm["ankle"] * .55, lm["knee"] - .004 * s
        heights = np.linspace(start, end, int((end - start) / .015) + 1)
        grid, _ = foot_rings(body, side, heights, .009, cols=28)
        # The winding: a helix of overlapping bands, each a ridge rising toward its lower edge.
        cols = grid.shape[1]
        angles = R["ring_angles"](cols)
        pitch = .045 * s
        for r in range(len(grid.P)):
            z = grid.P[r, :, 2]
            phase = ((z - start) / pitch + side * (angles - math.pi) / (2 * math.pi)) % 1.0
            bump = .004 * phase ** 2
            out = grid.P[r] - grid.centres[r]
            out[:, 2] = 0
            grid.P[r] += out / np.maximum(np.linalg.norm(out, axis=1), 1e-9)[:, None] * bump[:, None]
        put(piece, grid, "cloth", facings=("top",), facing_depth=.01)
        # The tie at the top: a narrow band crossed round the leg.
        band = R["edge_band"](grid, "top", .014 * s, .003)
        put(piece, band, "trim", lining=None, band=(0, .014 * s))
    return piece


def sandals(body, lm, ctx):
    """Sandals: a sole under the bare foot, a toe strap, an instep strap and an ankle strap joined at the heel, with a
    metal buckle."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "footwear.sandals")
    for side in (1, -1):
        sfx = "l" if side > 0 else "r"
        base, _ = foot_rings(body, side, [.008, .016], .004)
        sole(piece, body, base, .012, spread=.008)
        foot = body.co[(body.part == "feet") & (np.sign(body.co[:, 0]) == side)]
        y_toe, y_heel = foot[:, 1].min(), foot[:, 1].max()
        for t, height in ((.18, .018 * s), (.52, .022 * s)):
            y = y_toe + (y_heel - y_toe) * t
            put(piece, foot_band(body, side, y, height, .003), "leather", lining=None)
        ankle_grid, _ = foot_rings(body, side, [lm["ankle"] * .62, lm["ankle"] * .62 + .016 * s], .004)
        put(piece, ankle_grid, "leather", lining=None)
        # The heel strap from the sole up the back to the ankle strap.
        N = ankle_grid.shape[1]
        heel_top = ankle_grid.P[0, 0]
        heel_bottom = base.P[1, 0]
        rows = np.array([[heel_bottom + [-.007, 0, 0], heel_bottom + [.007, 0, 0]], [heel_top + [-.007, .0, 0], heel_top + [.007, 0, 0]]])
        rows[:, :, 1] += .002
        put(piece, R["Grid"](rows, np.array([[base.W[1, 0]] * 2, [ankle_grid.W[0, 0]] * 2]), np.array([base.centres[1], ankle_grid.centres[0]]), closed=False), "leather", lining=None)
        k = (N // 4 if side > 0 else 3 * N // 4)
        b = ankle_grid.P[0, k]
        o = b - ankle_grid.centres[0]
        o[2] = 0
        o /= np.linalg.norm(o)
        put(piece, R["box"](b + o * .004 + [0, 0, .008 * s], (.014 * s, .004, .016 * s), ankle_grid.W[0, k], facing=-o), "metal", lining=None)
    return piece


def foot_band(body, side, y, height, clearance, cols=28):
    """A strap round the foot's cross-section across it at ``y`` (forward is -y), passing under the sole."""
    foot = body.co[(body.part == "feet") & (np.sign(body.co[:, 0]) == side)]
    sec = foot[np.abs(foot[:, 1] - y) < .012]
    cx, cz = (sec[:, 0].min() + sec[:, 0].max()) / 2, max(.012, (sec[:, 2].min() + sec[:, 2].max()) / 2)
    a = 2 * math.pi * np.arange(cols) / cols
    rows, W = [], []
    for dy in (-height / 2, height / 2):
        ring = []
        for ang in a:
            d = np.array([math.cos(ang), 0, math.sin(ang)])
            start = np.array([cx, y + dy, cz]) + d * .2
            hit, _, _, _ = side_bvh(body, side).ray_cast(Vector(start), Vector(-d), .2)
            p = (np.array(hit) if hit is not None else np.array([cx, y + dy, cz]) + d * .03) + d * clearance
            p[2] = max(p[2], .006)
            ring.append(p)
        rows.append(ring)
        W.append([body.nearest(p)[2] for p in ring])
    return R["Grid"](np.array(rows), np.array(W), np.array([[cx, y - height / 2, cz], [cx, y + height / 2, cz]]))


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
