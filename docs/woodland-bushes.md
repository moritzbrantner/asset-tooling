# Woodland bushes

Dark woodland-edge shrubs ([#532](https://github.com/moritzbrantner/asset-tooling/issues/532), regrown with MTree in [#1494](https://github.com/moritzbrantner/asset-tooling/issues/1494) to stand beside the [Greyhaven trees](greyhaven-trees.md)), built to the [kit standard](kit-standard.md). It is one habitat on purpose: plants from other habitats, such as ferns, belong in another area's set. It is a reproducible Blender recipe, [`adapters/blender/woodland_bushes.py`](../adapters/blender/woodland_bushes.py), in one rolling release, `woodland-bushes` (`woodland-bushes.kit.tar`).

## Build

```sh
bun scripts/install-mtree.ts   # once: the pinned MTree archive
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-woodland-bushes.ts [--textures full|half] --out <directory>
```

[`scripts/build-woodland-bushes.ts`](../scripts/build-woodland-bushes.ts) runs the recipe once per piece and level, imports each GLB through `scene.import.gltf@2`, bakes the impostors, encodes the textures to KTX2 and packs the tar with `lineage.json`, `descriptor.json` and `export.ref.json`. It needs KTX-Software's `ktx` CLI, the [MTree archive](mtree.md#the-pin) and the two hydrated Quaternius bark payloads (`git lfs pull --include="assets/canonical/quaternius.stylized-nature-megakit-standard.bark-normaltree-*/**"`), but no network or GPU. Snap Blender reads and writes only under `$HOME`, so set `TMPDIR` there.

## How a bush is grown

The recipe adds no generator: its declared inputs are the tree kits' own recipes, unchanged, and it feeds them a shrub.

- **Wood.** MTree grows a stool a hand high whose first branch level is the stems (six to thirteen by kind), then branches and twigs, through `greyhaven_trees.py`'s `skeleton`. Each stem is a tube, scaled so that the bush with its leaves has the kind's size.
- **Leaves.** Folded twig cards on the shoots (`place_cards`, `spread_sprays`), from two painted cells per kind (`paint_twig`) with leaves at their true size, midrib, veins and a normal map. A cell spans 0.4 to 0.54 m, the size of its cards, so a leaf has about four times the pixels it had on the old 1 m cards.
- **Light.** Each card corner's colour runs from the kind's shade to its sun colour by the light that reaches it through the bush and off the ground (`crown_occlusion`), so the inside is darker than the outside.
- **Berries and blossom.** `village_orchard.py`'s fruit cards, with cells of 9 mm holly berries, 18 mm blackberries and 15 mm hawthorn flowers.

## Pieces

Metres, +Y up, right-handed, origin at the centre of the footprint on the ground. Each key is `woodland-bushes.kit.<kind>-<1|2>`; the two variants of a kind differ only in shape. The game scales and turns each placement.

| Kind | Width × depth × height (m) | Habit | Leaf | Fruit |
| --- | --- | --- | --- | --- |
| `hazel` | 2.9 × 2.7 × 1.7 | many rods fanning from a coppiced stool | round, pointed, 9 cm | none |
| `holly` | 1.9 × 1.9 × 2.1 | a dense, upright pyramid | spined, 5.5 cm, darkest | red berries |
| `bramble` | 2.2 × 2.2 × 1.05 | canes arching to the ground | five leaflets of 5 cm | red to black berries |
| `hawthorn` | 3.2 × 2.8 × 2.0 | crooked and twiggy, wider than high | deeply lobed, 3.5 cm | white blossom |
| `juniper` | 1.4 × 1.4 × 2.4 | a narrow cone of ascending sprays | needles | none |
| `elder` | 2.6 × 2.6 × 2.1 | a few thick, arching stems | feathered, leaflets of 8 cm | none |

## Levels, wind and cost

| Level | Triangles | Until (60° reference field of view) | What it is |
| --- | --- | --- | --- |
| `default` | 2,074–2,836 | 60 m | wood down to the twigs, about 340–520 cards, the fruit with them |
| `lod1` | 741–1,078 | 180 m | 40 % of the cards, grown to keep the cover, on the thicker wood |
| `lod2` | 294–320 | 240 m | 56 large cards over a dark 90-triangle core, so the outline stays ragged |
| `impostor` | 8 | | an [octahedral impostor](impostors.md) (#1060), 16 × 16 views of 16 px |

The distances are the same for every size of bush (`WOODLAND_BUSH_LOD_DISTANCES`). The descriptor (the `woodland-bushes-descriptor` attachment on the first piece) has `lodSelection`, `impostorRule`, and per-piece `lods`, `crown`, `growth` and `impostor` (its layout), in the format of the [nature bundle](greyhaven-nature-bundle.md#levels-of-detail).

**Wind.** Every vertex carries `_WIND`, as the trees do: x the branch weight (0 at the foot, 1 at the outermost tips), y the leaf flutter (1 on cards, 0 on wood and the far core), z a phase, one per stem with its twigs close to it, so the stems move against each other. render-engine reads it as `WindWeights::Attribute`; without it a bush fell back to weights by height and bobbed as one piece. The impostor's weights are 0.

**Crown.** Every piece declares `crown`, the ellipsoid round its cards, for runtime crown-volume shading.

**Materials and textures:** the cut-out material `Leaves_Bush_Woodland` on a 1024 px twig atlas, and the opaque `Leaves_Core_Woodland` on a 512 px bark atlas, each with a normal map. The opaque material keeps the name of the leaf core it held before #1494: it is the wood, and at `lod2` the core. Both atlases are greyscale, and the colour comes from `COLOR_0`. The bark is the catalogued CC0 Quaternius one, as on the trees; the leaves are painted. The kit costs 3 materials, 5.6 MiB of texture memory and a 6.5 MiB download; the twelve impostors (`Woodland_Bushes_Impostor`, a 256 px atlas each) are 2.25 MiB of the memory.

**Collision:** none. These are walk-through foliage, so every piece declares `collision: "none"` and the game decides whether any placement should block.

## Edit

Pass a JSON object with either or both growth settings. `seedOffset` is an integer from −10,000 to 10,000, with default 0. It changes each piece's seeded wood and foliage. `spreadMultiplier` ranges from 0.75 to 1.35, with default 1. It adjusts the horizontal extent the wood is grown to; the height, palette, leaf size and atlas stay.

```sh
printf '%s\n' '{"seedOffset":19,"spreadMultiplier":1.24}' > shrub-edit.json
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-woodland-bushes.ts --growth-settings shrub-edit.json --out woodland-edit
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-woodland-bushes.ts --recipe woodland-edit/recipe.json --out woodland-replay
```

Every successful CLI build writes `recipe.json` with the effective seed and spread multiplier for each of the twelve pieces. The edited build also writes the normalized `growth-settings.json`. To replay, use the same producer revision, Blender version and texture mode as the original build. `lineage.json` records the Blender recipe source hashes and the SHA-256 of the canonicalized recipe JSON.

Sizes, habits, leaf shapes, card counts and colours live in the tables at the top of the Blender recipe. The kit tests check default compatibility, geometry edits, deterministic recipe replay, wind weights, crown, frame, LODs and cost limit.

[`scripts/review-woodland-bushes.py`](../scripts/review-woodland-bushes.py) renders a build beside a tree of the trees kit, on the CPU: every bush from eye level at 2.5 m, the 12 m, 0.42 rad pitch, 50° Greyhaven camera, the whole kit and its levels. [Woodland bush review images](../review/woodland-bushes/)
