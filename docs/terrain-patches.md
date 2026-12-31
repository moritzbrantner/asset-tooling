# Terrain patches and detail scatter

`asset-tooling/recipes/terrain-patches` ([`src/terrain-patch-recipes.ts`](../src/terrain-patch-recipes.ts)) generates editable heightfield patches, their masks and meshes, and cosmetic detail instances from one versioned recipe (#134). Everything is a pure function of world position, so a patch never reads its neighbours, and patches can be built in any order, alone or all together, with identical bytes.

It produces assets, not game terrain. The game owns world placement, streaming, blending and collision. A game that wants real traversable height has to feed the same recipe, or the exported heights, into its own terrain and physics. A flat-grid game can use the masks and detail as surface textures or scenery that can't be walked on. It must never draw a displaced floor above unchanged collision.

```ts
import { generateTerrainPatch, scatterTerrainDetail, terrainPatchGlb, encodeGrayPng, TERRAIN_PATCH_PRESETS } from "asset-tooling/recipes/terrain-patches";

const patch = generateTerrainPatch(recipe, [0, -1]);   // patch index, may be negative
const detail = scatterTerrainDetail(patch);
const glb = await terrainPatchGlb(patch);
const heightPng = encodeGrayPng(patch.width, patch.depth, patch.heights);
```

## Recipe

Every field is required; `normalizeTerrainPatchRecipe` rejects unknown, missing or out-of-range fields. `TERRAIN_PATCH_PRESETS` holds complete `flat`, `rolling`, `island` and `terrace` recipes to copy and edit.

| Field | Meaning |
| --- | --- |
| `seed` | uint32 seed for the noise. In `schemaVersion` 1 it also seeds every detail layer; `schemaVersion` 2 gives each detail layer its own `seed` (see [seed groups](#seed-groups-and-partial-rebuilds)). |
| `origin` | World X/Z in metres of global sample (0, 0). |
| `sampleSpacing` | Metres between samples (0.01–64). |
| `samples` | Vertex samples per patch along X and Z (2–257). Neighbouring patches share one edge row or column. |
| `height` | `min`, `max` and `precision` in metres. Heights are stored as `round((h − min) / precision)` in 16 bits, so `(max − min) / precision` must be at most 65535. A terrain sample outside `min..max` fails the build instead of being clamped. |
| `noise` | Value-noise fBm at world coordinates: `baseHeight`, `amplitude` (metres), `featureSize` (metres for the largest octave), `octaves` (1–8) and `roughness` (amplitude kept per octave, 0–1). |
| `shaping` | `noise` (as is), `island` (blend to `seaLevel` outside `radius` around `center`, over `falloff` metres) or `terrace` (`step` metres per level, `sharpness` 0–0.95 for how much of each step is flat). |
| `edits` | Applied in order after shaping. `flatten` blends to `height` inside a shape. `path` levels each cross-section of a polyline to the height its centreline had before this edit, over `width` plus `falloff`. Either can set `excludeDetail`. |
| `exclusions` | Shapes that only exclude detail. |
| `paint` | Named paint masks, each a list of shapes. |
| `detail` | Detail layers (below). |
| `guides` | `schemaVersion` 3 only, and required there: saved guide files that shapes and paths reference by name (see [saved guides](#saved-guides)). |

Shapes are `circle` (`center`, `radius`), `rect` (`center`, `size`, `rotationDegrees`) or `polyline` (`points`, `width`), each with `falloff` metres. Their weight is 1 inside, smoothsteps to 0 across the falloff and is 0 beyond. Schema 3 adds the `mask` shape, `{ "kind": "mask", "guide": "<name>" }`, whose weight is the sampled guide.

## Saved guides

When numeric shapes are not enough, a `schemaVersion` 3 recipe reads a painted mask or an externally drawn path from a saved file (#140). Schema 3 is schema 2 plus `guides`. A recipe without guide references produces the same bytes and component keys as schema 2.

```json
"guides": {
  "trail":  { "kind": "polyline", "file": "guides/trail.polyline.json", "sha256": "8cd8…", "bytes": 195 },
  "meadow": { "kind": "mask", "file": "guides/meadow.rgba8.json", "sha256": "bad1…", "bytes": 21952,
              "width": 64, "height": 64, "origin": [-63, -63], "pixelSize": 2, "filter": "bilinear", "outside": "zero" }
},
"edits": [{ "kind": "path", "points": { "guide": "trail" }, "width": 3, "falloff": 3, "excludeDetail": true }],
"paint": { "meadow": [{ "kind": "mask", "guide": "meadow" }] }
```

- **Identity.** `file` is a portable `/`-separated path relative to the recipe file. Absolute paths and `..`, `.` or empty segments are rejected. The guide's identity is its `sha256` and `bytes`, not its path. Component keys include the declaration without `file`, so moving a guide changes nothing. Changing its bytes rebuilds exactly the components that read it.
- **Loading.** `loadTerrainPatchGuides(recipe, read)` calls `read(file)` for every declared guide, then checks the byte length, the SHA-256 and the contents before anything is generated. The caller resolves the path, normally against the recipe's directory. Pass the result to `generateTerrainPatch(recipe, patch, guides)` or `buildTerrainPatchFiles(recipe, patch, { guides })`. A recipe that references a guide without loaded guides, or with guides loaded for different bytes, fails. Guide files are only read, never modified. Fetching them is the caller's job: the recipe never downloads anything.
- **Polyline guide.** A JSON file `{ "schema": "terrain-guide-polyline-v1", "space": "terrain-world-xz", "units": "m", "points": [[x, z], …] }` in world metres, on the recipe's own X/Z axes. Any other space or unit fails. It must have 2–256 finite points with no point repeating its predecessor. `{ "guide": "<name>" }` can stand anywhere inline `points` can: a `path` edit or a `polyline` shape. It behaves exactly like the same points written inline.
- **Mask guide.** An opaque grayscale image in the repository's RGBA8 transport (`application/vnd.moritzbrantner.rgba8+json`; convert a painted PNG with `image.decode`). R = G = B and A = 255, read as linear UNORM8 weight (0 → 0, 255 → 1), with no sRGB transfer. The declared `width` and `height` must match the file, at most 1024 per side and 8 MiB. Pixel (i, j)'s centre sits at world `origin + (i, j)·pixelSize`, with columns along +X and rows along +Z. Its footprint is the half-open range [−½, n − ½) pixels on each axis. `outside: "zero"` gives 0 beyond it, and `"clamp"` extends the edge pixels. `filter: "nearest"` rounds halves up, and `"bilinear"` interpolates the four surrounding centres, clamping indices at the edges. A mask can be a `flatten` shape, an exclusion or a paint layer, so a painted mask controls a detail layer's density through `paint`. There is no implicit resizing or rotation. The transform is exactly what the recipe declares, and resizing or rotating a mask is an explicit image operation that produces a new guide with a new hash.

The example [`recipe-guided.json`](../examples/terrain-patches/recipe-guided.json) is the hillside with three guides from [`examples/terrain-patches/guides/`](../examples/terrain-patches/guides): a saved trail polyline instead of the inline path, a painted 64×64 meadow density mask (bilinear) instead of the meadow circle, and an 8×6 nearest-sampled camp clearing that excludes detail. `bun examples/terrain-patches/build.ts <outDir> examples/terrain-patches/recipe-guided.json` builds it with the same seam, order and clean-reference checks, and lists the guides' hashes in `manifest.json`. Below, `recipe.json` (top) is compared with the guided recipe (bottom): the stitched masks with flowers and grass, and the Greyhaven game camera with the saved trail drawn as a magenta overlay.

![inline shapes vs saved guides: height, meadow mask with flowers, exclusion with grass](../review/terrain-patches/guided-masks.jpg)
![game camera: the detail-free strip follows the saved trail](../review/terrain-patches/guided-game.jpg)

`bun test test/terrain-guides.test.ts` covers: nearest and bilinear sampling of one marked pixel on an odd, non-square mask with a negative origin; the half-open footprint; clamping; all-zero and all-one masks; a guided path matching the same inline path byte for byte, with no detail left inside it; a mask edit that rebuilds only its paint mask and the layer that reads it; moving a guide's file; and failures for path escapes, bad hashes, lengths, units, spaces, repeated or nonfinite points, sizes, non-grayscale pixels, undeclared or wrong-kind guides, and missing or mismatched loaded guides. The [terrain workbench](terrain-workbench.md) loads guides (#881): it serves this example's files and accepts attached ones.

## Patches, sampling and borders

Patch `(px, pz)` starts at global sample `(px·(samplesX − 1), pz·(samplesZ − 1))`. Sample `(gx, gz)` sits at `origin + (gx, gz)·sampleSpacing`, and every patch uses that one expression, so a shared edge has the same coordinates, heights and masks bit for bit. Normals are central differences of the quantized heights. At a patch border they read the sample just outside the patch from the same world function, so shared edges also share normals. Patches of different resolutions are not stitched. That waits for a consumer that needs mixed LODs, and belongs with the geometry owner.

A patch has:

- `heights`: `Uint16Array` of height steps, row-major (rows advance +Z, columns +X)
- `normals`: unit normals, three floats per sample
- `slope`: Q8 slope, `round(angle / 90° × 255)`
- `exclusion`: Q8 maximum of the `exclusions` and every edit with `excludeDetail`
- `paint`: a Q8 mask for each paint layer

`encodeGrayPng` writes a deterministic linear grayscale PNG: 16-bit for heights, 8-bit for masks. `terrainPatchGlb` writes one node translated to the patch origin, with positions local to it, the computed normals, a white `COLOR_0` and one material (`terrain` by default). Each cell is split along its (i, j)–(i+1, j+1) diagonal. There are no UVs: sample terrain materials at world X/Z, as the [Greyhaven terrain](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-terrain.md) layers expect, so they continue across patches.

## Detail scatter

Each detail layer has `id`, `seed` (schema 2 only), `density` (instances per m² before the filters), `minSpacing`, `slopeDegrees` and `height` ranges, `maxExclusion` (instances where the exclusion weight is above it are dropped), `paint` (a paint layer name or `null`; a candidate survives with probability equal to the paint weight), `scale` range and `variants` count.

Spacing uses bounded-rounds priority dart throwing ([`src/point-process.ts`](../src/point-process.ts)), the TypeScript copy of rust-kernels' `point-process-kernels` (rust-kernels#251), checked bit for bit against vectors the crate printed (`test/point-process.test.ts`). Every global cell of side `minSpacing/√2` holds 4 hashed candidates. In each of 8 rounds a candidate is accepted when no undecided candidate closer than `minSpacing` has a higher hash priority, and the neighbours of accepted candidates are rejected. Each patch evaluates a halo of `16 × minSpacing`, so its points are exactly its part of the global set. Every candidate is kept with one constant probability, read off a packing curve measured for this configuration (`dartThrowingKeepProbability`), so a layer realises about `density` before its filters (within 5 % in `test/point-process.test.ts`). `density × minSpacing²` must be at most 0.58, just below the process's packing limit of about 0.59. The earlier single-pass thinning reached only about 0.36 there (shader-lab#42, experiment 3), and under-filled ordinary layers too: the example recipe's grass (1.2 per m² at 0.6 m) now realises 15,443 instances across its four patches instead of 10,886.

![detail of patch (0, 0) before and after: grass in green, flowers in yellow, stones in grey](../review/terrain-patches/detail-scatter.jpg)

The layer key derives from its seed and `id` (`deriveKey(seed, "asset-tooling.terrain-detail", id)`). Positions and priorities come from the crate's streams, and paint threshold, yaw, scale and variant from stream tag 16, all keyed on the cell and candidate index only. Spacing is resolved over the unfiltered candidates, so slope, height, exclusion and paint filters only remove detail. A localized edit removes nearby detail, but never moves or adds detail elsewhere. Detail near an edit keeps its X/Z and follows the edited surface height.

An instance's ID is `<layer>:<cellX>:<cellZ>:<k>`, with `k` the candidate index in its cell. A patch owns the candidates in its half-open extent `[origin, origin + (samples − 1)·sampleSpacing)`, so adjacent patches split detail without gaps or duplicates. Heights and slopes come from the mesh triangle under the point. Different layers don't keep spacing from each other.

Scatter density is a recipe choice. For walk-through card cover, the [kit standard](kit-standard.md#geometry-and-lods) has the game stop drawing it at 60 m.

## Example

```sh
bun examples/terrain-patches/build.ts              # writes .artifacts/terrain-patches/
python3 examples/terrain-patches/review.py .artifacts/terrain-patches review/terrain-patches/masks.jpg
```

[`examples/terrain-patches/recipe.json`](../examples/terrain-patches/recipe.json) is a 128 m terraced hillside made of four 65×65 patches at 1 m spacing, with a flattened building pad, a path, an excluded circle, a meadow paint mask and three detail layers (grass, meadow flowers and stones on steep risers). The build generates the patches in two orders and checks that every file is identical, compares the heights and normals on every shared edge, and checks that detail IDs are unique. Each `patch_<x>_<z>/` holds `height.png`, `slope.png`, `exclusion.png`, `paint-meadow.png`, `mesh.glb` and `detail.json`, and `manifest.json` lists their hashes and detail counts.

`review/terrain-patches/` holds the four patches rendered together, with detail as coloured markers (`overview.jpg`), the Greyhaven game camera (12 m, 0.42 rad pitch, 50° FOV) looking across the patch seams (`game.jpg`), and the stitched masks (`masks.jpg`). They show the recipe's shape and distribution, not finished art: the game supplies the ground materials and detail meshes.

`bun test test/terrain-patch-recipes.test.ts` covers shared edges in either generation order, negative patches, full against incremental rebuilds, a naive resampling reference, detail partition and minimum spacing across a seam, stable detail and heights after a localized edit, slope, height, paint and exclusion limits, all-excluded scatter, path levelling, invalid and out-of-range recipes, and the GLB and PNG outputs of every preset.

## Material transitions

`asset-tooling/recipes/terrain-materials` ([`src/terrain-material-transitions.ts`](../src/terrain-material-transitions.ts)) weights grass, dirt and rock over the patches (#881). The materials are [Material Studio](procedural-materials.md) presets, and the weights read only what a patch already produced: its Q8 `slope` and its named `paint` masks. It adds no height, erosion or scatter algorithm. Those belong to [moritzbrantner/worldgen](https://github.com/moritzbrantner/worldgen), which owns the campaign's terrain surface, hierarchical seeds, erosion and drainage, and ecological scatter. The patch heights here are a preview source for authoring guides, masks and materials.

```json
{
  "schema": "terrain-material-transitions-v1",
  "id": "hillside-ground",
  "materials": {
    "grass": { "id": "ground.grass", "sha256": "aa34…" },
    "dirt": { "id": "ground.dirt", "sha256": "ac9c…" },
    "rock": { "id": "stone.rock", "sha256": "c9fe…" }
  },
  "rock": { "slopeDegrees": [30, 42] },
  "dirt": { "slopeDegrees": [20, 30], "paint": ["road", "settlement"] },
  "breakup": { "seed": 881, "featureSize": 6, "slopeDegrees": 5 }
}
```

- **Presets.** Each slot names a preset of `examples/procedural-materials/presets/` and pins the SHA-256 of its effective preset, the same pin a derived preset uses for its parent. `resolveTerrainMaterials(recipe, presetLibrary(documents))` fails on a missing preset, a stale pin or a family the slot does not take (grass and dirt: `ground`; rock: `stone` or `ground`). An edited preset therefore has to be re-pinned on purpose.
- **Weights.** Slope is the patch's own slope plus world-position value noise of up to `breakup.slopeDegrees`, with features of `breakup.featureSize` metres. Rock smoothsteps in over `rock.slopeDegrees`. Dirt smoothsteps in over `dirt.slopeDegrees` and is at least the strongest of its `dirt.paint` masks. Rock is scaled down by those masks, and grass takes the rest. `terrainMaterialWeights` returns RGBA8 per sample (R grass, G dirt, B rock, A 255), and the three always sum to 255.
- **Authored constraints.** A dirt paint mask is an authored constraint. Where it is full, the sample is all dirt and no rock, whatever the slope. Draw the mask from the same saved guide the edit uses, so one road guide levels the ground (`path` edit), keeps detail off it (`excludeDetail`) and paints it dirt (`paint`). `normalizeTerrainMaterialRecipe(value, terrainRecipe)` fails when a dirt mask is not a paint layer of the terrain recipe.
- **Seams.** A sample's weights depend only on its slope and mask values and its world position, all of which adjacent patches share on their edges. So shared edges get identical weights, in any build order.
- **Component.** `terrainMaterialComponentKey(recipe, terrainPatchComponentKeys(...))` hashes the transitions with the keys of the `height` component and the dirt paint masks. Moving another paint mask or reseeding detail leaves it unchanged, so the workbench only re-weights when the weights can change.
- **Output.** `encodeTerrainMaterialPng` writes a deterministic RGBA8 `materials.png` whose channels are linear weights. A game samples the presets at world X/Z, as the patch meshes expect, and blends them by these weights. Blending, triplanar projection and texture streaming stay with the game's renderer.

```sh
bun examples/terrain-patches/build-materials.ts [outDir] [workbench-export.json | recipe.json [materials.json]]
```

Without arguments it builds [`recipe-road-settlement.json`](../examples/terrain-patches/recipe-road-settlement.json) with [`materials.json`](../examples/terrain-patches/materials.json) into `.artifacts/terrain-materials/`. That recipe is the guided hillside with the saved trail as a road (levelled, detail-free and painted `road`) and the camp clearing as a settlement, flattened to 3.5 m through its bilinear mask and painted `settlement`. Each patch gets the terrain component files and `materials.png`. The build checks both generation orders, identical weights on every shared edge and all-dirt weights on every fully painted road or settlement sample. Its `manifest.json` lists the preset pins, coverage, file hashes and each patch's `materials` key. For this example the result is 77.2 % grass, 15.0 % dirt and 7.8 % rock, and 722 samples are fully authored dirt.

`bun test test/terrain-material-transitions.test.ts` covers shared edges at negative indices in both orders, the 255 sum, authored road and settlement samples (all dirt, levelled, detail-free), slope-driven rock and grass, the component key's inputs, preset pins failing closed, the PNG round trip, the workbench export, attached guide declarations and the game camera preview.

## Seed groups and partial rebuilds

Changing one part of the terrain should not regenerate the rest (#139). Two things make that possible.

**Seed groups.** In `schemaVersion` 2 the recipe `seed` drives only the height noise, and every detail layer has its own required `seed`. Reseeding grass then moves the grass and nothing else. A layer's candidates derive from its seed, its `id` and the cell, never from its position in the list, so reordering layers changes no instance. A schema-1 recipe stays valid and unchanged. Converting it to schema 2 by giving every layer the old `seed` produces the same bytes and the same component keys.

**Components.** `buildTerrainPatchFiles(recipe, patch, { previous, preserve })` builds a patch as separate components. Each one has a key, the SHA-256 of the inputs it actually reads:

| Component | Files | Depends on |
| --- | --- | --- |
| `height` | `height.png`, `slope.png`, `mesh.glb` | the patch grid, `id`, `seed`, `height`, `noise`, `shaping` and the edit geometry (not `excludeDetail`) |
| `exclusion` | `exclusion.png` | the edits with `excludeDetail` and `exclusions` |
| `paint.<name>` | `paint-<name>.png` | that paint layer's shapes |
| `detail.<layer>` | its instances in `detail.json` | the layer's settings and seed, the `height` key, the exclusion inputs and its own paint layer |
| `detail` | `detail.json` | the layer keys, in recipe order |

The function writes nothing. It returns the files, a build record (`terrain-patch-build-v1`: each component's key and output hashes) and `stages.executed` / `stages.reused`. Pass the previous record and a reader for its files as `previous`. A component is reused only when its key is unchanged and its earlier bytes still match their recorded SHA-256. Missing, corrupt or half-written files are regenerated. A reused height is decoded from `height.png`, and `heightSamplesEvaluated` reports 0, so a palette or mask edit provably skips the noise rather than recomputing equal bytes. The result is always byte-identical to a cold build of the same recipe.

`preserve` lists components that must be reused. If one cannot be, because its inputs changed or its bytes don't verify, the build fails before returning anything. A noise edit with `preserve: ["height"]` is refused, not approximated. Detail on top of a changed height always moves with it, so there is no way to keep detail and change the ground under it.

Some edits and what they rebuild:

| Edit | Executed | Reused |
| --- | --- | --- |
| move a paint shape | `paint.<name>`, the layers that read it, `detail` | `height`, `exclusion`, the other layers |
| reseed one layer (schema 2) | that layer, `detail` | everything else |
| toggle an edit's `excludeDetail` | `exclusion`, every layer, `detail` | `height`, paint |
| change `noise`, `shaping`, `seed` or an edit's shape | `height`, every layer, `detail`, plus `exclusion` when the edit excludes detail | paint |

`bun examples/terrain-patches/build.ts [outDir] [recipe.json]` uses this. It reads the previous `manifest.json`, whose patches now carry their `components` records, rebuilds what changed, checks every file against a clean reference build and prints the counts of executed and reused components, height samples evaluated and files and bytes written. Rebuilding the hillside after [`recipe-meadow-moved.json`](../examples/terrain-patches/recipe-meadow-moved.json) moves the meadow executes 12 components and reuses 16, evaluates no height samples and rewrites 7 files. `python3 examples/terrain-patches/partial-review.py <before> <after> <board.jpg>` draws the two builds side by side:

![moved meadow: height and grass identical, meadow mask and flowers changed](../review/terrain-patches/partial-meadow-edit.jpg)

`bun test test/terrain-patch-partial-rebuild.test.ts` covers cold parity with the whole-patch path and between schema 1 and 2, paint edits, reseeding one layer, height edits and refused locks, corrupt and missing files, and an edit sequence (reorder, add, remove, reseed, undo, interrupted write) whose every step matches a clean build.

This covers terrain patches only. The [terrain workbench](terrain-workbench.md) exposes these components with lock, reseed and keep controls. Trees (keeping trunk and branches while reseeding foliage) and rock outlines under new surface detail are still open under #139.
