"""How people really hold things, put on any person's own hand and any prop, with nothing posed by hand.

``anatomical-humans/measured-hands.json`` holds the typical hand of everyday tasks, as sensor gloves recorded it on 22 people
(KIN-MUS UJI, CC BY 4.0). A prop only names the task whose hand it wants. The fingers take the measured bends, less what this
person's hand already bends at rest, and the *prop* comes to the hand: a handle is moved to where the palm and every finger
touch it. A finger may give by ``GIVE`` degrees to meet it, and the thumb, whose root the gloves measure poorly, comes round from
the other side with its measured bends. ``hand_grips`` then has handhold's skin guard close the last millimetres.

(One template per kind of grip, and the object brought to the hand before the hand to the object: the idea is Dexonomy's,
https://arxiv.org/abs/2504.18829; none of its code or data is used.)
"""
import json
import math
import os

import numpy as np
from mathutils import Vector

import hand_poses as hp

FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "anatomical-humans", "measured-hands.json")
VERSION = 4
GIVE = (-14, -7, 0, 7, 14)
LAST = .66     # The last joint was not recorded: it goes along with the middle one, two thirds as far.
SIDES = (("index", 2), ("middle", 3), ("ring", 4), ("pinky", 5))


def hands():
    with open(FILE) as file:
        return json.load(file)["hands"]


def bent(a, b, hinge):
    a, b = (v - hinge * v.dot(hinge) for v in (a, b))
    return math.degrees(math.atan2(a.cross(b).dot(hinge), a.dot(b)))


def flex(rest, hand):
    """How far each joint of this person's resting hand still has to bend for the measured ones."""
    at, z, out = rest.at, hp.palm(rest)[2], {}
    for finger in hp.FINGERS:
        p = [at[f"{finger}_0{k}_r"] for k in (1, 2, 3)]
        bone = rest.rig.data.bones[rest.names[f"{finger}_03_r"]]
        last = rest.rig.matrix_world.to_3x3() @ (bone.tail_local - bone.head_local)
        hinge = (p[1] - p[0]).cross(z).normalized()
        now = [bent(p[0] - at["hand_r"], p[1] - p[0], hinge), bent(p[1] - p[0], p[2] - p[1], hinge), bent(p[2] - p[1], last, hinge)]
        knuckle, middle = hand[finger]
        out[finger] = [knuckle - now[0], middle - now[1], middle * LAST - now[2]]
    return out


def fan(hand):
    a, b, c = hand["fan"]
    return {"index": -.5 * a, "ring": .3 * b, "pinky": .3 * (b + c)}


class Skin:
    """The right hand's skin, bent by plain blending: enough to look for a place on."""

    def __init__(self, rest, body):
        self.rest, bones = rest, rest.names
        names = {g.index: g.name for g in body.vertex_groups}
        own = {k: [] for k in (*hp.FINGERS, "thumb", "palm")}
        for v in body.data.vertices:
            w = {names[g.group]: g.weight for g in v.groups if g.weight > .02}
            top = max(w, key=w.get) if w else ""
            if top.endswith("_r"):
                part = "palm" if top == "hand_r" or "metacarpal" in top else top.split("_")[0]
                if part in own:
                    own[part].append((body.matrix_world @ v.co, w))
        self.points = {k: np.array([p for p, _ in v]) for k, v in own.items()}
        self.share = {k: np.array([[w.get(bones[f"{k}_0{n}_r"], 0) for n in (1, 2, 3)] for _, w in own[k]]) for k in own if k != "palm"}
        # The palm without the ball of the thumb, which gives way, and the web beside it.
        x, y, _ = (np.array(v) for v in hp.palm(rest))
        off, reach = self.points["palm"] - np.array(rest.at["middle_01_r"]), (rest.at["middle_01_r"] - rest.at["hand_r"]).length
        self.palm = self.points["palm"][~((off @ x < .012) & (off @ y < -.3 * reach) | (off @ x < -.03))]

    def bent(self, finger, turned):
        """The finger's skin and its joints after ``turned``."""
        move, up, points, share = [], None, self.points[finger], self.share[finger]
        for n in (1, 2, 3):
            q, a = np.array(turned[f"{finger}_0{n}_r"].to_matrix()), np.array(self.rest.at[f"{finger}_0{n}_r"])
            place = a if up is None else up[0] @ a + up[1]
            up = (q, place - q @ a)
            move.append(up)
        out = sum(share[:, k:k + 1] * (points @ q.T + t) for k, (q, t) in enumerate(move)) + (1 - share.sum(1))[:, None] * points
        return out, [q @ np.array(self.rest.at[f"{finger}_0{k + 1}_r"]) + t for k, (q, t) in enumerate(move)]


