# Woodland bushes

Dark woodland-edge shrubs for mmorpg ([#532](https://github.com/moritzbrantner/asset-tooling/issues/532)), built to the [kit standard](kit-standard.md). It is one habitat on purpose: plants from other habitats, such as ferns, belong in another area's set. It is a reproducible Blender recipe, [`adapters/blender/woodland_bushes.py`](../adapters/blender/woodland_bushes.py), in one rolling release, `woodland-bushes` (`woodland-bushes.kit.tar`). The R077 development workflow places these shrubs in a preview of Greyhaven. Placement in the live game remains separate. [MMORPG #1847](https://github.com/moenarch-games/mmorpg/pull/1847)

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-woodland-bushes.ts [--textures full|half] --out <directory>
```

[`scripts/build-woodland-bushes.ts`](../scripts/build-woodland-bushes.ts) runs the recipe once per piece, imports each GLB through `scene.import.gltf@2`, places it on its footprint, makes `lod1` and `lod2` with [`nature_lod.py`](../adapters/blender/nature_lod.py), encodes the atlas to KTX2 and packs the tar with `lineage.json`, `descriptor.json` and `export.ref.json`. It needs KTX-Software's `ktx` CLI, but no network, LFS payloads or GPU. Snap Blender reads and writes only under `$HOME`, so set `TMPDIR` there.

## Pieces

Metres, +Y up, right-handed, origin at the centre of the footprint on the ground. Each key is `woodland-bushes.kit.<kind>-<1|2>`; the two variants of a kind differ only in shape. The game scales and turns each placement.

| Kind | Width × depth × height (m) | Leaf | Fruit |
| --- | --- | --- | --- |
| `hazel` | 2.9 × 2.7 × 1.7 | broad | none |
| `holly` | 1.9 × 1.9 × 2.1 | spiked, darkest | red berries |
| `bramble` | 2.2 × 2.2 × 1.05 | small | dark red berries |
| `hawthorn` | 3.2 × 2.8 × 2.0 | small, lobed | white blossom |
| `juniper` | 1.4 × 1.4 × 2.4 | needles | none |
| `elder` | 2.6 × 2.6 × 2.1 | long, narrow | none |

Each piece has 660–760 triangles at full detail, with `lod1` at most half of that and `lod2` a 120-triangle opaque hull. Full detail ends at 60 m and `lod1` at 180 m, measured at the descriptor's 60° reference field of view, the same for every size of bush (`WOODLAND_BUSH_LOD_DISTANCES`). `lod2` ends at 240 m, where each bush's [octahedral impostor](impostors.md) takes over (#1060, variant `impostor`, 16 × 16 views of 16 px). The descriptor (the `woodland-bushes-descriptor` attachment on the first piece) has `lodSelection`, `impostorRule`, and per-piece `lods` and `impostor` (its layout), in the format of the [nature bundle](greyhaven-nature-bundle.md#levels-of-detail).

**Materials and textures:** one cut-out material, `Leaves_Bush_Woodland`, on a 1024 px KTX2 atlas, and one opaque untextured core, `Leaves_Core_Woodland`. The full kit costs 3 materials, 3.6 MiB of texture memory and a 3.1 MiB download; the twelve [impostors](impostors.md) (#1060, `Woodland_Bushes_Impostor`, a 256 px atlas each) are 2.25 MiB and 1.67 MiB of that, and the rest the 1.4 MB and 1.5 MB it was before them. The atlas is greyscale and every card's colour comes from `COLOR_0`. Its leaves are generated, because the catalog has only one broadleaf cluster and a fir sprig.

**Collision:** none. These are walk-through foliage, so every piece declares `collision: "none"` and the game decides whether any placement should block.

## Edit

Pass a JSON object with either or both growth settings. `seedOffset` is an integer from −10,000 to 10,000, with default 0. It changes each piece's seeded clump and foliage layout. `spreadMultiplier` ranges from 0.75 to 1.35, with default 1. It adjusts the horizontal extent when Blender builds each core and samples its foliage while retaining the authored height, palette and leaf atlas.

```sh
printf '%s\n' '{"seedOffset":19,"spreadMultiplier":1.24}' > shrub-edit.json
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-woodland-bushes.ts --growth-settings shrub-edit.json --out woodland-edit
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-woodland-bushes.ts --recipe woodland-edit/recipe.json --out woodland-replay
```

Every successful CLI build writes `recipe.json` with the effective seed and spread multiplier for each of the twelve pieces. The edited build also writes the normalized `growth-settings.json`. To replay, use the same producer revision, Blender version and texture mode as the original build. `lineage.json` records the Blender recipe source hashes and the SHA-256 of the canonicalized recipe JSON.

Sizes, leaf shapes, card counts and colours live in the Blender recipe's tables. The kit tests check default compatibility, geometry edits, deterministic recipe replay, frame, LODs and cost limit. The original review images use the 12 m, 0.42 rad pitch, 50° Greyhaven camera. [Woodland bush review images](../review/woodland-bushes/)
