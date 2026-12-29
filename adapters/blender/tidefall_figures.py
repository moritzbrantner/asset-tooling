"""Tidefall's people (docs/tidefall-kit.md): the heroes Vale and Orin and the lane troops, a guard and a crossbowman, each in the
colours of Tide or Ember.

A figure is one low surface along the shared humanoid's joints (docs/humanoid-animations.md), larger in the head, the
hands and what it carries, because the game looks down from 27 m. Straps, seams, rivets, faces and strands are in the
colour and the normal map, baked from ``detail`` shapes that are never shipped. What swings (capes, a scarf, a coat's
tails) hangs on chains of extra joints which the game moves.

``arguments`` are the schema version, ``figure`` (``vale``, ``orin``, ``guard``, ``archer``) and ``team`` (``tide``, ``ember``). The
output has the nodes ``body`` and ``glow`` on one skeleton in a T.
"""
import math

import bpy
import numpy as np

RECIPE = "tidefall-figures-v1"
S = {}
X, Y, Z = np.eye(3)
TEAMS = ("tide", "ember")


def use(shapes):
    S.update(shapes)
    globals().update({name: shapes[name] for name in ("Shape", "v", "unit", "turn", "smooth")})


# ---------------------------------------------------------------- the skeleton

def skeleton(at, chains=(), extra=()):
    """The shared humanoid's names with this figure's joints. ``at`` has the left side; ``chains`` hang from a joint."""
    parents = {
        "root": None, "pelvis": "root", "spine_01": "pelvis", "spine_02": "spine_01", "spine_03": "spine_02", "neck_01": "spine_03", "Head": "neck_01",
        "clavicle_l": "spine_03", "upperarm_l": "clavicle_l", "lowerarm_l": "upperarm_l", "hand_l": "lowerarm_l",
        "thigh_l": "pelvis", "calf_l": "thigh_l", "foot_l": "calf_l", "ball_l": "foot_l",
    }
    places = {name: np.array(p, float) for name, p in at.items()}
    for name in [n for n in parents if n.endswith("_l")]:
        right, up = name[:-1] + "r", parents[name]
        parents[right] = up[:-1] + "r" if up.endswith("_l") else up
        places[right] = places[name] * (-1, 1, 1)
    order = {name: (parents[name], places[name]) for name in parents}
    for parent, name, points in chains:
        for i, p in enumerate(points[:-1]):
            order[f"{name}_{i + 1}"] = (parent if i == 0 else f"{name}_{i}", np.array(p, float), np.array(points[i + 1], float))
    for parent, name, p, tail in extra:
        order[name] = (parent, np.array(p, float), np.array(tail, float))
    ends = {"hand_l": (.10, 0, 0), "hand_r": (-.10, 0, 0), "Head": (0, .25, 0), "ball_l": (0, 0, .08), "ball_r": (0, 0, .08), "root": (0, 0, .2)}
    bones = {}
    for name, (parent, head, *tail) in order.items():
        child = next((c for c, entry in order.items() if entry[0] == name and c in parents), None)
        end = tail[0] if tail else head + ends[name] if name in ends else order[child][1] if child else head + (0, .1, 0)
        bones[name] = (parent, head, end)
    return bones, {name: head for name, (_, head, _) in bones.items()}


def between(a, b, t, *pair):
    """Weights running from one bone to the next."""
    return {pair[0]: 1 - t, pair[1]: t}


# ---------------------------------------------------------------- pieces of a body

def leg(s, J, thigh, knee, shin, cloth, boot, sole, top=0.36, cuff=None, foot=(0.075, 0.30), n=8):
    """A straight, slightly loose trouser leg in a tall plain boot."""
    h, k, a, b = J["thigh_l"], J["calf_l"], J["foot_l"], J["ball_l"]
    s.tube([
        (h + (0, .05, 0), (thigh * .98, thigh * 1.05), {"pelvis": .7, "thigh_l": .3}),
        (h + (k - h) * .3, (thigh, thigh * 1.02), "thigh_l"),
        (k + (h - k) * .16, (knee, knee * 1.06), {"thigh_l": .8, "calf_l": .2}),
        (k, (knee, knee * 1.08), {"thigh_l": .5, "calf_l": .5}),
        (k + (a - k) * .16, (knee * .97, knee), {"thigh_l": .2, "calf_l": .8}),
        (v(k[0], top, k[2] * .5 + a[2] * .5), (shin * 1.02, shin * 1.04), "calf_l"),
    ], cloth, n, side=X, caps=(False, False))
    c = cuff or boot
    y0 = a[1]
    s.tube([
        (v(k[0], top + .055, a[2] * .45), (shin * 1.24, shin * 1.28), "calf_l"),
        (v(k[0], top - .02, a[2] * .5), (shin * 1.26, shin * 1.30), "calf_l"),
        (v(a[0], (top + y0) * .52, a[2] * .9), (shin * 1.04, shin * 1.10), "calf_l"),
        (v(a[0], y0 + .03, a[2] + .005), (shin * .98, shin * 1.06), {"calf_l": .5, "foot_l": .5}),
    ], [c, boot, boot], n, side=X, caps=(True, False))
    w, length = foot
    heel = a[2] - .075
    toe = heel + length
    s.tube([
        (v(a[0], y0 * .52, heel), (w * .78, y0 * .50), "foot_l"),
        (v(a[0], y0 * .66, heel + .03), (w * .92, y0 * .66), "foot_l"),
        (v(a[0], y0 * .60, a[2] + .055), (w * .98, y0 * .60), "foot_l"),
        (v(b[0], y0 * .44, b[2]), (w * 1.12, y0 * .44), {"foot_l": .5, "ball_l": .5}),
        (v(b[0], y0 * .32, toe - .02), (w * .92, y0 * .32), "ball_l"),
        (v(b[0], y0 * .26, toe + .012), (w * .45, y0 * .22), "ball_l"),
    ], boot, n, side=X, square=.35)
    s.box((b[0], .012, (heel + toe) / 2), (w * 2.05, .026, length * .97), sole, {"foot_l": .6, "ball_l": .4})


def fist(s, J, size, paint, side=1):
    """A closed hand round a grip that runs along Z."""
    h = J["hand_l"]
    s.tube([
        (h + (-.02, 0, 0), (size * .72, size * .80), {"lowerarm_l": .3, "hand_l": .7}),
        (h + (size * .55, -.004, 0), (size * .95, size * .98), "hand_l"),
        (h + (size * 1.55, -size * .30, 0), (size * .92, size * 1.02), "hand_l"),
        (h + (size * 2.10, -size * .62, 0), (size * .55, size * .86), "hand_l"),
    ], paint, 8, side=Y, square=.45)
    s.tube([
        (h + (size * .35, -size * .2, size * .85), (size * .34, size * .34), "hand_l"),
        (h + (size * 1.25, -size * .95, size * 1.0), (size * .30, size * .30), "hand_l"),
    ], paint, 5, side=Y)


def grip_of(J, size, hand="hand_l"):
    """Where a haft runs through that hand, and which way: tipped 15 degrees towards the fingers."""
    out = 1 if hand.endswith("_l") else -1
    return J[hand] + (out * size * 1.05, -size * .52, 0), unit(v(out * .25, 0, .97))


def frame_along(up, front):
    """A frame whose Y is ``up`` and whose Z is as near ``front`` as may be."""
    y = unit(up)
    z = unit(np.asarray(front, float) - y * (np.asarray(front, float) @ y))
    return np.stack([np.cross(y, z), y, z], 1)


