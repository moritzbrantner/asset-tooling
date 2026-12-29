"""The animal animation kit's birds (docs/animal-animations.md): original low-polygon birds built along the bird profile, since no
CC0 source has one with a rig. A recipe declares this file as the Python input ``birds`` and calls ``bind(rig, bake, bodies)``.

A bird is a table of its own (``BIRDS``): the body as one surface of rings from the rump to the bill, wings, tail fan, legs and
what it wears on its head. The wings are modelled spread. Folded, they lie as a bird's do: the upper arm runs back, the forearm
forward and the hand back again along the flank, the feathers' edge up over the back (``fold``). Each wing is one sheet: its
leading edge follows the forearm, its trailing edge hands over from the upper arm to the hand, so it closes like a fan.
"""
import math

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

R = BAKE = BODIES = None


def bind(rig, bake, bodies):
    global R, BAKE, BODIES
    R, BAKE, BODIES = rig, bake, bodies


# In metres, facing +X. ``rings``: (x, z, tilt nose-down, up, down, half width) from the rump to the face. ``neck`` are the joints
# of the neck, the head and the tip of the bill. ``leg``: hip, knee, heel, the root of the toes. ``wing``: shoulder, then the
# lengths of upper arm, forearm and hand, the chord at each of the four stations and how far the flight feathers point back.
BIRDS = {
    "chicken": {
        "rings": ((-0.142, 0.262, 38, 0.02, 0.022, 0.018), (-0.125, 0.25, 34, 0.05, 0.052, 0.045), (-0.085, 0.228, 22, 0.076, 0.078, 0.076), (-0.03, 0.212, 8, 0.085, 0.092, 0.09),
                  (0.03, 0.212, -8, 0.084, 0.092, 0.087), (0.08, 0.232, -38, 0.07, 0.078, 0.07), (0.108, 0.272, -62, 0.05, 0.052, 0.049), (0.122, 0.313, -74, 0.034, 0.036, 0.035),
                  (0.128, 0.345, -74, 0.027, 0.028, 0.028), (0.133, 0.371, -52, 0.027, 0.026, 0.026), (0.146, 0.388, -22, 0.025, 0.025, 0.025), (0.164, 0.39, 0, 0.02, 0.02, 0.02), (0.176, 0.386, 8, 0.011, 0.012, 0.012)),
        "neck": ((0.085, 0.245), (0.112, 0.29), (0.125, 0.33), (0.136, 0.375), (0.202, 0.38)), "body": (-0.01, 0.2),
        "bill": (0.166, 0.386, 0.036, 0.011, 0.011), "tail": ((-0.115, 0.27), (-0.215, 0.365), 0.06, 0.022), "upright": True,
        "leg": ((-0.005, 0.042, 0.178), (0.035, 0.048, 0.135), (-0.022, 0.046, 0.092), (0.0, 0.046, 0.013)), "toe": 0.052, "shank": 0.0075, "thigh": 0.034,
        "wing": ((0.06, 0.085, 0.205), (0.07, 0.085, 0.15), (0.095, 0.115, 0.105, 0.035), 0.35), "comb": 0.026, "wattle": 0.02,
    },
    "chick": {
        "rings": ((-0.036, 0.056, 30, 0.004, 0.005, 0.004), (-0.031, 0.055, 26, 0.014, 0.015, 0.014), (-0.018, 0.051, 14, 0.025, 0.025, 0.025), (0.0, 0.049, 0, 0.029, 0.028, 0.029), (0.016, 0.053, -22, 0.027, 0.026, 0.027),
                  (0.024, 0.064, -55, 0.0235, 0.022, 0.024), (0.024, 0.076, -75, 0.0205, 0.0195, 0.021), (0.022, 0.087, -70, 0.019, 0.019, 0.019), (0.026, 0.097, -30, 0.02, 0.02, 0.0195), (0.036, 0.1, 0, 0.0165, 0.016, 0.016), (0.0425, 0.0985, 8, 0.008, 0.008, 0.008)),
        "neck": ((0.014, 0.058), (0.021, 0.068), (0.0225, 0.076), (0.0235, 0.086), (0.056, 0.096)), "body": (0.0, 0.047),
        "bill": (0.0405, 0.098, 0.013, 0.004, 0.0045), "tail": ((-0.031, 0.058), (-0.046, 0.064), 0.012, 0.003),
        "leg": ((0.0, 0.012, 0.036), (0.009, 0.0135, 0.027), (-0.006, 0.013, 0.018), (0.001, 0.013, 0.0035)), "toe": 0.014, "shank": 0.0019, "thigh": 0.0075,
        "wing": ((0.013, 0.0285, 0.048), (0.013, 0.016, 0.024), (0.018, 0.022, 0.019, 0.008), 0.2),
    },
    "goose": {
        "rings": ((-0.33, 0.43, 28, 0.02, 0.025, 0.022), (-0.29, 0.42, 22, 0.07, 0.075, 0.075), (-0.2, 0.39, 14, 0.115, 0.125, 0.13), (-0.08, 0.37, 5, 0.13, 0.15, 0.152),
                  (0.05, 0.375, -8, 0.125, 0.15, 0.142), (0.16, 0.405, -30, 0.1, 0.125, 0.11), (0.215, 0.47, -62, 0.062, 0.072, 0.066), (0.235, 0.55, -80, 0.042, 0.044, 0.043),
                  (0.242, 0.63, -84, 0.035, 0.036, 0.035), (0.248, 0.7, -80, 0.034, 0.034, 0.034), (0.262, 0.745, -50, 0.04, 0.036, 0.036), (0.295, 0.765, -8, 0.037, 0.034, 0.035), (0.33, 0.758, 10, 0.027, 0.024, 0.027), (0.35, 0.752, 12, 0.02, 0.018, 0.021)),
        "neck": ((0.165, 0.42), (0.225, 0.52), (0.24, 0.62), (0.25, 0.725), (0.425, 0.735)), "body": (-0.06, 0.36),
        "bill": (0.335, 0.752, 0.092, 0.02, 0.022), "tail": ((-0.28, 0.44), (-0.43, 0.475), 0.13, 0.03),
        "leg": ((-0.03, 0.075, 0.3), (0.035, 0.085, 0.235), (-0.045, 0.08, 0.15), (-0.015, 0.08, 0.022)), "toe": 0.1, "shank": 0.0145, "thigh": 0.055, "webbed": True,
        "wing": ((0.13, 0.14, 0.375), (0.16, 0.18, 0.34), (0.17, 0.2, 0.18, 0.04), 0.3), "roof": 44,
    },
    "crow": {
        "rings": ((-0.115, 0.115, 12, 0.012, 0.014, 0.014), (-0.095, 0.113, 10, 0.028, 0.03, 0.03), (-0.055, 0.108, 6, 0.042, 0.043, 0.043), (-0.01, 0.107, -4, 0.049, 0.05, 0.049),
                  (0.035, 0.115, -20, 0.046, 0.049, 0.046), (0.068, 0.136, -40, 0.038, 0.041, 0.038), (0.09, 0.158, -44, 0.031, 0.033, 0.031), (0.108, 0.176, -28, 0.028, 0.028, 0.027), (0.13, 0.182, -4, 0.024, 0.023, 0.022), (0.145, 0.18, 6, 0.013, 0.013, 0.013)),
        "neck": ((0.058, 0.135), (0.075, 0.148), (0.09, 0.162), (0.104, 0.174), (0.203, 0.171)), "body": (-0.01, 0.105),
        "bill": (0.133, 0.18, 0.07, 0.0135, 0.0125), "tail": ((-0.09, 0.118), (-0.235, 0.098), 0.05, 0.01),
        "leg": ((0.0, 0.026, 0.092), (0.024, 0.028, 0.07), (-0.016, 0.028, 0.045), (0.004, 0.028, 0.008)), "toe": 0.036, "shank": 0.004, "thigh": 0.016,
        "wing": ((0.052, 0.05, 0.11), (0.075, 0.09, 0.2), (0.095, 0.105, 0.1, 0.045), 0.3), "roof": 64,
    },
}
AROUND = 8


