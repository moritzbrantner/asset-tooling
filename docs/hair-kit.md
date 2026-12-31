# Hair and beard kit

The hair and beard kit (#517) ships hairstyles and beards as separate skinned pieces on the Ranger head joints, so mmorpg can attach the chosen piece to any figure on the Ranger rig (owner answer on #517, 2026-11-08). It rebuilt the Ranger bundle's unused hair and beard variants as their own model. mmorpg switched (mmorpg#677, mmorpg#797), so the male Ranger bundle no longer has hair or beards of its own: its appearance names this kit (`hairKit`), and the kit is the only source of the male hairstyles and beards.

#856 (owner direction 2026-11-30, mmorpg#1371) extends the same release instead of starting a third hair library: hairstyles fitted to the female head as the `female` variant of the same entries, eight more hairstyles, eight more facial hair styles that follow the face, and a wider tint palette. Every #517 id, variant and tint is unchanged. The curly, coily and braided [textured hair kit](textured-hair-kit.md) stays its own release; nothing here repeats its seven styles.

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-hair-kit.ts --out <directory>
```

The build needs the hydrated `assets/authored/hair-kit.blend` and the Quaternius Universal Base Characters and Modular Character Outfits packs (`git lfs pull --include="assets/authored/hair-kit.blend,assets/canonical/quaternius.universal-base-characters-standard.*/**,assets/canonical/quaternius.modular-character-outfits-fantasy-standard.*/**"`). KTX2 encoding needs KTX-Software's `ktx` (`ASSET_TOOLING_KTX` or on `PATH`). [kit-characters](https://github.com/moenarch-games/kit-characters/blob/main/kits/hair-kit.md) builds it with this script and publishes it as `hair-kit` (`hair.kit.tar`).

## Entries

Each entry's variants are its fits: `hair-1` and `hair-2` (a pack hairstyle) or `hair-1` (a hand-modelled one) on the male head, `default` for facial hair (male head), and `female` on the female head.

| Key | Look | Fits | Piece | Source |
| --- | --- | --- | --- | --- |
| `hair.buzzed` | Buzzed | male, female | Pack hairstyle | Recipe-built from the catalog; the female fit refitted (below) |
| `hair.simple-parted` | Parted | male, female | Pack hairstyle | As above |
| `hair.long` | Long | male, female | Pack hairstyle with its buzzed crown (`Hair_Long`, `Hair_Buzzed`); on her head the pack's own `Hair_Long`, as her figure wears it | Recipe-built from the catalog |
| `hair.balding`, `hair.receding` | Balding, receding | male | Hand-modelled hairstyle | `hair-kit.blend` |
| `hair.swept`, `hair.tied` | Swept back, tied back | male, female | Hand-modelled hairstyle | `hair-kit.blend`; the female fit refitted |
| `hair.bob` | Jaw-length bob, side part, curled-in hem | male, female | Hand-modelled hairstyle | `hair-kit.blend` (#856) |
| `hair.flowing` | Long and loose past the shoulders, centre part, V hem down the back | male, female | Hand-modelled hairstyle | As above |
| `hair.pixie` | Short crop with a side-swept fringe | male, female | Hand-modelled hairstyle | As above |
| `hair.ponytail` | High ponytail with a leather tie | male, female | Hand-modelled hairstyle | As above |
| `hair.bun` | Hair drawn back over the ears into a coiled bun at the back of the head | male, female | Hand-modelled hairstyle | As above |
| `hair.braid` | One three-strand plait down the back, tied at the end | male, female | Hand-modelled hairstyle | As above |
| `hair.topknot` | Undercut sides, the top drawn back into a bound knot on the crown | male, female | Hand-modelled hairstyle | As above |
| `hair.crown-braid` | Hair combed back under a plait worn round the head like a band | male, female | Hand-modelled hairstyle | As above |
| `beard.full`, `beard.short`, `beard.long`, `beard.goatee`, `beard.moustache`, `beard.walrus` | Full, short and long beards, goatee, moustache, walrus moustache | male | Hand-modelled facial hair | `hair-kit.blend` |
| `beard.stubble` | Heavy stubble: a close shadow over the beard line and upper lip | male | Hand-modelled facial hair | `hair-kit.blend` (#856) |
| `beard.chinstrap` | A strap along the jaw from ear to ear | male | Hand-modelled facial hair | As above |
| `beard.mutton-chops` | Sideburns widening down the cheeks to the jaw, chin bare | male | Hand-modelled facial hair | As above |
| `beard.van-dyke` | Pointed chin beard and a separate upturned moustache | male | Hand-modelled facial hair | As above |
| `beard.handlebar` | Moustache with waxed ends curled up | male | Hand-modelled facial hair | As above |
| `beard.horseshoe` | Moustache running down past the mouth to the jaw | male | Hand-modelled facial hair | As above |
| `beard.braided` | Full beard with one plait hanging from the chin | male | Hand-modelled facial hair | As above |
| `beard.forked` | Long beard ending in two points | male | Hand-modelled facial hair | As above |

The keys are the option ids the Ranger's `humanoid-appearance` already uses, so presets keep working. The pack hairstyles are a third party's meshes, so they stay recipe-built from the catalog and out of the `.blend` (Decision 3.1.3). As in the Ranger bundle, `hair-1` and `hair-2` of a pack hairstyle are the same asset and share every resource. `hair.balding` and `hair.receding` are male-pattern styles and have no female fit; facial hair is fitted to the male head only.

Measured on the #856 build: 830 to 3,736 triangles for the pack hairstyles, 2,288 to 6,792 for the hand-modelled hairstyles (the #856 ones 3,246 to 6,792), 552 to 6,296 for the facial hair. 45 entries, 4 textures (3.5 MB of texture memory), 17.6 MB download, a 17.8 MB tar; the most a piece costs is 2 draw calls and 6,792 triangles.

## Attaching a piece

Each entry variant is one static-rest, skinned glTF scene: the mesh node (`Hair_Long`, `hair.tied`, `beard.full`, ...) and a `Head` joint at that fit's head rest pose, plus the piece's accessory chain joints below `Head`. A piece carries no clips and no copy of the figure's other joints.

- **Choose the variant for the figure's head:** `hair-1` (a pack style's `hair-2` is the same) or `default` on `humanoid.ranger.male` and the male generic body, `female` on `humanoid.ranger.female` and the female generic body (`fits.<fit>.variants`).
- **Through a socket** (the smallest adoption): put the piece's scene under the figure's `head.hair` socket for a hairstyle or `head.armor` for a beard, as mmorpg attaches hair today. The socket is the inverse of the head's rest transform, so the piece's `Head` joint lands exactly on the figure's `Head` joint and the mesh follows the head. The female head rests about 5 cm lower than the male; her socket (`fits.female.socket`) places her fit.
- **By joint name:** bind the piece's skin to a figure on the Ranger rig by joint name, keeping the inverse bind matrices. The figure's `Head` replaces the piece's, and the chain joints are parented to it. The two routes are the same at rest.

Chain joints are `hair_back_01..03` on `hair.long` and `hair.flowing`, `hair_back_01` on `hair.bob`, `hair_tail_01..02` on `hair.tied`, `hair_tail_01..03` on `hair.ponytail` and `hair.braid`, and `beard_01` or `beard_01..02` on `beard.full`, `beard.long`, `beard.forked` and `beard.braided`; the female fits have the same joints at her heights. A consumer springs them on top of the clips as for any Ranger accessory chain (`docs/humanoid-ranger.md`, #391); left at rest they deform nothing.

Every piece carries the build and physique morph targets of its figure (`build.lean`, `build.heavy`, and the #588 physique keys); the beards also carry the age targets and, #856, the face targets they follow: the #348 face options and the #854 face controls that move the skin under them (`morphs.face`, a subset of `face.broad`, `face.narrow`, `mouth.full`, `mouth.thin` and `face.width.narrow` … `lips.lower.full`). A consumer drives them with the figure's own weights, so a strong jaw, chin or face length carries the beard with it instead of showing skin through or gapping under it. No face control moves the cranium, the ears or the neck ([humanoid bodies](humanoid-bodies.md)), so the hairstyles need no face targets.

Headwear hides the hair and keeps the facial hair (mmorpg draws it so): every hairstyle `requires: { "outfit.hood": false }`. The beards fit under the Ironcrest helm, the plate helm and the hood (review below).

## Descriptor

The `hair-descriptor` attachment (on `hair.buzzed/hair-1`, schema `hair-kit-descriptor-v1`) contains:

- `figure`, `rig`: the male figure the #517 pieces fit, its joint count and rig hash, the `Head` joint and the rule above;
- `fits` (#856): for `male` and `female`, the figure, its `head.hair` socket, its rig and the variant names of that fit;
- `tints`: the hair tints as base colour factors: `tint.black`, `tint.brown`, `tint.blond`, `tint.grey` (unchanged) and, #856, `tint.dark-brown`, `tint.chestnut`, `tint.auburn`, `tint.red`, `tint.strawberry-blond`, `tint.ash-blond` and `tint.white`;
- `hair[]` and `facialHair.options[]`, one record per piece:
  - `id` (and `entry`, the same key); `label`; `source` (the pack mesh name, or `authored`);
  - `socket`, `joint` (`Head`), and as before #856 the male fit's `joints`, `variants`, `secondary` and `triangles`;
  - `fits`: per fit its `variants`, `nodes`, `tintMaterials`, `joints`, `secondary` and `triangles` (a female fit only where the piece has one);
  - `tintMaterials` (recolour these with the tint) and `fixedMaterials` (the ties' `hair.tie` keeps its leather colour);
  - `hides`: figure nodes the piece hides (none: hair, eyebrows and head all stay visible);
  - for a hairstyle, `requires: { "outfit.hood": false }`, as the Ranger's record: a hairstyle needs the hood off;
  - `secondary`: the chains in the Ranger's `{ id, kind, parent, joints, swingLimitDegrees, nodes }` shape (`parent` is `Head`);
  - `morphs`: the morph target names it carries (`build`; `age` and `face` on facial hair).

`facialHair.followsHairTint` is true: beards take the hair tint, like the Ranger's. Adoption details are in the mmorpg adoption issues linked from #517 and #856 (mmorpg#1371/#1373).

## How it is built

- **Geometry** (Decision 3.1.3): the hand-modelled pieces are authored in `assets/authored/hair-kit.blend` (Git LFS).
  - Collections `hair.kit.hair` (male fits), `hair.kit.hair.female` (female fits of the #856 styles, as `<id>.female`) and `hair.kit.beards` hold one mesh object per piece, at identity in that figure's rest space (Blender's Z-up frame of the glTF character). Their JSON custom property `hairkit` names the material slots, and they keep the UVs in the strand column of `T_Hair_1`.
  - The materials are placeholders. The file holds no third-party bytes: no Quaternius head, hair, armature or texture.
  - The #517 geometry was seeded from `adapters/blender/hair_beards.py` (#380) on the fit target, then shaped in Blender: the crown pinch on `hair.swept` was softened, the beard hems were smoothed, and the inner shell against the skin was removed from the hair caps and from the beards where it lies on the skin (about half the triangles of a cap).
  - The #856 geometry was seeded by [`adapters/blender/hair_kit_author.py`](../adapters/blender/hair_kit_author.py), a tool (not a build step) that grows each style on each head from that head's own landmarks (brows, ears, hairline and face width, `textured_hair.Head`): columns of ridged locks from a part or a whorl over the scalp that fall straight down, outside the head, neck and upper back, where the skull curves away; tied, plaited and bunned hair gathers to a point and continues as draped tubes. The facial hair uses `hair_beards.py`'s beard and moustache grids on the male head; the stubble, strap, chops and horseshoe end at its jaw line and hug it. `--preview <dir>` renders quick Workbench tiles; `--write <hair-kit.blend>` replaces the pieces of the same names.
  - Rules the tool keeps so the shells stay closed and seated (each one fixed a fold seen in review): at least four columns to a lock ridge (more alias into thick-thin columns whose beat folds the shell); hair that falls beside the face is a cap over the front plus a separate curtain round the sides and back that overlap at the temples, the curtain's columns leaving the skull at heights smoothed round the head; a gathered cap's columns are spaced along the hairline, not by azimuth, and its edge goes over the ear (locks from the sideburn would cross the ones behind the ear); the crown braid is laid on the scalp point by point.
- **`adapters/blender/hair_kit.py`** reads an output's collection (`hair`, `hair-female`, `beards`), dresses each mesh in the pack's `MI_Hair_1` (from the declared input `material`, the Ranger's imported Hair_Buzzed) or the `hair.tie` factor material, and exports static meshes (a female fit under its entry key).
- **Female refits** (#856): `adapters/blender/hair_refit.py` moves a piece fitted to the male head onto the female head: every vertex keeps its direction from the cranium's centre and its height over the scalp in that direction, then nothing is left under her skin. It returns the move as a `fit.female` shape key, which the build bakes into the shipped piece's positions and normals, so the pack's meshes, materials and UVs are otherwise untouched. `hair.buzzed`, `hair.simple-parted`, `hair.swept` and `hair.tied` are refitted; `hair.long` uses the pack's own `Hair_Long`.
- **Beards follow the face** (#856): `adapters/blender/hair_face_follow.py` gives each beard vertex the displacement of the skin under it (the inverse-distance mix of the nearest head vertices) for each face option and control target of the male head (built by the same `face_variants.py` and `face_controls.py` as the generic body), keeping the targets that move a beard by 0.5 mm or more.
- **`scripts/build-hair-kit.ts`** builds the rest from the same catalog members, through the same cached operations as the Ranger:
  - per fit the Ranger rig and the fit target (the Peasant outfit and the plain head);
  - the pack hairstyles' import (with the long style's crown on the male head) and texture resize;
  - the build and physique keys on every piece against its figure, and on the beards the age keys (`male_variety.py`);
  - the head skin: every mesh goes on a `Head` joint at its fit's rest pose (the inverse of that figure's `head.hair` socket), then the accessory chains are added below it with `addSecondaryChains` (the Ranger's `RANGER_HAIR_CHAINS` and `RANGER_BEARD_CHAINS`, and `HAIR_KIT_CHAINS` for the #856 pieces, each chain on its own piece, parent `Head`; a female fit's chain heights move with her head);
  - every morph target keeps only the deltas that show (position deltas from 0.05 mm, normal deltas of moving vertices) and is written sparse where mostly still (`compactMorphs`), so the body keys that barely touch the head cost little;
  - every texture becomes KTX2 (`KHR_texture_basisu`), encoded like the crag and Redbrand kits (`TERRAIN_KTX2`): ETC1S sRGB base colour (UASTC until #681), UASTC normals at 512 px, ETC1S linear data maps.
- **Determinism:** the release build uses the shared generation and operation cache (`docs/cache.md`, #516). `test/blender/hair/hair-kit.test.ts` builds twice and compares the tars.
- **Cost:** `kits/hair-kit.ts` in kit-characters allows 3 materials, 6 MB of texture memory and, since #856 (16 entries became 45 and the beards gained face targets), a 20 MB download.

To shape the pieces again, append the collections into a scene of a live Blender next to the fit targets and edit them, or change `hair_kit_author.py` and write them again. Then write the collections back into the `.blend` with their `hairkit` properties and no third-party data. Rebuild, and look at the result on the head at the game camera before merging.

## Review

[`examples/hair-kit/review.py`](../examples/hair-kit/review.py) renders the built kit on the generic bodies (male and female) as a consumer wears it: close-ups of every hairstyle on each head and of every beard (front, three-quarter, side, back), the line-ups at the mmorpg game camera (12 m, from the front and from behind, with native 1080p crops) and at 4 m, the beards under the Ironcrest helm, the plate helm and the hood, the long styles and beards through `Idle_Loop`, `Sprint_Loop`, `Sword_Regular_Combo`, `Hit_Head`, `Emote_No`, `Roll` and `Bow_Aim_Loop`, the face option, face control and build extremes, and the tint palette. Its header lists the decoded inputs it needs.
