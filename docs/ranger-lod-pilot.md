# Ranger LOD pilot

[#896](https://github.com/moritzbrantner/asset-tooling/issues/896) gave one character meaningful levels of detail again, as hash-bound [production candidates](production-candidates.md) for the Production Studio ([moenarch-games/mmorpg#1431](https://github.com/moenarch-games/mmorpg/issues/1431)). Atlas Decision 1.4.3 supersedes the November 2026 no-levels rule (Decision 1.4.2, [#516](https://github.com/moritzbrantner/asset-tooling/issues/516)) for this pilot, and Decision 1.4.4 ([#907](https://github.com/moritzbrantner/asset-tooling/issues/907)) makes it **decomposable**: the male body and each of the seven Ranger garments are their own candidate with their own levels on the shared humanoid rig, reviewed and approved separately, so any loot combination reuses them. The first, welded candidate (`humanoid.ranger.male.dressed`, mmorpg PR #1457) is withdrawn. The [#858 LOD audit](lod-audit.md#input-for-the-ranger-lod-pilot-896) is the plan this follows. Nothing here approves a candidate, and no game draws one until a reviewer approves the exact candidate and the game integrates it ([mmorpg#1435](https://github.com/moenarch-games/mmorpg/issues/1435), [#1436](https://github.com/moenarch-games/mmorpg/issues/1436)).

## The candidates

[`review/ranger-lod-parts/`](../review/ranger-lod-parts/) holds one candidate directory per part, named by the part's existing release identity (logical asset ID `<key>` for the `default` variant, else `<key>.<variant>`, as the [automatic submission](production-studio-submission.md) names them):

| Part | Candidate | Facets |
| --- | --- | --- |
| Generic male body (`humanoid-body-male`, variant `default`) | `humanoid.body.male` | `skinned` |
| Hood, tunic, pauldron, bracers, belts, trousers, boots (`humanoid-clothing`, male variants) | `humanoid-clothing.ranger.<garment>.male` | `skinned + modular-equipment` |

Each directory has `lod0.glb`, `lod1.glb` (switch at 15 m) and `lod2.glb` (switch at 35 m, distances on the browser's 50° camera), `candidate.json`, `receipts/build.json` and its evidence:

- `pose-deformation`: the part's levels against its own LOD0 in six gameplay poses;
- `socket-alignment`: the rig, the socket joints and their rest frames; for a garment, that its 65 rest joints match the body's;
- `open-borders`: every hem, body-region cut and the hood's face opening is kept vertex for vertex at every level, so a part stays stitched to whatever it meets (no gaps);
- `layering` (garments): the body under the garment at every pair of body and garment levels (3 × 3), in the six poses and in the idle pose at the extreme builds (`build.heavy`, `build.lean`).

The body keeps every region (neck, torso, hips, upper arms, forearms, hands, thighs, shins, feet) as its own node, plus face, eyes and brows: which regions a look hides is the outfit's choice. A garment is the garment library's own scene, carrying the 65-joint rig joint for joint with the body; a consumer rebinds it to the body's joints by name, as both clients do. No part is welded to another and no outfit is prebuilt.

The composed look, the dressed Ranger as the clients draw it (the body without the regions the seven garments hide, plus the garments, every part at the same level), is evidence beside the candidates, not a candidate: [`review/ranger-lod-parts/composed/`](../review/ranger-lod-parts/composed/) has its pose deformation and the layering of every pair of parts that overlap (`composed.json`) and the review renders (`silhouette-review.json`, one contact sheet per pose in `review/`). Composing and decomposing parts in the studio viewer is [moenarch-games/mmorpg#1541](https://github.com/moenarch-games/mmorpg/issues/1541).

Collision: declared none; the game owns movement and hit/hurt volumes ([mmorpg#1434](https://github.com/moenarch-games/mmorpg/issues/1434)), and levels never change the rig those follow.

## How they are built

[`scripts/build-ranger-lod-parts.ts`](../scripts/build-ranger-lod-parts.ts) over [`scripts/skinned-lod.ts`](../scripts/skinned-lod.ts) and [`scripts/lod-layering.ts`](../scripts/lod-layering.ts), with glTF-Transform and meshoptimizer only (no Blender):

1. **Read the parts.** The published body and each garment's male scene of the garment library, each as its own document. The build fails unless a garment's mesh nodes and triangles match its descriptor and every joint sits where the body's does at rest (within 0.1 mm).
2. **Weld losslessly.** glTF-Transform's `weld` merges only bitwise-identical vertices; the build checks every triangle corner reads the same position, normal, UV, colour, joints, weights and morph deltas as before.
3. **Index-only levels.** Each level is a new index buffer over LOD0's own vertices, from meshoptimizer's `simplifyWithAttributes`. Skin weights, UVs, colours, normals and every morph target are LOD0's in every level: a heavy build, an aged face or a face control never snaps at a switch. The simplifier weighs, besides the rest positions, each vertex's skinned position in the six poses, its position under the two strongest morph targets of its primitive, normals, UVs and (where it varies) the zone colour.
4. **Ratios per part.** Each part aims at `LOD_RATIOS` (50 % and 20 % of its own LOD0) and each level must halve the one before it (the profile's lod-reduction check). Within a part, primitives whose error would pass about one pixel at the switch distance keep their detail and the free ones give up more; only when that cannot reach the ratio does the part's pixel cap grow (by 1.25×, at most 2 px), and the receipt records the cap it needed.
5. **Protected edges.** Open borders (position-welded, so UV seams do not count) stay locked on skin and cloth. The metal fittings are decoration; their borders may move and a stud may go whole within the cap.
6. **Layering refinement.** A garment's levels are checked over the body (every body level, the regions it hides left out) and over every Ranger garment it covers (same level). Where a point pokes through by more than half a pixel at the coarser level's switch distance, the garment keeps its vertices around where that point projects onto it, deepest pokes first, and is simplified again, until nothing more pokes through or a level would no longer halve the one before it. The body is never locked: it is the innermost layer of every outfit and shared by all of them.

`profile.config` in each manifest records every setting.

**Layering check** (`scripts/lod-layering.ts`): the inner points LOD0 hides are the inner LOD0 vertices behind the outer LOD0 surface within 5 cm, away from its open borders. At a level pair, those the inner level still draws and the centroids of its fully hidden triangles are judged along the outer LOD0 normal where they project: the outer level's surface is where that line crosses it nearest to LOD0's crossing, so double-sided cloth is judged by the face that hid the point. A point in front of that crossing (beyond how far in front of LOD0 it already was) pokes through. Points beside a hem, or whose line meets the level more than 5 cm from LOD0's crossing, are counted as unjudged.

## Result

| Part | Vertices (source / welded) | LOD0 | lod1 | lod2 | Morph targets | Worst deformation lod1 / lod2 | Worst poke over the body |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `humanoid.body.male` | 8,869 / 8,599 | 14,318 | 6,950 (48.5 %) | 2,816 (19.7 %) | 16–78 | 1.67 / 1.18 px | — |
| `…ranger.hood.male` | 1,240 / 1,240 | 2,136 | 1,068 (50 %) | 426 (19.9 %) | 16 | 0.67 / 0.65 px | 0.17 px |
| `…ranger.tunic.male` | 12,147 / 4,661 | 6,046 | 3,022 (50 %) | 1,510 (25.0 %) | 16 | 1.26 / 1.65 px | 0.73 px |
| `…ranger.pauldron.male` | 1,092 / 1,092 | 1,376 | 688 (50 %) | 274 (19.9 %) | 16 | 0.17 / 0.26 px | 0.03 px |
| `…ranger.bracers.male` | 8,000 / 4,000 | 3,636 | 1,818 (50 %) | 605 (16.6 %) | 16 | 0.67 / 0.79 px | 0.50 px |
| `…ranger.belts.male` (revision 2, #913) | 1,856 / 928 | 804 | 400 (49.8 %) | 138 (17.2 %) | 16 | 0.16 / 0.85 px | 0.34 px |
| `…ranger.trousers.male` | 644 / 644 | 1,128 | 564 (50 %) | 258 (22.9 %) | 16 | 1.55 / 1.61 px | 0.46 px |
| `…ranger.boots.male` (revision 2, #913) | 30,522 / 8,092 | 7,648 | 3,778 (49.4 %) | 1,304 (17.1 %) | 16 | 0.91 / 0.85 px | 0 px |
| Composed look of #907 (body without the hidden regions, plus the seven garments, the belts and boots before #913) | | 33,078 | 16,420 | 6,409 | | 1.55 / 1.53 px | |

**Revision 2 of the belts and boots** ([#913](https://github.com/moritzbrantner/asset-tooling/issues/913), the owner's review of studio tasks 4 and 5): one belt instead of two, and boots without the middle strap and with a smaller, plain knee guard, rebuilt in the garment library ([humanoid clothing](humanoid-clothing.md#meshes)) and then here. The boots' source vertices still count the dropped faces' vertices, which the shared vertex buffer keeps unreferenced. The other six candidates (the body, hood, tunic, pauldron, bracers and trousers) are kept byte for byte, so their reviews stand: a full rebuild also refines the tunic's and trousers' `lod1` and `lod2` again over the new parts, so only the belts' and boots' directories of that run were committed. The composed evidence and silhouettes in `composed/` are #907's, with the old belts and boots. In #913's run, the belts under the tunic reached 0.56 px at `lod2` and the boots under the trousers 0.48 px (against the re-refined tunic and trousers). Before and after renders of both pieces at LOD0 (front, side, three-quarter): [`owner-review/belts-913.jpg`](../review/ranger-lod-parts/owner-review/belts-913.jpg), [`owner-review/boots-913.jpg`](../review/ranger-lod-parts/owner-review/boots-913.jpg).

Pixels are on the 50° camera at 1080p at the level's switch distance (15 m: 13 mm a pixel, 35 m: 30 mm). Vertices are counted per primitive, as mmorpg's garment merge copies them. The tunic and trousers keep more than 20 % at `lod2`: the layering refinement locks the vertices that cover the body tightly (the tunic's flaps over the hips, the trouser hems), and the tunic stops at exactly half its `lod1`.

**Layering, garment by garment** (`layering.json` in each garment's candidate): every garment's levels keep the body behind it within half a pixel at every pair of body and garment levels, except the **tunic at `lod2`**: up to 0.73 px at 35 m (about 2 cm) where the hips show under its front flaps without trousers, in the run and strike poses. Locking more of it would keep `lod2` from halving `lod1`.

**Composed look** (`composed/composed.json`): all overlapping pairs of parts stay within half a pixel at `lod1`; at `lod2`, three pairs under the tunic reach 0.56–0.68 px (the body at the hips, the bracers at the elbows, the belts at the waist), for the same reason. Hems and region cuts are kept at every level of every part (`open-borders.json`), so nothing opens between parts.

**Silhouettes** (`composed/silhouette-review.json`, sheets in `composed/review/`): the composed look, every level rendered in the six poses from the audit's 50° camera (slightly above, front-left quarter) at 1.5 m, 3.5 m, 15 m and 35 m as the true 1080p pixels. `lod1` keeps a silhouette IoU of at least 0.991 and a mean colour difference under 1 (of 255) at its 15 m switch in every pose. `lod2` keeps 0.949–0.979 and a colour difference of 4.1–4.3 at its 35 m switch, where the figure is about 125 px tall; the worst pose is the strike wind-up. The welded candidate of #896 kept the same IoU and a colour difference under 2.8: there the boots kept 25 % at `lod2` at the cost of the other parts, here every part reaches its own ratio, so the boots' studs and buckles thin out.

**Look** (the reviewer's own judgement is what counts):

- At the switches, `lod1` cannot be told from LOD0; `lod2` reads the same with slightly thinner contours (an index-only level keeps existing vertices, so curved surfaces collapse onto their chords).
- At 1.5 m, closer than either level is drawn, `lod1` keeps the fingers, straps, buckles and the hood's opening; `lod2` thins the boots' studs and buckles and the bracer straps and facets the hood.
- No garment gap, hem lift or body showing through appears in the sheets; the measured residue is the tunic's `lod2` above.

## Costs

Per part, the levels add only index arrays to LOD0's shared vertex buffer and morph targets (`receipts/build.json`, `sharedLayoutBytes`). The level GLBs are self-contained for review, so each carries the whole vertex and morph data (the body's 6.1 MB are mostly its face morphs and KTX2 textures; the garments 0.2–2.4 MB). The build takes about 15 s of CPU for the parts and their refinement and about 2 minutes with all its evidence, at under 1 GB of memory, with no Blender run. The review renders run Blender headless once per change of any part's level GLBs: 72 renders of the composed look.

## Rebuilding and caching

```sh
gh release download humanoid-body-male -R moritzbrantner/asset-tooling -D <src>/body \
  -p 'humanoid.body.male.default.*' -p 'tex-*.ktx2' -p 'humanoid.body.male.clips.base.glb' \
  -p 'humanoid.body.male.clips.strike.glb' -p 'humanoid.body.male.clips.bow.glb'
gh release download humanoid-clothing -R moritzbrantner/asset-tooling -D <src>/clothing -p descriptor.json -p humanoid-clothing.kit.tar
mkdir -p <src>/clothing/kit && tar -xf <src>/clothing/humanoid-clothing.kit.tar -C <src>/clothing/kit
bun scripts/build-ranger-lod-parts.ts --body <src>/body --clothing <src>/clothing
bun scripts/review-ranger-lod-parts.ts --parts review/ranger-lod-parts --body <src>/body --work <scratch>
```

The manifests are the cache key. The build does nothing when every part's directory already holds a candidate that verifies and was built from the same source SHA-256s, profile, configuration, recipe SHA-256s and processor versions (`--force` rebuilds anyway). A garment's sources include the body's, because its layering evidence is measured over the body's levels; the body's include no garment. The review renders only when some part's level GLBs differ from the ones the existing silhouette evidence names.

## Submitting

The candidates go to the hosted studio's `mmorpg` project through the [automatic submission](production-studio-submission.md)'s producer code path: `submit-candidates` sends existing, verified candidate directories, a new task per part or a revision of the part's task, or nothing when its latest revision holds the same bytes.

```sh
PRODUCTION_STUDIO_URL=https://moenarch.com/production-studio PRODUCTION_STUDIO_TOKEN=… \
  bun scripts/production-studio-submit.ts submit-candidates review/ranger-lod-parts/*/candidate.json
```

The producer token lives only in the `PRODUCTION_STUDIO_TOKEN` secret, so the submission runs from `main` through the dispatchable [`production-studio-candidates.yml`](../.github/workflows/production-studio-candidates.yml) workflow, which takes the candidate globs (revision 2 of the belts and boots, #913):

```sh
gh workflow run production-studio-candidates.yml -R moritzbrantner/asset-tooling \
  -f candidates="review/ranger-lod-parts/humanoid-clothing.ranger.belts.male/candidate.json review/ranger-lod-parts/humanoid-clothing.ranger.boots.male/candidate.json"
```

## Not covered

- the female body and her Ranger garments, and the male body's other skin variant (`skin.light` differs only in textures, so its levels would be these index buffers);
- every other outfit of the garment library, hair and beards (the hood forces hair off), and garments of other outfits over these levels (their layering evidence would be their own);
- garment-over-garment combinations at different levels: the composed look checks every overlapping pair at the same level, since both clients switch a figure as a whole;
- the legacy composed figures (`humanoid.ranger.male`/`female`) and the Redbrand kit;
- meshopt-compressed candidate GLBs: the manifest measures levels without a meshopt decoder.

The candidates ship nothing to a game: integration, runtime level selection and the bundle layout that stores one vertex buffer with several index arrays belong to the consuming game ([mmorpg#1436](https://github.com/moenarch-games/mmorpg/issues/1436)).
