"""Every opaque bark shell of the old-growth and deadwood pieces faces outward, at every level (#1112).

Per connected shell, a ray from each face's centre along its face normal is cast against that shell alone and its
crossings counted: an odd count means the face points into the shell. A shell may be open (a tube's buried end) or
flat (a hollow log's end-grain rim); rays out of an outward face then cross nothing, so only inside-out faces count.
Builds the meshes in Blender from the recipes' own builders, without the atlases (a bare material stands in)."""
import os
import random
import runpy
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils.bvhtree import BVHTree

adapters = Path(__file__).resolve().parents[3] / "adapters" / "blender"
old_growth = runpy.run_path(str(adapters / "greyhaven_old_growth.py"))
deadwood = runpy.run_path(str(adapters / "greyhaven_deadwood.py"))
# The trees grow with MTree, from the archive scripts/install-mtree.ts put there.
archive = os.environ.get("ASSET_TOOLING_MTREE_ARCHIVE") or next(map(str, adapters.parents[1].glob(".artifacts/toolchain/mtree/*/*.zip")))
mods = {name: runpy.run_path(str(adapters / file)) for name, file in (("trees", "greyhaven_trees.py"), ("mtree", "mtree_tree.py"))}
LIMIT = 0.02  # grazing rays at a shell's seams and folds
collection = bpy.context.scene.collection
material = bpy.data.materials.new("bare")


def crossings(tree, origin, direction):
    count = 0
    while True:
        hit, _normal, _index, _distance = tree.ray_cast(origin, direction)
        if hit is None:
            return count
        count += 1
        origin = hit + direction * 1e-4


def inward_faces(obj, skip=lambda face: False):
    """(inward, counted) faces of ``obj``, shell by shell; ``skip`` leaves out faces meant to face inward."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.faces.ensure_lookup_table()
    uv = bm.loops.layers.uv.active
    by_face = {}
    for tri in bm.calc_loop_triangles():
        by_face.setdefault(tri[0].face.index, []).append(tri)
    seen, inward, counted = set(), 0, 0
    for start in bm.faces:
        if start.index in seen:
            continue
        shell, stack = [], [start]
        seen.add(start.index)
        while stack:
            face = stack.pop()
            shell.append(face)
            for edge in face.edges:
                for other in edge.link_faces:
                    if other.index not in seen:
                        seen.add(other.index)
                        stack.append(other)
        tris = [tri for face in shell for tri in by_face.get(face.index, [])]
        tree = BVHTree.FromPolygons([v.co.copy() for v in bm.verts], [[loop.vert.index for loop in tri] for tri in tris])
        for tri in tris:
            a, b, c = (loop.vert.co for loop in tri)
            normal = (b - a).cross(c - a)
            if normal.length < 1e-8 or skip([loop[uv].uv for loop in tri] if uv else []):
                continue
            counted += 1
            normal.normalize()
            inward += crossings(tree, (a + b + c) / 3 + normal * 1e-4, normal) % 2
    bm.free()
    return inward, counted


failures = []


def check(name, obj, skip=lambda uvs: False):
    inward, counted = inward_faces(obj, skip)
    share = inward / max(1, counted)
    print(f"{name:32} inward {share:.3f} ({inward}/{counted})")
    if counted == 0 or share > LIMIT:
        failures.append(f"{name}: {inward} of {counted} faces point inward")
    bpy.data.objects.remove(obj)


# Old growth: the trees' bark (trunk, flanges, limbs, buttress roots), the ground roots and the mossy branches.
for piece, spec in old_growth["TREES"].items():
    branches, _clumps, angles, roots, burls = old_growth["grow_tree"](spec, mods, archive)
    for lod in (0, 1, 2, 3):
        check(f"{piece} lod{lod}", old_growth["tree_bark"](spec, branches, roots, angles, burls, lod, collection, material))
for lod in old_growth["TUBE_LODS"]:
    for piece in old_growth["ROOTS"]:
        objects, _ = old_growth["build_roots"](piece, lod, collection, material, None)
        check(f"{piece} lod{lod}", objects[0])
    objects, _ = old_growth["build_branches"](lod, collection, material)
    check(f"branches-mossy lod{lod}", objects[0])

# Deadwood: every piece; the hollow log's rotten inside is seen from within it, so it alone faces inward.
(r0x, r0y), (r1x, r1y) = deadwood["cell_uv"]("rotten", 0, 0), deadwood["cell_uv"]("rotten", 1, 1)
lo, hi = (min(r0x, r1x) - 1e-4, min(r0y, r1y) - 1e-4), (max(r0x, r1x) + 1e-4, max(r0y, r1y) + 1e-4)
in_rotten = lambda uvs: bool(uvs) and all(lo[0] <= u.x <= hi[0] and lo[1] <= u.y <= hi[1] for u in uvs)
for piece, spec in deadwood["PIECES"].items():
    for lod in deadwood["LODS"]:
        obj, _ = deadwood["build"](piece, lod, collection, {"trees": str(adapters / "greyhaven_trees.py")}, mat=material)
        check(f"{piece} lod{lod}", obj, in_rotten if spec.get("hollow") else lambda uvs: False)

if failures:
    print("\n".join(failures), file=sys.stderr)
    sys.exit(1)
