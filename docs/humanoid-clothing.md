# Humanoid garment library

Everything the [generic human bodies](humanoid-bodies.md) wear, as one library with three independent axes ([#846](https://github.com/moritzbrantner/asset-tooling/issues/846), the architecture of [mmorpg#1338](https://github.com/moenarch-games/mmorpg/issues/1338)):

- **Meshes:** garment shapes, each fitted once to the one humanoid rig and both bodies, with **material zones** and the body regions they hide.
- **Textures:** reusable, tileable surfaces (wool, linen, leather, brass, iron …), one layer each in their **material family**'s texture array. Any zone of a family can wear any texture of that family.
- **Colours:** a shared **palette** of tints, applied through each zone's tint channel.

What a character wears is a combination, and combinations are game data, not assets: an item names its mesh, a texture per material zone and a colour per zone, and loot can change the colours. The library holds no outfits, looks or class kits. Example combinations for review and tests are in [`review/humanoid-clothing/examples.json`](../review/humanoid-clothing/examples.json).

The rolling release is `humanoid-clothing` (`humanoid-clothing.kit.tar`). It replaces the `ranger-clothing` kit of #848, whose pieces are now its `ranger.*` meshes.

```sh
git lfs pull --include="assets/canonical/quaternius.modular-character-outfits-fantasy-standard.*/**,assets/canonical/quaternius.universal-base-characters-standard.*/**"
ASSET_TOOLING_BLENDER=<blender 5.2.2> bun scripts/build-humanoid-clothing.ts --out <directory>
```

KTX2 encoding needs KTX-Software's `ktx` (`ASSET_TOOLING_KTX` or on `PATH`).

## Meshes

Each garment mesh is an entry `humanoid-clothing.<mesh>` with the variants `male` and `female` (fitted to `humanoid.body.male` and `humanoid.body.female`).

| Mesh | Slot | Cut from (Quaternius) | Zones | Hides (man; woman where different) |
| --- | --- | --- | --- | --- |
| `ranger.hood` | `helm` | `*_Ranger_Head_Hood` | cloth | none; forces the hair off |
| `ranger.tunic` | `chest` | `*_Ranger_Body`, `*_Ranger_Arms` (without the outfit's bare hands) | cloth, leather, metal | torso, upper arms, forearms |
| `ranger.pauldron` | `shoulders` | `*_Ranger_Acc_Pauldron(s)` | metal (the painted leaf joins it) | none |
| `ranger.bracers` | `arms` | `*_Ranger_Arms_Bracer` | leather, metal | none |
| `ranger.belts` | `belt` | `*_Ranger_Body_Belt_*` (the man: `Male_Ranger_Body_Belt_1`, one belt) | leather, metal | none |
| `ranger.trousers` | `legs` | `*_Ranger_Legs` | cloth | hips, thighs |
| `ranger.boots` | `boots` | `*_Ranger_Feet(_Boots)` (the man's reshaped, see below) | leather, metal, cloth (faces by the studs: the man's 28, the woman's 52) | shins, feet |
| `peasant.shirt` | `chest` | `*_Peasant_Body`, `*_Peasant_Arms` | cloth, leather, metal | torso, upper arms; the woman's (bodice, linen sleeves, work gloves) also forearms and hands |
| `peasant.trousers` | `legs` | `*_Peasant_Legs` | cloth | hips, thighs |
| `peasant.boots` | `boots` | `*_Peasant_Feet` | leather | shins, feet |

The man's Peasant shirt has short sleeves and leather wraps at the elbows over his bare forearms; the outfit's own skin goes, so the body's forearms and hands show.

**The man's Ranger belts and boots** ([#913](https://github.com/moritzbrantner/asset-tooling/issues/913), owner review in the Production Studio): he wears one belt, the outfit's upper one (`Male_Ranger_Body_Belt_1.001`, the lower, is no longer cut). His boots keep the lowest and highest of the three buckled straps round each shaft, and the knee guard has no studs and is 70 % of its height, from where it sits on the shin guard. The boots are reshaped after the cut by [`scripts/garment-reshape.ts`](../scripts/garment-reshape.ts), from the `reshape` list on the mesh in [`scripts/humanoid-clothing-library.ts`](../scripts/humanoid-clothing-library.ts): it drops whole loose parts (faces joined by shared positions) inside a box, drops a zone's faces from a part and closes the holes they leave with the rim's own vertices, and scales a part about its base along with its morph offsets. Only index arrays and the moved vertices change, so the rig, skin weights, UVs and morph targets stay (the dropped faces' vertices stay in the mesh's shared vertex buffer, unreferenced); the build fails when an edit selects nothing. The woman's belts and boots are unchanged.

**Commoner garments and footwear** (#846 owner review: more shapes and modelled detail for commoners, and footwear other than boots). These are original meshes, modelled by [`adapters/blender/commoner_garments.py`](../adapters/blender/commoner_garments.py) over each generic body (see [How it is built](#how-it-is-built)). Their zones are modelled, not read from a painting, and they hide the same regions on both bodies:

| Mesh | Slot | Shape and detail | Zones | Hides |
| --- | --- | --- | --- | --- |
| `commoner.shirt` | `chest` | linen shirt to the hip: collar band, a laced neck slit (eyelets), long sleeves gathered into cuffs | cloth, trim, lining, leather, metal | torso, upper arms, forearms |
| `commoner.tunic.short` | `chest` | tunic to mid-thigh, elbow sleeves, trimmed neck, sleeves and hem, a back seam, patches on the elbows and hip; it hangs over `commoner.skirt` | cloth, trim, lining, patch | torso, upper arms, hips |
| `commoner.tunic.long` | `chest` | fuller tunic to mid-calf, long sleeves with deep cuffs, a broad hem band, lined | cloth, trim, lining | torso, upper arms, forearms, hips, thighs |
| `commoner.dress` | `chest` | kirtle: fitted bodice laced through six eyelets, gathered skirt to the ankle, elbow sleeves with turned-back cuffs, scoop neck and hem band | cloth, trim, lining, leather, metal | torso, upper arms, hips, thighs, shins |
| `commoner.skirt` | `legs` | gathered skirt from a waistband to the ankle, a patch, a lined hem | cloth, trim, lining, patch | hips, thighs, shins |
| `commoner.vest` | `overgarment` | sleeveless vest over the shirt or a tunic: standing collar, laced front, side and back seams, lined armholes and hem | cloth, trim, lining, leather, metal | torso |
| `commoner.bodice` | `overgarment` | laced bodice over the shirt or dress: shoulder straps, trimmed top edge, four seams, six eyelets | cloth, trim, lining, leather, metal | torso |
| `commoner.apron` | `belt` | half-apron tied at the waist over a tunic, the dress or the skirt: waistband, hanging ties, a pocket | cloth, trim, lining, patch | none |
| `commoner.coif` | `helm` | linen coif over the ears, tied under the chin, a seam over the crown, its edge turned back; forces the hair off | cloth, trim, lining | none |
| `commoner.cap` | `helm` | wool cap: soft crown with seams, a rolled brim, a button; forces the hair off | cloth, trim, lining | none |
| `footwear.shoes` | `boots` | turnshoes over the instep to just below the ankle bone: instep strap with a buckle, heel seam, sole | leather, sole, trim, lining, metal | none (the ankle shows) |
| `footwear.ankleboots` | `boots` | ankle boots laced through eyelets, a turned-down cuff, heel seam, sole | leather, sole, lining, metal | feet |
| `footwear.wraps` | `boots` | cloth bands wound to the knee over soft shoes, tied off at the top | cloth, trim, lining, leather, sole | shins, feet |
| `footwear.sandals` | `boots` | sole, toe, instep and ankle straps, a heel strap and a buckle | leather, sole, metal | none |

The apron takes the `belt` slot, so the `overgarment` slot stays free for a vest or bodice under it. Hidden regions are what keep a body from showing through a garment worn with others; the turnshoes and sandals hide nothing, so the feet are drawn inside them.

**Class outfits, the knight's plates and drop armour** (mmorpg#1338 c, the rest of #846). mmorpg's classes and its equipped armour drops wore class outfits and the knight's plate built over the Peasant outfit on the combined `humanoid-ranger-*` figures ([armour recipes](armor-recipes.md#class-starter-outfits-379), male only apart from the knight and the Tinker). They are rebuilt here as original meshes on both bodies by [`adapters/blender/class_garments.py`](../adapters/blender/class_garments.py), with the commoner recipe's tools, so a class outfit is a list of items and no class owns a figure. A shape that differs only in cloth and colour is one mesh: the robe is the Arcanist's, the Cleric's and the Druid's; the tabard the Warden's and the Cleric's; the plates the Warden's, every armour drop's and (the spaulders, in gold) the Cleric's.

| Mesh | Slot | Shape and detail | Zones | Hides |
| --- | --- | --- | --- | --- |
| `plate.helm` | `helm` | bascinet: pointed crown, open at the face, down over the ears and nape, rolled rim, crown ridge, riveted brow band, padded liner; forces the hair off | metal, lining | none |
| `plate.cuirass` | `chest` | breast- and backplate with a medial ridge, rolled rims and three faulds, strapped and buckled at the sides, over a quilted arming coat with long sleeves and a skirt to mid-thigh | cloth, trim, lining, leather, metal | torso, upper arms, forearms, hips |
| `plate.pauldrons` | `shoulders` | a domed spaulder over each shoulder and three lames down the arm, strapped | metal, leather, lining | none |
| `plate.vambraces` | `arms` | rerebraces, couters with fans and vambraces over the sleeves, strapped | metal, leather, lining | none |
| `plate.gauntlets` | `gloves` | leather gloves (the hand's skin a few millimetres out, so the fingers close inside), a flared steel cuff and a plate over the back of the hand | leather, metal | hands |
| `plate.legs` | `legs` | padded hose to the ankle under cuisses, knee cops with fans and closed greaves | cloth, trim, metal | hips, thighs, shins |
| `plate.sabatons` | `boots` | leather shoes under steel: instep lames, toe and heel caps, a welt and a sole | leather, sole, metal | feet |
| `tabard` | `overgarment` | front and back panels to below the knee joined over the shoulders, edged all round, a badge front and back, a buckled girdle | cloth, trim, lining, patch, leather, metal | none |
| `robe` | `chest` | long robe without sleeves: standing collar, a broad and a narrow hem band, lined, back and side seams | cloth, trim, lining | torso, hips, thighs |
| `robe.tattered` | `chest` | the same robe torn unevenly at the hem and patched | cloth, trim, lining, patch | torso, hips, thighs |
| `sleeves.bell` | `arms` | bell sleeves widening to a lined cuff turned back | cloth, trim, lining | upper arms |
| `sleeves.fitted` | `arms` | fitted sleeves with a deep trimmed cuff and a metal band | cloth, trim, lining, metal | upper arms, forearms |
| `sleeves.tattered` | `arms` | loose sleeves torn at the cuff | cloth, trim, lining | upper arms |
| `mantle` | `overgarment` | shoulder mantle to the chest: a tall standing collar, a hem band, lined, a clasp at the throat | cloth, trim, lining, metal | none |
| `mantle.tattered` | `overgarment` | torn mantle with a collar of bone beads, bone spikes over the shoulders and a clasp | cloth, trim, lining, leather (bone), metal | none |
| `mantle.leaves` | `overgarment` | mantle covered in overlapping leaf cards (`patch`) | cloth, trim, lining, patch | none |
| `hood` | `helm` | deep hood rising to a peak that falls back, its face edge standing forward, bound and lined, a capelet over the shoulders; forces the hair off | cloth, trim, lining | none |
| `cowl` | `helm` | close cowl with a short capelet and a half-mask over the nose and mouth (`patch`); forces the hair off | cloth, trim, lining, patch | none |
| `circlet.antler` | `helm` | woven brow band (`trim`) with antlers rising from the temples (`leather`, in `horn`) | trim, lining, leather | none |
| `jerkin` | `chest` | fitted jerkin to the hip with long sleeves: laced through metal eyelets, standing collar, quilted, seams, bound edges | cloth, trim, lining, leather, metal | torso, upper arms, forearms, hips |
| `wraps.forearm` | `arms` | two-tone strips wound round the forearms over the sleeves (`cloth` and `trim` turns), knotted | cloth, trim | none |
| `cape.shoulder` | `overgarment` | cape over the left shoulder, across the back and down the left of the chest: torn hem, edged, a brooch | cloth, trim, lining, metal | none |
| `belt` | `belt` | leather belt: buckle, hanging strap end, studs, a pouch at the right hip | leather, lining, metal | none |
| `belt.sash` | `belt` | broad cloth sash wound round the waist, knotted, two fringed tails | cloth, trim, lining | none |
| `belt.rope` | `belt` | rope belt (one round strand, its twist the texture's since #1003) knotted at the front, two hanging ends with knots | cloth, trim | none |

The sleeves are their own `arms` pieces so the one robe takes any of them; worn alone, the robe is sleeveless. The bell and torn sleeves hide only the upper arms, since their open cuffs show the forearm. The plates ride their joints rigidly (the breastplate on the chest easing onto the lower spine, the faulds on the pelvis, a knee cop and a couter between their two joints), the cloth takes the weights of the body under it, mantles, capes and the hood's capelet ride the chest, and the tabard's panels settle on the pelvis and follow the thighs below the hips. Layers are fitted over what they are worn over: the plates over the arming coat, the pauldrons over the cuirass, the tabard over the cuirass, belts and sashes over the robe and the jerkin, the forearm wraps over the jerkin's sleeves.

The outfits, as example items in [`examples.json`](../review/humanoid-clothing/examples.json) (mmorpg names its items after these):

| Class | Meshes |
| --- | --- |
| Warden (`class.warden`) | `plate.helm`, `plate.cuirass`, `tabard`, `plate.pauldrons`, `plate.vambraces`, `plate.gauntlets`, `plate.legs`, `plate.sabatons`: steel over a linen coat, a teal tabard edged in ash |
| Arcanist (`class.arcanist`) | `robe`, `sleeves.bell`, `mantle`, `belt.sash`, `footwear.shoes`: indigo fine wool lined in lavender, a lavender mantle trimmed in weld, a weld sash, gold clasp |
| Necromancer (`class.necromancer`) | `hood`, `robe.tattered`, `sleeves.tattered`, `mantle.tattered`, `belt`, `footwear.ankleboots`: charcoal and dusk-violet poor wool, bone (`horn`), black leather, iron |
| Rogue (`class.rogue`) | `cowl`, `jerkin`, `wraps.forearm`, `cape.shoulder`, `belt.sash`, `ranger.trousers`, `ranger.boots`: charcoal wool with an oxblood mask and sash, ash and charcoal wraps, a walnut cape |
| Cleric (`class.cleric`) | `robe`, `sleeves.fitted`, `tabard`, `plate.pauldrons`, `belt`, `footwear.sandals`: ivory fine linen, a white tabard edged in weld with a weld badge, gilded spaulders (`steel` in `gold`) and gold cuffs |
| Druid (`class.druid`) | `circlet.antler`, `robe`, `sleeves.tattered`, `mantle.leaves`, `belt.rope`, `footwear.wraps`: moss poor wool, a walnut mantle of moss leaves, bone antlers, a straw rope |
| Armour drops (`drop.steel`, `drop.iron`, `drop.blackened`) | `plate.helm`, `plate.cuirass`, `plate.pauldrons`, `plate.vambraces`, `plate.gauntlets`, `plate.legs`, `plate.sabatons`, in polished steel, hammered iron or blackened steel (`steel` in `charcoal`) |

mmorpg's drop slots map onto them: head `plate.helm`; chest `plate.cuirass` with `plate.pauldrons` (and `plate.vambraces`, `plate.gauntlets` where it draws arms and hands); legs `plate.legs`; feet `plate.sabatons`.

**Headwear for Greyhaven's residents** ([#928](https://github.com/moritzbrantner/asset-tooling/issues/928), gaps found by mmorpg#1646): three `helm` pieces from the same class recipe, after the socket-worn [`equipment.hat.straw` and `equipment.helm.ironcrest`](humanoid-equipment.md), on the head shell like the other helms, rigid on the head. They are built after every other piece, so the meshes before them come out unchanged.

| Mesh | Slot | Shape and detail | Zones | Hides |
| --- | --- | --- | --- | --- |
| `hat.straw` | `helm` | farmer's straw hat: a low crown narrowing to a flat top that dips a little, a leather band round its foot, a brim about 9 cm wide whose outer half droops 3 cm (a little more behind), bound at the edge; the plaited straw shows as two rows round the crown and one on the brim, a sweatband inside; forces the hair off | cloth, trim, lining, leather | none |
| `helm.kettle` | `helm` | kettle hat: an iron skull with a low ridge from brow to nape over a padded liner, a riveted band round its foot, a brim 7 cm wide sloping 3.5 cm down to a rolled edge, a leather chin strap from in front of each ear under the jaw, buckled at the left; forces the hair off | metal, lining, leather | none |
| `helm.ironcrest` | `helm` | the Ironcrest helm: an iron skull to the brow, over the ears' tops and to the nape, a rolled rim, a riveted brow band, a nasal bar over the bridge of the nose, and a ridge from brow to nape holding a horsehair crest (`trim`), tallest over the crown; forces the hair off | metal, trim, lining | none |

The straw is the `cloth` zone (`linen.poor` in `straw` reads as plaited straw), its underside `lining`; the kettle hat is all one `metal`; the Ironcrest crest takes its own colour through `trim` (red for the Redbrand shield-bearers), since the library has one metal zone (the socket-worn helm's brass rim and fin are iron here). The residents' outfits in [`examples.json`](../review/humanoid-clothing/examples.json): `resident.farmer` (straw hat, long tunic, rope belt), `resident.watch` (kettle hat, quilted jerkin, iron spaulders and vambraces) and `resident.redbrand.brute` (the Ironcrest helm with a madder crest over iron plate and a madder tabard).

**The leather work apron** ([#929](https://github.com/moritzbrantner/asset-tooling/issues/929), a gap found by mmorpg#1646): the heavy apron of Greyhaven's tanner and its smiths, from the same class recipe, worn over the commoner shirt, tunics, dress, skirt or vest in place of the linen half-apron. It takes the `belt` slot like `commoner.apron`, so a wearer swaps one for the other. It is built after every other piece, so the meshes before it come out unchanged.

| Mesh | Slot | Shape and detail | Zones | Hides |
| --- | --- | --- | --- | --- |
| `leather.apron` | `belt` | heavy leather work apron: a bib over the chest, cut out diagonally to a skirt with straight sides about the hips' width, to mid-shin, hanging stiff from the chest (it spans hollows and draws in only gently going down), the leather's thickness behind it and its edges rolled; linen stitching a little in from every edge; a neck strap round the back of the neck through iron rings at the bib's corners, leather waist straps from its sides buckled at the back with a hanging end, and a pocket of the same leather, stitched round and down its middle, riveted at its top corners | leather, trim, metal | none |

Every part of it is the `leather` zone, its stitching the `trim` zone (a linen thread, since `trim` samples the cloth textures) and its rings, rivets and buckle `metal`. Its skirt follows the thighs more at the front, as the long skirts do, and hands a share to the shins below the knee, so a raised knee carries it. The outfits in [`examples.json`](../review/humanoid-clothing/examples.json): `resident.tanner` (coif, shirt, skirt, the apron in `leather` saddle) and `resident.smith` (shirt, trousers, the apron in `leather.dark` tan).

- **Rig:** every variant is one skinned glTF scene on the one humanoid rig at rest, the generic bodies' 65 joints. Bind its joints to the worn body's by name and let the body's clips drive them; garments carry no clips (mmorpg#1338 layer 3).
- **Hides and forces off:** stop drawing the body regions the variant's `hides` lists while it is worn, and the parts in `forcesOff` (the hood forces the hair off). A region shows wherever no worn mesh hides it, in the body's underwear where it has some.
- **Morph targets:** every mesh carries the body's age, build and physique targets under the body's names (the woman's include `bust.*`), authored in one Blender run per figure over the body and every garment together (`male_variety.py`; every clothing layer samples the same anatomical field, so a mesh's keys don't depend on what else was composed). Set them to the body's weights. Each variant lists its `morphs`.
- **Material zones:** a mesh's faces are split into one primitive per zone, and each zone's material is named after the zone, with no texture. A zone samples a texture of its family and has its own tint channel, so an item gives each zone its own texture and colour (`GARMENT_ZONES`):

  | Zone | Family | Tint | What it is |
  | --- | --- | --- | --- |
  | `cloth` | cloth | 1 | the garment's main cloth |
  | `leather` | leather | 2 | straps, laces, uppers |
  | `metal` | metal | 3 | buckles, eyelets, studs |
  | `trim` | cloth | 4 | collars, cuffs, hem bands, waistbands, ties, seams |
  | `lining` | cloth | 5 | the facings turned inside at hems, cuffs and necks; turned-back cuffs |
  | `patch` | cloth | 6 | sewn-on patches and pockets |
  | `sole` | leather | 7 | soles and welts |

  The Ranger and Peasant meshes have only the first three. Their zones come from the Quaternius painting under each face (`zoneOf` in [`scripts/humanoid-clothing-library.ts`](../scripts/humanoid-clothing-library.ts): the Ranger's greens and the Peasant's undyed linen are cloth, light unsaturated greys are metal, the browns leather, or cloth on a mesh whose browns are wool, the Peasant trousers), then cleaned up (`cleanZones` in [`scripts/build-humanoid-clothing.ts`](../scripts/build-humanoid-clothing.ts), #846): a stray face or two takes its neighbours' zone, a speck of up to eight faces next to one other zone joins it, and a small cloth island closed in by a plate or strap (the pauldron's painted leaf) becomes that plate or strap. Each variant reports its `zoneTriangles`.
- **UVs:** `TEXCOORD_0` is in metres on the garment at rest. The outfit's UV islands are kept and each is scaled so its UV area equals its surface area, so a tileable texture has the same size on every garment: sample a texture at `TEXCOORD_0 / metresPerTile`.
- **Levels of detail** (see [below](#levels-of-detail)) and **no collision**: garments ride the character capsule.

## Textures

Each material family's textures are one entry, `humanoid-clothing.textures.<family>` (variant `default`): one small quad per texture, in array order, whose material is named after the texture and carries its base colour and normal images (512 px, KTX2: ETC1S base colour, UASTC normal). A consumer stacks them into the family's texture arrays.

| Family | Zones | Textures (array order) |
| --- | --- | --- |
| `cloth` | cloth, trim, lining, patch | `wool`, `wool.poor` (faded, patched, darned), `wool.fine`, `linen`, `linen.poor`, `linen.fine` |
| `leather` | leather, sole | `leather`, `leather.dark` (scorched), `horn` (bone and horn: smooth, fine growth bands) |
| `metal` | metal | `brass`, `iron`, `steel` (polished plate, finely brushed) |

Every layer carries its normal map (a consumer builds the tangent frame from the meshes' `NORMAL` and `TEXCOORD_0`). `horn` and `steel` (mmorpg#1338 c) come after the earlier layers, so those keep their array index.

They are painted by [`adapters/blender/garment_textures.py`](../adapters/blender/garment_textures.py), which runs the [resident clothing](resident-clothing.md) recipe's tileable tile painters (#560) and a hammered iron, a brushed steel and a banded horn from the same noise, resamples each 448 px tile to 512 px in the frequency domain so it still tiles, and takes the normal map from its height. The build then turns each base colour into neutral shading (its linear luminance over its 99th percentile): colour comes from the palette. The descriptor gives each texture its `metresPerTile`, `roughness`, `metallic` and `meanShade` (the average shading, which scales a tint).

## Colours

The descriptor's `palette` lists named linear RGB tints: undyed and linen, the plant dyes (madder, woad, weld, and pale madder and pale woad), forest, moss and sage green, russet, straw, walnut, charcoal and ash, tan, saddle and black leather, brass, iron and steel, and the class colours and their cloths and metals (teal, lavender, indigo, dusk violet, oxblood, ivory, bleached white, gold, bone). A zone's colour is its texture layer's shading times its tint.

## Descriptor

The `humanoid-clothing-descriptor` attachment (schema `humanoid-garment-library-v1`, on `humanoid-clothing.ranger.hood/male`) lists `rig`, `fits`, `regions`, `uv`, `tint`, `zones` (`{ id, family, tint, material, label }`), `families` (each with its entry and texture order), `textures`, `palette` and `meshes` (each with `entry`, `slot`, `forcesOff`, `source`, `zones` (`{ id, family, tint, material }`) and per variant its `figure`, `nodes`, `hides`, `triangles`, `zoneTriangles`, `morphs`, `lodChain` and `lods`), and `lodPolicy`.

## Full-detail budgets

[#1003](https://github.com/moritzbrantner/asset-tooling/issues/1003) (Decision 1.4.i1003): a dressed figure at LOD0, the body without the regions its garments hide plus every garment, is about **15k triangles for a player and 8k for townsfolk and NPCs** (`HUMANOID_FIGURE_BUDGETS`). Every mesh declares its LOD0 ceiling by slot (`GARMENT_LOD0_TRIANGLES` in [`scripts/humanoid-clothing-library.ts`](../scripts/humanoid-clothing-library.ts); the descriptor's `triangleBudget`, and per variant `triangles` and the `authoredTriangles` its recipe or cut made), so any outfit of one piece per slot stays near the figure budget:

- **Re-authored recipes.** Rolled rims and small tubes are four-sided and sampled about every 2 cm; a plate is one surface under its rolled rim (its inner face only ever faced the cloth under it); rings, rows and columns are fewer on the plates, the arming coat, the jerkin, the shirt, both long tunics, the skirt, the shoes, the hats, the tabard and the leather apron; the hose and plates are decimated further; the sabatons keep four lames, the bascinet and kettle hat eight rivets each.
- **Detail as texture.** Quilting (the arming coat, the jerkin), the straw hat's plaited rows between the two kept, and the rope belt's twist (one round strand) are the zone textures' normal maps, not geometry; the garment textures already carry a normal map per layer, so no texture was added.
- **The budget pass.** What a recipe or a cut Quaternius mesh still leaves over its ceiling is simplified after the cut by the levels' deformation-aware simplifier (`budgetPiece` in [`scripts/humanoid-lods.ts`](../scripts/humanoid-lods.ts)) at one error bound for the whole piece, so the densest, flattest parts give up most; open borders stay locked (region cuts, hems, the seams between zones) and loose parts of up to 24 triangles whole (buckles, rivets, eyelets, studs). It never goes past 1 cm of error, where it would bury an offset patch or push a sheet's back face through its front; a piece it cannot bring within its ceiling ends there and is listed by the build. A cut mesh's zones, read from its painting, must stay as `cleanZones` leaves them: where simplifying would shrink a zone island under what that cleaning keeps, the pass runs again with zone islands of up to 96, then 384, triangles kept whole, and leaves the mesh as cut if they still would not stay clean. Each primitive's vertex streams are then compacted (its own copies, since the zones of a cut mesh share theirs): kept vertices keep their skin weights, normals, UVs and morph offsets.
- **Hidden body.** Unchanged: a region a garment hides is not drawn. The townsfolk outfits hide the torso, arms and legs they cover; their head and hands, and on some the shins, show (7,976 to 9,086 triangles on the man), which is the whole 8k; that part belongs to the body release.

## Levels of detail

Every garment variant (`<figure>`) has a levels entry `<figure>.lods` beside it ([#995](https://github.com/moritzbrantner/asset-tooling/issues/995)): one glTF whose scenes `lod1` to `lod4` and `impostor` (a skinned proxy, [#1002](https://github.com/moritzbrantner/asset-tooling/issues/1002)) draw the garment's index-only levels over LOD0's own vertex buffer, which it shares with the LOD0 entry, so the kit adds only index data and the levels leave LOD0 as it is. The variant's `lodChain` (kit-lod-chain-v1, the figure's bounding sphere) and `lods` give each level's triangles, switch, tiers and measured silhouette, and the descriptor's `lodPolicy.levels` says how to draw them. See [levels of detail](levels-of-detail.md#humanoid-pieces) for the recipe and the numbers.

## How it is built

[`scripts/build-humanoid-clothing.ts`](../scripts/build-humanoid-clothing.ts) with [`scripts/clothing-fit.ts`](../scripts/clothing-fit.ts), per figure: it imports the catalogued CC0 Quaternius `Male_`/`Female_Ranger` and `_Peasant` outfits and the Universal Base Characters body ([`scripts/ranger-sources.ts`](../scripts/ranger-sources.ts); the woman with her rest proportions), composes both outfits over the generic body's head and regions on the Ranger outfit's skeleton (both outfits rest exactly like it), models the commoner garments and footwear over that composition, adds them to it, authors the keys, and cuts each mesh: the listed outfit meshes with their skin, the outfit's skin primitives dropped, the faces split into zones, the UVs scaled to metres, a white `COLOR_0`. Then it paints the textures, neutralises them, stacks them per family and encodes them as KTX2.

The commoner recipe, [`adapters/blender/commoner_garments.py`](../adapters/blender/commoner_garments.py), runs once per figure on the composition (`dressed.glb`) and fits every piece to the generic body's regions and head; the outfits are ignored. It reuses the [resident clothing](resident-clothing.md) recipe's fitting tools (`resident_clothing.py`, a declared input): fitted shells cast onto the body plus a clearance that take the skin weights of the body under them (`torso`, `sleeve`), skirts whose weights settle on the pelvis and follow the thighs and calves (`skirt`, `tube_folds`), bands, plackets, straps and tubes for trims, laces and ties. Layers worn over others are fitted over them: the vest and bodice over the shirt, tunics and dress, the short tunic's skirt over `commoner.skirt`, the apron over the tunics, dress and skirt. Ankle boots are rings cast onto each foot and ankle alone, with a sole plate under the bottom ring. Turnshoes are the foot's own skin offset and cut along the topline (closed over the toes, open at the throat, a rolled binding round the topline, a welt), sandals are straps cut from the skin offset and given thickness, and leg wraps are a strip wound up the shin over soft shoes, each turn overlapping the one under it, cross-gartered and tied with a garter; all three stand on a sole slab about 1 cm thick spread from the footprint's outline. Edge finishings (bindings folded over the edge, rolled hems, lined facings inside, seams as ridges in the cloth, plackets and patches with a rim tucked under) are laid along the cloth's own normals and take the cloth's interpolated skin weights, so they stay on the cloth in every pose. Each piece's zones are its materials, its UVs are metres along and across the cloth. The class recipe, [`adapters/blender/class_garments.py`](../adapters/blender/class_garments.py), runs after it on the same composition with the commoner and resident recipes as declared inputs. Besides their shells and finishings it makes plates as skin offsets: the welded skin of the body regions under a plate moved out along its normals, smoothed while kept that far off the skin, cut by planes, thickened and rolled along its open edges (the cuisses, knee cops, greaves, the hand's back plate and the hose; the gauntlet's glove is the hand's skin 3 mm out), and the sabatons from the foot's skin shell. Mantles and capes are rings from the neck that clear the trunk, the garments under them and the arms hanging at the sides, and never narrow going down. `withModelledGarments` in `scripts/clothing-fit.ts` adds each recipe's meshes to the composition on its own skin (joints by name; the build fails if a joint of the recipe's rig rests more than 0.5 mm off), so the keys are authored on them with everything else.

`test/blender/humanoid-clothing/humanoid-clothing.test.ts` checks that the three axes are independent data and the example items valid, that every mmorpg class outfit and the drop armour are library meshes worn one per slot (footwear not all boots, the robe, tabard and plates worn by more than one outfit), the zone rule, the neutral shading and, with Blender, the bundle: every mesh on both bodies on the one rig, untextured with one material per zone, UVs in metres, the bodies' morph targets on every mesh, each family's layers in order, no combinations in the descriptor and the budget.

## Cost and review

Measured on the first build (2026-11-29): 20 mesh variants and 3 texture entries, 12 material names, 6.7 MB of texture memory (20 textures of 512 px) and a 20.2 MB download, most of it the meshes' 16–18 morph targets. With the commoner meshes (#846 owner review, same day): 48 mesh variants, 16 material names (the 7 zones and the 10 texture layers, `leather` named alike), the same 6.7 MB of texture memory and a 42.8 MB download, again mostly morph targets; the commoner meshes have 600 (the apron) to 9,000 (the dress) triangles per variant. After the owner's rough-spot review (same day: rebuilt footwear, edge finishing, her narrower hips) the download is 44.9 MB and the commoner meshes have 720 (the apron) to 9,500 (the dress) triangles per variant. The morph targets are already sparse, so a smaller download would cost visible detail. With the class outfits, plates and drop armour (mmorpg#1338 c, 2026-11-30): 98 mesh variants, 18 material names (`horn` and `steel` added), 8.0 MB of texture memory (24 textures) and an 86.1 MB download; the class meshes have 960 (the belt) to 12,400 (the plate legs) triangles per variant. With the residents' headwear (#928, 2026-12-06): 104 mesh variants, the same 18 material names and 8.0 MB of texture memory, and an 88.1 MB download; the straw hat has 4,160 triangles per variant, the kettle hat 4,180 and the Ironcrest helm 3,700. With the leather work apron (#929, same day): 106 mesh variants, the same 18 material names and 8.0 MB of texture memory, and a 91.2 MB download; the apron has 6,700 triangles per variant. The `budget` in `releases/humanoid-clothing.json` is 18 materials, 8.5 MB and 93 MB (100 MB with the levels since #995). With the full-detail budgets (#1003, 2026-12-08): the same 106 mesh variants, 18 material names and 8.0 MB of texture memory, and a 49.4 MB download with every levels entry (103 MB before): the garments have 131,462 triangles at LOD0 instead of 433,680, and so far fewer morph-target vertices.

Review images in [`review/humanoid-clothing/`](../review/humanoid-clothing/), rendered headless in Blender from the built bundle's meshes (each mesh's scene with its zone materials) on the generic bodies' head and regions, with the texture layers (before KTX2, which Blender cannot read) and the bodies' published clips, dressed from [`examples.json`](../review/humanoid-clothing/examples.json). Since the owner's rough-spot review (2026-11-29) they all show the woman with her current hands and hips:

- `zones.jpg`: the Ranger and Peasant meshes' material zones (cloth green, leather brown, metal grey), front and back, both bodies.
- `textures-palette.jpg`: each texture as a 0.5 m swatch at its own scale, and the palette.
- `items.jpg`: the Ranger and Peasant meshes as painted (wool, leather, iron; linen, wool, leather, brass), then the same meshes in woad wool, black leather and brass, and in patched madder linen over ash wool, front and back.
- `poses.jpg`: those items in idle, walk, sprint, crouch and the sword attack.
- `close.jpg`: the textures on the Ranger and Peasant meshes up close (twill wool, grained leather, iron; linen, wool, brass).
- `game.jpg`: those items at the Greyhaven camera (12 m, 0.42 rad), native pixels.

The commoner meshes (#846 owner review), rendered the same way in the idle pose from the commoner items of `examples.json` (labourer, farmer, elder, smith on the man; farmwife, maid, gleaner, weaver on the woman):

- `commoners.jpg`: the eight combinations, front over back.
- `commoners-close.jpg`: their upper bodies at the render's resolution: collars, laces and eyelets, seams, cuffs, patches and trims.
- `commoners-motion.jpg`: the eight in the walk, run, sword strike, crouch and kneel (gathering) clips.
- `footwear.jpg`: turnshoes, ankle boots, leg wraps and sandals on both bodies, front and back.
- `commoners-game.jpg`: the eight at the Greyhaven camera, front and back, native pixels.
- `commoner-zones.jpg`: every commoner mesh alone with its zones (cloth green, trim yellow, lining red, patch blue, leather brown, sole black, metal grey) on the man and the woman, front over back.
- `hands.jpg`: the man, the woman of #847 and the woman after the hands review, in the idle pose, with their right hands at the same scale, and at the game camera.
- `proportions.jpg`: the man, the woman before the hips review and the woman now, front and back, in the idle pose ([humanoid bodies](humanoid-bodies.md)).

The class outfits, plates and drop armour (mmorpg#1338 c), rendered the same way from the class and drop items of `examples.json`, under a sky so metal has something to reflect:

- `classes.jpg`: the six class outfits front then back, the man over the woman.
- `classes-close.jpg`: their upper bodies from three-quarters: plates and rims, collars, mantles, the bead collar and spikes, the half-mask, the leaves, sashes and belts.
- `plates.jpg`: the Warden's plate and the three drop looks (steel, iron, blackened), front and back, both bodies.
- `classes-motion.jpg`: the six in the walk, sprint, sword attack and crouch clips, both bodies.
- `class-zones.jpg`: the outfits with their zones (colours as in `commoner-zones.jpg`).
- `classes-game.jpg`: the six at the Greyhaven camera, front and back, native pixels.

The residents' headwear (#928), rendered headless in Blender from the built bundle's meshes in the resident items of `examples.json` (each zone in its palette colour, without the texture layers), on both bodies at rest:

- `headwear.jpg`: the straw hat, the kettle hat and the Ironcrest helm on the man, then the woman, front, three-quarters, side and back.
- `headwear-residents.jpg`: the farmer, the watch and the Redbrand shield-bearer, front and back, the man over the woman.
- `headwear-game.jpg`: the same at the Greyhaven camera (12 m, 0.42 rad, 50° at 1080p), native pixels enlarged three times.

The leather work apron (#929), rendered the same way from the built bundle's meshes in `resident.smith` and `resident.tanner`, on both bodies:

- `apron.jpg`: the smith on the man, the tanner on the woman, then each outfit on the other body, front, three-quarters, side and back, at rest.
- `apron-motion.jpg`: a stride and a kneel (the bones turned by hand, not the bodies' clips), front, side and back three-quarters, the man over the woman. The skirt follows the raised thigh in the stride; in the deep kneel the knee still shows through, as with the long skirts.
- `apron-game.jpg`: the two at the Greyhaven camera (12 m, 0.42 rad, 50° vertical at 1080p), front, three-quarters and back, native pixels enlarged three times.

## Known limits

- The leather work apron (`leather.apron`) and its waist straps clear every garment it can be worn over (the shirt, both tunics, the dress, the skirt, the vest), so over a bare shirt the straps stand a few centimetres off the waist at the sides and back. Its skirt follows a raised thigh in a stride; in a deep kneel the knee shows through it.
- The Ranger and Peasant meshes are the Quaternius outfits as they are, fitted to the pack's regular body: the generic bodies are broader, so a hidden region is what keeps them from showing through, and a mesh worn without the ones it was modelled with shows its open ends.
- Their painted detail (stitching, painted folds, the pauldron's leaf as a painting) is gone: their faces wear generic surfaces now, and fine painted features that are not cleaned up stay small zones of whatever their colour read as (the boots keep cloth faces by their studs, 28 on the man's and 52 on the woman's, islands that border both metal and leather). A zone boundary follows faces, not the painted line.
- The commoner meshes are fitted shells without simulated cloth: an ankle-length skirt stretches between the legs at the peak of a run, and in the walk, run, strike, crouch and kneel clips the hands can swing into a full skirt (long skirts and the apron follow the knees at the front, so the legs stay inside). Turnshoes and sandals leave the feet drawn, so a foot can touch a shoe's inside in a deep bend. Their UVs follow the cloth's rings, so a texture's weave runs round a sleeve or skirt.
- Mantles, capes and the hood's capelet ride the chest, shaped round arms hanging at the sides: an arm raised high (a sword attack, a cast) passes through a mantle's side. The tabard is fitted over the cuirass, so over a robe (the Cleric) it stands about 1.5 cm off the chest.
- The Necromancer's grey skin (`outfit.class.necromancer.skin.grey`) is a body variant the generic bodies do not have yet; the Tinker's outfit stays in the Ranger figures (it is not an mmorpg class).
- Most of the download is the meshes' morph targets, which carry normal deltas as well as positions; leaving the normal deltas out (the consumer recomputing normals after a merge) would roughly halve it.
- The residents' clothes are not in the library yet ([#846](https://github.com/moritzbrantner/asset-tooling/issues/846)); the commoner meshes cover most of them.
