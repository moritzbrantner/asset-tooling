"""The settlement fence (docs/settlement-props.md#the-fence, asset-tooling#970): ``settlement.props.fence``, a 2 m bay of
cleft oak post-and-rail that replaces the box-built one.

It adapts the village garden's post-and-rail fence (village_garden.py, #1187) to the settlement props' module: the
garden's swept timber members, weathering tint and oak atlas, cut from Poly Haven's CC0 ``old_planks_02`` photograph.
Built as such a fence is: three split rails mortised into riven posts, and a driven prick post nailed behind their middle.

Frame: the settlement props' (metres, glTF axes, +Y up, origin on the ground at the module's centre). The module runs
from x = -1 to 1 with half a post at each end, both halves of one post cut by the planes x = -1 and x = 1. That post is
the same turned half a turn about +Y, so a bay meets its neighbour in one whole post whether either is turned by 180
degrees or not. Every foot runs ``BURY`` below the ground, so a bay stepped or stood on uneven ground stays rooted.

``mesh`` builds the game mesh on the garden's atlas. ``bake`` builds the same members as a detailed source (worn,
checked sections, nail heads, high_to_low.py's timber relief along each member's own grain) and bakes it onto the game
mesh in object space with its colour, roughness and occlusion (lod_bake.py), on unique UVs in ``TEXCOORD_0``. The source
details one whole post and cuts it, so the two halves carry one surface. Nothing is random: every variation is the
garden's SHA-256 of fixed keys.
"""
import bmesh
import bpy
import numpy as np

HALF = 1.0            # half the module along the run
TOP = 1.14            # the posts' ridge
EAVE = 1.075          # the posts' height at their faces along the run: the two-way cut that sheds rain
BURY = 0.3
MATERIAL = "settlement-fence"
KEY = "settlement-fence"
# The post's section about its axis: two corners (x along the run, z across it), the other two their half turns.
POST = ((-0.067, -0.074), (0.061, -0.067))
RAILS = (0.27, 0.60, 0.94)
RAIL = (0.118, 0.066)        # height, thickness of a split rail
RAIL_Z = 0.016
STAKE = (0.085, 0.05)        # the prick post, behind the rails
STAKE_X, STAKE_Z, STAKE_TOP = 0.05, -0.046, 1.03
# The village's oak is silvered; Greyhaven's fences stand beside the Outpost's darker, browner timber.
TONE = (0.86, 0.74, 0.62)
WEATHERED_END = (0.66, 0.70, 0.76)   # the posts' sawn tops: the atlas's end grain is fresher than an old fence's
DETAIL = {"material": "timber", "seed": 970, "amplitude": 0.004, "edge": 0.01}
MAP_EDGE = 256               # the baked maps: about 8 mm a texel, a pixel of the Greyhaven camera (docs/kit-standard.md)
NORMAL_EDGE = 128            # the relief is finer than that pixel, and the normal map is most of the fence's download


def times(a, b):
    return tuple(x * y for x, y in zip(a, b))


# ---------------------------------------------------------------- the shared post

def outline(source):
    """Half the post's outline, at x <= 0, from the cut at -z round to the cut at +z."""
    a, b = (np.array(corner) for corner in POST)
    z = a[1] + (b[1] - a[1]) * (0 - a[0]) / (b[0] - a[0])
    points = [np.array((0.0, z)), a, -b, np.array((0.0, -z))]
    if not source:
        return points
    worn = [points[0]]
    for before, corner, after in zip(points, points[1:], points[2:]):
        p, q = corner + (before - corner) * 0.2, corner + (after - corner) * 0.2
        worn += [p, (p + q) * 0.25 + corner * 0.5, q, (q + after) / 2 * 0.985]
    return [*worn[:-1], points[-1]]