def body_ring(x, z, tilt, up, down, wide):
    level = R.turn(Vector((0, 1, 0)), tilt)
    points = []
    for i in range(AROUND):
        a = 2 * math.pi * (i + 0.5) / AROUND
        s, c = math.sin(a), math.cos(a)
        points.append(Vector((x, 0, z)) + level @ Vector((0, wide * s, (up if c > 0 else down) * c)))
    return points


def fold(side, raised, sweep, twist, folded, lag=0.0, roof=30.0):
    """Each wing bone's turn against its parent: from spread flat (``folded`` 0) to laid along the flank (1); raised by the shoulder,
    swept back, twisted nose-down, the hand ``lag`` degrees behind the arm's beat. ``roof``: how far the folded wing leans in over the back."""
    s = R.side(side)
    X, Y, Z = Vector((1, 0, 0)), Vector((0, 1, 0)), Vector((0, 0, 1))
    # the columns say where forward, outward and up go
    basis = lambda x, y, z: Matrix((x, y, z)).transposed().to_quaternion()
    c, z = math.cos(math.radians(roof)), math.sin(math.radians(roof))
    laid = {"Wing": basis(Vector((-0.12, z, -c)), Vector((-1, 0.1, 0.12)), Vector((0.1, c, z))), "WingMid": basis(Vector((0.05, -z, c)), Vector((1, 0.08, -0.05)), Vector((-0.05, c, z))),
            "WingTip": basis(Vector((-0.16, z, -c)), Vector((-1, -0.12, 0.16)), Vector((-0.02, c, z)))}
    f = min(max(folded, 0.0), 1.0)
    # going in, the wrist leads and the arm follows
    part = {"Wing": f, "WingMid": min(1.0, f * 1.15), "WingTip": min(1.0, f * 1.15)}
    beat = {"Wing": R.turn(X, raised) @ R.turn(Z, sweep) @ R.turn(Y, twist), "WingMid": R.turn(X, raised - 0.45 * lag) @ R.turn(Z, 0.6 * sweep) @ R.turn(Y, twist), "WingTip": R.turn(X, raised - lag) @ R.turn(Z, 1.5 * sweep) @ R.turn(Y, 1.3 * twist)}
    turns = {}
    for name in ("Wing", "WingMid", "WingTip"):
        q = beat[name].slerp(laid[name].normalized(), part[name])
        turns[name + side] = q if s > 0 else Quaternion((q.w, -q.x, q.y, -q.z))
    return {"Wing" + side: turns["Wing" + side], "WingMid" + side: turns["Wing" + side].inverted() @ turns["WingMid" + side], "WingTip" + side: turns["WingMid" + side].inverted() @ turns["WingTip" + side]}


