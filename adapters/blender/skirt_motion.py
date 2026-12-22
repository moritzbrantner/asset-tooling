"""Hanging cloth as joints: a skirt, gown or tunic tail that swings with a walk and drapes over a lap.

``rig_skirt`` gives a hanging garment a ring of joint chains and skins it to them. ``nedo_cloth`` finds where a simulation
carries those chains, and ``bake`` keys that as plain joint rotations: the cloth needs no physics in a game, exports with
the clip and crossfades with every other joint.
"""
import math

import bpy
import numpy as np
from mathutils import Quaternion, Vector

import library_motion as lm


def joint(name, column, row):
    return f"{name}_{column:02d}_{row}"


def ring_node(points, middle, angle, z):
    """The cloth's place at ``angle`` round ``middle`` and height ``z``, averaged from the nearest vertices."""
    a = np.arctan2(points[:, 1] - middle, points[:, 0])
    off = np.abs((a - angle + math.pi) % math.tau - math.pi)
    near = np.argsort((off * .25) ** 2 + (points[:, 2] - z) ** 2)[:10]
    radius = np.hypot(points[near, 0], points[near, 1] - middle).mean()
    return Vector((math.cos(angle) * radius, middle + math.sin(angle) * radius, z))


def rig_skirt(rig, piece, name, columns, rows):
    """Adds ``columns`` chains of ``rows`` joints under the hips and skins ``piece`` to them."""
    points = np.array([v.co for v in piece.data.vertices])
    top, hem = points[:, 2].max(), points[:, 2].min()
    waist = points[points[:, 2] > top - .05]
    middle = (waist[:, 1].min() + waist[:, 1].max()) / 2
    nodes = [[ring_node(points, middle, math.tau * c / columns, top + (hem - top) * r / rows) for r in range(rows + 1)] for c in range(columns)]
    hips = lm.joint_names(rig)["pelvis"]
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    for c in range(columns):
        up = rig.data.edit_bones[hips]
        for r in range(rows):
            bone = rig.data.edit_bones.new(joint(name, c, r))
            bone.head, bone.tail, bone.parent = nodes[c][r], nodes[c][r + 1], up
            up = bone
    bpy.ops.object.mode_set(mode="OBJECT")
    piece.vertex_groups.clear()
    groups = {}

    def add(bone, vertex, weight):
        if weight > 1e-4:
            if bone not in groups:
                groups[bone] = piece.vertex_groups.new(name=bone)
            groups[bone].add([vertex], weight, "ADD")
    for i, (x, y, z) in enumerate(points):
        around = (math.atan2(y - middle, x) / math.tau * columns) % columns
        down = min(max((top - z) / (top - hem) * rows - .5, -.5), rows - 1)
        for c, wc in ((int(around) % columns, 1 - around % 1), ((int(around) + 1) % columns, around % 1)):
            r = math.floor(down)
            for row, wr in ((r, 1 - (down - r)), (r + 1, down - r)):
                add(hips if row < 0 else joint(name, c, min(row, rows - 1)), i, wc * wr)
    rig["skirt"] = {"name": name, "columns": columns, "rows": rows, "nodes": [x for chain in nodes for n in chain for x in n]}


def spec(rig):
    if "skirt" not in rig:
        return None
    s = rig["skirt"]
    columns, rows = int(s["columns"]), int(s["rows"])
    return s["name"], columns, rows, np.array(list(s["nodes"])).reshape(columns, rows + 1, 3)


SLEW = math.radians(24)   # a joint's fastest swing, a frame
TWIST = math.radians(7)   # and spin about its own length


def facing(nodes, c, r):
    """The sheet's own orientation at a joint: along the chain, and flat across the neighbouring chains."""
    along = nodes[c][r + 1] - nodes[c][r]
    across = nodes[(c + 1) % len(nodes)][r + 1] - nodes[c - 1][r + 1]
    if np.linalg.norm(np.cross(along, across)) < .1 * np.linalg.norm(along) * np.linalg.norm(across):
        return None  # Folded along its own length: it has no side to speak of.
    return lm.basis(Vector(along), Vector(across))


def turns_of(frames, rest, own, c, r, closed):
    """World turns of one joint through a clip. Each frame carries the last one's turn to the new direction, so nothing
    flips where cloth folds over, and lets the joint spin only slowly towards the way the sheet really faces."""
    along = Vector((0, 1, 0))
    still = facing(rest, c, r).inverted() @ own
    state, out = None, []
    for _ in range(2 if closed else 1):  # A loop starts as it ended.
        out = []
        for nodes in frames:
            faces = facing(nodes, c, r)
            goal = Vector(nodes[c][r + 1] - nodes[c][r]).normalized()
            if state is None:
                state = faces @ still if faces else own
            now = state @ along
            swing = now.rotation_difference(goal)
            if swing.angle > SLEW:
                swing = Quaternion(swing.axis, SLEW)
            state = swing @ state
            if faces:
                spin = state.inverted() @ (faces @ still)
                angle = 2 * math.atan2(spin.y, spin.w)
                angle = (angle + math.pi) % math.tau - math.pi
                state = state @ Quaternion(along, min(max(angle, -TWIST), TWIST))
            state.normalize()
            out.append(state.copy())
    return out


def bake(rig, poses, nodes):
    """Keys the skirt on the rig's present action and returns how sharply its worst joint turns, in degrees between one
    frame's turn and the next's."""
    name, columns, rows, rest = spec(rig)
    base = poses[0].rest
    hips = rig.data.bones[base.names["pelvis"]]
    world = rig.matrix_world.to_quaternion()
    if len(nodes) > 4:  # A node averages a few cloth vertices, which shiver a little.
        nodes = np.concatenate([nodes[:1], (nodes[:-2] + 2 * nodes[1:-1] + nodes[2:]) / 4, nodes[-1:]])
    closed = np.abs(nodes[0] - nodes[-1]).max() < 1e-4
    worst, seam = 0, 0
    for c in range(columns):
        up_turns, up_rest = [p.turns["pelvis"] for p in poses], world @ hips.matrix_local.to_quaternion()
        for r in range(rows):
            bone = rig.data.bones[joint(name, c, r)]
            own = world @ bone.matrix_local.to_quaternion()
            turns = turns_of(nodes, rest, own, c, r, closed)
            target = rig.pose.bones[bone.name]
            target.rotation_mode = "QUATERNION"
            local = []
            for i, turn in enumerate(turns):
                q = (up_rest.inverted() @ own).inverted() @ up_turns[i].inverted() @ turn
                if local and local[-1].dot(q) < 0:
                    q.negate()
                local.append(q)
                target.rotation_quaternion = q
                target.keyframe_insert("rotation_quaternion", frame=i)
            for a, b, d in zip(turns, turns[1:], turns[2:]):
                angle = a.rotation_difference(b).rotation_difference(b.rotation_difference(d)).angle
                worst = max(worst, min(angle, math.tau - angle))
            wrap = turns[0].rotation_difference(turns[-1]).angle
            seam = max(seam, min(wrap, math.tau - wrap))
            up_turns, up_rest = turns, own
    if closed:
        worst = max(worst, seam)
    return math.degrees(worst)