def post(p, garden, x, side):
    """The post at ``x``: its half ``side`` of the cut (-1: x below the post's axis, 1: above), or whole (0). The two
    halves take the same photograph over the same outline, so they meet without a step in the grain."""
    half = outline(p.source)
    lengths = np.concatenate([[0], np.cumsum([np.linalg.norm(b - a) for a, b in zip(half, half[1:])])])
    key = (KEY, "post")
    cell = garden["oak"](key)
    across, along = garden["TIMBER_METRES"][cell]
    us = [float(u) for u in lengths / max(across, lengths[-1])]
    turned = [-point for point in reversed(half)]  # the half at x >= 0, from the same cut edge
    points = {-1: half, 1: turned, 0: [*half, *reversed(turned[1:-1])]}[side]
    us = us if side else [*us, *reversed(us[1:-1])]
    count = 46 if p.source else 2
    rings = []
    for k in range(count + 1):
        t = k / count
        ring = []
        for j, point in enumerate(points):
            checks = 0.03 * garden["noise1"]((key, "check", j), t, 0.22) if p.source else 0.0  # they wander along the grain
            px, pz = point * (1.03 - 0.09 * t) * (1 + checks)
            head = TOP - (TOP - EAVE) * min(1.0, abs(px) / abs(POST[0][0]))
            ring.append((x + px, -BURY + (head + BURY) * t, pz))
        rings.append(ring)
    ids = [[p.vertex(q) for q in ring] for ring in rings]
    tint = lambda r, j: times(garden["ground_tint"](rings[r][j][1], TOP, key), TONE)
    uv = lambda u, y: garden["timber_uv"](cell, u, (y + BURY) / along)
    count_points = len(points)
    for r in range(count):
        def strip(j, k, us, smooth, outward):
            corners = [(r, j), (r, k), (r + 1, k), (r + 1, j)]
            p.face([ids[a][b] for a, b in corners], [uv(u, rings[a][b][1]) for (a, b), u in zip(corners, (us[0], us[1], us[1], us[0]))],
                   [tint(a, b) for a, b in corners], smooth, outward)
        for j in range(count_points if not side else count_points - 1):
            k = (j + 1) % count_points
            middle = points[j] + points[k]
            strip(j, k, (us[j], us[k]), True, (middle[0], 0.0, middle[1]))
        if side:
            strip(0, count_points - 1, (0.1, 0.9), False, (-side, 0.0, 0.0))
    top = rings[-1]
    def cap(js, outward):
        p.face([ids[-1][j] for j in js], [garden["timber_uv"]("end", 0.5 + (top[j][0] - x) / across, 0.5 + top[j][2] / across) for j in js],
               [times(tint(count, j), WEATHERED_END) for j in js], False, outward)
    if side:
        cap(range(count_points), (side, 1.0, 0.0))
    else:
        last = len(half) - 1
        cap(range(last + 1), (-1.0, 1.0, 0.0))
        cap([*range(last, count_points), 0], (1.0, 1.0, 0.0))


def cut_post(garden, whole, side):
    """The ``side`` half of the detailed ``whole`` post, moved to its end of the bay, the cut closed with sawn oak."""
    data = whole.data.copy()
    obj = bpy.data.objects.new(f"{MATERIAL}-source-post", data)
    whole.users_collection[0].objects.link(obj)
    bm = bmesh.new()
    bm.from_mesh(data)
    cut = bmesh.ops.bisect_plane(bm, geom=[*bm.verts, *bm.edges, *bm.faces], plane_co=(0, 0, 0), plane_no=(-side, 0, 0), clear_outer=True)
    rim = [e for e in cut["geom_cut"] if isinstance(e, bmesh.types.BMEdge)]
    ends = [v for v in {v for e in rim for v in e.verts} if sum(e in rim for e in v.link_edges) == 1]
    rim.append(bm.edges.new(ends))  # the foot is open
    uv, tint = bm.loops.layers.uv.active, bm.loops.layers.float_color["Col"]
    across, along = garden["TIMBER_METRES"]["oak-a"]
    faces = [f for f in bmesh.ops.triangle_fill(bm, edges=rim, use_beauty=True)["geom"] if isinstance(f, bmesh.types.BMFace)]
    for face in faces:
        face.normal_update()
        if face.normal.x * side > 0:
            face.normal_flip()
        face.smooth = False
        for loop in face.loops:
            y, z = loop.vert.co.z, loop.vert.co.y
            loop[uv].uv = garden["timber_uv"]("oak-a", 0.5 + z / across, (y + BURY) / along)
            shade = times(garden["ground_tint"](y, TOP, (KEY, "post")), TONE)
            loop[tint] = (*(garden["C"]["srgb_to_linear"](min(c, 1.0)) for c in shade), 1.0)
    if not faces:
        raise ValueError("the settlement fence's source post was not cut")
    bm.to_mesh(data)
    bm.free()
    obj.location.x = -side * HALF
    return obj


# ---------------------------------------------------------------- the bay between the posts

def split(source):
    """A split rail's section (across, out): a flat cleft face and a round one. The game mesh's few sides run midway
    between the source's chords and its arc, so the bake's rays start outside the source all round."""
    height, depth = RAIL
    sides, swell = (10, 1.0) if source else (5, 1.03)
    arc = [np.pi * k / sides for k in range(1, sides)]
    return [(-height / 2, -depth / 2), (height / 2, -depth / 2),
            *((swell * height / 2 * float(np.cos(a)), depth * (swell * float(np.sin(a)) ** 0.8 - 0.5)) for a in arc)]


def rail(p, garden, y, index):
    """A split rail, its flat side to the back, sagging a little, its ends tapered into the posts' mortises. Returns its
    height at the prick post."""
    key = (KEY, "rail", index)
    between = garden["between"]
    reach, tenon = HALF - 0.025, 0.16
    stops = (0.0, tenon / (2 * reach), 0.36, 0.64, 1 - tenon / (2 * reach), 1.0)  # a ring where each taper starts
    ends = (between(-0.014, 0.014, key, "left"), between(-0.014, 0.014, key, "right"))
    sag = between(0.008, 0.02, key, "sag")
    centres = []
    for i, t in enumerate(stops):
        inner = 0 < i < len(stops) - 1
        centres.append((-reach + 2 * reach * t,
                        y + ends[0] + (ends[1] - ends[0]) * t - sag * 4 * t * (1 - t) + inner * between(-0.009, 0.009, key, "y", i),
                        RAIL_Z + inner * between(-0.005, 0.005, key, "z", i)))
    taper = lambda s: 1.0 - 0.3 * max(0.0, 1 - min(s, 2 * reach - s) / tenon)
    garden["member"](p, centres, split(p.source), garden["oak"](key), key, hint=(0, 0, 1), scale=taper,
                     caps=(None, None), top=TOP)
    return float(np.interp(STAKE_X, [c[0] for c in centres], [c[1] for c in centres]))


