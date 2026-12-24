"""Greyhaven's boar and bear (#961): simple meshes built along one shared quadruped skeleton, with their fur in the maps.

The pilot of the creature rule (docs/kit-standard.md#creatures-and-characters). The declared Python inputs are ``rig``
(quadruped.py: the skeleton, its constraint layer, the clip bake and its checks, the mesh builder) and ``bake``
(skinned_bake.py: the paint, the atlas packing and the maps). This recipe holds what is a boar's or a bear's own: the
joint positions, the sections of the body, the coat and the choreography. The animal faces +X while it is built and +Z in
the file.

Joint names, clip names and clip lengths are those the greyhaven-wildlife release has always had. New in the rig are the
spine's, neck's, ears', shoulders', hips' and paws' joints.
"""
import math

import bpy
import numpy as np
from mathutils import Vector, noise

FPS = 24
RIG, BAKE = {}, {}
ONE_SHOT = ("Attack_A", "Attack_B", "Hit", "Death", "Alert", "hit_flinch_left", "hit_flinch_right", "hit_stagger", "hit_knockback")
X, Z = Vector((1, 0, 0)), Vector((0, 0, 1))


def validate(p, inputs):
    if type(p) is not dict or set(p) != {"schemaVersion", "animal", "textureSize", "bakeSamples"} or p["schemaVersion"] != 1 or p["animal"] not in BEASTS:
        raise ValueError(f"wildlife_beasts takes schemaVersion 1, textureSize, bakeSamples and an animal of {sorted(BEASTS)}")
    if set(inputs) != {"rig", "bake"}:
        raise ValueError("wildlife_beasts takes exactly the inputs rig and bake")


# ---------------------------------------------------------------- the animals

BOAR_JOINTS = {
    "Body": ((-0.45, 0, 0.55), (-0.2, 0, 0.6)), "Spine": ((-0.2, 0, 0.6), (0.08, 0, 0.62)), "Chest": ((0.08, 0, 0.62), (0.3, 0, 0.64)),
    "Neck": ((0.3, 0, 0.64), (0.42, 0, 0.62)), "Head": ((0.42, 0, 0.62), (0.82, 0, 0.36)), "Jaw": ((0.5, 0, 0.47), (0.74, 0, 0.35)),
    "EarL": ((0.43, 0.085, 0.76), (0.4, 0.14, 0.89)), "Tail": ((-0.55, 0, 0.66), (-0.6, 0, 0.55)), "Tail2": ((-0.6, 0, 0.55), (-0.615, 0, 0.42)),
    "ShoulderFL": ((0.3, 0.09, 0.8), (0.3, 0.12, 0.42)), "LegFL": ((0.3, 0.12, 0.42), (0.3, 0.12, 0.2)), "ShinFL": ((0.3, 0.12, 0.2), (0.283, 0.12, 0.07)),
    "PawFL": ((0.283, 0.12, 0.07), (0.325, 0.12, 0.0)),
    "ShoulderHL": ((-0.35, 0.09, 0.7), (-0.32, 0.12, 0.42)), "LegHL": ((-0.32, 0.12, 0.42), (-0.415, 0.12, 0.2)), "ShinHL": ((-0.415, 0.12, 0.2), (-0.395, 0.12, 0.07)),
    "PawHL": ((-0.395, 0.12, 0.07), (-0.35, 0.12, 0.0)),
}
BEAR_JOINTS = {
    "Body": ((-0.62, 0, 0.85), (-0.26, 0, 0.88)), "Spine": ((-0.26, 0, 0.88), (0.08, 0, 0.92)), "Chest": ((0.08, 0, 0.92), (0.36, 0, 0.96)),
    "Neck": ((0.36, 0, 0.96), (0.5, 0, 0.95)), "Head": ((0.5, 0, 0.95), (1.0, 0, 0.82)), "Jaw": ((0.8, 0, 0.78), (1.04, 0, 0.72)),
    "EarL": ((0.7, 0.13, 1.07), (0.69, 0.17, 1.18)), "Tail": ((-0.82, 0, 0.94), (-0.88, 0, 0.88)), "Tail2": ((-0.88, 0, 0.88), (-0.91, 0, 0.8)),
    "ShoulderFL": ((0.33, 0.15, 1.16), (0.36, 0.2, 0.78)), "LegFL": ((0.36, 0.2, 0.78), (0.31, 0.2, 0.42)), "ShinFL": ((0.31, 0.2, 0.42), (0.326, 0.2, 0.1)),
    "PawFL": ((0.326, 0.2, 0.1), (0.476, 0.2, 0.0)),
    "ShoulderHL": ((-0.5, 0.15, 1.04), (-0.48, 0.2, 0.78)), "LegHL": ((-0.48, 0.2, 0.78), (-0.42, 0.2, 0.42)), "ShinHL": ((-0.42, 0.2, 0.42), (-0.52, 0.2, 0.1)),
    "PawHL": ((-0.52, 0.2, 0.1), (-0.34, 0.2, 0.0)),
}
TAGS = ("coat", "leg", "hoof", "snout", "ear", "tusk", "jaw", "mane", "tail", "claw", "paw")


def leaf(root, tip, spans, wide, thick):
    """Loops of four round the line from ``root`` to ``tip``: ``spans`` is (share of the way, width, thickness)."""
    root, tip, wide, thick = Vector(root), Vector(tip), Vector(wide).normalized(), Vector(thick).normalized()
    loops = []
    for t, w, d in spans:
        at = root.lerp(tip, t)
        loops.append([at + wide * w / 2, at + thick * d / 2, at - wide * w / 2, at - thick * d / 2] if w else [at])
    return loops


def lower_jaw(extra, sections):
    """The lower jaw: a wedge under the snout, its upper side the mouth's floor. ``sections``: (x, top, bottom, half width)."""
    loops = [[(x, 0, top), (x, w, top), (x, w * 0.75, low), (x, 0, low)] for x, top, low, w in sections]
    extra.piece(loops, "jaw", {"Jaw": 1.0}, close=(True, True), middle=True)