def build(name, spec):
    """The bird's game mesh with its joints' places and its faces' tags."""
    b = BIRDS[spec["bird"]]
    middle = lambda p: Vector((p[0], 0, p[1]))
    neck = [middle(p) for p in b["neck"]]
    rump = middle(b["rings"][0][:2])
    root, tip, spread, _ = b["tail"]
    places = {"Body": (middle(b["body"]), neck[0]), "Neck": (neck[0], neck[1]), "Neck2": (neck[1], neck[2]), "Neck3": (neck[2], neck[3]), "Head": (neck[3], neck[4]), "Tail": (middle(root), middle(tip))}
    x, z, long, high, wide = b["bill"]
    places["Jaw"] = (Vector((x - 0.25 * long, 0, z - 0.5 * high)), Vector((x + 0.8 * long, 0, z - 0.6 * high)))
    leg = [Vector(p) for p in b["leg"]]
    for part, a, c in zip(("Shoulder", "Leg", "Shin", "Paw"), leg, [*leg[1:], Vector((leg[3].x + b["toe"], leg[3].y, 0))]):
        places[part + "L"] = (a, c)
    at, lengths, chords, back = Vector(b["wing"][0]), b["wing"][1], b["wing"][2], b["wing"][3]
    joints = [at]
    for part, length in zip(("Wing", "WingMid", "WingTip"), lengths):
        places[part + "L"] = (joints[-1], joints[-1] + Vector((0, length, 0)))
        joints.append(joints[-1] + Vector((0, length, 0)))

    # the body: one surface from the rump to the face
    mesh = bpy.data.meshes.new(name)
    rows = [body_ring(*ring) for ring in b["rings"]]
    co = [p for row in rows for p in row]
    faces = [(r * AROUND + i, r * AROUND + (i + 1) % AROUND, (r + 1) * AROUND + (i + 1) % AROUND, (r + 1) * AROUND + i) for r in range(len(rows) - 1) for i in range(AROUND)]
    faces += [tuple(range(AROUND))[::-1], tuple(range((len(rows) - 1) * AROUND, len(rows) * AROUND))]
    mesh.from_pydata([tuple(p) for p in co], [], faces)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    tags = ["feather"]
    mesh.attributes.new("region", "INT", "FACE").data.foreach_set("value", [0] * len(mesh.polygons))
    names = [joint for joint, _ in R.BIRD]
    chain = [rump, *neck]
    parts = BODIES.share_along(chain, np.array([p[:] for p in co]), 0.35)
    held = np.zeros((len(co), len(names)))
    for i, joint in enumerate(("Body", "Neck", "Neck2", "Neck3", "Head")):
        held[:, names.index(joint)] = parts[:, i]
    BODIES.set_weights(obj, names, held)

    piece = lambda loops, weights, tag, **more: BODIES.add_piece(obj, loops, weights, tag, tags, **more)
    # the bill: an upper half on the head, a lower on the jaw
    half = lambda x, z, w, top, low: [(x, -w, z), (x, -0.6 * w, z + top), (x, 0.6 * w, z + top), (x, w, z), (x, 0, z - low)]
    piece([half(x, z, wide, high, 0.1 * high), half(x + 0.55 * long, z - 0.02 * long, 0.62 * wide, 0.62 * high, 0.1 * high), [(x + long, 0, z - 0.12 * long)]], {"Head": 1.0}, "bill", caps=(False, False))
    piece([half(x, z - 0.25 * high, 0.85 * wide, 0.1 * high, 0.7 * high), half(x + 0.5 * long, z - 0.2 * high - 0.02 * long, 0.5 * wide, 0.08 * high, 0.45 * high), [(x + 0.88 * long, 0, z - 0.12 * long - 0.1 * high)]], {"Jaw": 1.0}, "bill", caps=(False, False))
    # the tail: a fan of feathers, folded like a roof
    a, e = middle(root), middle(tip)
    along = (e - a).normalized()
    over = Vector((0, 1, 0)).cross(along).normalized()
    over = over if over.z > 0 else -over
    slab = lambda c, w, t, drop: [c + over * t, c + Vector((0, w * 0.6, 0)) + over * (t * 0.5 - drop * 0.4), c + Vector((0, w, 0)) - over * drop, c - over * (t + 0.1 * drop), c - Vector((0, w, 0)) - over * drop, c - Vector((0, w * 0.6, 0)) + over * (t * 0.5 - drop * 0.4)]
    deep = b["tail"][3]
    if b.get("upright"):  # a hen's tail stands on edge, two halves leaning together
        blade = lambda c, w, t: [c + over * w, c + Vector((0, t, 0)) + over * (0.25 * w), c + Vector((0, 0.8 * t, 0)) - over * w, c - Vector((0, 0.8 * t, 0)) - over * w, c - Vector((0, t, 0)) + over * (0.25 * w)]
        piece([blade(a, 0.6 * spread, deep), blade(a.lerp(e, 0.6), 0.95 * spread, 0.75 * deep), blade(e, 0.8 * spread, 0.3 * deep), blade(e + along * 0.25 * spread + over * 0.1 * spread, 0.35 * spread, 0.15 * deep)], {"Tail": 1.0}, "tail", caps=(True, True))
    else:
        piece([slab(a, 0.35 * spread, 0.016 * spread / 0.085, 0.3 * deep), slab(a.lerp(e, 0.55), 0.8 * spread / 1.6, 0.012 * spread / 0.085, 0.7 * deep), slab(e, spread / 1.7, 0.004, deep)], {"Tail": 1.0}, "tail", caps=(True, True))
    # the legs: a feathered thigh, a bare shank, three toes ahead and one behind
    hip, knee, heel, root_toes = leg
    thigh, shank = b["thigh"], b["shank"]
    around = lambda p, d, r, n=5: BODIES.ring(p, d, r, r, n, Vector((1, 0, 0)))
    down = (heel - knee).normalized()

    def thigh_weight(p):
        t = min(max((p - knee).dot(down) / (heel - knee).length, 0), 1)
        return {"LegL": 1.0} if t > 0.35 else {"LegL": 0.5, "ShoulderL": 0.3, "Body": 0.2} if t > 0.02 else {"ShoulderL": 0.4, "Body": 0.6}
    piece([around(knee.lerp(hip, 0.35) - down * 0.2 * thigh, down, thigh), around(knee, down, 0.95 * thigh), around(knee.lerp(heel, 0.92), down, 1.35 * shank)], thigh_weight, "feather", mirror=True, caps=(False, True))
    run = (root_toes - heel).normalized()
    lower = lambda p: {"LegL": 0.5, "ShinL": 0.5} if (p - heel).length < 2.2 * shank and (p - heel).dot(run) < 0.5 * shank else {"ShinL": 1.0}
    piece([around(heel - run * 0.6 * shank, run, 1.25 * shank, 4), around(root_toes, run, 1.15 * shank, 4)], lower, "leg", mirror=True, caps=(True, True))
    toe = b["toe"]
    if b.get("webbed"):
        web = [Vector((root_toes.x + toe * f, root_toes.y + toe * g, 0.004)) for f, g in ((0.0, 0.05), (0.92, 0.42), (0.86, 0.2), (1.05, 0.02), (0.88, -0.17), (0.94, -0.36), (0.0, -0.07))]
        piece([[p + Vector((0, 0, 0.35 * shank)) for p in web], [Vector((p.x, p.y, 0)) for p in web]], {"PawL": 1.0}, "leg", mirror=True)
        piece([around(root_toes, run, 1.15 * shank, 4), [root_toes + Vector((0.45 * toe, 0, -root_toes.z + 0.5 * shank))]], {"PawL": 1.0}, "leg", mirror=True, caps=(False, False))
    else:
        for angle, reach in ((0, 1.0), (28, 0.86), (-28, 0.86)):
            d = R.turn(Vector((0, 0, 1)), angle) @ Vector((1, 0, 0))
            piece([BODIES.ring(root_toes - Vector((0, 0, 0.2 * shank)), d, 0.8 * shank, 0.8 * shank, 3), [Vector((root_toes.x, root_toes.y, 0)) + d * toe * reach]], {"PawL": 1.0}, "leg", mirror=True, caps=(False, False))
        piece([BODIES.ring(root_toes - Vector((0, 0, 0.2 * shank)), Vector((-1, 0, 0)), 0.7 * shank, 0.7 * shank, 3), [Vector((root_toes.x - 0.5 * toe, root_toes.y - 0.1 * toe, 0))]], {"PawL": 1.0}, "leg", mirror=True, caps=(False, False))
    # the wing, spread: leading edge on the bones, the flight feathers behind
    stations = []
    for i, (joint, chord) in enumerate(zip(joints, chords)):
        stations.append((joint, chord, {0: ({"WingL": 0.6, "Body": 0.4}, {"WingL": 0.55, "Body": 0.45}), 1: ({"WingL": 0.5, "WingMidL": 0.5}, {"WingL": 0.9, "WingTipL": 0.1}), 2: ({"WingMidL": 0.5, "WingTipL": 0.5}, {"WingTipL": 0.9, "WingL": 0.1}), 3: ({"WingTipL": 1.0},) * 2}[i]))
    middle_of = (joints[1] + joints[2]) / 2
    stations.insert(2, (middle_of, (chords[1] + chords[2]) / 2, ({"WingMidL": 1.0}, {"WingL": 0.5, "WingTipL": 0.5})))
    hand = joints[2].lerp(joints[3], 0.55)
    stations.insert(4, (hand, 0.8 * chords[2], ({"WingTipL": 1.0},) * 2))
    thick = 0.055 * chords[0]
    loops, weights = [], {}
    for joint, chord, (lead, trail) in stations:
        out = max(0.0, joint.y - joints[2].y) / max(joints[3].y - joints[2].y, 1e-6)
        slant = Vector((-1, back * out, 0)).normalized()
        loop = [joint + Vector((0.12 * chord, 0, 0)), joint + slant * 0.25 * chord + Vector((0, 0, thick)), joint + slant * chord, joint + slant * 0.3 * chord - Vector((0, 0, 0.5 * thick))]
        for p, held_by in zip(loop, (lead, {**lead} if lead == trail else mixed(lead, trail), trail, mixed(lead, trail))):
            weights[tuple(round(v, 6) for v in p)] = held_by
        loops.append(loop)
    piece(loops, lambda p: weights[tuple(round(v, 6) for v in p)], "wing", mirror=True)
    if b.get("comb") and not spec.get("plain_head"):
        size = b["comb"]
        crown = Vector((neck[3].x + 0.004, 0, b["rings"][-3][1] + b["rings"][-3][3] * 0.75))
        blade = [crown + Vector((-0.55 * size, 0, -0.2 * size)), crown + Vector((-0.75 * size, 0, 0.55 * size)), crown + Vector((-0.2 * size, 0, 0.62 * size)), crown + Vector((-0.02 * size, 0, 1.0 * size)), crown + Vector((0.32 * size, 0, 0.62 * size)),
                 crown + Vector((0.62 * size, 0, 0.72 * size)), crown + Vector((0.85 * size, 0, -0.15 * size))]
        piece([[p + Vector((0, w * size, 0)) for p in blade] for w in (-0.11, 0.11)], {"Head": 1.0}, "comb")
        w = b["wattle"]
        root_w = Vector((x - 0.002, 0.3 * wide + 0.004, z - 1.0 * high))
        piece(BODIES.horn([root_w, root_w - Vector((0.1 * w, 0, 0.6 * w)), root_w - Vector((0.05 * w, 0, 1.15 * w))], [(0.2 * w, 0.32 * w), (0.22 * w, 0.42 * w), 0], 5), {"Jaw": 1.0}, "comb", mirror=True, caps=(False, False))
    return obj, places, tags


def mixed(a, b):
    out = {}
    for held in (a, b):
        for joint, weight in held.items():
            out[joint] = out.get(joint, 0.0) + 0.5 * weight
    return out
