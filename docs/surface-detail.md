# Surface detail

Greyhaven's art direction (mmorpg `docs/ART_DIRECTION.md`, technique #1) wants fine relief on bark, stone and ground from the shader, not from geometry or albedo speckle. render-engine#314 gives `StandardMaterial` a tiling `DetailNormal`, `Moss` and `Wetness` with `SurfaceMask::{Texture(Channel), VertexColor(Channel)}` (three-lighting's `LitMaterial({ detailNormal, moss, wetness })` in the browser). [#1007](https://github.com/moritzbrantner/asset-tooling/issues/1007) supplies what those read:

- one shared set of seamless detail normal maps, the `surface-detail` rolling release;
- per-kit moss and wetness masks, in `COLOR_0`'s alpha;
- `surfaceDetail` descriptor fields, so a consumer wires each material from data.

## The maps

[`surface-detail.ts`](https://github.com/moenarch-games/kit-nature/blob/main/kits/surface-detail.ts) generates eight height fields in [`src/surface-detail.ts`](../src/surface-detail.ts) (no photographs). Each is periodic over the tile: its lattices are the procedural-materials generator's periodic `fbm`, `gradientNoise` and `worley`, domain-warped by periodic noise. Its slopes are scaled to an RMS slope of 0.45 (`DETAIL_RMS_SLOPE`), so every map uses the 8-bit range alike and `strength` alone sets how strong a class reads. The normal is OpenGL (+Y), 512 px, KTX2 UASTC with wrapped mips. It needs `ktx`, no Blender, LFS or network, and builds in seconds.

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

`tileMetres` is the metres one repeat covers; `strength` is the recommendation for the map's material classes (render-engine `DetailNormal::strength`, 1 the map as authored). The fade is render-engine's default, full to 8 m and gone beyond 24 m. Each map is the normal texture of a swatch entry (a flat grey quad two repeats a side, like the [procedural-materials kit](https://github.com/moenarch-games/kit-nature/blob/main/kits/procedural-materials.md)'s), and the `surface-detail-descriptor` attachment on the first entry (also `surface-detail.descriptor.json` beside the tar, schema `surface-detail-descriptor-v1`) lists every map's key, classes, tile, strength, grain direction, mean slope and canonical RGBA8 SHA-256. The bundle is 2.4 MB: eight materials, 2.8 MB of texture memory.

![The eight maps lit from the upper left, tiled 2 × 2, over their normals](../review/surface-detail/maps.jpg)

### uvScale

render-engine samples the detail at `TEXCOORD_0 × uv_scale`, so the scale depends on each kit's texel density: `uvScale = metresPerUv / tileMetres`, where `metresPerUv` is the square root of a material's summed world area over its summed UV area (`metresPerUv`). A kit that uses a map writes the result into its descriptor (below), so a consumer never measures it.

## Masks

A mask is per vertex, in `COLOR_0`'s alpha: render-engine's `SurfaceMask::VertexColor(Channel::A)`, three-lighting's `'vertexColor.a'`. Alpha is free on opaque materials, and render-engine's vertex colour tints only RGB. `writeVertexMasks` writes it from each level's own positions and creases. A material without a mask keeps alpha 1.

Moss grows in clumps, never as a sheet. The first masks (a 0.3 floor everywhere plus a 1.2 m band at each piece's own foot) covered short and stacked pieces whole: column drums, plinths and the sealed tomb's lid went evenly green in mmorpg (#1749's review). The mask is now `clump × cluster × where`:

- `clump`: object-space noise of `clumpMetres` (0.45 m) above `clumpThreshold`, a narrow step, so a vertex is mostly in a clump or out of it;
- `cluster`: a coarser noise of `clusterMetres` (1.8 m), so clumps gather on parts of a piece and leave the rest bare;
- `where`: `open` (0.35) on open faces, plus `edge` (0.6) at creases (edges, corners and the joints between blocks: positions whose faces turn by more than about 25°), plus `ground` (0.6) in the damp band at the foot.

An open face therefore never passes about a third of full moss, and full clumps sit at edges, corners and the foot. A kit does not know the ground a piece will stand on, so the band is `min(reach, groundShare × height)`: the lower quarter of a tall piece, up to 1.2 m. It fades out on short pieces (none under `shortHeight` 1 m, all from `tallHeight` 2.5 m), and a short piece also takes half the open term, so drums, lids and caps keep only sparse clumps at their edges.

`mossCoverage` measures it with the geometric normal: the moss factor's mean over the surface, and the share of up-facing area whose factor is above 0.5. On the shipped pieces, upright, that share is 0–29 % (the obelisk), and 0–36 % for a piece lying on its side (a fallen broken column). Before the change it was 46–100 %. The kit suites fail a piece above 40 %.

| Piece | Tops mossed, before | After (upright) | After (lying) |
| --- | --- | --- | --- |
| monuments column drum | 46 % | 13 % | 17 % |
| monuments broken column | 74 % | 16 % | 36 % |
| monuments sealed mausoleum (the tomb lid) | 92 % | 7 % | 9 % |
| monuments memorial wall | 94 % | 6 % | 2 % |
| monuments obelisk | 90 % | 29 % | 21 % |
| shrine pillar-broken | 100 % | 1 % | |
| shrine floor | 100 % | 1 % | |
| shrine altar | 98 % | 0 % | |

![Before and after: the sealed tomb's lid](../review/surface-detail/moss-lid.jpg)
![Before and after: a broken pillar's plinth](../review/surface-detail/moss-pillar-broken.jpg)
![Before and after: column drums, one fallen](../review/surface-detail/moss-drum.jpg)

The rest of the green on the drums and plinths is the monuments' baked albedo moss, which this leaves unchanged.

`RUIN_MOSS_MASK` holds those numbers. Moss is `GREYHAVEN_MOSS`: a muted olive between the guide's olive and sap green (linear `0.07, 0.10, 0.035`), on ledges, broken tops and tilted faces (`facing 0.35`, `softness 0.25`) rather than only flat tops, flattening the relief under it by 0.6. `SOAKED` mirrors render-engine's `Wetness::SOAKED` by a mask; a shore line (`WetHeight`) is the consumer's, since only it knows the water level.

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
| [monuments](https://github.com/moenarch-games/mmorpg/blob/develop/kits/monuments.md) (the Wolfrun ruins) | `monument`, `monument-hall` | `stone-coursed` | 0.7 | moss, `RUIN_MOSS_MASK` |
| | `monument-ruin` | `stone-coursed` | 0.85 | moss, `RUIN_MOSS_MASK` |
| [shrine](https://github.com/moenarch-games/mmorpg/blob/develop/kits/shrine-kit.md) | `shrine-stone` (masonry) | `stone-coursed` | 0.85 | moss, `RUIN_MOSS_MASK` |
| | `shrine-stone-props` | `stone-coursed` | 0.7 | moss, `RUIN_MOSS_MASK` (the stone props, #1000) |
| | `shrine-rock` (cave) | `stone-rough` | 0.85 | none |

The monuments descriptor stays `monuments-descriptor-v1` (it has no published schema; the fields are additive). The shrine's published `shrine-kit-descriptor-v2` schema forbids unknown properties, so the shrine kit moves to [`shrine-kit-descriptor-v3`](../schemas/shrine-kit-descriptor-v3.schema.json): v2 plus the two optional fields. Old-growth trunks and roots, mossy boulders, river stones and lake banks follow on #1007.

## Previews

The ruins in render-engine (PR #316's `examples/support/kit.rs` loader, as mmorpg loads kits) at 1600 × 1000: the monuments' memorial wall, broken column and a fallen column drum, and the shrine's broken pillar, on a plain ground with the soil map, under a low sun. Left to right: off, detail, detail plus moss by the mask.

![Wide](../review/surface-detail/ruins-wide.jpg)
![Close on the wall top](../review/surface-detail/ruins-close.jpg)
![The fallen drum](../review/surface-detail/ruins-drum.jpg)

The [style check](style-conformance.md) over local builds of the three releases (2026-12-08) scores the monuments and shrine entries exactly as before (the masks touch only `COLOR_0`'s alpha, the albedo is unchanged) and every surface-detail swatch 0.

## Edit

Change a field in `FIELDS` or a row of `DETAIL_MAP_TABLE` in `src/surface-detail.ts`, rerun `bun kits/surface-detail.ts` in kit-nature, pin `PINNED_512` anew in `test/surface-detail.test.ts` and bump `SURFACE_DETAIL_VERSION`. A kit's materials and mask rules sit at the top of its build script (`MONUMENT_SURFACE_DETAIL`, `SHRINE_SURFACE_DETAIL`).
