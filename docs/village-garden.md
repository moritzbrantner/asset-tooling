# Village garden

The garden and yard contents of a medieval village plot, for worldgen's settlements ([#1187](https://github.com/moritzbrantner/asset-tooling/issues/1187), worldgen#258), built to the [kit standard](kit-standard.md) in one rolling release, `village-garden` (`village-garden.kit.tar`). worldgen places the pieces top-down by rules, along a plot's edges and in its beds and orchard rows, so they are parts fitted to a plot, not compositions. It has the **boundaries** (fences, walls and their gates), the **fruit trees** the **yard props** (woodpile, chopping block, barrel, water butt, trough, handcart and haystack) and the **kitchen gardens** (dug and raised vegetable beds, and cabbage, leek, bean and herb rows that sway in the wind).

```sh
bun scripts/fetch-world-sources.ts --mtree-only          # the pinned MTree wheel, for the fruit trees
git lfs pull --include="assets/canonical/poly-haven.old-planks-02-diff-2k-jpg/**,assets/canonical/poly-haven.brown-mud-02-diff-2k-jpg/**,assets/canonical/poly-haven.broken-wall-di*/**,assets/canonical/quaternius.stylized-nature-megakit-standard.bark-normaltree*/**"
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-village-garden.ts [--textures full|half] --out <directory> [--only <key,...>]
```