def face_detail(d, centre, r, skin, look, w="Head"):
    """Eyes, brows and mouth as thin shapes on the front of a head: they are baked, not shipped."""
    cx, cy, cz = centre
    for side in (-1, 1):
        x = side * r[0] * .40
        z = cz + r[2] * .93
        d.placed((cx + x, cy + look.get("eyes", .0), z), turn(Y, side * 17))
        d.ball((0, 0, 0), (r[0] * .235, r[1] * .16, .014), "eye", w, 10, 6)
        d.ball((-side * r[0] * .02, -.004, .008), (r[0] * .125, r[1] * .135, .012), "iris", w, 8, 6)
        d.ball((-side * r[0] * .02, -.002, .014), (r[0] * .06, r[1] * .07, .010), "ink", w, 8, 4)
        d.box((0, r[1] * .155, .010), (r[0] * .52, r[1] * .05, .022), "ink", w, turn(Z, side * 4))
        d.box((side * .004, r[1] * look.get("brow", .33), .012), (r[0] * .60, r[1] * look.get("brows", .10), .028), "hair", w, turn(Z, side * look.get("frown", -10)))
    d.placed()
    d.box((cx, cy - r[1] * .56, cz + r[2] * .86), (r[0] * .42, r[1] * .045, .03), "lip", w)


# ---------------------------------------------------------------- Vale, who hunts from afar

VALE = {
    "tide": dict(coat=0x1f5fae, mantle=0x2f8fd0, lining=0x173a66, trim=0x35e0d2, scarf=0x2ee6d0, trousers=0x465070, fletch=0x8ff6ec, glow=0x7dfff2),
    "ember": dict(coat=0xa32038, mantle=0xd9402c, lining=0x521528, trim=0xffb13d, scarf=0xffa62b, trousers=0x5a3b46, fletch=0xffd58a, glow=0xffb347),
}


