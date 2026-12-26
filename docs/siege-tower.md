# Siege tower kit

A siege tower, the party that goes over its bridge and what a garrison burns it with, for [Siege](https://github.com/moenarch-games/siege) since its fifth milestone. It is built to the [kit standard](kit-standard.md) as one rolling release, `siege-tower` (`siege-tower.kit.tar`), beside [`siege-castle`](siege-castle.md), whose walls it is pushed up to, and [`siege-garrison`](siege-garrison.md), whose people it borrows the limbs and most movements of. It is a kit of its own so that neither of those two changes for it.

The recipes are [`siege_tower.py`](../adapters/blender/siege_tower.py) (the pieces and three movements) and [`siege_tower_atlas.py`](../adapters/blender/siege_tower_atlas.py) (their atlas). The figure, its cloth and its timber come from the garrison kit's recipes, the mesh tools from the [wasteland kit](wasteland-kit.md)'s. Nothing in it comes from a third party.

![The bridge down on a wall](../review/siege-tower/bridge.jpg)

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-siege-tower.ts [--textures full|half] --out <directory>
```

[`scripts/build-siege-tower.ts`](../scripts/build-siege-tower.ts) paints the atlas in one run, then builds every piece and level in a run of its own that takes the atlas pages as inputs. It needs KTX-Software's `ktx` CLI, but no network, GPU or LFS payloads.

## Pieces

Keys are `siege-tower.<piece>`. Metres, +Y up, right-handed; **+X is ahead**.

| Piece | What |
| --- | --- |
| `tower.base` | the chassis: sills, axles, a deck 1.05 m up and a bar to push at |
| `tower.wheel` | a wheel about its axle, 1 m across; battens show that it turns |
| `tower.storey-whole`, `-holed`, `-staved`, `-burnt` | one storey: boarded ahead and at the sides, open behind, where a ladder goes up. A few boards broken; the front stove in and a post snapped; charred, with embers |
| `tower.top-whole`, `tower.top-burnt` | what is round the upper floor, open ahead |
| `tower.bridge` | the bridge from its hinge along +X, its upper face at y = 0 |
| `tower.hides-1` … `-3` | wet hides over one storey: the front and gaps at the sides, all of it, doubled |
| `tower.curtain-1` … `-3` | hides before those who push, lower with every layer |
| `person.stormer` | the party: woad blue with a white bend, a dark cap over mail, a round shield and an axe |
| `arrow.fire`, `pot` | what is shot and thrown at it: an arrow with burning tow, a pot of burning pitch |

Storeys and hides are 1 m high. A game stretches them to the height it wants and stacks three, so one tower fits walls from 3 to 8 m. It changes a storey for its holed, staved or burnt one, and lets the bridge fall on a hinge 2.2 m ahead of the middle.

![Whole, under hides, holed, staved and burnt](../review/siege-tower/states.jpg)

## Movement

The stormer has the limbs of the garrison kit's people, with the same names and joints, so the clips of either kit fit the people of both. This kit adds what a storm needs: `climb` (a ladder that stands ahead), `cross` (a low run behind the shield) and `fight` (over and past the shield, or with whatever is in the hand). Everything else, from `push` to `fall` and `yield`, is `siege-garrison`'s. `hurt.head` and `hurt.arm` are bandages, shown on the wounded; there is no blood.

## Cost

| Piece | Triangles |
| --- | --- |
| stormer, near and far | 980, 368 |
| a storey, by its state | 746 to 942 |
| base, wheel, bridge, top | 684, 252, 412, 458 |
| hides, curtains | 84 to 188, 268 |
| fire arrow, pot | 98, 160 |

A whole tower under two layers of hides is about 5,900 triangles. One opaque material, two 1024 px pages, a 1 MB download.

## Descriptor

The `siege-tower-descriptor` attachment is on `siege-tower.person.stormer`. Every asset has its `bounds`, `footprint`, `lods` and `parts`; `placement` says how the parts of the tower go together. Nothing has a collision proxy: the tower's body is Siege's, which simulates it.

## Edit

Every piece is a function in the recipe, registered in `PIECES`; a surface names a cell of the atlas. [`siege_tower_review.py`](../adapters/blender/siege_tower_review.py) draws the party, every piece, the tower's states, the bridge down on a wall and a tower toppling straight from the recipe, without a build:

```sh
<blender> -b --factory-startup -P adapters/blender/siege_tower_review.py -- <directory> [party|parts|states|behind|bridge|toppling|far ...]
```

Its pictures are in [`review/siege-tower/`](../review/siege-tower/).
