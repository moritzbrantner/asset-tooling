"""Reduced seasonal tree bark meshes on the full-detail bake charts."""
import math

import bpy
import numpy


# A coarser level's wood (``wood_tubes``): the share of tube sides (``tube_sides``) and how far rings may run straight
# (metres) or turn (radians) before another; the thinnest radius kept is the piece's ``lod1.wood`` or ``lod2.wood``.
WOOD_TUBES = {1: {"sides": 0.5, "run": 2.4, "turn": 0.5}, 2: {"sides": 0.5, "run": 3.0, "turn": 0.7}}


def wood_tubes(wood, layout, level, least, *, tube_sides, loop_arrays, chart_uv):
    """A coarser level's wood: a tube per axis at least ``least`` thick (its cones' rings, the straight runs dropped),
    each starting inside the wood it grows from, with the fused wood's flow UVs and its charts (``UV1``), so it reads
    full detail's bake. A ring at each chart cut lets adjacent faces sample opposite ends of two charts at the same
    point on the axis. Roots and knobs stay with full detail. Returns the mesh and, per vertex, its cone and share."""
    p = WOOD_TUBES[level]
    verts, faces, rings_of, owners = [], [], [], []
    chains, stations, charts = wood.c["chain"], wood.c["s0"], layout["chart"]
    for chain in range(len(wood.chains)):
        cones = numpy.nonzero(chains == chain)[0]
        if not len(cones) or wood.c["ra"][cones[0]] < least or wood.chains[chain].get("kind", "axis") != "axis":
            continue
        cones = [i for i in cones if wood.c["ra"][i] >= least * 0.75]
        if not cones:
            continue
        kept, run, turn = [cones[0]], 0.0, 0.0
        for i, j in zip(cones, cones[1:]):
            d0 = wood.c["b"][i] - wood.c["a"][i]
            d1 = wood.c["b"][j] - wood.c["a"][j]
            run += float(numpy.linalg.norm(d0))
            turn += math.acos(max(-1.0, min(1.0, float(numpy.dot(d0, d1) / max(1e-9, numpy.linalg.norm(d0) * numpy.linalg.norm(d1))))))
            if run >= p["run"] or turn >= p["turn"] or charts[i] != charts[j]:
                kept.append(j)
                run, turn = 0.0, 0.0
        rings = [(i, 0.0) for i in kept] + [(cones[-1], 1.0)]
        sides = max(3, round(tube_sides(wood.c["ra"][cones[0]]) * p["sides"]))
        base = len(verts)
        for cone, t in rings:
            a, b = wood.c["a"][cone], wood.c["b"][cone]
            _unit, f0, f1 = wood.frame_at(numpy.array([cone]), numpy.array([t]))
            radius = wood.c["ra"][cone] + (wood.c["rb"][cone] - wood.c["ra"][cone]) * t
            for side in range(sides + 1):
                theta = side / sides * math.tau
                verts.append(a + (b - a) * t + (f0[0] * math.cos(theta) + f1[0] * math.sin(theta)) * radius)
                rings_of.append((cone, side / sides, float(numpy.linalg.norm(b - a)) * t))
                owners.append((cone, t))
        for r in range(len(rings) - 1):
            for side in range(sides):
                i0 = base + r * (sides + 1) + side
                faces.append((i0, i0 + 1, i0 + sides + 2, i0 + sides + 1))
        # The tip: a cone point beyond the last ring.
        cone = rings[-1][0]
        a, b = wood.c["a"][cone], wood.c["b"][cone]
        tip = len(verts)
        length = float(numpy.linalg.norm(b - a))
        tip_height = wood.c["rb"][cone] * 0.5
        verts.append(b + (b - a) / max(1e-9, length) * tip_height)
        rings_of.append((cone, 0.0, length + tip_height))
        owners.append((cone, 1.0))
        last = base + (len(rings) - 1) * (sides + 1)
        for side in range(sides):
            faces.append((last + side, last + side + 1, tip))
    mesh = bpy.data.meshes.new("wood")
    mesh.from_pydata([tuple(v) for v in verts], [], faces)
    corners, face, starts, totals = loop_arrays(mesh)
    cone = numpy.array([r[0] for r in rings_of], dtype=numpy.int64)[corners]
    angle = numpy.array([r[1] for r in rings_of])[corners]
    along = numpy.array([r[2] for r in rings_of])[corners]
    # Each tip fan triangle samples one angular sector, including the triangles beside the longitudinal seam.
    fan = starts[totals == 3]
    angle[fan + 2] = (angle[fan] + angle[fan + 1]) * 0.5
    # Use the chart at the start of the strip even for its last ring, which may start a new chart. Convert the
    # endpoint to metres from the strip's first cone to preserve its station when chart scale and offset change.
    face_cone = cone[starts][face]
    baked = charts[face_cone] >= 0
    u1, v1 = numpy.zeros(len(corners)), numpy.zeros(len(corners))
    bake_along = along[baked] + stations[cone[baked]] - stations[face_cone[baked]]
    u1[baked], v1[baked] = chart_uv(wood, layout, face_cone[baked], angle[baked], bake_along)
    for name, (u, v) in (("UVMap", wood.flow_of(cone, angle, along)), ("UV1", (u1, v1))):
        layer = mesh.uv_layers.new(name=name)
        layer.data.foreach_set("uv", numpy.stack([u, v], 1).astype(numpy.float32).ravel())
    mesh.uv_layers.active_index = 0
    owner = numpy.array([o[0] for o in owners], dtype=numpy.int64)
    share = numpy.array([o[1] for o in owners])
    return mesh, owner, share