def boar_shape(armature):
    body, extra = RIG["Shape"](armature), RIG["Shape"](armature)
    # x, z, tilt, up, down, half width, fullness: narrow hindquarters, a deep chest, the high withers and a long wedge of a head
    stations = [
        (-0.575, 0.585, -24, 0.055, 0.065, 0.045, 0.9), (-0.555, 0.585, -16, 0.125, 0.135, 0.1, 0.87), (-0.5, 0.58, -7, 0.18, 0.195, 0.14, 0.86),
        (-0.41, 0.58, 0, 0.215, 0.235, 0.162, 0.86), (-0.3, 0.585, 0, 0.235, 0.24, 0.168, 0.86), (-0.17, 0.59, 0, 0.262, 0.255, 0.175, 0.85),
        (-0.03, 0.597, 0, 0.285, 0.285, 0.187, 0.85), (0.1, 0.607, 0, 0.305, 0.317, 0.19, 0.85), (0.2, 0.617, 0, 0.312, 0.332, 0.185, 0.85),
        (0.285, 0.625, 4, 0.3, 0.33, 0.176, 0.87), (0.36, 0.63, 10, 0.267, 0.295, 0.164, 0.9), (0.425, 0.623, 18, 0.22, 0.24, 0.15, 0.92),
        (0.48, 0.597, 27, 0.17, 0.188, 0.133, 0.92), (0.535, 0.56, 33, 0.128, 0.15, 0.112, 0.92), (0.59, 0.52, 34, 0.095, 0.112, 0.088, 0.92),
        (0.66, 0.474, 33, 0.073, 0.077, 0.064, 0.92), (0.735, 0.428, 31, 0.061, 0.055, 0.051, 0.9), (0.795, 0.394, 29, 0.056, 0.048, 0.046, 0.88),
        (0.835, 0.372, 26, 0.063, 0.054, 0.053, 0.85), (0.847, 0.366, 26, 0.055, 0.046, 0.046, 0.85)]
    hold = {"ShoulderFL": 0.17, "ShoulderHL": 0.17, "LegFL": 0.1, "LegHL": 0.13}
    fore, hind = body.trunk(stations, 8, 0.09, hold, patches=((8, 10, 5, 7), (2, 5, 5, 7)),
                            bulges=((0.2, 0.56, 0.17, 0.24, 0.028), (-0.38, 0.52, 0.18, 0.22, 0.026), (-0.12, 0.47, 0.14, 0.16, -0.014), (0.49, 0.5, 0.1, 0.12, 0.018)))
    body.limb("FL", fore, [  # x, y, z, fore, aft, wide
        (0.292, 0.122, 0.37, 0.062, 0.072, 0.056), (0.297, 0.121, 0.3, 0.046, 0.052, 0.042), (0.301, 0.12, 0.235, 0.035, 0.037, 0.034),
        (0.302, 0.12, 0.2, 0.037, 0.035, 0.035), (0.299, 0.12, 0.165, 0.029, 0.031, 0.028), (0.291, 0.12, 0.11, 0.024, 0.027, 0.024),
        (0.286, 0.12, 0.072, 0.028, 0.034, 0.029), (0.293, 0.12, 0.045, 0.032, 0.034, 0.03), (0.303, 0.12, 0.0, 0.042, 0.036, 0.036)],
        0.045, ((0, "coat"), (3, "leg"), (8, "hoof")))
    body.limb("HL", hind, [
        (-0.365, 0.122, 0.395, 0.1, 0.095, 0.064), (-0.378, 0.121, 0.32, 0.066, 0.07, 0.049), (-0.4, 0.12, 0.25, 0.04, 0.047, 0.036),
        (-0.413, 0.12, 0.205, 0.033, 0.042, 0.033), (-0.412, 0.12, 0.165, 0.029, 0.034, 0.028), (-0.402, 0.12, 0.11, 0.025, 0.028, 0.024),
        (-0.394, 0.12, 0.072, 0.028, 0.035, 0.029), (-0.384, 0.12, 0.045, 0.032, 0.034, 0.03), (-0.374, 0.12, 0.0, 0.042, 0.036, 0.036)],
        0.045, ((0, "coat"), (3, "leg"), (8, "hoof")))
    body.ease(3)
    lower_jaw(extra, ((0.49, 0.53, 0.43, 0.085), (0.6, 0.465, 0.368, 0.066), (0.69, 0.41, 0.334, 0.048), (0.77, 0.365, 0.32, 0.034)))
    # the tusks curl up out of the lower jaw
    curl = [Vector(p) for p in ((0.71, 0.046, 0.375), (0.735, 0.08, 0.402), (0.73, 0.1, 0.452), (0.702, 0.102, 0.497))]
    extra.piece([*([p + Vector((r, 0, 0)), p + Vector((0, r, 0)), p - Vector((r, 0, 0)), p - Vector((0, r, 0))] for p, r in zip(curl, (0.016, 0.016, 0.012))), [curl[-1]]],
                "tusk", {"Jaw": 1.0}, close=(False, False))
    extra.piece(leaf((0.43, 0.085, 0.755), (0.375, 0.165, 0.925), ((0, 0.085, 0.035), (0.4, 0.105, 0.035), (1, 0, 0)), (0.6, -0.75, 0.35), (0.8, 0.6, -0.1)),
                "ear", {"EarL": 1.0}, close=(False, False))
    # the bristle crest from the poll over the withers to the loins, longest at the withers: long blades lying back over each other
    crest = [(0.425, 0.805, 0.13), (0.35, 0.87, 0.16), (0.27, 0.905, 0.185), (0.18, 0.915, 0.19), (0.085, 0.9, 0.185), (-0.01, 0.875, 0.17), (-0.105, 0.855, 0.15), (-0.2, 0.835, 0.12)]
    for x, z, length in crest:
        extra.tuft((x, 0, z - 0.03), (-0.88, 0, 0.47), length, 0.17, 0.08, "mane", body.nearest_weights(Vector((x, 0, z))))
    # the tail: a thin rod and its tassel
    extra.piece([[(-0.55, 0, 0.665), (-0.565, 0.017, 0.65), (-0.58, 0, 0.64)], [(-0.59, 0, 0.56), (-0.6, 0.012, 0.555), (-0.612, 0, 0.55)],
                 [(-0.588, 0, 0.47), (-0.61, 0.02, 0.465), (-0.632, 0, 0.46)], [(-0.625, 0, 0.36)]], "tail",
                lambda p: {"Tail": 1.0} if p.z > 0.56 else {"Tail2": 1.0}, close=(False, False), middle=True)
    return body, extra


