# High to low

[#1029](https://github.com/moritzbrantner/asset-tooling/issues/1029) builds every static kit piece **high to low**. Each piece starts from a detailed source many times the game mesh. The game mesh is simplified from it to the budget, with unique UVs, and an object-space normal map is baked from the source onto them. This is the classic appearance-preserving simplification, where 500 triangles with a normal map look like the original 4 million. The owner asked on 2026-12-08: "Can you now systematically improve our models like this?"

This page is slice 1, [#1030](https://github.com/moritzbrantner/asset-tooling/issues/1030):

- the audit of every static kit in `releases/`, as of 2026-12-08's live releases;
- what a bake would buy per kit, and the order for slices 3–7;
- the [review triptych](#the-triptych-review).

and slice 2, [#1038](https://github.com/moritzbrantner/asset-tooling/issues/1038): [the module](#the-module) every kit recipe builds through, and its proof on the crag's outcrops and a masonry wall.

The rule itself is in the [kit standard](kit-standard.md#high-to-low). This page is a planning snapshot, not a gate. Each migration is its own slice issue.

## Why object space

render-engine reads object-space normal maps (`NormalMapSpace::Object`, [render-engine#330](https://github.com/moritzbrantner/render-engine/pull/330)). three-lighting does too (`LitMaterial({ normalMapSpace: 'object' })`). The map's RGB is the mesh's own normal × 0.5 + 0.5, linear, in glTF's +Y-up frame. The instance's normal matrix turns it into the world.

Object space needs no tangents and no tangent basis shared between the bake and the renderer. That matters because the kits that bake today bake in tangent space and then lose the frame:

- the nature rocks and the crag outcrops ship without tangents, so the renderer rebuilds a frame from the UVs, not the MikkTSpace frame Blender baked against.
- Every rock-family level reuses LOD0's map on a decimated mesh whose tangents are regenerated, so the map is read in a frame it was not baked in.

render-engine's own test shows what a bake buys: a flat plane with a 256 px map baked from 5 cm bumped ground cuts the mean difference to full detail from 11.4 to 0.78.

There are limits:

- **Unique UVs only.** An object-space map cannot be shared by surfaces facing different ways, so tiling and atlas-cell maps stay tangent space. That is the tiling detail normals' job. Instancing is free: rotated, scaled and mirrored instances go through the normal matrix.
- **Rigid meshes only.** On a skinned mesh the map turns with the instance, not the bones.
- **Not with render-engine's `Sampling`.** Its hex tiling turns tangent-space normals.
- **Two UV sets.** render-engine reads a second UV set since render-engine#337 (`UvChannel`, `TEXCOORD_1`), and so does three-lighting (`normalMapChannel: 'uv1'`). A piece whose colour tiles keeps it on `TEXCOORD_0` and takes its object-space normal map and occlusion on unique UVs in `TEXCOORD_1`; a rock bakes its colour onto the unique UVs too.

## Texel density

At the Greyhaven game camera (12 m, 50° vertical field of view, 1080 px), one pixel covers 2 · 12 · tan 25° / 1080 = **1.04 cm** of a piece. At eye level, 3–5 m away, a pixel covers 0.3–0.5 cm.

The KTX2 pass caps normal maps at 1024 px (UASTC, `KTX2_MAX_EDGE`). A 1024 px page costs:

- 1.33 MiB of GPU memory with its mips;
- about 0.6 MB of download (the discoveries' 1024 px normal map is 0.59 MB).

At 1 cm per texel, a page covers about 10 × 10 m of unique surface. So:

- **Bake at about 1 cm per texel**, the game camera's pixel. A piece seen only from afar, or a large interior such as a cave, can go to 2–4 cm.
- **Leave everything finer to the tiling detail normals** ([`surface-detail`](surface-detail.md), render-engine's `StandardMaterial::detail_normal`). They show only at eye level, and they tile at a constant size because the bake's UVs have an even texel density.

## Method

- **Triangles, normal maps and tangents** come from each kit's live rolling release, fetched on 2026-12-08 after #1021, #1022 and #1028 had published. `scripts/audit-lods.ts` reads each bundle's glTF JSON and descriptors, never the buffers, and reports per level its triangles, normal-mapped materials and the primitives carrying `TANGENT` (#1030 added the last two):

  ```sh
  gh release download <release> --pattern '*.tar' && tar xf <tar>
  bun scripts/audit-lods.ts <bundle dir> [--markdown]
  ```

- **Map sizes** come from the KTX2 headers.
- **Budgets** come from `releases/<kit>.json`; the download column is the release tar.
- **Sources and map provenance** come from the recipes named in each kit's doc.
- **Gain estimates:**
  - **Look:** how much of a piece's visible relief is geometry finer than a game-camera pixel that a budget mesh can't hold, or detail the kit has nowhere because it is texture-only.
  - **Triangles:** what LOD0 could lose once a bake carries the relief. The kits' own `lod1` (already indistinguishable at 60 m for the baked rocks and the crag, [LOD audit](lod-audit.md#visual-review)) is the floor. The estimate keeps about 1.5–3 times `lod1`, so the silhouette holds at eye level.

## The static kits today

Greyhaven use: **mmorpg** means mmorpg consumes it ([`consumers.json`](../consumers.json)), **built** means it is built for Greyhaven but not placed yet. Triangles are LOD0 min / median / max, with the kit's total in brackets. Levels are the median ratio of each level to LOD0. Maps are normal-mapped entries / all entries, and all normal maps are tangent space today. Tangents are entries whose primitives all carry `TANGENT`. Budget is materials / texture MB / download MB.

### Rocks and ground (slice 3)

| Kit | Greyhaven use | Full-detail source | Triangles | Levels | Normal maps | Tangents | Budget | Tar |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `crag-kit` | mmorpg: cliffs and crags | **Modules** (faces, corners, caps): none. The 0.1 m height-field grid is the game mesh (`crag.py`). **Outcrops:** `cliff_outcrop.py`'s 3 cm sculpt | 2 / 2,400 / 3,200 (43,722) | 0.16 / 0.07 / 0.03 | 18/19. Modules: the tiling `rock_face_03` scan (1024 px), one repeat per 3 m. Outcrops: baked onto unique UVs in an atlas (1024 px) | 13/19 (outcrops none) | 3 / 56 / 24 | 6.6 MB |
| `greyhaven-nature` | mmorpg: rocks, trees, bushes | **Rocks:** a voxel sculpt (104,708 triangles for `rock.1`), since #1305 a Bedded Rock. **Trees:** Quaternius low-poly trunks. **Crowns:** cards | 564 / 2,000 / 7,217 (22,172) | rocks 0.35 / 0.10 / 0.04 | 5/8. Rocks baked (1024 px). Bark: the tiling Quaternius `Bark_NormalTree` | 0/8 | 9 / 19 / 10 | 9.2 MB |
| `limestone-rocks` | built | `limestone_rocks.py`'s bedded sculpt | 900 / 1,799 / 2,199 (13,096) | 0.35 / 0.09 | 8/8, baked (1024 px) | 8/8 | 1 / 13 / 7 | 3.8 MB |
| `river-stones` | built | dense lumps through `cliff_outcrop.py` | 380 / 850 / 1,500 (9,200) | 0.35 / 0.10 | 11/11, baked (1024 px) | 11/11 | 1 / 4 / 3 | 2.3 MB |
| `wolf-den` | built: Wolfrun Den | `wolf_den.py`'s sculpted blocks | 370 / 500 / 7,039 (7,909) | 0.35 / 0.10 | 3/3, baked (1024 px) | 3/3 | 1 / 9 / 3 | 2.1 MB |
| `limestone-caves` | built | an SDF polygonised by surface nets, then reduced (`limestone_caves.py`). The finer source exists but is never baked | 420 / 1,800 / 8,000 (32,027) | 0.35 / 0.10 | 12/12, two tiling scan-painted materials (1024 px) | 12/12 | 2 / 6 / 8 | 6.8 MB |

### Masonry, monuments and ruins (slice 4)

| Kit | Greyhaven use | Full-detail source | Triangles | Levels | Normal maps | Tangents | Budget | Tar |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `greyhaven-masonry` | built: the Outpost brook (mmorpg#1598 candidate) | none finer than the game mesh. Face grids are displaced by the atlas's own painted relief (`greyhaven_masonry.py`) | 30 / 575 / 3,522 (32,746) | 0.33 / 0.11 | 40/40, painted atlas cells (1024 px) | 40/40 | 1 / 13 / 6 | 5.5 MB |
| `monuments` | built: graveyards, memorials | `monuments.py`'s dense worn stones | 615 / 4,017 / 7,569 (32,378) | 0.40 / 0.18 / 0.08. `lod2`–`lod3` are hulls, LOD0's colour in `COLOR_0` | 9/9, baked onto three atlas pages (1024 px) | 9/9 | 3 / 25 / 9 | 8.6 MB |
| `gravestones` | built: graveyards | `gravestones.py`'s dense worn blocks | 300 / 700 / 1,380 (6,620) | 0.35 / 0.10 | 9/9, baked (1024 px) | 9/9 | 1 / 13 / 6 | 2.3 MB |
| `sandstone-kit` | built: no location yet | none: authored low poly (`assets/authored/sandstone-kit.blend`) | 24 / 48 / 286 (1,503) | none | 13/13, procedural atlas (1024 px) | 13/13 | 1 / 16 / 3 | 1.0 MB |

### Buildings (slice 5)

| Kit | Greyhaven use | Full-detail source | Triangles | Levels | Normal maps | Tangents | Budget | Tar |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `outpost-kit` | mmorpg: Greyhaven's houses | none: authored low poly (`assets/authored/outpost-kit.blend`) | 4 / 12 / 948 (6,758) | 0.45 / 0.11 / 0.04. `lod2`+ are relief cards with an albedo bake | 55/56, tiling numpy plaster, timber, stone, shingle and slate (512 px) | 55/56 | 18 / 10 / 4 | 4.4 MB |
| `greyhaven-marshal-house` | mmorpg | none: outpost modules and settlement props, joined (`marshal_house.py`) | 156 / 1,424 / 8,248 (14,664) | none | 5/6, the outpost maps (512 px) | 6/6 | 16 / 5 / 3 | 2.7 MB |
| `fortress-kit` | mmorpg | none: procedural pieces (`fortress.py`) | 302 / 2,714 / 18,500 (83,122) | 0.23 / 0.01. `lod2` is hull-like ([LOD audit](lod-audit.md#levels-that-ship)) | 17/17, tiling Poly Haven wall, trim, floor and wood (1024 px), world-scale UVs | 0/17 | 12 / 18 / 15 | 14.6 MB |
| `shrine-kit` | mmorpg | **Masonry and stone props:** dense worn stones (`shrine_masonry.py` through the monuments pipeline). **Cave modules and weed:** none (bmesh, `shrine.py`) | 13 / 1,372 / 12,672 (47,743) | masonry 0.40 / 0.18 / 0.08. The four cave modules have none | 13/14. Masonry baked (1024 px atlas). Caves: tiling numpy limestone (1024 px) | 14/14 | 9 / 21 / 8 | 7.0 MB |

### Trees, roots and deadwood (slice 6)

| Kit | Greyhaven use | Full-detail source | Triangles | Levels | Normal maps | Tangents | Budget | Tar |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `greyhaven-old-growth` | built: hero trees, roots | none: grown skeletons with bark tubes and cards (`greyhaven_old_growth.py`) | 80 / 1,680 / 8,608 (38,634) | 0.29 / 0.14 / 0.04 + impostor | 0/13: a greyscale bark atlas × `COLOR_0` | 0/13 | 3 / 6 / 6 | 4.9 MB |
| `greyhaven-trees` | built: render-engine's vegetation benchmark | none: grown skeletons, twig-cluster cards (`greyhaven_trees.py`) | 661 / 4,269 / 8,441 (99,919) | 0.25 / 0.06 | 24/24: the bark and leaf atlases' own maps (#1023) | 24/24 | 2 / 4.5 / 13.8 | 14.3 MB |
| `greyhaven-pines` | built: render-engine's vegetation benchmark | none: grown skeletons (`greyhaven_pines.py`) | 20 / 3,762 / 5,192 (95,446) | 0.29 / 0.10 | 31/31: the bark and needle atlases' own maps (#1023) | 31/31 | 2 / 5.8 / 16.6 | 17.3 MB |
| `greyhaven-deadwood` | built; high to low since #1495 | CC0 scans and dense sculpts (`greyhaven_deadwood.py`) | 988 / 1,849 / 2,600 (14,377) | 0.35 / 0.10 | 8/8: six baked in object space, the branches' scan maps in tangent space | 2/8 | 2 / 10 / 4 | 3.7 MB |

### Props and gatherables (slice 7)

| Kit | Greyhaven use | Full-detail source | Triangles | Levels | Normal maps | Tangents | Budget | Tar |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `settlement-props` | mmorpg | none: procedural bmesh (`settlement_props.py`) | 100 / 466 / 2,136 (53,342) | none | 82/92, the outpost maps (512 px) | 92/92 | 20 / 4 / 6.5 | 6.9 MB |
| `climbing-kit` | mmorpg | none: procedural ladders and ropes, vine cards (`climbing.py`) | 296 / 1,228 / 7,158 (33,126) | 0.37 / 0.11 | 15/15, tiling numpy wood, rope and stem (512 px) | 15/15 | 6 / 4 / 5 | 4.9 MB |
| `humanoid-equipment` | mmorpg: held items | none. The #969 items paint a height into unique UVs (`textured_equipment.py`). Since #1300 the residents' eleven hand tools bake from detailed sources (`hand_tools.py`) | 52 / 249 / 1,706 (43,630) | throwables and #969 only | 7/112, painted per item | 0/112 | 35 / 12.6 / 3.6 | 4.3 MB |
| `discoveries` | built (mmorpg#913) | none: procedural bmesh (`discoveries.py`) | 66 / 413 / 906 (6,973) | 0.31 / 0.12 | 16/16, painted-height atlas (1024 px) | 16/16 | 1 / 6 / 2 | 2.0 MB |
| `gatherables` | built | none (`gatherables.py`) | 158 / 640 / 1,480 (3,898) | 0.25 / 0.06 | 5/5, painted-height atlas (1024 px) | 5/5 | 1 / 4.5 / 1.5 | 1.4 MB |
| `spike-traps` | built | none (`spike_traps.py`) | 705 / 960 / 1,696 (6,612) | 0.35 / 0.13 | 6/6, painted atlas (1024 px) | 6/6 | 1 / 17 / 3 | 1.6 MB |

### Not in the program

- **Cut-out ground cover and bushes:** `woodland-bushes` (12 pieces, 2,100–2,800 triangles since #1494, with a normal map), `greyhaven-meadow` (≤ 228), `greyhaven-forest-floor` (≤ 246), `greyhaven-marsh-plants` (≤ 296) and `ivy` (≤ 1,758). They are cards with greyscale atlases × `COLOR_0` and bent card normals; leaf and card normals are #1023's.
- **`moss`:** height-field patches (≤ 890 triangles) whose atlas cell is painted from the same noise as the mesh. It has nothing finer to bake from.
- **Material libraries:**
  - `greyhaven-terrain`: tiling sets on 1 m quads with hand-written tangents. Terrain's own object-space normals are worldgen#158's.
  - `surface-detail`: eight 512 px tiling detail normals, the micro layer under every bake.
  - `procedural-materials`.
- **Other games' styles:**
  - `farm-structures`: My Farm's toy-like farmhouse and silo, plain colours with no textures by the owner's answers on my-farm#234. #1029 lists it under slice 5; it should leave the program.
  - `zoo-scenery`: flat colours, no UVs.
  - `shooter-arena` (≤ 1,852 triangles) and `shooter-weapons` (≤ 872): flat-shaded hard surfaces with a procedural atlas normal.
- **Characters, hair, creatures and effects (listed, out of scope):**
  - Characters: `humanoid-body-female`, `humanoid-body-male`, `humanoid-clothing`, `humanoid-ranger-female`, `humanoid-ranger-male`, `resident-clothing`, `young-residents`, `redbrand-kit`.
  - Hair: `hair-kit`, `textured-hair-kit`.
  - Creatures: `greyhaven-wildlife`, `greyhaven-farm-animals`, `greyhaven-ambient-animals`, `greyhaven-monsters`, `mounts`, `shooter-combat-robot`, `shooter-robot-locomotion`.
  - Effects and sounds: `combat-effects`, `spell-effects`, `strike-effects`, `reward-effects`, `feedback-kits`, `combat-sounds`, `shooter-sounds`.
  - Map tiles: `maps-shortbread`.
- **Outside `releases/`:** the inn (mmorpg's own kit; #970 bakes [every part it draws](https://github.com/moenarch-games/mmorpg/blob/develop/kits/greyhaven-inn.md#the-drawn-parts)) and the manual `greyhaven-starter` release.

## What a bake would buy

For each kit, three estimates, all at the [texel density](#texel-density) above:

- **look:** what the game mesh can't hold, or what the kit has no detail for at all;
- **triangles:** LOD0 that could go;
- **cost:** the bake's normal pages.

| Kit | Look carried by geometry the game mesh can't hold | Triangles that could go | Bake cost |
| --- | --- | --- | --- |
| `crag-kit` | **High.** The modules' strata, ledges, cracks and fracture planes are all 0.1 m geometry; the tiling scan only adds texture. Outcrops are baked, but in a lost tangent frame | Modules 34.1k → about 9k (faces about 800, corners and caps about 600 each): **−75 %**. Outcrops keep their 2,000 (the rock budget) | 13 modules × about 12 m² → 2 pages. The scan becomes the detail normal |
| `greyhaven-nature` rocks | **Medium: correctness.** Already high to low, but tangent space with no tangents, so the engines shade it in a frame rebuilt from the UVs. The [triptych](#the-triptych-review) shows the bake is worth two thirds of the shading error | 6,000 → about 3,000 (`lod1`'s 700 is indistinguishable at 60 m): **−50 %** | none: the same 1024 px maps, re-baked in object space |
| `limestone-rocks`, `river-stones`, `wolf-den` | **Low: correctness.** Already high to low, in tangent space | about −20 % | none |
| `limestone-caves` | **Medium.** Bedding and ledges are geometry from an SDF that is never baked | 32.0k → about 19k: **−40 %** | large interiors. Bake at 2–4 cm, 2–3 pages; tiling detail for eye level |
| `greyhaven-masonry` | **High.** The stones' relief and joints are the painted relief displaced into the grids | 32.7k → about 16k (1.5 × `lod1`): **−50 %** | 40 modules repeat. Bake per module type, 2–3 pages |
| `monuments` | **Low: correctness.** Already high to low. Coarser levels need the source's bake, not hulls (#1024) | 32.4k → about 23k: **−30 %** | none: three pages already |
| `gravestones` | **Low: correctness.** Already high to low | small | none |
| `sandstone-kit` | **Low.** A tiny low-poly kit with an atlas. A bake adds bevels and joints | none | 1 page |
| `outpost-kit` + `greyhaven-marshal-house` | **High look at constant triangles.** No bevels on timber, no shadow under the shingle courses, no block relief or plaster cracks: the modules carry only 512 px tiling maps | none: the modules are ≤ 948 triangles. The marshal house's 8,248-triangle shell could lose some | unique UVs replace tiling repeats, so about 2 pages. The wear masks and material names are mmorpg's contract (`outpost-wear.ts`), so coordinate with the consumer |
| `fortress-kit` | **High.** Crenellations, mouldings, arrow slits and block joints are geometry (`curtain-wall` 18,500, `corner-tower` 12,394, `keep-roof` 11,822, `central-tower` 10,294). Baked coarser levels replace the hull-like `lod2`s | 83.1k → about 33k: **−60 %** | large surfaces. Bake at 2 cm, 4–5 pages; tiling stone as detail normals |
| `shrine-kit` | **High for the caves.** `air-pocket` (12,672), `cave-end` (7,968), `cave-mouth` (7,880) and `cave-tunnel` (6,528) carry their limestone bedding as geometry, with no levels. The masonry is already baked | Caves 35.0k → about 8k: **−77 %**, and they gain levels | caves at 2–4 cm, 2–3 pages |
| `greyhaven-old-growth`, `greyhaven-trees`, `greyhaven-pines`, `greyhaven-deadwood` | **High look on trunks and roots.** Root flare, burls, branch collars and log splits exist nowhere. Bark relief is the tiling atlases' normal maps (`greyhaven-trees` and `greyhaven-pines`, #1023), not a bake. The owner's tree priority. Crowns are cards, outside this program | Little: trunks are a small share of a tree; crowns dominate | Unique bakes per trunk, 1–2 pages per kit at 2 cm. Bark furrows stay with `surface-detail`'s bark detail normals |
| `settlement-props` | **Medium.** Planks, rope, wicker and bevels on 92 props | about −30 % on the largest (footbridge, watermill, windmill) | many small islands, 2 pages |
| `climbing-kit` | **Medium.** The ropes' twist and the vines' stems are geometry | Ropes and vines (23.9k of 33.1k) about −60 % | 1 page |
| `discoveries`, `gatherables`, `spike-traps`, `humanoid-equipment` | **Low.** Small props whose painted-height normals already carry most of it | small | 1 page each |

## Order for slices 3–7

The order follows what players see most in Greyhaven: first the ground, then ruins, then buildings. Within that, kits mmorpg already draws come first, ranked by gain. The epic's slices keep their kits; this is the order inside each slice, and between slices where they can run in parallel.

| # | Kit | Slice | Why here |
| ---: | --- | --- | --- |
| 1 | `crag-kit` | 3 | mmorpg's cliffs frame most Greyhaven views. The biggest geometry-only relief, and −75 % of the modules' triangles |
| 2 | `greyhaven-nature` rocks | 3 | Drawn everywhere in mmorpg. Fixes the lost tangent frame and halves the triangles; the pipeline already exists |
| 3 | `shrine-kit` | 5 (caves with slice 3's cave work) | mmorpg draws it. 35k cave triangles with no levels |
| 4 | `fortress-kit` | 5 | mmorpg draws it. 83k triangles, −60 %, and baked levels instead of hulls |
| 5 | `outpost-kit`, `greyhaven-marshal-house` | 5 | Greyhaven's houses, seen close at every outpost. A look gain at constant triangles, coordinated with mmorpg's wear shader |
| 6 | `greyhaven-masonry` | 4 | The brook beside the Outpost, if mmorpg#1598 places it. −50 % with the relief kept |
| 7 | `monuments`, `gravestones` | 4 | Graveyards and memorials. Already baked: object space and #1024's coarser levels |
| 8 | `limestone-rocks`, `river-stones`, `wolf-den`, `limestone-caves` | 3 | Built, not yet drawn. Object space for the baked ones; the caves bake their SDF |
| 9 | `greyhaven-old-growth`, `greyhaven-trees`, `greyhaven-pines`, `greyhaven-deadwood` | 6 | Trunks and roots, with #1023's leaf and bark normals. The owner's tree priority may move this slice ahead of 4 and 5 |
| 10 | `settlement-props`, `climbing-kit` | 7 | mmorpg draws them. A medium gain |
| 11 | `discoveries`, `gatherables`, `spike-traps`, `humanoid-equipment`, `sandstone-kit` | 7 (sandstone: 4) | Small, or not placed |

**The five largest gains:**

1. `crag-kit` modules: −25k triangles (−75 %), with the strata, ledges and cracks kept in the bake.
2. `fortress-kit`: −50k triangles (−60 %), and baked coarser levels instead of hulls.
3. `shrine-kit` caves: −27k triangles (−77 %), and levels for four single-level pieces.
4. `greyhaven-masonry`: about −16k triangles (−50 %), with the relief kept.
5. `outpost-kit` and the marshal house: the bevels, courses and joints Greyhaven's buildings lack entirely, at the same triangles.

## The triptych review

[`scripts/review-triptych.py`](../scripts/review-triptych.py) renders a piece three times: its source, its game mesh without its maps, and its game mesh with its maps. It uses EEVEE on the managed Blender, from two cameras:

- **The Greyhaven game camera** (`GREYHAVEN_CAMERA`: 12 m, pitched 0.42 rad, 50° vertical): the true pixels of a 1080p frame, cropped to the piece.
- **Eye level:** 1.7 m above the ground, framed on the piece.

[`scripts/review-triptych-sheet.py`](../scripts/review-triptych-sheet.py) lays them out in sheets and measures each game mesh against the source from the same camera. Like the Ranger LOD review, it reports silhouette IoU and the mean colour difference inside the union (0–255). There are two looks:

- **material:** each subject with its own material;
- **grey:** one grey for all three, the source with its own shading normal (the bumps and normal maps its material feeds the BSDF, which a bake reads; since #1038) and the third with only its normal map, which compares geometry and its bake without colour.

```sh
# A kit piece: its source mesh and its game mesh's GLB before the KTX2 pass (Blender reads no KTX2)
<blender> -b --factory-startup -P scripts/review-triptych.py -- files --source <mesh> --game <glb> --out <dir> [--normal-space object]
# A Greyhaven nature rock, from the steps a kit build leaves in its output folder
<blender> -b --factory-startup -P scripts/review-triptych.py -- files --source <build>/rock-slab/sculpt/mesh.glb --game <build>/rock-slab/bake/mesh.glb --out <dir>
python3 scripts/review-triptych-sheet.py <dir>
```

`--normal-space object` reads the game mesh's map as render-engine does. The script decodes glTF's frame into Blender's: glTF's (x, y, z) is Blender's (x, −z, y).

### The stratified rock

This section measured the rock the kit shipped until [#1305](https://github.com/moritzbrantner/asset-tooling/issues/1305), whose generator is gone; the sheets stay as the evidence for the rule. `greyhaven.nature.rock.1` (stratified, seed 4511, 3.2 × 3.0 × 2.2 m) had a 104,708-triangle sculpt and a 2,000-triangle game mesh with a 1024 px bake. The rebuild with its maps took about 2.5 minutes on the CPU.

![The stratified rock in grey: source, game mesh, game mesh with its object-space normal map](../review/high-to-low/greyhaven.nature.rock-stratified.grey.jpg)

![The stratified rock with its materials](../review/high-to-low/greyhaven.nature.rock-stratified.material.jpg)

Each value is the mean colour difference to the source (0–255). Silhouette IoU is 0.996 at the game camera and 0.995 at eye level for every column.

| Camera | Look | Without the normal map | With the object-space map | With the recipe's tangent-space map |
| --- | --- | ---: | ---: | ---: |
| Game camera | grey | 7.8 | **2.3** | 2.5 |
| Eye level | grey | 8.6 | **2.8** | 3.1 |
| Game camera | material | 8.2 | **3.2** | — |
| Eye level | material | 9.2 | **3.5** | — |

These grey numbers predate #1038, when the grey source column showed the sculpt's geometry without its bump.

What the numbers and sheets show:

- The bake cuts the shading error to about a third. The bedding joints, ledges and chipped edges come back on 2,000 triangles; without the map the game mesh reads as a smoothed lump.
- In Blender the object-space map does slightly better than the recipe's tangent-space map, because Blender rebuilds the same MikkTSpace frame it baked in. The engines don't: the tangent-space map ships without tangents, which is why slice 3 moves it to object space.
- The material look's colour bake already carries the cavities and moss, so the normal map's share is smaller there than in grey.

The sheets' metrics are in [`review/high-to-low/greyhaven.nature.rock-stratified.metrics.json`](../review/high-to-low/greyhaven.nature.rock-stratified.metrics.json).

## The module

Slice 2, [#1038](https://github.com/moritzbrantner/asset-tooling/issues/1038): one module every kit recipe builds high to low through, generalising [#1024](levels-of-detail.md#baked-levels)'s bake and the rock recipes'. Its steps are **registered asset operations** ([`src/high-to-low.ts`](../src/high-to-low.ts), the package subpath `asset-tooling/operations/mesh/high-to-low`), each one run of [`adapters/blender/high_to_low.py`](../adapters/blender/high_to_low.py) on GLBs through `external.blender.script@1` on the managed Blender:

| Operation | In → out | Parameters |
| --- | --- | --- |
| `mesh.high-to-low.source@1` | a mesh → its **detailed source** | `material` (`stone`, `timber`, `bark`, `plaster`, `metal`), `seed`, `amplitude` (m), `edge` (m) |
| `mesh.high-to-low.simplify@1` | a mesh → the **game mesh** at a budget | `triangles` |
| `mesh.high-to-low.bake@1` | source + game mesh → the game mesh with its **bakes** | `size`, `samples`, `margin`, `occlusion`, `channel` (`uv1`, `keep-uv1`, `keep`, `unique`), `maps` (`normal`, `occlusion`, `orm`, `colour`) |

- **Detailed sources.** The mesh's edges are split down to `edge` (open borders stay whole, so a collapse can still reach the budget), and it is displaced along its normals by its class's procedural relief, from integer-hashed value and cellular noise in the mesh's own frame, so it is seeded and deterministic. Every class wears its convex arrises by a Laplacian convexity measure. `stone` adds conchoidal chips out of the edges, hairline fractures, tool marks and grain; `timber` grain and splits along its long axis; `bark` ridged furrows up the trunk; `plaster` crazing cracks and a trowelled swell; `metal` dents and scratches. UVs, colours, materials and empties (sockets) ride along.
- **The game mesh.** Quadric edge collapse to the budget (within 3 %), which keeps the outline, UV seams and colours.
- **Bakes.** [`lod_bake.py`](../adapters/blender/lod_bake.py)'s `bake_level`, generalised: the object-space normal map (glTF's +Y-up frame, render-engine `NormalMapSpace::Object`) and, by `maps`, occlusion (the source's own occlusion times its ambient occlusion), ORM or colour. `channel: "uv1"` (the default) keeps the game mesh's tiling colour on `TEXCOORD_0`, unwraps it uniquely onto `TEXCOORD_1` and puts the maps there (`texCoord` 1); `keep-uv1` does the same on unique UVs the mesh already carries on `TEXCOORD_1` (charts a recipe laid out on its source and the collapse carried through: a grown tree's wood, [#1039](greyhaven-trees.md#high-to-low)); `keep` bakes onto the mesh's own unique UVs; `unique` is #1024's fresh unwrap with colour and ORM.
- **Coarser levels** bake from the same source: a level collapsed from the baked LOD0 keeps both UV sets and reads the same object-space map through its mip chain (an object-space map needs no tangents, so a collapse does not invalidate it), or a level of its own takes its own bake (`unique`, #1024's pages).
- **Sizes and budgets.** `highToLowMapEdge(area)` sizes a bake by the kit standard's texel: the Greyhaven game camera's pixel, 2 × 12 × tan 25° / 1080 = 1.04 cm, with three quarters of the page covered, capped at 1024 px where the KTX2 pass would halve a UASTC normal map. The kit build restates the budgets in its release's `budget`; KTX2 goes through the kits' usual pass (`ktx2Assets`).
- **The review, built in.** `highToLowTriptych` renders the [triptych](#the-triptych-review) and measures it; a kit build run with `ASSET_TOOLING_HIGH_TO_LOW_REVIEW=<dir>` writes it for its high-to-low pieces.

A build chains the operations through `runHighToLow(root, stage, { parameters, inputs })`, which normalizes the parameters (every default filled) and runs `runAssetOperation`: an unchanged step is a cache hit, keyed by the operation, its parameters, its input GLBs and the Blender sources and release it runs. `highToLowWorkflowEntries()` gives workflow-editor's palette its node templates and executor registrations ([#1041](https://github.com/moritzbrantner/asset-tooling/issues/1041)), so a source → simplify → bake chain is a workflow, not new code. A recipe whose source exists only in its own Blender session (a sculpt and its procedural material, which no GLB holds) loads `high_to_low.py` and `lod_bake.py` as declared inputs and calls `detail`, `simplify` and `bake_level` there, as `crag.py`'s outcrops do.

Not operations yet ([#1041](https://github.com/moritzbrantner/asset-tooling/issues/1041)'s slice 2): #1024's page packing (`bakeLodLevels`), `nature_lod.py`'s collapses, the KTX2 pass and the silhouette measurements, which the kit builds still call as functions. The unique unwrap is part of the bake operation on purpose: its margin and texel evening depend on the bake's size.

### The proof

Two kits from the audit's order, built locally on the managed Blender 5.2.2 (2026-12-09) and reviewed twice: EEVEE's [triptych](#the-triptych-review) against the source, and render-engine's kit review ([`examples/kit_review`](https://github.com/moritzbrantner/render-engine/blob/main/docs/kit-review.md), render-engine `903f4aa`, an RTX 3060 Ti), whose FLIP and mean 8-bit difference are against a kit's full detail.

**A masonry wall** ([`greyhaven-masonry`](https://github.com/moenarch-games/mmorpg/blob/develop/kits/greyhaven-masonry.md#high-to-low), `wall-2m-h15`, through the operations). The source is 131,629 triangles; the game mesh keeps the recipe's 350, with a 512 px bake on `TEXCOORD_1` (11.3 m², 0.72 cm per texel) beside the atlas.

![The wall in EEVEE: source, game mesh, game mesh with its object-space bake](../review/high-to-low/greyhaven-masonry.kit.wall-2m-h15.material.jpg)

| Against the source (mean colour difference, 0–255) | Game camera | Eye level |
| --- | ---: | ---: |
| EEVEE, material: the recipe's LOD0 as it shipped (its tangent-space atlas normal) | 6.46 | 9.11 |
| EEVEE, material: the high-to-low LOD0 | **5.59** | **7.85** |
| EEVEE, grey: shipped → high to low | 5.56 → **3.23** | 6.86 → **5.49** |
| render-engine, its own lighting: shipped → high to low (FLIP) | 5.70 → **4.78** (0.074 → 0.059) | 7.87 → **7.17** (0.041 → 0.035) |

Silhouette IoU rises from 0.992 to 0.995. In render-engine the wall is a little further from the source from behind (the bank side, 2.0 → 2.4) and at its end (3.3 → 3.8), where the source has least relief. For the engine numbers a review kit takes the source as full detail ([`engine/`](../review/high-to-low/engine/)). The same triangles look more like the source because the joints' depth, the worn coping and the occlusion now come from geometry 376 times denser. `lod2` stays the recipe's own ([why](https://github.com/moenarch-games/mmorpg/blob/develop/kits/greyhaven-masonry.md#high-to-low)).

**The crag's outcrops** ([`crag-kit`](https://github.com/moenarch-games/kit-nature/blob/main/kits/crag-kit.md#object-space-outcrops), the recipe route: `crag.py` calls `bake_level` with its sculpts in its own session). Each rock's sculpt is baked again in object space onto its LOD0's own UVs, shipped beside the tangent-space levels as `default.baked` and `lod1.baked`.

![buttress-1 in EEVEE: its 2.6 M-triangle sculpt, its 1,998-triangle LOD0, and LOD0 with the object-space map](../review/high-to-low/crag.kit.outcrop-buttress-1.object.material.jpg)

| Outcrop | Sculpt | LOD0 | Game camera, without → with the map | Eye level |
| --- | ---: | ---: | --- | --- |
| `buttress-1` | 2,630,560 | 1,998 | 16.8 → **10.7** | 11.8 → **6.3** |
| `buttress-2` | 2,036,364 | 2,000 | 13.7 → **7.9** | 11.1 → **5.4** |
| `spire` | 1,476,068 | 2,000 | 15.4 → **7.8** | 13.1 → **5.1** |
| `talus-1` | 626,730 | 1,599 | 11.1 → **5.9** | 10.3 → **4.7** |
| `talus-2` | 335,736 | 2,000 | 9.7 → **5.0** | 9.2 → **4.5** |

EEVEE material look against the sculpt ([metrics](../review/high-to-low/crag.kit.outcrops.object.metrics.json), [`talus-2`](../review/high-to-low/crag.kit.outcrop-talus-2.object.material.jpg)). In Blender the object-space map does as well as the recipe's tangent-space one (`talus-2`: 5.01 against 5.12), because Blender rebuilds the MikkTSpace frame it baked against. The engines do not, and there the move pays: in render-engine, against LOD0 as full detail, `lod1.baked` is nearer than `lod1` on all five rocks, from every side (game camera 10.4 → 6.6, eye level 10.0 → 5.5, from behind 10.9 → 6.9; FLIP 0.054 → 0.037).

**The baked far levels from behind** (render-engine#348). `crag-baked` is double-sided now, like the levels it stands in for. render-engine's kit review of the published kit and of this build, the crag modules' 25 baked levels against full detail (mean 8-bit difference, silhouette IoU):

| View | The level as it ships | Baked, published | Baked, #1038 |
| --- | --- | --- | --- |
| `x4`, front (20°) | 7.8 (0.988) | 4.3 (0.988) | **4.3** (0.988) |
| `x4`, from behind (140°) | 7.4 (0.987) | 38.0 (0.445) | **4.1** (0.987) |
| `x4`, from the side (260°) | 6.2 (0.985) | 36.8 (0.434) | **4.9** (0.986) |
| high-tier switch, from behind | 7.7 (0.987) | 34.2 (0.424) | **6.0** (0.987) |
| low-tier switch, from behind | 7.6 (0.984) | 35.6 (0.430) | **5.5** (0.984) |

From behind at `x4` the baked level is now the nearer on 25 of 25 levels (4 before). Every view and side is in [`crag-kit.sides.txt`](../review/high-to-low/engine/crag-kit.sides.txt); the switch views of [`face-sheer-1`'s `lod2`](../review/high-to-low/engine/crag.kit.face-sheer-1.lod2.switch.before-after.jpg) and [`corner-climb-1`'s `lod3`](../review/high-to-low/engine/crag.kit.corner-climb-1.lod3.switch.before-after.jpg) show both builds. The outcrops, closed rocks, were never affected. `monument-baked` takes the same fix; the monuments were not rebuilt for this review.

**Costs.** The crag kit gains one material (`outcrop-rock-object`) and one 1024 px UASTC normal texture: 22.7 MB of texture memory and an 8.9 MB download in all. The masonry kit gains one material and two textures (a 512 px normal map and its occlusion): 13.3 MB and 5.5 MB.

## Decided

The owner's answers on #1029 (2026-12-08), which slice 2 builds on:

- **A second UV set: yes.** Tiling colour stays on `TEXCOORD_0`, and the baked object-space normal map and occlusion go on `TEXCOORD_1` (render-engine#337, `UvChannel`). [The module](#the-module)'s bake does that by default (`channel: "uv1"`).
- **Declaring the space:** the glTF material's `extras.normalMapSpace: "object"`, so plain glTF loaders see it, and the kit's descriptor per piece and level (`lodBake.levels`, `highToLow`).
- **`farm-structures`** leaves #1029's slice 5 (see [Not in the program](#not-in-the-program)).
