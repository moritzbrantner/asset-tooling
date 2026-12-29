# Limestone rocks

Greyhaven's rock: low, level-bedded outcrops, a long ledge, square-edged fallen blocks and loose scree, built to the [kit standard](kit-standard.md) ([#536](https://github.com/moritzbrantner/asset-tooling/issues/536)). Rock kits come one per geology, the way the [Outpost](outpost-kit.md) and [sandstone](sandstone-kit.md) kits are separate house kits, so an area picks its own. It is a reproducible Blender recipe, [`adapters/blender/limestone_rocks.py`](../adapters/blender/limestone_rocks.py), in one rolling release, `limestone-rocks` (`limestone-rocks.kit.tar`). No game places it yet.

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-limestone-rocks.ts [--textures full|half] --out <directory>
```

[`scripts/build-limestone-rocks.ts`](../scripts/build-limestone-rocks.ts) runs the recipe once per piece, imports each GLB through `scene.import.gltf@2`, makes `lod1` and `lod2` with [`nature_lod.py`](../adapters/blender/nature_lod.py), packs the baked maps into one atlas and encodes it to KTX2. It takes about 5 minutes and needs KTX-Software's `ktx` CLI and the hydrated scans, but no network or GPU. Snap Blender reads and writes only under `$HOME`, so set `TMPDIR` there.

```sh
git lfs pull --include="assets/canonical/poly-haven.rock-face-03-*/**,assets/canonical/poly-haven.forrest-ground-01-diff-2k-jpg/**,assets/canonical/poly-haven.rocks-ground-02-diff-2k-jpg/**,assets/canonical/poly-haven.mossy-rock-diff-2k-jpg/**,assets/canonical/poly-haven.rock-moss-set-0*/**,assets/canonical/poly-haven.namaqualand-boulder-03-*/**"
```

The recipe reuses the sculpt, bake and atlas steps of [`cliff_outcrop.py`](../adapters/blender/cliff_outcrop.py), which it reads as a declared input and does not change. Its colours are the terrain's own CC0 Poly Haven scans (`rock_face_03`, `forrest_ground_01`, `rocks_ground_02`, `mossy_rock`), each divided by its mean and multiplied by mmorpg's ground palette, so a rock matches the ground around it. The atlas step packs the baked colour through Greyhaven's [stone grade](stone-grade.md) (`stone_grade.py`, the input `grade`, #1000).

**Outcrops and ledge from the graph steps ([#1239](https://github.com/moritzbrantner/asset-tooling/issues/1239)).** `outcrop-1`, `outcrop-2` and `ledge` run the same steps as a Studio graph: [Bedded Rock](geometry-nodes.md#bedded-rock) → Simplify Mesh → Bake Rock Surface → Levels of Detail → Check Levels, and Collision Mesh from the sculpt ([mesh operations](geometry-nodes.md#mesh-operations)). The first three steps and their settings are the kit's saved graph ([Edit](#edit)); the levels, their check and the hull follow from `LIMESTONE_LOD_CHAIN` and the graph's lean, bury and triangles. The recipe then packs their maps into the atlas with the other pieces'. The recipe's own sculpt (`bedded_arrays`) stays for the wolf den and as the reference `rock-surface.test.ts` compares the bake with. [Before and after in Worldgen](../review/limestone-rocks/graph-steps/worldgen-outcrop-1-old-left-new-right.jpg), and [the other two pieces](../review/limestone-rocks/graph-steps/worldgen-outcrop-2-ledge-old-left-new-right.jpg).

**Blocks and scree from CC0 scans ([#1139](https://github.com/moritzbrantner/asset-tooling/issues/1139), [rock scans](rock-scans.md)).** The blocks are single Poly Haven scans (`namaqualand_boulder_03`, two of the `rock_moss_set_01` rocks) and the scree is the moss sets' scanned stones where the procedural scree put its own, through the scan steps of [`rock_scan.py`](../adapters/blender/rock_scan.py) (the input `scan`). Each is fitted to the bounds it shipped with, so its footprint, height and bury are unchanged. The scans' colour is divided by its mean and multiplied by mmorpg's rock palette, and their moss is not baked. The outcrops and the ledge stay sculpted: scanned slabs laid in courses read as heaps of plates. Every piece carries a moss mask in `COLOR_0`'s alpha and the descriptor's `surfaceDetail` (the `stone-rough` detail normal and Greyhaven moss) for render-engine's material moss (worldgen#212); the outcrops' and ledge's maps still carry their sculpt's moss.

## Pieces

Metres, +Y up, right-handed, origin on the ground at the centre of the footprint. Each key is `limestone-rocks.kit.<piece>`. The footprint includes the rubble at the foot.

| Piece | Footprint × height (m) | Triangles (LOD0 / lod1 / lod2 / lod3) | Collision |
| --- | --- | --- | --- |
| `outcrop-1` | 12.1 × 7.8 × 4.5 | 1,999 / 958 / 468 / 229 | `collisionMesh` |
| `outcrop-2` | 8.6 × 5.9 × 3.2 | 1,799 / 862 / 422 / 205 | `collisionMesh` |
| `ledge` | 12.0 × 5.8 × 1.8 | 1,799 / 862 / 421 / 205 | `collisionMesh` |
| `block-1` | 5.1 × 4.2 × 2.3 | 2,200 / 770 / 220 | `collisionMesh` |
| `block-2` | 3.1 × 2.9 × 1.5 | 1,500 / 524 / 150 | `collisionMesh` |
| `block-3` | 2.6 × 2.2 × 1.0 | 900 / 314 / 90 | `collisionMesh` |
| `scree-1` | 7.1 × 4.6 × 0.3 | 1,796 / 624 / 262 | none |
| `scree-2` | 4.3 × 2.9 × 0.2 | 1,096 / 378 / 189 | none |

- **Rocks** run below ground by `bury`, so they meet uneven terrain, and blend through gravel to grass at the foot. `collisionMesh` is a closed outward-wound mesh of 120 triangles that leaves the soft apron out, so a character can walk onto it: from the sculpt for the outcrops and the ledge, from the scan remeshed and decimated for the blocks (`rock_scan.py`'s `collision_mesh`).
- **[`collisionPieces`](kit-standard.md#collision)** are convex solids on the rock as it is drawn, apron and loose stones included: 91 on `outcrop-1`, 40 on `outcrop-2`, 42 on the ledge, 27, 15 and 3 on the blocks. `convexPieces` in `build-limestone-rocks.ts` sets how finely each is cut.
- **Scree** is loose stones with nothing between them, so it lies on any terrain with no edge to hide. It's walk-on and declares `collision: "none"`.
- **Levels** end at 60 m and 180 m at the descriptor's 60° reference field of view (`LIMESTONE_LOD_DISTANCES`). The descriptor (the `limestone-rocks-descriptor` attachment on the first piece) has `lodSelection` and per-piece `lods`, in the format of the [nature bundle](greyhaven-nature-bundle.md#levels-of-detail).
- **Budget and chain (#1000).** The outcrops and the ledge stay within the art direction's rock budget of 2,000 triangles at LOD0: the bake carries the sculpt's strata and cracks into the normal map, and the cut keeps every loose stone of the rubble at 16 triangles (Part Triangles), so the foot stays. Their collision meshes come from the sculpt. They also ship `lod3` and the [kit LOD policy's](levels-of-detail.md#kit-lod-policy) measured `lodChain` (`LIMESTONE_LOD_CHAIN`: 48, 23.5 and 11.5 % of LOD0, ending at 60, 180 and 300 m, silhouettes 0.91 to 0.99) beside `lodPolicy`. The blocks and scree keep their two levels, because their small stones lose too much silhouette below lod2. outcrop-1 is 0.85 m wider than before: the old cut dropped a 30 cm stone at its foot.

**Materials and textures:** one opaque material, `limestone-rock`, on a 2048 px KTX2 atlas (colour, normal and a half-size roughness). Each piece's cell keeps a gutter. The kit costs 1 material, 12 MB of texture memory and a 7 MB download.

Every solid piece also declares `mossSites`, where the moss kit's `top-cap` lies on it ([moss](moss.md#where-the-hosts-take-moss-and-ivy-1135)).

## Edit

**The outcrops and the ledge are a graph ([#1308](https://github.com/moritzbrantner/asset-tooling/issues/1308)).** [`adapters/blender/limestone-rocks.workflow.json`](../adapters/blender/limestone-rocks.workflow.json) is their only definition: seeds, sizes, lean, taper, bury, triangles and map sizes. To change one:

1. Open the file in [ProcGen Studio](https://github.com/moritzbrantner/procgen-studio)'s Geometry project (`--workflow <file>`), change the settings and run it.
2. Save the graph over the file, and open a pull request with it.
3. The merge builds the kit from the graph and publishes it as `limestone-rocks`, like any other source of the kit. `gh workflow run publish-releases.yml -f release=limestone-rocks` builds and publishes it again from `main`.

- **What the build runs:** the nodes `<piece>-baked` for `outcrop-1`, `outcrop-2` and `ledge`, with every node they read ([a saved graph](geometry-nodes.md#a-saved-graph)). A node added on the way runs too. Keep the IDs `<piece>`, `<piece>-simplified` and `<piece>-baked`: the kit takes the hull from the first and the layered trial's masks from the second.
- **Pack Atlas and Grade Stone** are for looking at the three pieces together in Studio. The kit packs and grades them with its scanned pieces, so changing those two nodes doesn't change the kit.
- A long thin rock needs a coarser `detail`, or the cut collapses its body.
- For another size or triangle count, also change `SHIPPED_FOOTPRINTS` and `SCULPTED` in the test below, and `OUTCROP_FITS` in the build script (the descriptor's `fit`).

The scanned pieces' tables are at the top of the recipe, their scans and members in `SCANNED` and `BOUNDS`. `test/blender/limestone-rocks/limestone-rocks.test.ts` checks the bundle, footprints, scans, volumes, collision, LODs, moss mask and cost limit. Review images are in [`review/limestone-rocks/`](../review/limestone-rocks/), from the 12 m, 0.42 rad pitch, 50° Greyhaven camera.

## Layered surface trial

[#567](https://github.com/moritzbrantner/asset-tooling/issues/567) asks whether nature and stone kits should keep shipping baked atlases, or geometry and masks over a shared material library that the game blends. `--surface layered` builds the second kind from the same recipe; `--surface baked`, the default, is the published kit and its bytes don't change.

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-limestone-rocks.ts --surface layered --out <directory>
```

