# Outpost house family: a composable recipe

[#1004](https://github.com/moritzbrantner/asset-tooling/issues/1004): one family of Greyhaven timber-framed houses, built from the [Outpost kit](outpost-kit.md)'s authored modules as components, so a designer changes one aspect of a house and keeps the rest. It is one existing kit's authoring pilot, not a new kit, release or construction grammar: the modules, their grid, openings, proxies and levels are the kit's, and the steps reuse its recipe, [partial regeneration](partial-regeneration.md) (#139) and the operation contract workflow-editor and workflow-runner already speak.

- **Parameters are data.** [`assets/recipes/outpost-house.json`](../assets/recipes/outpost-house.json) (schema [`outpost-house-recipe-v1`](../schemas/outpost-house-recipe-v1.schema.json)) declares every parameter with a typed descriptor (range, step, unit, choices, help) and the component that reads it, the seed groups, and the variants. The recipe validates it before anything runs.
- **Steps are operations.** Each component is an asset operation with typed ports and a JSON-Schema parameter list (`OUTPOST_HOUSE_OPERATIONS`, [`src/outpost-house-recipe.ts`](../src/outpost-house-recipe.ts)), built through `buildComponents` and `runAssetOperation`. The same operations become workflow-editor nodes (`createAssetOperationWorkflowNodeTemplates`), which connect only where the ports fit, and run through `createAssetOperationWorkflowExecutor`.
- **No release.** Nothing here publishes or changes a consumer. The variants go to review as [production candidates](production-candidates.md).

## Components

```text
plan ─┬─ proxies ◀── module.<part> ──▶ lod1.<part>
      ├─ far-geometry ─┬─ chain ◀──────────┘
      │                └─ far-bake ◀── materials
      └─────────────── assembly.{lod0, lod1, lod2, lod3, impostor} ──▶ descriptor
```

| Component | Operation | Reads | Inputs | Output |
| --- | --- | --- | --- | --- |
| `plan` | `recipe.outpost-house.plan` (TypeScript) | the plan's parameters and the `layout` seed group | none | the plan: the kit's composition items, footings and steps |
| `module.<part>` | `recipe.outpost-house.module` ([`outpost_house.py`](../adapters/blender/outpost_house.py)) | the part | the authored `.blend` | the kit's module, untextured placeholders `outpost-<material>` |
| `lod1.<part>` | `recipe.outpost-house.module-lod` ([`lod.py`](../adapters/blender/lod.py)) | the kit's 45 % ratio | the module | the kit's `lod1` collapse, with tangents |
| `materials` | `recipe.outpost-house.materials` (`outpost_house.py`) | roofing, wear, palette | none | the kit's textured materials, one quad each |
| `proxies` | `recipe.outpost-house.proxies` (TypeScript) | | plan, modules | every module's box proxies in the house's frame |
| `far-geometry` | `recipe.outpost-house.far-geometry` (`outpost_house.py`) | | plan | the kit's `lod2`/`lod3` cards of the plan's modules and the plan's block impostor, untextured, their pages laid out |
| `chain` | `recipe.outpost-house.chain` ([`lod_silhouette.py`](../adapters/blender/lod_silhouette.py)) | | plan, modules, lod1s, far geometry | the kit-lod-chain-v1 chain, silhouettes measured on the untextured levels; a chain that misses the policy fails |
| `far-bake` | `recipe.outpost-house.far-bake` (`outpost_house.py`) | | plan, far geometry, materials | the far page and the impostor page, baked from the modules dressed with the materials |
| `assembly.<level>` | `recipe.outpost-house.assembly` (TypeScript, glTF-Transform) | the level | plan, modules or far geometry, materials, pages | one level of the house, imported through `scene.import.gltf@2` |
| `descriptor` | `recipe.outpost-house.descriptor` (TypeScript) | the house's key | plan, chain, proxies, the five levels | the house's composition, levels, chain, proxies and budgets |

[`scripts/outpost-house-components.ts`](../scripts/outpost-house-components.ts) declares the stages; `module.<part>` and `lod1.<part>` are keyed by part, so a module does not depend on where it stands and every variant that uses it reuses it. The Blender components call the kit recipe's own functions (`load_module`, `course_stone`, `roof_tiles`, `material`, `far_cards`, `impostor_shape`), declared as the inputs `outpost`, `common` and `kit` as [Marshal Greywatch's house](greyhaven-marshal-house.md) does; none of the kit's runs or bytes change.

