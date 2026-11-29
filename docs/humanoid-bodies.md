# Generic human bodies

The generic human bodies of [#846](https://github.com/moritzbrantner/asset-tooling/issues/846) are the two figures every class and resident is dressed on: a man and a woman in underwear, with no class clothing baked in. They are the rolling releases `humanoid-body-male` and `humanoid-body-female` (bundle keys `humanoid.body.male` and `humanoid.body.female`), laid out file by file like the Ranger figures ([release-downloads.md](release-downloads.md)). Clothing comes from the clothing kits ([Dressing a body](#dressing-a-body)): the [Ranger](ranger-clothing.md), [Peasant](peasant-clothing.md) and [class](class-clothing.md) clothing kits.

```sh
ASSET_TOOLING_PROCESSOR_CHECKOUT_3DLAB=<absolute 3d-lab checkout> ASSET_TOOLING_KTX=<ktx CLI> bun scripts/build-humanoid-body-release.ts --out <directory> --figure male|female
```

Each body is the `body` product of the Ranger figure build ([`build-ranger-character.ts`](../scripts/build-ranger-character.ts), [humanoid-ranger.md](humanoid-ranger.md#build)), so it needs the same tools (Blender 5.2.2, the pinned 3d-lab processor, KTX-Software, the hydrated `assets/canonical/`) and authors the same clips.

## What it is

- **Body:** the CC0 Quaternius Universal Base Characters `Superhero_Male_FullBody` or `Superhero_Female_FullBody` in its own underwear (boxers; bra and briefs), the same sources whose heads the Ranger wears ([humanoid-sources.md](humanoid-sources.md)). The woman has her rest proportions ([humanoid-ranger.md](humanoid-ranger.md#female-ranger)) from the import on, like everything fitted to her.
- **Rig:** the Ranger outfit's skeleton, so the joints, rest pose, clips and sockets are exactly the Ranger figure's. The outfit's meshes are left out; the body borrows only its rig.
- **Head:** the Ranger's head part (the head subset of the body, `RANGER_HEAD_RECIPE`) with its facial variants, eyes and brows, under the same node names (`SuperHero_Male` or `Superhero_Female`, `Eyes`, `Eyebrows`).
- **Body regions:** the rest of the body, split by skin weight into one node per region ([`src/humanoid-body-regions.ts`](../src/humanoid-body-regions.ts)): `body.neck`, `body.torso`, `body.hips`, `body.upperarms`, `body.forearms`, `body.hands`, `body.thighs`, `body.shins`, `body.feet`. A garment lists the regions it covers in `hides`; the wearer stops drawing them, so nothing underneath pokes through. A triangle belongs to the region its three vertices weigh most toward; the regions share their seam vertices, so the body is closed while every region is drawn.
- **Variants:** `default` (Dark skin) and `skin.light`, the Universal Base Characters' own Light body texture.
- **Morph targets:** the face variants (#348), and the age, build and physique keys (#380, #588) on the head and every region, under the same names as the Ranger's. The physique descriptor lists both variants and the hair entries.
- **Hair:** the woman's pack hairstyles (`hair.long`, `hair.buns`); the man's hair and beards are the [hair kit](hair-kit.md)'s (`hairKit`), as on the Ranger.
- **Equipment:** the [humanoid equipment kit](humanoid-equipment.md) (`equipmentKit`), on the Ranger's sockets.
- **Clips:** the Ranger's whole clip set, one entry and one download per clip family, as on the Ranger figures.

The `humanoid-appearance` descriptor is the Ranger's without the outfits: `skins`, `face`, `builds`/`ages`/`heights`/`skinTones`/`headSkins` (male), `builds`/`heights` (female), `physique`, `stature`, `hair` or `hairKit`, `equipmentKit`, and two new fields: `bodyRegions` (`[{ id, node }]`) and `clothingKits` (`[{ release }]`: `ranger-clothing`, `peasant-clothing`, `class-clothing`). It has no `outfits`, `presets` or `outfit.hood` part. The sockets attachment is the Ranger's under the body's character key.

## Rest pose and stature

The man's Universal Base Characters body rests 2.4 cm wider at the hips and 2 cm wider at the shoulders than the Ranger outfit's rig (his hands 2.3 cm further out). The region step binds the body to the Ranger rig's rest (`bindToRest`): every vertex moves where that rig poses it at rest, so his limbs sit on the joints the clips, sockets and clothing use and his wrists meet the sleeves. The woman's two rigs rest alike, so her body does not move.

`stature` is measured barefoot: the man 1.8196 m (`HUMANOID_BODY_MALE_STATURE`, checked by the male build), the woman 1.6923 m, `ofMale` 0.93.

## Cost and review

Measured on the first local builds (2026-11-29), `report-kit-costs`: the man 25 materials (22 of them the painted head skins), 37.6 MB of texture memory and a 39.0 MB download; the woman 3 materials, 5.4 MB and 38.9 MB. Most of each download is the clips. The `budget`s in `releases/humanoid-body-<figure>.json` sit just above. The bodies alone and dressed are in [`review/ranger-clothing/`](../review/ranger-clothing/), [`review/peasant-clothing/`](../review/peasant-clothing/) and [`review/class-clothing/`](../review/class-clothing/).

## Dressing a body

Every clothing kit follows one contract, so a consumer dresses a body the same way whatever kit a piece comes from:

| Kit | Entries | Pieces |
| --- | --- | --- |
| [`ranger-clothing`](ranger-clothing.md) | `ranger-clothing.<piece>` | the Ranger outfit: hood, tunic, pauldron, bracers, belts, trousers, boots |
| [`peasant-clothing`](peasant-clothing.md) | `peasant-clothing.<piece>` | the Peasant outfit: shirt, trousers, boots |
| [`class-clothing`](class-clothing.md) | `class-clothing.<class>.<slot>` | the class starter outfits (Ranger, Arcanist, Necromancer, Rogue, Cleric, Druid, Tinker), one piece per slot |

- **Variants:** each entry has `male` and `female`, fitted to `humanoid.body.male` and `humanoid.body.female`. Wear the variant of the body's figure.
- **Slot:** each piece names one equipment slot (`helm`, `chest`, `overgarment`, `shoulders`, `arms`, `gloves`, `belt`, `legs`, `boots`; [armor-recipes.md](armor-recipes.md#equipment-slots-and-tints-820)). A loot item is one piece; wear at most one per slot.
- **Rig:** a piece is one skinned glTF scene on the body's 65-joint rig at rest. Bind its joints to the body's by name and let the body's clips drive them. Rigid plates come skinned fully to the joint they ride; no socket attachment is needed. A piece may bring extra chain joints (`secondary`, #391) to spring on top of the clips.
- **Hides:** stop drawing the body nodes the piece's (or, in the Peasant kit, the variant's) `hides` lists, while it is worn; with `hidesAppearance: ["hair"]` hide the hair. A region shows wherever no worn piece hides it, in the body's underwear where it has some.
- **Morph targets:** every piece carries the body's age, build and physique targets under the body's names. Set each to the body's weight.
- **Recolouring:** every kit recolours through a few shared materials named in its descriptor (`ranger.dyed`, `peasant.dyed`, the class kit's `class` and slot materials). Give the piece's meshes their own copy of the material and set the copy's base colour factor to the item's linear RGB tint.
- **Looks:** each descriptor's `looks` lists complete outfits by entry, across kits: a class look wears the Peasant kit's pieces in the slots its class leaves empty.

## Migrating from the Ranger figures (mmorpg#1332)

The `humanoid-ranger-male` and `humanoid-ranger-female` releases stay as they are and keep building, so a consumer switches when it is ready. To switch:

1. Fetch `humanoid-body-<figure>` and the clothing kits (`ranger-clothing`, `peasant-clothing`, `class-clothing`) file by file, as `scripts/fetch-bundles.sh` fetches the Ranger figures (the index is `humanoid-body-<figure>.index.json`).
2. Load `humanoid.body.<figure>/default` (or `skin.light`) instead of the Ranger's `default`; the clips (`humanoid.body.<figure>.clips.<family>.glb`), sockets and `humanoid-clips` are the same by joint name.
3. Dress it as above ([Dressing a body](#dressing-a-body)).
4. Map the Ranger outfit variants to looks: the archer (`default`) is the Ranger clothing kit's `ranger` look; `outfit.class.<class>` is the class kit's `class.<class>` look, its `classTrim` the look's `class` tint. The class outfits now fit the woman too (only the Tinker's did). The Ranger outfits' `armor.<kit>` entries and `<joint>.armor` sockets are not used: plates are pieces. The Necromancer's grey skin is not a body skin. The knight, the Warden, the soldier and the resident outfits have no body-based equivalent yet: keep reading them from the Ranger releases until their clothing kits exist.
5. Scale every figure by one factor, the collision height over the man's `stature.meters`, so the woman keeps `ofMale` (#846).