def nail(p, garden, x, y):
    """A wrought nail's faceted head on a rail's round face (the source only: the bake carries it)."""
    z, radius = RAIL_Z + RAIL[1] / 2, 0.011
    unit = [(float(np.cos(a)), float(np.sin(a))) for a in np.arange(8) * np.pi / 4]
    foot = [p.vertex((x + radius * c, y + radius * s, z - 0.02)) for c, s in unit]
    rim = [p.vertex((x + radius * c, y + radius * s, z + 0.002)) for c, s in unit]
    crown = p.vertex((x, y, z + 0.007))
    uv, bare = garden["timber_uv"]("iron", 0.5, 0.5), (1.0, 1.0, 1.0)
    for k in range(8):
        n = (k + 1) % 8
        p.face([foot[k], foot[n], rim[n], rim[k]], [uv] * 4, [bare] * 4, True, (unit[k][0] + unit[n][0], unit[k][1] + unit[n][1], 0.0))
        p.face([rim[k], rim[n], crown], [uv] * 3, [bare] * 3, True, (0.0, 0.0, 1.0))


def rails(p, garden):
    start = len(p.tints)
    heights = [rail(p, garden, y, index) for index, y in enumerate(RAILS)]
    p.tints[start:] = [times(tint, TONE) for tint in p.tints[start:]]  # the garden's members carry only its ground tint
    if p.source:
        for y in heights:
            for dx, dy in ((-0.016, 0.014), (0.018, -0.012)):
                nail(p, garden, STAKE_X + dx, y + dy)


def stake(p, garden):
    start, key = len(p.tints), (KEY, "stake")
    lean = garden["between"](-0.012, 0.012, key, "lean")
    garden["member"](p, [(STAKE_X - lean, -BURY, STAKE_Z), (STAKE_X, 0.4, STAKE_Z), (STAKE_X + lean, STAKE_TOP - 0.06, STAKE_Z)],
                     garden["section"]("board", *STAKE, key, p.source), garden["oak"](key), key, hint=(0, 0, 1), caps=(None, "slope"), top=STAKE_TOP)
    p.tints[start:] = [times(tint, TONE) for tint in p.tints[start:]]


# ---------------------------------------------------------------- the game mesh and its bake

def mesh(garden, name, collection, wood):
    """The game mesh, on the garden's timber atlas (``wood`` is the planks photograph)."""
    p = garden["Part"]("fence", 0)
    post(p, garden, -HALF, 1)
    post(p, garden, HALF, -1)
    rails(p, garden)
    stake(p, garden)
    return p.mesh(name, collection, [garden["timber_material"](wood)])


def source(garden, collection, wood, high_to_low):
    """The detailed source's objects and their triangle count: each kind of member detailed along its own grain."""
    objects, triangles = [], 0
    for name, build in (("post", lambda p: post(p, garden, 0.0, 0)), ("rails", lambda p: rails(p, garden)), ("stake", lambda p: stake(p, garden))):
        p = garden["Part"]("fence", "source")
        build(p)
        obj = p.mesh(f"{MATERIAL}-source-{name}", collection, [garden["timber_material"](wood)])
        high_to_low["detail"]([obj], **DETAIL)
        if name == "post":
            objects += [cut_post(garden, obj, side) for side in (1, -1)]
            bpy.data.objects.remove(obj)
        else:
            objects.append(obj)
    for obj in objects:
        triangles += sum(len(face.vertices) - 2 for face in obj.data.polygons)
    bpy.context.view_layer.update()
    return objects, triangles


def bake(garden, game, wood, high_to_low, lod_bake):
    """Bake the source onto the game mesh, in place, as one material; returns the observations."""
    parent, name = game.parent, game.name
    highs, triangles = source(garden, game.users_collection[0], wood, high_to_low)
    low, images, observations = lod_bake["bake_level"]([game], highs, MAP_EDGE, 4, 3, True)
    for obj in highs:
        bpy.data.objects.remove(obj)
    low.parent, low.name, low.data.name = parent, name, name
    material = low.data.materials[0]
    material.name = MATERIAL
    material["normalMapSpace"] = "object"  # glTF has no field for it: exported as the material's extras
    material.use_backface_culling = True
    split_orm = next(n for n in material.node_tree.nodes if n.type == "SEPARATE_COLOR")
    material.node_tree.links.new(split_orm.outputs["Red"], lod_bake["occlusion_socket"](material))
    images["normal"].scale(NORMAL_EDGE, NORMAL_EDGE)
    for kind, image in images.items():
        image.name = f"{MATERIAL}-{kind}"
    return {"source": {**DETAIL, "triangles": triangles}, "bake": {**observations, "normalSize": NORMAL_EDGE}}