def vale(team):
    c = VALE[team]
    S["use_paints"]({
        "coat": (c["coat"], "cloth"), "mantle": (c["mantle"], "cloth"), "mantle.in": (c["lining"], "cloth"), "coat.in": (c["lining"], "cloth"), "trim": (c["trim"], "cloth", dict(edge=.3)),
        "scarf": (c["scarf"], "cloth"), "scarf.in": (c["scarf"], "cloth"), "trousers": (c["trousers"], "cloth"), "leather": (0x8a5a36, "leather"), "dark": (0x4a3330, "leather"),
        "sole": (0x2c2326, "leather"), "glove": (0x6d4630, "leather"), "skin": (0xeab08a, "skin"), "lip": (0xb5644f, "flat"), "hair": (0x9a4a20, "hair"), "eye": (0xffffff, "flat"),
        "iris": (0x2f7f66, "flat"), "ink": (0x2a1a22, "flat"), "gold": (0xf0bd55, "metal"), "bow": (0xe2c48b, "wood"), "bowdark": (0x7a4a2a, "wood"), "fletch": (c["fletch"], "leaf"), "shaft": (0xd8b98a, "wood"),
        "steel": (0xcfe2ea, "metal"),
    }, height=1.5, foot=.8)
    at = {
        "root": (0, 0, 0), "pelvis": (0, 1.00, -.01), "spine_01": (0, 1.10, 0), "spine_02": (0, 1.22, .01), "spine_03": (0, 1.36, .01), "neck_01": (0, 1.585, -.01), "Head": (0, 1.68, .01),
        "clavicle_l": (.045, 1.54, .01), "upperarm_l": (.21, 1.52, -.02), "lowerarm_l": (.48, 1.52, -.025), "hand_l": (.745, 1.52, -.02),
        "thigh_l": (.105, .98, -.01), "calf_l": (.115, .55, .0), "foot_l": (.12, .11, -.035), "ball_l": (.12, .03, .115),
    }
    size = .062
    grip, along = grip_of({"hand_l": v(*at["hand_l"])}, size)
    far = unit(v(.97, 0, -.25))
    tip = [grip + along * side * .92 - far * .16 for side in (-1, 1)]
    nock = grip - far * .20
    right, right_along = grip_of({"hand_r": v(-.745, 1.52, -.02)}, size, "hand_r")
    bones, J = skeleton(at, chains=[
        ("spine_03", "cape", [(0, 1.50, -.17), (0, 1.16, -.25), (0, .82, -.31), (0, .46, -.36)]),
        ("spine_03", "scarf", [(-.10, 1.57, -.13), (-.16, 1.43, -.28), (-.19, 1.24, -.38), (-.20, 1.02, -.44)]),
        ("pelvis", "tail", [(0, .96, -.14), (0, .72, -.21), (0, .46, -.27)]),
    ], extra=[
        ("hand_l", "bow", grip, grip + along * .3), ("bow", "limb_up", grip + along * .34, tip[1]), ("bow", "limb_low", grip - along * .34, tip[0]),
        ("bow", "string", nock, nock - far * .1), ("hand_r", "arrow", right, right + v(.1, 0, 0)),
    ])
    s, d, g = Shape(), Shape(), Shape()
    left, left_d = Shape(), Shape()
    leg(left, J, .098, .080, .066, "trousers", "leather", "sole", top=.43, cuff="dark", foot=(.074, .31))
    # Arms: a sleeve, a bracer and a glove.
    a, b, h = J["upperarm_l"], J["lowerarm_l"], J["hand_l"]
    left.tube([
        (a + (-.05, .0, 0), (.082, .086), {"clavicle_l": .5, "upperarm_l": .5}), (a + (.05, -.002, 0), (.080, .082), "upperarm_l"), (a + (b - a) * .62, (.066, .068), "upperarm_l"),
        (b, (.064, .066), {"upperarm_l": .5, "lowerarm_l": .5}), (b + (.07, 0, 0), (.066, .068), "lowerarm_l"),
    ], "coat", 8, side=Y, caps=(True, False))
    left.tube([(b + (.045, 0, 0), (.074, .076), "lowerarm_l"), (b + (.10, 0, 0), (.072, .073), "lowerarm_l"), (h + (-.02, 0, 0), (.058, .060), {"lowerarm_l": .7, "hand_l": .3})], ["trim", "leather"], 8, side=Y, caps=(True, True))
    fist(left, J, size, "glove")
    for k in range(3):
        left_d.box(b + (.115 + k * .05, .068 - k * .004, 0), (.016, .02, .13), "dark", "lowerarm_l")
    for x in (.02, .045):
        left_d.box(J["hand_l"] + (size * (1 + x * 14), .046 - x * .4, 0), (.006, .03, .13), "dark", "hand_l")
    for z in (-.038, .0, .038):
        left_d.box(J["hand_l"] + (size * 1.5, .02, z), (size * 1.6, .06, .007), "dark", "hand_l", turn(Z, -26))
    left_d.box(v(J["calf_l"][0], .30, J["foot_l"][2] + .075), (.05, .20, .02), "dark", "calf_l")
    left_d.box(v(J["calf_l"][0], .22, -.02), (.19, .030, .19), "dark", "calf_l")
    left_d.box(v(J["calf_l"][0] + .012, .22, .062), (.04, .042, .02), "gold", "calf_l")
    for shape, half in ((s, left), (d, left_d)):
        shape.add(half)
        shape.mirrored(half)
    # Trunk, narrow at the waist.
    s.tube([
        (v(0, .90, -.01), (.170, .135), "pelvis"), (v(0, 1.00, -.005), (.172, .135), "pelvis"), (v(0, 1.12, .005), (.142, .112), {"spine_01": .8, "pelvis": .2}),
        (v(0, 1.26, .012), (.158, .122), "spine_02"), (v(0, 1.40, .012), (.182, .132), "spine_03"), (v(0, 1.52, .0), (.150, .112), "spine_03"), (v(0, 1.60, -.008), (.078, .078), {"spine_03": .5, "neck_01": .5}),
    ], "coat", 12, side=X, caps=(True, False))
    s.tube([(v(0, 1.065, .0), (.166, .132), "spine_01"), (v(0, 1.125, .003), (.158, .126), "spine_01")], "leather", 12, side=X)
    d.box((0, 1.095, .135), (.085, .075, .03), "gold", "spine_01")
    d.box((0, 1.095, .148), (.045, .035, .02), "dark", "spine_01")
    for y in (1.20, 1.29, 1.38):
        d.ball((0, y, .137), .013, "gold", "spine_02", 8, 4)
        d.box((0, y, .130), (.12, .012, .018), "trim", "spine_02")
    # The quiver's strap across the chest.
    d.placed((.0, 1.32, .125), turn(Z, 38))
    d.box((0, 0, 0), (.045, .46, .045), "leather", "spine_03")
    d.placed()
    s.box((.155, 1.03, .06), (.07, .10, .10), "leather", "pelvis", turn(Y, 20), 1.05)
    d.box((.165, 1.055, .095), (.075, .05, .06), "dark", "pelvis", turn(Y, 20))
    # The long coat, open in front: its fronts go with the legs, its tail swings.
    rows, cols = 5, 13
    grid, weights = [], []
    for r in range(rows):
        t = (0, .3, .62, .90, 1)[r]
        y = 1.06 - .66 * t
        line, ws = [], []
        for q in range(cols):
            u = q / (cols - 1)
            angle = math.radians(162 - 324 * u) + math.pi  # from the left front round the back to the right
            lap = 1 - abs(2 * u - 1)  # 0 at the fronts, 1 at the back
            wide, deep = .176 + .140 * t ** .7, .142 + .15 * t ** .7
            line.append(v(-math.sin(angle) * wide, y - .05 * t * lap, math.cos(angle) * deep))
            side = "l" if line[-1][0] > 0 else "r"
            hang = smooth(t * 1.2)
            back = smooth((lap - .45) / .35)
            low = max(0.0, t - .5) * .7
            swing = {"tail_1": hang * back * (1 - t), "tail_2": hang * back * t}
            step = hang * (1 - back) * .72
            ws.append({"pelvis": 1 - hang * back - step, f"thigh_{side}": step * (1 - low), f"calf_{side}": step * low, **swing})
        grid.append(line)
        weights.append(ws)
    s.sheet(grid, "coat", weights, .022, border="trim")
    # Mantle over the shoulders with the cape falling from it.
    rows, cols = 4, 14
    grid, weights = [], []
    for r in range(rows):
        t = r / (rows - 1)
        line, ws = [], []
        for q in range(cols):
            u = q / (cols - 1)
            angle = math.radians(168 - 336 * u) + math.pi
            x, z = -math.sin(angle), math.cos(angle)
            wide, deep = .095 + .215 * t ** .75, .090 + .105 * t ** .75
            drop = 1.615 - .20 * t ** 1.5 - .06 * t * abs(z)
            line.append(v(x * wide, drop, z * deep - .004))
            side = "l" if x > 0 else "r"
            arm = .55 * smooth(t) * abs(x) ** 2
            ws.append({"spine_03": 1 - arm - .2 * (1 - t), "neck_01": .2 * (1 - t), f"upperarm_{side}": arm * .55, f"clavicle_{side}": arm * .45})
        grid.append(line)
        weights.append(ws)
    s.sheet(grid, "mantle", weights, .022, border="trim")
    rows, cols = 7, 5
    grid, weights = [], []
    for r in range(rows):
        t = r / (rows - 1)
        y = 1.55 - 1.12 * t
        line, ws = [], []
        for q in range(cols):
            u = 2 * q / (cols - 1) - 1  # from the figure's left to its right
            wide = .17 + .13 * t
            fork = .16 * t ** 3 * (1 - abs(u))
            line.append(v(-u * wide, y + fork, -.155 - .20 * t - .02 * math.cos(u * 3)))
            k = t * 3
            chain = {"spine_03": max(0, 1 - k * 1.6)}
            for i in range(3):
                chain[f"cape_{i + 1}"] = max(0.0, 1 - abs(k - (i + .5)))
            ws.append(chain)
        grid.append(line)
        weights.append(ws)
    s.sheet(grid, "mantle", weights, .02, border="trim")
    # Head and hood.
    top = v(0, 1.815, .030)
    r = (.128, .150, .132)
    s.ball(top, r, "skin", "Head", 10, 7)
    s.tube([(v(0, 1.56, 0), (.058, .058), "neck_01"), (v(0, 1.72, .012), (.056, .060), "Head")], "skin", 8, side=X, caps=(False, False))
    s.box(top + (0, -.115, .075), (.095, .07, .07), "skin", "Head", taper=1.3, soft=True)
    s.box(top + (0, -.022, .136), (.030, .055, .040), "skin", "Head", taper=.6)
    face_detail(d, top, r, "skin", dict(eyes=.006, frown=-9, brow=.34))
    # Hair falling over the brow and the cheeks.
    for x, y, z, w, tall, lean in ((-.055, .098, .118, .075, .10, 22), (.02, .105, .124, .085, .085, -14), (.082, .075, .098, .055, .13, -24), (-.112, .02, .072, .045, .17, 6), (.115, .01, .066, .045, .17, -6)):
        s.plate([(-w / 2, tall * .5), (w / 2, tall * .5), (w * .36, -tall * .2), (0, -tall * .58), (-w * .32, -tall * .25)], .035, "hair", "Head", turn(Y, x * 420) @ turn(Z, lean) @ turn(X, -16), top + (x, y, z), bevel=.18)
    rows = [  # (height, half width, front, back) of the hood's rim and shell, top to neck
        (2.105, .030, -.100, -.225), (2.065, .105, .060, -.215), (1.985, .160, .135, -.205), (1.870, .182, .150, -.180), (1.745, .172, .130, -.150), (1.640, .140, .100, -.120)]
    grid, weights = [], []
    cols = 13
    for y, wide, front, back in rows:
        line, ws = [], []
        for q in range(cols):
            u = q / (cols - 1)
            angle = math.radians(146 - 292 * u) + math.pi
            x, z = -math.sin(angle), math.cos(angle)
            deep, mid = (front - back) / 2, (front + back) / 2
            line.append(v(x * wide, y - (.02 * max(0, z)), mid + z * deep * 1.12))
            ws.append({"Head": 1.0} if y > 1.70 else {"Head": .55, "neck_01": .45})
        grid.append(line)
        weights.append(ws)
    s.sheet(grid, "mantle", weights, .026, border=None)
    s.tube([(v(0, 2.02, -.10), (.085, .10), "Head"), (v(0, 2.10, -.17), (.070, .075), "Head"), (v(0, 2.13, -.27), (.045, .05), "Head"), (v(0, 2.08, -.37), (.016, .018), "Head")], "mantle", 7, side=X)
    # The hood's edge: a bright band round the face.
    edge = [line[0] for line in grid[1:]][::-1] + [v(0, 2.07, .105)] + [line[-1] for line in grid[1:]]
    s.tube([(p + (0, 0, .004), (.017, .017), "Head" if p[1] > 1.7 else {"Head": .55, "neck_01": .45}) for p in edge], "trim", 5, side=Z, caps=(True, True))
    s.sheet([[v(-.03, 2.105, -.09), v(0, 2.112, -.09), v(.03, 2.105, -.09)], [grid[1][-1], v(0, 2.075, .10), grid[1][0]]], "mantle", [["Head"] * 3] * 2, .02)
    # Feathers at the hood's side.
    for lean, long, paint in ((30, .34, "fletch"), (48, .27, "trim"), (64, .21, "fletch")):
        s.plate([(0, 0), (.036, long * .35), (.030, long * .75), (0, long), (-.026, long * .7), (-.030, long * .3)], .012, paint, "Head", turn(Y, 74) @ turn(Z, lean), (.150, 1.955, -.02), bevel=.2)
    s.ball((.158, 1.955, -.015), .030, "gold", "Head", 7, 4)
    # Scarf: a ring about the neck and an end that flies.
    s.tube([(v(math.sin(t) * .125, 1.625 + .018 * math.cos(t), .012 + math.cos(t) * .118), (.046, .040), {"spine_03": .5, "neck_01": .5}) for t in np.linspace(0, math.tau, 11)], "scarf", 6, side=Y, caps=(False, False))
    chain = [J["scarf_1"], J["scarf_2"], J["scarf_3"], v(-.20, 1.02, -.44)]
    grid = [[p + (-.055 - .012 * i, 0, 0), p + (.0, .0, -.02), p + (.055 + .012 * i, 0, 0)] for i, p in enumerate(chain)]
    s.sheet([row[::-1] for row in grid], "scarf", [[{"scarf_1": 1}] * 3, [{"scarf_1": .5, "scarf_2": .5}] * 3, [{"scarf_2": .5, "scarf_3": .5}] * 3, [{"scarf_3": 1}] * 3], .018, border="trim")
    # Quiver with its arrows, over the right shoulder.
    s.placed((-.06, 1.30, -.235), turn(Z, 24) @ turn(X, -10))
    s.lathe([(.062, -.32), (.070, -.28), (.078, .20), (.088, .21), (.088, .27)], ["dark", "leather", "gold", "gold"], "spine_03", 9)
    for i in range(5):
        t = math.tau * i / 5
        p = v(math.cos(t) * .042, 0, math.sin(t) * .042)
        s.tube([(p + (0, .25, 0), (.010, .010), "spine_03"), (p * 1.3 + (0, .47, 0), (.010, .010), "spine_03")], "shaft", 4, caps=(False, True))
        for spin in (0, 90):
            s.plate([(-.034, .36), (.034, .36), (.040, .46), (.0, .50), (-.040, .46)], .008, "fletch" if i % 2 else "trim", "spine_03", turn(Y, spin + i * 30), p * 1.3)
    s.placed()
    # The bow: a grip, two recurved limbs, bright tips.
    frame = np.stack([np.cross(along, far), along, far], 1)
    s.placed(grip, frame)
    s.tube([(v(0, -.13, -.004), (.030, .024), "bow"), (v(0, 0, 0), (.026, .024), "bow"), (v(0, .13, -.004), (.030, .024), "bow")], "leather", 7, side=X)
    for side, limb in ((1, "limb_up"), (-1, "limb_low")):
        path = [(.12, .0, .032, .024), (.30, .062, .044, .022), (.50, .070, .042, .020), (.70, -.010, .034, .018), (.86, -.125, .026, .016), (.95, -.150, .022, .014), (1.02, -.105, .016, .012)]
        s.tube([(v(0, side * y, z), (w, t), {"bow": 1.0} if y < .2 else {"bow": .5, limb: .5} if y < .4 else {limb: 1.0}) for y, z, w, t in path], ["gold", "bow", "bow", "bow", "bowdark", "gold"], 6, side=X)
    s.placed()
    ends = [grip + frame @ v(0, side * .93, -.158) for side in (1, -1)]
    g.tube([(ends[0], .007, "limb_up"), (nock * 1.0, .007, "string"), (ends[1], .007, "limb_low")], "glow", 4)
    for side, limb in ((1, "limb_up"), (-1, "limb_low")):
        g.placed(grip + frame @ v(0, side * .52, .082), frame)
        g.lathe([(0, -.075), (.024, -.01), (0, .075)], "glow", limb, 5)
    g.placed()
    # The arrow on the string: along the way it flies, the nock at the hand.
    s.placed(J["arrow"], np.stack([Y, X, -Z], 1))
    s.lathe([(.011, 0), (.011, .74)], "shaft", "arrow", 5)
    for spin in (0, 60, 120):
        s.plate([(-.050, .02), (.050, .02), (.046, .16), (0, .21), (-.046, .16)], .008, "fletch", "arrow", turn(Y, spin))
    s.placed()
    g.placed(J["arrow"], np.stack([Y, X, -Z], 1))
    g.lathe([(.0, .70), (.045, .76), (0, .94)], "glow", "arrow", 5)
    g.placed()
    return dict(bones=bones, body=s, detail=d, glow=g, light=c["glow"], size=1024, normal=512, height=2.13)