## Parameters and seed groups

| Key | Owner | Kind | Values |
| --- | --- | --- | --- |
| `flooring` | plan | choice | `earth` (default) or `planks` (Outpost timber panels inside the walls) |
| `entryProfile` | plan | choice | `flush` or `recessed` (a one-metre inset front door bay) |
| `attachment` | plan | choice | `none`, `side-porch` (an open work porch), or `side-workroom` (an enclosed workroom) |
| `roofline` | plan | choice | `eaves-front` (the ridge along the front, the Outpost house), `gable-front` (the ridge running back, a gable to the street, the smithy) |
| `length` | plan | number | 6–12 m along the ridge, 1 m steps |
| `span` | plan | number | 6 m (the kit's gable and roof) or 7 m (the wide ones) |
| `elevations.front`, `.back`, `.left`, `.right` | plan | elevation | the wall's modules left to right as seen from outside (`wall`, `wall-half`, `wall-window`, `wall-door` on the front, `wall-hearth`), or `{ windows, door? }` for the layout seed to place |
| `chimney` | plan | choice | the gable the outside chimney stands against: `left` or `right` (eaves-front), `back` (gable-front) |
| `doorway` | plan | choice | `leaf` (the closed plank door) or `open` (an enterable house) |
| `partition` | plan | number or null | where the inside `partition-door` crosses a 7 m wide house |
| `roof` | materials | choice | `shingle` or `slate` |
| `wear` | materials | number | 0–1 in 0.05 steps: the kit's baked wear |
| `palette.plaster`, `.timber`, `.planks` | materials | colour | sRGB base-colour factors over the kit's plaster, timber frame and planks (door, shutters, gable louvres, roof boards) |

The **`layout`** seed group places the windows of a wall given as a count. Each wall draws its own sub-seed (`componentSeed` from the group's seed, the family, its version, the `plan` component and the wall's side), from the arrangements that fit, mirror-symmetric ones first. A reseed moves only counted walls' windows, never an explicit wall's, and one wall's count never moves another's. The materials are seedless: the kit's textures come from fixed seeds.

`bun scripts/build-outpost-house.ts params` lists every descriptor, the seed groups and the variants as JSON: the read side a workbench or the recipe server ([#1041](https://github.com/moritzbrantner/asset-tooling/issues/1041)) needs.

`bun scripts/build-outpost-house.ts plan` reads one JSON object with a `requests` array from stdin and writes `{"plans":[{"plan": …, "roof": …, "roofParts": […]}]}` in request order. Each request can select a manifest `variant`, override its parameter values with `set`, and supply a `seeds.layout` integer. The command needs neither Blender nor the authored kit payload. An invalid request fails the entire batch and identifies its array index on stderr.

For a consumer composing published Outpost modules, the plan gives item keys, metre translations and yaw angles in degrees about +Y. The entrance faces +Z. The ridge yaw in `frame` is already applied to the item, foundation and step transforms. `roofParts` lists only the published roof keys used by that plan. For those keys, use the `slate` variant if `roof` is `slate`. Shingle roofs and all other keys use `default`. A `leaf` doorway includes the closed door module at its hinge. An `open` doorway omits the leaf. The consumer can swing a retained leaf about +Y using the kit's hinge angle and choose footing heights and step treads for the terrain. [Outpost kit placement and footings](outpost-kit.md#compositions) A recessed entry shifts the door frame and retained leaf one metre inward. One-metre wall returns close both sides; a return at an outer corner reuses the existing side wall. The front footings are replaced around the opening and supplemented below the inset frame and returns. `entry` records the real threshold, outer threshold, bay bounds and depth; affected modules and footings carry `entry: "recess"`. `steps` locates the actual threshold, while consumers provide a supported path from the outer threshold to it. The roof remains unchanged over the entry, the concave footprint records the inset, and `footprint.enclosedOutline` traces the wall enclosure without any open porch. The enclosure polygon is present for recessed plans and has counterclockwise winding without a spur at a corner bay. Near levels and collision proxies retain each module; the far block impostor simplifies the recess within its 32-triangle budget.

A `side-porch` projects 2 m from the rear 3.365 m of a side wall. Its roof uses the published narrow roof with local scale `[1, 0.25, 0.5]`; its eave is at 3.10 m and its ridge at 3.58 m, below the 3.60 m wall top. Two shortened corner modules stand on scaled chimney-footing pads centred under their bases and meet the outer eave. The front entrance and its steps are unchanged. The plan marks the added items and foundations with `attachment`, includes their scales and a concave `footprint.outline`, and reports their support positions. Consumers must apply each item’s scale before yaw and translation. The family assembly, collision proxies, far cards and simplified block impostor use the same transforms; the impostor trades small fascia faces for the porch roof and posts within the existing triangle budget.

A `side-workroom` adds a 3 × 4 m room beside two shared wall bays. One bay becomes a 1.2 m open interior doorway, and the outer wall has a window. The lower roof spans between the gable and the house, below the main eaves. Three exterior walls have their own footings. The main front threshold remains the first step in the plan. With planks selected, the floor tiles cover the room and the passage through the wall at the main floor height. `workroom` reports the side, wall bounds, roof heights, and passage coordinates. The far impostor preserves the workroom outline and roof within the existing triangle budget.

The shared wall has two footing segments beside the opening. The passage boards run 0.32 m to either side of the wall datum and meet both inset floors. In the standalone assembly, the attached room uses the kit's simplified module meshes. The floor retains the visible board faces at full detail and uses the board tops at the next level. The long-house workroom with a recessed entry measured 11,654 triangles against the existing 12,000-triangle assembly budget.

For example, `printf '%s' '{"requests":[{"variant":"long-house","set":{"attachment":"side-porch"}}]}' | bun scripts/build-outpost-house.ts plan` prints the plan without invoking Blender. `none` remains the default and preserves existing plans.

For `flooring: "planks"`, the plan also gives `floor.outline` and exact `floor.tiles` transforms for 1 m panels, at y=0 with a 0.02 m top and grain along +X. The floor is inset 0.32 m to the wall's inner face; a recessed entry is cut out including its side returns, whose room-facing edges sit 0.28 m beyond the bay after the return joint adjustment. A floor tile has local x/z bounds −0.5…0.5 m and y bounds −0.01…0.02 m. Use its per-tile scale before translation. A porch is outside this enclosure. `earth` omits `floor` and does not change older plans. The house family places the panels at lod0 and lod1, provides floor collision proxies, and omits the interior floor from its exterior far cards and impostor.

Build just the independently consumable tile with `ASSET_TOOLING_BLENDER=<blender> bun scripts/build-outpost-floor.ts --out <directory>`. This produces `outpost-floor.kit.tar`, `recipe.json`, and `lineage.json`; stdout gives the tar hash and export reference. Pass `--recipe <recipe.json>` to replay after validating the declared settings and source hashes. The tar contains `outpost-floor.kit.tile` / `default`, built from the Marshal-house 0.2 m board construction and Outpost's wood and dark joint materials. Its declared sources are `outpost_floor.py`, `outpost.py` and `kit_common.py`; it does not need the authored kit `.blend` or a full Outpost release.

### What fails closed

Run `uv run scripts/verify-outpost-house-enclosures.py` for the independent wall-outline check. It uses GEOS to polygonize the placed wall segments, subtract the plinths, and compare the result with the reported enclosure and floor tiles. The 882 cases cover every two-metre front door position on the supported metre grids, both roof orientations, and all three side attachment settings. The regional consumer separately measures the exported triangles at the thresholds.

The two faces of a shared workroom wall have different offsets. On the workroom side, its stone face is 10 mm past the wall datum at finished floor height. The planks extend 2 mm under that face, so `floor.workroomInset` is 8 mm. The three outer edges and the main room retain the 320 mm inset to the back of their walls. The reused socles under the partition sit 74 mm toward the main room, so their footing edge bears on terrain 2 mm clear of the plank cut. The doorway remains open through both finishes.

The manifest and every request are checked before anything runs, each failure naming its JSON path (`$.variants.long-house.params.length: 13 is above the maximum 12`): unknown fields, parameters and seed groups, out-of-range and off-step numbers, unknown choices and modules, colours that are not `#rrggbb`. Every variant is then planned, so a combination the kit cannot build fails too:

- modules that do not fill their wall (`the front wall: wall-window, wall-door, wall-window make 6 m, not the wall's 10 m`);
- a 7 m span of odd length (the wide roof has no half section);
- no door, two doors, or a door off the front;
- a chimney on an eave, on the front, or before an opening of its gable (it keeps the gable's middle 1.2 m solid);
- a `wall-hearth` away from the chimney's gable or off its centre;
- a partition outside a wide house, off a module joint of both eave walls, or leaving a room under 3 m;
- a counted wall that cannot hold its windows;
- an explicitly placed corner recess that intersects a side window or hearth, or an interior partition crossing the inset. Counted front layouts select a non-corner doorway for a recess.

The planner accepts all three [Outpost kit compositions](outpost-kit.md#compositions). The kit's `house` uses a solid wall module behind the chimney on the +X gable ([#1052](https://github.com/moritzbrantner/asset-tooling/issues/1052)).

## Compatibility with the kit

- **Layout.** `ridgeComposition` and `ridgeFootings` are the kit recipe's `composition` and `footings` ported line for line. They reproduce the kit's three compositions (items, foundations, steps) exactly: [`test/fixtures/outpost-house/kit-compositions.json`](../test/fixtures/outpost-house/kit-compositions.json) holds them, `test/outpost-house-recipe.test.ts` checks the composer against it, and the Blender suite checks the fixture against a live run of the kit's recipe.
- **Geometry.** A `module.<part>` component is the kit's module with its textured materials swapped for placeholders of the same names: the Blender suite compares `wall-window`, `roof` and `chimney` with the kit's own runs, every primitive's indices, positions, normals, UVs and tangents identical.
- **Levels.** `lod1` is the kit's collapse; `lod2`, `lod3` and the impostor are the kit's cards and block impostor (`far_cards`, `impostor_shape`) for the plan's own modules and frame; the chain follows the kit LOD policy and the kit's switch distances (60, 150, 300 and 600 m).
- **Materials.** At wear 0 the library's textures are the kit's (same code, same seeds). The default timber factor is the kit's (0.62, 0.56, 0.52) rounded to 8-bit sRGB (`#9e8f85`). Under wear, the family's baked roofs keep every unit: a baked missing unit repeats in every 1 m tile of every roof module, which reads as a grid of holes on a whole roof (the kit's own note); the game drops units per tile from the kit's wear masks, and the moss, grime and streaks stay baked.

## The variants

Three variants of the manifest, each a different footprint, roofline and set of openings, all from the same modules:

| Variant | Footprint | Roofline | Openings | Chimney | Materials |
| --- | --- | --- | --- | --- | --- |
| `long-house` | 10 × 6 m | eaves-front, 6 m span | three windows round an off-centre door; three counted back windows | right gable, before a solid wall | slate, wear 0.25, warm plaster, green shutters |
| `gable-house` | 6 × 9 m | gable-front | the door between two windows under the gable; two counted windows down each eave | back gable | shingle, wear 0.5, ochre plaster, oxblood shutters |
| `hall-house` | 10 × 7 m | eaves-front, 7 m span | an open doorway, windows both sides; a hearth inside the left gable, a partition 2 m right of centre | left gable, behind the hearth | slate, pristine, pale lime plaster, blue-grey shutters |

Each house's levels in drawn triangles, from a local build on 2026-12-09 (the descriptor carries each build's measurements); every chain meets the kit LOD policy, and every house stays within its budgets (`HOUSE_BUDGETS`: 12,000 triangles at lod0, eight materials, 512 px textures, a 32-triangle impostor):

| Variant | Items | Modules | lod0 | lod1 | lod2 | lod3 | impostor | Silhouette IoU at the switches | Proxies |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `long-house` | 32 | 10 | 10,068 | 4,475 (44.4 %) | 1,278 (12.7 %) | 522 (5.2 %) | 28 | 0.9951, 0.9806, 0.9589, 0.9768 | 34 |
| `gable-house` | 31 | 11 | 9,466 | 4,205 (44.4 %) | 1,204 (12.7 %) | 488 (5.2 %) | 28 | 0.9973, 0.9811, 0.9435, 0.979 | 33 |
| `hall-house` | 34 | 11 | 11,206 | 4,975 (44.4 %) | 1,434 (12.8 %) | 566 (5.1 %) | 28 | 0.9976, 0.9808, 0.9716, 0.9771 | 39 |

The kit's own layouts measure 8,072–10,062 triangles at lod0 with the same shares (the [kit's levels](outpost-kit.md#levels-of-detail)).

[`review/outpost-house/variants.jpg`](../review/outpost-house/variants.jpg): the three variants (rows) at the Greyhaven game camera (12 m, pitched 0.42 rad, 50° vertical field of view, a 1920 × 1080 frame cropped to the house), from the front-right and the back-left (EEVEE, [`scripts/review-outpost-house.py`](../scripts/review-outpost-house.py)), the sheet at half size.

![The three variants at the game camera](../review/outpost-house/variants.jpg)

[`review/outpost-house/levels.jpg`](../review/outpost-house/levels.jpg): each variant's lod0, lod1, lod2, lod3 and impostor (rows: long, gable, hall house) at the same camera, at 40 %.

![Each variant's levels](../review/outpost-house/levels.jpg)

[`review/outpost-house/kit-review.jpg`](../review/outpost-house/kit-review.jpg): the same levels drawn by render-engine's engine-side kit review ([`examples/kit_review`](https://github.com/moritzbrantner/render-engine/blob/main/docs/kit-review.md) at render-engine `678b4a8`, read through its kit reader from the review kit's bundle with KTX2 textures; its sheet, at the game camera, one row per house: full detail, then each level). Each level against full detail, as kit_review measures it (mean 8-bit difference over the covered pixels, FLIP, silhouette IoU), at the game camera and where the high tier switches to it:

![The variants in render-engine](../review/outpost-house/kit-review.jpg)

| House | Level | Game camera: diff / FLIP / IoU | High-tier switch: diff / IoU |
| --- | --- | --- | --- |
| `long-house` | lod1 | 4.49 / 0.0498 / 0.9964 | 2.9 / 0.9954 |
| `long-house` | lod2 | 9.83 / 0.1027 / 0.9767 | 13.47 / 0.9811 |
| `long-house` | lod3 | 11.73 / 0.1146 / 0.9592 | 12.01 / 0.9734 |
| `long-house` | impostor | 15.58 / 0.1404 / 0.9774 | 10.5 / 0.986 |
| `gable-house` | lod1 | 7.23 / 0.0641 / 0.9978 | 2.92 / 0.996 |
| `gable-house` | lod2 | 12.47 / 0.1115 / 0.9786 | 11.14 / 0.9832 |
| `gable-house` | lod3 | 14.61 / 0.1231 / 0.9653 | 10.49 / 0.9721 |
| `gable-house` | impostor | 17.43 / 0.1379 / 0.9847 | 9.02 / 0.9793 |
| `hall-house` | lod1 | 4.62 / 0.0535 / 0.9976 | 3.01 / 0.9962 |
| `hall-house` | lod2 | 10.25 / 0.1103 / 0.982 | 13.88 / 0.9833 |
| `hall-house` | lod3 | 11.3 / 0.1151 / 0.9676 | 12.98 / 0.9799 |
| `hall-house` | impostor | 17.01 / 0.1536 / 0.9744 | 10.5 / 0.9516 |

The far levels are the kit's, as its own layouts draw them: at the game camera, 12 m away, they are far nearer than any tier draws them (lod2 from 150 m), so their differences there are the cards' flatness, not what a player sees.

## Edits: what reruns

`build --edits <variant>` runs an edit sequence on one variant, each step over the last one's object store and cache, and checks every claim (`editSequence`, [`scripts/build-outpost-house.ts`](../scripts/build-outpost-house.ts)):

| Step | Executed | Reused | Preserved | Bytes written | Seconds |
| --- | --- | --- | --- | --- | --- |
| build `long-house` (cold) | 32 | 0 | 0 | 11,310,413 | 105.6 |
| build `gable-house` after it | 14 | 20 | 0 | 11,237,099 | 46.4 |
| build `hall-house` after both | 22 | 12 | 0 | 11,349,442 | 99.2 |
| edits on `long-house`: cold | 32 | 0 | 0 | 11,310,413 | 118.3 |
| roofing: slate → shingle | 8 | 24 | 0 | 10,875,879 | 15.1 |
| paint: planks → `#5b6b7a` | 8 | 24 | 0 | 10,689,597 | 13.3 |
| layout reseed (7 → 8) | 11 | 21 | 0 | 8,656,850 | 44.3 |
| open doorway | 11 | 19 | 0 | 8,619,284 | 44.1 |
| undo | 0 | 32 | 0 | 0 | 0.3 |
| paint, cache cleared, 20 modules and levels preserved | 12 | 0 | 20 | 0 | 4.5 |

The counts are the evidence; the seconds are wall-clock on a shared 16-thread machine while another agent's Blender suites ran (load about 19), so they are contaminated and only their proportions mean much. For scale: the whole Outpost kit (16 modules and their levels, 28 footings, three layouts' chains, KTX2) built cold in 3 min 37 s on the same machine, less loaded, the same day. The gable house reused the long house's 20 shared module and level components. In the last step the executors of the plan and the rest ran again (the result cache was gone), but their Blender runs were served by each workspace's generation cache, hence the seconds; the preserved modules were neither run nor looked up. The bytes written are mostly the assemblies' embedded textures.

- **Material edits** (the roofing, a paint colour) run the materials, the bake, the five assemblies and the descriptor. The plan, every module and `lod1`, the proxies, the far geometry and the chain are the same objects (component IDs and SHA-256 unchanged), and every level's geometry, node for node and attribute for attribute, is identical.
- **Structural edits** (a layout reseed moves the back wall's windows, an open doorway drops the leaf) run the plan and its dependants: the proxies, the far geometry, the chain, the bake and the assemblies. Every module still used and the materials are reused; the far geometry may come out the same bytes when only windows move (its cards and the block depend on the modules and the frame).
- **Undo** builds nothing and writes nothing.
- **Preservation.** With the result cache deleted, the paint edit keeps the accepted modules and levels by their recorded evidence alone (`preserve`): they are neither run nor looked up, and the result equals the cached build's.

[`review/outpost-house/edits.jpg`](../review/outpost-house/edits.jpg): `long-house` as built, after the roofing edit (top), after the paint edit and after the layout reseed (bottom), each from the front-right and the back-left at the game camera.

![Edits](../review/outpost-house/edits.jpg)

## Review

The candidates in [`review/outpost-house/`](../review/outpost-house/) (`<variant>/candidate.json`, the five level GLBs with KTX2 textures, Git LFS) are `production-candidate-v1`s for the hosted Production Studio ([submission](production-studio-submission.md#candidates-a-producer-built)), one per variant, logical IDs `outpost.house.<variant>`: static scenery, the house's box proxies, each level at its switch distance. Two of the profile's checks fail by the kit's design: `material-limits` (a house draws the kit's per-module opaque materials, static scenery allows one) and `material-names-stable` (the far levels draw one baked page, the impostor its own). The owner waived both deliberately on 2026-12-09 after reviewing the variants (`OWNER_WAIVERS` in `scripts/build-outpost-house.ts`, a `config.waivers` reason the studio shows as passing); any other failing check is still recorded as not met. Approval stays the owner's in the studio. Nothing is approved here.

```sh
bun scripts/production-studio-submit.ts submit-candidates review/outpost-house/*/candidate.json --dry-run
gh workflow run production-studio-candidates.yml -f candidates='review/outpost-house/*/candidate.json'
```

## Run it

```sh
bun scripts/build-outpost-house.ts params                                           # the parameter listing
printf '%s\n' '{"requests":[{"variant":"gable-house","set":{"length":8,"doorway":"open","roof":"slate"},"seeds":{"layout":1402}}]}' |
  bun scripts/build-outpost-house.ts plan
printf '%s\n' '{"variant":"long-house","set":{"entryProfile":"recessed","flooring":"planks","attachment":"side-porch"},"seeds":{"layout":7}}' |
  ASSET_TOOLING_BLENDER=<blender> bun scripts/build-outpost-house.ts model --out <dir>
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-outpost-house.ts build --out <dir> --edits long-house
<blender> -b --factory-startup -P scripts/review-outpost-house.py -- --out <dir>/review --sheet variants \
  long-house=<dir>/houses/long-house/lod0.glb gable-house=<dir>/houses/gable-house/lod0.glb hall-house=<dir>/houses/hall-house/lod0.glb
cargo run --release --example kit_review -- <dir>/bundle outpost.house.long-house outpost.house.gable-house outpost.house.hall-house --out <dir>/kit-review   # in render-engine
bun scripts/build-outpost-house.ts candidates --out <dir> --to review/outpost-house
bun test test/outpost-house-recipe.test.ts                                           # no Blender
BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/outpost-house
```

`model` accepts one request directly on stdin. The command uses the same component build as `build` and returns one JSON object with the absolute path, SHA-256 and byte length of its self-contained LOD0 GLB with embedded PNG textures. The path is content-addressed in the workspace object store. The response includes the assembled plan, stored mesh triangle count, material names, component execution and reuse evidence, and the Blender version. Shared meshes, such as the plank floor panels, contribute their triangles once to that count. `producerRevision` records the producer checkout's Git HEAD when available and is `null` otherwise. Keep using the same workspace to reuse verified components across edits. The command needs the pinned Blender version and a Git LFS-hydrated `assets/authored/outpost-kit.blend`.

`build` writes `<dir>/houses/<variant>/<level>.glb` (PNG textures, for Blender), the review kit (`<dir>/bundle`, `<dir>/outpost.house.tar`, `<dir>/descriptor.json`: a `gltf-resources-v1` bundle with KTX2 textures and an `outpost-house-descriptor-v1` attachment, which render-engine's kit reader opens like any kit) and `<dir>/report.json`.

## Not yet

- Other families, settlement placement and the game's adoption are separate issues; so is a release of house compositions.
- The plan's choices stop at what the kit's modules allow: no hip or half-hip roofs, no second storey, no jetty, no decoration beyond the palette (painted woodwork is Greyhaven's Black Forest touch the modules can carry).
- `recipe.outpost-house.module-lod` wraps `lod.py` for this family; [#1041](https://github.com/moritzbrantner/asset-tooling/issues/1041)'s registered transformations (`lod`, the silhouette check) should replace it and `chain`'s call into `lod_silhouette.py` when they land. The parameter manifest's shape is this family's; [#1042](https://github.com/moritzbrantner/asset-tooling/issues/1042) decides the shared one.
- The far bake runs once per material set: the cards' geometry is reused, their pictures are not.
