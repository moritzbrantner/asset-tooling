"""Class outfits, knight plates and drop armour for the humanoid garment library (#846, mmorpg#1338 c).

mmorpg's classes (Warden, Arcanist, Necromancer, Rogue, Cleric and Druid; the Ranger is the library's ``ranger.*``)
and its equipped drop armour wore class outfits and the knight's plate built over the Peasant outfit on the combined
``humanoid-ranger-*`` figures (``armor.py``, #379). Here every piece is rebuilt as a garment mesh of its slot, fitted to
both generic bodies on the one humanoid rig, so a class outfit is a list of items and no class owns a figure. Shapes
that differ only in cloth or colour are one mesh (one robe for the Arcanist, Cleric and Druid; one tabard for the Warden
and the Cleric; the knight's plates for the Warden, the Cleric's gilded spaulders and every armour drop). Greyhaven's
residents' headwear (#928: the farmer's straw hat, the kettle hat and the Ironcrest helm) and the tanner's and smiths'
leather work apron (#929) are built here too, last.

Every piece is original and parametric, fitted with the commoner recipe's tools (``commoner_garments.py``, the
``commoner`` input: fitting bodies, zones, bindings, facings, seams, patches, eyelets, head shells, foot shells and
soles) and the resident recipe's (``resident_clothing.py``, the ``resident`` input: torso and sleeve shells, skirts,
straps, bands, tubes). Cloth takes the skin weights of the body under it; a plate is rigid on the joint it rides
(blended only where two plates meet over a bend), so it never bends like cloth. Plates are skin offsets of the body
under them, smoothed and thickened, with rolled rims laid along their edges.

Zones and UVs are the commoner recipe's: each zone's material is named after it (``cloth``, ``trim``, ``lining``,
``patch``, ``leather``, ``sole``, ``metal``), UVs are in metres.

``arguments`` is ``{schemaVersion: 1, figure}``; the input ``dressed`` is the figure's composition. The output is the rig
and one skinned mesh per piece, named after its library mesh. No randomness beyond fixed seeds.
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

RECIPE = "class-garments-v1"
FIGURES = ("male", "female")
R = None  # the resident recipe's namespace
C = None  # the commoner recipe's namespace
ARM_JOINT = re.compile(r"^(clavicle|upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)_")


def use(resident, commoner):
    global R, C
    R, C = resident, commoner
    C["use_resident"](resident)


def validate(arguments, inputs):
    if type(arguments) is not dict or set(arguments) != {"schemaVersion", "figure"} or arguments["schemaVersion"] != 1 or arguments["figure"] not in FIGURES:
        raise ValueError("class garments take schemaVersion 1 and a figure (male or female)")
    if set(inputs) != {"resident", "commoner", "dressed"}:
        raise ValueError("class garments take exactly the inputs resident, commoner and dressed")


# --- fitting ---------------------------------------------------------------------------------------------------------

def fit_regions(objects, arm):
    """The generic body's regions and head as fitting chunks (as the commoner recipe takes them), and every vertex's
    region name (``head`` for the head's meshes)."""
    joints = [b.name for b in arm.data.bones]
    chunks, labels = [], []
    for obj in sorted(objects, key=lambda o: o.name):
        if obj.type != "MESH":
            continue
        name = C["base_name"](obj.name)
        if name.startswith("body."):
            region = name[len("body."):]
            part = C["REGION_PART"][region]
        elif re.match(r"^(Male|Female)_", name) or name.startswith("Icosphere"):
            continue
        else:
            region = part = "head"
        co, w, tris = C["mesh_chunk"](obj, joints)
        chunks.append((co, w, tris, part))
        labels += [region] * len(co)
    return chunks, np.array(labels)


def over(body, ctx, *names):
    """A fitting body of the regions and the named pieces already built (worn under the next one)."""
    return C["FitBody"](body.arm, ctx["regions"] + [C["piece_chunk"](ctx[n]) for n in names])


def no_arms(body, w):
    """Weights without the arm and shoulder joints, renormalised (cloth or plate that rides the trunk)."""
    w = np.array(w, float)
    mask = np.array([bool(ARM_JOINT.match(n)) for n in body.joints])
    w[..., mask] = 0
    total = w.sum(-1, keepdims=True)
    fallback = body.weights({"spine_03": 1.0})
    return np.where(total > 1e-6, w / np.maximum(total, 1e-9), fallback)


def rigid(piece, start, w):
    """Every vertex added to ``piece`` since ``start`` rides ``w`` alone."""
    for k in range(start, len(piece.verts)):
        piece.weights[k] = np.array(w, float)


def lerp_joints(body, a, b, t):
    return body.weights({a: 1 - t, b: t}) if t > 0 and t < 1 else body.weights({a if t <= 0 else b: 1.0})


def region_skin(body, regions, side=0):
    """The welded skin of the named regions (one side of the body for ``side`` ±1): positions, triangles, outward
    normals."""
    key = (tuple(sorted(regions)), side)
    cache = body.__dict__.setdefault("_region_skin", {})
    if key not in cache:
        own = np.isin(body.region, list(regions))
        if side:
            own &= np.sign(body.co[:, 0]) == side
        tris = body.tris[own[body.tris].all(1)]
        idx = np.unique(tris)
        _, first, inverse = np.unique(np.round(body.co[idx] / 2e-4).astype(np.int64), axis=0, return_index=True, return_inverse=True)
        remap = np.full(len(body.co), -1)
        remap[idx] = inverse.reshape(-1)
        co = body.co[idx][first]
        t = remap[tris]
        t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
        fn = np.cross(co[t[:, 1]] - co[t[:, 0]], co[t[:, 2]] - co[t[:, 0]])
        vn = np.zeros_like(co)
        for k in range(3):
            np.add.at(vn, t[:, k], fn)
        vn /= np.maximum(np.linalg.norm(vn, axis=1), 1e-12)[:, None]
        bvh = BVHTree.FromPolygons([Vector(p) for p in co], [tuple(x) for x in t], all_triangles=True)
        tree = KDTree(len(co))
        for i, p in enumerate(co):
            tree.insert(Vector(p), i)
        tree.balance()
        cache[key] = co, t, vn, bvh, tree
    return cache[key]


def skin_offset(body, regions, clearance, cuts=(), side=0, smooth=0, keep=None):
    """The regions' skin ``clearance`` out along its normals, smoothed ``smooth`` times while kept ``clearance`` off the
    skin, and cut by planes (each ``(point, normal)`` removes what lies on the normal's side); ``keep(centre)`` drops the
    faces it refuses. A bmesh."""
    co, t, vn, bvh, tree = region_skin(body, regions, side)
    bm = bmesh.new()
    vs = [bm.verts.new(p + n * clearance) for p, n in zip(co, vn)]
    for tri in t:
        try:
            bm.faces.new([vs[i] for i in tri])
        except ValueError:
            pass
    # Cut first (with a margin), so smoothing never pulls a far part in; then cut exactly.
    for point, normal in cuts:
        p = np.array(point, float) + np.array(normal, float) / max(np.linalg.norm(normal), 1e-9) * .03
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-6, plane_co=p, plane_no=normal, clear_outer=True)
    for v in [v for v in bm.verts if not v.link_faces]:
        bm.verts.remove(v)
    for k in range(smooth + 2):
        if k < smooth:
            bmesh.ops.smooth_vert(bm, verts=[v for v in bm.verts if not v.is_boundary], factor=.6, use_axis_x=True, use_axis_y=True, use_axis_z=True)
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
    for point, normal in cuts:
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=1e-6, plane_co=point, plane_no=normal, clear_outer=True)
    if keep is not None:
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if not keep(np.array(f.calc_center_median()))], context="FACES")
    for v in [v for v in bm.verts if not v.link_faces]:
        bm.verts.remove(v)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=2e-4)
    bm.normal_update()
    return bm


def plate(piece, body, bm, w=None, thickness=.003, rim=.0035, zone="metal", rim_zone=None, decimate=None, weights=None):
    """A plate from a shell: thickened, its open edges rolled (a tube along each), added in ``zone``; rigid on ``w`` or
    weighted per vertex by ``weights(point)``, or like the body under it."""
    if decimate:
        bm = C["decimate"](bm, decimate)
    loops = C["edge_loops"](bm)
    start = len(piece.verts)
    C["add_mesh"](piece, body, C["thicken"](bm, thickness), zone)
    for loop in loops:
        ring = C["resample"](loop, max(8, int(np.sum(np.linalg.norm(np.diff(np.vstack([loop, loop[:1]]), axis=0), axis=1)) / .008)))
        rings, centres = R["tube"](ring, rim, 6, closed_path=True)
        W = np.array([[body.nearest(p)[2]] * 6 for p in ring])
        C["put"](piece, R["Grid"](rings, np.vstack([W, W[:1]]), centres), rim_zone or zone, lining=None)
    if w is not None:
        rigid(piece, start, w)
    elif weights is not None:
        for k in range(start, len(piece.verts)):
            piece.weights[k] = weights(piece.verts[k])
    return loops


def tube_along(piece, body, pts, radius, zone, sides=6, w=None, taper=None, closed=False):
    pts = np.asarray(pts, float)
    rings, centres = R["tube"](pts, radius, sides, closed_path=closed)
    if taper is not None:
        for k in range(len(rings)):
            f = taper(k / max(len(rings) - 1, 1))
            rings[k] = centres[k] + (rings[k] - centres[k]) * f
    W = np.array([[w if w is not None else body.nearest(p)[2]] * sides for p in centres])
    C["put"](piece, R["Grid"](rings, W, centres), zone, lining=None)


def transposed(grid, centre_y):
    """An open grid's columns as rows (to bind its side edges)."""
    P, W = grid.P.transpose(1, 0, 2), grid.W.transpose(1, 0, 2)
    centres = np.array([[0, centre_y, col[:, 2].mean()] for col in P])
    return R["Grid"](P, W, centres, closed=False)


def tatter(grid, which, depth, seed):
    """An edge torn unevenly: each column of the edge row pulled back along the cloth by its own depth (``depth`` at
    most), the rows near it eased after it."""
    rng = np.random.RandomState(seed)
    N = grid.shape[1]
    d = depth * (.25 + .75 * np.abs(np.sin(np.arange(N) * 1.7 + rng.uniform(0, 6, N) * .3)) * rng.uniform(.5, 1, N))
    d[rng.uniform(0, 1, N) < .3] *= .2
    rows = list(range(len(grid.P))) if which == "bottom" else list(range(len(grid.P) - 1, -1, -1))
    for c in range(N):
        left, a = d[c], rows[0]
        for b in rows[1:]:
            seg = np.linalg.norm(grid.P[b, c] - grid.P[a, c])
            if seg > left or b == rows[-1]:
                t = min(.9, left / max(seg, 1e-9))
                grid.P[rows[0], c] = grid.P[a, c] + (grid.P[b, c] - grid.P[a, c]) * t
                grid.W[rows[0], c] = grid.W[a, c] + (grid.W[b, c] - grid.W[a, c]) * t
                for k in rows[1:rows.index(a) + 1]:
                    grid.P[k, c] = grid.P[rows[0], c] + (grid.P[b, c] - grid.P[rows[0], c]) * .5
                break
            left -= seg
            a = b
    return grid


# --- drapes: mantles, capes, hoods' capelets ---------------------------------------------------------------------------

def hanging_arms(body, lm):
    """Points of both upper arms hanging at the sides (the rest pose is a T-pose): what a mantle or cape must fall
    outside of, since it rides the chest, not the arms."""
    s = lm["height"] / 1.76
    pts = []
    for side in (1, -1):
        x0 = side * lm["shoulder_x"]
        for z in np.linspace(lm["shoulder_z"] - .32 * s, lm["shoulder_z"], 12):
            for a in np.linspace(0, 2 * math.pi, 16, endpoint=False):
                pts.append([x0 + side * .012 * s + math.cos(a) * .052 * s, lm["pelvis_y"] + math.sin(a) * .055 * s, z])
    return np.array(pts)


