# Siege castle kit

The blocks, roofs, gate, banner, trebuchet and ram of Siege, where the player breaks a castle stone by stone ([#1357](https://github.com/moritzbrantner/asset-tooling/issues/1357), for [moenarch-games/siege](https://github.com/moenarch-games/siege)). It is built to the [kit standard](kit-standard.md), and in one way unlike the other masonry kits: **every piece is one rigid body**. Siege generates a castle from a seed out of these pieces, simulates each, and draws the same piece where the body is. So the descriptor's boxes are the bodies, and a piece leaves no gap in its body and does not stick out of it, except where only air is outside: a wall's battered foot, its string course and the round face of a tower.

It is a reproducible Blender recipe, [`adapters/blender/siege_castle.py`](../adapters/blender/siege_castle.py), in one rolling release, `siege-castle` (`siege-castle.kit.tar`). It is original procedural work with no third-party sources.

![A castle of limestone, as Siege's camera sees it](../review/siege-castle/castle-limestone.jpg)

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-siege-castle.ts [--textures full|half] --out <directory>
```

[`scripts/build-siege-castle.ts`](../scripts/build-siege-castle.ts) runs the recipe three times, once per atlas, splits each result into one asset per part, writes the descriptor and encodes the atlases to KTX2. The plain masonry comes from [`siege_masonry.py`](../adapters/blender/siege_masonry.py). It needs KTX-Software's `ktx` CLI, but no network, GPU or LFS payloads. [`siege_castle_review.py`](../adapters/blender/siege_castle_review.py) lays the built pieces out and renders the pictures in [`review/siege-castle`](../review/siege-castle).

## Pieces

Keys are `siege-castle.kit.<material>.<part>`; an asset's nodes are the part's variants, `<material>.<part>.<variant>`. Draw one node of it, not the scene. Variants of the plain wall blocks are places in one masonry ([below](#one-wall-many-bodies)); those of every other part are interchangeable. Metres, +Y up, right-handed; a piece's face looks along +Z. The grid is 0.6 m.

| Material | Part | Size of the body (m) | Triangles | Variants | Mass (kg) |
| --- | --- | --- | --- | --- | --- |
| four stones | `arch` | 4.2 × 1.2 × 0.6 (3 boxes) | 792 | 1 | 3,888–5,616 |
| four stones | `fragment` | 2 × 2 × 2, scaled | 68–76 | 3 |  |
| four stones | `half` | 0.6 × 0.6 × 0.6 | 60–64 | 2 | 389–562 |
| four stones | `half-string` | 0.6 × 0.6 × 0.6 | 136 | 1 | 389–562 |
| four stones | `header` | 0.6 × 0.6 × 1.2 | 20 | 16 | 778–1,123 |
| four stones | `header-quoin` | 0.6 × 0.6 × 1.2 | 64 | 1 | 778–1,123 |
| four stones | `header-string` | 0.6 × 0.6 × 1.2 | 152 | 1 | 778–1,123 |
| four stones | `loop` | 1.2 × 0.6 × 0.6 | 144–148 | 1 | 778–1,123 |
| four stones | `merlon` | 1.2 × 0.9 × 0.4 | 132–160 | 2 | 778–1,123 |
| four stones | `stretcher` | 1.2 × 0.6 × 0.6 | 22 | 16 | 778–1,123 |
| four stones | `stretcher-plinth` | 1.2 × 0.6 × 0.6 | 168–176 | 1 | 778–1,123 |
| four stones | `stretcher-plinth-left` | 1.2 × 0.6 × 0.6 | 188–196 | 1 | 778–1,123 |
| four stones | `stretcher-plinth-right` | 1.2 × 0.6 × 0.6 | 188–196 | 1 | 778–1,123 |
| four stones | `stretcher-quoin-left` | 1.2 × 0.6 × 0.6 | 64 | 1 | 778–1,123 |
| four stones | `stretcher-quoin-right` | 1.2 × 0.6 × 0.6 | 60–64 | 1 | 778–1,123 |
| four stones | `stretcher-string` | 1.2 × 0.6 × 0.6 | 168 | 1 | 778–1,123 |
| four stones | `stretcher-string-left` | 1.2 × 0.6 × 0.6 | 184 | 1 | 778–1,123 |
| four stones | `stretcher-string-right` | 1.2 × 0.6 × 0.6 | 184 | 1 | 778–1,123 |
| four stones | `voussoir-10` | 1.2 × 0.6 × 0.6 | 34 | 8 | 778–1,123 |
| four stones | `voussoir-10-plinth` | 1.2 × 0.6 × 0.6 | 64 | 1 | 778–1,123 |
| four stones | `voussoir-10-string` | 1.2 × 0.6 × 0.6 | 156 | 1 | 778–1,123 |
| four stones | `voussoir-12` | 1.2 × 0.6 × 0.6 | 34 | 8 | 778–1,123 |
| four stones | `voussoir-12-plinth` | 1.2 × 0.6 × 0.6 | 64 | 1 | 778–1,123 |
| four stones | `voussoir-12-string` | 1.2 × 0.6 × 0.6 | 156 | 1 | 778–1,123 |
| four stones | `voussoir-8` | 1.2 × 0.6 × 0.6 | 34 | 8 | 778–1,123 |
| four stones | `voussoir-8-plinth` | 1.2 × 0.6 × 0.6 | 64 | 1 | 778–1,123 |
| four stones | `voussoir-8-string` | 1.2 × 0.6 × 0.6 | 156 | 1 | 778–1,123 |
| granite | `boulder` | radius 1, scaled | 320 | 2 |  |
| tile, slate | `fragment` | 2 × 2 × 2, scaled | 64–76 | 3 |  |
| tile, slate | `roof-bay` | 5.08 × 3 × 1.79 (3 boxes) | 66 | 1 | 3,445–3,828 |
| tile, slate | `roof-r10` | 3.73 × 3.7 × 3.73 (3 boxes) | 156 | 1 | 3,664–4,072 |
| tile, slate | `roof-r12` | 4.33 × 4.3 × 4.33 (3 boxes) | 180 | 1 | 5,733–6,370 |
| tile, slate | `roof-r8` | 3.12 × 3.1 × 3.12 (3 boxes) | 132 | 1 | 2,147–2,386 |
| tile, slate | `roof-s2` | 2.79 × 2.2 × 2.79 (3 boxes) | 84 | 1 | 1,219–1,354 |
| tile, slate | `roof-s3` | 3.81 × 3.2 × 3.81 (3 boxes) | 84 | 1 | 3,304–3,671 |
| timber | `bar` | 2.9 × 0.22 × 0.18 | 96 | 1 | 86 |
| timber | `deck-r10` | 2.8 × 0.18 × 2.8 | 60 | 1 | 1,058 |
| timber | `deck-r12` | 3.4 × 0.18 × 3.4 | 60 | 1 | 1,561 |
| timber | `deck-r8` | 2.3 × 0.18 × 2.3 | 60 | 1 | 714 |
| timber | `deck-s2` | 2.1 × 0.18 × 2.1 | 60 | 1 | 595 |
| timber | `deck-s3` | 3.3 × 0.18 × 3.3 | 60 | 1 | 1,470 |
| timber | `deck-s4` | 4.5 × 0.18 × 4.5 | 60 | 1 | 2,734 |
| timber | `deck-s5` | 5.7 × 0.18 × 5.7 | 60 | 1 | 4,386 |
| timber | `door` | 1.6 × 3.3 × 0.14 | 60 | 2 | 554 |
| timber | `door-broken` | 1.6 × 3.3 × 0.14 | 732 | 1 | 554 |
| timber | `door-split` | 1.6 × 3.3 × 0.14 | 572 | 1 | 554 |
| timber | `fragment` | 2 × 2 × 2, scaled | 68 | 3 |  |
| timber | `portcullis` | 2.94 × 2.36 × 0.16 | 804 | 1 | 375 |
| timber | `portcullis-broken` | 2.94 × 2.36 × 0.16 | 1,128 | 1 | 375 |
| trebuchet | `arm` | 0.44 × 0.56 × 9.6 | 416 | 1 |  |
| trebuchet | `chest` | 1.3 × 1.3 × 1.3 | 220 | 1 |  |
| trebuchet | `frame` | 3.9 × 6.2 × 10.8 | 2,632 | 1 |  |
| trebuchet | `pouch` | none | 190 | 1 |  |
| ram | `beam` | 0.46 × 0.46 × 6.6 | 840 | 1 |  |
| ram | `frame` | 3 × 3.7 × 5.6 (9 boxes) | 2,466 | 1 |  |
| ram | `wheel` | none | 180 | 1 |  |
| standard | `cloth` | none | 288 | 1 |  |
| standard | `pole` | 1.1 × 5 × 1.1 (2 boxes) | 236 | 1 |  |

- **Plain blocks** (`stretcher`, `header`, `voussoir-*`) carry the wall's masonry on their faces and broken stone on the beds, joints and backs that only a breach shows.
- **Voussoirs** are the blocks of a round tower of 8, 10 or 12 to a course. The body is the plain box; the drawn stone tapers towards the tower's middle, so the ring's joints close, and its outer face is curved, so the ring is round.
- **Dressed blocks** (`stretcher-plinth-left`, `voussoir-10-string` and so on) are the same bodies for a place of their own: `plinth` is the battered foot of a wall, `string` the corbelled course under its battlements, `quoin` a corner of large squared stones. `left` and `right` are the end that shows, seen from outside. The descriptor gives the body as `part` and the rest as `dress`.
- **`half`, `loop`, `merlon`** are cut stones with worn, chipped edges.
- **`arch`** is one of the two stones, front and back, that span the gate.
- **`door`** is a leaf of the gate, ironbound oak. The game hinges it. `door-split` and `door-broken` are the same leaf under a ram. **`bar`** is the oak beam behind the leaves, **`portcullis`** the iron-shod grid before them, `portcullis-broken` the same with its timbers snapped.
- **Decks** are the timber platforms on battlemented towers. **Roofs** are timbered shells, `r` for round towers, `s` for square ones; `roof-bay` is a 1.8 m length of the hall's gable, with its ridge along Z.
- **`fragment`** is what a broken block leaves, modelled for half extents of 1 and scaled to the body.
- **`trebuchet.frame`, `.arm`, `.chest` and `.pouch`** are its moving parts, one body each. `trebuchet` in the recipe holds the axle's height and the arm's lengths.
- **`ram.frame`, `.beam` and `.wheel`** are the ram: a house on wheels under a roof of planks and wet hides, the iron-headed beam that hangs in it, and one of its four wheels. `RAM` in the recipe holds where the beam's ropes hang and the wheels stand; the ropes are the game's.
- **`standard.pole` and `standard.cloth`** are the banner. The cloth is a grid the game waves; it carries the arms in its colour map.

## One wall, many bodies

The first kit gave every block its own stone face, worn all round, in one of four interchangeable variants of slightly different tone. Stacked, that was a grid of equal 1.2 × 0.6 m tiles, each with its own outline and shade: a checkerboard, not a wall. Now the rigid block and the stones one sees are two things:

- Each stone has one *panel* of masonry, 4.8 × 2.4 m, that repeats without a seam: coursed rubble and ashlar with courses of unequal height and stones of unequal length, or brickwork with its headers. Strata, lichen, mortar and repairs run across it.
- A block is a window of the panel, chosen by its place: `stretcher` variant `(course % 4) * 4 + floor(along / 2) % 4`, `header` (which end odd courses) `floor((course % 4) / 2) * 8 + along % 8`, `voussoir` `(course % 4) * 2 + along % 2`, with `along` in grid units from the left end seen from outside. The descriptor's `windows` says the same.
- So stones and joints run on across the blocks' edges, and those edges only appear when a block has moved. What it uncovers is rubble core, on sheets of its own.

| Before | After |
| --- | --- |
| ![The first kit's wall in the game](../review/siege-castle/game-wall-before.jpg) | ![The masonry in the game](../review/siege-castle/game-wall-after.jpg) |

**Collision:** `collisionProxies` are the body's solid boxes in the piece's frame, `fill` the solid share of them (a roof is a shell) and `mass` the body's mass in kilograms, from the material's `density`. Boulder and pouch have a `collisionSphere`. The cloth has none.

**Levels:** none. A block has about a hundred triangles, so half of them would save less than the draw calls of a second batch cost.

**Materials and textures:** three opaque materials, `siege-castle-stone` (limestone, sandstone), `siege-castle-stone-dark` (brick, granite) and `siege-castle-carpentry`, each on its own 2048 px KTX2 atlas (colour, normal, and occlusion, roughness and metalness). The kit standard's guide is one opaque material. Here a castle is built of one or two stones, so it draws two or three of them, and each stone gets half an atlas: a quarter for its panel, back and core sheets, a quarter for its cut stones. Cut stones, roofs and carpentry are built [high to low](high-to-low.md): a source with the real relief, a game mesh simplified from it, and object-space normals, occlusion and colour baked from the source. The panels are computed as height fields, whose normals and occlusion are derived at the same scale. There are no tangents. The kit costs 36 MB of texture memory and a 9.3 MB download, and one draw call a piece.

![The detailed source of a string course, its game mesh, and the game mesh with its baked normals](../review/siege-castle/high-to-low-string.jpg)

[Shade's workshop](shade-workshop.md) builds its pieces with `siege_castle.py`'s solids, surfaces and bake, so a change to those is a change to that kit too.

## Tests

[`test/blender/siege-castle`](../test/blender/siege-castle/siege-castle.test.ts) builds the kit and checks that:

- every stone has every block, and the kit's cost is inside its budget;
- the plain blocks come one for each place in the panel;
- each block fills its body and stays inside it but for a proud outer face or a sprung plank, and its mass follows its material;
- the bakes met their source.

## Using it

Siege pins the tar's SHA-256 and the manifest's, and writes its table of parts (sizes, masses) from the descriptor `siege-castle-descriptor`, so what is simulated and what is drawn have one source.