# ---------------------------------------------------------------- Orin, who fights with a ship's anchor

ORIN = {
    "tide": dict(cloth=0x1f62b4, plate=0x86b4ec, inlay=0x1f86c4, trim=0x35e0d2, cape=0x2a7fd0, lining=0x173a66, fur=0xf3ead8, iron=0x7f93ad, glow=0x7dfff2, wrap=0x2ee6d0),
    "ember": dict(cloth=0xa82238, plate=0xb84a40, inlay=0xe0552c, trim=0xffb13d, cape=0xc92f2f, lining=0x521528, fur=0x4a3a3c, iron=0x5d5562, glow=0xffa53d, wrap=0xff8a2e),
}


def pauldron(s, J, c, radius, bone="upperarm_l"):
    """Three lapping plates over a shoulder."""
    a = J["upperarm_l"]
    for i, (out, up, r, tilt) in enumerate(((.02, .055, 1.0, 14), (.105, .012, .86, 34), (.170, -.045, .70, 52))):
        w = {"clavicle_l": .55 - .2 * i, bone: .45 + .2 * i}
        s.placed(a + (out, up, 0), turn(Z, -tilt))
        s.lathe([(radius * r * 1.10, -.055), (radius * r * 1.13, -.02), (radius * r * .98, .045), (radius * r * .62, .095), (0, .118)], ["trim", "plate", "plate", "plate"], w, 10, squash=.94)
    s.placed()


def anchor(s, d, g, grip, frame, w="weapon"):
    """The anchor, held at its shank: the arms with their flukes are the striking end."""
    s.placed(grip, frame)
    s.tube([(v(0, y, 0), r, w) for y, r in ((-.62, .030), (-.20, .030), (.22, .031), (.62, .036), (.92, .048), (1.04, .060))], ["wood", "wood", "wood", "iron", "iron"], 8, side=X, caps=(True, True))
    # Rope where the hands are, a ring at the end.
    for y0, y1 in ((-.44, -.18), (-.10, .12)):
        s.tube([(v(0, y0, 0), .036, w), (v(0, y1, 0), .036, w)], "rope", 8, side=X)
        for k in range(int((y1 - y0) / .03)):
            d.placed(grip + frame @ v(0, y0 + .018 + k * .03, 0), frame @ turn(Z, 14))
            d.lathe([(.034, -.011), (.042, 0), (.034, .011)], "rope", w, 10, caps=(False, False))
        s.placed(grip, frame)
    ring = [v(math.sin(t) * .075, -.70 - math.cos(t) * .075, 0) for t in np.linspace(0, math.tau, 9)]
    s.tube([(p, .017, w) for p in ring], "gold", 5, side=Z, caps=(False, False))
    # The stock.
    s.tube([(v(x, .52, 0), (r, r * .8), w) for x, r in ((-.23, .022), (-.13, .040), (0, .050), (.13, .040), (.23, .022))], ["gold", "iron", "iron", "gold"], 6, side=Z)
    # The crown and its two arms, curving back towards the hand, with broad flukes.
    s.ball((0, 1.05, 0), (.095, .085, .070), "iron", w, 8, 5)
    for side in (-1, 1):
        path = ((.03, 1.075, .060, .052), (.17, 1.055, .058, .046), (.30, .975, .050, .040), (.395, .855, .040, .034), (.44, .72, .028, .026))
        s.tube([(v(side * x, y, 0), (a, b), w) for x, y, a, b in path], "iron", 6, side=Z)
        blade = [(.31, .80), (.40, .93), (.545, .70), (.475, .575), (.425, .66)]
        s.plate([(side * x, y) for x, y in blade], .085, "edge", w, edge="iron", bevel=.42)
        # Runes that shine along the arms.
        for x, y, lean in ((.135, 1.066, 12), (.265, .998, 40), (.358, .905, 58)):
            for z in (-1, 1):
                g.placed(grip + frame @ v(side * x, y, z * .044), frame @ turn(Z, -side * lean))
                g.box((0, 0, 0), (.062, .020, .014), "glow", w)
    g.placed(grip, frame)
    for z in (-1, 1):
        g.ball((0, 1.05, z * .058), (.040, .040, .022), "glow", w, 6, 4)
    g.placed()
    s.placed()


