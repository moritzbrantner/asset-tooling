# Greyhaven old growth

Hero trees and forest-floor pieces for mmorpg's Greyhaven woods ([#974](https://github.com/moritzbrantner/asset-tooling/issues/974)), built to the [kit standard](kit-standard.md). The owner judged the forest "2005" quality: an empty, uniform floor under trees that are all the same size. This kit fills what the existing kits leave out, rather than repeating them:

- the [forest floor](greyhaven-forest-floor.md) already has male and lady ferns, bracken, bluebells, wood anemones, mushrooms and leaf litter;
- the [deadwood](greyhaven-deadwood.md) kit has logs (mossy), stumps, a root plate and branch piles;
- the [pines](greyhaven-pines.md) kit has old-growth conifers 24–38 m tall with buttress roots.

What none of them have: **ancient broadleaf hero trees** (and a characterful, broad conifer), **exposed roots** around trunk bases, over stones and across paths, **small mossy stones and pebbles**, **mossy fallen branches**, and **ferns of other species** (hart's-tongue at two sizes, polypody). Their textures are painted in colour, not flat `COLOR_0` tints, and the foliage follows the card conventions render-engine's Phase 1 will use. It is a reproducible Blender recipe, [`adapters/blender/greyhaven_old_growth.py`](../adapters/blender/greyhaven_old_growth.py), in one rolling release, `greyhaven-old-growth` (`greyhaven-old-growth.kit.tar`). No game places it yet; placement belongs to the game (mmorpg#683).

The bark half of #974, regrading `greyhaven-nature`'s orange bark, is its own pull request (#976), because it changes a kit mmorpg already draws.

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-greyhaven-old-growth.ts [--textures full|half] --out <directory>
```

[`scripts/build-greyhaven-old-growth.ts`](../scripts/build-greyhaven-old-growth.ts) runs the recipe once per piece and level (36 runs), packs each GLB's wind weights into `COLOR_1` (`packWindWeights`), imports it through `scene.import.gltf@2`, renders each tree's impostor with [`lod_impostor.py`](../adapters/blender/lod_impostor.py), measures every chained piece's silhouettes against LOD0 ([`lod_silhouette.py`](../adapters/blender/lod_silhouette.py)) and fails if a chain misses the [kit LOD policy](levels-of-detail.md#kit-lod-policy), then encodes the textures to KTX2 and packs the tar with `lineage.json`, `descriptor.json` and `export.ref.json`. It needs the hydrated scans, the pinned MTree archive (`bun scripts/install-mtree.ts`) and KTX-Software's `ktx` CLI, but no network or GPU:

```sh
git lfs pull --include="assets/canonical/quaternius.stylized-nature-megakit-standard.bark-normaltree-png/**,assets/canonical/poly-haven.mossy-rock-diff-2k-jpg/**,assets/canonical/poly-haven.rock-boulder-dry-diff-2k-jpg/**"
```

**Reused, not copied.** The recipe's declared, hash-pinned inputs are its siblings and three catalogued CC0 scans: `greyhaven_trees.py` (branch skeleton, clump crown, noise, furrowed and beech bark cells, trunk collision tube), `greyhaven_pines.py` (flaky and silver dead-wood cells), `moss_paint.py` (moss painted over wood and stone, so it matches the `moss` kit), `moss.py` (which that grading reads), `nature_lod.py` (card thinning and far hulls), `mtree_tree.py` with the pinned [MTree](mtree.md) archive (the trees' branches), the Quaternius `Bark_NormalTree` image, the Poly Haven `mossy_rock` colour map and the Poly Haven `rock_boulder_dry` colour map. The siblings' own outputs don't change. No new source is needed.

## Pieces

Metres, +Y up, right-handed. Each key is `greyhaven-old-growth.kit.<piece>`. Trees stand on their trunk's foot with the flare and buttresses running 0.3 m below the ground; every other piece centres on the ground. Turn placements about +Y and scale them about 0.85 to 1.2.

| Piece | What it is | Width × depth × height (m) | Triangles (full detail) | Collision |
| --- | --- | --- | --- | --- |
| `ancient-oak` | short, massive furrowed trunk on a flared, buttressed foot with burls; six heavy limbs into a broad, lumpy crown | 22.1 × 24.2 × 16.1 | 8,923 | trunk prism, 20 |
| `ancient-beech` | a smooth grey column with algae patches, flanged foot, high dome | 24.4 × 26.6 × 24.6 | 8,444 | trunk prism, 20 |
| `ancient-yew` | a fat, fluted red-brown and grey trunk splitting low into upright stems under a dense, dark crown | 16.1 × 14.1 × 12.3 | 8,902 | trunk prism, 20 |
| `boulder-mossy` | a lumpy boulder, a third sunk, moss over its top | 1.4 × 1.1 × 0.62 | 1,043 | convex hull, 92 |
| `stones-mossy` | five lumpy, half-sunk mossy stones up to 0.5 m | 1.5 × 1.0 × 0.21 | 2,478 | none |
| `roots-trunk-ring` | seven surface roots round a 0.5 m circle, four forking | 5.0 × 5.0 × 0.35 | 3,092 | none |
| `roots-sprawl` | three long roots surfacing across the ground, forking | 3.7 × 4.4 × 0.21 | 2,426 | none |
| `roots-over-stone` | four roots gripping `boulder-mossy` and running on beyond it | 2.8 × 2.2 × 0.68 | 1,680 | none |
| `branches-mossy` | three crooked fallen branches with twigs, moss along their tops | 2.8 × 2.4 × 0.20 | 1,464 | none |
| `pebbles` | 42 river pebbles in a wandering patch | 2.1 × 1.2 × 0.07 | 756 | none |
| `fern-hartstongue` | sixteen strap fronds arching from one crown | 0.8 × 0.8 × 0.32 | 160 | none |
| `fern-hartstongue-small` | a young clump of ten | 0.5 × 0.4 × 0.14 | 80 | none |
| `fern-polypody` | a low patch of 22 small pinnate fronds | 1.2 × 1.0 × 0.20 | 132 | none |

The counts and sizes are from the current build; the descriptor (the `greyhaven-old-growth-descriptor` attachment on the first piece) has the exact values.

**Trees.** Each grows with [MTree](mtree.md) from its branch levels ([Trees](trees.md)), with what makes an old tree read as old at the game camera: a thick trunk fluted by lobes (`lobes`), flaring near the ground into **buttress roots** (`buttress`): flanges in the trunk itself that run on as flattened roots, tall at the trunk and sinking as they go, and burls on the oak and yew (`burls`). The oak is short and massive, its limbs spreading into a broad, lumpy crown; the beech a tall, smooth grey column with green algae patches, its flanges reaching 2.8 m up, under a high dome; the yew a fluted red-brown and grey trunk splitting low into upright stems under a dense, dark crown down to head height. Crowns are `greyhaven_trees.py`'s metaball core with cards over it, on this kit's cells: each card takes a sun or a shade cell by where it sits. The core fills the gaps between the cards from the side but is **open underneath** (#1114): its faces that point down more than `CORE_OPEN` (a normal 0.1 below level) are left out, and the bark material culls back faces, so from under a crown a player sees leaves, limbs and sky between them, not the dark core. In their place each crown carries `under` extra cards (180, 160 and 200) on that underside, about as many triangles as the faces left out, drawn from their own seed so the other cards stay where they were. Seen from below the core used to fill 27 %, 9 % and 42 % of the crown (oak, beech, yew); it now fills under 5 %.

**Roots.** `roots-trunk-ring` is seven surface roots leaving a 0.5 m circle free, four of them forking, to set round any trunk's foot (the `greyhaven-nature` broadleaf's or a stump's); `roots-sprawl` three long roots surfacing in humps across 4 m of ground, for paths; `roots-over-stone` four roots from a tree on its -X side gripping `boulder-mossy` and running on beyond it, so place the two with the same transform. Roots are flattened tubes, half sunk, with moss along their tops.

**Stones, pebbles, branches.** `boulder-mossy` is a lumpy 1.4 m boulder, a third sunk, with moss over its top (its own piece, so it keeps its chain and collision when the roots on it are no longer drawn); `stones-mossy` is five lumpy, half-sunk stones up to 0.5 m with moss over their tops, creeping lower on one side; `pebbles` 42 river pebbles in a wandering patch, each a small dome on its own square of the pebble cell, so their tints vary; `branches-mossy` three crooked fallen branches with side twigs and moss along their tops.

**Ferns.** `fern-hartstongue` is a clump of sixteen undivided, wavy-edged strap fronds arching out from the crown (four painted fronds: two fresh greens, an older yellowing one browning at the tip, a young light one); `fern-hartstongue-small` a young clump of ten; `fern-polypody` a low patch of 22 small pinnate fronds, for log, root and stone tops as much as the ground.

## Foliage card conventions

Render-engine's Phase 1 ([#273](https://github.com/moritzbrantner/render-engine/issues/273), [#278](https://github.com/moritzbrantner/render-engine/issues/278), [#276](https://github.com/moritzbrantner/render-engine/issues/276)) draws foliage with three conventions; the cut-out material `Greyhaven_Old_Growth_Foliage` follows all three, and the descriptor's `foliage` block states them:

- **Wind weights in `COLOR_1`**, in #273's vertex-colour layout: red the branch weight (tree cards: rising out from the trunk and up the crown; fronds: 0 at the foot to 1 at the tip, squared), green the leaf flutter (1 on every tree card; along the frond on ferns), blue a phase (shared by the cards of one crown clump, or one per frond). Render-engine's `WindWeights::VertexColor` reads `COLOR_0` and then stops tinting with it; this kit keeps `COLOR_0` a valid tint (a mild per-card brightness, 0.7–1) so the GLB looks right in every glTF viewer, the studio included, and puts the weights in `COLOR_1`. A consumer feeds `COLOR_1` to the engine's vertex-colour weights. The opaque bark, cores and far hulls carry no weights: draw them with `Height` weights and the same main bend from the instance origin.
- **Authored normals, kept on back faces.** Tree cards carry the crown's smoothed normal bent out from its centre; fern fronds lean up and out. The material is double-sided; draw it with `back_face_normals: Keep` (#278), so a card's back is lit like its front, not flipped dark.
- **Masked alpha, ready for alpha-to-coverage.** `alphaMode` `MASK`, cutoff 0.5. Each cell is painted at twice its size and box-filtered down, so its alpha edge is anti-aliased, and its colour bleeds 12 texels into the transparent ones, so neither mips nor alpha-to-coverage (#276) fringe it dark.

The recipe writes the weights as two extra UV maps, because Blender's exporter cannot write a second colour attribute beside an active one (its "all vertex colours" path replaces `COLOR_0` with white); the build moves them into `COLOR_1` and drops the maps.

## Levels of detail

The trees and both stone pieces declare a `lodChain` ([kit LOD policy](levels-of-detail.md#kit-lod-policy), #960), and the build fails if one misses it; the rest is walk-through scatter:

- **Trees**: `lod1` keeps a seeded 30 % of the cards, grown to keep the coverage, and rebuilds the bark with half the sides and rings; `lod2` replaces cards and core with `nature_lod.py`'s coloured hull (520 triangles), inflated from the whole, closed core and keeps trunk, buttresses and limbs, minus what the hull hides; `lod3` a 240-triangle hull and the trunk alone; then an `impostor`, four crossed picture planes (16 triangles, 512 px atlas). They end at 90, 300, 450 and 650 m on the high tier, `greyhaven-nature`'s tree distances.
- **Stones** (`boulder-mossy`, `stones-mossy`) decimate the same displaced surface (`lods`); the large ones are tessellated finer at full detail, so the far levels keep their outline (silhouettes 0.96–1). They end at 60, 180 and 360 m for a piece up to 1 m across, scaled with the widest side up to four times (`scaledLodDistances`). No impostor: they are solid.
- **Ferns, pebbles, roots and branches** are walk-through scatter ([kit standard](kit-standard.md#geometry-and-lods)): `default` to 40 m, `lod1` to 60 m, and never drawn beyond `maxDistance: 60`. `lod1` keeps the longer half of the fronds, widened 1.8 times and bent once; the larger half of the pebbles, a fifth larger, as cones; the roots and branches with half the sides and rings and no forks or twigs (`TUBE_LODS`). The roots and branches are under a pixel wide where a chain would switch, so a silhouette there measures noise; a full chain made them fail the policy's 0.9 floor at 0.4–0.85 without any visible difference.

| Piece | Levels (triangles) | Silhouette at each switch (IoU) |
| --- | --- | --- |
| `ancient-oak` | 8,923 / 4,261 / 1,132 / 306 / impostor 16 | 0.90, 0.85, 0.79, 0.82 |
| `ancient-beech` | 8,444 / 4,072 / 994 / 330 / impostor 16 | 0.90, 0.88, 0.85, 0.82 |
| `ancient-yew` | 8,902 / 4,395 / 905 / 282 / impostor 16 | 0.91, 0.89, 0.90, 0.81 |
| `boulder-mossy` | 1,043 / 468 / 229 / 104 | 0.99, 0.99, 0.99 |
| `stones-mossy` | 2,478 / 1,038 / 494 / 217 | 1, 0.98, 0.96 |
| scatter | `default` / `lod1`: roots 3,092 / 724, 2,426 / 500, 1,680 / 480; branches 1,464 / 276; pebbles 756 / 126; ferns 160 / 32, 80 / 20, 132 / 44 | — |

The tree floors are the policy's cut-out 0.65; the oak's far hulls are its weakest (0.79 at `lod3`), because its broad, lobed crown is the least like a hull. The studio's alpha-coverage evidence (#979) measured the first scatter `lod1`s at 0.55 (hart's-tongue), 0.58 (pebbles) and 0.73 (polypody) of LOD0's coverage; keeping the longer fronds and larger pebbles, widened, brings every scatter `lod1` to 0.95–1.09.

## Collision

Trees carry `collisionMesh`: `greyhaven_trees.py`'s closed, outward-wound eight-sided tube round the trunk from below the ground to its first fork, at most 3 m. `boulder-mossy` carries the convex hull of its support points in 48 evenly spread directions (at most 92 triangles, as the nature rocks' proxies). Crowns, buttresses, roots, the small stones, pebbles, branches and ferns declare `collision: "none"`: they rise at most about a third of a metre (the roots over the boulder follow its hull), so a character steps over them.

The three trees also carry `collisionPieces`, convex solids along the bark of the trunk, the thick limbs and the buttresses that stand out of the flare ([kit standard](kit-standard.md#collision)): 9 for the beech, 88 for the oak and 164 for the yew, whose thick limbs fork low.

## Materials and cost

Three materials:

- `Greyhaven_Old_Growth_Bark`, opaque, a 2048 × 1024 KTX2 atlas of eight 512 px cells with 16 px gutters of their own wrapped content: oak bark (the furrowed Quaternius cell, dark grey-brown, with lichen on the ridges), beech bark (smooth grey, mottled, green algae patches), yew bark (flaky red-brown with grey patches), root bark and branch bark (moss along the top, `u` 0.5 is a lying tube's top), a mossy stone (`v` from the buried foot to the mossy top) and pebbles (the boulder scan in five tints), and a flat white cell for the crown cores and far hulls, which `COLOR_0` colours. `COLOR_0` otherwise only darkens: towards the ground and at the trees' feet.
- `Greyhaven_Old_Growth_Foliage`, cut-out and double-sided, a 1024 px KTX2 atlas: eight 256 px cells (two oak and two beech leaf clusters, two yew sprig clusters, two polypody fronds) and four 256 × 512 px hart's-tongue fronds, all painted in colour.
- `Impostor`, the trees' impostor atlases (`lod_impostor.py`'s material, as in `greyhaven-nature`).

The kit costs 3 materials, 5.0 MiB of texture memory and a 4.6 MiB download, at most 2 draw calls per piece; the tar is 5.0 MB (`budget` in [`releases/greyhaven-old-growth.json`](../releases/greyhaven-old-growth.json)).

## Edit

The tables at the top of the recipe set everything: bark and leaf colours (`BARK`, `LEAVES`, `YEW`, `POLYPODY`, `TONGUE`), each tree's skeleton, crown, lobes, buttresses and burls (`TREES`), the levels (`TREE_LODS`, `TUBE_LODS`), roots (`ROOTS`), stones (`STONES`), pebbles (`PEBBLES`), branches (`BRANCHES`) and ferns (`FERNS`, `SCATTER_LOD1`). The recipe builds into any collection with `build(piece, level, collection, inputs)`. [`test/blender/greyhaven-old-growth/greyhaven-old-growth.test.ts`](../test/blender/greyhaven-old-growth/greyhaven-old-growth.test.ts) checks the wind packing, and with Blender the bundle, materials, cost limit, every chain against the policy, scatter distances, closed outward-wound collision and the foliage's `COLOR_1`; its suite hydrates only the three scans. [`crown-underside.py`](../test/blender/greyhaven-old-growth/crown-underside.py), run by the same file, casts rays through each tree's first two levels with the foliage atlas's own cut-out (#1114): from head height 3 and 5 m from the trunk, looking up 35–50°, the core must fill under 5 % of the crown, and from beside the tree at least 75 % of the crown's outline must stay covered. [`outward-bark.py`](../test/blender/greyhaven-old-growth/outward-bark.py), run by the same file, builds every bark tube piece of this kit and every [deadwood](greyhaven-deadwood.md) piece at every level and fails if more than 2 % of a shell's triangles point into it (#1112): `tube()`'s frames are left-handed (`side x top = -d`), so its faces wind for that, with the moss still on top.

Review images are in [`review/greyhaven-old-growth/`](../review/greyhaven-old-growth/), rendered headless with Cycles from the recipe's own output on a plain stand-in ground, with a 1.8 m stand-in figure, the foliage drawn with back-face normals kept as #278 does: `game.jpg` from the 12 m, 0.42 rad pitch, 50° Greyhaven camera over a floor composed only of this kit (the forest-floor and deadwood kits would layer onto it; their KTX2 bundles don't load in Blender); `close.jpg` at eye level at the oak's foot; `pieces-game.jpg` each piece alone at the Greyhaven camera; `lods.jpg` the three trees' five levels and the stones' four. [`scripts/review-greyhaven-old-growth.py`](../scripts/review-greyhaven-old-growth.py) renders, with EEVEE from a build's GLBs and an earlier build's beside them, `crown-under.jpg` (under each ancient tree at head height, 4 m from the trunk, looking up 35° and 50°; before left, after right) and `crown-side.jpg` (each tree from beside it at head height; before left, after right) for #1114. `mtree-branch-levels.jpg` ([#1381](https://github.com/moritzbrantner/asset-tooling/issues/1381)) sets the kit's trees grown from branch levels beside the earlier ones (left), each at the game camera, from the side and as a wireframe with its triangle count ([`scripts/review-tree-growth.py`](../scripts/review-tree-growth.py)); the other images show the earlier ones.

## What a consumer needs

- Load `greyhaven-old-growth.kit.tar` through the bundle importer (KTX2, so a Basis transcoder), one material per kind shared by every piece and level.
- Read each piece's `lodChain` (trees, roots, stones, branches) or `lods` and `maxDistance` (ferns, pebbles) from the descriptor.
- Feed `collisionMesh` to the content build for the three trees and `boulder-mossy` (mmorpg places tree colliders through `collision.py`); nothing for the rest.
- Foliage: feed `COLOR_1` to render-engine's vertex-colour wind weights, draw with back-face normals kept and, with MSAA, alpha-to-coverage. Until the renderer has wind, ignore `COLOR_1`; `COLOR_0` is already right.
- Place it: a hero tree or two per clearing or glade, not a stand of them, so they read as landmarks among `greyhaven-nature`'s and `greyhaven-trees`' trees; `roots-trunk-ring` at the feet of ordinary trees (the old ones have their own buttresses); `boulder-mossy` and `roots-over-stone` together, -X towards a tree, or the boulder alone; `roots-sprawl` across paths under canopy; stones, pebbles and branches in drifts at trunk feet and along paths; hart's-tongue in damp shade and on banks, polypody on logs, root tops and stones. Together with the forest-floor ferns and litter and the deadwood logs, that is the layered floor the showcase lacked.