def bear_shape(armature):
    body, extra = RIG["Shape"](armature), RIG["Shape"](armature)
    # a round rump, a heavy back, the hump over the shoulders, a low neck and a broad head that drops steeply to a short muzzle
    stations = [
        (-0.85, 0.82, -26, 0.085, 0.1, 0.085, 0.9), (-0.825, 0.82, -18, 0.185, 0.2, 0.18, 0.86), (-0.75, 0.805, -9, 0.262, 0.275, 0.258, 0.84),
        (-0.63, 0.785, 0, 0.32, 0.34, 0.312, 0.83), (-0.48, 0.78, 0, 0.332, 0.36, 0.328, 0.83), (-0.32, 0.78, 0, 0.33, 0.375, 0.338, 0.83),
        (-0.14, 0.785, 0, 0.335, 0.38, 0.342, 0.83), (0.03, 0.8, 0, 0.363, 0.385, 0.33, 0.83), (0.16, 0.825, 0, 0.413, 0.395, 0.315, 0.84),
        (0.27, 0.85, 2, 0.445, 0.405, 0.306, 0.85), (0.37, 0.87, 5, 0.43, 0.39, 0.29, 0.86), (0.47, 0.895, 9, 0.365, 0.35, 0.268, 0.88),
        (0.56, 0.915, 11, 0.295, 0.29, 0.245, 0.9), (0.645, 0.93, 11, 0.255, 0.25, 0.24, 0.9), (0.72, 0.935, 11, 0.238, 0.222, 0.234, 0.9),
        (0.79, 0.928, 14, 0.22, 0.198, 0.212, 0.9), (0.85, 0.912, 20, 0.182, 0.168, 0.178, 0.9), (0.895, 0.89, 24, 0.126, 0.13, 0.132, 0.9),
        (0.94, 0.872, 16, 0.09, 0.094, 0.1, 0.9), (1.0, 0.856, 10, 0.079, 0.074, 0.088, 0.88), (1.056, 0.843, 8, 0.072, 0.06, 0.077, 0.86),
        (1.09, 0.838, 6, 0.053, 0.045, 0.055, 0.86)]
    hold = {"ShoulderFL": 0.26, "ShoulderHL": 0.27, "LegFL": 0.2, "LegHL": 0.22}
    fore, hind = body.trunk(stations, 8, 0.13, hold, patches=((8, 11, 5, 7), (2, 5, 5, 7)),
                            bulges=((0.3, 0.82, 0.26, 0.38, 0.055), (-0.52, 0.72, 0.28, 0.36, 0.045), (-0.1, 0.65, 0.2, 0.24, -0.02), (0.76, 0.87, 0.14, 0.13, 0.022)),
                            shag=lambda s: 0.009 * (s in range(2, 15)))
    body.limb("FL", fore, [
        (0.33, 0.21, 0.53, 0.142, 0.155, 0.13), (0.32, 0.207, 0.47, 0.12, 0.132, 0.113), (0.317, 0.203, 0.415, 0.107, 0.118, 0.102),
        (0.314, 0.2, 0.355, 0.097, 0.1, 0.092), (0.318, 0.2, 0.25, 0.085, 0.088, 0.081), (0.324, 0.2, 0.16, 0.08, 0.082, 0.077),
        (0.331, 0.2, 0.105, 0.093, 0.082, 0.085), (0.357, 0.2, 0.06, 0.12, 0.09, 0.096), (0.375, 0.2, 0.0, 0.122, 0.096, 0.096)],
        0.075, ((0, "coat"), (3, "leg"), (7, "paw")))
    body.limb("HL", hind, [
        (-0.475, 0.21, 0.55, 0.17, 0.175, 0.138), (-0.455, 0.206, 0.48, 0.14, 0.145, 0.117), (-0.445, 0.203, 0.42, 0.117, 0.125, 0.102),
        (-0.455, 0.2, 0.355, 0.1, 0.11, 0.092), (-0.485, 0.2, 0.25, 0.084, 0.09, 0.08), (-0.51, 0.2, 0.16, 0.08, 0.084, 0.076),
        (-0.505, 0.2, 0.105, 0.1, 0.088, 0.083), (-0.47, 0.2, 0.06, 0.13, 0.115, 0.09), (-0.45, 0.2, 0.0, 0.135, 0.128, 0.09)],
        0.075, ((0, "coat"), (3, "leg"), (7, "paw")))
    body.ease(3)
    lower_jaw(extra, ((0.78, 0.85, 0.735, 0.13), (0.88, 0.835, 0.73, 0.102), (0.97, 0.82, 0.738, 0.077), (1.045, 0.806, 0.758, 0.05)))
    extra.piece(leaf((0.725, 0.15, 1.085), (0.71, 0.225, 1.24), ((0, 0.13, 0.055), (0.45, 0.145, 0.06), (0.82, 0.105, 0.05), (1, 0.045, 0.03)), (0.25, -0.87, 0.42), (0.93, 0.3, -0.1)),
                "ear", {"EarL": 1.0}, close=(False, True))
    # the claws of the forepaws; the hind ones are under 5 cm and painted
    for i in range(5):
        y, x = 0.2 + (i - 2) * 0.036, 0.467 - 0.006 * (i - 2) ** 2
        ring = lambda at, z, r: [(at, y - r, z), (at + 0.002, y, z + r), (at, y + r, z), (at - 0.004, y, z - r)]
        extra.piece([ring(x, 0.034, 0.012), ring(x + 0.04, 0.026, 0.009), [(x + 0.074, y, 0.004)]], "claw", {"PawFL": 1.0}, close=(False, False))
    # solid locks where the long coat breaks the outline: the hump, behind the cheeks, the elbows and the breeches
    for s, k, length, droop in ((11, 0, 0.2, 0), (10, 0, 0.22, 0), (9, 0, 0.22, 0), (8, 0, 0.21, 0), (13, 4, 0.2, 0.25), (13, 5, 0.21, 0.45), (13, 6, 0.21, 0.7), (12, 7, 0.22, 0.8)):
        at = body.co[body.grid[s][k]]
        out = (at - body.centres[s]).normalized()
        extra.tuft(at - out * (0.045 if k else 0.05), X * -1 + out * (0.26 if k else 0.1) - Z * droop, length, 0.2, 0.075 if k else 0.17, "mane", dict(body.weights[body.grid[s][k]]))
    extra.piece([[(-0.8, 0, 0.97), (-0.83, 0.05, 0.92), (-0.835, 0, 0.87)], [(-0.885, 0, 0.94), (-0.9, 0.045, 0.89), (-0.88, 0, 0.84)], [(-0.925, 0, 0.8)]],
                "tail", lambda p: {"Tail": 1.0} if p.x > -0.87 else {"Tail2": 1.0}, close=(False, False), middle=True)
    return body, extra


# ---------------------------------------------------------------- the coats

def spot(co, at, reach):
    """1 at ``at`` (either side of the middle line) falling to 0 at ``reach`` metres."""
    away = np.linalg.norm(np.stack([co[:, 0], np.abs(co[:, 1]), co[:, 2]], 1) - np.array(at), axis=1)
    return 1 - BAKE["smoothstep"](0.55 * reach, reach, away)


def eye(co, coat, rough, at, size):
    """A dark eye at ``at`` (x, z) in a darker rim with a glint above its middle; returns the coat, the roughness and how far to press it in."""
    srgb, mix = BAKE["srgb"], BAKE["mix"]
    near = np.hypot(co[:, 0] - at[0], co[:, 2] - at[1]) < size * 0.6
    at = (at[0], float(np.abs(co[near, 1]).max(initial=0)), at[1])  # on the skin; the ears and jaw have none there
    rim, ball = spot(co, at, size * 2.1), spot(co, at, size)
    coat = mix(coat, srgb("#1c130e"), 0.8 * rim)
    coat = mix(coat, srgb("#0b0706"), ball)
    coat = mix(coat, srgb("#d8d2c4"), 0.85 * spot(co, (at[0] + size * 0.35, at[1] + size * 0.1, at[2] + size * 0.4), size * 0.42))
    return coat, rough * (1 - ball) + 0.25 * ball


def boar_coat(co, up, share, clumps, locks, light):
    """A wild boar's dark bristle coat: grizzled grey-brown, black along the crest and below the knees, paler on the cheeks."""
    mix, srgb, step = BAKE["mix"], BAKE["srgb"], BAKE["smoothstep"]
    x, y, z = co[:, 0], np.abs(co[:, 1]), co[:, 2]
    coat = np.tile(srgb("#6c5644"), (len(co), 1)) * light
    trunk = step(0.36, 0.5, z)
    coat = mix(coat, srgb("#3a2c22"), 0.75 * step(0.55, 0.95, up) * trunk)
    coat = mix(coat, srgb("#97795c"), 0.45 * step(0.0, 0.35, x) * step(0.6, 0.5, x) * step(0.45, 0.6, z) * step(0.8, 0.7, z))
    coat = mix(coat, srgb("#4a392d"), 0.55 * step(-0.1, -0.8, up) * trunk)
    coat = mix(coat, srgb("#a08568"), 0.55 * spot(co, (0.55, 0.1, 0.5), 0.12))  # the cheeks
    coat = mix(coat, srgb("#3f3027"), 0.6 * step(0.6, 0.78, x) * step(0.1, 0.7, up))  # the bridge of the snout
    coat = mix(coat, srgb("#231a15"), 0.9 * np.maximum(share("leg"), step(0.33, 0.2, z)))
    coat = mix(coat, srgb("#2b201a"), 0.85 * share("mane"))
    coat = mix(coat, srgb("#2f231c"), 0.8 * share("ear"))
    coat = mix(coat, srgb("#1b1411"), share("tail") * step(0.56, 0.46, z))
    coat = mix(coat, srgb("#2b201a"), 0.75 * step(0.085, 0.02, y) * step(-0.35, -0.15, x) * step(0.52, 0.4, x) * step(0.7, 0.8, z))  # under the crest
    coat = coat * (1 + 0.5 * clumps + 0.4 * locks)[:, None]
    snout = np.maximum(share("snout"), step(0.836, 0.846, x + 0.35 * (z - 0.366)))
    coat = mix(coat, srgb("#9a7264"), 0.9 * snout)
    coat = mix(coat, srgb("#1c1210"), spot(co, (0.852, 0.02, 0.368), 0.017))
    coat = mix(coat, srgb("#5a3a34"), share("jaw") * step(0.5, 0.9, up) * step(0.5, 0.56, x))
    coat = mix(coat, srgb("#120e0c"), share("hoof"))
    coat = mix(coat, srgb("#e9dfc6"), share("tusk"))
    rough = 0.92 - 0.35 * share("tusk") - 0.25 * share("hoof") - 0.3 * snout
    return *eye(co, coat, rough, (0.572, 0.607), 0.0165), 1 - np.clip(share("tusk") + share("hoof") + snout, 0, 1)


