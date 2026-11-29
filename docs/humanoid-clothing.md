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

- **Rig:** every variant is one skinned glTF scene on the one humanoid rig at rest, the generic bodies' 65 joints. Bind its joints to the worn body's by name and let the body's clips drive them; garments carry no clips (mmorpg#1338 layer 3).
- **Hides and forces off:** stop drawing the body regions the variant's `hides` lists while it is worn, and the parts in `forcesOff` (the hood forces the hair off). A region shows wherever no worn mesh hides it, in the body's underwear where it has some.
- **Morph targets:** every mesh carries the body's age, build and physique targets under the body's names (the woman's include `bust.*`), authored in one Blender run per figure over the body and every garment together (`male_variety.py`; every clothing layer samples the same anatomical field, so a mesh's keys don't depend on what else was composed). Set them to the body's weights. Each variant lists its `morphs`.
- **Material zones:** a mesh's faces are split into one primitive per zone, and each zone's material is named after its family (`cloth`, `leather`, `metal`), with no texture. The zones come from the Quaternius painting under each face (`zoneOf` in [`scripts/humanoid-clothing-library.ts`](../scripts/humanoid-clothing-library.ts): the Ranger's greens and the Peasant's undyed linen are cloth, light unsaturated greys are metal, the browns leather, or cloth on a mesh whose browns are wool, the Peasant trousers). Each variant reports its `zoneTriangles`.
- **UVs:** `TEXCOORD_0` is in metres on the garment at rest. The outfit's UV islands are kept and each is scaled so its UV area equals its surface area, so a tileable texture has the same size on every garment: sample a texture at `TEXCOORD_0 / metresPerTile`.
- **No levels of detail** yet (mmorpg#1338 d) and **no collision**: garments ride the character capsule.

## Textures

Each material family's textures are one entry, `humanoid-clothing.textures.<family>` (variant `default`): one small quad per texture, in array order, whose material is named after the texture and carries its base colour and normal images (512 px, KTX2: ETC1S base colour, UASTC normal). A consumer stacks them into the family's texture arrays.

| Family | Tint channel | Textures (array order) |
| --- | --- | --- |
| `cloth` | 1 | `wool`, `wool.poor` (faded, patched, darned), `wool.fine`, `linen`, `linen.poor`, `linen.fine` |
| `leather` | 2 | `leather`, `leather.dark` (scorched) |
| `metal` | 3 | `brass`, `iron` |

They are painted by [`adapters/blender/garment_textures.py`](../adapters/blender/garment_textures.py), which runs the [resident clothing](resident-clothing.md) recipe's tileable tile painters (#560) and a hammered iron from the same noise, resamples each 448 px tile to 512 px in the frequency domain so it still tiles, and takes the normal map from its height. The build then turns each base colour into neutral shading (its linear luminance over its 99th percentile): colour comes from the palette. The descriptor gives each texture its `metresPerTile`, `roughness`, `metallic` and `meanShade` (the average shading, which scales a tint).

## Colours

The descriptor's `palette` lists named linear RGB tints: undyed and linen, the plant dyes (madder, woad, weld), forest and moss green, walnut, charcoal and ash, tan, saddle and black leather, brass, iron and steel. A zone's colour is its texture layer's shading times its tint.

## Descriptor

The `humanoid-clothing-descriptor` attachment (schema `humanoid-garment-library-v1`, on `humanoid-clothing.ranger.hood/male`) lists `rig`, `fits`, `regions`, `uv`, `tint`, `families` (each with its tint channel, entry and texture order), `textures`, `palette` and `meshes` (each with `entry`, `slot`, `forcesOff`, `zones` (`{ id, family, tint, material }`) and per variant its `figure`, `nodes`, `hides`, `triangles`, `zoneTriangles` and `morphs`).

## How it is built

[`scripts/build-humanoid-clothing.ts`](../scripts/build-humanoid-clothing.ts) with [`scripts/clothing-fit.ts`](../scripts/clothing-fit.ts), per figure: it imports the catalogued CC0 Quaternius `Male_`/`Female_Ranger` and `_Peasant` outfits and the Universal Base Characters body ([`scripts/ranger-sources.ts`](../scripts/ranger-sources.ts); the woman with her rest proportions), composes both outfits over the generic body's head and regions on the Ranger outfit's skeleton (both outfits rest exactly like it), authors the keys, and cuts each mesh: the listed outfit meshes with their skin, the outfit's skin primitives dropped, the faces split into zones, the UVs scaled to metres, a white `COLOR_0`. Then it paints the textures, neutralises them, stacks them per family and encodes them as KTX2.

`test/blender/humanoid-clothing/humanoid-clothing.test.ts` checks that the three axes are independent data and the example items valid, the zone rule, the neutral shading and, with Blender, the bundle: every mesh on both bodies on the one rig, untextured with one material per zone, UVs in metres, the bodies' morph targets on every mesh, each family's layers in order, no combinations in the descriptor and the budget.

## Cost and review

Measured on the first build (2026-11-29): 20 mesh variants and 3 texture entries, 12 material names, 6.7 MB of texture memory (20 textures of 512 px) and a 20.2 MB download, most of it the meshes' 16–18 morph targets. The `budget` in `releases/humanoid-clothing.json` is 12 materials, 7 MB and 21 MB.

Review images in [`review/humanoid-clothing/`](../review/humanoid-clothing/), rendered in Blender from the built meshes and texture layers (before KTX2, which Blender cannot read) on the generic bodies' head and regions with the bodies' published clips, dressed from [`examples.json`](../review/humanoid-clothing/examples.json):

- `zones.jpg`: every mesh's material zones (cloth green, leather brown, metal grey), front and back, both bodies.
- `textures-palette.jpg`: each texture as a 0.5 m swatch at its own scale, and the palette.
- `items.jpg`: the Ranger and Peasant meshes as painted (wool, leather, iron; linen, wool, leather, brass), then the same meshes in woad wool, black leather and brass, and in patched madder linen over ash wool, front and back.
- `poses.jpg`: those items in idle, walk, sprint, crouch and the sword attack.
- `close.jpg`: the textures on the Ranger and Peasant meshes up close (twill wool, grained leather, iron; linen, wool, brass).
- `game.jpg`: the Greyhaven camera (12 m, 0.42 rad, 50°), native pixels.

## Known limits

- The Ranger and Peasant meshes are the Quaternius outfits as they are, fitted to the pack's regular body: the generic bodies are broader, so a hidden region is what keeps them from showing through, and a mesh worn without the ones it was modelled with shows its open ends.
- Their painted detail (stitching, painted folds, the pauldron's leaf as a painting) is gone: their faces wear generic surfaces now, and fine painted features became small zones of whatever their colour read as (a few stray cloth faces on the bracers, belts and boots). A zone boundary follows faces, not the painted line.
- The class outfits, the knight's plates and the residents' clothes are not in the library yet ([#846](https://github.com/moritzbrantner/asset-tooling/issues/846), mmorpg#1338 c).
