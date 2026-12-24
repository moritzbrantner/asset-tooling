"""Hanging cloth as joints: a skirt, gown or tunic tail that swings with a walk and drapes over a lap.

``rig_skirt`` gives a hanging garment a ring of joint chains and skins it to them. ``nedo_cloth`` finds where a simulation
carries those chains, and ``bake`` keys that as plain joint rotations: the cloth needs no physics in a game, exports with
the clip and crossfades with every other joint.
"""
import math

import bpy
import numpy as np
from mathutils import Quaternion, Vector
from mathutils.bvhtree import BVHTree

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
    place(piece, points, middle, top, hem, columns, rows)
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


def place(piece, points, middle, top, hem, columns, rows):
    """Notes on every vertex where it lies in the ring of chains: how far round, and how far down."""
    for name, values in (("skirt_around", np.arctan2(points[:, 1] - middle, points[:, 0]) / math.tau * columns % columns),
                         ("skirt_down", np.clip((top - points[:, 2]) / (top - hem) * rows, 0, rows))):
        attribute = piece.data.attributes.get(name) or piece.data.attributes.new(name, "FLOAT", "POINT")
        attribute.data.foreach_set("value", values.astype(np.float32))


def clear(rig, skirt, body, nodes, margin=.01):
    """The nodes moved so that the finished mesh, as the joints now carry it, leaves the ``body``. Joints are coarser than
    the simulated sheet, so a knee can come through between two chains. Returns them and the share of vertices that
    lay more than 5 mm inside before."""
    _, columns, rows, _ = spec(rig)
    count = len(skirt.data.vertices)
    around, down = np.empty(count, np.float32), np.empty(count, np.float32)
    skirt.data.attributes["skirt_around"].data.foreach_get("value", around)
    skirt.data.attributes["skirt_down"].data.foreach_get("value", down)
    c, r = np.floor(around).astype(int) % columns, np.minimum(np.floor(down).astype(int), rows - 1)
    fc, fr = around % 1, down - r
    corners = [(c, r, (1 - fc) * (1 - fr)), ((c + 1) % columns, r, fc * (1 - fr)), (c, r + 1, (1 - fc) * fr), ((c + 1) % columns, r + 1, fc * fr)]
    moved, inside = nodes.copy(), 0
    hidden = body.hide_get()
    body.hide_set(False)
    push = np.zeros_like(nodes)
    for i in range(len(nodes)):
        bpy.context.scene.frame_set(i)
        graph = bpy.context.evaluated_depsgraph_get()
        tree = BVHTree.FromObject(body, graph)
        mesh = skirt.evaluated_get(graph).to_mesh()
        out = np.zeros((count, 3))
        for v in mesh.vertices:
            at, normal, _, distance = tree.find_nearest(v.co)
            depth = (at - v.co).dot(normal)
            if depth > -margin and distance < .1:
                out[v.index] = normal * (depth + margin)
                inside += depth > .005
        skirt.evaluated_get(graph).to_mesh_clear()
        sums, weights = np.zeros((columns, rows + 1, 3)), np.zeros((columns, rows + 1))
        size = np.linalg.norm(out, axis=1)
        for cc, rr, w in corners:  # The deepest vertices round a node decide.
            np.add.at(sums, (cc, rr), out * (w * size)[:, None])
            np.add.at(weights, (cc, rr), w * size)
        push[i] = sums / np.maximum(weights, 1e-9)[..., None]
    body.hide_set(hidden)
    push[:, :, 0] = 0
    for _ in range(3):  # Spread over time, so nothing twitches.
        push[1:-1] = np.maximum(np.abs(push[1:-1]), (np.abs(push[:-2]) + np.abs(push[2:])) / 2) * np.sign(push[:-2] + push[1:-1] + push[2:])
    return moved + push, inside / (count * len(nodes))


SLEW = math.radians(17)   # a joint's fastest swing, a frame: with TWIST it bounds how sharply one can turn, whatever the cloth did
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
    for _ in range(2 if len(nodes) > 4 else 0):  # A node averages a few cloth vertices, which shiver a little.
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
