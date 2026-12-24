"""From under an ancient tree the crown reads as leaves and branches with sky between them, not the dark crown core (#1114),
and from beside it the crown keeps its fullness.

Rays are cast from the review cameras: under each tree at head height (1.7 m), 3 and 5 m from the trunk at eight
headings, looking up 35 to 50 degrees towards the trunk across a 50 degree spread; and beside it, at head height 1.6
crown heights away at the same headings, across the crown. Each ray stops at the first thing that is drawn there: a
front face of the opaque bark or core (their material culls back faces), or a card texel the 0.5 cut-out keeps. The
cut-out reads the foliage atlas itself. Below, the share of the crown's rays (those the trunk and limbs leave)
stopped by the core must stay under ``CORE_BELOW``;
beside, the share stopped by anything (cards, core or bark) among the rays that reach the crown's outline must stay
over ``FULL_SIDE``. Levels 0 and 1, the ones a player stands under; the far levels are a closed hull seen from afar.

Builds the trees in Blender from the recipe's own builders, without the bark atlas (a bare material stands in)."""
import math
import os
import runpy
import sys
from pathlib import Path

import bpy
import numpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

adapters = Path(__file__).resolve().parents[3] / "adapters" / "blender"
old_growth = runpy.run_path(str(adapters / "greyhaven_old_growth.py"))
inputs = {"trees": "greyhaven_trees.py", "pines": "greyhaven_pines.py", "deadwood": "greyhaven_deadwood.py", "moss": "moss.py",
          "bushes": "woodland_bushes.py", "lod": "nature_lod.py", "mtree": "mtree_tree.py"}
# The trees grow with MTree, from the archive scripts/install-mtree.ts put there.
archive = os.environ.get("ASSET_TOOLING_MTREE_ARCHIVE") or next(map(str, adapters.parents[1].glob(".artifacts/toolchain/mtree/*/*.zip")))
mods = old_growth["load_mods"]({name: str(adapters / file) for name, file in inputs.items()})
CORE_BELOW = 0.05  # the most of the crown seen from under it that the core may fill
FULL_SIDE = 0.75  # the least of the crown's outline from beside it that stays covered (0.85 to 0.95 with the closed core)
EYE = 1.7
collection = bpy.context.scene.collection
bark_mat = bpy.data.materials.new("bare")
image, means = old_growth["foliage_atlas"](mods)
leaf_mat = old_growth["foliage_material"](image)
width, height = image.size
alpha = numpy.empty(width * height * 4, dtype=numpy.float32)
image.pixels.foreach_get(alpha)
alpha = alpha.reshape(height, width, 4)[:, :, 3]


def triangles_of(obj):
    """(BVH, per-triangle corner UVs) of ``obj`` in world space."""
    mesh = obj.data
    mesh.calc_loop_triangles()
    uv = mesh.uv_layers.active.data if mesh.uv_layers.active else None
    verts = [obj.matrix_world @ v.co for v in mesh.vertices]
    tris = [tuple(t.vertices) for t in mesh.loop_triangles]
    uvs = [tuple(Vector(uv[li].uv) for li in t.loops) if uv else None for t in mesh.loop_triangles]
    return BVHTree.FromPolygons(verts, tris), verts, tris, uvs


def first_hit(layers, origin, direction, far=200.0):
    """The name of the first layer drawn along the ray, or None (sky)."""
    start = origin.copy()
    travelled = 0.0
    while travelled < far:
        best = None
        for name, (bvh, verts, tris, uvs, culled) in layers.items():
            hit, normal, index, distance = bvh.ray_cast(start, direction, far - travelled)
            if hit is not None and (best is None or distance < best[3]):
                best = (name, hit, index, distance, normal)
        if best is None:
            return None
        name, hit, index, distance, normal = best
        bvh, verts, tris, uvs, culled = layers[name]
        a, b, c = (verts[i] for i in tris[index])
        face = (b - a).cross(c - a)
        drawn = True
        if culled:
            drawn = face.dot(direction) < 0
        else:
            # Barycentric UV of the hit on the card, then the atlas texel's alpha against the 0.5 cut-out.
            total = face.length
            wa = (b - hit).cross(c - hit).length / total
            wb = (c - hit).cross(a - hit).length / total
            ua, ub, uc = uvs[index]
            uv = ua * wa + ub * wb + uc * (1 - wa - wb)
            x = min(width - 1, max(0, int(uv.x * width)))
            y = min(height - 1, max(0, int(uv.y * height)))
            drawn = alpha[y, x] >= 0.5
        if drawn:
            return name
        travelled += distance + 1e-4
        start = hit + direction * 1e-4
    return None


