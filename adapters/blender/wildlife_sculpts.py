"""The sculpted bodies of Greyhaven's marsh lurker, giant spider and river crayfish and the doe's painted coat (#968).

``wildlife.py`` declares this file as its Python input ``sculpts`` and the monsters recipe (``monsters.py``, #971) as
``monsters``: that recipe's sculpt, paint and bake tools do the work here (``use_tools``), so the beasts share the
monsters' surface: one material, a painted base-colour atlas with baked occlusion, a tangent-space normal map from the
dense sculpt and a metallic-roughness map. The rigs stay ``wildlife.py``'s: every part is modelled round the joints it is
handed (Blender axes: +X forward, +Y the animal's left, +Z up) and bound to those bones.

- The marsh lurker is an original metaball sculpt: a broad-headed swamp salamander with gill plumes and a spined crest.
- The spider adapts the CC0 Quaternius *Easy Enemy* spider: its own mesh, each leg laid along the rig's leg, the body
  subdivided, given bristles, fangs that swing and a patterned coat.
- The crayfish is original, no CC0 one being catalogued: a hard shell built from lofted plates, one per segment.
- The doe keeps her CC0 Quaternius mesh and weights and gains a painted red-brown coat (the source ships her white).
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Vector, noise

TOOLS = ("V", "ball", "ellipsoid", "capsule", "limb", "coords", "normals", "displace", "curvature", "fractal", "cells", "smoothstep",
         "seg_distance", "mix", "srgb", "near", "paint", "Part", "sculpted_part", "modelled_part", "mesh_object", "tube", "sphere", "fin",
         "eye_detail", "solid_colour", "duplicate", "apply_modifier", "decimate", "high_material", "triangulate", "unwrap", "bake", "join",
         "limit_weights")
SEEDS = {"marsh-lurker": 9681, "spider": 9682, "river-crayfish": 9683, "doe": 9684}
ATLAS = 512  # texels a side: about four times what the game camera resolves on a beast 1.4 m long
SAMPLES = 8


def use_tools(monsters):
    """Bind the monsters recipe's sculpt, paint and bake tools (its module dict) into this module."""
    globals().update({name: monsters[name] for name in TOOLS})


# ---------------------------------------------------------------- shared

def both(elements):
    """Metaball ``elements`` and their mirror images across the XZ plane."""
    out = []
    for e in elements:
        m = dict(e)
        for k in ("co", "a", "b"):
            if k in m:
                m[k] = Vector((m[k].x, -m[k].y, m[k].z))
        if "rot" in m:
            m["rot"] = (-m["rot"][0], m["rot"][1], -m["rot"][2])
        out.append(m)
    return elements + out


def along_axis(a, b):
    """``n`` points' share of the way from ``a`` to ``b`` (0..1), as a function of their coordinates."""
    a, b = np.array(a, dtype=float), np.array(b, dtype=float)
    d = b - a
    return lambda co: np.clip(((co - a) @ d) / (d @ d), 0, 1)


def segment_weights(co, influences, power=6, keep=3):
    """Smooth weights (n, bones) from ``influences`` (bone, a, b, radius at a, radius at b): each point leans toward the
    bones whose segment it lies closest to relative to the body's thickness there."""
    weights = np.zeros((len(co), len(influences)))
    for i, (_, a, b, ra, rb) in enumerate(influences):
        t = along_axis(a, b)(co)
        weights[:, i] = np.maximum(seg_distance(co, a, b) / (ra + t * (rb - ra)), 0.05) ** -power
    if keep < len(influences):
        cut = np.sort(weights, axis=1)[:, -keep][:, None]
        weights = np.where(weights >= cut, weights, 0.0)
    weights /= weights.sum(axis=1, keepdims=True)
    weights = np.where(weights < 0.02, 0.0, weights)
    return weights / weights.sum(axis=1, keepdims=True)


def bind(obj, weights):
    """Give ``obj`` its vertex groups: a bone's name, or [(bone, per-vertex weight), ...]."""
    if isinstance(weights, str):
        weights = [(weights, np.ones(len(obj.data.vertices)))]
    for bone, values in weights:
        group = obj.vertex_groups.get(bone) or obj.vertex_groups.new(name=bone)
        for i in np.nonzero(values)[0]:
            group.add([int(i)], float(values[i]), "REPLACE")


def loft(bm, points, ovals, around=12, up=(0, 0, 1)):
    """A closed skin through an oval at each of ``points``: (half width, height above, height below, squareness), the
    height along ``up`` and the width across it. Squareness 2 is an ellipse, more is boxier."""
    rings = []
    for i, p in enumerate(points):
        t = (V(points[min(i + 1, len(points) - 1)]) - V(points[max(i - 1, 0)])).normalized()
        side = V(up).cross(t).normalized()
        rise = t.cross(side)
        w, above, below, n = ovals[i]
        ring = []
        for k in range(around):
            a = 2 * math.pi * k / around
            c, s = math.cos(a), math.sin(a)
            x = math.copysign(abs(c) ** (2 / n), c) * w
            y = math.copysign(abs(s) ** (2 / n), s) * (above if s > 0 else below)
            ring.append(bm.verts.new(V(p) + side * x + rise * y))
        rings.append(ring)
    for r0, r1 in zip(rings, rings[1:]):
        for k in range(around):
            bm.faces.new((r0[k], r0[(k + 1) % around], r1[(k + 1) % around], r1[k]))
    for ring, p in ((rings[0], points[0]), (rings[-1], points[-1])):
        centre = bm.verts.new(V(p))
        for k in range(around):
            bm.faces.new((ring[k], ring[(k + 1) % around], centre))


def solid(name, *builders):
    """One mesh object from ``builders``, each adding closed pieces to the bmesh it is given."""
    bm = bmesh.new()
    for build in builders:
        build(bm)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return mesh_object(name, bm)


def spike(bm, base, tip, radius, segments=5):
    tube(bm, [V(base), V(base).lerp(V(tip), 0.45), V(tip)], [radius, radius * 0.62, radius * 0.06], segments)


def assemble(parts, name, obj, cage=0.02, margin=0.006, size=ATLAS):
    """Unwrap ``parts`` into one atlas, bake their sculpts onto it and make them ``obj``'s mesh, which keeps its rig."""
    unwrap([p.low for p in parts], margin)
    material = bake(parts, name, size, SAMPLES, cage)
    for p in parts:
        bpy.data.objects.remove(p.high, do_unlink=True)
    low = join([p.low for p in parts], f"{name}.mesh")
    low.data.polygons.foreach_set("material_index", [0] * len(low.data.polygons))
    low.data.materials.clear()
    low.data.materials.append(material)
    limit_weights(low)
    names = [g.name for g in low.vertex_groups]
    obj.vertex_groups.clear()
    for group in names:
        obj.vertex_groups.new(name=group)
    old, obj.data = obj.data, low.data
    obj.data.name = obj.name
    bpy.data.objects.remove(low, do_unlink=True)
    bpy.data.meshes.remove(old)
    return obj


# ---------------------------------------------------------------- marsh lurker