def bear_coat(co, up, share, clumps, locks, light):
    """A brown bear: warm brown, lighter over the hump and shoulders, dark legs and belly, a tan muzzle and a black nose."""
    mix, srgb, step = BAKE["mix"], BAKE["srgb"], BAKE["smoothstep"]
    x, y, z = co[:, 0], np.abs(co[:, 1]), co[:, 2]
    coat = np.tile(srgb("#6e4a30"), (len(co), 1)) * light
    trunk = step(0.5, 0.75, z)
    hump = step(-0.25, 0.2, x) * step(0.62, 0.45, x) * step(0.75, 1.15, z)
    coat = mix(coat, srgb("#8f6842"), 0.55 * hump)
    coat = mix(coat, srgb("#5a3a24"), 0.5 * step(0.7, 1.0, up) * step(0.0, -0.3, x) * trunk)
    coat = mix(coat, srgb("#4a2f1e"), 0.6 * step(-0.1, -0.8, up) * trunk)
    coat = mix(coat, srgb("#3a2417"), 0.85 * step(0.62, 0.3, z))
    face = step(0.6, 0.72, x) * step(0.7, 0.75, z)
    coat = mix(coat, srgb("#8b6340"), 0.55 * face)
    coat = coat * (1 + 0.45 * clumps + 0.35 * locks)[:, None]
    muzzle = step(0.88, 0.95, x + 0.25 * (0.86 - z)) * (1 - share("claw"))
    coat = mix(coat, srgb("#b58f66") * np.maximum(light, 0.6), 0.85 * muzzle * step(0.6, 0.7, z))
    coat = mix(coat, srgb("#3d281b"), 0.75 * share("ear") * step(0.02, -0.03, y - 0.17))
    coat = mix(coat, srgb("#4b2f1f"), 0.6 * spot(co, (0.888, 0.112, 0.958), 0.06))  # the shade the eye sits in
    mouth = np.maximum(share("jaw") * step(0.5, 0.9, up) * step(0.84, 0.9, x), (1 - share("jaw")) * step(-0.75, -0.95, up) * step(0.9, 0.95, x) * step(0.7, 0.75, z))
    coat = mix(coat, srgb("#5e2a26"), mouth)
    coat = mix(coat, srgb("#e4d9c0"), share("jaw") * spot(co, (1.02, 0.044, 0.795), 0.02))
    nose = np.maximum(share("snout"), spot(co, (1.09, 0.0, 0.866), 0.062))
    coat = mix(coat, srgb("#17100e"), nose)
    # the toes: dark clefts between them and, on the hind paws, painted claws
    paw = share("paw") * step(0.09, 0.05, z)
    front = np.maximum(step(0.405, 0.445, x), step(-0.42, -0.37, x) * step(-0.1, -0.2, x))
    cleft = step(0.55, 0.95, np.cos(2 * np.pi * (y - 0.218) / 0.036)) * paw * front
    coat = mix(coat, srgb("#150d09"), 0.8 * cleft)
    toes = step(0.4, 0.8, np.cos(2 * np.pi * (y - 0.2) / 0.036)) * share("paw") * step(-0.345, -0.325, x) * step(0.0, -0.1, x) * step(0.035, 0.02, z)
    coat = mix(coat, srgb("#cfc0a0"), toes)
    coat = mix(coat, srgb("#cdbd9b") * (1 - 0.5 * step(0.505, 0.465, x))[:, None], share("claw"))
    rough = 0.92 - 0.55 * nose - 0.35 * share("claw") - 0.3 * mouth
    return *eye(co, coat, rough, (0.89, 0.965), 0.024), 1 - np.clip(nose + share("claw") + mouth, 0, 1)


def paint(animal, armature, obj):
    """Lay the fur on the dense copy ``obj`` and paint it: the flat coat, the light baked into it, then the pattern."""
    spec = BEASTS[animal]
    share = np.zeros((len(obj.data.vertices), len(TAGS)))
    region = np.empty(len(obj.data.polygons), dtype=np.int32)
    obj.data.attributes["region"].data.foreach_get("value", region)
    for polygon, tag in zip(obj.data.polygons, region):
        for v in polygon.vertices:
            share[v, tag] += 1
    share /= share.sum(1, keepdims=True)
    shared = lambda name: share[:, TAGS.index(name)]
    weights = {group.name: np.zeros(len(share)) for group in obj.vertex_groups}
    names = [group.name for group in obj.vertex_groups]
    for vertex in obj.data.vertices:
        for held in vertex.groups:
            weights[names[held.group]][vertex.index] = held.weight
    flow = BAKE["bone_flow"](armature, {name: weight for name, weight in weights.items() if weight.any()})
    flat = BAKE["coords"](obj)
    width, length, seed = spec["fur"]
    # the two halves share their texels, so the fur is the same on both
    half = np.stack([flat[:, 0], np.abs(flat[:, 1]), flat[:, 2]], 1)
    clumps, locks = (np.clip(BAKE["strands"](half, flow, width * part, length * part, seed + i), -0.6, 0.6) for i, part in enumerate((1, 0.42)))
    openness = BAKE["occlusion"](obj, 0.3 * spec["size"], 32)
    up = BAKE["normals"](obj)[:, 2]
    light = BAKE["baked_light"](obj, openness, 0.5, 0.35)
    colour, rough, furred = spec["coat"](flat, up, shared, clumps, locks, light)
    BAKE["displace"](obj, spec["size"] * (0.0075 * clumps + 0.003 * locks) * furred)
    BAKE["paint"](obj, np.maximum(colour, 0.003), rough, ao=False, openness=openness)  # pure black would read as a texel no ray painted


# ---------------------------------------------------------------- the model

def build_mesh(animal, armature):
    """Both parts of the game mesh, whole and packed into one atlas."""
    parts = [shape.object(f"{animal}.{name}", TAGS) for name, shape in zip(("body", "extra"), BEASTS[animal]["shape"](armature))]
    BAKE["pack_shelves"](parts, 0.008)
    for part in parts:
        RIG["mirror"](part)
        for polygon in part.data.polygons:
            polygon.use_smooth = True
    return parts


def wear(animal, armature, lows, size, samples):
    """Bake the painted coat onto the game mesh: one object, one material, one atlas."""
    parts = []
    for low in lows:
        part = BAKE["modelled_part"](low.name, low, "smooth", 4 if low is lows[0] else 3, lambda high: paint(animal, armature, high), rounded=0.75)
        part.sculpted = True  # the rounded source stands off the game mesh: bake with the whole cage
        parts.append(part)
    material = BAKE["bake"](parts, f"greyhaven.wild.{animal}", size, samples, 0.016, occlusion=True)
    material.use_backface_culling = True
    for part in parts:
        bpy.data.objects.remove(part.high, do_unlink=True)
        part.low.data.attributes.remove(part.low.data.attributes["region"])
        RIG["settle_uvs"](part.low)
    obj = BAKE["join"](lows, animal)
    BAKE["limit_weights"](obj)
    obj.modifiers.new("Armature", "ARMATURE").object = armature
    obj.parent = armature
    return obj


# ---------------------------------------------------------------- the choreography

def curve(t, *keys):
    """Smoothstep through ``keys`` ((t, value), ...), constant outside them."""
    if t <= keys[0][0]:
        return keys[0][1]
    for (a, x), (b, y) in zip(keys, keys[1:]):
        if t <= b:
            s = (t - a) / (b - a)
            return x + (y - x) * s * s * (3 - 2 * s)
    return keys[-1][1]


def wave(u, cycles=1.0, phase=0.0):
    return math.sin(2 * math.pi * (cycles * u + phase))