def orin(team):
    c = ORIN[team]
    S["use_paints"]({
        "cloth": (c["cloth"], "cloth"), "cape": (c["cape"], "cloth"), "cape.in": (c["lining"], "cloth"), "trim": (c["trim"], "metal", dict(sheen=.16)), "plate": (c["plate"], "metal"), "inlay": (c["inlay"], "metal"),
        "fur": (c["fur"], "hair"), "iron": (c["iron"], "metal"), "edge": (0xe6f0f5, "metal"), "wood": (0x8c5a34, "wood"), "rope": (c["wrap"], "leather"), "gold": (0xf0bd55, "metal"),
        "leather": (0x7a4d30, "leather"), "dark": (0x463030, "leather"), "sole": (0x2c2326, "leather"), "skin": (0xdf9f78, "skin"), "lip": (0xa4584a, "flat"), "hair": (0xd9762a, "hair"), "band": (0xf0bd55, "metal"),
        "eye": (0xffffff, "flat"), "iris": (0x3a78b0, "flat"), "ink": (0x2a1a22, "flat"), "trousers": (0x5b4a48, "cloth"), "horn": (0xefe0bd, "wood"),
    }, height=1.5, foot=.8)
    at = {
        "root": (0, 0, 0), "pelvis": (0, .90, -.01), "spine_01": (0, 1.00, 0), "spine_02": (0, 1.12, .01), "spine_03": (0, 1.26, .01), "neck_01": (0, 1.53, .02), "Head": (0, 1.60, .045),
        "clavicle_l": (.06, 1.47, .01), "upperarm_l": (.315, 1.45, -.02), "lowerarm_l": (.595, 1.45, -.025), "hand_l": (.865, 1.45, -.02),
        "thigh_l": (.150, .87, -.01), "calf_l": (.165, .49, .0), "foot_l": (.17, .12, -.035), "ball_l": (.17, .03, .135),
    }
    size = .078
    grip, along = grip_of({"hand_r": v(-.865, 1.45, -.02)}, size, "hand_r")
    bones, J = skeleton(at, chains=[
        ("spine_03", "cape", [(0, 1.46, -.25), (0, 1.12, -.33), (0, .80, -.38), (0, .46, -.42)]),
        ("Head", "beard", [(0, 1.60, .20), (0, 1.42, .27), (0, 1.22, .29)]),
        ("pelvis", "tail", [(0, .86, .19), (0, .62, .25), (0, .38, .27)]),
    ], extra=[("hand_r", "weapon", grip, grip + along * .4)])
    s, d, g, left, left_d = Shape(), Shape(), Shape(), Shape(), Shape()
    leg(left, J, .138, .112, .092, "trousers", "leather", "sole", top=.40, cuff="fur", foot=(.098, .36))
    k = J["calf_l"]
    left.ball(k + (.0, .015, .095), (.082, .095, .055), "plate", {"thigh_l": .4, "calf_l": .6}, 8, 5)
    left.plate([(-.07, .10), (.07, .10), (.078, -.06), (.0, -.16), (-.078, -.06)], .05, "plate", "calf_l", turn(X, 8), (k[0], .295, .078), edge="trim", bevel=.2)
    a, b, h = J["upperarm_l"], J["lowerarm_l"], J["hand_l"]
    left.tube([
        (a + (-.09, -.01, 0), (.130, .135), {"clavicle_l": .7, "spine_03": .3}), (a + (.03, -.005, 0), (.122, .125), {"clavicle_l": .3, "upperarm_l": .7}), (a + (b - a) * .45, (.112, .116), "upperarm_l"),
        (a + (b - a) * .85, (.088, .092), "upperarm_l"), (b + (.0, 0, 0), (.084, .088), {"upperarm_l": .5, "lowerarm_l": .5}), (b + (.06, 0, 0), (.096, .098), "lowerarm_l"),
    ], ["cloth", "skin", "skin", "skin", "skin"], 9, side=Y, caps=(True, False))
    left.tube([(b + (.03, 0, 0), (.108, .110), "lowerarm_l"), (b + (.075, 0, 0), (.118, .118), "lowerarm_l"), (b + (.15, 0, 0), (.104, .106), "lowerarm_l"), (h + (-.015, 0, 0), (.082, .086), {"lowerarm_l": .8, "hand_l": .2})], ["fur", "plate", "plate"], 9, side=Y)
    for x in (.10, .20):
        left_d.placed(b + (x, 0, 0), turn(Z, 90))
        left_d.lathe([(.116 - x * .10, -.012), (.124 - x * .10, 0), (.116 - x * .10, .012)], "trim", "lowerarm_l", 14, caps=(False, False))
    left_d.placed()
    left_d.placed(a + (.15, 0, 0), turn(Z, 90))
    left_d.lathe([(.112, -.014), (.120, 0), (.112, .014)], "gold", "upperarm_l", 14, caps=(False, False))
    left_d.placed()
    fist(left, J, size, "leather")
    for z in (-.048, .0, .048):
        left_d.box(J["hand_l"] + (size * 1.5, .024, z), (size * 1.6, .07, .008), "dark", "hand_l", turn(Z, -26))
    pauldron(left, J, c, .150)
    for x, y, z in ((.02, .135, .10), (.02, .135, -.10), (.02, .165, 0)):
        left_d.ball(J["upperarm_l"] + (x, y, z), .017, "gold", "clavicle_l", 7, 4)
    for shape, half in ((s, left), (d, left_d)):
        shape.add(half)
        shape.mirrored(half)
    # A barrel of a trunk in a breastplate.
    s.tube([
        (v(0, .80, -.01), (.225, .190), "pelvis"), (v(0, .92, .0), (.232, .195), "pelvis"), (v(0, 1.04, .012), (.232, .200), {"spine_01": .8, "pelvis": .2}),
        (v(0, 1.18, .015), (.262, .215), "spine_02"), (v(0, 1.34, .012), (.292, .222), "spine_03"), (v(0, 1.48, .0), (.235, .180), "spine_03"), (v(0, 1.57, .01), (.110, .110), {"spine_03": .5, "neck_01": .5}),
    ], ["cloth", "cloth", "plate", "plate", "plate", "cloth"], 14, side=X, caps=(True, False))
    s.tube([(v(0, .925, .0), (.250, .214), "spine_01"), (v(0, 1.015, .008), (.246, .212), "spine_01")], "leather", 14, side=X)
    s.placed((0, .97, .218), turn(X, 90))
    s.lathe([(.082, -.02), (.082, .010), (.050, .030)], ["trim", "gold"], "spine_01", 8)
    s.placed()
    g.ball((0, .97, .250), (.034, .034, .016), "glow", "spine_01", 6, 4)
    d.plate([(-.035, .0), (.035, .0), (.018, .34), (-.018, .34)], .06, "trim", "spine_02", None, (0, 1.07, .215))
    for side in (-1, 1):
        d.plate([(side * .06, 1.10), (side * .20, 1.16), (side * .17, 1.36), (side * .07, 1.42)], .10, "inlay", "spine_02", None, (0, 0, .195))
        for y in (1.10, 1.24, 1.38):
            d.ball((side * .225, y, .125), .016, "gold", "spine_02", 7, 4)
    # Tassets over the thighs and a long cloth in front and behind.
    for side, who in ((1, "l"), (-1, "r")):
        for z, deep in ((.115, 24), (-.105, 156)):
            w = {"pelvis": .45, f"thigh_{who}": .55}
            s.plate([(-.10, .11), (.10, .11), (.115, -.10), (.0, -.16), (-.115, -.10)], .035, "plate", w, turn(Y, side * (52 if z > 0 else 128)) @ turn(X, -14), (side * .205, .80, z), edge="trim", bevel=.16)
    grid = [[v(x * (1 + .25 * t), .92 - .56 * t, .205 + .055 * t ** .6) for x in (-.105, 0, .105)] for t in (0, .33, .66, .9, 1)]
    grid[-1][1] = grid[-1][1] - (0, .07, 0)
    s.sheet(grid, "cloth", [[{"pelvis": 1 - min(1, t * 2), "tail_1": max(0, 1 - abs(t * 2 - 1)), "tail_2": max(0, t * 2 - 1)}] * 3 for t in (0, .33, .66, .9, 1)], .025, border="trim")
    # Fur collar and a heavy cape.
    s.tube([(v(math.sin(t) * .235, 1.515 + .02 * math.cos(t) - .03 * abs(math.sin(t)), -.005 + math.cos(t) * .165), (.072, .066), "spine_03") for t in np.linspace(.62, math.tau - .62, 12)], "fur", 7, side=Y)
    for i, t in enumerate(np.linspace(.7, math.tau - .7, 26)):
        d.placed(v(math.sin(t) * .245, 1.50 + .02 * math.cos(t) - .03 * abs(math.sin(t)), math.cos(t) * .172), turn(Y, math.degrees(t)) @ turn(X, 96 + (i % 3) * 16))
        d.lathe([(.034, -.02), (.026, .05), (0, .10)], "fur", "spine_03", 5)
    d.placed()
    rows, cols = (0, .22, .45, .70, .92, 1), 7
    grid, weights = [], []
    for t in rows:
        line, ws = [], []
        for q in range(cols):
            u = 2 * q / (cols - 1) - 1
            line.append(v(-u * (.25 + .09 * t), 1.52 - 1.08 * t - .05 * t * (q % 2) * (t > .95), -.185 - .205 * t ** .8 + .055 * u * u))
            k3 = t * 3
            ws.append({"spine_03": max(0, 1 - k3 * 1.6), **{f"cape_{i + 1}": max(0.0, 1 - abs(k3 - (i + .5))) for i in range(3)}})
        grid.append(line)
        weights.append(ws)
    weights[-1] = [{"cape_3": 1.0}] * cols
    s.sheet(grid, "cape", weights, .028, border="trim")
    # Head: a face over a great braided beard, under a horned helm.
    top = v(0, 1.735, .070)
    r = (.142, .155, .142)
    s.ball(top, r, "skin", "Head", 10, 7)
    s.tube([(v(0, 1.50, .02), (.085, .085), "neck_01"), (v(0, 1.64, .05), (.090, .090), "Head")], "skin", 8, side=X, caps=(False, False))
    s.ball(top + (0, -.022, .150), (.034, .040, .036), "skin", "Head", 7, 5)
    face_detail(d, top + (0, .012, 0), r, "skin", dict(eyes=.004, frown=-17, brow=.30, brows=.16))
    beard = [(1.735, .150, .062, .080), (1.665, .158, .130, .085), (1.585, .140, .180, .088), (1.49, .108, .215, .076), (1.39, .078, .245, .062), (1.29, .052, .268, .046), (1.21, .018, .275, .018)]
    s.tube([(v(0, y, z), (wide, deep), {"Head": 1.0} if y > 1.56 else {"beard_1": 1.0} if y > 1.42 else {"beard_2": 1.0}) for y, wide, z, deep in beard], ["hair", "hair", "hair", "hair", "band", "hair"], 9, side=X, caps=(True, True))
    for side in (-1, 1):
        s.tube([(top + (side * .02, -.062, .150), (.028, .026), "Head"), (top + (side * .095, -.090, .128), (.030, .026), "Head"), (top + (side * .160, -.150, .085), (.012, .012), "Head")], "hair", 6, side=Y)
        s.tube([(v(side * .125, 1.66, .075), (.040, .036), "Head"), (v(side * .150, 1.52, .110), (.036, .034), {"Head": .5, "beard_1": .5}), (v(side * .140, 1.40, .140), (.022, .020), "beard_1"), (v(side * .138, 1.34, .145), (.010, .010), "beard_1")], ["hair", "hair", "band"], 6, side=X)
    s.placed(top + (0, .050, -.010))
    s.lathe([(.166, -.030), (.170, .020), (.160, .085), (.118, .150), (.052, .188), (0, .196)], ["trim", "plate", "plate", "plate", "trim"], "Head", 12)
    s.placed()
    s.tube([(top + (0, .065, .160), (.026, .018), "Head"), (top + (0, -.005, .170), (.020, .016), "Head")], "trim", 6, side=X)
    s.tube([(top + (0, .080, .150), (.022, .020), "Head"), (top + (0, .200, .100), (.024, .022), "Head"), (top + (0, .255, -.010), (.024, .022), "Head"), (top + (0, .200, -.120), (.022, .020), "Head"), (top + (0, .060, -.175), (.018, .018), "Head")], "trim", 6, side=X)
    s.tube([(top + (0, -.02, -.10), (.152, .085), "Head"), (top + (0, -.17, -.10), (.170, .075), {"Head": .5, "neck_01": .5})], "plate", 9, side=X)
    for side in (-1, 1):
        s.placed(top + (side * .150, .085, .0), turn(Z, -side * 78))
        s.lathe([(.066, -.02), (.062, .035), (.050, .045)], "gold", "Head", 8)
        s.placed()
        horn = ((.185, .100, .0, .050), (.285, .125, .015, .046), (.360, .205, .035, .038), (.385, .310, .055, .027), (.355, .405, .070, .012), (.335, .440, .075, .003))
        s.tube([(top + (side * x, y, z), rr, "Head") for x, y, z, rr in horn], ["horn", "horn", "horn", "horn", "horn"], 7, side=Z)
        for x, y, z, rr in horn[1:4]:
            d.ball(top + (side * x, y, z), (rr * .5, rr * 1.12, rr * 1.12), "dark", "Head", 8, 5)
    frame = np.stack([np.cross(along, X), along, X], 1)
    frame[:, 2] = unit(X - along * (X @ along))
    frame[:, 0] = np.cross(frame[:, 1], frame[:, 2])
    anchor(s, d, g, grip, frame)
    return dict(bones=bones, body=s, detail=d, glow=g, light=c["glow"], size=1024, normal=512, height=2.02)


