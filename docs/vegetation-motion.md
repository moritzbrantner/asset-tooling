# Vegetation motion

`asset-tooling/recipes/vegetation-motion` declares how a plant sways and turns it into what render-engine already evaluates: its foliage wind (`FoliageWind` with `WindWeights::Attribute`; three-lighting's `FoliageWind` with `weights: 'attribute'`) and the `_WIND` vertex attribute the kits already carry ([greyhaven-trees](greyhaven-trees.md), [village-garden](village-garden.md)). The recipe evaluates no motion. render-engine's `wind::displace` is the evaluator, and asset-tooling has no shader, spring or baked copy of it (#145).

```ts
import { GRASS_MOTION, applyVegetationMotion } from "asset-tooling/recipes/vegetation-motion";

const { motion, plants } = applyVegetationMotion(document, { ...GRASS_MOTION, seed: 7 });
// document: every primitive now carries _WIND; motion: the descriptor block (vegetation-motion-v1).
```

## Recipe v1

Every field is required except `profile`, finite and bounded. Unknown fields such as `period` are rejected, as are nonfinite values.

| Field | Meaning | Range |
| --- | --- | --- |
| `height` | The plant's height (m): where render-engine's main bend is full and the height profile reaches weight 1 | 0.01–100 |
| `sway`, `branch`, `flutter` | render-engine's main bend, branch bob and leaf flutter amplitudes, metres at `Wind::strength` 1 | 0–5, 0–1, 0–0.5 |
| `amplitude` | Scales all three: 0 is the static variant | 0–1 |
| `weights` | `height-profile` writes `_WIND`; `authored` checks the source's own and keeps it | |
| `profile.stiffness` | Bend weight = (height over the plant's foot / `height`) ^ stiffness | 0.25–4 |
| `profile.leafFlutter` | Flutter weight on cut-out (MASK, BLEND) materials; opaque materials get 0 | 0–1 |
| `seed` | The cosmetic seed, unsigned 32-bit | |
| `phaseVariation` | How far plants' phases spread: 0 lockstep, 1 a full cycle | 0–1 |
| `bounds.maxStrength`, `bounds.maxGustStrength` | The strongest wind the bounds must hold for | 0–4 each |

`GRASS_MOTION` is the grass and leaf default: render-engine's `FoliageWind::grass` amplitudes for a 0.6 m plant (sway 0.12, flutter 0.012), branch 0.02, stiffness 2 (render-engine's own main bend is quadratic), full flutter on cards, seed 145, phase spread 0.5, bounds for strength 1 with render-engine's default gust factor 0.6.

## What it writes

With `height-profile` weights, `applyVegetationMotion` writes `_WIND` on every primitive as normalized UNSIGNED_BYTE VEC4, the kits' contract:

- **x, bend weight**: each plant's height over its own foot (its lowest vertex) over `height`, clamped to 1, raised to `stiffness`. A plant is a connected component of a primitive's triangles, so every blade of a grass clump bends from its own foot.
- **y, flutter**: `leafFlutter` on cut-out materials, 0 on opaque ones.
- **z, phase**: one per plant, `vegetationPhase(seed, "<mesh>/<primitive>/<plant>", phaseVariation)`. Plants are numbered by their first vertex.
- **w**: 0.

It leaves positions, normals, indices and materials alone, so zero amplitude is exactly the source's rest pose. Everything validates before the first write: a bad recipe, a nonfinite position anywhere or duplicate or unnamed meshes leave the document unchanged. Applying the same recipe again gives the same bytes.

`vegetationMotionFields(recipe)` (also `result.motion`) is the descriptor block a kit piece carries:

- `schema: "vegetation-motion-v1"` and `owner: "render-engine/foliage-wind"`;
- `foliageWind`: `{ sway, height, branch, flutter, weights: "attribute" }`, each amplitude times `amplitude`, as render-engine's `FoliageWind` takes it;
- `static`: true when every amplitude is 0, the reduced-motion or off variant;
- `attribute`: `_WIND`, its encoding and the rule that wrote it;
- `units`: metres in the glTF's +Y-up mesh space, seconds, amplitudes at strength 1;
- `phase`: the seed, its slot (145) and the identity rule;
- `loop`: not periodic, and no baked clip (below);
- `bounds`: the declared wind and `margin`.

## Phase

Phases come from a stable presentation identity and the explicit seed alone: `vegetationPhase(seed, identity, variation)` hashes the identity (FNV-1a), draws from the shared seed function `seededUnit` ([`seeded.ts`](../src/seeded.ts)) in its own slot, 145, and scales by the variation. Game RNG never reads that slot, and the phase does not depend on load order, frame partitioning or seeks. A scatter instance's phase is `vegetationPhase(seed, instanceId, variation)`, so instances share one mesh and need no per-instance copy. render-engine today derives each plant's phase from its instance origin instead, so a per-instance phase needs a renderer input (remaining work on #145).

## Bounds

`vegetationMotionMargin` is the farthest any vertex moves under `wind::displace` at the declared strongest wind, strength × (1 + gust):

- the lean, at most `sway` (every weight and the height factor are at most 1, and the bend keeps the distance from the origin);
- the branch bob along `direction / 2 + up`, at most √1.25 × `branch`;
- the flutter along the unit normal, at most `flutter`.

`vegetationMotionBounds(min, max, margin)` grows a static box by it on every side, so moving leaves are not culled by their rest bounds. For `GRASS_MOTION` the margin is 0.25 m.

## Loops and baking

render-engine's foliage wind runs at fixed, incommensurate rates (main bend 1.3, branch 3.1, flutter 9.7 rad/s) under travelling gust noise. It has no period, so there is no loop seam to define and no clip to bake that would match it. The preset says so (`loop.baked.supported: false`) rather than approximating it. A baked loop needs a periodic owner contract first.

## Tests

`bun test test/vegetation-motion.test.ts` uses its own grass fixture: three blades of two heights on a cut-out material and an opaque stem. It checks the bend at known vertices, flutter only on the cut-outs, one distinct phase per blade within the variation and lockstep at 0, equal bytes whatever the load order or repeated application, a changed seed, zero amplitude as the rest pose, the preset and bounds, authored weights kept and missing ones rejected, and invalid, nonfinite and unsupported input rejected before any write.
