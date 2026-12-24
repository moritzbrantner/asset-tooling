"""Hands a clip's body and cloth to the NeDO cloth solver and reads its skirt joints back.

NeDO (the Neural Deformable Optimizer, https://github.com/zhojyu/nedo, Apache-2.0) runs outside Blender, in
``adapters/python/nedo_simulate.py``. ``stage`` writes what it needs: the sheet at rest, and the body and the sheet's
pinned waist for every frame. The person first moves from the rest pose, where the clothes fit, into the clip, so the
cloth is never started inside a leg. ``nodes`` turns the simulated sheet into the joint chain nodes of
``skirt_motion.bake``: a game still gets plain joints.
"""
import json
import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

import garment_patterns
import library_motion as lm
import skirt_motion

SETTLE = 24   # frames from the rest pose into the clip
STILL = 12    # frames the cloth comes to rest there
CYCLES = 2    # times a loop runs before it is taken


def timeline(poses, loop, lead=()):
    """The poses to simulate and the slice of them that is the clip."""
    rest = poses[0].rest
    start = (lead or poses)[0]
    standing = lm.Pose(rest, dict(rest.turn), rest.at["pelvis"].copy())
    line = [lm.mix(standing, start, lm.smooth(i / SETTLE)) for i in range(SETTLE)] + [start] * STILL + list(lead)
    if lead:
        line += [lm.mix(lead[-1], poses[0], lm.smooth(i / 8)) for i in range(1, 8)] + [poses[0]] * STILL
    for _ in range(CYCLES - 1 if loop else 0):
        line += poses[:-1]
    return line + list(poses), slice(len(line), len(line) + len(poses))


def skinning(o, rig, rest):
    """``o``'s rest positions and its weights as a dense ``(vertices, joints)`` table."""
    names = {n: j for j, n in rest.names.items()}
    index = {j: i for i, j in enumerate(lm.JOINTS)}
    points = np.array([(*(o.matrix_world @ v.co),) for v in o.data.vertices])
    weights = np.zeros((len(points), len(lm.JOINTS)))
    for v in o.data.vertices:
        for g in v.groups:
            j = names.get(o.vertex_groups[g.group].name)
            weights[v.index, index[j or "pelvis"]] += g.weight
    return points, weights / np.maximum(weights.sum(1, keepdims=True), 1e-9)


def posed(points, weights, pose):
    at = pose.solve()
    rest = pose.rest
    out = np.zeros_like(points)
    for i, j in enumerate(lm.JOINTS):
        w = weights[:, i]
        used = w > 0
        if used.any():
            turn = np.array((pose.turns[j] @ rest.turn[j].inverted()).to_matrix())
            out[used] += w[used, None] * ((points[used] - np.array(rest.at[j])) @ turn.T + np.array(at[j]))
    return out


def triangles(o):
    mesh = bmesh.new()
    mesh.from_mesh(o.data)
    bmesh.ops.triangulate(mesh, faces=mesh.faces[:])
    out = np.array([[v.index for v in f.verts] for f in mesh.faces])
    mesh.free()
    return out


def stool(seat, hips, down, segments=24):
    """A closed drum the cloth drapes round. It grows out of a thin post under the hips to the seat's own size and place
    as the person comes ``down`` (0 standing, 1 seated), so a skirt opens over the seat instead of being shoved by it."""
    x, y, top, radius = seat
    x, y = hips[0] + (x - hips[0]) * down, hips[1] + (y - hips[1]) * down
    radius, top = .02 + (radius - .02) * down, top * (.4 + .6 * down)
    ring = [(x + radius * math.cos(math.tau * i / segments), y + radius * math.sin(math.tau * i / segments)) for i in range(segments)]
    points = [(a, b, 0.02) for a, b in ring] + [(a, b, top) for a, b in ring] + [(x, y, .02), (x, y, top)]
    faces = []
    n = segments
    for i in range(n):
        j = (i + 1) % n
        faces += [(i, j, n + j), (i, n + j, n + i), (2 * n, j, i), (2 * n + 1, n + i, n + j)]
    return np.array(points), np.array(faces)


def stage(path, rig, poses, loop, seat=None, lead=()):
    """Writes the simulation's input to ``path``."""
    rest = poses[0].rest
    body, cloth = bpy.data.objects["sim.body"], bpy.data.objects["sim.cloth"]
    line, part = timeline(poses, loop, lead)
    body_rest, body_weights = skinning(body, rig, rest)
    cloth_rest, _ = skinning(cloth, rig, rest)
    body_faces = triangles(body)
    pins = cloth_rest[:, 2] > cloth_rest[:, 2].max() - .035
    hips = np.zeros((len(cloth_rest), len(lm.JOINTS)))
    hips[:, lm.JOINTS.index("pelvis")] = 1
    frames, held = [], []
    stood = max(p.hips.z for p in line)
    for pose in line:
        points = posed(body_rest, body_weights, pose)
        if seat:
            sat = min(p.hips.z for p in line)
            points = np.concatenate([points, stool(seat, pose.hips, lm.smooth((stood - pose.hips.z) / (stood - sat)))[0]])
        frames.append(points)
        held.append(posed(cloth_rest[pins], hips[pins], pose))
    if seat:
        body_faces = np.concatenate([body_faces, stool(seat, (0, 0), 1)[1] + len(body_rest)])
    np.savez(path, rest=cloth_rest, triangles=triangles(cloth), pins=pins, pin_positions=np.array(held), body=np.array(frames),
             body_triangles=body_faces, fps=lm.FPS, first=part.start, count=part.stop - part.start)


