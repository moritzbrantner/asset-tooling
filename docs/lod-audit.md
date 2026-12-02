# Published LOD audit

[#858](https://github.com/moritzbrantner/asset-tooling/issues/858) audits the levels of detail of every release the games consume, as of 2026-12-02: which entries have levels, their triangle ratios and switch distances, how they look at the gameplay camera, and which have none and why. It ends with a ranked list of remediations and the input the Ranger LOD pilot ([#896](https://github.com/moritzbrantner/asset-tooling/issues/896)) needs. It is a snapshot for planning; nothing here is a gate, and each remediation is its own one-kit issue ([kit standard](kit-standard.md#one-issue-one-kit)). [#105](https://github.com/moritzbrantner/asset-tooling/issues/105) (humanoid bundle recipe) and [#126](https://github.com/moritzbrantner/asset-tooling/issues/126) (crowd costs across games) keep their scope; this audit only feeds them numbers.

## Method

- **What:** every asset-tooling release mmorpg's `scripts/fetch-bundles.sh` acquires, as fetched into mmorpg's `web/public/` on 2026-12-02 (30 bundles; `textured-hair-kit` was not present locally), plus the zoo's `zoo-scenery` and `zoo-animals` from their live releases. arpg consumes `combat-effects` (sprites, no meshes) and the male Ranger (covered); `zoo-effects` is sprites. mmorpg's own authored fort (`content/greyhaven/authoring/fortifications.py`, 92,988 triangles, no levels) is not an asset-tooling release and is out of scope.
- **Measure:** [`scripts/audit-lods.ts`](../scripts/audit-lods.ts) reads each bundle's glTF JSON and descriptors (never the buffers, so meshopt bundles need no decoder) and reports per entry its levels, their triangles and ratio to LOD0, the descriptor's switch distances, skins, joints, morph targets, cut-out materials, and the [processing-profile](production-candidates.md) facets and LOD strategy its kind calls for. A level "halves" when it has at most half the triangles of the level before ([kit standard](kit-standard.md#geometry-and-lods)).

  ```sh
  bun scripts/audit-lods.ts <bundle-or-release-dir>... [--markdown]
  ```

- **Game camera:** the browser draws at a 50° vertical field of view (mmorpg `web/src/main.ts`; the native one is a setting); the chase camera sits 2–8 m behind the player, 3.5 m by default (`mmorpg-client-model/src/camera.rs`); other characters are relevant up to 45 m (`INTEREST_RADIUS_UNITS`). Kit descriptors state `referenceMaxDistance` at a 60° reference; at 50° the same screen-size switch happens 1.24 times farther away.
- **Look:** headless Blender (EEVEE, 1920×1080, the 50° camera) at a near distance and at both switch distances, every level from the same camera. Each tile is the object's true-pixel crop at 1080p, scaled up without filtering, so it shows exactly the pixels a player gets. Silhouette IoU (alpha coverage overlap with LOD0) and mean colour difference inside the silhouette are the deterministic metrics; the sheets were looked at, not only measured.

## Coverage

610 entries in 32 bundles; 121 have levels.

| Bundle | Entries | With LODs | Skinned | LOD0 triangles (max) | Typical lod1 / lod2 ratio | Switch distances (m, 60° ref.) | Profile strategy |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| greyhaven.inn | 6 | 0 | 0 | 5940 | — | — | edge-collapse |
| greyhaven.marshal-house | 6 | 0 | 0 | 8248 | — | — | edge-collapse |
| monuments.kit | 9 | 9 | 0 | 4588 | 0.35 / 0.10 | 60–720 | edge-collapse |
| outpost.kit | 17 | 0 | 0 | 948 | — | — | edge-collapse |
| sandstone.kit | 13 | 0 | 0 | 286 | — | — | edge-collapse |
| hair.kit | 13 | 0 | 13 | 6296 | — | — | deformation-aware |
| humanoid.body.female | 6 | 0 | 2 | 15060 | — | — | deformation-aware |
| humanoid.body.male | 3 | 0 | 2 | 14318 | — | — | deformation-aware |
| humanoid.clothing | 52 | 0 | 49 | 12426 | — | — | deformation-aware |
| humanoid.equipment | 116 | 3 | 3 | 1706 | 0.56 / 0.41 | 4.77–18.84 | edge-collapse |
| humanoid.ranger.female | 15 | 0 | 8 | 32234 | — | — | deformation-aware |
| humanoid.ranger.male | 43 | 0 | 29 | 31578 | — | — | deformation-aware |
| redbrand.kit | 2 | 0 | 1 | 22442 | — | — | deformation-aware |
| spell.effects | 26 | 0 | 0 | 224 | — | — | edge-collapse |
| strike.effects | 13 | 0 | 0 | 195 | — | — | edge-collapse |
| climbing.kit | 15 | 15 | 0 | 7158 | 0.37 / 0.11 | 60–180 | edge-collapse, card-thinning |
| crag.kit | 19 | 18 | 0 | 8999 | 0.16 / 0.04 | 60–180 | edge-collapse |
| discoveries.kit | 16 | 16 | 0 | 906 | 0.33 / 0.12 | 60–720 | edge-collapse |
| fortress.kit | 17 | 17 | 0 | 18500 | 0.23 / 0.01 | 60–180 | edge-collapse |
| gatherables.kit | 5 | 5 | 0 | 1480 | 0.25 / 0.06 | 60–390 | edge-collapse |
| greyhaven.ambient-animals | 3 | 0 | 3 | 4004 | — | — | deformation-aware |
| greyhaven.farm-animals | 7 | 0 | 7 | 2450 | — | — | deformation-aware |
| greyhaven-meadow.kit | 8 | 8 | 0 | 228 | 0.38 / — | 40–60 | card-thinning |
| greyhaven.nature | 8 | 8 | 0 | 7217 | 0.38 / 0.11 | 60–300 | card-thinning, edge-collapse |
| greyhaven.terrain | 7 | 0 | 0 | 2 | — | — | edge-collapse |
| greyhaven.wildlife | 21 | 0 | 21 | 4112 | — | — | deformation-aware |
| limestone-rocks.kit | 8 | 8 | 0 | 5994 | 0.35 / 0.10 | 60–180 | edge-collapse |
| river-stones.kit | 11 | 11 | 0 | 1500 | 0.35 / 0.10 | 60–180 | edge-collapse |
| settlement.props | 92 | 0 | 0 | 2136 | — | — | edge-collapse |
| shrine.kit | 14 | 0 | 0 | 14572 | — | — | edge-collapse |
| wolf-den.kit | 3 | 3 | 0 | 7039 | 0.35 / 0.10 | 60–720 | edge-collapse |
| zoo-scenery | 9 | 0 | 0 | 416 | — | — | edge-collapse |
| zoo-animals | 7 | 0 | 0 | 4704 | — | — | edge-collapse (articulated) |

The skinned columns of the humanoid bundles count only skinned entries; their other entries are rigid armour plates, item stand-ins and head-skin carriers.

## Levels that ship

- **Scatter and nature (card thinning):** `greyhaven.nature` trees keep about 38 % and 11 %, switching at 90/300 m; bushes and rocks follow the general rule. `greyhaven-meadow` follows the scatter exception (40 m, gone at 60 m). Every level halves.
- **Static kits (edge-collapse):** monuments, discoveries, gatherables, limestone rocks, river stones and the wolf den all halve at about 35 %/10 % and use size-scaled distances where the kit standard asks for them (60–720 m).
- **Crag kit:** much more aggressive, lod1 at 16 % and lod2 at 3–4 % for the faces and corners, at 60/180 m. The outcrops (30 %/8 %) carry their levels in the descriptor's `outcrops.entries`.
- **Fortress kit:** the least consistent kit.
  - Dead levels: the three ramps' `lod1` has exactly LOD0's 578 triangles, `door-lintel`'s `lod2` equals its `lod1` (124), and the two lifts' `lod1` keeps 75 %.
  - Hull-like `lod2`s: `curtain-wall` 18,500 → 56 triangles (0.3 %), `parapet` 6,356 → 12, `central-tower` 10,294 → 78, `corner-tower` 12,394 → 78; `central-tower`'s `lod1` is already 7 %.
  - Switch distances are the fixed 60/180 m for pieces up to tens of metres across. Its `minScreenSize` values follow each piece's bounding sphere, so the large pieces do switch farther away in practice, but the extremes above are what the player sees at the second switch.
- **Climbing kit:** ladders' `lod2` keeps 70 % of `lod1` (does not halve); ropes and vines halve.
- **Throwables:** `equipment.throwing-knife`, `venom-flask` and `blasting-bomb` keep 48–67 % and 28–42 % (neither level halves), switching at 4.8–18.8 m. Harmless at 222–798 triangles.

## Assets with no levels, and why

| Family | Entries | LOD0 triangles | Why none |
| --- | --- | --- | --- |
| Ranger figures and outfits (`humanoid.ranger.*`, `redbrand.kit`) | 58 + 2 | 18,686–32,234 | Owner decision 2026-11-08 ([#516](https://github.com/moritzbrantner/asset-tooling/issues/516), Atlas Decision 1.4.2): no consumer loaded the #123 levels and they were a third of the build's Blender runs |
| Body, garments, hair (`humanoid.body.*`, `humanoid.clothing`, `hair.kit`) | 9 + 52 + 13 | ≤15,060 / ≤12,426 / ≤6,296 | Built after #516 under the same rule; every mesh carries 16–28 morph targets that [`lod.py`](../adapters/blender/lod.py) would drop |
| Rigid armour plates (`armor.*` in the figure releases) | 13 | 1,008–28,060 | Shipped with the figures under #516; `armor.knight` and `armor.class.warden` are 28,060 triangles each |
| Wildlife, farm and ambient animals | 31 | 524–4,112 | Skinned, no morph targets, never given levels; small enough that nothing has asked |
| Zoo animals (articulated rigid) | 7 | 1,472–4,704 | Not requested by the zoo |
| Shrine kit | 14 | up to 14,572 (6 pieces over 6,000) | Built without levels; the largest no-LOD static pieces in use |
| Greyhaven inn, marshal house | 12 | up to 5,940 / 8,248 | Building parts seen up close; multi-material |
| Settlement props, outpost, sandstone | 122 | ≤2,136 | Small; the descriptors have no `lodSelection` and mmorpg draws them single-level |
| Effects, terrain tiles, zoo scenery | 55 | ≤416 | Deliberately single-level (trivially small or a height-field tile) |

## Visual review

Representative entries, each level from the same 50° camera at 1080p; distances are the game-FOV equivalents of the descriptor switches (60° reference × 1.24). IoU is the silhouette overlap with LOD0, ΔC the mean colour difference (0–255) inside the silhouette. The sheets and per-shot renders are review evidence, kept out of the repository (Decision 7.1.4).

| Entry | Triangles (LOD0 / 1 / 2) | Near | lod1 switch | lod2 switch | What it looks like |
| --- | --- | --- | --- | --- | --- |
| `fortress.kit.central-tower` | 10,294 / 754 / 78 | 30 m: lod2 IoU 0.978 | 74 m (345 px tall): lod1 IoU 0.995, ΔC 6 | 223 m (152 px): lod2 IoU 0.976, ΔC 10 | `lod1` is excellent at 7 %. `lod2` fills the open gallery under the roof and loses every window: a visible change of shape at its switch, where the tower is still 150 px tall |
| `crag.kit.face-sheer-1` | 3,200 / 512 / 98 | 12 m: lod2 IoU 0.999 | 74 m (99 px): IoU 0.999 | 223 m (42 px): IoU 1.000 | Indistinguishable; the baked normal map carries the relief, so the aggressive 16 %/3 % ratios are justified |
| `greyhaven.nature.tree.broadleaf` | 7,217 / 2,708 / 785 | 12 m: lod1 IoU 0.884 | 111 m (116 px): lod1 IoU 0.887, ΔC 14 | 371 m (43 px): lod2 IoU 0.809, ΔC 16 | `lod1` thins the crown but reads the same at its switch; the `lod2` shell is smoother and lighter but only 43 px tall there. The lowest IoUs in the audit, but card-thinning trades exact coverage by design |
| `equipment.throwing-knife` | 658 / 438 / 274 | 3.5 m: lod2 IoU 0.987 | 9.3 m (53 px): IoU 1.000 | 23 m (29 px): IoU 1.000, ΔC 0 | Indistinguishable, and so are the costs: levels that do not halve buy nothing here |
| Dressed Ranger, trial `lod.py` levels (idle, walk, run, strike) | 33,718 / 16,857 / 6,730 | 3.5 m: lod1 IoU ≥ 0.996, lod2 ≥ 0.980 | 15 m (≈ 280 px): lod1 IoU ≥ 0.996, ΔC ≤ 2.6 | 35 m (≈ 125 px): lod2 IoU ≥ 0.979, ΔC ≤ 4.1 | See [the Ranger input](#input-for-the-ranger-lod-pilot-896) |
| Legacy Ranger figure, trial levels (idle, strike) | 26,438 / 13,137 / 5,249 | 3.5 m: lod2 IoU ≥ 0.987 | 15 m: lod1 IoU ≥ 0.994 | 35 m: lod2 IoU ≥ 0.984 | As the dressed Ranger; `lod2` thins the sash and facets the cloak's edge |

The garments render untextured: the garment library colours each material zone at run time from separate textures and palette colours, so the character review judges geometry and shading, not colour.

## Other quality problems found

- **Split vertices in the Ranger garments.** `humanoid-clothing.ranger.boots` has 30,522 vertices for 9,172 triangles (3.3 per triangle); `ranger.tunic` 2.0, `ranger.bracers` 2.2, `ranger.belts` 2.3, `peasant.shirt` 2.2. The other garments and the body sit at about 0.6. Unwelded vertices triple the vertex memory, skinning and morph work of the most common outfit, and any decimation has to weld them first.
- **`lod.py` drops morph targets.** It clears every shape key before collapsing. Every character mesh carries the face, age and build morphs that mmorpg bakes into each appearance (`garments/merge`, `skinned/residents.rs`), so a level built this way would show the base build and face and pop at the switch.
- **Duplicated geometry in the figure releases.** Skin variants differ only by texture, yet each ships its own `.bin`: the male Ranger release holds 36.0 MB of buffers of which 17.4 MB are unique (26 of 43 buffers), the female 11.8 MB with 6.6 MB unique (9 of 15). This is a download cost for [#126](https://github.com/moritzbrantner/asset-tooling/issues/126), not a level-of-detail one.

## Input for the Ranger LOD pilot (#896)

**Which asset.** mmorpg no longer draws the composed outfit figures: both clients dress characters from the generic body and the garment library (`mmorpg-presentation/src/units/garments`, #1332), merging the visible garments into one skinned mesh per material family with the look's morphs baked once, cached per appearance. The representative equipped Ranger is therefore `humanoid.body.male` plus the seven Ranger garments of `humanoid-clothing`; the legacy `humanoid.ranger.male.outfit.class.ranger` figure was rendered beside it for comparison.

| Part | Triangles | Vertices | After lossless weld | Morph targets | Hides |
| --- | ---: | ---: | ---: | ---: | --- |
| `humanoid.body.male` | 14,318 (7,976 visible) | 8,869 | 8,599 | 28 (face, age, build) | — |
| `ranger.hood` | 2,136 | 1,240 | 1,240 | 16 (build) | — |
| `ranger.tunic` | 6,046 | 12,147 | 4,661 | 16 | torso, upper arms, forearms |
| `ranger.pauldron` | 1,376 | 1,092 | 1,092 | 16 | — |
| `ranger.bracers` | 3,636 | 8,000 | 4,000 | 16 | — |
| `ranger.belts` | 1,608 | 3,712 | 1,856 | 16 | — |
| `ranger.trousers` | 1,128 | 644 | 644 | 16 | hips, thighs |
| `ranger.boots` | 9,172 | 30,522 | 10,222 | 16 | shins, feet |
| **Dressed Ranger** | **33,078 drawn** | **66,226** | **32,314** | | |
| legacy `outfit.class.ranger` figure | 26,358 | 17,318 | 16,967 | 28 | — |

All parts share the one 65-joint rig (one skin per garment, twelve region skins on the body) and the build morphs; sockets live on the rig, not on the garment meshes.

**Current state.** No levels: Decision 1.4.2 (#516) still governs characters; #896 supersedes it for the pilot only. The garments ship at full detail, and four of the seven Ranger garments carry 2–3 times the vertices they need (the weld column: bitwise-identical vertices that glTF-Transform's `weld` merges without changing a pixel).

**Deformation risks seen in the trial levels** (`lod.py`'s collapse at 0.5 and 0.2 over the idle, walk, run and strike poses; see the visual review):

- **Silhouettes hold.** At 50 % the trial is indistinguishable at 15 m in every pose (IoU ≥ 0.996). At 20 % it stays above 0.979 at 35 m, where the figure is about 125 px tall; run is the worst pose, because the swinging limbs' thin parts lose area first.
- **Detail goes in predictable places at 20 %,** seen at 3.5 m where `lod2` would never be drawn: the hands' fingers merge, the bracers and their straps turn blobby, the belt buckles and boot straps lose their shape, the pauldron plates flatten, and the hood's opening around the face facets. These are small, high-curvature parts on hard-skinned joints (hands, wrists), exactly where a collapse that moves vertices and interpolates weights shows first.
- **No body poke-through** in the sampled poses: the garments' `hides` already remove the body regions under them, so independent decimation of body and garments has nothing underneath to expose. Layered garments (bracers over sleeves, belts over the tunic) did not visibly intersect at 50 %; at 20 % the bracers' hems sit closer to the sleeve and are the first risk to check.
- **Morph targets are lost.** The trial levels have none (`lod.py` clears them), so a broad- or heavy-built character would switch to the base build. That is the one defect that would be visible at every switch distance, and the main reason not to reuse `lod.py` for characters.

**Shared vertex buffer versus compact geometry.** Per merged appearance, with mmorpg's float vertices (position, normal, UV, colour, joints, weights: about 72 bytes after dequantization) and 32-bit indices, at the dressed Ranger's size:

| | Extra GPU memory per appearance | Morphs, weights, UVs | Download | Draw cost |
| --- | --- | --- | --- | --- |
| **Shared vertex buffer** (index-only levels over LOD0's vertices, as meshoptimizer's simplifier produces before compaction) | indices only: 0.7 × 33,078 × 3 × 4 B ≈ 0.28 MB | exact: levels reuse LOD0's vertices, so baked morphs and skin weights need no transfer | index arrays only | fewer triangles; vertex shading only for referenced vertices; vertex memory unchanged |
| **Compact geometry** (separate vertex buffers per level, as `lod.py` writes) | ≈ 0.7 × the welded vertex buffer: 0.7 × 32,314 × 72 B ≈ 1.6 MB (3.3 MB unwelded) plus indices | must be re-derived per level; `lod.py` drops them today | about 70 % more garment geometry | fewer triangles and vertices |

At mmorpg's 512-player zone cap with distinct appearances, compact levels add about 0.8 GB of vertex memory against about 0.14 GB of indices for shared levels; appearances that look alike share one merge either way. Welding first is worth more than either: it removes 34,000 vertices (51 %) from every dressed Ranger at no visual cost.

## Ranked recommendations

Ranked by expected frame-cost gain at mmorpg's crowd scale against risk, one kit per issue:

1. **Ranger body and garments: deformation-aware levels (#896).** The heaviest thing in any crowd (33,078 triangles per dressed player, drawn from 3.5 to 45 m, up to 512 per zone) and the only family with no levels at all. Do it as below.
2. **Weld the split Ranger garments** (`humanoid-clothing`: boots, tunic, bracers, belts; `peasant.shirt` likewise). Lossless, halves the dressed Ranger's vertices, and a prerequisite for any decimation. It is the same kit as #896's garments, so it belongs in #896's PR as its first step rather than a separate release.
3. **Fortress kit clean-up.** Remove the dead levels (ramps' `lod1`, `door-lintel`'s `lod2`), give the lifts a `lod1` that halves, and keep the large pieces' `lod2` above a hull: the central tower's 78-triangle `lod2` fills its open gallery and drops its windows while still 150 px tall at the switch, whereas its 7 % `lod1` is flawless.
4. **Shrine kit levels.** Six pieces between 6,500 and 14,600 triangles with none; the standard edge-collapse chain with size-scaled distances.
5. **Creatures** (wildlife, farm, ambient; 524–4,112 triangles, skinned, no morphs). Reuse #896's route once proven; worth it only if #126's crowd costs show creatures matter.
6. **Buildings** (inn, marshal house): seen close up and few per scene; leave single-level.
7. **Throwables and ladders:** levels that do not halve. Harmless; drop the extra level the next time the kit is touched.
8. **No action: crag kit, nature, the size-scaled static kits.** The crag's aggressive 16 %/3 % levels are indistinguishable at their switches (the normal map carries the relief), and the nature trees' card-thinning reads the same at its switches.

**What #896 should do.** Pilot the dressed Ranger (body plus the seven garments), not the legacy outfit figure, because that is what both clients draw:

1. Weld each garment losslessly first and report the vertex change.
2. Build `lod1`/`lod2` per garment and for the body as **index-only levels over LOD0's vertices** (meshoptimizer's simplifier through glTF-Transform's `simplify`, both already dependencies; `simplifyWithAttributes` to weigh normals and UVs, `LockBorder` to keep garment openings and region cuts closed), targeting about 50 %/20 % but stopping where the measured silhouette error at the switch distance grows. This keeps skin weights, UVs, morph targets, node names, materials and the shared textures exactly, which `lod.py`'s collapse (which drops morphs and moves vertices) cannot. Keep `lod.py` for static kits.
3. Sample idle, walk, run, strike and contact poses at 3.5, 15 and 35 m with the 50° camera, per level, with the silhouette metric here, and record the switch distances that keep IoU above the level the reviewer accepts; the trial values above are a starting point.
4. Report the shared-versus-compact cost table for the actual candidate and declare unsupported variants (female figure, other outfits) instead of rebuilding them. Supersede Decision 1.4.2 for the pilot only, as #896 says.
