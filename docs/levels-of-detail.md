# Levels of detail

[#123](https://github.com/moritzbrantner/asset-tooling/issues/123) adds source-derived levels of detail. It follows the owner answer A of 2026-10-18 and Atlas Decision 5.1.6 (Blender is the finishing tool).

| Level | Variant | Triangles kept | Switch-distance hint |
| --- | --- | --- | --- |
| LOD0 | `default` (or the variant name) | all (the source) | — |
| LOD1 | `lod1` (or `<variant>.lod1`) | about 50 % | 15 m |
| LOD2 | `lod2` (or `<variant>.lod2`) | about 20 % | 35 m |

The switch distances are hints. Each consumer chooses its own selection and culling.

## Kit LOD policy

[#960](https://github.com/moritzbrantner/asset-tooling/issues/960): every kit piece a game draws in numbers ships a declared chain, so consumers can pick levels per hardware tier. The policy is [`src/kit-lod-policy.ts`](../src/kit-lod-policy.ts) and the descriptor format is [`schemas/kit-lod-chain-v1.schema.json`](../schemas/kit-lod-chain-v1.schema.json). A kit adopts it one kit at a time ([kit standard](kit-standard.md#one-issue-one-kit)); the Greyhaven nature bundle is the first ([its chain](greyhaven-nature-bundle.md#lod-chain)) the monuments the second ([their levels](monuments.md#levels-of-detail), #975), and the Outpost building kit chains each module and each building layout down to a block impostor ([its levels](outpost-kit.md#levels-of-detail), #992).

| Level | Triangles (share of LOD0) | Accepted | Drawn by tiers |
| --- | --- | --- | --- |
| `lod0` | the authored piece | — | high, mid |
| `lod1` | about 50 % | 12.5–50 % | high, mid, low |
| `lod2` | about 25 % | 6.25–30 % | high, mid, low |
| `lod3` | about 10 % | 2.5–12.5 % | high, mid, low |
| `impostor` | crossed picture planes or a billboard | at most 32 triangles | high, mid, low |

- **Halving.** Every mesh level also keeps at most half the triangles of the level before ([kit standard](kit-standard.md#geometry-and-lods)). A chain may stop before `lod3` only once a level has at most 64 triangles.
- **Impostors** are for vegetation and small far props, always the last level. Skinned pieces never have one.
- **Tiers.** A tier multiplies every level's `minScreenSize` by its scale, so it switches sooner, and draws only the levels that list it. A tier skips only the finest levels and always draws the last.

  | Tier | GPU | Target | `minScreenSizeScale` |
  | --- | --- | --- | --- |
  | `high` | RTX 3060 Ti | 1920×1080 at 60 fps | 1 |
  | `mid` | GTX 1660-class | 1920×1080 at 60 fps | 1.5 |
  | `low` | Radeon 680M-class (integrated) | 1280×720 at 30 fps | 2, and no `lod0` |

- **Silhouette at the switch.** [`adapters/blender/lod_silhouette.py`](../adapters/blender/lod_silhouette.py) (run by [`src/kit-lod-silhouette.ts`](../src/kit-lod-silhouette.ts)) renders LOD0 and each level orthographically, with the bounding sphere as large as it is on screen where any tier switches to that level (at least 24 px), from three views. The coverage overlap (intersection over union, alpha at 0.5) must be at least 0.9 for solid pieces and 0.65 for cut-out foliage, whose thinned cards and smooth far shells change coverage by design (the reviewed Greyhaven bush and conifer shells measure 0.69–0.76). The floor catches a broken level, not a visible but accepted change; review sheets still judge the look.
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
- **Making the levels.** Reuse the existing recipes; don't add a simplifier: `nature_lod.py` for vegetation and the nature rocks, `lod.py` for static kits, the meshoptimizer route of [the Ranger pilot](ranger-lod-pilot.md) for skinned pieces, and [`adapters/blender/lod_impostor.py`](../adapters/blender/lod_impostor.py) for impostors (four crossed, two-sided, alpha-cut planes showing Cycles albedo renders of LOD0 in a 2×2 atlas, each side's normals bulging towards the way it faces). Both Blender recipes treat single-sided glTF materials as culled from behind, as games draw them; Cycles itself ignores backface culling.

## Recipe

[`adapters/blender/lod.py`](../adapters/blender/lod.py) runs through the pinned Blender script backend ([`src/lod-recipe.ts`](../src/lod-recipe.ts): `LOD_RATIOS`, `generateLodLevel`):

1. It imports the source GLB and removes any clips.
2. It welds coincident vertices. glTF splits vertices at UV and normal seams, and a collapse across those splits shreds the mesh.
3. It applies an edge-collapse **Decimate** to the declared ratio. The collapse interpolates UVs, normals and skin weights, and triangulates.

Node names, materials, the armature and the scene structure are kept, and the images keep their exact bytes. Each level is re-validated through `scene.import.gltf@2`. The receipt observations record the triangles before and after, per mesh.

## Starter kit

Every Greyhaven starter entry, including the #121 variations, gets `lod1` and `lod2` variants. A level shares its LOD0's texture files in the bundle. The descriptor's `lods` list gives each level's variant, ratio, triangle count and switch-distance hint. `buildGreyhavenStarter({lods: false})` skips the levels where Blender is unavailable. The hosted storage job uses this; local runs and releases build the levels.

## Nature bundle

The `greyhaven-nature` trees and rocks use their own recipe, [`adapters/blender/nature_lod.py`](../adapters/blender/nature_lod.py) ([#449](https://github.com/moritzbrantner/asset-tooling/issues/449)). A plain collapse would shred leaf cards. Instead, the tree `lod1` thins and grows the cards, and the tree `lod2` replaces the crown with an opaque, vertex-coloured shell; the rocks are decimated with smaller baked maps. The same `lod1`/`lod2` variant names apply. Its descriptor gives screen-size switch points (`minScreenSize` of the projected bounding sphere) instead of fixed distance hints. See [Levels of detail](greyhaven-nature-bundle.md#levels-of-detail) in the nature bundle docs.

## Characters

The Ranger character variants (`default`, `skin.light` and the outfit and skin variants) ship **no** levels of detail. The owner dropped them on 2026-11-08 ([#516](https://github.com/moritzbrantner/asset-tooling/issues/516)), superseding answer A of #123 for characters: no consumer loaded them, and they were about a third of the Ranger build's Blender runs. The `humanoid-appearance` descriptor has no `levelsOfDetail` section and no `unsupported` lists.

- **The bodies and the garment library ([#995](https://github.com/moritzbrantner/asset-tooling/issues/995), Decision 1.4.i995):** both generic bodies and every garment variant ship a chain under the kit LOD policy, built in their release builds by [`scripts/humanoid-lods.ts`](../scripts/humanoid-lods.ts) (see [below](#humanoid-pieces)).
- **Ranger LOD pilot:** Decisions 1.4.3 and 1.4.4 ([#896](https://github.com/moritzbrantner/asset-tooling/issues/896), [#907](https://github.com/moritzbrantner/asset-tooling/issues/907)) supersede this for the male body and the seven male Ranger garments only, each its own part. Their levels are index-only over LOD0's vertices, built from the published body and garment library by meshoptimizer rather than `lod.py`, checked to layer over every level of the body, and submitted as one Production Studio candidate per part in [`review/ranger-lod-parts/`](../review/ranger-lod-parts/); see [the pilot](ranger-lod-pilot.md). `lod.py` stays the recipe for static kits.
- **Items:** the armour, weapon and hair items keep only LOD0, except the #467 throwables (`equipment.throwing-knife`, `equipment.venom-flask`, `equipment.blasting-bomb`), which ship recipe-built `lod1` and `lod2` variants listed in their `humanoid-item` descriptors ([weapon recipes](weapon-recipes.md#throwable-levels-of-detail)), and [#969](https://github.com/moritzbrantner/asset-tooling/issues/969)'s textured weapons, arrow and tome, which ship a recipe-built chain under this policy (`lod1` to `lod3`, the arrow to `lod2`) in a per-item `kit-lod-chain` attachment beside the same levels in `humanoid-item` `lods` ([humanoid equipment](humanoid-equipment.md#textured-weapons-arrow-and-tome-969)).

### Humanoid pieces

[#995](https://github.com/moritzbrantner/asset-tooling/issues/995) gives the shared humanoid body (both figures, both skin variants) and every garment variant of the [garment library](humanoid-clothing.md) its own chain, so a character assembles its distance levels from whatever it wears: one rig, shared clips, garments as data, no prebuilt outfits. [`scripts/humanoid-lods.ts`](../scripts/humanoid-lods.ts) builds them inside the two release builds; LOD0 is not rebuilt or touched.

- **Index-only.** Each level is a new index buffer over the piece's LOD0 vertices (meshoptimizer's `simplifyWithAttributes`, as in the Ranger pilot), so skin weights, normals, UVs and every morph target (build, age, physique, the face controls) are LOD0's: the rig, sockets, clips and morphs work on every level and nothing snaps at a switch. No weld: meshoptimizer keeps attribute seams itself, and LOD0's vertex buffer stays byte for byte.
- **Deformation-aware.** Besides rest positions the simplifier weighs each vertex in four bent poses (shoulders, elbows, wrists, hips, knees, ankles, spine and neck about two local axes; the garment build has no clips), under the primitive's two strongest morph targets, and its normal and UV.
- **Shares.** lod1–lod3 aim at 49, 24 and 9.5 % of LOD0, each at most half the level before. A primitive that cannot shrink as far (a region cut, a hem, a strap) leaves the rest of the piece to give up more; open borders stay locked unless the piece cannot reach its share that way, and only then may a level collapse across attribute seams and let small loose parts (studs, rivets, eyelets) go. Each variant's `lods` records which (`borders`) and the simplifier's error.
- **Switches.** Every piece of a figure declares the figure's bounding sphere (the body's at rest, `HUMANOID_FIGURE_SPHERES`), so a dressed figure switches as a whole. LOD0, lod1 and lod2 end at 12, 28 and 56 m at the 60° reference (about 15, 35 and 69 m on the browser's 50° camera: the pilot's switches, and twice the second for lod3). The tiers are the policy's.
- **Silhouettes** are measured per piece by `lod_silhouette.py` in the rest pose; the build fails if a chain misses the policy or a level's document its rig.
- **Normal maps.** A level keeps LOD0's vertex normals at the corners it keeps, so its shading follows LOD0's surface. The garments' UVs are metres that tile the library's shared textures and the body's atlas is its skin, so there is no per-piece map to bake lost folds, seams or plates into; none was added (texture budgets unchanged).
- **Hidden body.** A region a worn garment hides is hidden at every level, as before; levels drop nothing more of the body.
- **Gameplay geometry.** None: the game's capsules, hurt and strike volumes follow the rig, which every level shares.

**Files.** A garment variant's levels are the kit entry `<figure>.lods`, and a body variant's the downloads `<key>.<variant>.lods.gltf` and `.lods.bin`: one glTF whose scenes `lod1`, `lod2`, `lod3` (default `lod1`) hold the rig and that level's mesh nodes `<LOD0 node>.<level>`, reading LOD0's own vertex buffer and adding only an index buffer ([`src/gltf-index-levels.ts`](../src/gltf-index-levels.ts); in the kit through gltf-resources-v1 `levelsOf`, [asset bundles](asset-bundles.md#gltf-resources-profile)). One entry per variant rather than one per level keeps the kit within the profile's 256 entries. Each chain's lod1–lod3 name that entry as their `variant`; `lodPolicy.levels` states the scene and node rule.

**Run over the published releases** (the same code, for review and for trying levels in a consumer before a rebuild):

```sh
bun scripts/humanoid-lod-chains.ts body --dir <copy of the body downloads> --key humanoid.body.male --release humanoid-body-male --work <dir>
bun scripts/humanoid-lod-chains.ts clothing --kit <extracted kit> --descriptor <descriptor.json> --out <dir> --work <dir>
bun scripts/humanoid-lod-chains.ts report --bodies <male lods.json> <female lods.json> --descriptor <dir>/descriptor.json --out <report.json>
bun scripts/review-humanoid-lods.ts --body <body dir> --clips humanoid.body.male.clips.base.glb --kit <dir>/kit --descriptor <dir>/descriptor.json --out review/humanoid-lods --work <dir>
```

The `clothing` run exports every LOD0 through the bundle exporter again and fails unless it comes out byte-identical to the published kit.

**Result** (2026-12-08, over the published releases; every chain in [`review/humanoid-lods/report.json`](../review/humanoid-lods/report.json)):

| Piece | lod0 | lod1 | lod2 | lod3 | Silhouette IoU at the switches |
| --- | ---: | ---: | ---: | ---: | --- |
| `humanoid.body.male` (both skins) | 14,318 | 6,878 | 3,372 | 1,354 | 0.999 / 0.998 / 0.990 |
| `humanoid.body.female` (both skins) | 15,060 | 7,234 | 3,548 | 1,420 | 1.000 / 0.999 / 0.988 |
| All 106 garment variants | 433,680 | 211,009 | 100,593 | 37,562 | at least 0.982 |

Dressed figures (the man; the body without the regions the outfit hides, plus every garment, all at one level):

| Figure | lod0 | lod1 | lod2 | lod3 |
| --- | ---: | ---: | ---: | ---: |
| Ranger (`ranger`) | 30,750 | 14,960 | 7,328 | 2,419 |
| Warden in plate (`class.warden`) | 48,427 | 23,542 | 11,300 | 4,467 |
| Townsperson, Greyhaven's farmer (`resident.farmer`) | 26,588 | 12,928 | 6,176 | 2,184 |

Review sheets: [`ranger.jpg`](../review/humanoid-lods/ranger.jpg), [`class.warden.jpg`](../review/humanoid-lods/class.warden.jpg), [`resident.farmer.jpg`](../review/humanoid-lods/resident.farmer.jpg) (idle, rows lod0–lod3, columns 3.5 m and the three switches in true 1080p pixels on the 50° camera). At its own switch the composed silhouette IoU is 0.995–0.996 for lod1, 0.945–0.996 for lod2 and 0.913–0.964 for lod3 (the Ranger lowest). The pilot's pixel-capped allocation kept the Ranger's lod2 at 0.961–0.979; here every piece reaches the policy's 25 % share on its own. No garment lets the body through by more than half a pixel where its level starts (worst: the Ranger's tunic at lod2, 0.43 px); the `<id>.json` beside each sheet has the numbers. Closer than a level is drawn, lod2 and lod3 show the usual chord-flattened curves and, on the Warden's plates, small dark gaps where loose fittings went.

The kit grows by about 7.3 MB (the levels entries' glTF JSON, which repeats LOD0's accessors for the morph targets, and their indices); each body release by about 0.9 MB.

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
