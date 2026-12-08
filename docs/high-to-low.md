# High to low

[#1029](https://github.com/moritzbrantner/asset-tooling/issues/1029) builds every static kit piece **high to low**. Each piece starts from a detailed source many times the game mesh. The game mesh is simplified from it to the budget, with unique UVs, and an object-space normal map is baked from the source onto them. This is the classic appearance-preserving simplification, where 500 triangles with a normal map look like the original 4 million. The owner asked on 2026-12-08: "Can you now systematically improve our models like this?"

This page is slice 1, [#1030](https://github.com/moritzbrantner/asset-tooling/issues/1030):

- the audit of every static kit in `releases/`, as of 2026-12-08's live releases;
- what a bake would buy per kit, and the order for slices 3–7;
- the [review triptych](#the-triptych-review).

The rule itself is in the [kit standard](kit-standard.md#high-to-low). This page is a planning snapshot, not a gate. Each migration is its own slice issue.

## Why object space

render-engine reads object-space normal maps (`NormalMapSpace::Object`, [render-engine#330](https://github.com/moritzbrantner/render-engine/pull/330)). three-lighting does too (`LitMaterial({ normalMapSpace: 'object' })`). The map's RGB is the mesh's own normal × 0.5 + 0.5, linear, in glTF's +Y-up frame. The instance's normal matrix turns it into the world.

Object space needs no tangents and no tangent basis shared between the bake and the renderer. That matters because the kits that bake today bake in tangent space and then lose the frame:

- `nature_rock.py` and the crag outcrops ship without tangents, so the renderer rebuilds a frame from the UVs, not the MikkTSpace frame Blender baked against.
- Every rock-family level reuses LOD0's map on a decimated mesh whose tangents are regenerated, so the map is read in a frame it was not baked in.

render-engine's own test shows what a bake buys: a flat plane with a 256 px map baked from 5 cm bumped ground cuts the mean difference to full detail from 11.4 to 0.78.

There are limits:

- **Unique UVs only.** An object-space map cannot be shared by surfaces facing different ways, so tiling and atlas-cell maps stay tangent space. That is the tiling detail normals' job. Instancing is free: rotated, scaled and mirrored instances go through the normal matrix.
- **Rigid meshes only.** On a skinned mesh the map turns with the instance, not the bones.
- **Not with render-engine's `Sampling`.** Its hex tiling turns tangent-space normals.
- **One UV set.** render-engine reads no second UV set (`TEXCOORD_1`). A material that samples its object-space normal map through unique UVs therefore samples its colour through them too. Colour must be baked as well, as the rock recipes do, or come from vertex colour and the detail layers. Tiling colour on a second UV set is an [open question](#open-questions) for slice 2.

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
| `greyhaven-nature` | mmorpg: rocks, trees, bushes | **Rocks:** `nature_rock.py`'s voxel sculpt (104,708 triangles for `rock.1`). **Trees:** Quaternius low-poly trunks. **Crowns:** cards | 564 / 2,000 / 7,217 (22,172) | rocks 0.35 / 0.10 / 0.04 | 5/8. Rocks baked (1024 px). Bark: the tiling Quaternius `Bark_NormalTree` | 0/8 | 9 / 19 / 10 | 9.2 MB |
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
| `greyhaven-deadwood` | built | none: bark tubes (`greyhaven_deadwood.py`) | 334 / 855 / 1,638 (7,137) | 0.22 / 0.08 | 0/8: moss painted into the atlas | 0/8 | 1 / 3 / 1 | 1.0 MB |

### Props and gatherables (slice 7)

| Kit | Greyhaven use | Full-detail source | Triangles | Levels | Normal maps | Tangents | Budget | Tar |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `settlement-props` | mmorpg | none: procedural bmesh (`settlement_props.py`) | 100 / 466 / 2,136 (53,342) | none | 82/92, the outpost maps (512 px) | 92/92 | 20 / 4 / 6.5 | 6.9 MB |
| `climbing-kit` | mmorpg | none: procedural ladders and ropes, vine cards (`climbing.py`) | 296 / 1,228 / 7,158 (33,126) | 0.37 / 0.11 | 15/15, tiling numpy wood, rope and stem (512 px) | 15/15 | 6 / 4 / 5 | 4.9 MB |
| `humanoid-equipment` | mmorpg: held items | none. The #969 items paint a height into unique UVs (`textured_equipment.py`) | 52 / 249 / 1,706 (43,630) | throwables and #969 only | 7/112, painted per item | 0/112 | 35 / 12.6 / 3.6 | 4.3 MB |
| `discoveries` | built (mmorpg#913) | none: procedural bmesh (`discoveries.py`) | 66 / 413 / 906 (6,973) | 0.31 / 0.12 | 16/16, painted-height atlas (1024 px) | 16/16 | 1 / 6 / 2 | 2.0 MB |
| `gatherables` | built | none (`gatherables.py`) | 158 / 640 / 1,480 (3,898) | 0.25 / 0.06 | 5/5, painted-height atlas (1024 px) | 5/5 | 1 / 4.5 / 1.5 | 1.4 MB |
| `spike-traps` | built | none (`spike_traps.py`) | 705 / 960 / 1,696 (6,612) | 0.35 / 0.13 | 6/6, painted atlas (1024 px) | 6/6 | 1 / 17 / 3 | 1.6 MB |

### Not in the program

- **Cut-out ground cover and bushes:** `woodland-bushes` (12 pieces, about 700 triangles), `greyhaven-meadow` (≤ 228), `greyhaven-forest-floor` (≤ 246), `greyhaven-marsh-plants` (≤ 296) and `ivy` (≤ 1,758). They are cards with greyscale atlases × `COLOR_0` and bent card normals; leaf and card normals are #1023's.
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
  - Creatures: `greyhaven-wildlife`, `greyhaven-farm-animals`, `greyhaven-ambient-animals`, `greyhaven-monsters`, `mounts`, `zoo-animals`, `shooter-combat-robot`, `shooter-robot-locomotion`.
  - Effects and sounds: `combat-effects`, `spell-effects`, `strike-effects`, `reward-effects`, `zoo-effects`, `feedback-kits`, `combat-sounds`.
  - Map tiles: `maps-shortbread`.
- **Outside `releases/`:** the inn (`scripts/build-greyhaven-inn.ts`, no rolling release) and the manual `greyhaven-starter` release.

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
- **grey:** one grey for all three, the third with only its normal map, which compares geometry and its bake without colour.

```sh
# A kit piece: its source mesh and its game mesh's GLB before the KTX2 pass (Blender reads no KTX2)
<blender 5.2.2> -b --factory-startup -P scripts/review-triptych.py -- files --source <mesh> --game <glb> --out <dir> [--normal-space object]
# A Greyhaven nature rock, rebuilt by nature_rock.py with the kit's arguments; its sculpt is the source
<blender 5.2.2> -b --factory-startup -P scripts/review-triptych.py -- nature-rock --out <dir> [--shape stratified|boulder|slab]
python3 scripts/review-triptych-sheet.py <dir>
```

`--normal-space object` reads the game mesh's map as render-engine does. The script decodes glTF's frame into Blender's: glTF's (x, y, z) is Blender's (x, −z, y). In `nature-rock` mode it re-bakes the sculpt's normal in object space, encoded in glTF's frame, which is what slice 3 will ship. `--normal-space tangent` keeps the recipe's own bake. Run the nature rock from a checkout with its four Poly Haven textures hydrated:

```sh
git lfs pull --include="assets/canonical/poly-haven.rock-boulder-dry-*,assets/canonical/poly-haven.mossy-rock-diff-2k-jpg/*"
```

### The stratified rock

`greyhaven.nature.rock.1` (stratified, seed 4511, 3.2 × 3.0 × 2.2 m) has a 104,708-triangle sculpt and a 2,000-triangle game mesh with a 1024 px bake. The rebuild with its maps took about 2.5 minutes on the CPU.

![The stratified rock in grey: source, game mesh, game mesh with its object-space normal map](../review/high-to-low/greyhaven.nature.rock-stratified.grey.jpg)

![The stratified rock with its materials](../review/high-to-low/greyhaven.nature.rock-stratified.material.jpg)

Each value is the mean colour difference to the source (0–255). Silhouette IoU is 0.996 at the game camera and 0.995 at eye level for every column.

| Camera | Look | Without the normal map | With the object-space map | With the recipe's tangent-space map |
| --- | --- | ---: | ---: | ---: |
| Game camera | grey | 7.8 | **2.3** | 2.5 |
| Eye level | grey | 8.6 | **2.8** | 3.1 |
| Game camera | material | 8.2 | **3.2** | — |
| Eye level | material | 9.2 | **3.5** | — |

What the numbers and sheets show:

- The bake cuts the shading error to about a third. The bedding joints, ledges and chipped edges come back on 2,000 triangles; without the map the game mesh reads as a smoothed lump.
- In Blender the object-space map does slightly better than the recipe's tangent-space map, because Blender rebuilds the same MikkTSpace frame it baked in. The engines don't: the tangent-space map ships without tangents, which is why slice 3 moves it to object space.
- The material look's colour bake already carries the cavities and moss, so the normal map's share is smaller there than in grey.

The sheets' metrics are in [`review/high-to-low/greyhaven.nature.rock-stratified.metrics.json`](../review/high-to-low/greyhaven.nature.rock-stratified.metrics.json).

## Open questions

- **A second UV set.** render-engine samples every map through `TEXCOORD_0`. A piece whose colour is a tiling scan at full resolution (the crag modules, the fortress's walls, the outpost's plaster and shingles) would have to bake that colour into its unique UVs at about 1 cm per texel. That loses the scan's close-up detail. Alternatively, render-engine (and three-lighting) could read the object-space map through `TEXCOORD_1`, and the colour could keep tiling on `TEXCOORD_0`. Slice 2 should pick one before slices 4 and 5. Rocks and props can bake their colour, as they do now.
- **Declaring the space.** glTF has no field for a normal map's space, so a kit's descriptor has to say which materials' maps are object space. Slice 2 fixes the field. The baked levels of [#1024](levels-of-detail.md#baked-levels) mark the material itself (`extras.normalMapSpace: "object"`) and list the levels in the descriptor (`lodBake`).
- **`farm-structures`** should leave #1029's slice 5 (see [Not in the program](#not-in-the-program)).