# ---------------------------------------------------------------- the lane troops

TROOPS = {
    "tide": dict(cloth=0x2468b8, light=0x3f9fe0, trim=0x35e0d2, plate=0x86b8f0, dark=0x24406a, skin=0xe8ad88),
    "ember": dict(cloth=0xb3263a, light=0xe0452f, trim=0xffb13d, plate=0xc4463a, dark=0x4f1a2c, skin=0xc98a66),
}


def troop_paints(c):
    S["use_paints"]({
        "cloth": (c["cloth"], "cloth"), "light": (c["light"], "cloth"), "light.in": (c["dark"], "cloth"), "trim": (c["trim"], "metal", dict(sheen=.16)), "plate": (c["plate"], "metal"), "dark": (c["dark"], "leather"),
        "leather": (0x7d5033, "leather"), "sole": (0x2c2326, "leather"), "skin": (c["skin"], "skin"), "lip": (0x9a5546, "flat"), "hair": (0x4a2c20, "hair"), "eye": (0xffffff, "flat"), "iris": (0x3b2a2a, "flat"), "ink": (0x2a1a22, "flat"),
        "steel": (0xe6f0f5, "metal"), "wood": (0xa06a3c, "wood"), "gold": (0xf0bd55, "metal"), "shade": (0x1c1a2c, "flat"), "lit": (c["trim"], "flat"),
    }, height=1.0, foot=.82, crease=.22)