def lurker_sculpt(legs):
    side = [
        ellipsoid((0.44, 0.075, 0.2), (0.1, 0.07, 0.045)),  # the skull's broad cheeks
        ball((0.425, 0.092, 0.242), 0.034, 2.5),  # eye turret
        ellipsoid((0.385, 0.075, 0.248), (0.07, 0.022, 0.016), (0, 8, -12), 3.0),  # brow, running back to the neck
        ball((0.605, 0.04, 0.218), 0.013, 3.0),  # nostril
        ellipsoid((0.3, 0.115, 0.185), (0.045, 0.03, 0.04), (0, 0, 20), 3.0),  # the gills' root
    ]
    for leg, (_, attach, knee, foot) in legs.items():
        if leg[1] != "L":
            continue
        fore = leg[0] == "F"
        side += [ellipsoid((attach.x, 0.1, 0.17), (0.06 if fore else 0.075, 0.05, 0.05))]
        side += limb([V((attach.x, 0.1, 0.17)), attach.lerp(knee, 0.6), knee], [0.05, 0.04, 0.032])
        side += [ball(knee, 0.033)]
        side += limb([knee, knee.lerp(foot, 0.5), foot + V((0, 0, 0.022))], [0.036, 0.031, 0.022])
        side += [ellipsoid(foot + V((0.012, 0.012, 0.013)), (0.04, 0.034, 0.013), (0, 0, 40))]
        for angle in lurker_toes(leg):
            tip = lurker_toe(foot, angle)
            side += [capsule(foot + V((0.01, 0.01, 0.013)), tip, 0.0085, 3.0)]
        side += [ellipsoid(foot + V((0.03 if fore else 0.022, 0.026, 0.008)), (0.045, 0.045, 0.0055), (0, 0, 0), 3.0)]  # webbing
    body = [
        ellipsoid((0.02, 0, 0.17), (0.26, 0.13, 0.08)),  # barrel, low and broad
        ellipsoid((0.18, 0, 0.172), (0.13, 0.13, 0.078)),  # shoulders
        ellipsoid((-0.16, 0, 0.17), (0.12, 0.105, 0.072)),  # hips
        ellipsoid((0.02, 0, 0.125), (0.2, 0.125, 0.052)),  # sagging belly
        ellipsoid((0.31, 0, 0.185), (0.1, 0.11, 0.06)),  # neck
        ellipsoid((0.44, 0, 0.205), (0.15, 0.128, 0.046)),  # flat skull
        ellipsoid((0.55, 0, 0.193), (0.085, 0.112, 0.033)),  # shovel snout
    ]
    for x, z, w, h in ((-0.3, 0.175, 0.07, 0.066), (-0.38, 0.168, 0.056, 0.06), (-0.46, 0.16, 0.045, 0.054), (-0.54, 0.152, 0.036, 0.048),
                       (-0.62, 0.145, 0.028, 0.041), (-0.7, 0.137, 0.021, 0.033), (-0.77, 0.13, 0.016, 0.025), (-0.83, 0.124, 0.012, 0.017)):
        body.append(ellipsoid((x, 0, z), (0.075, w, h)))  # a deep, narrow swimming tail
    return both(side) + body


def lurker_toes(leg):
    return (-28, 6, 40, 74) if leg[0] == "F" else (-20, 12, 44, 76, 108)


def lurker_toe(foot, angle):
    """The tip of a left foot's toe, ``angle`` degrees outward from straight ahead."""
    a = math.radians(angle)
    return foot + V((0.068 * math.cos(a), 0.068 * math.sin(a), 0.009))


def lurker_jaw():
    return [ellipsoid((0.46, 0, 0.149), (0.14, 0.12, 0.025)), ellipsoid((0.552, 0, 0.152), (0.08, 0.1, 0.02)),
            ellipsoid((0.38, 0, 0.141), (0.09, 0.105, 0.035))]


def lurker_detail(seed, jaw=False):
    def detail(obj):
        co = coords(obj)
        f1, _ = cells(co, 34.0, seed)
        g1, _ = cells(co, 15.0, seed + 1)
        up = normals(obj)[:, 2]
        back = smoothstep(-0.15, 0.4, up)
        mouth = smoothstep(0.38, 0.42, co[:, 0]) * smoothstep(-0.55, -0.8, up) if not jaw else smoothstep(0.38, 0.42, co[:, 0]) * smoothstep(0.55, 0.8, up)
        toes = smoothstep(0.045, 0.09, co[:, 2])
        small, large = smoothstep(0.36, 0.14, f1), smoothstep(0.3, 0.1, g1)
        ribs = (np.sin(co[:, 0] * 92) * 0.5 + 0.5) ** 3 * smoothstep(0.25, 0.7, 1 - np.abs(up)) * smoothstep(0.24, 0.16, np.abs(co[:, 0]))
        displace(obj, (0.0028 * small + 0.0065 * large * back) * (0.25 + 0.75 * back) * toes * (1 - mouth)
                 + 0.007 * fractal(co, 9.0, 3, seed + 2) * toes - 0.004 * ribs)
        co, nr = coords(obj), normals(obj)
        cav = curvature(obj) / 0.004
        up = nr[:, 2]
        olive, dark, belly = srgb("#535a35"), srgb("#23281b"), srgb("#b26a34")
        mottle = fractal(co, 7.0, 4, seed + 3)
        albedo = mix(olive, srgb("#6f6a41"), smoothstep(0.0, 0.45, fractal(co, 3.5, 2, seed + 4)))
        albedo = mix(albedo, dark, 0.85 * smoothstep(0.02, 0.2, mottle) * smoothstep(-0.5, 0.1, up))
        # dark bands across the tail and the legs, as a salamander's
        tail = smoothstep(-0.26, -0.32, co[:, 0])
        bands = smoothstep(0.1, 0.6, np.sin(co[:, 0] * 58))
        albedo = mix(albedo, dark, 0.65 * bands * tail)
        limbs = smoothstep(0.14, 0.19, np.abs(co[:, 1])) * smoothstep(0.3, 0.26, co[:, 0])
        albedo = mix(albedo, dark, 0.6 * smoothstep(0.1, 0.7, np.sin(np.abs(co[:, 1]) * 90 + co[:, 2] * 60)) * limbs)
        albedo = mix(albedo, srgb("#94905c"), 0.6 * large * back + 0.3 * small * back)  # pale-topped warts
        under = smoothstep(-0.15, -0.65, up) * smoothstep(0.04, 0.08, co[:, 2])
        throat = mix(belly, srgb("#c39560"), smoothstep(-0.2, 0.3, mottle))
        albedo = mix(albedo, throat, 0.95 * under)
        albedo = mix(albedo, dark, 0.8 * under * smoothstep(0.1, 0.2, fractal(co, 16.0, 2, seed + 5)))  # inked spots on the belly
        flank = smoothstep(0.35, 0.05, np.abs(up)) * smoothstep(0.1, 0.16, co[:, 2]) * (1 - limbs)
        albedo = mix(albedo, belly, 0.3 * flank * smoothstep(-0.1, 0.3, fractal(co, 11.0, 2, seed + 6)))
        albedo = mix(albedo, srgb("#435331"), 0.55 * smoothstep(0.12, 0.4, fractal(co, 5.0, 3, seed + 7)) * smoothstep(0.5, 0.9, up))  # algae
        albedo = mix(albedo, srgb("#1b1a14"), 0.7 * smoothstep(0.03, 0.008, co[:, 2]))  # muddy soles
        if jaw:  # inside the lip only, so the shut mouth keeps a skin-coloured rim
            inside = np.hypot((co[:, 0] - 0.46) / 0.155, co[:, 1] / 0.1)
            mouth = smoothstep(0.97, 0.85, inside) * smoothstep(0.35, 0.4, co[:, 0]) * smoothstep(0.55, 0.8, up)
        else:
            mouth = smoothstep(0.36, 0.4, co[:, 0]) * smoothstep(-0.6, -0.85, up)
        albedo = mix(albedo, srgb("#6e2b2c"), mouth)
        lip = smoothstep(0.012, 0.004, np.abs(co[:, 2] - 0.163)) * smoothstep(0.36, 0.42, co[:, 0])
        albedo = mix(albedo, srgb("#1c2014"), 0.7 * lip * (1 - mouth))
        albedo = albedo * (1 - 0.45 * smoothstep(0.0, 0.6, cav))[:, None] * (1 + 0.25 * smoothstep(0.0, -0.8, cav))[:, None]
        paint(obj, albedo, 0.42 + 0.14 * back * (1 - small) - 0.12 * mouth)
    return detail


