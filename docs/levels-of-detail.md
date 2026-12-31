# Levels of detail

[#123](https://github.com/moritzbrantner/asset-tooling/issues/123) adds source-derived levels of detail. It follows the owner answer A of 2026-10-18 and Atlas Decision 5.1.6 (Blender is the finishing tool).

| Level | Variant | Triangles kept | Switch-distance hint |
| --- | --- | --- | --- |
| LOD0 | `default` (or the variant name) | all (the source) | — |
| LOD1 | `lod1` (or `<variant>.lod1`) | about 50 % | 15 m |
| LOD2 | `lod2` (or `<variant>.lod2`) | about 20 % | 35 m |

The switch distances are hints. Each consumer chooses its own selection and culling.

## Kit LOD policy

[#960](https://github.com/moritzbrantner/asset-tooling/issues/960): every kit piece a game draws in numbers ships a declared chain, so consumers can pick levels per hardware tier. The policy is [`src/kit-lod-policy.ts`](../src/kit-lod-policy.ts) and the descriptor format is [`schemas/kit-lod-chain-v1.schema.json`](../schemas/kit-lod-chain-v1.schema.json). A kit adopts it one kit at a time ([kit standard](kit-standard.md#one-issue-one-kit)); the Greyhaven nature bundle is the first ([its chain](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-nature.md#lod-chain)) the monuments the second ([their levels](https://github.com/moenarch-games/mmorpg/blob/develop/kits/monuments.md#levels-of-detail), #975), and the Outpost building kit chains each module and each building layout down to a block impostor ([its levels](outpost-kit.md#levels-of-detail), #992). #1000 chains the [crag kit's](https://github.com/moenarch-games/kit-nature/blob/main/kits/crag-kit.md#levels-of-detail) modules and outcrops, the [limestone rocks'](https://github.com/moenarch-games/kit-nature/blob/main/kits/limestone-rocks.md) outcrops and ledge and the [shrine kit's](https://github.com/moenarch-games/mmorpg/blob/develop/kits/shrine-kit.md#the-stone-props) stone props ([`review/rock-lods/before-after-1000.jpg`](../review/rock-lods/before-after-1000.jpg): the live LOD0, the new LOD0 and the last level of each).

| Level | Triangles (share of LOD0) | Accepted | Drawn by tiers |
| --- | --- | --- | --- |
| `lod0` | the authored piece | — | high, mid |
| `lod1` | about 50 % | 12.5–50 % | high, mid, low |
| `lod2` | about 25 % | 6.25–30 % | high, mid, low |
| `lod3` | about 10 % | 2.5–12.5 % | high, mid, low |
| `lod4` (optional) | a few percent | 0.2–6.25 % | high, mid, low |
| `impostor` | crossed picture planes or a billboard | at most 32 triangles | high, mid, low |

- **Halving.** Every mesh level also keeps at most half the triangles of the level before ([kit standard](kit-standard.md#geometry-and-lods)). A chain may stop before `lod3` only once a level has at most 64 triangles; `lod4` is for pieces drawn in crowds far away (the [humanoid pieces](#humanoid-pieces), [#1002](https://github.com/moritzbrantner/asset-tooling/issues/1002)).
- **Impostors** are for vegetation and small far props, always the last level. Skinned pieces never have a card; the humanoid pieces end in a **skinned proxy** instead (`checkLodChain(..., { impostor: "skinned-proxy" })`): a mesh level over the piece's own rig, at most half the level before, with no card's 32-triangle cap. A skinned piece's `lod4` and impostor may be empty (0 triangles, no silhouette): a piece the figure no longer draws that far, and then every later level is empty too.
- **Tiers.** A tier multiplies every level's `minScreenSize` by its scale, so it switches sooner, and draws only the levels that list it. A tier skips only the finest levels and always draws the last.

  | Tier | GPU | Target | `minScreenSizeScale` |
  | --- | --- | --- | --- |
  | `high` | RTX 3060 Ti | 1920×1080 at 60 fps | 1 |
  | `mid` | GTX 1660-class | 1920×1080 at 60 fps | 1.5 |
  | `low` | Radeon 680M-class (integrated) | 1280×720 at 30 fps | 2, and no `lod0` |

- **Silhouette at the switch.** [`adapters/blender/lod_silhouette.py`](../adapters/blender/lod_silhouette.py) (run by [`src/kit-lod-silhouette.ts`](../src/kit-lod-silhouette.ts)) renders LOD0 and each level orthographically, with the bounding sphere as large as it is on screen where any tier switches to that level (at least 24 px), from three views. The views stand behind the piece (Blender's +Y) and turn through half a circle. That shows every outline of a closed piece, but only the culled back of an open, one-sided sheet that looks to the front: [Studio's levels](geometry-nodes.md#a-sheet-that-faces-away) hand such a sheet to the measure turned half round. They judge a plant's loose leaves and thin stems [by the covered share of each pixel](geometry-nodes.md#leaves-and-twigs) instead, for those are thinner than a pixel at their switches. The coverage overlap (intersection over union, alpha at 0.5) must be at least 0.9 for solid pieces and 0.65 for cut-out foliage, whose thinned cards and smooth far shells change coverage by design (the reviewed Greyhaven bush and conifer shells measure 0.69–0.76). The floor catches a broken level, not a visible but accepted change; review sheets still judge the look.
- **Skinned pieces** declare `rig` (joint count, socket node names, clip names), and every level keeps the same skin, sockets and clips. Measure their silhouettes in the rest pose.
- **Gameplay geometry.** A level never changes collision, hurt or strike volumes. Those stay per piece, beside the chain, and a level carries no fields of its own for them.

### Descriptor format

The descriptor carries the policy once and a chain per piece. Existing fields such as `lodSelection` and `lods` stay as they are, so current consumers keep working until they read the chain.

```json
"lodPolicy": { "schema": "kit-lod-chain-v1", "metric": "projected-bounding-sphere-height-fraction", "referenceFovYDegrees": 60, "rule": "...",
  "tiers": { "high": { "gpu": "...", "resolution": [1920, 1080], "fps": 60, "minScreenSizeScale": 1 }, "mid": { ... }, "low": { ... } } },
"assets": [{ "key": "...", "lodChain": {
  "boundingSphere": { "center": [0, 4.12, 0], "radius": 5.73 }, "coverage": "cutout",
  "levels": [
    { "level": "lod0", "variant": "default", "triangles": 7217, "share": 1, "minScreenSize": 0.1102, "referenceMaxDistance": 90, "tiers": ["high", "mid"] },
    { "level": "lod1", "variant": "lod1", "triangles": 2708, "share": 0.3752, "minScreenSize": 0.0331, "referenceMaxDistance": 300, "tiers": ["high", "mid", "low"], "silhouette": { "iou": 0.91, "pixels": 179 } },
    ...
    { "level": "impostor", "variant": "impostor", "triangles": 16, "share": 0.0022, "minScreenSize": 0, "referenceMaxDistance": null, "tiers": ["high", "mid", "low"], "silhouette": { "iou": 0.9, "pixels": 25 } }
  ] } }]
```

- **Choosing a level.** For tier `t`, walk the levels that list `t` and use the first whose `minScreenSize × scale(t)` is at most the bounding sphere's projected diameter over the viewport height, `radius × instanceScale / (distance × tan(fovY / 2))`. The last level has `minScreenSize` 0. `referenceMaxDistance` is where a level ends for an unscaled instance at the 60° reference on the high tier.
- **Building one.** `lodChain` computes the sphere, shares and screen sizes from the piece's bounds and where each level ends, `measureLodSilhouettes` adds the silhouettes, and `checkLodChain` (shares, halving, impostor, switches, tiers, silhouettes) and `checkLodChainDocuments` (triangle counts, `COLOR_0`, skin, sockets, clips) return the problems. A kit build fails when its chain has any.
- **Making the levels.** Reuse the existing recipes; don't add a simplifier: `nature_lod.py` for vegetation, the [rock steps](geometry-nodes.md#mesh-operations)' Levels of Detail for rocks, `lod.py` for static kits, the meshoptimizer route of [the Ranger pilot](ranger-lod-pilot.md) for skinned pieces, and [`adapters/blender/lod_impostor.py`](../adapters/blender/lod_impostor.py) for impostors: four crossed, two-sided, alpha-cut planes showing Cycles albedo renders of LOD0 in a 2×2 atlas, each side's normals bulging towards the way it faces, or, in its `octahedral` mode (`mesh.impostor.octahedral@1`, #1060), an [octahedral impostor](impostors.md): an atlas of albedo, object-space normals, depth and translucency seen from a grid of directions over the hemisphere or the sphere. Both Blender recipes treat single-sided glTF materials as culled from behind, as games draw them; Cycles itself ignores backface culling.

## Baked levels

[#1024](https://github.com/moritzbrantner/asset-tooling/issues/1024): a collapsed or rebuilt level keeps its outline and loses the shading its triangles carried, so it pops at its switch and reads flat beyond it. A baked level gets that detail back as maps, baked from the most detailed source the recipe has, and draws with one material. It is the shared high-to-low step of the epic [#1029](https://github.com/moritzbrantner/asset-tooling/issues/1029) (a dense source, a cheap game mesh, maps that make it look like the source).

**The bake** ([`adapters/blender/lod_bake.py`](../adapters/blender/lod_bake.py), run by [`src/lod-bake.ts`](../src/lod-bake.ts)'s `bakeLodLevels`):

1. **A source and a level.** The source is any detailed mesh with its Blender materials: a recipe's own sculpt and bake material where it keeps one (the monuments' pieces, `monuments.py` part `bake`; the crag outcrops, `crag.py` with `bake`), so a level is baked as LOD0 is; otherwise LOD0's GLB (`lod_bake.py`'s own route, input `high`). A recipe with a sculpt loads `lod_bake.py` as the declared input `lodbake` and calls `bake_level(level, [sculpt], size, samples, margin)`. The level is joined, welded and smooth-shaded; the source's images are first scaled down to twice the bake's size, since Cycles samples them without mip levels.
2. **Unique UVs.** The level's UVs and colours are dropped and it is unwrapped anew: smart project at 66°, islands evened to one texel density and packed as axis-aligned boxes with 2 texels between them at the level's size (Blender's concave and convex packers run for minutes on some cards of a few dozen triangles).
3. **Cycles, on the CPU**, selected to active, fixed seed, 4 samples per texel: the source's shading normal in **object space** (its normal maps and bumps included), its base colour (through an emission, so neither light nor metal weighs it; `COLOR_0` included, as the glTF importer multiplies it in) and its occlusion, roughness and metallic as one ORM map. Rays start `cage` metres out along the level's normal and reach `reach` metres in, both from where the source lies along the normals: the 95th percentiles out and in over 4,096 points spread across the level by area, each probe starting 1 mm off the level so a surface of the source it lies on is passed over (otherwise a level that coincides with LOD0, such as the Outpost's relief cards, never sees the timbers standing proud of it). A texel whose ray misses, or meets the source from behind (inside an open shell; a fourth bake, of Blender's `Backfacing`), takes the level's own normal and its neighbours' colour; texels outside the islands take their nearest island's. With `occlusion` (levels baked from LOD0: the crag modules), the ORM map's R also takes Cycles' ambient occlusion of the source within a twentieth of the level's size (0.05–0.5 m), the level hidden from those rays: the crevices, joints and roof courses its flatter shape no longer casts. The sculpt routes leave it off, since their colour already carries the cavities.
4. **Packing.** Every baked level of a kit goes on one set of square pages, the smallest power of two that holds them (up to 1024 px, the cap for UASTC normals), each cell at a multiple of its own size so its mips stay inside it. One page is one material (`<kit>-baked`): all of a kit's baked levels draw in one batch. The page's material is double-sided where the levels it stands in for are (all of a page's levels must agree): render-engine's review of the crag ([render-engine#348](https://github.com/moritzbrantner/render-engine/issues/348)) found the single-sided `crag-baked` modules, open relief shells, culled to slivers from behind while their double-sided levels showed their backs (#1038).

The same bake serves the [high-to-low module](high-to-low.md#the-module) (#1038): `bake_level`'s `channel` also bakes onto the level's own unique UVs (`keep`) or onto a second UV set beside its tiling colour (`uv1`, `TEXCOORD_1`), and `maps` picks the maps.

**Encoding.** The normal map is RGB = the mesh's local normal × 0.5 + 0.5, linear, in the glTF's +Y-up frame (Blender's object space swizzled X, Z, −Y); KTX2 UASTC linear like every kit normal map, with full XYZ (no two-channel normal mode, since object-space Z may be negative). The base colour is ETC1S sRGB, the ORM map ETC1S linear, used as both `metallicRoughnessTexture` and `occlusionTexture`. A baked level has a white `COLOR_0` and no tangents: an object-space map needs none, so no tangent basis has to match the bake's.

**Descriptor and glTF.** The baked levels ship **beside** the levels they replace, as variants `<variant>.baked` (`lod2.baked`): mmorpg fetches the crag kit unpinned and reads every normal map in tangent space, so swapping the levels in place would break its far shading before it reads the flag. A baked level's material carries `extras.normalMapSpace: "object"` (render-engine `StandardMaterial::normal_map_space = NormalMapSpace::Object`, three-lighting `new LitMaterial({ normalMapSpace: 'object' })`; render-engine#329). Each baked asset's descriptor entry lists them, and the top-level `lodBake` gives the recipe, the rule and the pages (a kit whose descriptor schema is published, such as the Outpost's v2, would ship them as an attachment of its own instead):

```json
"lodBake": { "recipe": "lod-bake-v1", "rule": "...", "pages": [{ "material": "monument-baked", "edge": 512, "used": 0.703, "doubleSided": true }] },
"assets": [{ "key": "monuments.kit.obelisk", "lodChain": { ... },
  "lodBake": { "levels": [{ "level": "lod2", "variant": "lod2.baked", "triangles": 110, "texels": 128, "material": "monument-baked" }, ...] } }]
```

A consumer that reads object-space normal maps draws a level's baked variant wherever the chain draws that level, with the chain's switches; one that does not keeps the level's own variant. A baked level has the level's triangles (within the weld) and frame.

**Which levels, at what size.** The policy's switches make the far levels small on screen: a monument's `lod2` starts at 6–14 px tall on the high tier and twice that on the low tier, a crag module's at about 24 px, an outcrop's at 50–170 px (the crag's chain distances are not scaled by size). The maps are sized for at least two texels per screen pixel where the low tier switches. `lod1` stays as it is: the low tier draws it from 0 m, where LOD0's own maps (1–2k px) beat any small bake.

| Kit | Levels baked | Source | Texels per level | Page |
| --- | --- | --- | --- | --- |
| `monuments` | every piece's `lod2`, `lod3` (hulls) | the piece's sculpt | 128, 64 | one 512 px page, `monument-baked` |
| `crag-kit` modules | every module's `lod2`, `lod3` (collapses) | LOD0 (the recipe's finest) | 128, 64 | one 1024 px page with the outcrops, `crag-baked` |
| `crag-kit` outcrops | every outcrop's `lod2`, `lod3` (collapses) | the rock's sculpt, colour through the stone grade | 256, 128 | (the same) |
| `crag-kit` outcrops (#1038) | `default`, `lod1`: the normal map alone, onto their own atlas UVs | the rock's sculpt | 2048 or 1024 on the 4096 px atlas (shipped at 1024) | `outcrop-rock-object`, beside `outcrop-rock` ([crag kit](https://github.com/moenarch-games/kit-nature/blob/main/kits/crag-kit.md#object-space-outcrops)) |

**Reproducibility.** On the managed Blender 5.2.2 two bakes of a level are byte-identical (checked on the monuments' statue: GLB and all three maps), and the monuments test builds the kit twice and compares the tars. Blender 5.3's normal-bake variance ([#1006](https://github.com/moritzbrantner/asset-tooling/issues/1006)) is not measured here.

**Review.** A kit build run with `ASSET_TOOLING_LOD_BAKE_REVIEW=<dir>` writes each baked piece's LOD0, its shipped levels and their baked variants as glTF (before KTX2), and [`scripts/lod-bake-review.py`](../scripts/lod-bake-review.py) renders them with Cycles on the CPU at each level's switch (a crop of a 1920 × 1080 frame at the 60° reference: `scale` 1 for the high tier, 2 for the low tier, 4 nearer than any tier draws the level), from three sides under a sun and a sky, and reports the mean 8-bit difference from LOD0 over the pixels either covers and the baked level's silhouette overlap with LOD0 (`errors.json`), with a sheet per piece (LOD0, the shipped level and the baked level 240 px tall, then as the low tier first draws the level, enlarged):

```sh
ASSET_TOOLING_LOD_BAKE_REVIEW=$PWD/review-set bun scripts/build-monuments.ts --out <dir>
"$ASSET_TOOLING_BLENDER" --background --factory-startup --python scripts/lod-bake-review.py -- $PWD/review-set
```

**Results** (2026-12-08, local builds on the managed Blender 5.2.2; every level in [`review/lod-bake/`](../review/lod-bake/)'s `*.errors.json`). Mean 8-bit difference from LOD0 over the pixels either covers, the level as it ships → its baked variant, averaged over each kit's levels:

| Levels | Baked | At the switch (high tier) | Low tier (×2) | ×4 | Better at the switch |
| --- | ---: | --- | --- | --- | --- |
| `monuments` hulls (`lod2`, `lod3`) | 18 | 2.35 → 1.96 | 3.87 → 3.06 | 5.86 → 4.66 | 17 of 18 |
| `crag-kit` modules (`lod2`, `lod3`) | 25 | 3.28 → 2.05 | 4.47 → 2.77 | 5.68 → 3.70 | 25 of 25 |
| `crag-kit` outcrops (`lod2`, `lod3`) | 10 | 9.41 → 6.38 | 12.27 → 8.74 | 14.81 → 10.97 | 10 of 10 |

The one level that gets worse is the walk-in mausoleum's roof `lod3` (1.73 → 3.15): its hull closes the roof underneath, where the sculpt's bake source is darkened by its own occlusion. The large mausoleums' `lod3`s gain least (64 px over 8 m). The baked levels keep their levels' silhouettes (overlap with LOD0 0.85–1.0 where the low tier switches: the same meshes). Sheets: [`monuments.jpg`](../review/lod-bake/monuments.jpg), [`crag-kit.jpg`](../review/lod-bake/crag-kit.jpg); triptychs ([`scripts/review-triptych.py`](../scripts/review-triptych.py), LOD0 as the source): [the statue's `lod2`](../review/lod-bake/triptych/monuments.kit.statue.lod2.baked.material.jpg) (colour difference at the game camera 11.6 without the maps → 7.2 with them), [a climbable face's `lod2`](../review/lod-bake/triptych/crag.kit.face-climb-2.lod2.baked.material.jpg) (13.4 → 8.2) and [a talus outcrop's `lod2`](../review/lod-bake/triptych/crag.kit.outcrop-talus-2.lod2.baked.material.jpg) (13.3 → 9.4; [grey](../review/lod-bake/triptych/crag.kit.outcrop-talus-2.lod2.baked.grey.jpg): the sculpt's relief, which LOD0 carries only in its own map). Blender's review ignores the glTF occlusion map, so the crag modules' baked occlusion is not in these numbers.

| Kit | Materials | GPU textures | Download |
| --- | --- | --- | --- |
| `monuments` | 3 → 4 | 24.0 → 25.0 MiB | 8.02 → 8.70 MB |
| `crag-kit` | 3 → 4 | 16.3 → 20.3 MiB | 5.97 → 7.37 MB |

**The Outpost's cards** were baked too and left out: at 128 and 64 px a module's LOD0 baked onto its `lod2` and `lod3` relief cards is worse than the cards as they ship (mean 9.38 → 11.0 at the switch; better only on the hearth and the verges). The cards already carry an albedo bake of the module and model the timber frame as geometry, while a 6 m card at 128 px turns the painted braces into stairs. Doing better takes 256 px and two more pages (about +8 MiB), and the second UV set [#1029](high-to-low.md#decided) decided for buildings is the way there; it belongs to #1029's buildings slice.


**Not covered.** The trees' and pines' `lod2` hulls ([#1016](https://github.com/moritzbrantner/asset-tooling/issues/1016) is rebuilding the pines; their hulls come with #1029), the greyhaven-nature rocks (Bedded Rock sculpts, beside trees in one kit), the limestone rocks and the shrine's stone props. LOD0's own bakes stay tangent-space while the rock kits ship no tangents, so a consumer shades them in a frame it rebuilds from the UVs rather than the MikkTSpace frame Blender baked against; moving LOD0 to object space is #1029's slice 3. A consumer applies the crag's macro texture to `crag-baked` as to `crag-rock`.

## Recipe

[`adapters/blender/lod.py`](../adapters/blender/lod.py) runs through the pinned Blender script backend ([`src/lod-recipe.ts`](../src/lod-recipe.ts): `LOD_RATIOS`, `generateLodLevel`):

1. It imports the source GLB and removes any clips.
2. It welds coincident vertices. glTF splits vertices at UV and normal seams, and a collapse across those splits shreds the mesh.
3. It applies an edge-collapse **Decimate** to the declared ratio. The collapse interpolates UVs, normals and skin weights, and triangulates.

Node names, materials, the armature and the scene structure are kept, and the images keep their exact bytes. Each level is re-validated through `scene.import.gltf@2`. The receipt observations record the triangles before and after, per mesh.

## Starter kit

Every Greyhaven starter entry, including the #121 variations, gets `lod1` and `lod2` variants. A level shares its LOD0's texture files in the bundle. The descriptor's `lods` list gives each level's variant, ratio, triangle count and switch-distance hint. `buildGreyhavenStarter({lods: false})` skips the levels where Blender is unavailable. The hosted storage job uses this; local runs and releases build the levels.

## Nature bundle

The `greyhaven-nature` trees and bushes use their own recipe, [`adapters/blender/nature_lod.py`](../adapters/blender/nature_lod.py) ([#449](https://github.com/moritzbrantner/asset-tooling/issues/449)). A plain collapse would shred leaf cards. Instead, the tree `lod1` thins and grows the cards, and the tree `lod2` replaces the crown with an opaque, vertex-coloured shell; the rocks' levels come from the [rock steps](geometry-nodes.md#mesh-operations), with smaller baked maps. The same `lod1`/`lod2` variant names apply. Its descriptor gives screen-size switch points (`minScreenSize` of the projected bounding sphere) instead of fixed distance hints. See [Levels of detail](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-nature.md#levels-of-detail) in the nature bundle docs.

## Characters

The Ranger character variants (`default`, `skin.light` and the outfit and skin variants) ship **no** levels of detail. The owner dropped them on 2026-11-08 ([#516](https://github.com/moritzbrantner/asset-tooling/issues/516)), superseding answer A of #123 for characters: no consumer loaded them, and they were about a third of the Ranger build's Blender runs. The `humanoid-appearance` descriptor has no `levelsOfDetail` section and no `unsupported` lists.

- **The bodies and the garment library ([#995](https://github.com/moritzbrantner/asset-tooling/issues/995), Decision 1.4.i995):** both generic bodies and every garment variant ship a chain under the kit LOD policy, built in their release builds by [`scripts/humanoid-lods.ts`](../scripts/humanoid-lods.ts) (see [below](#humanoid-pieces)).
- **Ranger LOD pilot:** Decisions 1.4.3 and 1.4.4 ([#896](https://github.com/moritzbrantner/asset-tooling/issues/896), [#907](https://github.com/moritzbrantner/asset-tooling/issues/907)) supersede this for the male body and the seven male Ranger garments only, each its own part. Their levels are index-only over LOD0's vertices, built from the published body and garment library by meshoptimizer rather than `lod.py`, checked to layer over every level of the body, and submitted as one Production Studio candidate per part in [`review/ranger-lod-parts/`](../review/ranger-lod-parts/); see [the pilot](ranger-lod-pilot.md). `lod.py` stays the recipe for static kits.
- **Items:** the armour, weapon and hair items keep only LOD0, except the #467 throwables (`equipment.throwing-knife`, `equipment.venom-flask`, `equipment.blasting-bomb`), which ship recipe-built `lod1` and `lod2` variants listed in their `humanoid-item` descriptors ([weapon recipes](weapon-recipes.md#throwable-levels-of-detail)), and [#969](https://github.com/moritzbrantner/asset-tooling/issues/969)'s textured weapons, arrow and tome, which ship a recipe-built chain under this policy (`lod1` to `lod3`, the arrow to `lod2`) in a per-item `kit-lod-chain` attachment beside the same levels in `humanoid-item` `lods` ([humanoid equipment](humanoid-equipment.md#textured-weapons-arrow-and-tome-969)).

### Humanoid pieces

[#995](https://github.com/moritzbrantner/asset-tooling/issues/995) gives the shared humanoid body (both figures, both skin variants) and every garment variant of the [garment library](humanoid-clothing.md) its own chain, so a character assembles its distance levels from whatever it wears: one rig, shared clips, garments as data, no prebuilt outfits. [`scripts/humanoid-lods.ts`](../scripts/humanoid-lods.ts) builds them inside the two release builds; the levels leave LOD0 as it is. Since [#1003](https://github.com/moritzbrantner/asset-tooling/issues/1003) a garment's LOD0 itself is held to a budget before its levels are built ([full-detail budgets](#full-detail-budgets)).

- **Index-only.** Each level is a new index buffer over the piece's LOD0 vertices (meshoptimizer's `simplifyWithAttributes`, as in the Ranger pilot), so skin weights, normals, UVs and every morph target (build, age, physique, the face controls) are LOD0's: the rig, sockets, clips and morphs work on every level and nothing snaps at a switch. No weld: meshoptimizer keeps attribute seams itself, and LOD0's vertex buffer stays byte for byte.
- **Deformation-aware.** Besides rest positions the simplifier weighs each vertex in four bent poses (shoulders, elbows, wrists, hips, knees, ankles, spine and neck about two local axes; the garment build has no clips), under the primitive's two strongest morph targets, and its normal and UV.
- **Near levels.** lod1–lod3 aim at 50, 25 and 12 % of LOD0, with each at most half the level before. They share each piece's triangle budget at one simplification error, so fine triangles on flat surfaces make room for outlines and bends. Each level simplifies LOD0 indices directly so it can recover details the previous level had simplified away. A projected silhouette pass uses the common idle pose at the gameplay switch scale to find missing outer edges and gaps. It locks source contour vertices and tries again within the same triangle ceiling. The [pose descriptor](../assets/descriptors/humanoid.silhouette-pose.json) records the source clip and sample for each figure.
- **lod4 and the skinned proxy ([#1026](https://github.com/moritzbrantner/asset-tooling/issues/1026), Decision 1.4.i1026).** `lod4` aims at about 600 triangles per dressed figure and the `impostor` skinned proxy at about 300. Each surviving primitive gets about 145 and 72.5 triangles per square metre of rest surface, respectively. A far piece normally has at most half the previous level's triangles. Where the area quota requires more, it may keep up to its quota plus one triangle per retained primitive to account for indivisible edge collapses. This can leave an individual garment denser than at the previous level. Both levels measure error on shape alone, including the rest and bent poses and morph targets. Tiny primitives that receive fewer than four triangles at lod4 are dropped at both far levels. Pieces do not know what overlaps them at assembly time, so the Warden's plate over other layers can cost more than the Ranger's outfit.
- **Why a proxy, not a card.** A camera-facing card per body type and palette would need an atlas per body, outfit palette, view angle and animation frame, and the loot-driven compositions make the palettes open-ended; a card also freezes or pops the pose and colours at its switch, and the renderer would need a new billboard path for animated units. The proxy animates with the shared clips, keeps each garment's own materials (the outfit's palette) for any composition, switches like every other level and costs a few dozen triangles per piece; at 80 m a figure is about 25 px tall, where a card would save little more.
- **Dropped pieces.** A garment that hides no body region and keeps at least nine tenths of its vertices within 0.8 pixels of the body's surface where `lod4` starts (2.7 cm at 1080p, `HUMANOID_DROP_PIXELS`) adds less than a pixel to the figure there, so it is dropped from `lod4` on: its `lod4` and `impostor` are empty (0 triangles, no silhouette, `borders: "dropped"`), and its scenes hold no mesh node. A garment that hides a region never drops, since the body under it is not drawn. The proxy keeps exactly `lod4`'s pieces, so a far figure keeps every colour `lod4` shows.
- **Switches.** Every piece of a figure declares the figure's bounding sphere (the body's at rest, `HUMANOID_FIGURE_SPHERES`), so a dressed figure switches as a whole. LOD0, lod1, lod2, lod3 and lod4 end at 4, 8, 16, 32 and 64 m at the 60° reference: about 5, 10, 20, 40 and 80 m on the browser's 50° camera (#1002, guided by mmorpg's frame-study budget of about one front-facing triangle per 10 px²; #995 had 12, 28 and 56 m). The tiers are the policy's: the low tier never draws lod0, and the mid and low tiers switch 1.5 and 2 times sooner.
- **Silhouettes** are measured per piece by `lod_silhouette.py` in the rest pose, at the largest pixel size any tier switches at; the build fails if a chain misses the policy or a level's document its rig. The silhouette floor (0.9) is reported rather than enforced: a level below it at its switch is marked `belowSilhouetteFloor: true` in the variant's `lods` and listed by the build, and the switch is not moved back.
- **Normal maps.** A level keeps LOD0's vertex normals at the corners it keeps, so its shading follows LOD0's surface. The garments' UVs are metres that tile the library's shared textures and the body's atlas is its skin, so there is no per-piece map to bake lost folds, seams or plates into; none was added (texture budgets unchanged).
- **Hidden body.** A region a worn garment hides is hidden at every level, as before; levels drop nothing more of the body.
- **Gameplay geometry.** None: the game's capsules, hurt and strike volumes follow the rig, which every level shares.

**Files.** A garment variant's levels are the kit entry `<figure>.lods`, and a body variant's the downloads `<key>.<variant>.lods.gltf` and `.lods.bin`: one glTF whose scenes `lod1`, `lod2`, `lod3`, `lod4` and `impostor` (default `lod1`) hold the rig and that level's mesh nodes `<LOD0 node>.<level>`, reading LOD0's own vertex buffer and adding only an index buffer ([`src/gltf-index-levels.ts`](../src/gltf-index-levels.ts); in the kit through gltf-resources-v1 `levelsOf`, [asset bundles](asset-bundles.md#gltf-resources-profile)). One entry per variant rather than one per level keeps the kit within the profile's 256 entries. Each chain's levels after lod0 name that entry as their `variant`; `lodPolicy.levels` states the scene and node rule.

**Run over the published releases** (the same code, for review and for trying levels in a consumer before a rebuild):

```sh
bun scripts/humanoid-lod-chains.ts body --dir <copy of the body downloads> --key humanoid.body.male --release humanoid-body-male --work <dir>
bun scripts/humanoid-lod-chains.ts clothing --kit <extracted kit> --descriptor <descriptor.json> --bodies <male body .gltf> <female body .gltf> --out <dir> --work <dir>
bun scripts/humanoid-lod-chains.ts report --bodies <male lods.json> <female lods.json> --descriptor <dir>/descriptor.json --out <report.json>
bun scripts/review-humanoid-lods.ts --body <body dir> --clips humanoid.body.male.clips.base.glb --kit <dir>/kit --descriptor <dir>/descriptor.json --out review/humanoid-lods --work <dir> [--before <published body dir> <published kit>]
```

The `clothing` run exports every LOD0 through the bundle exporter again and fails unless it comes out byte-identical to the published kit.

**Result** (2026-12-08, #1002, over the published releases; every chain in [`review/humanoid-lods/report.json`](../review/humanoid-lods/report.json)). Each piece's silhouette at each of its new switches, at the largest pixel size any tier switches at:

| Piece | lod0 | lod1 | lod2 | lod3 | lod4 | impostor | Silhouette IoU at the switches |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `humanoid.body.male` (both skins) | 14,318 | 6,878 | 3,372 | 1,354 | 301 | 138 | 0.999 / 0.998 / 0.990 / 0.973 / 0.972 |
| `humanoid.body.female` (both skins) | 15,060 | 7,234 | 3,548 | 1,420 | 278 | 114 | 1.000 / 0.999 / 0.989 / 0.979 / 0.975 |
| All 106 garment variants | 433,680 | 211,009 | 100,593 | 37,562 | 10,488 | 4,636 | at least 0.998 / 0.987 / 0.986 / 0.971 / 0.957 |

No piece misses the 0.9 floor at its switch, so no level is marked `belowSilhouetteFloor`. Nine variants are dropped from `lod4` on: the Ranger's bracers (both figures) and belts (the man's), shoes, sandals and forearm wraps (both figures).

Dressed figures (the man; the body without the regions the outfit hides, plus every garment, all at one level), and their composed silhouette IoU against lod0 in the idle pose where each level starts, in true 1080p pixels on the 50° camera:

| Figure | lod0 | lod1 | lod2 | lod3 | lod4 | impostor | Composed IoU at 5 / 10 / 20 / 40 / 80 m |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Ranger (`ranger`) | 30,750 | 14,960 | 7,328 | 2,419 | 567 | 268 | 0.996 / 0.955 / 0.929 / **0.884** / **0.774** |
| Warden in plate (`class.warden`) | 48,427 | 23,542 | 11,300 | 4,467 | 1,091 | 520 | 0.994 / 0.990 / 0.951 / **0.894** / **0.847** |
| Townsperson, Greyhaven's farmer (`resident.farmer`) | 26,588 | 12,928 | 6,176 | 2,184 | 608 | 262 | 0.996 / 0.987 / 0.957 / 0.927 / **0.849** |

Review sheets: [`ranger.jpg`](../review/humanoid-lods/ranger.jpg), [`class.warden.jpg`](../review/humanoid-lods/class.warden.jpg), [`resident.farmer.jpg`](../review/humanoid-lods/resident.farmer.jpg) (idle, rows lod0–lod4 and the proxy, columns 3.5 m and where each level starts), and the before/after sheets [`ranger.before-after.jpg`](../review/humanoid-lods/ranger.before-after.jpg), [`class.warden.before-after.jpg`](../review/humanoid-lods/class.warden.before-after.jpg), [`resident.farmer.before-after.jpg`](../review/humanoid-lods/resident.farmer.before-after.jpg) (at each new switch: lod0, the level #995's chain drew there and the level this one draws). The composed figures fall below the per-piece floor of 0.9 for lod4 on the Ranger and the Warden and for every proxy (bold): reported, not moved back. The losses are thin parts in the pose: the Ranger's sleeves thin out at lod4 and mostly go at the proxy, and its tunic hem lifts; at 40 and 80 m these are one- or two-pixel changes on a figure about 50 and 25 px tall (mean colour difference 12 and 15 of 255 for the Ranger). The Ranger's body pokes through a garment by at most 1.5 px where lod2 starts and 1.1 px at lod3 (its tunic; 0.4 px under #995's later switches); the `<id>.json` beside each sheet has the numbers. Against mmorpg's frame-study budget of about one front-facing triangle per 10 px², even these levels stay above it (a figure about 50 px tall at 40 m has room for roughly 100–200 triangles); step 2 lowers the full-detail budgets.

The kit grows by about 0.6 MB over #995's (two more scenes per levels entry; 7.9 MB over the kit without levels); each body release by about 64 kB. (The review sheets in `review/humanoid-lods/` have since been redrawn over #1003's budgeted LOD0, below.)

### Full-detail budgets

[#1003](https://github.com/moritzbrantner/asset-tooling/issues/1003) (Decision 1.4.i1003) sets a dressed figure's LOD0 at about **15k triangles for a player and 8k for townsfolk**. Every garment mesh declares a ceiling, its recipe is re-authored near it and the build simplifies and compacts what is still over (see [the garment library](humanoid-clothing.md#full-detail-budgets) for the recipe changes and the pass); the levels are then built from the new LOD0 as above. The body is unchanged.

Dressed figures (the man) at LOD0, before (the published kit) and after, with their pieces:

| Figure | Before | After | Pieces (before → after) |
| --- | ---: | ---: | --- |
| Ranger (`ranger`) | 30,750 | 16,284 | body 7,976; hood 2,136 → 988, tunic 6,046 → 1,698, pauldron 1,376 → 700, bracers 3,636 → 1,214, belts 804 → 496, trousers 1,128 → 800, boots 7,648 → 2,412 |
| Warden in plate (`class.warden`) | 48,427 | 15,203 | body 4,630; helm 2,768 → 1,000, cuirass 9,000 → 2,400, tabard 2,902 → 1,590, pauldrons 1,496 → 798, vambraces 2,560 → 1,000, gauntlets 4,124 → 1,091, legs 12,412 → 1,800, sabatons 8,535 → 894 |
| Farmer (`resident.farmer`) | 26,588 | 12,170 | body 7,976; straw hat 4,160 → 700, long tunic 7,280 → 1,400, rope belt 3,472 → 400, trousers 1,112 → 896, boots 2,588 → 798 |
| Watch (`resident.watch`) | 31,928 | 15,286 | body 7,976; kettle hat 4,180 → 900, jerkin 6,940 → 1,400, pauldrons 1,496 → 798, vambraces 2,560 → 1,000, trousers 1,128 → 800, boots 7,648 → 2,412 |
| Smith (`resident.smith`) | 27,598 | 14,512 | body 9,086; shirt 5,852 → 1,200, leather apron 6,696 → 2,404, trousers 1,128 → 800, ankle boots 4,836 → 1,022 |

All 106 garment variants together: 433,680 → 131,462 triangles at LOD0 (lod1–lod3 211,009 / 100,593 / 37,562 → 63,941 / 29,996 / 11,559), and the kit 103 MB → 49 MB. The Warden is at the player budget; the Ranger is 8 % over it, because its cut Quaternius bracers and boots stop at the pass's 1 cm error ceiling (1,214 and 2,412 against 700 and 1,400). The townsfolk garments come to 4,200–6,400 triangles, but the body they leave showing, the head and hands (7,976 on the man, 9,086 with the smith's shins), is already the whole 8k: townsfolk reach their budget only once the body release's head and hands shrink. Pieces outside these figures that the pass also leaves over their ceilings are reported by the build (the leaf mantle's cards, the wound leg wraps, the dress, vest and bodice among them).

Near the camera (3.5 m on the 50° browser camera at 1080p, idle) the budgeted figures keep their silhouettes: composed IoU against the published LOD0 0.988 (Ranger), 0.973 (Warden), 0.982 (farmer), 0.974 (watch) and 0.973 (smith), mean colour difference 2–7 of 255. Sheets: `<id>.near.jpg` (that pair at full resolution) and `<id>.before-after.jpg` (both LOD0s at every switch) in [`review/humanoid-lods/`](../review/humanoid-lods/) for the five figures, and `<id>.jpg` for the new chains. At #1003, every level still kept its share of the leaner LOD0 and halved, so the far levels were lighter than #1002 measured (the Ranger's lod4 298 triangles, not 567; composed IoU where lod1–lod4 and the proxy start 0.976 / 0.942 / 0.867 / 0.713 / 0.538). [#1026](https://github.com/moritzbrantner/asset-tooling/issues/1026) increases the far density at the same switch distances. One level misses the per-piece silhouette floor at its switch and is marked `belowSilhouetteFloor`: the man's jerkin's proxy.

### Far-density repair

[#1026](https://github.com/moritzbrantner/asset-tooling/issues/1026) restores the three #1002 reference silhouettes with the budgeted LOD0 files. The following measurements use the dressed male figures in the shared idle pose, Blender 5.3, the 50° camera and true 1080p pixels.

| Figure | lod0 | lod1 | lod2 | lod3 | lod4 | impostor | Composed IoU at 4.95 / 9.91 / 19.81 / 39.62 / 79.24 m |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Ranger | 16,382 | 6,453 | 3,288 | 1,430 | 611 | 308 | 0.9994 / 0.9915 / 0.9688 / 0.9075 / 0.8069 |
| Warden in plate | 15,203 | 6,314 | 3,105 | 1,470 | 899 | 466 | 0.9978 / 0.9920 / 0.9699 / 0.8987 / 0.8889 |
| Greyhaven farmer | 12,170 | 4,365 | 2,250 | 918 | 672 | 333 | 0.9979 / 0.9889 / 0.9608 / 0.9440 / 0.8947 |

The farmer's long tunic uses 170 triangles at lod3, 384 at lod4, and 192 in the proxy as its surface allowance takes precedence at the 40 m switch. All three dressed figures draw fewer triangles at every successive switch.

**Not covered:** garment-over-garment layering at the levels (only each garment over the body is measured), the socket-worn items of `humanoid-equipment` and the hair kits (their own chains, #969), and the legacy composed Ranger figures.

## Audit

The [published LOD audit](lod-audit.md) ([#858](https://github.com/moritzbrantner/asset-tooling/issues/858)) measures every consumed bundle's levels with `scripts/audit-lods.ts`, reviews representative ones at the game camera and ranks the gaps, including the input for the Ranger LOD pilot.

## Production review

The Production Studio's candidate manifest ([production candidates](production-candidates.md), [#895](https://github.com/moritzbrantner/asset-tooling/issues/895)) records each level's measured triangles, materials and bounds against a composed processing profile. The profile picks the LOD strategy per facet: edge-collapse for scenery and rigid props, card thinning for vegetation, deformation-aware levels for skinned beings and none for deformable objects.

## Review

Levels are compared against LOD0 at fixed cameras and distances. For the kit this uses `examples/greyhaven-kit/render-composition.py`. Expected limits:

- At LOD2, the barrel's iron bands break up. That is acceptable at the 35 m hint.
- Trees keep their silhouette through both levels.
- Tree impostors were left for when a consumer's draw distance needs them (owner answer); #960 adds them for the Greyhaven nature trees and bushes ([Kit LOD policy](#kit-lod-policy)).