TROOP_JOINTS = {
    "root": (0, 0, 0), "pelvis": (0, .52, -.005), "spine_01": (0, .58, 0), "spine_02": (0, .65, .005), "spine_03": (0, .73, .005), "neck_01": (0, .885, .0), "Head": (0, .92, .01),
    "clavicle_l": (.03, .85, .0), "upperarm_l": (.165, .84, -.01), "lowerarm_l": (.325, .84, -.012), "hand_l": (.48, .84, -.01),
    "thigh_l": (.082, .50, -.005), "calf_l": (.088, .28, .0), "foot_l": (.09, .075, -.02), "ball_l": (.09, .02, .085),
}


def troop_body(s, J, size, sleeve, glove):
    half = Shape()
    leg(half, J, .080, .066, .056, "dark", "leather", "sole", top=.215, foot=(.062, .23), n=6)
    a, b, h = J["upperarm_l"], J["lowerarm_l"], J["hand_l"]
    half.tube([(a + (-.045, 0, 0), (.070, .072), {"clavicle_l": .7, "spine_03": .3}), (a + (.05, 0, 0), (.066, .068), "upperarm_l"), (b, (.056, .058), {"upperarm_l": .5, "lowerarm_l": .5}), (h + (.012, 0, 0), (.054, .056), "lowerarm_l")], [sleeve, sleeve, glove], 6, side=Y, caps=(False, False))
    fist(half, J, size, glove)
    s.add(half)
    s.mirrored(half)
    s.tube([
        (v(0, .44, 0), (.150, .130), "pelvis"), (v(0, .53, 0), (.142, .120), "pelvis"), (v(0, .62, .004), (.138, .116), "spine_01"),
        (v(0, .74, .006), (.160, .126), "spine_03"), (v(0, .84, .0), (.130, .104), "spine_03"), (v(0, .90, .0), (.070, .068), "neck_01"),
    ], ["cloth", "cloth", "cloth", "cloth", "cloth"], 9, side=X, caps=(True, False))
    # A tabard to the knees.
    grid = [[v(x * (1 + .35 * t), .56 - .27 * t - (.03 if x == 0 and t == 1 else 0), .128 + .045 * t) for x in (-.085, 0, .085)] for t in (0, .5, .82, 1)]
    ws = [[{"pelvis": 1 - .5 * t, "thigh_r": .5 * t}, {"pelvis": 1.0 - .4 * t, "thigh_l": .2 * t, "thigh_r": .2 * t}, {"pelvis": 1 - .5 * t, "thigh_l": .5 * t}] for t in (0, .5, .82, 1)]
    s.sheet(grid, "light", ws, .016, border="trim")
    s.sheet([[p * (-1, 1, -1) for p in row] for row in grid], "light", [[w[2], w[1], w[0]] for w in ws], .016, border="trim")
    s.tube([(v(0, .545, 0), (.156, .134), "pelvis"), (v(0, .600, 0), (.152, .130), "pelvis")], "leather", 9, side=X)


def guard(team):
    c = TROOPS[team]
    troop_paints(c)
    size = .056
    right, right_along = grip_of({"hand_r": v(-.48, .84, -.01)}, size, "hand_r")
    left, _ = grip_of({"hand_l": v(.48, .84, -.01)}, size)
    bones, J = skeleton(TROOP_JOINTS, extra=[("hand_r", "weapon", right, right + right_along * .3), ("lowerarm_l", "shield", left + (-.05, .06, 0), left + (-.05, .16, 0))])
    s, d = Shape(), Shape()
    troop_body(s, J, size, "cloth", "plate")
    s.tube([(v(0, .63, .004), (.150, .128), "spine_02"), (v(0, .745, .008), (.176, .142), "spine_03"), (v(0, .845, .0), (.140, .114), "spine_03")], "plate", 9, side=X)
    d.plate([(-.026, .67), (.026, .67), (.040, .76), (0, .81), (-.040, .76)], .036, "trim", "spine_03", None, (0, 0, .134))
    for side, who in ((1, "l"), (-1, "r")):
        s.placed(J["upperarm_l"] * (side, 1, 1) + (side * .02, .03, 0), turn(Z, -side * 26))
        s.lathe([(.098, -.035), (.092, .02), (.055, .062), (0, .076)], ["trim", "plate", "plate"], {f"clavicle_{who}": .5, f"upperarm_{who}": .5}, 7)
        s.placed()
    # A great helm: eyes in a dark slot, and the team's crest.
    top = v(0, 1.075, .015)
    s.placed(top)
    s.lathe([(.120, -.165), (.158, -.120), (.166, .02), (.142, .100), (.082, .150), (0, .166)], ["trim", "plate", "plate", "plate", "plate"], "Head", 10)
    s.placed()
    for t in np.linspace(-46, 46, 9):
        d.box(top + turn(Y, t) @ v(0, -.005, .162), (.034, .056, .022), "shade", "Head", turn(Y, t))
    d.box(top + (0, -.080, .160), (.034, .115, .022), "shade", "Head", turn(X, -4))
    for side in (-1, 1):
        d.ball(top + (side * .062, -.004, .163), (.030, .021, .012), "lit", "Head", 8, 4)
    d.placed(top + (0, .034, 0))
    d.lathe([(.168, -.012), (.176, 0), (.166, .014)], "trim", "Head", 16, caps=(False, False))
    d.placed()
    if team == "tide":
        # A fin from the brow to the nape.
        s.plate([(.13, .10), (.155, .17), (.10, .265), (.02, .235), (-.05, .285), (-.10, .215), (-.18, .215), (-.185, .10), (-.17, -.02), (-.08, .10), (.04, .145)], .035, "light", "Head", turn(Y, -90), top, edge="trim", bevel=.14)
    else:
        for side in (-1, 1):
            horn = ((.13, .055, .0, .046), (.215, .085, .0, .040), (.262, .165, .01, .028), (.262, .255, .02, .006))
            s.tube([(top + (side * x, y, z), rr, "Head") for x, y, z, rr in horn], ["leather", "light", "light"], 6, side=Z)
        s.plate([(-.03, .0), (.03, .0), (.024, .10), (0, .19), (-.024, .10)], .03, "light", "Head", None, top + (0, .135, .0), edge="trim", bevel=.2)
    # A broad short sword.
    frame = frame_along(right_along, X)
    s.placed(right, frame)
    s.tube([(v(0, -.10, 0), .020, "weapon"), (v(0, .09, 0), .020, "weapon")], "leather", 5, side=X)
    s.ball((0, -.115, 0), .030, "gold", "weapon", 6, 4)
    s.box((0, .105, 0), (.050, .034, .165), "gold", "weapon")
    s.plate([(-.045, .12), (.045, .12), (.052, .42), (.0, .56), (-.052, .42)], .034, "steel", "weapon", turn(Y, 90), bevel=.45)
    s.placed()
    # The shield on the forearm, outwards from its back.
    face = frame_along(Z, Y)
    s.placed(left + (-.06, .085, .02), face)
    if team == "tide":
        outline = [(math.sin(t) * .225, math.cos(t) * .27 + .02) for t in np.linspace(0, math.tau, 12, endpoint=False)]
    else:
        outline = [(0, .33), (.10, .24), (.235, .27), (.215, .02), (.12, -.20), (0, -.33), (-.12, -.20), (-.215, .02), (-.235, .27), (-.10, .24)]
    s.plate(outline, .055, "light", "shield", edge="trim", bevel=.10)
    s.ball((0, .01, .03), (.062, .062, .045), "gold", "shield", 7, 4)
    s.placed()
    d.placed(left + (-.06, .085, .02), face)
    if team == "tide":
        for k in (-1, 0, 1):
            d.tube([(v(-.17 + .057 * i, k * .11 + .02 + .028 * math.sin(i * 1.9), .028), (.016, .014), "shield") for i in range(7)], "trim", 5, side=Z)
    else:
        for side in (-1, 1):
            d.plate([(side * .015, -.24), (side * .05, -.24), (side * .15, .18), (side * .115, .18)], .07, "trim", "shield")
    d.placed()
    return dict(bones=bones, body=s, detail=d, glow=Shape(), light=None, size=512, normal=256, height=1.30)


