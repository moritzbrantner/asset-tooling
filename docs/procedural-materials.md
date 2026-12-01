# Procedural materials

Seeded, parameterised texture generators for the material families the games use, and a local playground to try them
beside the current textures ([#860](https://github.com/moritzbrantner/asset-tooling/issues/860)). This is an
exploration: every output is an opt-in preset. No released texture, kit or download budget changes; switching a
release to a procedural layer is a later owner decision (see [Becoming a released layer](#becoming-a-released-layer)).

## Current textures and what consumes them

| Family | Today | Made by | Consumer format |
| --- | --- | --- | --- |
| Cloth, leather, metal | the [garment library](humanoid-clothing.md#textures)'s texture arrays: `wool`, `wool.poor`, `wool.fine`, `linen`, `linen.poor`, `linen.fine`; `leather`, `leather.dark`, `horn`; `brass`, `iron`, `steel` | numpy tile painters in Blender (`adapters/blender/garment_textures.py`, `resident_clothing.py`): FFT-filtered noise, a sine weave, painted patches | 512² KTX2 per layer: base colour as **neutral shading** (ETC1S) and an OpenGL normal (UASTC); roughness, metallic, `metresPerTile` and `meanShade` are scalars in the descriptor; colour is a palette tint per zone. mmorpg stacks each family into a texture array (browser) or draws per layer (native, render-engine). |
| Ground | [`greyhaven-terrain`](greyhaven-terrain.md): grass, forest, path, gravel, rock, mud, sand | CC0 Poly Haven scans | base colour 1024² (height in alpha), normal and AO/roughness/metal 512², KTX2, `tileMetres` per layer |
| Stone, wood | crag kit rock, settlement props `outpost-stone`/`-wood`/`-timber`, Greyhaven nature bark and rocks | Blender recipes, scans | per-kit glTF materials, KTX2 through `ktx2-encodings.ts` |

Both games sample tiling textures by metric UVs (`TEXCOORD_0 / metresPerTile` on garments, world xz / `tileMetres` on terrain), so a procedural layer only has to tile and know its metres per repeat.

## Options considered

- **Blender shader nodes baked headless** (noise, Voronoi, wave): good looks, but every edit is a Blender run, the bake depends on the Blender version, and a page cannot run it live. It stays the tool for meshes and for bakes that need geometry (AO, curvature).
- **Pure code (chosen).** One TypeScript module runs in Bun for the headless build and in the browser for the playground, so the owner moves a slider and sees the result in under a second, and the exported preset rebuilds to the **same bytes** headless. The kernels use only exact arithmetic (`Math.imul` hashes, gradient noise, Worley cells, domain warp, a polynomial `cosTurn` instead of `Math.cos`), so Chromium and Bun agree; the playground shows the base colour's SHA-256 next to the CLI's.
- **Runtime procedural shading** in render-engine or three-lighting: not worth it now. It would need a second implementation per renderer, costs shader time every frame, and the games already sample baked arrays cheaply. Baked textures stay the default; runtime shaders belong to the renderers if ever wanted.

## Generators

`src/procedural-materials.ts`, generator `asset-tooling/procedural-materials` version 1. Every surface is periodic over the tile (integer cycles per tile, wrapped cells and lattices), so it tiles without a seam and mip-filters with wrap. Each preset gives base colour (sRGB), normal (tangent space, **+Y up**, as glTF and both games expect), roughness, metallic, height and a glTF ORM map (R = 1, G roughness, B metallic). The garment families also give the library's neutral shading (linear luminance over its 99th percentile) and `meanShade`, exactly as `build-humanoid-clothing.ts` derives them.

| Family | Patterns | Main parameters |
| --- | --- | --- |
| `cloth` | plain (linen), 2/2 twill (wool), 2×2 basket | threads per tile (multiple of 4), yarn width, ply twist, slub, yarn tone spread, fuzz, wear, stains |
| `leather` | pebbled grain | grain cells, grain depth, creases and their scale, pores, mottle, burnished wear, scratches |
| `metal` | brushed, hammered, cast | brushing, dents and dents per tile, pitting, scratches, rust and rust scale (rust is rough and not metallic) |
| `wood` | planks, grain, bark | boards per tile, joints per row (0: boards the whole tile long, as crate slats), gap, rings per board, grain warp, knots, furrows, weathering, moss, ring contrast |
| `stone` | cobble, rock, slate | stones per tile, gap, rounding, cracks, layers, tone variation, moss, gap colour |
| `ground` | dirt, grass, gravel, sand | grass cover, blade density and length, lean, patchiness, dryness; pebbles; ripples; moisture; soil and plant colours |

Every family also has a colour, a mean roughness and a normal strength. Hover a control in the playground for its meaning; `MATERIAL_FAMILY_SPECS` holds every range, step and default.

A **preset** (`procedural-material-preset-v1`) is the whole input: `id`, `label`, `family`, `seed` (uint32), `size` (128–2048), `metresPerTile` and `params`. Omitted parameters take the family defaults; unknown fields, out-of-range values and off-step whole numbers fail rather than clamp. 28 presets ship in [`examples/procedural-materials/presets/`](../examples/procedural-materials/presets/), at the consumers' sizes (garments 512², ground 1024²) and tile scales.

## Playground

```sh
bun scripts/material-playground.ts --from <mmorpg>/web/public     # then open http://127.0.0.1:4174/
```

`--from` is a fetched-bundle root (mmorpg's `scripts/fetch-bundles.sh` fills `web/public`). The first run extracts the current textures to compare with into `.artifacts/procedural-materials/references/` (`bun scripts/procedural-material-references.ts --from …` does it alone; it needs KTX-Software's `ktx` and FFmpeg). Without `--from` the page still generates, previews and exports. The page is also on the Pages site at `workbench/materials/`, without the comparisons.

- **Material:** family, a shipped preset to start from, seed (🎲 for a new one), size and metres per tile. Every generator parameter is a slider; parameters that only apply to another pattern hide.
- **Look:** for garment families, the palette tint (the library's palette) and whether to show it as the game draws it (neutral shading × tint) or the generator colour; *Compare with* picks the current texture.
- **View:** sphere, a draped cloth shape, a flat swatch, **on the body** (garment families: two male bodies in an example outfit from [`review/humanoid-clothing/examples.json`](../review/humanoid-clothing/examples.json), left with the library's textures, right with the preset on every zone of its family, in the outfit's own colours; rest pose) or a **ground patch** (16 m, current left, procedural right, 1.8 m stand-ins). Light direction, height and strength; *Close* or the Greyhaven *game camera* (12 m, 0.42 rad pitch, 50°). Below, both textures tiled 3×3 in any channel.
- **Export:** *Download preset JSON*, *Save to presets folder* (local server only: validates and writes `examples/procedural-materials/presets/<id>.json`), and the build command.

## Headless build

```sh
bun scripts/build-procedural-material.ts [preset.json | directory ...] [--out <dir>] [--ktx2]
```

Without arguments it builds every shipped preset into `.artifacts/procedural-materials/build/<id>/`: one PNG per channel and `provenance.json` with the generator name, version and source SHA-256, the normalized preset and its hash, and each channel's canonical RGBA8 and PNG hashes (plus `meanShade` for garment families). `--ktx2` also encodes what the consumer would load, as the kits do (`ktxArguments`, wrapped mip filtering): garment families the neutral shading (ETC1S) and normal (UASTC); terrain and scenery the base colour (ETC1S), normal (UASTC) and ORM (ETC1S), terrain's normal and ORM at half size. KTX2 bytes depend on the recorded `ktx` version; PNG and canonical hashes do not depend on the machine. All 28 presets build in about 40 s.

## Review images

`bun scripts/procedural-material-review.ts --from <mmorpg>/web/public` starts the playground and captures, in [`review/procedural-materials/`](../review/procedural-materials/):

- `sheet-<family>.jpg`: every current texture of the family beside every shipped preset, lit on a sphere (garment families tinted alike: cloth undyed, leather tan, metal iron) and tiled flat.
- `body-cloth-close.jpg`, `body-cloth-game.jpg` (`cloth.wool` on the labourer), `body-leather-close.jpg` (`leather.worn` on the Ranger), `body-metal-close.jpg`, `body-metal-game.jpg` (`metal.steel.brushed` on the steel drop armour). The `-game` shots are the game camera at 1600×1000, cropped 1:1 to the figures: at that distance the current and procedural layers are hard to tell apart.
- `ground-grass-game.jpg`, `ground-gravel-game.jpg`, `ground-cobble-game.jpg`: a preset beside the terrain scan from the game camera.

These are three.js renders with a room environment and one sun, not render-engine; they show the textures at game scale, not final game lighting.

## Pilot: settlement crates

An opt-in `procedural-wood` variant of the settlement props `crate`, `crate-stack` and `apple-crate` ([#868](https://github.com/moritzbrantner/asset-tooling/issues/868)). It shows the generator's wood on real Blender-built props. It is local only: no release reads it, and `settlement-props` keeps its kit textures.

```sh
ASSET_TOOLING_BLENDER=<blender 5.2.2> bun scripts/build-procedural-crates.ts --out <directory>
<blender 5.2.2> -b --factory-startup -P scripts/review-procedural-crates.py -- --pilot <directory> --out review/procedural-crates
```

[`scripts/build-procedural-crates.ts`](../scripts/build-procedural-crates.ts) builds the three props with the settlement recipe and spec unchanged, so they are the release's own GLBs. It then swaps the images of two materials for procedural presets in the same texture slots:

| Material | Kit today | Pilot preset |
| --- | --- | --- |
| `outpost-wood` (the boards) | `outpost-wood-*`, 1 m per tile | [`wood.planks.crate`](../examples/procedural-materials/presets/wood.planks.crate.json): crate slats: 8 equal boards (12.5 cm) per 1 m tile, each the whole tile long (`boardsPerRow` 0, no end joints), light weathering |
| `outpost-timber` (posts, rims, braces) | the same images, under a dark tint | [`wood.grain.timber`](../examples/procedural-materials/presets/wood.grain.timber.json): continuous grain, under the same tint (its base colour factor) |

Both presets are 512² at 1 m per tile, which is the Builder's UV scale (`TILE` in `outpost.py`, U along the grain). Texel density stays at 512 px/m. Geometry, UVs, tangents, samplers (`LINEAR_MIPMAP_LINEAR`, repeat), factors and the other materials stay byte for byte; the unused kit images are pruned. The swap is done directly with glTF Transform, not through [`scene.material.pbr`](gltf-pbr-materials.md). That operation allows only a non-mipmapped `linear` minification filter, adds an occlusion slot and keeps the replaced images, so it would change more than the textures. Both variants then go through the kit's KTX2 pass and are exported as `gltf-resources-v1` bundles. `costs.json` holds the costs below (`report-kit-costs.ts`):

| Variant | Textures | KTX2 texture bytes | GPU texture memory (est.) | Bundle download | Triangles (crate / stack / apple) |
| --- | --- | --- | --- | --- | --- |
| `default` (kit) | 3 × 512² | 361 KB | 1.0 MiB | 524 KB | 180 / 720 / 630 |
| `procedural-wood` | 6 × 512² | 442 KB | 2.0 MiB | 607 KB | 180 / 720 / 630 |

The cost is three more textures, because wood and timber stop sharing one set. Draw calls and materials stay the same. In the whole `settlement-props` release, whose nine kit textures take 3.0 MiB, the same switch would add 1.0 MiB. That puts the release at its 4 MB texture-memory budget with almost nothing to spare.

Review images in [`review/procedural-crates/`](../review/procedural-crates/), current on the left and procedural on the right: `game.jpg` from the Greyhaven game camera (12 m, 0.42 rad pitch, 50°) and `close.jpg` from 3.6 m. Both are rendered with Cycles on the CPU over a stand-in ground. At the game camera, the procedural slats' seams read clearly, while the kit's wood reads as one plain surface. The slats are equal in the texture, but the Builder's UVs (1 m per tile, offset at random per part) are not aligned to each face, so the slat at a face's edge can be cut narrower. Aligning them would mean face-aligned UVs in the recipe, which the pilot leaves alone.

`test/blender/kits/procedural-crates.test.ts` checks that only the wood and timber images change and that a rebuild gives the same GLB bytes. Not verified: the variant has not been seen in mmorpg or render-engine.

## Becoming a released layer

A preset becomes a released texture only by an owner decision in its own issue and PR:

1. **Garment layer:** add the texture to `GARMENT_TEXTURES` (appending keeps the existing array indices), and in the garment library build take its neutral shading and normal from `generateMaterial(preset)` instead of `garment_textures.py` (or alongside it); `metresPerTile` comes from the preset, roughness and metallic from the preset's ORM mean. The kit's encoding and descriptor stay as they are; mmorpg picks the layer up through the descriptor.
2. **Terrain or scenery layer:** a kit build replaces a scan's maps with the preset's base colour (height into alpha for terrain), normal and ORM, and records the preset and generator in its provenance instead of a catalog source.

The [procedural-materials kit](procedural-materials-kit.md) (#866) is the first release built from these generators: six presets as standalone PBR swatches for render-engine. It does not replace any game layer.

Either way the rolling release republishes and the consumer adopts it in its own PR (Decision 7.1.6). A kernel change that alters any preset's pixels bumps `PROCEDURAL_MATERIALS_VERSION` and its pinned test hashes.

## Not verified

- The on-body view uses the male body at rest (no clip), and three.js, not render-engine or the browser game's `LitMaterial`; no procedural layer has been drawn in either game.
- KTX2 output was encoded and sized but not loaded by a game. Garment layers would ship scalar roughness and metallic; the procedural roughness map is only used in the playground.
- Ground presets repeat visibly every tile at the game camera (as single scans do); the terrain's macro variation is the game's.
- Tests: `bun test test/procedural-materials.test.ts` (preset validation, pinned hashes, exact periodicity of every pattern and channel, neutral shading, normals, page bundles).