def nodes(path, rig, poses):
    """The simulated sheet as ``skirt_motion`` nodes, one row per pose of the clip."""
    data = np.load(path)
    if "nodes" in data.files:
        path_of_hips = np.array([p.hips for p in poses])
        if data["hips"].shape != path_of_hips.shape or np.abs(data["hips"] - path_of_hips).max() > .005:
            raise RuntimeError(f"{path} was simulated for another movement: simulate it again")
        # A few millimetres, as another grip or a corrected foot make, change nothing in how it hangs: it goes along with the hips.
        return data["nodes"].astype(float) + (path_of_hips - data["hips"])[:, None, None]
    cloth, sheet = data["positions"], data["rest"]
    _, columns, rows, rest = skirt_motion.spec(rig)
    out = np.zeros((len(cloth), columns, rows + 1, 3))
    base = poses[0].rest
    for c in range(columns):
        for r in range(rows + 1):
            distance = np.linalg.norm(sheet - rest[c, r], axis=1)
            near = np.argsort(distance)[:8]
            weight = 1 / (distance[near] + .004)
            weight /= weight.sum()
            # The node keeps its small offset from the sheet's average there.
            out[:, c, r] = (cloth[:, near] * weight[None, :, None]).sum(1)
    for i, pose in enumerate(poses):
        turn = np.array((pose.turns["pelvis"] @ base.turn["pelvis"].inverted()).to_matrix())
        out[i, :, 0] = (rest[:, 0] - np.array(base.at["pelvis"])) @ turn.T + np.array(pose.solve()["pelvis"])
    # A joint chain keeps its lengths: aim each joint at its node in turn.
    lengths = np.linalg.norm(rest[:, 1:] - rest[:, :-1], axis=-1)
    for r in range(rows):
        down = out[:, :, r + 1] - out[:, :, r]
        out[:, :, r + 1] = out[:, :, r] + down / (np.linalg.norm(down, axis=-1, keepdims=True) + 1e-9) * lengths[None, :, r, None]
    return out


def cut_of(design):
    """What of a design decides how its clothes fall: the body and the garments' cut, not their looks."""
    with open(design) as file:
        full = json.load(file)
    pieces = [{key: value for key, value in g.items() if key not in ("look", "colour", "fabric", "top")} for g in garment_patterns.outfit(full["garments"])
              if g["cut"] != "belt"]
    return json.dumps({"macro": full["macro"], "targets": full.get("targets"), "garments": pieces}, sort_keys=True)


def pack(path, design, rig, studio, names, drape, cloth):
    """Keeps what a build needs of the simulations in one small file: each fallen garment, and each clip's skirt nodes
    with the hips' path they belong to. A build from it needs no graphics card."""
    kept = {"design": np.array(cut_of(design))}
    for file in sorted(os.listdir(drape)) if os.path.isdir(drape) else []:
        if file.endswith(".cloth.npz"):
            kept["garment/" + file[:-10]] = np.load(os.path.join(drape, file))["positions"].astype(np.float32)
    for name in names if skirt_motion.spec(rig) else []:
        poses = studio.build(studio.clips[name])[0]
        kept[f"clip/{name}/nodes"] = nodes(os.path.join(cloth, name + ".cloth.npz"), rig, poses).astype(np.float32)
        kept[f"clip/{name}/hips"] = np.array([p.hips for p in poses], np.float32)
    np.savez_compressed(path, **kept)


def unpack(path, design, drape, cloth):
    """Lays a kept file out as the two directories a build reads."""
    kept = np.load(path)
    if str(kept["design"]) != cut_of(design):
        raise RuntimeError(f"{path} was simulated for another design: simulate it again")
    for key in (k for k in kept.files if "/" in k):
        kind, name, *part = key.split("/")
        if kind == "garment":
            np.savez(os.path.join(drape, name + ".cloth.npz"), positions=kept[key])
        elif part == ["nodes"]:
            np.savez(os.path.join(cloth, name + ".cloth.npz"), nodes=kept[key], hips=kept[f"clip/{name}/hips"])


def close_seam(frames, tail=12):
    """Eases the last frames of a looping clip into its first."""
    gap = frames[0] - frames[-1]
    for i in range(tail + 1):
        frames[len(frames) - 1 - tail + i] += gap * lm.smooth(i / tail)
    return frames