def step(t, moves):
    """A foot stepping through ``moves`` ((start, end, x it lands on, lift), ...): lifted while it moves, else planted."""
    at = 0.0
    for start, end, to, lift in moves:
        if t >= end:
            at = to
        elif t > start:
            s = (t - start) / (end - start)
            rise = math.sin(math.pi * s)
            return RIG["Foot"](x=at + (to - at) * s * s * (3 - 2 * s), z=lift * rise, pitch=16 * rise)
    return RIG["Foot"](x=at)


def gait_foot(p, duty, stride, lift, curl, home=0.0):
    """A foot at phase ``p`` of its stride: on the ground it runs evenly back, then swings forward and meets the ground
    already moving with it."""
    if p <= duty + 1e-9:
        return RIG["Foot"](x=home + stride * (0.5 - p / duty), planted=True)
    s = (p - duty) / (1 - duty)
    pull = -stride / duty * (1 - duty)
    x = stride * ((2 * s ** 3 - 3 * s ** 2 + 0.5) * -1 + pull / stride * (s ** 3 - 2 * s ** 2 + s + s ** 3 - s ** 2))
    return RIG["Foot"](x=home + x, z=lift * math.sin(math.pi * s) ** 1.3, pitch=curl * math.sin(math.pi * min(s * 1.3, 1)) - 10 * math.sin(math.pi * max(s * 2 - 1, 0)), planted=False)


def stand(a, move=(0, 0, 0), **pose):
    """A pose over the standing stance, whose legs keep a little bend to work with."""
    return RIG["Pose"](move=(move[0], move[1], move[2] - a["slack"]), **pose)


def idle(a, t, n):
    u, m = t / n, a["size"]
    flick = curve(t, (56, 0), (58, 1), (60, 0), (62, 1), (65, 0))
    look = curve(u, (0, 0), (0.12, 1), (0.36, 1), (0.5, -0.7), (0.72, -0.7), (0.9, 0), (1, 0))
    return stand(a, (0, 0.012 * m * wave(u), 0.004 * m * wave(u, 2)), body=(0.8 * wave(u), 0, 0), spine=(0, 0.8 * wave(u, 2), 1.5 * look), head=(0, 3 * wave(u, 2, 0.2) - 3 * abs(look), 11 * look),
                 ears=18 * flick, tail=(4 * wave(u, 2), a["wag"] * wave(u, 4)))


def walk(a, t, n):
    u, m = t / n, a["size"]
    feet = {leg: gait_foot((u - phase) % 1, a["walk"][0], a["walk"][1], 0.075 * m, 30) for leg, phase in (("HL", 0), ("FL", 0.25), ("HR", 0.5), ("FR", 0.75))}
    return stand(a, (0, 0.012 * m * wave(u, 1, -0.05), -0.006 * m + 0.008 * m * wave(u, 2, 0.1)), body=(a["roll"] * wave(u, 1, -0.05), 1.2 * wave(u, 2, 0.3), 2.5 * wave(u, 1, 0.2)),
                 spine=(-a["roll"] * wave(u, 1, 0.05), 0, -4.5 * wave(u, 1, 0.2)), head=(0, 3.5 * wave(u, 2, 0.05), 2 * wave(u, 1, 0.2)), tail=(5 * wave(u, 2), 9 * wave(u)), feet=feet)


def run(a, t, n):
    # a gallop: the hind pair drives, the back stretches, the fore pair catches and the back gathers in the air
    u, m = t / n, a["size"]
    feet = {leg: gait_foot((u - phase) % 1, a["run"][0], a["run"][1], 0.13 * m, 48, home) for leg, phase, home in
            (("HL", 0.0, 0.05 * m), ("HR", 0.1, 0.05 * m), ("FL", 0.42, 0.0), ("FR", 0.54, 0.0))}
    gather = math.cos(2 * math.pi * (u - 0.95))
    return stand(a, (0, 0, a["bound"] * math.cos(2 * math.pi * (u - 0.95)) - 0.4 * a["bound"]), body=(1.5 * wave(u), -5.5 * wave(u, 1, 0.02), 0), spine=(0, 11 * gather, 0),
                 head=(0, 5 * wave(u, 1, 0.1) - 4 * gather, 0), ears=-25, tail=(-22 + 8 * wave(u, 1, 0.2), 6 * wave(u)), feet=feet)


def eat(a, t, n):
    # rooting and foraging: the snout works the ground in short shoves, a forefoot steps now and then
    u, m = t / n, a["size"]
    shove = max(0.0, wave(u, 3)) ** 2
    down, bow, sag = a["graze"]
    rake = step(t % 36, ((8, 14, 0.1 * m, 0.05 * m), (17, 22, 0.0, 0.03 * m)))
    return stand(a, (0.02 * m * shove, 0, -sag), body=(0, bow, 0), spine=(0, bow, 3 * wave(u)), head=(5 * wave(u, 1, 0.3), down + 5 * shove, 9 * wave(u)), neck=0.6,
                 jaw=a["chew"] * max(0.0, wave(u, 6)), ears=8 * max(0.0, wave(u, 2)) ** 4, tail=(0, a["wag"] * wave(u, 4)), feet={"FR": rake})


def hit(a, t, n):
    m, jolt = a["size"], curve(t, (0, 0), (2, 1), (n, 0))
    return stand(a, (-0.055 * m * jolt, 0.02 * m * jolt, -0.012 * m * jolt), body=(-5 * jolt, -3 * jolt, 0), spine=(0, -5 * jolt, 4 * jolt), head=(6 * jolt, -20 * jolt, 13 * jolt), jaw=16 * jolt, ears=-30 * jolt, tail=(-25 * jolt, 0))


def flinch(a, t, n, struck):
    # knocked sideways: the body is shoved off its line and leans away from the blow, the head whips after it and the
    # struck side's forefoot comes up
    m, c, s = a["size"], t * 14 / n, 1 if struck == "R" else -1
    jolt = curve(c, (0, 0), (2, 1), (4, 0.7), (9, -0.12), (12, 0.03), (14, 0))
    whip = curve(c, (0, 0), (1, 0.25), (3, 1), (6, 0.3), (10, -0.1), (14, 0))
    lift = max(0.0, jolt) if c < 8.5 else 0.0
    foot = RIG["Foot"](x=-0.04 * m * lift, z=0.11 * m * lift, pitch=25 * lift)
    return stand(a, (-0.03 * m * jolt, s * 0.085 * m * jolt, -0.02 * m * abs(jolt)), body=(-s * 12 * jolt, 0, s * 5 * jolt), spine=(-s * 7 * jolt, 0, s * 9 * jolt),
                 head=(-s * 12 * whip, -13 * whip, s * 30 * whip), jaw=22 * max(0.0, whip), ears=-35 * max(0.0, jolt), tail=(-30 * jolt, -s * 30 * whip), feet={f"F{struck}": foot})


def stagger(a, t, n):
    # a critical blow to the head: thrown back off the forefeet and driven back a step, it lands heavily, sways and shakes
    # its head, then steps forward to where it stood
    m, c, f = a["size"], t * 22 / n, n / 22
    impact = curve(c, (0, 0), (2, 1), (6, 0.8), (12, 0.2), (17, 0))
    rear = curve(c, (0, 0), (2.5, 1), (5, 0.7), (8, 0))
    slam = curve(c, (6.5, 0), (8.5, 1), (12, 0))
    sway = math.sin(2 * math.pi * (c - 3) / 8) * curve(c, (3, 0), (6, 1), (14, 0.5), (19, 0))
    daze = math.sin(2 * math.pi * (c - 5) / 7) * curve(c, (5, 0), (8, 1), (15, 1), (20, 0))
    back = curve(c, (0, 0), (3, -0.09), (12, -0.09), (18, 0)) * m
    feet = {leg: step(t, tuple((start * f, end * f, to * m, lift * m) for start, end, to, lift in moves)) for leg, moves in {
        "FL": ((1, 8.6, -0.09, 0.1), (13, 17, 0, 0.05)), "FR": ((1, 9.2, -0.09, 0.09), (14, 18, 0, 0.05)),
        "HL": ((2, 6, -0.09, 0.05), (12, 16, 0, 0.05)), "HR": ((3, 7, -0.09, 0.05), (13.5, 17.5, 0, 0.05))}.items()}
    return stand(a, (back, 0.03 * m * sway, m * (-0.01 * rear - 0.03 * slam)), body=(-6 * sway, -11 * rear + 4 * slam, 0), spine=(-3 * sway, -6 * rear + 5 * slam, 0),
                 head=(9 * daze, -30 * impact + 12 * slam, 16 * daze), jaw=28 * impact, ears=-40 * impact, tail=(-35 * impact, 20 * sway), feet=feet, pivot=0.1)