def membrane_detail(ink, tip, seed, ribs):
    """A fin's skin: ``ink`` at the root, ``tip`` toward the edge, with dark rays along it (``ribs`` waves per metre)."""
    def detail(obj):
        co = coords(obj)
        low, high = co[:, 2].min(), co[:, 2].max()
        rise = (co[:, 2] - low) / max(high - low, 1e-6)
        albedo = mix(srgb(ink), srgb(tip), smoothstep(0.35, 0.95, rise + 0.3 * fractal(co, 20.0, 2, seed)))
        rays = smoothstep(0.55, 0.9, np.sin(co[:, 0] * ribs) * 0.5 + 0.5)
        paint(obj, mix(albedo, srgb("#1d2415"), 0.6 * rays), 0.45)
    return detail


def lurker_parts(legs, seed):
    body = sculpted_part("lurker_body", lurker_sculpt(legs), "warty", 0.0055, 4300, lurker_detail(seed))
    jaw = sculpted_part("lurker_jaw", lurker_jaw(), "skin", 0.005, 420, lurker_detail(seed + 10, jaw=True))
    influences = [("Body", (-0.2, 0, 0.17), (0.24, 0, 0.18), 0.09, 0.1), ("Head", (0.34, 0, 0.2), (0.62, 0, 0.19), 0.09, 0.06),
                  ("Tail1", (-0.29, 0, 0.18), (-0.45, 0, 0.17), 0.07, 0.05), ("Tail2", (-0.48, 0, 0.16), (-0.65, 0, 0.145), 0.05, 0.035),
                  ("Tail3", (-0.68, 0, 0.14), (-0.86, 0, 0.12), 0.035, 0.02)]
    for leg, (_, attach, knee, foot) in legs.items():
        influences += [(f"Leg{leg}", tuple(attach), tuple(knee), 0.045, 0.034), (f"Shin{leg}", tuple(knee), tuple(foot), 0.034, 0.03)]
    co = coords(body.low)
    weights = segment_weights(co, influences)
    bind(body.low, [(name, weights[:, i]) for i, (name, *_) in enumerate(influences)])
    # The jaw hangs from its hinge and blends into the throat there, so the cheeks stretch as it gapes.
    hinge = smoothstep(0.32, 0.4, coords(jaw.low)[:, 0])
    bind(jaw.low, [("Jaw", hinge), ("Head", 1 - hinge)])
    parts = [body, jaw]

    def add(name, obj, kind, subdivisions, detail, weights):
        bind(obj, weights)
        parts.append(modelled_part(name, obj, kind, subdivisions, detail))

    for s, tag in ((1, "L"), (-1, "R")):
        eye = sphere(f"lurker_eye_{tag}", (0.433, s * 0.1, 0.252), 0.026, 12, 8)
        add(eye.name, eye, "smooth", 2, eye_detail((0.55, s * 0.75, 0.35), "#f0b429", "#080604", slit=True, sclera="#5a3a12"), "Head")
        # three gill plumes a side, feathered down both edges
        for i, (rise, back, length) in enumerate(((40, 30, 0.12), (20, 38, 0.13), (-3, 46, 0.11))):
            el, az = math.radians(rise), math.radians(90 + back)
            d = V((math.cos(el) * math.cos(az), s * math.cos(el) * math.sin(az), math.sin(el)))
            root = V((0.3 - 0.012 * i, s * (0.108 + 0.012 * i), 0.215 - 0.022 * i))
            droop = lambda u: root + d * (length * u) + V((-0.045 * u * u, 0, -0.03 * u * u))
            barb = d.cross(V((1, 0, 0.35))).normalized()

            def plume(bm, droop=droop, barb=barb, length=length):
                tube(bm, [droop(u) for u in (0, 0.35, 0.7, 1)], [0.0095, 0.0075, 0.005, 0.0012], 5)
                for u in (0.2, 0.34, 0.48, 0.62, 0.76, 0.88):
                    reach = 0.04 * (1 - 0.55 * u)
                    for sign in (1, -1):
                        spike(bm, droop(u), droop(min(u + 0.16, 1.05)) + barb * (sign * reach), 0.0055, 3)
            gill = solid(f"lurker_gill_{tag}{i}", plume)
            add(gill.name, gill, "smooth", 1, solid_colour(("#93362c", "#451512"), 0.4, seed=seed + 20 + i, grain=0.3, scale=25.0), "Head")
    # needle teeth along both jaws, hidden until the mouth opens
    def teeth(z0, z1, reach):
        def build(bm):
            for k in range(11):
                a = math.radians(-75 + 15 * k)
                x, y = 0.5 + reach * 0.118 * math.cos(a), reach * 0.1 * math.sin(a)
                size = 1.35 if k in (3, 7) else 1.0
                spike(bm, (x, y, z0), (x + 0.004, y, z0 + (z1 - z0) * size), 0.0055, 4)
        return build
    for name, build, bone in (("upper", teeth(0.172, 0.15, 1.0), "Head"), ("lower", teeth(0.155, 0.175, 0.94), "Jaw")):
        obj = solid(f"lurker_teeth_{name}", build)
        add(obj.name, obj, "bone", 0, solid_colour(("#e6dcbc", "#8d7d55"), 0.35, seed=seed + 2), bone)
    # claws on every toe
    for leg, (_, _, _, foot) in legs.items():
        s = 1 if leg[1] == "L" else -1
        left = V((foot.x, abs(foot.y), foot.z))

        def claws(bm, left=left, s=s, leg=leg):
            for angle in lurker_toes(leg):
                tip = lurker_toe(left, angle)
                d = (tip - left).normalized()
                points = [tip - d * 0.008 + V((0, 0, 0.001)), tip + d * 0.012 + V((0, 0, 0.001)), tip + d * 0.026 - V((0, 0, 0.007))]
                tube(bm, [V((p.x, s * p.y, p.z)) for p in points], [0.0072, 0.0052, 0.0008], 5)
        obj = solid(f"lurker_claws_{leg}", claws)
        add(obj.name, obj, "bone", 0, solid_colour(("#2b261c", "#0f0c08"), 0.4, seed=seed + 3), f"Shin{leg}")
    # the crest: a spined sail from the nape over the back, and the tail's fins above and below
    n = 13
    xs = [0.27 - 0.047 * i for i in range(n)]
    tall = [0.014 + 0.03 * math.sin(math.pi * min(1.0, (i + 0.6) / (n - 1))) ** 0.8 for i in range(n)]
    crest = fin("lurker_crest", body.high, [(x, 0, 0.24) for x in xs], tall, (-0.25, 0, 1), 0.007, spines=1)
    c = coords(crest)
    w = segment_weights(c, influences[:3], keep=2)
    add("lurker_crest", crest, "fin", 1, membrane_detail("#33401f", "#c4672a", seed + 4, 133), [(influences[i][0], w[:, i]) for i in range(3)])
    xs = [-0.26 - 0.055 * i for i in range(12)]
    for tag, hint, height, z in (("over", (-0.3, 0, 1), 0.058, 0.2), ("under", (-0.3, 0, -1), 0.04, 0.12)):
        tall = [height * math.sin(math.pi * (0.1 + 0.8 * (i + 0.5) / 12)) ** 0.6 for i in range(12)]
        blade = fin(f"lurker_tail_{tag}", body.high, [(x, 0, z) for x in xs], tall, hint, 0.0055, spines=1)
        w = segment_weights(coords(blade), influences[2:5], keep=2)
        add(blade.name, blade, "fin", 1, membrane_detail("#33401f", "#b05a26", seed + 5, 121), [(influences[2 + i][0], w[:, i]) for i in range(3)])
    return parts


# ---------------------------------------------------------------- spider

SPIDER_FIT = 20.2  # metres per source unit: the Quaternius body at the rig's length
SPIDER_LEG_PAIRS = {"FrontLeg": 1, "MidFrontLeg": 2, "MidBackLeg": 3, "BackLeg": 4}


