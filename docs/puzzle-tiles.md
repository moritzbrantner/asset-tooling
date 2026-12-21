# Puzzle tiles

Part of [#135](https://github.com/moritzbrantner/asset-tooling/issues/135), for puzzle-game-core#15. This is a small original tile set for a Sokoban board and a Lights Out board. Each tile is editable SVG with PNGs derived from it.

- **Source:** the tile recipes in [`src/puzzle-tiles.ts`](../src/puzzle-tiles.ts). Each tile is a list of procedural vector shapes (`vector.procedural.rounded-rect`, `circle`, `ring`, `star`) on one 64 × 64 canvas. `vector.compose@1` stacks them into one editable SVG, and `image.vector.rasterize@1` derives straight-alpha PNGs at 32, 64 and 128 px with no padding ([vector artwork](vector-artwork.md)). There is no randomness, no third-party art, no model, no Blender and no GPU.
- **Release:** one rolling release, `puzzle-tiles` (Atlas Decision 7.1.5), never a numbered one. No consumer pins it yet, so it isn't listed in `consumers.json`.

```sh
bun scripts/build-puzzle-tiles.ts --out <directory>
```

It writes these files:

- `<directory>/puzzle-tiles.tar` and `.sha256`: a [static-glb-png-v1](asset-bundles.md) package with every PNG, keyed `<game>.<role>` with variant `32px`, `64px` or `128px`. It is about 62 KB.
- `<directory>/<key>.svg`: the editable SVG of each tile. The static profile does not carry SVG, so the SVGs ship as release files next to the tar, and the descriptor pins each one by sha256.
- `<directory>/puzzle-tiles.descriptor.json`: lists the tiles, their layering, cues, SVG pins and PNG pins. [`schemas/puzzle-tiles-descriptor-v1.schema.json`](../schemas/puzzle-tiles-descriptor-v1.schema.json) is its schema.
- `<directory>/lineage.json` and `export.ref.json`.
- `<directory>/review/board.png`: a sample Sokoban level and a sample Lights Out board at each size, in colour and in greyscale. It is not uploaded.

A rebuild packs the same tar bytes. [`review/puzzle-tiles/board.jpg`](../review/puzzle-tiles/board.jpg) is a copy of the review board: 32, 64 and 128 px from left to right, colour on top and greyscale below.

## Tiles

A cell draws its `base` tile, then its `overlay` tile, if it has one. Base tiles are opaque edge to edge. Overlays are transparent around their mark, and their transparent texels are `0,0,0,0`, so filtering adds no colour fringe.

| Key | Layer | Cue that doesn't depend on colour |
| --- | --- | --- |
| `sokoban.floor` | base | smooth slab with a grout border |
| `sokoban.wall` | base | dark running-bond bricks |
| `sokoban.goal` | overlay | hollow bullseye ring with a centre dot |
| `sokoban.crate` | overlay | framed square with an X brace |
| `sokoban.crate-on-goal` | overlay | framed square with a five-point star instead of the X |
| `sokoban.player` | overlay | filled round body with two eyes |
| `lights-out.off` | base | dark button with a hollow, unlit bulb ring |
| `lights-out.on` | base | bright button with a filled many-pointed burst |

Every tile differs from the other tiles of its game by shape or mark, not only by hue. The greyscale half of the review board shows this. To add a game or a tile, add its entry to `PUZZLE_TILES`. The build, descriptor, package and tests pick it up. A new game also needs its name in the schema's `game` enum.

## Consumer use

puzzle-game-core owns placement, sizing and any animation. It should vendor the PNG size it draws, or the SVGs, into `apps/web` after verifying the tar against its pin with `bun scripts/pack-asset-bundle.ts --verify puzzle-tiles.tar --ref export.ref.json` ([asset-bundles.md](asset-bundles.md#release-distribution-and-consumer-pinning)). Offline play then needs no generation and no asset-tooling runtime. When it pins the release, add it to [`consumers.json`](../consumers.json).

## Tests

`test/puzzle-tiles.test.ts` runs in the ordinary `bun test` gate. It needs no Blender. It checks the following:

- the tar verifies against its ref, and its manifest has every tile at every size;
- the descriptor conforms to its schema, and every SVG and PNG matches its pin;
- every SVG stays in the editable rasterizable subset;
- base tiles are fully opaque; overlay corners are transparent; transparent texels carry no colour;
- tiles of one game and layer differ in greyscale at 32 px;
- an independent rebuild packs the same tar.

`test/vector-artwork.test.ts` covers `vector.compose@1`.

## Not done here

- Adoption in puzzle-game-core and the UI reward component, and approval at gameplay scale (consumer acceptance in #135).
- A sprite atlas of the tiles. Consumers can pack one with `image.sprite-atlas@1` ([sprite atlases](sprite-atlases.md)) if they need it.
