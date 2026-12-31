# Greyhaven Outpost building kit

This is the build recipe for the modular building exteriors of mmorpg's Greyhaven Outpost ([#366](https://github.com/moritzbrantner/asset-tooling/issues/366), consumer [mmorpg#420](https://github.com/moritzbrantner/mmorpg/issues/420)). mmorpg#420 replaces two blockout Outpost houses or workshops with real modular buildings, without changing their footprints, colliders or openings.

- **Approach:** two layers, each edited on its own (Atlas Decision 3.1.3):
  - **Geometry:** hand-authored in Blender, [`assets/authored/outpost-kit.blend`](../assets/authored/outpost-kit.blend) (Git LFS). It was seeded on 2026-11-07 from the earlier scripted recipe (the `outpost.py` of the commit before it) and is edited directly from then on.
  - **Textures and wear:** [`adapters/blender/outpost.py`](../adapters/blender/outpost.py) generates the tileable textures with numpy, ages them by `wear`, dresses the authored modules and exports them.

  The Quaternius kits of the [starter bundle](greyhaven-starter-bundle.md) were the inspiration only. Their 4 × 4 m roof does not cover the Outpost's 6 m spans, and their style is the cartoony one. The kit uses no imported meshes and no third-party assets.
- **Style:** it matches the scripted [Greyhaven inn](https://github.com/moenarch-games/mmorpg/blob/develop/kits/greyhaven-inn.md): a stone plinth, lime plaster in a dark timber frame with braces, plank doors with iron straps, small glazed windows with open shutters, and a 30° roof like the inn's (about 29°).
- **Release:** one rolling release, `outpost-kit` (Atlas Decision 7.1.5), never a numbered one.

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-outpost-kit.ts --out <directory>
```

[`scripts/build-outpost-kit.ts`](../scripts/build-outpost-kit.ts) works like the [shrine build](https://github.com/moenarch-games/mmorpg/blob/develop/kits/shrine-kit.md#build):

1. One `external.blender.script@1` run per module variant: the default, and for each roof module also slate. Each run appends the module from the `.blend` (the declared input `kit`), dresses it and exports it. The [slope footings](#slope-footings) are one run each too, scripted by the recipe rather than authored. One run per composition and roof (part `impostor-<composition>`) builds its [block impostor](#levels-of-detail), one run (part `far-levels`) every module's far cards, and one more run (part `wear-masks`) writes the [wear masks](#wear-masks).
2. Each GLB is imported through `scene.import.gltf@2`; the far-levels GLB is split into one entry per card. Each module variant's `lod1` is an [`lod.py`](levels-of-detail.md#recipe) collapse, and the build measures each composition's [chain](#levels-of-detail) (`lod_silhouette.py`) and fails when it misses the policy.
3. Every texture is encoded as KTX2 (see [Textures on the GPU](#textures-on-the-gpu)) with KTX-Software's `ktx` CLI (`ASSET_TOOLING_KTX`, or `ktx` on PATH).
4. The descriptor is written from the observations stored on the authored modules, the recipe's compositions and footings, the levels and the measured bounds.
5. The result is exported as a `gltf-resources-v1` bundle (`asset.bundle@4`) and packed to `<directory>/outpost.kit.tar`. The script also writes `lineage.json`, `descriptor.json` and `export.ref.json`.

The build takes about 10 minutes and stays under 1 GB per Blender run. It needs no network and no GPU; it reads the hydrated `.blend` (`git lfs pull --include="assets/authored/**"`) and fails clearly on an LFS pointer. Snap Blender can only read and write under `$HOME`, so set `TMPDIR` to a directory there.

### Editing the geometry

Open `assets/authored/outpost-kit.blend` in Blender. It holds one collection `outpost.<part>` per module, laid out in a row; the export places each module's root at the origin, so the layout does not matter.

- Every module has one root empty `outpost.<part>` with the mesh and its empties (`door.hinge`, `hinge`, `smoke`) as children. Keep the frames and the grid below: the kit's test checks the module widths, wall depth, open doorway and triangle budgets on every build.
- Keep the joint ends square: bevel the timber and the plinth everywhere but in a joint's plane (a wall module's ends and `wall-hearth`'s x = 0.5, a roof section's ends and the verge's inner end), so the neighbours' half posts, beams, plinths and fascias meet flush ([Modules](#modules)). The test checks that the frame's, the plinth's and the fascias' faces reach every joint.
- The root's custom property `outpost` is the JSON of the descriptor's observations (`collisionProxies`, `module`, `window`, `doorway`, `mount`, `hinge`, `leafBounds`, `roof`, `span`, `smoke`). Update it when an edit moves an opening, the hinge or a proxy.
- Materials are untextured placeholders named `outpost-<material>` (`plaster`, `stone`, `timber`, `wood`, `shingle`, `glass`, `iron`, `soot`). Assign these by name; the recipe replaces them with its textured materials. Roof modules use `shingle`, which the slate variants swap for `slate`. UVs follow the textures' tiles: 2 m per tile for plaster, 1 m for the others, one shingle course per quarter tile.

To see the result textured and aged while editing, run the recipe in the same session, for example through the Blender MCP:

```python
import bpy, runpy
outpost = runpy.run_path("adapters/blender/outpost.py")
outpost["use_common"](runpy.run_path("adapters/blender/kit_common.py"))
outpost["use_geometry"]("assets/authored/outpost-kit.blend")
outpost["build_composition"]("house", bpy.context.scene.collection, wear=0.5)
```

`build(part, collection, location, roof, yaw, wear)` places one module the same way. Save the `.blend` before building from it: the recipe reads the file, not the open session.

## Modules

| Key | Category | Triangles | Footprint W × D × H (m) | Collision proxies |
| --- | --- | --- | --- | --- |
| `outpost.kit.chimney` | chimney | 232 | 1.20 × 0.90 × 6.40 | `chimney` |
| `outpost.kit.corner` | corner | 88 | 0.42 × 0.42 × 3.62 | `corner` |
| `outpost.kit.door` | door | 156 | 1.17 × 0.15 × 2.18 | `leaf` (`dynamic-door`) |
| `outpost.kit.partition-door` | wall | 712 | 6.38 × 0.14 × 3.60 | `left`, `right`, `lintel` |
| `outpost.kit.gable` | wall | 250 | 5.96 × 0.32 × 1.72 | `gable` |
| `outpost.kit.gable-wide` | wall | 250 | 6.96 × 0.32 × 2.01 | `gable` |
| `outpost.kit.roof` | roof | 286 | 2.00 × 6.73 × 2.22 | `roof` |
| `outpost.kit.roof-half` | roof | 238 | 1.00 × 6.73 × 2.22 | `roof` |
| `outpost.kit.roof-verge` | roof | 334 | 0.30 × 6.85 × 2.23 | `roof` |
| `outpost.kit.roof-wide` | roof | 302 | 2.00 × 7.73 × 2.51 | `roof` |
| `outpost.kit.roof-wide-verge` | roof | 358 | 0.30 × 7.85 × 2.52 | `roof` |
| `outpost.kit.wall` | wall | 288 | 2.00 × 0.34 × 3.60 | `wall` |
| `outpost.kit.wall-door` | wall | 476 | 2.00 × 0.54 × 3.68 | `left-jamb`, `right-jamb`, `lintel` |
| `outpost.kit.wall-hearth` | wall | 756 | 3.00 × 1.19 × 3.60 | `wall`, `hearth` |
| `outpost.kit.wall-half` | wall | 180 | 1.00 × 0.34 × 3.60 | `wall` |
| `outpost.kit.wall-window` | wall | 554 | 2.00 × 0.38 × 3.60 | `wall` |

The wall and roof modules' numbers are from the build of 2026-12-08 ([#1009](https://github.com/moritzbrantner/asset-tooling/issues/1009), square joint ends), which changed no module's bounds, footprint or collision; the others are from the build of 2026-11-07 (pristine variants), and the farmhouse's `gable-wide` and `partition-door` ([#685](https://github.com/moritzbrantner/asset-tooling/issues/685)) were measured in the authored `.blend` on 2026-11-16. The descriptor carries the measured values of each build.

The frame is continuous: every timber ends on another member's face. Posts run from the sill beam (or a door post's stone pad) to the top plate, rails and the sill beam and top plate run from post to post, and braces run from a post or stud at a rail to a post at the next rail or the plate. Modules have no end caps: the faces in a wall module's end planes would only ever lie against its neighbour, or at a corner in the other wall's face, where they showed the plaster's and rails' cut ends.

- **Walls:** each wall module has a 0.5 m stone plinth, plaster panels set 4 cm behind the timber face, a sill beam and a top plate. At each end stands half of a 0.18 m post, so two neighbouring modules make one post between them.
  - **Joints** ([#1009](https://github.com/moritzbrantner/asset-tooling/issues/1009)): a joint's two halves are one post. The ends are cut square: the half posts, the sill beam, the top plate and the plinth carry no bevel in the joint's plane, so they meet their neighbour's flush, and only the post's outer edges are bevelled. The timber that reaches a joint is laid on UVs measured from the module's left end, which lies on a whole metre of the 1 m wood tile like the stone's `COURSE_ORIGIN`: the sill beam and top plate (grain along X) and the half posts (grain up, across their width from the left end) run on across the joint in one grain. Before, every end was bevelled, and the two bevels left a V-groove 3 cm wide down each joint, through the post, the beams and a 6 cm one through the plinth, with each member's grain starting afresh: the stray vertical lines on worldgen's houses. The roof sections' fascias had the same bevels at every roof joint, above the wall joints.
  - The loader cuts the plaster and inner lining back 44 mm at both ends, behind the 90 mm half-post. This clears the perpendicular wall’s 40 mm plaster recess by 4 mm. The panel returns into the post at straight joints. Frame, plinth and module width stay on the grid.
  - Every wall module carries a head rail at 2.25–2.41 m, so it reads as one timber around the building, and the window and door heads meet it. Braces are cut to their bay, so their ends sit flush against the posts, rails and sills.
  - `wall` has a centre post and a brace in each lower bay.
  - `wall-half` (1 m) has one brace below the rail.
  - `wall-window` has a 0.9 × 1.1 m glazed window with its sill at 1.15 m. Studs run from the sill beam to the top plate either side of it, a sill rail and the head rail carry it (the head rail runs flush from post to stud and across the window as its lintel), and knee braces above the rail stay clear of the window and its open plank shutters. It has a mullion and a transom, a proud timber sill and a lintel.
  - `wall-door` has the inn's 1.2 × 2.2 m doorway. Its posts stand on stone pads and run the full storey up to the top plate. The head rail runs from each seam post to its door post, a lintel at the rail spans the doorway down to its 2.2 m head, and above it two braces rise from the door posts to meet under the top plate. A stone threshold sits flush with the ground. The empty node `door.hinge` marks where the door hangs.
- **`door`:** a five-plank leaf with inside battens and a brace, iron strap hinges and a latch. Its origin is the hinge, and the closed leaf runs along +X. It has an empty node `hinge`.
- **`corner`:** the corner post and a stone plinth block. The 0.15 m post is the one both walls share: it covers the two walls' end half-posts and stands 2 cm proud, so their rails, sill beams, plates and braces end on it. The plinth block covers the overlap of the two plinths.
- **`gable`:** the plaster gable triangle for the 6 m span. Rafters follow both roof edges, and every other gable timber ends on them: a collar cut to the rafters, two posts under it over the gable wall's module joints (clear of the window below) and a king post from the collar to the apex, with a louvred vent each side. It stands on a gable wall's top plate.
- **`roof`, `roof-half`:** 2 m and 1 m sections of the 6 m span roof, built from overlapping courses that alternate slightly. Each has board sheathing, an eave fascia, rafter tails every 0.5 m and a board ridge cap. Like the walls' timber, the fascias end square at the section's ends, with no bevel or end cap, and the fascias and the ridge cap take U from the section's left end, so they run on across every roof joint, the verge's included (#1009).
- **`roof-verge`:** the 0.3 m roof overhang beyond a gable, with barge boards.
- **`chimney`:** an outside stone chimney against a gable wall: a 1.2 m foot to 0.5 m, a 1.0 m breast to 2.5 m, sloped shoulders to 3.0 m and a 0.75 m stack that clears the ridge by about 0.75 m, with a cap. Those widths and heights are on the stone's course grid, so its corners take whole quoins. Its empty node `smoke` marks the flue.

[`review/outpost-kit/joints.jpg`](../review/outpost-kit/joints.jpg): a wall joint at the sill (top) and a roof joint at the eave (bottom), before (left) and after (right) #1009 (Eevee, from the authored `.blend`).

## Grid and frames

- **Units and axes:** metres, +Y up, right-handed. The outside of a module faces +Z.
- **Wall modules** (`wall*`, `gable`, `chimney`): the origin is on the ground at the centre of the module's outer face. The wall body lies behind it (z −0.32..0). Timber is flush with the face, and the plinth stands 2 cm proud. Walls are 2 m modules (x −1..1) with 1 m `wall-half` fillers, and they are 3.6 m high, a roomier storey than the inn's 3.2 m.
- **Corners:** the origin is the building's outer corner. The unrotated corner fits the front-right corner (+X, +Z); turn it by −90°, 180° or 90° for the others.
- **Roof modules:** the origin is on the ground under the ridge. The ridge runs along X. The slopes fall to ±Z over a 6 m span, measured between the outer wall faces. The eaves overhang 0.35 m, and the roof's underside meets the outer wall face at the 3.6 m wall top. The ridge cap's top is at 5.52 m. `roof-verge` covers x 0..0.3, so place it at the gable line and turn it by 180° for the other end.
- **Snapping:** a building whose footprint is W × D, with the ridge along W and a 6 m span (D = 6), has wall modules on all four footprint edges. A side wall is turned by ±90° and a back wall by 180°. It has corners at the four footprint corners, a gable on each gable wall, roof sections at 2 m centres along the ridge, and a verge at each end.

## Compositions

The descriptor's `compositions` place every module on mmorpg's two Outpost footprints and its 8 × 7 m farmhouse footprint. Each is in a footprint-base-centre frame whose +Z side has the door. An item is `{ key, variant, translation, yawDegrees }`, where the yaw is about +Y.

| Composition | Footprint | Items | Triangles | Layout |
| --- | --- | --- | --- | --- |
| `house` | 8 × 6 m (colliders 103–106) | 29 | 8,674 | Ridge along X, shingle roof. The front has window, half, door, half, window, so the door is centred as in the blockout. The chimney is on the +X gable, which has three solid wall modules. |
| `smithy` | 6 × 7 m (collider 102) | 28 | 8,072 | Ridge along its 7 m depth, slate roof. The door is in the front gable wall, and the chimney is on the back gable. |
| `farmhouse` | 8 × 7 m | 31 | 10,062 | Ridge along X over the 7 m span (`gable-wide`, `roof-wide`, `roof-wide-verge`), shingle roof. The front has window, half, door, window, half, and its doorway stays open. Inside, `partition-door` crosses the depth at x = 1 m, on the eave walls' module joints, its doorway at the back: the 5 m hall has `wall-hearth` on the -X gable in front of the chimney, the 3 m chamber a window in the +X gable. |

Notes for the consumer:

- **Footprints:** the walls stand exactly on the collider footprints. Only the plinth (2 cm), the eaves (0.35 m), the verges (0.3 m), the door's threshold and the chimney stand outside them.
- **Heights:** the ridge is at 5.52 m (the farmhouse's wide ridge at 5.81 m). That is 0.52 m above the houses' 5 m colliders and 1.02 m above the smithy's 4.5 m collider; the footprints are unchanged.
- **Other houses:** the [Outpost house family](outpost-house-recipe.md) (#1004) composes houses of other footprints, rooflines and elevations from these modules, as components a designer edits one at a time. Its planner reproduces these three layouts, including their footings and step placement.
- **Door:** in the house and smithy the door hangs closed in the doorway. Those houses are not enterable, so a consumer should keep the door closed and the opening solid. There is then no traversable-looking entrance where none exists (mmorpg#420). The farmhouse is meant to be entered: its composition hangs no leaf, and the consumer keeps its doorway and the partition's doorway free of colliders.

The +X gable of `house` before (left, kit at `d7d4cbe3`) and after (right, [#1052](https://github.com/moritzbrantner/asset-tooling/issues/1052)). Both panels use the same authored kit geometry and [`review-outpost-house.py`](../scripts/review-outpost-house.py) camera 12 m away at the `chimney` bearing. The shutter visible to the left of the chimney in the first panel is replaced by timber framing and plaster.

![The chimney-side gable of the Outpost house before and after the wall swap](../review/outpost-kit/house-chimney-1052.jpg)

[Render-engine comparison](../review/outpost-kit/house-chimney-1052-render-engine.jpg) at the same camera scale, using the local bundle’s KTX2 materials and the two compositions’ placements.

## Slope footings

The kit's plinth is 0.5 m, and a building on a hillside stands higher than that on its downhill side ([#992](https://github.com/moritzbrantner/asset-tooling/issues/992), for worldgen's settlements). The footings are scripted by the recipe (`footing`), not authored. They are all the kit's coursed stone, laid on the plinth's bond so their courses and quoins carry on from it: no new texture, so they keep the large, readable stone blocks and believable albedo of Greyhaven's art direction (mmorpg `docs/ART_DIRECTION.md`), and stay far under its 1,000-triangle budget for modular pieces. Each has box collision like the other modules.

| Keys | Frame | Triangles | Collision |
| --- | --- | --- | --- |
| `foundation-<cm>`, `foundation-half-<cm>` | a 2 m or 1 m wall module's | 4 | `foundation`: the module's width, from the ground line down to the height, from the wall's inner face (z −0.32) to the socle's face |
| `foundation-corner-<cm>` | `corner`'s | 8 | `foundation-corner`, over the corner's overlap |
| `foundation-chimney-<cm>` | `chimney`'s | 12 | `foundation-chimney`, under the chimney's foot |
| `steps-<n>`, n = 1–4 | `wall-door`'s | 16–52 | `under-threshold` and one `tread-<k>` per tread |

- **Socles** come in eight heights, `<cm>` = `050` to `400` in 0.5 m steps. A socle hangs from the ground line (y = 0) to −height. Its face stands 8 cm in front of the wall's outer face, 6 cm proud of the plinth, and a 6 cm chamfer leads it back to the plinth's face at the ground line. The floor line then reads as one shadow round the building, and below it the socle carries the plinth's courses down. Like the walls it has no end caps. Nothing faces the room: the ground or a floor covers its top and back. The corner socle fills the outer corner in front of the two socles, and the chimney socle goes round three sides of the chimney's foot.
- **Steps** stand in front of `wall-door`'s threshold (1.24 m wide, out to z 0.22, its top at the ground line), in the doorway module's frame. Each tread is one stone course high (0.25 m) and 0.3 m deep with a chamfered nosing. The first tread is level with the threshold, and the stone is carried back under the threshold to the wall. `steps-<n>` bridges a drop of n × 0.25 m from the threshold to the ground and reaches z = 0.22 + n × 0.3.
- **Placement.** Each composition's `foundations` lists every socle's `module` (`foundation`, `foundation-half`, `foundation-corner`, `foundation-chimney`), `translation` and `yawDegrees` in the composition's frame. They are laid from a corner along every footprint edge in 2 m modules with a 1 m half where the edge is odd, one at each corner and one under the chimney. `steps` gives the doorway's frame. The consumer picks each socle's height from the ground under it (the next height at or below the lowest ground) and the steps' treads from the drop at the door, `round(drop / 0.25)` clamped to 1–4. The descriptor's top-level `footings` gives the heights, the socle's projection and chamfer, and the steps' rise, going and width.

[`review/outpost-kit/footings.jpg`](../review/outpost-kit/footings.jpg) shows the house on ground falling to its front, its socles picked that way and `steps-4` at the door (Cycles, from a local build).

![The house on a slope with its socles and steps](../review/outpost-kit/footings.jpg)

## Levels of detail

The kit follows the [kit LOD policy](levels-of-detail.md#kit-lod-policy) (#960, #992). The chain is per **layout**: each composition's `lodChain` (kit-lod-chain-v1, read by the top-level `lodPolicy`) runs from the authored modules to a block impostor. Its silhouettes are measured, and the build fails when it misses the policy. A module is part of a layout, and its ends are open against its neighbours, so a module carries no chain of its own. It lists its `levels`, and the layout's `itemLevels` names the level each item draws at each composition level.

| Level | Module variant | How it is made | Ends at (high tier, 60°) | Tiers |
| --- | --- | --- | --- | --- |
| `lod0` | `default`, `slate` | the authored module | 60 m | high, mid |
| `lod1` | `lod1`, `slate.lod1` | [`lod.py`](levels-of-detail.md#recipe)'s edge collapse to 45 % | 150 m | high, mid, low |
| `lod2` | `lod2`, `slate.lod2` | relief card, baked | 300 m | high, mid, low |
| `lod3` | `lod3`, `slate.lod3` | flat card, baked | 600 m | high, mid, low |
| `impostor` | `outpost.kit.impostor-<composition>`, `default` and `slate` | the layout's block, baked | beyond | high, mid, low |

The low tier never draws `lod0`. Every module switches at the same distances as its layout, so a consumer that selects per module sees each building switch as one.

- **lod1** is a collapse of LOD0 that keeps the textured materials (the wear masks still apply). A collapse cannot take the timber-framed modules further and keep their shape: their plaster panels are open sheets and their timbers separate boxes, and at 20 % the roof courses fall apart (IoU 0.59).
- **lod2 and lod3** are cards the recipe builds from each module's frame and observations (`far_cards`; no remeshing):
  - Walls: the slab with its window or doorway. lod2 sets the plaster back 4 cm and stands the plinth, head rail, top plate and posts proud of it, with the shutters and sill, or the threshold and door posts.
  - Roofs: the slopes, fascias and soffits. lod2 steps each slope in four courses under a ridge cap.
  - Gables: the triangle. lod2 adds the rafters, collar and king post.
  - The chimney: stepped boxes in lod2, a tapered box in lod3.
  - The hearth: its block with the fireplace's mouth.
  - The door, the corner: lod2 boxes, and their chains end there.

  One run (`far-levels`) bakes every card's albedo (Cycles) from its own module onto one shared 1024 px page, material `outpost-far`. Every far module then draws with one material.
- **The impostor** of each layout is built analytically from its footprint, the roof's measured ridge and eaves, and the chimney (`impostor_shape`), in 32 triangles: four walls, a gable triangle under each verge, the two slopes with fascias and soffits, and the chimney as a tapered box. Every face but the slopes carries a 512 px Cycles bake of the layout, material `outpost-impostor-<composition>`. The bake never sees the roof run's roofing, so `default` (shingle) and `slate` share that page. The slopes take the kit's tiled `shingle` or `slate` material.
- **Tangents:** every level carries MikkTSpace tangents for the normal maps (#1009). lod.py's collapse and the far cards' export have none, so the build adds them (`withTangents`, as the baked rock kit does), with any unit vector across the normal on a triangle the collapse made degenerate.
- **Slate:** every roof module ships its slate levels too (`slate.lod1` to `slate.lod3`, the cards baked from the slate module). `itemLevels` names a level, not a bundle variant: an item draws `outpostLevelVariant(item.variant, level)`, so a slate roof item's `lod2` is `slate.lod2`. A consumer that roofs a building in slate whatever its composition's roof draws its roof items at `slate.<level>` the same way.
- **Collision** stays per module, as before. No level carries proxies.

| Layout | lod0 | lod1 | lod2 | lod3 | impostor | Silhouette IoU at the switches |
| --- | --- | --- | --- | --- | --- | --- |
| `house` | 8,674 | 3,858 (44.5 %) | 1,088 (12.5 %) | 442 (5.1 %) | 32 | 0.998, 0.986, 0.956, 0.982 |
| `smithy` | 8,072 | 3,588 (44.5 %) | 1,014 (12.6 %) | 408 (5.1 %) | 32 | 0.996, 0.977, 0.955, 0.953 |
| `farmhouse` | 10,062 | 4,469 (44.4 %) | 1,290 (12.8 %) | 510 (5.1 %) | 32 | 0.996, 0.985, 0.972, 0.985 |

Module levels, in triangles (lod0 / lod1 / lod2 / lod3): `wall` 288 / 129 / 28 / 10, `wall-half` 180 / 80 / 28 / 10, `wall-window` 554 / 245 / 74 / 34, `wall-door` 476 / 214 / 74 / 36, `wall-hearth` 756 / 339 / 98 / 42, `partition-door` 712 / 320 / 88 / 28, `gable` and `gable-wide` 250 / 111 / 28 / 8, `roof` 286 / 127 / 42 / 12, `roof-half` 238 / 102 / 42 / 12, `roof-wide` 302 / 132 / 42 / 12, `roof-verge` 334 / 150 / 40 / 10, `roof-wide-verge` 358 / 160 / 40 / 10, `chimney` 232 / 104 / 36 / 10, `door` 156 / 70 / 12, `corner` 88 / 38 / 10. The footings are irreducible (at most 64 triangles) and have `lod0` alone.

[`review/outpost-kit/levels.jpg`](../review/outpost-kit/levels.jpg): the house, smithy and farmhouse (rows) at lod0, lod1, lod2, lod3 and the impostor (columns), from a local build.

![The three layouts at every level](../review/outpost-kit/levels.jpg)

## Look and materials

The kit uses five tileable PBR texture sets of 512 px each: colour (sRGB), normal (OpenGL, +Y up) and ORM (occlusion, roughness, metallic).

- **Plaster:** a warm lime plaster with blotches and trowel waves; one tile covers 2 m.
- **Stone:** coursed blocks in dark mortar: four 0.25 m courses of 0.5 m blocks in running bond, each course offset half a block, the joints wandering a few centimetres (`COURSE`, `bond`); one tile covers 1 m. The recipe lays every stone face on that grid in world-space metres when it builds a module (`course_stone`), whatever UVs the authored geometry carries. V is the height above the ground, so every course is level all round the building. U runs round each stone piece as one strip, from each module's left end on the plinths (2 m modules start on whole metres, `wall-half` on half metres) and from each chimney piece's left corner, and every outside corner falls a quarter block into a stone (`QUOIN`). So a corner stone shows a quarter on one face and three quarters round the other, the next course the other way round: the corners alternate like quoins, and the plinth's and the chimney's courses meet across faces, corners and modules at one scale.
- **Wood:** grain along U; one tile covers 1 m. The timber frame uses it with a darker base-colour factor and the planks without one, so the frame and the planks share one image.
- **Shingle:** weathered grey-brown shingles.
- **Slate:** blue-grey slates.

Each roof course maps exactly one row of the roof texture. Each course starts at its own offset, so the shingles break joint. V runs on down the slope: the k-th 1 m tile from the ridge (four courses) has V in [k, k + 1] (`roof_tiles`). It samples the same texels, as the texture repeats, but every tile of a roof has its own `floor(uv)`, which a shader that drops roof units keys on ([wear masks](#wear-masks)). Before, V stayed in [0, 1] and the dropped units repeated every four courses.

A procedural port of the shingle and slate textures, in the material generator's `roof` family, can be tried on `roof` and `roof-wide` as a local pilot ([procedural materials](procedural-materials.md#pilot-outpost-roof), [#870](https://github.com/moritzbrantner/asset-tooling/issues/870)). Its wear masks keep the layout below. The release still ships this recipe's textures.

Glass, iron and soot are plain-colour materials. Every face has backface culling.

## Wear

The recipe takes `wear` in [0, 1] (0, the default, is the pristine kit), so consumers can remix aged buildings. Wear changes textures only, never geometry, so every variant shares the pristine meshes. It is deterministic, and more wear only adds to what less wear shows:

- **Plaster:** grime and rain streaks, and patches where it has fallen away to a recessed wattle and daub (woven rods under clay) with a broken edge.
- **Timber and planks:** greyed and grimier.
- **Stone and roofs:** moss in the joints and on the courses.
- **Roofs:** some shingles or slates are missing, a dark recess where the boards show through. Every metre of a course and every roof module repeat the same texture, so they stay sparse.

The bundle ships no baked wear variants: each would be one more material, and a consumer that batches draws per material (mmorpg's browser client) would pay a draw call per variant in every pass. It ships the pristine modules and the wear masks instead, so a shader ages any module to any wear with one material per texture. A live Blender session still bakes any `wear` (`build(..., wear=0.5)`).

### Wear masks

The `outpost.kit.wear-masks` entry holds one 1 m quad per texture, whose material `outpost-wear-<texture>` (`plaster`, `wood`, `stone`, `shingle`, `slate`) carries the texture's mask as its base colour. The mask tiles exactly like its texture, so a shader samples it with the module's own UVs. It is data, not colour: linear RGB (RGBA for the roof masks), KTX2 UASTC. A consumer reads it without the sRGB decode a base colour would get. Timber and planks use the `wood` mask, and slate roofs use the `slate` mask.

| Channel | Meaning |
| --- | --- |
| R | Plaster: the wear from which the pixel shows the wattle and daub beneath; 1 means never. Roofs: the id of the pixel's roof unit, `(k + 0.5) / 64`. Wood and stone: 1. |

Roof ids rather than thresholds: the roof tile repeats every metre and on every module, so any order baked into it would repeat its holes in a grid. A shader instead decides each occurrence of a unit on its own. It hashes `floor(id * 64)`, the tile (`floor(uv)`; for the one unit per row that straddles the tile seam, the unit at the row's u = 0, `floor(u + 0.5)`, so both halves share a key) and the module's placement with an avalanching hash, nested so that each key mixes into the next. mmorpg uses `h = lowbias32(unit ^ lowbias32(tile.x ^ lowbias32(tile.y ^ lowbias32(placement))))` ([lowbias32](https://nullprogram.com/blog/2018/07/31/)), compares `h >> 8` with the threshold and takes anything else it varies from `lowbias32(h)`. A XOR of the keys times constants is linear: it drops units in lattices, runs and columns of holes. The shader drops a unit where its hash is below 7 % of the wear: it blends towards the dark brown recess by A, about 0.3–0.46 × the colour in sRGB, and flattens and roughens the hole. More wear then only adds holes, scattered with no pattern. Read the id with nearest filtering (`texelFetch` at level 0): filtering blends neighbouring ids at the joints. UASTC still decodes a pixel or two along the joints to a foreign id (about 1–3 % of the pixels), so mmorpg keeps a pixel's id only when a neighbour 2 texels away agrees, and otherwise takes the id two of them share. [`review/outpost-kit/roof-dropped-*.jpg`](../review/outpost-kit/) show the pristine shingle and slate roofs with units dropped by such a shader (Cycles, CPU; 7 % at wear 1; the Blender material from `scripts/review-procedural-roof.py`, with the game's hash): left with V kept in one tile, so the drops repeat every four courses, right with V running on down the slope.
| G, grime | How much full wear darkens the pixel: `colour *= 1 - wear * G` (stains and rain streaks on plaster, grime elsewhere). |
| B | Plaster: the wattle and daub beneath, from its dark rods (0) to its pale clay (1). Stone and roofs: the wear from which moss settles, earliest in the dark joints. 1 means never. Wood: 1. |
| A | Roofs only (`shingle`, `slate`): the unit's recess, i.e. how far the pixel turns to a dark brown recess (the shadowed underlayment) if its unit goes missing (`roof_recess`). Each unit has its own shape: often a stub stays at the top, broken off along a ragged, slanting line, now and then a sliver along one side, and every visible edge is soft. Up to 0.3 is the broken piece that stays (shadowed along its break); from 0.75 is the hole, which a shader draws flat and rough. The other masks have no A. |

The baked recipe also tints plaster towards a dull ochre (35 % at full wear) and greys timber (55 %); these are constants a shader applies by material, not data. The masks follow the baked wear's fields, so a shader that uses them shows the same patches, units and moss as the baked kit. It need not match the baked kit pixel for pixel.

### Textures on the GPU

Every texture ships as KTX2 (Basis Universal, `KHR_texture_basisu`, required, no PNG fallback), each with a full mip chain and encoded once per image (`ktxArguments`, [`scripts/pack-downloads.ts`](../scripts/pack-downloads.ts)):

| Slot | Encoding |
| --- | --- |
| Base colour | ETC1S (BasisLZ) qlevel 160, sRGB |
| ORM | ETC1S qlevel 160, linear |
| Normal | UASTC quality 2, Zstandard 18, linear |
| Wear mask | UASTC quality 2, Zstandard 18, linear (RGBA for the roofs): its channels are independent thresholds that ETC1S's shared endpoints would smear together |

A GPU transcodes Basis to a block format of at most 1 byte per texel (BC7, ASTC or ETC2), a quarter of what RGBA8 needs. In three.js, register `KTX2Loader` with the `GLTFLoader`. A native client without a Basis transcoder cannot read the bundle. The 20 textures are about 2.1 MB, and the tar is about 2.6 MB.

Geometry is not meshopt-compressed (`EXT_meshopt_compression`): mmorpg's native client reads the modules with the `gltf` crate, which does not decode it, and the geometry is only about 0.4 MB.

**Determinism:** there is no randomness. Variation comes from SHA-256 of fixed keys, and the textures come from numpy's legacy `RandomState`.

## Descriptor `outpost-kit-descriptor-v2`

The descriptor is canonical JSON and the `outpost-descriptor` attachment of `outpost.kit.wall`. Its schema is [`schemas/outpost-kit-descriptor-v2.schema.json`](../schemas/outpost-kit-descriptor-v2.schema.json). v2 (#992) is v1 plus the levels of detail and the footings; every v1 field keeps its meaning, and the published v1 schema stays as it was. No consumer checks the `schema` string (mmorpg reads bundle entries, worldgen `compositions[].items`).

| Field | Meaning |
| --- | --- |
| `schema`, `units`, `up`, `facing`, `handedness`, `origin` | `"outpost-kit-descriptor-v1"`, `"metre"`, `"+Y"`, `"+Z"`, `"right"`, `"module-anchor"` (see [Grid and frames](#grid-and-frames)) |
| `grid` | `{ module: 2, halfModule: 1, wallHeight: 3.6, wallThickness: 0.32, plinthHeight: 0.5, span: 6, pitchDegrees: 30, eaveOverhang: 0.35, vergeOverhang: 0.3 }` |
| `assets[]` | Sorted by `key`. Each has `key`, `role`, `category` (`wall`, `door`, `corner`, `roof`, `chimney`, `foundation`, `steps` or `impostor`), `parentName`, `triangles`, `footprint`, measured `bounds` and `collisionProxies` (none on an impostor). Every module and footing also has `levels`: `{ level, variant, triangles }` from `lod0` on ([Levels of detail](#levels-of-detail)). |
| `assets[].module` | Wall modules: `{ width, height, depth }`. |
| `assets[].window` | `wall-window`: the glazed opening, its sill height and its box from the glass to the outer face. |
| `assets[].doorway` | `wall-door`: `{ center, width, height, depth, min, max }`, the clear opening. No geometry and no proxy enters it. |
| `assets[].mount` | `wall-door`: `{ key: "outpost.kit.door", node: "door.hinge", translation }`, where the door's origin goes. |
| `assets[].hinge`, `assets[].leafBounds` | `door`: hinge axis +Y, `closedAngle` 0, `openAngle` π/2, inward swing (+90° turns the leaf from +X to −Z). `leafBounds` is in the door's frame. |
| `assets[].roof` | Roof modules: `span`, `pitchDegrees`, `eaveOverhang`, `length`, `wallTop`, `ridgeTop`, `eaveHeight` (and `vergeOverhang` on the verge). |
| `assets[].variants` | Roof modules: `default` (shingle) and `slate`, with the same geometry. |
| `assets[].smoke` | `chimney`: the `smoke` node and its position. |
| `compositions` | `house`, `smithy` and `farmhouse`: `{ footprint, items[], foundations[], steps[], lodChain, itemLevels, impostor }` ([Compositions](#compositions), [Slope footings](#slope-footings), [Levels of detail](#levels-of-detail)). |
| `assets[].footing`, `assets[].steps` | Socles: `{ kind, height, projection, chamfer }`; steps: `{ treads, rise, going, width, drop, front }`. |
| `assets[].impostor` | Impostors: `{ composition, texture, material }`; their `variants` are `default` (shingle) and `slate`. |
| `footings` | `{ foundationHeights, socleProjection, socleChamfer, stepTreads, stepRise, stepGoing, stepWidth }`. |
| `lodPolicy` | The kit LOD policy (kit-lod-chain-v1) every `lodChain` follows. |

`collisionProxies` are axis-aligned boxes `{ name, tag, center, size }` in the module's frame:

- `solid` for walls, corners, gables and the chimney;
- `dynamic-door` for the door leaf;
- `roof` for the roof volume above the wall top.

The doorway's jamb and lintel boxes keep the opening free. The mmorpg keeps its own colliders, and it may use, replace or ignore these proxies.

## Release

The bundle is distributed as the rolling `outpost-kit` GitHub release, whose assets are replaced in place. A consumer pins the release, the tar sha256 and its own copy of `export.ref.json` ([asset-bundles.md](asset-bundles.md#release-distribution-and-consumer-pinning)). It reads each module with `readAssetBundleGltf(dir, manifest, "outpost.kit.<part>", "default" | "slate")`, a level with its variant (`lod2`, `slate.lod2`) and the descriptor with `readAssetBundleAttachment(dir, manifest, "outpost.kit.wall", "default", "outpost-descriptor")`. CI publishes it when a change to its recipe merges ([Publishing a rolling release](../README.md#publishing-a-rolling-release)).

## Tests

`test/blender/outpost-kit/outpost-kit.test.ts` runs in the hosted `blender-script` job, in its own suite (`outpost-kit`, its LFS input the authored `.blend`). It checks:

- the tar and the bundle verify, with an entry for every module variant and its levels, every footing, both variants of each impostor and the `wear-masks` entry;
- the descriptor conforms to the schema;
- there are exactly 24 KTX2 resources (15 maps, 5 wear masks, 3 impostor pages and the far page) and no PNG, and the wear-mask entry has one `outpost-wear-<texture>` material per texture;
- every module stays within its triangle budget (`OUTPOST_TRIANGLE_BUDGET`), every footing within 64;
- the wall modules span their 2 m or 1 m module and stay within the wall thickness, and at every joint the frame's face and the plinth's face reach the end, square, as do the roof sections' fascias (#1009);
- no vertex and no proxy reaches into the doorway, and the closed leaf fits it;
- the roof variants share their geometry, and the chimney clears the ridge;
- in both compositions, every item is a bundle entry and the walls fill every footprint edge, facing outwards;
- the door is mounted at its doorway on the +Z side, except in the farmhouse, whose doorway is open;
- the farmhouse uses the wide gable and roof, its hearth stands in front of the chimney, its partition spans between the eave walls with a doorway a figure fits through, and the chimney clears the wide ridge;
- every module's levels halve, the slate levels match the shingle ones, every level carries tangents, the far cards use `outpost-far`, and the footings have `lod0` alone;
- every composition's chain meets the policy, runs lod0 to lod3 to an impostor of at most 32 triangles, never puts lod0 on the low tier, and each level's triangles are its items' levels';
- the socles reach their heights under their module, corner and chimney, the steps drop 0.25 m a tread within the threshold's width, and each composition's socles fill its footprint edges with the steps at its doorway.

Without `BLENDER_TESTS=1` and `ASSET_TOOLING_BLENDER` it skips.

## Not covered here

These belong to the mmorpg side, mmorpg#420:

- choosing the two buildings;
- placing the compositions on their footprints;
- the fallback to the blockout when resources fail;
- the before/after game capture;
- native parity.

Publishing the `outpost-kit` release is also not covered here.