def spider_source(source_path):
    """The CC0 Quaternius spider's mesh as islands in rig axes, and its leg joints: (islands [(co, faces, group sums)],
    {leg: [hip, knee, ankle, foot]})."""
    before, actions = set(bpy.data.objects), set(bpy.data.actions)
    bpy.ops.import_scene.gltf(filepath=source_path)
    loaded = [o for o in bpy.data.objects if o not in before]
    armature = next(o for o in loaded if o.type == "ARMATURE")
    mesh = next(o for o in loaded if o.type == "MESH" and o.find_armature() == armature)
    fit = lambda p: V((-p[2] * SPIDER_FIT + 0.04, p[0] * SPIDER_FIT, -p[1] * SPIDER_FIT + 0.055))
    heads = {b.name: fit(b.head_local) for b in armature.data.bones}
    joints = {}
    for name, pair in SPIDER_LEG_PAIRS.items():
        for side in "LR":
            foot = "FrontFoot2.R" if (name, side) == ("FrontLeg", "R") else f"{name[:-3]}Foot.{side}"
            joints[f"{side}{pair}"] = [heads[f"{name}.{side}"], heads[f"{name}2.{side}"], heads[f"{name}3.{side}"], heads[foot]]
    names = {g.index: g.name for g in mesh.vertex_groups}
    bm = bmesh.new()
    bm.from_mesh(mesh.data)
    deform = bm.verts.layers.deform.active
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-7)  # the glTF's split normals
    bm.verts.index_update()
    islands, seen = [], set()
    for start in bm.verts:
        if start in seen:
            continue
        stack, found = [start], []
        seen.add(start)
        while stack:
            v = stack.pop()
            found.append(v)
            for edge in v.link_edges:
                other = edge.other_vert(v)
                if other not in seen:
                    seen.add(other)
                    stack.append(other)
        found.sort(key=lambda v: v.index)
        index = {v: i for i, v in enumerate(found)}
        totals = {}
        for v in found:
            for g, w in v[deform].items():
                totals[names[g]] = totals.get(names[g], 0.0) + w
        faces = sorted({f for v in found for f in v.link_faces}, key=lambda f: f.index)
        islands.append(([fit(v.co) for v in found], [[index[v] for v in f.verts] for f in faces], totals))
    bm.free()
    for obj in loaded:
        bpy.data.objects.remove(obj, do_unlink=True)
    for action in [a for a in bpy.data.actions if a not in actions]:
        bpy.data.actions.remove(action)
    return islands, joints


def island_mesh(name, co, faces, quads=True):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(p) for p in co], [], faces)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    if quads:
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.join_triangles(bm, faces=bm.faces[:], angle_face_threshold=math.radians(50), angle_shape_threshold=math.radians(60))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        bm.to_mesh(mesh)
        bm.free()
    return obj


def relay(co, old, new, thicken):
    """Carry points wrapped round the polyline ``old`` onto the polyline ``new``: each span turned, stretched to the new
    length and ``thicken``ed (per span), the spans blended round the joints."""
    co = np.array([tuple(p) for p in co])
    total, weight = np.zeros_like(co), np.zeros(len(co))
    for a, b, c, d, fat in zip(old, old[1:], new, new[1:], thicken):
        turn = (b - a).rotation_difference(d - c).to_matrix()
        t = ((co - np.array(a)) @ np.array(b - a)) / (b - a).length_squared
        off = co - np.array(a) - np.outer(t, np.array(b - a))
        placed = np.array(c) + np.outer(t, np.array(d - c)) + (off @ np.array(turn).T) * fat
        w = (seg_distance(co, a, b) + 0.004) ** -6
        total += placed * w[:, None]
        weight += w
    return total / weight[:, None]


def bristle_detail(seed, colour, depth=0.004, frequency=120.0, rough=0.62):
    """Coarse bristles over chitin; ``colour(co, nr)`` paints the ground they grow on (linear RGB)."""
    def detail(obj):
        co = coords(obj)
        f1, _ = cells(co * np.array([0.55, 1, 1]), frequency, seed)
        tuft = smoothstep(0.55, 0.1, f1)
        displace(obj, depth * (0.75 * tuft + 0.8 * fractal(co, 34.0, 3, seed + 1)))
        co, nr = coords(obj), normals(obj)
        albedo = colour(co, nr) * (0.72 + 0.5 * tuft)[:, None]
        albedo = albedo * (1 + 0.5 * fractal(co, 48.0, 2, seed + 2))[:, None]
        paint(obj, albedo, rough)
    return detail


SPIDER_COAT = {"ground": "#4d3a28", "dark": "#1c1510", "band": "#97764a", "mark": "#c9a468"}


def spider_body_colour(seed):
    ground, dark, band, mark = (srgb(SPIDER_COAT[k]) for k in ("ground", "dark", "band", "mark"))

    def colour(co, nr):
        x, y, up = co[:, 0], np.abs(co[:, 1]), nr[:, 2]
        albedo = mix(ground, dark, smoothstep(-0.1, 0.3, fractal(co, 9.0, 3, seed)))
        abdomen = smoothstep(-0.07, -0.12, x)
        # the folium: a pale leaf down the abdomen's back, notched by dark chevrons
        along = np.clip((-0.12 - x) / 0.34, 0, 1)
        half = 0.062 * np.sin(np.pi * np.clip(0.12 + 0.8 * along, 0, 1)) + 0.012 * np.abs(np.sin(along * 16))
        leaf = smoothstep(half, half - 0.02, y) * smoothstep(0.15, 0.45, up) * abdomen
        albedo = mix(albedo, mark, 0.9 * leaf)
        chevrons = smoothstep(0.25, 0.65, np.sin((x - 0.9 * y) * 85)) * smoothstep(0.14, 0.02, y)
        albedo = mix(albedo, dark, 0.92 * chevrons * leaf)
        rim = smoothstep(0.02, 0.008, np.abs(y - half - 0.006)) * smoothstep(0.1, 0.4, up) * abdomen
        albedo = mix(albedo, dark, 0.8 * rim)
        flecks = smoothstep(0.2, 0.42, fractal(co, 26.0, 2, seed + 3)) * abdomen * (1 - leaf)
        albedo = mix(albedo, band, 0.55 * flecks)
        # the head shield: pale margins and a dark mask that rays out from its groove
        shield = 1 - abdomen
        rays = np.sin(np.arctan2(co[:, 1], x - 0.03) * 8) * 0.5 + 0.5
        albedo = mix(albedo, band, 0.6 * shield * smoothstep(0.35, 0.75, up) * smoothstep(0.35, 0.8, rays))
        albedo = mix(albedo, dark, 0.7 * shield * smoothstep(0.035, 0.012, np.hypot(x - 0.03, y)))
        return mix(albedo, dark, 0.7 * smoothstep(0.1, -0.5, up))
    return colour


