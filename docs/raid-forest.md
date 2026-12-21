# Raid Defense forest tiles

The `raid-forest` kit gives Raid Defense four looks for one 1 m forest cell, from fully stocked to cut down and growing back ([#133](https://github.com/moritzbrantner/asset-tooling/issues/133), consumer [raid-defense#37](https://github.com/moenarch-games/raid-defense/issues/37)). The owner decided on 2026-11-17 ([Atlas Decision 3.1.4](decisions/atlas.md#decision-314--raid-defense-forests-zoo-family-trees-in-a-four-stage-kit)):

- **Style:** the chunky, toy-style [`zoo-scenery`](zoo-scenery.md) tree family, adapted to Raid Defense's 1 m cells.
- **Kit:** one tile composition per stage, not a runtime composition of Zoo pieces.
- **Visual data only:** Raid Defense keeps each forest tile, its `stored_wood/wood_capacity`, depletion and regrowth. The game picks a stage from its own state. The kit has no stock, timer or randomness, and switching stages changes nothing in the simulation.

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-raid-forest.ts --out <directory>
```

[`scripts/build-raid-forest.ts`](../scripts/build-raid-forest.ts) runs `external.blender.script@1` once per stage. The recipe is [`adapters/blender/raid_forest.py`](../adapters/blender/raid_forest.py), with [`zoo_scenery.py`](../adapters/blender/zoo_scenery.py) as its declared Python input `zoo`. Each GLB is checked through `scene.import.gltf@2`. It writes:

- `<directory>/bundle/`: a `gltf-resources-v1` package with the `raid-forest-descriptor` attached to `forest.mesh/stocked`;
- `<directory>/raid-forest.tar` and `.sha256`: the packed package, published as the rolling release `raid-forest`;
- `<directory>/raid-forest.descriptor.json`, `export.ref.json` and `lineage.json`.

The build takes about fifteen seconds and needs no network, no LFS payloads and no GPU. A rebuild packs the same tar bytes. Snap Blender can only read and write under `$HOME`, so set `TMPDIR` to a directory there. The test is [`test/blender/kits/raid-forest.test.ts`](../test/blender/kits/raid-forest.test.ts).

## Stages

All four are `forest.mesh`, one variant per stage. The stage IDs are stable.

| Variant | Contents | Triangles | Visual W × D × H (m) |
| --- | --- | --- | --- |
| `stocked` | two round and two pine Zoo trees | 1,576 | 0.954 × 0.890 × 0.997 |
| `thinned` | the two back trees, two fresh stumps, six wood chips | 1,064 | 0.954 × 0.765 × 0.997 |
| `depleted` | four fresh stumps and the chips | 456 | 0.688 × 0.583 × 0.130 |
| `regrowing` | four weathered stumps and three saplings | 1,516 | 0.811 × 0.555 × 0.453 |

The numbers are from the build of 2026-12-21; the descriptor carries each build's measured values.

- **Trees and saplings** are the Zoo `tree.mesh` `round` and `pine` builders, scaled to 0.5–0.66 (saplings 0.26–0.3) and turned so the four don't look stamped. The back trees stand taller, so the front ones don't hide them from Raid Defense's overhead camera.
- **Stumps** stand exactly where the `stocked` trees stand, so a trunk never jumps when the stage changes. Each stump is its tree's trunk widened by 1.3, with a root flare and a leaning cut face: pale fresh wood on `thinned` and `depleted`, weathered grey-brown on `regrowing`.
- **Wood chips** are small pale slivers around the felled trees.

There is no ground plate: the tile shows the game's own terrain. A game that wants variety can turn a tile by a multiple of 90° from its stable tile ID; that stays cosmetic.

## Frame and descriptor

Metres, glTF right-handed, +Y up, front +Z, origin at the tile centre on the ground (y = 0). Every stage fits inside x, z ∈ [−0.5, 0.5]. Each stage is one mesh node `raid.forest.<stage>.mesh` under an empty `raid.forest.<stage>`.

The `raid-forest-descriptor-v1` lists each stage's `stage`, `key`, `variant`, triangles, materials, visual size, bounds and piece counts, plus `origin: "tile-ground-center"`, `collision: "none"` and `stateAuthority: "consumer"`. Grid occupancy and pathing belong to the game, so the tiles carry no collision.

## Materials and budget

The kit keeps the Zoo family's flat colours: factor-only, opaque, untextured materials named `zoo-trunk`, `zoo-leaf`, `zoo-leaf-light`, `zoo-pine`, `zoo-pine-light`, plus the kit's own `zoo-stump-cut` and `zoo-stump-cut-old`, added to the Zoo palette at build time. A Zoo-family game can share materials across both kits. That is more than the kit standard's one opaque material: it is the Zoo family's flat-colour style, which has no texture to pack an atlas into. A tile draws at most six materials.

`releases/raid-forest.json` sets the budget: 7 materials, no textures, 1 MB download, at most 2,000 triangles and 6 draws per tile. The whole tar is about 140 KB.

There are no LOD levels. The densest tile is 1,576 triangles, below the 2,000 small-prop guide, and the scaled Zoo lathes have too few segments to halve again without losing the chunky outline.

## Editing

The layout tables at the top of `raid_forest.py` hold every choice: `TREES` (spot, kind, scale, turn), `STUMPS`, `STUMP_WIDEN`, `CHIPS`, `SAPLINGS`, `THINNED_STANDING` and the two cut colours in `MATERIALS`. A change to the Zoo tree builders changes these tiles too, which is intended: the family stays shared.

`raid_forest.use_zoo(zoo_module_dict)` and then `raid_forest.build(stage, collection, location)` also run in a live Blender session, for example through the Blender MCP, to look at the stages or lay out a review grid.

## Consumer

Raid Defense adopts the release and captures its game-camera view in raid-defense#37; this kit doesn't change the game. Add that capture to [`docs/style-references`](style-references/README.md) with the release identifiers once it exists.