def view(heading, pitch, du, dv):
    """A unit direction ``du``, ``dv`` radians off a view along ``heading`` (around +Z), pitched up ``pitch``."""
    forward = Vector((math.cos(heading) * math.cos(pitch), math.sin(heading) * math.cos(pitch), math.sin(pitch)))
    right = Vector((math.sin(heading), -math.cos(heading), 0.0))
    up = right.cross(forward)
    return (forward + right * math.tan(du) + up * math.tan(dv)).normalized()


failures = []
for piece, spec in old_growth["TREES"].items():
    for lod in (0, 1):
        for obj in list(collection.objects):
            bpy.data.objects.remove(obj)
        objects, _obs = old_growth["build_tree"](piece, lod, collection, mods, archive, (bark_mat, leaf_mat), means)
        layers = {}
        for obj in objects:
            name = {"crown_core": "core", "crown_leaves": "cards"}.get(obj.name.split(".")[0], "bark")
            layers[name] = (*triangles_of(obj), name != "cards")
        # Below: 2 distances x 8 headings x a 9 x 9 grid over the camera's view.
        counts = {}
        for distance in (3.0, 5.0):
            for k in range(8):
                around = k * math.tau / 8
                eye = Vector((math.cos(around) * distance, math.sin(around) * distance, EYE))
                for pitch in (math.radians(35), math.radians(42.5), math.radians(50)):
                    for i in range(-4, 5):
                        for j in range(-2, 3):
                            d = view(around + math.pi, pitch, math.radians(25) * i / 4, math.radians(12) * j / 2)
                            hit = first_hit(layers, eye, d)
                            counts[hit] = counts.get(hit, 0) + 1
        rays = sum(counts.values())
        below = {name: counts.get(name, 0) / rays for name in ("core", "cards", "bark", None)}
        crown_rays = rays - counts.get("bark", 0)  # the crown's part of the view: what the trunk and limbs leave
        below["share"] = counts.get("core", 0) / max(1, crown_rays)
        # Beside: the crown's outline is where a ray hits the crown's bounding volume of cards; count what stops it.
        cards = [c for c in layers["cards"][1]]
        top = max(v.z for v in cards)
        low = min(v.z for v in cards)
        reach = max(Vector((v.x, v.y)).length for v in cards)
        away = 1.6 * top
        hit_rays, covered = 0, 0
        outline = BVHTree.FromPolygons(layers["cards"][1], layers["cards"][2])
        for k in range(8):
            around = k * math.tau / 8 + math.pi / 8
            eye = Vector((math.cos(around) * away, math.sin(around) * away, EYE))
            for i in range(-12, 13):
                for j in range(0, 25):
                    target = Vector((math.sin(around) * reach * i / 12, -math.cos(around) * reach * i / 12, low + (top - low) * j / 24))
                    d = (target - eye).normalized()
                    # Only rays through the crown's own cards count (the outline), whatever stops them.
                    if outline.ray_cast(eye, d)[0] is None:
                        continue
                    hit_rays += 1
                    covered += first_hit(layers, eye, d) is not None
        full = covered / max(1, hit_rays)
        print(f"{piece:14} lod{lod}  below: core share {below['share']:.3f} (core {below['core']:.3f} cards {below['cards']:.3f}"
              f" bark {below['bark']:.3f} sky {below[None]:.3f})   beside: covered {full:.3f} of {hit_rays}")
        if below["share"] > CORE_BELOW:
            failures.append(f"{piece} lod{lod}: the core fills {below['share']:.1%} of the crown seen from under it (limit {CORE_BELOW:.0%})")
        if full < FULL_SIDE:
            failures.append(f"{piece} lod{lod}: beside the tree {full:.1%} of the crown's outline is covered (at least {FULL_SIDE:.0%})")

if failures:
    print("\n".join(failures), file=sys.stderr)
    sys.exit(1)