[`scripts/build-village-garden.ts`](../scripts/build-village-garden.ts) builds the boundaries from [`adapters/blender/village_garden.py`](../adapters/blender/village_garden.py), the yard props from [`adapters/blender/village_yard.py`](../adapters/blender/village_yard.py) (with the garden recipe as its `garden` input), the beds and crops through [`scripts/village-beds.ts`](../scripts/village-beds.ts) from [`adapters/blender/village_beds.py`](../adapters/blender/village_beds.py) (also with the garden recipe as `garden`), and the fruit trees through [`scripts/village-orchard.ts`](../scripts/village-orchard.ts) from [`adapters/blender/village_orchard.py`](../adapters/blender/village_orchard.py), encodes every texture as KTX2 and packs the tar with `descriptor.json` (also the `village-garden-descriptor` attachment on the first piece), `lineage.json` and `export.ref.json`. `--only` builds a part of the kit (keys with or without the `village-garden.kit.` prefix). With `ASSET_TOOLING_GARDEN_REVIEW=<dir>` it also writes every level with PNG textures and the descriptor there for [the review](#review); with `ASSET_TOOLING_HIGH_TO_LOW_REVIEW=<dir>` each boundary's and yard prop's triptych. Use the [Blender wrapper](../scripts/blender-heavy.sh) on a shared GPU machine.

## Fitting boundaries to a plot

Metres, +Y up, right-handed. Every boundary piece runs along **+X from its pivot**, its origin, on the ground on the run's centre line; its show face (pales, nailed rails) faces +Z and its gate swings to −Z. The descriptor's `runs` states the rule and each piece's `run` the values a consumer fits by:

| `run` field | Meaning |
| --- | --- |
| `family`, `role` | `fence-rail`, `fence-wattle`, `fence-picket` or `wall-dry`; `segment`, `post`, `gate`, `end` or `corner` |
| `length` | pivot to pivot along +X: 2.4 m rail fence, 1.8 m hurdle, 2.0 m paling and wall; 0 for a post or a corner |
| `pivot` | `start` (x = 0 is where the piece starts) or `centre` (a corner pier, centred on its vertex) |
| `owns` | what stands on the pivot: a fence piece owns the post at x = 0 and none at x = length |
| `stretch` | `axis: "x"`, `min` and `max`: how far the piece may be scaled along +X. Segments take 0.7 to 1.4 (2 : 1, so every edge at least 0.7 segments long fits); posts, ends, corners and gates take 1 |
| `slope` | `mode: "shear"`: y' = y + grade · x, grade = rise over the placed length, up to `maxGrade` (0.45 fences, 0.3 walls); posts and pales stay plumb, rails and copes follow the ground. Every foot runs `bury` (0.3 m) below the ground. A steeper edge steps |
| `joint` | the turn a vertex takes: posts any turn up to 90°; a wall turns on a `corner` pier (up to 100°), its segments stopping `setback` (0.32 m) short of the vertex |
| `gate` | gates only: the clear `opening`, the `hinge` point and the `swing` side |
| `height`, `base`, `top` | the fence's height; the wall's height under its copes and its battered width at the ground and the top |

Fitting an edge of length E: n = max(1, ceil(E / (length · stretch.max))) segments, each stretched by s = E / (n · length); segment k starts at A + k · E / n, +X towards B. `fitRunEdge` in the build script is the reference; [`scripts/review-village-garden.py`](../scripts/review-village-garden.py) lays out its review plot by the same rule. A fence run ends with a `post` on its last vertex; a wall run ends with an `end` at each open end (placed over its own 0.45 m with +X pointing back into the wall) and takes a `corner` on every vertex it turns at. A gate replaces one segment's worth of an edge. Collision proxies are boxes in the piece's frame: scale them with the stretch and, on a shear, turn each about +Z by atan(grade).

## Pieces

Each key is `village-garden.kit.<family>.<role>` for the boundaries, `village-garden.kit.yard.<prop>` for the yard props and `village-garden.kit.<tree>[-2]` for the trees.

| Piece | What it is | Triangles (LOD0 → last level) |
| --- | --- | --- |
| `fence-rail.segment` | a riven oak post with two split rails mortised through it, sagging a little and tapered at their ends | 178 → 88 → 44 |
| `fence-rail.post` | the post alone, its top cut to shed rain | 46 |
| `fence-rail.gate` | a ledged and braced field gate (heel and head stiles, four bars, a brace rising from the heel's foot) on strap hinges | 226 → 112 → 48 (coarse) |
| `fence-wattle.segment` | a woven hazel hurdle: nine sails, the rods woven in and out in alternating bands, lashed to a stake | 766 → 382 → 52 (coarse) |
| `fence-wattle.post` | a round hazel stake | 46 |
| `fence-wattle.gate` | a small hurdle hung on a stake | 524 → 262 → 40 (coarse) |
| `fence-picket.segment` | a paling: cleft oak pales of uneven width and height on two triangular arris rails, a post at the pivot | 408 → 204 → 60 (coarse) |
| `fence-picket.post` | the post alone | 46 |
| `fence-picket.gate` | a ledged and braced paled wicket on strap hinges | 262 → 130 → 44 (coarse) |
| `wall-dry.segment` | a free-standing dry-stone wall battered about 1 in 8 on both faces, under upright cope stones ("cock and hen") | 754 → 377 → 188 → 74 |
| `wall-dry.end` | a wall head: the last 0.45 m with a battered end face | 234 → 116 → 58 |
| `wall-dry.corner` | a squared pier under two cap stones, for a vertex the run turns at | 470 → 234 → 117 → 46 |
| `wall-dry.gate` | a gateway: two piers taller than the wall under cap stones, and a five-bar oak gate | 800 → 400 → 197 → 90 (coarse) |
| `apple`, `apple-young` | a mature standard apple (a short stem, four spreading scaffolds, a broad crown) and a young one | 4,974 → 2,358 → 306 → impostor; young 2,517 → 1,072 → 166 → impostor |
| `pear`, `pear-young` | a tall pear with a narrow, pyramidal crown and dark blocky bark, and a young one | 4,960 → 1,826 → 315 → impostor; young 2,524 → 967 → 169 → impostor |
| `plum`, `plum-young` | a small, rounded plum with dark lenticelled bark, and a young one | 4,662 → 1,550 → 286 → impostor; young 2,358 → 919 → 159 → impostor |

### Boundaries: high to low

Every boundary piece is built [high to low](high-to-low.md) through `src/high-to-low.ts`. The recipe builds each piece twice from the same seeded keys:

- **level 0**: the game mesh. Members are swept along their axes with uneven riven sections, the hurdle's rods are woven bands, and the wall's faces are a grid displaced by the scan's relief;
- **`source`**: the detailed source. It has worn arrises, wandering checks and splits along the grain, individual hurdle rods woven round the sails, and the wall's faces on a 1.5 cm grid.

The build then runs three steps:

1. `mesh.high-to-low.source@1` adds timber or stone detail to the source (amplitude 4 or 8 mm).
2. `bake@1` bakes the source onto level 0 in object space on `TEXCOORD_1` at about 1 cm per texel (0.7 to 1.3 cm; 1.8 cm on the stake, at the 64 px map floor).
3. `simplify@1` collapses lod1 to lod3 from the baked LOD0, keeping both UV sets, so every level reads the one bake.

The baked levels draw with `<atlas>.<piece>`, where the atlas is `village-garden-timber` and/or `village-garden-stone`: base colour times `COLOR_0` on `TEXCOORD_0`, and the bake's normal and occlusion on `TEXCOORD_1` (`extras.normalMapSpace: "object"`, no tangents). `COLOR_0` carries the weathering: a damp, greening foot, drier tops and each member's own shade.

**Levels** ([kit LOD policy](levels-of-detail.md#kit-lod-policy)). Each level has at most half the triangles of the one before. Its silhouette is measured at each switch, and its distances (60, 180 and 400 m for a piece up to 1 m across) scale with the piece's size.

- The collapsed levels come first while each keeps its silhouette.
- Once a collapse would lose thin members, the recipe's own **coarse level** ends the chain on the plain atlas material, as greyhaven-masonry's far levels do:
  - straight members with the section's mean width (Cauchy: perimeter / π);
  - boards, pales and hurdle sails as double-sided planes;
  - the copes as one ridge and a wall face as one quad.
- `highToLow.levels` names the baked ones.
- Pieces whose chain passes carry `lodChain`.
- The five pieces of thin members (the post-and-rail gate, the hurdle and its gate, the paling and its wicket) carry `lodChainExemption` instead. At their far switch, 24 px across, each bar, pale or sail is under a pixel wide, and their last level measures IoU 0.75 to 0.86 against LOD0, under the policy's 0.9 floor for solid pieces; a collapse of LOD0 measures no better. Their levels keep the policy's shares and halving, and every level but the last passes.

### Fruit trees: MTree

The fruit trees are grown with MTree (Modular Tree 5.6.0), the golden standard for tree kits, through `greyhaven_trees.py`'s grown form, which `village_orchard.py` declares as its input `trees`. That form supplies the pinned MTree skeleton and manifold bark, the folded leaf sprays, the crown's light, `_WIND`, the root flare and the levels, unchanged.

The orchard recipe adds three things:

- **The species' leaves.** MTree's leaf-shape generator makes each blade: the apple's ovate, serrate leaf, the pear's broad, finely crenate one and the plum's narrow, crenate one. They are painted into twig clusters at their true size.
- **Summer fruit.** Cut-out fruit cards hang on the outside of the crown, mostly in its lower two thirds: red-flushed and green apples, pears tapering to their stalks, small dark plums. `COLOR_0` colours them, as it does the leaves.
- **The kit's material names.** `Village_Garden_Bark` is the trees' bark atlas, on the Quaternius CC0 bark cell. `Village_Garden_Leaves` is the orchard's twig and fruit atlas, and `Village_Garden_Impostor` the impostor.

The species are data: [`assets/recipes/village-orchard.json`](../assets/recipes/village-orchard.json) holds the greyhaven-trees manifest's grown form with the orchard's six pieces, two individuals each. Each tree's descriptor entry carries:

- `kind` and `age`;
- `growth` (MTree, its wheel and adapter hashes, the seed);
- `crown` (render-engine#342);
- `collisionMesh` (a convex prism round the trunk; the crown is walk-through);
- `fruit`, `lods` and `impostor`.

Every vertex of every level carries `_WIND` (VEC4 normalized bytes): x the branch weight, y the flutter on leaf and fruit cards, z the limb's phase. LOD0 ends at 60 m and lod1 at 180 m, and the octahedral impostor takes over from lod2 at 320 m.

### Yard props

The yard props are built the same way as the boundaries: a full-detail source baked into a game level and reduced high to low, all in the garden's timber atlas. Each one is placed whole by a rule. Its origin is on the ground under the piece's centre, and its front faces +Z. Its descriptor entry gives `placement` (`origin`, `rule`, `front` and `sink`, how far its feet go below the ground), and `collisionProxies` (tag `solid`) box its body, so the trough and the cart block movement as #1187 asks. The woodpile and the handcart end on the recipe's coarse level with a `lodChainExemption`, like the thin fences: a ragged block for the rick (IoU 0.86 at its switch) and a box on two solid wheels for the cart (0.74), where the gaps between logs and the spokes are under a pixel wide. The woodpile is placed differently: it also has a `run` (1.6 m from its pivot along +X, stretch 0.75 to 1.5), so worldgen can stretch it along a back wall by the boundaries' fitting rule.

| Piece | What it is | Placement rule | Triangles (LOD0 → last level) |
| --- | --- | --- | --- |
| `yard.woodpile` | split logs stacked in a rick between two stakes, end grain out | against a house's back wall, stretched to the wall's free length | 974 → 486 → 62 (coarse) |
| `yard.chopping-block` | a sawn round of oak, an axe struck into its top | in a yard near the woodpile | 100 → 50 |
| `yard.barrel` | a coopered barrel, its staves bulged, under four iron hoops | by a house or in a yard | 292 → 146 → 73 → 28 |
| `yard.water-butt` | a taller open butt under three hoops, water a little below its rim | under a house's eaves, by a corner | 354 → 177 → 88 → 34 |
| `yard.trough` | a log hollowed into a trough on two sleepers, water in it | by a yard's or a pasture's gate, its long side along the fence | 66 → 31 |
| `yard.handcart` | a two-wheeled handcart, the bed boarded with low sides | in a yard's corner, the shafts (+X) resting on the ground | 492 → 62 (coarse) |
| `yard.haystack` | a settled beehive stack of combed hay round its stack pole, greyed on top and down its weather side | in a farm yard or a paddock's corner, clear of the house | 259 → 129 → 63 |

`settlement-props` already builds a cart, barrel, firewood stack and troughs for Greyhaven's market and village dressing. Those props are single meshes made with the outpost's builder and materials, with no LOD chain or high-to-low bake. Using them here would mean porting each one into the garden's recipe and atlas anyway, so the garden builds its own props with the same pipeline as its boundaries. The garden's **haystack** replaces `settlement-props`' (5,303 triangles, one level) in a plot: 259 triangles with a halving chain.

The haystack's thatch is the timber atlas's `straw` cell (256 × 128 px for 0.5 × 0.25 m of combed stems, painted by the recipe, no photograph), cut from the iron cell's lower half. The cell tiles seamlessly, so the stack lays it face to face with its stems continuous, and its broad light and dark streaks and grey weathering are vertex tint. The source's grid is the game level's times ten, so both lay the cell over the same tiles, and the bake carries the source's shallow grooves, tiers and clumps onto the game mesh. Its chain ends at lod2 (63 triangles, under the policy's 64), because the 10 % collapse loses the crown's silhouette.

### Kitchen gardens

The beds are ground pieces worldgen stretches to a plot's bed; the crops are rows it scatters on their soil. Every piece's origin is on the ground under its centre, +X along its rows, and its entry gives `placement` (`origin`, `rule`, `front`, `sink`).

| Piece | What it is | Triangles (default → lod1) | Collision |
| --- | --- | --- | --- |
| `bed.dug` | tilled loam mounded in three ridges along +X, its edges falling to the path; 2.0 × 1.0 m | 400 → 64 | none (walked on) |
| `bed.raised` | the same soil inside two oak boards (0.28 m) with corner posts | 376 → 76 | a box for each side |
| `crop.cabbage` | three cabbages in a row, each a firm head in cupped outer leaves | 276 → 102 | none |
| `crop.leek` | seven leeks, their blades fanned flat across the row, white at the foot | 112 → 28 | none |
| `crop.beans` | runner beans up three hazel poles (2 m), leaves and a few white flowers | 84 → 42 | none |
| `crop.herbs` | a low clump of herb sprigs, parsley green with a greyer sage among them | 24 → 10 | none |

- **Beds** carry `stretch` (X 0.6 to 1.8, Z 0.7 to 1.4, scaled independently to the plot's bed; the soil's height stays) and `soil` (`top`, the soil's height, and `inset`, the band at the edge crops keep out of). They keep their reduced level past 60 m, by the general rule.
- **Crops** are walk-through card scatter under the kit standard's scatter exception: `default` to 40 m, `lod1` to 60 m, `maxDistance: 60`, `collision: "none"`. Each carries `row` (its `length`, the `spacing` between plants and the `width` between rows) so worldgen can lay rows along a bed's +X on its soil. Every vertex carries `_WIND` (normalized UNSIGNED_BYTE VEC4, as the trees': x the bend weight, 0 at the foot rising to the tips, y the leaf flutter, 1 on leaves and 0 on heads and poles, z a phase per plant, w 0); the recipe writes it as floats and `packWind` in `village-beds.ts` packs it. A cabbage's head and a bean's pole barely move; leaves move most.
- **Materials**: the soil is Poly Haven's Brown Mud 02, regraded to dug loam and tiled once a metre (`village-garden-soil`); the crops share one painted cut-out atlas (`village-garden-crops`: a cabbage leaf, a cabbage head, a leek blade, a runner bean's vine and a herb sprig), double-sided, tinted by `COLOR_0`. Poles and boards use the timber atlas's plain material.

## Materials and provenance

| Material | Textures | Sources (all CC0, catalogued) |
| --- | --- | --- |
| `village-garden-timber` | 1024 px atlas: three weathered oak boards, hazel bark, woven hazel rods, end grain, iron | Poly Haven `old_planks_02` (`poly-haven.old-planks-02-diff-2k-jpg`): each oak cell is one board, regraded to silvered oak; the other cells are painted |
| `village-garden-stone` | 2048 px atlas: a rubble face with its joints darkened into the voids of dry stone; copes' and caps' stone with and without lichen | Poly Haven `broken_wall` (`poly-haven.broken-wall-diff-2k-jpg`, `-disp-2k-jpg`): its colour regraded to Greyhaven's grey rock, its height map the faces' relief |
| `Village_Garden_Bark` | greyhaven-trees' bark atlas | Quaternius Stylized Nature MegaKit `Bark_NormalTree` and its normal map |
| `Village_Garden_Leaves` | the orchard's twig and fruit atlas, cut-out | generated (MTree's leaf shapes) |
| `village-garden-soil` | 512 px tiling soil | Poly Haven `brown_mud_02` (`poly-haven.brown-mud-02-diff-2k-jpg`), regraded to dug loam |
| `village-garden-crops` | 1024 px cut-out atlas of crop leaves | painted by `village_beds.py` |

The descriptor's `sources` and `lineage.json` name every source with its licence.

Without the yard props the kit costs 19 materials (the two atlases, a high-to-low material per boundary, bark, leaves and the impostors), 20.0 MB of texture memory and a 13.3 MB download, with at most 4,989 triangles and two draw calls an entry. The six yard props add a high-to-low material each, at most 2.8 MB of texture memory and 1.3 MB of download, the haystack one more, with 2.1 MB and 0.5 MB, and the beds and crops two (soil and crops), with 3.1 MB and 0.7 MB (`budget` in [`releases/village-garden.json`](../releases/village-garden.json)). A fence segment draws once; a wall gateway twice (stone and timber).

## Review

[`scripts/review-village-garden.py`](../scripts/review-village-garden.py) renders the review images from the build's review directory.

- **`plot`**, at the Greyhaven game camera. A cottage plot on sloping, uneven ground: a paling with its wicket in front, a dry-stone wall with a gateway up one side and along the back, hurdles on the other side, a post-and-rail fence beyond, and an orchard inside. Every run is fitted and sheared by the descriptor's rule.
- **`close`** and **`close-wattle`**, at eye level.
- **`pieces`**: every boundary piece on its own.
- **`orchard`**: every fruit tree.

```sh
ASSET_TOOLING_GARDEN_REVIEW=<review> ASSET_TOOLING_BLENDER=<blender> bun scripts/build-village-garden.ts --out <directory>
<blender> -b --factory-startup -P scripts/review-village-garden.py -- --glbs <review> --out <images>
```

The images of this release are in [`review/village-garden/`](../review/village-garden/):

- `game.jpg`, `plot.jpg`, `close.jpg`, `close-wattle.jpg`, `pieces.jpg` and `orchard.jpg`;
- `triptych-*.jpg`: the high-to-low triptych of the wall, the hurdle and the paling;
- `yard.jpg`: the seven yard props in a row (LOD0, without the object-space maps Blender's importer cannot show), and `triptych-yard-handcart.jpg`, `triptych-yard-woodpile.jpg`, `triptych-yard-barrel.jpg`, `triptych-yard-haystack.jpg`: their high-to-low triptychs. At the game camera the maps bring the colour difference against the source down from 18 to 7 (handcart), 19 to 8 (woodpile), 9 to 4 (barrel) and 12 to 9 (haystack), at silhouette IoU 0.95, 0.99, 0.99 and 0.97;
- `beds-game.jpg`, `beds-close.jpg`: a raised bed of cabbages, a dug bed of leeks with a row of runner beans, and herbs, at about the game camera (12 m, 0.42 rad pitch) and close up;
- `reference.jpg`: renders beside Wikimedia Commons photographs (public domain or CC0): "Dry stone wall Malham 05", "Willow wattle barrier", "Tree with red apples in Barkedal 1" and "Purple plum tree".

![The plot at the game camera](../review/village-garden/game.jpg)

## Tests

`bun test test/blender/village-garden/village-garden.test.ts` checks the run rule's fit and the orchard manifest without Blender. With `BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender>` it also builds every boundary, yard prop, bed and crop and, where the pinned MTree wheel is present, one fruit tree. It checks:

- the bundle verifies, with KTX2 textures only;
- each piece's `run` fields, and that it stands from its pivot along +X and reaches `bury` below the ground;
- solid collision proxies on every boundary and yard prop, and each prop's placement, seat on the ground and centring;
- each bed's stretch, soil and collision, and each crop's scatter fields, two halving levels, cut-out cards and packed `_WIND`, still at the foot;
- triangle budgets, halving LOD chains and object-space bakes on `TEXCOORD_1`;
- the trees' `_WIND`, crowns, trunk collision and impostors;
- the cost limit in [`releases/village-garden.json`](../releases/village-garden.json).

Hosted CI's Blender job fetches the MTree wheel only for the `greyhaven-trees` suite, so there the fruit trees are skipped with a message; run the suite locally with the wheel. The release build fetches it for `village-garden` too (`.github/actions/build-release`).

## Not yet

- **More crops and seasons**: onions, peas, lettuce and the like, and a bare winter bed, are more cells in the crop atlas and more entries in `village_beds.py`'s `crop`.
- **The hurdle's bake**: in its eye-level triptych the object-space bake picks out the rods but leaves near-black patches in the crevices between them (the colour difference against the source stays about 22). A source whose rods close the gaps, or occlusion taken from the bands alone, should clear them.
- **Wall segments that do not repeat**: every 2 m segment shows the same stretch of the scan. A consumer can mirror a segment about its centre line (front and back faces differ).
- **The far level of thin fences** (owner question): the policy's 0.9 silhouette floor at 24 px cannot be met by any reduced level of a fence of sub-pixel members. Either the floor takes a thin-member class, or these pieces end in a picture-plane impostor (`mesh.impostor.octahedral@1`) instead of the coarse level.