def archer(team):
    c = TROOPS[team]
    troop_paints(c)
    size = .054
    right, right_along = grip_of({"hand_r": v(-.48, .84, -.01)}, size, "hand_r")
    bones, J = skeleton(TROOP_JOINTS, extra=[("hand_r", "weapon", right, right + v(-.2, 0, 0))])
    s, d = Shape(), Shape()
    troop_body(s, J, size, "light", "leather")
    # A short cape round the shoulders and a pointed hood with a face in its shade.
    rows = ((.905, .075, .070), (.850, .165, .125), (.755, .214, .164), (.728, .222, .172))
    grid, ws = [], []
    for y, wide, deep in rows:
        line, w = [], []
        for q in range(11):
            t = math.radians(165 - 330 * q / 10) + math.pi
            x, z = -math.sin(t), math.cos(t)
            line.append(v(x * wide, y - .03 * abs(z) * (y < .8), z * deep))
            side = "l" if x > 0 else "r"
            arm = .5 * abs(x) * (y < .9)
            w.append({"spine_03": 1 - arm, f"upperarm_{side}": arm})
        grid.append(line)
        ws.append(w)
    s.sheet(grid, "cloth", ws, .016, border="trim")
    top = v(0, 1.045, .02)
    s.ball(top, (.112, .125, .115), "skin", "Head", 8, 6)
    face_detail(d, top + (0, .005, 0), (.112, .125, .115), "skin", dict(eyes=.0, frown=-8, brow=.36))
    rows = ((1.255, .035, -.030, -.150), (1.205, .100, .075, -.150), (1.115, .148, .128, -.140), (1.010, .152, .128, -.115), (.925, .115, .092, -.085))
    grid, ws = [], []
    for y, wide, front, back in rows:
        line = []
        for q in range(9):
            t = math.radians(143 - 286 * q / 8) + math.pi
            line.append(v(-math.sin(t) * wide, y, (front + back) / 2 + math.cos(t) * (front - back) / 2 * 1.12))
        grid.append(line)
        ws.append([{"Head": 1.0}] * 9)
    s.sheet(grid, "cloth", ws, .020)
    s.sheet([[v(-.034, 1.255, -.035), v(0, 1.262, -.035), v(.034, 1.255, -.035)], [grid[1][-1], v(0, 1.212, .105), grid[1][0]]], "cloth", [["Head"] * 3] * 2, .018)
    edge = [line[0] for line in grid[1:]][::-1] + [v(0, 1.208, .108)] + [line[-1] for line in grid[1:]]
    s.tube([(p + (0, 0, .004), .016, "Head") for p in edge], "trim", 5, side=Z)
    if team == "tide":
        s.tube([(v(0, 1.20, -.06), (.075, .080), "Head"), (v(0, 1.27, -.13), (.050, .055), "Head"), (v(0, 1.25, -.25), (.030, .034), "Head"), (v(0, 1.17, -.32), (.008, .008), "Head")], ["cloth", "cloth", "light"], 6, side=X)
        for side in (-1, 1):
            s.plate([(0, -.05), (.10, .02), (.16, .13), (.05, .10), (0, .07)], .018, "light", "Head", turn(Y, -side * 90 + side * 24) if side > 0 else turn(Y, 66), top + (side * .145, .02, -.03), edge="trim", bevel=.12)
    else:
        s.tube([(v(0, 1.20, -.05), (.080, .085), "Head"), (v(0, 1.31, -.09), (.052, .056), "Head"), (v(0, 1.42, -.10), (.026, .028), "Head"), (v(0, 1.50, -.075), (.005, .005), "Head")], ["cloth", "light", "light"], 6, side=X)
    # Bolts on the back.
    s.placed((.05, .70, -.165), turn(Z, -18) @ turn(X, -8))
    s.box((0, 0, 0), (.115, .25, .075), "leather", "spine_03", taper=1.15)
    for i in range(3):
        s.box(((i - 1) * .034, .165, 0), (.020, .09, .045), "trim" if i % 2 else "light", "spine_03")
    s.placed()
    # The crossbow in the right hand: its stock runs on from the hand.
    out = unit(v(-.97, 0, -.25))
    lift = np.cross(right_along, out)
    frame = np.stack([right_along, out, np.cross(right_along, out)], 1)
    s.placed(right, frame)
    s.tube([(v(.06, -.20, 0), (.030, .042), "weapon"), (v(.055, .0, 0), (.026, .032), "weapon"), (v(.055, .34, 0), (.024, .030), "weapon")], "wood", 6, side=X, square=.3)
    bend = [(-.27, .20), (-.20, .285), (-.09, .325), (0, .335), (.09, .325), (.20, .285), (.27, .20)]
    s.tube([(v(.082, y, z), (.014, .020), "weapon") for z, y in bend], ["trim", "steel", "steel", "steel", "steel", "trim"], 5, side=X)
    s.tube([(v(.088, .20, -.27), .006, "weapon"), (v(.088, .05, 0), .006, "weapon"), (v(.088, .20, .27), .006, "weapon")], "trim", 3, side=X)
    s.placed()
    return dict(bones=bones, body=s, detail=d, glow=Shape(), light=None, size=512, normal=256, height=1.32)


# ---------------------------------------------------------------- the recipe

FIGURES = {"vale": vale, "orin": orin, "guard": guard, "archer": archer}


def make(figure, team):
    """Builds and bakes one figure in the open scene; returns its objects."""
    plan = FIGURES[figure](team)
    rig = S["armature"](f"{figure}.{team}", plan["bones"])
    body = plan["body"].object("body", rig)
    details = [plan["detail"].object("detail")] if plan["detail"].F else []
    for obj in (body, *details):
        obj.data.set_sharp_from_angle(angle=math.radians(50))
    S["paint_bake"]([body], details, f"{figure}-{team}", plan["size"], plan["normal"], grow=plan.get("grow"))
    objects = [body]
    if plan["glow"].F:
        colour = plan["light"]
        objects.append(plan["glow"].object("glow", rig, {"glow": S["glowing"](f"glow-{team}", colour)}))
    return rig, objects, plan


def validate(arguments, inputs):
    if set(arguments) != {"schemaVersion", "figure", "team"} or arguments["schemaVersion"] != 1 or arguments["figure"] not in FIGURES or arguments["team"] not in TEAMS:
        raise ValueError(f"tidefall-figures arguments must be {{schemaVersion: 1, figure: {tuple(FIGURES)}, team: {TEAMS}}}")
    if set(inputs) != {"shapes"}:
        raise ValueError("tidefall-figures takes the input 'shapes' (tidefall_shapes.py)")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use(inputs.load_source("shapes"))
    S["fresh"]()
    rig, objects, plan = make(arguments["figure"], arguments["team"])
    S["export"](output_path, [rig, *objects])
    return {"recipe": RECIPE, "unit": "meter", "axes": "right-handed-y-up", "figure": arguments["figure"], "team": arguments["team"], "height": plan["height"],
            "joints": list(plan["bones"]), "triangleCount": sum(S["triangles"](o) for o in objects)}