def drape(body, lm, layers_co, top, front_hem, back_hem, cols=64, rows=10, clear=.02, flare=.03, arc=None, hem_lift=None, neck_widen=.25, arms=0.0):
    """Rings hanging from round the neck at ``top`` to a hem at ``front_hem`` in front and ``back_hem`` behind, clear of
    the trunk, the garments in ``layers_co`` and the hanging arms; going down a ring never narrows. ``arc`` (radians,
    from the back round the right side) keeps only part of the ring (an open grid). Rows top to hem; the grid's rows
    run hem (0) to top. Weights ride the chest."""
    s = lm["height"] / 1.76
    angles = R["ring_angles"](cols) if arc is None else math.pi + np.linspace(arc[0], arc[1], cols)
    d = R["hdir"](angles)
    front = np.maximum(0, -d[:, 1])
    hem = back_hem + (front_hem - back_hem) * front ** 1.2
    if hem_lift is not None:
        hem = hem + hem_lift(angles)
    cy = lm["neck_cy"]
    core = body.co[body.part != "arms"]
    # The garments under it, without their sleeves (which lie along the T-posed arms of the rest pose).
    under = [] if layers_co is None or not len(layers_co) else [layers_co[np.abs(layers_co[:, 0]) < lm["shoulder_x"] + .01 * s]]
    cloud = np.concatenate([core, hanging_arms(body, lm)] + under)
    neck = np.stack([d[:, 0] * lm["neck_rx"] * (1 + neck_widen), cy + d[:, 1] * lm["neck_ry"] * (1 + neck_widen), np.full(cols, top)], -1)
    P, W, Cs = [neck], [], []
    base = np.hypot(neck[:, 0], neck[:, 1] - cy)
    for k in range(1, rows + 1):
        t = k / rows
        z = top + (hem - top) * t ** .85
        need = np.array([body.radius_profile(float(zz), cy, angles[j:j + 1], .025 * s, cloud)[0] for j, zz in enumerate(z)]) + clear
        base = np.maximum(np.maximum(base, need), base + flare * (t - (k - 1) / rows))
        P.append(np.stack([d[:, 0] * base, cy + d[:, 1] * base, z], -1))
    P = np.array(P)
    P = R["relax"](P, 2, fixed_rows=(0,), closed=arc is None, strength=.3)
    w_chest = body.weights({"spine_03": 1.0})
    w_neck = body.weights({"spine_03": .55, "neck_01": .45})
    w_arm = {1: body.weights({"upperarm_l": 1.0}), -1: body.weights({"upperarm_r": 1.0})}
    for k in range(len(P)):
        t = k / rows
        w = w_neck * (1 - min(1, t * 3)) + w_chest * min(1, t * 3)
        row = []
        for j in range(cols):
            # Over the hanging arms, the cloth follows them a little (``arms`` at the hem), so a raised arm lifts it.
            side = abs(d[j, 0])
            share = arms * R["smooth"](.55, .95, side) * R["smooth"](lm["shoulder_z"] - .04 * s, lm["shoulder_z"] - .2 * s, P[k, j, 2])
            row.append(w * (1 - share) + w_arm[1 if d[j, 0] > 0 else -1] * share)
        W.append(row)
        Cs.append([0, cy, float(P[k, :, 2].mean())])
    return R["Grid"](np.array(P[::-1]), np.array(W[::-1]), np.array(Cs[::-1]), closed=arc is None)


def standing_collar(piece, body, lm, grid, height, flare, zone="cloth"):
    """A collar standing from the drape's top edge, flaring ``flare`` out at its top, bound in trim."""
    top, w = grid.P[-1], grid.W[-1]
    c = np.array([0, lm["neck_cy"], 0])
    rows = [top]
    for k in (1, 2, 3):
        f = k / 3
        ring = c + (top - c) * (1 + flare * f ** 2 / max(np.linalg.norm(top[0] - c), .05))
        ring[:, 2] = top[:, 2] + height * f
        rows.append(ring)
    g = R["Grid"](np.array(rows), np.array([w] * 4), np.array([[0, lm["neck_cy"], r[:, 2].mean()] for r in rows]), closed=grid.closed)
    C["put"](piece, g, zone, facings=("top",), facing_depth=height * .8)
    C["binding"](piece, g, "top", .012 * lm["height"] / 1.76)
    return g


def leaf(piece, body, base, along, out, length, width, w):
    """A leaf card: a pointed blade from ``base`` along ``along``, lifted off the cloth along ``out``, both sides."""
    along = along / np.linalg.norm(along)
    side = np.cross(out, along)
    side /= max(np.linalg.norm(side), 1e-9)
    profile = (0, .55, .95, .8, .45, 0)
    rows = []
    for k, f in enumerate(profile):
        t = k / (len(profile) - 1)
        p = base + along * length * t + out * (.004 + .006 * t)
        hw = width * f / 2
        rows.append([p - side * hw, p + out * .0015, p + side * hw])
    rows = np.array(rows)
    W = np.repeat(np.repeat(np.asarray(w)[None, None, :], len(rows), 0), 3, 1)
    cen = rows.mean(1) - out * .05
    for flip in (False, True):
        g = R["Grid"](rows + (out * -.0008 if flip else 0), W, cen, closed=False)
        C["put"](piece, g, "patch", lining=None, flip=flip)


# --- the knight's plates and the arming clothes under them (the Warden, armour drops) ----------------------------------

def plate_cuirass(body, lm, ctx):
    """An arming coat (quilted, long sleeves, a skirt to mid-thigh, trimmed collar, cuffs and hem) under a breast- and
    backplate with a medial ridge, rolled rims and a skirt of three lames (faulds), buckled at the sides."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "plate.cuirass")
    waist = lm["waist"]
    top = R["torso"](body, lm, 48, waist, R["neck_round"](.025 * s, .008 * s, .25), clearance=.01, ease=R["blouse"](lm, .004, .01 * s, waist + .05 * s),
                     collar=.02 * s)
    hem = lm["pelvis"] - .35 * (lm["pelvis"] - lm["knee"])
    folds, _ = R["tube_folds"](12, .03, 61)
    lower = R["skirt"](body, lm, top.P[0], top.W[0], hem, lambda t: .06 * s * t ** .8, folds, stride=.92, rows=8, blend=.6, clear=.025)
    C["put"](piece, lower, "cloth", facings=("bottom",), facing_depth=.03)
    C["put"](piece, top, "cloth", facings=("top",), facing_depth=.02)
    C["binding"](piece, lower, "bottom", .03 * s)
    C["binding"](piece, top, "top", .022 * s)
    # Quilted channels down the skirt and the sleeves.
    for col in range(0, lower.shape[1], 6):
        C["seam"](piece, lower, col, out=.0022, width=.008)
    for side in (1, -1):
        sl = R["sleeve"](body, lm, side, 16, -.2, 1.96, .01, lambda f: .004 + .006 * R["smooth"](.4, 1.4, f))
        C["put"](piece, sl, "cloth", facings=("top",), facing_depth=.025)
        C["binding"](piece, sl, "top", .03 * s)
        for col in range(0, 16, 4):
            C["seam"](piece, sl, col, out=.002, width=.007, rows=range(2, len(sl.P) - 2))
    ctx["coat"] = piece.__class__(body, "coat")
    ctx["coat"].verts, ctx["coat"].weights, ctx["coat"].faces = list(piece.verts), list(piece.weights), list(piece.faces)
    # The plates over the coat: rigid on the chest above the belly, easing onto the lower spine below it.
    ob = over(body, ctx, "coat")
    start = len(piece.verts)
    bottom = waist - .02 * s
    shell = R["torso"](ob, lm, 48, bottom, R["neck_scoop"](.06 * s, .55, .04 * s), clearance=.012, ease=R["constant"](.002), top_rows=5)
    C["put"](piece, shell, "metal", lining=None)
    C["binding"](piece, shell, "top", .012 * s, "metal", out=.0035, roll=.004)
    C["binding"](piece, shell, "bottom", .016 * s, "metal", out=.0035, roll=.004)
    C["seam"](piece, shell, shell.shape[1] // 2, out=.005, width=.03 * s, zone="metal", rows=range(1, len(shell.P) - 4))

    def chest(p):
        t = R["smooth"](lm["spine2"] - .02 * s, lm["chest"] + .02 * s, p[2])
        return body.weights({"spine_03": .3 + .7 * t, "spine_02": .7 - .7 * t})
    for k in range(start, len(piece.verts)):
        piece.weights[k] = chest(piece.verts[k])
    ctx["breastplate"] = shell
    # Faulds: three lames below the waist, each over the one under it, on the pelvis.
    layers = R["Layers"](ob, [])
    for k, z in enumerate((bottom - .035 * s, bottom - .075 * s, bottom - .115 * s)):
        band, _, _ = waist_band(ob, lm, layers, z, .045 * s, .014 - .002 * k)
        start = len(piece.verts)
        C["put"](piece, band, "metal", lining=None)
        C["binding"](piece, band, "bottom", .006 * s, "metal", out=.003, roll=.003)
        rigid(piece, start, body.weights({"pelvis": .8, "spine_01": .2}) if k == 0 else body.weights({"pelvis": 1.0}))
    # Side straps from the breastplate to the backplate, each with a buckle.
    N = shell.shape[1]
    for sx in (1, -1):
        for zf in (.35, .7):
            r = int(len(shell.P) * zf)
            cf, cb = int(N / 2 + sx * N * .18) % N, int(-sx * N * .18) % N
            a, b = shell.P[r, cf], shell.P[r, cb]
            mid = (a + b) / 2
            mid[0] = sx * (abs(mid[0]) + .02 * s)
            start = len(piece.verts)
            C["put"](piece, R["strap"](ob, lm, R["Layers"](ob, []), [a, mid, b], .018 * s, .016, 12), "leather", lining=None)
            C["put"](piece, R["box"](a + np.array([0, 0, 0]), (.022 * s, .006, .02 * s), np.zeros(1), facing=a - np.array([0, lm["neck_cy"], a[2]])), "metal", lining=None)
            rigid(piece, start, body.weights({"spine_03": .7, "spine_02": .3}) if zf > .5 else body.weights({"spine_02": 1.0}))
    return piece


def plate_pauldrons(body, lm, ctx):
    """Spaulders: a domed cap over each shoulder, from the collarbone over the shoulder joint, and three lames down the
    upper arm, each under the one above; a strap round the arm under them."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "plate.pauldrons")
    ob = over(body, ctx, "cuirass")
    for side in (1, -1):
        sfx = "l" if side > 0 else "r"
        cols = 24
        specs = ((-.32, .12, .03, 1.15), (.06, .25, .024, 1.0), (.2, .38, .019, .9), (.33, .5, .015, .8))
        for k, (f0, f1, clear, arc) in enumerate(specs):
            grid = R["sleeve"](ob, lm, side, cols, f0, f1, clear, lambda f: .0)
            # Keep the top of the arm and its front and back, the underside open (the armpit).
            a = 2 * math.pi * np.arange(cols) / cols
            up = np.sin(a)  # sin of the column angle: +1 over the top of the arm
            keep = np.where(up > -math.cos(arc * math.pi / 2.2))[0]
            order = np.argsort((a[keep] - math.pi / 2) % (2 * math.pi) - math.pi)
            keep = keep[order]
            g = R["Grid"](grid.P[:, keep], grid.W[:, keep], grid.centres, closed=False)
            if k == 0:
                # The cap domes over the shoulder: lift its middle rows a little.
                for r in range(len(g.P)):
                    bulge = .008 * s * math.sin(math.pi * r / (len(g.P) - 1))
                    g.P[r] += C["normals"](g)[r] * bulge
            start = len(piece.verts)
            C["put"](piece, g, "metal", lining=None)
            C["binding"](piece, g, "top", .008 * s, "metal", out=.003, roll=.003)
            C["binding"](piece, g, "bottom", .006 * s, "metal", out=.003, roll=.003)
            rigid(piece, start, body.weights({f"clavicle_{sfx}": .45, f"upperarm_{sfx}": .55}) if k == 0 else body.weights({f"upperarm_{sfx}": 1.0}))
        # The strap that holds the lames to the arm.
        ring = R["sleeve"](ob, lm, side, 16, .52, .58, .008, None)
        start = len(piece.verts)
        C["put"](piece, ring, "leather", facings=("top", "bottom"), facing_depth=.004)
        rigid(piece, start, body.weights({f"upperarm_{sfx}": 1.0}))
    return piece