def spider_parts(legs, source_path, seed):
    islands, joints = spider_source(source_path)
    ground, dark, band = (srgb(SPIDER_COAT[k]) for k in ("ground", "dark", "band"))
    parts = []

    def add(name, obj, kind, subdivisions, detail, weights, sculpted=False):
        bind(obj, weights)
        part = modelled_part(name, obj, kind, subdivisions, detail)
        part.sculpted = sculpted
        parts.append(part)

    eyes = []
    for co, faces, totals in islands:
        groups = {g.rsplit(".", 1)[0].rstrip("23") + g[-2:] for g in totals if "Leg" in g}
        owner = max(totals, key=totals.get)
        if "Abdomen" in totals:  # the body
            obj = island_mesh("spider_body", co, faces)
            apply_modifier(obj, "SUBSURF", levels=1, render_levels=1)
            c = coords(obj)
            # a heavier, egg-shaped abdomen lifted behind a narrow waist, and a flatter head shield
            rear = smoothstep(-0.08, -0.2, c[:, 0])
            c[:, 2] += 0.022 * rear
            c[:, 1] *= 1 - 0.12 * (1 - rear)
            obj.data.vertices.foreach_set("co", c.reshape(-1))
            obj.data.update()
            abdomen = smoothstep(-0.05, -0.11, coords(obj)[:, 0])
            add("spider_body", obj, "skin", 2, bristle_detail(seed, spider_body_colour(seed + 4), 0.006, 95.0), [("Abdomen", abdomen), ("Body", 1 - abdomen)], True)
            body = parts[-1].high
        elif groups:  # a leg, laid along the rig's leg with a slight bow in its shin
            side = owner[-1]
            leg = f"{side}{SPIDER_LEG_PAIRS[owner.rsplit('.', 1)[0].rstrip('23').replace('Foot', 'Leg')]}"
            d, attach, knee, foot = legs[leg]
            old = joints[leg]
            share = (old[2] - old[1]).length / ((old[2] - old[1]).length + (old[3] - old[2]).length)
            bow = knee.lerp(foot, share) + d * 0.016 + V((0, 0, 0.012))
            placed = relay(co, old, [attach - V((0, 0.02 if attach.y > 0 else -0.02, 0)), knee, bow, foot], (1.75, 1.55, 1.3))
            placed[:, 2] = np.maximum(placed[:, 2], 0.0)
            obj = island_mesh(f"spider_leg_{leg}", placed, faces)
            apply_modifier(obj, "SUBSURF", levels=1, render_levels=1)
            decimate(obj, 290)
            placed = coords(obj)
            shin = smoothstep(-0.02, 0.02, seg_distance(placed, attach, knee) - seg_distance(placed, knee, foot))
            run = [np.array(attach), np.array(knee), np.array(foot)]
            upper, lower = np.linalg.norm(run[1] - run[0]), np.linalg.norm(run[2] - run[1])

            def colour(co, nr, run=run, upper=upper, lower=lower):
                near_shin = seg_distance(co, run[1], run[2]) < seg_distance(co, run[0], run[1])
                s = np.where(near_shin, upper + along_axis(run[1], run[2])(co) * lower, along_axis(run[0], run[1])(co) * upper) / (upper + lower)
                albedo = mix(ground, dark, smoothstep(-0.2, 0.3, fractal(co, 14.0, 2, seed + 5)))
                for at, width in ((0.18, 0.035), (0.36, 0.035), (0.56, 0.05), (0.75, 0.04)):
                    albedo = mix(albedo, band, 0.95 * smoothstep(width, width * 0.55, np.abs(s - at)))
                    albedo = mix(albedo, dark, 0.8 * smoothstep(0.022, 0.01, np.abs(s - at - width - 0.012)))
                return mix(albedo, dark, 0.9 * smoothstep(0.86, 0.96, s))
            add(obj.name, obj, "skin", 2, bristle_detail(seed + 10, colour, 0.0035, 150.0), [(f"Shin{leg}", shin), (f"Leg{leg}", 1 - shin)], True)
            # long bristles standing off the leg
            side_v = d.cross(V((0, 0, 1)))

            def setae(bm, attach=attach, knee=knee, foot=foot, side_v=side_v, k0=int(leg[1]), surface=parts[-1].high):
                for a, b, count, size in ((attach, knee, 6, 0.036), (knee, foot, 8, 0.032)):
                    t = (b - a).normalized()
                    out = side_v.cross(t).normalized()
                    if out.z < 0:
                        out = -out
                    for k in range(count):
                        u = (k + 0.7) / (count + 0.6)
                        turn = math.radians(-70 + 140 * ((k * 0.618 + k0 * 0.37) % 1.0))
                        n = out * math.cos(turn) + side_v * math.sin(turn)
                        hit, root, _, _ = surface.ray_cast(a.lerp(b, u) + n * 0.09, -n, distance=0.12)
                        if hit:
                            spike(bm, root - n * 0.003, root + (n * 0.75 + t * 0.65) * size * (1 - 0.4 * u), 0.0028, 3)
            hair = solid(f"spider_setae_{leg}", setae)
            c = coords(hair)
            lower_half = (seg_distance(c, knee, foot) < seg_distance(c, attach, knee)).astype(float)
            add(hair.name, hair, "smooth", 0, solid_colour("#2a1f16", 0.7, seed=seed + 6), [(f"Shin{leg}", lower_half), (f"Leg{leg}", 1 - lower_half)])
        elif len(co) > 90:  # an eye
            centre = sum(co, Vector()) / len(co)
            eyes.append((centre, max((p - centre).length for p in co)))
        else:  # a feeler beside the fangs, drawn back toward the head
            root = max(co, key=lambda p: -p.x)
            s = 1 if root.y > 0 else -1
            shrunk = [root + (p - root) * 0.72 for p in co]
            obj = island_mesh(f"spider_palp_{'L' if s > 0 else 'R'}", shrunk, faces)
            add(obj.name, obj, "skin", 2, bristle_detail(seed + 20, lambda co, nr: mix(ground, band, smoothstep(0.2, 0.3, co[:, 0])), 0.003, 150.0), "Body", True)
    for i, (centre, radius) in enumerate(eyes):
        s = 1 if centre.y > 0 else -1
        eye = sphere(f"spider_eye_{i}", centre - V((0.004, 0, 0)), radius * 0.82, 10, 6)
        add(eye.name, eye, "smooth", 2, eye_detail((0.8, s * 0.35, 0.45), "#9c1f16", "#2b0504", sclera="#470b08"), "Body")
    # the fangs: a bristled base on each fang bone and a long curved point, both swinging with it
    for s, bone in ((1, "FangL"), (-1, "FangR")):
        base = sphere(f"spider_chelicera_{bone[-1]}", (0.175, s * 0.034, 0.158), 0.034, 10, 7, (0.85, 0.78, 1.25))
        add(base.name, base, "skin", 2, bristle_detail(seed + 30, lambda co, nr: np.tile(dark * 1.6, (len(co), 1)), 0.003, 150.0), bone, True)
        point = solid(f"spider_fang_{bone[-1]}", lambda bm, s=s: tube(
            bm, [(0.19, s * 0.036, 0.13), (0.206, s * 0.037, 0.105), (0.207, s * 0.032, 0.08), (0.194, s * 0.024, 0.056)], [0.0135, 0.0115, 0.0075, 0.0008], 7))
        add(point.name, point, "bone", 1, solid_colour(("#3a1710", "#120604"), 0.22, seed=seed + 7), bone)
    # bristles over the abdomen, swept back
    def coat(bm):
        for k in range(46):
            a, b = math.radians(-62 + 124 * ((k * 0.618) % 1.0)), -0.14 - 0.31 * ((k * 0.7549) % 1.0)
            out = V((0, math.sin(a), math.cos(a)))
            hit, at, normal, _ = body.ray_cast(V((b, 0, 0.27)) + out * 0.5, -out, distance=0.5)
            if hit:
                spike(bm, at - normal * 0.004, at + (normal * 0.7 + V((-1, 0, 0.1)) * 0.7) * 0.034, 0.003, 3)
    hair = solid("spider_setae_abdomen", coat)
    add(hair.name, hair, "smooth", 0, solid_colour("#33261a", 0.7, seed=seed + 8), "Abdomen")
    return parts


# ---------------------------------------------------------------- river crayfish

CRAYFISH_COLOURS = {"shell": "#5a4526", "dark": "#241c12", "edge": "#a88a55", "claw": "#7c3a20", "tip": "#d98a4a", "under": "#b99a68"}


