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
| `ranger.pauldron` | `shoulders` | `*_Ranger_Acc_Pauldron(s)` | metal, cloth (the leaf), leather | none |
| `ranger.bracers` | `arms` | `*_Ranger_Arms_Bracer` | leather, metal, cloth (10 faces) | none |
| `ranger.belts` | `belt` | `*_Ranger_Body_Belt_*` | leather, metal, cloth (4 faces) | none |
| `ranger.trousers` | `legs` | `*_Ranger_Legs` | cloth | hips, thighs |
| `ranger.boots` | `boots` | `*_Ranger_Feet(_Boots)` | leather, metal, cloth (144 faces) | shins, feet |
| `peasant.shirt` | `chest` | `*_Peasant_Body`, `*_Peasant_Arms` | cloth, leather, metal | torso, upper arms; the woman's (bodice, linen sleeves, work gloves) also forearms and hands |
| `peasant.trousers` | `legs` | `*_Peasant_Legs` | cloth | hips, thighs |
| `peasant.boots` | `boots` | `*_Peasant_Feet` | leather | shins, feet |

The man's Peasant shirt has short sleeves and leather wraps at the elbows over his bare forearms; the outfit's own skin goes, so the body's forearms and hands show.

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

  The Ranger and Peasant meshes have only the first three. Their zones come from the Quaternius painting under each face (`zoneOf` in [`scripts/humanoid-clothing-library.ts`](../scripts/humanoid-clothing-library.ts): the Ranger's greens and the Peasant's undyed linen are cloth, light unsaturated greys are metal, the browns leather, or cloth on a mesh whose browns are wool, the Peasant trousers). Each variant reports its `zoneTriangles`.
- **UVs:** `TEXCOORD_0` is in metres on the garment at rest. The outfit's UV islands are kept and each is scaled so its UV area equals its surface area, so a tileable texture has the same size on every garment: sample a texture at `TEXCOORD_0 / metresPerTile`.
- **No levels of detail** yet (mmorpg#1338 d) and **no collision**: garments ride the character capsule.

## Textures

Each material family's textures are one entry, `humanoid-clothing.textures.<family>` (variant `default`): one small quad per texture, in array order, whose material is named after the texture and carries its base colour and normal images (512 px, KTX2: ETC1S base colour, UASTC normal). A consumer stacks them into the family's texture arrays.

| Family | Zones | Textures (array order) |
| --- | --- | --- |
| `cloth` | cloth, trim, lining, patch | `wool`, `wool.poor` (faded, patched, darned), `wool.fine`, `linen`, `linen.poor`, `linen.fine` |
| `leather` | leather, sole | `leather`, `leather.dark` (scorched) |
| `metal` | metal | `brass`, `iron` |

They are painted by [`adapters/blender/garment_textures.py`](../adapters/blender/garment_textures.py), which runs the [resident clothing](resident-clothing.md) recipe's tileable tile painters (#560) and a hammered iron from the same noise, resamples each 448 px tile to 512 px in the frequency domain so it still tiles, and takes the normal map from its height. The build then turns each base colour into neutral shading (its linear luminance over its 99th percentile): colour comes from the palette. The descriptor gives each texture its `metresPerTile`, `roughness`, `metallic` and `meanShade` (the average shading, which scales a tint).

## Colours

The descriptor's `palette` lists named linear RGB tints: undyed and linen, the plant dyes (madder, woad, weld, and pale madder and pale woad), forest, moss and sage green, russet, straw, walnut, charcoal and ash, tan, saddle and black leather, brass, iron and steel. A zone's colour is its texture layer's shading times its tint.

## Descriptor

The `humanoid-clothing-descriptor` attachment (schema `humanoid-garment-library-v1`, on `humanoid-clothing.ranger.hood/male`) lists `rig`, `fits`, `regions`, `uv`, `tint`, `zones` (`{ id, family, tint, material, label }`), `families` (each with its entry and texture order), `textures`, `palette` and `meshes` (each with `entry`, `slot`, `forcesOff`, `source`, `zones` (`{ id, family, tint, material }`) and per variant its `figure`, `nodes`, `hides`, `triangles`, `zoneTriangles` and `morphs`).

## How it is built

[`scripts/build-humanoid-clothing.ts`](../scripts/build-humanoid-clothing.ts) with [`scripts/clothing-fit.ts`](../scripts/clothing-fit.ts), per figure: it imports the catalogued CC0 Quaternius `Male_`/`Female_Ranger` and `_Peasant` outfits and the Universal Base Characters body ([`scripts/ranger-sources.ts`](../scripts/ranger-sources.ts); the woman with her rest proportions), composes both outfits over the generic body's head and regions on the Ranger outfit's skeleton (both outfits rest exactly like it), models the commoner garments and footwear over that composition, adds them to it, authors the keys, and cuts each mesh: the listed outfit meshes with their skin, the outfit's skin primitives dropped, the faces split into zones, the UVs scaled to metres, a white `COLOR_0`. Then it paints the textures, neutralises them, stacks them per family and encodes them as KTX2.

The commoner recipe, [`adapters/blender/commoner_garments.py`](../adapters/blender/commoner_garments.py), runs once per figure on the composition (`dressed.glb`) and fits every piece to the generic body's regions and head; the outfits are ignored. It reuses the [resident clothing](resident-clothing.md) recipe's fitting tools (`resident_clothing.py`, a declared input): fitted shells cast onto the body plus a clearance that take the skin weights of the body under them (`torso`, `sleeve`), skirts whose weights settle on the pelvis and follow the thighs and calves (`skirt`, `tube_folds`), bands, plackets, straps and tubes for trims, laces and ties. Layers worn over others are fitted over them: the vest and bodice over the shirt, tunics and dress, the short tunic's skirt over `commoner.skirt`, the apron over the tunics, dress and skirt. Ankle boots are rings cast onto each foot and ankle alone, with a sole plate under the bottom ring. Turnshoes are the foot's own skin offset and cut along the topline (closed over the toes, open at the throat, a rolled binding round the topline, a welt), sandals are straps cut from the skin offset and given thickness, and leg wraps are a strip wound up the shin over soft shoes, each turn overlapping the one under it, cross-gartered and tied with a garter; all three stand on a sole slab about 1 cm thick spread from the footprint's outline. Edge finishings (bindings folded over the edge, rolled hems, lined facings inside, seams as ridges in the cloth, plackets and patches with a rim tucked under) are laid along the cloth's own normals and take the cloth's interpolated skin weights, so they stay on the cloth in every pose. Each piece's zones are its materials, its UVs are metres along and across the cloth. `withModelledGarments` in `scripts/clothing-fit.ts` adds the recipe's meshes to the composition on its own skin (joints by name; the build fails if a joint of the recipe's rig rests more than 0.5 mm off), so the keys are authored on them with everything else.

