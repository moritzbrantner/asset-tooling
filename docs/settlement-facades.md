# Settlement façades

Wall pieces for worldgen's buildings, made for a **top-down split** ([#1179](https://github.com/moritzbrantner/asset-tooling/issues/1179), worldgen#258, worldgen `docs/settlements.md`). worldgen turns a plot into a footprint, floor count and roof shape, then splits each façade into floors and bays, as CGA's `Subdiv` and `Repeat` do (Müller et al. 2006, CityEngine). This kit supplies the pieces that fill that split: wall panels that tile or stretch, window and door bays, outer corners and a plinth. Any footprint works and the outline always comes from above. The fixed compositions of `outpost-kit` give way to these pieces. Roofs follow in their own pieces. The era is medieval; later eras add finishes under the same descriptor.

The kit is built to the [kit standard](kit-standard.md) in one rolling release, `settlement-facades` (`settlement-facades.kit.tar`).

```sh
git lfs pull --include="assets/canonical/poly-haven.old-planks-02-diff-2k-jpg/**,assets/canonical/poly-haven.broken-wall-di*/**,assets/canonical/quaternius.medieval-village-megakit-standard.t-plaster-basecolor-png/**"
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-settlement-facades.ts [--textures full|half] --out <directory> [--only <key,...>]
```

[`scripts/build-settlement-facades.ts`](../scripts/build-settlement-facades.ts) builds the pieces from [`adapters/blender/settlement_facades.py`](../adapters/blender/settlement_facades.py). It encodes every texture as KTX2 and packs the tar with three files:
- `descriptor.json`, also attached to the first piece as `settlement-facades-descriptor`;
- `lineage.json`;
- `export.ref.json`.

`--only` builds part of the kit; keys work with or without the `settlement-facades.kit.` prefix. Two environment variables write review files:
- `ASSET_TOOLING_FACADES_REVIEW=<dir>` writes every level with PNG textures, and the descriptor;
- `ASSET_TOOLING_HIGH_TO_LOW_REVIEW=<dir>` writes each piece's triptych.

## Filling a split

Units are metres, +Y up, right-handed. Every piece runs along **+X from its pivot**. The pivot is on the façade's outer plane (z = 0) at its floor's level (y = 0). +Z is outside, and the wall's body lies behind the face towards −Z. Only what is seen is built: the outer face, the openings' reveals and what stands proud of the face (shutters, sills, a threshold, frame timbers). Neighbours, floors and the roof hide the rest.

To fill one floor of one finish along a footprint edge of length E, corner to corner:

1. **Corners at both ends.** An outer `corner`'s pivot is the building's outer corner. Its +X face ends at the pivot, and its second face runs along −Z on the plane x = 0. Going round the footprint with the outside on the left, each corner ends one façade and starts the next. The corner at an edge's start is the previous edge's corner, so its −Z face is the edge's first `corner.length` metres.
2. **Bays between them.** The bays fill E − 2c, where c is the corner's `facade.length`. Give each bay its nominal `facade.length`, then scale them all along +X by s = (E − 2c) / Σ nominal. Keep s inside every bay's `stretch` range by adding or dropping `wall` bays: a wall panel tiles at 1 m and stretches 0.75–1.5, so any edge fits (`fitRunEdge` in [`scripts/fitted-kit.ts`](../scripts/fitted-kit.ts) is the reference). Windows and doors have `stretch.mode: "piers"`: the opening and its shutters, between `stretch.rigid`, keep their size if only the piers on either side are scaled. A consumer that cannot split a piece scales it whole, within its range.
3. **Floors stack** at multiples of the floor height. Scale every piece of a floor along +Y by its height ÷ `facade.floor` (2.7 m), within `facade.floorStretch` (0.85–1.2). Floors may change finish: a stone ground floor under a half-timbered upper floor is the common medieval house.
4. **The plinth** (`stone.plinth`) runs under the ground floor along every façade. Its top (`top`, 0.15 m) sits at the floor's level and it reaches `foot` (−1.3 m) below. It stands `proud` (6 cm) of the face, and its pivot is at the floor's level. Scale it along +X like a wall. Bury whatever the ground covers: worldgen lifts a floor on a foundation of up to 1.3 m on sloping ground.
5. **Doors.** A door's `entrance.point` is its threshold: a path or the street meets the façade there, at y = 0.
6. **Collision.** Proxies are `solid` boxes in the piece's frame, through the wall's thickness (`facade.thickness`) behind the face. Scale them with the piece. Openings stay clear. The building's interior, floors and roof are the consumer's.

The descriptor's `split` states the rule. Each piece carries these fields:

