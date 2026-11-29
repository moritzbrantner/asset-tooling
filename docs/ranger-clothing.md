# Ranger clothing kit

The Ranger's outfit as separate per-slot pieces fitted to both [generic human bodies](humanoid-bodies.md) ([#846](https://github.com/moritzbrantner/asset-tooling/issues/846)), so any class or resident can wear any of them and loot can recolour them (the owner's equipment rule of #820, [armor-recipes.md](armor-recipes.md#equipment-slots-and-tints-820)). The rolling release is `ranger-clothing` (`ranger-clothing.kit.tar`).

```sh
git lfs pull --include="assets/canonical/quaternius.modular-character-outfits-fantasy-standard.*/**,assets/canonical/quaternius.universal-base-characters-standard.*/**"
ASSET_TOOLING_BLENDER=<blender 5.2.2> bun scripts/build-ranger-clothing.ts --out <directory>
```

KTX2 encoding needs KTX-Software's `ktx` (`ASSET_TOOLING_KTX` or on `PATH`).

## Entries

Each entry is one piece, `ranger-clothing.<piece>`, with the variants `male` and `female` (the figure it is fitted to: `humanoid.body.male`, `humanoid.body.female`).

| Piece | Slot | Made of (Quaternius `*_Ranger_*`) | Hides |
| --- | --- | --- | --- |
| `hood` | `helm` | `Head_Hood` | the hair (`hidesAppearance`) |
| `tunic` | `chest` | `Body` and `Arms` (the sleeves, without the outfit's bare hands) | `body.torso`, `body.upperarms`, `body.forearms` |
| `pauldron` | `shoulders` | `Acc_Pauldron(s)` | none |
| `bracers` | `arms` | `Arms_Bracer` | none |
| `belts` | `belt` | `Body_Belt_1`, `Body_Belt_2` | none |
| `trousers` | `legs` | `Legs` | `body.hips`, `body.thighs` |
| `boots` | `boots` | `Feet` / `Feet_Boots` | `body.shins`, `body.feet` |

Worn together they are the Ranger archer: only the body's head, neck and hands show. Any subset can be worn; a region shows wherever no worn piece hides it, in the body's underwear where it has some.

## Wearing a piece

- **Rig:** every variant is one skinned glTF scene on its figure's 65-joint rig at rest, which is the generic body's and the Ranger's. Bind its joints to the body's by name and play the body's clips.
- **Hides:** stop drawing the body nodes the piece's `hides` lists; the hood also hides the hair.
- **Morph targets:** every piece carries the body's age, build and physique morph targets under the body's names (the woman's include `bust.*`), authored in the same Blender run on the body and the outfit together (`male_variety.py`). Set them to the body's weights, as the Ranger figure's outfits do.
- **No levels of detail** (characters ship full detail, Decision 1.4.2), and **no collision**: garments ride the character capsule.

## Materials and recolouring

Two shared materials over one atlas: the Ranger's painted `T_Ranger` base colour, normal and ORM maps (1024 px base colour, 512 px normal and ORM, KTX2).

- `ranger.cloth`: the leather, metal, buckles and trims as painted.
- `ranger.dyed`: the green cloth (the tunic, sleeves, hood lining, trousers), as neutral shading. The build finds it in the atlas by colour (`dyedAtlas`: green hue 75°–170°, HSV saturation over 0.3) and replaces those texels with their linear luminance over the cloth's 99th percentile, so the folds and the light and dark greens keep their relative shading. A triangle is dyed when the atlas under its centre and at least two corners is.

The descriptor's `materials.defaultBaseColorFactor` is the factor that gives the Ranger's green back on average. To recolour a character's piece, give its meshes their own copy of `ranger.dyed` and set the copy's base colour factor to the item's linear RGB tint; `COLOR_0` (white) still multiplies it.

## Descriptor

The `ranger-clothing-descriptor` attachment (schema `ranger-clothing-kit-descriptor-v1`, on `ranger-clothing.hood/male`) lists `rig`, `fits` (per figure: its body key and the outfit and body sources), `regions` (the bodies' region nodes), `materials`, `pieces` (each with `entry`, `slot`, `hides`, `hidesAppearance`, and per variant its `figure`, `nodes`, `triangles`, `dyedTriangles` and `materials`) and `looks` (`ranger`: all seven pieces).

## How it is built

[`scripts/build-ranger-clothing.ts`](../scripts/build-ranger-clothing.ts), per figure: it imports the catalogued CC0 Quaternius `Male_Ranger` or `Female_Ranger` outfit and the Universal Base Characters body as the Ranger figure build does ([`scripts/ranger-sources.ts`](../scripts/ranger-sources.ts); the woman with her rest proportions), composes the outfit over the generic body's head part and regions on the outfit's rig, authors the age, build and physique keys on all of it in Blender, then keeps each piece's meshes in its own scene, drops the outfit's skin primitive, splits the Ranger material into `ranger.cloth` and `ranger.dyed` and resizes and encodes the textures. A Ranger clip or outfit-variant change does not rebuild the kit.

`test/blender/ranger-clothing/ranger-clothing.test.ts` checks the bundle, the slots and regions, the rig, the materials, the morph targets, `COLOR_0` and the budget.

## Cost and review

Measured on the first build (2026-11-29): 14 variants, 2 materials, 2.1 MB of texture memory and a 14.2 MB download (most of it the 16–20 morph targets per piece); the largest piece is the boots (9,172 triangles), and the whole outfit is about 25,000 triangles per figure. The `budget` in `releases/ranger-clothing.json` is 2 materials, 3 MB and 15 MB.

Review images in [`review/ranger-clothing/`](../review/ranger-clothing/), rendered from the built pieces on the built bodies with the dyed atlas (Blender cannot read KTX2): `front-back.jpg` (both figures in the full outfit), `poses.jpg` (idle, walk, run, crouch and the sword attack, three-quarter), `bodies-partial-recolour.jpg` (the bodies alone; partial wear: the man in trousers, boots and belts, the woman in tunic, trousers and bracers; and the outfit dyed madder and woad) and `game.jpg` (the Greyhaven camera, 12 m, 0.42 rad, 50°, both figures at one scale).

## Known limits

- The pieces are the Quaternius Ranger outfit as it is: fitted to its own body, so a hidden region is what keeps the body from showing through. A piece worn without the pieces it was modelled over (the trousers without the boots, the tunic without the trousers) shows its open ends.
- The Peasant outfit and the class outfits have their own clothing kits ([Peasant](peasant-clothing.md), [class](class-clothing.md)). The knight's plates and the residents' clothes are still fitted to the Peasant outfit only; until they get their own clothing kits, a consumer keeps reading them from the Ranger releases ([humanoid-bodies.md](humanoid-bodies.md#migrating-from-the-ranger-figures-mmorpg1332)).