def round_handle(rest, body, task, radius, slants=(0, 8, 16)):
    """The grips (``hand_poses``) of a handle of ``radius`` by the hand of ``task``, one for each of ``slants``, the ways it may lie across the
    palm in degrees (a hammer lies aslant, a broom nearly square). Which is best shows once each is closed on the prop."""
    hand, skin = hands()[task], Skin(rest, body)
    flat = flex(rest, hand)
    empty = {"flex": flat, "spread": fan(hand), "thumb": [[0, 0, 0]] * 3}
    shapes = {}
    for finger in hp.FINGERS:
        for a in GIVE:
            for b in GIVE:
                f = flat[finger]
                points, joints = skin.bent(finger, hp.turns(rest, {**empty, "flex": {**flat, finger: [f[0] + a, f[1] + b, f[2] + b * LAST]}}))
                shapes[finger, a, b] = points, joints, skin.share[finger].argmax(1)
    found = {}
    for lift in (-8, 0, 8):
        for slant in slants:
            for along in range(-20, 13, 4):
                for out in range(14, 46 + round(1000 * max(radius - .015, 0)), 3):
                    bar = {"across": 0, "along": along, "out": out, "lift": lift, "slant": slant}
                    place = hp.prop_at(rest, {"bar": bar})
                    middle, line = np.array(place.to_translation()), np.array(place.to_quaternion() @ Vector((0, 0, 1)))

                    def gap(points):
                        d = points - middle
                        return np.linalg.norm(d - np.outer(d @ line, line), axis=1) - radius

                    palm = gap(skin.palm).min()
                    if not -.004 < palm < .008:
                        continue
                    cost, chosen = max(abs(palm) - .001, 0), {}
                    for finger in hp.FINGERS:
                        options = []
                        for a in GIVE:
                            for b in GIVE:
                                points, joints, top = shapes[finger, a, b]
                                gaps = gap(points)
                                each = [gaps[top == k].min() for k in (0, 1, 2) if (top == k).any()]
                                # The handle has to be inside the ring of the finger, not in front of it.
                                ring = [(j - middle) - line * ((j - middle) @ line) for j in joints]
                                turned = abs(sum(math.atan2(np.cross(p, q) @ line, p @ q) for p, q in zip(ring, ring[1:])))
                                options.append((max(abs(gaps.min()) - .0005, 0) + .3 * sum(abs(e) for e in each) + (.02 if turned < min(1.2, .018 / radius) else 0)
                                                + (.01 if gaps.min() < -.003 else 0) + .00005 * (abs(a) + abs(b)), a, b))
                        chosen[finger] = min(options)
                        cost += chosen[finger][0]
                    if slant not in found or cost < found[slant][0]:
                        found[slant] = cost, bar, chosen, middle, line
    if not found:
        raise RuntimeError(f"no place for a handle of {radius} m in the hand of {task}")
    grips = []
    for cost, bar, chosen, middle, line in found.values():
        own = {k: [flat[k][0] + chosen[k][1], flat[k][1] + chosen[k][2], flat[k][2] + chosen[k][2] * LAST] for k in hp.FINGERS}
        fingers = np.vstack([shapes[f, chosen[f][1], chosen[f][2]][0] for f in hp.FINGERS])
        grips.append({"flex": own, "spread": empty["spread"], "bar": bar, "thumb": opposed(rest, skin, empty, hand, fingers, middle, line, radius)})
    return grips


def opposed(rest, skin, empty, hand, fingers, middle, line, radius):
    """The thumb with its pad on the handle, clear of the fingers, as near to its measured bends as can be."""
    pad, best = skin.share["thumb"].argmax(1) == 2, None
    for away in range(0, 71, 10):
        for ahead in range(-10, 41, 10):
            for down in range(-10, 41, 10):
                for b1 in (0, 15, 30):
                    for b2 in (0, 20, 40):
                        thumb = [[down, ahead, away], [b1, 0, 0], [b2, 0, 0]]
                        points, _ = skin.bent("thumb", hp.turns(rest, {**empty, "thumb": thumb}))
                        d = points - middle
                        gaps = np.linalg.norm(d - np.outer(d @ line, line), axis=1) - radius
                        near = np.sqrt(((points[pad][::3, None] - fingers[None, ::5]) ** 2).sum(2)).min()
                        value = (abs(gaps[pad].min()) + 3 * max(0, -.0008 - gaps.min()) + max(0, .004 - near) * 3
                                 + .00004 * (abs(b1 - 10) + abs(b2 - hand["thumb"][3]) + abs(ahead - 10) + abs(down)))
                        if best is None or value < best[0]:
                            best = value, thumb
    return best[1]


def flat_on(rest, body, task="cloth"):
    """The hand of ``task`` laid on a surface. The ball of the thumb stands out of a palm, so the surface is leant until it bears on
    the hand's heel and on the fingers alike."""
    hand, skin = hands()[task], Skin(rest, body)
    grip = {"flex": flex(rest, hand), "spread": fan(hand), "thumb": [[-10, 10, -10], [0, 0, 0], [0, 0, 0]]}
    turned = hp.turns(rest, grip)
    parts = [skin.points["palm"]] + [skin.bent(finger, turned)[0] for finger in hp.FINGERS]
    y, z = (np.array(v) for v in hp.palm(rest)[1:])
    knuckle, scale = np.array(rest.at["middle_01_r"]), (rest.at["middle_01_r"] - rest.at["hand_r"]).length / hp.HAND
    best = None
    for tilt in range(-10, 31, 2):
        t = math.radians(tilt)
        up, ahead = z * math.cos(t) - y * math.sin(t), y * math.cos(t) + z * math.sin(t)
        heights = [((p - knuckle) @ up).max() for p in parts]
        value = sum(max(heights) - h for h in heights)
        if best is None or value < best[0]:
            # The middle of the palm goes to the prop's point, and the skin a hair into it, for the guard to close from.
            best = value, tilt, -.028, max(heights) - .0015
    return {**grip, "surface": {"along": round(1000 * best[2], 2), "out": round(float(1000 * best[3] / scale), 2), "tilt": best[1]}}
