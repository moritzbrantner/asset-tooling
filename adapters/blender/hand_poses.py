"""A grip as numbers, and what it makes of any person's own hand. ``measured_grips`` finds them; nobody sets them by hand.

How people hold a thing is not to be found in its shape: a mug's handle goes through the fist, a hammer lies aslant in the palm.
So the pose is given, and only the last millimetres are worked out, on each person's own skin and the prop's own mesh
(handhold's skin guard, by ``hand_grips``). All of it is for the right hand; the left one's is its mirror image.

- ``flex``: how far each finger's three joints bend towards the palm, in degrees; ``spread`` fans a finger towards the little one's side.
- ``thumb``: for each joint ``[down, along, out]``: towards the little finger's side, along the fingers, and out from the palm.
- ``bar``: where the held line runs, in millimetres from the middle finger's knuckle in a hand of ``HAND`` metres: ``across``
  towards the little finger, ``along`` the fingers, ``out`` of the palm. ``slant`` turns it in the palm's plane, ``lift`` out of it.
- ``at``: the prop's point on that line; ``up`` its direction along it, towards the thumb; ``faces`` its side that looks the way the fingers
  point, turned about the line by ``round``.
- ``surface``, instead of ``bar``: the palm lies on the prop at ``at``, facing along ``palm``, the fingers pointing along ``faces``; ``out`` is
  how far it stands off the knuckle, ``tilt`` how far it leans towards the fingertips.
"""
import math

from mathutils import Matrix, Quaternion, Vector

HAND = .1   # from the wrist to the middle finger's knuckle in the hand the grips were set on
FINGERS = ("index", "middle", "ring", "pinky")


def palm(rest):
    """The right hand's own frame at rest: x towards the little finger, y along the fingers, z out of the palm."""
    at = rest.at
    y = (at["middle_01_r"] - at["hand_r"]).normalized()
    x = at["pinky_01_r"] - at["index_01_r"]
    x = (x - y * x.dot(y)).normalized()
    z = x.cross(y)
    return x, y, z if z.dot(at["middle_03_r"] - at["middle_01_r"]) > 0 else -z


def turns(rest, grip):
    """How far each finger joint of the resting right hand turns, in the world."""
    at, (x, y, z) = rest.at, palm(rest)
    out = {}
    for finger in FINGERS:
        along = (at[f"{finger}_02_r"] - at[f"{finger}_01_r"]).normalized()
        hinge = along.cross(z).normalized()   # square to the finger's length: turning about it brings it out of the palm
        turn = Quaternion(z, math.radians(grip.get("spread", {}).get(finger, 0)) * (1 if z.cross(y).dot(x) > 0 else -1))
        for n, bend in enumerate(grip["flex"][finger], 1):
            turn = Quaternion(turn @ hinge, math.radians(bend)) @ turn
            out[f"{finger}_0{n}_r"] = turn
    turn = Quaternion()
    for n, (down, ahead, away) in enumerate(grip["thumb"], 1):
        along = (at[f"thumb_0{min(n + 1, 3)}_r"] - at[f"thumb_0{min(n, 2)}_r"]).normalized()
        for way, angle in ((z, away), (x, down), (y, ahead)):
            now = turn @ along
            turn = Quaternion(now.cross(way).normalized(), math.radians(angle)) @ turn
        out[f"thumb_0{n}_r"] = turn
    return out


def aims(rest, turned):
    """Which way each finger bone points then, from the knuckle on: what a solver with joints of its own can be asked for."""
    out = {}
    for finger in (*FINGERS, "thumb"):
        out[finger] = []
        for n in (1, 2, 3):
            bone = rest.rig.data.bones[rest.names[f"{finger}_0{n}_r"]]
            along = (rest.at[f"{finger}_0{n + 1}_r"] - rest.at[f"{finger}_0{n}_r"] if n < 3
                     else rest.rig.matrix_world.to_3x3() @ (bone.tail_local - bone.head_local))
            out[finger].append(turned[f"{finger}_0{n}_r"] @ along.normalized())
    return out


def prop_at(rest, grip):
    """The prop's place in the world while the hand rests."""
    x, y, z = palm(rest)
    if "surface" in grip:
        spot, scale = grip["surface"], (rest.at["middle_01_r"] - rest.at["hand_r"]).length / HAND / 1000
        into, ahead = Vector(grip["palm"]).normalized(), Vector(grip["faces"])
        ahead = (ahead - into * ahead.dot(into)).normalized()
        lean = math.radians(spot["tilt"])
        y, z = y * math.cos(lean) + z * math.sin(lean), z * math.cos(lean) - y * math.sin(lean)
        turn = Matrix((y.cross(z), y, z)).transposed() @ Matrix((ahead.cross(into), ahead, into))
        centre = rest.at["middle_01_r"] + (y * spot["along"] + z * spot["out"]) * scale
        return Matrix.LocRotScale(centre, turn.to_quaternion(), None) @ Matrix.Translation(-Vector(grip["at"]))
    bar, scale = grip["bar"], (rest.at["middle_01_r"] - rest.at["hand_r"]).length / HAND / 1000
    centre = rest.at["middle_01_r"] + (x * bar["across"] + y * bar["along"] + z * bar["out"]) * scale
    line = -x   # towards the thumb
    line = Quaternion(z, math.radians(bar.get("slant", 0)) * (1 if z.cross(-x).dot(y) > 0 else -1)) @ line
    line = (line * math.cos(math.radians(bar.get("lift", 0))) + z * math.sin(math.radians(bar.get("lift", 0)))).normalized()
    ahead = (y - line * y.dot(line)).normalized()
    ahead = Quaternion(line, math.radians(bar.get("round", 0))) @ ahead
    up, face = Vector(grip.get("up", (0, 0, 1))), Vector(grip.get("faces", (0, 1, 0)))
    turn = Matrix((ahead.cross(line), ahead, line)).transposed() @ Matrix((face.cross(up), face, up))
    return Matrix.LocRotScale(centre, turn.to_quaternion(), None) @ Matrix.Translation(-Vector(grip.get("at", (0, 0, 0))))
