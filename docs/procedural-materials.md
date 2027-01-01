# Procedural materials

Seeded, parameterised texture generators for the material families the games use, and a local playground to try them
beside the current textures ([#860](https://github.com/moritzbrantner/asset-tooling/issues/860)). This is an
exploration: every output is an opt-in preset. No released texture, kit or download budget changes; switching a
release to a procedural layer is a later owner decision (see [Becoming a released layer](#becoming-a-released-layer)).

## Current textures and what consumes them

| Family | Today | Made by | Consumer format |
| --- | --- | --- | --- |
| Cloth, leather, metal | the [garment library](humanoid-clothing.md#textures)'s texture arrays: `wool`, `wool.poor`, `wool.fine`, `linen`, `linen.poor`, `linen.fine`; `leather`, `leather.dark`, `horn`; `brass`, `iron`, `steel` | numpy tile painters in Blender (`adapters/blender/garment_textures.py`, `resident_clothing.py`): FFT-filtered noise, a sine weave, painted patches | 512² KTX2 per layer: base colour as **neutral shading** (ETC1S) and an OpenGL normal (UASTC); roughness, metallic, `metresPerTile` and `meanShade` are scalars in the descriptor; colour is a palette tint per zone. mmorpg stacks each family into a texture array (browser) or draws per layer (native, render-engine). |
| Ground | [`greyhaven-terrain`](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-terrain.md): grass, forest, path, gravel, rock, mud, sand | CC0 Poly Haven scans | base colour 1024² (height in alpha), normal and AO/roughness/metal 512², KTX2, `tileMetres` per layer |
| Stone, wood | crag kit rock, settlement props `outpost-stone`/`-wood`/`-timber`, Greyhaven nature bark and rocks | Blender recipes, scans | per-kit glTF materials, KTX2 through `ktx2-encodings.ts` |
| Roof | [Outpost kit](outpost-kit.md#look-and-materials) `outpost-shingle` and `outpost-slate` (also used by the inn, marshal house, fortress and the settlement well's roof) | numpy painters in Blender (`roof_maps` in `adapters/blender/outpost.py`), with per-unit [wear masks](outpost-kit.md#wear-masks) | 512² colour, normal and ORM per kit, plus a UASTC wear mask per texture |

Both games sample tiling textures by metric UVs (`TEXCOORD_0 / metresPerTile` on garments, world xz / `tileMetres` on terrain), so a procedural layer only has to tile and know its metres per repeat.

## Options considered

- **Blender shader nodes baked headless** (noise, Voronoi, wave): good looks, but every edit is a Blender run, the bake depends on the Blender version, and a page cannot run it live. It stays the tool for meshes and for bakes that need geometry (AO, curvature).
- **Pure code (chosen).** One TypeScript module runs in Bun for the headless build and in the browser for the playground, so the owner moves a slider and sees the result in under a second, and the exported preset rebuilds to the **same bytes** headless. The kernels use only exact arithmetic (`Math.imul` hashes, gradient noise, Worley cells, domain warp, a polynomial `cosTurn` instead of `Math.cos`), so Chromium and Bun agree; the playground shows the base colour's SHA-256 next to the CLI's.
- **Runtime procedural shading** in render-engine or three-lighting: not worth it now. It would need a second implementation per renderer, costs shader time every frame, and the games already sample baked arrays cheaply. Baked textures stay the default; runtime shaders belong to the renderers if ever wanted.

## Generators

`src/procedural-materials.ts`, generator `asset-tooling/procedural-materials` version 2. Every random decision is rust-kernels' hash-kernels v1 ([`src/hash-kernels.ts`](../src/hash-kernels.ts), checked bit for bit against its conformance vectors; #952): a preset's seed and family derive its root stream with `deriveKey`, lattice values are `pcg3d` of the cell and a stream, read from the top bits; layers and seed variants derive their streams the same way. Version 1 used an ad-hoc integer hash and FNV-1a. Every surface is periodic over the tile (integer cycles per tile, wrapped cells and lattices), so it tiles without a seam and mip-filters with wrap. Each preset gives base colour (sRGB), normal (tangent space, **+Y up**, as glTF and both games expect, from the one normal-from-height kernel in [`src/normal-from-height.ts`](../src/normal-from-height.ts)), roughness, metallic, height and a glTF ORM map (R = 1, G roughness, B metallic). The garment families also give the library's neutral shading (linear luminance over its 99th percentile) and `meanShade`, exactly as `build-humanoid-clothing.ts` derives them.

| Family | Patterns | Main parameters |
| --- | --- | --- |
| `cloth` | plain (linen), 2/2 twill (wool), 2×2 basket | threads per tile (multiple of 4), yarn width, ply twist, slub, yarn tone spread, fuzz, wear, stains |
| `leather` | pebbled grain | grain cells, grain depth, creases and their scale, pores, mottle, burnished wear, scratches |
| `metal` | brushed, hammered, cast | brushing, dents and dents per tile, pitting, scratches, rust and rust scale (rust is rough and not metallic) |
| `wood` | planks, grain, bark | boards per tile, joints per row (0: boards the whole tile long, as crate slats), gap, rings per board, grain warp, knots, furrows, weathering, moss, ring contrast |
| `stone` | cobble, rock, slate | stones per tile, gap, rounding, cracks, layers, tone variation, moss, gap colour |
| `ground` | dirt, grass, gravel, sand, moss, snow, tilled | grass or moss cover, blade density and length, lean, patchiness, dryness; moss cushions; pebbles; ripples (or ploughed furrows, their depth and count); moisture; soil (or sand or snow) and plant colours |
| `paper` | — | grain cells and strength, fibres along u and their count, mottle and its scale |
| `roof` | shingle, slate | courses per tile, narrowest and widest unit, joint, taper, grain (wood grain down the slope, or slate cleavage), tone and hue variation, chipped edges and splits, curl, moss, grime, missing units |

The `roof` family follows the Outpost kit's conventions (`roof_maps`). The tile is 1 m. The image's top is towards the ridge, and each course is one row of units: one course per quarter tile at the default 4 courses. Units in a course are staggered and of random width. Each course is filled exactly, so it tiles, and shifted by its own offset, so the joints break. A unit is thickest and lightest at its lower edge. Its units are numbered: each unit takes a rank in a hashed order (ties broken by index). The roof also gives a **`wearMask`** channel (linear) in the kit's [wear-mask layout](outpost-kit.md#wear-masks):

- R is the unit id `(rank + 0.5) / 64`. A tile holds at most 64 units (`ROOF_UNIT_IDS`, the kit's `UNIT_IDS`). A preset whose courses × ⌈1 / narrowest unit⌉ could exceed that fails.
- G is the grime that full wear darkens by.
- B is the wear at which moss settles, earliest in the joints and along the lower edges.
- A is the unit's recess: how far the pixel turns to the dark brown recess (the shadowed underlayment) if its unit goes missing. Every unit has one, shaped by its id: often a stub of the shingle stays at the top, broken off along a ragged, slanting line, and now and then a sliver along one side, with soft edges. Up to 0.3 (`RECESS_STUB`) is the broken piece that stays, weathered and shadowed along its break; from 0.75 (`RECESS_HOLE`) is the hole, flat and rough.

`missing` bakes wear's missing units the kit's way: the first ⌈units × 7 % × missing⌉ ranks (`ROOF_MISSING_SHARE`, the kit's `MISSING_SHARE`) turn to the recess by A. More wear only adds holes, and `moss` and `grime` bake from the same fields that B and G carry. The wear mask never depends on these three parameters. A baked texture repeats its holes with the tile, every metre and on every module, so it is a preview. A game drops units in its shader instead: it hashes the unit id (R, read unfiltered), the tile `floor(uv)` and the placement's origin with a nested, avalanching hash ([wear masks](outpost-kit.md#wear-masks); a linear XOR of the keys drops units in runs and columns), and where that hash is below 7 % of the wear, it blends towards the recess by A. The holes then scatter with no pattern (`shingle-dropped-*.jpg` below).

Every family also has a colour, a mean roughness and a normal strength. Hover a control in the playground for its meaning; `MATERIAL_FAMILY_SPECS` holds every range, step and default.

A **preset** (`procedural-material-preset-v1`) is the whole input: `id`, `label`, `family`, `seed` (uint32), `size` (128–2048), `metresPerTile`, an optional `turn` and `params`. `turn` (1–3 quarter turns, #955) samples the pattern at turned coordinates: turn 1 takes texel (x, y) from the unturned pattern's texel (y, size − 1 − x), so rows along u become columns along v; the normal follows from the turned height. A preset without a turn has no `turn` field, so adding the field changed no existing preset's identity. Omitted parameters take the family defaults; unknown fields, out-of-range values and off-step whole numbers fail rather than clamp. 63 presets ship in [`examples/procedural-materials/presets/`](../examples/procedural-materials/presets/), at the consumers' sizes (garments 512², ground 1024²) and tile scales, and the 24 [surface presets](#surface-presets) at 256². A preset may instead [extend another](#inherited-presets) and list only what it changes.

## Playground (Material Studio)

```sh
bun scripts/material-playground.ts --from <mmorpg>/web/public     # then open http://127.0.0.1:4174/
```

`--from` is a fetched-bundle root (mmorpg's `scripts/fetch-bundles.sh` fills `web/public`). The first run extracts the current textures to compare with into `.artifacts/procedural-materials/references/`, every mip level of each KTX2 as the kit's encoder made it (`bun scripts/procedural-material-references.ts --from …` does it alone; it needs KTX-Software's `ktx` and FFmpeg; an extraction from before the mip levels is redone once). Without `--from` the page still generates, previews and exports. The page is also on the Pages site at `workbench/materials/`, without the current textures and the real assets: there the baseline is a shipped preset or recipe.

- **Material:** family, a shipped preset or [layered recipe](#layered-recipes) to start from, seed (🎲 for a new one), size and metres per tile, *keep feature sizes* and the texel density ([physical scale](#physical-scale)). Every generator parameter is a slider; parameters that only apply to another pattern hide. A per-tile parameter also shows its feature's size in cm, which can be typed.
- **Inheritance:** the parent the preset extends and its pin, *Derive from …* and *Detach*, and every effective value with its source (override, inherited from which preset, set here, or the family default); an override resets to the inherited value with ↺ ([inherited presets](#inherited-presets)).
- **Layers** (a recipe): every layer in order, with its opacity, its blend or adjustment settings and each mask term's range, scale or radius; ↑ ↓ reorder, ✕ removes, *mask* shows the layer's mask as the flat channel. *Add* copies any layer of a shipped recipe (or a plain edge wear) onto the current material; on a plain preset that makes it a recipe. An invalid edit shows why and changes nothing. A shipped recipe that is edited becomes `<id>.custom`.
- **Look:** for garment families, the palette tint (the library's palette) and whether to show it as the game draws it (neutral shading × tint) or the generator colour.
- **Compare** ([#879](https://github.com/moritzbrantner/asset-tooling/issues/879)): the **baseline** (left) is a current texture of the family, a shipped preset or a shipped recipe (generated in its own worker with the same module); the **candidate** (right) is the material being edited. Shapes: sphere, a draped cloth shape, a flat swatch, **on the body** (garment families: two male bodies in an example outfit from [`review/humanoid-clothing/examples.json`](../review/humanoid-clothing/examples.json), the baseline with the library's textures or a chosen material on every zone of its family, the candidate likewise, in the outfit's own colours; rest pose), a **ground patch** (16 m, 1.8 m stand-ins), a **tiled field** (the material over 110 m, with posts at 5, 10, 25, 50 and 100 m and a stand-in, to see repetition and mip filtering at distance) or, for wood, the real **settlement crates** ([below](#real-asset-comparison)). The **layout** puts both sides in one scene, side by side (the original view), or draws each alone through the same camera: *split* (each half centred) or *wipe* (one frame, a draggable divider). A **style reference** shows one of the existing game-camera captures listed in [style references](style-references/README.md) (plus the crate pilot's renders) in the corner, for scale and finish only. *Capture matched pair* downloads the baseline and the candidate each alone, full frame, through the same camera and light, as two PNGs and a `material-studio-capture-v1` JSON (camera, light, view, the candidate's base-colour SHA-256, the link).
- **Camera** (shared by both sides): *Close* or the Greyhaven *game camera* (12 m, 0.42 rad pitch, 50°), and the exact distance, pitch, yaw and field of view, which follow orbiting and can be typed. A camera moved or typed is kept in the address, so a link reopens the same view; a new shape or crate selection starts from its own camera.
- **Light** (shared by both sides): a review setup (*Review*, the original light; *High sun*; *Low sun, grazing*; *Overcast*: review lights, not the game's), then the sun's direction, height and strength, the room environment and the sky fill, exposure in EV and the tone mapping (ACES filmic, AgX, Khronos neutral or none).
- **Maps:** both sides flat in any channel (or a recipe layer's mask beside the composed colour), tiled 3×3, 8×8 or 16×16, at any **mip level**: the candidate's and a material baseline's 2×2 box chain (the one the [evidence](#evidence) checks for seams); a current texture's own KTX2 levels from the kit's encoder where the extraction wrote them, else the box chain of its level 0. Captions give each level's size and texels per metre.
- **Export:** *Download preset JSON* (or *recipe JSON*), *Save to presets folder* (or *recipes folder*; local server only, and only from its own page: validates and writes `examples/procedural-materials/presets/<id>.json` or `recipes/<id>.json`), the build command and *Open JSON…*, which loads a saved preset or recipe. The page's address holds the whole state, recipe included, so a link reopens it. The status line shows the base colour's SHA-256, which the CLI's build of the downloaded file matches. A preset with a parent downloads, saves and opens as a derived preset. Below it, **Seed variants** draws a [contact sheet](#seed-variants) (`?seeds` opens it) and the **Evidence** panel measures the material ([Evidence](#evidence)).

### Real-asset comparison

The crate view loads the released `settlement-props` crate, crate stack and apple crate (all three or one, *Asset*) from the fetched bundles. The candidate goes on the boards' `outpost-wood`, the frame's `outpost-timber` or both (*Candidate on*); the kit material is cloned and only its textures replaced, so samplers, factors and the glTF normal convention stay. The boards' colour factor becomes white; the frame keeps the kit's dark tint as its base colour factor, as in the [pilot](#pilot-settlement-crates). The baseline is the kit as released, or a shipped preset or recipe on the same slots. The note gives the texel density against the kit's.

A matched pair is evidence for a review, not approval: the views are three.js with a room environment and one sun, not render-engine or the game, and the owner judges replacements in the consuming game ([style references](style-references/README.md)).

## Headless build

```sh
bun scripts/build-procedural-material.ts [preset.json | recipe.json | directory ...] [--out <dir>] [--ktx2] [--evidence]
    [--seeds <count> [--seed-group base|layer:<id>] [--sheet-cell 64|128|256]]
```

Without arguments it builds every shipped preset and recipe into `.artifacts/procedural-materials/build/<id>/`: one PNG per channel and `provenance.json` with the generator name, version and source SHA-256, the normalized preset and its hash, and each channel's canonical RGBA8 and PNG hashes (plus `meanShade` for garment families). `--ktx2` also encodes what the consumer would load, as the kits do (`ktxArguments`, wrapped mip filtering): garment families the neutral shading (ETC1S) and normal (UASTC); terrain and scenery the base colour (ETC1S), normal (UASTC) and ORM (ETC1S), terrain's normal and ORM at half size; roofs also the wear mask (UASTC). KTX2 bytes depend on the recorded `ktx` version; PNG and canonical hashes do not depend on the machine. The 33 presets before the fits (#882) built in about 40 s. `--evidence` adds `evidence.json` ([Evidence](#evidence)). Provenance also records the texel density (`texelDensity`) and, for a derived preset, its `inheritance`; `--seeds` adds `seeds/sheet.png` and `seeds/seeds.json` ([seed variants](#seed-variants)).

## Physical scale

[#878](https://github.com/moritzbrantner/asset-tooling/issues/878), [`src/procedural-material-scale.ts`](../src/procedural-material-scale.ts). The existing scale inputs stay what they were: a preset's `metresPerTile`, a layer preset's own tile (a whole number of repeats of the base) and mask terms' `scaleMetres` and `radiusMetres`, which are already metres. What was missing is what the generator's per-tile parameters mean physically and the texel density, so the module adds no generator input:

- **Feature sizes.** `PHYSICAL_PARAMS` names the parameters that count features per tile (boards, threads, stones, courses, blade and pebble cells, …; size = tile ÷ value, and `boardsPerRow` 0 is a board the whole tile long) or measure them in tiles (roof unit widths and joint; size = value × tile). Material Studio shows each one's size in cm beside its slider; typing a size picks the parameter's nearest valid value (on its step), and a size no valid value reaches fails instead of clamping.
- **Keep feature sizes.** With the box ticked, changing metres per tile moves each applicable physical parameter to keep its size in metres (the crate at 2 m gets 16 boards, still 12.5 cm); the status line shows how far snapping moved a size. A tile whose sizes need a value outside a parameter's range fails with the reason (a 2 m shingle roof would need more than 64 units). Unticked, the parameters stay and every feature scales with the tile, as before. Parameters of another pattern never change.
- **Texel density.** Texels per metre of the base (size ÷ metres per tile) and of each material layer (its own size over its own tile), whether they agree, and, in the crate view, against the kit's `outpost-wood`, measured from the loaded kit texture's width over the Builder's 1 m tile. The shipped worn crate is 512 px/m in the base, the dirt and the moss, the same as the kit; the view's note says so.

## Inherited presets

A derived preset (#878, [`src/procedural-material-presets.ts`](../src/procedural-material-presets.ts)) is still a `procedural-material-preset-v1` document, without `family` or `params`:

```json
{ "schema": "procedural-material-preset-v1", "id": "roof.shingle.worn", "label": "…",
  "extends": { "id": "roof.shingle", "sha256": "0d1575a2c516…" },
  "overrides": { "params": { "moss": 1, "grime": 1, "missing": 1 } } }
```

- `extends` names a preset of the library (the shipped presets, plus any named on the command line or opened in the page) and **pins** the SHA-256 of its effective preset's canonical JSON (the build's `presetSha256`). The pin versions everything the parent contributes, its family defaults included: when the parent or a default it relies on changes, the child fails with both hashes until someone reviews its effective values and re-pins it. Nothing changes silently.
- `overrides` lists exactly what the child changes: `seed`, `size`, `metresPerTile` and individual `params`. Everything else is inherited; a family is never overridden.
- The effective preset is an ordinary complete preset under the child's id, and it is all the generator, layers, evidence and hashes see. So turning a complete preset into a derived one with the same effective values keeps its identity and bytes: `roof.shingle.worn` and `roof.shingle.rich.worn` now extend their pristine presets, with the same `presetSha256` and the same pinned pixels as before.
- Fails closed: a missing parent, a preset extending itself, a cycle (`x → y → x`), chains deeper than 8, a stale pin, unknown fields or parameters, an override equal to the inherited value, no override at all, and any effective value the generator rejects.
- Provenance and the Studio show where each effective value comes from: `override`, `inherited` (with the preset that set it), `preset` (set in a root preset) or `default` (the family default of the generator version).

Material Studio's *Derive from …* starts a child of the current library preset; each edit then becomes an override, and the export is computed as the difference from the parent (`derivePresetDocument`), so it never repeats inherited values. A recipe embeds its complete base preset, as before.

## Seed variants

[`src/procedural-material-variants.ts`](../src/procedural-material-variants.ts). A contact sheet shows up to 16 variants of the current preset or recipe that differ in one **seed group**: `base` (the base preset's seed; through it the default pattern of every mask follows) or `layer:<id>` (that layer's own seeds only: a material layer's preset seed and each noise or cells term's seed, as terrain detail layers have their own seed groups, #139). Variant 0 is the input unchanged, so the first cell carries the base's identity. Variant *k*'s seeds derive from the old seed, the group name and *k* only, so a variant does not move when the count, the layer order or another group changes. A `layer:dirt` variant leaves the base surface's bytes and the other layers' settings as they were.

Each cell is the tile's base colour lit by a fixed light over its normal map, box-filtered to half the cell and drawn 2×2 so the wrap shows; labels stay outside the pixels. With exact arithmetic only, the CLI (`--seeds`) and the page draw the same bytes: with generator version 2 the sheet of `wood.planks.crate` (8 × 128) is `3a9e50fca0f1…`, of `roof.shingle.worn` `f3f933abfa70…` and of the worn crate's `layer:dirt` (4 × 128) `59d57c8ef9c3…` in Bun (version 1's sheets matched in Bun, the local Studio and the Pages build). `seeds.json` lists each cell's id, changed seeds, effective-input hash and base-colour hash, and the document that reproduces it: for a preset a derived preset that extends the input and overrides only `seed`, for a recipe the complete recipe. Clicking a cell opens it in the Studio.

## Evidence

`--evidence` ([#880](https://github.com/moritzbrantner/asset-tooling/issues/880)) writes `<id>/evidence.json` beside each build, and Material Studio's **Evidence** panel shows the same report for the material on screen (open it, or add `?evidence` to the address). Both run [`src/procedural-material-evidence.ts`](../src/procedural-material-evidence.ts). It builds on the generator's own tests (#861, #873) and #124's declared texture conventions (colour space, normal Y axis) rather than repeating them: it measures the pixels a reviewer is about to adopt. Every section says whether it is **measured** (computed from these pixels), **estimated** (derived from sizes under stated formats) or **not measured here**.

| Section | Basis | What it shows |
| --- | --- | --- |
| Channel hashes | measured | the full SHA-256 of every channel's and mask's canonical RGBA8 |
| Replay | measured | a second generation of the same input gives identical bytes |
| Tiling | measured | the material regenerated half a tile on, against the tile rolled by half (at most 1 byte off, under 0.1 % of values, the generator test's tolerance), per channel; and the wrap edge's mean byte step beside the interior edges' (median and largest) |
| Normals | measured | unit length after decoding (max error ≤ 0.02), no texel with z ≤ 0, opaque, and the Y convention read from the height map: in OpenGL (+Y, glTF) normals lean away from rising height, so a strongly negative correlation is a DirectX normal and fails; a weak one (flat or unrelated relief) is *inconclusive* |
| Mean slope | measured | the slope (x / z, y / z) of the mean decoded normal must be within 0.02 (about 1.1°); a scan's tilt fails it ([material sampling](material-sampling.md#normal-maps-mean-slope), #951) |
| Class and sampling | declared | the material's class, sampling and (structured) layout, from the kit when one passes it, otherwise its pattern's class defaults, with the check's verdict ([material sampling](material-sampling.md)) |
| Self-similarity | measured | τ, the 95th percentile of the base colour's lattice-excluded best normalised cross-correlation, for render-engine's repetition evidence ([material sampling](material-sampling.md#self-similarity)) |
| Mip seams | measured | the wrap-edge step of every level of each consumer texture's 2×2 box chain at its shipped size; levels under 32² are shown without a verdict (too few edges to compare with). With `--ktx2` the CLI also transcodes every level of the encoded KTX2 (`ktx extract`) and reports the encoder's own chain |
| GPU residency | estimated | each consumer texture (as `--ktx2` encodes them) with a full mip chain in whole 4×4 blocks at 8 bits per texel: BC7, ASTC 4×4 or ETC2 RGBA8, the convention `report-kit-costs.ts` uses. Also the lower bound (opaque ETC1S transcoded to BC1 or ETC2 RGB, 4 bits) and the uncompressed RGBA8 fallback. The device's transcoder picks the real format |
| KTX2 size | measured, CLI only | the encoded files' bytes with `--ktx2` (they depend on the recorded `ktx` version). The page has no encoder and says so |
| Resolutions | measured (residency estimated) | for each smaller shipped size: texels per metre, the RMS byte error of base colour and normal after box-downsampling and bilinear upsampling back (the detail a smaller texture can no longer show), and the estimated residency |
| Generation time | measured | cold (the first generation of the input in a fresh page worker, or in the CLI process: `generationsBefore` says how many ran earlier) and warm (the shifted run and the replay), with the runtime |
| Negative controls | measured | corrupted copies of the material that each check must reject: the normal's green channel flipped, normals at half length, a 96-byte ramp across the base colour (a tile cut from a larger image) and its mip chain, a half-tile replay off by one texel, the normals tilted by the grass scan's mean slope (0.09, 0.083), and the declaration without its class |
| GPU timings | not measured here | links [render-engine#210](https://github.com/moritzbrantner/render-engine/issues/210), which draws and times these materials. [render-engine#213](https://github.com/moritzbrantner/render-engine/issues/213) is to publish that as a report (`render-engine-material-bench-v1` at `…/render-engine/materials/report.json`) keyed by preset SHA-256; until it is live, `RENDER_ENGINE_MATERIAL_BENCH.published` is false and the panel only links the issues |

`pass` needs an identical replay, exact tiling, valid normals, a mean slope within tolerance, a valid declaration, no assessed mip seam and every control rejected; the CLI writes every build first and then exits non-zero if any report failed. The seam steps of the full-size tile are evidence only: a pattern edge on the tile border (a board joint) is legitimate, and exact periodicity is the verdict.

The deterministic part of the report (everything except `timings`, `gpu` and the CLI's `ktx2`) is hashed into `evidenceSha256`. It uses only exact arithmetic, so Bun and Chromium agree: with generator version 2 the worn crate's is `7fc78874084f12eb…` in Bun (version 1's matched from the CLI and in the Pages build's panel). The 33 presets before the fits (#882) and the worn crate passed, with every control rejected.

## Reference-guided fitting

[#882](https://github.com/moritzbrantner/asset-tooling/issues/882), an experiment: can a bounded parameter search fit an existing preset to a licensed reference scan better than tuning it by eye? [`src/procedural-material-fit.ts`](../src/procedural-material-fit.ts) holds the metrics and the search, [`scripts/fit-procedural-material.ts`](../scripts/fit-procedural-material.ts) runs it. There is no model runtime: every metric is a few lines of arithmetic over the pixels, every candidate is an ordinary preset of the generator, and the result is an ordinary [derived preset](#inherited-presets) that a person reviews like any other. Nothing is approved automatically; each report says so.

```sh
bun scripts/build-material-fit-reference.ts [--check]   # from the hydrated catalog: git lfs pull --include="assets/canonical/poly-haven.rock-face-03-*/**"
bun scripts/fit-procedural-material.ts [fit.json ...] [--check] [--out <dir>]
```

**Reference.** The Greyhaven terrain's rock layer, Poly Haven's [`rock_face_03`](https://polyhaven.com/a/rock_face_03) (CC0, already catalogued for [`greyhaven-terrain`](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-terrain.md), 2.7 m per tile). `build-material-fit-reference.ts` reads its `diff`, `disp`, `nor_gl` and `arm` maps through the catalog's storage check (a pointer or a byte off the pin fails), decodes them with FFmpeg and reduces the 2048² maps 8×8 to two 256² `rgba8+json` images in [`examples/procedural-materials/fits/references/`](../examples/procedural-materials/fits/references/): *surface* (sRGB colour, height in A, the displacement from its 1st to its 99th percentile as the terrain build does) and *detail* (OpenGL normal, roughness in A). The descriptor `rock-face-03.json` pins both and records every source's catalog id, SHA-256, licence and author, the decoder and the method. The fit reads only these committed files, so it needs no LFS, FFmpeg or network. The left half (128 × 256 texels) trains; the right half is held out and never seen by the search.

**Metrics.** Every candidate is generated at its size and reduced to the reference's 256² with the same box filters (colour in linear light, normals as unit vectors), then measured over a half. Each report repeats these definitions:

| Metric | What it measures | Distance | What it cannot see |
| --- | --- | --- | --- |
| Mean colour | the mean linear RGB | largest relative channel difference | hue variation; a scan's diffuse keeps baked shadow and occlusion |
| Tone distribution | histogram of luminance over its mean (50 × 0.05) and the coefficient of variation | earth mover's distance (in units of the mean) + difference of the coefficients | where pixels are: any rearrangement scores the same |
| Hue variation | covariance of the chromaticity (r, g) after dividing each channel by its mean | Frobenius norm of the difference over the reference's | where the hue varies; camera chroma noise counts |
| Contrast per scale | RMS luminance detail per octave, 1 to 64 texels (Haar box pyramid), over the mean | summed absolute difference over the reference's sum | orientation and phase: straight Voronoi cracks and organic cracks with the same energy per scale score the same; neighbouring octaves leak |
| Relief per scale | share of height detail energy per octave | half the summed absolute difference | depth: the displacement's metres are unknown, so strength goes through the tilt |
| Normal tilt | mean 1 − n.z after averaging normals to 256² | relative difference | steep few versus even many |
| Roughness | mean roughness | absolute difference | variation: the rock pattern's roughness is uniform |

The search minimises the *structure* score (tone + hue variation + contrast per scale + ½ relief, the spec's weights); the *total* adds colour, ½ tilt and ½ roughness. All of it uses exact arithmetic and the generator's rounded sRGB tables, in a fixed order, so Bun and the browser give the same numbers.

**Search.** A spec (`procedural-material-fit-v1`, `examples/procedural-materials/fits/<id>.fit.json`) names the reference (pinned by SHA-256), the start preset (pinned like a derived preset's parent; a changed parent fails with both hashes), the numeric parameters to search and their bounds (inside the family's ranges), the budgets, the weights and the manual tuning to compare with. Stages, each within its budget of evaluations (one generation each; a repeated candidate is a cache hit and costs nothing):

1. *structure*: a coordinate pattern search on the reference's tile, from the start's values: per parameter in name order try +step, then −step, take the first that lowers the structure score; after a sweep without a gain halve every step, down to the parameter's own step;
2. *seeds*: the structure score of 8 seeds derived from the start's (variant seeds of group `fit`), keeping the lowest;
3. *colour*: multiplicative corrections of `colour` towards the reference's mean sRGB bytes (the generator multiplies its sRGB colour by a shade), kept while they help;
4. *normal*: bisection of `normalStrength` towards the reference's tilt;
5. *roughness*: the reference's mean, on the parameter's step.

The fitted preset is written as a derived preset of the start (`presets/<id>.json`, its effective `seed`, `metresPerTile`, `params`), so the Studio, the build, the evidence and the seed sheets treat it like any other. The report (`fits/<id>.report.json`) holds the inputs and their hashes (spec, reference images, start and manual pins, generator and fit sources), the metric definitions, every metric of the start preset as shipped (retiled to 2.7 m with its feature sizes kept), the manual tuning and the fit on both halves, all eight seeds' scores on both halves, every evaluation of the trace and the cost. `reportSha256` covers everything but the measured `timings`. `--check` refits and compares the preset bytes and the report.

The figures below were measured with generator version 1 (#882). Version 2 (#952) changed every lattice hash, so both fits were rerun and their presets and reports rewritten; the reports hold the current numbers (structure on the held-out half: wide fit 1.415, bounded 1.743, manual tuning 1.888, so both fits still beat it); the visual notes below describe the version 1 fits.

**Results** (`stone.rock` → `rock_face_03`; lower is closer; the manual tuning is [`stone.rock.manual.rock-face-03`](../examples/procedural-materials/presets/stone.rock.manual.rock-face-03.json): four edits of colour, cells, cracks, variation and normal strength, by eye from the base colour beside the scan's, made by the implementing agent before any fit ran):

| Candidate | colour | tone | hue var. | contrast/scale | relief | tilt | structure (train / held-out) | total (train / held-out) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `stone.rock` as shipped, at 2.7 m | 2.142 | 0.224 | 0.998 | 0.493 | 0.176 | 0.734 | 1.803 / 2.000 | 4.330 / 4.354 |
| manual tuning | 0.241 | 0.171 | 0.988 | 0.463 | 0.199 | 0.671 | 1.722 / 1.943 | 2.316 / 2.567 |
| fit, wide bounds ([`stone.rock.fit.rock-face-03`](../examples/procedural-materials/presets/stone.rock.fit.rock-face-03.json)) | 0.010 | 0.099 | 0.954 | 0.118 | 0.275 | 0.007 | 1.308 / 1.522 | 1.327 / 1.606 |
| fit, plausibility bounds ([`….bounded`](../examples/procedural-materials/presets/stone.rock.fit.rock-face-03.bounded.json)) | 0.023 | 0.143 | 0.990 | 0.396 | 0.160 | 0.004 | 1.609 / 1.724 | 1.636 / 1.932 |

(Per-metric columns are the training half.) The wide fit searches cells 2–24, cracks 0–1, variation 0–1 and moss 0–0.5; the bounded one is the same search with bounds chosen for a rock face after seeing the wide fit: cells 4–12, cracks at most 0.45, no moss. Both fits beat the manual tuning on every half, mostly by colour, tilt and roughness, where the manual guess was far off (its tilt is a third of the scan's). The seed spread of the structure score is 1.31–1.47 (training) and 1.47–1.57 (held-out) for the wide fit and 1.60–1.74 / 1.72–1.85 for the bounded one, so differences in structure below about 0.15 are within seed noise; the held-out half scores about 0.1–0.2 worse than the training half for every candidate, the manual tuning included, so this is the reference's own variation rather than overfitting.

What the numbers miss, seen in the Studio's matched pairs (game camera, against the released 1024² terrain rock and against the fit reference): both fits run cracks and variation to their upper bounds, because the scan has much more fine-scale contrast than the rock pattern makes anywhere but in its cracks. The wide fit also adds moss and reads as small cobbles with green joints; the bounded one reads as large flagstones with dark joints. Neither reads as a rock face, although both score better than the manual tuning, whose soft mottling with faint cracks is the closest in pattern by eye (its colour is darker and redder than the scan's; the fits' colour and brightness match better). The hue metric shows one reason: the scan's hue varies from red to yellow (its covariance is mostly along r), and no stone parameter varies the hue except moss, which varies it towards green; every candidate scores 0.95–1.0 there. The contrast-per-scale metric shows the other: it cannot tell straight Voronoi joints from organic cracks, so the search buys the scan's fine contrast with joints.

So the experiment's answer, for this generator and reference: the fit sets colour, brightness, normal strength and roughness measurably better and faster than tuning by eye, and a person should take those values; for structure it shows what the generator lacks (a fine grain, and hue variation along the rock's own colours) instead of finding a look, and the metrics prefer an implausible pattern. A fitted preset is evidence for review, never a replacement on its scores.

**Cost.** The wide fit took 80 evaluations (structure 64, seeds 7, colour 2, normal 6; 13 cached repeats) in about 20 s; the bounded one 36 (structure 19, stopping at its smallest steps) in about 7 s; about 0.2–0.25 s per 512² evaluation (Bun 1.4.5 on a Ryzen 7 5700X, measured, in the reports' `timings`). Comparing the three candidates on both halves takes about 2.5 s more. The manual tuning took four rebuilds; a person in Material Studio would spend minutes, not seconds.

**In Material Studio.** The fit references are baselines (*Fit reference: Rock Face 03 …*, the 256² images, also on the Pages site), and the **Reference fit** panel (`?fit`) shows every committed report: the tables above for both halves, the seed spread, the cost, *Open the fit*, *Open the manual tuning*, *Reference as baseline*, and *Measure candidate on screen*, which measures whatever is being edited against the same reference images with the same module and adds it as a column. Locally (`--from`), the 1024² terrain rock from the released bundle is the other baseline. Measured in Chromium, the bounded fit scores exactly the CLI's numbers (structure 1.609 / 1.724).

Review captures (local, not committed): *Capture matched pair* at the Greyhaven game camera, split layout, on the tiled field to 100 m against the fit reference and on the ground patch against the released terrain rock, for the manual tuning and both fits. None of the views is the game's renderer; the comparison is three.js with the review light, and the fitted presets have not been drawn in a game.

## Layered recipes

A **recipe** ([#877](https://github.com/moritzbrantner/asset-tooling/issues/877), `procedural-material-recipe-v1`, [`src/procedural-material-layers.ts`](../src/procedural-material-layers.ts), layers version 2) stacks up to 8 ordered layers over one base preset, each through a procedural mask. There is no second generator: every surface still comes from `generateMaterial`, and the layer module only samples, masks and blends its maps. Recipes ship in [`examples/procedural-materials/recipes/`](../examples/procedural-materials/recipes/) and build with the same CLI; the build adds each layer's final mask as `<id>.mask.<layer>.png` (linear grey) and records the recipe and its hash, the layer module's version and source SHA-256, each mask's mean coverage and how every scale resolved (`scales`).

```json
{ "schema": "procedural-material-recipe-v1", "id": "…", "label": "…", "base": { …a preset… },
  "layers": [ { "id": "dirt", "kind": "material", "preset": { …a preset… }, "opacity": 0.9, "colour": "mix", "normal": "mix", "height": "mix", "mask": [ …terms… ] },
              { "id": "wear", "kind": "adjust", "opacity": 1, "desaturate": 0.5, "lighten": 0.4, "roughness": 0.08, "flatten": 0.4, "mask": [ …terms… ] } ],
  "guides": { } }
```

- **`material` layers** blend another preset of the generator (fine dirt, moss, …) through the mask. Its tile must fit the base tile a whole number of times (1–32), so it keeps its physical scale and still tiles: the worn crate's dirt is 0.5 m and its moss 0.25 m over the 1 m slats. A layer is sampled with wrapped bilinear filtering; with `size × repeat` equal to the base size, as in the shipped recipe, texel for texel. Colour `mix` or `multiply`; normal `mix` (normalised lerp), `detail` (reoriented normal mapping of the layer's relief, faded by the mask, onto the stack) or `keep`; height `mix`, `add` (the layer's relief around 0.5) or `keep`.
- **`adjust` layers** change the stack below: mix towards a `tint`, `desaturate`, `lighten` (scales the linear colour by 1 + lighten), add to `roughness` and `height`, and `flatten` the normal towards flat.
- **Channel semantics.** Base colour blends in linear light and is re-encoded to sRGB through the same rounded tables as the generator's neutral shading. Roughness and metallic blend linearly and the ORM map is rebuilt from them (R 255, G roughness, B metallic). Normals blend as vectors and stay unit OpenGL (+Y) normals; they are never re-derived from height, so each preset keeps its own normal strength. A roof base's wear mask passes through unchanged (layers do not move units). A texel that no layer touches keeps its exact bytes.
- **Masks** are 1–6 terms. Each term's raw value is remapped by `range` (a smoothstep; equal ends make a step), optionally inverted, and folded into the mask so far by `op` (`multiply`, `add`, `subtract`, `max`, `min`; the first term's is ignored); the layer's `opacity` then scales it. Sources:
  - `constant` (`value`);
  - `noise` (fractal; `scaleMetres` feature size, `stretch` times longer along u, the grain of planks, `octaves`) and `cells` (random cells on or off): a whole number of features per tile, the nearest to tile / scale, so masks tile (the effective size is in `scales`; a scale above the tile or under two texels fails);
  - `height` (the stack's height, optionally averaged over `radiusMetres` so a low gap reaches its neighbours: dirt and moss along the slats' gaps), `cavity` (how far the stack lies below its tent-weighted neighbourhood mean: high in crevices, low on convex edges, so inverted it is edge wear) and `slope`. These read the stack **as the layers below left it**, so order matters;
  - `guide`: a saved mask (below).
  A term's noise seed comes from the base seed and the layer id, so adding or reordering layers does not change another layer's pattern; `seed` picks another.
- **Saved guides** follow #140's convention ([terrain recipes](terrain-patches.md)): a guide is declared in `guides` with a portable relative `file` (no `..`), `sha256`, byte length, `width` × `height` and `filter` (`nearest` or `bilinear`), in space `material-tile`: one tile, u along columns and v down rows, pixel centres at ((i + ½) / width, (j + ½) / height), wrapping, so a guide of any size tiles with the material and is never stretched from another space. The file is an opaque grayscale `rgba8+json` image (`src/image-rgba8.ts`). The CLI reads it beside the recipe and checks length, hash, size and grayscale before generating; a failed build leaves the previous output in place. Guides are never modified. A declared guide no mask uses, or a mask naming an undeclared one, fails. The page has no guide files, so recipes with guides build through the CLI only.

Everything else fails closed as presets do: unknown fields, values out of range or not finite, duplicate layer ids, an inverted range, a layer tile that does not divide the base tile.

| Recipe | Base | Layers |
| --- | --- | --- |
| [`wood.planks.crate.worn`](../examples/procedural-materials/recipes/wood.planks.crate.worn.json) | `wood.planks.crate` (1 m, 512²) | edge wear (adjust: inverted cavity × streaky noise, max sparse patches: bleached, lighter, smoother, flattened), dirt (`ground.dirt.fine`, 0.5 m: along the gaps by blurred height × blotches, max stains), moss (`ground.moss`, a short dense grass at 0.25 m, `detail` normal and `add` height, in the gaps × patches) |
| [`wood.planks.crate.branded`](../examples/procedural-materials/recipes/wood.planks.crate.branded.json) | `wood.planks.crate` | a burnt merchant's mark from the saved guide [`guides/crate-brand.rgba8.json`](../examples/procedural-materials/recipes/guides/crate-brand.rgba8.json) (64², bilinear), broken up by fine noise |

The page and the CLI run the same module, so a recipe composes to the same bytes in both (the worn crate's base colour is `23c2dd708e8b…` in Chromium and in Bun). The worn crate composes at 512² in about 0.6 s in the page's worker.

Seen in the Material Studio on the released settlement crates (local screenshots, not committed): at the Greyhaven game camera the worn slats read darker and streakier than the kit's plain wood, with the moss only visible close up. No recipe feeds a release: a recipe becomes a released layer the same way a preset does ([below](#becoming-a-released-layer)).

## Review images

`bun scripts/procedural-material-review.ts --from <mmorpg>/web/public` starts the playground and captures, in [`review/procedural-materials/`](../review/procedural-materials/):

- `sheet-<family>.jpg`: every current texture of the family beside every shipped preset, lit on a sphere (garment families tinted alike: cloth undyed, leather tan, metal iron) and tiled flat.
- `body-cloth-close.jpg`, `body-cloth-game.jpg` (`cloth.wool` on the labourer), `body-leather-close.jpg` (`leather.worn` on the Ranger), `body-metal-close.jpg`, `body-metal-game.jpg` (`metal.steel.brushed` on the steel drop armour). The `-game` shots are the game camera at 1600×1000, cropped 1:1 to the figures: at that distance the current and procedural layers are hard to tell apart.
- `ground-grass-game.jpg`, `ground-gravel-game.jpg`, `ground-cobble-game.jpg`: a preset beside the terrain scan from the game camera.

These are three.js renders with a room environment and one sun, not render-engine; they show the textures at game scale, not final game lighting.

## Pilot: settlement crates

An opt-in `procedural-wood` variant of the settlement props `crate`, `crate-stack` and `apple-crate` ([#868](https://github.com/moritzbrantner/asset-tooling/issues/868)). It shows the generator's wood on real Blender-built props. It is local only: no release reads it, and `settlement-props` keeps its kit textures.

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-procedural-crates.ts --out <directory>
<blender> -b --factory-startup -P scripts/review-procedural-crates.py -- --pilot <directory> --out review/procedural-crates
```

[`scripts/build-procedural-crates.ts`](../scripts/build-procedural-crates.ts) builds the three props with the settlement recipe and spec, so they are the release's own GLBs. It then swaps the images of two materials for procedural presets in the same texture slots:

| Material | Kit today | Pilot preset |
| --- | --- | --- |
| `outpost-wood` (the boards) | `outpost-wood-*`, 1 m per tile | [`wood.planks.crate`](../examples/procedural-materials/presets/wood.planks.crate.json): crate slats: 8 equal boards (12.5 cm) per 1 m tile, each the whole tile long (`boardsPerRow` 0, no end joints), light weathering |
| `outpost-timber` (posts, rims, braces) | the same images, under a dark tint | [`wood.grain.timber`](../examples/procedural-materials/presets/wood.grain.timber.json): continuous grain, under the same tint (its base colour factor) |

Both presets are 512² at 1 m per tile, which is the Builder's UV scale (`TILE` in `outpost.py`, U along the grain). Texel density stays at 512 px/m. Geometry, UVs, tangents, samplers (`LINEAR_MIPMAP_LINEAR`, repeat), factors and the other materials stay byte for byte; the unused kit images are pruned. The swap is done directly with glTF Transform, not through [`scene.material.pbr`](gltf-pbr-materials.md). At the time its `@1` allowed only a non-mipmapped `linear` minification filter, always added an occlusion slot and kept the replaced images, so it would have changed more than the textures; `@2` (#872) keeps the source samplers, adds occlusion only when asked and prunes replaced images. Both variants then go through the kit's KTX2 pass and are exported as `gltf-resources-v1` bundles. `costs.json` holds the costs below (`report-kit-costs.ts`):

| Variant | Textures | KTX2 texture bytes | GPU texture memory (est.) | Bundle download | Triangles (crate / stack / apple) |
| --- | --- | --- | --- | --- | --- |
| `default` (kit) | 3 × 512² | 361 KB | 1.0 MiB | 524 KB | 180 / 720 / 630 |
| `procedural-wood` | 6 × 512² | 442 KB | 2.0 MiB | 607 KB | 180 / 720 / 630 |

The cost is three more textures, because wood and timber stop sharing one set. Draw calls and materials stay the same. In the whole `settlement-props` release, whose nine kit textures take 3.0 MiB, the same switch would add 1.0 MiB. That puts the release at its 4 MB texture-memory budget with almost nothing to spare.

Review images in [`review/procedural-crates/`](../review/procedural-crates/), current on the left and procedural on the right: `game.jpg` from the Greyhaven game camera (12 m, 0.42 rad pitch, 50°) and `close.jpg` from 3.6 m. Both are rendered with Cycles on the CPU over a stand-in ground. At the game camera, the procedural slats' seams read clearly, while the kit's wood reads as one plain surface. The recipe lays each crate plank face to whole boards (`board_faces` in `settlement_props.py`, [settlement props](settlement-props.md#board-faces)), so the slats start and end on the face's edges.

`test/blender/kits/procedural-crates.test.ts` checks that only the wood and timber images change and that a rebuild gives the same GLB bytes. Not verified: the variant has not been seen in mmorpg or render-engine.

## Pilot: Outpost roof

An opt-in procedural variant of the Outpost kit's `outpost.kit.roof` and `outpost.kit.roof-wide` ([#870](https://github.com/moritzbrantner/asset-tooling/issues/870)). It shows the `roof` family on real Blender-built roof modules. It is local only: no release reads it, and `outpost-kit` keeps its recipe textures.

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-procedural-roof.ts --out <directory>
<blender> -b --factory-startup -P scripts/review-procedural-roof.py -- --pilot <directory> --out review/procedural-roof
```

[`scripts/build-procedural-roof.ts`](../scripts/build-procedural-roof.ts) builds the two modules and the wear masks with the Outpost recipe and spec unchanged, so they are the release's own GLBs. It then swaps the `outpost-shingle` images (colour, normal, ORM) for a preset's, in the same texture slots, and does the same for the shingle wear mask (`outpost-wear-shingle`'s base colour). The mask has to come from the preset, because its unit ids belong to the preset's unit layout. Geometry, UVs, tangents, samplers, factors and the other materials (ridge cap, fascia, rafters) stay byte for byte. The swap uses glTF Transform, as [the crate pilot](#pilot-settlement-crates) does, not `scene.material.pbr`. Both variants then go through the kit's KTX2 pass (the mask as UASTC) and are exported as `gltf-resources-v1` bundles.

| Variant | Preset | Look |
| --- | --- | --- |
| `default` | (the kit's `roof_maps`) | today's shingle |
| `procedural-shingle` | [`roof.shingle`](../examples/procedural-materials/presets/roof.shingle.json) | parity port: the kit's seed, base colour, unit widths (0.11–0.22 m), joint, taper and grain, on the same 1 m tile and four courses |
| `procedural-shingle-rich` | [`roof.shingle.rich`](../examples/procedural-materials/presets/roof.shingle.rich.json) | hue variation per shingle, stronger grain, curl, some moss, and shallow chips on the lower edges, bitten corners and splits. It is toned down after review (owner) so it reads calm at the game camera. |

The worn review swaps `roof.shingle.worn` and `roof.shingle.rich.worn` (missing units, moss and grime at full wear) into the recipe's own `wear 1` roof. The slate review swaps [`roof.slate`](../examples/procedural-materials/presets/roof.slate.json) into the slate variant.

Costs of the pilot bundle (both roof modules and the wear masks; `costs.json`, `report-kit-costs.ts`; KB = 1000 bytes):

| Variant | Textures | KTX2 texture bytes | of which the shingle set (colour / ORM / normal / mask) | GPU texture memory (est.) | Bundle download | Triangles (roof / roof-wide) |
| --- | --- | --- | --- | --- | --- | --- |
| `default` | 11 × 512² | 1,383 KB | 366 KB (21.9 / 11.7 / 145.6 / 187.1) | 3.67 MiB | 1,472 KB | 350 / 366 |
| `procedural-shingle` | 11 × 512² | 1,463 KB | 447 KB (21.6 / 6.1 / 169.9 / 249.4) | 3.67 MiB | 1,552 KB | 350 / 366 |
| `procedural-shingle-rich` | 11 × 512² | 1,520 KB | 503 KB (27.0 / 9.9 / 217.0 / 249.4) | 3.67 MiB | 1,609 KB | 350 / 366 |

The textures, their sizes, the materials and the draw calls stay the same, so GPU memory is unchanged. Only the KTX2 bytes grow: the procedural normal carries more detail, and the mask its A channel (UASTC RGBA, still about 1 byte per texel on the GPU). Every Outpost roof module shares the one shingle set, so in the whole `outpost-kit` release the same swap would add about 81 KB (parity) or 137 KB (rich) to its 2.1 MB of textures, and nothing to its GPU memory.

Review images in [`review/procedural-roof/`](../review/procedural-roof/), rendered with Cycles on the CPU, of two `roof` modules (a 4 m run) over a stand-in wall:

- `shingle-pristine-game.jpg`, `shingle-pristine-close.jpg`, `shingle-worn-game.jpg` and `shingle-worn-close.jpg`: kit, `roof.shingle` and `roof.shingle.rich`, left to right;
- `slate-game.jpg` and `slate-close.jpg`: kit and `roof.slate`.
- `shingle-dropped-game.jpg` and `shingle-dropped-close.jpg`: the kit's baked wear 1, then the pristine `roof.shingle` and `roof.shingle.rich` modules whose Blender material drops units from the wear mask as a game shader would (unit id, `floor(uv)` and the module's origin hashed with the game's nested lowbias32, from a per-module table; 7 % at wear 1, the recess by A; holes only, no grime or moss). The build writes each variant's mask as `wear-mask.png` for it.

The game shots use the Greyhaven camera (12 m, 0.42 rad pitch, 50°); the close shots are from 3.5 m.

The parity port matches the kit closely. Its pixels differ, since the noise is the generator's, not numpy's `RandomState`. When worn, both presets keep missing units as a dark brown recess (the wear mask's A) with only a trace of moss, and their moss is lighter than the kit's (owner review): worn reads as damaged, not overgrown. The kit bakes black holes with big green moss blotches. The wear masks keep the kit's R, G and B, so a consumer's wear shader works unchanged on either; A is new (the kit's own masks do not have it yet). The parity and rich presets share one unit layout and one wear mask.

`test/blender/kits/procedural-roof.test.ts` checks three things: only the shingle images change, triangles, texture count, size and GPU memory stay the same, and a rebuild gives the same GLB bytes. Not verified: the variant has not been seen in mmorpg or render-engine, and no wear shader has been run on the procedural mask.

## Surface presets

The tileable surface recipes (`asset-tooling/recipes/surface-textures`, #131) were retired by #955; their 24 presets are procedural-materials presets now, at their 256² size and seed 42. Their controls map onto the families' own: grid cycles become pattern counts, a furrow axis becomes a [turn](#generators), palettes become the colour parameters. The `paper` family and the ground's `tilled` kind were added for them; `ripples` and `rippleCount` are the tilled rows' depth and count.

| Surface preset | Procedural preset | Controls |
| --- | --- | --- |
| `soil-fine`, `soil-coarse` | `ground.soil.fine`, `ground.soil.coarse` | dirt; pebbles and their size |
| `soil-directional` | `ground.soil.raked` | tilled, 24 shallow rows |
| `soil-tilled-shallow`, `-deep`, `-crosswise` | `ground.soil.tilled.shallow`, `.deep`, `.crosswise` | tilled, 4 rows down the tile (turn 1), shallow and deep; 8 rows across |
| `rock-smooth`, `rock-grainy`, `rock-layered` | `stone.rock.smooth`, `stone.rock.grainy`, `stone.slate.layered` | rock with few or more cracks; warm slate beds down the tile (turn 1) |
| `wood-long-grain`, `-short-grain`, `-cross-grain` | `wood.grain.long`, `.short`, `.cross` | grain down the tile (turn 1), straight or wavy with knots; across |
| `paper-fine`, `-coarse`, `-fibers` | `paper.fine`, `.coarse`, `.fibres` | fine or coarse grain and mottle; strong fibres |
| `bark-ridged`, `-deep`, `-fine` | `wood.bark.ridged`, `.deep`, `.fine` | 12, 8 or 24 furrows |
| `grass-short`, `-dense`, `-windswept` | `ground.grass.short`, `.dense`, `.windswept` | blade cells and length; lean 1 |
| `sand-fine`, `-rippled`, `-coarse` | `ground.sand.fine`, `.rippled.fine`, `.coarse` | 12 ripples; pebbles |

The surface recipes' component locks (reusing an accepted height for a recolour) went with them: a colour edit of a procedural preset regenerates the material, and its height, normal and roughness keep their bytes. [Before and after](../review/surface-textures-migration/) shows each old preset (left two columns: colour tiled 2 × 2 and lit by its normal) next to its successor (right two). The old normals were −Y and are lit as such.

## As asset objects

`asset-tooling/recipes/procedural-materials` (`src/procedural-material-assets.ts`) stores a preset's maps in a content-addressed object store for the operation pipeline: `storeProceduralMaterial(root, preset, { channels })` generates the preset and stores colour (sRGB), height, normal (+Y, `normalYAxis: "positive"`) and roughness (linear data) as canonical RGBA8 images, each AssetRef carrying its field, sampling, colour space, the preset's id and SHA-256 and the generator. PNG encoding, `texture.orm.pack`, `material.pbr.bundle@2`, glTF finishing and bundle export take them as they took the surface recipes' channels. `shippedMaterialPreset(id)` reads a shipped preset. The examples `paper-grain`, `rock-materials`, `rock-pbr`, `tilled-soil` and `wood-surfaces` and the [appearance families](material-appearances.md) use it; `bun test test/procedural-material-assets.test.ts` checks the maps, their semantics, replay and the surface presets' directions.

## Wrapped mip chains

A tile sampled with REPEAT must also be mip-filtered as a periodic image, or the smaller levels stop matching across its edges. `ktx create --generate-mipmap` clamps at the edge by default; `ktxArguments` (`scripts/pack-downloads.ts`) takes `{ mipmapWrap: "wrap" }`. `src/tile-mipmaps.ts` encodes one material channel as KTX2 with a wrapped chain (`encodeTileKtx2`) and checks it (`tileMipPeriodicity`): it also encodes the tile rolled by half a tile, rolls each level back and records the largest byte difference; a periodic filter gives zero on every level whose roll is a whole number of 4 × 4 blocks. `bun examples/procedural-materials/mipmaps.ts [preset …]` writes each 256² preset's KTX2 files, `mipmaps.json` (each level's error next to the clamped default's) and normal-map sheets to the ignored `.artifacts/procedural-materials/mipmaps/`; it needs `ktx` and FFmpeg. `test/tile-mipmaps.test.ts` skips without them.

## Becoming a released layer

A preset becomes a released texture only by an owner decision in its own issue and PR:

1. **Garment layer:** add the texture to `GARMENT_TEXTURES` (appending keeps the existing array indices), and in the garment library build take its neutral shading and normal from `generateMaterial(preset)` instead of `garment_textures.py` (or alongside it); `metresPerTile` comes from the preset, roughness and metallic from the preset's ORM mean. The kit's encoding and descriptor stay as they are; mmorpg picks the layer up through the descriptor.
2. **Terrain or scenery layer:** a kit build replaces a scan's maps with the preset's base colour (height into alpha for terrain), normal and ORM, and records the preset and generator in its provenance instead of a catalog source.

The [procedural-materials kit](https://github.com/moenarch-games/kit-nature/blob/main/kits/procedural-materials.md) (#866) is the first release built from these generators: six presets as standalone PBR swatches for render-engine. It does not replace any game layer.

Either way the rolling release republishes and the consumer adopts it in its own PR (Decision 7.1.6). A kernel change that alters any preset's pixels bumps `PROCEDURAL_MATERIALS_VERSION` and its pinned test hashes.

## Not verified

- The on-body view uses the male body at rest (no clip), and three.js, not render-engine or the browser game's `LitMaterial`; no procedural layer has been drawn in either game.
- KTX2 output was encoded and sized but not loaded by a game. Garment layers would ship scalar roughness and metallic; the procedural roughness map is only used in the playground.
- Ground presets repeat visibly every tile at the game camera (as single scans do); the terrain's macro variation is the game's.
- Tests: `bun test test/procedural-materials.test.ts` (preset validation, literal pinned hashes of every shipped preset at its shipped size in every channel, exact periodicity of every pattern and channel at 128² and of every family at 512² (ground also 1024²), neutral shading, normals, page bundles; roofs: preset pins, wear-mask periodicity in all four channels, unit ids, missing-unit order, recesses).
  `bun test test/material-playground-server.test.ts`: the local server serves a directory's `index.html` or 404, saves only from its own origin, and both CLIs answer an option without its value with a usage error.
- Recipes (#877): `bun test test/procedural-material-layers.test.ts` (shipped recipes, pinned replay with masks, periodicity of every channel and mask, untouched texels byte for byte, a full layer replacing the base, linear-light colour, a flat detail normal keeping the base's, layer order, one guide pixel marking exactly its footprint, guide and recipe validation, the CLI's guide loading and a failed build keeping the last output). The crate view uses three.js with the room environment, not render-engine or the game's renderer; no recipe has been drawn in either game.
- Scale, inheritance and seed variants (#878): `bun test test/procedural-material-presets.test.ts` (the converted worn roofs keep their identity, export/import round trip through derived documents and value sources, every invalid or cyclic inheritance, physical sizes and their inverse, retiling with and without kept sizes, the worn crate's texel density, seed derivation, layer groups touching only their layer, the pinned sheet, and the CLI's inheritance provenance and sheet whose documents rebuild to each cell). Texel density is compared on the released crates in three.js only; no derived preset or variant has been drawn in a game.
- Evidence (#880): `bun test test/procedural-material-evidence.test.ts` (every family passes with every control rejected, literal channel hashes, the worn crate's pinned digest and its repeat, each check rejecting its fault, residency arithmetic, resolution rows, the render-engine links, the CLI's `evidence.json`, and with `ktx` the measured KTX2 section). Residency is an estimate: no renderer's actual texture memory or GPU time has been measured here (render-engine#210/#213). The encoder-chain seam check would not notice a clamped mip filter whose edge texels differ only slightly; #131's rolled-tile check covers that for surface channels.
- Reference-guided fitting (#882): `bun test test/procedural-material-fit.test.ts` (the reference images match their pins and the catalog, metrics are zero against themselves, specs fail closed, a small fit twice gives the same bytes and never accepts a worse structure step, committed specs, presets and reports agree, and the bounded fit refits to the committed bytes); `bun scripts/fit-procedural-material.ts --check` refits both and `bun scripts/build-material-fit-reference.ts --check` rebuilds the reference images from the hydrated catalog (FFmpeg 8.0.1; another decoder version may round the JPEG differently). One reference and one family only; the metrics are statistics over a 256² tile, not a perceptual model; the fitted presets have been seen in Material Studio (three.js), not in a game.
