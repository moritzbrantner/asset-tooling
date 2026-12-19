# Material class and sampling policy

Kits declare, per material, how a renderer may sample it without visible repetition ([#951](https://github.com/moritzbrantner/asset-tooling/issues/951)). render-engine's optional non-repetitive sampling mode ([render-engine#263](https://github.com/moritzbrantner/render-engine/issues/263): hex tiling, world-space mapping, macro variation) reads these fields. Whether a material can use that mode depends on the material, and only the recipe knows. The measurements behind the classes and defaults are in the research report [shader-lab#42](https://github.com/moritzbrantner/shader-lab/pull/42) (`docs/experiments/non-repetitive-generation.md`). [`src/material-sampling.ts`](../src/material-sampling.ts) holds the types, the defaults, the check and the exemplar measurements.

The declaration is metadata. A renderer that ignores it draws the kit exactly as before.

## Fields

Each material entry of a kit descriptor (`layers[]` in `greyhaven-terrain-descriptor-v1`, `materials[]` in `procedural-materials-kit-descriptor-v1`) carries:

| Field | Values | Meaning |
| --- | --- | --- |
| `class` | `stochastic`, `directional`, `structured`, `periodic-weave` | Which sampler suits the material (below). |
| `sampling.stochastic` | `hex`, `none` | `hex`: hex tiling may blend random offsets of the texture. `none`: the texture stays a plain repeat. render-engine `Stochastic::{Hex, None}`. |
| `sampling.rotation` | `free`, `flip`, `none` | Rotation per hex cell: any angle, 0° or 180°, or none. render-engine `Hex.rotation`. |
| `sampling.latticeScaleRepeats` | > 0 | The hex lattice scale in texture repeats (1 gives hexagons about 0.58 repeats across). render-engine `Hex.scale`. |
| `sampling.weight` | `height`, `luminance` | What hex blending is weighted by. `height` means base-colour alpha holds height (below). render-engine `Hex.weight` (`HeightAlpha`, `Luminance`). |
| `sampling.macroMetres` | > 0 | Wavelength of the macro variation in metres. render-engine `Macro::Noise.scale_m`. |
| `sampling.macroStrength` | 0..1 | Its strength (0.18 = ±18 %). render-engine `Macro::Noise.strength`. |
| `layout` | structured only | The element layout a later cell-layout sampler needs: `bond` (`voronoi` cells or `courses` of elements along `rowAxis` with `jointOffset` per row), `elementsPerTile` [u, v] in one texture repeat and their mean `elementMetres` [u, v]. |
| `selfSimilarityTau` | 0..1 | The exemplar's internal self-similarity τ ([below](#self-similarity)). |

The descriptor's top-level `sampling` names this page and its reader. The `encoding` object documents `heightAlpha` and how τ was measured.

## Classes and their defaults

| Class | Examples | `stochastic` | `rotation` | `latticeScaleRepeats` | `macroStrength` |
| --- | --- | --- | --- | --- | --- |
| `stochastic` | grass, dirt, mud, gravel, sand, moss, snow, rock, plaster, leather | `hex` | `free` | 1 | 0.18 |
| `directional` | bark, wood grain, brushed metal, slate beds, rippled sand | `hex` | `flip` | 2 (larger cells along the grain) | 0.18 |
| `structured` | cobble, planks, bricks, roof tiles | `none` (never blend across elements) | `none` | 1 (unused) | 0.18 |
| `periodic-weave` | linen, wool | `none` (the weave stays periodic) | `none` | 1 (unused) | 0 |

Every class takes `weight: height` when the kit ships height in alpha (both kits here do), otherwise `luminance`, and `macroMetres` 9 (render-engine#263's 9 m at ±18 %).

The defaults follow the measurements:
- Hex tiling cuts cobble stones and planks and smears the wool weave. It lowers the autocorrelation peak, but the spectrum moves away from the exemplar (PSD log-RMSE 0.2–0.5). That is an identity failure, so `structured` and `periodic-weave` never hex-blend.
- Hex cells cut bark furrows when they rotate, so `directional` keeps the orientation.
- A lattice of 1 repeat keeps spectral identity best on stochastic rock (experiment 1b): smaller loses identity and larger brings duplicates back.

The generator's presets get their class from their pattern (`presetMaterialClass`): cloth is a weave, leather stochastic, brushed metal directional and other finishes stochastic, planks structured and bark or grain directional, cobble structured, slate directional and rock stochastic, rippled sand directional and other ground stochastic, roofs structured. A kit may override any field per material: `KIT_SAMPLING_OVERRIDES` in `scripts/build-procedural-materials.ts`, or a layer's `class` and `sampling` in `TERRAIN_LAYERS` (`scripts/build-greyhaven-terrain.ts`). The build fails if a declaration doesn't pass `checkMaterialDeclaration`. The check requires a known class, every sampling field in range, a `layout` for `structured`, no `hex` for `structured` or `periodic-weave`, no `free` rotation for `directional`, and height alpha for a `height` weight.

## Height in base-colour alpha

Height drives the blend. Both kits store it in base-colour alpha in greyhaven-terrain's encoding: `alpha = round(255 × (0.5 + 0.5 × h))`, where h is the height map normalised so its 1st percentile maps to 0 and its 99th to 1 (clamped). Alpha lies in 128..255, and a renderer reads `h = 2 × alpha − 1` (alpha 0..1). The 128 floor keeps every texel above an `alphaCutoff` of 0.5, which greyhaven-terrain's `MASK` materials use. The procedural-materials kit stays `OPAQUE`, so its alpha affects nothing until a renderer blends by height. Each material records the percentiles per generated size (`heightPercentiles`).

## Normal maps: mean slope

A scanned normal map carries the mean tilt of the scanned patch, which no tiling height field has. Random tile rotation turns that tilt into a brightness change: the grass scan's 7.5° made the ground 16 % darker under a low sun. The kits therefore check the mean tangent-space slope: the slope (x / z, y / z) of the mean decoded normal (`byte / 127.5 − 1`). It is the slope of the mean normal rather than the mean of per-texel slopes, because scans have texels at or past grazing (z ≤ 0: 11 000 of the forest scan's 4.2 million), whose per-texel slope is unbounded. The tolerance is `MEAN_SLOPE_TOLERANCE` = 0.02 on its magnitude, about 1.1°. A periodic height field's mean per-texel slope is exactly 0, but its mean normal can lean a little where the relief is asymmetric: the generated oak planks measure 0.013 at 2048 px. The report counts the rock scan (0.019) as unbiased.

- **Scans** (greyhaven-terrain): `debiasNormalMap` rotates every normal by the rotation that takes the mean normal to +Z, then renormalises it. To first order that subtracts the mean slope from every texel's slope, and unlike shearing x / z it is defined for texels at or past grazing. The build does it twice. At import it de-biases the 2K scan. At pack it de-biases the resized 512² map again before Basis encoding, because resizing renormalises averaged normals and brings back up to 0.015 of slope on rough scans. The descriptor records the scan's mean normal, the slope removed at each step (`removedSlope.import`, `removedSlope.pack`) and the shipped map's mean normal and slope. The build fails if the shipped map is over the tolerance.
- **Generated maps** (procedural-materials): already ≈0. The build checks them at each size, records `normalMeanSlope` and fails if one is over the tolerance. It changes no normal byte.

## Self-similarity

τ is the exemplar's internal self-similarity. render-engine's repetition evidence uses it as its duplicate threshold: a duplicate patch is one whose best match elsewhere exceeds τ. Intentional structure (stones, boards, a weave) raises the bar.

How it is measured (`selfSimilarity`, adapted from the report's experiment 1 to a periodic exemplar):
1. The base colour's linear luminance (Rec. 709 weights) is box-averaged to 128 px per repeat.
2. 48 patches of 32 px (a quarter repeat) are placed at hashed positions.
3. Each patch is matched by normalised cross-correlation against every other position of the tile on the torus. Offsets within 48 px of the lattice (the patch's own copies in every repeat) are excluded.
4. τ is the 95th percentile (linear interpolation) of the 48 best matches.

The parameters ship in each descriptor's `encoding.selfSimilarityTau`. The computation uses only exact arithmetic, so it is part of the evidence digest.

## Evidence

[`src/procedural-material-evidence.ts`](../src/procedural-material-evidence.ts) reports three sections for every preset or recipe ([procedural materials](procedural-materials.md#evidence)):
- `meanSlope` (measured; fails above the tolerance);
- `declaration` (the class, sampling and layout with the check's verdict; from the kit when one passes it, otherwise the class defaults);
- `selfSimilarity` (τ with its parameters).

Two negative controls show the checks work: the material's normals tilted by the grass scan's slope (0.09, 0.083) must fail the mean-slope check, and its declaration without a class must fail the declaration check.

## Measured values

Mean normal of every greyhaven-terrain ground layer's shipped 512² normal map, transcoded from its KTX2: before (the release as published before #951) and after (this build), with the mean slope's tilt, and τ of the 1024² base colour:

| Layer | Before: mean normal | Tilt | After: mean normal | Tilt | τ |
| --- | --- | --- | --- | --- | --- |
| `grass` (`forrest_ground_01`) | (0.0906, 0.0830, 0.9284) | 7.54° | (−0.0017, −0.0014, 0.9386) | 0.14° | 0.418 |
| `forest` (`forest_leaves_02`) | (0.0085, 0.0077, 0.8687) | 0.75° | (−0.0007, −0.0005, 0.8706) | 0.05° | 0.302 |
| `path` (`rocky_trail`) | (−0.0132, −0.0123, 0.8712) | 1.19° | (−0.0022, −0.0014, 0.8734) | 0.17° | 0.260 |
| `gravel` (`rocks_ground_02`) | (−0.0070, 0.0269, 0.9096) | 1.75° | (−0.0016, 0.0012, 0.9106) | 0.12° | 0.597 |
| `rock` (`rock_face_03`) | (0.0143, −0.0110, 0.9528) | 1.09° | (−0.0035, −0.0032, 0.9530) | 0.28° | 0.476 |
| `mud` (`brown_mud_02`) | (−0.0076, −0.0047, 0.8973) | 0.57° | (−0.0022, −0.0023, 0.8958) | 0.20° | 0.312 |
| `sand` (`sand_01`) | (−0.1213, −0.1222, 0.9371) | 10.41° | (−0.0036, 0.0014, 0.9510) | 0.23° | 0.738 |
| `cobble` (`cobblestone_floor_05`, #1184) | (−0.0025, −0.0035, 0.9761)¹ | 0.25° | (−0.0021, −0.0024, 0.9786) | 0.19° | 0.503 |
| `setts` (`cobblestone_floor_03`, #1184) | (0.0048, 0.0047, 0.9598)¹ | 0.40° | (−0.0020, −0.0019, 0.9671) | 0.16° | 0.562 |

¹ Added after #951, so their "before" is the 2K scan's own mean normal, as the build logs it, not an earlier release.

Grass and sand were the biased ones; sand was worse than the report's grass. The z component stays below 1 because the scans' normals vary strongly from texel to texel.

The procedural-materials kit's generated normals stay within the tolerance without any change: their largest mean slope is the planks' 0.007 at 1024 px and 0.013 at 2048 px, and every other material is below 0.0015. τ of their 1024² base colours: `stone.rock` 0.734, `stone.cobble` 0.655, `wood.bark.oak` 0.763, `wood.planks.oak` 0.815, `cloth.linen` 0.593, `cloth.wool` 0.753.
