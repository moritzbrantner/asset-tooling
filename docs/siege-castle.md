# Siege castle kit

The blocks, roofs, gate doors, banner and trebuchet of Siege, where the player breaks a castle stone by stone ([#1357](https://github.com/moritzbrantner/asset-tooling/issues/1357), for [moenarch-games/siege](https://github.com/moenarch-games/siege)). It is built to the [kit standard](kit-standard.md), and in one way unlike the other masonry kits: **every piece is one rigid body**. Siege generates a castle from a seed out of these pieces, simulates each, and draws the same piece where the body is. So the descriptor's boxes are the bodies, and a piece neither sticks out of its body nor leaves a gap in it.

It is a reproducible Blender recipe, [`adapters/blender/siege_castle.py`](../adapters/blender/siege_castle.py), in one rolling release, `siege-castle` (`siege-castle.kit.tar`). It is original procedural work with no third-party sources.

![A castle of limestone, as Siege's camera sees it](../review/siege-castle/castle-limestone.jpg)

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-siege-castle.ts [--textures full|half] --out <directory>
```

[`scripts/build-siege-castle.ts`](../scripts/build-siege-castle.ts) runs the recipe twice, once per atlas, splits each result into one asset per piece, writes the descriptor and encodes the atlases to KTX2. It needs KTX-Software's `ktx` CLI, but no network, GPU or LFS payloads. [`siege_castle_review.py`](../adapters/blender/siege_castle_review.py) lays the built pieces out and renders the pictures in [`review/siege-castle`](../review/siege-castle).

## Pieces

Keys are `siege-castle.kit.<material>.<part>.<variant>`. Variants of a part are interchangeable: Siege picks one per block, so a wall does not repeat itself. Metres, +Y up, right-handed; a piece's face looks along +Z. The grid is 0.6 m.

| Material | Part | Size of the body (m) | Triangles | Variants | Mass (kg) |
| --- | --- | --- | --- | --- | --- |
| four stones | `arch` | 4.2 × 1.2 × 0.6 (3 boxes) | 792 | 1 | 3,888–5,616 |
| granite | `boulder` | radius 1, scaled | 320 | 2 |  |
| four stones | `fragment` | 2 × 2 × 2, scaled | 68–76 | 3 |  |
| four stones | `half` | 0.6 × 0.6 × 0.6 | 60–64 | 2 | 389–562 |
| four stones | `header` | 0.6 × 0.6 × 1.2 | 60–64 | 2 | 778–1,123 |
| four stones | `loop` | 1.2 × 0.6 × 0.6 | 144–148 | 1 | 778–1,123 |
| four stones | `merlon` | 1.2 × 0.9 × 0.4 | 132–160 | 2 | 778–1,123 |
| four stones | `stretcher` | 1.2 × 0.6 × 0.6 | 60–68 | 4 | 778–1,123 |
| four stones | `voussoir-10` | 1.2 × 0.6 × 0.6 | 60–64 | 1 | 778–1,123 |
| four stones | `voussoir-12` | 1.2 × 0.6 × 0.6 | 60–64 | 1 | 778–1,123 |
| four stones | `voussoir-8` | 1.2 × 0.6 × 0.6 | 64 | 1 | 778–1,123 |
| tile, slate | `fragment` | 2 × 2 × 2, scaled | 64–76 | 3 |  |
| tile, slate | `roof-bay` | 5.08 × 3 × 1.79 (3 boxes) | 16 | 1 | 3,445–3,828 |
| tile, slate | `roof-r10` | 3.73 × 3.7 × 3.73 (3 boxes) | 116 | 1 | 3,664–4,072 |
| tile, slate | `roof-r12` | 4.33 × 4.3 × 4.33 (3 boxes) | 132 | 1 | 5,733–6,370 |
| tile, slate | `roof-r8` | 3.12 × 3.1 × 3.12 (3 boxes) | 100 | 1 | 2,147–2,386 |
| tile, slate | `roof-s2` | 2.79 × 2.2 × 2.79 (3 boxes) | 68 | 1 | 1,219–1,354 |
| tile, slate | `roof-s3` | 3.81 × 3.2 × 3.81 (3 boxes) | 68 | 1 | 3,304–3,671 |
| timber | `deck-r10` | 2.8 × 0.18 × 2.8 | 60 | 1 | 1,058 |
| timber | `deck-r12` | 3.4 × 0.18 × 3.4 | 60 | 1 | 1,561 |
| timber | `deck-r8` | 2.3 × 0.18 × 2.3 | 60 | 1 | 714 |
| timber | `deck-s2` | 2.1 × 0.18 × 2.1 | 60 | 1 | 595 |
| timber | `deck-s3` | 3.3 × 0.18 × 3.3 | 60 | 1 | 1,470 |
| timber | `deck-s4` | 4.5 × 0.18 × 4.5 | 60 | 1 | 2,734 |
| timber | `deck-s5` | 5.7 × 0.18 × 5.7 | 60 | 1 | 4,386 |
| timber | `door` | 1.6 × 3.3 × 0.14 | 60 | 2 | 554 |
| timber | `fragment` | 2 × 2 × 2, scaled | 68 | 3 |  |
| trebuchet | `arm` | 0.44 × 0.56 × 9.6 | 416 | 1 |  |
| trebuchet | `chest` | 1.3 × 1.3 × 1.3 | 220 | 1 |  |
| trebuchet | `frame` | 3.9 × 6.2 × 10.8 | 2632 | 1 |  |
| trebuchet | `pouch` | none | 190 | 1 |  |
| standard | `cloth` | none | 288 | 1 |  |
| standard | `pole` | 1.1 × 5 × 1.1 (2 boxes) | 236 | 1 |  |

- **Blocks** are dressed on their beds and joints and worn on their faces: chamfered and chipped edges, tooling, lichen and grime low down. A brick block is a bonded piece of brickwork, 0.10 m to a course.
- **Voussoirs** are the blocks of a round tower of 8, 10 or 12 to a course. The body is the plain box; the drawn stone tapers towards the tower's middle, so the ring's joints close.
- **`arch`** is one of the two stones, front and back, that span the gate.
- **`door`** is a leaf of the gate, ironbound oak. The game hinges it.
- **Decks** are the timber platforms on battlemented towers. **Roofs** are timbered shells, `r` for round towers, `s` for square ones; `roof-bay` is a 1.8 m length of the hall's gable, with its ridge along Z.
- **`fragment`** is what a broken block leaves, modelled for half extents of 1 and scaled to the body.
- **`trebuchet.frame`, `.arm`, `.chest` and `.pouch`** are its moving parts, one body each. `trebuchet` in the recipe holds the axle's height and the arm's lengths.
- **`standard.pole` and `standard.cloth`** are the banner. The cloth is a grid the game waves; it carries the arms in its colour map.

**Collision:** `collisionProxies` are the body's solid boxes in the piece's frame, `fill` the solid share of them (a roof is a shell) and `mass` the body's mass in kilograms, from the material's `density`. Boulder and pouch have a `collisionSphere`. The cloth has none.

**Levels:** none. A block has about a hundred triangles, so half of them would save less than the draw calls of a second batch cost.

**Materials and textures:** two opaque materials, `siege-castle-stone` and `siege-castle-carpentry`, each on its own 2048 px KTX2 atlas (colour, normal, and occlusion, roughness and metalness). The kit standard's guide is one opaque material. This kit has a second because the four stones fill the first at 2 cm a texel, and every castle shows only one or two stones but always timber. The pieces are built [high to low](high-to-low.md): a source with the real relief, a game mesh simplified from it, and object-space normals, occlusion and colour baked from the source. There are no tangents. The kit costs 24 MB of texture memory and a 6.6 MB download, and one draw call a piece.

![A block's detailed source, its game mesh, and the game mesh with its baked normals](../review/siege-castle/high-to-low-stretcher.jpg)

## Tests

[`test/blender/siege-castle`](../test/blender/siege-castle/siege-castle.test.ts) builds the kit and checks that:

- every stone has every block, and the kit's cost is inside its budget;
- each block fills its body and stays inside it, and its mass follows its material;
- the bakes met their source.

## Using it

Siege pins the tar's SHA-256 and the manifest's, and writes its table of parts (sizes, masses) from the descriptor `siege-castle-descriptor`, so what is simulated and what is drawn have one source.
