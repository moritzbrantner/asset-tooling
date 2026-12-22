"""Measures boulders for the parity check of the Boulder group (docs/oracle-parity.md), the oracle's and the group's with
this one script, in the oracle's environment:

  <infinigen-env>/bin/python -I boulder_measure.py <jobs.json>

A job is {name, mesh} or {name, control, dimensions}: an .npz of the oracle, a .glb of a run, or a plain "sphere" or
"box" fitted to the dimensions. Prints one JSON object per name.

Lengths are divided by the cube root of the bounding box's volume, so size does not matter. Everything is read at points
spread evenly over the area, so neither does the layout of the triangles:
  spreadX, Y, Z the solid's standard deviation along each axis over its extent: how the bulk lies in its box
  fill, hull    its volume over its bounding box's and over its convex hull's
  rough<r>      the RMS distance of the surface within r of a point to its best plane, over r
  bend<q>       the angle between the normals of points 0.08 apart, at the 25th, 50th and 90th percentile, in degrees
"""
import json
import sys
from pathlib import Path

import numpy as np
import trimesh
from scipy.spatial import cKDTree

POINTS, CENTRES = 60_000, 1000
RADII = (0.04, 0.08, 0.16, 0.32)
APART = 0.08


def load(job):
    if "control" in job:
        shape = trimesh.creation.box() if job["control"] == "box" else trimesh.creation.icosphere(subdivisions=6, radius=0.5)
        return shape.vertices * job["dimensions"], shape.faces
    if job["mesh"].endswith(".npz"):
        with np.load(job["mesh"]) as data:
            return data["positions"].astype(float), data["triangles"]
    shape = trimesh.load(job["mesh"], force="mesh", process=False)
    x, y, z = np.asarray(shape.vertices, dtype=float).T
    return np.column_stack([x, -z, y]), np.asarray(shape.faces)  # glTF's axes to Blender's


def measure(job):
    points, faces = load(job)
    # Exports split points along seams: weld the ones in the same place.
    _, first, same = np.unique(points.astype(np.float32), axis=0, return_index=True, return_inverse=True)
    points, faces = points[first], same.reshape(-1)[faces]
    faces = faces[(faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])]
    box = np.ptp(points, axis=0)
    edges = np.sort(faces[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), axis=1)
    _, uses = np.unique(edges, axis=0, return_counts=True)
    shape = trimesh.Trimesh(points / np.cbrt(box.prod()), faces, process=False)
    moments = np.diag(np.trace(shape.moment_inertia) / 2 * np.eye(3) - shape.moment_inertia)
    spread = np.sqrt(moments / shape.volume) / shape.extents

    rng = np.random.default_rng(1)
    where = np.searchsorted(np.cumsum(shape.area_faces), rng.random(POINTS) * shape.area)
    a, b = np.sqrt(rng.random(POINTS))[:, None], rng.random(POINTS)[:, None]
    p, q, r = np.moveaxis(shape.triangles[where], 1, 0)
    surface = p * (1 - a) + q * a * (1 - b) + r * a * b
    normals = shape.face_normals[where]
    tree = cKDTree(surface)
    rough = []
    for radius in RADII:
        thin = surface[:int(POINTS * min(1, (RADII[1] / radius) ** 2))]  # a wide patch needs no more points than a narrow one
        residuals = []
        for near in (tree if len(thin) == POINTS else cKDTree(thin)).query_ball_point(surface[:CENTRES], radius):
            patch = thin[near]
            residuals.append(np.linalg.eigvalsh(np.cov(patch.T, bias=True))[0])
        rough.append(float(np.sqrt(np.mean(residuals)) / radius))
    pairs = []
    for index, near in enumerate(tree.query_ball_point(surface[:CENTRES], APART * 1.1)):
        near = np.asarray(near)
        near = near[np.linalg.norm(surface[near] - surface[index], axis=1) > APART * 0.9]
        pairs.append(np.degrees(np.arccos(np.clip(normals[near] @ normals[index], -1, 1))))
    bend = np.percentile(np.concatenate(pairs), [25, 50, 90])
    return {
        "dimensions": box.tolist(), "bottom": float(points[:, 2].min()), "triangles": len(faces),
        "openEdges": int((uses != 2).sum()), "parts": len(trimesh.graph.connected_components(shape.edges, nodes=np.unique(faces))),
        "outward": bool(shape.volume > 0),
        "metrics": {
            "spreadX": spread[0], "spreadY": spread[1], "spreadZ": spread[2],
            "fill": shape.volume, "hull": shape.volume / shape.convex_hull.volume,
            **{f"rough{radius}": value for radius, value in zip(RADII, rough)},
            **{f"bend{percentile}": float(value) for percentile, value in zip((25, 50, 90), bend)},
        },
    }


print(json.dumps({job["name"]: measure(job) for job in json.loads(Path(sys.argv[1]).read_text())}))