def carried(planted, share, **hung):
    """``planted`` taken up by the body by ``share``, hanging from it by ``hung``."""
    planted.carry = share
    for name, value in hung.items():
        setattr(planted, name, value)
    planted.planted = planted.planted and share == 0
    return planted


def lying(a, leg, down, kick=0.0):
    """How a leg lies when the beast is on its right side: loosely bent, the upper pair sunk toward the lower."""
    m, fore = a["size"], leg[0] == "F"
    return {"cx": m * ((-0.03 if fore else 0.04) + kick), "cz": m * (0.02 if leg[1] == "R" else 0.03), "cy": m * (-0.05 if leg[1] == "L" else 0.0), "cpitch": 14 * down}


def knockback(a, t, n):
    # the blow lifts the forequarters and throws the beast onto its right side; it lands with a bounce, legs paddling, then
    # rolls back, gets its feet under it, comes up front first and shakes itself off
    m, c = a["size"], t * 30 / n
    blow = curve(c, (0, 0), (2, 1), (5, 0))
    down = curve(c, (1, 0), (7.8, 1), (13.5, 1), (21.5, 0))
    land = curve(c, (7, 0), (8.2, 1), (11, 0))
    push = curve(c, (13.5, 0), (17, 1), (19, 1), (23, 0))
    paddle = curve(c, (7, 0), (10, 1), (13, 1), (15.5, 0))
    shake = math.sin(2 * math.pi * (c - 21) / 3.5) * curve(c, (21, 0), (22.5, 1), (26, 1), (29.5, 0))
    feet = {}
    for i, leg in enumerate(("FL", "FR", "HL", "HR")):
        hang = curve(c, (0.5, 0), (4.5, 1), (14, 1), (22.5, 0))
        share = hang if hang or not down else 1e-6  # not planted before the body is off the ground
        feet[leg] = carried(RIG["Foot"](), share, **lying(a, leg, down, 0.05 * math.sin(2 * math.pi * (c / 5 + i * 0.27)) * paddle))
    return stand(a, (-0.07 * m * blow, 0.02 * m * shake, 0.03 * m * blow * (1 - down)), body=(86 * down - 5 * land + 4 * shake, -9 * blow - 7 * push, 0), spine=(3 * shake, 6 * down - 6 * push, 0),
                 head=(-20 * down + 8 * shake, curve(c, (0, 0), (2.5, -32), (6, -8), (9, 14), (13, 10), (17, -16), (21, -6), (24, 0)), 17 * shake), ears=-30 * blow + 11 * shake,
                 jaw=curve(c, (0, 0), (2, 26), (6, 8), (9, 20), (14, 6), (17, 14), (22, 0)), tail=(-30 * blow + 15 * down, 20 * shake), feet=feet, grounded=min(1.0, 2.5 * down))


def death(a, t, n):
    # rears in pain, staggers as the forelegs give way and crashes onto its right side; ends lying still
    m, c = a["size"], t * 36 / n
    rear = curve(c, (0, 0), (4, 1), (9, 0))
    buckle = curve(c, (7, 0), (13, 1), (22, 0))
    fall = curve(c, (11, 0), (22, 1))
    settle = curve(c, (22, 0), (24.5, 1), (28, 0))
    still = curve(c, (24, 0), (32, 1))
    feet = {}
    for leg in ("FL", "FR", "HL", "HR"):
        fore = leg[0] == "F"
        planted = RIG["Foot"](x=-0.05 * m * buckle if fore else 0, z=0.08 * m * rear if fore else 0, pitch=12 * rear + 8 * buckle if fore else 0)
        feet[leg] = carried(planted, curve(c, (8.5, 0), (20, 1)), **lying(a, leg, fall, 0.03 * settle))
    return stand(a, (0.02 * m * buckle, -0.03 * m * fall, -0.025 * m * buckle), body=(88 * fall - 4 * settle, -13 * rear + 9 * buckle, 0), spine=(0, -6 * rear + 6 * fall, 5 * buckle),
                 head=(-14 * fall, curve(c, (0, 0), (4, -28), (12, 14), (22, 20), (32, 12)), curve(c, (5, 0), (11, 16), (20, 0))), neck=0.5, ears=-35 * rear - 15 * still,
                 jaw=curve(c, (0, 0), (4, 28), (12, 8), (22, 16), (32, 6)), tail=(-30 * rear + 12 * fall, 0), feet=feet, grounded=min(1.0, 7 * fall))


def boar_gore(a, t, n):
    # Attack_A, tusk gore (lands at 9): the weight sinks back over the haunches with the head low, the hind legs drive the
    # body forward and up off its forefeet and the tusks rip upward; the forefeet land a stride ahead and step back
    feet = {leg: step(t, ((5 + late, 11 + late, 0.15, 0.13), (14 + late * 2, 18 + late, 0.0, 0.04))) for leg, late in (("FL", 0.0), ("FR", 0.6))}
    feet["HL"], feet["HR"] = step(t, ((9.5, 13, 0.07, 0.03), (15.5, 19.5, 0, 0.025))), step(t, ((10.5, 14, 0.07, 0.03), (16, 20, 0, 0.025)))
    k = lambda *keys: curve(t, (0, 0), *keys, (n, 0))
    return stand(a, (k((5, -0.075), (9, 0.13), (12, 0.12)), 0, k((5, -0.015), (9, 0.012), (12, -0.01))), body=(0, k((5, 1), (9, -12), (12, -5)), 0), spine=(0, k((5, 5), (9, -9), (13, 0)), k((5, -4), (9, 6))),
                 head=(k((5, -8), (9, 17), (13, 8)), k((5, 19), (6.5, 17), (9, -33), (12, -24)), k((5, -7), (9, 9))), jaw=k((6, 0), (8, 12), (12, 5), (15, 0)), ears=-30 * k((4, 1), (13, 1)),
                 tail=(k((4, -35), (13, -35)), 0), feet=feet, pivot=0.0)