| Field | Meaning |
| --- | --- |
| `facade.finish`, `facade.role` | `plaster`, `half-timber` or `stone`; `wall`, `window`, `door`, `corner` or `plinth` |
| `facade.length` | the nominal length along +X: a 1 m wall, 1.6 m window and door bays, the corner's face (0.3 m plaster, 0.8 m half-timber, 0.42 m stone) |
| `facade.stretch` | `axis: "x"`, `min`, `max` and `mode`. Walls and the plinth `scale` 0.75–1.5. Windows (1.3–2.4 m) and doors (1.35–2.4 m) stretch by `piers` and keep `rigid` (an x range) at its size. Corners don't stretch (`null`) |
| `facade.opening` | windows and doors: the opening's x and y ranges |
| `facade.floor`, `facade.floorStretch` | the floor height the piece is built for, and the vertical scale range |
| `facade.thickness` | the wall's thickness behind the face, for collision and for meeting floors |
| `facade.era` | `medieval` |
| `snaps` | `start` (the pivot), `end` (the next piece's pivot: `[length, 0, 0]`, or a corner's `[0, 0, −length]`) and `top` (the next floor) |
| `entrance` | doors only: the threshold point and the opening's width |

## Pieces

Each key is `settlement-facades.kit.<finish>.<role>`, for the three finishes:

- **plaster**: lime-washed render, greyed by splash at the foot;
- **half-timber**: a dark oak frame with plastered infill;
- **stone**: coursed rubble.

| Role | What it is |
| --- | --- |
| `wall` | a blank panel a floor high. Half-timber has close studding every 0.5 m between sill and top plate, and a rail at mid height. Every panel looks the same tiled either way round, because the braces stand at the corners |
| `window` | a casement with a mullion and transom, dark glazing, a sill board and two board-and-ledge shutters folded open against the face. In stone it has a dressed lintel and sill stone; in half-timber, studs at its sides and rails above and below |
| `door` | a planked oak door with two ledges and iron strap hinges in its frame, on a worn stone threshold |
| `corner` | an outer corner. Stone has quoins, alternately long and short up the arris; half-timber, a corner post with a brace up each face from the sill |
| `stone.plinth` | the footing under any finish: a rubble face proud of the wall, under a chamfered top course |

Triangles per level, LOD0 to the last (measured 2026-12-22). Every piece passes the LOD policy (`lodChain`); none needs an exemption. A blank wall is a couple of quads: its whole surface comes from the bake. A chain may end at LOD0 once a level has 64 triangles or fewer. The doors and the stone window end on the recipe's coarse level, where a collapse would open holes in the reveals.

| Piece | Triangles | Source | Bake |
| --- | --- | --- | --- |
| `plaster.wall` | 12 | 24,254 | 256 px, 1.1 cm a texel (2.7 m²) |
| `plaster.window` | 184 → 92 → 46 | 34,906 | 256 px, 1.2 cm a texel (6.9 m²) |
| `plaster.door` | 162 → 80 → 16 (coarse) | 254,314 | 256 px, 1.4 cm a texel (7.8 m²) |
| `plaster.corner` | 12 | 14,480 | 128 px, 2.1 cm a texel (1.6 m²) |
| `half-timber.wall` | 42 | 95,978 | 256 px, 1.2 cm a texel (6.4 m²) |
| `half-timber.window` | 226 → 113 → 56 | 159,582 | 512 px, 0.8 cm a texel (13.0 m²) |
| `half-timber.door` | 198 → 99 → 46 (coarse) | 347,974 | 512 px, 0.9 cm a texel (13.6 m²) |
| `half-timber.corner` | 58 | 107,540 | 512 px, 0.6 cm a texel (8.8 m²) |
| `stone.wall` | 54 | 25,474 | 256 px, 1.1 cm a texel (2.7 m²) |
| `stone.window` | 284 → 141 → 70 → 14 (coarse) | 35,058 | 256 px, 1.3 cm a texel (7.4 m²) |
| `stone.door` | 204 → 101 → 50 | 21,492 | 256 px, 1.4 cm a texel (8.2 m²) |
| `stone.corner` | 232 → 116 → 58 | 21,854 | 512 px, 0.6 cm a texel (8.5 m²) |
| `stone.plinth` | 38 | 13,526 | 128 px, 1.2 cm a texel (1.5 m²) |

**Cost** (`releases/settlement-facades.json`): measured 26 materials, 11.9 MiB of texture memory, a 3.2 MiB download, at most 284 triangles and 3 draw calls per entry. The budget allows 28, 13, 3.6, 320 and 3.

