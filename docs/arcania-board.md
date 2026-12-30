# Arcania board

The board of [Arcania](https://moritzbrantner.github.io/arcania/), a hero card game on a hex field, in the round: painted miniatures, beasts and engines with their movements, buildings, wells, marks and a terrace over a gorge. The camera looks down at 43 degrees and never turns; a figure stands 45 (phone) to 130 pixels high.

One rolling release, `arcania-board`, built to the [kit standard](kit-standard.md) with the exceptions [below](#where-it-departs-from-the-standard).

![Heroes and Units as the game puts them together](../review/arcania-board/figures.jpg)
![Buildings, wells and marks on the terrace](../review/arcania-board/places.jpg)
![Triangles](../review/arcania-board/wireframes.jpg)

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-arcania-board.ts --out <directory>
```

About three minutes. The network is needed for the movements: [`src/released-kit.ts`](../src/released-kit.ts) fetches the live [`humanoid-animations`](humanoid-animations.md) release. `ASSET_TOOLING_HUMANOID_ANIMATIONS=<unpacked kit>` uses a local one.

| Source | Makes |
| --- | --- |
| [`arcania_people.py`](../adapters/blender/arcania_people.py) | people in parts: `body.*`, `head.*`, `hand.*` (right), `off.*` (left), `back.*` |
| [`arcania_creatures.py`](../adapters/blender/arcania_creatures.py) | 18 beasts, flyers, swimmers and engines, and what a card adds to one (`hound+flames`) |
| [`arcania_places.py`](../adapters/blender/arcania_places.py) | buildings, wells, bases, marks, the hexes and the terrace's edge; the four faces of the ground |
| [`arcania_board.py`](../adapters/blender/arcania_board.py) | runs one of the three and paints it; the shapes and the brush are Tidefall's ([`tidefall_shapes.py`](../adapters/blender/tidefall_shapes.py)) |
| [`arcania-clips.ts`](../src/arcania-clips.ts) | which clips of the humanoid kit the people's movements are cut from |
| [`arcania-creatures.ts`](../src/arcania-creatures.ts) | the creatures' movements |

## Colours are the game's

A piece has no colours. `COLOR_0`'s red, times 255, is the index of a face's **colour slot** (`cloth`, `cloth2`, `team`, `trim`, `plate`, `steel`, `leather`, `dark`, `skin`, `hair`, `wood`, `glow`, `stone`, `moss`, `ink`, `eye`), and one grey picture for all pieces of a file, the **tone**, says how light or dark a brush would leave the spot: creases, undersides, worn edges, brush strokes, faces, rivets. The colour of a point is

```
colour of its slot × tone (linear) ÷ slotColour (0.4)
```

So one picture serves every card, side and hero, and a new card needs no new texture. The game merges the pieces of a figure into one mesh and writes the slots' colours into its corners: a figure is one draw call.

## People

All pieces are skinned to one skeleton with the shared humanoid's joint names, 1.3 m tall with a large head and hands. Put a body, a head, and what it holds and wears together. `weapon` is the right hand's joint, `off` the left hand's, `shield` the left arm's. `cape_*`, `tail_*` and `wing_*` have no keys and are the game's to swing.

Movements are named `<movement>.<stance>`: `idle`, `run` and `strike` depend on what is held (`arms`, `spear`, `staff`, `two`, `bow`, `fists`, `easy`, `ride`, `heavy`), `cast.push`, `cast.raise`, `hurt.*`, `death.*` and `cheer` do not. A staff, a spear or a banner is carried upright (`carryUpright`), because the kit's own staves lie across the body and would hide a figure seen from above.

## Creatures

Each has a skeleton of its own and six movements, `<creature>.<idle, move, strike, cast, hurt, death>`. The kind of skeleton decides how it moves:

| Kind | Creatures | Movement |
| --- | --- | --- |
| `quad` | hound, lynx, bear, elk, horse, mouse, tortoise, burr, drake | trot, or a walk for a heavy one; feet by inverse kinematics |
| `crawler` | beetle | three legs at a time |
| `flyer` | owl (perched), roc, wyvern | wing beats |
| `swimmer` | whale, leviathan | a wave along the body |
| `engine` | ballista, trebuchet, cannon | wheels, recoil, the shot |

A movement is a function from a moment to a pose, sampled at 6 to 20 keys a second: small enough that 18 creatures with all their movements take 0.3 MB. The build measures the planted feet and refuses a slide of more than 2 cm.

`metresPerSecond` and `at` (the blow) travel in each animation's `extras`; three.js puts them into `AnimationClip.userData`.

## Places

Lengths are hexes: two neighbours stand 1 apart, points at +Z and -Z. A building keeps the middle of its hex free for whoever occupies it and rises at -Z, behind them. `ground` is one picture with the hexes' four faces, two by two.

## What the game downloads

Beside the tar lie three meshopt GLBs without materials and four WebP pictures, about 3 MB together, and `arcania-board.descriptor.json` with every piece, movement and slot.

## Where it departs from the standard

- **Small and without KTX2.** The game is also one offline HTML file, where a Basis transcoder would cost more than the pictures; they are WebP. The bundle's scenes carry them as JPEG.
- **No normal maps.** At 45 to 130 pixels a figure, folds and edges are in the tone, as on a painted miniature; a normal map would double the download for nothing one can see.
- **No levels of detail and no collision.** The camera keeps one distance, and pieces stand on hexes.

## Adding something

- **A card**: nothing here. Arcania's `cast.ts` lists parts, colours and size per card.
- **A part**: a function with `@part("head.crown")` in `arcania_people.py`.
- **A creature**: a function with `@creature("name")` that returns its kind, joints and pieces, and a line in `ARCANIA_CREATURES`.
- **A building**: a function with `@piece("name")` in `arcania_places.py`.

[`test/blender/arcania-board`](../test/blender/arcania-board/arcania-board.test.ts) builds the kit and checks triangles, movements, feet and the size of the download.
