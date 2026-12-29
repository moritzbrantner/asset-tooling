# Raid Defense settlement

A toy-like frontier town on 1 m cells for Raid Defense: the rolling release `raid-settlement`. It has every building of the game with three levels of its towers, the parts that aim and fire, building sites, damage and ruins, gates that open, the raiders' gates, roads, shots, stock, and the wood around the clearing. It goes with the [toy people](toy-people.md) and the [forest tiles](raid-forest.md).

![The pieces](../review/raid-settlement/pieces.jpg)

![In the game](../review/raid-settlement/game.jpg)

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-raid-settlement.ts --out <directory>
```

The build takes half a minute and needs no network, no LFS payloads and no KTX tool.

## What is in the release

| File | What |
| --- | --- |
| `raid-settlement.pieces.glb` | every piece as a node of its name, meshopt, 0.8 MB: what a browser game loads |
| `raid-settlement.descriptor.json` | per piece its triangles, its bounds and the numbers below |
| `raid-settlement.tar` | the same as a `gltf-resources-v1` bundle, uncompressed ([asset bundles](asset-bundles.md)) |

Metres, +Y up, fronts look along +Z. The origin is the middle of the cell on the ground, or, for a part that moves, where it turns. The Town Hall covers 3 × 3 cells, everything else one.

**One material, no texture.** The colour lies in the vertices, with the shade of the creases in it. The alpha of the vertex colour says how much a spot glows: 1 is not at all, 0 fully. A game that multiplies `1 - alpha` with its night gets windows, embers and flames that light up; others draw the material opaque and ignore it.

## Pieces

| Pieces | Numbers in the descriptor |
| --- | --- |
| `town-hall`, `sawmill`, `storage`, `house`, `workshop`, `outpost`, `gate`, each with `-hurt`; `town-hall-ruin` | `bars` (height for a health bar), `slots` (places for stock, in the order to fill them), `flag`, `smoke`, `fire`, `blade`, `bed`, `wheel`, `hinges` |
| `arrow-1` to `-3`, `cannon-…`, `precision-…`, `siege-…`, each with `-hurt` | `head` (where the turret stands), `crew` (siege) |
| `arrow-head`, `arrow-bow`; `cannon-head`, `cannon-barrel`; `precision-head`, `precision-bow`, `precision-arm`, `precision-bolt`, `string`; `siege-head`, `siege-arm` | `tilt` (where the upper part tilts on the head), `muzzle`, `arm`, `bolt`, `tip`, `cup` |
| `saw-blade`, `saw-log`, `grindstone`, `gate-leaf`, `flag`, `raid-flag`, `flame`, `smoke` | |
| `site`, `scaffold`, `frame-timber`, `frame-stone`, `outpost-walls`, `ruin-timber`, `ruin-stone` | `slots` (site) |
| `road-single`, `-end`, `-straight`, `-bend`, `-tee`, `-cross` | `opens` (the sides it goes on to: n is -z, e is +x) |
| `log`, `bundle`, `ammunition`, `loot`; `load` and `ammunition-load` for a person's arms | |
| `shot-arrow`, `shot-bolt`, `shot-ball`, `shot-boulder`; `raid-gate`; `campfire`; `wild-pine`, `wild-round` | `fires` (raid-gate) |

**A turret.** Put `<tower>-head` at the tower's `head` and turn it about Y. Put the upper part at the head's `tilt` and turn it about X. The ballista has one `precision-arm`: turn it half round about Z for the left side, and stretch `string` (1 m along +Z) from each arm's `tip` to the bolt.

**Building.** `site` with a few `log`s, then a frame in a `scaffold`, then the finished piece in the `scaffold`.

**Blue and gold is the settlement, red and black the raiders.** Roofs of shingle are the economy, stone and blue shields the defence.

## Costs

85 pieces, 58,000 triangles in the file. A tower has 800 to 2,000 triangles, a house 1,100, the Town Hall 3,100, a road tile 500. With instancing it is one draw call per kind of piece. There are no levels of detail: a settlement of sixty buildings is some 60,000 triangles.

## Editing

[`raid_settlement.py`](../adapters/blender/raid_settlement.py) has a function per piece, [`raid_settlement_shapes.py`](../adapters/blender/raid_settlement_shapes.py) what they are built of: beams, logs, boards, roofs, masonry, flags. A box with a `bevel` has rounded edges in its normals and no more points than without.

Every call lays one *part*. `hurt` makes the damaged variant from the same function: three burnt wounds, loose parts gone or hanging round them, soot on the rest. `loose=False` keeps a part in place.

[`raid_settlement_review.py`](../adapters/blender/raid_settlement_review.py) draws all pieces put together; its head says how to run it.

## Source

Original scripted geometry. Kenney's Castle Kit, Fantasy Town Kit and Retro Fantasy Kit and Quaternius' Medieval Village MegaKit (all CC0) were looked at first: their castles are stone, their siege engines stand on wheels as wide as a cell, their parts do not turn where a turret has to, and none has levels, building sites or damage in one style.
