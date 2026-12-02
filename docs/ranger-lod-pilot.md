# Ranger LOD pilot

[#896](https://github.com/moritzbrantner/asset-tooling/issues/896) gives one character meaningful levels of detail again, as a hash-bound [production candidate](production-candidates.md) for the Production Studio ([moenarch-games/mmorpg#1431](https://github.com/moenarch-games/mmorpg/issues/1431)). Atlas Decision 1.4.3 supersedes the November 2026 no-levels rule (Decision 1.4.2, [#516](https://github.com/moritzbrantner/asset-tooling/issues/516)) for this pilot only. The [#858 LOD audit](https://github.com/moritzbrantner/asset-tooling/pull/899) (its "Input for the Ranger LOD pilot") is the plan it follows. The candidate is evidence for a human reviewer; nothing here approves it, and no game draws it until a reviewer approves the exact candidate and the game integrates it ([mmorpg#1435](https://github.com/moenarch-games/mmorpg/issues/1435), [#1436](https://github.com/moenarch-games/mmorpg/issues/1436)).

## What the candidate is

`humanoid.ranger.male.dressed` in [`review/ranger-lod-pilot/`](../review/ranger-lod-pilot/): the dressed male Ranger exactly as both mmorpg clients draw it. That is the generic male body (`humanoid-body-male`, variant `default`) without the regions the garments hide (torso, upper arms, forearms, hips, thighs, shins, feet), plus the seven Ranger garments of the garment library (`humanoid-clothing`: hood, tunic, pauldron, bracers, belts, trousers, boots, male variants), merged onto the body's one 65-joint rig. Every part keeps its own node, mesh, material and morph targets, so a consumer can take any part's levels on its own. The legacy composed outfit figure is not the pilot, because no client draws it any more.

Profile: `skinned + modular-equipment`. Levels: `lod0.glb`, `lod1.glb` (switch at 15 m), `lod2.glb` (switch at 35 m), distances on the browser's 50° camera. Evidence: `pose-deformation`, `socket-alignment`, `silhouette-review` and one contact sheet per pose. Receipt: `receipts/build.json`. Collision: declared none; the game owns the Ranger's movement and hit/hurt volumes ([mmorpg#1434](https://github.com/moenarch-games/mmorpg/issues/1434)), and the levels never change the rig those follow.

## How it is built

[`scripts/build-ranger-lod-candidate.ts`](../scripts/build-ranger-lod-candidate.ts) over [`scripts/skinned-lod.ts`](../scripts/skinned-lod.ts), with glTF-Transform and meshoptimizer only (no Blender):

1. **Dress.** Read the published body and garment files, copy each garment's meshes in and rebind its skin to the body's joints by name. The build fails unless every garment joint sits where the body's does at rest (within 0.1 mm) and every garment's triangle count matches its descriptor.
2. **Weld losslessly.** glTF-Transform's `weld` merges only bitwise-identical vertices (every attribute and morph target equal); the build then checks every triangle corner of every primitive reads exactly the same position, normal, UV, colour, joints, weights and morph deltas as before.
3. **Index-only levels.** Each level is a new index buffer over LOD0's own vertices, from meshoptimizer's `simplifyWithAttributes`. Skin weights, UVs, colours, normals and all morph targets are therefore LOD0's in every level: a heavy build, an aged face or a face control never snaps at a switch, and nothing is re-derived. The simplifier weighs, besides the rest positions:
   - each vertex's skinned position in six sampled gameplay poses (idle, walk, run, strike wind-up, strike contact, bow aim), so a collapse that holds at rest but tears at a bent elbow, a gripping hand or a lifted knee costs error;
   - its position under the two strongest morph targets of its part;
   - normals, UVs and (where it varies) the zone colour.
4. **Error-bounded targets.** Levels aim at 50 % and 20 % of the whole figure's triangles and chain (`lod2` from `lod1`). Each part stops where its error would pass about one pixel at the level's switch distance (13 mm at 15 m, 30 mm at 35 m, both levels together). Parts the cap stops keep their detail and the other parts give up a little more until the whole figure reaches the ratio.
5. **Protected edges.** Open borders stay locked on skin and cloth: the body-region cuts at neck and wrists and the garments' hems and the hood's face opening stay where LOD0 has them, so nothing opens up between parts. The metal fittings (studs, rivets, buckle plates) are decoration; their borders may move, and a stud too small to collapse may go whole when that stays inside the cap.

`profile.config` in the manifest records every one of these settings.

## Result

| Part | Vertices | Welded | LOD0 triangles | lod1 | lod2 | Morph targets |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Body (visible: face, eyes, brows, neck, hands) | 4,961 | 4,697 | 7,976 | 3,882 (49 %) | 1,240 (16 %) | 16–78 |
| `ranger.hood` | 1,240 | 1,240 | 2,136 | 1,034 (48 %) | 324 (15 %) | 16 |
| `ranger.tunic` | 12,147 | 4,661 | 6,046 | 2,930 (48 %) | 1,312 (22 %) | 16 |
| `ranger.pauldron` | 1,092 | 1,092 | 1,376 | 666 (48 %) | 208 (15 %) | 16 |
| `ranger.bracers` | 8,000 | 4,000 | 3,636 | 1,762 (48 %) | 688 (19 %) | 16 |
| `ranger.belts` | 3,712 | 1,856 | 1,608 | 776 (48 %) | 232 (14 %) | 16 |
| `ranger.trousers` | 644 | 644 | 1,128 | 546 (48 %) | 258 (23 %) | 16 |
| `ranger.boots` | 30,522 | 10,222 | 9,172 | 4,836 (53 %) | 2,254 (25 %) | 16 |
| **Dressed Ranger** | **62,318** | **28,412** | **33,078** | **16,432 (49.7 %)** | **6,516 (19.7 %)** | |

Vertices are counted per primitive, as mmorpg's garment merge copies them (`garments/merge.rs`): the boots' three material zones each carried the shared 10,174-vertex buffer. The weld removes 54 % of the dressed Ranger's vertices without changing a pixel. The boots' metal studs and the tunic's lower body keep the most at `lod2`: the cap stops them before the ratio.

**Deformation** (`evidence/pose-deformation.json`): every LOD0 vertex, skinned into each pose, to the nearest triangle of the whole dressed figure at that level in the same pose. The worst vertex is 2.4 cm at `lod1` (the trousers in the run pose, 1.9 px at 15 m) and 4.0 cm at `lod2` (the trousers at the strike wind-up, 1.3 px at 35 m); the mean is 0.4 mm and 2.7 mm.

**Silhouettes** (`evidence/silhouette-review.json`, the sheets in `evidence/review/`): every level rendered in the six poses from the same 50° camera as the audit (slightly above, front-left quarter) at 1.5 m (on the belts and bracers), 3.5 m, 15 m and 35 m, as the true 1080p pixels. `lod1` keeps a silhouette IoU of at least 0.990 and a mean colour difference under 1 (of 255) at its 15 m switch in every pose, and at least 0.991 even at 3.5 m. `lod2` keeps 0.950–0.980 and a colour difference under 2.8 at its 35 m switch, where the figure is about 125 px tall; the worst pose is the strike wind-up. The audit's `lod.py` trial kept 0.979 there, but it drops every morph target and moves vertices freely.

**Look** (the reviewer's own judgement is what counts):

- At the switches, `lod1` cannot be told from LOD0, and `lod2` reads the same with slightly thinner contours: an index-only level can only keep existing vertices, so a curved surface (the back of the hood, calves, boot shafts) collapses onto its chords and loses about a pixel of outline at 35 m.
- At 3.5 m, closer than either level is ever drawn, `lod1` still keeps the fingers apart, the bracer straps, the buckles and the hood's opening. `lod2` also keeps the fingers apart (the bow pose protects them), but facets the hood, thins the buckles and straps and flattens shading on the forearms: the audit's 20 % risks, which is why it switches only at 35 m.
- No garment gap, hem lift or body showing through appeared in any pose: hems and region cuts are locked, and the garments hide the body regions beneath them.
- If the reviewer finds `lod2` too thin, the levers are its ratio (`levels[1].ratio`) or its pixel budget (`maxErrorPx`) in the configuration; either is a new candidate.

## Costs

Per dressed appearance, with mmorpg's merged float vertices (position, normal, UV, colour, joints, weights, tangent: about 72 bytes) and 32-bit indices:

| | Vertices | Extra GPU memory for `lod1` + `lod2` | Morphs, weights, UVs |
| --- | ---: | ---: | --- |
| Before the weld | 62,318 (4.5 MB) | — | — |
| Welded LOD0 | 28,412 (2.0 MB) | — | — |
| **Index-only levels (this candidate)** | 28,412 | indices only: (16,432 + 6,516) × 3 × 4 B = 0.28 MB | exactly LOD0's, baked once per appearance |
| Compact levels (separate vertex buffers) | 28,412 + 16,728 + 8,545 | 1.8 MB of vertices plus the same indices | must be re-derived and baked per level |

At mmorpg's 512-player zone cap with distinct appearances, index-only levels add about 0.14 GB against about 0.93 GB for compact ones, while the weld alone saves about 1.3 GB.

Files: the level GLBs are self-contained for review, so each carries the whole vertex and morph data (11.4 MB each, mostly the face's 78 and the garments' 16 morph targets); what a level adds when shipped is only its index arrays (98,592 B for `lod1`, 39,096 B for `lod2`, 16-bit). Build: dressing, welding and simplifying take about one second of CPU, the whole build with its evidence about 30 s and 0.6 GB of memory, with no Blender run. The review renders run Blender headless once per change of the level GLBs: 72 renders in about 8.5 minutes and 1 GB of memory here.

## Rebuilding and caching

```sh
gh release download humanoid-body-male -R moritzbrantner/asset-tooling -D <src>/body \
  -p 'humanoid.body.male.default.*' -p 'tex-*.ktx2' -p 'humanoid.body.male.clips.base.glb' \
  -p 'humanoid.body.male.clips.strike.glb' -p 'humanoid.body.male.clips.bow.glb'
gh release download humanoid-clothing -R moritzbrantner/asset-tooling -D <src>/clothing -p descriptor.json -p humanoid-clothing.kit.tar
mkdir -p <src>/clothing/kit && tar -xf <src>/clothing/humanoid-clothing.kit.tar -C <src>/clothing/kit
bun scripts/build-ranger-lod-candidate.ts --body <src>/body --clothing <src>/clothing
bun scripts/review-ranger-lod-candidate.ts --candidate review/ranger-lod-pilot --body <src>/body --work <scratch>
```

The manifest is the cache key. The build does nothing when `review/ranger-lod-pilot/` already holds a candidate that verifies and was built from the same source SHA-256s, profile, configuration, recipe SHA-256s and processor versions (`--force` rebuilds anyway); an unchanged run takes well under a second. The review step renders only when the level GLBs differ from the ones the existing silhouette evidence names. A changed input is a new candidate with a new manifest SHA-256, and a review of the old one does not carry over.

The body's `tex-*.ktx2` pattern also downloads the release's other textures; only the ones `humanoid.body.male.default.gltf` names are read and hashed.

## Not covered

Unsupported variants, which keep Decision 1.4.2 until their own issue (none are rebuilt):

- the female body and her Ranger garments, and the male body's other skin variant (`skin.light` differs only in textures, so its levels would be these index buffers);
- every other outfit of the garment library (peasant, commoner, class outfits, plate and drop armour), hair and beards (the hood forces hair off), and the body regions this outfit hides;
- the legacy composed figures (`humanoid.ranger.male`/`female`) and the Redbrand kit;
- meshopt-compressed candidate GLBs: the manifest measures levels without a meshopt decoder, so candidates store plain (optionally quantised) buffers.

The candidate ships nothing to a game: integration, the levels' runtime selection and the bundle layout that stores one vertex buffer with several index arrays belong to the consuming game ([mmorpg#1436](https://github.com/moenarch-games/mmorpg/issues/1436)).
