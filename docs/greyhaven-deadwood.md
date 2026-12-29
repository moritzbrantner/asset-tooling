# Greyhaven deadwood

Fallen wood for the floor of Greyhaven's woods and wetland edges ([#573](https://github.com/moritzbrantner/asset-tooling/issues/573)), built to the [kit standard](kit-standard.md): three logs, two stumps, an upturned root plate and two kinds of loose branches, made to lie under [`greyhaven-trees`](greyhaven-trees.md) and [`greyhaven-pines`](greyhaven-pines.md). It ships as one rolling release, `greyhaven-deadwood` (`greyhaven-deadwood.kit.tar`). worldgen and mmorpg read it; placement belongs to them.

Since [#1495](https://github.com/moritzbrantner/asset-tooling/issues/1495) it is built [high to low](kit-standard.md#high-to-low) from CC0 scans. The first version was a 16-sided tube with a painted cell: up close its bark read as scales, its moss as a stripe, and its branch stubs as prisms.

## Build

```sh
git lfs pull --include="assets/canonical/poly-haven.mossy-rock-diff-2k-jpg/**,assets/canonical/poly-haven.forrest-ground-01-diff-2k-jpg/**,assets/canonical/poly-haven.bark-brown-02-*/**,assets/canonical/poly-haven.pine-bark-*/**,assets/canonical/poly-haven.dead-tree-trunk-*/**,assets/canonical/poly-haven.dry-branches-medium-01-*/**"
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-greyhaven-deadwood.ts [--textures full|half] --out <directory>
```

[`scripts/build-greyhaven-deadwood.ts`](../scripts/build-greyhaven-deadwood.ts) holds only the kit's constants; the steps are the scanned rocks' ([`scripts/baked-rock-kit.ts`](../scripts/baked-rock-kit.ts)): one run of [`adapters/blender/greyhaven_deadwood.py`](../adapters/blender/greyhaven_deadwood.py) per piece, `lod1` and `lod2` from `nature_lod.py`, a last run that packs the atlas, then KTX2 and the bundle. It takes about five minutes on a quiet machine, on the CPU, and needs the `ktx` CLI but no network or GPU. Snap Blender reads and writes only under `$HOME`, so set `TMPDIR` there.

## Sources

All CC0, from [Poly Haven](https://polyhaven.com/license), catalogued with their hashes in `catalog/sources.json`:

| Source | Used for |
| --- | --- |
| [`dead_tree_trunk_02`](https://polyhaven.com/a/dead_tree_trunk_02), a scanned fallen trunk (Jenelle van Heerden, Rico Cilliers) | `log-oak` |
| [`dead_tree_trunk`](https://polyhaven.com/a/dead_tree_trunk), a scanned slim trunk (Rob Tuytel) | `log-pine` |
| [`dry_branches_medium_01`](https://polyhaven.com/a/dry_branches_medium_01), three scanned branches (Rico Cilliers) | `branch-pile`, `branches-scatter` |
| [`bark_brown_02`](https://polyhaven.com/a/bark_brown_02) (Rob Tuytel), [`pine_bark`](https://polyhaven.com/a/pine_bark) (Dimitrios Savva): colour, height, normals, roughness | the bark of the sculpted pieces |
| `mossy_rock`, `forrest_ground_01` | moss, the root plate's earth |

**Surveyed and not used.** Poly Haven's `tree_stump_01`, `tree_stump_02` and `root_cluster_01` are scanned with a mound of the ground they stood in, which would sit on worldgen's grass like a plinth. There is no free scan of a hollow log. Those pieces stay sculpted until one turns up.

## Pieces

Metres, +Y up, right-handed. Each key is `greyhaven-deadwood.kit.<piece>`. The game turns each placement about +Y and scales it about 0.85 to 1.2.

| Piece | Width × depth × height (m) | What it is | Triangles (LOD0 / lod1 / lod2) | Collision |
| --- | --- | --- | --- | --- |
| `log-oak` | 4.8 × 1.2 × 0.7 | the scanned trunk, turned to the pose it comes to rest in: bent, forked at one end, half its bark gone, moss along its back | 1,900 / 664 / 190 | `collisionMesh`, 120 triangles |
| `log-pine` | 5.6 × 0.5 × 0.5 | the slim scanned trunk, deeply fissured, splintered at one end | 1,700 / 594 / 170 | `collisionMesh`, 120 |
| `log-hollow` | 3.8 × 1.0 × 1.0 | a thick oak section rotted hollow, open at both torn ends, with two snapped branches | 1,959 / 685 / 194 | `collisionMesh`, 80 (solid: nothing walks inside) |
| `stump-oak` | 1.4 × 1.4 × 0.8 | a broad stump on five roots, its top torn into splinters | 1,800 / 630 / 180 | `collisionMesh`, 48 |
| `stump-pine` | 1.0 × 0.9 × 0.9 | a narrower stump in plated pine bark, with longer splinters | 1,500 / 524 / 150 | `collisionMesh`, 48 |
| `root-plate` | 2.1 × 3.6 × 2.2 | a fallen tree's upturned roots: broken earth on edge, some thirty roots over its faces and beyond its rim, the torn trunk stub | 2,600 / 910 / 260 | `collisionMesh`, 120 (the plate) |
| `branch-pile` | 2.5 × 2.7 × 0.7 | nineteen scanned branches heaped across each other | 1,931 / 675 / 188 | none (walk-through) |
| `branches-scatter` | 2.6 × 2.3 × 0.3 | eleven branches flat on the ground | 988 / 344 / 93 | none (walk-through) |

The six solid pieces also carry [`collisionPieces`](kit-standard.md#collision): convex solids on the wood as it is drawn, 21, 9, 16, 21, 8 and 48 of them in the table's order. The hollow log's hollow is filled, and twigs and roots thinner than 10 cm are left out.

The descriptor (the `greyhaven-deadwood-descriptor` attachment on the first piece) has the exact values.

**Origins.** Logs lie along X with the origin at the centre of their footprint on the ground, sunk 6 to 14 cm. Stumps stand on the origin with the root flare 0.25 m below it. The root plate stands across X with its foot on the origin, 0.25 m buried, and its trunk stub leaving towards +X: lay a log beyond the stub to finish the fallen tree. Branch piles and scatters centre on the origin.

**Levels of detail.** `lod1` and `lod2` are 35 % and 10 % of full detail in the same frame, on the same maps. Object-space normals keep the bark's relief on the 190-triangle log. Switch points are distances, 60 m and 180 m for a piece up to 1 m across, grown with the widest side up to four times (`scaledLodDistances`).

## How a piece is built

1. **The source**, up to a million triangles. A scanned trunk is read by `rock_scan.py`, graded to the kit's bark colour and turned to rest on the ground. A sculpted one (`tube`) is a 7 mm grid: the trunk's lumps and root flare (`greyhaven_trees.py`'s, so stumps match the standing trees), the bark's height map moving the surface up to 3 cm, long patches of bare silver wood where the bark came off, and ends torn into splinters with growth rings and cracks.
2. **Moss** is part of the source. `moss_field` lays it on what faces up, in patches; it stands 1 to 2 cm proud in small cushions, takes the moss scan's colour with a frayed edge, and flattens the bark's relief beneath it.
3. **The game mesh** is the source cut to its triangles. Scans and the root plate are first remeshed into one closed surface, because a raw scan's flakes fold over when they are cut. `unwrap` lays its UVs in charts of at most 1.2 m, so a five-metre log fills most of a square cell.
4. **The bake** is [`lod_bake.py`](../adapters/blender/lod_bake.py)'s: colour, object-space normals, roughness and occlusion, the last multiplied into the colour. Its rays start 3.5 cm out and reach 8 cm; rays measured over the whole piece went through its forks to the far side.

**Materials.** The six baked pieces share `Greyhaven_Deadwood` on one 2048 px atlas (the KTX2 pass halves its normal map to 1024 px). Its normals are in **object space**: the material says so in `extras.normalMapSpace`, and the levels carry no tangents. The branches are turned copies of the same three scans, which an object-space map cannot serve, so both pieces share `Greyhaven_Deadwood_Branches`: the scan's own maps at 512 px, tangent space, with tangents. The descriptor's `materials` states both. The kit costs 2 materials, 1 draw call a piece, 9.2 MB of texture memory and a 3.6 MB download (`budget` in [`releases/greyhaven-deadwood.json`](../releases/greyhaven-deadwood.json)); the first version was 1, 1, 2.7 MB and 0.9 MB.

## Edit

`CELLS` at the top of the recipe sets each piece's size, pose, moss, triangles and texels; the colours, `BARKS` and `MARGIN` stand beside it. To lay another scan, catalogue its five files (`bun scripts/promote-catalog-lfs-source.ts <id> --from <file>`), add it to `DEADWOOD_SCANS` and the recipe's `SCANS`, and give a piece `"kind": "scan"`. Another species' stump is a `BARKS` entry and a `tube`.

[`test/blender/greyhaven-deadwood/greyhaven-deadwood.test.ts`](../test/blender/greyhaven-deadwood/greyhaven-deadwood.test.ts) checks the bundle, both materials and their normal spaces, triangle limits, levels and distances, one connected surface per stump, closed outward-wound collision on solid pieces and convex pieces within 5 cm of the wood, none on the branches, the sources' licence and the cost limit.

Review images are in [`review/greyhaven-deadwood/`](../review/greyhaven-deadwood/): `logs.jpg`, `stumps.jpg`, `root-plate.jpg` and `branches.jpg` from about 3 m, `lods.jpg` with the oak log's three levels (full detail in front), rendered with Cycles on a plain ground; and `worldgen.jpg`, the oak log in worldgen before and after.

## What a consumer needs

- Load `greyhaven-deadwood.kit.tar` through the bundle importer and read each material's normal space as it states it. Add no tiling bark detail and no material moss: both are in the maps.
- Read the descriptor for each piece's `lods` and pick levels by distance; feed `collisionMesh` to the content build for the six solid pieces, or `collisionPieces` where a body runs and jumps against them, and nothing for the two walk-through ones.
- Place it: logs and stumps under broadleaf and pine canopy and along wetland edges, a root plate with a log beyond its stub, branch piles at trunk feet and clearings, scatter anywhere under trees. Sink pieces a few centimetres on slopes.
