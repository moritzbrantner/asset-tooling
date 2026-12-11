# Greyhaven trees

Eight broadleaf trees of Greyhaven's woods for mmorpg ([#568](https://github.com/moritzbrantner/asset-tooling/issues/568)), three individuals of each ([#987](https://github.com/moritzbrantner/asset-tooling/issues/987)), built to the [kit standard](kit-standard.md): the Vale woods, Wolfrun Woods, the farmland's field edges and the wetland shores. They are one habitat, temperate European broadleaf forest. Since [#1015](https://github.com/moritzbrantner/asset-tooling/issues/1015) every crown is grown: branches by space colonization inside the species' crown envelope, carrying twig-cluster cards at true leaf size, with no opaque core, so the sky shows through each crown and its branches show inside it. It is a reproducible Blender recipe, [`adapters/blender/greyhaven_trees.py`](../adapters/blender/greyhaven_trees.py), in one rolling release, `greyhaven-trees` (`greyhaven-trees.kit.tar`). No game places it yet; placement belongs to the game (mmorpg#683).

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-greyhaven-trees.ts [--textures full|half] --out <directory>
```

[`scripts/build-greyhaven-trees.ts`](../scripts/build-greyhaven-trees.ts) runs the recipe once per piece, individual and level (54 runs for the grown and bare trees). For each individual of a simulated tree (the oak and beech, [#1039](#grown-not-assembled)) it runs the fused wood, its collapse, the game stage, the bake and three levels (36 steps; about 35 minutes for the whole kit on a busy 16-core machine). It imports each GLB through `scene.import.gltf@2`, encodes both atlases to KTX2 and packs the tar with `lineage.json`, `descriptor.json` and `export.ref.json`. It needs the hydrated Quaternius bark and its normal map (`git lfs pull --include="assets/canonical/quaternius.stylized-nature-megakit-standard.bark-normaltree-png/**,assets/canonical/quaternius.stylized-nature-megakit-standard.bark-normaltree-normal-png/**"`) and KTX-Software's `ktx` CLI, but no network or GPU. Snap Blender reads and writes only under `$HOME`, so set `TMPDIR` there. Two builds give identical tars.

### Build only the seasonally grown trees

`--simulated-only` builds the species whose recipe form is `simulated` (currently oak and beech), including all three individuals and their four distance variants. The partial bundle uses the ordinary model keys, descriptor, materials and tar format.

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-greyhaven-trees.ts --simulated-only --out <directory>
```

Add `--include-piece <piece>` with `--simulated-only` to build an additional piece alongside the simulated species. Repeat the flag to add more pieces. All individuals and distance variants are included, and the kit uses its usual piece order. For example, `--simulated-only --include-piece alder` builds oak, beech and alder.

Use `--growth-settings <JSON>` with `--simulated-only` to adjust the simulated species' recipes. For example, `{"seedOffset":17,"branchAngleMultiplier":0.9}` adds 17 to each simulated species' first seed and multiplies each branching angle by 0.9. The individuals retain their seed spacing and the oak and beech keep their own branching angles. Defaults are 0 and 1. The adjusted seeds and angles must fit the manifest ranges, including 5–90° for branching angle. Included pieces with a different recipe form use their authored values.

The output includes the resolved `recipe.json` and the ordered `recipe.pieces` list in `lineage.json`. To replay the oak, beech and alder example, pass `--simulated-only --include-piece alder --recipe <directory>/recipe.json`, using the same source files, texture mode and Blender version. The lineage records the recipe file hashes. For other selections, pass the extra pieces from `recipe.pieces`. The saved manifest already contains any growth settings that were applied.

### Shape a grown tree in Blender

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/author-greyhaven-tree.ts --piece oak --out dist/greyhaven-oak.blend --glb dist/greyhaven-oak.glb
```

Open the packed `.blend` in Blender 5.3 and select the tree. In the **Greyhaven tree** modifier, adjust wood and twig thickness, spline smoothing and sweep resolution under **Branch shape**. Under **Foliage shape**, adjust cluster spread, density and droop around the original buds. Use **Spread variation** and **Droop variation** to break up uniform foliage shapes. Each cluster retains its own seeded variation across edits. In the Geometry Nodes workspace, open **Tree · Wood and twigs** and **Greyhaven · Leaf Clusters** to edit the operations or append them as node group assets in another file. The **Grown curves and bud attachments** collection contains the input geometry. Reveal those objects in the Outliner to inspect them.

Use **Crown shape** to lean the crown in local X and Y or narrow and widen its outline. **Crown starts at** marks the fraction of the tree height where the edit begins. Below that level the trunk and roots hold their positions. The **Tree · Crown shape** group applies the same height-dependent deformation to the assembled wood and foliage. For example, `{"Crown starts at":0.13,"Crown shift X":2.7,"Crown width":0.9}` gives the oak an asymmetric crown above the foot of the trunk. Crown shifts are in metres.

Use `--piece oak|beech`, `--individual 1|2|3` and an optional `--recipe <directory>/recipe.json` to choose the growth inputs. To replay modifier values, supply `--settings <modifier.json>` with socket names and values, for example `{"Twig thickness":0.55,"Foliage density":0.72,"Leaf droop":0.23}`. Angles in this JSON are radians. The file's **Greyhaven tree recipe.json** text records the initial growth and modifier values. Later edits are saved in the modifier with the Blender project.

The authoring mesh uses separate swept branches that overlap at forks. Its optional GLB is the evaluated high-resolution review mesh.

To build a game-kit candidate from the crown settings, select the tree and save its Blender project. Export the current four **Crown shape** controls to a growth settings file, then pass that file to the kit build.

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/author-greyhaven-tree.ts --export-crown dist/greyhaven-oak.blend --out dist/oak-growth.json
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-greyhaven-trees.ts --simulated-only --growth-settings dist/oak-growth.json --out dist/trees
```

The exported file is keyed by species. For the ridge oak, it contains:

```json
{"crownShape":{"oak":{"Crown starts at":0.13,"Crown shift X":2.7,"Crown shift Y":0.7,"Crown width":0.9}}}
```

The kit evaluates the same Blender node group on grown axes and buds before building fused wood, bark maps, foliage, collision and distance variants. The live preview deforms the assembled mesh, so the regenerated wood and foliage can vary in detail. Replay the exported `recipe.json` to rebuild the candidate.

Use `--export-foliage` to save the five **Foliage shape** controls from the selected tree in a saved Blender project.

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/author-greyhaven-tree.ts --export-foliage dist/greyhaven-oak.blend --out dist/oak-foliage.json
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-greyhaven-trees.ts --simulated-only --growth-settings dist/oak-foliage.json --out dist/trees
```

The `foliageShape` object accepts separate settings for oak and beech. Its angle values are radians. The game-kit build requires at least 0.25 foliage density so the distant crown has foliage to represent. The Geometry Nodes operation scales and tilts each retained cluster around the same bud. At any density, retained clusters keep their seeded spread and tilt. The kit recalculates light through the edited crown and rebuilds its foliage and distant hull. The fused wood source, simplification and normal bake can be reused when the growth and crown shape inputs match.

Branch thickness, branch smoothing and tube resolution remain controls for Blender's live review mesh.

## Pieces

Metres, +Y up, right-handed. The origin is the trunk's foot on the ground; the root flare runs 0.3 m below it, so a tree stays rooted on uneven ground. Each key is `greyhaven-trees.kit.<piece>`. The game scales and turns each placement.

| Piece | Widest side × height (m) | Shape | Bark | Triangles (LOD0 / lod1 / lod2) | Budget (LOD0) |
| --- | --- | --- | --- | --- | --- |
| `oak` | 11.9 × 12.3 | grown 38 seasons ([#1039](#grown-not-assembled)): a short trunk on buttress roots dividing into heavy limbs that arch out under a dense, lobed crown | dark furrowed, deepening with age | 8,561 / 2,857 / 551 | 9,000 |
| `oak-young` | 6.3 × 7.0 | a few crooked limbs, a small round crown | brown furrowed | 3,183 / 800 / 206 | 4,200 |
| `beech` | 9.3 × 16.3 | grown 38 seasons ([#1039](#grown-not-assembled)): a tall, clean grey bole from shed lower branches, steep limbs into a high, open crown in flat sprays | smooth grey, faint rings and eye scars | 8,226 / 2,156 / 416 | 9,000 |
| `beech-young` | 6.2 × 8.0 | a leader with side branches, leafy almost to the ground | smooth grey | 3,081 / 749 / 212 | 4,200 |
| `birch` | 5.5 × 13.0 | slender leader, a narrow, airy crown with drooping shoots | white with dark lenticels and black patches; dark twigs | 5,376 / 1,444 / 287 | 6,000 |
| `alder` | 6.3 × 11.0 | straight leader to the top, a dark, narrowing crown (wetland shores) | dark grey furrowed | 5,547 / 1,493 / 278 | 6,500 |
| `dead-oak` | 7.9 × 8.1 | a bare snag: thick trunk, limbs snapped off short with jagged ends | bleached grey furrowed | 726 / 222 / 82 | 1,000 |
| `sapling` | 1.9 × 2.6 | a whip with a few side shoots | brown smooth | 661 / 133 / 59 | 800 |

The counts and sizes are those of each piece's first individual in the current build (the oak's and beech's since #1039); the descriptor has every individual's exact values, and the budget is `TREE_TRIANGLES` in the build script, which the kit's test checks for all three individuals.

**What a crown costs** ([#1020](https://github.com/moritzbrantner/asset-tooling/issues/1020)). A crown without an opaque core lets what stands behind it be drawn through its gaps, and every card is shaded over its whole outline, leaves or not; in render-engine's vegetation benchmark (after mode) #1015's first grown crowns cost up to 0.7 ms more per frame than the cored ones had. So a crown is now built to draw as few fragments as it can for the foliage it shows: a coarser skeleton meshed nearly to its tips, denser twig cells, each card cut to its cluster's hexagon, larger cards inside the crown, the darkest cards dropped and the rest drawn outermost first, and a lighter `lod1`. In that benchmark (RTX 3060 Ti, 1920 × 1080, the fastest of three alternated runs) the crowns now cost 0.15 ms more per frame than the cored ones in its `close` pose, 0.25 ms in `elevated` and 0.54 ms in `meadow` (#1015's first grown crowns: 0.31, 0.49 and 0.72 ms). In `meadow`, crowns with no cards at all already cost 0.25 ms more: the conifers behind its oak are drawn through the crown where the core used to hide them. Triangles stay within #1015's budgets (`TREE_TRIANGLES`): about 7 to 8.5k on the oak and beech, 5.2 to 5.8k on the birch and alder, about 3k on the young trees; `lod1` is about a quarter of full detail and `lod2` a few hundred triangles.


**How a tree grows.** (The oak and beech grow season by season since #1039: see [Grown, not assembled](#grown-not-assembled). This paragraph is the other grown crowns'.) Each piece's `grow.*` parameters (over the family defaults, in the [manifest](#species-as-data)) set its crown envelope: a profile of revolution from the crown's base to its top (the oak a broad low dome, the beech a tall dome, the birch a narrow egg, the alder a cone narrowing from near the ground, the young trees and the sapling smaller domes), with seeded lobes so no two individuals share an outline. The trunk (and, for a decurrent oak or beech, the first limbs, grown part of their length from the `limbs` level) is the scaffold. Attractors scattered in the envelope, denser near its surface where the light is, then pull the nearest branch tips within reach one step at a time (space colonization, Runions et al. 2007), each step a blend of their pull, the branch's own direction (apical dominance) and a tropism (up, or down for the birch's drooping shoots), until the attractors are spent. Radii follow the pipe model: every shoot's end has the species' tip radius, and a parent's radius to the power 2.3 is the sum of its children's, mapped so the trunk's foot has the species' radius. The skeleton is coarse (about 900 attractors and 0.6 m steps on a full-size tree, #1020), so every branch can be a bark tube nearly to its tip, thin ones with three or four sides and few rings (their smooth normals and render-engine's bark detail normals make up for the facets), and no twig cluster floats; the shoots below the species' `foliage` radius carry the cards. A birch's branches below 3.5 cm take a dark bark (`twigBark`) instead of its white.

**Foliage.** The leaf atlas holds two twig clusters per leaf kind, painted in the recipe: a stem with side twigs and three twiglets on each, carrying the leaves at their true size on a 0.7 m cell (lobed oak leaves about 10 cm, oval beech 8.5 cm, small toothed birch 5.5 cm, round alder 8.5 cm; bunched at the twig ends on the oak, alternate along them on the others), dense enough that leaves cover about half of each cell (#1020), each leaf shaded by its tilt, a fold along its midrib and its veins, with soft shadows from the leaves over it and a darker heart. Each card is cut to its cell's outline (`twig_outline`: the hexagon of half-planes hugging everything the cell paints, so about a third fewer fragments than the square cell and nothing it shows lost), starts on its shoot's last step and lies mostly along the crown's surface, facing out (`outward` of its axis still points outwards), rolled a little: from outside and from below a card is seen nearly face-on. Cards are 0.45–0.95 m across (0.32–0.48 m on the sapling) at the crown's surface and up to 60 % larger towards its heart (`inner`); a shoot's end carries more cards than its length, and a seeded low-frequency field over the crown (`clumping`, `clumpSize`) gathers them into leaf masses with open gaps between them. The darkest 12 % of a crown's cards, where the occlusion rays also find them under half lit, are dropped (`cull`, `cull_hidden`): they lie behind the crown's other cards from every side. The rest are drawn outermost first, so the depth test can drop what lies behind them. Around and between the leaves the atlas has alpha 0.35, below the cut-out's 0.5: it never shows up close, but keeps a cluster whole in the far mips, where averaging would otherwise drop sparse leaves under the cut-out and a crown would dissolve with distance.


**Crown shading.** The sunlit colours are fresh summer greens, the sunlit tops at a red-to-green of about 0.75 with a little blue, not olive (#1020). A card's normals are the crown envelope's normal at each corner (an ellipsoid fitted to the envelope), bent 45 % towards its own twig cluster's outside, so the crown shades as one volume with a lit and a shaded side while each cluster keeps a little relief. `COLOR_0` holds each corner's light: 12 rays per corner into the open hemisphere around that normal, through the cards (each passing 45 % on) and the bark, so a corner deep in the crown or under other clusters is darker; it sets where the corner sits between the species' shade and sun colours (from 15 % in no light to 77 % in full light, a little lighter at the top of the crown), so render-engine's lighting and translucency still have headroom. Undersides are not darkened beyond that, so a crown seen from below does not read black; render-engine's foliage translucency lights them from behind. Each twig cluster (the shoot it grows on) gets its own small hue shift and a value between 0.84 and 1.12. Bark is darker deep in the crown.

**Crown volume** ([#1023](https://github.com/moritzbrantner/asset-tooling/issues/1023); the owner: "the trees also need to take care of the volume"). On top of that, a corner loses up to 60 % of its light with its depth in the crown (the envelope's, 0 at its surface and 1 at its heart), the outermost clusters are a little warmer and lighter (their hue turned towards yellow, value up 12 %) and the heart cooler and darker (towards blue, value down up to 22 %), so a crown reads as a lit shell round a shaded core from any side (`CROWN_VOLUME`). The bark respects the crown too: rays from every bark vertex through the full-detail crown's cards and branches, and down to the ground, darken limbs inside the crown, the trunk under it and its foot (`shade_bark`; every level is shaded against the same full-detail crown, so levels match). The leaves' normal maps only bend the cards' normals, which stay the crown's, so the crown keeps its lit and its shaded side. Each tree's descriptor entry declares its crown as `crown`: the axis-aligned ellipsoid round its full-detail cards (2nd to 98th percentile on each axis), `center` and `radii` in metres in the piece's frame, for render-engine's runtime crown-volume shading (render-engine#342); the snag has none. The share of the crown's body the sky shows through from the side, through every card's alpha and the bark, is in each piece's observations as `skyThrough` (`lineage.json`): 0.15 for the oak, 0.14 for the beech, 0.12 for the birch, 0.16 for the alder, 0.07 for the young oak, 0.16 for the young beech and 0.11 for the sapling (0.05 to 0.33 over every individual); the old crowns' cores let none through.

**Individuals.** Every piece has three individuals (the manifest's `individuals`): the first under the piece's key, the others, `<key>-2` and `<key>-3`, from their own seed (the species' plus 7919 per individual, the `seedStep` setting) with the height scaled by 0.86 to 1.12, the trunk's lean by 0.6 to 1.4, the scaffold limbs' count moved by at most one and the crown's width by 0.86 to 1.14 (the `variation.*` settings); the seed also moves the envelope's lobes and every attractor. So they keep the species' character and budget but not its silhouette: the oaks stand 12.0, 10.5 and 13.2 m and spread 17.7, 15.1 and 21.8 m, the beeches stand 16.0, 16.6 and 17.8 m, the birches 13.0, 12.2 and 14.5 m. Every trunk's buried foot ring lies flat 0.3 m below the origin, whatever its lean. Mix them in a wood, and turn and scale each placement. The descriptor gives each asset its `kind` (the species) and `individual`.

**Wind.** Every vertex of every level carries the custom attribute `_WIND` (VEC4, normalized UNSIGNED_BYTE), the wind's hierarchy for render-engine's `WindWeights::Attribute`, so `COLOR_0` keeps the tint: x the branch weight, y the leaf flutter (1 on leaf cards, 0 else), z a phase in 0..1, w 0. The weight is 0 on the trunk (rising to 0.05 at its top, 0.2 at a leader's), and along every branch it rises from its parent's weight where it forks, as the branch thins (by radius, in log space), to 1 at every shoot's end. Each limb (a branch off the trunk) has its own phase, shared by its twigs, so a limb moves as one. A card takes its shoot's weight, raised to at least 0.4 so leaves always move, and phase on all four corners, so it moves as one; `lod2` hulls take the nearest shoot's. Blender exports the attribute as a float VEC4; the recipe repacks its own GLB (`pack_wind`) to a quarter of that. The trunk itself sways from its height above the origin, as the engine's main bend does for every plant.

**How the species read apart.** Silhouette first: the oak is wider than it is tall on a short trunk with a few big spreading limbs, the beech is the tallest with a long bare bole and steep limbs, the birch is a narrow, airy column on a white stem with dark twigs, and the alder is a dark cone on a straight leader. Bark second: four bark looks on three atlas cells. Leaf colour and shape last: yellow-green small birch leaves, fresh oval beech, olive lobed oak, dark round alder.

**Levels of detail.** `lod1` and `lod2` are variants in the same frame, in the format of the [nature bundle](greyhaven-nature-bundle.md#levels-of-detail), and `lod2` has no cards. `lod1` keeps about 30 % of the cards, the open ones more likely (a far crown is seen by its outside), grown to cover 60 % of full detail's card area, and the bark down to 4.5 cm (the trunk and leader whole) with half the sides and rings (`GROWN_LOD1_CARDS`, the manifest's `lod1.*` settings). `lod2` replaces the cards with one opaque clump hull ([`nature_lod.py`](../adapters/blender/nature_lod.py)'s hull, over a metaball core of the 60 largest twig clusters), coloured from the cards and the species' shade, and keeps only the trunk and limbs down to 12 cm, minus what the hull hides. The dead oak only thins its bark (`BARE_LODS`). Each level has at most half the triangles of the one before. Full detail ends at 90 m and `lod1` at 300 m for every piece, measured at the descriptor's 60° reference field of view: `greyhaven-nature`'s tree distances, and past the kit standard's 60 m and 180 m floors. `lod2` ends at 450 m, where every piece's [octahedral impostor](impostors.md) takes over (#1060, variant `impostor`, baked from full detail with the species' `impostor.*`). The descriptor (the `greyhaven-trees-descriptor` attachment on the first piece) has `lodSelection`, `impostorRule`, and each piece's `lods` and `impostor` (its layout).


**Relief** ([#1023](https://github.com/moritzbrantner/asset-tooling/issues/1023)). Both materials carry a tangent-space normal map (glTF's `normalTexture`) in their atlas's own layout, gutters included, so a twig cluster no longer shades as one flat sheet and the bark has relief of its own:

- **Bark.** The furrowed cell's map is the catalogued Quaternius `Bark_NormalTree_Normal`, baked from the same sculpt as the colour, so its plates and furrows match the colour texel for texel. It is in DirectX's convention (measured against the colour's furrows), so the recipe flips its green to glTF's, and doubles its slopes. The beech and birch cells' maps come from heights the recipe paints with their colour, from the same random draws: the beech's gentle swell, its faint raised rings and each eye scar sunk inside a raised rim; the birch's papery bands, each lenticel a shallow slit and each black patch a rough, sunken fissure. The flat cell is flat, so the `lod2` hulls stay smooth. The maps tile as the bark does, and render-engine's shared tiling bark detail normals (`surface-detail`) still add the finer grain up close;
- **Leaves.** Every leaf in the twig cells has its own relief, drawn where its colour is, so the upper leaves lie over the lower in both: its tilt (a pitch and a roll per leaf), its blade folded up from the midrib and cupped towards its edge, arched along its length, a rounded midrib, and the blade quilted between the veins the colour draws. Twigs and stalks are round. In sun the leaves of a cluster catch the light one by one; the crown still shades as one volume, because the map bends each card's normal, which stays the crown's. The tilts come from their own random stream, so the painted colour and the alpha edges are what they were.

Every vertex of every level carries `TANGENT`: Blender's MikkTSpace tangents, the frame its own bakes use. render-engine's main normal map reads mesh tangents (its UV cotangent frame serves only the detail normals; its examples' kit loader generates MikkTSpace tangents on load), and mmorpg's lit material needs them, so the kit ships them. Blender computes tangents on triangles and quads only, so the recipe first splits the hexagonal cards into the triangles the exporter would write anyway (`triangulate`). A card corner whose normal, bent towards the crown's, happens to lie along the card's U gets a zero tangent from MikkTSpace; `repair_tangents` gives it its triangles' U made perpendicular to its normal, with the exporter's handedness, and leaves every other tangent as written.

**Materials and textures.** Two shared materials, the same on every level, and the simulated trees' wood ([#1039](#high-to-low)): a material per individual for its baked wood (`Greyhaven_Trees_Wood.<piece>`, its own 256 px object-space normal map and occlusion) and one per bark kind for its thin wood (`Greyhaven_Trees_Twigs.<cell>`), both on the tiling bark (a 512 px KTX2 texture per bark kind):

- `Greyhaven_Trees_Bark`, opaque, on a 1024 px KTX2 atlas of four cells: furrowed bark (the catalogued CC0 Quaternius Stylized Nature MegaKit `Bark_NormalTree`, made greyscale and normalised), generated smooth beech bark, generated birch bark, and a flat white cell; and its 1024 px normal map. The `lod2` hulls use the flat cell, so their colour is `COLOR_0` alone. Bark `COLOR_0` sets each species' tint and darkens the foot;
- `Greyhaven_Trees_Leaves`, cut-out (`MASK`), on a 1024 × 512 KTX2 atlas of eight generated twig-cluster cells, two each for oak, beech, birch and alder. The atlas is greyscale (its leaves average 0.8) and every card's colour comes from `COLOR_0`; its normal map is 1024 × 512 too.

Every cell has a gutter, filled with the cell's own wrapped bark or left transparent, so mips don't bleed from neighbours. Bark faces never cross a texture repeat. The kit costs 10 materials, 5.7 MB of texture memory and a 13.7 MB download since #1039 ([budgets](#numbers); 2 materials, 4 MB and 13.3 MB before it, 2 MB and 9.2 MB before #1023, 10.9 MB before #1020), three times its trees plus the wind attribute (`budget` in [`releases/greyhaven-trees.json`](../releases/greyhaven-trees.json)). The relief (#1023) added the two normal maps, 2 MB of GPU memory and 1.1 MB of download at full resolution, and the tangents, 3.1 MB of download: the glTF validator the import runs rejects a normal-mapped primitive without them, cards included. A `--textures half` build quarters every texture, the maps included.

**Sources.** The catalog holds one Quaternius trunk (`CommonTree_1`, which `greyhaven-nature` already uses). Reshaping it could not give eight species their own silhouettes, so the trees are grown in the recipe from scratch. The bark texture and its normal map are the catalogued Quaternius ones; the twig clusters and their relief are painted in the recipe. No new source is needed.

**Collision.** Each piece's descriptor entry carries `collisionMesh`, `{ "shape": "triangle-mesh", "vertices": [[x, y, z], ...], "triangles": [[a, b, c], ...] }` in the piece's frame: a closed, outward-wound eight-sided tube around the trunk from below the ground up to its first fork, at most 3 m (48 to 112 triangles). Crowns are walk-through.

## Grown, not assembled

[#1039](https://github.com/moritzbrantner/asset-tooling/issues/1039) (epics [#1013](https://github.com/moritzbrantner/asset-tooling/issues/1013) and [#1029](https://github.com/moritzbrantner/asset-tooling/issues/1029)). The owner, 2026-12-08: "the trees look assembled rather than grown". Every branch was its own bark tube pushed into its parent, limb thickness and angles were set per level, and the cards were placed along the shoots afterwards. The first species family, the **oak** and the **beech**, is now grown season by season (the manifest's `simulated` form); the other six pieces keep the grown or bare form above until their slice.

### The growth model

[`adapters/blender/tree_growth.py`](../adapters/blender/tree_growth.py), a declared input (`growth`) of every simulated run, is Palubicki et al. 2009's self-organizing tree model, numpy only. Each season:

1. **Light.** Every leafy shoot casts a shadow down a pyramid of voxels below it (shadow propagation). A bud's light is the sky minus the shadow of the shoots above it, and its best direction runs down the shadow's gradient.
2. **Vigour.** Light gathers from the buds to the foot, then the foot's vigour flows back out (Borchert and Honda's allocation). At every node the main axis takes `apical` of it, weighted by the light each side gathered. A young trunk takes `leader` for `leaderYears` seasons, so a species can raise a leader and then spread.
3. **Bud fates.** A bud with vigour of at least one grows that many internodes (at most `flush`). Each internode turns towards the light (`phototropism`) and up or down (`gravitropism`, the trunk's own `trunkTropism`), and sets a lateral bud by phyllotaxis: `divergence` degrees round the shoot from the last one, `angle` off it. A lateral bud never breaks the season it was set (apical dominance) and dies after `budLife` seasons asleep. Past its young seasons, no bud on the trunk below `clearBole` of the height breaks.
4. **Shedding.** A branch gathering less than `shed` light per internode dies. Its first `stub` metres stay as a dead stub for `stubYears` seasons, then fall and leave a scar.
5. **Wood.** Radii follow the pipe model from the leaf area each internode carries (`tip` at a leafy shoot, `pipe` the exponent), and never shrink, so a shed branch's pipes stay in the trunk.
6. **Load.** Every internode bends under the weight beyond it, by its lever over its stiffness (radius to the fourth), `sag` times and at most `sagMax` radians a season. New growth turns up again, so limbs arch, and the bend stays.

The skeleton is a history: every internode records the season it grew in, so the wood knows its age. A growth stage is the same seed grown for more or fewer `years`. The recipe fits the grown tree to the species' height about its foot, remaps the pipe radii in log space so the foot has `trunk.radius`, and relaxes each axis's kinks.

The two species differ only in their parameters ([manifest](#species-as-data); `bun scripts/recipe-params.ts greyhaven-trees`):

| | Oak | Beech |
| --- | --- | --- |
| Seasons | 38 | 38 |
| Apical control: young trunk, then | 0.56 for 9 seasons, then 0.44 (decurrent: the trunk divides into heavy limbs) | 0.57 for 12 seasons, then 0.48 |
| Phyllotaxis | 144°, a 2/5 spiral | 180°, distichous: the flat alternate sprays |
| Branching angle, gravitropism | 72°, −0.02 (spreading) | 45°, +0.06 (ascending) |
| Clear bole, sag | 0.25 of the height, 0.003 | 0.4 of the height (the clean grey bole), 0.001 |
| Bark relief, tile | 2.5 cm furrows, 0.9 m | 0.6 cm, 1.4 m |

### One fused wood surface

[`adapters/blender/tree_wood.py`](../adapters/blender/tree_wood.py), declared as `wood`, makes the whole woody structure one surface: a signed distance field of the skeleton, meshed by Blender's bundled OpenVDB.

- **Axes and collars.** Every internode at least `wood.least` (2.5 cm) thick is a round cone. An axis (the trunk, a limb, a twig, along its main children) is the union of its cones, so it runs on without a seam. An axis joins the wood it grows from by a smooth minimum reaching `collar` times its own radius: every fork swells into a branch collar, with no crease, overlap or seam.
- **Buttresses, stubs and scars.** `roots` buttress roots run out and down from the foot and fuse into it far more softly (`buttress`), so the foot spreads into the ground. A dead stub keeps its blunt end, and the scar of every shed branch at least `scar` thick is a healed knob.
- **Bark by age.** Each point takes its owning internode's flow coordinates: round its axis, and along the wood from the foot, continued from parent to child across every fork. It is pushed out by the bark cell's own tiling relief (the furrowed cell's from its colour, the beech's from the height painted with it), times a depth that grows with the wood's age: smooth young shoots, furrows full depth (`relief`) by `reliefAge` seasons, never more than a third of the radius. It fades out only within 4 cm of the crease where two axes' flows meet. The same flow places the tiling bark colour (TEXCOORD_0, `tile` metres a repeat round the trunk), so colour and relief agree.
- **Meshing.** The field is evaluated in blocks of 16 voxels, only near the wood (`voxel` 1.5 cm), flood-filled inside and cut flat 0.3 m below the ground.

### High to low

The run with `stage: "wood"` writes the fused source. The kit build then chains [#1038's operations](high-to-low.md#the-module) on it, with one recipe run between them:

1. `mesh.high-to-low.simplify@1` collapses it to `wood.triangles` (the oak 3,600, the beech 3,400).
2. The run with `stage: "game"` makes the collapsed wood whole again. A quadric collapse interpolates each face corner's UVs and normals on its own, so the collapsed wood splits at nearly every vertex. The run welds it, lays both UV sets again on the same flow and charts as the source's, and smooths its normals per vertex.
3. `mesh.high-to-low.bake@1` bakes its object-space normals and occlusion (with the source's ambient occlusion) on TEXCOORD_1, one 256 px page per individual. The page holds the wood's own charts, which the recipe lays out from the skeleton alone. Every axis at least 5 cm thick is unrolled round its girth and along its length, cut every 2.5 m. Thinner axes, charts above 4 m and the roots are at a smaller scale; a healed scar unrolls onto its host's chart. The charts are shelf-packed two texels apart, and the bake keeps them (the module's new `keep-uv1` channel). A smart projection of a crown's wood covers about a sixth of the page.
4. Every level's run takes that baked wood (`woodFull`). Full detail draws it. `lod1` and `lod2` draw tubes of the axes at least `lod1.wood` (8 cm) and `lod2.wood` (15 cm) thick, on the same charts, so all three read the one bake. A collapse of a branching structure webs thin branches into sheets well before `lod1`'s budget.

Only simulated `lod1` and `lod2` declare `adapters/blender/tree_wood_tubes.py` as a hashed input. Editing that file therefore rebuilds the two reduced assemblies while reusing the fused wood, simplification, game wood, bake, full assembly and impostor. Shared chart packing and projection remain in `greyhaven_trees.py`. Edits there also invalidate the stages that consume the shared script.

Saved species manifests still use the same schema. An exact replay of an older run uses that run's original pinned source files and Blender version, including the version of `greyhaven_trees.py` that owned the tube code.

Each individual's baked wood has its own material, `Greyhaven_Trees_Wood.<piece>`: the tiling bark (REPEAT) on TEXCOORD_0 times `COLOR_0`, and the normal map and occlusion on TEXCOORD_1 in object space (`extras.normalMapSpace: "object"`, render-engine's `NormalMapSpace::Object` with `UvChannel::Uv1`). It needs no tangents, so the wood's primitive carries none. The thin wood (axes under 5 cm, which have no charts: a chart of its own would split nearly every vertex of a thin axis at the game budget) is a primitive of its own, `Greyhaven_Trees_Twigs.<bark cell>`: the same tiling bark times `COLOR_0`, no maps, shared by every individual of that bark. The descriptor gives each simulated asset `growth` (seasons, internodes, stubs, scars, roots) and `highToLow` (source, maps, levels). `COLOR_0` tints the wood by its species and age (the last seasons' shoots lighter and warmer, dead stubs greyed), darkens the foot and the heart of the crown, and takes the crown's light through the cards (`shade_bark`). `_WIND` comes from the growth hierarchy: each wood vertex takes its owning internode's weight and phase.

### Foliage from buds

The twig cards sit at the buds of the last two seasons' shoots. Each leafy internode's node carries cards in proportion to the light its shoot gets (the growth model's shadow at the last season). Each card starts at the node and runs out along its leaves' direction, halfway between the shoot and its phyllotaxis bud, so the leaf mass follows the growth. The rest is as a grown crown's: the cards lie along the crown's surface and face out, their normals bend to the crown's ellipsoid (now the one round the leafy shoots), and the light, culling, `lod1` thinning and `lod2` hull are unchanged.

### Contracts kept

- **Individuals:** three per species, each from its own seed, so its whole history differs, at its own height.
- **Levels:** full detail ends at 90 m and `lod1` at 300 m. Each level has at most half the triangles of the one before. `lod2` is the crown hull, drawn with the bark atlas's flat cell, over the trunk and limbs' tubes, minus what the hull hides. A simulated crown's clusters are its last shoots' chains (hundreds, and the leader's runs through the whole crown), so its hull's core is a ball per cell of the crown (`LOD2_CELL`), the fullest cells first.
- **Collision:** the trunk's tube to its first real fork (a limb at least a third of the trunk's radius).
- **Wind:** `_WIND` on every vertex.
- **Crown:** the ellipsoid in the descriptor.

### Numbers

The kit's first individual of each species, built locally on the managed Blender 5.2.2 (2026-12-09). Every count is in the descriptor (`growth`, `highToLow`) or the lineage's observations.

| | Oak | Beech |
| --- | ---: | ---: |
| Seasons grown, live internodes | 38, 6,627 | 38, 3,522 |
| Leafy shoots (last two seasons), dead stubs, scars | 2,528, 332, 2,457 | 1,261, 143, 918 |
| Wood chains: axes at least 3.5 cm thick, roots and knobs | 552 | 305 |
| Fused source: triangles, area | 1,083,402, 116 m² | 311,578, 70 m² |
| Game wood (collapse): triangles, vertices once welded | 4,093, 2,286 (5,759 as collapsed) | 3,898, 1,947 (4,149) |
| Bake: page, charts, texel at full scale (charts above 4 m are at 0.6 scale) | 256 px, 293, 5.1 cm | 256 px, 166, 3.0 cm |
| Thin wood faces (the twigs' primitive) | 695 | 1,273 |
| Cards grown, kept, kept at `lod1` | 1,269, 1,117, 349 | 1,229, 1,082, 339 |
| Triangles LOD0 / `lod1` / `lod2` | 8,561 / 2,857 / 551 | 8,226 / 2,156 / 416 |
| Before #1039 | 7,438 / 1,809 / 337 | 7,154 / 1,848 / 307 |

**Budgets.** Every piece stays within its triangle budget (`TREE_TRIANGLES`, 9,000 for the oak and beech), and each level has at most half the triangles of the one before. The kit downloads 22.09 MiB (23,163,447 bytes), within its 22.5 MiB budget; 8.38 MiB of it are the 24 [impostors](impostors.md) (#1060), and the rest the 13.71 MiB it was before them. It costs:

- 18.44 MiB of texture memory: 12.77 MiB for the impostors' atlases, 5.67 MiB for the rest (4.0 MiB before #1039);
- 11 materials (2 before #1039): six per-individual wood materials, each with its 256 px object-space normal map and occlusion, two thin-wood materials, and `Greyhaven_Trees_Impostor` (one name, each individual its own atlas).

`budget` in [`releases/greyhaven-trees.json`](../releases/greyhaven-trees.json) restates the materials and the texture memory. The six bakes add 0.53 MiB of maps and the two tiling barks 0.08 MiB. The wood ships no tangents and 8-bit colours.

### Review

Every image is before (the published kit, #1023) above and #1039 below.

**render-engine.** Its vegetation benchmark (`examples/vegetation --mode after`, render-engine `678b4a8`, RTX 3060 Ti) with the kit swapped. The woodland and slope poses show no broadleaf tree.

| Pose | |
| --- | --- |
| Meadow: the meadow's oak at the forest edge | ![](../review/greyhaven-trees/grown-engine-meadow.jpg) |
| Canopy: under the meadow's oak, looking up its trunk | ![](../review/greyhaven-trees/grown-engine-canopy.jpg) |
| Close: eye level, a beech's bole | ![](../review/greyhaven-trees/grown-engine-close.jpg) |
| Game camera | ![](../review/greyhaven-trees/grown-engine-game.jpg) |
| Elevated | ![](../review/greyhaven-trees/grown-engine-elevated.jpg) |
| Backlit | ![](../review/greyhaven-trees/grown-engine-backlit.jpg) |

render-engine's kit review (`examples/kit_review`, [render-engine#348](https://github.com/moritzbrantner/render-engine/blob/main/docs/kit-review.md)) shows full detail beside each level:

- `lod1` at the game camera: [oak](../review/greyhaven-trees/grown-kit-review-oak-game.jpg), [beech](../review/greyhaven-trees/grown-kit-review-beech-game.jpg);
- `lod1` at eye level: [oak](../review/greyhaven-trees/grown-kit-review-oak-eye.jpg), [beech](../review/greyhaven-trees/grown-kit-review-beech-eye.jpg);
- `lod2` at its switch distances: [oak](../review/greyhaven-trees/grown-kit-review-oak-lod2.jpg), [beech](../review/greyhaven-trees/grown-kit-review-beech-lod2.jpg).

Each level against full detail, the mean over the three individuals (mean 8-bit difference, FLIP, silhouette IoU):

| Level, view | Oak before | Oak #1039 | Beech before | Beech #1039 |
| --- | --- | --- | --- | --- |
| `lod1`, game camera | 39.4, 0.325, 0.68 | 37.2, 0.207, 0.72 | 33.4, 0.186, 0.75 | 34.5, 0.153, 0.75 |
| `lod1`, eye level | 36.4, 0.046, 0.68 | 36.0, 0.045, 0.71 | 27.0, 0.026, 0.75 | 29.3, 0.031, 0.74 |
| `lod1`, high-tier switch | 30.7, 0.076, 0.68 | 29.7, 0.090, 0.71 | 25.0, 0.065, 0.75 | 28.0, 0.082, 0.72 |
| `lod2`, game camera | 44.1, 0.441, 0.62 | 38.8, 0.255, 0.70 | 43.4, 0.256, 0.63 | 39.7, 0.218, 0.68 |
| `lod2`, high-tier switch | 42.0, 0.089, 0.40 | 34.6, 0.087, 0.50 | 33.1, 0.073, 0.55 | 34.1, 0.099, 0.51 |

**Blender.** [`scripts/review-greyhaven-trees.py`](../scripts/review-greyhaven-trees.py) reads a simulated tree's level as the kit ships it, its wood's object-space bake decoded as render-engine reads it:

- [all eight side by side](../review/greyhaven-trees/grown-blender-overview.jpg);
- [eye level in the stand](../review/greyhaven-trees/grown-blender-close.jpg);
- [under the oak's crown](../review/greyhaven-trees/grown-blender-below.jpg).

The sheets above (`game.jpg` … `individuals.jpg`) are this build's.

The wood's triptychs (`ASSET_TOOLING_HIGH_TO_LOW_REVIEW`): the fused source, the game wood, and the game wood with its bake, for the [oak](../review/greyhaven-trees/grown-wood-oak-triptych.jpg) and the [beech](../review/greyhaven-trees/grown-wood-beech-triptych.jpg). Their image error is not a measure here. The triptych draws the whole bake output with one material, so the twigs' faces read the bake's empty texel, which the kit never does.

What the images show:

- **Forks are grown wood.** Every limb swells out of the wood it grows from through a collar, with no seam or overlap. The bark's furrows run on from the trunk into the limbs, and the foot spreads into buttress roots.
- **Limbs taper and bend as they grew.** The oak divides low into heavy spreading limbs that arch under their load. The beech rises on a clean grey bole from shed lower branches, with stubs and healed knobs. Every individual has a history of its own, not a recipe's silhouette varied.
- **Leaves sit on twigs.** The cards hang at the last two seasons' buds, so the leaf mass follows the growth: a dense, lobed oak crown and a high, open beech.
- **Not yet right** ([below](#not-yet)): some thin fins and kinked limbs where the collapse runs short of triangles under the crown, coarse bark relief at eye level, and the oak's first individual leans.

### Not yet

The rest of #1039, the next slice:

- **The other species:** the birch, the alder and the dead oak on the growth model. The young oak and beech, and the sapling, as earlier growth stages of the same seeds (`growth.years`).
- **Twig-cluster cards cut from rendered geometry** of the grown twigs (#1013 slice 2's real form). The cards still use the painted twig cells; only their placement follows the buds.
- **Thin wood at full detail.** The collapse to the game budget leaves some thin fins and kinked limbs at forks under the crown. Thin axes could become explicit tubes, or the wood's budget could follow its axis count.
- **Eye-level bark relief.** At 256 px a page holds the wood's relief at about 3 cm a texel (the beech) to 5 cm (the oak). Fine furrows come from the tiling colour and render-engine's bark detail normals, which the kit does not ship.
- **Component builds** for the simulated form (the growth as `structure`, the wood, the foliage), for the workbench.
- **Pines** (#1045's component builds) on the growth model.

## Edit

### Species as data

Each piece's height, trunk, branch levels (`limbs`, and the snag's `branches`), crown growth (`grow.*`), palette and bark, and the family's settings (the individuals' `variation.*` and `seedStep`, a grown tree's levels of detail `lod0.*`…`lod2.*`), are in [`assets/recipes/greyhaven-trees.json`](../assets/recipes/greyhaven-trees.json), a [recipe parameter manifest](recipe-manifests.md) ([#1042](https://github.com/moritzbrantner/asset-tooling/issues/1042)): typed descriptors with ranges, units and help, the two forms (`grown`, `bare`) and what each reads, the components a component build locks and the seed groups. The kit build validates it before anything runs and declares each run's piece, resolved, as its input `species`, so an edit to one species reruns that species' nine runs and reuses the other 63 (rebuilt into the same directory); `bun scripts/recipe-params.ts greyhaven-trees` lists every piece's parameters as JSON. The recipe reads nothing species-specific of its own: `read_piece` checks the input against the run and `tree_spec` reads each value once with its type, so a value it does not read fails.

The recipe's own constants are its technique: the twig clusters are `TWIGS`; the crown shading `CARD_LIGHT`, `CROWN_FLOOR`, `CROWN_RANGE`, `CLUMP_NORMAL` and `BARK_SHADE`; the level-of-detail settings beyond the manifest's `GROWN_LOD1_CARDS`, `LOD2` and `BARE_LODS`; the wind's trunk and leaf weights `TRUNK_WIND` and `LEAF_WIND`; the crown volume `CROWN_VOLUME`; and the relief `BARK_RELIEF` (the furrowed map's slopes and the generated cells' depths in texels) and `LEAF_RELIEF` (each leaf's tilt, fold, cup, arch, midrib and veins, and the twigs' roundness). The recipe builds into any collection with `build(piece, spec, level, collection, inputs)` (`spec` from `tree_spec` and `individual_spec`), so it can be shaped in a live Blender scene; a single piece builds in a few seconds through `generate(output, arguments, inputs)`. The snag's random-walk skeleton (`skeleton`, `grow`, `tube`, `bark_atlas` and the old clump crown, `crown_clumps` and `build_crown`) stays for `greyhaven_pines.py`, `greyhaven_old_growth.py` and `greyhaven_deadwood.py`, which load them from this recipe. [`test/blender/greyhaven-trees/greyhaven-trees.test.ts`](../test/blender/greyhaven-trees/greyhaven-trees.test.ts) checks the bundle, frames, LODs, distances, collision, individuals, the `_WIND` attribute, every material's normal map and every vertex's tangent (a simulated tree's wood: its object-space bake on TEXCOORD_1 and no tangents; its thin wood: no maps), the simulated trees' growth and high-to-low records, the budgets, that no crown has a core and that the sky shows through every full-size crown; its suite hydrates only the bark and its normal map.

Review images are in [`review/greyhaven-trees/`](../review/greyhaven-trees/), rendered from a build with [`scripts/review-greyhaven-trees.py`](../scripts/review-greyhaven-trees.py) (EEVEE, one sun and a sky colour, the leaves with a translucent lobe as render-engine gives them, a 1.8 m capsule for scale): `game.jpg` from the 12 m, 0.42 rad pitch, 50° Greyhaven camera over a stand of them, `close.jpg` at eye level in the same stand, `below.jpg` under an oak's crown looking up, as a player on foot sees it, `overview.jpg` with all eight side by side, `lods.jpg` with each level of the oak, beech, birch, alder and young oak, and `individuals.jpg` with every species' three individuals (oak, beech, birch and alder above, young oak, young beech, dead oak and sapling below). `engine-meadow.jpg`, `engine-close.jpg`, `engine-elevated.jpg` and `engine-canopy.jpg` are crops of render-engine's vegetation benchmark (`examples/vegetation --mode after`, with render-engine#325's bark detail normals; `canopy` stands under the meadow's oak looking up) with #1015's crowns above and #1020's below; its `woodland` and `slope` poses show no broadleaf tree. `engine-relief-canopy.jpg`, `engine-relief-close.jpg` and `engine-relief-meadow.jpg` are the same benchmark at 1:1 (its `canopy`, `close` and `meadow` poses) with #1020's kit above and #1023's relief and crown volume below, both kits swapped together, and `relief-atlases.jpg` shows the bark and leaf atlases beside their normal maps.

## Partial regeneration

A crowned tree can also build as components ([#139](https://github.com/moritzbrantner/asset-tooling/issues/139), the recipe's schema 2, [partial regeneration](partial-regeneration.md)), so a new crown or palette keeps the accepted trunk and branches. [`scripts/greyhaven-tree-components.ts`](../scripts/greyhaven-tree-components.ts) runs eight `external.blender.script@1` runs of the recipe through `runAssetOperation`, each over only what it depends on:

| Component | Depends on | Holds |
| --- | --- | --- |
| `structure` | the piece and individual, seed group `structure`, structure edits | the grown skeleton (nodes, radii, chains, wind weights and phases, envelope), unscaled, and the factor that fits it to the species' height |
| `bark.lod0`…`bark.lod2` | the structure, the level, structure and bark edits | each level's bark tubes: vertices, faces, UVs and colours (tint, foot, envelope shade), the wind's field and, at full detail, the collision tube |
| `foliage` | the structure, every level's bark, seed group `foliage`, structure, bark and foliage edits | the cards (placed on the skeleton, fitted with its factor), their normals and light, and the light the crown lets onto each level's bark |
| `assembly.lod0`…`assembly.lod2` | the structure, its level's bark, the foliage, the bark images, seed groups `foliage` and `palette`, every edit | the level's GLB, as the kit ships it |

Every stage also takes the piece from the [manifest](#species-as-data) as its input `species`. An edit (`set`, values by the manifest's keys over the piece's, each checked against its descriptor before anything runs) belongs to the component the manifest names for its key (#1042): the crown's `grow.cards`, `card`, `inner`, `cull`, `outward`, `lift`, `roll`, `clumping`, `clumpSize`, `foliage` and `leaf` to the foliage (#139's foliage controls), its `grow.shade`, `sun` and `hull` to the assembly (the palette), the bark's cell and tint, the twig bark and the thinnest bark radius to the bark, everything else to the structure. Each stage receives the edits of its own component and the ones it reads, so an edit reruns its owner and what comes after it. Each seeded stream takes its group's seed plus schema 1's fixed offset (`SEED_STREAMS`), and a group left out keeps the individual's seed, so with no edits the assemblies are schema 1's GLBs byte for byte (checked for the sapling in the suite and the oak in the example). The kit build runs schema 1 from the same manifest: per-species reuse needs no components there, while a cold build as components would run 8 stages per individual instead of 3 runs, and the bare snag (and the pines, #1045) have none yet; slice 4 of #1041 generalises component keys to the manifests.

What is preserved and what is rebuilt:

- **A palette edit** runs the three assemblies (3 of 8 components). The structure, bark and foliage objects are reused; every attribute of the assembled bark and cards keeps its bytes but the leaves' `COLOR_0` (at `lod2`, the hull's: it is drawn with the bark material in the bark's primitive).
- **A foliage edit or reseed** runs the foliage and the assemblies (4 of 8). The structure and the three barks are reused as the same objects, and at full detail and `lod1` the assembled bark keeps its positions, normals, UVs, tangents, `_WIND` and indices. Its `COLOR_0` takes the new crown's shade (`shade_bark`: a real dependency). `lod2` drops the bark its hull hides and draws the hull in the bark's primitive, so it follows the crown. The fit to height comes from the piece's own crown, so the trunk stays where it stands and the new crown's top may end a little above or below the species' height: the foliage component reports it (`heightDeviation`; +0.04 m for the oak's reseed below). A card-count edit re-places every card: the cards of one shoot draw from one stream, so this recipe promises no stable card identities under density edits.
- **A bark edit** (its cell or tint, the twig bark) runs the three barks and what reads them, the foliage (its rays cross the bark) and the assemblies (7 of 8); the structure is reused, and the assembled cards keep their bytes (checked at full detail in the suite).
- **A structure reseed or edit** grows a new skeleton, so all eight run.
- **Preservation.** An accepted trunk and branches can be kept by their evidence (`preserve` with the `structure` and `bark.lod*` entries of an earlier build's record): they are then neither run nor looked up, also after the recipe changes, and a request that changes the structure's seed fails before anything runs. Bark without its structure cannot be preserved.

An assembly grows no skeleton, tube or card and casts no light ray: the recipe counts what each run generated (`GENERATED`: skeletons, card sets, bark meshes, light rays), and every assembly reports zeros; the foliage reports one card set and no skeleton or bark mesh. The only geometry an assembly makes is `lod2`'s hull, from the cards (counted as its elements). The table below was measured on the oak while it was a grown crown; since #1039 the oak and beech grow season by season and build no components yet, so the example defaults to the alder. Run a grown tree's edit sequence and render it:

```sh
ASSET_TOOLING_BLENDER=<blender> bun examples/tree-partial-regeneration/build.ts --piece alder --out <dir>
<blender> -b --factory-startup -P examples/tree-partial-regeneration/review.py -- --in <dir> --out <board.jpg>
```

| Oak step | Executed | Reused | Elements generated | Bytes written | Assembled bark at full detail |
| --- | --- | --- | --- | --- | --- |
| accepted | 8 | 0 | 4,081 | 9,427,867 | (reference) |
| foliage reseed | 4 | 4 | 1,504 | 8,529,646 | geometry identical, colour shaded by the new crown |
| autumn palette | 3 | 5 | 260 | 6,944,348 | identical |
| undo | 0 | 8 | 0 | 0 | identical |

[`review/greyhaven-trees/partial-regeneration.jpg`](../review/greyhaven-trees/partial-regeneration.jpg): the accepted oak, the reseeded crown on the same trunk and the palette edit (top), and the same three with their leaves removed (bottom). The palette's bark render is pixel-identical to the accepted one; the reseed's differs by less than 16/255 anywhere (the crown's shade on the bark). The palette is evidence for the mechanism, not a proposed autumn state.

The suite `test/blender/tree-components` checks all of this on the sapling, including a partial build against a cold one and preservation across a deleted cache.
