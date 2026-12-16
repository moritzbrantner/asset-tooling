"""Measure stem attachment and depth on exported sprays independently of generator frames."""
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils.bvhtree import BVHTree


def distances(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    mesh, = [obj.data for obj in bpy.context.scene.objects if obj.type == "MESH"]
    bark = mesh.materials.find("Greyhaven_Trees_Bark")
    leaves = mesh.materials.find("Greyhaven_Trees_Leaves")
    assert bark >= 0 and leaves >= 0
    points = [v.co[:] for v in mesh.vertices]
    surface = BVHTree.FromPolygons(points, [p.vertices[:] for p in mesh.polygons if p.material_index == bark])
    uv = mesh.uv_layers.active.data
    # Each six-corner twig has four triangles. Recover its UV-to-position map
    # from the widest triangle to avoid extrapolating from a sliver near the tip.
    triangles = [p for p in mesh.polygons if p.material_index == leaves]
    assert triangles and len(triangles) % 4 == 0
    adjacent = {}
    for face in triangles:
        for index in face.vertices:
            adjacent.setdefault(index, []).append(face)
    seen = set()
    for triangle in triangles:
        if triangle.index in seen:
            continue
        pending, group = [triangle], []
        while pending:
            face = pending.pop()
            if face.index in seen:
                continue
            seen.add(face.index)
            group.append(face)
            for index in face.vertices:
                pending.extend(adjacent[index])
        assert len(group) == 4
        vertices = {v for p in group for v in p.vertices}
        assert len(vertices) == 6
        # The smallest principal extent vanishes for a flat card at any
        # orientation. Require real depth even on the smallest sapling.
        xyz = np.array([points[i] for i in vertices])
        assert xyz[:, 2].min() > 0, f"{path} has foliage below ground"
        extent = np.linalg.svd(xyz - xyz.mean(axis=0), compute_uv=False)
        assert extent[2] > .10 * extent[0], f"{path} has a flat spray {extent}"
        face = max(group, key=lambda p: p.area)
        chart = np.array([[*uv[i].uv, 1] for i in face.loop_indices])
        # Four columns and two rows, stem centred just inside the ten-pixel gutter.
        u, v, _ = chart.mean(axis=0)
        base = [(math.floor(u * 4) + .5) / 4, (math.floor(v * 2) + 10 / 256) / 2, 1]
        weights = np.linalg.solve(chart.T, base)
        stem = weights @ np.array([points[i] for i in face.vertices])
        yield surface.find_nearest(stem)[3]


for file in sys.argv[sys.argv.index("--") + 1:]:
    gaps = list(distances(Path(file)))
    print(file, len(gaps), "twig bases, maximum gap (m)", max(gaps), flush=True)
    assert max(gaps) < .001, f"{file} has unattached foliage"
