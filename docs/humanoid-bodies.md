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
- **Hair:** the woman's pack hairstyles (`hair.long`, `hair.buns`); the man's hair and beards are the [hair kit](hair-kit.md)'s (`hairKit`), as on the Ranger. The hair kit also fits its hairstyles to the woman's head (#856, the `female` variant).
- **Equipment:** the [humanoid equipment kit](humanoid-equipment.md) (`equipmentKit`), on the Ranger's sockets.
- **Clips:** the Ranger's whole clip set, one entry and one download per clip family, as on the Ranger figures.

The `humanoid-appearance` descriptor is the Ranger's without the outfits: `skins`, `face`, `builds`/`ages`/`heights`/`skinTones`/`headSkins` (male), `builds`/`heights`/`ages`/`skinTones` (female, the last two since #855), `complexion` (both, #854/#855), `physique`, `stature`, `hair` or `hairKit`, `equipmentKit`, and two new fields: `bodyRegions` (`[{ id, node }]`) and `clothingKits` (`[{ release: "humanoid-clothing" }]`). It has no `outfits`, `presets` or `outfit.hood` part. The sockets attachment is the Ranger's under the body's character key.

## Rest pose and stature

The man's Universal Base Characters body rests 2.4 cm wider at the hips and 2 cm wider at the shoulders than the Ranger outfit's rig (his hands 2.3 cm further out). The region step binds the body to the Ranger rig's rest (`bindToRest`): every vertex moves where that rig poses it at rest, so his limbs sit on the joints the clips, sockets and clothing use and his wrists meet the sleeves. The woman's two rigs rest alike, so her body does not move.

`stature` is measured barefoot: the man 1.8196 m (`HUMANOID_BODY_MALE_STATURE`, checked by the male build), the woman 1.6923 m, `ofMale` 0.93.

**Her hands (#846 owner review).** After #847 her hand was 85% of the man's length, but its palm was as wide and as thick as his above a wrist 70% as deep, so it still read large. Her rest proportions now scale the hand by 0.82 across and 0.9 along her source's (`RANGER_FEMALE_HAND`), and the fingers by 0.8 and 0.9 (`RANGER_FEMALE_FINGERS`): 77% of his length (13.7 cm from the wrist joint to the middle finger's last joint, was 15.3 cm) and a palm about 82% as wide and thick, a little wider than her wrist as his is than his. It applies wherever her sources are imported (her body, the Ranger figure, the garment library and the resident clothing's adult woman), so the rig, the garments fitted to her and her hand sockets follow: hand sockets scale with the hand's length, so a held item stays in her palm through the clips, which rotate her joints and translate only `root` and `pelvis`. Review: [`review/humanoid-clothing/hands.jpg`](../review/humanoid-clothing/hands.jpg).

**Her hips (#846 owner review).** Her hips read wider than her shoulders: in the idle pose 0.463 m across the hips, as wide as the man's, against 0.400 m across her shoulders. Her rest proportions now make her pelvis 0.8 as wide side to side with its depth kept (`RANGER_FEMALE_PELVIS`; a `RestProportions` entry takes an optional third, front-to-back factor, and its width then scales only side to side), so her hip joints sit 0.8 as far apart and her seat stays; her thighs are 0.95 as wide (`RANGER_FEMALE_THIGH`) and her collarbones 1.08 long (`RANGER_FEMALE_CLAVICLE`). In the idle pose her hips now measure 0.411 m against shoulders of 0.418 m. Like her hands, it applies wherever her sources are imported. Review: [`review/humanoid-clothing/proportions.jpg`](../review/humanoid-clothing/proportions.jpg).

## Facial customization (#854, #855)

Player appearance is cosmetic only (mmorpg#1370): the man keeps one stature, rig, skinning, sockets and clip set, and the face changes inside the head part. The generic male body adds continuous facial controls and a complexion entry on top of the #348 face options and the #380/#588 age, build and jaw keys, which all stay as they were. The generic female body has the same vocabulary, contract and complexion entry (#855); the Ranger releases and the NPC kits are unchanged.

### Controls

`humanoid-appearance.face.controls` maps each control to `{ group, label, min: 0, max: 1, default: 0.5, lower, upper }`, the contract of the physique controls ([Body proportions](humanoid-ranger.md#body-proportions-588)): at 0.5 both targets weigh 0; below it only `lower` weighs `(0.5 - value) * 2`, above it only `upper` weighs `(value - 0.5) * 2`. `face.controlOrder` is the panel order. The targets are morph targets on the head (`SuperHero_Male` or `Superhero_Female`), `Eyes` and `Eyebrows` of `default` and `skin.light`, after the face option targets; the ids and target names are stable ([`src/face-controls.ts`](../src/face-controls.ts)).

| Group | Control | Lower target | Upper target |
| --- | --- | --- | --- |
| face | `faceWidth` | `face.width.narrow` | `face.width.wide` |
| face | `faceLength` | `face.length.short` | `face.length.long` |
| face | `cheekbones` | `cheekbones.flat` | `cheekbones.high` |
| face | `cheekFullness` | `cheeks.hollow` | `cheeks.full` |
| jaw | `jawAngle` | `jaw.soft` | `jaw.angular` |
| jaw | `chinHeight` | `chin.short` | `chin.long` |
| jaw | `chinWidth` | `chin.narrow` | `chin.wide` |
| jaw | `chinProjection` | `chin.recessed` | `chin.forward` |
| brows | `browHeight` | `brows.low` | `brows.high` |
| brows | `browRidge` | `browRidge.flat` | `browRidge.heavy` |
| brows | `browTilt` | `brows.tilt.down` | `brows.tilt.up` |
| brows | `browThickness` | `brows.thin` | `brows.thick` |
| eyes | `eyeSize` | `eyes.size.small` | `eyes.size.large` |
| eyes | `eyeSpacing` | `eyes.spacing.close` | `eyes.spacing.wide` |
| eyes | `eyeTilt` | `eyes.tilt.down` | `eyes.tilt.up` |
| eyes | `eyeDepth` | `eyes.depth.deep` | `eyes.depth.shallow` |
| eyes | `eyeLids` | `eyes.lids.heavy` | `eyes.lids.open` |
| nose | `noseBridge` | `nose.bridge.low` | `nose.bridge.high` |
| nose | `noseWidth` | `nose.width.narrow` | `nose.width.wide` |
| nose | `noseLength` | `nose.length.short` | `nose.length.long` |
| nose | `noseTip` | `nose.tip.down` | `nose.tip.up` |
| mouth | `mouthWidth` | `mouth.width.narrow` | `mouth.width.wide` |
| mouth | `upperLip` | `lips.upper.thin` | `lips.upper.full` |
| mouth | `lowerLip` | `lips.lower.thin` | `lips.lower.full` |
| mouth | `mouthCorners` | `mouth.corners.down` | `mouth.corners.up` |
| jaw | `jawWidth` (`source: face.features`) | `face.narrow` | `face.broad` |
| jaw | `jawProjection` (`source: physique.controls`) | `jaw.receding` | `jaw.projected` |

The last two are the existing jaw keys, listed so one face panel offers every face control; a consumer that already applies the face options or the physique controls adds their weights (capped at 1) rather than applying them twice. Controls combine freely with each other, the face options and the age, build and physique keys.

- **Authoring:** [`face_controls.py`](../adapters/blender/face_controls.py) adds the paired shape keys in Blender as smooth displacement fields on the landmarks of `face_variants.py` (eye centres, nose tip, mouth line, chin), scaled by the interocular distance, each with a reviewed gain. Only the morph targets come back onto the shipped head, by vertex position (`applyFaceControls`), as for #348.
- **Compatibility:** one guard fades every field out before the cranium above the brows, the ears and back of the head and the neck where the head meets the body, and the recipe fails if a key moves those vertices, so hair, headwear, hoods, the head sockets and the garments keep fitting. Skin and lashes resting on an eyeball keep their distance from its centre, so lids slide over the eye; the eye controls move the eyeball with its socket. The `Eyebrows` mesh holds the brows and the lashes as separate islands: `browThickness` changes only the brows. Morphs are applied before skinning, so the face follows every clip.
- **Presets:** `face.presets` lists whole-face starting points, each a set of #348 `features` and control values: the man's `face.preset.base`, `stern`, `gentle`, `gaunt`, `round`, `angular`, `youthful` and `weathered`; the woman's `face.preset.base`, `soft`, `elegant`, `fierce`, `round`, `regal`, `youthful` and `weathered`. The #348 options keep their targets, so a save that names only feature options keeps its face exactly.
- **The woman (#855):** one recipe authors both heads (the fields sit on each head's own landmarks); `face_controls.py` takes `figure: "female"` for her range (`FIGURE_GAIN`: a softer angular jaw, brow ridge and square chin, a little more lip and eye range), so her ends stay in the semi-realistic style. Her bust and glute fullness, the other #588 physique controls and the builds are unchanged.

### Complexion

`humanoid-appearance.complexion` and the `skin.complexion` entry (one small quad per material, like `skin.head`) add:

- **Skin tone** (`complexion.skinTone`): a 0..1 value along the six `skinTones` stops (`tone.fair` … `tone.deep`) over the Light skin, linear between neighbouring stops; `default` 0.2 is `tone.light`, the unchanged skin. The six named tones keep their ids; the woman now has the same `skinTones` over her own skin material (`MI_Superhero_Female`).
- **Irises** (`complexion.irises`): `iris.brown` (the eye's own texture), `iris.dark`, `iris.hazel`, `iris.amber`, `iris.green`, `iris.blue`, `iris.grey`. Each is the eye texture with its iris recoloured ([`face_complexion.py`](../adapters/blender/face_complexion.py)): the pupil, highlight and limbal ring keep their paint. A consumer puts the option material's base-colour texture on the eye material (`MI_Eyes`).
- **Overlays** (`complexion.overlays`): `overlay.freckles`, `overlay.wrinkles` (the aged head skin's lines), `overlay.scar.cheek`, `overlay.scar.brow`, `overlay.scar.lip` and `overlay.scar.nose`, each with a 0..1 weight. They are detail textures in the head's UV layout: the sampled linear colour over `neutral` (0.21404, the linear value of sRGB 128 grey) is a factor, and the head's base colour becomes `base * mix(1, texel / neutral, weight)`; overlays multiply together. Grey changes nothing, so one overlay fits both skins, every tone and every painted `skin.head` age skin; there is no texture per combination.
- **Brows:** the eyebrows keep following the hair tint (`eyebrows.followsHairTint`); their shape is the brow controls.
- **Age:** the man's #380 `ages` (morphs and painted head skins) are unchanged; `overlay.wrinkles` adds continuous lines on any age. The woman's `ages` (#855) advertise the age keys her head and eyebrows already carried, each option naming the `overlays` weights it pairs with (`age.middle` wrinkles 0.45, `age.old` 1, `age.weathered` 0.85) instead of a painted head skin.

### Not covered

- The [hair kit](hair-kit.md)'s beards and moustaches take the age and build keys and, since #856, the face option and face control targets that move the skin under them (`morphs.face`), so a strong chin, jaw or face length carries the beard along; a consumer drives them with the body's own weights.
- The ears, the cranium and the neck are fixed by design (headwear and garment fit), so there are no ear, forehead-slope or neck controls.
- The overlays change the base colour only; scars and wrinkles add no normal-map relief, and the brow scar does not cut the eyebrow hair.
- No control or overlay is authored for the Ranger figures or the residents; NPC variety stays the #380/#588 ages, builds, heights and the painted head skins.

## Cost and review

Measured on the first local builds (2026-11-29), `report-kit-costs`: the man 25 materials (22 of them the painted head skins), 37.6 MB of texture memory and a 39.0 MB download; the woman 3 materials, 5.4 MB and 38.9 MB. Most of each download is the clips. The `budget`s in `releases/humanoid-body-<figure>.json` sit just above. The bodies alone and dressed are in [`review/ranger-clothing/`](../review/ranger-clothing/) (#848) and [`review/humanoid-clothing/`](../review/humanoid-clothing/).

The facial customization (#854, 2026-12-01) brings the man to 38 materials (the 7 iris and 6 overlay quads), 44.3 MB of texture memory (the 1024 px overlays) and a 40.2 MB download (+0.4 MB of control targets on each skin variant); his budget is raised to 39 materials, 46 MB and 42 MB. Review ([`review/humanoid-bodies/faces-male/`](../review/humanoid-bodies/faces-male/), rendered by [`examples/face-controls/review.py`](../examples/face-controls/review.py) from the built release): eight composed faces at a game close-up with hair, the Ironcrest helm and the garment library's plate helm and hood (`faces-closeup.jpg`), the line-up in `Idle_Loop` at the mmorpg game camera (`faces-12m.jpg`) and at 4 m (`faces-4m.jpg`), every control's lower, neutral and upper face (`controls-<group>.jpg`), the skin-tone ramp, irises and overlays (`complexion.jpg`), and two videos: a turntable with hair, then the helm, followed by a sweep through every control and from preset to preset (`face-turntable-sweep-male.mp4`), and a strong face through `Talk_Gesture_A` and `Walk_Loop` (`face-animation-male.mp4`).

The woman's (#855, 2026-12-01) brings her to 16 materials, 13.7 MB of texture memory and a 40.2 MB download; her budget is raised to 17 materials, 15 MB and 42 MB. Her review is [`review/humanoid-bodies/faces-female/`](../review/humanoid-bodies/faces-female/), the same sheets and videos: her eight preset faces with her long hair and buns and the garment library's plate helm and hood, the game-camera line-ups, every control, the complexion and the turntable, sweep and talk-and-walk videos. Her bust, glute and other physique controls, builds and heights are as before; the garment library fits her unchanged because no face control moves the cranium, ears or neck.


## Levels of detail

Each body release carries its levels beside the downloads ([#995](https://github.com/moritzbrantner/asset-tooling/issues/995)): `<key>.<variant>.lods.gltf` (scenes `lod1` to `lod4` and `impostor`, [#1002](https://github.com/moritzbrantner/asset-tooling/issues/1002)) reads the variant's own `.bin` for its vertex data and `<key>.<variant>.lods.bin` for its index-only levels, and `<release>.lods.json` holds each variant's measured chain and its triangles per body region and level. See [levels of detail](levels-of-detail.md#humanoid-pieces).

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