def boar_charge(a, t, n):
    # Attack_B, charge and toss (lands at 15): head down and a stamp of the forefoot, a short rush in place that the zone
    # carries forward, then the hind legs throw the whole forehand up behind the tusks
    rush = curve(t, (5, 0), (7, 1), (11.5, 1), (13, 0))
    k = lambda *keys: curve(t, (0, 0), *keys, (n, 0))
    feet = {}
    stamp = {"FR": ((0.0, 4.8, 0.0, 0.08),)}
    for leg, phase in (("HL", 0.1), ("HR", 0.22), ("FL", 0.58), ("FR", 0.7)):
        fore = leg[0] == "F"
        thrown = ((12.5, 18.5, 0.12, 0.2), (20.4, 23.8, 0.0, 0.026)) if fore else ((17, 19.5, 0.06, 0.03), (19.8, 23.8, 0.0, 0.025))
        foot = step(t, (*stamp.get(leg, ()), *thrown))
        if rush:
            stride = gait_foot(((t - 5) / 8 - phase) % 1, 0.42, 0.28, 0.06, 20)
            foot = RIG["Foot"](x=foot.x + (stride.x - foot.x) * rush, z=foot.z + (stride.z - foot.z) * rush, pitch=foot.pitch + (stride.pitch - foot.pitch) * rush, planted=False)
        feet[leg] = foot
    bound = rush * math.cos(2 * math.pi * ((t - 5) / 8 - 0.05))
    return stand(a, (k((4, -0.06), (11, 0.08), (15, 0.14), (19, 0.08)), 0, k((4, -0.015), (12, -0.02), (15, 0.02), (19, -0.01)) + 0.018 * bound), body=(0, k((4, 1), (12, 1), (15, -14), (18, -7)) - 3 * bound, 0),
                 spine=(0, k((4, 4), (12, 5), (15, -10), (19, 0)) + 6 * bound, 0), head=(k((12, 0), (15, -16), (19, -6)), k((3.5, 19), (12, 21), (15, -40), (18, -28)), k((4, 0), (12, 5), (15, -8))),
                 jaw=k((13, 0), (15, 14), (19, 5)), ears=-35 * k((3, 1), (18, 1)), tail=(k((4, -40), (19, -40)), 0), feet=feet, pivot=0.0)


def boar_alert(a, t, n):
    # the head comes up with a huff and shakes the tusks, the right forefoot stamps twice
    up = curve(t, (0, 0), (4, 1), (7, 1), (10, 0.2), (17, 0.2), (n, 0))
    shake = math.sin(2 * math.pi * t / 5) * curve(t, (3, 0), (5, 1), (10, 1), (13, 0))
    k = lambda *keys: curve(t, (0, 0), *keys, (n, 0))
    stamp = k((8.5, 0), (10, 1), (11, -1), (13, 0), (14.5, 1), (15.5, -1), (17, 0))
    return stand(a, (0.01 * up, 0, 0.004 * up - 0.012 * max(0.0, -stamp)), body=(1.5 * stamp, -2 * up, 0), spine=(0, -4 * up + 2 * max(0.0, -stamp), 0), head=(9 * shake, -17 * up + 9 * k((9, 0), (11, 1), (17, 1)), 13 * shake),
                 jaw=9 * max(0.0, shake), ears=20 * up, tail=(-40 * k((3, 1), (17, 1)), 0), feet={"FR": step(t, ((6, 10.6, 0, 0.07), (12.4, 17, 0, 0.07)))})


def bear_swipe(a, t, n):
    # Attack_A, paw swipe (lands at 11): the weight rocks back onto the haunches and over the left foreleg while the right
    # paw comes up and out, then the whole forehand twists in behind the paw as it rakes across and down
    k = lambda *keys: curve(t, (0, 0), *keys, (n, 0))
    air = RIG["Foot"](x=k((4, 0.06), (8, 0.24), (11, 0.42), (14, 0.34), (17, 0.12), (19, 0.12), (21.5, 0)), y=k((4, 0.05), (8, 0.27), (11, -0.3), (14, -0.3), (17, -0.06), (19, -0.06), (21.5, 0)),
                      z=k((4, 0.22), (8, 0.68), (11, 0.5), (14, 0.16), (17, 0), (19, 0), (20.2, 0.03), (21.5, 0)), pitch=k((4, 25), (8, 20), (11, -30), (14, 0)), planted=17 <= t <= 19)
    return stand(a, (k((7.5, -0.1), (11, 0.13), (14, 0.12), (17, 0.05)), k((7.5, 0.06), (11, 0.05), (16, 0)), k((7.5, 0.0), (11, -0.035), (16, 0))), body=(k((7.5, -6), (11, 5), (15, 2)), k((7.5, -9), (11, 3), (15, 1)), k((7.5, -8), (11, 9), (15, 5))),
                 spine=(k((7.5, -5), (11, 6), (15, 0)), k((7.5, -8), (11, 5), (15, 0)), k((7.5, -14), (11, 18), (15, 8))), head=(k((7.5, 6), (11, -9), (15, 0)), k((7.5, -8), (11, 8), (15, 3)), k((7.5, 10), (11, -10), (15, 0))),
                 jaw=k((4, 8), (8, 30), (12, 28), (16, 0)), ears=-30 * k((5, 1), (14, 1)), feet={"FR": air, "HR": step(t, ((8, 11, 0.12, 0.05), (16.5, 20.5, 0, 0.035)))})


def bear_slam(a, t, n):
    # Attack_B, rear-up double slam (lands at 20): a dip, then the bear stands up over its hind feet and roars with both paws
    # up, and falls forward behind them onto the ground
    k = lambda *keys: curve(t, (0, 0), *keys, (n, 0))
    pitch = k((3, 5), (11, -56), (15.5, -60), (20, 5), (23, 2))
    up = curve(t, (3, 0), (7, 1), (16, 1), (19.5, 0))
    feet = {}
    for leg, late in (("FL", 0.0), ("FR", 0.4)):
        foot = step(t, ((24 + late * 4, 28 + late * 4, 0.0, 0.05),)) if t > 24 else RIG["Foot"](x=0)
        reach = curve(t, (15, 0), (19.5, 0.34), (24 + late * 4, 0.34), (28 + late * 4, 0))
        lift = foot.z + 0.25 * curve(t, (3, 0), (6, 1), (17, 1), (20, 0))
        foot = RIG["Foot"](x=reach, z=lift, pitch=foot.pitch, planted=20 <= t <= 24)
        feet[leg] = carried(foot, up, cx=0.12 + 0.1 * k((11, 0), (15.5, 1), (19, 0)), cz=0.3 + 0.12 * k((11, 0), (15.5, 1), (19, 0)), cy=0.04, cpitch=-25)
    for leg, late in (("HL", 0.0), ("HR", 1.2)):
        feet[leg] = step(t, ((16 + late, 19.5 + late, 0.16, 0.06), (26 + late, 30 + late, 0.0, 0.05)))
    return stand(a, (k((3, -0.05), (11, 0.02), (15.5, 0.06), (20, 0.24), (24, 0.22)), 0, k((3, -0.05), (11, -0.15), (15.5, -0.16), (20, -0.06), (24, -0.03))), body=(0, pitch, 0),
                 spine=(0, k((3, 6), (11, -10), (15.5, -14), (20, 12), (25, 2)), 0), head=(0, k((3, 6), (11, 38), (15.5, 36), (18, 18), (20, 4), (24, 0)), 6 * wave(t / n, 3) * up),
                 jaw=k((7, 0), (11, 33), (15.5, 34), (18, 10), (20, 24), (25, 0)), ears=-25 * up, tail=(-25 * up, 0), feet=feet, pivot=0.0)


def bear_alert(a, t, n):
    # the nose goes up to sniff, then the head drops and the bear bluffs: two huffs, both forepaws slapping the ground
    k = lambda *keys: curve(t, (0, 0), *keys, (n, 0))
    sniff, low = k((3, 1), (6.5, 1), (9, 0)), k((7, 0), (10, 1), (20, 1))
    rise = k((9, 0), (11, 1), (12.7, -0.4), (14, 0), (16, 1), (17.7, -0.4), (19.5, 0))
    slap = lambda late: step(t, ((8.6 + late, 12.6 + late, 0.0, 0.12), (13.6 + late, 17.6 + late, 0.0, 0.12)))
    return stand(a, (0.03 * rise, 0, 0.012 * rise), body=(0, -4 * rise, 0), spine=(0, -5 * rise - 3 * sniff, 0), head=(0, -20 * sniff + 15 * low - 4 * rise, 6 * wave(t / n, 2) * low),
                 jaw=4 * sniff * max(0.0, wave(t / 3)) + 24 * k((10.5, 0), (12.5, 1), (14, 0), (15.5, 0), (17.5, 1), (19, 0)), ears=20 * sniff - 30 * low, feet={"FL": slap(0.0), "FR": slap(0.5)})