- **Pieces:** the baked kit's meshes and LODs. [`limestone_rock_surface.py`](../adapters/blender/limestone_rock_surface.py) rebuilds each game mesh without the bake and keeps the sculpt's masks (the outcrops and the ledge take theirs from the reduced mesh of their steps), which move onto every level by nearest vertex as the `_SURFACE_MASK` vertex attribute: R soil, G moss, B grass, A cavity. The pieces lose their UVs, tangents and baked maps and share one untextured material, `limestone-rock-layered`.
- **Library:** one more bundle entry, `limestone-rocks.kit.surface-library`, with three tileable 1024 px materials graded to mmorpg's palette: `surface.limestone` (colour and a normal map from the height scan), `surface.moss` and `surface.soil`. Every layered kit would share it.
- **Weathering:** light, medium and heavy are thresholds on the moss mask and a cavity strength (`SURFACE_WEATHERING` in [`scripts/baked-rock-kit.ts`](../scripts/baked-rock-kit.ts)), in the descriptor's `surface` block with the blend order. No extra textures.
- **No release.** The trial publishes nothing; the game would need its own blend shader (mmorpg / 3d-lab) before it could use the layered kit.

### Measured

`bun scripts/measure-surface-trial.ts --baked <tar> --layered <tar>` puts both kits on a Greyhaven-like scatter of 258 rocks, renders each surface from the 12 m, 0.42 rad, 50° game camera and two wider ones, and writes [`review/limestone-rocks/surface-trial/`](../review/limestone-rocks/surface-trial/). The Pages site shows those results at `compare/limestone-surface/`, and the live scene when it's built with `ASSET_TOOLING_LIMESTONE_BAKED_TAR` and `ASSET_TOOLING_LIMESTONE_LAYERED_TAR`. The layered kit uses a reference triplanar blend written for that page, not the game's shader. Measured on 2026-11-10 in headless Chromium on the RTX 3060 Ti through ANGLE/Vulkan:

