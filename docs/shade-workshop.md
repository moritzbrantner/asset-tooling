# Shade workshop kit

A plaster caster's workshop at night, for [Shade](https://github.com/moenarch-games/shade), where the player walks through a room and as a shadow over the shadows on its wall. It is built to the [kit standard](kit-standard.md), with one rule of its own: **what is seen, what is bumped into and what casts the shadow are one shape**. The player stands on a cast's shadow, so a piece neither sticks out of the hulls its shadow is projected from nor leaves a gap in them.

It is a reproducible Blender recipe, [`adapters/blender/shade_workshop.py`](../adapters/blender/shade_workshop.py), in one rolling release, `shade-workshop` (`shade-workshop.kit.tar`). It is original procedural work with no third-party sources. The setting is the game's current proposal, not the owner's decision; that its hero makes for a knight's armour is decided.

![A room, as the game's camera sees it](../review/shade-workshop/room.jpg)

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-shade-workshop.ts --out <directory>
```

[`scripts/build-shade-workshop.ts`](../scripts/build-shade-workshop.ts) runs the recipe, splits the result into one asset per piece, writes the descriptor and encodes the atlas to KTX2. It needs KTX-Software's `ktx` CLI, but no network, GPU or LFS payloads. [`shade_workshop_review.py`](../adapters/blender/shade_workshop_review.py) lays the built pieces out and renders the pictures in [`review/shade-workshop`](../review/shade-workshop).

## Pieces

Keys are `shade-workshop.kit.<piece>`, with `.<variant>` where there are several. Metres, +Y up, right-handed; a piece's face looks along +Z.

| Piece | Size (m) | Triangles | Use |
| --- | --- | --- | --- |
| `crate` | 1 × 1 × 1 | 972 | pushed |
| `steps` | 1.6 × 1.6 × 0.7 | 576 | pushed; its shadow is a stair |
| `hand` | 1.7 × 1.43 × 0.6 | 2886 | pushed; the finger's shadow is a beam |
| `arch` | 2.4 × 1.9 × 0.4 | 1336 | pushed; its shadow is a bridge |
| `drum` | 0.9 × 0.8 × 0.9 | 716 | a column drum, pushed |
| `frieze` | 2.2 × 1 × 0.48 | 2084 | pushed; broadside its shadow is a bridge, end on a narrow post |
| `wing` | 1.6 × 1.72 × 0.6 | 1676 | pushed; broadside its shadow is a stair, end on a thin post |
| `amphora` | 0.4 × 0.62 × 0.4 | 764 | carried |
| `lamp.stand`, `lamp.low`, `lamp.lantern` | 1.54, 0.54 and 0.43 high | 748–1652 | dragged, dragged, carried |
| `lamp.head`, `lamp.pole`, `rail.bar`, `rail.hanger`, `crank` | | 36–764 | a lamp on a mast or a rail, and what moves it |
| `clockwork`, `clockwork.key` | 0.36 × 1 × 0.32 | 1340, 640 | wound by the player to set a lamp going; the key turns while it runs |
| `trolley.lamp`, `rail.stop` | 0.35 across | 1312, 248 | a lamp on two wheels that runs under `rail.bar`, and the buffers at the ends of its way |
| `hoist.lamp`, `hoist.weight`, `hoist.pulley`, `hoist.cord`, `hoist.guide`, `hoist.stop` | | 28–1038 | a lamp that sinks as its counterweight rises, down a rod with a collar at each end of the way |
| `pendulum.lamp`, `pendulum.pivot`, `pendulum.rod` | | 28–652 | a lamp that swings |
| `cart` | 1.5 × 0.24 × 1.1 | 2540 | carries a cast along a track |
| `track.bar`, `track.sleeper`, `track.stop` | | 60–356 | the cart's track and the buffers at its ends |
| `table`, `table.base` | 1.44 across, 0.24 high | 2062, 992 | turns a cast; the ring of marks on its base shows how far |
| `cradle`, `cradle.frame`, `cradle.rope`, `beam` | 1.5 × 1.1 | 36–1332 | a platform on four ropes that rises and sinks or swings, and the timber it hangs from |
| `armour.stand`, `armour.legs`, `armour.breast`, `armour.helm`, `armour.shield` | 1.82 high together | 140–1472 | a suit of armour that comes apart: on the stand the legs begin at 0.06 m, the breastplate at 0.82 m, the helm at 1.46 m, and the shield stands beside it; then the pieces are pushed or carried |
| `lantern.housing` | 0.34 × 0.48 × 0.34 | 1232 | a lantern with one open side, which turns |
| `turntable` | 2.2 across | 1598 | under a thing that only turns |
| `door.frame`, `window.frame`, `window.leaf`, `window.pull` | | 240–676 | the way out; a window with its shutters |
| `floor.board` (4), `ledge.bracket` | | 60, 236 | floors and ledges of any size |
| `dress.mask`, `dress.shelf`, `dress.tools` | | 1274–1504 | on the brick walls, where they cast nothing the player walks on |
| `figure.*` | 1.35 high | 3242 | the player: a jointed lay figure in a hat and scarf |

- **Things** state their solid boxes in `collisionProxies` and the convex pieces of their shadow in `shadowHull`. The game projects those hulls from its lamps; it does not read a shadow map.
- **Lamps** state in `light` where they burn. They are slim and cast nothing in the game. The kit draws no flame: the game adds what glows.
- **Lamps that move** come in parts that move on their own. The game lays rail, cord, rod and guide as long as the way is, and moves the lamp, the counterweight and the key; `placement` says where each part turns or hangs. A buffer or a collar stands at each end, so that the way can be read in the room.
- **What carries a cast** (`cart`, `table`, `cradle`) states its deck in `collisionProxies` and `shadowHull` as a thing does, and its deck's height is where a cast's floor goes. The game lays track, ropes and beam as long as the way is.
- **The figure** comes as ten rigid parts, which the game poses with the descriptor's `joints`: standing, walking, jumping, pushing, carrying, and turning into the wall. The same parts pressed flat and black are its shadow, so both forms have one silhouette.
- **Rooms** are generated in any size, so floors, ledges, masts and rails are laid out and scaled by the game. `placement` says where each such piece has its origin.

![The figure's poses, and the same parts as a shadow](../review/shade-workshop/figure.jpg)

![Everything that carries a lamp that moves by itself](../review/shade-workshop/pieces-works.jpg)

| | |
| --- | --- |
| ![A lamp on a rail with a buffer at each end](../review/shade-workshop/works-trolley.jpg) | ![A lamp on a hoist, its counterweight risen](../review/shade-workshop/works-hoist.jpg) |
| ![A lamp on a rod, swung out](../review/shade-workshop/works-pendulum.jpg) | ![A lantern with one open side, turned to the wall](../review/shade-workshop/works-lantern.jpg) |

![What carries a cast](../review/shade-workshop/pieces-carriers.jpg)

![A suit of armour in its pieces](../review/shade-workshop/pieces-armour.jpg)

One lamp stands still and the cast moves; the same wall at two moments:

| | |
| --- | --- |
| ![A cart with the steps at one end of its track](../review/shade-workshop/moves-cart-0.jpg) | ![The cart at the other end](../review/shade-workshop/moves-cart-2.jpg) |
| ![The frieze on the table, broadside to the wall](../review/shade-workshop/moves-table-0.jpg) | ![The frieze end on](../review/shade-workshop/moves-table-2.jpg) |
| ![The hand on a platform, down](../review/shade-workshop/moves-hoist-0.jpg) | ![The platform risen](../review/shade-workshop/moves-hoist-2.jpg) |
| ![The wing on a swinging platform](../review/shade-workshop/moves-swing-0.jpg) | ![The platform swung the other way](../review/shade-workshop/moves-swing-2.jpg) |

**Levels:** none. A room holds a handful of pieces, all of them within about 15 m of the camera.

**Material and textures:** one opaque material, `shade-workshop`, on a 2048 px KTX2 atlas (colour, normal, and occlusion, roughness and metalness), a quarter each for the casts, the woodwork, the metalwork and the figure. The pieces are built [high to low](high-to-low.md): a source with the real relief, a game mesh simplified from it, and object-space normals, occlusion and colour baked from the source. There are no tangents. The kit costs 14 MB of texture memory and a 3.6 MB download, and one draw call a piece.

![The hand's detailed source, its game mesh, and the game mesh with its baked normals](../review/shade-workshop/high-to-low-hand.jpg)

## Tests

[`test/blender/shade-workshop`](../test/blender/shade-workshop/shade-workshop.test.ts) builds the kit and checks that:

- every piece is there, and the kit's cost is inside its budget;
- each thing is as large as its shadow hull to 3 cm, and no vertex stands more than 4 cm out of it;
- the bakes met their source.

## Using it

Shade follows the release with Renovate ([README](../README.md#following-a-release-with-renovate)): its pin names one immutable `shade-workshop-v<N>`. It writes its table of things (boxes, hulls, lamps) from the descriptor `shade-workshop-descriptor`, and its CI compares the two, so what is simulated and what is drawn have one source.