def shell_detail(seed, base="shell", rough=0.38, spots=0.0018, edge=None, under=lambda co: 1.0):
    """Armour: pitted and knobbed, mottled dark over ``base``, worn pale along its rims (``edge(co)`` 0..1, dark where it is
    negative) and pale underneath as far as ``under(co)`` allows."""
    colours = {k: srgb(v) for k, v in CRAYFISH_COLOURS.items()}

    def detail(obj):
        co = coords(obj)
        f1, _ = cells(co, 62.0, seed)
        knobs = smoothstep(0.34, 0.12, f1)
        up = normals(obj)[:, 2]
        displace(obj, spots * knobs * smoothstep(-0.4, 0.2, up) + 0.0016 * fractal(co, 24.0, 3, seed + 1))
        co, up = coords(obj), normals(obj)[:, 2]
        albedo = mix(colours[base], colours["dark"], 0.8 * smoothstep(0.0, 0.32, fractal(co, 11.0, 4, seed + 2)) * smoothstep(-0.5, 0.2, up))
        albedo = mix(albedo, colours["edge"], 0.45 * smoothstep(0.12, 0.4, fractal(co, 30.0, 2, seed + 3)) + 0.35 * knobs)
        if edge is not None:
            rim = edge(co)
            albedo = mix(albedo, colours["edge"], 0.85 * np.clip(rim, 0, 1))
            albedo = mix(albedo, colours["dark"], 0.9 * np.clip(-rim, 0, 1))
        albedo = mix(albedo, colours["under"], 0.8 * under(co) * smoothstep(-0.25, -0.7, up))
        paint(obj, albedo, rough + 0.12 * knobs)
    return detail


