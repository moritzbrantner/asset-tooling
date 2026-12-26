# Siege garrison kit

The people of a siege and what they have around them, for [Siege](https://github.com/moenarch-games/siege), whose castles are defended since its fourth milestone. Archers, men-at-arms and the crew of the engine on a tower hold the walls; the besiegers' crews work the trebuchet and the ram. It is built to the [kit standard](kit-standard.md) as one rolling release, `siege-garrison` (`siege-garrison.kit.tar`), beside [`siege-castle`](siege-castle.md), whose blocks and engines it stands on.

The recipes are [`siege_garrison.py`](../adapters/blender/siege_garrison.py) (the pieces and the movements) and [`siege_garrison_atlas.py`](../adapters/blender/siege_garrison_atlas.py) (their atlas). The shapes, the rigid limbs and the painting helpers are those of the [wasteland kit](wasteland-kit.md). Nothing in it comes from a third party.

![A garrison on a wall](../review/siege-garrison/wall.jpg)

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-siege-garrison.ts [--textures full|half] --out <directory>
```

[`scripts/build-siege-garrison.ts`](../scripts/build-siege-garrison.ts) paints the atlas in one run, then builds every piece and level in a run of its own that takes the atlas pages as inputs. It needs KTX-Software's `ktx` CLI, but no network, GPU or LFS payloads.

## Pieces

Keys are `siege-garrison.<piece>`. Metres, +Y up, right-handed; **+X is ahead**.

| Piece | What |
| --- | --- |
| `person.archer`, `person.guard`, `person.gunner` | the garrison: madder red with a white tower. A longbow and a plain steel cap; a wide steel hat and mail; a leather coat, red sleeves and a coil of rope |
| `person.crew-1`, `person.crew-2` | the besiegers: woad blue with a white bend and a hood; linen with a blue sash and a straw hat |
| `thrower.base`, `thrower.stock`, `thrower.wreck` | the garrison's bolt thrower: its stand, what turns and tips on it at the `pivot`, and what is left of it |
| `arrow`, `bolt` | what is shot; the stones that are dropped are the castle kit's |
| `mantlet.whole`, `mantlet.pierced` | a shield on legs, 2.3 × 1.9 m about its middle, and one a bolt went through |
| `hides.1` … `hides.4` | wet hides hung 0.4 to 1.6 m down from the eaves of `siege-castle`'s ram |
| `barricade`, `prop` | what the garrison mends with: timbers across a gap, a shore behind a door |

## Reading them from far away

Siege's camera looks down from 30 to 90 m, where a person is 15 to 40 pixels high.

- **Side** is the coat's colour: red on the walls, blue and linen in the field.
- **Trade** is the hat and what stands out of the outline: a bow, a wide steel brim, no brim at all, straw.
- **Hurt** is white: a bandage around the head and one on the arm, the only white of that size on anyone. There is no blood.
- **What they do** is the whole body's: an archer draws side on with the elbow high, one who ducks is a third of their height, one who gives up has both arms up.

## Movement

A person is a tree of rigid limbs, not a skinned mesh: `hips`, `chest`, `head`, and `thigh`, `shin`, `arm` and `hand` with `.l` and `.r`. A limb's origin is its joint. The clips are glTF animations of those nodes in the `default` variant and turn every limb; `lod1` has the same limbs and uses the same clips. `hips` also moves.

`watch`, `walk`, `run`, `carry`, `draw`, `loose`, `duck`, `work` (a mallet, or loading), `wind` (a windlass' bar), `push` and `heave` (the ram), `reel` (knocked down and getting up), `fall`, `lie`, `yield`. `stride` in the descriptor is the metres one loop of a gait covers.

`shownWhen` names the nodes to leave out unless their case holds: `hurt.head` and `hurt.arm`, `nock` (the arrow on a drawn bow) and `timber` (on the shoulder of one who carries).

A game draws every limb as an instance: a dozen for a person, and one draw call for a limb of a trade whatever the number of people.

## Cost

| Piece | Triangles, near | far |
| --- | --- | --- |
| archer, man-at-arms, engine crew | 1056, 1008, 886 | 388, 368, 336 |
| the besiegers' two | 858, 886 | 296, 348 |
| the garrison's engine, whole and wrecked | 602, 504 | |
| mantlet, whole and pierced | 278, 266 | |
| hides | 144 to 256 | |
| barricade, prop | 400, 76 | |
| arrow, bolt | 42 | |

A full garrison of 33 and 18 besiegers is about 50,000 triangles near and 18,000 beyond 30 m, which is where Siege's camera mostly is. One opaque material, two 1024 px pages, a 1.8 MB download.

![Everybody](../review/siege-garrison/people.jpg)

## Descriptor

The `siege-garrison-descriptor` attachment is on `siege-garrison.person.archer`. Every asset has its `bounds`, `footprint`, `lods` and `parts`, every drawn node with its origin. Nothing has a collision proxy: what stops an arrow is Siege's to say.

## Edit

Every piece is a function in the recipe, registered in `PIECES`; a surface names a cell of the atlas. [`siege_garrison_review.py`](../adapters/blender/siege_garrison_review.py) draws every piece, every clip, a garrison on a wall and the crews at work straight from the recipe, without a build:

```sh
<blender> -b --factory-startup -P adapters/blender/siege_garrison_review.py -- <directory> [people|clips-<who>|gear|wall|camp|far ...]
```

Its pictures are in [`review/siege-garrison/`](../review/siege-garrison/).
