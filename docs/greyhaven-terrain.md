# Greyhaven terrain materials

The `greyhaven-terrain` rolling release (`greyhaven.terrain.tar`) supplies the ground materials for [mmorpg#525](https://github.com/moenarch-games/mmorpg/issues/525): seven CC0 [Poly Haven](https://polyhaven.com) PBR scans, one per terrain layer. [`scripts/build-greyhaven-terrain.ts`](../scripts/build-greyhaven-terrain.ts) builds it from the hydrated catalog (the 2K JPG maps `diff`, `nor_gl`, `arm` and `disp`, catalogued as `poly-haven.<id>-<map>-2k-jpg` and tagged `greyhaven-terrain`); it needs FFmpeg and KTX-Software's `ktx` CLI (`ASSET_TOOLING_KTX`, or `ktx` on PATH) but no Blender or network. The game owns blending, tiling and placement.

| Stable key | Poly Haven scan | `tileMetres` |
| --- | --- | --- |
| `greyhaven.terrain.grass` | [`forrest_ground_01`](https://polyhaven.com/a/forrest_ground_01) | 2 |
| `greyhaven.terrain.forest` | [`forest_leaves_02`](https://polyhaven.com/a/forest_leaves_02) | 3 |
| `greyhaven.terrain.path` | [`rocky_trail`](https://polyhaven.com/a/rocky_trail) | 2 |
| `greyhaven.terrain.gravel` | [`rocks_ground_02`](https://polyhaven.com/a/rocks_ground_02) | 2 |
| `greyhaven.terrain.rock` | [`rock_face_03`](https://polyhaven.com/a/rock_face_03) | 2.7 |
| `greyhaven.terrain.mud` | [`brown_mud_02`](https://polyhaven.com/a/brown_mud_02) | 1.3 |
| `greyhaven.terrain.sand` | [`sand_01`](https://polyhaven.com/a/sand_01) | 1.5 |

`tileMetres` is the scan's real-world edge (Poly Haven `dimensions` in millimetres / 1000, rounded to 0.01): one texture repeat covers that many metres of ground.

## Entry contract

Each key has variant `default`, a glTF with one mesh: a 1 m × 1 m quad on the XZ plane facing +Y with `POSITION`, `NORMAL`, `TEXCOORD_0` (0..1, u along +X, v along +Z) and `TANGENT` (+X, w = 1). Its one material is named after the layer (`grass`, `forest`, …):

- `pbrMetallicRoughness.baseColorTexture`: RGBA, 1024². RGB is the Poly Haven colour (sRGB). A encodes height: `round(255 × (0.5 + 0.5 × h))`, where h is the `disp` map normalised so its 1st percentile maps to 0 and its 99th to 1 (clamped), so alpha lies in 128..255;
- `metallicRoughnessTexture`: 512², from `arm` (R = ambient occlusion, G = roughness, B = metal), also the `occlusionTexture` (the same image);
- `normalTexture`: 512², from `nor_gl` (OpenGL, +Y), with the scan's mean tilt removed at import and again at pack ([material sampling](material-sampling.md#normal-maps-mean-slope), #951);
- `metallicFactor` 0, roughness factor 1 and a white base colour factor (glTF defaults, so omitted from the JSON), `alphaMode` `MASK` with `alphaCutoff` 0.5, so every texel is opaque;
- one sampler: `REPEAT`/`REPEAT`, `LINEAR_MIPMAP_LINEAR` minification, `LINEAR` magnification.

The 2K maps are downscaled by `scene.textures.resize.gltf@1` (area average; colour in linear light, normals as unit vectors). Then every map ships as KTX2 through `KHR_texture_basisu` (required, no PNG/JPEG fallback), each with a full mip chain, encoded by `ktx create` (#475):

| Map | Encoding | Size per layer |
| --- | --- | --- |
| Base colour (with height alpha) | ETC1S (BasisLZ) qlevel 160, clevel 2, sRGB | about 360 KB |
| Normal (512²) | UASTC quality 2, Zstandard 18, linear | about 330 KB |
| AO/roughness/metal | ETC1S (BasisLZ) qlevel 160, clevel 2, linear | about 60 KB |

Until #681 the base colour was UASTC (about 1.3 MB a layer) and the normals 1024² (about 1.3 MB), an 18.5 MB bundle. ETC1S blurs the scans' finest detail (about 27 dB PSNR against UASTC's 35 dB on the grass, 32.5 dB on the rock), but at the game camera the two render alike and only a 2× close-up shows the softer grain. The normals at 512² are about 4 mm a texel on a 2 m tile, finer than a screen pixel a few metres from the camera. The bundle is now about 5.3 MB, down from 30 MB of PNG and JPEG. On the GPU, Basis transcodes to a format that takes 1 byte per texel (BC7, ASTC or ETC2), a quarter of the RGBA8 the PNGs needed. Consumers need a Basis transcoder. In three.js, register `KTX2Loader` with the `GLTFLoader`.

## Descriptor

The `terrain-descriptor` attachment (on the `grass` entry, schema `greyhaven-terrain-descriptor-v1`) lists per layer: `key`, `variant`, `layer`, `polyHavenId`, `tileMetres`, `meanColor` (the mean RGB of the 1024² base-colour texture in linear light before Basis encoding, 4 decimals, so a client can divide by it and keep only the detail around its own palette) and `provenance` (catalog source ids and sha256 per map, `CC0-1.0`, authors, the Poly Haven evidence URL and the height percentiles used).

Since #951 each layer also declares its `class` (all seven are `stochastic`) and `sampling` (hex tiling with free rotation at 1 repeat, weighted by the height in alpha, 9 m macro variation at ±18 %), which render-engine#263 reads, and records `selfSimilarityTau` and `normal`: the scan's mean normal, the slope removed at import and at pack, and the shipped map's mean normal and slope. [Material sampling](material-sampling.md) describes the fields and has every layer's mean normal before and after. The fields are additive: a reader of the earlier ones is unaffected.

## Edit a local candidate

`--recipe` accepts a JSON file with a `layers` object keyed by the layer names above. Set an entry's `normalScale` from 0 to 8. The default is 1. This adjusts how strongly the scan reacts to light using glTF's `normalTexture.scale`. The PBR texture bytes, scan size and placement are independent of this setting.

```sh
printf '%s\n' '{"layers":{"forest":{"normalScale":0.35}}}' > forest.json
bun scripts/build-greyhaven-terrain.ts --out .artifacts/forest-edit --recipe forest.json
bun scripts/pack-asset-bundle.ts --verify .artifacts/forest-edit/greyhaven.terrain.tar --ref .artifacts/forest-edit/export.ref.json
```

Hydrate the catalog before an offline build with `git lfs pull --include="assets/canonical/poly-haven.*/**"`. The builder records any explicit scale in the pinned terrain descriptor and `lineage.json`. Extract the verified tar into `scenery/greyhaven.terrain` under a private public root, then keep the existing `scenery/greyhaven.terrain/scenes/greyhaven.terrain.forest/default.gltf` binding to preview it with [the published scene composer](asset-bundles.md#composing-a-review-scene-from-published-assets).

## Rock macro variation

The `rock` layer's 2.7 m tile repeats visibly on the escarpment. The [crag kit](crag-kit.md#rock-macro-variation)'s `crag.kit.rock-macro` texture is tileable at 32 m per repeat: sample it at world xz / 32 and multiply the layer's linear base colour by 2 × its linear RGB, as the crag modules do, so crags and escarpment break their repeat the same way.