def crayfish_parts(legs, hands, seed):
    """``hands``: side -> (side sign, size, the hand's rest height, palm radii, where the fingers start and end (x))."""
    colours = {k: srgb(v) for k, v in CRAYFISH_COLOURS.items()}
    parts = []

    def add(name, obj, detail, bone, kind="bone", subdivisions=2):
        bind(obj, bone)
        parts.append(modelled_part(name, obj, kind, subdivisions, detail))

    # The carapace: one long saddle, pinched by the cervical groove, drawn out into the rostrum.
    profile = ((-0.125, 0.15, 0.078, 0.052, 0.04), (-0.115, 0.151, 0.09, 0.066, 0.05), (-0.07, 0.153, 0.101, 0.079, 0.058), (0.0, 0.155, 0.108, 0.088, 0.062),
               (0.06, 0.156, 0.107, 0.088, 0.062), (0.1, 0.157, 0.102, 0.083, 0.06), (0.113, 0.157, 0.096, 0.076, 0.058), (0.13, 0.158, 0.099, 0.08, 0.057),
               (0.175, 0.161, 0.085, 0.066, 0.05), (0.21, 0.166, 0.062, 0.05, 0.04), (0.235, 0.172, 0.04, 0.034, 0.028), (0.262, 0.178, 0.021, 0.02, 0.016),
               (0.3, 0.184, 0.012, 0.011, 0.01), (0.345, 0.196, 0.0016, 0.0016, 0.0016))

    def carapace(bm):
        loft(bm, [(x, 0, z) for x, z, *_ in profile], [(w, a, b, 2.3) for _, _, w, a, b in profile], 20)

    def groove(co):
        # the cervical groove sweeps forward down each cheek; the midline seam runs behind it
        sweep = co[:, 0] - 0.113 - 0.9 * np.maximum(0.0, 0.2 - co[:, 2]) ** 1.2
        lines = smoothstep(0.011, 0.004, np.abs(sweep)) * smoothstep(0.1, 0.13, co[:, 2])
        seam = smoothstep(0.007, 0.002, np.abs(np.abs(co[:, 1]) - 0.012)) * smoothstep(0.1, 0.08, co[:, 0]) * smoothstep(0.2, 0.22, co[:, 2])
        rear = smoothstep(-0.105, -0.113, co[:, 0])
        ridge = smoothstep(0.2, 0.24, co[:, 0]) * smoothstep(0.55, 0.8, np.abs(co[:, 1]) / np.interp(co[:, 0], [0.2, 0.262, 0.345], [0.066, 0.02, 0.003]))
        return rear + ridge - lines - 0.7 * seam
    shell = solid("crayfish_carapace", carapace)
    add("crayfish_carapace", shell, shell_detail(seed, edge=groove, spots=0.0026, under=lambda co: smoothstep(0.23, 0.16, co[:, 0])), "Body", subdivisions=3)

    def spines(bm):
        for s in (1, -1):
            spike(bm, (0.262, s * 0.017, 0.184), (0.297, s * 0.026, 0.198), 0.006)  # beside the rostrum's tip
            spike(bm, (0.2, s * 0.05, 0.2), (0.236, s * 0.056, 0.215), 0.009)  # behind each eye
            spike(bm, (0.13, s * 0.09, 0.185), (0.158, s * 0.108, 0.19), 0.008)
            spike(bm, (0.125, s * 0.095, 0.16), (0.15, s * 0.116, 0.16), 0.008)
    add("crayfish_spines", solid("crayfish_spines", spines), solid_colour((CRAYFISH_COLOURS["edge"], CRAYFISH_COLOURS["shell"]), 0.4, seed=seed), "Body", subdivisions=0)

    # The tail: two overlapping plates to each of its three bones, each with a pointed side flap, then the fan.
    plates = (("Tail1", -0.115, 0.15, 0.092, 0.07), ("Tail1", -0.17, 0.149, 0.09, 0.068), ("Tail2", -0.225, 0.143, 0.085, 0.064), ("Tail2", -0.277, 0.135, 0.079, 0.059),
              ("Tail3", -0.327, 0.126, 0.072, 0.053), ("Tail3", -0.373, 0.117, 0.064, 0.046))
    for i, (bone, x, z, w, h) in enumerate(plates):
        def plate(bm, x=x, z=z, w=w, h=h):
            loft(bm, [(x + 0.012, 0, z), (x, 0, z), (x - 0.04, 0, z - 0.004), (x - 0.06, 0, z - 0.007), (x - 0.064, 0, z - 0.008)],
                 [(w * 0.8, h * 0.78, 0.03, 2.4), (w * 0.94, h * 0.93, 0.036, 2.4), (w, h, 0.036, 2.4), (w * 1.02, h * 1.03, 0.034, 2.4), (w * 0.9, h * 0.9, 0.028, 2.4)], 18)
            for s in (1, -1):
                tube(bm, [(x - 0.022, s * w * 0.9, z - 0.012), (x - 0.034, s * w * 0.99, z - 0.036), (x - 0.05, s * w * 0.95, z - 0.062)],
                     [0.02, 0.019, 0.0015], 6, ovals=[(0.022, 0.012), (0.019, 0.009), (0.0015, 0.0015)])
        rim = lambda co, x=x: smoothstep(x - 0.05, x - 0.057, co[:, 0]) - smoothstep(x - 0.034, x - 0.042, co[:, 0]) * smoothstep(x - 0.056, x - 0.05, co[:, 0]) - 0.8 * smoothstep(x - 0.004, x + 0.006, co[:, 0])
        add(f"crayfish_plate_{i}", solid(f"crayfish_plate_{i}", plate), shell_detail(seed + 2 + i, edge=rim, spots=0.0014), bone)

    def fan(bm):
        def leaf(root, tip, width, thick=0.007):
            root, tip = V(root), V(tip)
            loft(bm, [root.lerp(tip, u) for u in (0, 0.25, 0.6, 0.88, 1.0)],
                 [(width * k, thick * m, thick * m, 2.2) for k, m in ((0.45, 1.2), (0.8, 1.2), (1.0, 0.9), (0.85, 0.6), (0.4, 0.3))], 10)
        leaf((-0.415, 0, 0.108), (-0.53, 0, 0.086), 0.034, 0.009)
        for s in (1, -1):
            leaf((-0.42, s * 0.03, 0.104), (-0.522, s * 0.076, 0.086), 0.03)
            leaf((-0.418, s * 0.042, 0.1), (-0.498, s * 0.122, 0.084), 0.031)
    fringe = lambda co: smoothstep(-0.5, -0.525, co[:, 0] - 0.22 * np.abs(co[:, 1])) - 0.8 * smoothstep(0.35, 0.8, np.sin(np.arctan2(co[:, 1], -0.36 - co[:, 0]) * 34)) * smoothstep(-0.44, -0.47, co[:, 0])
    add("crayfish_fan", solid("crayfish_fan", fan), shell_detail(seed + 9, edge=fringe, spots=0.0008, under=lambda co: 0.0), "Fan")

    # Mouthparts, feelers, eyes.
    def mouth(bm):
        for s in (1, -1):
            tube(bm, [(0.14, s * 0.03, 0.102), (0.2, s * 0.032, 0.1), (0.24, s * 0.03, 0.108), (0.252, s * 0.02, 0.13), (0.246, s * 0.013, 0.147)], [0.017, 0.019, 0.016, 0.011, 0.004], 7)
            loft(bm, [(0.205, s * 0.052, 0.165), (0.25, s * 0.062, 0.166), (0.288, s * 0.058, 0.17)], [(0.014, 0.004, 0.004, 2), (0.015, 0.004, 0.004, 2), (0.002, 0.002, 0.002, 2)], 8)
            tube(bm, [(0.235, s * 0.02, 0.17), (0.28, s * 0.032, 0.178), (0.335, s * 0.055, 0.2), (0.375, s * 0.075, 0.214)], [0.007, 0.005, 0.0032, 0.0008], 5)
            for x in (-0.16, -0.225, -0.29):  # swimmerets under the tail
                loft(bm, [(x, s * 0.03, 0.112 + (x + 0.16) * 0.12), (x - 0.02, s * 0.042, 0.088 + (x + 0.16) * 0.12), (x - 0.045, s * 0.047, 0.07 + (x + 0.16) * 0.12)],
                     [(0.008, 0.004, 0.004, 2), (0.012, 0.004, 0.004, 2), (0.003, 0.002, 0.002, 2)], 6)
    obj = solid("crayfish_mouth", mouth)
    c = coords(obj)[:, 0]
    add("crayfish_mouth", obj, solid_colour((CRAYFISH_COLOURS["under"], CRAYFISH_COLOURS["claw"]), 0.45, seed=seed + 12),
        [("Body", (c > -0.1).astype(float)), ("Tail1", ((c <= -0.1) & (c > -0.215)).astype(float)), ("Tail2", (c <= -0.215).astype(float))], subdivisions=1)
    for s, side in ((1, "L"), (-1, "R")):
        whip = solid(f"crayfish_antenna_{side}", lambda bm, s=s: tube(bm, [
            (0.205, s * 0.034, 0.182), (0.25, s * 0.052, 0.19), (0.31, s * 0.083, 0.209), (0.4, s * 0.12, 0.23), (0.49, s * 0.152, 0.236), (0.58, s * 0.182, 0.226), (0.66, s * 0.204, 0.2)],
            [0.012, 0.0095, 0.0062, 0.005, 0.004, 0.0029, 0.0009], 6))
        add(whip.name, whip, solid_colour((CRAYFISH_COLOURS["claw"], CRAYFISH_COLOURS["dark"]), 0.45, seed=seed + 13), f"Antenna{side}", subdivisions=1)
        stalk = solid(f"crayfish_stalk_{side}", lambda bm, s=s: tube(bm, [(0.2, s * 0.034, 0.194), (0.232, s * 0.052, 0.208), (0.243, s * 0.057, 0.212)], [0.012, 0.0125, 0.0135], 8))
        add(stalk.name, stalk, solid_colour((CRAYFISH_COLOURS["shell"], CRAYFISH_COLOURS["dark"]), 0.4, seed=seed + 14), "Body", subdivisions=1)
        eye = sphere(f"crayfish_eye_{side}", (0.249, s * 0.061, 0.215), 0.0165, 10, 7)
        add(eye.name, eye, eye_detail((0.6, s * 0.6, 0.5), "#17110c", "#000000", sclera="#0a0705"), "Body", "smooth", 1)

    # The claws: the left a slim cutter, the right a heavy crusher; the outer finger opens.
    for side, (s, size, hand, palm, start, end) in hands.items():
        y, z = hand.y, hand.z
        w, h = palm[1] * 1.2, palm[2] * 1.3

        def arm(bm, s=s, size=size, y=y, z=z):
            elbow, wrist = V((0.245, s * (0.07 + 0.66 * (abs(y) - 0.07)), 0.142)), V((0.312, y, z))
            loft(bm, [V((0.14, s * 0.055, 0.12)), V((0.18, s * 0.078, 0.13)), elbow.lerp(wrist, -0.25), elbow],
                 [(0.014 * size, 0.014 * size, 0.014 * size, 2), (0.02 * size, 0.018 * size, 0.018 * size, 2.2), (0.026 * size, 0.022 * size, 0.02 * size, 2.4), (0.018 * size, 0.016 * size, 0.016 * size, 2)], 10)
            loft(bm, [elbow - V((0.004, 0, 0)), elbow.lerp(wrist, 0.3), elbow.lerp(wrist, 0.8), wrist + V((0.012, 0, 0))],
                 [(0.015 * size, 0.014 * size, 0.013 * size, 2), (0.025 * size, 0.022 * size, 0.02 * size, 2.3), (0.03 * size, 0.024 * size, 0.022 * size, 2.3), (0.018 * size, 0.015 * size, 0.015 * size, 2)], 10)
            for a, b in (((0.222, 0.058, 0.165), (0.245, 0.045, 0.18)), ((0.29, 0.092, 0.17), (0.318, 0.076, 0.184)), ((0.275, 0.125, 0.165), (0.3, 0.142, 0.176))):
                spike(bm, (a[0], s * a[1], a[2]), (b[0], s * b[1], b[2]), 0.006 * size, 5)
        add(f"crayfish_arm_{side}", solid(f"crayfish_arm_{side}", arm), shell_detail(seed + 15, "claw"), f"Arm{side}")
        length = end - start
        xs = (0.312, 0.33, 0.312 + 0.35 * (start - 0.312), 0.312 + 0.75 * (start - 0.312), start, start + 0.35 * length, start + 0.75 * length, end)
        inner = (0, -0.05, -0.1, -0.16, -0.42, -0.5, -0.36, -0.02)  # the fixed finger bows inward, its tip hooking back out
        wide = (0.42, 0.72, 0.98, 1.0, 0.5, 0.36, 0.24, 0.03)
        deep = (0.6, 0.85, 1.05, 1.0, 0.72, 0.56, 0.4, 0.05)

        def palm_and_finger(bm, s=s, y=y, z=z, w=w, h=h, xs=xs, start=start, length=length):
            loft(bm, [(x, y + s * w * o, z) for x, o in zip(xs, inner)], [(w * a, h * b, h * b, 2.3) for a, b in zip(wide, deep)], 14)
            for k in range(5):  # teeth on the fixed finger's biting edge
                u = 0.1 + 0.17 * k
                bow = np.interp(u, [0, 0.35, 0.75, 1], [-0.42, -0.5, -0.36, -0.02]) + np.interp(u, [0, 0.35, 0.75, 1], [0.5, 0.36, 0.24, 0.03]) * 0.8
                p = V((start + u * length, y + s * w * bow, z))
                spike(bm, p, p + V((0.002, s * 0.16 * w * (1.3 if k in (1, 2) else 1), 0)), 0.1 * w, 5)
            for k in range(3):  # spines along the palm's inner edge
                p = V((0.335 + 0.035 * k, y - s * w * 0.95, z + 0.2 * h))
                spike(bm, p, p + V((0.02, -s * 0.18 * w, 0.004)), 0.1 * w, 5)
        tips = lambda co, end=end, length=length: smoothstep(end - 0.3 * length, end - 0.1 * length, co[:, 0])
        add(f"crayfish_hand_{side}", solid(f"crayfish_hand_{side}", palm_and_finger), claw_detail(seed + 16, tips), f"Hand{side}", subdivisions=3)

        def dactyl(bm, s=s, y=y, z=z, w=w, h=h, start=start, length=length):
            us, bow = (-0.12, 0.05, 0.35, 0.75, 1.0), (0.5, 0.58, 0.62, 0.42, 0.06)
            loft(bm, [(start + u * length, y + s * w * o, z) for u, o in zip(us, bow)],
                 [(w * a, h * b, h * b, 2.2) for a, b in ((0.2, 0.4), (0.33, 0.62), (0.28, 0.5), (0.2, 0.36), (0.03, 0.05))], 10)
            for k in range(4):
                u = 0.2 + 0.18 * k
                p = V((start + u * length, y + s * w * (np.interp(u, us, bow) - 0.22), z))
                spike(bm, p, p + V((0.002, -s * 0.14 * w, 0)), 0.09 * w, 5)
        add(f"crayfish_dactyl_{side}", solid(f"crayfish_dactyl_{side}", dactyl), claw_detail(seed + 17, tips), f"Finger{side}")

    # Eight walking legs, each in two joints with a spur, the front two pairs ending in little pincers.
    for leg, (d, attach, knee, foot) in legs.items():
        root = attach - V((0, math.copysign(0.03, attach.y), 0))
        thigh = solid(f"crayfish_thigh_{leg}", lambda bm: tube(bm, [root, attach.lerp(knee, 0.3), attach.lerp(knee, 0.85), knee + (knee - attach) * 0.06],
                                                                [0.013, 0.0185, 0.0165, 0.009], 7))
        add(thigh.name, thigh, shell_detail(seed + 18, "claw", spots=0.0008), f"Leg{leg}", subdivisions=1)
        bend = knee.lerp(foot, 0.42) + d * 0.009 + V((0, 0, 0.005))

        def shin(bm):
            tube(bm, [knee, knee.lerp(bend, 0.3), bend, bend.lerp(foot, 0.12), foot], [0.0105, 0.0142, 0.012, 0.0095, 0.0014], 7)
            if leg[1] in "12":
                spike(bm, bend.lerp(foot, 0.4), foot + V((0.014, 0, 0.012)), 0.0055, 5)
        lower = solid(f"crayfish_shin_{leg}", shin)
        nail = lambda co, foot=np.array(foot): smoothstep(0.05, 0.02, np.linalg.norm(co - foot, axis=1))
        add(lower.name, lower, claw_detail(seed + 19, nail, 0.0006), f"Shin{leg}", subdivisions=1)
    return parts


