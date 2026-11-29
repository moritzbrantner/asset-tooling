# Generic human bodies

The generic human bodies of [#846](https://github.com/moritzbrantner/asset-tooling/issues/846) are the two figures every class and resident is dressed on: a man and a woman in underwear, with no class clothing baked in. They are the rolling releases `humanoid-body-male` and `humanoid-body-female` (bundle keys `humanoid.body.male` and `humanoid.body.female`), laid out file by file like the Ranger figures ([release-downloads.md](release-downloads.md)). Clothing comes from the clothing kits, first the [Ranger clothing kit](ranger-clothing.md).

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

The `humanoid-appearance` descriptor is the Ranger's without the outfits: `skins`, `face`, `builds`/`ages`/`heights`/`skinTones`/`headSkins` (male), `builds`/`heights` (female), `physique`, `stature`, `hair` or `hairKit`, `equipmentKit`, and two new fields: `bodyRegions` (`[{ id, node }]`) and `clothingKits` (`[{ release: "ranger-clothing" }]`). It has no `outfits`, `presets` or `outfit.hood` part. The sockets attachment is the Ranger's under the body's character key.

## Rest pose and stature

The man's Universal Base Characters body rests 2.4 cm wider at the hips and 2 cm wider at the shoulders than the Ranger outfit's rig (his hands 2.3 cm further out). The region step binds the body to the Ranger rig's rest (`bindToRest`): every vertex moves where that rig poses it at rest, so his limbs sit on the joints the clips, sockets and clothing use and his wrists meet the sleeves. The woman's two rigs rest alike, so her body does not move.

`stature` is measured barefoot: the man 1.8196 m (`HUMANOID_BODY_MALE_STATURE`, checked by the male build), the woman 1.6923 m, `ofMale` 0.93.

## Cost and review

Measured on the first local builds (2026-11-29), `report-kit-costs`: the man 25 materials (22 of them the painted head skins), 37.6 MB of texture memory and a 39.0 MB download; the woman 3 materials, 5.4 MB and 38.9 MB. Most of each download is the clips. The `budget`s in `releases/humanoid-body-<figure>.json` sit just above. The bodies alone and dressed are in [`review/ranger-clothing/`](../review/ranger-clothing/).

## Migrating from the Ranger figures (mmorpg#1332)

The `humanoid-ranger-male` and `humanoid-ranger-female` releases stay as they are and keep building, so a consumer switches when it is ready. To switch:

1. Fetch `humanoid-body-<figure>` and `ranger-clothing` file by file, as `scripts/fetch-bundles.sh` fetches the Ranger figures (the index is `humanoid-body-<figure>.index.json`).
2. Load `humanoid.body.<figure>/default` (or `skin.light`) instead of the Ranger's `default`; the clips (`humanoid.body.<figure>.clips.<family>.glb`), sockets and `humanoid-clips` are the same by joint name.
3. Dress it: add each worn piece's variant for the figure (`ranger-clothing.<piece>/<figure>`), bind its joints by name, hide the `body.<region>` nodes the piece's `hides` names and, for the hood, the hair. Set the body's morph weights on the pieces too.
4. The Ranger archer is all seven Ranger pieces. The other Ranger outfit variants (the Peasant-based class outfits, the knight, the residents) have no body-based equivalent yet: keep reading them from the Ranger releases until their clothing kits exist.
5. Scale every figure by one factor, the collision height over the man's `stature.meters`, so the woman keeps `ofMale` (#846).
