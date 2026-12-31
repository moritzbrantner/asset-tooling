# Kit standard

How to build an asset kit with independently usable build, test and release boundaries. The target scale is high graphics at 60 FPS on an RTX 3060 Ti, with about 10 kits in an area.

## Kit scope and consumer ownership

- **A new kit is not committed here** (Decision 9.1.3). One game's kit goes into that game's repository, a shared one into a `moenarch-games/kit-*` repository, each with its recipe; [`AGENTS.md`](../AGENTS.md#purpose) says which. This standard holds there too. The paths under `adapters/`, `scripts/` and `assets/authored/` below are templates to learn from, and the home of the kits that have not moved yet.
- Use [the kit issue template](../.github/ISSUE_TEMPLATE/kit.md) to describe the affected kits. Keep each kit independently buildable and publishable; related changes can share an issue, branch and PR.
- **A kit doesn't place itself in a game.** Don't change a consumer repository, and don't add the kit to `consumers.json` until a consumer really uses it. Note what a consumer would need on the issue instead. Placement and gameplay belong to the game (mmorpg#683).
- **A new kit can merge once CI passes**, because nothing uses it yet. Review images go in the PR, and the owner reviews them in their own time and asks for replacements (Decision 7.1.4). If the issue's `Review` field says `mockup first`, stop after the mockup and ask.
- **Changing a kit a game already uses is different.** Renaming materials or entries, or moving to an atlas, can break the game. Outpost's wear shader, for example, depends on its material names. Coordinate that with the consumer first.

Ask the owner, using the `needs-decision` label, when:
- the kit needs a source that isn't already catalogued (promoting one is a separate reviewed change)
- no CC0 or original route can reach the look
- it can't meet the limits below
- the issue is ambiguous about the game or style

Never use paid sources or generators, or raw Mixamo (Decisions 6.1.4 and 6.1.7).

## Before building

1. Read the style references ([`docs/style-references/README.md`](style-references/README.md)) and the kit's game style. mmorpg and arpg are humanlike-world; My Farm is cartoony (Decision 3.1.2).
2. Adapt a fitting CC0 source first; author from scratch only when nothing fits (Decision 5.1.7).
3. Pick the closest template:

| Kind of kit | Template | How it's made |
| --- | --- | --- |
| Modular buildings and hard surfaces | [`sandstone.py`](https://github.com/moenarch-games/kit-places/blob/main/kits/recipes/sandstone.py), `kits/sandstone-kit.ts` there | Hand-editable `.blend` geometry in `assets/authored/`, procedural atlas (Decision 3.1.3) |
| Natural rock and fallen wood | [`rock_scan.py`](../adapters/blender/rock_scan.py) and the rock kits ([rock scans](rock-scans.md), #1139), [`greyhaven_deadwood.py`](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-deadwood.md) (#1495) | CC0 photogrammetry scans, single or scattered, fitted to the piece's bounds and baked onto a decimated game mesh, then packed into an atlas |
| Sculpted natural objects | The Geometry Nodes [rock steps](geometry-nodes.md#bedded-rock) ([`src/rock-steps.ts`](../src/rock-steps.ts)), or a graph saved in Studio ([limestone](https://github.com/moenarch-games/kit-nature/blob/main/kits/limestone-rocks.md#edit)), [`cliff_outcrop.py`](../adapters/blender/cliff_outcrop.py), and the outcrop steps in `scripts/build-crag-kit.ts` | Dense sculpt baked onto a decimated game mesh, then packed into an atlas: for a shape no scan has. These are the high-to-low templates; their bakes are still tangent space until #1029's slice 3 |
| Trees and foliage | [`mtree_tree.py`](../adapters/blender/mtree_tree.py) ([MTree](mtree.md), the golden standard since #1138), `conifer_crown.py`, `nature_lod.py` | MTree grows the trunk and branches as one UV-mapped mesh and scatters the leaf cards; the kits shade, cull and level the crown |
| Creatures that keep a CC0 mesh | [`wildlife_coat.py`](https://github.com/moenarch-games/mmorpg/blob/develop/kits/recipes/wildlife_coat.py) ([the rule](#creatures-and-characters)) | The source's own triangles, rig and clips under a painted, baked coat |
| Small scripted props | `settlement_props.py` | Blender recipe using the `Builder` from `outpost.py` |

4. Make a quick mockup first and look at it at the game camera, beside what the game already has. Change the look while it's cheap to change.

## Requirements

### Draw calls and materials

Batched scenery draws once per material, so material count is the limit that matters most.
- At most **one opaque material plus one cut-out material** per kit, unless the issue justifies more.
- Pack the kit's surfaces into a shared atlas. Small flat surfaces such as iron or glass become swatches in it.
- Give every level of a piece the same material name, so a consumer can share it.
- Stay single-sided and opaque where possible. Blended transparency can't be batched.

### Textures

- Encode every texture as KTX2, through `ktx2Assets` in `src/kit-bundle.ts`. Kit builds inherit `--textures full|half`.
- Use power-of-two sizes. 2048 px is the default atlas. The KTX2 pass caps every texture at 2048 px and the normal maps (UASTC) at 1024 px (`KTX2_MAX_EDGE`, `src/ktx2-encodings.ts`, #681): a larger source is halved until it fits.
- Base colour, emissive and data maps are ETC1S; only normal maps (which band under ETC1S) and cut-out base colours (whose alpha edge ETC1S frays) are UASTC, at about four times the bytes.
- Leave a gutter around each atlas cell, so mip levels don't bleed in from neighbours.
- For game-matched surfaces, divide scans by their mean and multiply by the game's palette, as the clients do (`PALETTE` in `cliff_outcrop.py`).

### Baked or layered surfaces

The owner decided on 2026-11-11 (#567), based on the [limestone-rocks surface trial](https://github.com/moenarch-games/kit-nature/blob/main/kits/limestone-rocks.md):
- **Layered** for scatter-scale natural stone: rocks, scree, cliffs and river stones. Ship the meshes with per-vertex surface masks over the shared tileable material library, as `limestone-rocks --surface layered` does. Weathering levels are mask thresholds, not extra atlases. If a kit needs its strata back, it may add one small normal map per piece.
- **Baked** for hero and modular pieces seen close up, such as monuments and buildings, and for foliage cards.

A layered kit needs the game's blend shader (mmorpg#732) before a game can use it. Until a game has it, a kit that game already uses stays baked; switching it is a coordinated consumer change (see [Kit scope and consumer ownership](#kit-scope-and-consumer-ownership)).

### High to low

The owner asked on 2026-12-08 for every model to be built like the appearance-preserving simplification triptych (#1029). **Static kit pieces are built high to low.** This is the standard for new and rebuilt kits. Existing kits migrate in #1029's slices, in the order of [the high-to-low audit](high-to-low.md#order-for-slices-37).

1. **A detailed source**, many times the game mesh, carrying the material's real relief:
   - stone: chips, fractures, tool marks and eroded edges;
   - timber: grain, splits and worn edges;
   - bark furrows, plaster cracks and metal dents.

   Make it with geometry nodes or displacement and a remesh, or use a catalogued scan or CC0 high-poly model. A recipe that builds its game mesh directly has no source yet; make one.
2. **A game mesh at the budget**, simplified from the source. It keeps the silhouette and the UV seams, and has unique UVs at an even texel density. Bake at about 1 cm per texel: one pixel of the Greyhaven game camera at 12 m. Pieces seen only from afar and large interiors may use 2–4 cm. Budgets may fall wherever the bake carries the detail.
3. **An object-space normal map baked from the source** onto those UVs. This is render-engine's `NormalMapSpace::Object`: RGB = the mesh's local normal × 0.5 + 0.5, linear, in glTF's +Y-up frame. Blender bakes it with `normal_space="OBJECT"` and the swizzle `POS_X`, `POS_Z`, `NEG_Y`. Object space needs no tangents and no tangent frame shared with the renderer.
   - Bake occlusion, and the base colour where it carries the source's detail, from the same source. A piece whose colour tiles (an atlas cell, a scan) keeps it on `TEXCOORD_0` and takes the normal map and occlusion on `TEXCOORD_1` (render-engine's `UvChannel::Uv1`, three-lighting's `normalMapChannel: 'uv1'`); a rock bakes its colour onto the unique UVs too.
   - Declare the space: the material's `extras.normalMapSpace: "object"` and the descriptor, because glTF has no field for it.
4. **Every coarser level bakes from the same source** onto its own UVs (#1024). Never reuse LOD0's map on a level whose UVs or tangents changed.
5. **Micro detail below the bake's texel** stays with the tiling detail normals (the [`surface-detail`](surface-detail.md) set, render-engine's `detail_normal`). They tile at a constant size over the bake's even-density UVs.
6. **The review shows the triptych** ([`scripts/review-triptych.py`](../scripts/review-triptych.py)): the source, the game mesh without its maps and the game mesh with its maps, at the game camera and at eye level. Each game mesh carries its silhouette IoU and colour difference against the source. Put the sheet in the PR with the kit's triangle, texture and download budgets.

**Use the module** ([high to low](high-to-low.md#the-module), #1038) rather than a recipe's own bake: `src/high-to-low.ts` registers the steps as asset operations a build chains through `runHighToLow` (`mesh.high-to-low.source@1`, `.simplify@1`, `.bake@1`), sizes maps with `highToLowMapEdge` and renders the triptych with `highToLowTriptych` when `ASSET_TOOLING_HIGH_TO_LOW_REVIEW` is set. A recipe whose source exists only in its Blender session calls `adapters/blender/high_to_low.py` and `lod_bake.py`'s `bake_level` there (`crag.py`'s outcrops).

Not covered by this rule:

- cut-out cards and ground cover;
- skinned meshes, on which an object-space map turns with the instance, not the bones: [creatures and characters](#creatures-and-characters) have their own rule;
- material libraries;
- other games' flat-colour styles.

Layered stone ([above](#baked-or-layered-surfaces)) keeps its masks. Its bake is the "one small normal map per piece" that carries the sculpt's shape.

### Creatures and characters

The owner's rule of 2026-12-23 (#1324): **a skinned creature or character has a simple wireframe, is built on its skeleton, and carries its detail in textures.** A triangle is there for the silhouette or for bending. Anything smaller than about 5 cm (fur, scales, warts, spots, bristles, teeth, claws, wear) goes into the maps, never into extra geometry or extra materials. This is the skinned counterpart of [high to low](#high-to-low). It is a rule for authors and reviewers; no check fails a build over it.

| Size | Triangles (LOD0) | Colour and normal map | Packed map | Joints |
| --- | --- | --- | --- | --- |
| small (rat, toad, bat) | 300 to 800 | 256 px | 256 px | about 24 to 30 for a quadruped |
| deer-sized | 1,000 to 3,000 | 512 px | 256 px | about 24 to 30 |
| large (bear) | up to about 4,000 | 512 px | 256 px | about 24 to 30 |

The numbers are for animals seen from 12 m and come from [the research on #1324](https://github.com/moritzbrantner/asset-tooling/issues/1324), which found no comparable figure for clothed people. A character follows every other line of this section, and its kit states its own budget.

1. **Skeleton first.** One deform skeleton per body plan, with a single root and no bone scale. The authoring rig is that skeleton plus stock Blender constraints (leg inverse kinematics with pole targets, joint limits, a tracked head, spline tails). Clips are baked from it to the deform bones and shared by every animal of the plan. A CC0 animal that is kept with its rig and clips keeps its joint count.
2. **A simple mesh built along the bones.** One low-polygon surface whose edge loops follow the anatomy, with about three loops at each major joint and smooth weights on at most **four influences**. A tuft over 5 cm (mane, tail, ruff) is a solid low-polygon shape or a few alpha-masked cards.
3. **A sculpt is only a bake source.** Metaballs, voxel remeshes and displaced copies never ship, not even decimated: their triangles ignore the joints.
4. **One material and one unique atlas** per animal. Where the coat is symmetric the two halves may share texels. `unwrap` lays both out, so mirror the UVs yourself where the texels are needed.
5. **The colour map does most of the work at a distance.** Build it in this order: the flat coat colour; occlusion multiplied on; a shadowless light from above; then the pattern (spine, belly, legs, face, markings) through masks. The animal must read with the normal map off.
6. **A tangent-space normal map**, for form and for fur clumps 3 to 8 cm wide, not hairs. Bake it in Blender's MikkTSpace frame and ship **the tangents in the file**. Blender's exporter leaves them out by default: export with `export_tangents=True`, or add them with `withLightingAttributes` in `scripts/baked-rock-kit.ts`. Coarser levels are index-only over LOD0's vertices, so they keep its maps and its frame.
7. **One packed map**: occlusion in red, roughness in green, metallic in blue (0 on an animal).
8. **Every review image shows the wireframe with its triangle count**, beside the shaded model at the game camera.

Shell fur, whole-body cards, strands, tiling detail normals and sheen add nothing at one pixel per centimetre.

**Use the module.** [`adapters/blender/skinned_bake.py`](../adapters/blender/skinned_bake.py) holds the paint, the unwrap, the bake and the weight limit. A recipe declares it as its Python input `bake` and calls `inputs.load_source("bake")`; its header lists the steps. Recipes that use it:

- [`monsters.py`](https://github.com/moenarch-games/mmorpg/blob/develop/kits/recipes/monsters.py) bakes sculpts of its own. Its game meshes are decimated sculpts from before this rule, so take the bake from it and not the mesh.
- [`wildlife_coat.py`](https://github.com/moenarch-games/mmorpg/blob/develop/kits/recipes/wildlife_coat.py) keeps a CC0 animal's mesh, rig and clips and gives it a painted coat. It is the pattern for an animal whose mesh is already good. Add an animal to its `COATS`.
- [`wildlife_beasts.py`](https://github.com/moenarch-games/mmorpg/blob/develop/kits/recipes/wildlife_beasts.py) builds a boar, a bear, a badger, a lynx and a ram from nothing on the shared quadruped, their halves sharing the atlas. It is the pattern for a new four-legged animal.
- [`wildlife_sculpts.py`](https://github.com/moenarch-games/mmorpg/blob/develop/kits/recipes/wildlife_sculpts.py) fits a mesh of rings along the bones to a sculpt or a CC0 model (`Skin`, `fitted`) and bakes that source onto it. It is the pattern for a body the quadruped does not fit, such as a salamander or a spider.
- [`wildlife_bodies.py`](https://github.com/moenarch-games/mmorpg/blob/develop/kits/recipes/wildlife_bodies.py) builds the bog toad, cave bat and marsh adder from nothing round rigs of their own: rings along the bones first, then a rounded, painted copy of them as the bake source. It is the pattern for an original animal the quadruped does not fit.

**Use the shared quadruped.** [`adapters/blender/quadruped.py`](../adapters/blender/quadruped.py), declared as the input `rig`, holds rules 1 and 2 for four legs: the 26-joint skeleton, the constraint layer, the bake to clips with its foot-slide, joint-jump and ground checks, and the mesh builder. A new animal gives it joint positions, body sections and a coat; [how the boar and bear](https://github.com/moenarch-games/mmorpg/blob/develop/kits/greyhaven-wildlife.md#bear-and-boar-on-the-shared-quadruped-961) and [the badger, lynx and ram](https://github.com/moenarch-games/mmorpg/blob/develop/kits/greyhaven-wildlife.md#badger-lynx-and-highland-ram-on-the-shared-quadruped-1298) do it.

**Review** with [`scripts/review-creature.py`](../scripts/review-creature.py), one row per GLB (before and after): the game camera's own pixels, zoomed in, zoomed in without the normal map, and the wireframe. A review script of a kit's own calls `wireframe_tile` from [`scripts/review_wireframe.py`](../scripts/review_wireframe.py) for that last tile. `--strips 10` shows every clip as a strip.

**Who draws it today** (read from their code on 2026-12-23):

- render-engine draws tangent-space normal maps on skinned meshes (its `skinned_figure` scenario). Its object-space maps are for rigid meshes only.
- mmorpg's three.js client draws a creature's glTF material as it comes. Its native client keeps only the base colour of creatures (mmorpg#1962 adds the other maps).
- crusader puts its own normal maps on its figures and horses, over tangents it generates; it loads no creature from this repository.

### Geometry and LODs

- Metres, +Y up, right-handed, one documented origin per kind of piece, and modules on a stated grid.
- As a guide: small props up to about 2,000 triangles at full detail, modular pieces up to about 1,000, hero objects up to about 9,000.
- Ship LODs as `lod1`, `lod2` variants in the same frame, with the `lodSelection` and per-piece `lods` descriptor format of the crag and nature kits. A level only exists if it has at most half the triangles of the one before, so a very simple piece may have none.
- Set switch points as distances, not screen-size ratios, which turn small objects into hulls right next to the camera. Keep full detail to at least 60 m and the last level beyond 180 m, at the 60° reference FOV. Those are the distances for a piece up to 1 m across. A larger piece's swap is more visible at the same distance, so new kits scale them with the piece's widest side, up to four times, using `scaledLodDistances` in `src/kit-bundle.ts`. Derive each level's `minScreenSize` from the piece's own bounding sphere (`build-spike-traps.ts` is the example).
- **Kit LOD policy (#960).** A piece a game draws in numbers also declares a `lodChain` (`lod1`–`lod3` at about 50, 25 and 10 %, an impostor for vegetation and small far props, tiers, and the silhouette measured at each switch) and passes `checkLodChain`. See [the policy](levels-of-detail.md#kit-lod-policy); kits adopt it one per issue. A tree, pine or bush ends in an [octahedral impostor](impostors.md) baked by `mesh.impostor.octahedral@1` (`buildKitImpostor`), not in crossed planes, with its frame about its size on screen where it takes over.
- **Scatter exception.** Walk-through card scatter (`collision: "none"` ground cover such as grass, flowers, reeds, ferns and litter) keeps full detail to 40 m and its reduced level to 60 m, and is not drawn beyond 60 m. The 60 m is fixed and doesn't scale with the piece's size: overlapping cut-out cards cost far more in overdraw than in triangles. Such a kit ships `default` and `lod1` only, and each piece's descriptor entry says `maxDistance: 60` beside its `lods`. `scatterLods` and `SCATTER_LOD_SELECTION` in `src/kit-bundle.ts` write both (`greyhaven-meadow.ts` in kit-nature is the example). Solid props, bushes and trees keep the general rule.

### Collision

Every solid piece carries collision for the game's content build (mmorpg#683). It's a simple shape, not the render mesh:
- `collisionProxies` boxes for buildings and props
- a convex hull for compact rocks
- `collisionMesh`, a closed outward-wound triangle mesh of at most 240 triangles, for concave natural shapes
- `collisionPieces` beside the `collisionMesh` of a tree, a concave rock or a piece of dead wood, for a consumer whose player walks, jumps and climbs against it

A triangle mesh is hollow: a body that gets past its surface stays inside. `collisionPieces` is the same thing as solids, fitted to the full-detail model:

```json
{ "vertices": [[0.41, -0.295, 0.02], "..."], "pieces": [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], "..."] }
```

- Each piece is the convex hull of the vertices it names, a solid. Physics engines take the points as they are (Rapier's `convexHull`). Solids push out a body that has got into one.
- Where hundreds of trees or rocks stand, give a physics engine only those near the bodies.

**Trees.** A tree's `collisionMesh` is one prism round the lower trunk. It keeps a body from walking through, but it stands 5 to 50 cm off the bark and is open above. Its pieces follow the bark:

- They run along the trunk and the limbs while these are thicker than about 10 cm, limbs up to 8 m above the ground. Thinner wood is walk-through. Neighbours share their ring of vertices, so there is no gap or step between them. A trunk wide enough to hold a body also gets one column inside the others, which lets the body out sideways.
- [`scripts/tree-collision.ts`](../scripts/tree-collision.ts) fits them. The recipe hands over the axes of its wood (`wood_axes` in `greyhaven_trees.py`), and the radii are measured on the full-detail bark round them. SpeedTree places its [collision capsules](https://docs.unity3d.com/speedtree-modeler/manual/collision-objects.html) the same way, from the thickest branches down.
- On every tree, 19 in 20 points of the pieces lie within 5 cm of the bark, mostly within 3. The kits' Blender tests check it (`test/tree-collision-checks.ts`).
- A tree has 1 to 30 pieces, an old one with many thick limbs up to about 160.

**Rocks and dead wood** (`limestone-rocks`, the outcrops of `crag-kit`, `greyhaven-deadwood`):

- [`scripts/convex-pieces.ts`](../scripts/convex-pieces.ts) hands the delivered full-detail model to [CoACD](https://github.com/SarahWeiii/CoACD), the usual tool for approximate convex decomposition (Wei et al., SIGGRAPH 2022, MIT), pinned in [`src/coacd.ts`](../src/coacd.ts) and run in Blender's own Python by [`convex_pieces.py`](../adapters/blender/convex_pieces.py). Fetch it once with `bun scripts/install-coacd.ts`; CI does.
- CoACD's hulls only ever stand out of the model. So every open face then goes half the way back to the surface behind it, at most 6 cm. A third as many pieces fit as well as CoACD's own at a finer cut.
- On every piece, 19 in 20 points of the drawn surface and of the solids lie within 5 cm of each other, mostly within 4, and no solid stands out by more than 20 cm, in practice 15. The kits' Blender tests check it (`test/convex-pieces-checks.ts`).
- A block has 3 to 27 pieces, an outcrop 28 to 191, a log 9 to 21. The loose stones round a rock are a piece each when they stand 10 cm above the ground. Joints between pieces stay closed.
- `threshold` in a kit's `convexPieces` is CoACD's concavity in metres, about four times how far the solids stray: 0.1 for wood, 0.15 for blocks, 0.2 for outcrops. A smaller one gives more pieces. `thin` leaves out twigs thinner than that, so nobody catches on one. `hollow` fills a hollow log.
- [V-HACD](https://github.com/kmammou/v-hacd) 4 was tried too, because `vhacd-js` runs without Blender. On `outcrop-2`, before the fitting, 19 in 20 points of its 64 pieces lay within 12 cm of the rock, and of CoACD's 40 within 8. It gave up on the oak log.

Walk-through pieces such as grass and flowers declare that they have none. Leave soft aprons and small rubble out of a `collisionMesh`, so characters can walk onto them.

### Cost limits

Give the kit a `budget` (`materials`, `textureMemoryMB`, `downloadMB`), set just above the measured cost. A kit in a game or in a kit repository hands it to `runGameKit`, whose build fails over the limit. A kit still built here has it in its `releases/<release>.json`: `KIT_BUDGETS` in `scripts/report-kit-costs.ts` reads it, and CI refuses to publish a kit over its limit. Check with:

```sh
bun scripts/report-kit-costs.ts --bundle <dir>/bundle [--budget <release>]
```

### Make it look built

Generated surfaces should follow how the real thing is made. Weird proportions and visible repeats are what make a kit look fake:
- **Masonry:** level courses, blocks about two to three times as long as they are high, and vertical joints that shift from course to course. Keep colour differences between stones small, with no chequer pattern.
- **Roofs:** straight courses that overlap, each piece staggered over the row below. The strong line is the shadow under a course; side joints stay faint.
- **Repeats:** make the repeat at least as large as the module, and ideally as tall as a wall. Put settings such as block sizes and colours in tables at the top of the recipe, so they're easy to adjust.
- **Where things meet the ground:** avoid a hard line. Blend into the terrain's own materials, add a soft base or rubble, and bury the foot below ground level for uneven terrain.
- **Silhouette:** real shapes come from geometry, not texture. A tapered cone with a rock texture still reads as a cone.

## Known traps

- **Ship `COLOR_0` and, with a tangent-space normal map, tangents.** mmorpg's lit material needs tangents for tangent-space normal maps; an object-space bake ([High to low](#high-to-low)) needs none. It reads a missing `COLOR_0` from WebGL's global default attribute values, which other draws overwrite, so the mesh can render black up close. `withLightingAttributes` in `scripts/baked-rock-kit.ts` adds both.
- **Decimating a very dense mesh collapses it.** Size a sculpt's grid from the object (`CELL` in `cliff_outcrop.py`), and test the result: bounds can look right while the body is gone, so check enclosed volume.
- **Atlas UVs.** Move faces by whole repeats so neighbours stay continuous, and fail the build when a face doesn't fit its cell. Split long faces at repeat boundaries.
- **Material names in live Blender.** An appended placeholder can take the name of the finished material; rename it first.
- **Determinism.** Seed randomness where required by the recipe. Repeat builds to compare bytes only for operations explicitly promising exact reproducibility (Atlas Decisions 7.1.2 and 7.1.4).
- **Live Blender is shared.** Work in a new scene, never change or delete other scenes (they may be unsaved), and switch the window back afterwards.

## Wiring it in

A new kit is wired into the repository it lives in: see [kits in games](kits-in-games.md). The steps below are for the kits that are still here.

1. **Build script:** `scripts/build-<kit>.ts` using `src/kit-bundle.ts` and `runKitCli`.
2. **Release:** add `releases/<release>.json` with its `script` and the `blender`, `lfs` and `ktx` flags it needs, plus its `budget`. Don't edit `scripts/publish-release.ts` or `scripts/report-kit-costs.ts`: they read every file there, and CI then plans only this kit's tests and release (#574).
3. **Test:** under `test/blender/kits`, building the kit and checking the bundle, grid, openings, collision, LODs and cost limit. A slow kit, or one needing canonical LFS payloads, gets its own suite: a `test/blender/<suite>/` directory with a `suite.json` naming its `lfs` globs, `timeout` in minutes, `ktx` and, where its tests run a pinned outside tool, `worldSources` (`mtree`, `all` or `infinigen`). Don't edit `scripts/ci-plan.ts`; a change there reruns every suite.
4. **Docs:** `docs/<kit>.md` covering what the kit contains, its frames, and how to edit it.
5. **Review images:** a game-camera render, one close-up and an overview, as small JPEGs attached to the PR or retained temporarily in `review/<kit>/` when necessary. Do not retain disposable review files after acceptance (Decision 7.1.11). Use the 12 m, 0.42 rad pitch, 50° vertical FOV Greyhaven camera for mmorpg kits. A static kit built high to low also shows the triptych of a representative piece ([`scripts/review-triptych.py`](../scripts/review-triptych.py)). A creature or character shows [its wireframe and triangle count](#creatures-and-characters). A passing test doesn't prove good-looking art.

Run the kit's test and `bun run check` before opening the PR. CI publishes the rolling release when the PR merges.

## Done means

- [ ] Each affected kit is independently buildable and publishable
- [ ] One opaque plus one cut-out material at most, or the issue says why not
- [ ] All textures KTX2, with an atlas
- [ ] Static pieces high to low: an object-space bake from a detailed source, with the triptych in the PR
- [ ] Creatures and characters: a simple mesh in its triangle budget, one material, detail in tangent-space maps with tangents in the file, and the wireframe in the PR
- [ ] LODs where they save at least half
- [ ] Collision on every solid piece, or declared absent
- [ ] A `budget` in its `releases/<release>.json`
- [ ] Docs and review images in the PR
- [ ] No consumer repository changed

### Baking local collision for consumers

Use `bun scripts/kit-collision.ts RECIPE DESCRIPTOR MODEL_KIT OUTPUT` at content
build time. Pass `-` for an unused descriptor or model kit. A model kit is a
directory with a manifest. Set `variant` per key when the manifest contains
multiple levels. Missing or ambiguous selections fail the bake.
The descriptor can supply Outpost-style modular compositions, authored
`collisionProxies`, foundation heights and stair metadata. Existing closed
`collisionMesh` assets such as rocks and trunks already have runtime shapes
and can be read directly by the kit reader.

```json
{
  "version": 1,
  "poses": { "outpost.kit.door": 90 },
  "models": {
    "terrain": { "strategy": "trimesh", "variant": "lod1", "yawDegrees": 0 },
    "boulder": { "strategy": "convex", "variant": "lod2", "yawDegrees": 0 },
    "infinigen-chair": { "strategy": "box", "yawDegrees": -90 },
    "infinigen-flower": { "strategy": "none", "yawDegrees": 0 }
  }
}
```

The `poses` offsets turn a module about its authored pivot. Model yaw maps the
authored front to the consumer's frame. Boxes enclose the evaluated scene
including node transforms, so they also enclose gaps under seats and tables.
A `none` model keeps its bounds and orientation for drawing and has no solid.
Use `trimesh` for static relief and concave fields. It preserves the selected
nondegenerate triangles, welds coincident positions and corrects winding for reflections.
Use `convex` for a single loose stone. One hull across a whole field would
fill the gaps. Both strategies require realized static triangle meshes.

**Solids.** Beside every closed mesh the catalog carries `solids`, in the
format of a kit's [`collisionPieces`](#collision): convex solids for a
consumer whose player walks, jumps and climbs against the shapes. A mesh is
hollow, so a body that gets into it stays there; a solid pushes it out. The
meshes are the same with and without the rules below.

- A box or a convex hull is one solid. A `trimesh` relief has none.
- Neighbours that make one convex shape within 5 cm are joined, and what lies
  in another solid is left out. A wall of four modules is one box, without
  joints for a body to catch on. An opening stays open.
- `parts` give a model or a module its own solids: each part is a box in the
  model's own frame and metres, `null` for an open end, and becomes the hull
  of what the model draws in it. A chair is a seat and a back. A face that
  lies on a part's border counts as in it, so start the back a centimetre
  above the seat.
- `fillTo` lets a model's solids reach straight down to a height above its
  foot: 0 fills the room under a seat, which no body can use, and -0.4 makes a
  thin floor thick enough to stop a falling body.
- `proxies` under `modules` names the proxies that still stand for a module
  beside its parts. The compiler reads a module's scene from the kit's
  `manifest.json` beside the descriptor.

```json
{
  "modules": {
    "outpost.kit.roof": { "proxies": ["roof"], "parts": [{ "z": [null, 0] }, { "z": [0, null] }] }
  },
  "models": {
    "infinigen-chair": {
      "strategy": "box", "yawDegrees": -90, "fillTo": 0,
      "parts": [{ "y": [null, 0.477] }, { "y": [0.48, null] }]
    }
  }
}
```

The roof's slabs follow the drawn eaves and slope, and its proxy keeps the
attic solid. Where a shape is no box and no few parts fit it, cut it with
[CoACD](#collision) in its kit instead.

The compiler verifies referenced resource hashes, loads static scenes with
glTF Transform, and uses three.js convex geometry for each closed solid.
An opening stays open because jamb and lintel proxies remain separate.

The `kit-collision-v1` JSON output carries input SHA-256s, indexed local
meshes, their solids, model bounds and poses, assembled shells, selectable foundations,
entrances and unit-drop approach ramps. Use the same placement transform
for an asset and its collision. Scale an approach vertically to the local
ground drop. Reject stale catalogs when any input changes. Check the compiler
with `bun test test/kit-collision.test.ts`.