`test/blender/humanoid-clothing/humanoid-clothing.test.ts` checks that the three axes are independent data and the example items valid, the zone rule, the neutral shading and, with Blender, the bundle: every mesh on both bodies on the one rig, untextured with one material per zone, UVs in metres, the bodies' morph targets on every mesh, each family's layers in order, no combinations in the descriptor and the budget.

## Cost and review

Measured on the first build (2026-11-29): 20 mesh variants and 3 texture entries, 12 material names, 6.7 MB of texture memory (20 textures of 512 px) and a 20.2 MB download, most of it the meshes' 16–18 morph targets. With the commoner meshes (#846 owner review, same day): 48 mesh variants, 16 material names (the 7 zones and the 10 texture layers, `leather` named alike), the same 6.7 MB of texture memory and a 42.8 MB download, again mostly morph targets; the commoner meshes have 600 (the apron) to 9,000 (the dress) triangles per variant. After the owner's rough-spot review (same day: rebuilt footwear, edge finishing, her narrower hips) the download is 44.9 MB and the commoner meshes have 720 (the apron) to 9,500 (the dress) triangles per variant. The morph targets are already sparse, so a smaller download would cost visible detail; the `budget` in `releases/humanoid-clothing.json` is 16 materials, 7 MB and 45 MB.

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

## Known limits

- The Ranger and Peasant meshes are the Quaternius outfits as they are, fitted to the pack's regular body: the generic bodies are broader, so a hidden region is what keeps them from showing through, and a mesh worn without the ones it was modelled with shows its open ends.
- Their painted detail (stitching, painted folds, the pauldron's leaf as a painting) is gone: their faces wear generic surfaces now, and fine painted features became small zones of whatever their colour read as (a few stray cloth faces on the bracers, belts and boots). A zone boundary follows faces, not the painted line.
- The commoner meshes are fitted shells without simulated cloth: an ankle-length skirt stretches between the legs at the peak of a run, and in the walk, run, strike, crouch and kneel clips the hands can swing into a full skirt (long skirts and the apron follow the knees at the front, so the legs stay inside). Turnshoes and sandals leave the feet drawn, so a foot can touch a shoe's inside in a deep bend. Their UVs follow the cloth's rings, so a texture's weave runs round a sleeve or skirt.
- The class outfits, the knight's plates and the residents' clothes are not in the library yet ([#846](https://github.com/moritzbrantner/asset-tooling/issues/846), mmorpg#1338 c).
