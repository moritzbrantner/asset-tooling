# Procedural-materials kit

Thirteen opaque PBR materials from the seeded [procedural material generators](procedural-materials.md) ([#860](https://github.com/moritzbrantner/asset-tooling/issues/860)), in one rolling release, `procedural-materials` (`procedural-materials.tar`), for [render-engine#210](https://github.com/moritzbrantner/render-engine/issues/210)'s material showcase and benchmark ([#866](https://github.com/moritzbrantner/asset-tooling/issues/866)). Zoo wears the `1024` grass, sand and dirt on its habitat ground ([zoo#205](https://github.com/moenarch-games/zoo/issues/205)) and follows the release with Renovate (`consumers.json`). Existing releases are unchanged.

## Build

```sh
bun scripts/build-procedural-materials.ts [--textures full|half] --out <directory>
```

[`scripts/build-procedural-materials.ts`](../scripts/build-procedural-materials.ts) generates each preset at both sizes, builds a swatch, validates it through `scene.import.gltf@2` and encodes every map to KTX2 with **wrapped** mip filtering (`ktx create --mipmap-wrap wrap`), so the smaller levels still tile under a REPEAT sampler. It needs KTX-Software's `ktx` (`ASSET_TOOLING_KTX` or PATH). It does not need Blender, LFS payloads, a network or a GPU, and generating the thirteen presets at both sizes alone took 4.8 min on a loaded Ryzen 7 5700X (version 1's whole build of six took about a minute and a half). The CLI's summary prints each variant's download and texture memory (`variantCosts`). The output directory holds the tar with its `.sha256`, `export.ref.json`, `lineage.json` and `procedural-materials.descriptor.json`. CI publishes the release when the PR merges.

## Contents

| Key | Material | Family / pattern | Metres per tile |
| --- | --- | --- | --- |
| `procedural.stone.rock` | `stone.rock` | stone, rough cracked rock | 3 |
| `procedural.stone.cobble` | `stone.cobble` | stone, cobbles in earth | 2 |
| `procedural.wood.bark.oak` | `wood.bark.oak` | wood, furrowed oak bark | 1.5 |
| `procedural.wood.planks.oak` | `wood.planks.oak` | wood, oak planks | 2 |
| `procedural.cloth.linen` | `cloth.linen` | cloth, plain-woven linen | 0.5 |
| `procedural.cloth.wool` | `cloth.wool` | cloth, twill wool | 0.7 |
| `procedural.ground.grass` | `ground.grass` | ground, meadow grass over soil | 2 |
| `procedural.ground.dirt` | `ground.dirt` | ground, packed dirt with pebbles | 2 |
| `procedural.ground.mud` | `ground.mud` | ground, wet mud | 1.3 |
| `procedural.ground.moss` | `ground.moss` | ground, moss carpet | 1.5 |
| `procedural.ground.sand` | `ground.sand` | ground, flat sand | 1.5 |
| `procedural.ground.sand.rippled` | `ground.sand.rippled` | ground, wind-rippled sand | 1.5 |
| `procedural.ground.snow` | `ground.snow` | ground, wind-smoothed snow | 3 |

The presets are the shipped files in [`examples/procedural-materials/presets/`](../examples/procedural-materials/presets/), with only `size` overridden. The ground family joined in version 2 ([#952](https://github.com/moritzbrantner/asset-tooling/issues/952)), which also moved every preset to rust-kernels' hash-kernels v1, so the six earlier materials have new pixels of the same character ([review sheets](#review-sheets)); no material was renamed or removed.

- **Variants:** three texture-size variants per key. They share every identical map, and the bundle stores each map once.

  | Variant | Base colour, ORM | Normal | Download (13 materials) | GPU texture memory (13 materials) |
  | --- | --- | --- | --- | --- |
  | `default` | 2048 px | 1024 px (#681 cap) | 22.8 MiB | 156 MiB |
  | `2048-normal` | 2048 px | 2048 px | 48.4 MiB | 208 MiB |
  | `1024` | 1024 px | 1024 px | 14.6 MiB | 52 MiB |

  `default` follows the repository rule that UASTC normals stop at 1024 px (#681, `KTX2_MAX_EDGE`). `2048-normal` is a deliberate exception for this kit only (owner decision on #866), so render-engine can measure what full-size normals cost and what they show before anything is optimised. A 2048 px UASTC normal adds about 2 MB of download per material on average over the 1024 one. For `stone.rock` it is 3.3 MB against 1.0 MB. The generator takes slopes per tile, so the 1024 and 2048 normals have the same relief; the 2048 one only has finer detail. The download column counts a variant's distinct files on its own, and the memory column uses the cost report's estimate (a third more than the base level for mips, at one byte per texel once transcoded).
- **Swatch:** a flat quad on the XZ plane facing +Y, centred on the origin, two tiles (2 × `metresPerTile` m) a side, with `TEXCOORD_0` running 0..2. It has a tangent of +X and a white `COLOR_0` ([known traps](kit-standard.md#known-traps)). Metres, +Y up, no collision (it is a material sample, not a prop).
- **Material:** one opaque, single-sided metallic-roughness material per preset, named after the preset, with the same name in both variants. `metallicFactor` and `roughnessFactor` are 1. Every texture uses REPEAT and trilinear filtering.
- **Maps** (`src/ktx2-encodings.ts`):
  - base colour, sRGB ETC1S, with height in alpha (#951): `round(255 × (0.5 + 0.5 × h))` with h the generator's height normalised between its 1st and 99th percentile, as [greyhaven-terrain](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-terrain.md) ships it. The material stays `OPAQUE`, so only a renderer that blends by height reads it ([material sampling](material-sampling.md#height-in-base-colour-alpha)). The alpha slice added about 3.4 MiB to the six-material bundle's download (included in the variant table above).
  - normal, OpenGL (+Y) UASTC
  - ORM in the glTF `metallicRoughness` layout (R = 1 with no occlusion, G roughness, B metallic), linear ETC1S

  Cloth ships its coloured base colour, not the garment library's neutral shading.
- **Descriptor** (`procedural-materials-kit-descriptor-v1`): the `procedural-materials-descriptor` attachment on `procedural.stone.rock#default`, also next to the tar. It records the generator (name and version, not a hash of its source, so a generator edit that moves no shipped pixel keeps the release, #874), the variants (`size`, `normalSize`), the swatch and encoding conventions, the `ktx` version and, per material, the normalized preset and its SHA-256, `metresPerTile`, and each variant's canonical RGBA8 SHA-256 for every map. The canonical hashes don't depend on the machine; the KTX2 bytes depend on the recorded `ktx` version. Since #951 each material also declares its `class` and `sampling` (and a structured material its `layout`) for render-engine#263, and records `selfSimilarityTau`, `normalMeanSlope` per generated size and `heightPercentiles` per size: rock and every ground but rippled sand are `stochastic`, bark and rippled sand `directional` (hex with a 180° flip, 2-repeat cells), cobble and planks `structured` (no hex, with a Voronoi or course layout), linen and wool `periodic-weave`. Meadow grass ships with little lean (`lean` 0.1) because blades leaning one way tilt the mean normal past the tolerance (0.033 at 2048 px with 0.3). [Material sampling](material-sampling.md) describes the fields; `KIT_SAMPLING_OVERRIDES` in the build script overrides them per material.

**Cost** of the whole bundle: 13 materials, 1 draw call and 2 triangles per entry, and 78 KTX2 textures. That is 260 MiB of GPU texture memory if every texture were resident at once, and a 63.0 MiB download (a 66 MB tar). A consumer loads one variant at a time; the table above gives each one's cost. The budget in [`releases/procedural-materials.json`](../releases/procedural-materials.json) is 13 materials, 261 MiB of texture memory and a 66 MiB download (version 1, with six materials: 121 MiB and 30 MiB).

This is far above a scenery kit's cost, for two reasons. The kit is a benchmark library whose purpose is to measure these sizes, and `2048-normal` alone adds 52 MiB of memory and about 26 MiB of download. Its thirteen materials are also above the kit standard's limit of one opaque plus one cut-out material, because this is a material library, not batched scenery. There is no cut-out material.

## Edit

Change a preset in the playground ([procedural materials](procedural-materials.md#playground)) and save it to the presets folder, or edit `KIT_PRESETS` and `KIT_VARIANTS` (each with its `size` and `normalSize`) at the top of the build script. A changed map changes the pinned hashes in `test/procedural-materials-kit.test.ts` (1024 px) and `test/blender/procedural-materials/` (2048 px). A kernel change also bumps `PROCEDURAL_MATERIALS_VERSION`. render-engine pins the tar by SHA-256, so it adopts every rebuild deliberately.

The suite test (`BLENDER_TESTS=1`, with `ktx`) builds the kit and checks:
- the verified bundle and manifest, with `default.gltf` per key
- the descriptor pins (1024 and 2048 px, with both 2048 normals) and the KTX2 sizes per variant
- the budget
- that the shipped 1024 px mip chains and one 2048 px normal tile. The UASTC normals must match their rolled encode exactly. An ETC1S map must be the wrapped encode of its canonical map, and that map's codec-free wrapped chain must match its rolled chain exactly: ETC1S shares one codebook across the image, so two encodes differ a little everywhere and are no tiling evidence. Clamped chains fail the check.
- that a rebuild gives a byte-identical tar

## Review sheets

The review sheets in [`review/procedural-materials-kit/`](../review/procedural-materials-kit/) come from `bun scripts/procedural-materials-sheet.ts --out <sheet.jpg> --presets <ids>`: one row per material, in the order given, from the canonical 1024 px maps before KTX2. The cells are the base colour tiled 2 × 2, the same lit by its normal from the upper left, the normal, the roughness and the height alpha. [`before-v1.jpg`](../review/procedural-materials-kit/before-v1.jpg) (generator version 1, `fcb7a74`) and [`after-v2.jpg`](../review/procedural-materials-kit/after-v2.jpg) show the six earlier materials (rock, cobble, bark, planks, linen, wool); [`ground-v2.jpg`](../review/procedural-materials-kit/ground-v2.jpg) shows grass, dirt, mud, moss, sand, rippled sand and snow. The lit preset sheets are in [`review/procedural-materials/`](../review/procedural-materials/). None is a render-engine render.