### High to low

Every piece is built [high to low](high-to-low.md). The recipe builds each piece twice from the same seeded keys:

- **level 0**, the game mesh: plaster faces as single quads, rubble faces on a 0.34 m grid split at every repeat of the rubble cell, and frame members, boards and dressed stones as flat-shaded boxes;
- **`source`**, the detailed source: the render on a 1.5 cm grid displaced by its trowel undulation and sand grain, and the rubble relieved from the scan's height.

The shared fitted-kit steps (`scripts/fitted-kit.ts`) detail the source further with `mesh.high-to-low.source@1`: plaster crazing for the plaster and half-timber pieces, and chips and fractures for stone. They bake object-space normals and occlusion onto `TEXCOORD_1` and collapse lod1 to lod3 from the baked LOD0. Where a collapse loses the silhouette, the recipe's coarse level (`level 2`) ends the chain on the plain atlas materials. That level has no reveals, frames or shutters, and one quad per face.

## Materials and reuse

The recipe declares [`village_garden.py`](../adapters/blender/village_garden.py) as its input `garden`. It builds with that recipe's timber and stone atlases, oak cells and rubble scan relief, as [settlement-bridges](settlement-bridges.md) does. It uses three materials, all CC0 and catalogued:

- `settlement-facades-timber`: the garden's oak boards (Poly Haven `old_planks_02`), tinted to a dark weathered oak for frame timbers. Doors, shutters and window frames keep the silvered tone, and the cell's iron serves for strap hinges and glazing;
- `settlement-facades-stone`: Poly Haven's `broken_wall` scan. Faces use the rubble cell, which tiles across and up a face, anchored at the piece's origin, so window piers and the walls beside them course together. Quoins, lintels and thresholds use the jointless cell;
- `settlement-facades-plaster`: Quaternius's Medieval Village MegaKit plaster (`T_Plaster_BaseColor`), half desaturated and regraded to lime wash. It tiles every 2 m.

## Editing

The sizes are tables at the top of the recipe:
- `FLOOR`, `THICK`, `WALL`, `WINDOW`, `DOOR`, `CORNER` and `PLINTH` set the pieces' sizes;
- `BEAM` and `OAK_TONE` set the frame;
- `PLASTER_STEP` and `PLASTER_RELIEF` set each level's plaster grid, and the `FACE_STEP` and `RELIEF` set in `setup` its rubble;
- `TRIANGLE_BUDGET` sets the full-detail ceilings, which the build also checks.

To shape a piece interactively, load `kit_common.py`, `village_garden.py` and `settlement_facades.py` as modules in a live Blender, then call `setup(garden, common)` and `build(piece, collection, paths, level)`, as for the bridges.

A new finish (brick, a later era's render) adds its surface to `surface` and `with_opening` and its name to `FINISHES`. A new role (a gable end, a jetty, an inner corner) adds a builder to `piece`. The split rule, the high-to-low steps and the descriptor stay as they are.

## Review

Images in [`review/settlement-facades/`](../review/settlement-facades/) show the built LOD0 GLBs before the KTX2 pass. Blender's importer cannot show the object-space maps, so these renders leave them out; the triptychs show them.

Three houses on one street line, filled by the split rule with `fitRunEdge`'s wall bays added where a run needs them: a stone ground floor under a half-timbered floor (7 × 5 m and 6 × 6 m), a two-storey plaster house (9 × 5.5 m) and a one-storey half-timbered cottage (5 × 5 m). The importer's custom normals are cleared, because the bake re-averages vertex normals that only its object-space map corrects, and the faces are flat.

- `street.jpg`: the street at eye level;
- `game.jpg`: at about the Greyhaven game camera (16 m, 0.42 rad pitch). With no roofs yet, the houses are open shells from above;
- `close.jpg`: the stone and half-timber house close up;
- `triptych-stone-window.jpg`, `triptych-half-timber-corner.jpg`: source, game mesh and game mesh with its maps. At the game camera the stone window measures IoU 0.999 and a colour difference of 8.4 without its maps and 5.8 with them; the half-timber corner 0.999, 7.1 and 1.6.

These are provisional (Decision 7.1.4): the owner reviews them in their own time, and they go once accepted (Decision 7.1.11).

## Not yet

- Roofs: gable and hip sections that stretch to any span, ridge and hip caps, eaves and verges, chimneys. They come next under #1179.
- Inner corners, gable-end walls, jetties (an upper floor stepping out over the one below) and a brick finish.
- No consumer uses the kit yet. worldgen would fill its façade splits by the rule above in place of `outpost-kit`'s fixed houses.