def plate_vambraces(body, lm, ctx):
    """Arm harness over the coat's sleeves: a rerebrace round the upper arm, a couter with a fan over the elbow and a
    vambrace round the forearm, each rimmed and strapped."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "plate.vambraces")
    ob = over(body, ctx, "coat")
    for side in (1, -1):
        sfx = "l" if side > 0 else "r"
        parts = ((.5, .82, .012, None, {f"upperarm_{sfx}": 1.0}),
                 (.8, 1.2, .016, lambda f: .012 * s * math.sin(math.pi * (f - .8) / .4), {f"upperarm_{sfx}": .5, f"lowerarm_{sfx}": .5}),
                 (1.2, 1.86, .011, lambda f: .004 * s * R["smooth"](1.86, 1.2, f), {f"lowerarm_{sfx}": 1.0}))
        for f0, f1, clear, ease, joints in parts:
            g = R["sleeve"](ob, lm, side, 20, f0, f1, clear, ease)
            start = len(piece.verts)
            C["put"](piece, g, "metal", lining=None)
            C["binding"](piece, g, "top", .007 * s, "metal", out=.003, roll=.003)
            C["binding"](piece, g, "bottom", .007 * s, "metal", out=.003, roll=.003)
            if f0 == .8:
                # The couter's fan: a disc over the outside of the elbow.
                elbow = body.joint(f"lowerarm_{sfx}")
                centre = elbow + np.array([0, .04 * s, 0])
                t = np.linspace(0, 2 * math.pi, 16, endpoint=False)
                disc = [centre + np.stack([np.cos(t) * r * s, np.full(16, -.006 * r / .036 + .004), np.sin(t) * r * s], -1) for r in (.001, .016, .028, .034)]
                disc = np.array(disc)
                C["put"](piece, R["Grid"](disc, np.zeros(disc.shape[:2] + (len(body.joints),)), np.repeat(centre[None] - [0, .05, 0], 4, 0)), "metal", lining=None)
            rigid(piece, start, body.weights(joints))
        for f in (.6, 1.4, 1.75):
            g = R["sleeve"](ob, lm, side, 16, f, f + .05, .0155 if f < 1 else .0145, None)
            start = len(piece.verts)
            C["put"](piece, g, "leather", facings=("top", "bottom"), facing_depth=.003)
            rigid(piece, start, body.weights({f"upperarm_{sfx}" if f < 1 else f"lowerarm_{sfx}": 1.0}))
    return piece


def plate_gauntlets(body, lm, ctx):
    """Leather gloves (the hand's own skin, a few millimetres out, so the fingers close inside them) under a flared steel
    cuff over the wrist and a plate over the back of the hand."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "plate.gauntlets")
    ob = over(body, ctx, "coat")
    for side in (1, -1):
        sfx = "l" if side > 0 else "r"
        wrist = body.joint(f"hand_{sfx}")
        glove = skin_offset(body, ("hands", "forearms"), .0032, cuts=[((wrist[0] - side * .05 * s, 0, 0), (-side, 0, 0))], side=side, smooth=1)
        C["add_mesh"](piece, body, C["decimate"](glove, .55), "leather")
        cuff = R["sleeve"](ob, lm, side, 20, 1.8, 2.06, .012, lambda f: .016 * s * R["smooth"](1.95, 1.8, f))
        start = len(piece.verts)
        C["put"](piece, cuff, "metal", lining=None)
        C["binding"](piece, cuff, "top", .006 * s, "metal", out=.003, roll=.003)
        C["binding"](piece, cuff, "bottom", .006 * s, "metal", out=.003, roll=.003)
        rigid(piece, start, body.weights({f"lowerarm_{sfx}": 1.0}))
        # The back of the hand: from the wrist to short of the knuckles, over the top (the rest pose's palms face down).
        reach = .07 * s
        hand_top = wrist[2]
        shell = skin_offset(body, ("hands",), .008, side=side, smooth=3,
                            cuts=[((wrist[0] + side * .012 * s, 0, 0), (-side, 0, 0)), ((wrist[0] + side * reach, 0, 0), (side, 0, 0)), ((0, 0, hand_top - .004), (0, 0, -1))])
        plate(piece, body, shell, w=body.weights({f"hand_{sfx}": 1.0}), thickness=.0025, rim=.0025)
    return piece


def plate_legs(body, lm, ctx):
    """Padded hose from the waist to the ankle under cuisses over the front of the thighs, knee cops with a fan at the
    outside, and closed greaves round the shins; every plate rimmed and rigid on its joint."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "plate.legs")
    top = lm["waist"] - .01 * s
    hose = skin_offset(body, ("hips", "thighs", "shins"), .006, cuts=[((0, 0, top), (0, 0, 1)), ((0, 0, lm["ankle"] + .03 * s), (0, 0, -1))], smooth=4)
    hose = C["decimate"](hose, .25)
    loops = C["edge_loops"](hose)
    C["add_mesh"](piece, body, hose, "cloth")
    for loop in loops:
        ring = C["resample"](loop, 64 if loop[:, 2].mean() > lm["knee"] else 32)
        tube_along(piece, body, ring, .0045 * s, "trim", closed=True)
    for side in (1, -1):
        sfx = "l" if side > 0 else "r"
        hip, knee, ankle = body.joint(f"thigh_{sfx}"), body.joint(f"calf_{sfx}"), body.joint(f"foot_{sfx}")
        # The cuisse: the front of the thigh, from below the groin to over the knee.
        z0, z1 = knee[2] + .06 * s, hip[2] - .07 * s
        cy = hip[1] + .01 * s
        shell = skin_offset(body, ("thighs",), .016, side=side, smooth=4, cuts=[((0, 0, z1), (0, 0, 1)), ((0, 0, z0), (0, 0, -1)), ((0, cy, 0), (0, 1, 0))])
        plate(piece, body, shell, w=body.weights({f"thigh_{sfx}": 1.0}), decimate=.3)
        # The knee cop over the joint, rigid between thigh and calf.
        shell = skin_offset(body, ("thighs", "shins"), .022, side=side, smooth=5,
                            cuts=[((0, 0, knee[2] + .07 * s), (0, 0, 1)), ((0, 0, knee[2] - .055 * s), (0, 0, -1)), ((0, knee[1] + .005 * s, 0), (0, 1, 0))])
        plate(piece, body, shell, w=body.weights({f"thigh_{sfx}": .5, f"calf_{sfx}": .5}), decimate=.35)
        # The fan at the outside of the knee.
        centre = knee + np.array([side * .055 * s, -.005 * s, .0])
        t = np.linspace(0, 2 * math.pi, 16, endpoint=False)
        disc = np.array([centre + np.stack([np.full(16, side * .006 * (1 - r / .035)), np.cos(t) * r * s, np.sin(t) * r * s], -1) for r in (.001, .016, .028, .033)])
        start = len(piece.verts)
        C["put"](piece, R["Grid"](disc, np.zeros(disc.shape[:2] + (len(body.joints),)), np.repeat(centre[None] - [side * .05, 0, 0], 4, 0)), "metal", lining=None)
        rigid(piece, start, body.weights({f"thigh_{sfx}": .5, f"calf_{sfx}": .5}))
        # The greave, closed round the shin.
        shell = skin_offset(body, ("shins",), .014, side=side, smooth=4,
                            cuts=[((0, 0, knee[2] - .045 * s), (0, 0, 1)), ((0, 0, ankle[2] + .035 * s), (0, 0, -1))])
        plate(piece, body, shell, w=body.weights({f"calf_{sfx}": 1.0}), decimate=.3)
    return piece


def plate_sabatons(body, lm, ctx):
    """Leather shoes under steel sabatons: a shell over the instep and toes made of lames (ridges across the foot), a
    heel cap, a welt and a sole."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "plate.sabatons")
    sole_top = .009 * s
    for side in (1, -1):
        sfx = "l" if side > 0 else "r"
        bottom, _ = C["turnshoe"](piece, body, lm, side, .005 * s, sole_top, flat_top=lm["ankle"] + .02 * s, binding=False)
        C["sole_slab"](piece, body, bottom, -.002, sole_top + .003, .004 * s)
        y_toe, y_heel, cx, topf = C["foot_frame"](body, lm, side)
        ankle = body.joint(f"foot_{sfx}")
        # The steel over the instep and toes: the foot's skin well out, cut above the sole and below the ankle.
        shell = C["skin_shell"](body, side, .014, [((0, 0, sole_top + .012 * s), (0, 0, -1)), ((0, 0, ankle[2] + .02 * s), (0, 0, 1)),
                                                   ((0, ankle[1] + .015 * s, 0), (0, 1, 0))], z_max=.3, relax=6)
        ball = f"ball_{sfx}"
        joint = ball if ball in body.index else f"foot_{sfx}"
        y_ball = body.joint(joint)[1]

        def toe_or_foot(p, j=joint, sfx=sfx, y_ball=y_ball):
            return body.weights({j: 1.0}) if p[1] < y_ball - .005 and j != f"foot_{sfx}" else body.weights({f"foot_{sfx}": 1.0})
        plate(piece, body, shell, weights=toe_or_foot, thickness=.0025, rim=.003, decimate=.3)
        # Lames: ridges across the top of the foot from the ankle to the toe cap.
        for f in np.linspace(.12, .78, 6):
            y = ankle[1] + .01 * s + (y_toe - ankle[1] - .01 * s) * f
            pts = []
            for a in np.linspace(-1.25, 1.25, 11):
                d = np.array([math.sin(a), 0, math.cos(a)])
                start = np.array([cx, y, sole_top + .03 * s]) + d * .2
                hit = C["shell_hit"](body, side, start, -d, .0175)
                if hit is not None and hit[2] > sole_top + .012 * s:
                    pts.append(hit)
            if len(pts) > 3:
                tube_along(piece, body, pts, .0028 * s, "metal", w=toe_or_foot(np.array([cx, y, 0])))
        # The heel cap.
        shell = C["skin_shell"](body, side, .012, [((0, 0, sole_top + .01 * s), (0, 0, -1)), ((0, 0, ankle[2] - .005 * s), (0, 0, 1)),
                                                   ((0, y_heel - .055 * s, 0), (0, -1, 0))], z_max=.3, relax=4)
        plate(piece, body, shell, w=body.weights({f"foot_{sfx}": 1.0}), thickness=.0025, rim=.003, decimate=.3)
    return piece


def plate_helm(body, lm, ctx):
    """A bascinet: a crown rising to a point, open at the face from the brow to the chin, down over the ears and the
    nape, with a rolled rim, a ridge over the crown and a riveted brow band."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "plate.helm")

    def low(az):
        front = np.maximum(0, -np.cos(az - math.pi)) ** 1.3
        return .32 * front ** 2 - .58 * (1 - front)

    grid, centre = C["head_shell"](body, lm, "helm", low, 14, 56, .018 * s, lift=.035 * s)
    # Pull the crown into a point toward the back.
    for r in range(len(grid.P)):
        t = r / (len(grid.P) - 1)
        grid.P[r] += np.array([0, .012 * s, 0]) * t ** 3
    C["put"](piece, grid, "metal", lining=None)
    # The padded liner shows inside the rim.
    C["facing"](piece, grid, "bottom", .02, "lining")
    edge = grid.P[0]
    out = edge - centre
    out /= np.maximum(np.linalg.norm(out, axis=1), 1e-9)[:, None]
    tube_along(piece, body, edge + out * .002, .0045 * s, "metal", w=body.weights({"Head": 1.0}), closed=True)
    C["seam"](piece, grid, 0, out=.004, width=.014, zone="metal", rows=range(3, len(grid.P) - 1))
    C["seam"](piece, grid, 28, out=.004, width=.014, zone="metal", rows=range(3, len(grid.P) - 1))
    # Rivets round the brow band.
    r = 2
    for c in range(0, 56, 4):
        p = grid.P[r, c] + C["normals"](grid)[r, c] * .002
        n = C["normals"](grid)[r, c]
        tube_along(piece, body, [p - n * .002, p + n * .0025, p + n * .003], .0035 * s, "metal", sides=6, w=body.weights({"Head": 1.0}),
                   taper=lambda f: 1 - .7 * f ** 2)
    return piece


def tabard(body, lm, ctx):
    """A tabard over the plate or a robe: front and back panels from the shoulders to below the knee, joined over the
    shoulders, edged in trim all round, a badge on the chest and the back, and cinched by a girdle with a buckle."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "tabard")
    layers = R["Layers"](body, [ctx["cuirass"], ctx["robe"]])
    top = lm["armpit"] + .035 * s
    hem = lm["knee"] - .1 * s
    hip = lm["pelvis"] + .02 * s
    cy = body.section(lm["pelvis"], .03 * s, .5, None)[0]
    panels = []
    for base in (0.0, math.pi):
        cols, rows = 15, 22
        half = .62
        angles = base - half + 2 * half * np.arange(cols) / (cols - 1)
        d = np.stack([np.sin(angles), -np.cos(angles), np.zeros(cols)], -1)
        zs = np.linspace(top, hem, rows + 1)
        need = np.array([layers.radius(z, cy, angles, .025 * s) for z in zs]) + .012
        for k in range(1, len(zs)):
            need[k] = np.maximum(need[k], need[k - 1] * .985)
        # A tabard hangs flat: the same width at every height.
        x_half = np.max(np.abs(d[:, 0] * need), axis=1).max()
        folds, _ = R["tube_folds"](5, .012, 71 + int(base))
        P, W, Cs = [], [], []
        for k, z in enumerate(zs):
            t = k / rows
            r = need[k] * folds(angles * 2.5, t)
            ring = np.stack([d[:, 0] * r, cy + d[:, 1] * r, np.full(cols, z)], -1)
            # Square the panel's sides off: flatten it a little across.
            span = np.linspace(-1, 1, cols) * (x_half * .82) * (1 if base == 0 else -1)
            ring[:, 0] = ring[:, 0] * .4 + span * .6
            P.append(ring)
            row = []
            for p in ring:
                if p[2] > hip:
                    w = no_arms(body, body.nearest(np.array([p[0] * .5, cy + (p[1] - cy) * .5, p[2]]), core=True)[2])
                    k2 = R["smooth"](hip, hip + .08 * s, p[2])
                    w = w * k2 + R["skirt_weights"](body, p[0], hip, hip, hem, .75, lm["hip_x"] * .7) * (1 - k2)
                else:
                    w = R["skirt_weights"](body, p[0], p[2], hip, hem, .75, lm["hip_x"] * .7)
                row.append(w)
            W.append(row)
            Cs.append([0, cy, z])
        g = R["Grid"](np.array(P[::-1]), np.array(W[::-1]), np.array(Cs[::-1]), closed=False)
        C["put"](piece, g, "cloth", facings=("bottom",), facing_depth=.03)
        C["binding"](piece, g, "bottom", .03 * s)
        C["binding"](piece, g, "top", .022 * s)
        side_grid = transposed(g, cy)
        C["binding"](piece, side_grid, "bottom", .022 * s)
        C["binding"](piece, side_grid, "top", .022 * s)
        R_ = len(g.P)
        C["patch"](piece, g, int(R_ * .66), 4, max(2, R_ // 6), 6)
        panels.append(g)
    # Over the shoulders: a strap of the cloth from the front panel's top to the back panel's.
    front, back = panels
    ob = over(body, ctx, "cuirass")
    lay = R["Layers"](ob, [])
    for sx in (1, -1):
        fc = 2 if sx * front.P[-1, 2, 0] > 0 else front.shape[1] - 3
        bc = 2 if sx * back.P[-1, 2, 0] > 0 else back.shape[1] - 3
        a, b = front.P[-1, fc], back.P[-1, bc]
        x = sx * lm["shoulder_x"] * .45
        path = [a - [0, 0, .01], [x, lm["neck_cy"] - .07 * s, lm["shoulder_z"] + .1 * s], [x, lm["neck_cy"] + .05 * s, lm["shoulder_z"] + .1 * s], b - [0, 0, .01]]
        # Lay the middle of the path onto the shoulders (the strap only pushes points out, never in).
        for k in (1, 2):
            loc, normal, _, _ = lay.bvh.ray_cast(Vector(path[k]), Vector((0, 0, -1)), .3)
            if loc is not None:
                path[k] = np.array(loc) + np.array(normal) * .008
        g = R["strap"](ob, lm, lay, path, .06 * s, .008, 20)
        start = len(piece.verts)
        C["put"](piece, g, "cloth", lining=None)
        edges = transposed(g, lm["neck_cy"])
        C["binding"](piece, edges, "bottom", .012 * s)
        C["binding"](piece, edges, "top", .012 * s)
        for k in range(start, len(piece.verts)):
            piece.weights[k] = no_arms(body, piece.weights[k])
    # The girdle over both panels at the waist, with a buckle and a hanging end.
    lay = R["Layers"](body, [piece, ctx["cuirass"], ctx["robe"]])
    band, r, bcy = waist_band(body, lm, lay, lm["waist"] - .01 * s, .035 * s, .004)
    start = len(piece.verts)
    C["put"](piece, band, "leather", facings=("top", "bottom"), facing_depth=.003)
    for k in range(start, len(piece.verts)):
        piece.weights[k] = no_arms(body, piece.weights[k])
    fr = band.P[:, band.shape[1] // 2].mean(0)
    w = no_arms(body, band.W[0, band.shape[1] // 2])
    C["put"](piece, R["box"](fr + np.array([0, -.004, 0]), (.045 * s, .008, .042 * s), w), "metal", lining=None)
    end = [fr + np.array([.03 * s, -.006, -.01 * s]), fr + np.array([.035 * s, -.008, -.12 * s])]
    rows = np.array([[p - [.009 * s, 0, 0], p + [.009 * s, 0, 0]] for p in np.linspace(end[0], end[1], 6)])
    C["put"](piece, R["Grid"](rows, np.repeat(np.repeat(w[None, None], 6, 0), 2, 1), rows.mean(1) + [0, .05, 0], closed=False), "leather", lining=None)
    return piece


# --- robes, sleeves and what goes over them (Arcanist, Necromancer, Cleric, Druid) ---------------------------------------

def make_robe(body, lm, ctx, name, ragged_depth=0.0):
    """A long robe without sleeves (the sleeves are their own pieces): a standing collar, a hem band, lined, a back seam;
    torn unevenly at the hem with patches for the tattered one."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, name)
    waist = lm["waist"]
    top = R["torso"](body, lm, 72, waist, R["neck_round"](.02 * s, .006 * s, .3), clearance=.012, ease=R["blouse"](lm, .006, .012 * s, waist + .06 * s),
                     collar=.03 * s)
    hem = lm["ankle"] + .03 * s
    folds, valleys = R["tube_folds"](15, .07, 43, pleats=36, pleat_depth=.025, pleat_until=.3)
    lift = R["ragged"](17, ragged_depth * s) if ragged_depth else None
    lower = R["skirt"](body, lm, top.P[0], top.W[0], hem, lambda t: .13 * s * t ** .9, folds, stride=.85, rows=16, blend=1.15, calf=.7, clear=.065,
                       hem_lift=lift)
    C["follow_knees"](body, lm, lower, hem, .85, 1.15, .7)
    C["put"](piece, lower, "cloth", facings=("bottom",), facing_depth=.05)
    C["put"](piece, top, "cloth", facings=("top",), facing_depth=.03)
    C["binding"](piece, top, "top", .022 * s)
    if ragged_depth:
        tatter(lower, "bottom", .03 * s, 23)
        L = len(lower.P)
        for row, col, rows, cols in ((2, 10, 2, 4), (3, 47, 3, 5), (5, 30, 2, 3)):
            C["patch"](piece, lower, row, col, rows, cols)
    else:
        C["binding"](piece, lower, "bottom", .075 * s)
        # A second, narrow band above the hem.
        C["binding"](piece, R["Grid"](lower.P[2:], lower.W[2:], lower.centres[2:]), "bottom", .012 * s)
    C["seam"](piece, top, 0)
    C["seam"](piece, lower, 0)
    for col in (18, 54):
        C["seam"](piece, lower, col, width=.005)
    return piece


def robe(body, lm, ctx):
    ctx["robe"] = make_robe(body, lm, ctx, "robe")
    return ctx["robe"]


def robe_tattered(body, lm, ctx):
    return make_robe(body, lm, ctx, "robe.tattered", ragged_depth=.06)


def make_sleeves(body, lm, ctx, name, ease, cuff, ragged=0.0, cuff_metal=False):
    s = lm["height"] / 1.76
    piece = R["Piece"](body, name)
    for side in (1, -1):
        sl = R["sleeve"](body, lm, side, 20, -.25, 1.95, .008, ease)
        if ragged:
            tatter(sl, "top", ragged * s, 31 + side)
        C["put"](piece, sl, "cloth", facings=("top",), facing_depth=.05 if ease(1.9) > .03 else .03)
        # Under a robe the sleeve's head is covered; worn alone, a band finishes it at the shoulder.
        C["binding"](piece, sl, "bottom", .02 * s)
        if cuff and not ragged:
            C["binding"](piece, sl, "top", cuff * s, "lining" if ease(1.9) > .03 else "trim", out=.003)
        if cuff_metal:
            g = R["Grid"](sl.P[:-1], sl.W[:-1], sl.centres[:-1])
            C["binding"](piece, g, "top", .014 * s, "metal", out=.0045, roll=.003)
        C["seam"](piece, sl, 15 if side > 0 else 5, rows=range(1, len(sl.P) - 2))
    return piece


def sleeves_bell(body, lm, ctx):
    s = lm["height"] / 1.76
    return make_sleeves(body, lm, ctx, "sleeves.bell", lambda f: .003 + .085 * s * R["smooth"](1.0, 1.95, f) ** 1.6, .045)


def sleeves_fitted(body, lm, ctx):
    s = lm["height"] / 1.76
    return make_sleeves(body, lm, ctx, "sleeves.fitted", lambda f: .003 + .01 * s * R["smooth"](.3, 1.2, f) * (1 - R["smooth"](1.5, 1.95, f)), .07, cuff_metal=True)


def sleeves_tattered(body, lm, ctx):
    s = lm["height"] / 1.76
    return make_sleeves(body, lm, ctx, "sleeves.tattered", lambda f: .003 + .045 * s * R["smooth"](.9, 1.95, f), 0, ragged=.06)


def mantle_base(body, lm, ctx, name, front, back, ragged=0.0, flare=.03):
    s = lm["height"] / 1.76
    piece = R["Piece"](body, name)
    under = np.concatenate([np.array(ctx[n].verts) for n in ("robe", "cuirass")])
    lift = R["ragged"](41, ragged * s) if ragged else None
    g = drape(body, lm, under, lm["neck_top"] - .03 * s, lm["chest"] - front * s, lm["chest"] - back * s, rows=12, clear=.022, flare=flare * s, hem_lift=lift,
              arms=0.0)
    C["put"](piece, g, "cloth", facings=("bottom",), facing_depth=.035)
    if ragged:
        tatter(g, "bottom", .035 * s, 47)
    return piece, g


def mantle(body, lm, ctx):
    """A shoulder mantle to the chest with a tall standing collar, a hem band, lined, and a clasp at the throat."""
    s = lm["height"] / 1.76
    piece, g = mantle_base(body, lm, ctx, "mantle", .06, .02)
    C["binding"](piece, g, "bottom", .035 * s)
    col = standing_collar(piece, body, lm, g, .075 * s, .035 * s)
    front = col.P[0, col.shape[1] // 2]
    w = col.W[0, col.shape[1] // 2]
    for dx in (-.022, .022):
        C["put"](piece, R["box"](front + np.array([dx * s, -.006, -.012 * s]), (.026 * s, .008, .026 * s), w), "metal", lining=None)
    tube_along(piece, body, [front + [-.022 * s, -.012, -.012 * s], front + [0, -.016, -.018 * s], front + [.022 * s, -.012, -.012 * s]], .0025 * s, "metal", w=w)
    for col_k in range(0, 64, 8):
        C["seam"](piece, g, col_k, rows=range(1, len(g.P) - 1))
    return piece


def mantle_tattered(body, lm, ctx):
    """A torn mantle with a collar of bone beads, bone spikes over each shoulder and an iron clasp."""
    s = lm["height"] / 1.76
    piece, g = mantle_base(body, lm, ctx, "mantle.tattered", .05, -.02, ragged=.05)
    C["binding"](piece, g, "top", .02 * s)
    top = g.P[-1]
    c = np.array([0, lm["neck_cy"], top[:, 2].mean()])
    w = body.weights({"spine_03": .6, "neck_01": .4})
    # The bead collar: two strings of beads round the neckline.
    for k, (lift, rad) in enumerate(((.012, .011), (-.012, .009))):
        n = 22 if k == 0 else 26
        for j in range(n):
            a = math.pi + 2 * math.pi * (j + .5 * k) / n
            d = R["hdir"](np.array([a]))[0]
            base = c + np.array([d[0] * (lm["neck_rx"] * 1.5 + .025 * s + k * .012 * s), d[1] * (lm["neck_ry"] * 1.5 + .025 * s + k * .012 * s), lift * s])
            out = d
            tube_along(piece, body, [base - out * rad * s * .6, base, base + out * rad * s * .6], rad * s * .7, "leather", sides=8, w=w,
                       taper=lambda f: .35 + .65 * math.sin(math.pi * f))
    # Spikes over the shoulders: three per side, rising up and out.
    for side in (1, -1):
        sfx = "l" if side > 0 else "r"
        sh = body.joint(f"upperarm_{sfx}")
        for k, (dx, dy, length) in enumerate(((-.03, 0, .13), (.0, -.04, .095), (.0, .04, .1))):
            b = np.array([sh[0] - side * .035 * s + side * dx * s, sh[1] + dy * s, lm["shoulder_z"] + .055 * s])
            tip = b + np.array([side * .5, dy * 2, 1.0]) / np.linalg.norm([.5, dy * 2, 1]) * length * s
            pts = [b + (tip - b) * f for f in np.linspace(0, 1, 7)]
            tube_along(piece, body, pts, .022 * s, "leather", sides=8, w=body.weights({f"clavicle_{sfx}": .5, "spine_03": .5}), taper=lambda f: (1 - f) ** 1.1 + .02)
    front = top[len(top) // 2]
    C["put"](piece, R["box"](front + np.array([0, -.012, -.025 * s]), (.04 * s, .012, .045 * s), w), "metal", lining=None)
    return piece


def mantle_leaves(body, lm, ctx):
    """A bark-brown mantle covered in overlapping leaf cards, rows of them from the hem to the collar."""
    s = lm["height"] / 1.76
    piece, g = mantle_base(body, lm, ctx, "mantle.leaves", .07, .0, ragged=.03)
    C["binding"](piece, g, "top", .025 * s)
    N = g.shape[1]
    Nn = C["normals"](g)
    rng = np.random.RandomState(53)
    for r in range(0, len(g.P) - 2, 2):
        for c in range(0, N, 4):
            cc = (c + (r % 4) // 2 * 2) % N
            p, n, w = g.P[r, cc], Nn[r, cc], g.W[r, cc]
            down = g.P[max(r - 1, 0), cc] - g.P[r + 1, cc]
            if np.linalg.norm(down) < 1e-6:
                continue
            down /= np.linalg.norm(down)
            sideways = np.cross(n, down)
            along = down + sideways * rng.uniform(-.35, .35)
            leaf(piece, body, p + n * .002, along, n, (.075 + rng.uniform(-.012, .012)) * s, .036 * s, w)
    return piece


def hood(body, lm, ctx):
    """A deep hood rising to a peak that falls back over the crown, open from the brow to the chin, its face edge bound
    and lined, and a capelet over the shoulders."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "hood")

    def low(az):
        front = np.maximum(0, -np.cos(az - math.pi))
        return .28 * front ** 2.2 - .95 * (1 - front ** 2.2)

    grid, centre = C["head_shell"](body, lm, "hood", low, 14, 56, .035 * s, lift=.045 * s)
    front = np.maximum(0, -np.cos(R["ring_angles"](56) - math.pi))
    for r in range(len(grid.P)):
        t = r / (len(grid.P) - 1)
        grid.P[r] += np.array([0, .085 * s, 0]) * t ** 2.5
        # A loose hood: fuller than the head all round, its face edge standing forward of the face to shade it.
        grid.P[r] = centre + (grid.P[r] - centre) * (1.06 + .02 * t)
        grid.P[r, :, 1] -= .06 * s * front ** 1.5 * (1 - t) ** 1.5
        # The hood's lower part rides the neck as well as the head.
        for c in range(grid.shape[1]):
            if grid.P[r, c, 2] < lm["neck_top"] + .02 * s:
                grid.W[r, c] = body.weights({"Head": .4, "neck_01": .6})
    C["put"](piece, grid, "cloth", facings=("bottom",), facing_depth=.045)
    C["binding"](piece, grid, "bottom", .02 * s)
    C["seam"](piece, grid, 0, rows=range(2, len(grid.P) - 1))
    under = np.concatenate([np.array(ctx[n].verts) for n in ("robe",)])
    cape = drape(body, lm, under, lm["neck_top"] - .005 * s, lm["chest"] + .03 * s, lm["chest"] - .03 * s, rows=8, clear=.028, flare=.02 * s, neck_widen=.6)
    C["put"](piece, cape, "cloth", facings=("bottom",), facing_depth=.03)
    C["binding"](piece, cape, "bottom", .02 * s)
    return piece


def cowl(body, lm, ctx):
    """A close cowl over the head and neck with a short capelet, and a leather half-mask over the nose and mouth."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "cowl")

    def low(az):
        front = np.maximum(0, -np.cos(az - math.pi))
        return .3 * front ** 2.4 - .9 * (1 - front ** 2.4)

    grid, centre = C["head_shell"](body, lm, "cowl", low, 13, 56, .02 * s, lift=.012 * s)
    for r in range(len(grid.P)):
        for c in range(grid.shape[1]):
            if grid.P[r, c, 2] < lm["neck_top"] + .02 * s:
                grid.W[r, c] = body.weights({"Head": .4, "neck_01": .6})
    C["put"](piece, grid, "cloth", facings=("bottom",), facing_depth=.03)
    C["binding"](piece, grid, "bottom", .015 * s)
    C["seam"](piece, grid, 0, rows=range(2, len(grid.P) - 1))
    cape = drape(body, lm, np.array(ctx["jerkin"].verts), lm["neck_top"] - .005 * s, lm["chest"] + .05 * s, lm["chest"] + .02 * s, rows=7, clear=.024,
                 flare=.015 * s, neck_widen=.55)
    C["put"](piece, cape, "cloth", facings=("bottom",), facing_depth=.025)
    C["binding"](piece, cape, "bottom", .015 * s)
    # The half-mask: cast onto the face from the nose bridge to under the chin, cheek to cheek.
    head_tris = body.tris[(body.part[body.tris] == "head").all(1)]
    bvh = BVHTree.FromPolygons([Vector(p) for p in body.co], [tuple(t) for t in head_tris], all_triangles=True)
    hv = body.co[body.part == "head"]
    face_y = hv[:, 1].min()
    eyes = lm["head"] + .075 * s
    rows, W = [], []
    w = body.weights({"Head": 1.0})
    for z in np.linspace(eyes - .012 * s, lm["neck_top"] - .012 * s, 10):
        row = []
        for a in np.linspace(-1.35, 1.35, 21):
            d = np.array([math.sin(a), -math.cos(a), 0])
            origin = np.array([0, centre[1], z])
            hit, normal, _, _ = bvh.ray_cast(Vector(origin + d * .3), Vector(-d), .3)
            p = np.array(hit) if hit is not None else origin + d * .08
            row.append(p + d * .007 * s)
        rows.append(row)
        W.append([w] * 21)
    P = R["relax"](np.array(rows), 2, fixed_rows=(), closed=False, strength=.35)
    mask = R["Grid"](P[::-1], np.array(W), np.array([[0, centre[1], r[:, 2].mean()] for r in P[::-1]]), closed=False)
    C["put"](piece, mask, "patch", facings=("bottom", "top"), facing_depth=.006)
    C["binding"](piece, mask, "top", .008 * s, "trim", out=.002)
    C["binding"](piece, mask, "bottom", .008 * s, "trim", out=.002)
    return piece


def circlet_antler(body, lm, ctx):
    """A woven band round the brow with antlers rising from the temples, each with two tines."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "circlet.antler")
    grid, centre = C["head_shell"](body, lm, "circlet", lambda az: np.full(np.shape(az), .2), 14, 56, .006 * s)
    band = R["Grid"](grid.P[:3], grid.W[:3], grid.centres[:3])
    C["put"](piece, band, "trim", facings=("top", "bottom"), facing_depth=.004)
    C["binding"](piece, band, "bottom", .004 * s, "leather", out=.002)
    C["binding"](piece, band, "top", .004 * s, "leather", out=.002)
    w = body.weights({"Head": 1.0})
    for side in (1, -1):
        c = int(round(56 / 2 + side * 56 * .17)) % 56
        base = band.P[1, c] + C["normals"](band)[1, c] * .004
        main = [base + np.array([side * .02 * t, .03 * t ** 1.4, .16 * t]) * s for t in np.linspace(0, 1, 11)]
        tube_along(piece, body, main, .011 * s, "leather", sides=8, w=w, taper=lambda f: 1 - .82 * f)
        for at, d in ((.45, np.array([side * .06, -.035, .05])), (.72, np.array([side * .02, -.045, .055]))):
            b = main[int(at * 10)]
            tine = [b + d * s * t for t in np.linspace(0, 1, 6)]
            tube_along(piece, body, tine, .006 * s, "leather", sides=7, w=w, taper=lambda f: 1 - .8 * f)
    return piece


# --- the Rogue -----------------------------------------------------------------------------------------------------------

def jerkin(body, lm, ctx):
    """A fitted jerkin to the hip with long sleeves: a standing collar, laced up the front through metal eyelets,
    quilted in diamonds over the chest, side and back seams, bound edges."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "jerkin")
    waist = lm["waist"]
    top = R["torso"](body, lm, 64, waist, R["neck_round"](.03 * s, .006 * s, .28), clearance=.011, ease=R["constant"](.004), collar=.022 * s)
    hem = lm["pelvis"] - .11 * s
    folds, _ = R["tube_folds"](10, .02, 29)
    lower = R["skirt"](body, lm, top.P[0], top.W[0], hem, lambda t: .03 * s * t, folds, stride=.95, rows=5, blend=.6, clear=.022)
    C["put"](piece, lower, "cloth", facings=("bottom",), facing_depth=.025)
    C["put"](piece, top, "cloth", facings=("top",), facing_depth=.02)
    C["binding"](piece, lower, "bottom", .02 * s)
    C["binding"](piece, top, "top", .016 * s)
    C["placket"](piece, top, .03 * s, skip_top=2)
    C["eyelets"](piece, top, .034 * s, .003, waist + .03 * s, lm["armpit"] + .02 * s, 6, radius=.0035)
    for col in (0, 16, 48):
        C["seam"](piece, top, col, width=.005)
        C["seam"](piece, lower, col, width=.005)
    # Quilting: seams on the diagonal over the chest and back.
    N = top.shape[1]
    for col in range(4, N, 8):
        if abs(col - N // 2) < 4:
            continue
        C["seam"](piece, top, col, out=.0014, width=.006, rows=range(1, max(2, len(top.P) - 10)))
    for side in (1, -1):
        sl = R["sleeve"](body, lm, side, 16, -.2, 1.94, .011, lambda f: .003 + .006 * R["smooth"](.4, 1.4, f))
        C["put"](piece, sl, "cloth", facings=("top",), facing_depth=.02)
        C["binding"](piece, sl, "top", .025 * s)
        C["seam"](piece, sl, 4 if side > 0 else 12, rows=range(1, len(sl.P) - 2))
    ctx["jerkin"] = piece
    return piece


def wraps_forearm(body, lm, ctx):
    """Two-tone cloth strips wound round each forearm from the wrist to below the elbow over the sleeve, each turn over
    the last, tied off with a knot."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "wraps.forearm")
    ob = over(body, ctx, "jerkin")
    for side in (1, -1):
        base = R["sleeve"](ob, lm, side, 24, 1.12, 1.98, .004, None, rows_per_m=120)
        P, W = base.P, base.W
        rows = len(P)
        turns = 7
        per = (rows - 3) / turns
        for k in range(turns):
            zone = "cloth" if k % 2 == 0 else "trim"
            lo = 1 + per * k
            band, wb = [], []
            for v, lift in ((0, .0005), (.12, .0035 + .0004 * k), (1.0, .0025 + .0004 * k), (1.3, .0004)):
                row, wr = [], []
                for c in range(P.shape[1]):
                    # Slanted: each column a little further along the arm.
                    f = lo + per * (v + .5 * c / P.shape[1])
                    i = int(min(max(f, 0), rows - 1.001))
                    t = f - i
                    p = P[i, c] * (1 - t) + P[i + 1, c] * t
                    o = p - (base.centres[i] * (1 - t) + base.centres[i + 1] * t)
                    o /= max(np.linalg.norm(o), 1e-9)
                    row.append(p + o * lift)
                    wr.append(W[i, c] * (1 - t) + W[i + 1, c] * t)
                band.append(row)
                wb.append(wr)
            g = R["Grid"](np.array(band), np.array(wb), np.array([base.centres[int(lo)]] * 4))
            C["put"](piece, g, zone, lining=None)
        # The knot at the elbow end.
        sfx = "l" if side > 0 else "r"
        p = P[-2, 6] + (P[-2, 6] - base.centres[-2]) / np.linalg.norm(P[-2, 6] - base.centres[-2]) * .006
        C["put"](piece, R["box"](p, (.014 * s, .01, .012 * s), body.weights({f"lowerarm_{sfx}": 1.0}), facing=(0, 0, 1)), "trim", lining=None)
    return piece


def cape_shoulder(body, lm, ctx):
    """A cape over the left shoulder: across the back and down the left side of the chest, its hem torn, edged in trim
    and pinned by a brooch at the front."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "cape.shoulder")
    under = np.concatenate([np.array(ctx[n].verts) for n in ("jerkin", "cuirass")])
    g = drape(body, lm, under, lm["neck_top"] - .02 * s, lm["chest"] - .1 * s, lm["waist"] - .02 * s, cols=40, rows=14, clear=.03, flare=.04 * s,
              arc=(math.radians(-165), math.radians(35)), hem_lift=R["ragged"](61, .04 * s), neck_widen=.4)
    C["put"](piece, g, "cloth", facings=("bottom",), facing_depth=.04)
    tatter(g, "bottom", .03 * s, 67)
    C["binding"](piece, transposed(g, lm["neck_cy"]), "bottom", .018 * s)
    C["binding"](piece, transposed(g, lm["neck_cy"]), "top", .018 * s)
    C["binding"](piece, g, "top", .018 * s)
    front = g.P[-1, -1]
    C["put"](piece, R["box"](front + np.array([0, -.01, -.01 * s]), (.03 * s, .01, .03 * s), g.W[-1, -1]), "metal", lining=None)
    return piece


# --- belts -----------------------------------------------------------------------------------------------------------

def belt_layers(body, ctx):
    return R["Layers"](body, [ctx["robe"], ctx["jerkin"]])


def waist_band(body, lm, layers, z, height, out, cols=64, flare=.003):
    """The resident ``ring_band``, clear of everything under it over its whole height (a broad band would otherwise let a
    bloused robe through between its edges)."""
    s = lm["height"] / 1.76
    angles = R["ring_angles"](cols)
    cy = body.section(z, .03 * s, .5, body.torso_co)[0]
    d = R["hdir"](angles)
    r = np.max([layers.radius(z + dz, cy, angles, .022 * s) for dz in np.linspace(-height / 2 - .015, height / 2 + .006, 9)], 0)
    for _ in range(2):
        r = np.maximum(r, (np.roll(r, 1) + np.roll(r, -1) + r) / 3)
    r = r + out
    # The lower edge stands a little further out (``flare``), so cloth gathered under it never shows through in a stride.
    rows = [np.stack([d[:, 0] * (r + k), cy + d[:, 1] * (r + k), np.full(cols, z + dz)], -1) for dz, k in ((-height / 2, flare), (height / 2, 0.0))]
    W = [[body.nearest(np.array([p[0] * .7, cy + (p[1] - cy) * .7, p[2]]), core=True)[2] for p in rows[0]]] * 2
    return R["Grid"](np.array(rows), np.array(W), np.array([[0, cy, z - height / 2], [0, cy, z + height / 2]])), r, cy


def belt(body, lm, ctx):
    """A leather belt at the waist over a robe or jerkin: a buckle, a strap end hanging from it, studs and a pouch."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "belt")
    layers = belt_layers(body, ctx)
    z = lm["waist"] - .025 * s
    band, r, cy = waist_band(body, lm, layers, z, .036 * s, .004)
    C["put"](piece, band, "leather", facings=("top", "bottom"), facing_depth=.0035)
    N = band.shape[1]
    fr = band.P[:, N // 2].mean(0)
    w = band.W[0, N // 2]
    C["put"](piece, R["box"](fr + np.array([0, -.004, 0]), (.05 * s, .007, .046 * s), w), "metal", lining=None)
    end = np.linspace(fr + np.array([.035 * s, -.006, -.008 * s]), fr + np.array([.04 * s, -.008, -.13 * s]), 6)
    rows = np.array([[p - [.009 * s, 0, 0], p + [.009 * s, 0, 0]] for p in end])
    C["put"](piece, R["Grid"](rows, np.repeat(np.repeat(w[None, None], 6, 0), 2, 1), rows.mean(1) + [0, .05, 0], closed=False), "leather", lining=None)
    tube_along(piece, body, [end[-1] - [.009 * s, .001, 0], end[-1] + [.009 * s, -.001, 0]], .003 * s, "metal", w=w)
    Nn = C["normals"](band)
    for c in range(4, N, 6):
        if abs(c - N // 2) < 5:
            continue
        p, n = band.P[:, c].mean(0), Nn[0, c]
        tube_along(piece, body, [p - n * .001, p + n * .003, p + n * .0035], .0042 * s, "metal", sides=6, w=band.W[0, c], taper=lambda f: 1 - .6 * f ** 2)
    # The pouch at the right hip.
    c = int(N * .36)
    p, n = band.P[0, c], Nn[0, c]
    C["put"](piece, R["box"](p + n * .022 - np.array([0, 0, .055 * s]), (.09 * s, .04, .11 * s), band.W[0, c], facing=-n), "leather", lining=None)
    C["put"](piece, R["box"](p + n * .044 - np.array([0, 0, .025 * s]), (.092 * s, .006, .05 * s), band.W[0, c], facing=-n), "leather", lining=None)
    return piece


def belt_sash(body, lm, ctx):
    """A broad cloth sash wound round the waist, knotted at the left front with two hanging tails ending in fringes."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "belt.sash")
    layers = belt_layers(body, ctx)
    z = lm["waist"] - .02 * s
    band, r, cy = waist_band(body, lm, layers, z, .075 * s, .007, cols=72, flare=.009)
    folds, _ = R["tube_folds"](6, .0, 3)
    C["put"](piece, band, "cloth", facings=("top", "bottom"), facing_depth=.004)
    # Two wound edges (rolled), so it reads as a wrapped band.
    C["binding"](piece, band, "top", .008 * s, "cloth", out=.0025, roll=.003)
    C["binding"](piece, band, "bottom", .008 * s, "cloth", out=.0025, roll=.003)
    N = band.shape[1]
    c = int(N * .62)
    p = band.P[:, c].mean(0)
    n = C["normals"](band)[0, c]
    w = band.W[0, c]
    C["put"](piece, R["box"](p + n * .012, (.06 * s, .03, .055 * s), w, facing=-n), "cloth", lining=None)
    lw = R["skirt_weights"](body, p[0], p[2] - .1, lm["pelvis"] + .02 * s, lm["knee"], .6, lm["hip_x"] * .6)
    side = np.cross([0, 0, 1], n)
    for k, (dx, length) in enumerate(((-.018, .3), (.022, .25))):
        pts = [p + n * (.02 + .01 * t) + side * dx * s - np.array([0, 0, length * s * t]) for t in np.linspace(0, 1, 9)]
        rows = np.array([[q - side * .026 * s * (1 + .2 * t), q + side * .026 * s * (1 + .2 * t)] for q, t in zip(pts, np.linspace(0, 1, 9))])
        W = np.array([[w * (1 - t) + lw * t] * 2 for t in np.linspace(0, 1, 9)])
        g = R["Grid"](rows, W, rows.mean(1) - n * .05, closed=False)
        for flip in (False, True):
            C["put"](piece, R["Grid"](g.P - n * (.0008 if flip else 0), g.W, g.centres, closed=False), "cloth", lining=None, flip=flip)
        # Fringe at the end: short tassels.
        e = rows[-1]
        for f in np.linspace(.05, .95, 7):
            q = e[0] + (e[1] - e[0]) * f
            tube_along(piece, body, [q, q - [0, 0, .035 * s]], .0025 * s, "trim", sides=4, w=lw)
    return piece


def belt_rope(body, lm, ctx):
    """A twisted rope belt round the waist, knotted at the front with two hanging ends finished in knots."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "belt.rope")
    layers = belt_layers(body, ctx)
    z = lm["waist"] - .03 * s
    band, r, cy = waist_band(body, lm, layers, z, .012 * s, .009, cols=64)
    path = band.P.mean(0)
    w_path = band.W[0]
    n = len(path)
    # Two strands twisted round the path.
    for strand in (0, 1):
        pts = []
        for j in range(n * 2):
            t = j / (n * 2)
            k = int(t * n)
            p = path[k % n] * (1 - (t * n - k)) + path[(k + 1) % n] * (t * n - k)
            o = p - np.array([0, cy, p[2]])
            o /= max(np.linalg.norm(o), 1e-9)
            a = t * 2 * math.pi * 45 + strand * math.pi
            pts.append(p + (o * math.cos(a) + np.array([0, 0, 1]) * math.sin(a)) * .0035 * s)
        pts = np.array(pts)
        rings, centres = R["tube"](pts, .0042 * s, 6, closed_path=True)
        W = np.array([[w_path[int(j / 2) % n]] * 6 for j in range(n * 2 + 1)])
        C["put"](piece, R["Grid"](rings, W, centres), "cloth", lining=None)
    front = path[n // 2] + np.array([0, -.012, 0])
    w = w_path[n // 2]
    C["put"](piece, R["box"](front, (.03 * s, .02, .028 * s), w), "trim", lining=None)
    lw = R["skirt_weights"](body, front[0], front[2] - .1, lm["pelvis"] + .02 * s, lm["knee"], .6, lm["hip_x"] * .6)
    for dx, length in ((-.012, .34), (.014, .27)):
        pts = [front + np.array([dx * s, -.004 * math.sin(math.pi * t), -length * s * t]) for t in np.linspace(0, 1, 10)]
        rings, centres = R["tube"](pts, .0055 * s, 6)
        W = np.array([[w * (1 - t) + lw * t] * 6 for t in np.linspace(0, 1, 10)])
        C["put"](piece, R["Grid"](rings, W, centres), "cloth", lining=None)
        knot = pts[-1] + np.array([0, 0, .008 * s])
        tube_along(piece, body, [knot + [0, 0, .01 * s], knot, knot - [0, 0, .012 * s]], .011 * s, "trim", sides=8, w=lw, taper=lambda f: .6 + .4 * math.sin(math.pi * f))
    return piece


# --- headwear for the residents (#928) -------------------------------------------------------------------------------
#
# A farmer's straw hat, the watch's and the outriders' kettle hat and the Ironcrest helm (the crested helm of the knight
# and the Redbrand shield-bearers, after ``equipment.helm.ironcrest``), on the head shell like the other helms and rigid
# on the head. Built after every other piece, so the pieces before them come out exactly as they did.

def outward(edge, centre):
    """Unit directions from the head's axis out through an edge ring's points, level."""
    out = edge - centre
    out[:, 2] = 0
    return out / np.maximum(np.linalg.norm(out, axis=1), 1e-9)[:, None]


def rigid_grid(body, P, centres, closed=True):
    """A grid from rows of points, every point riding the head."""
    P = np.asarray(P, float)
    w = body.weights({"Head": 1.0})
    return R["Grid"](P, np.repeat(np.repeat(w[None, None, :], P.shape[0], 0), P.shape[1], 1), np.asarray(centres, float), closed=closed)


def brim(body, edge, centre, width, drop, rows=6):
    """A brim from a band ring ``edge`` out ``width(f)`` and down ``drop(f)`` (f from the band, 0, to the edge, 1), as
    its rows from the band out."""
    out = outward(edge, centre)
    P = []
    for f in np.linspace(0, 1, rows):
        ring = edge + out * width(f)
        ring[:, 2] -= drop(f)
        P.append(ring)
    return np.array(P)


def sheet(piece, body, P, thickness, top_zone, under_zone, rim_radius, rim_zone):
    """A brim's two faces ``thickness`` apart, joined round the outer edge by a rolled rim."""
    below = P.mean((0, 1)) - np.array([0, 0, .3])
    above = P.mean((0, 1)) + np.array([0, 0, .3])
    C["put"](piece, rigid_grid(body, P, [below] * len(P)), top_zone, lining=None)
    under = P - np.array([0, 0, thickness])
    C["put"](piece, rigid_grid(body, under, [above] * len(P)), under_zone, lining=None)
    edge = (P[-1] + under[-1]) / 2
    tube_along(piece, body, edge, rim_radius, rim_zone, sides=8, w=body.weights({"Head": 1.0}), closed=True)


def hat_straw(body, lm, ctx):
    """A farmer's straw hat: a low crown with a flat, slightly sunken top over a leather band, and a wide brim drooping
    at its edge, bound round it; the plaited straw shows as rows round the crown and brim, a sweatband inside."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "hat.straw")

    def low(az):
        front = np.maximum(0, -np.cos(az - math.pi))
        return .25 * front - .1 * (1 - front)

    shell, centre = C["head_shell"](body, lm, "hat", low, 6, 40, .014 * s)
    edge = shell.P[0]
    head_top = body.co[body.part == "head"][:, 2].max()
    top = head_top + .012 * s
    out = outward(edge, centre)
    # The crown: up from the band, narrowing and rounding over to a flat top that dips a little in the middle.
    rows = []
    for f, scale in ((0, 1.0), (.25, .996), (.5, .978), (.7, .95), (.85, .905), (.95, .84), (1, .76)):
        ring = centre + (edge - centre) * [scale, scale, 0]
        ring[:, 2] = edge[:, 2] + (top - edge[:, 2]) * f
        rows.append(ring)
    for scale, dip in ((.56, .001), (.34, .003), (.14, .004), (.02, .004)):
        ring = centre + (edge - centre) * [scale, scale, 0]
        ring[:, 2] = top - dip * s
        rows.append(ring)
    crown = rigid_grid(body, rows, [centre] * len(rows))
    C["put"](piece, crown, "cloth", lining=None)
    C["facing"](piece, crown, "bottom", .03 * s, "lining")
    # Plaited rows round the crown.
    n = C["normals"](crown)
    w = body.weights({"Head": 1.0})
    for r in (1, 3, 5, 8):
        tube_along(piece, body, crown.P[r] + n[r] * .0006, .0015 * s, "cloth", sides=3, w=w, closed=True)
    # The leather band round the crown's foot.
    band = rigid_grid(body, [edge + out * .0025 + [0, 0, .002 * s], edge + out * .0025 + [0, 0, .03 * s]], [centre] * 2)
    C["put"](piece, band, "leather", facings=("bottom", "top"), facing_depth=.003, lining="leather")
    # The brim: about 9 cm out, the last half drooping 3 cm (a little more behind).
    back = np.maximum(0, np.cos(R["ring_angles"](len(edge)) - math.pi))
    P = brim(body, edge - [0, 0, .002 * s], centre, lambda f: .092 * s * f, lambda f: (.03 + .01 * back) * s * max(0, f - .4) ** 1.5 / .6 ** 1.5, rows=7)
    sheet(piece, body, P, .005 * s, "cloth", "lining", .0042 * s, "trim")
    for r in (2, 4):
        tube_along(piece, body, P[r] + [0, 0, .0006], .0016 * s, "cloth", sides=3, w=w, closed=True)
    return piece


def helm_kettle(body, lm, ctx):
    """A kettle hat: an iron skull with a low ridge from brow to nape over a padded liner, a riveted band round its
    foot and a broad brim sloping down all round to a rolled edge, held by a leather chin strap with a buckle."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "helm.kettle")
    w = body.weights({"Head": 1.0})

    def low(az):
        front = np.maximum(0, -np.cos(az - math.pi))
        return .26 * front + .02 * (1 - front)

    grid, centre = C["head_shell"](body, lm, "kettle", low, 12, 56, .02 * s, lift=.028 * s)
    C["put"](piece, grid, "metal", lining=None)
    C["facing"](piece, grid, "bottom", .025 * s, "lining")
    for col in (0, 28):
        C["seam"](piece, grid, col, out=.0035, width=.014, zone="metal", rows=range(2, len(grid.P) - 1))
    # The band round the skull's foot, folded over its edge, and its rivets.
    C["binding"](piece, grid, "bottom", .024 * s, "metal", out=.003, roll=.004)
    p, _, nrm = C["along"](grid, "bottom", .012 * s)
    for c in range(2, 56, 4):
        q = p[c] + nrm[c] * .003
        tube_along(piece, body, [q - nrm[c] * .001, q + nrm[c] * .0025, q + nrm[c] * .003], .0032 * s, "metal", sides=6, w=w, taper=lambda f: 1 - .7 * f ** 2)
    # The brim: 7 cm out, sloping down 3.5 cm to a rolled edge.
    P = brim(body, grid.P[0] - [0, 0, .004 * s], centre, lambda f: .07 * s * f, lambda f: .036 * s * f ** 1.15, rows=5)
    sheet(piece, body, P, .003 * s, "metal", "metal", .0045 * s, "metal")
    # The chin strap: from under the brim at each temple down the cheeks and under the jaw, with a buckle at the left.
    strap(piece, body, lm, centre, grid.P[0], s)
    return piece


def strap(piece, body, lm, centre, edge, s):
    """A leather chin strap round the jaw from the helm's edge at one temple to the other, and a buckle on it."""
    w = body.weights({"Head": 1.0})
    az = R["ring_angles"](len(edge))
    # From the edge just in front of each ear (75 degrees round from the front, the left first).
    sides = [int(np.argmin(np.abs(az - (2 * math.pi + k * 1.3)))) for k in (1, -1)]
    a, b = edge[sides[0]], edge[sides[1]]
    # Under the jaw, behind the chin's tip (the face's most forward point just above the neck).
    hv = body.co[body.part == "head"]
    mid = hv[(np.abs(hv[:, 0]) < .006) & (hv[:, 2] > lm["neck_top"]) & (hv[:, 2] < lm["neck_top"] + .04 * s)]
    tip = mid[np.argmin(mid[:, 1])]
    chin = np.array([0, tip[1] + .03 * s, tip[2] - .014 * s])
    path = []
    for t in np.linspace(0, 1, 25):
        u = 2 * t if t < .5 else 2 * (1 - t)
        side = a if t < .5 else b
        p = side + (chin - side) * u
        p[1] = side[1] + (chin[1] - side[1]) * u ** 1.6
        path.append(p)
    path = np.array(path)
    fitted = path
    for _ in range(2):
        fitted, _ = R["fit_onto"](body, fitted, .006 * s)
        fitted[0], fitted[-1] = path[0] - [0, 0, .002], path[-1] - [0, 0, .002]
        fitted = R["relax"](fitted[None], 3, fixed_rows=(), closed=False, strength=.4)[0]
    fitted, _ = R["fit_onto"](body, fitted, .006 * s, only_inside=True)
    fitted[0], fitted[-1] = path[0] - [0, 0, .002], path[-1] - [0, 0, .002]
    tube_along(piece, body, fitted, .0035 * s, "leather", sides=6, w=w)
    k = 6
    tangent = fitted[k + 1] - fitted[k - 1]
    tangent /= np.linalg.norm(tangent)
    ring = [fitted[k] + tangent * d for d in (-.008, .008)]
    tube_along(piece, body, ring, .0055 * s, "metal", sides=6, w=w)


def helm_ironcrest(body, lm, ctx):
    """The Ironcrest helm: an iron skull down to the brow, over the ears' tops and to the nape, with a rolled rim, a
    riveted brow band, a nasal bar, and along the crown a ridge holding a horsehair crest from brow to nape, tallest
    over the crown."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "helm.ironcrest")
    w = body.weights({"Head": 1.0})
    cols = 56

    def low(az):
        front = np.maximum(0, -np.cos(az - math.pi)) ** 1.3
        return .3 * front ** 2 - .45 * (1 - front)

    grid, centre = C["head_shell"](body, lm, "ironcrest", low, 14, cols, .017 * s, lift=.025 * s)
    C["put"](piece, grid, "metal", lining=None)
    C["facing"](piece, grid, "bottom", .02, "lining")
    edge = grid.P[0]
    out = edge - centre
    out /= np.maximum(np.linalg.norm(out, axis=1), 1e-9)[:, None]
    tube_along(piece, body, edge + out * .002, .0045 * s, "metal", w=w, closed=True)
    C["binding"](piece, grid, "bottom", .028 * s, "metal", out=.0028, roll=.004)
    p, _, nrm = C["along"](grid, "bottom", .015 * s)
    for c in range(0, cols, 4):
        q = p[c] + nrm[c] * .0028
        tube_along(piece, body, [q - nrm[c] * .001, q + nrm[c] * .0025, q + nrm[c] * .003], .0032 * s, "metal", sides=6, w=w, taper=lambda f: 1 - .7 * f ** 2)
    # The nasal bar: from the brow band down over the bridge of the nose.
    front = cols // 2
    top = edge[front] + out[front] * .002
    bar = np.array([top + np.array([0, 0, -.012 * s * k]) for k in range(-2, 6)])
    fitted, _ = R["fit_onto"](body, bar, .009 * s)
    fitted[:2] = bar[:2]
    fitted = R["relax"](fitted[None], 2, fixed_rows=(), closed=False, strength=.35)[0]
    tube_along(piece, body, fitted, .0055 * s, "metal", sides=6, w=w, taper=lambda f: 1 + .25 * f)
    # The ridge and the crest along the crown: the skull's middle line from the brow band over the top to the nape.
    n = C["normals"](grid)
    rows = range(3, len(grid.P))
    line = [grid.P[r, front] for r in rows] + [grid.P[r, 0] for r in reversed(rows)][1:]
    normal = [n[r, front] for r in rows] + [n[r, 0] for r in reversed(rows)][1:]
    line, normal = np.array(line), np.array(normal)
    t = np.linspace(0, 1, len(line))
    lateral = np.array([1.0, 0, 0])
    ridge, centres = [], []
    for p, nn, f in zip(line, normal, t):
        h = (.006 + .004 * math.sin(math.pi * f)) * s
        ridge.append([p - lateral * .004 * s - nn * .002, p + nn * h - lateral * .004 * s, p + nn * h + lateral * .004 * s, p + lateral * .004 * s - nn * .002])
        centres.append(p + nn * h / 2)
    C["put"](piece, rigid_grid(body, ridge, centres), "metal", lining=None)
    crest, centres = [], []
    theta = np.linspace(0, 2 * math.pi, 12, endpoint=False)
    for p, nn, f in zip(line, normal, t):
        taper = math.sin(math.pi / 2 * f / .15) ** .6 if f < .15 else min(1, (1 - f) / .2) ** .6 if f > .8 else 1.0
        base = p + nn * (.006 + .004 * math.sin(math.pi * f)) * s
        height = (.036 + .022 * math.sin(math.pi * min(1, f * 1.3)) ** 1.5) * s * max(taper, .08)
        half = .026 * s * max(taper, .15)
        crest.append([base + lateral * half * math.cos(a) + nn * (height / 2) * (1 + math.sin(a)) - nn * .002 for a in theta])
        centres.append(base + nn * height / 2)
    C["put"](piece, rigid_grid(body, crest, centres), "trim", lining=None)
    return piece


# --- the leather work apron (#929) -----------------------------------------------------------------------------------
#
# The heavy apron of a tanner or a smith, worn over the commoner shirt, tunics, dress, skirt or vest in place of the
# linen half-apron (``commoner.apron``). Built after every other piece, so the pieces before them come out unchanged.
# Its name sorts after ``belt``: Blender writes the class meshes in name order, and the first one's morph targets are
# laid out first in the keyed composition, so a name before ``belt`` would move the bytes of the belt's (#929).

def commoner_under(body, lm, ctx):
    """The commoner garments a work apron goes over (shirt, tunics, dress, skirt, vest), built as the commoner recipe
    builds them on the same body."""
    under = {"regions": ctx["regions"]}
    for name in ("skirt", "shirt", "tunic_short", "tunic_long", "dress"):
        C[name](body, lm, under)
    return [under[n] for n in ("shirt", "tunic.short", "tunic.long", "dress", "skirt")] + [C["vest"](body, lm, under)]


def front_hull(fan, r):
    """Radii round the front (directions ``fan``) raised to their convex envelope, as a stiff sheet spans hollows."""
    r = np.array(r, float)
    for _ in range(3):
        for j in (1, 2, 3, 5, 8, 13):
            a1, a2, a = fan[:-2 * j], fan[2 * j:], fan[j:-j]
            r1, r2 = r[:-2 * j], r[2 * j:]
            chord = r1 * r2 * np.sin(a2 - a1) / np.maximum(r1 * np.sin(a - a1) + r2 * np.sin(a2 - a), 1e-9)
            r[j:-j] = np.maximum(r[j:-j], chord)
    return r


def stitch(piece, grid, which, dist, s):
    """A line of linen stitching (``trim``) along an open grid's ``which`` edge, ``dist`` metres in, on the cloth's
    surface and riding its weights."""
    p, w, nrm = C["along"](grid, which, dist)
    rings, centres = R["tube"](p + nrm * .0009, .0011 * s, 4)
    C["put"](piece, R["Grid"](rings, np.repeat(w[:, None], 4, 1), centres), "trim", lining=None)


def apron_leather(body, lm, ctx):
    """A heavy leather work apron: a bib over the chest widening at the waist into a straight skirt about the hips'
    width to below the knee, its edges rolled and stitched in linen a little in; a strap round the neck through iron
    rings at the bib's corners, waist straps buckled at the back, and a riveted pocket with a stitched divider."""
    s = lm["height"] / 1.76
    piece = R["Piece"](body, "leather.apron")
    under = commoner_under(body, lm, ctx)
    arm = np.array([bool(ARM_JOINT.match(n)) for n in body.joints])
    # What the apron clears: the body without its arms, and the garments under it without their sleeves.
    core = body.co[body.part != "arms"]
    cloth = np.concatenate([np.array(p.verts)[np.array(p.weights)[:, arm].sum(1) < .3] for p in under])
    top, waist, hip, hem = lm["armpit"] + .045 * s, lm["waist"], lm["pelvis"] + .02 * s, lm["knee"] - .15 * s
    cy = body.section(lm["pelvis"], .03 * s, .5, None)[0]
    cols, rows = 25, 36
    zs = np.linspace(top, hem, rows + 1)
    fan = np.linspace(-1.3, 1.3, 53)
    raw = np.array([front_hull(fan, np.maximum(body.radius_profile(z, cy, fan, .025 * s, core), body.radius_profile(z, cy, fan, .025 * s, cloth))) for z in zs])
    # The half-angle per row: the bib and the skirt each a fixed width across (the skirt's straight sides about the
    # hips' width, never wrapping far round them; its edge smoothed down the rows), the bib cut out diagonally to the
    # skirt at the waist.
    bib_x, skirt_x = lm["shoulder_x"] * .62, lm["hip_x"] * 1.85

    def across(k, x_half, most):
        x = np.sin(fan) * raw[k]
        right = np.where((fan > 0) & (x >= x_half))[0]
        return min(most, float(fan[right[0]])) if len(right) else most

    skirt = np.array([across(k, skirt_x, .95) for k in range(len(zs))])
    for _ in range(6):
        skirt[1:-1] = (skirt[:-2] + 2 * skirt[1:-1] + skirt[2:]) / 4
    half = []
    for k, z in enumerate(zs):
        f = R["smooth"](waist + .015 * s, waist + .11 * s, z)
        half.append(min(skirt[k], across(k, bib_x, skirt[k])) * f + skirt[k] * (1 - f))
    # Hanging: going down, the sheet draws in toward what is under it by at most a gentle slope where it hung above.
    need = raw + .012
    for k in range(1, len(zs)):
        covered = np.abs(fan) <= half[k - 1] + .1
        hung = need[k - 1] - .3 * (zs[k - 1] - zs[k])
        need[k] = np.where(covered, np.maximum(need[k], hung), need[k])
    width = lm["hip_x"] * .7
    P, W, Cs = [], [], []
    for k, z in enumerate(zs):
        angles = np.linspace(-half[k], half[k], cols)
        t = min(1.0, max(0.0, (hip - z) / (hip - hem)))
        r = np.interp(angles, fan, need[k]) + .01 * s * t ** 1.5
        ring = np.stack([np.sin(angles) * r, cy - np.cos(angles) * r, np.full(cols, z)], -1)
        P.append(ring)
        row = []
        # The front follows each thigh more (as ``follow_knees`` has long skirts do), so a knee raised in a run carries
        # the stiff leather forward instead of pushing through it; below the knee a share goes to the shins.
        for p, front in zip(ring, np.cos(angles) ** 2):
            stride, blend = .75 + .2 * front, width * (1 - .45 * front)
            if p[2] > hip:
                w = no_arms(body, body.nearest(np.array([p[0] * .5, cy + (p[1] - cy) * .5, p[2]]), core=True)[2])
                k2 = R["smooth"](hip, hip + .08 * s, p[2])
                w = w * k2 + R["skirt_weights"](body, p[0], hip, hip, hem, stride, blend, .35) * (1 - k2)
            else:
                w = R["skirt_weights"](body, p[0], p[2], hip, hem, stride, blend, .35)
            row.append(w)
        W.append(row)
        Cs.append([0, cy, z])
    g = R["Grid"](np.array(P[::-1]), np.array(W[::-1]), np.array(Cs[::-1]), closed=False)
    n = C["normals"](g)
    # The leather's grain side out and its flesh side in, its thickness behind it, the edges rolled; linen stitching a
    # little in from every edge.
    C["put"](piece, g, "leather", lining=None)
    C["put_facing_out"](piece, g.P - n * .0025, g.W, -n[0], "leather", False, centre=np.array([0, cy, (top + hem) / 2]))
    sides = transposed(g, cy)
    for grid, which in ((g, "bottom"), (g, "top"), (sides, "bottom"), (sides, "top")):
        C["binding"](piece, grid, which, .007 * s, "leather", out=.0016, roll=.0038)
        stitch(piece, grid, which, .014 * s, s)
    # The pocket below the waist, of the same leather, stitched round and down its middle, riveted at its top corners.
    mid = g.P[:, cols // 2, 2]
    r_hi = int(np.argmin(np.abs(mid - (hip - .03 * s))))
    r_lo = int(np.argmin(np.abs(mid - (hip - .19 * s))))
    c0, c1 = cols // 2 - 6, cols // 2 + 6
    C["patch"](piece, g, r_lo, c0, r_hi - r_lo, c1 - c0, zone="leather")
    pocket = R["Grid"](g.P[r_lo:r_hi + 1, c0:c1 + 1] + n[r_lo:r_hi + 1, c0:c1 + 1] * .0025, g.W[r_lo:r_hi + 1, c0:c1 + 1], g.centres[r_lo:r_hi + 1], closed=False)
    stitch(piece, pocket, "bottom", .01 * s, s)
    stitch(piece, transposed(pocket, cy), "bottom", .01 * s, s)
    stitch(piece, transposed(pocket, cy), "top", .01 * s, s)
    line = pocket.P[1:-1, cols // 2 - c0] + n[r_lo + 1:r_hi, cols // 2] * .001
    rings, centres = R["tube"](line, .0011 * s, 4)
    C["put"](piece, R["Grid"](rings, np.repeat(pocket.W[1:-1, cols // 2 - c0][:, None], 4, 1), centres), "trim", lining=None)
    for c in (c0, cols // 2, c1):
        p, nn, w = g.P[r_hi - 1, c], n[r_hi - 1, c], g.W[r_hi - 1, c]
        if c != cols // 2:
            p = p + (g.P[r_hi - 1, cols // 2] - p) * .06
        p = p + nn * .0025
        tube_along(piece, body, [p - nn * .001, p + nn * .004, p + nn * .0045], .0034 * s, "metal", sides=6, w=w, taper=lambda f: 1 - .6 * f ** 2)
    # Iron rings at the bib's corners, and the neck strap through them round the back of the neck.
    ends = []
    for c in (cols - 1, 0):
        a, b, nn = g.P[-1, c], g.P[-2, c], n[-1, c]
        up = (a - b) / np.linalg.norm(a - b)
        across = np.cross(nn, up)
        o = a + up * .013 * s + nn * .002
        ring = [o + (up * math.cos(t) + across * math.sin(t)) * .011 * s for t in np.linspace(0, 2 * math.pi, 16, endpoint=False)]
        tube_along(piece, body, ring, .0024 * s, "metal", sides=6, w=g.W[-1, c], closed=True)
        # A leather tab from the bib's corner round the ring's foot.
        tab = [a - up * .02 * s + nn * .002, a + nn * .003, o - up * .009 * s + nn * .004]
        tube_along(piece, body, tab, .0045 * s, "leather", sides=6, w=g.W[-1, c])
        ends.append(o + up * .011 * s)
    # The strap's path as the resident smith's apron lays it (``resident_clothing.py``): beside the neck's foot, then
    # round behind it.
    lay = R["Layers"](body, under)
    nz = lm["neck_top"] - .015 * s
    path = [ends[0], [lm["neck_rx"] + .035 * s, lm["neck_cy"] - .01, nz], [0, lm["neck_cy"] + lm["neck_ry"] + .03 * s, nz - .01 * s],
            [-lm["neck_rx"] - .035 * s, lm["neck_cy"] - .01, nz], ends[1]]
    strap = R["strap"](body, lm, lay, path, .022 * s, .006, 44)
    start = len(piece.verts)
    C["put"](piece, strap, "leather", lining=None)
    # Its edges rolled, so the strap shows its thickness.
    edges = transposed(strap, lm["neck_cy"])
    C["binding"](piece, edges, "bottom", .006 * s, "leather", out=.0015, roll=.0025)
    C["binding"](piece, edges, "top", .006 * s, "leather", out=.0015, roll=.0025)
    for k in range(start, len(piece.verts)):
        piece.weights[k] = no_arms(body, piece.weights[k])
    # The waist straps: round the clothes under the apron from beneath its sides to an iron buckle at the back, its end
    # hanging from it; riveted through the apron's sides at the waist.
    band, _, _ = waist_band(body, lm, R["Layers"](body, under), waist - .01 * s, .03 * s, .004)
    N = band.shape[1]
    m = int((half[int(np.argmin(np.abs(zs - waist)))] - .12) * N / (2 * math.pi))
    keep = list(range(N // 2 + m, N)) + list(range(0, N // 2 - m + 1))
    ties = R["Grid"](band.P[:, keep], band.W[:, keep], band.centres, closed=False)
    C["put"](piece, ties, "leather", facings=("top", "bottom"), facing_depth=.003, lining="leather")
    r_w = int(np.argmin(np.abs(g.P[:, cols // 2, 2] - (waist - .01 * s))))
    for c, inward in ((0, 1), (cols - 1, -1)):
        p, nn, w = g.P[r_w, c], n[r_w, c], g.W[r_w, c]
        p = p + (g.P[r_w, c + inward] - p) / np.linalg.norm(g.P[r_w, c + inward] - p) * .024 * s
        tube_along(piece, body, [p - nn * .001, p + nn * .004, p + nn * .0045], .004 * s, "metal", sides=6, w=w, taper=lambda f: 1 - .6 * f ** 2)
    bk, w = band.P[:, 0].mean(0), band.W[0, 0]
    C["put"](piece, R["box"](bk + np.array([0, .004, 0]), (.042 * s, .007, .04 * s), w, facing=(0, 1, 0)), "metal", lining=None)
    end = np.linspace(bk + np.array([.03 * s, .006, -.006 * s]), bk + np.array([.034 * s, .008, -.11 * s]), 6)
    rows_ = np.array([[p + [.009 * s, 0, 0], p - [.009 * s, 0, 0]] for p in end])
    C["put"](piece, R["Grid"](rows_, np.repeat(np.repeat(w[None, None], 6, 0), 2, 1), rows_.mean(1) - [0, .05, 0], closed=False), "leather", lining=None)
    return piece


# --- the run ---------------------------------------------------------------------------------------------------------

# The pieces in output order. ``BUILD_ORDER`` builds what others are fitted over first (the robe, jerkin and cuirass).
PIECES = (("plate.helm", plate_helm), ("plate.cuirass", plate_cuirass), ("plate.pauldrons", plate_pauldrons), ("plate.vambraces", plate_vambraces),
          ("plate.gauntlets", plate_gauntlets), ("plate.legs", plate_legs), ("plate.sabatons", plate_sabatons), ("tabard", tabard),
          ("robe", robe), ("robe.tattered", robe_tattered), ("sleeves.bell", sleeves_bell), ("sleeves.fitted", sleeves_fitted),
          ("sleeves.tattered", sleeves_tattered), ("mantle", mantle), ("mantle.tattered", mantle_tattered), ("mantle.leaves", mantle_leaves),
          ("hood", hood), ("cowl", cowl), ("circlet.antler", circlet_antler), ("jerkin", jerkin), ("wraps.forearm", wraps_forearm),
          ("cape.shoulder", cape_shoulder), ("belt", belt), ("belt.sash", belt_sash), ("belt.rope", belt_rope),
          ("hat.straw", hat_straw), ("helm.kettle", helm_kettle), ("helm.ironcrest", helm_ironcrest), ("leather.apron", apron_leather))
FIRST = ("robe", "jerkin", "plate.cuirass")


def build(arm, objects, only=None):
    """Every piece for the figure whose rig is ``arm`` and whose meshes are ``objects`` (world-space rest)."""
    chunks, labels = fit_regions(objects, arm)
    body = C["FitBody"](arm, chunks)
    body.region = labels
    lm = R["landmarks"](body)
    ctx = {"regions": chunks}
    mats = C["zone_materials"]()
    pieces = {}
    order = [n for n in FIRST] + [n for n, _ in PIECES if n not in FIRST]
    builders = dict(PIECES)
    for name in order:
        if only is not None and name not in only and name not in FIRST and not (name == "jerkin"):
            continue
        pieces[name] = builders[name](body, lm, ctx)
        if name == "plate.cuirass":
            ctx["cuirass"] = pieces[name]
    built = [C["to_object"](pieces[name], arm, mats) for name, _ in PIECES if (only is None or name in only) and name in pieces]
    return built, lm


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use(inputs.load_source("resident"), inputs.load_source("commoner"))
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
