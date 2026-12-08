# Surface detail

Greyhaven's art direction (mmorpg `docs/ART_DIRECTION.md`, technique #1) wants fine relief on bark, stone and ground from the shader, not from geometry or albedo speckle. render-engine#314 gives `StandardMaterial` a tiling `DetailNormal`, `Moss` and `Wetness` with `SurfaceMask::{Texture(Channel), VertexColor(Channel)}` (three-lighting's `LitMaterial({ detailNormal, moss, wetness })` in the browser). [#1007](https://github.com/moritzbrantner/asset-tooling/issues/1007) supplies what those read:

- one shared set of seamless detail normal maps, the `surface-detail` rolling release;
- per-kit moss and wetness masks, in `COLOR_0`'s alpha;
- `surfaceDetail` descriptor fields, so a consumer wires each material from data.

## The maps

[`scripts/build-surface-detail.ts`](../scripts/build-surface-detail.ts) generates eight height fields in [`src/surface-detail.ts`](../src/surface-detail.ts) (no photographs). Each is periodic over the tile: its lattices are the procedural-materials generator's periodic `fbm`, `gradientNoise` and `worley`, domain-warped by periodic noise. Its slopes are scaled to an RMS slope of 0.45 (`DETAIL_RMS_SLOPE`), so every map uses the 8-bit range alike and `strength` alone sets how strong a class reads. The normal is OpenGL (+Y), 512 px, KTX2 UASTC with wrapped mips. It needs `ktx`, no Blender, LFS or network, and builds in seconds.

| Map (`surface-detail.<map>`) | What | `tileMetres` | `strength` |
| --- | --- | --- | --- |
| `stone-coursed` | dressed stone: pecked tooling pits, faint claw marks, grit | 0.6 | 0.7 |
| `stone-rough` | rough split stone: chips, broken fractures, grit | 0.8 | 0.85 |
| `bark-broadleaf` | oak and beech: wavy fissures along V between ridges | 0.5 | 0.9 |
| `bark-conifer` | pine and yew: flaking plates split by fissures | 0.5 | 0.85 |
| `ground-soil-litter` | crumbs, clods and ragged litter fragments | 0.75 | 0.7 |
| `ground-gravel` | packed small pebbles in grit | 0.6 | 0.8 |
| `plaster` | lime plaster or mortar: trowel undulation, sand grain, patches of hairline crazing | 0.6 | 0.5 |
| `wood-planks` | sawn wood: grain along U, fibres, small checks | 0.4 | 0.55 |

`tileMetres` is the metres one repeat covers; `strength` is the recommendation for the map's material classes (render-engine `DetailNormal::strength`, 1 the map as authored). The fade is render-engine's default, full to 8 m and gone beyond 24 m. Each map is the normal texture of a swatch entry (a flat grey quad two repeats a side, like the [procedural-materials kit](procedural-materials-kit.md)'s), and the `surface-detail-descriptor` attachment on the first entry (also `surface-detail.descriptor.json` beside the tar, schema `surface-detail-descriptor-v1`) lists every map's key, classes, tile, strength, grain direction, mean slope and canonical RGBA8 SHA-256. The bundle is 2.4 MB: eight materials, 2.8 MB of texture memory.

![The eight maps lit from the upper left, tiled 2 × 2, over their normals](../review/surface-detail/maps.jpg)

### uvScale

render-engine samples the detail at `TEXCOORD_0 × uv_scale`, so the scale depends on each kit's texel density: `uvScale = metresPerUv / tileMetres`, where `metresPerUv` is the square root of a material's summed world area over its summed UV area (`metresPerUv`). A kit that uses a map writes the result into its descriptor (below), so a consumer never measures it.

## Masks

A mask is per vertex, in `COLOR_0`'s alpha: render-engine's `SurfaceMask::VertexColor(Channel::A)`, three-lighting's `'vertexColor.a'`. Alpha is free on opaque materials, and render-engine's vertex colour tints only RGB. `writeVertexMasks` writes it from each piece's own positions, so every level of a piece agrees: `base`, plus `ground` within `reach` metres of the piece's lowest point (damp feet), plus `patch` where an object-space noise of `patchMetres` is high. It varies over metres; the shader's facing term and the normal maps add the fine shape. A material without a mask keeps alpha 1.

`RUIN_MOSS_MASK` is `{ base 0.3, ground 0.45, reach 1.2 m, patch 0.7, patchMetres 1.2 }`. Moss is `GREYHAVEN_MOSS`: a muted olive between the guide's olive and sap green (linear `0.07, 0.10, 0.035`), on ledges, broken tops and tilted faces (`facing 0.35`, `softness 0.25`) rather than only flat tops, flattening the relief under it by 0.6. `SOAKED` mirrors render-engine's `Wetness::SOAKED` by a mask; a shore line (`WetHeight`) is the consumer's, since only it knows the water level.

## Descriptor fields

A kit that takes surface detail (`KitSurfaceDetailSpec`: per material its map, optional strength, and moss or wetness with its mask rule) gets two additive fields from `kitSurfaceDetail`:

- top-level `surfaceDetail` (schema `surface-detail-fields-v1`): `release: "surface-detail"` and per material name
  - `detailNormal`: `map`, `key` (the swatch entry whose normal texture to bind), `tileMetres`, `uvScale` (the kit-wide one, weighted by each entry's area), `strength`, `fadeStart`, `fadeEnd`;
  - `moss` (`color`, `perceptualRoughness`, `amount`, `facing`, `softness`, `flatten`, `mask`) and/or `wetness` (`amount`, `darkening`, `perceptualRoughness`, `mask`), named as render-engine's fields;
- each entry's own `surfaceDetail`: `{ <material>: { uvScale } }`. Pieces baked into one atlas can differ several times in texel density (the monuments' column drum 8.3, the walk-in mausoleum 70.5), so a consumer that makes a material per entry uses this one; one that shares a material across the kit takes the kit-wide value.

```rust
let fields = &descriptor["surfaceDetail"]["materials"]["monument-ruin"];
material.detail_normal = Some(DetailNormal {
    strength: fields["detailNormal"]["strength"].as_f64()? as f32,
    ..DetailNormal::new(detail_textures[fields["detailNormal"]["key"].as_str()?], entry_uv_scale)
});
material.moss = Some(Moss { mask: SurfaceMask::VertexColor(Channel::A), color, ..Moss::FOREST });
```

## Kits

| Kit | Material | Map | Strength | Mask |
| --- | --- | --- | --- | --- |
| [monuments](monuments.md) (the Wolfrun ruins) | `monument`, `monument-hall` | `stone-coursed` | 0.7 | moss, `RUIN_MOSS_MASK` |
| | `monument-ruin` | `stone-coursed` | 0.85 | moss, `RUIN_MOSS_MASK` |
| [shrine](shrine-kit.md) | `shrine-stone` (masonry) | `stone-coursed` | 0.85 | moss, `RUIN_MOSS_MASK` |
| | `shrine-limestone` | `stone-coursed` | 0.7 | moss, `RUIN_MOSS_MASK` |
| | `shrine-mortar` | `plaster` | 0.5 | moss, `RUIN_MOSS_MASK` |
| | `shrine-rock` (cave) | `stone-rough` | 0.85 | none |

The monuments descriptor stays `monuments-descriptor-v1` (it has no published schema; the fields are additive). The shrine's published `shrine-kit-descriptor-v2` schema forbids unknown properties, so the shrine kit moves to [`shrine-kit-descriptor-v3`](../schemas/shrine-kit-descriptor-v3.schema.json): v2 plus the two optional fields. Old-growth trunks and roots, mossy boulders, river stones and lake banks follow on #1007.

## Previews

The ruins in render-engine (PR #316's `examples/support/kit.rs` loader, as mmorpg loads kits) at 1600 × 1000: the monuments' memorial wall, broken column and a fallen column drum, and the shrine's broken pillar, on a plain ground with the soil map, under a low sun. Left to right: off, detail, detail plus moss by the mask.

![Wide](../review/surface-detail/ruins-wide.jpg)
![Close on the wall top](../review/surface-detail/ruins-close.jpg)
![The fallen drum](../review/surface-detail/ruins-drum.jpg)

The [style check](style-conformance.md) over local builds of the three releases (2026-12-08) scores the monuments and shrine entries exactly as before (the masks touch only `COLOR_0`'s alpha, the albedo is unchanged) and every surface-detail swatch 0.

## Edit

Change a field in `FIELDS` or a row of `DETAIL_MAP_TABLE` in `src/surface-detail.ts`, rerun `bun scripts/build-surface-detail.ts --out <dir>`, re-pin `PINNED_512` in `test/surface-detail.test.ts` and bump `SURFACE_DETAIL_VERSION`. A kit's materials and mask rules sit at the top of its build script (`MONUMENT_SURFACE_DETAIL`, `SHRINE_SURFACE_DETAIL`).