def claw_detail(seed, tips, spots=0.0024):
    """The claws' rust-red armour, orange and worn toward ``tips(co)`` 0..1, knobbed on top."""
    base = shell_detail(seed, "claw", 0.36, spots)

    def detail(obj):
        base(obj)
        attribute = obj.data.color_attributes["paint"]
        rgba = np.empty(len(obj.data.vertices) * 4)
        attribute.data.foreach_get("color", rgba)
        rgba = rgba.reshape(-1, 4)
        rgba[:, :3] = mix(rgba[:, :3], srgb(CRAYFISH_COLOURS["tip"]), 0.8 * tips(coords(obj)))
        attribute.data.foreach_set("color", rgba.reshape(-1))
    return detail


# ---------------------------------------------------------------- doe

def doe_detail(masks, seed):
    """A red deer hind in summer coat: red-brown, darker along the spine, paling down the flanks to a cream belly, throat
    and inner legs, a pale rump patch, dark face and hooves; the hair is streaked along the body. ``masks``: per face of
    the source, which of its materials it was."""
    def detail(obj):
        co = coords(obj)
        names = obj.data.attributes["doe_mask"]
        tag = np.empty(len(obj.data.polygons), dtype=np.int32)
        names.data.foreach_get("value", tag)
        counts = np.zeros((len(co), len(masks)))
        for p, t in zip(obj.data.polygons, tag):
            for v in p.vertices:
                counts[v, t] += 1
        share = counts / counts.sum(axis=1, keepdims=True)
        part = lambda name: share[:, masks.index(name)] if name in masks else np.zeros(len(co))
        hard = np.clip(part("Hooves") + part("Eye_Lighter") + part("Eye_Black") + part("Eye_White"), 0, 1)
        streak = fractal(co * np.array([1.0, 0.32, 0.55]), 46.0, 3, seed)
        displace(obj, 0.0022 * streak * (1 - hard))
        nr = normals(obj)
        up = nr[:, 2]
        red, spine, pale = srgb("#8f5a33"), srgb("#4f3120"), srgb("#d9c19a")
        # the head faces -Y; metres
        z, y, x = co[:, 2], co[:, 1], np.abs(co[:, 0])
        albedo = mix(red, srgb("#a56c3f"), smoothstep(-0.2, 0.35, fractal(co, 4.0, 2, seed + 1)))
        body = smoothstep(0.62, 0.72, z)
        albedo = mix(albedo, spine, 0.75 * smoothstep(0.55, 0.95, up) * smoothstep(0.07, 0.015, x) * smoothstep(-0.55, -0.35, y))
        albedo = mix(albedo, srgb("#6b4429"), 0.55 * smoothstep(0.2, 0.8, up) * body)
        albedo = mix(albedo, pale, 0.85 * smoothstep(-0.25, -0.75, up) * smoothstep(0.55, 0.66, z))
        albedo = mix(albedo, srgb("#6f4a30"), 0.6 * smoothstep(0.55, 0.2, z))
        albedo = mix(albedo, pale, 0.8 * part("Main_Light"))
        albedo = mix(albedo, srgb("#33241a"), 0.9 * part("Main_Dark"))
        albedo = albedo * (1 + 0.38 * streak)[:, None]
        for name, colour in (("Hooves", "#1d1713"), ("Eye_Lighter", "#3a2213"), ("Eye_Black", "#060504"), ("Eye_White", "#e8e2d6")):
            albedo = mix(albedo, srgb(colour), part(name))
        paint(obj, albedo, 0.86 - 0.45 * np.clip(part("Eye_Lighter") + part("Eye_Black"), 0, 1) - 0.2 * part("Hooves"))
    return detail


def paint_doe(obj, metre, seed=SEEDS["doe"]):
    """Paint ``obj``, the doe's skinned source mesh, in place: ``metre`` is her shipped metres per world unit."""
    noise.seed_set(1)
    to_metres = obj.matrix_world.copy()
    for row in range(3):
        for column in range(4):
            to_metres[row][column] *= metre
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)  # the glTF's split normals
    bm.to_mesh(obj.data)
    bm.free()
    mesh = obj.data
    masks = [slot.material.name for slot in obj.material_slots]
    index = np.empty(len(mesh.polygons), dtype=np.int32)
    mesh.polygons.foreach_get("material_index", index)
    mesh.attributes.new("doe_mask", "INT", "FACE").data.foreach_set("value", index)
    mesh.polygons.foreach_set("material_index", np.zeros(len(index), dtype=np.int32))
    mesh.materials.clear()
    work = bpy.data.objects.new("doe_work", mesh.copy())
    bpy.context.scene.collection.objects.link(work)
    for group in obj.vertex_groups:
        work.vertex_groups.new(name=group.name)
    work.data.transform(to_metres)
    part = modelled_part("doe", work, "cloth", 2, doe_detail(masks, seed))
    part.sculpted = True
    unwrap([work], 0.006)
    material = bake([part], "greyhaven.wild.doe", ATLAS, SAMPLES, 0.012)
    bpy.data.objects.remove(part.high, do_unlink=True)
    low = work.data
    low.transform(to_metres.inverted())
    if low.attributes.get("doe_mask"):
        low.attributes.remove(low.attributes["doe_mask"])
    low.materials.clear()
    low.materials.append(material)
    obj.data = low
    low.name = obj.name
    bpy.data.objects.remove(work)
    bpy.data.meshes.remove(mesh)


SCULPTS = {"marsh-lurker": lurker_parts, "spider": spider_parts, "river-crayfish": crayfish_parts}


def sculpt(animal, obj, *arguments):
    """Build ``animal``'s parts round its rig's joints (``arguments``) and bake them into ``obj``'s mesh."""
    noise.seed_set(SEEDS[animal])
    return assemble(SCULPTS[animal](*arguments, SEEDS[animal]), f"greyhaven.wild.{animal}", obj)
