# Field path tiles: a 2D family that connects

[#143](https://github.com/moritzbrantner/asset-tooling/issues/143): a textured 2D tile family of a dirt path through a field. It has every piece a grid of path cells needs: the bare field, four dead ends, two straights, four bends, four tees and a crossroads. Any two tiles that agree on an edge continue each other's pixels. It complements the flat grass/soil [corner tiles](transition-tiles.md) (#169), which describe a region's boundary by its corners. These tiles describe a network by its edges, so they have ends and junctions.

- **Parameters are data.** [`assets/recipes/field-path-tiles.json`](../assets/recipes/field-path-tiles.json) (schema [`field-path-tiles-recipe-v1`](../schemas/field-path-tiles-recipe-v1.schema.json)) declares every parameter, its seed groups, its variants and its preview layouts. It uses the [Outpost house family](outpost-house-recipe.md)'s format until [#1042](https://github.com/moritzbrantner/asset-tooling/issues/1042) settles the shared one. `bun scripts/build-field-path-tiles.ts params` lists it all as JSON.
- **Steps are operations.** A tile is `recipe.field-path.tile@1` and a preview layout is `recipe.field-path.composition@1`. Both are TypeScript operations with typed RGBA8 ports and JSON-Schema parameters (`FIELD_PATH_OPERATIONS`, [`src/field-path-tiles.ts`](../src/field-path-tiles.ts)), so they are workflow-editor nodes. The atlas is the existing `image.sprite-atlas@1`. Every step runs through `buildComponents` (#139).
- **No Blender, no release.** Nothing is published and no consumer changes. The consumer proof is a follow-up (below).

## The connection description

Each tile's `AssetRef.metadata.connection` (`field-path-connection-v1`) describes how it connects. It stays on the original sprite ref, which an atlas and its bundle keep, so a game reads ports from the tile itself and never from packing rectangles. `readFieldPathConnection` validates it, `canConnectFieldPaths` checks a pair, and `findFieldPathTile` looks up a piece in a selected set. That lookup fails on duplicates, on mixed appearances or sizes, and on a missing combination.

- **Pieces and ports.** A piece's code is four bits: north, east, south and west, clockwise. A `1` means the path crosses that edge's midpoint at the family's width. The ids run `path.0000` to `path.1111`, and the roles are:

  | Role | Codes |
  | --- | --- |
  | field | `0000` |
  | end | `1000`, `0100`, `0010`, `0001` |
  | straight | `1010`, `0101` |
  | bend | `1100`, `0110`, `0011`, `1001` |
  | tee | `1110`, `0111`, `1011`, `1101` |
  | cross | `1111` |

  Two neighbours connect when their facing bits agree and they share the appearance: the `appearance` id hashes size, width, edge, palette, furrows, light and seeds.
- **Cell.** Square, `size` pixels. The origin is the top-left corner, x runs right and y runs down. Sampling is at pixel centres. Every tile is opaque.
- **Turns redraw, never rotate.** `turnFieldPath(code, {quarterTurns, mirror: false})` turns a piece's ports clockwise: north goes to east. The turned piece is generated again rather than rotated, because the furrows and the light belong to the world. A pixel-rotated tile would turn the furrows across and light its bank from the wrong side.
- **Mirroring is refused** for the same reason.
- **Boundary sampling.** Every pattern is a function of the pixel's position in the world and repeats once per tile: the speckle, the edge's wander and the furrows. The noise is integer-hashed value noise on a lattice with a whole number of cells per tile. A tile also draws nothing beyond 0.45 of a tile from its centre lines. Half the path's width (or the dead end's turning circle), plus the softness and the wobble, must fit within that reach, or the manifest fails. So an edge's pixels depend on that edge's port and nothing else, and a tile's pixels are those of an endless field cut at its edges.
- **Pattern scale is the tile's, not the pixel's.** The same family at 32 px averages down from 64 px within 4 levels.

`evaluateFieldPathLayout` is the reference evaluator over a grid of codes, for previews and tests. It reports connections, mismatches (neighbours that disagree on an edge) and open edges (a path leaving the layout). The composition operation validates the selected family and rejects mismatched neighbours before assembling pixels; standalone layouts may have open edges, which remain in the report. Which tile a game draws where, and what is walkable, stay with the game. A rendered path makes nothing passable.

## Parameters and seed groups

| Key | Owner | Values |
| --- | --- | --- |
| `size` | tiles | 16–128 px per tile |
| `path.width`, `path.edge`, `path.wobble` | tiles | the path's width at an edge (tiles), its edge's softness and wander |
| `path.ruts` | tiles | 0–1: how dark the two wheel ruts are |
| `field.rows`, `field.direction` | tiles | 0–8 furrows per tile, running `north-south` or `east-west` |
| `light` | tiles | `north-west`, `north-east`, `south-east`, `south-west` |
| `end.turn` | ends | a dead end's turning circle (tiles); only the four ends read it |
| `palette.field`, `.furrow`, `.path`, `.rut` | tiles | sRGB colours |

The seed groups `ground` (the speckle) and `edge` (the edge's wander) are one stream each for the whole family. A tile's noise is a function of the pixel's world position and the group's seed, never of its piece, so every edge agrees.

There are two variants:

- `farm-track`: a rutted cart track between north–south furrows at 64 px, lit from the north-west, with turning circles at its dead ends;
- `meadow-path`: a narrow footpath through a meadow at 48 px, with no furrows or ruts and a paler path that wanders more.

The preview `lanes` is a 6 × 5 farm with three dead ends, straights both ways, two bends, a tee and a crossroads among bare field tiles.

## Components

| Component | Operation | Reads | Output |
| --- | --- | --- | --- |
| `tile.<code>` | `recipe.field-path.tile@1` | the shared appearance; an end also reads `end.turn` | one opaque RGBA8 tile, its connection in the ref |
| `atlas` | `image.sprite-atlas@1` | the selection, columns, 2 px padding, 1 px extrusion, no trim, top-left pivots | the atlas image and manifest; every sprite keeps its original ref |
| `preview.<name>` | `recipe.field-path.composition@1` | the preview's rows | the tiles it uses, laid out |

A tile reads nothing about where it is used. A selection, a generation order or an atlas packing never changes it. From `bun scripts/build-field-path-tiles.ts build` (2026-12-09), `farm-track`:

| Step | Executed | Reused | Bytes written |
| --- | --- | --- | --- |
| cold | all 16 tiles, the atlas, the preview | 0 | 1,024,475 |
| `end.turn` 0.3 → 0 (the dead ends) | `tile.0001`, `.0010`, `.0100`, `.1000`, the atlas, the preview | 12 tiles | 761,051 |
| repack to three columns | the atlas | 17 | 17,775 |
| select the 10 pieces the preview uses | the atlas | 11 | 11,294 |
| undo | nothing | 18 | 0 |
| cold, tiles in reverse order, fresh store | all 18 | 0 | 1,024,475 (the same objects as the first cold build) |

An edit that leaves the pixels alone (a turning circle smaller than the path) reruns its tiles and then reuses the atlas: their objects are unchanged.

The selected bundle (`sprite-atlas-png-v1`) holds only the 10 pieces the preview uses, plus their atlas: 11 resources in 14 files. It loads from the bundle alone with the producer's store deleted, and every sprite still reads as its original piece.

## Tests

`bun test test/field-path-tiles.test.ts` (no Blender, about 4 s) covers:

- **The manifest and its schema.** Invalid manifests fail naming their JSON path: off-step and out-of-range values, unknown choices, keys and seed groups, a path that reaches past 0.45 of a tile, and preview layouts that disagree on an edge, leave the layout, have ragged rows or carry a bad code.
- **Roles and turns.** They match a hand-written table, all 16 × 4 × 4 turn compositions agree, and mirroring is refused.
- **The evaluator.** It is checked over all 1,024 directed pairs (16 × 16 tiles × 4 sides).
- **Pixels against an independent renderer.** For each of the 512 directed pairs whose ports agree, the two assembled tiles match `renderFieldPathLayout` within one 8-bit level. That renderer draws the layout in world coordinates, at negative cells, with paths running between cell centres rather than per piece.
- **Seams measured on the bytes.** The mean difference across each of the 1,024 seams separates the pairs exactly: every agreeing seam is smoother than every disagreeing one.
- **Structure turns, the world stays.** With black field, white path and no wobble, a turned piece's path is its rotated path within 1 % of pixels. With furrows and light, the field away from both paths is byte-identical between a piece and its turn, while the rotated pixels match in under a fifth of it.
- **Pattern scale.** The family at 32 px is the family at 64 px averaged down (mean difference under 4 levels).
- **Atlas and bundle.**
  - Through a repack and a smaller selection, every sprite's `source` stays its tile's ref, with its id and connection, a top-left pivot and no trim.
  - The extrusion ring around every sprite repeats its edge pixels, so bilinear sampling at a tile's border never reads a neighbour, and the padding stays transparent.
  - Tiles from other appearances or sizes never connect, and a forged connection is rejected.
- **Components.** The dead ends' edit runs exactly four tiles. A repack and a selection run only the atlas. Undo runs nothing, and a reversed cold build in a fresh store gives the same objects. The preview equals the world renderer.

A deliberately broken renderer (noise seeded by the piece) fails the pixel test at once: `0000 north 0001: 22` levels.

## Review

[`review/field-path/farm-track.jpg`](../review/field-path/farm-track.jpg): the `lanes` preview at 16, 32, 64 and 96 px per tile, resampled bilinearly from the 64 px tiles as a game zooms. [`review/field-path/pieces.jpg`](../review/field-path/pieces.jpg): every piece of both variants, by role: field, ends and cross; straights and bends; tees. [`review/field-path/meadow-path.jpg`](../review/field-path/meadow-path.jpg): the meadow variant's preview.

![The farm track at four zooms](../review/field-path/farm-track.jpg)

## Run it

```sh
bun scripts/build-field-path-tiles.ts params
bun scripts/build-field-path-tiles.ts build --out <dir> [--variants farm-track,meadow-path]
bun test test/field-path-tiles.test.ts
```

`build` writes `<dir>/<variant>/`: `tiles/path.<code>.png`, `atlas.png`, `pieces.png`, `preview-<name>.png` and `preview-<name>.zooms.png`. It also writes `<dir>/report.json` (each step's components, the connection description and the selected bundle) and the bundle itself under `<dir>/store/<variant>/bundle`.

## Not yet

- **The consumer proof.** Puzzle-game-core's board would draw these tiles, chosen per cell from its own walkable cells, in `apps/web` only. That is a follow-up issue there (#143). The rules and level identities stay in its packages.
- **Mip levels.** A sprite atlas ships none, so only the atlas's own border is checked. A game that mips the atlas needs a gutter as wide as its last level.
- **Rounded inside corners.** A bend's path is the union of two straight runs, so its inner corner is sharp under the soft, wandering edge.
- **Variety within a piece.** Every tile of one piece is the same picture: the patterns repeat once per tile.