| | Baked | Layered |
| --- | --- | --- |
| Release tar | 7.06 MB | 2.83 MB, of which 1.70 MB is the shared library |
| Texture files | 4.52 MB, 3 textures | 1.70 MB, 4 textures, shared by every layered kit |
| Texture GPU memory | 12.0 MB (about 8 MB since #681 caps its normal map at 1024 px) | 5.33 MB, shared |
| Geometry files | 2.38 MB | 1.01 MB (no UVs or tangents) |
| Materials | 1 | 1; the blend binds the library's textures |
| Draw calls, game camera | 25 | 25 |
| Frame time, game camera | 0.32 ms | 0.24 ms (light, medium and heavy alike) |

Frame time is the median of 5 runs of 240 frames rendered back to back without vsync, rocks and ground only, no shadows: both are far inside the 16.7 ms of 60 FPS, so on this scene the choice is about memory and files, not frame time.

The cost diverges with the number of kits. Ten baked stone kits at 12 MB each take 120 MB of texture memory, and 360 MB with a light, medium and heavy atlas each. Ten layered kits take the 5.3 MB library once, plus their meshes, and weathering costs nothing.

What the layered kit loses is the sculpt's baked normal detail: the strata ledges and cracks read flatter, and the cavity mask, sampled per vertex, tens of centimetres apart, darkens in soft blotches instead of crisp cracks. Weathering thresholds only grow and shrink the moss on upward faces, because that's all the masks encode; at the game camera light and heavy differ modestly.

**Recommendation:** per kit. Scatter-scale natural stone (rocks, scree, cliffs, river stones) goes layered, since that's where the kit count grows with the continent and the look holds at gameplay distance. Hero and modular pieces seen close up (monuments, buildings) stay baked. A layered rock kit that needs its strata back could keep one small per-piece normal map without changing the rest. The owner accepted this on 2026-11-11 (#567), and [`kit-standard.md`](kit-standard.md#baked-or-layered-surfaces) records it.