# Per clip: how it moves, the frame its blow lands and the frames around it whose joints may snap. The lengths are the release's.
SHARED_CLIPS = {"Idle": (idle,), "Walk": (walk,), "Run": (run,), "Eat": (eat,), "Hit": (hit,), "hit_flinch_left": (flinch, "L"), "hit_flinch_right": (flinch, "R"),
                "hit_stagger": (stagger,), "hit_knockback": (knockback,), "Death": (death,)}
BEASTS = {
    "boar": {"joints": BOAR_JOINTS, "shape": boar_shape, "coat": boar_coat, "fur": (0.045, 0.14, 961), "height": 0.95, "size": 1.0, "swing": {"F": (92, 0), "H": (110, 0)},
             "slack": 0.01, "wag": 26, "walk": (0.66, 0.36), "roll": 1.6, "run": (0.3, 0.46), "bound": 0.03, "graze": (21, 2.5, 0.005), "chew": 9,
             "clips": {**SHARED_CLIPS, "Attack_A": (boar_gore,), "Attack_B": (boar_charge,), "Alert": (boar_alert,)},
             "frames": {"Idle": 96, "Walk": 28, "Eat": 72, "Run": 16, "Attack_A": 20, "Attack_B": 24, "Hit": 8, "Death": 32, "Alert": 20,
                        "hit_flinch_left": 14, "hit_flinch_right": 14, "hit_stagger": 22, "hit_knockback": 30},
             "contacts": {"Attack_A": 9, "Attack_B": 15}},
    "bear": {"joints": BEAR_JOINTS, "shape": bear_shape, "coat": bear_coat, "fur": (0.065, 0.18, 1324), "height": 1.3, "size": 1.5, "swing": {"F": (80, 0), "H": (75, 0)},
             "slack": 0.012, "wag": 6, "walk": (0.66, 0.56), "roll": 3.0, "run": (0.32, 0.72), "bound": 0.045, "graze": (30, 4, 0.01), "chew": 10,
             "clips": {**SHARED_CLIPS, "Attack_A": (bear_swipe,), "Attack_B": (bear_slam,), "Alert": (bear_alert,)},
             "frames": {"Idle": 96, "Walk": 32, "Eat": 72, "Run": 18, "Attack_A": 22, "Attack_B": 34, "Hit": 8, "Death": 36, "Alert": 24,
                        "hit_flinch_left": 16, "hit_flinch_right": 16, "hit_stagger": 26, "hit_knockback": 34},
             "contacts": {"Attack_A": 11, "Attack_B": 20}},
}


def animate(animal, armature, meshes):
    """Bake every clip from the constraint layer; what a viewer would notice fails the build."""
    a = BEASTS[animal]
    controls = RIG["add_controls"](armature, a["swing"])
    actions, checks, failures, played = {}, {}, [], {}
    for clip, (motion, *extra) in a["clips"].items():
        n = a["frames"][clip]
        played[clip] = [motion(a, t, n, *extra) for t in range(n + 1)]
        actions[clip] = RIG["bake_clip"](armature, controls, meshes, clip, played[clip], clip not in ONE_SHOT, 0.012 * a["size"])
    RIG["drop_controls"](armature, controls)
    for clip, action in actions.items():
        loop, contact = clip not in ONE_SHOT, a["contacts"].get(clip)
        # a blow, a fall and a gallop's recovering legs turn harder than a stance
        strike = range(contact - 7, contact + 4) if contact else range(0, len(played[clip])) if clip not in ("Idle", "Walk", "Eat") else ()
        checks[clip], found = RIG["check_clip"](armature, meshes, action, played[clip], loop, travel_speed(animal, clip), strike)
        failures += found
    return actions, checks, failures


def travel_speed(animal, clip):
    """Metres per second at which a planted foot of the gait stands still on the ground."""
    a = BEASTS[animal]
    if clip not in ("Walk", "Run"):
        return 0.0
    duty, stride = a[clip.lower()]
    return stride / (duty * a["frames"][clip] / FPS)


def bounds(obj):
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = obj.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh()
    points = [evaluated.matrix_world @ v.co for v in mesh.vertices]
    evaluated.to_mesh_clear()
    return Vector(map(min, zip(*points))), Vector(map(max, zip(*points)))


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    RIG.update(inputs.load_source("rig"))
    BAKE.update(inputs.load_source("bake"))
    animal = arguments["animal"]
    a, key = BEASTS[animal], f"greyhaven.wild.{animal}"
    noise.seed_set(1)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps, scene.render.fps_base = FPS, 1.0
    armature = RIG["build_rig"](f"{animal.capitalize()}Armature", a["joints"], scene.collection)
    obj = wear(animal, armature, build_mesh(animal, armature), arguments["textureSize"], arguments["bakeSamples"])
    actions, checks, failures = animate(animal, armature, [obj])
    if failures:
        raise ValueError(f"{key}: a viewer would notice\n" + "\n".join(failures))

    # Facing glTF +Z, as high as the game expects in the idle stance, its footprint centred on the origin.
    root = bpy.data.objects.new(key, None)
    scene.collection.objects.link(root)
    armature.parent = root
    root.rotation_euler = (0, 0, math.radians(-90))
    RIG["activate"](armature, actions["Idle"])
    scene.frame_set(0)
    low, high = bounds(obj)
    scale = a["height"] / (high.z - low.z)
    root.scale = (scale,) * 3
    bpy.context.view_layer.update()
    low, high = bounds(obj)
    root.location = (-(low.x + high.x) / 2, -(low.y + high.y) / 2, -low.z)
    bpy.context.view_layer.update()
    low, high = bounds(obj)
    centre = lambda frame: (scene.frame_set(frame), bpy.context.view_layer.update(), sum(bounds(obj), Vector()) / 2)[-1]
    RIG["activate"](armature, actions["Walk"])
    travel = (centre(a["frames"]["Walk"]) - centre(0)).xy.length
    RIG["activate"](armature, actions["Idle"])
    scene.frame_set(0)
    bpy.ops.object.select_all(action="DESELECT")
    for item in (root, *root.children_recursive):
        item.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True,
        export_yup=True, export_texcoords=True, export_normals=True, export_tangents=True,
        export_animations=True, export_animation_mode="ACTIONS", export_force_sampling=True, export_frame_step=1,
        export_optimize_animation_size=False, export_optimize_animation_keep_anim_armature=True,
        export_skins=True, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    gltf = lambda v: [round(v.x, 5), round(v.z, 5), round(-v.y, 5)]  # glTF axes
    return {
        "recipe": "wildlife-beasts-v1", "animal": animal, "root": root.name, "armature": armature.name, "joints": len(armature.data.bones),
        "meshes": [obj.name], "materials": [slot.material.name for slot in obj.material_slots], "textureSize": arguments["textureSize"],
        "triangles": sum(len(p.vertices) - 2 for p in obj.data.polygons),
        "idleBounds": {"min": gltf(Vector((low.x, high.y, low.z))), "max": gltf(Vector((high.x, low.y, high.z)))},
        "scale": round(scale, 6), "turnDegrees": -90.0,
        "clips": {clip: {"frames": [0, a["frames"][clip]], "fps": FPS, "loop": clip not in ONE_SHOT,
                         **({"contactSeconds": round(a["contacts"][clip] / FPS, 5)} if clip in a["contacts"] else {}),
                         **({"travelSpeed": round(travel_speed(animal, clip) * scale, 4)} if clip in ("Walk", "Run") else {})} for clip in a["clips"]},
        "checks": checks, "walkTravel": round(travel, 4), "restClip": "Idle", "moveClip": "Walk",
    }
