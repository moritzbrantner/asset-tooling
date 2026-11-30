# Generic human bodies

The generic human bodies of [#846](https://github.com/moritzbrantner/asset-tooling/issues/846) are the two figures every class and resident is dressed on: a man and a woman in underwear, with no class clothing baked in. They are the rolling releases `humanoid-body-male` and `humanoid-body-female` (bundle keys `humanoid.body.male` and `humanoid.body.female`), laid out file by file like the Ranger figures ([release-downloads.md](release-downloads.md)). Clothing comes from the [humanoid garment library](humanoid-clothing.md) ([Dressing a body](#dressing-a-body)).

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

The `humanoid-appearance` descriptor is the Ranger's without the outfits: `skins`, `face`, `builds`/`ages`/`heights`/`skinTones`/`headSkins` (male), `builds`/`heights` (female), `physique`, `stature`, `hair` or `hairKit`, `equipmentKit`, and two new fields: `bodyRegions` (`[{ id, node }]`) and `clothingKits` (`[{ release: "humanoid-clothing" }]`). It has no `outfits`, `presets` or `outfit.hood` part. The sockets attachment is the Ranger's under the body's character key.

## Rest pose and stature

The man's Universal Base Characters body rests 2.4 cm wider at the hips and 2 cm wider at the shoulders than the Ranger outfit's rig (his hands 2.3 cm further out). The region step binds the body to the Ranger rig's rest (`bindToRest`): every vertex moves where that rig poses it at rest, so his limbs sit on the joints the clips, sockets and clothing use and his wrists meet the sleeves. The woman's two rigs rest alike, so her body does not move.

`stature` is measured barefoot: the man 1.8196 m (`HUMANOID_BODY_MALE_STATURE`, checked by the male build), the woman 1.6923 m, `ofMale` 0.93.

**Her hands (#846 owner review).** After #847 her hand was 85% of the man's length, but its palm was as wide and as thick as his above a wrist 70% as deep, so it still read large. Her rest proportions now scale the hand by 0.82 across and 0.9 along her source's (`RANGER_FEMALE_HAND`), and the fingers by 0.8 and 0.9 (`RANGER_FEMALE_FINGERS`): 77% of his length (13.7 cm from the wrist joint to the middle finger's last joint, was 15.3 cm) and a palm about 82% as wide and thick, a little wider than her wrist as his is than his. It applies wherever her sources are imported (her body, the Ranger figure, the garment library and the resident clothing's adult woman), so the rig, the garments fitted to her and her hand sockets follow: hand sockets scale with the hand's length, so a held item stays in her palm through the clips, which rotate her joints and translate only `root` and `pelvis`. Review: [`review/humanoid-clothing/hands.jpg`](../review/humanoid-clothing/hands.jpg).

**Her hips (#846 owner review).** Her hips read wider than her shoulders: in the idle pose 0.463 m across the hips, as wide as the man's, against 0.400 m across her shoulders. Her rest proportions now make her pelvis 0.8 as wide side to side with its depth kept (`RANGER_FEMALE_PELVIS`; a `RestProportions` entry takes an optional third, front-to-back factor, and its width then scales only side to side), so her hip joints sit 0.8 as far apart and her seat stays; her thighs are 0.95 as wide (`RANGER_FEMALE_THIGH`) and her collarbones 1.08 long (`RANGER_FEMALE_CLAVICLE`). In the idle pose her hips now measure 0.411 m against shoulders of 0.418 m. Like her hands, it applies wherever her sources are imported. Review: [`review/humanoid-clothing/proportions.jpg`](../review/humanoid-clothing/proportions.jpg).

## Cost and review

Measured on the first local builds (2026-11-29), `report-kit-costs`: the man 25 materials (22 of them the painted head skins), 37.6 MB of texture memory and a 39.0 MB download; the woman 3 materials, 5.4 MB and 38.9 MB. Most of each download is the clips. The `budget`s in `releases/humanoid-body-<figure>.json` sit just above. The bodies alone and dressed are in [`review/ranger-clothing/`](../review/ranger-clothing/) (#848) and [`review/humanoid-clothing/`](../review/humanoid-clothing/).


## Dressing a body

A body wears garment meshes from the [humanoid garment library](humanoid-clothing.md) (mmorpg#1338): one rig, shared clips, and garments as three independent axes, a mesh, a texture per material zone and a colour per zone. What a character wears names one of each; the assets hold no outfits.

1. **Mesh:** load the variant of the body's figure (`humanoid-clothing.<mesh>/male` or `/female`), bind its joints to the body's by name and let the body's clips drive it. Wear at most one mesh per slot.
2. **Hide:** while it is worn, stop drawing the `body.<region>` nodes the variant `hides` and the parts it `forcesOff` (the hood forces the hair off).
3. **Morph:** set the body's age, build and physique weights on the mesh's targets of the same names.
4. **Texture and colour per zone:** each zone (a primitive whose material is named after its family: `cloth`, `leather` or `metal`) samples one layer of its family's texture array (`humanoid-clothing.textures.<family>`, in the descriptor's `families[].textures` order) at `TEXCOORD_0 / metresPerTile` (its UVs are in metres) and multiplies it by a palette colour (linear RGB) through its family's tint channel.

## Migrating from the Ranger figures (mmorpg#1332)

The `humanoid-ranger-male` and `humanoid-ranger-female` releases stay as they are and keep building, so a consumer switches when it is ready. To switch:

1. Fetch `humanoid-body-<figure>` and `humanoid-clothing` file by file, as `scripts/fetch-bundles.sh` fetches the Ranger figures (the index is `humanoid-body-<figure>.index.json`).
2. Load `humanoid.body.<figure>/default` (or `skin.light`) instead of the Ranger's `default`; the clips (`humanoid.body.<figure>.clips.<family>.glb`), sockets and `humanoid-clips` are the same by joint name.
3. Dress it as above ([Dressing a body](#dressing-a-body)); the merge into one draw per family and the appearance cache are mmorpg#1338 (e).
4. The Ranger archer is the seven `ranger.*` meshes with wool, leather and iron in forest green, saddle brown and iron ([`review/humanoid-clothing/examples.json`](../review/humanoid-clothing/examples.json)). The `ranger-clothing` kit of #848 is replaced by the library and no longer builds. The class outfits, the knight's plates and the drop armour are library meshes too (mmorpg#1338 c: the `class.*` and `drop.*` items of `examples.json`, [humanoid clothing](humanoid-clothing.md#meshes)); only the residents' outfits have no library meshes yet: keep reading those from the Ranger releases until they do.
5. Scale every figure by one factor, the collision height over the man's `stature.meters`, so the woman keeps `ofMale` (#846).
