# Household kit

A house, what stands in it, its garden and the people who live there, for [Household](https://github.com/moenarch-games/household), a life simulation seen from above at 6 to 30 m. It is built to the [kit standard](kit-standard.md) with the exceptions [below](#where-it-departs-from-the-standard).

Two reproducible Blender recipes make it: [`household_kit.py`](../adapters/blender/household_kit.py) (house, furniture, garden) is original procedural work; [`household_people.py`](../adapters/blender/household_people.py) reshapes the catalogued CC0 [Quaternius bodies](anatomical-humans.md) and makes clothes, hair and movements of its own. One rolling release, `household-kit` (`household-kit.kit.tar`).

The look (soft shapes, warm limewash, clay, sage, teal and mustard, brass and oak) is a proposal for a game whose look is still open. Nothing is modelled after another game's objects.

![The furnished home at noon, drawn by the game](../review/household-kit/home-day.jpg)
![The same home in the evening](../review/household-kit/home-evening.jpg)

## Build

```sh
git lfs pull --include="assets/canonical/quaternius.universal-base-characters-standard.superhero-*-fullbody-*/**"
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-household-kit.ts --out <directory>
```

[`scripts/build-household-kit.ts`](../scripts/build-household-kit.ts) runs the recipes side by side, splits the result into one asset per piece, writes the descriptor and encodes the textures to KTX2. It needs KTX-Software's `ktx` CLI, but no network or GPU.

## Pieces

Keys are `household-kit.kit.<piece>`. Metres, +Y up, right-handed; a piece's face looks along +Z.

| Pieces | Use |
| --- | --- |
| `wall.side`, `.door`, `.door.front`, `.window`, `.window.tall`, and `.low` | one face of a metre of wall, whole or cut down towards the camera; near white, for the player's paint |
| `wall.cap`, `wall.post` | close a wall's top and its corners |
| `door`, `door.front`, each with `.leaf`; `window`, `window.tall` | frames with their leaf at its hinge |
| `floor.boards`, `.tiles`, `.carpet`, `.paving` | a metre of floor, tinted by the game |
| `fridge`, `stove`, `counter`, `sink`, `table`, `table.small`, `chair`, `sofa`, `armchair`, `coffee-table`, `bookshelf`, `television`, `bed.single`, `bed.double`, `shower`, `toilet`, `basin`, `easel`, `plant`, `lamp.floor`, `lamp.wall`, `rug`, `rug.picture`, `picture` | furniture, 100 to 7,700 triangles |
| `prop.*` | pot, plate, dirty plate, book, brush, can, groceries, snack: held at the joint `hold` or put down |
| `garden.*` | lawn (4 m), tufts and flowers (1 m, left out where there is a floor), hedge, fence, tree, street, street lamp |
| `person.woman.*`, `person.man.*` | skin, face, three heads of hair, three tops, two pairs of trousers, shoes; `.clips` holds the movements |

![Kitchen and living room](../review/household-kit/kitchen-living.jpg)
![Bedroom, bathroom, lamps and what hangs](../review/household-kit/bedroom-bathroom-lamps.jpg)
![Walls, doors, windows and floors](../review/household-kit/house.jpg)
![The garden](../review/household-kit/garden.jpg)
![Small things](../review/household-kit/small-things.jpg)

**The shape of a piece is data the game plays with.** [`household_shapes.json`](../adapters/blender/household_shapes.json) says for each piece of furniture which half-metre cells it takes, from where and in which posture it is used, where small things stand on it and where its lamp is. It is the same file as `assets/household-kit.shapes.json` in the game, travels in the descriptor (`shapes`) and the pieces are modelled to it. Change both together.

**Colours:** the game multiplies floors, walls, clothes, hair and skin, which are near white, by the player's colour. The material `picture` takes a player's own picture, `glow` and `screen` shine while the lamp or the screen is on.

**People:** every piece of a figure is skinned to one skeleton of 54 joints, and 23 movements at 12 frames a second belong to it. They are made to the furniture: hands at a worktop 0.92 m high, a plate on a table, a seat 0.45 m high. The clothes are everyday ones, and the pieces under them are plain skin without detail; the game never shows a person without a top, trousers and shoes.

![At work](../review/household-kit/people-work.jpg)
![At rest](../review/household-kit/people-rest.jpg)
![On their feet](../review/household-kit/people-stand.jpg)
![Together](../review/household-kit/people-together.jpg)
![Their wireframe; about 10,000 triangles with clothes](../review/household-kit/people-wireframe.jpg)

**Cost:** about 129,000 triangles in 87 pieces, 0.2 MB of texture memory and a 7.6 MB download. At most six draw calls a piece.

**Levels:** none. One home is drawn at a time.

## Where it departs from the standard

- **Colour per vertex instead of baked atlases.** The game's style is flat colour, which the high-to-low rule leaves out, and most surfaces take the player's paint. Occlusion is baked into the vertex colours; two small tiling normal maps give wood its grain and cloth its weave.
- **Fifteen materials.** They separate what shines, what is glossy and what the game tints or swaps. A home draws a few hundred instances, far below what batching is for.
- **People carry detail as geometry, not in textures**, against the rule for characters (#1324), about 10,000 triangles each. Hair, collars and shoes are what tells people apart from 6 to 20 m, garments are tinted and mixed freely, and a home has a handful of people. A textured version would need an atlas for each garment.

## Review

```sh
<blender> -b --factory-startup -P adapters/blender/household_kit_review.py -- <directory>/pieces review/household-kit
```

[`household_kit_review.py`](../adapters/blender/household_kit_review.py) lays out every piece and every movement at its furniture. The two pictures of the home are the game's own.

## Tests

[`test/blender/household-kit`](../test/blender/household-kit/household-kit.test.ts) builds the kit and checks that every piece is there and inside its triangle and cost limits, that furniture keeps to the floor its shape takes, and that all pieces of a figure share the skeleton its movements are made for.
