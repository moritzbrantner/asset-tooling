# Wasteland field

The land round the camps of [Dustline](https://github.com/moenarch-games/dustline), beside the [wasteland kit](wasteland-kit.md) with its people, vehicles, buildings and sites: what the ground is made of, what grows and lies about on it, how the people move, a crow and a dog. One rolling release, `wasteland-field` (`wasteland-field.kit.tar`, 5.2 MB), for a camera 15 to 150 m above the ground.

![What grows and lies about](../review/wasteland-field/pieces.jpg)
![In the game](../review/wasteland-field/game.jpg)

## What is in it

| Entry | What |
| --- | --- |
| `wasteland-field.ground.<layer>` | the ground's layers, each a quad of one metre whose material has a colour map (1024 px) and a normal map (512 px), KTX2 |
| `wasteland-field.pieces` | what grows and lies about: one file, a node a piece, colours in the vertices |
| `wasteland-field.motion.<man\|woman\|youth\|child>` | the limbs of the wasteland kit's people without a mesh, with their clips |
| `wasteland-field.animal.<crow\|dog>` | two animals of the [animal kit](animal-animations.md) with a colour map and the clips that can be told from above |

The attachment `wasteland-field-descriptor` has the metres a repeat of each layer covers, every piece's triangles and bounds, every clip's length, speed and stride, and the way an animal's `TakeOff` and `Land` go.

## The ground

| Layer | Scan (Poly Haven, CC0) | Metres a repeat |
| --- | --- | --- |
| `sand` | `aerial_beach_01`, with the ripples the wind makes | 16 |
| `cracked` | `mud_cracked_dry_03` | 5 |
| `gravel` | `dry_ground_rocks` | 5 |
| `rock` | `rock_boulder_cracked` | 8 |
| `trodden` | `dirt_aerial_03` | 14 |
| `asphalt` | `asphalt_02` | 5 |
| `burnt` | `burned_ground_01` | 3 |

The scans come from beaches, fields and roads all over the world. The build gives each the mean colour in `WASTELAND_GROUND` and keeps as much of its own contrast and hues as is said there, so that the layers lie side by side as one land. A repeat covers more ground than the scan did: from the game's camera the true size is only noise. They are made for a layered ground (render-engine's `LayeredSurface`, [kit standard](kit-standard.md#baked-or-layered-surfaces)); the game owns the masks.

## What grows and lies about

[`wasteland_field.py`](../adapters/blender/wasteland_field.py) builds dry tufts, thorn, a tumbleweed, stones, bones, a tyre, bent iron, planks, rubble, a crushed drum, a pipe, a rag, a fallen telegraph pole and a road sign, 50 to 550 triangles each. **None of it can be used and none of it stops anybody**, so every piece is low, faded and half covered: nothing reaches half a metre but what grows, and nothing has the colours of a resource site. `pistol` is what people without a rifle hold when they shoot; its barrel lies along the forearm.

## The movements

[`fitClips`](humanoid-animations.md#rigid-figures) puts clips of the animation kit on the wasteland kit's limbs, once for a man, a woman, an older child and a small one (the figures of a sex or an age share their joints, whatever they wear). `WASTELAND_MOTIONS` names them: standing, talking, eating, seven ways to walk and run, work at every trade, rifle and pistol, being hit, falling and getting up. Children have no clip in which one is hurt or fights.

`metresPerSecond` and `metresPerLoop` are measured on that figure. Two joints are added to the kit's eleven, `held.l` and `held.r` at the end of the forearms: hang what is held there, so that a rifle points where the hand turns it.

A clip whose source has only an upper body (`rifle-*`, `flinch-*`, `wave`) keys no legs: lay it over whatever they do.

## Build

```sh
git lfs pull --include="assets/canonical/poly-haven.*-1k-jpg/**"
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-wasteland-field.ts --out <directory>
```

About a minute. It needs KTX-Software's `ktx` and the network for the live releases, which `lineage.json` names by their checksums.

**To add a piece**, write a function with `@piece` in the recipe. **A movement** is a line in `WASTELAND_MOTIONS`, **a layer** one in `WASTELAND_GROUND` with its scan in the catalogue.
