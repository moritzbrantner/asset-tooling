# Greyhaven pines

Six upland conifers for mmorpg's Bandit Highlands, Greyfang Ridge and Hollowpine Reach ([#569](https://github.com/moritzbrantner/asset-tooling/issues/569)), and four towering old-growth conifers with a needle-litter scatter for Greyhaven's cathedral forests ([#844](https://github.com/moritzbrantner/asset-tooling/issues/844), for mmorpg#1302), built to the [kit standard](kit-standard.md). They are one habitat, pine, spruce and fir forest, in the humanlike-world style of the reworked `greyhaven-nature` fir and the broadleaf [`greyhaven-trees`](greyhaven-trees.md), so the two kits stand together in the woods. It is a reproducible Blender recipe, [`adapters/blender/greyhaven_pines.py`](../adapters/blender/greyhaven_pines.py), in one rolling release, `greyhaven-pines` (`greyhaven-pines.kit.tar`). No game places it yet; placement belongs to the game (mmorpg#683).

## Build

```sh
ASSET_TOOLING_BLENDER=<blender 5.2.2> bun scripts/build-greyhaven-pines.ts [--textures full|half] --out <directory>
```

[`scripts/build-greyhaven-pines.ts`](../scripts/build-greyhaven-pines.ts) runs the recipe once per piece and level (32 runs, no bakes, about two minutes), imports each GLB through `scene.import.gltf@2`, encodes both atlases to KTX2 and packs the tar with `lineage.json`, `descriptor.json` and `export.ref.json`. It needs the hydrated Quaternius bark and Poly Haven fir twig maps (`git lfs pull --include="assets/canonical/quaternius.stylized-nature-megakit-standard.bark-normaltree-png/**,assets/canonical/poly-haven.fir-tree-01-twig-*/**"`) and KTX-Software's `ktx` CLI, but no network or GPU. Snap Blender reads and writes only under `$HOME`, so set `TMPDIR` there. Two builds give identical tars.

## How it is made

The recipe reuses its siblings instead of copying them; both are declared inputs of every run, so a change to either shows in the spec hash:

- [`greyhaven_trees.py`](../adapters/blender/greyhaven_trees.py) grows every trunk and limb from a seeded branch skeleton, with its bark tubes, root flare, trunk collision tube and bark material. The pines' clump crowns (Scots pines and the sapling) are its metaball core with cards over it, on this kit's needle-tuft cells;
- [`conifer_crown.py`](../adapters/blender/conifer_crown.py), the `greyhaven-nature` fir, makes the spruce crowns: drooping opaque skirts under fir sprig cards, on a cone profile measured from the grown trunk, with more tiers and a darker, bluer palette. Its skirts move onto the bark atlas's flat cell, so the kit keeps two materials;
- [`nature_lod.py`](../adapters/blender/nature_lod.py) makes the far levels.

Neither sibling's file changes, so their own releases are untouched.

## Pieces

Metres, +Y up, right-handed. The origin is the trunk's foot on the ground; the root flare runs 0.3 m below it, so a tree stays rooted on uneven ground. Each key is `greyhaven-pines.kit.<piece>`. The game scales and turns each placement.

| Piece | Widest side × height (m) | Shape | Bark | Triangles (LOD0 / lod1 / lod2) |
| --- | --- | --- | --- | --- |
| `scots-pine` | 8.7 × 16.7 | a tall, bare trunk; an irregular, flat crown of needle pads in the top third | grey-brown furrowed at the foot, orange-red and flaky above 38 % | 4,670 / 1,570 / 542 |
| `scots-pine-windswept` | 5.5 × 9.8 | leans to +X; the upwind limbs are short, so the crown flags downwind (crags and ridges) | the same, orange above 30 % | 3,134 / 1,159 / 506 |
| `spruce` | 7.4 × 15.0 | a dense, dark cone of 14 drooping tiers almost to the ground | grey-brown furrowed | 6,197 / 2,522 / 492 |
| `spruce-young` | 4.0 × 5.0 | a small, lighter cone of 7 tiers to the ground | grey-brown furrowed | 2,815 / 1,210 / 495 |
| `pine-dead` | 2.4 × 11.2 | a grey snag: broken top, limbs snapped short | dark furrowed foot, silver weathered wood above | 415 / 159 / 30 |
| `pine-sapling` | 1.8 × 2.1 | a young Scots pine: a leader with whorls of tufted shoots | orange-brown flaky | 984 / 318 / 103 |
| `spruce-giant` | 9.9 × 36.1 | an old-growth Norway spruce: a clean bole with dead limb stubs up to a high, narrow spire of 21 uneven, drooping tiers; seven buttress roots | red-brown furrowed | 6,951 / 3,181 / 525 |
| `silver-fir-giant` | 10.0 × 38.1 | an old silver fir: a pale grey column under a broad, columnar crown of 19 level, uneven tiers with a blunt top; six buttress roots | dark furrowed foot, pale grey plates above 16 % | 6,722 / 2,925 / 530 |
| `scots-pine-giant` | 10.2 × 29.8 | an old Scots pine: a very long bare orange bole and a flat crown of needle pads at the very top; five buttress roots | grey-brown furrowed at the foot, orange-red and flaky above 30 % | 5,729 / 1,834 / 595 |
| `spruce-pole` | 6.0 × 24.1 | a pole-stage spruce, the canopy's middle layer: slender, stubbed below a narrow crown from 30 % up | grey-brown furrowed | 5,538 / 2,411 / 508 |
| `needle-litter` | 3.3 × 0.02 | walk-through scatter: ten ragged flat quads of fallen needles, spruce cones and twigs on dark duff | (painted in colour) | 20 / 8 |


The counts and sizes are from the current build; the descriptor has the exact values. Every tree is below `greyhaven-nature`'s conifer (7,115 triangles at full detail), because trees have blown the game's frame budget before (#1114 measures foliage as the browser's GPU hot spot), and the giants have their far levels like the rest.

**How they read apart.** A Scots pine reads by its trunk: at the game camera its crown is above the frame, and a bare orange-red stem is what shows. Seen from further away, the flat, lumpy crown sits high on that stem. The spruces are dark, closed cones that reach the ground, darker and bluer than `greyhaven-nature`'s fir. The dead pine is a pale grey pole with stubs.

**The old growth (#844).** The giants make a cathedral forest: at the 12 m game camera their crowns are far above the frame, so what a player sees is a stand of columns, red-brown spruce, pale grey fir and orange pine, rising from buttress roots, with dark layered canopy overhead seen from further off. Their palettes follow mmorpg#1298's references (forest #234536, twilight #344E58): the spruce a dark green, the fir a bluer, twilight green. Each bole keeps dead limb stubs (in the dead-wood cell, darkened) below the crown, and five to seven buttress roots run 1–3 m out over the ground from the root flare, half sunk and diving below it. Their crowns are `conifer_crown.py`'s tiers on two new knobs: a crown outline (`profile`: the spruces a narrow cone, the fir a column with a blunt top) and `ragged` tiers, each whorl and branch shortened or lengthened at random, so a 20 m crown is an uneven stack rather than regular discs; `sag` makes the fir's tiers more level than the spruce's. `spruce-pole` is the middle layer between the giants and `spruce`/`spruce-young` below them.

**Needle litter.** `needle-litter` is walk-through ground scatter for under the conifers, the counterpart of [`greyhaven-forest-floor`](greyhaven-forest-floor.md)'s broadleaf `leaf-litter`: ten flat, ragged quads strung along a wandering spine, lying 1 cm above the origin (the patch's centre on the ground), each a millimetre above the one before so they don't z-fight the terrain or each other. Its two atlas cells are painted in colour: dark duff under layered fallen needles (lower layers in shade, rust to grey-brown and a few olive), with twigs on one and six spruce cones with their shadows on the other. On a slope, tilt it with the ground or sink the origin a few centimetres.

**Levels of detail.** `lod1` and `lod2` are variants in the same frame, in the format of the [nature bundle](greyhaven-nature-bundle.md#levels-of-detail), as in `greyhaven-trees`. `lod1` keeps 30 % of the cards (grown so the crown keeps its coverage and outline) and rebuilds the bark from the same skeleton with half the sides and rings and without twigs (and the thinnest stubs). `lod2` has no cards: the Scots pines and the sapling get `nature_lod.py`'s coloured clump hull, the spruces and the fir its tier envelope (20 bands of 12 sectors); both keep only the trunk and limbs, minus what the shell hides, and drop the giants' stubs and roots. The dead pine only thins its bark. Each level has at most half the triangles of the one before. Full detail ends at 90 m and `lod1` at 300 m for every tree, at the descriptor's 60° reference field of view: the `greyhaven-trees` and `greyhaven-nature` tree distances, past the kit standard's 60 m and 180 m floors. `needle-litter` follows the [scatter exception](kit-standard.md#geometry-and-lods): `default` to 40 m, `lod1` (four of the quads, grown) to 60 m and `maxDistance: 60` in its entry, so it is never drawn further away. The descriptor (the `greyhaven-pines-descriptor` attachment on the first piece) has `lodSelection` (the scatter rule, which adds `maxDistance` to the trees' rule) and each piece's `lods`.

**Materials and textures.** Two materials for the whole kit, the same on every level:

- `Greyhaven_Pines_Bark`, opaque, on a 1024 px KTX2 atlas of four cells in `greyhaven-trees`' layout: furrowed bark (the catalogued CC0 Quaternius Stylized Nature MegaKit `Bark_NormalTree`, made greyscale and normalised), generated flaky Scots pine plates, generated silver dead wood and a flat white cell. The crown cores, spruce skirts and `lod2` shells use the flat cell, so their colour is `COLOR_0` alone. Bark `COLOR_0` sets each piece's tint and darkens the foot;
- `Greyhaven_Pines_Needles`, cut-out (`MASK`), on a 1024 px KTX2 atlas: in its bottom half, four fir sprigs cut from the catalogued CC0 Poly Haven [`fir_tree_01`](https://polyhaven.com/a/fir_tree_01) twig atlas (as `conifer_crown.py` cuts them, aspect kept) for the spruces and the fir, and four painted pine shoots, long-needled for the Scots pines and short for the sapling; in its top half, the two 512 px needle-litter cells. The gaps between needles are closed, so a card stays solid as the texture mips down. The sprigs and shoots are greyscale and every card's colour comes from `COLOR_0`; the litter cells carry their own colour, still multiplied by `COLOR_0`.

Every cell has a gutter, filled with the cell's own wrapped bark, its mean colour or left transparent, so mips don't bleed from neighbours. The kit costs 2 materials, 2.8 MB of texture memory and a 4.9 MB download, most of it the four giants' meshes (`budget` in [`releases/greyhaven-pines.json`](../releases/greyhaven-pines.json)).

**Sources.** The issue offered the catalogued Quaternius `Pine_1`. Its stylised trunk has neither a Scots pine's long bare stem nor a spruce's straight leader, and reshaping it could not give six pieces their own silhouettes, so the trunks are grown in the recipe like `greyhaven-trees`' and `Pine_1` is not used. The textures are the catalogued Quaternius bark and Poly Haven fir twig maps (both CC0); the pine shoots, the flaky and dead-wood bark and the needle litter are generated. No new source is needed. The rest of a cathedral-forest floor is in sibling kits: fallen logs, stumps and root plates in [`greyhaven-deadwood`](greyhaven-deadwood.md), moss mats in [`moss`](moss.md), ferns and bracken in [`greyhaven-forest-floor`](greyhaven-forest-floor.md), and rocks in [`limestone-rocks`](limestone-rocks.md), [`river-stones`](river-stones.md) and the crag kit.

**Collision.** Each tree's descriptor entry carries `collisionMesh`, `{ "shape": "triangle-mesh", "vertices": [[x, y, z], ...], "triangles": [[a, b, c], ...] }` in the piece's frame: a closed, outward-wound eight-sided tube around the trunk from below the ground up to its first fork, at most 3 m (48 to 80 triangles). Crowns, the giants' limb stubs and their buttress roots are walk-through (the roots rise at most about half a metre at the trunk, less further out, so a character steps over them). `needle-litter` declares `collision: "none"`.

## Edit

Each piece's skeleton (trunk, branch levels), crown (with the giants' `profile`, `sag` and `ragged`), palette, bark split, `stubs` and `roots` are in the `PIECES` table at the top of the recipe; the level-of-detail settings are `LOD1`, `LOD2`, `BARE_LODS` and `LITTER_LOD1`, the pine shoots `TUFTS`, and the needle litter `LITTER` and `LITTER_CELLS`. The recipe builds into any collection with `build(piece, level, collection, inputs)`; the #844 pieces were shaped by importing headless builds into a scratch scene of the live Blender. [`test/blender/greyhaven-pines/greyhaven-pines.test.ts`](../test/blender/greyhaven-pines/greyhaven-pines.test.ts) checks the bundle, frames, LODs, distances, collision, the giants' heights, the litter's scatter levels and cost limit; its suite hydrates only the bark and fir twig maps.

Review images are in [`review/greyhaven-pines/`](../review/greyhaven-pines/): `game.jpg` from the 12 m, 0.42 rad pitch, 50° Greyhaven camera with `greyhaven-nature`'s conifer (left, bright green) and `greyhaven-trees`' beech and oak among the pines, `close.jpg` at eye level for the Scots pine's bark change, `overview.jpg` with all six beside the conifer and the beech, and `lods.jpg` with each piece's three levels. For #844, on a plain stand-in ground with a 1.8 m stand-in figure: `cathedral-game.jpg` from the Greyhaven camera in a stand of the giants, the pole spruces and `spruce` with needle litter; `cathedral-close.jpg` at eye level at a spruce giant's buttress roots; `cathedral-stand.jpg` the same stand from 75 m; `cathedral-overview.jpg` with `scots-pine`, `spruce`, `spruce-pole`, `spruce-giant`, `silver-fir-giant` and `scots-pine-giant` side by side over litter patches; and `cathedral-lods.jpg` with the four new trees' three levels.

## What a consumer needs (mmorpg#1302)

- Load `greyhaven-pines.kit.tar` through the bundle importer: one bark and one needle material shared by every piece and level.
- Read the descriptor for each piece's `lods` and pick levels by distance; feed each tree's `collisionMesh` to the content build, and nothing for `needle-litter`, which is never drawn beyond its `maxDistance`.
- Place it: giants in irregular stands with clearings and sightlines between them, `spruce-pole` and `spruce`/`spruce-young` as the lower layers, needle litter at trunk feet and under the canopy, with `greyhaven-deadwood`, `moss` and `greyhaven-forest-floor` ferns on the same floor. Keep litter and broadleaf `leaf-litter` in their own habitats.
