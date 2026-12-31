# Ranger character bundle

This is the build recipe for the first clothed, skinned humanoid of [#110](https://github.com/moritzbrantner/asset-tooling/issues/110): the Quaternius **Male_Ranger** outfit ([Atlas Decision 1.1.3](decisions/atlas.md)) with the Universal Base Characters head, and the UAL1 `Idle_Loop` and `Walk_Loop` clips retargeted onto its rig. It follows the owner answers of 2026-10-17 on #110:

- The clips are retargeted with 3d-lab's `three_d_animation::retarget` and an explicit semantic bone map.
- The walk is in place.
- The conventions are metres, +Y up, facing +Z and the origin between the feet.
- The result is a `gltf-resources-v1` bundle ([asset-bundles.md](asset-bundles.md#gltf-resources-profile)). It is published to the rolling GitHub release `humanoid-ranger-male` (`humanoid-ranger-female` for the female figure), whose assets are replaced in place on each update (Atlas Decision 7.1.5). The numbered releases `humanoid-ranger-male-v1` … `-v9` stay published for consumers that pin them. From `-v10` on, the publish workflow makes the numbered releases, for consumers Renovate keeps on one version (README "Following a release with Renovate").
- Acceptance is structural checks, the #111 viewer snapshots and consumer smoke tests. There is no byte-exact replay and no Blender world-space oracle.

The source members are listed in [humanoid-sources.md](humanoid-sources.md).

## Contents

There is one current recipe (Atlas Decision 7.1.5). Each build replaces the assets of the rolling release and is kept as the next numbered release, from `-v10` on. The older numbered releases (`humanoid-ranger-male-v1` … `-v9`, `humanoid-ranger-female-v7` … `-v9`) stay published for consumers that pin them, but the recipe no longer reproduces them.

The `humanoid.ranger.male` bundle holds the following.

- **Character entry `humanoid.ranger.male`:**
  - **Composition:** the Male_Ranger outfit composed with the Universal Base Characters head subset on the shared 65-joint skeleton.
  - **Textures:** game-resolution textures, shipped as KTX2 ([Textures](#textures)).
  - **Variants:**
    - `default`: the archer, Dark skin.
    - `skin.light`: the Light skin, with the outfit's skin texture derived by a colour transfer (#116 Q13).
    - `outfit.soldier` and `outfit.knight`, plus their `.skin.light` variants: the Peasant outfit under the [armour](armor-recipes.md) (#117, #301; knight also fits the female base, #630).
    - `outfit.farmer`, `outfit.innkeeper` and `outfit.monk`, plus their `.skin.light` variants: the Peasant outfit with the [resident clothes](armor-recipes.md#resident-outfits-376) (#376, male only).
    - `outfit.class.warden`, `outfit.class.ranger`, `outfit.class.arcanist`, `outfit.class.necromancer`, `outfit.class.rogue`, `outfit.class.cleric`, `outfit.class.druid` and `outfit.class.tinker`, plus their `.skin.light` variants and `outfit.class.necromancer.skin.grey`: the [class starter outfits](armor-recipes.md#class-starter-outfits-379) (#379, male only; `outfit.class.tinker` and its `.skin.light` variant also on the female figure, #775).
    - `outfit.tanner` and `outfit.tanner.skin.light` (female only): the Female_Peasant outfit with the [tanner's work skirt and leather apron](armor-recipes.md#tanner-378) (#378).
  - **Attachments:**
    - `humanoid-sockets`: the [sockets descriptor](humanoid-sockets.md), with hand, stowed, archery, hair and armour sockets.
    - `humanoid-clips`: per-clip motion metadata ([Clip motion](#clip-motion)).
    - `humanoid-appearance` (`humanoid-appearance-v1`): skins, the toggleable hood (`outfit.hood`), hairstyles with their textures and tints, eyebrows that follow the hair tint, and the outfits, and (male) the `headwear` list: each piece's `entry`, `label`, `socket` and the appearance parts it `hides` while worn (`outfit.hood` and `hair`). The `face` section lists the [facial variants](#facial-variants).
      - `presets`: the male figure's [Resident presets](#resident-presets) and [Class presets](#class-presets); the female figure's `resident.tanner` ([Resident presets](#resident-presets)).
      - Both figures: `builds`, `heights` and `physique` ([Body proportions](#body-proportions-588)). Male only: `ages`, `skinTones` and `headSkins` ([Male variety](#male-variety-380)).
      - Male only (#517): `hairKit` `{release: "hair-kit", provides: ["hair", "facialHair"]}` instead of `hair` and `facialHair`. The male figure wears the [hair kit](hair-kit.md)'s hairstyles and beards, whose ids are the option ids his presets name. `RANGER_HAIR_KIT_OPTIONS` lists them and the build validates the presets against them.
      - The class outfits add `hood` (their hood garment, also listed as an `outfit.hood` part node, so hair that needs the hood off hides under it) and `classTrim` (the recolourable `class` material and its default linear colour).
- **Facial variants (#348):** see [Facial variants](#facial-variants).
- **Secondary motion chains (#391, male):** accessory joints on the long robes, skirts, aprons, capes, the long and tied hair and the long and full beards; see [Secondary motion chains](#secondary-motion-chains-391).
- **No character levels of detail (#516):** the character variants ship only at full detail; the owner dropped their `lod1`/`lod2` on 2026-11-08, superseding #123 answer A for characters. The throwables keep their item levels ([levels-of-detail.md](levels-of-detail.md#characters)).
- **Clips:** they ship once, for `default`: since #775 in one bundle entry per clip download family, `<key>.clips/<family>` (the skeleton and that family's clips; see *Clip family entries (#775)* below), while `default` itself carries none. Every other character variant shares the same joints and rest pose, and plays them by joint name. Every clip is in place. In bundle order:
  - the UAL1/UAL2 library clips retargeted with 3d-lab (idle, walk, the run gaits, sword, shield, death, the #112 traversal clips and the #114 combat clips with their roles);
  - the authored gait clips: the jog and walk directional family `Jog_Bwd_Loop`, `Jog_Strafe_*`, `Walk_Bwd_Loop`, `Walk_Strafe_*`, then `Walk_Start`, `Walk_Stop`, `Turn_*` and the 6.3 m/s runs `Run_Fwd_Loop`, `Run_Strafe_*` and (#823) `Heavy_Run_Fwd_Loop` ([Authored gait clips](#authored-gait-clips));
  - the authored bow clips ([Authored bow clips](#authored-bow-clips));
  - the static finger grip poses `Grip_*` for held items ([Grip poses](#grip-poses-285));
  - the authored water clips ([Water clips](#water-clips-393));
  - the authored hit reactions `Hit_Upper_*` and `Hit_Shove_Spin` ([Authored hit clips](#authored-hit-clips-399));
  - the authored climb, mantle, ladder and rope clips ([Traversal clips](#traversal-clips-416));
  - the authored sword-and-shield clips of the Warden and the Redbrand ([Sword and shield clips](#sword-and-shield-clips-417));
  - the authored dagger, throw, flourish and bandage clips of the Rogue ([Dagger, throw and bandage clips](#dagger-throw-and-bandage-clips-418));
  - the upper-body bow, rapid and power clips and the crossbow clips ([Upper-body bow, rapid and power clips](#upper-body-bow-rapid-and-power-clips-419), [Crossbow clips](#crossbow-clips-419));
  - the casters' casting styles, staff and mace strikes and the war cry ([Casting, staff and mace clips](#casting-staff-and-mace-clips-420));
  - the emotes, door, knock, loot, talk, trade, sitting and sleeping clips ([Social and interaction clips](#social-and-interaction-clips-421));
  - the residents' carry, sweep, counter wipe, pour, hoe and watering clips ([Carry and chore clips](#carry-and-chore-clips-693));
  - the guards' post idles, the marshal's inspection, the prayer and blessing, the wall lean and the idle breaks ([Post idles and devotions](#post-idles-and-devotions-697));
  - the chopping, mining, herb-picking and skinning loops, the chest opening and the nod, head shake, shrug, clap and two-armed cheer ([Gathering loops and emotes](#gathering-loops-and-emotes-701));
  - the raiders' torch and palisade hacking, the two-handed load carry, the repair, pushing, the lever, the traps and the knockdown ([Raid, repair, push, trap and knockdown clips](#raid-repair-push-trap-and-knockdown-clips-705));
  - the running and jumping strike per melee weapon and the mace, staff and spear chain additions ([Movement-state strikes](#movement-state-strikes-709));
  - the bare-fist, two-handed maul and bow-in-melee strike sets and the light and heavy hits and three deaths ([Fist, two-handed and bow strikes, hits and deaths](#fist-two-handed-and-bow-strikes-hits-and-deaths-711));
  - a draw and a sheathe per weapon family, the combat idles and the guards ([Draw, sheathe, combat idle and guard clips](#draw-sheathe-combat-idle-and-guard-clips-717));
  - the dodges, a parry per weapon family, the ripostes, the shield brace, hit and bash and the push kick ([Defensive clips](#defensive-clips-729));
  - the rooted struggles, the pit fall, the blink, leap, dash, grappling hook, yank, drag and ice slip, and the tanner ([Movement spells, control reactions and the tanner](#movement-spells-control-reactions-and-the-tanner-767));
  - mounting, dismounting and riding the `mounts` horse through its gaits and turns ([Riding clips](#riding-clips-769));
  - the Redbrand shield-bearer's full-body guard, turns, impact, bash and broken guard, and the signaler's horn call ([Redbrand shield guard and signal horn clips](#redbrand-shield-guard-and-signal-horn-clips-773));
  - the Tinker's trap set and armed from a kneel, its underhand flask lob, its overhand bomb lob that lights the fuse first and its ready loop ([Tinker clips](#tinker-clips-775)).

  No clip uses Mixamo data (#399). Mixamo is only a motion reference, so the build needs no local input and both figures publish from CI.

  The authored clips come from one table, `RANGER_CLIP_FAMILIES` in [`src/ranger-clips.ts`](../src/ranger-clips.ts) (#425). Each row is a family (gait, bow, grips, swim, hit): its recipe, its clip names, its arguments and how its observations become the clip's `humanoid-clips` fields. The build runs each family's recipe once with `arguments.clips` (the grips with `arguments.grips`). The recipe writes one action per clip, each authored from the freshly imported rig, and the build extracts each clip by name. Adding a family is one row plus its recipe; adding a clip is one name in its row. An authored clip's `source.animationSha256` is the extracted clip, not the family's whole GLB.
- **Equipment (#517, now the [humanoid equipment kit](humanoid-equipment.md)):** the figure bundles no longer carry their items. Both figures' appearance names the kit (`equipmentKit: {release: "humanoid-equipment"}`), and mmorpg, arpg and 3d-lab read the items from that release with the same keys. The items are `equipment.sword.arming`, `equipment.shield.heater`, the class set `equipment.dagger.blackened` (on `hand_r.weapon`) and `equipment.staff.bone`, `equipment.staff.gilded`, `equipment.staff.gnarled` (on `hand_r.staff`, #372), the class starter props `equipment.staff.crystal` (on `hand_r.staff`), `equipment.book.tome` (on `hand_l.shield`), `equipment.mace.flanged` (on `hand_r.weapon`, #379) and the Rogue's throwables `equipment.throwing-knife`, `equipment.venom-flask` and `equipment.blasting-bomb` (on `belt.throwable`, drawn into `hand_r.weapon` for a throw, each with `lod1` and `lod2` variants, #467) ([weapon recipes](weapon-recipes.md)) and `equipment.bow.long` (skinned to `grip` and `nock`), `equipment.arrow`, `equipment.quiver.back` and `equipment.crossbow` (on `hand_r.crossbow`, #389) ([archery](weapon-recipes.md#archery)), all parented at runtime through the sockets.
- **Hair entries (female):** `hair.long` and `hair.buns`, each with the variants `hair-1` and `hair-2`, on the `head.hair` socket. The pack textures `T_Hair_1` and `T_Hair_2` are per-mesh bakes with different UV layouts, so every style carries its own pack in both variants (#336; swapping packs garbled the strands). The hair materials are opaque, like the source: the packs have no alpha.
- **Armour entries:** `armor.soldier`, `armor.knight`, `armor.farmer`, `armor.innkeeper`, `armor.monk`, the class plates `armor.class.<id>` (male); `armor.tanner` and `armor.knight` (female, #378, #630). The Redbrand outfit and plates (`outfit.redbrand`, `armor.redbrand`, #389) left this bundle for the [Redbrand faction kit](redbrand-kit.md) (#517) once mmorpg used it (moenarch-games/mmorpg#676).
- **Male hair and beards (#517):** retired from this bundle once mmorpg wore the [hair kit](hair-kit.md) (mmorpg#677, mmorpg#797). The male pack hairstyles, the hand-modelled `hair.balding`, `hair.receding`, `hair.swept` and `hair.tied`, and the `facial-hair.beards` entry are now hair-kit pieces with the same ids. The [Ranger comparison](animation-viewer.md#ranger-comparison) loads them from the `hair-kit` release.
- **Head skins entry (#380, male):** `skin.head`, one small quad per painted head skin, named after its material ([Male variety](#male-variety-380)).
- **Headwear (#336, #376, male; entries in the [humanoid equipment kit](humanoid-equipment.md) since #517):** `equipment.cap.ranger` (Ranger's Cap: felt crown, leather band and plume), `equipment.hat.straw` (Straw Hat: low flat crown, leather band, wide brim drooping at the edge; #376) and `equipment.helm.ironcrest` (Ironcrest Helm: iron dome, brass rim and crest fin, nasal bar) from the [headwear recipe](../adapters/blender/headwear.py). Each GLB holds one mesh node named after its piece and an identity `grip` node; the geometry is in the male rest model space around the head, so the `head.armor` socket places it. The owner approved the cap and helm on the live Ranger (2026-10-21). All three hide the hair (owner answer, 2026-10-21).

### Facial variants

Face shape, eyes, nose and mouth can each be chosen independently (#348). Each feature has a base and two authored options. Every option except the base is a glTF morph target on the head (`SuperHero_Male` or `Superhero_Female`) and on the `Eyes` and `Eyebrows` meshes:

| Feature | Options |
| --- | --- |
| `face` | `face.base`, `face.broad` (square, wider jaw and chin), `face.narrow` (slimmer cheeks, longer chin) |
| `eyes` | `eyes.base`, `eyes.large` (larger eyeballs and lids), `eyes.narrow` (almond lids, outer corners raised) |
| `nose` | `nose.base`, `nose.broad` (wide wings, flatter tip), `nose.long` (longer, prominent tip, raised bridge) |
| `mouth` | `mouth.base`, `mouth.full` (fuller, wider lips), `mouth.thin` (thinner, narrower lips) |

- **Authoring:** [`adapters/blender/face_variants.py`](../adapters/blender/face_variants.py) adds one shape key per option to the head part in Blender. Each key is a smooth displacement field placed on landmarks measured from the mesh (eye centres, nose tip, mouth line, chin), so the same recipe fits the male and the female head. It was shaped and reviewed in the live Blender. Only the morph targets come back onto the original head part, matched vertex by vertex by position (`src/face-variants.ts`), so the shipped skin, materials and attributes never pass through Blender. The targets are sparse accessors where most vertices stay still.
- **Compatibility:** no key moves the cranium above the brows, the ears and back of the head, or the neck down to the cut where the head meets the outfit; the recipe fails if one does. Hair, headwear, the hood, the head sockets and every skin and outfit therefore stay compatible. The keys of different features touch separate regions and add up. Lids slide over the eyeball's sphere, so they never cut into it. The morph is applied before skinning, so the face follows every clip like the rest of the head.
- **Descriptor:** `humanoid-appearance.face` has `nodes` (the meshes carrying the targets), `features` (each with `id`, `label`, `default` and `options`; each option's `morphs` maps target names to weights, empty for the base), `variants` (the full-detail character variants that carry the targets: `default`, `skin.light` and the outfit variants). A consumer sets the weights on `mesh.morphTargetInfluences` by `morphTargetDictionary` name, and refuses a non-base option on a variant not in `variants`.
- **Build:** the plain composition stays the clip-authoring rig and the armour fit target. The shipped characters compose the head part with the morph targets.

### Resident presets

The named Greyhaven residents of [mmorpg#418](https://github.com/moritzbrantner/mmorpg/issues/418) get one complete look each (#376), on the male figure and its clips, except Tanner Hilda Brook, who is on the female figure (#378, in `humanoid.ranger.female`'s descriptor). A preset only combines options the descriptor already offers, and the build fails if one names an option that is missing (`validateAppearancePresets`).

| Preset | Resident | Outfit | Skin | Hair and tint | Headwear | Facial hair | Face, eyes, nose, mouth |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `resident.marshal` | Marshal Elden Greywatch | `outfit.knight` without `knight.bascinet`, Greyhaven faction colour | Light | `hair.simple-parted`, grey | none | full beard, moustache | broad, narrow, long, thin |
| `resident.guard` | the four Greyhaven Guards | `outfit.soldier` (kettle hat), Greyhaven faction colour | Dark | `hair.buzzed`, black | none | short beard | broad, base, broad, base |
| `resident.innkeeper` | Innkeeper Bram Tolliver | `outfit.innkeeper` (white apron, leather belt) | Light | `hair.buzzed`, brown | none | moustache | broad, large, broad, full |
| `resident.farmer` | Farmer Osric Mill | `outfit.farmer` (green smock, rope belt) | Dark | hidden, blond | straw hat | short beard | narrow, base, long, base |
| `resident.healer` | Brother Aldous | `outfit.monk` (brown ankle-length habit, rope belt) | Light | `hair.buzzed`, grey | none | full beard | narrow, narrow, long, thin |
| `resident.tanner` (female) | Tanner Hilda Brook | `outfit.tanner` (green-grey ankle-length work skirt, long tan leather apron, leather belt) | Light | `hair.buns`, brown | none | none | broad, base, broad, base |

- **Descriptor:** `humanoid-appearance.presets` lists each preset's `id`, `label`, `outfit`, `skin`, `hair` (absent when the headwear hides it), `tint`, `headwear`, `facialHair` (ids), `face` (one option per feature), `hiddenArmor` (plate nodes of the outfit's armour entry to leave off) and `faction` (a linear RGBA base-colour factor for the outfit's faction material, for the soldier and knight). A consumer resolves the outfit's variant for the preset's skin through `outfits[].skins`.
- **Facial hair:** since #517 the beards are [hair kit](hair-kit.md) pieces, one entry per beard; the presets name them by the same ids. Before that, `humanoid-appearance.facialHair` named the entry `facial-hair.beards` and its `options`. Each option is one node with its `socket` (`head.armor`) and `tintMaterials`; several can be worn together. Since #380 the pieces are hand-modelled ([Male variety](#male-variety-380)) and wear the hair material `MI_Hair_1`, so `facialHair.tints` are the hair tints. They ride `Head`.
- **Grey hair:** the `tint.grey` hair tint (#376) is close to white, so the hair shows the grey of its texture.
- **Greyhaven faction colour:** `RANGER_GREYHAVEN_FACTION`, a dark slate blue (linear 0.05, 0.08, 0.15).

### Class presets

One starter look per mmorpg class (#379), in its [class outfit](armor-recipes.md#class-starter-outfits-379) and with its starter props, for mmorpg's class adoption. Hooded classes have no `hair`: their hood hides it. The props are not part of the preset; mmorpg's class weapons pick them.

| Preset | Outfit | Skin | Hair and tint | Facial hair | Face, eyes, nose, mouth | Starter props |
| --- | --- | --- | --- | --- | --- | --- |
| `class.warden` | `outfit.class.warden` (knight plate with the bascinet, class-coloured tabard) | Light | `hair.simple-parted`, brown | short beard | broad, base, broad, base | sword, heater shield |
| `class.ranger` | `outfit.class.ranger` (hooded cloak, jerkin, work trousers, class sash) | Dark | hood, brown | short beard | narrow, base, long, base | longbow (stowed), quiver |
| `class.arcanist` | `outfit.class.arcanist` (long robe, bell sleeves, mantle, high collar) | Light | `hair.long`, brown | short beard, moustache | narrow, narrow, long, thin | crystal staff, tome |
| `class.necromancer` | `outfit.class.necromancer` (tattered robe and sleeves, hood, bone trim) | Grey | hood, black | none | narrow, large, long, thin | bone staff |
| `class.rogue` | `outfit.class.rogue` (cowl, half-mask, one-shoulder cape, wrapped forearms) | Dark | hood, black | none | base, narrow, base, base | two daggers |
| `class.cleric` | `outfit.class.cleric` (ivory robe, sun tabard edged in the class colour, gold spaulders) | Light | `hair.simple-parted`, brown | none | broad, base, base, full | flanged mace |
| `class.druid` | `outfit.class.druid` (moss robe, bark-and-leaf mantle, antler circlet) | Dark | `hair.long`, brown | full beard, moustache | broad, base, broad, base | gnarled staff |
| `class.tinker` (#775) | `outfit.class.tinker` (woad shirt with rolled sleeves, split leather apron in the class colour, bandolier of corked flasks, goggles on the brow, satchel) | Light | `hair.buzzed`, brown | moustache | base, large, base, base | flask, bomb, trap |

The female figure ships the Tinker too (#775), the one class look it has: `class.tinker` in `outfit.class.tinker`, Light skin, `hair.buns` in brown, and a narrow face with large eyes.

### Male variety (#380)

So that not every man is "the same man with a different costume" (owner, 2026-10-25), the male figure keeps one rig and adds ages, builds, heights, skin tones and more hair and facial hair. Residents and NPCs combine them; mmorpg's seeded per-NPC look is a separate mmorpg issue.

- **Ages:** `humanoid-appearance.ages` lists `age.base` (the default; no change), `age.young`, `age.middle`, `age.old` and `age.weathered`. Each option has the morph weights it sets and the painted head `skin` it pairs with (`base`, `middle`, `aged` or `weathered`). The targets `age.*` are on the head and eyebrows (`ages.nodes`) and on the facial hair (`ages.followers`), so beards follow the jaw. Like the face keys they never move the cranium, ears or neck seam, so hair and headwear keep fitting; lids turn around the eyeball.
- **Builds:** `builds` lists `build.lean`, `build.average` (the default; no change) and `build.heavy`. The targets `build.lean` and `build.heavy` are on every mesh of every full-detail character variant (`builds.variants`) except the eyes, and on the armour, hair and facial-hair entries (`builds.entries`): a consumer sets the same weights on everything the character wears. Each vertex is scaled away from (heavy) or toward (lean) the axis of the bones it is skinned to, with a belly and seat; items take the weights of the nearest body vertices, so outer layers keep their clearance. Hanging garments (tabards, robes) grow round the body's vertical axis from the belly, so their hems hang straight. Their torso, hip, leg and skirt-chain weights are replaced by the spine at each vertex's height, so a tabard hung from the chest still clears the heavy belly behind it (#776; before, its chest weights let the belly push through by up to 5 cm in `Idle_Loop`).
- **Heights:** `heights` (0.91–1.09, default 1) is a uniform scale of the character root; attached items follow.
- **Skin tones:** `skinTones` lists six linear base-colour factors (`tone.fair` … `tone.deep`) for the Light skin's skin materials (`MI_Superhero_Male`, `MI_Regular_Male`).
- **Head skins:** `headSkins` names the entry `skin.head`: per base skin (`skin.dark`, `skin.light`), age skin and stubble shade, a material (`<skin>.<age>[.stubble.<shade>]`) whose base-colour and normal textures a consumer puts on the head material (`MI_Superhero_Male`). The aged and weathered skins are painted (forehead and frown lines, crow's feet, folds, spots; sun, ruddiness, squint lines and a scar), the middle-aged skin is a light version of the aged one, and every line is also cut into the normal map. Stubble is part of the skin texture, in a dark shade (black and brown hair) and a light one (blond and grey; `headSkins.stubbleShades`). Tones multiply the painted Light skins as they do the plain one.
- **Hair and facial hair:** hand-modelled in the Marshal's chunky-lock style ([`hair_beards.py`](../adapters/blender/hair_beards.py)): ridged locks on `T_Hair_1`, edges that thin into the skin and pointed clumps where hair hangs free. The hairstyles `hair.balding` (horseshoe with a clean edge), `hair.receding`, `hair.swept` and `hair.tied` (gathered at the nape by a leather tie that keeps its colour) ride `head.hair`; the beards and moustaches ride `head.armor` and replace the #376 kit shells under their names, so the presets keep naming `beard.full`, `beard.short` and `beard.moustache`. The [hair and beard kit](hair-kit.md) ships the same pieces as attachable skinned pieces of their own (#517).
- **Authoring:** [`male_variety.py`](../adapters/blender/male_variety.py) authors the keys in Blender on a copy of each outfit's character variant (with its plates) and of each hair entry; only the morph targets come back onto the shipped assets, after the face targets (`transferMorphTargets`, matched by position within 3 mm, because the composed characters re-pose a few neck vertices by up to 2 mm). [`skin_overlays.py`](../adapters/blender/skin_overlays.py) paints the head skins in the head's UV layout from the rest positions of its texels. The shape was reviewed in the live Blender; the review sheets come from `examples/male-variety/review.py`, which composes eight men from the built bundle.

### Secondary motion chains (#391)

Short accessory-bone chains on the male figure's long hair, beards and loose garments, for bounded, presentation-only secondary motion ([mmorpg#498](https://github.com/moenarch-games/mmorpg/issues/498)). A consumer springs the joints on top of the clips; there is no cloth engine and no new clip tracks. [`src/humanoid-secondary.ts`](../src/humanoid-secondary.ts) adds them after the age and build keys (`applySecondaryChains`).

- **Rest is unchanged:** each chain hangs from a `parent` joint and takes over part of that joint's skin weight only. At rest a chain joint moves rigidly with its parent, so a chain left in its bind pose deforms the mesh exactly as before, in every clip. Other joints keep their weights, so a robe's hem still follows the striding thighs and only the pelvis share swings.
- **Ramp:** the share a vertex hands over grows from 0 at the chain's first joint to all of it a few centimetres lower, so the waist, the shoulders, the scalp and the jaw never move. Side by side, chains blend by angle round the body (cos²), so a skirt does not tear between its front and side panels.
- **Joints:** named `<prefix>_01` … from the top. At rest each joint has the character's orientation (identity world rotation) and sits on the garment surface at its height; the chain runs straight down. Short garments get fewer joints (at least 12 cm apart).

| Where | Chains (parent → joints) |
| --- | --- |
| Long robes and coats: `outfit.monk`, `outfit.class.arcanist`, `outfit.class.necromancer`, `outfit.class.cleric` (with its tabard), `outfit.class.druid` | `pelvis` → `skirt_f_01..03`, `skirt_b_01..03`, `skirt_l_01..02`, `skirt_r_01..02` |
| Shorter skirts: `outfit.farmer` (smock), `outfit.soldier` (gambeson) | the same, with fewer joints |
| Tabards: `outfit.knight`, `outfit.class.warden` | `pelvis` → `skirt_f_*`, `skirt_b_*` |
| Apron: `outfit.innkeeper` | `pelvis` → `apron_01..02` (front only) |
| Capes and mantles: `outfit.class.ranger` (cloak), `outfit.class.rogue` (cape), `outfit.class.arcanist`, `outfit.class.necromancer`, `outfit.class.druid` (mantles) | `spine_03` → `cape_01..03` (back only) |
| `hair.long` (both textures) | `hair_root` → `hair_back_01..03` (the back curtain; the crown and fringe stay) |
| `hair.tied` | `hair_root` → `hair_tail_01..02` (below the tie) |
| `facial-hair.beards`: `beard.long`, `beard.full` | `beard_root` → `beard_01..02` (below the chin) |

- **Items:** the hair and facial-hair entries were static. The chained ones now have a skin whose root joint (`hair_root`, `beard_root`) is the item's scene origin with an identity transform, so it rides its socket exactly as before. Every other vertex of the item (the scalp, the jaw, the other beards in the entry) is weighted fully to the root.
- **Descriptor:** `humanoid-appearance` lists the chains by data, not by name: `outfits[].secondary`, `hair[].secondary` and `facialHair.options[].secondary`. Each chain has `id` (`skirt.front`, `skirt.back`, `skirt.left`, `skirt.right`, `apron`, `cape`, `scarf`, `hair.back`, `hair.tail`, `beard`), `kind` (`skirt`, `apron`, `cape`, `strap`, `hair`, `beard`), `parent`, the ordered `joints`, the mesh `nodes` it moves and a suggested `swingLimitDegrees` per joint (skirts 20, apron 15, capes 25, strap 30, hair back 15, tail 25, beard 12). Every skin variant of an outfit carries its chains.
- **Female figure:** it has no chains yet.

### Authored gait clips

[`adapters/blender/gait_clips.py`](../adapters/blender/gait_clips.py) authors these clips in Blender on the animated Ranger (#112, #399, owner answers 2026-10-18 and 2026-10-29, Atlas 6.1.7). No Mixamo data is used. The walk and jog clips form one matched family, so a consumer (mmorpg#517, mmorpg#538) can blend walk and jog by angle and by speed. They share the stance, the left foot plants at phase 0 in the backward loops, and the strafes share their swing phases and foot spans.

| Clip | Length | Motion | `humanoid-clips` |
| --- | --- | --- | --- |
| `Jog_Bwd_Loop` | 0.93 s (the jog's) | UAL1 `Jog_Fwd_Loop` played backwards, with the lowest spine joint pitched 18° back | `groundSpeedMetersPerSecond` |
| `Walk_Bwd_Loop` | 1.33 s (the walk's) | UAL1 `Walk_Loop` played backwards, pitched 2° back. The walk leans 5.5° forward and the jog 22°, so both backward loops end near the idle's lean | `groundSpeedMetersPerSecond` |
| `Jog_Strafe_Left_Loop` / `_Right_` | 0.5 s | side-step at 1.4 m/s | `sourceRootSpeedMetersPerSecond` 1.4 |
| `Walk_Strafe_Left_Loop` / `_Right_` | 0.8 s | the same side-step at 0.875 m/s: the same foot spans at a slower cadence, with lower lifts (6 cm and 4.5 cm), half the bob and a 3° roll | `sourceRootSpeedMetersPerSecond` 0.875 |
| `Walk_Start` | 0.8 s | the first `Idle_Loop` pose blended into `Walk_Loop`, ending exactly at its phase 0 | the travel at the rising walk speed |
| `Walk_Stop` | 0.8 s | `Walk_Loop` from phase 0 blended into the first `Idle_Loop` pose | the travel at the falling walk speed |
| `Turn_Left` / `Turn_Right` | 0.93 s | a 90° turn on the spot in two steps, inside foot first; the head and chest lead by up to 14° | the body ends rotated 90° (owner answer #112 Q2) |

In the strafes, each foot follows an explicit in-place trajectory. A planted foot slides against the travel direction at the reference speed. The lead foot swings out (phases 0.6 to 1.0, so it plants at phase 0). The trail foot swings in (0.3 to 0.55) and lands 12 cm short of the lead foot, so the legs never cross. A two-bone solve keeps the knees forward and the feet level, and the pelvis drops as far as the spread legs need. The upper body keeps the source loop's mean posture, with the swing damped to 45 %.

The travelling clips report the travel that the in-place clip stands for as `sourceRootDisplacement`, and its speed as `sourceRootSpeedMetersPerSecond`.

#### Runs at the game's speed (mmorpg#804)

The library jog and the side-steps have short strides: about 0.8 m a step and 0.35 m a side-step. At mmorpg's 6.3 m/s run and strafe, a consumer that keeps the feet planted plays them at 3.6× and 4.5×. The runs are authored at 6.3 m/s instead, so they play near 1× there (0.5× at the 3.2 m/s walk-to-run threshold):

| Clip | Length | Motion | `humanoid-clips` |
| --- | --- | --- | --- |
| `Run_Fwd_Loop` | 0.6 s (200 steps a minute) | 1.89 m steps. Each ball is planted from 34 cm ahead of the hip to 40 cm behind it (0.12 s), the heel rising from 45 % of the stance to 50° at toe-off. A flight follows; the swing heel kicks up behind, folds under the hip, and the knee drives forward before the shin reaches out and comes back to land. The knee bends from about 158° at touchdown to 140° at mid-stance to take the weight, and the pelvis rises 4.5 cm into the flight. The arms and spine are `Sprint_Loop`'s drive, raised from its 36° lean to about 18° | `groundSpeedMetersPerSecond` 6.3, `sourceRootSpeedMetersPerSecond` 6.3, `footPlants` |
| `Heavy_Run_Fwd_Loop` | 0.533 s (225 steps a minute) | #823: the heavy run, for a heavy weapon or load. 1.68 m steps: each ball is planted from 40 cm ahead of the hip to 44 cm behind it (0.13 s), a longer contact and a lower, flatter flight than the run's; the hips 88 % of the leg's length above the ankle at mid-stance (the run's 93 %), the feet on lines 9 cm out, the heel kicking up less and the knee driving lower. `Sprint_Loop`'s spine 10° further forward than the run's, the fists braced before the belly, elbows bent, swinging 4.5 cm. The heavy running strikes, the great weapons' carry loops and `Carry_Run_Loop` stand on its stride | `groundSpeedMetersPerSecond` 6.3, `sourceRootSpeedMetersPerSecond` 6.3, `footPlants` |
| `Run_Strafe_Left_Loop` / `_Right_` | 0.6 s | the same stride sideways. The pelvis turns 55° and the knees and feet 75° into the travel; the spine and neck turn the chest back to 15° from the facing and the head to the facing. The feet run on lines 13 cm before and behind the centre, so the swing knee passes the stance leg | the same, travel ±x |

The distances are the male's and scale with the female's shorter legs (0.825 m against 0.86 m); the speed and cadence stay. The left ball plants at phase 0 and the right at 0.5. `footPlants` lists each ball's planted span in seconds; in that span the ball moves back at exactly the ground speed. `bun scripts/check-combat-clips.ts` checks it with the planted-foot drift check (2 cm), counting the ground's movement.

### Authored hit clips (#399)

[`adapters/blender/hit_clips.py`](../adapters/blender/hit_clips.py) authors the hit reactions from the first `Idle_Loop` pose with explicit joint turns. No Mixamo data is used. They follow the water clips in bundle order.

- **`Hit_Upper_Front` / `_Back` / `_Left` / `_Right`** (roles `hit.upper.front`, `hit.upper.back`, `hit.upper.left` and `hit.upper.right`): 0.33 s one-shots. They key only the rotations of the `spine_01` subtree, so the pelvis and legs keep the walk or run underneath. The side names where the hit lands. Within 0.07 s the torso snaps away from it: back for a front hit, forward for a back hit, and sideways and twisted for a side hit. The head lags and the arms are thrown the other way, then everything eases back to the idle pose.
- **`Hit_Shove_Spin`** (role `hit.shove`): 1.8 s, full body. The shove jolts the torso back and spins the figure once round to its right on the spot, in four pivot steps, with the arms flung out and the chest lagging. It then crouches 6 cm to catch its balance and recovers into the idle pose, facing the way it started.

### Authored bow clips

[`adapters/blender/bow_clips.py`](../adapters/blender/bow_clips.py) authors the bow clips in Blender on the animated Ranger (#277, owner answer 2026-10-18: original keyframes, Mixamo only as reference). They follow the gait clips in bundle order. No Mixamo data is used.

| Clip | Role | Length | Motion |
| --- | --- | --- | --- |
| `Bow_Aim_Loop` | `bow.aim` | 2.5 s loop | Bow raised at the target, arrow nocked, the string set (partly drawn). |
| `Bow_Draw` | `bow.draw` | 0.7 s | From the set string to full draw; the chest turns side-on. |
| `Bow_Hold_Loop` | `bow.hold` | 2.5 s loop | Held at full draw, the nock at the right cheek. |
| `Bow_Release` | `bow.release` | 0.47 s | The string hand lets go on the second frame, flies back and opens; the bow arm drops a little. |
| `Bow_Recovery` | `bow.recovery` | 1.1 s | The string hand reaches the back quiver, then nocks and sets the next arrow. |
| `Bow_Cancel` | `bow.cancel` | 0.6 s | From full draw, the string is let down to the set pose. |

The clips form one loop: aim → draw → hold → release → recovery → aim, with cancel from hold back to aim.

- **Stance:** the pelvis turns 40° and each spine joint up to 15° more (5° at the set pose), so the left shoulder points at the target and the neck and head turn back to face it. The feet spread and turn with the pelvis.
- **Arms:** the bow sits in the left hand through `hand_l.bow`, and the arrow's nock in the right through `hand_r.arrow`. A two-bone solve places each arm; the elbow hinges about the joint's local X axis, and half of the wrist twist moves into the forearm.
- **Breathing:** the loops keep the breathing of the CC0 UAL1 `Idle_Loop`; the one-shots use its first frame.
- **Fingers:** they curl toward the palm: a fist on the bow's grip, a three-finger hook on the string, and an open hand after the release.

Each clip's `humanoid-clips` entry has a `bow` object:

- `sampleRate` (30) and `drawMeters`, one value per frame: how far the arrow socket sits behind the braced string along the bow's draw axis, 0 when the hand is off the string.
  - A consumer drives the bow's `nock` joint by this distance along `BOW_DRAW_CONTRACT.drawAxis`, or places `nock` at the `hand_r.arrow` socket.
  - The set pose is about 0.27 m, and full draw is 0.48 m: the nock 0.66 m behind the grip.
- `releaseSeconds` (`Bow_Release`): the string leaves the hand, the moment to launch the arrow.
- `arrowDrawnSeconds` and `nockedSeconds` (`Bow_Recovery`): the hand at the quiver, and the next arrow on the string.

`Bow_Release` also has the usual `contact` on `hand_r` (the fastest sample, kept as it is: consumers time against it).

The cycle is full body: the pelvis turns and the feet spread. For shots on the move, play the upper-body set (#419, [below](#upper-body-bow-rapid-and-power-clips-419)) over the gait instead.

### Grip poses (#285)

The retargeted clips leave the fingers at their open rest pose, so a held item would lie across an open hand. [`adapters/blender/grip_poses.py`](../adapters/blender/grip_poses.py) authors one static grip pose per hand socket and held role in Blender (`RANGER_GRIPS`). Each clip keys only the 15 finger and thumb rotations (`*_01`, `*_02`, `*_03`) of one hand, and the poses follow the bow clips in bundle order:

| Clip | Socket | Role | Hand |
| --- | --- | --- | --- |
| `Grip_Weapon_R`, `Grip_Weapon_L` | `hand_r.weapon`, `hand_l.weapon` | `one-hand-weapon` | A fist round a 14.5 mm grip (sword, dagger, mace). |
| `Grip_Shield_L`, `Grip_Shield_R` | `hand_l.shield`, `hand_r.shield` | `shield` | A fist round the shield's 12 mm hand handle. |
| `Grip_Book_L`, `Grip_Book_R` | `hand_l.shield`, `hand_r.shield` | `book` | A relaxed hand; the tome rests on the back of the hand. |
| `Grip_Staff_R`, `Grip_Staff_L` | `hand_r.staff`, `hand_l.staff` | `staff` | A fist round a 19 mm shaft. |
| `Grip_Bow_L` | `hand_l.bow` | `bow` | A fist round the 22 mm riser. |
| `Grip_Crossbow_R`, `Grip_Crossbow_L` | `hand_r.crossbow`, `hand_l.crossbow` | `crossbow` | A fist round the stock's 20 mm wrist; the handle is the crossbow's grip-frame Z axis (#389). |
| `Grip_Crank_L` | `hand_l.weapon` | `crank` | A fist round the crossbow crank's 12 mm handle, along the grip frame's Y (#419, `Crossbow_Reload`). |
| `Grip_Knife_Pinch_R` | `hand_r.weapon` | `throwing-knife` | A pinch (#418): the index bends round the blade and the other fingers fold into the palm (fixed curls, `PINCH`). The thumb then swings about its base until its pad lies on the blade's flat, across the blade from the index's last segment (#470; the blade runs along +Y through the surface's `through` (x, z), `thickness` thick). |
| `Grip_Flask_R` | `hand_r.weapon` | `flask` | The fingers and thumb close round a 40 mm-radius ball centred on the grip point (a flask or bomb, #418). |

- **Wrap:** each finger curls toward the palm, joint by joint from the knuckle, until its segment touches the handle (the radius plus the finger's half thickness from the handle's axis) or reaches the joint's limit (90°, 105°, 80°). The thumb then swings over the wrapped index finger and bends its tip round the handle. The handle is the item's grip-frame Y axis through the socket (Z for the crossbow).
- **Metadata:** each `humanoid-clips` entry has `role: "grip"`, `loop: true` and `grip: { socket, role }`.
- **Consumer:** while a hand socket holds an item, play the grip whose `grip.socket` and `grip.role` match on top of the body clip. The carry sockets (`hand_r.carry`, `hand_l.carry`, #687) have no grip of their own: they share the weapon sockets' grip point and handle axis, so play `Grip_Weapon_R` or `Grip_Weapon_L`. The grip replaces that hand's finger rotations: drop them from the body clip, or give the grip the full weight on those joints. The bow clips already carry their own finger curl (a fist on the grip and a hook on the string), so they need no grip.
- **Shield handle:** in the hand sockets the heater is held with the forearm across the board (`examples/weapons/derive-sockets.ts`), so the shield's hand handle runs along its Y axis, across the palm, and the forearm strap sits toward +X round the left forearm (#285). Before #285 the handle ran along the fingers, so a fist could not close round it.

### Water clips (#393)

[`adapters/blender/swim_clips.py`](../adapters/blender/swim_clips.py) authors the water locomotion for mmorpg#499 (Atlas 6.6.41) in Blender on the animated Ranger, from explicit limb trajectories. Mixamo was only watched as reference. The clips are in place and follow the grip poses in bundle order. A consumer plays them by name.

| Clip | Length | Motion |
| --- | --- | --- |
| `Wade_Fwd_Loop` | 1.5 s loop | Waist-deep walk at 0.75 m/s: the swing foot lifts 20 cm with the knee forward, the pelvis sits 5 cm lower, the torso leans 9° forward, and the forearms are held up and forward. `humanoid-clips` records its `groundSpeedMetersPerSecond` like the land gaits. |
| `Swim_Idle_Loop` | 1.6 s loop | Treading water upright: eggbeater legs (thighs about 48° forward, knees circling out of phase), the forearms sculling in front of the chest, and the head up. |
| `Swim_Fwd_Loop` | 1.3 s loop | Front crawl. Each arm pulls under the body and recovers over the back with a high elbow, the torso rolls 28° with the pull, and there are three flutter kicks per cycle. Its entry has `strokeSpeedMetersPerSecond: 1.8`. |
| `Swim_Down_Loop` | 1.6 s loop | Breaststroke with a long glide. |
| `Swim_Up_Loop` | 1.15 s loop | A quicker breaststroke whose pull sweeps the hands down to the hips. |
| `Swim_Enter` | 0.8 s | From the first `Idle_Loop` pose, the arms rise to the surface and the legs draw up, ending in the first `Swim_Idle_Loop` pose. |
| `Swim_Exit` | 1.0 s | From the first `Swim_Idle_Loop` pose, one leg reaches down and the arms press the water, ending in the first `Idle_Loop` pose. |

The strokes are authored **upright**, with the body along +Y and facing +Z. Overhead is "ahead" in the swim, and in front of the chest is the pool floor. The consumer pitches the whole body (`crates/mmorpg-presentation/src/units/swim.rs`), so an authored lean would be applied twice.

### Traversal clips (#416)

[`adapters/blender/traversal_clips.py`](../adapters/blender/traversal_clips.py) authors the climbing, mantling, ladder and rope clips for mmorpg#490 (`ActionId::Climb` / `Mantle`) and mmorpg#500 (Atlas 6.6.43) in Blender on the animated Ranger. Hand and foot targets on the face, ledge, rung or rope are solved with two-bone IK each frame. Mixamo and the CC0 UAL2 `ClimbUp_1m_RM` were only watched as reference. The clips are in place, follow the hit reactions in bundle order, and key their own fingers, so no `Grip_*` applies while climbing: a claw on holds and edges whose tips reach one to three centimetres into the rock, the hand flat on a ledge's top, and a fist round rungs and the rope with the thumb on the index finger. The surface is in front of the body (+Z). Until 2026-12-29 the fingers bent over the back of the hand ([before and after](../review/humanoid-climb-hands/before-after.jpg)); the recipe now refuses that.

| Clip | Length | Motion | `humanoid-clips` |
| --- | --- | --- | --- |
| `Climb_Idle_Loop` | 1.0 s loop | Four holds, 36 cm from the pelvis to the face; breathing, and the right hand re-grips once. | |
| `Climb_Up_Loop`, `Climb_Down_Loop` | 0.6 s loops | Hand over hand, diagonal limbs together (the feet 0.15 cycle after the hands), 32 cm per move. Down is Up played backwards. | `climbSpeedMetersPerSecond: 0.9` |
| `Climb_Left_Loop`, `Climb_Right_Loop` | 1.0 s loops | Shuffling sideways, the hand on the travelling side first, then the feet. | `climbSpeedMetersPerSecond: 0.75` |
| `Climb_TopOut` | 1.0 s | From the first `Climb_Idle_Loop` pose: pull on the edge just above the high hold, press, right knee over, stand on top; ends in the first `Idle_Loop` pose. | `edgeHeightMeters`, `travelSamples` |
| `Climb_LetGo` | 0.4 s | The hands open, arms and legs push away from the face, the body leans back. | |
| `Mantle_Low` | 0.6 s | A 0.7 m ledge: hands on the edge, step up, stand. | `ledgeHeightMeters: 0.7`, `travelSamples` |
| `Mantle_Mid` | 0.9 s | A 1.3 m ledge: chest-high pull-up, press, knee over, stand. | `ledgeHeightMeters: 1.3`, `travelSamples` |
| `Mantle_High` | 1.3 s | A 1.9 m ledge: reach and hop to the edge, hang with the feet on the face, pull, press, stand. | `ledgeHeightMeters: 1.9`, `travelSamples` |
| `Ladder_Idle_Loop`, `Ladder_Up_Loop`, `Ladder_Down_Loop` | 1.0 s idle, 0.5 s climbing loops | Rungs every 0.30 m, 36 cm in front of the pelvis; both feet stand on the rung 0.6 m below the pelvis, and each hand and foot moves one rung a step. | `rungSpacingMeters: 0.3`, `climbSpeedMetersPerSecond: 0.6` (Up, Down) |
| `Rope_Idle_Loop`, `Rope_Up_Loop`, `Rope_Down_Loop` | 1.0 s loops | A vertical rope 30 cm in front of the pelvis: hand over hand, the feet clamp the rope and re-clamp higher once a cycle. | `climbSpeedMetersPerSecond: 0.6` (Up, Down) |

- **Travel:** every clip is in place. The loops' travel is their `climbSpeedMetersPerSecond`: scale the playback rate by the zone's speed over it. The mantles and the top-out stand for the rise and forward step in `sourceRootDisplacement` (`y` the ledge or edge height, `z` the step onto the top), and `travelSamples` (`sampleRate` 30, one glTF translation per frame) is the root path the body was authored against: rising with the pull, then stepping forward. A consumer moving its capsule on another path still gets the hands on the edge as long as the capsule is near that path; the contacts tell it where.
- **Contacts:** `contacts` lists each hand and foot plant: `limb` (`hand_l`, `hand_r`, `foot_l`, `foot_r`), `startSeconds`, `endSeconds` (past the clip's end when a loop's plant wraps) and `position`, the joint's model-space position (glTF axes, metres) when the plant starts. For bounded hand and foot placement (mmorpg#500), offset the limb by the difference between the real hold or edge and that position.
- **Chain pose:** `secondaryPose` is `{ sampleRate: 30, joints }`: one local rotation per frame (glTF `[x, y, z, w]`, under the joint's parent) for `skirt_f_01`, `skirt_b_01`, `skirt_l_01`, `skirt_r_01` and `cape_01` (under `pelvis`, or `spine_03` for the cape), and for `skirt_f_03`, `skirt_l_02` and `skirt_r_02` (under the joint above). The consumer plays it under its spring (mmorpg#498) on the chains the worn outfit has, so a kit without a joint simply skips it. The front panel turns forward by 45% of the higher thigh's forward lift (at most 40°), but its first segment stops 10 cm short of the face, rung plane or rope. Each side panel turns towards its own thigh, out and forward, by 80% of the thigh's angle from hanging (at most 75°). Past the knee, the front panel from `skirt_f_03` and each side panel from its `_02` joint hang plumb over the shin. The back panel turns back by 45% of a thigh's backward reach (at most 20°). The cape hangs but stays off the back. No clip keys the chain joints themselves: the shared clips have no chain nodes.
- **Long robes (#443):** the face, rung plane or rope stays at least 6 cm in front of the knees. A knee that would enter it opens sideways round the hip-ankle line instead. The climbing and ladder steps are short (32 cm and one rung), so a thigh rises to about 70° at most. A long robe rides the thighs and shins through its skin weights (the chains move only the pelvis's quarter), so a thigh raised to level would lift that half of the robe clear of the other shin.
- **Review:** reviewed in the live Blender on the male `outfit.monk` and `outfit.class.arcanist`, with their #391 chains driven by `secondaryPose`, and on the female tanner (Hilda; her skirt and apron have no chains), against a rock face, a ladder and a rope. The knees and the robe's front stay behind the face, the rungs and the rope. The shins stay under the robe, except where the lifted foot steps out under the hem to its hold. Known gaps:
  - Near the lifted foot's hold, the robe's hem still reaches up to about 0.25 m into the face. It follows the calf; moving the calves' weight to the chains would expose the shins in the gaits.
  - On the female tanner's skirt, the knee shows as a small patch at the highest climbing and ladder step.

### Sword and shield clips (#417)

[`adapters/blender/sword_clips.py`](../adapters/blender/sword_clips.py) authors the mmorpg Warden's sword-and-shield clips and the Redbrand specials in Blender on the animated Ranger. Each key names the sword grip (its position, the blade direction and the leading edge) on the `hand_r.weapon` socket and the shield grip (its position, face and top) on `hand_l.shield`; two-bone arm IK puts the hands there, and the chest turn is spread over `spine_01`–`03`. Between keys the grips follow a Catmull-Rom curve that starts and ends at rest. Mixamo was only watched as reference. The clips are in place, follow the traversal clips in bundle order and key no fingers: the consumer keeps `Grip_Weapon_R` and `Grip_Shield_L` over them. The strikes start and end in the guard's ready pose: the first `Idle_Shield_Loop` pose with the sword at the right hip, blade forward and up.

| Clip | Length | Layer | Motion | `humanoid-clips` |
| --- | --- | --- | --- | --- |
| `Sword_Slash_{High,Mid,Low}_{L,C,R}` | 0.6 s | `spine_01` | Wind-up by 0.18 s, contact at 0.3 s, follow-through by 0.41 s. `L` is a forehand diagonal ending on the figure's left, `R` a backhand ending on its right; `C` is an overhead blow (high), a thrust (mid) or a low sweep (low). The row sets the height the blade crosses: head, chest or thigh. The shield opens out to the left while the sword passes. | `role: sword.directed`, `aim: { height, side }` (`high`/`mid`/`low`, `left`/`centre`/`right`), `contact` (`hand_r`) |
| `Sword_Heroic` | 0.8 s | `spine_01` | A slow wind-up high over the right shoulder, leaning back, then a hard diagonal chop at 0.53 s. | `role: sword.heroic`, `contact` |
| `Sword_Cleave` | 0.9 s | full | A flat sweep from the right-back to the left; the torso turns 120° (a third in the pelvis, feet planted) and dips 7 cm. | `role: sword.cleave`, `contact` |
| `Charge_Run_Loop` | 0.6 s loop | full | The `Sprint_Loop` legs (its cycle in 0.6 s), the chest leaning 16° forward, the shield ahead of the chest, the sword held back and up. | `role: charge.run` |
| `Charge_Impact` | 0.5 s | full | From the charge's first pose: the shield and left shoulder drive forward at 0.1 s while the legs brake into the guard stance, then back to the ready pose. | `role: charge.impact`, `contact` (`hand_l`) |
| `Shield_Guard_{High,Mid,Low}_Loop` | 2.0 s loops | `spine_01` | `Idle_Shield_Loop` resampled to 2 s with the shield held in the lane: over the face and brow, before the chest, or low before the thighs with the chest bent 16°. | `role: shield.guard-high` / `-mid` / `-low` |
| `Stun_Loop` | 1.5 s loop | full | From `Idle_Loop`: knees soft, the pelvis sways in a figure of eight, the chest hangs and rolls, the head lolls behind it, the arms hang. | `role: stun` |
| `Respawn_Rise` | 1.5 s | full | From kneeling on the right knee with the head bowed to the first `Idle_Loop` pose; the rise runs from 0.33 s to 1.32 s. The left foot steps 0.5 m forward, so the front thigh slopes down to the knee and the shin slants under a robe or tabard. | `role: respawn`, `secondaryPose` |
| `Sword_Whirl` | 1.2 s | full | Telegraphed: a crouch winding 42° to the left (to 0.41 s), one turn round to the right with the blade held out (0.46–0.94 s, the feet pivoting in two steps each), then the guard. Ends facing the way it started. | `role: sword.whirl`, `contact` |
| `Sword_Overhead_Smash` | 1.4 s | full | The arming sword in the right hand, the left hand joining on the hilt; a slow two-handed raise high overhead (to 0.7 s) with a held, trembling top, the slam to the ground in front by 0.98 s with the knees bent 18 cm, a slow recovery. | `role: sword.overhead-smash`, `contact` |

- **Layer:** the `spine_01` clips keep only the rotations of `spine_01` and its descendants, so a consumer plays them over walking or running legs (mmorpg `UPPER_BODY_ROOT`).
- **Contact:** `contact` is the presentation landmark the build records for every strike (the moment the joint moves fastest). It never times gameplay: the zone keeps owning windup, active and recovery.
- **Chain pose:** `Respawn_Rise` has a `secondaryPose`, set as in `Cast_Summon_Raise`. The other clips have none.
- **Review:** reviewed in the live Blender on the male `outfit.class.warden` and `outfit.knight` with the arming sword and heater shield on their sockets. `Respawn_Rise` was reviewed again on `outfit.knight` and `outfit.class.arcanist` with the chains driven (#443): the tabard's front panel lies over the raised thigh, and the robe covers the knee and the shin.

### Dagger, throw and bandage clips (#418)

[`adapters/blender/dagger_clips.py`](../adapters/blender/dagger_clips.py) authors the mmorpg Rogue's kit in Blender on the animated Ranger. The Rogue fights with two daggers, the main one on `hand_r.weapon` and the off-hand one on `hand_l.weapon`. Each key names a hand's grip position, blade direction (the item's +Y) and edge (+X); two-bone arm IK puts the hands there and the chest turn is spread over `spine_01`–`03`. Between keys the grips follow a Catmull-Rom curve that starts and ends in the ready stance; a cut turns its edge along the hand's motion. Mixamo was only watched as reference. Every clip starts from the first `Idle_Loop` pose, keeps only the `spine_01` subtree (played over standing, walking or running legs, mmorpg `UPPER_BODY_ROOT`), keys no fingers and follows the sword clips in bundle order. The throws, the flourish and the bandage start and end in the stance's first pose. #738 moved the five dagger attacks to the strike recipe (below, [Fist, two-handed and bow strikes](#fist-two-handed-and-bow-strikes-hits-and-deaths-711)), full body from the dagger guard, with their names and roles.

| Clip | Length | Motion | `humanoid-clips` |
| --- | --- | --- | --- |
| `Dagger_Idle_Loop` | 2.0 s loop | The low twin-dagger stance: the chest bent 10°, the main dagger low before the right hip, the off-hand dagger before the left of the chest, both pointing forward and up. The hands ride the `Idle_Loop` breathing; the chest sways ±3°. | `role: dagger.idle` |
| `Flourish_Haste` | 0.7 s | Both blades come up before the chest; their tips circle twice in opposite senses (0.1–0.49 s), then they cross and return. Also the Ranger's Rapid Fire buff. | `role: flourish.haste` |
| `Throw_Knife` | 0.5 s | The right hand reaches the belt (`drawSeconds` 0.09), cocks out to the right and back, and flicks flat forward sidearm, letting go at `releaseSeconds` 0.28; the off hand points the way. | `role: throw.knife`, `contact` (`hand_r`), `drawSeconds`, `releaseSeconds` |
| `Throw_Lob` | 0.8 s | The right hand reaches the belt (0.16 s), swings underarm back past the hip and up, and lets go before the face at 0.5 s; the off hand points the way. | `role: throw.lob`, `contact` (`hand_r`), `drawSeconds`, `releaseSeconds` |
| `Bandage_Self` | 1.5 s | The left forearm comes up across the body; the right hand wraps round it three times, creeping from the wrist up the forearm (0.3–1.17 s), and tugs the end out to the right. The chest bends 16° to look at it. | `role: bandage.self` |

- **Items:** the clips key only the hands; what each hand holds is the consumer's choice. For a throw, at `drawSeconds` the hand's grip origin is the `belt.throwable` socket's origin (the hand holds the item turned 45° out of the belt, where the socket holds it upright, #470): sheathe the main dagger at `hip_r.stowed` and move the knife (`equipment.throwing-knife`, `Grip_Knife_Pinch_R`) or the flask or bomb (`equipment.venom-flask`, `equipment.blasting-bomb`, `Grip_Flask_R`, #467) from `belt.throwable` into `hand_r.weapon`. At `releaseSeconds` the projectile leaves the hand; the dagger comes back to the hand when the clip ends. For `Bandage_Self`, sheathe both daggers (`hip_l.stowed`, `hip_r.stowed`) or keep them: the right hand's grip frame circles the forearm with its blade along it.
- **Contact:** a presentation landmark only, as for the sword clips, but at the authored strike (the times above) or, for a throw, at `releaseSeconds`, not at the fastest sample: a dagger hand turns fastest in its wind-up.
- **Review:** reviewed in the live Blender on the male `outfit.class.rogue` with the blackened dagger on `hand_r.weapon` and `hand_l.weapon` (no grip poses applied). The cape chain is not posed by these clips. The pinch and flask grips were not reviewed on an item.

### Upper-body bow, rapid and power clips (#419)

[`adapters/blender/bow_clips.py`](../adapters/blender/bow_clips.py) also authors the ranged kit for shots on the move (mmorpg#517), Rapid Fire and the Aimed or Piercing Shot (`RANGER_BOW_UPPER_CLIPS`, the `bow-upper` family). They follow the dagger clips in bundle order, so the clips before them keep their places. Every one keeps only the `spine_01` subtree (mmorpg `UPPER_BODY_ROOT`): the pelvis and legs are left in the idle and come from the gait the consumer plays under them.

| Clip | Length | Motion | `humanoid-clips` |
| --- | --- | --- | --- |
| `Bow_Aim_Upper_Loop`, `Bow_Draw_Upper`, `Bow_Hold_Upper_Loop`, `Bow_Release_Upper`, `Bow_Recovery_Upper`, `Bow_Cancel_Upper` | as the cycle | The cycle re-authored with the hips square: the chest turns about 70° over still hips (60% of the cycle's 40° pelvis turn moves into `spine_01`-`03`, on top of the spine's own 5-15° per joint). The set string is shorter than the cycle's (about 0.21 m), full draw about the same (0.46 m). | `role: bow.<cycle role>.upper`, `bow`; `Bow_Release_Upper` has `contact` |
| `Bow_Rapid_Release` | 0.33 s | From the set string: full draw by frame 3, loosed on frame 4 (`releaseSeconds` 0.13); the hand flies back toward the quiver, takes the next arrow (`arrowDrawnSeconds` 0.23) and is set on the string again at the end (`nockedSeconds`), so it plays back to back. | `role: bow.rapid-release`, `bow`, `contact` |
| `Bow_Power_Draw` | 1.0 s | A slow draw from the set string past full draw: the nock 5 cm further back in the second half, the chest turning 30% further. It ends held; loose with `Bow_Release_Upper` (the draw jumps 5 cm back to full draw on its first frame). | `role: bow.power-draw`, `bow` |

- **Draw:** each entry has the cycle's `bow` object (`sampleRate`, `drawMeters` per frame, and `releaseSeconds`, `arrowDrawnSeconds`, `nockedSeconds` where the clip has them); drive the nock from it exactly as for the cycle (mmorpg#563).
- **Contact:** at `releaseSeconds` (the cycle's `Bow_Release` keeps its fastest-sample contact).
- **Review:** reviewed in the live Blender on the male `outfit.class.ranger` with the long bow on `hand_l.bow`, the arrow on `hand_r.arrow` and the quiver on `back.quiver` (the bow's `nock` was not driven in review). The cloak and hood chains are not posed by these clips.

### Crossbow clips (#419)

[`adapters/blender/crossbow_clips.py`](../adapters/blender/crossbow_clips.py) authors the Redbrand Crossbowman's kit in Blender on the animated Ranger (`RANGER_CROSSBOW_CLIPS`, the `crossbow` family, after the upper-body bow clips in bundle order). Each key names the crossbow's frame: two-bone arm IK puts the right hand's `hand_r.crossbow` grip on the stock's wrist and the left hand's `hand_l.crossbow` grip on the fore-stock, 20 cm ahead of the wrist and just under it. Every clip starts from the first `Idle_Loop` pose and keys no fingers; all but the footwork (#754) keep only the `spine_01` subtree. The footwork runs the aim or the whole reload over legs that step straight back: the weight moves over the standing foot, the stepping heel peels, the foot reaches back low and lands on its ball and the heel settles; the knees stay soft, the hips turn with each step and the chest turns back against them, so the crossbow stays on the target. It starts and ends on the aim's footing (`Idle_Loop`'s), is in place (the travel in `sourceRootDisplacement`, so the game moves the capsule), records a `secondaryPose` for the #391 chain joints and holds each planted ball within 1.1 mm once the travel is added back. Review sheet (a stand-in crossbow on `hand_r.crossbow`, travel added back): [`review/combat-standard/Crossbow_Footwork.jpg`](../review/combat-standard/Crossbow_Footwork.jpg). Mixamo was only watched as reference.

| Clip | Length | Motion | `humanoid-clips` |
| --- | --- | --- | --- |
| `Crossbow_Idle_Loop` | 2.0 s loop | Carried low in both hands across the body, the wrist before the right hip and the prod forward and to the left; the hands ride the `Idle_Loop` breathing and the chest sways ±2°. | `role: crossbow.idle` |
| `Crossbow_Aim_Loop` | 2.0 s loop | The butt in the right shoulder, just in front of the collarbone, the groove 11 cm under the right eye and level; the chest turns 15° to bring the right shoulder back and the head leans onto the stock. Breathing as the idle. | `role: crossbow.aim` |
| `Crossbow_Fire` | 0.4 s | From the aim: the bolt looses on frame 2 (`releaseSeconds` 0.067); the muzzle kicks up 7° about the butt and the stock pushes back 3.5 cm by 0.1 s, then settles back to the aim. | `role: crossbow.fire`, `crossbow`, `contact` (`hand_r`) |
| `Crossbow_Reload` | 1.6 s | From and back to the aim: the crossbow comes down muzzle-first, butt to the belly (0.26 s); the left hand takes the crank on the left of the stock and winds it twice (0.32-0.85 s, `spannedSeconds`); the crossbow comes level at the waist, where the left hand holds it alone (`leftHandSeconds` 0.96-1.44 s) while the right hand draws a bolt over the right shoulder from `back.quiver` (`boltDrawnSeconds` 1.15) and lays it in the groove (`reloadedSeconds` 1.34), then retakes the wrist; up to the shoulder by 1.6 s. | `role: crossbow.reload`, `crossbow` |
| `Crossbow_Backpedal` | 1.0 s | #754: from the aim, three steps back holding it: the right foot back (0.1-0.34 s), the left past it (0.42-0.66 s), the right closes beside it (0.74-0.92 s) as the knees rise into the aim's footing; 0.56 m back. | `role: crossbow.backpedal`, `crossbow` (`from`/`to` `crossbow.aim`, `direction` `back`) |
| `Crossbow_Reload_Back` | 1.6 s | #754: `Crossbow_Reload`'s arms, crossbow and marks carried with the chest over five short steps back (right, left, right, left, the right closing at 1.38-1.5 s); 0.78 m back. | `role: crossbow.reload-back`, `crossbow` (the reload's marks, `from`/`to` `crossbow.aim`, `direction` `back`) |

- **Items:** the crossbow (`equipment.crossbow`) rides `hand_r.crossbow` with `Grip_Crossbow_R`, and the left hand plays `Grip_Crossbow_L`. On the reload the left hand plays `Grip_Crank_L` over `crankSeconds` (the crank is the crossbow's own; no item goes on `hand_l.weapon`). Over `leftHandSeconds` the crossbow rides the left hand: at the start, reparent it to `hand_l` keeping its world transform, and at the end put it back on `hand_r.crossbow` (the right hand's grip is on the wrist again there). The bolt rides `hand_r.arrow` (nock at the origin, shaft along +Z) from `boltDrawnSeconds` to `reloadedSeconds`, then stays in the groove until the next `releaseSeconds`. The crossbow stays spanned in its mesh throughout.
- **`crossbow` object:** `releaseSeconds` (fire), and `crankSeconds` (the winding, start and end), `spannedSeconds`, `leftHandSeconds`, `boltDrawnSeconds`, `reloadedSeconds` (reload, and `Crossbow_Reload_Back`); `from`, `to` and `direction` (the footwork).
- **Contact:** at `releaseSeconds`.
- **Socket change:** the crossbow sockets turned 180° about the stock (`docs/humanoid-sockets.md`): the top of the stock now faces the fingertips, so the forearm hangs under it and the elbow drops at the shoulder.
- **Review:** reviewed in the live Blender on the male `outfit.redbrand` (then a Ranger variant, now the [Redbrand faction kit](redbrand-kit.md)'s figure) with the crossbow on `hand_r.crossbow` and an arrow standing in for the bolt on `hand_r.arrow` (no grip poses applied; the Redbrand wears no quiver, so the bolt comes from where `back.quiver` would be).
- **Joint limits (#918):** the arms are solved inside the [joint limits](humanoid-joint-limits.md#arms-solved-inside-the-limits-918) by the same arm block as the strikes, and the crossbow never turns in the hand (the crank's handle may). For the wrists to hold it, the reload cants the crossbow: muzzle down for the crank it is turned 45° further left and canted 30° back, and level at the waist 30° further left and canted 60° on to its right side, so the left hand cradles the fore-stock and the right lays the bolt in from above; the bolt is laid turned 150° about its shaft and on a frame, so `reloadedSeconds` is 1.333 s (was 1.344) and the bolt lies in the groove there. The aim, the fire and the start and end of the reload still need the right wrist up to 10° past its range (the butt in the shoulder and the groove under the eye leave it no other way), which the build's limiting takes.

### Casting, staff and mace clips (#420)

[`adapters/blender/cast_clips.py`](../adapters/blender/cast_clips.py) authors the casters' kit in Blender on the animated Ranger (`RANGER_CAST_CLIPS`, the `cast` family, after the crossbow clips in bundle order). The clips are shared **cast styles**: the school (fire, frost, shadow, holy, nature) shows through VFX, not separate clips. Each key names the right hand's item frame (the staff on `hand_r.staff`, or the sword on `hand_r.weapon`) and the left hand's palm (the wrist, the fingers and the palm's normal). #738 moved the mace blows and the staff strikes `Staff_Strike_A`/`B` to the [strike clips](#movement-state-strikes-709). Two-bone arm IK puts the hands there, the chest turn is spread over `spine_01`-`03`, and the left hand's casting shape (open, cupped, clawed, pointing or a fist) is keyed on its finger joints. The right hand's fingers are left to the grip pose. Mixamo was only watched as reference. Every clip starts from the first `Idle_Loop` pose and is in place.

The Cleric's mace blows `Mace_Swing_A` and `Mace_Swing_B` were authored here until #738 redid them full body in the strike recipe ([movement-state strikes](#movement-state-strikes-709)).

| Clip | Length | Layer | Motion | `humanoid-clips` |
| --- | --- | --- | --- | --- |
| `Cast_Charge_Loop` | 1.0 s loop | `spine_01` | The staff upright before the right of the chest, the left hand cupped before the chest toward it, circling 2.5 cm; the chest sways ±2°. | `role: cast.charge` |
| `Cast_Release_Push` | 0.5 s | `spine_01` | From the charge's first pose: the palm draws back, then thrusts forward, palm out, at 0.22 s; back to the idle. | `role: cast.release.push`, `contact` (`hand_l`) |
| `Cast_Release_Overhand` | 0.6 s | `spine_01` | From the charge: the left hand winds up beside the head and hurls forward and down at 0.31 s. | `role: cast.release.overhand`, `contact` (`hand_l`) |
| `Cast_Channel_Beam_Loop` | 1.5 s loop | `spine_01` | The staff aimed forward and up, braced by the left palm beside it; a slight push and tremble. The beam starts at the staff's head. | `role: cast.channel.beam` |
| `Cast_Channel_Drain_Loop` | 1.5 s loop | `spine_01` | The clawed left hand reaching forward, pulling back 16 cm twice per loop (`pulseSeconds` 0.375, 1.125) while the chest leans back. | `role: cast.channel.drain` |
| `Cast_Channel_Sky_Loop` | 2.0 s loop | `spine_01` | The staff raised high at the right, its head circling 4 cm; the left palm open upward; the head tipped back. | `role: cast.channel.sky` |
| `Cast_Nova` | 0.8 s | full body | The staff lifts, then stamps its foot on the ground beside the right foot at 0.38 s while the knees bend 9 cm (the feet stay planted) and the left arm sweeps out low. | `role: cast.nova`, `contact` (`hand_r`) |
| `Cast_Cone` | 0.9 s | `spine_01` | Palm forward, swept from the right to the left with a 56° chest turn between 0.29 and 0.67 s (`sweepSeconds`). | `role: cast.cone`, `contact` (`hand_l`) |
| `Cast_Curse_Point` | 0.5 s | `spine_01` | A pointing hand flicked forward from the chest at 0.25 s. | `role: cast.curse`, `contact` (`hand_l`) |
| `Cast_Ground_Sweep` | 0.7 s | `spine_01` | The palm raised, then swept down toward the ground ahead at 0.39 s, the chest bending 16°. | `role: cast.ground`, `contact` (`hand_l`) |
| `Cast_Self_Ward` | 0.9 s | `spine_01` | Fist to the chest, then both arms thrown open (the staff tipped out) at 0.54 s. | `role: cast.self`, `contact` (`hand_l`) |
| `Cast_Ally` | 0.7 s | `spine_01` | An open palm reaching forward and a little to the left at 0.34 s. | `role: cast.ally`, `contact` (`hand_l`) |
| `Warcry` | 1.0 s | `spine_01` | The weapon on `hand_r.weapon` thrust straight up by 0.4 s and held, the left fist clenched, chest and head thrown back. | `role: warcry` |
| `Cast_Summon_Raise` | 1.5 s | full body | Kneels on the right knee with the staff planted (0.45-1.05 s, `kneelSeconds`), the left palm reaching down beside the knee; the palm turns up and rises (the summon at 0.93 s) while the caster stands. | `role: cast.summon.raise`, `contact` (`hand_l`), `secondaryPose` |
| `Cast_Summon_Call` | 1.2 s | `spine_01` | Two fingers to the mouth for a whistle (0.5 s), then a beckoning sweep of the open hand. | `role: cast.summon.call` |
| `Cast_Raise_Wall` | 1.0 s | `spine_01` | Both hands low, palms up, lifted to head height at 0.66 s. | `role: cast.wall`, `contact` (`hand_l`) |
| `Cast_Interrupted` | 0.4 s | `spine_01` | From the charge: a recoil, hands thrown back and apart, the head back, then the idle. | `role: cast.interrupted` |

- **`cast` object:** `releaseSeconds` (every one-shot: the spell leaves the hand, the staff stamps, the blow lands, the ally is touched), `startsFrom: "Cast_Charge_Loop"` (the releases and the interrupt start in the charge's first pose, so crossfade from it), `channelJoint` and `channelPoint` (where the effect starts: `hand_l` and the middle of the palm, or `hand_r` and the staff's head 1.05 m up the shaft, or for the nova its foot; `channelPoint` is in the joint's glTF frame), `sweepSeconds` (cone), `pulseSeconds` (drain) and `kneelSeconds` (summon).
- **Contact:** at `releaseSeconds`, not at the fastest sample: a wind-up moves faster than the release.
- **Items:** the staff (`equipment.staff.*`) rides `hand_r.staff` with `Grip_Staff_R`; in the staff strikes the left hand plays `Grip_Staff_L`. The Arcanist's tome rides `hand_l.shield` with `Grip_Book_L` and simply follows the casting hand (playing `Grip_Book_L` replaces the keyed casting shape). The Cleric's mace and the Warden's sword ride `hand_r.weapon` with `Grip_Weapon_R`; the casting clips put the right hand where the staff would be, so a mace in that hand just follows it.
- **Chain pose:** `Cast_Summon_Raise` has a `secondaryPose` with the same joints as the traversal clips. The front panel follows 70% of the front thigh's lift (at most 70°), so the robe stays over the knee. The side panels follow their thighs, and past the knee the panels hang plumb over the shin.
- **Long robes:** the clips keep the feet under the body. `Cast_Nova` bends the knees with the feet planted rather than stepping out; the robe stretches over the knees but no leg passes through it.
- **Review:** reviewed in the live Blender on the male `outfit.class.arcanist` with the crystal staff on `hand_r.staff` and the tome on `hand_l.shield`, and on `outfit.class.cleric` with the flanged mace on `hand_r.weapon` (no grip poses applied). In `Cast_Summon_Raise`, with the chain pose driven, the front panel lies over the raised knee, and the reaching palm stays about 0.45 m above the ground. Since #443, the left foot steps 0.5 m forward (it was 0.26 m) and the pelvis drops 0.40 m (it was 0.42 m). The front thigh slopes down to the knee, and the robe covers the shin; only the boot shows in front of the hem.

### Social and interaction clips (#421)

[`adapters/blender/social_clips.py`](../adapters/blender/social_clips.py) authors the emotes and the everyday interactions in Blender on the animated Ranger (`RANGER_SOCIAL_CLIPS`, the `social` family, after the cast clips in bundle order). Each key names a palm frame: the middle of the palm (for the knock, the knuckles of the curled fingers), the fingers and the palm's normal. Two-bone arm IK puts the hands there, the chest turn is spread over `spine_01`-`03`, and the hand shapes (open, flat, point, fist, grip, cup, claw) are keyed on the finger joints. The full-body clips move the pelvis and put the ankles on explicit targets with two-bone leg IK. Mixamo and the CC0 UAL1 `Interact`, `Fixing_Kneeling`, `Idle_Talking_Loop` and `Sitting_*` clips were only watched as reference. Every clip starts from the first `Idle_Loop` pose and is in place.

| Clip | Length | Layer | Motion | `humanoid-clips` |
| --- | --- | --- | --- | --- |
| `Emote_Wave` | 1.6 s | `spine_01` | The right hand raised beside the head, palm out, waving twice (0.45-1.22 s). | `role: emote.wave` |
| `Emote_Point` | 1.2 s | `spine_01` | The right arm points ahead (0.38 s), the chest turned a little after it. | `role: emote.point` |
| `Emote_Bow` | 1.8 s | full body | The right hand flat on the chest, then a bow from the waist (24° at the hips, 24° in the spine, the head following; 0.68-1.12 s), the feet planted. | `role: emote.bow`, `secondaryPose` |
| `Emote_Cheer` | 1.8 s | `spine_01` | The right fist pumped overhead three times (0.43, 0.79, 1.15 s), the left fist clenched, the head back. | `role: emote.cheer` |
| `Emote_Laugh` | 2.0 s | `spine_01` | Both hands on the belly, the head thrown back, then doubled forward; the chest shakes at 4.5 Hz. | `role: emote.laugh` |
| `Door_Push` | 0.6 s | `spine_01` | The flat palm meets the door leaf at the handle's height (0.23 s) and pushes it 14 cm (0.23-0.43 s). | `role: interact.door.push`, `contact` (`hand_r`) |
| `Door_Pull` | 0.6 s | `spine_01` | The hand closes on the handle (0.23 s) and draws it back and to the right (0.23-0.43 s). | `role: interact.door.pull`, `contact` (`hand_r`) |
| `Door_Knock` | 1.2 s | `spine_01` | Three knocks with the knuckles at face height (0.36, 0.5, 0.65 s), then the hand drops and the chest leans back. | `role: interact.door.knock`, `contact` (`hand_r`, the first knock) |
| `Loot_Kneel_Enter` / `_Loop` / `_Exit` | 0.5 / 2.0 / 0.5 s | full body | Kneels on the right knee as the cast summon (the left foot 0.5 m forward, the pelvis down 0.4 m), bent 48° over the corpse ahead, both hands rummaging; the right hand lifts something at 0.6 s, the left at 1.6 s. | `role: interact.loot.enter`, `.loop`, `.exit`, `secondaryPose` |
| `Talk_Idle_Loop` | 3.0 s loop | `spine_01` | The right hand turned up before the waist, circling a little; the chest sways, the head nods twice. | `role: talk.idle` |
| `Talk_Gesture_A`, `_B`, `_C` | 1.5 s | `spine_01` | Explaining (both palms up, two beats at 0.54 and 0.9 s); pointing the way with the left hand (0.54 s), the chest and head turned after it; a shrug (the shoulders raised 12°, palms up and out). | `role: talk.gesture.explain`, `.direct`, `.shrug` |
| `Trade_Handover` | 0.8 s | `spine_01` | The cupped right hand held out, palm up (the handover at 0.36 s). | `role: interact.trade`, `contact` (`hand_r`) |
| `Sit_Chair_Enter` / `_Loop` / `_Exit` | 0.8 / 3.0 / 0.8 s | full body | Steps the feet in, leans forward and sits on a 0.45 m seat behind (seated at 0.68 s), the hands on the thighs; the loop breathes. | `role: sit.chair.enter`, `.loop`, `.exit`, `secondaryPose` |
| `Sit_Ground_Loop` | 3.0 s loop | full body | Cross-legged on the ground, the hands on the knees, breathing. | `role: sit.ground.loop`, `secondaryPose` |
| `Sleep_Bed_Enter` / `_Loop` / `Sleep_Bed_Wake` | 1.5 / 4.0 / 1.5 s | full body | Sits on the edge of a 0.5 m bed behind (0.63 s), the palms on the bed, then lies back along it with the head to the figure's left and swings the legs up; the loop breathes once; the wake sits up and stands. | `role: sleep.bed.enter`, `.loop`, `.wake`, `secondaryPose` |

- **`social` object:** the clip's timing in seconds (`gestureSeconds`, `pointSeconds`, `bowSeconds`, `pumpSeconds`, `handoverSeconds`, `knockSeconds`, `doorPushSeconds`, `doorPullSeconds`, `kneelSeconds`, `pickupSeconds`, `seatedSeconds`, `sitUpSeconds`, `lieSeconds`, `standSeconds`) and `contactSeconds`; the chain markers (`next` on an enter names its loop, `startsFrom` on an exit or wake names the loop it starts from); for the door clips `contactJoint` (`hand_r`), `contactPoint` (the palm's middle or the knuckles in that joint's glTF frame), `contactAt` (where it met the door, in the root's glTF frame at the contact), `doorDistanceMeters` (0.34) and `handleHeightMeters` (1.0) or `knockHeightMeters` (1.42); for the furniture `seatHeightMeters` and `seatPelvis`, or `bedHeightMeters` and `lyingPelvis` (root frame, glTF axes).
- **Chains:** every `*_Enter` ends in its loop's first pose, and every exit (and `Sleep_Bed_Wake`) is its enter played backwards, so enter, loop and exit chain without a blend. The loops repeat their first pose last.
- **Doors:** the clips assume the door leaf 0.34 m ahead of the root with the handle 1.0 m up; the Ranger's arm is short, so the palm reaches the leaf at about 0.31 m and 1.06 m (`contactAt` has the measured point). A consumer can move the figure so `contactAt` lands on its handle, or IK the hand onto the handle around `contactSeconds` using `contactPoint`. Time the door's swing from `doorPushSeconds` / `doorPullSeconds` and the knock sounds from `knockSeconds`.
- **Chain pose:** the full-body clips record a `secondaryPose` as the cast summon (`skirt_f_01`, `skirt_b_01`, `skirt_l_01`, `skirt_r_01`, the plumb `skirt_f_03`, `skirt_l_02`, `skirt_r_02` and `cape_01`): the panels follow the thighs, so the robe stays over the knees when kneeling and sitting and the front panel hangs plumb past the knee over the shin. Lying down, the panels turn back toward their rest under the pelvis, so the robe lies along the legs.
- **Long robes:** the kneel steps the left foot 0.5 m forward as the #443 kneels, so the robe's front covers the shin. Sitting, the shins show below the robe's hem between the front and side panels; cross-legged, the robe falls between the knees to the ground.
- **Review:** reviewed in the live Blender on the male `outfit.monk` (every clip), `outfit.class.arcanist` and `outfit.knight` (the full-body clips), and on the female `outfit.tanner` (the full-body clips, the wave, the knock, the push, the explaining gesture and the handover), with stand-in boxes for the door, the corpse, the chair and the bed and the chain pose driven. Hilda's skirt has no #391 chain joints, so its `secondaryPose` drives nothing; the skirt follows the legs through their skin weights.

### Carry and chore clips (#693)

[`adapters/blender/chore_clips.py`](../adapters/blender/chore_clips.py) authors the residents' carry and work loops of #422 in Blender on the animated Ranger (`RANGER_CHORE_CLIPS`, the `chores` family, after the social clips in bundle order), for mmorpg's residents who hang a lantern, bucket, basket or tankard from `hand_r.carry` and work with the broom and hoe on `hand_r.staff` ([humanoid equipment](humanoid-equipment.md)). The recipe keys those sockets' frames (`arguments.sockets.carry` and `.staff`): the carried item's +X plumb down and its +Y (the bail) forward, as it hangs in the idle; the broom's and hoe's shaft along their +Y. Two-bone arm IK puts the socket or the left palm there, the chest turn is spread over `spine_01`-`03`, and the hand shapes (flat, cup, grip) are keyed on the finger joints; the full-body clips move the pelvis and plant the ankles with two-bone leg IK. The CC0 UAL1 `Farm_*` and `Walk_Carry_Loop` clips were only watched as reference. Every clip starts from the first `Idle_Loop` pose (the walk carry from `Walk_Loop`) and is in place.

| Clip | Length | Layer | Motion | `humanoid-clips` |
| --- | --- | --- | --- | --- |
| `Carry_Hang_Idle_Loop` | 3.0 s loop | `spine_01` | The item hangs from the right fist held 5.5 cm out from the thigh; the chest leans 3° away from the load, the right shoulder drops 4°, the chest breathes and the item sways a little. | `role: carry.hang.idle` |
| `Carry_Hang_Walk_Loop` | `Walk_Loop`'s length (1.33 s) | `spine_01` | `Walk_Loop`'s upper body with the carrying arm keeping 30% of its swing about the held-out hang, the item plumb, the chest leaning away from the load. | `role: carry.hang.walk` |
| `Sweep_Loop` | 3.0 s loop | full body | Three strokes (at 0, 1 and 2 s) of the broom at its grip: the bristles on the ground 0.55 m ahead swept from the figure's right to its left and lifted back; the left hand on the shaft at the broom's offhand grip, 0.45 m above the right; bent 34°, the hips shifting with each stroke. | `role: chore.sweep`, `secondaryPose` |
| `Bar_Wipe_Loop` | 3.0 s loop | `spine_01` | Bent 32° over a 0.98 m counter, the right palm flat on it circling twice (from 0 and 1.5 s), the left palm resting on it. | `role: chore.wipe` |
| `Pour` | 1.5 s | `spine_01` | The vessel in the right fist lifted before the chest, tipped 78° toward the cup the left hand holds (0.69-1.2 s), set upright and lowered back to the idle. | `role: chore.pour` |
| `Farm_Hoe_Loop` | 2.0 s loop | full body | The left foot forward; the hoe, its blade end down and held near the butt, pulled back, raised, struck into the ground about 0.8 m ahead (1.04 s) and dragged back; the left hand 0.25 m lower down the shaft, the pelvis dipping into the strike. | `role: chore.hoe`, `contact` (`hand_r`, the strike), `secondaryPose` |
| `Farm_Water_Loop` | 2.0 s loop | full body | The bucket held out at the right side clear of the thigh, swung forward and tipped 70° (0.6-1.24 s), its bottom swinging back past the thigh; the chest turned a little toward the row, the left arm hanging. | `role: chore.water`, `secondaryPose` |

- **`chore` object:** `carrySocket` (`hand_r.carry`) on the clips that hold the item; the timing in seconds (`strokeSeconds`, `circleSeconds`, `pourSeconds`, `strikeSeconds`); `counterHeightMeters` (0.98); `tool` on the broom and hoe clips (`item`, `socket` (`hand_r.staff`), the broom's `headReachMeters`, the hoe's `itemOffset` and `bladeAt`, where its blade's edge strikes, root frame, glTF axes).
- **The hoe's hold:** the hoe's grip is a carrying grip 0.74 m from the blade, too low to hoe with the Ranger's 0.5 m arms (a 60° stoop still misses by 5 cm), so the clip holds the shaft 0.5 m further toward the butt. Mount the hoe at `jointWorld × socket × translate(itemOffset) × inverse(grip)` while the clip plays (`itemOffset` is `[0, 0.5, 0]`, along the item's +Y); the broom and the carried items mount as usual.
- **Reach:** the counter wipe, the sweep and the hoe bend the chest (and, full body, the knees) to reach; the authored socket and palm targets are met to within 1.2 cm (the hoe's left hand between keys), elsewhere within 5 mm.
- **Chain pose:** the full-body clips record a `secondaryPose` as the social clips (the panels follow the thighs).
- **Review:** shaped and reviewed in the live Blender on the male Ranger with stand-in props (a bucket and a tankard on `hand_r.carry`, the broom's and hoe's shaft, bristles and blade on `hand_r.staff`, a counter box).

### Post idles and devotions (#697)

[`adapters/blender/post_clips.py`](../adapters/blender/post_clips.py) authors #422's post idles and ambient idles in Blender on the animated Ranger (`RANGER_POST_CLIPS`, the `posts` family, after the chore clips in bundle order), so Greyhaven's guards, Marshal Elden, Brother Aldous and the townsfolk stop sharing one idle. The recipe keys the `hand_r.staff` frame for the guards' spear (`arguments.sockets.staff`) and rests the left palm on the hilt of a sword at `hip_l.stowed` (`.stowed`); everything else is explicit palm frames in the chest's frame, so the hands follow the chest. Two-bone arm IK puts the socket or palm there (every target is met within 1 mm), the chest turn is spread over `spine_01`-`03`, the hand shapes (flat, rest, grip, fist, bless) are keyed on the finger joints, and the full-body clips move the pelvis and plant the ankles with two-bone leg IK. The CC0 UAL1 `Idle_FoldArms_Loop` was only watched as reference. Every clip starts from the first `Idle_Loop` pose and is in place; the one-shots end in it.

| Clip | Length | Layer | Motion | `humanoid-clips` |
| --- | --- | --- | --- | --- |
| `Guard_Attention_Loop` | 4.0 s loop | `spine_01` | The spear grounded upright beside the right foot, the right fist round it; the left palm on the sword's hilt; the chest breathes. | `role: post.guard.attention` |
| `Guard_Salute` | 1.2 s | `spine_01` | The left fist from the hilt to the chest with a small nod, held (0.38-0.79 s) and back; the spear stays grounded. | `role: post.guard.salute` |
| `Guard_LookAround` | 3.0 s | `spine_01` | The chest turns 22° to the left and the head further, holds, sweeps 24° to the right, holds and comes back; the hands stay put. | `role: post.guard.look` |
| `Marshal_Inspect_Loop` | 4.0 s loop | `spine_01` | Arms folded (the left forearm over the right, the right hand under the left arm); the chest and head turn slowly 12° each way with a slight nod at each side. | `role: post.marshal.inspect` |
| `Pray_Kneel_Loop` | 4.0 s loop | full body | Kneeling on the right knee, the left shin plumb, the palms pressed together before the chest and the head bowed; the chest breathes. | `role: devotion.pray.kneel`, `secondaryPose` |
| `Bless` | 1.2 s | `spine_01` | The right hand raised beside the face, palm out with two fingers straight, draws a stroke down and then across (0.36-0.91 s) and lowers; the left hand rests at the belly. | `role: devotion.bless` |
| `Lean_Wall_Loop` | 5.0 s loop | full body | Leaning back on a wall 0.34 m behind the root, the feet 0.24 m ahead, arms folded; the chest breathes and the head glances to the left once a loop. | `role: idle.lean.wall`, `secondaryPose` |
| `Idle_Variant_Shift` | 4.0 s | full body | The weight onto the left leg: the pelvis slides over the left foot and tips, the right knee eases, the chest leans back the other way; held and back. | `role: idle.variant.shift`, `secondaryPose` |
| `Idle_Variant_Stretch` | 4.0 s | full body | Both hands up over the head, palms up and fingertips meeting, the back arching and the head tipping back; held and lowered. | `role: idle.variant.stretch`, `secondaryPose` |
| `Idle_Variant_Yawn` | 4.0 s | full body | The right hand before the mouth, the head tipping back and the shoulders rising; held and lowered. | `role: idle.variant.yawn`, `secondaryPose` |

- **`post` object:** on the guard clips `tool` (`item` `equipment.spear.leaf`, `socket` `hand_r.staff`, `itemOffset`, `buttAt`, where the butt stands, root frame, glTF axes) and `restSocket` (`hip_l.stowed`); `saluteSeconds`, `lookSeconds` (when the head arrives at and leaves each side), the blessing's `strokeSeconds`, the prayer's `kneelDropMeters` and the lean's `wallBehindMeters`.
- **The spear's hold:** a staff's grip sits 0.8 m above its foot, below where the Ranger's hand hangs, so the guards hold the spear 0.18 m higher up the shaft. Mount it at `jointWorld × socket × translate(itemOffset) × inverse(grip)` while a guard clip plays (`itemOffset` is `[0, -0.18, 0]`, along the item's +Y) and its butt stands on the ground. A sword-only guard plays the same clips with an empty right hand; the left palm still rests on the stowed hilt.
- **The kneel:** the prayer kneels on the right knee as the #443 kneels, but genuflecting upright: the left foot steps only 0.2 m forward so its shin stands plumb under the knee, and the robe's front panel rides the level thigh and hangs plumb past the knee (`secondaryPose`).
- **The wall:** `wallBehindMeters` is measured on the Ranger outfit, whose hood and back touch the plane; a slimmer outfit stands a few centimetres off it.
- **Review:** shaped and reviewed in the live Blender on the male Ranger (the published figure with its Idle clip) with a stand-in spear on `hand_r.staff` and a wall box.

### Gathering loops and emotes (#701)

[`adapters/blender/gather_clips.py`](../adapters/blender/gather_clips.py) authors #422's gathering loops, a chest opening and the social emotes in Blender on the animated Ranger (`RANGER_GATHER_CLIPS`, the `gather` family, after the post clips in bundle order), for players and residents alike. The tools ride `hand_r.weapon` (`arguments.sockets.weapon`) as `held_items.py` builds them; everything else is explicit palm frames, in the chest's frame for the emotes. Two-bone arm IK puts the socket or palm there (every target is met within 1 mm), the full-body clips move and tip the pelvis and plant the ankles with two-bone leg IK, and the hand shapes (flat, rest, cup, grip, pinch, fist) are keyed on the finger joints. The CC0 UAL1 seeds were only watched as reference. Every clip starts from the first `Idle_Loop` pose and is in place; the one-shots end in it.

| Clip | Length | Layer | Motion | `humanoid-clips` |
| --- | --- | --- | --- | --- |
| `Gather_Chop_Loop` | 2.0 s loop | full body | The wood axe in both hands, the left on its `grip.offhand` below the right: raised over the head, swung down into a log on a block ahead (struck at 0.84 s), wrenched free and raised; the left foot ahead, the pelvis dipping into the strike. | `role: gather.chop`, contact `hand_r`, `secondaryPose` |
| `Gather_Mine_Loop` | 2.0 s loop | full body | The pickaxe in both hands (the left on its `grip.offhand`), raised over the right shoulder and swung down so its point bites into an ore rock about 0.7 m ahead and 0.44 m up (0.88 s), the chest hinging and the knees dipping into the strike; levered out and raised again. | `role: gather.mine`, contact `hand_r`, `secondaryPose` |
| `Gather_Herb_Loop` | 3.0 s loop | full body | Crouched, hinged at the hips: each hand in turn reaches to a stem low on the ground, pinches it and pulls it up, twice a loop each. | `role: gather.herb`, `secondaryPose` |
| `Gather_Skin_Loop` | 3.0 s loop | full body | Kneeling on the right knee over a carcass: the left hand pulls the hide up, the right draws the skinning knife along it and lifts it well clear, twice a loop. | `role: gather.skin`, `secondaryPose` |
| `Chest_Open` | 1.5 s | full body | Crouching, both palms under the lid's front edge, lifting it about its hinge (0.45-0.93 s) until it falls open, letting go and standing. | `role: interact.chest.open`, `secondaryPose` |
| `Emote_Yes` | 1.2 s | `spine_01` | Two nods. | `role: emote.yes` |
| `Emote_No` | 1.2 s | `spine_01` | The head shakes twice. | `role: emote.no` |
| `Emote_Shrug` | 1.2 s | `spine_01` | The forearms out with the palms up, the shoulders raised and the head tilted; held and lowered. | `role: emote.shrug` |
| `Emote_Clap` | 2.0 s | `spine_01` | Four claps before the chest (0.55, 0.85, 1.15, 1.45 s). | `role: emote.clap` |
| `Emote_Cheer_Both` | 1.5 s | `spine_01` | Both fists thrown overhead and pumped twice, the head back; held and lowered. | `role: emote.cheer.both` |

- **`gather` object:** `tool` (`item`, `socket` `hand_r.weapon`; the axe's `offhand` frame and where its `edgeAt` strikes, the pickaxe's `offhand` frame and its `pointAt`, root frame, glTF axes); `strikeSeconds`, `pickSeconds`, `strokeSeconds`, the skinning kneel's `kneelDropMeters`, the chest's `lidSeconds`, `lidHingeAt`, `lidDepthMeters` and `lidOpenDegrees`, and the clap's `clapSeconds`.
- **The grips:** `equipment.tool.wood-axe` and `equipment.tool.pickaxe` (both hands, #736) and `equipment.tool.skinning-knife` are all held at their own `grip` on `hand_r.weapon`, so none needs a `tool.itemOffset`.
- **The chest:** a chest 0.55 m high whose lid's front edge stands 0.38 m ahead, 0.36 m deep; the hands push the lid to 65° and let go, and the consumer swings it on to `lidOpenDegrees` over `lidSeconds`.
- **Wave and cheer:** `Emote_Wave` and the one-armed `Emote_Cheer` are the #421 social clips and stay as they are; `Emote_Cheer_Both` is the both-arms cheer #701 asks for, under its own name so no clip changes.
- **Review:** shaped and reviewed in the live Blender on the male Ranger (the published figure with its Idle clip) with stand-in axe, hammer and knife on `hand_r.weapon`.

### Raid, repair, push, trap and knockdown clips (#705)

[`adapters/blender/raid_clips.py`](../adapters/blender/raid_clips.py) authors #422's night-raid, repair, pushable, trap and knockdown clips in Blender on the animated Ranger (`RANGER_RAID_CLIPS`, the `raid` family, after the gather clips in bundle order). The torch, the battle axe and the hammer ride `hand_r.weapon` (`arguments.sockets.weapon`) as `held_items.py` builds them, and the carried load rides the new [`chest.carry`](humanoid-sockets.md) socket (`arguments.sockets.carry`); everything else is explicit palm frames. Two-bone arm IK puts the socket or palm there (within 3 cm everywhere, exactly for the tools and the load), the full-body clips move and tip the pelvis and plant the ankles with two-bone leg IK, and the hand shapes (flat, rest, cup, grip, pinch) are keyed on the finger joints. The CC0 UAL1 seeds were only watched as reference. Every clip starts from the first `Idle_Loop` pose (the walking ones from each `Walk_Loop` frame) and is in place; the one-shots start and end exactly in the idle unless the table says otherwise.

| Clip | Length | Layer | Motion | `humanoid-clips` |
| --- | --- | --- | --- | --- |
| `Raid_Torch_Carry_Loop` | 2.0 s loop | `spine_01` | The torch raised beside the head in the right fist, circling a little while the chest breathes. | `role: raid.torch.carry` |
| `Raid_Hack_Structure_Loop` | 1.5 s loop | `spine_01` | The battle axe drawn back over the right shoulder and hacked into a palisade about 0.8 m ahead (struck at 0.675 s), wrenched free and drawn back. | `role: raid.hack`, contact `hand_r` |
| `Carry_Idle_Loop` | 3.0 s loop | `spine_01` | A crate held against the chest in both hands, palms on its sides; the chest leans back and breathes. | `role: carry.load.idle` |
| `Carry_Walk_Loop` | `Walk_Loop` | `spine_01` | The walk's upper body with the crate held still against the chest. | `role: carry.load.walk` |
| `Carry_Run_Loop` | `Heavy_Run_Fwd_Loop` (0.533 s loop) | `spine_01` | #823: the loaded run, played over `Heavy_Run_Fwd_Loop`'s legs. The trunk does not twist with the stride: stood up to 9° forward from the run's tipped pelvis, the upper chest tipped 14° back against the load so its bottom stays off the belly and the driving thighs, giving 2.5° forward as each foot lands; the head up to see over it, the palms braced 4 cm out on the load's sides with the elbows out. Checked with the crate, sack, firewood, hay, large basket and water jug: none passes into the male's body; the female's bracers still graze the sides (see [combat-animation-standard.md](combat-animation-standard.md#heavy-running-823)). | `role: carry.load.run`, `raid.stride` |
| `Repair_Hammer_Loop` | 1.5 s loop | full body | Crouched over a board 0.4 m high, the left palm holding it, the hammer struck down on a nail twice (0.3 s, 1.05 s). | `role: repair.hammer`, contact `hand_r`, `secondaryPose` |
| `Push_Start` | 0.6 s | full body | From the idle, both palms come up flat on a crate's face and the body leans in, stepping the feet back; ends in `Push_Loop`'s first frame. | `role: push.start`, `secondaryPose` |
| `Push_Loop` | `Walk_Loop` | full body | Leaning into the crate on `Walk_Loop`'s legs, the pelvis tipped forward and the feet further behind, the palms flat at 1.04 m. | `role: push.loop`, `secondaryPose` |
| `Lever_Pull` | 1.2 s | full body | Reaching for a lever's bar ahead, both hands round it, pulling it from -10° to 30° toward the body (0.36-0.744 s) while leaning back, letting go. | `role: interact.lever.pull`, `secondaryPose` |
| `Trap_Place` | 1.5 s | full body | Kneeling on the right knee, both hands carry a trap from before the belly to the ground ahead, set it down (0.78 s), let go and stand. | `role: trap.place`, `secondaryPose` |
| `Trap_Disarm_Loop` | 3.0 s loop | full body | Kneeling over the trap, the left palm holding its jaw while the right fingers work the spring three times a loop. | `role: trap.disarm`, `secondaryPose` |
| `Knockdown_Fall` | 0.8 s | full body | Staggering back, tipping back about the ankles with the arms thrown forward and landing on the back (0.576 s); ends in `Lie_Loop`'s first frame. | `role: knockdown.fall`, `secondaryPose` |
| `Lie_Loop` | 3.0 s loop | full body | Lying on the back, the feet ahead and the knees a little bent, breathing, the head rolling a little. | `role: knockdown.lie`, `secondaryPose` |
| `GetUp` | 1.5 s | full body | From `Lie_Loop`'s first frame: sitting up, drawing the feet in, rocking forward over them with the hands on the knees and standing into the idle. | `role: knockdown.getup`, `secondaryPose` |

- **`raid` object:** `tool` (`item`, `socket` `hand_r.weapon`; the torch's `flameAt`, the axe's `edgeAt`, the hammer's `faceAt`; root frame, glTF axes), `load` (`socket` `chest.carry`, the reference `sizeMeters`), `strikeSeconds`, the board's `boardAt`, the push's `pushHandsAt`, the lever's `leverSeconds`, `leverPivotAt`, `leverLengthMeters` and `leverDegrees`, the trap's `trapAt` (the middle of its open jaws, 0.1 m up), `setSeconds` and `probeSeconds`, the knockdown's `landSeconds`, and `from`/`to` for the chained clips.
- **The grips:** `equipment.tool.torch`, `equipment.axe.battle` and `equipment.tool.hammer` are held at their own `grip` on `hand_r.weapon`, so none needs a `tool.itemOffset`.
- **The load:** no load item exists yet; a crate or sack for `chest.carry` takes the role `load` and its `grip` frame at the middle of the face against the chest.
- **The knockdown:** the body lies along the figure's back, its pelvis 0.42 m behind the origin and the head about 1.2 m behind, the feet 0.42 m ahead. The skirt's back panel hangs as when standing, so it passes into the ground behind the lying body.
- **The traps:** the Ranger's arms are short for a kneel, so the shoulders roll forward (`reach`) and the trap sits close, under the chest.
- **Review:** shaped and reviewed in the live Blender on the male Ranger (the published figure with its `Idle_Loop` and `Walk_Loop`) with stand-in torch, axe, hammer, crate, palisade, board, lever and trap.

### Movement-state strikes (#709)

[`adapters/blender/strike_clips.py`](../adapters/blender/strike_clips.py) authors a running and a jumping strike per melee weapon, and the standing strikes that complete the mace, staff and spear chains, in Blender on the animated Ranger (`RANGER_STRIKE_CLIPS`, the `strike` family, after the raid clips in bundle order). The game picks the variant from the attacker's movement state; the zone owns timing and damage, and each clip records where and when its weapon lands so the zone can author matching hit timing. The sword, mace and dagger ride `hand_r.weapon` (the shield on `hand_l.shield`, the second dagger on `hand_l.weapon`, a free left fist with the mace); the staff and spear ride `hand_r.staff` with the left hand on the shaft (`hand_l.staff`). A key names the right grip and the weapon's +Y; between keys a Hermite curve carries them, and a blade's edge turns along the strike point's motion, so every cut leads with its edge. Two-bone arm IK puts the sockets there (within 6 cm everywhere; the clavicle rolls toward a hand the arm alone cannot reach). Each strike has a held anticipation, a fast strike of three or four frames into the contact and a decelerating follow-through. The CC0 UAL1 seeds were only watched as reference.

| Clip | Length | Layer | Motion | Contact | Band | Reach |
| --- | --- | --- | --- | --- | --- | --- |
| `Sword_Run_Strike` | `Jog_Fwd_Loop` (0.933 s) | full body (#738) | From the sword-and-shield guard: the blade cocked back over the right shoulder and held, then cut over the top and across the chest as the right foot lands, the shield swinging out to the left against it; back to the guard. | 0.5 s | mid | 1.3 m |
| `Sword_Jump_Strike` | 1 s | full body (#738) | A slash: coiled in the air with the blade cocked over the right shoulder, the feet reaching down, then a diagonal cut a frame after they touch, the knees taking 0.2 m; up into the guard (`Sword_Idle`). | 0.467 s | mid | 1.17 m |
| `Mace_Run_Strike` | `Jog_Fwd_Loop` | full body (#738) | From the mace guard: swung up behind the right shoulder on the stride, the left fist reaching ahead, then over and down at chest height as the right foot lands, the fist pulled back; back to the guard. | 0.5 s | mid | 1.01 m |
| `Mace_Jump_Strike` | 1 s | full body (#738) | A hammer slam: the mace up behind the head in the air, then slammed down low ahead as the feet touch, the knees taking 0.3 m with the chest over it; a beat down, then up into the guard (`Mace_Guard_Loop`). | 0.467 s | low | 0.82 m |
| `Dagger_Run_Strike` | `Jog_Fwd_Loop` | full body (#738) | From the dagger guard: the right dagger drawn back to the hip on the stride, the left up before the face, then snapped out at the belly as the right foot strikes, the left pulled back across the chest; straight back into the guard. | 0.5 s | mid | 0.99 m |
| `Dagger_Jump_Strike` | 0.9 s | full body (#738) | A stab: both daggers up over the shoulders, points back, in the air, then driven down together into a target before the knees as the feet touch, the knees taking a short 0.18 m; springs straight up into the guard (`Dagger_Guard_Loop`). | 0.467 s | low | 0.74 m |
| `Staff_Run_Strike` | `Jog_Fwd_Loop` | full body (#738) | From the staff guard: the hips and chest wind right as the head swings back past the right shoulder on the stride, then the right hand pushes and the left pulls, sweeping the head round flat at the ribs as the right foot strikes; back over into the guard. Strikes with the head (0.95 m). | 0.5 s | mid | 1.41 m |
| `Staff_Jump_Strike` | 1 s | full body (#738) | An overhead slam: the right hand drops and the left lifts in the air, rocking the head up and back over the head; as the feet touch the hands lever it over and the head is driven into the ground ahead, the knees taking 0.28 m; up into the guard (`Staff_Guard_Loop`). | 0.467 s | low | 1.08 m |
| `Spear_Run_Strike` | `Jog_Fwd_Loop` | full body (#738) | From the spear guard: drawn back on the stride, then a long thrust off the right shoulder at chest height as the foot strikes, held at full reach; back to the guard. | 0.5 s | mid | 1.98 m |
| `Spear_Jump_Strike` | 1 s | full body (#738) | A plunge: the spear raised overhand in the air, driven down with both arms into the ground 1.3 m ahead as the feet touch, the knees taking 0.27 m over the shaft; wrenched out and up into the guard (`Spear_Guard_Loop`). | 0.467 s | low | 1.32 m |
| `Mace_Swing_A` | 0.9 s | full body (#738) | The overhand (`mace.strike.overhand`, moved from the cast clips): the knees load and the hips coil right while the mace goes up behind the right shoulder, the left fist out ahead; then the lead foot steps in, the hips fire ahead of the chest, the fist pulls back and the head comes over and down at chest height, carried on low past the left knee. | 0.4 s | mid | 0.99 m |
| `Mace_Swing_B` | 0.9 s | full body (#738) | The backhand (`mace.strike.backhand`, moved from the cast clips): the mace lifts before the chest and chambers over the left shoulder with the hips turned left, held; then the right heel turns out, the hips drive right ahead of the chest and the head sweeps across at head height and on wide of the right side. | 0.467 s | mid | 0.95 m |
| `Mace_Swing_C` | 1.2 s | full body (#738) | The chain's finisher, a stepping vertical smash: the mace high over the head and held, then a long lead step, the body dropping into it and the head coming straight down the centre line as the foot plants; the knees stay deep a beat under the weight before the heave back into the guard. | 0.6 s | mid | 1.05 m |
| `Staff_Strike_A` | 0.7 s | full body (#738) | The jab, from the staff guard: the right hand draws back to the hip on a sink into the rear leg; then the rear heel lifts, the lead foot slides out, the hips snap square and the head drives up the line at the face. Moved from the cast clips (was an upper-body thrust). | 0.3 s | high | 1.40 m |
| `Staff_Strike_B` | 0.9 s | full body (#738) | The sweep takes the legs with the foot: the hips coil right and the knees load as the foot swings back low beside the right leg; then the right heel turns, the hips drive left and the hands work against each other, the foot sweeping across at shin height and on past the left leg. Moved from the cast clips. | 0.467 s | low | 0.83 m |
| `Staff_Strike_C` | 1 s | full body (#738) | A stepping overhead blow with the head: the right hand drops and the left lifts, rocking the head up and back as the weight sinks back, a beat; then the lead foot steps in, the hips fire and the hands lever the head over and down on to a head-height target. | 0.467 s | mid | 1.28 m |
| `Spear_Thrust_A` | 0.7 s | full body (#738) | A short lunge from the spear guard: a small draw back on the rear leg, then the rear heel lifts, the lead foot slides out and the point drives at the belly; held, then back out of range to the guard. | 0.3 s | mid | 2.07 m |
| `Spear_Thrust_B` | 0.9 s | full body (#737) | The [standard](combat-animation-standard.md)'s lunge: chambered at the hip on the coiled rear leg, then the rear foot pushes, the lead foot steps out and the point drives along one straight rising line at the face; back to the guard. | 0.467 s | high | 2.25 m |

- **`strike` object:** `weapon` (`item`, `socket`, `strikePoint`: the point on the item's +Y that strikes), `offhand` (the shield or second dagger's `item` and `socket`, or the shaft hand's `socket` and `onShaftMeters` at the contact), `contactSeconds`, `tipAt` (the strike point at the contact, root frame, glTF axes), `band` (`low` below 0.7 m, `high` above 1.4 m, else `mid`), `reachMeters` (the strike point's horizontal distance from the root at the contact) and, for the jumping strikes, `landSeconds` (touchdown), `from` (`Jump_Loop`) and `to` (`Jump_Land` and the time of its deepest crouch). Every strike is a `hand_r` contact at the authored `contactSeconds`.
- **The items:** reviewed with `equipment.sword.arming` and `equipment.shield.heater`, `equipment.mace.flanged`, `equipment.dagger.blackened` (both hands), `equipment.staff.quarter` and `equipment.spear.leaf`; each is held at its own `grip`, so none needs an `itemOffset`. The strike points are the sword's and dagger's tips, the mace's head (0.5 m), the spear's point (1.46 m) and the staff's foot (0.8 m below the grip, as the #420 staff strikes led with it). #738: a clip may strike with another point (`tip`): the staff's head (0.95 m) in its jab, overhead, running and jumping strikes, the bow's lower limb (-0.62 m) in its jump.
- **Running:** the legs are `Jog_Fwd_Loop`'s, frame for frame over one whole cycle from its first frame; the upper body leaves the run's pose by 0.15 s, strikes on the right foot's plant and is back in the run's pose by the last frame, so the clip blends in and out of running without a stop. **#738:** every running strike now holds the upper body in its family's guard from the first frame to the last (the shield up, the spear level), as every reworked attack does, and record `windupEnd` and `recoveryStart`. The run's own arms carry the sword up before the face and the spear back over the shoulder, so a strike that left and rejoined them swung the weapon through the head or torso; the game blends its run's upper body into the guard.
- **Heavy running (#823):** the two-handed running strikes run on the heavy stride instead (`Heavy_Run_Fwd_Loop`'s legs at the game's 6.3 m/s, two strides, 1.067 s), from the great weapon's upright carry on the heavy run and back to it: `TwoHand_Run_Loop` (the maul, the great hammer and the great axe) and `TwoHand_Sword_Run_Loop` (the greatsword, held further out so its blade and quillons clear the head), one stride each, full body, role `two-hand.carry.run` / `two-hand.carry.run.sword`, recording the carried item (`carry`: `item`, `socket`, `stride`), `groundSpeedMetersPerSecond` and `footPlants`. The striking stride is the third footfall (the left, at 0.533 s): it lands 0.52 m ahead of the hip line (the run's 0.40) and stays planted to 0.48 m behind it, and the hips sink 5 cm more over it and up to 9 cm more under the blow (`sink`), so the knees load as the blow lands at 0.6 s. The hips coil 20-22° right on the wind-up and drive round 14-18° left ahead of the chest into the contact, on to 20-26° in the follow-through; the hands ride the pelvis's height. Each records `strike.stride`, `strike.groundSpeedMetersPerSecond` (6.3) and `strike.footPlants` (each foot's planted spans, the balls moving back at exactly the ground speed), and is held to the [combat-animation standard](combat-animation-standard.md#heavy-running-823). The great axe's edge and the great hammer's face always lead (`single`), and a key may drop the left elbow (`pl`) or lift the right (`e`) so a long haft's butt passes under the arms.
- **Jumping:** `Jump_Loop`'s first pose, tucked as `Jump_Start` is at its highest, touching down in `Jump_Land`'s first pose at 0.352 s and ending in its deepest crouch (`to.seconds`), where `Jump_Land` or the idle takes over. In place: the zone moves the body. **#738:** every jumping strike now lands in its family's guard instead (1 s; the dagger's 0.9 s) (see [combat-animation-standard.md](combat-animation-standard.md#phase-2-738)): `landSeconds` 0.433 s, `to` the guard clip at 0 s, plus `windupEnd`, `recoveryStart` and both feet planted from the touch.
- **The shaft:** on the staff and spear the shaft slides through the left hand as in a thrust, so the left hand holds it where it passes nearest a point ahead of and below the left shoulder (0.15-0.7 m up the staff since #738, as the staff guard holds it; 0.15-0.6 m up the spear).
- **Chains:** `Mace_Swing_C` follows `Mace_Swing_A`/`B` and `Staff_Strike_C` follows `Staff_Strike_A`/`B` as the third hit, and `Spear_Thrust_A`/`B` are the spear's two-thrust chain; since #738 every link of the mace, staff and spear chains is full body from its family's guard (`Mace_Guard_Loop`, `Staff_Guard_Loop`) and back to it. Both spear thrusts are full body from the spear's guard (`Spear_Thrust_B` #737, `Spear_Thrust_A` #738).
- **The combat standard (#737):** `Sword_Regular_A`, `TwoHand_Swing_A` and `Spear_Thrust_B` are the references of [combat-animation-standard.md](combat-animation-standard.md): full body, the feet planted or stepping and the hips and legs driving the strike, from the family's guard and back to it. Their `strike` object adds `windupEnd`, `recoveryStart` and `footPlants` (per foot, the spans it stands planted, in seconds). `Sword_Regular_A` (0.9 s, contact 0.4 s, reach 1.22 m, mid, with the heater shield) replaces the library clip of that name and is authored first in this family; it keeps the `sword.light-strike` role.
- **Review:** shaped and reviewed in the live Blender on the male Ranger (the published figure with its library clips) with the published items above on their sockets.

### Fist, two-handed and bow strikes, hits and deaths (#711)

The same recipe ([`adapters/blender/strike_clips.py`](../adapters/blender/strike_clips.py), `RANGER_STRIKE_CLIPS` and `RANGER_REACT_CLIPS`, the `strike` family) authors three more weapon families with a standing chain, a running and a jumping strike each, and the hit reactions and deaths after them in bundle order. Every strike has the #709 shape: a held anticipation, a strike of three or four frames into the contact and a follow-through that slows; the maul's are the slowest, with the longest hold. The running and jumping strikes follow the #709 running and jumping rules above.

| Clip | Length | Layer | Motion | Contact | Band | Reach |
| --- | --- | --- | --- | --- | --- | --- |
| `Unarmed_Jab` | 0.5 s | full body (#738) | From the fists' guard: a small dip, then the left fist snaps straight out at the face on a short slide of the lead foot, the left shoulder turning in. | `hand_l` 0.2 s | high | 0.78 m |
| `Unarmed_Cross` | 0.7 s | full body (#738) | From the fists' guard: the weight sinks back with the hips coiled, a beat; then the rear heel turns out, the hips fire ahead of the chest and the right fist drives straight through at the face, the left kept at the chin. | `hand_r` 0.333 s | high | 0.80 m |
| `Unarmed_Hook` | 0.7 s | full body (#738) | From the fists' guard: the chest and hips coil left as the left fist goes out wide, elbow up; then the lead heel turns in and the hips snap right, the fist swinging round level at head height. | `hand_l` 0.333 s | high | 0.56 m |
| `Unarmed_Run_Strike` | `Jog_Fwd_Loop` | full body (#738) | A shoulder barge from the fists' guard: the fists in to the chest and the right shoulder drawn back on the stride, then driven down and through on the right foot's plant; back to the guard. | `upperarm_r` 0.5 s | mid | 0.18 m |
| `Unarmed_Jump_Strike` | 1 s | full body (#738) | An overhand right: cocked high behind the shoulder in the air, then over and down at a target before the knees as the feet touch, the knees taking 0.26 m; up into the guard (`Unarmed_Guard_Loop`). | `hand_r` 0.467 s | mid | 0.74 m |
| `TwoHand_Swing_A` | 1.5 s | full body (#737) | The [standard](combat-animation-standard.md)'s reference for weight: the knees bent and the hips coiled under the maul cocked over the right shoulder, held, then a stamp forward and a drop as the head is hewn down across to the left, dragging the body low; heaved back to the guard. | `hand_r` 0.667 s | mid | 1.07 m |
| `TwoHand_Swing_B` | 1.3 s | full body (#738) | The backhand: the maul wound back past the left shoulder with the hips coiled, held; then the rear heel turns out, the hips unwind ahead of the chest and the head sweeps flat across at the waist and on round to the right, the knees loaded. | `hand_r` 0.667 s | mid | 1.07 m |
| `TwoHand_Swing_C` | 1.5 s | full body (#738) | The finisher, a stepping overhead smash: hauled overhead, the body rising on the rear leg, held; then a long lead step, the body dropping on to the blow and the head driven down into the ground ahead as the foot plants; the knees stay deep a beat before the heave back into the guard. | `hand_r` 0.767 s | low | 1.17 m |
| `TwoHand_Run_Strike` | 2 × `Heavy_Run_Fwd_Loop` (1.067 s) | full body (#823) | The hammers' (the maul's and the great hammer's) running slam, from the heavy run's upright carry (`TwoHand_Run_Loop`): hauled up and over until the head hangs behind the back, held a beat; then the hands lead down, the head whips over the top and comes straight down the centre line as the long left stride plants deep, the hips driving round ahead of the chest; its weight carries it on low ahead, held a moment, before it swings out to the left and up into the carry. | `hand_r` 0.6 s | mid | 1.23 m |
| `TwoHand_Axe_Run_Strike` | 2 × `Heavy_Run_Fwd_Loop` | full body (#823) | The great axe's diagonal chop: wound up over the right shoulder, the head back, then brought down across the body from high right to low left, edge first, as the deep left stride plants and the hips drive round; it carries on low and wide of the left leg, held there by its weight, before the arms bring it back up into the carry. | `hand_r` 0.6 s | mid | 1.46 m |
| `TwoHand_Sword_Run_Strike` | 2 × `Heavy_Run_Fwd_Loop` | full body (#823) | The greatsword's flat sweep, from its own carry (`TwoHand_Sword_Run_Loop`): the blade swung back high over the right shoulder, then round to the right and level across at chest height from right to left as the deep left stride plants, the arms long so the pommel stays off the chest; carried on wide of the left side and rising there before it comes back to the carry. | `hand_r` 0.6 s | mid | 1.63 m |
| `TwoHand_Jump_Strike` | 1 s | full body (#738) | A ground slam: hauled up overhead with both hands in the air, then over the top as the feet touch, the body dropping with the head into the ground ahead, the knees taking 0.34 m; a beat down, then up into the guard (`TwoHand_Guard_Loop`). | `hand_r` 0.467 s | low | 1.14 m |
| `Bow_Bash_A` | 0.8 s | full body (#738) | From the bow guard: the bow drawn across before the right shoulder as the hips coil right, a beat; then the lead foot steps in, the hips drive left and the left arm whips the upper limb out across at the head, backhanded. | `hand_l` 0.367 s | high | 0.79 m |
| `Bow_Bash_B` | 0.8 s | full body (#738) | The forehand: the bow out wide to the left as the hips coil left, a beat; then the right heel turns out, the hips drive right and the upper limb swings in across the front at the head. Role `bow.strike.forehand`; it was a push kick (`bow.strike.kick`, `foot_r`). | `hand_l` 0.4 s | high | 0.70 m |
| `Bow_Run_Strike` | `Jog_Fwd_Loop` | full body (#738) | From the bow guard: the bow drawn across before the right shoulder on the stride, then whipped out across at the head as the right foot lands; back to the guard. | `hand_l` 0.5 s | high | 0.72 m |
| `Dagger_Stab_R` | 0.5 s | full body (#738) | From the dagger guard: the right dagger drawn back to the hip on a sink into the rear leg, then the lead foot slips in, the hips snap left and the point goes straight in at the chest, the left dagger pulled back; straight back out. Role `dagger.stab`; was an upper-body 0.4 s dagger clip. | `hand_r` 0.233 s | mid | 1.10 m |
| `Dagger_Slash_L` | 0.5 s | full body (#738) | The off-hand slash: the left dagger wound up high over the left shoulder as the hips coil left, then the right heel turns out, the hips drive right and it cuts down across the front, edge first, the right dagger tucked at the hip. With `Dagger_Stab_R` the alternating auto-attack. | `hand_l` 0.233 s | mid | 0.88 m |
| `Dagger_Sinister` | 0.7 s | full body (#738) | A double stab: the right dagger in at the chest on a short step, pulled back as the left cocks, then the left in on a second step (0.4 s), the hips snapping back the other way. | `hand_r` 0.233 s | mid | 1.04 m |
| `Dagger_Poison` | 0.9 s | full body (#738) | The coat: the left dagger turned up before the chest as the vial, the right blade laid across it and drawn back, then carried out round the right side and cocked over the shoulder; a short step and the hips fire left as it slashes down across. | `hand_r` 0.567 s | mid | 0.92 m |
| `Dagger_Gouge` | 0.6 s | full body (#738) | The right dagger turned point down so the pommel leads, drawn back by the ear on a sink; a short step and the hips snapping left drive the pommel up into the face. Strikes with the pommel (`strikePoint` 0.08 m below the grip). | `hand_r` 0.267 s | high | 0.66 m |
| `Bow_Jump_Strike` | 1 s | full body (#738) | A spike: the bow raised high and upright in the air, then the lower limb's tip (0.62 m below the grip) driven down into a target before the knees as the feet touch, the knees taking 0.22 m; up into the guard (`Bow_Guard_Loop`). | `hand_l` 0.467 s | low | 0.84 m |

| Clip | Length | Motion | `react` |
| --- | --- | --- | --- |
| `Hit_Light_L`, `Hit_Light_R` | 0.4 s | A flinch from a hit on that side: the chest snaps away and the near shoulder back, the weight shifts on to the far foot, the far arm lifts; back in the idle. | `hitSide` left/right, `peakSeconds` 0.1 |
| `Hit_Heavy_Front` | 0.7 s | The chest jolted back and the arms thrown forward, the right foot stepping back to catch the weight, then in again and up into the idle. | `hitSide` front, `peakSeconds` 0.098 |
| `Death_Back` | 1.4 s | Thrown back with the arms flung up, the knees buckling, tipping over on to the back, a small bounce; lying with the arms out and the head rolled aside. | `landSeconds` 0.98, `lies` back |
| `Death_Fwd` | 1.5 s | Doubled over, the knees giving way, then pitching forward on to the front; lying with the arms out and the head on its cheek. | `landSeconds` 1.11, `lies` front |
| `Death_Spin` | 1.6 s | Spun round to its right with the arms flung wide, the knees giving way, toppling on to the right side; lying with the left arm thrown over. | `landSeconds` 1.216, `lies` side |

- **`strike` object:** as #709. A fist names its `weapon.joint` (`hand_l` or `hand_r`) instead of an item and strikes with the front of its knuckles; the barge adds `strikeJoint` (`upperarm_r`), the joint whose position is `tipAt` (#738: `Bow_Bash_B` no longer kicks). The role's `contact` names the striking joint, so a left jab or bow strike is a `hand_l` contact.
- **The items:** reviewed with `equipment.warhammer.maul` (on `hand_r.weapon`, the left hand on `hand_l.staff` at its `grip.offhand` frame, `offhand.onShaftMeters` -0.22, the strike point its head at 0.68 m) and `equipment.bow.long` on `hand_l.bow` (the strike point its upper limb, 0.62 m up; the right hand a free fist); the bare fists hold nothing.
- **`react` object:** `hitSide` (where the blow came from), `peakSeconds` (the hit's moment) and, for the deaths, `landSeconds` (the body meets the ground) and `lies` (`back`, `front` or `side`). Reactions have no contact. They are full body and in place: the deaths end lying with the pelvis about 0.4 m from the origin, so a consumer holds the last frame. The feet, knees and hands never go into the ground (a falling limb is lifted at the hip or shoulder, an ankle on to the ground and the foot's ball turned up).
- **Review:** shaped and reviewed in the live Blender on the male Ranger (the published figure with its library clips) with the published maul and bow on their sockets, and bare-handed.

### Draw, sheathe, combat idle and guard clips (#717)

[`adapters/blender/ready_clips.py`](../adapters/blender/ready_clips.py) authors a draw and a sheathe per weapon family, the combat idles and the guards the earlier kits lacked, in Blender on the animated Ranger (`RANGER_READY_CLIPS`, the `ready` family, after the strike clips in bundle order). The game makes drawing and sheathing an explicit mode (exploration or fight), so each draw and sheathe records where the item is stowed and the frame it changes socket. A key names a hand's frame, either explicitly (grip, the item's +Y and a hint for its +X or +Z) or as the stow socket's frame moved along the way the item leaves it (`-Y` out of a hip scabbard, `+Z` off the back). Two-bone arm IK puts the hand sockets there; between keys the grip follows a Hermite curve and the rotation turns at an eased rate, and a hand without a key keeps the idle's arm. Every clip starts from the `Idle_Loop` pose and is in place; every draw, sheathe and combat idle keeps only the `spine_01` subtree (#422), so it plays over standing, walking or running legs, and the guards are full body (#738).

| Family | Draw / sheathe | Hand socket | Stow socket | `swapSeconds` (draw / sheathe) | Combat idle (3 s loop) | Guard (2 s loop) |
| --- | --- | --- | --- | --- | --- | --- |
| Sword (+ shield) | `Sword_Draw` 0.7 s, `Sword_Sheathe` 0.8 s | `hand_r.weapon` | `hip_l.stowed` | 0.267 / 0.433 s | `Sword_Idle` (library) | `Sword_Idle` (library; #738: its strikes start and end there) |
| Mace / axe | `Mace_Draw` 0.7 s, `Mace_Sheathe` 0.8 s | `hand_r.weapon` | `hip_r.stowed` | 0.267 / 0.433 s | `Mace_Idle_Loop` | `Mace_Guard_Loop` |
| Dagger | `Dagger_Draw` 0.6 s, `Dagger_Sheathe` 0.7 s | `hand_r.weapon` | `hip_r.stowed` | 0.233 / 0.4 s | `Dagger_Idle_Loop` (#418) | `Dagger_Guard_Loop` |
| Staff | `Staff_Draw`, `Staff_Sheathe` 0.8 s | `hand_r.staff` | `back.stowed` | 0.333 / 0.467 s | `Staff_Idle_Loop` | `Staff_Guard_Loop` |
| Spear | `Spear_Draw`, `Spear_Sheathe` 0.8 s | `hand_r.staff` | `back.stowed` | 0.333 / 0.467 s | `Spear_Idle_Loop` | `Spear_Guard_Loop` |
| Two-handed heavy | `TwoHand_Draw`, `TwoHand_Sheathe` 0.8 s | `hand_r.weapon` | `back.stowed` | 0.333 / 0.467 s | `TwoHand_Idle_Loop` | `TwoHand_Guard_Loop` |
| Bow | `Bow_Draw_Weapon`, `Bow_Stow` 0.7 s | `hand_l.bow` | `back.bow.stowed` | 0.267 / 0.433 s | `Bow_Idle_Loop` (#736) | `Bow_Guard_Loop` (#738) |
| Unarmed | — | — | — | — | `Unarmed_Idle_Loop` | `Unarmed_Guard_Loop` |

- **Draw:** the hand reaches the stow socket open, closes on the item there (`swapSeconds`: the game moves the item from the stow socket to the hand socket on this frame), pulls it clear (0.62 m for the sword, 0.36 m for the mace, 0.26 m for the dagger, 0.16 m off the back for the bow and #988 0.32 m for the staff, spear and maul) and brings it into the family's idle pose, which it holds for the last frames. #988: the staff, spear and maul draws and sheathes solve their arms inside the [joint limits](humanoid-joint-limits.md#the-trunk-988) with the strikes' arm block and keep the right arm out of the trunk; the build had only clamped them, which swung the right elbow up to 11 cm into the chest and moved the hand up to 23 cm off the stow socket at the swap. The hip draws cross the sword over to the left hip and take the mace and dagger from the right; the back draws reach over the right shoulder (the bow over the left), lift the item off the back, carry it above the shoulder and bring it down in front, where the second hand joins the shaft. The sword's left hand ends in the shield guard, the mace's in a fist, the dagger's in the #418 off-hand guard.
- **Sheathe:** the reverse, from the idle pose: the item lined up over its socket, pushed home (`swapSeconds`: the game moves the item from the hand to the stow socket) and let go, the arm back in the idle's.
- **`ready` object:** `family`, `kind` (`draw`, `sheathe`, `idle`, `guard`), `socket` (the hand socket that holds the item), and on draws and sheathes `item` (where the family has one), `stowSocket`, `swapSeconds`, `swapGapMeters` (how far the hand socket's origin still is from the stow socket's at the swap: at most 4 cm, the sword's sheathe; the others 2.3 cm or less) and `endsIn`/`startsIn` (`<family>.ready`, the role of the pose the draw ends in and the sheathe starts from).
- **Roles:** `<family>.draw` (the bow's `bow.draw-weapon`, since `bow.draw` is the string draw), `<family>.sheathe`, `<family>.ready` for the combat idles (as `sword.ready`) and `<family>.guard`.
- **Combat idles and guards:** the family's pose over the whole `Idle_Loop` resampled to the clip, with a chest sway once a loop, a breath twice, the hands bobbing twice (the off hand half a beat late) and the weapon's tip circling once, all closing on themselves. The guards are tighter and higher: the mace's haft angled across the face with the left fist forward, the daggers crossed high, the staff on a diagonal before the body with its head up toward the target (#738), the spear level with its point forward, the two-hander low and committed with its head down toward the ground ahead and the chest bent over it (#738), the fists up by the face with the elbows tucked, and the bow (#738) upright before the left side of the chest like a short staff, its lower limb tipped forward clear of the legs, the right fist at the chin. Each family's strikes start in its guard and recover into it ([combat-animation-standard.md](combat-animation-standard.md#staff-dagger-and-bow)). **#738:** the guards are full body now, each on its family's footing (the one its strikes start and end on, [footing](combat-animation-standard.md#the-daggers-and-the-footing)): the spear long with the weight back, the maul wide and low, the daggers short and up on the balls of the feet, the staff square, the mace and fists bladed with the rear foot turned out (the fists' rear heel up) and the bow open. Play a guard on the whole skeleton while standing; while moving, layer its `spine_01` subtree over the locomotion as before. The idles carry the weapon lower: the mace at the side, the staff diagonal with the left hand high, the spear point up and forward, the two-hander's haft resting on the right shoulder, loose fists at chest height.
- **Two-handed heavy:** the #711 maul (`equipment.warhammer.maul`) on `hand_r.weapon` with the left hand on its `grip.offhand`, 0.22 m down the haft (`hand_l.staff`), as in its strikes; the roles use the strikes' `two-hand` prefix.
- **Back stow:** `back.stowed` is the shield's socket, centred between the shoulder blades; a staff, spear or two-hander rides it upright along its +Y. The bow uses its own `back.bow.stowed`.
- **Review:** shaped and reviewed in the live Blender on the male Ranger (the published figure with its library clips) with proxy items on the hand sockets; not yet viewed in the game.

### Defensive clips (#729)

[`adapters/blender/defend_clips.py`](../adapters/blender/defend_clips.py) authors the defensive half of the combat overhaul in Blender on the animated Ranger (`RANGER_DEFEND_CLIPS`, the `defend` family, after the ready clips in bundle order): dodges that snap, parries with a clear deflection frame and a braced, weighty shield. Every clip starts from the `Idle_Loop` pose. The upper-body clips use the ready clips' hand keys and arm IK, keep only the `spine_01` subtree (#422) and start and end in their family's #717 guard (the sword's is `Sword_Idle` with the shield up) or the shield brace. The full-body clips turn and move the whole body about the pelvis through keys, swing the arms and put each ankle on a key (or, tucked in the roll, bend the legs at the hip and knee), keep the feet out of the ground and end in the `Idle_Loop` pose. The skirmisher's footwork (#754: `Sword_Sidestep_L`/`_R`, `Sword_Hop_Back`) instead holds the blade and the left hand in the sword guard, carried with the chest, and starts and ends on the guard's footing (`Sword_Idle`'s), with each planted foot held within a few millimetres; its `defend` object names the `sword` family and its item, and `from`/`to` `sword.guard`. Review sheet (a stand-in blade on the grip, travel added back): [`review/combat-standard/Sword_Footwork.jpg`](../review/combat-standard/Sword_Footwork.jpg). They are in place: the pelvis's travel is taken off and recorded in `sourceRootDisplacement`, so the game moves the capsule. They also record a `secondaryPose` for the #391 chain joints.

| Clip | Layer | Length | `role` | Marked time | Notes |
| --- | --- | --- | --- | --- | --- |
| `Roll_Bwd` | full | 0.8 s | `dodge.roll.back` | — | squat, sit back, over the shoulders with the knees tucked, up from a crouch; 1.3 m back |
| `Sidestep_L`, `Sidestep_R` | full | 0.467 s | `dodge.side.left`, `.right` | — | dip, the far leg drives, the near foot reaches and lands; 0.6 m aside |
| `Dodge_Back` | full | 0.5 s | `dodge.back` | — | dip, both feet spring back, land on the balls; 0.5 m back |
| `Sword_Sidestep_L`, `Sword_Sidestep_R` | full | 0.5 s | `sword.sidestep.left`, `.right` | — | #754, the skirmisher: from the sword guard, the weight loads on the trailing leg, which pushes off its ball; the lead foot reaches out and plants, the trailing foot closes back into the guard, the blade held in guard throughout; 0.52 m aside |
| `Sword_Hop_Back` | full | 0.6 s | `sword.hop-back` | — | #754, out of reach after a swing: from the sword guard the knees load, both balls drive a low hop back, the rear foot lands before the lead, the knees take it and the body rises into the guard; 0.6 m back |
| `Sword_Parry` | `spine_01` | 0.467 s | `sword.parry` | parry 0.2 s | sixte: gathers in, beats out across the right, point up |
| `Mace_Parry` | `spine_01` | 0.467 s | `mace.parry` | parry 0.2 s | the haft beats out to the right, the left fist stays up |
| `Dagger_Parry` | `spine_01` | 0.4 s | `dagger.parry` | parry 0.167 s | the off-hand dagger sweeps out past the left shoulder |
| `Staff_Parry` | `spine_01` | 0.467 s | `staff.parry` | parry 0.2 s | the staff punched up and out across the body |
| `Spear_Parry` | `spine_01` | 0.467 s | `spear.parry` | parry 0.2 s | the point circles under and beats across to the left |
| `TwoHand_Parry` | `spine_01` | 0.5 s | `two-hand.parry` | parry 0.233 s | the maul's haft swung across to the right |
| `Sword_Riposte` | `spine_01` | 0.6 s | `sword.riposte` | contact 0.233 s (`hand_r`) | short chamber, thrust at the chest; reach 1.39 m, mid |
| `Dagger_Riposte` | `spine_01` | 0.6 s | `dagger.riposte` | contact 0.233 s (`hand_r`) | low stab while the left dagger checks high; reach 0.97 m, mid |
| `Shield_Block_Loop` | `spine_01` | 2 s loop | `shield.block` | — | the brace: shield high and close, top tipped back, head down, sword point up beside it |
| `Shield_Block_Hit` | `spine_01` | 0.333 s | `shield.block-hit` | impact 0.067 s | the shield arm knocked into the chest, rebounds into the brace |
| `Shield_Bash` | `spine_01` | 0.6 s | `shield.bash` | contact 0.267 s (`hand_l`) | gathered behind the shield, the left side driven forward at face height |
| `Kick_Front` | full | 0.7 s | `kick.front` | contact 0.3 s (`foot_r`) | push kick for any family: fists up, knee chambered, heel out at hip height; reach 0.77 m |

- **`defend` object:** `kind` (`dodge`, `parry`, `riposte`, `block`, `block-hit`, `bash`, `kick`); the upper-body clips add `family`, `item` and `socket` (and `offhand`); a dodge its `direction`; `parrySeconds` (the deflection frame: the weapon has beaten across the line and stops there), `impactSeconds` or `contactSeconds`; a riposte, the bash and the kick add where the strike point is at contact (`tipAt` in the root frame, `band`, `reachMeters`; the bash's point is the shield socket, the kick's `strikeJoint` is `foot_r`); and `from`/`to` (`<family>.guard`, `Shield_Block_Loop` or `Idle_Loop`).
- **Shield bash:** `Shield_Bash` takes the `shield.bash` role; the library `Shield_OneShot` keeps its clip under `shield.bash.library`.
- **Review:** shaped and reviewed in the live Blender on the male Ranger (the published figure with its library clips) with the published sword, round shield, daggers, quarterstaff, leaf spear, maul and flanged mace on their sockets; not yet viewed in the game.

### Movement spells, control reactions and the tanner (#767)

[`adapters/blender/move_clips.py`](../adapters/blender/move_clips.py) authors #422's remaining control reactions (mmorpg#933 Frost Nova and #934 Entangling Roots root enemies and players), the movement spells (mmorpg#294) and the tanner's work loops in Blender on the animated Ranger: `RANGER_MOVE_CLIPS` in the `move` family and `RANGER_WORK_CLIPS` in the `work` family, after the defend clips in bundle order, both from the one recipe. Every clip starts from the first `Idle_Loop` pose and is keyed: a key names the pelvis offset and turn, each foot's offset and its turn about the ball (the heel lifts, or the toes point in the air), the chest turn, the clavicles and each palm's target (carried with the chest, or fixed in place for the ground, the beam and the frame), with two-bone arm and leg IK and a Hermite curve between keys that only stops on a key where a channel turns. The upper-body clips keep only the `spine_01` subtree; the rest are full body, record a `secondaryPose` for the #391 chain joints and start and end in the idle unless the table says otherwise. They are in place: the game owns the travel (the blink, leap, dash and drag) and the drop (the pit). No source motion is copied.

| Clip | Layer | Length | `role` | Marked time | Notes |
| --- | --- | --- | --- | --- | --- |
| `Rooted_Struggle_Loop` | `spine_01` | 2 s loop | `control.rooted.struggle` | heaves 0.36, 1.36 s | the feet held: bent over one thigh hauling at it with both fists, then straining up and back twisted the other way, twice a loop |
| `Rooted_Struggle_Frozen_Loop` | `spine_01` | 2 s loop | `control.rooted.frozen` | — | hunched, shoulders up, arms clamped across the chest, shivering 7 times a second; a stiff twist that barely moves |
| `Fall_Pit` | full | 1 s | `control.fall.pit` | land 0.58 s | the knees buckle, the arms fly up and the legs kick through the drop, a hard landing with both palms down, up into the idle |
| `Blink_Out` | full | 0.3 s | `move.blink.out` | — | a sharp dip, the arms snapped across the chest, up onto the toes as the body vanishes; ends where `Blink_In` starts |
| `Blink_In` | full | 0.4 s | `move.blink.in` | — | bursts open from `Blink_Out`'s last frame, arms flung out and down, a small dip into the idle |
| `Leap_Launch` | full | 0.5 s | `move.leap.launch` | take-off 0.36 s | a deep load with the arms swung back, the drive up through the toes, the feet tucked; ends in `Leap_Air_Loop` |
| `Leap_Air_Loop` | full | 0.8 s loop | `move.leap.air` | — | tucked, the arms spread, the legs paddling a little |
| `Leap_Slam` | full | 1 s | `move.leap.slam` | contact 0.36 s (`hand_r`) | from the air the fists go up over the head and the legs reach down; a landing on the left foot and the right knee with the right fist driven into the ground, held, up into the idle |
| `Dash_Lunge` | full | 0.4 s | `move.dash.lunge` | — | a dip, the left foot thrown a long stride ahead, the right leg driving behind on its ball, the arms swept back, the feet gathered again |
| `Grapple_Throw` | `spine_01` | 0.8 s | `move.grapple.throw` | contact 0.4 s (`hand_r`) | the left hand points at the mark while the right winds back over the shoulder, the chest whips round and the arm throws long, the fist opening at the release |
| `Pull_Yank` | `spine_01` | 0.7 s | `move.pull.yank` | yank 0.308 s | both fists out on a line, yanked back to the right hip with the chest thrown back and turned |
| `Pulled_Drag` | full | 1 s | `control.pulled.drag` | drag 0.1–0.56 s | hooked: the chest snatched forward with the head whipping back, the toes trailing, the arms out to catch the fall, a stumbling step and upright |
| `Slip_Ice_Loop` | full | 1.2 s loop | `control.slip.ice` | — | the feet skate against each other (they slide on purpose: `slides`), the hips wobble and the arms windmill |
| `Tanner_Scrape_Loop` | full | 2.4 s loop | `work.tanner.scrape` | strokes 0.54, 1.74 s | both fists push a two-handled scraper down a sloped beam (`beamAt`), the weight onto the front foot and the back heel up, twice a loop |
| `Tanner_Stretch_Hide` | full | 2.6 s | `work.tanner.stretch` | grip 0.78 s, hook 1.768 s | up on the toes to take a hide's top corners on an upright frame (`frameAt`), pulled out and down, pushed onto the pegs, back into the idle |

- **`move` object:** the marked times above (`heaveSeconds`, `landSeconds`, `takeoffSeconds`, `contactSeconds`, `releaseSeconds`, `yankSeconds`, `dragSeconds`, `strideSeconds`, `strokeSeconds`, `gripSeconds`, `hookSeconds`, the blink's `vanishSeconds` and `appearSeconds`), `from`/`to` for the chained clips, the frozen loop's `shiversPerSecond`, `drop: "game"` on the pit fall, `slides` on the ice, and the tanner's `beamAt` (the beam's near and far ends under the scraper) and `frameAt` (root frame, glTF axes).
- **Props:** no item rides a socket; the scraper, the beam, the hide frame and the hook are the game's (or a later kit's) to place at the recorded points.
- **Review:** shaped in the live Blender on the male Ranger (the published figure with its library clips) and rendered at the mmorpg game camera's angle: [`review/ranger-clips-767/`](../review/ranger-clips-767/README.md). Not yet viewed in the game.

### Riding clips (#769)

[`adapters/blender/ride_clips.py`](../adapters/blender/ride_clips.py) authors the rider for the tacked horse of the [`mounts`](mounts.md) release: `RANGER_RIDE_CLIPS` in the `ride` family, after the work clips in bundle order. The keys are as in the move clips, but absolute, in the **seat frame**: the game parents the rider's root to the horse's `saddle.seat` socket, the root stays at the origin and the pelvis joint sits on it while seated, so the horse's back carries the rider. The balls of the feet stay on the `stirrup.l`/`.r` treads and the fists on the `reins.l`/`.r` hand points in every seated frame. [`src/mounts.ts`](../src/mounts.ts) holds the numbers both recipes use: the tack's seat-frame points, the seat's height and each horse clip's length. A hip never gets further from its ankle than 96% of the leg, so the shorter female figure rises a little less out of the saddle on the same stirrups. Full body, each with a `secondaryPose`.

| Clip | Length | `role` | Plays with the horse's | Notes |
| --- | --- | --- | --- | --- |
| `Mount_Horse` | 3 s | `ride.mount` | `Ride_Idle_Loop` | from the ground at the near (left) side, facing the horse: the left fist to the neck and the right hand to the cantle, the left foot into the stirrup, a spring up to stand in it over the saddle, the right hand to the pommel and the right leg swept back over the croup, down into the saddle and the right foot into its stirrup |
| `Dismount_Horse` | 2.6 s | `ride.dismount` | `Ride_Idle_Loop` | the way back down: the right foot out, a lean over the withers, the right leg back over the croup, standing in the left stirrup, the right foot to the ground, then the left |
| `Ride_Idle_Loop` | 4 s loop | `ride.idle` | `Ride_Idle_Loop` | seated at a halt, breathing, a look to each side |
| `Ride_Walk_Loop` | 1.1 s loop | `ride.walk` | `Walk_Loop` | the seat swings with the back, a hip forward with each hind step; the shoulders and head stay quiet |
| `Ride_Trot_Loop` | 0.733 s loop | `ride.trot` | `Trot_Loop` | posting: up out of the saddle (7.5 cm on the male) through one diagonal beat (rise 0.18 s, sit 0.48 s), seated through the next |
| `Ride_Canter_Loop` | 0.6 s loop | `ride.canter` | `Canter_Loop` | the seat follows the rocking, scooping forward as the forehand comes down; the trunk counters the horse's pitch |
| `Ride_Gallop_Loop` | 0.467 s loop | `ride.gallop` | `Gallop_Loop` | two-point: the seat up and back out of the saddle, the trunk folded forward into the stride, eyes up, the fists 10 cm forward along the reins |
| `Ride_Turn_L` / `Ride_Turn_R` | 2.4 s | `ride.turn-left` / `ride.turn-right` | `Turn_L` / `Turn_R` | looking and leaning into the turn, the inside fist opening |

- **`ride` object:** `mount: "horse"`, `seat: "saddle.seat"`, `horseClip` (play both clips from frame 0 together; the loops have the horse's lengths, so they stay in step), the trot's `riseSeconds` and `sitSeconds`, the gallop's `handsAlongReinsMeters`, and on the mount and dismount `from`/`to`, `groundBelowSeatMeters` (1.604), `standAt` (where the rider's root stands on the ground, glTF, seat frame: 0.7 m to the horse's left) and `standFacing` (towards the horse).
- **Consumer:** while mounted, parent the rider's root to `saddle.seat` and play the ride clip with the horse clip `horseClip` names, from the same time. For the mount, start with the rider standing at `standAt` facing `standFacing`, then parent it and play `Mount_Horse`; the dismount ends there. The feet stand on the ground while the horse idles, so they move with its breathing by under a centimetre.
- **Review:** [`review/mounts-769/`](../review/mounts-769/README.md), both figures on the built horse at the game camera, with the measured overlap.

### Redbrand shield guard and signal horn clips (#773)

The Redbrand figures ([redbrand-kit](redbrand-kit.md)) ship no clips and play the Ranger's by joint name, so these are two Ranger families, `guard` (`RANGER_GUARD_CLIPS`, for mmorpg#953's shield-bearer) and `signal` (`RANGER_SIGNAL_CLIPS`, for mmorpg#952's signaler), after the ride clips in bundle order. [`adapters/blender/defend_clips.py`](../adapters/blender/defend_clips.py) authors them (its `GUARD` table). Every key is a whole stance: the pelvis shift and turn, each foot placed by its ball (moved, carried round the pelvis in a turn, pivoted about the ball, its heel raised), the chest and clavicles. The hands are keyed frames on their sockets, carried with the chest (the horn at the lips with the head). So the feet move first, the hips, chest and shoulders follow and the shield or horn arrives last. The tracks never overshoot a key, so a planted ball stays put. Every clip is full body with a `secondaryPose`. The items are the humanoid-equipment kit's `equipment.shield.redbrand` on `hand_l.shield` with a one-hander (Garrick's cleaver in the review) on `hand_r.weapon`, and `equipment.tool.signal-horn` on `hand_r.weapon`.

**Heel raises (#775).** A stance key's `lh`/`rh` raises that heel about the ball, as documented; until #775 `stance_pose` turned the foot the other way, so every raised heel tipped the toes up and dug the heel in (the bash's driving rear foot, the turns' pivots, the impact's lifted front heel, the broken guard's and the interrupted call's steps). The sign is fixed in the recipe and the clips republish with the Ranger; the balls stay planted (within 1.2 cm while on the ground, the broken guard's stepping foot 4.3 cm over its landing). [`review/heel-raise-775/Heel_Raise.jpg`](../review/heel-raise-775/Heel_Raise.jpg) shows the released and the fixed foot side by side.

| Clip | Length | `role` | Marked time | Notes |
| --- | --- | --- | --- | --- |
| `Shield_Guard_Loop` | 2 s loop | `shield.guard` | — | a tight frontal guard on a long, wide stance sunk into the knees: the hips turned so the shield shoulder leads, the shield tight before the chest and chin, the head down behind the rim, the blade cocked up at the right hip; the weight rocks between the feet and the head watches each side |
| `Shield_Guard_Turn_L` / `_R` | 0.533 s | `shield.guard.turn-left` / `-right` | — | a planted 45° pivot with the shield kept on the threat: the head turns and the weight settles on the inside foot, which pivots on its ball; the other foot lifts and steps round, the hips follow, the chest and shield arrive last, the pivot foot resets. Ends turned (`degrees` 45 / −45, as `Turn_Left`) |
| `Shield_Block_Impact` | 0.6 s | `shield.guard.impact` | impact 0.067 s | the blow drives the shield back to the chin and tips its top back, the body is knocked back over the rear leg (the knee takes it, the front heel lifts), then presses forward into the guard |
| `Shield_Guard_Bash` | 0.8 s | `shield.guard.bash` | contact 0.383 s (`hand_l`) | the weight sinks back and the shield draws in with the shield shoulder turned away (the wind-up), then the rear leg drives, the front foot steps in 20 cm, the hips and chest turn the shoulder through and the shield is punched out at face height; a short recoil and a step back into the guard |
| `Guard_Broken_Stagger` | 1.1 s | `shield.guard.broken` | impact 0.067 s | struck from behind on the right: the hips shoved forward, the chest whipped round and folded, the shield arm flung out wide and low and the sword arm out; the rear foot stumbles forward to catch the weight, steps back and the guard comes up |
| `Signal_Call_Start` | 0.6 s | `signal.call.start` | lips 0.5 s | the knees give, the chest fills and the head comes up while the horn swings up from the side to the lips and the free fist rises; ends in `Signal_Call_Loop` |
| `Signal_Call_Loop` | 1.5 s loop | `signal.call` | — | braced and leaning back with the horn high, the chest emptying into a long blast (the shoulders come down, the body bows into the note), then a quick breath |
| `Signal_Call_Interrupted` | 1 s | `signal.call.interrupted` | impact 0.067 s, drop 0.1 s | from the loop: the horn struck out of the hand (flung out to the right, the fingers opening), the head and chest snapped round, a stagger back on the right foot, the left arm flailing; gathers and steps back into the idle, hands empty |
| `Signal_Call_End` | 0.6 s | `signal.call.end` | — | from the loop: a last breath out, the horn down from the lips to the side, the fist dropped, into the idle |

- **`guard` / `signal` object:** `kind`, `family`, `items` (each held item's entry and socket), `from`/`to` (`Shield_Guard_Loop` for every guard clip; the idle and `Signal_Call_Loop` for the horn), the turns' `degrees`, the bash's strike point (`strikeSocket`, `tipAt`, `band`, `reachMeters`), `impactSeconds`, `lipsSeconds` and `dropSeconds`.
- **Consumer:** hold the shield and the one-hander through the guard clips. Rotate the facing by `degrees` when a turn ends. Hide or drop the horn at `dropSeconds` in `Signal_Call_Interrupted`. The ends match: each guard clip begins and ends on the guard loop's first frame, `Signal_Call_Start` ends on the call loop's and the other two horn clips start there.
- **Names:** `Shield_Guard_Bash` is the full-body bash from this guard. The defend family's upper-body `Shield_Bash` keeps its name and role.
- **Review:** [`review/redbrand-773/`](../review/redbrand-773/README.md), the male Ranger at the game camera with the items on their sockets, and the measured foot drift and item clearance.

### Tinker clips (#775)

The Tinker (mmorpg#950) prepares devices and makes enemies walk into them: it sets a spring trap, lobs a volatile flask and lobs a lit bomb on top. These are the Ranger's `tinker` family (`RANGER_TINKER_CLIPS`), after the signal clips in bundle order. [`adapters/blender/tinker_clips.py`](../adapters/blender/tinker_clips.py) authors them full body by #773's stance recipe: every key is a whole stance (the pelvis, each foot placed by its ball, the chest, the clavicles), so the feet plant first, the hips, chest and shoulders follow and the hands arrive last, carried with the chest or (setting the trap) fixed on the ground. A lifted heel turns about its ball, so a planted ball stays put; the trap's kneeling leg points its knee forward (`rk`). The items are the [Tinker's devices](humanoid-equipment.md#the-tinkers-devices-775), all on `hand_r.weapon`.

| Clip | Length | `role` | Marked times | Notes |
| --- | --- | --- | --- | --- |
| `Tinker_Place_Trap` | 2.6 s | `tinker.place-trap` | place 1.033 s, arm 1.7 s | from the idle with the closed trap hanging from the right hand: the weight goes to the right foot and the head looks down at the spot, the left foot steps forward and the body sinks on to the right knee (the toes tucked, the knee forward), folding over the left thigh as the trap swings forward and down and the left hand steadies its far side; it is set flat in front of the right knee. Both palms press the jaws open, the shoulders bearing down, the right hand sets the dog and the hands lift off; the body rises over the left foot, which steps back to the idle |
| `Tinker_Throw_Flask` | 1.2 s | `tinker.throw-flask` | release 0.533 s (`hand_r`), draw 0.933 s | an underhand lob from the ready stance: the weight rocks back on to the right foot as the flask swings down and back past the hip and the left hand points at the target; the left foot steps in, the hips and chest turn through and the arm swings up and out, letting go in front of the chest with the fingers opening; the body follows over the front foot, the hand draws a fresh flask at the right hip and the left foot steps back |
| `Tinker_Throw_Bomb` | 1.6 s | `tinker.throw-bomb` | light 0.4 s, release 0.9 s (`hand_r`), draw 1.3 s | the bomb comes up in front of the chest and the left fist strikes a flint along the fuse, the head bent over it; the weight goes back on the right foot, the bomb is cocked high behind the head and the left arm points; the left foot steps in, the hips, chest and shoulder whip through and the bomb leaves the hand high on the right of the head, the arm following down across the body; a flask is drawn at the hip and the stance resets |
| `Tinker_Ready_Loop` | 2.4 s loop | `tinker.ready` | — | the ready stance (the right foot back and turned out, the knees soft, the throwing shoulder back) with the flask held up at the right hip: the weight rocks from foot to foot, the chest breathes, the head watches each side and the hand weighs the flask, bouncing it once |

- **`tinker` object:** `kind`, `items` (the device's entry and socket), `from`/`to` (`Tinker_Ready_Loop` for the throws and the loop, `Idle_Loop` for the trap), and the marks: `placeSeconds` and `trapAt` (the trap's `ground` frame in the root frame as it leaves the hand, within a few centimetres of the ground), `armSeconds`, `lightSeconds`, `releaseSeconds` with `releaseAt` and `releaseDirection` (the grip and its direction of travel then, in the root frame), and `drawSeconds`. The throws' contact is the release.
- **Consumer:** for the trap, hold `equipment.tinker.trap` (`default`, closed) until `placeSeconds`, then leave it in the world with its `ground` frame on the ground at `trapAt`, and swap it to `armed` at `armSeconds` (to `triggered` when it fires, with the `trap-snap` strike effect). For a throw, hold the flask or the bomb, swap the bomb to `lit` at `lightSeconds`, spawn the projectile (the flask's `thrown` variant) at `releaseSeconds` from `releaseAt` along `releaseDirection` and put a fresh flask in the hand at `drawSeconds`. The splash, its fire and the blast are the `flask-splash`, `chemical-ignite` and `bomb-blast` effects ([spell-effects](https://github.com/moenarch-games/mmorpg/blob/develop/kits/spell-effects.md), [strike-effects](https://github.com/moenarch-games/mmorpg/blob/develop/kits/strike-effects.md)).
- **Review:** [`review/tinker-775/`](../review/tinker-775/README.md), the male Ranger at the game camera with the devices in the hand and on the ground, and the measured foot drift and item clearance.

## Female Ranger

`--figure female` (#115, owner answer Q1 = A) builds `humanoid.ranger.female` with the same recipe. Its Peasant-based outfits are the tanner (#378) and one fitted knight (#630), over the pack's `Female_Peasant` outfit. It has no headwear or facial-hair catalog; the female knight omits the male bascinet so the full face/jaw range stays exposed. It uses the Universal Base Characters `Superhero_Female_FullBody` head (`keepMeshes: ["Eyebrows", "Eyes"]`) on the full `Female_Ranger` outfit ([humanoid-sources.md](humanoid-sources.md#female-body-and-outfit-115)).

Both figures share the 65-joint rig, so the female Ranger gets the same bone maps, clips, equipment entries and `humanoid-clips` metadata. Its hips reference height is measured on its own rig. This is the second real humanoid performing the same clip set through the shared operation path.

Its sockets are derived from the Female_Ranger rig into [`humanoid.ranger.female.sockets.json`](../assets/descriptors/humanoid.ranger.female.sockets.json) (`bun examples/weapons/derive-sockets.ts --rig <Female_Ranger.gltf> --out <file> --character humanoid.ranger.female`). They have the same ids as the male sockets, and the stowed sockets keep the male joint-frame values.

**Proportions (#561, #846):** she stands 1.69 m to the crown, 93% of the male figure's 1.81 m, with narrower shoulders, slimmer arms and hands at 77% of his (#846 owner review, `RANGER_FEMALE_HAND`; see [humanoid bodies](humanoid-bodies.md#rest-pose-and-stature)). [`src/humanoid-proportions.ts`](../src/humanoid-proportions.ts) applies them where her sources are imported, as new joint offsets and vertices. Joints keep their rotations. The rig, retargeted clips and fitted garments follow from the import. Her pack hair moves and shrinks with the `Head` joint, her `head.hair`, `head.armor` and `<joint>.armor` sockets are re-derived from the new rest pose at build time, and her hand sockets follow the smaller palm. The committed sockets file stays the unchanged input to that step.

**Female scaling (#846).** Measured on the published figures at rest (hood off) against the man, the #561 table left her head at 98% of his (0.229 m against 0.234 m) on a body 93% of his height (6.07 heads tall against his 6.28), her hand at 70% of his and her shoulders (upper-arm joints) at 71%: #561 asked for hands at 84%, but the factor was applied to her source hand, which is already 86% of his, and the shoulders were narrowed from a source already narrower than his. The table now shrinks her head with her body (`Head` 0.96, so 94% of his and 6.27 heads tall), keeps her source shoulders (79% of his span), and scales her hands by 0.99 (84% of his); her body length is 0.95 (was 0.9415), so her stature stays 1.69 m. The face keys are authored on the imported head, so they follow.

The consumers made it worse: mmorpg fits every figure to the unit's collision height by the figure's own rest bounds, so she was drawn as tall as the man, her head 10% larger than his and her weapons 9% larger. Both figures' `humanoid-appearance` now declare `stature: { meters, ofMale }` (male 1.814 m, `RANGER_MALE_STATURE`, which the male build checks; female 1.688 m, `ofMale` 0.93). A consumer fits both figures with one scale, its collision height over the man's stature, so `ofMale` is kept; the `heights` root scale still multiplies it. Review: [`review/humanoid-bodies/`](../review/humanoid-bodies/) `female-scaling-asset.jpg` (male, #561 woman, #846 woman, then the male and #846 female bodies), `female-scaling-game.jpg` (the Greyhaven camera: the man, the #561 woman as mmorpg draws her today, the #846 woman at the man's scale) and `female-scaling-side.jpg`.

Its tar goes to the rolling `humanoid-ranger-female` release.

## Build

Both figures are rolling releases that CI builds (#399): merging a change to their sources starts the `Publish rolling releases` workflow, which runs one job per figure ([Publishing a rolling release](../README.md#publishing-a-rolling-release)). Republish one by hand with `gh workflow run publish-releases.yml -f release=humanoid-ranger-male` (or `-female`). Each job checks out the pinned 3d-lab processor, installs Rust, Blender and KTX-Software, and runs [`scripts/build-ranger-release.ts`](../scripts/build-ranger-release.ts), which builds the bundle and writes the per-entry downloads ([`pack-downloads.ts`](../scripts/pack-downloads.ts)) next to the tar. The Ranger jobs have a 240-minute timeout instead of the default 60: a local build of one figure takes about 1.5 hours, and both figures build in parallel.

**Cost budget (#517).** Each figure's `kits/humanoid-ranger-<figure>.ts` in kit-characters has a `budget` like every kit ([kit-standard.md](kit-standard.md#cost-limits)), so CI refuses to publish a build over it. The budget is set at the bundle's cost on 2026-11-14, after the KTX2 textures and the retired hair and equipment (male: 112 materials, 68 MB texture memory, 114 MB download; female: 25, 23 MB, 58 MB), so the bundle can only get cheaper. A change that adds content raises it in the same PR, on purpose. Check a build with `bun scripts/report-kit-costs.ts --bundle <out>/bundle --budget humanoid-ranger-male`. #820 lowered both to their measured cost when the plates moved their baked occlusion into `COLOR_0` and kept the shared slot materials ([armor-recipes.md](armor-recipes.md#equipment-slots-and-tints-820)): male 135 → 66 materials, 61.8 → 45.8 MB texture memory, 128.7 → 122.5 MB download; female 46 → 19, 20.2 → 12.5 MB, 75.9 → 72.6 MB.

**Clip family downloads (#733).** Besides the combined `humanoid.ranger.<figure>.clips.glb`, the release ships one `humanoid.ranger.<figure>.clips.<family>.glb` per clip family. Each file has the same 72 joints and the same compaction as the combined file, and only its own family's clips, so a new clip rebuilds and re-downloads one family. A consumer loads `base` with the figure and fetches the rest the first time it plays one of their clips. The families are `RANGER_CLIP_DOWNLOADS` in [`build-ranger-character.ts`](../scripts/build-ranger-character.ts):

- `base`: the library's idle, gaits, sword and shield idles, death, jumps, crouch, roll, climb and slide, plus the authored `gait` (back, strafe, start, stop and turn) and `grips` families;
- `combat`: the library's sword, shield, hit and spell clips;
- every other authored family under its own id: `bow`, `swim`, `hit`, `traversal`, `sword`, `dagger`, `bow-upper`, `crossbow`, `cast`, `social` (the emotes), `chores`, `posts`, `gather`, `raid`, `strike` (with the reactions and deaths), `ready`, `defend`, `move` and `work` (#767), `ride` (#769), `guard` and `signal` (#773), `tinker` (#775), and `arc` (#1062, the arcade-cleave sword strikes, [combat-animation-standard.md](combat-animation-standard.md#arcade-cleave-1062)), last so no earlier clip moves.

The index (`humanoid-ranger-<figure>.index.json`) lists the files under `clips.families`, with each family's bytes and each clip's name and duration ([release-downloads.md](release-downloads.md)). Every clip is in exactly one family, or the pack fails. A family file over 1 MB (`RANGER_CLIP_FAMILY_LIMIT_MB` in [`build-ranger-release.ts`](../scripts/build-ranger-release.ts)) also fails the build. That limit replaces raising one clip budget with every batch: a family that outgrows it splits into two. Sizes on 2026-11-17 (male; female within 1.2%), 3.52 MB together against 3.78 MB for the combined file:

| Family | Clips | KB | Family | Clips | KB |
| --- | ---: | ---: | --- | ---: | ---: |
| `base` | 43 | 367 | `cast` | 19 | 195 |
| `combat` | 13 | 134 | `social` | 23 | 341 |
| `bow` | 6 | 132 | `chores` | 7 | 114 |
| `swim` | 7 | 61 | `posts` | 10 | 159 |
| `hit` | 5 | 35 | `gather` | 10 | 163 |
| `traversal` | 16 | 240 | `raid` | 13 | 210 |
| `sword` | 20 | 122 | `strike` | 39 | 485 |
| `dagger` | 10 | 56 | `ready` | 25 | 329 |
| `bow-upper` | 8 | 145 | `defend` | 16 | 199 |
| `crossbow` | 4 | 33 | | | |

The combined file and the `default` entry's embedded clips stay for one release cycle, until mmorpg loads the families (moenarch-games/mmorpg#898).

#737 moved `Sword_Regular_A` from `combat` to `strike`, and #738 `Sword_Regular_B` and `Sword_Regular_C` from `combat` and `Mace_Swing_A` and `Mace_Swing_B` from `cast` (the counts above are after the moves; the sizes are from before them). #737 grew the combined clips by 15 KB (3.79 MB, male).

**Shared figure definition.** The figure's catalog members, appearance sources, head subset, hips, Peasant outfits and texture policy live in [`src/ranger-figure.ts`](../src/ranger-figure.ts), not in the build script. The [hair kit](hair-kit.md) and the [Redbrand kit](redbrand-kit.md), which are fitted to the male figure, read them there. A change to a Ranger clip, weapon or other build step therefore rebuilds only the two figures, and not those kits.

**Fewer draw calls (#517).** The Quaternius outfits ship one mesh per part (pauldron, bracers, belts, boots, legs), so a character drew once per part even where the parts share one material. Before export, the build joins, per material, the primitives of the parts that the appearance never addresses by name ([`src/skinned-part-merge.ts`](../src/skinned-part-merge.ts)). They land on one `merged.<material>` node, with the same skin binding, vertex colours, used UV sets and morph targets (stored sparse where few vertices move), under their own names. Until #776 the merged targets shipped named `0` … `15`, so a consumer setting the age, build or physique weights by name left the merged body (the Peasant tunic, legs and boots) unmorphed while the plates, garments, arms and head followed: with body fat at its maximum, the warden's breastplate stood 7 cm off the tunic instead of 3.5 cm, and with the lean build the plates sank into it. What the appearance names stays separate: the hood, eyebrows, face nodes, and the garments and secondary chains of the variant's own outfit. The renders do not change: six looks of the Pages comparison (archer, Light skin, knight, warden, farmer, posed from three sides) are pixel-identical before and after. Draw calls fall from 13 to 6 for the archer and its Light skin, from 9 to 6 for the knight, by 1–3 for the class outfits, and from 294 to 228 over all male character variants (female: 60 to 34). Each variant's merges are listed under `partMerges` in `lineage.json`.

**Shared clip accessors (#711).** Every channel of a clip keys at the same times, and many channels hold the same rest values, yet the embedded clips gave each sampler its own input and output accessor. With 253 clips that put the clip-carrying `default` entry's glTF JSON over the bundle's 8 MiB budget (`src/asset-bundle-gltf.ts`). Before export the build shares identical accessors in every entry that carries clips (gltf-transform `dedup`). It is lossless: the same channels, keys and clips. Accessors fall from 55,530 to 26,835 (female) and 55,505 to 26,813 (male), and the JSON to 5.35 MB on both figures.

**Clip family entries (#775).** Sharing accessors only slowed the growth: every clip family still added its accessors, samplers and channels to `default`'s one glTF JSON, which reached 8,264,812 bytes (female) and 8,261,105 bytes (male) with 338 clips, so the four tinker clips put it over the 8 MiB budget. That budget is not a Ranger tunable: it is gltf-resources-v1's cap for every `.gltf`, JSON attachment and manifest ([asset-bundles.md](asset-bundles.md)). So the clips now leave `default`. The build puts each clip download family (`RANGER_CLIP_DOWNLOADS`) in a bundle entry of its own, `<key>.clips/<family>`: the skeleton's nodes and that family's clips, with no mesh, as a gltf-resources-v1 clip library, and with identical accessors shared within it. `default` keeps no animation. `pack-downloads.ts` joins the family entries onto `default`'s skeleton by joint name and writes the same `<key>.clips.glb` and `<key>.clips.<family>.glb` as before. On the live 338-clip release, every clip of every family file and of the combined file keeps the same channels and keys. `default`'s JSON falls to 78,297 bytes (female) and 74,127 bytes (male). The largest family, `strike`, has 1.69 MB of JSON, so a new family adds an entry instead of growing one. The bundle grows by 0.21 MB (female) and 0.18 MB (male), because each family repeats the skeleton and shares accessors only within itself.

The per-entry download index already records estimated draw calls, triangles, material count, compressed texture memory, RGBA fallback memory and transferred bytes. Compare a rebuilt index with the last accepted one without rerunning Blender or requesting online services:

```bash
bun scripts/report-download-costs.ts \
  --index /absolute/path/to/current/humanoid-ranger-male.index.json \
  --baseline /absolute/path/to/accepted/humanoid-ranger-male.index.json
```

Omit `--baseline` for a single-build cost inventory. The read-only JSON report identifies the largest entries and exact per-variant differences, including added/removed variants; it never sums alternative LODs or shared textures into a fictitious simultaneous-load budget. These are **static estimates**, not real draw-call submissions, decoded VRAM use or frame time. Game owners must supply actual browser/native captures and budgets under [#126](https://github.com/moritzbrantner/asset-tooling/issues/126) before changing content or rejecting a candidate on performance grounds.

To build locally:

```sh
git clone https://github.com/moritzbrantner/3d-lab <checkout>
git -C <checkout> checkout 4e69c0f64177d3babdf0ea991a631c62f577e684   # the stability/processors.json pin
cat stability/processor-cargo-patch.toml >> "${CARGO_HOME:-$HOME/.cargo}/config.toml"   # its serde 1.0.229 was yanked
cargo fetch --manifest-path <checkout>/examples/asset-tooling-animation-adapter/Cargo.toml
git lfs pull   # the humanoid members under assets/canonical/
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-ranger-character.ts --processor-checkout <absolute checkout> --out <directory> [--figure male|female]
# or the whole release, downloads included:
ASSET_TOOLING_PROCESSOR_CHECKOUT_3DLAB=<absolute checkout> ASSET_TOOLING_KTX=<ktx CLI> bun scripts/build-ranger-release.ts --out <directory> --figure male
```

The equipment, armour and authored clips run through `external.blender.script@1`, so the build needs Blender. `ASSET_TOOLING_BLENDER` names it, otherwise `blender` on `PATH` is used. Blender installed as a snap can only read and write under `$HOME`, so set `TMPDIR` to a directory there. The image codec also needs `ffmpeg` and `ffprobe`.

The independent Blender-bound groups (the outfit kits, the pack and hand-modelled hairstyles, and the weapon, archery and headwear items) run through a bounded pool (#427). `ASSET_TOOLING_JOBS` sets how many steps run at once; the default is one less than `os.availableParallelism()`. Each step has its own workspace, and the results are added in their declared order, so the tar is the same at any job count. Every log line starts with the elapsed build time (`[mmm:ss]`), so a log is a step profile.

### Reproducibility

Two builds of one commit in one environment give the same tar and `export.ref.json` (#440). Until #516 the male tar changed on every publish, even when the female figure's build was skipped as unchanged. The cause was the armour recipe's hanging rows: the sleeve cuffs and trouser legs of the class kits and the Redbrand coat. Blender's `bmesh.ops.extrude_edge_only` created those faces in the order of a pointer-keyed hash map, so their triangle order and the custom normals decoded around them changed from run to run. `Derived.hang` in [`armor.py`](../adapters/blender/armor.py) now builds the rows itself, in boundary-edge order. The manifest, descriptors and `lineage.json` record only content hashes of what the build made, so they repeat whenever the steps do. `lineage.json` lists the texture resizes sorted by entry, because the parallel steps finish them in any order.

To check a figure, build it twice and compare (a male `--out` holds about 8 GB, so this needs about 16 GB):

```sh
ASSET_TOOLING_PROCESSOR_CHECKOUT_3DLAB=<checkout> bun scripts/check-ranger-reproducible.ts --figure female --out <dir>
```

When the two builds differ, the script lists the Blender steps and release files whose bytes differ. A cheaper first look is `bun scripts/check-ranger-reproducible.ts --replay <out>`. It builds once and runs `verify` on every Blender step of that build: a fresh run of the step's spec and inputs is compared with its receipt. Bytes match only within one environment. A local build with snap Blender does not reproduce the CI runner's tar.

Every Blender step reuses one shared generation cache, not one under `--out`: `--cache-dir`, else `ASSET_TOOLING_GENERATION_CACHE_DIR`, else the repository's `.asset-tooling/cache` ([Shared cache directory](cache.md#shared-cache-directory)). Its key covers the step's spec (the recipe and its declared inputs), the Blender pin and the few files of the Blender backend, not every `src/**/*.ts` ([Scoped key](cache.md#scoped-key-for-externalblenderscript1)), so a rebuild after an unrelated change reuses every Blender step; the build logs how many it reused and ran. The Publish rolling releases workflow restores and saves the cache per figure.

The build's other operations go through the cached operation path with the same directory ([#516](https://github.com/moritzbrantner/asset-tooling/issues/516) step 4, [`scripts/cached-operations.ts`](../scripts/cached-operations.ts)): `scene.import.gltf@2`, `scene.subset.skinned.gltf@1`, `scene.compose.skinned.gltf@1`, `scene.extract.animation.gltf@1`, `scene.embed.animation.gltf@1`, `animation.retarget@1`, `image.decode@1`, `image.encode.png@1` and `scene.textures.resize.gltf@1` run through `runAssetOperation`, which keeps each result entry and its output blobs in the shared directory ([Operation result entries](cache.md#operation-result-entries)). Their key is the operation, its parameters and input hashes, the operation module's own source closure and `bun.lock`, and the external tools it runs (FFmpeg and FFprobe; the processor repository, revision and cargo/rustc versions), not every `src/**/*.ts`. A rebuild into a fresh `--out` copies each reused output from its blob after checking its SHA-256, and the build logs how many operations it reused and ran. The steps the build does in its own code (the Light skin transfer, morph-target transfers, secondary chains, clip re-indexing and the descriptors) are quick and still run every time.

Within one build, `scene.textures.resize.gltf@1` resamples and encodes each distinct image once per size and encoding: the body, outfit and hair textures recur across the character variants, and later GLBs reuse the first PNG.

The Blender recipes that only need geometry get their input GLB without textures (`withoutTextures`, [`src/gltf-without-textures.ts`](../src/gltf-without-textures.ts)): the face variants and male variety keys (only their morph targets come back onto the original part), the clip families (they export only the armature and its actions) and the armour fit target (the recipe exports its own pieces and materials). The hand-modelled hair (it wears the pack hair material) and the painted head skins (they read the skin textures) still get the full GLBs.

[`scripts/build-ranger-character.ts`](../scripts/build-ranger-character.ts) is the maintained recipe. It needs no network after `cargo fetch`: the processor runs `cargo run --offline`. The processor checkout must be source-clean at the pinned commit. `Cargo.lock` and `target/` may be present, but nothing else may differ. Its identity (`git-clean-exact-head`, cargo/rustc versions and the probe) is part of the `animation.retarget@1` build identity. `<directory>` becomes the object-store root, which holds every intermediate AssetRef. The script prints the bundle directory, the tar path, the tar sha256 and the export ref, and writes `lineage.json` next to them with every intermediate AssetRef and the retarget observations.

| Step | Operation | Inputs and parameters |
| --- | --- | --- |
| 1 | `scene.import.gltf@2` | The Male_Ranger outfit, and the Superhero body with its two [declared substitutions](humanoid-sources.md#declared-substitution). |
| 2 | `scene.subset.skinned.gltf@1` | The body, cut down to its head and face with the [Ranger recipe](gltf-subset.md#ranger-character-recipe). |
| 3 | `scene.compose.skinned.gltf@1` | Skeleton = outfit, parts = the head subset. |
| 3b | `external.blender.script@1`, then `scene.compose.skinned.gltf@1` | [`face_variants.py`](../adapters/blender/face_variants.py) on the head subset; its morph targets are copied onto the head subset, which is composed with the outfit again for the shipped characters ([Facial variants](#facial-variants)). |
| 4 | `scene.extract.animation.gltf@1` | The composed GLB with `hipsJoint: "pelvis"`: the target rig only. |
| 5 | `scene.extract.animation.gltf@1` | Once per clip: the UAL1 GLB with `hipsJoint: "DEF-hips"`, or for `Idle_Shield_Loop` the UAL2 GLB with `hipsJoint: "pelvis"`. Each run yields the source rig and the clip. |
| 6 | `animation.retarget@1` | Each library clip with its source rig and the target rig, its library's bone map (below), `sampleRate: 30` and `rootMotion: "in-place"`. The authored clips come from Blender instead (see [Contents](#contents)). |
| 7 | `scene.embed.animation.gltf@1` | The composed GLB with every retargeted clip, under its source name, in the order of the clip table. |
| 8 | `external.blender.script@1`, then `scene.import.gltf@2` | The weapon, archery and armour recipes, the hairstyles, the Light skin and the outfit variants (see [Contents](#contents)). |
| 8b | `scene.textures.resize.gltf@1` | Every character and item GLB with `RANGER_TEXTURE_POLICY` ([Textures](#textures)). GLBs without images are bundled unchanged. |
| 8c | `external.blender.script@1` (male) | [Male variety](#male-variety-380): the age and build keys of each outfit variant (with its plates) and hair entry, copied onto the shipped assets; the hand-modelled hairstyles and facial hair; the painted head skins. |
| 9 | `asset.bundle@4` | `gltf-resources-v1` with every entry and attachment listed under [Contents](#contents). The sockets descriptor is validated against the rig's joints. |
| 10 | `scripts/pack-asset-bundle.ts` | Packs `<directory>/bundle` into `<directory>/humanoid.ranger.male.tar` and its `.sha256`. |

Every step uses the `NODE_SKINNED_MESH_NON_ROOT` and `MESH_PRIMITIVE_GENERATED_TANGENT_SPACE` validator exceptions, the same ones the bundle profile fixes.

## Bone map

`animation.retarget@1` binds 3d-lab `HumanoidBone` ids to a joint name in each rig. The UAL1 rig is a 53-joint Rigify `DEF-*` skeleton. The UBC/Outfits rig has 65 joints in the Unreal style. Both have three spine joints. `RANGER_BONE_MAP` maps each of them exactly once through the optional `upper-chest` bone, which sits between `chest` and `neck` (3d-lab `4e69c0f`).

| HumanoidBone | UAL1 joint | UBC/Outfits joint |
| --- | --- | --- |
| `root` | `root` | `root` |
| `hips` | `DEF-hips` | `pelvis` |
| `spine` | `DEF-spine.001` | `spine_01` |
| `chest` | `DEF-spine.002` | `spine_02` |
| `upper-chest` | `DEF-spine.003` | `spine_03` |
| `neck` | `DEF-neck` | `neck_01` |
| `head` | `DEF-head` | `Head` |
| `left-shoulder` / `right-shoulder` | `DEF-shoulder.L` / `.R` | `clavicle_l` / `_r` |
| `left-upper-arm` / `right-upper-arm` | `DEF-upper_arm.L` / `.R` | `upperarm_l` / `_r` |
| `left-lower-arm` / `right-lower-arm` | `DEF-forearm.L` / `.R` | `lowerarm_l` / `_r` |
| `left-hand` / `right-hand` | `DEF-hand.L` / `.R` | `hand_l` / `_r` |
| `left-upper-leg` / `right-upper-leg` | `DEF-thigh.L` / `.R` | `thigh_l` / `_r` |
| `left-lower-leg` / `right-lower-leg` | `DEF-shin.L` / `.R` | `calf_l` / `_r` |
| `left-foot` / `right-foot` | `DEF-foot.L` / `.R` | `foot_l` / `_r` |
| `left-toes` / `right-toes` | `DEF-toe.L` / `.R` | `ball_l` / `_r` |

Several joints are not mapped: the fingers and thumbs and the `*_leaf` joints. They keep their rest pose, so the hands stay open; a consumer closes a hand round a held item with the [grip poses](#grip-poses-285).

UAL2 uses the same 65-joint Unreal-style rig as UBC/Outfits. `RANGER_UBC_BONE_MAP` (23 ids) therefore binds each `HumanoidBone` id to the same joint name on both sides, for example `hips` → `pelvis` / `pelvis`. Its rest pose is close to the Ranger's but not identical. The retarget transfers rotation deltas from each rig's own rest, so the difference does not leak into the result.

## Retargeting

Asset-tooling implements no part of the retargeting. Processor `three-d-animation-retarget` (3d-lab `4e69c0f`, contract in 3d-lab `docs/contracts/animation-processing.md`) does all of it:

- It samples the source clip at each sample time.
- It transfers each mapped bone's local rotation delta onto the target's rest pose.
- It scales hips and root translation by the ratio of the reference heights.
- With `in-place`, it removes the model-space horizontal part of that translation and keeps the vertical bob.

The reference height of each rig is its hips joint's model-space height at rest, taken through every ancestor (`scene.extract.animation.gltf@1`): 0.9167 m for UAL1 `DEF-hips`, 0.9167 m for UAL2 `pelvis` and 0.9491 m for UBC `pelvis`. The sample grid is `start + i/30` up to the clip's last key. The last sample is always exactly the clip's last key, never past it, so both loop endpoints are sampled. Output keys are written as LINEAR glTF samplers on the skin's joint nodes.

## Clips

Clip names are the source names. Every clip is in place. These measurements come from the recorded build of the numbered release v2:

| Clip | Source | Use | Duration | Samples | Channels | Keys |
| --- | --- | --- | --- | --- | --- | --- |
| `Idle_Loop` | UAL1 | idle (v1) | 2.5 s | 76 | 46 | 3,496 |
| `Walk_Loop` | UAL1 | walk (v1) | 1.333 s | 41 | 46 | 1,886 |
| `Jog_Fwd_Loop` | UAL1 | run, jog gait (#260) | 0.933 s | 29 | 46 | 1,334 |
| `Sprint_Loop` | UAL1 | run, sprint gait (#260) | 0.667 s | 21 | 46 | 966 |
| `Sword_Idle` | UAL1 | sword idle (#113) | 1.667 s | 51 | 46 | 2,346 |
| `Sword_Attack` | UAL1 | melee attack (#260, #113) | 1.533 s | 47 | 46 | 2,162 |
| `Death01` | UAL1 | death (#260) | 2.4 s | 73 | 46 | 3,358 |
| `Idle_Shield_Loop` | UAL2 | shield guard (#113) | 2.5 s | 76 | 46 | 3,496 |

Across the 22 mapped bones, each clip has 22 rotation channels, 2 translation channels (hips and root) and 22 scale channels. v5 maps 23 bones, so each clip has 48 channels instead of 46, with the same samples: 3,648 keys for `Idle_Loop` and `Idle_Shield_Loop`, 1,968 for `Walk_Loop`, 1,392 for `Jog_Fwd_Loop`, 1,008 for `Sprint_Loop`, 2,448 for `Sword_Idle`, 2,256 for `Sword_Attack` and 3,504 for `Death01`. The scale channels appear because both libraries key scale on every mapped bone; for UAL1 the keyed scale stays within 4e-7 of 1. UAL1 also ships `Sword_Attack_RM`, a root-motion variant. The bundle takes the plain `Sword_Attack`, and `in-place` removes any remaining horizontal hips travel. `Death01` keeps its vertical drop, because in-place removes only horizontal motion.

## Conventions

The character keeps the Quaternius export's conventions; no transform is changed. The composed rest pose was checked against them:

- **Units and axes:** metres, +Y up.
- **Origin:** `root` is at the origin, and the feet are symmetric about x = 0. The ankles are at z = -0.09 and the balls of the feet at z = +0.06.
- **Facing:** +Z (the toes point to +Z) with the character's left at +X.
- **Height:** the pelvis is at 0.949 m and the head joint at 1.60 m.
- **Root motion:** every clip is in place. The pelvis's horizontal model-space position is constant over each clip; gameplay owns position and facing (mmorpg#39).

## Textures

The build runs every character GLB through [`scene.textures.resize.gltf@1`](gltf-texture-resize.md) with `RANGER_TEXTURE_POLICY`:

- the longest edge is at most 1024 px for `baseColor`, `normal` and `emissive`, and at most 512 px for `metallicRoughness` and `occlusion`;
- `default` is 1024 px;
- smaller images, such as the 256 px eye textures, are kept byte for byte.

**Normal maps at 512 px (#681).** `RANGER_TEXTURE_POLICY` resizes normal maps to 512 px (1024 px before): they were about 9.4 MB of the male figure's 14.3 MB of textures, and at the game camera a figure is a few hundred pixels tall.

**KTX2 (#517).** After the resize, the build encodes every texture to KTX2 (`KHR_texture_basisu`) before it exports the bundle, as every kit does ([kit-standard.md](kit-standard.md#textures)). Each slot gets the encoding the per-entry downloads always used (`textureEncoding` in [`pack-downloads.ts`](../scripts/pack-downloads.ts): UASTC normal maps, ETC1S sRGB colour, ETC1S linear data maps, power-of-two sizes with mipmaps), and `pack-downloads.ts` passes the bundle's KTX2 files through. The downloads therefore name the same `tex-<hash>.ktx2` files as before. Bundle texture memory fell from 283 MB to 71 MB (male) and from 91 MB to 23 MB (female). The tar shrank less, from 155 MB to 134 MB and from 67 MB to 62 MB: most of it is geometry, morph targets and clips. The [Ranger comparison](animation-viewer.md#ranger-comparison) decodes them with three.js's Basis transcoder.

The resize itself works on PNGs. Colour is averaged in linear light, ORM and roughness data as stored, and normal maps as renormalized vectors, and the PNGs are written at zlib level 9. Only image bytes change. The v3 character `.gltf` differs from v2 only in its `images` entries, the geometry and animation `.bin` is the same file, and the two equipment entries are byte-identical to v2.

From the recorded v3 build (the 13 images total 53,414,027 bytes before and 7,169,668 bytes after):

| Image | Slot | Before | After |
| --- | --- | --- | --- |
| `T_Ranger_Normal` | normal | 4096², 12,713,653 B | 1024², 962,296 B |
| `T_Ranger_BaseColor` | baseColor | 4096², 6,630,927 B | 1024², 871,737 B |
| `T_Ranger_ORM` | metallicRoughness | 4096², 10,792,085 B | 512², 249,136 B |
| `T_Regular_Male_Normal` | normal | 2048², 4,064,184 B | 1024², 915,837 B |
| `T_Regular_Male_Dark_BaseColor` | baseColor | 2048², 1,316,151 B | 1024², 473,503 B |
| `T_Regular_Male_Roughness` | metallicRoughness | 2048², 3,160,102 B | 512², 185,123 B |
| `T_Hair_1_BaseColor` | baseColor | 2048², 1,570,376 B | 1024², 651,218 B |
| `T_Hair_1_Normal.png` | normal | 2048², 4,326,126 B | 1024², 1,110,405 B |
| `T_Eye_Brown` | baseColor | 256², 35,958 B | unchanged |
| `T_Eye_Normal.png` | normal | 256², 15,099 B | unchanged |
| `T_Superhero_Male_Dark` | baseColor | 2048², 1,384,380 B | 1024², 499,951 B |
| `T_Superhero_Male_Normal` | normal | 2048², 4,252,937 B | 1024², 1,013,633 B |
| `T_Superhero_Male_Roughness` | metallicRoughness | 2048², 3,152,049 B | 512², 185,772 B |

**Visual parity:** the socket sheets (`examples/weapons/socket-sheets.py`, Blender 5.2.2 Cycles) were rendered for v2 and v3 at rest, `Idle_Loop` middle, `Walk_Loop` middle and `Sword_Attack` 50 %. The renders are deterministic: a fresh v2 render matched the published v2 `Sword_Attack` sheet exactly. The v2 to v3 differences, as mean and maximum absolute RGB difference on a 0–255 scale over the 1440 × 960 sheet, were:

| Pose | Mean | Max | Pixels differing by more than 16 |
| --- | --- | --- | --- |
| rest | 0.062 | 49 | 0.010 % |
| `Idle_Loop` middle | 0.130 | 39 | 0.042 % |
| `Walk_Loop` middle | 0.135 | 44 | 0.058 % |
| `Sword_Attack` 50 % | 0.094 | 49 | 0.010 % |

v6 adds these clips, also in place, with 48 channels each:

| Clip | Source | Use | Duration |
| --- | --- | --- | --- |
| `Jump_Start` | UAL1 | jump takeoff | 1.333 s |
| `Jump_Loop` | UAL1 | airborne / fall loop | 2.5 s |
| `Jump_Land` | UAL1 | landing | 1.267 s |
| `Crouch_Idle_Loop` | UAL1 | crouch idle | 2.933 s |
| `Crouch_Fwd_Loop` | UAL1 | crouch walk | 2 s |
| `Roll` | UAL1 | dodge roll, in-place source | 1.467 s |
| `Roll_RM` | UAL1 | dodge roll, root-motion source | 1.467 s |
| `ClimbUp_1m_RM` | UAL2 | climb up a 1 m ledge | 0.667 s |
| `Slide_Start` | UAL2 | slide entry | 0.833 s |
| `Slide_Loop` | UAL2 | slide loop | 2 s |
| `Slide_Exit` | UAL2 | slide exit | 0.5 s |

In-place retargeting removes the horizontal hips travel of the `_RM` sources and keeps vertical motion. `ClimbUp_1m_RM` therefore still rises about 1 m and the slide clips drop and raise the pelvis about 0.8 m. The source travel is recorded in [Clip motion](#clip-motion), so a consumer can move the gameplay body to match.

v7 adds these clips (UAL2 unless noted), also in place. The library `Sword_Regular_A` (`sword.light-strike`, 0.433 s) was replaced by an authored full-body clip in #737, and `Sword_Regular_B` (`sword.counter`, 0.533 s) and `Sword_Regular_C` (`sword.heavy-strike`, 2 s) in #738 ([combat-animation-standard.md](combat-animation-standard.md)); they keep their roles:

| Clip | `role` | Duration | Contact (`hand_r` unless noted) |
| --- | --- | --- | --- |
| `Sword_Regular_A_Rec` | `sword.light-strike.recovery` | 0.967 s | |
| `Sword_Regular_B_Rec` | `sword.counter.recovery` | 1.033 s | |
| `Sword_Regular_Combo` | `sword.light-chain` | 3 s | 1.55 s |
| `Sword_Block` | `shield.block-impact` | 1.233 s | |
| `Idle_Shield_Break` | `shield.block-break` | 1.067 s | |
| `Shield_OneShot` | `shield.bash.library` (`shield.bash` until #729) | 0.833 s | 0.083 s (`hand_l`) |
| `Hit_Chest`, `Hit_Head` (UAL1), `Hit_Knockback` | `hit.chest`, `hit.head`, `hit.knockback` | 0.333, 0.433, 0.833 s | |
| `Spell_Simple_Enter`, `_Idle_Loop`, `_Shoot`, `_Exit` (UAL1) | `cast.enter`, `cast.hold`, `cast.release`, `cast.exit` | 0.533, 2.1, 0.5, 0.433 s | 0.083 s (`_Shoot`) |

The v2 clips `Sword_Idle`, `Sword_Attack`, `Death01` and `Idle_Shield_Loop` get the roles `sword.ready`, `sword.strike` (contact 0.383 s), `death` and `shield.guard-hold`.

## Clip motion

From v6 the character entry carries a `humanoid-clips` attachment, schema `humanoid-clips-v1`. It is canonical JSON with `units: "m"`, `up: "+Y"`, `facing: "+Z"` and one entry per clip, in bundle order:

- `name`, and `source`: the library's catalog id, the source clip name and the sha256 of the extracted source animation (`lineage.json` lists the same AssetRef);
- `durationSeconds`, `loop` (the source name ends in `_Loop`), `interpolation: "LINEAR"` and `rootMotion: "in-place"`;
- `sourceRootDisplacement` `{x, y, z}`: the source hips' model-space travel from the first to the last key, scaled by the hips reference-height ratio (0.9491 / 0.9167). `x` and `z` were removed from the clip; `y` is still in it;
- from v7, `role` for the combat clips, and for strikes `contact` `{joint, seconds, speedMetersPerSecond}`: the midpoint of the sample interval in which that joint moves fastest in model space. This is a presentation landmark. It never times gameplay, and the consumer owns windup, active and recovery phases;
- `sourceRootSpeedMetersPerSecond` for the authored travelling clips (strafes, walk start and stop): the travel the in-place clip stands for (its `sourceRootDisplacement` `x` and `z`) over its duration;
- `groundSpeedMetersPerSecond`, only for the gaits in `RANGER_GAITS`: `Walk_Loop`, `Jog_Fwd_Loop`, `Sprint_Loop`, `Crouch_Fwd_Loop`, `Wade_Fwd_Loop`, and the backward `Jog_Bwd_Loop` and `Walk_Bwd_Loop`, whose planted foot moves forwards and whose speed is reported positive. It is the speed at which the ground goes by under the planted feet ([`src/foot-contacts.ts`](../src/foot-contacts.ts)), which is the body speed at which they do not slide. Until #1493 it was a median over the whole cycle, which counted a run's flight and so was far too low for the jog and the sprint. The build measures the runs that were authored at a speed the same way and fails when their feet disagree with it by more than 3 %. The source gaits are themselves in place, so this is the only speed they define.

Ground speeds: 1.13 m/s (walk), 6.08 m/s (jog), 9.24 m/s (sprint) and 0.75 m/s (crouch walk). Root displacement: `Roll_RM` z 5.2693 m, `ClimbUp_1m_RM` y 1.0353 m and z 1.7356 m, `Jump_Start` y 0.358 m, `Slide_Start` y −0.8079 m and `Slide_Exit` y +0.8079 m. These are measurements, not a gameplay contract: the consumer owns movement speed and collision.

The largest differences are in the hand close-ups, where fine texture detail is lost.

**Normal maps:** each resized normal map keeps the sign of its mean X and Y components, which rules out a flipped green channel. The mean vector length is 1.000, so the maps are not washed out. The mean angle to a plain box downscale of the source is 0.18–0.34°.

## Bundle and consumer pinning

The entries are listed under [Contents](#contents). The character's `default.gltf` has one geometry/animation `.bin` and its PNG textures as hash-addressed resources. Items are unskinned and unanimated except the bow. A consumer parents an item's scene root under the socket joint with the socket's TRS ([humanoid-sockets.md](humanoid-sockets.md)). `manifest.json` records each embedded GLB's AssetRef as `source`, and `lineage.json` from the build links every entry back to the canonical members.

A consumer downloads `humanoid.ranger.male.tar` from the rolling `humanoid-ranger-male` release (Decision 7.1.5). It checks the tar against the release's `export.ref.json` with `bun scripts/pack-asset-bundle.ts --verify humanoid.ranger.male.tar --ref export.ref.json` (or `verifyAssetBundle` after extracting). It loads:

- the character with `readAssetBundleGltf(dir, manifest, "humanoid.ranger.male", "<variant>")`;
- the items the same way;
- the attachments with `readAssetBundleAttachment(dir, manifest, "humanoid.ranger.male", "default", "<name>")`.

A consumer that needs a fixed input keeps its own copy of the tar. Adopting a newer rolling build is a deliberate consumer change. The numbered releases remain for consumers that still pin them: mmorpg (v7), arpg (v1, v4) and 3d-lab (v8).

## Tests

- `bun test test/gltf-animation-operations.test.ts` uses hand-authored skinned fixtures. It covers the rig, the hips reference height through a non-joint armature, clip extraction on joint indices, skipping a non-joint channel, an extract → embed → extract round trip, and the rejection of existing or duplicate clip names and of out-of-range nodes.
- `bun test test/animation-retarget-operations.test.ts` runs a fixture adapter. It covers the name → index binding conversion, the `sampleRate` grid, output and observation checks, and parameter failures.
- `bun scripts/check-processor-contract.ts <checkout> <commit> moritzbrantner/3d-lab examples/asset-tooling-animation-adapter/Cargo.toml animation.retarget` runs the pinned processor on two tiny rigs, twice, including an `upper-chest` bend that must land on the target's `upper-chest` joint. This is also the hosted stability matrix entry.
- `bun test test/gltf-texture-resize-operations.test.ts` covers the texture operation ([gltf-texture-resize.md](gltf-texture-resize.md#tests)).
- `test/humanoid-ranger.test.ts` always checks the clip list, the authored clips, the combat and hit roles, the bone maps (each spine joint mapped once, UAL2 binding the same targets), the equipment, figures, appearance and `RANGER_TEXTURE_POLICY`. It also runs the whole recipe and checks the bundle structurally:
  - every clip name in order, each with a positive duration;
  - in place: the pelvis's horizontal model-space drift, with root and pelvis keys composed, is at most 1 cm;
  - retargeted library clips animate only mapped joints; every clip has LINEAR samplers and rotates `spine_02`;
  - the weapon entries are unskinned, unanimated and have a `grip` node, and the bow is skinned to `grip` and `nock`;
  - the variants and armour entries are present;
  - the `humanoid-sockets` attachment matches the committed descriptor byte for byte and validates against the 65 joints;
  - the `humanoid-clips` attachment lists every clip in order with its source animation sha256, loop flag and in-place root motion; the gait speeds increase from crouch walk to sprint, and `Roll_RM` and `ClimbUp_1m_RM` record their removed travel;
  - the 13 character textures fit their slot limits, none is upscaled, the image bytes shrink at least fourfold, and the equipment has no images;
  - every variant in `humanoid-appearance.face.variants` carries the eight face morph targets on the head, eyes and eyebrows, and no character `lod1`/`lod2` variant is shipped.
- `test/male-variety.test.ts` checks the age, build, height, tone, hairstyle and beard tables against the Blender recipes, the descriptor sections and the transfer that appends the variety targets after the face targets.
- `test/blender/recipes/face-variants.test.ts` checks the option table against the Blender recipe and the morph-target transfer. With `BLENDER_TESTS=1`, `ASSET_TOOLING_BLENDER` and hydrated LFS, it authors the keys on the real male and female head parts, checks that every key visibly moves the head and leaves the cranium, ears and neck still, and composes the result onto the outfit with the targets intact.

  The full run skips unless the Git LFS payloads are hydrated, `ASSET_TOOLING_PROCESSOR_CHECKOUT_3DLAB` names the pinned checkout and `ASSET_TOOLING_BLENDER` names a Blender.

## Visual check of the v2 clips

The socket sheets were rendered with the sword in `hand_r.weapon` and the shield in `hand_l.shield` at `Jog_Fwd_Loop` and `Sprint_Loop` (a quarter and the middle), `Sword_Idle` (the middle), `Sword_Attack` (30, 50 and 70 %), `Death01` (the middle and the end) and `Idle_Shield_Loop` (the middle). They show no inverted or twisted limbs and no root drift: the pelvis keeps its horizontal position in every clip. The gaits run in place, so the feet slide backwards by design; gameplay moves the character. Known limits:

- **Hands:** the fingers keep their open rest pose (#115), so the sword lies across an open hand in every clip. Since #285 the [grip poses](#grip-poses-285) close the hand.
- **Sword angle (bundle-v2 sockets, fixed in v4):** the `hand_r.weapon` socket was authored for a hanging arm. In `Sword_Idle` the blade points sideways at hip height rather than forward, and in `Sword_Attack` it follows the extended arm.
- **Shield guard (bundle-v2 sockets, fixed in v4):** `hand_l.shield` aligns the shield's vertical axis with the forearm. In `Idle_Shield_Loop` the forearm is held across the body, so the shield sits on its side with the point toward the character's left instead of down.
- **Death:** at the end of `Death01` the character lies on its back with the pelvis joint 6.5 cm above the ground, and the right hand's fingertip joints sink up to 9 cm below it. See [Death01 ground penetration](#death01-ground-penetration) for the cause, fixed in v5.

## Visual check of the v4 sockets

The socket sheets (`examples/weapons/socket-sheets.py`, Blender 5.2.2 Cycles) were rendered from the v4 bundle, with the sword in `hand_r.weapon` and the shield in `hand_l.shield`, at these poses:

- rest;
- the middle of `Idle_Loop`;
- a quarter and the middle of `Walk_Loop`;
- `Sword_Idle` 50 %;
- `Sword_Attack` 30, 50 and 70 %;
- `Idle_Shield_Loop` 50 %;
- the end of `Death01`.

Directions below are the character's own.

| Pose | Finding |
| --- | --- |
| rest (T-pose) | The grip lies under the open palm along the knuckle line, and the blade runs past the thumb. The shield hangs under the left forearm, face down. |
| `Idle_Loop` middle | The sword points forward from the hanging right hand, slightly raised and clear of the leg. The shield stands on the outside of the left arm, face out, its top tilted forward and its point down and back. |
| `Walk_Loop` quarter and middle | The same as `Idle_Loop`. The shield is close to upright on the outside of the arm. Nothing clips. |
| `Sword_Idle` 50 % | The stance turns about 40° to the right, with the sword hand low beside the right hip. The blade points forward along the stance, slightly to the right, and about 24° up. Seen from the world front, it still reads as pointing out to the right, because the whole stance is turned. With the bundle-v2 socket it was level and pointed straight to the right. |
| `Sword_Attack` 30 % and 50 % | The lunge to the left extends the arm, and the blade continues the arm's line: a level thrust in the strike direction. The shield is held back on the left with its face outward. |
| `Sword_Attack` 70 % | In the recovery, the blade is raised forward and up from the right hand. |
| `Death01` end | The sword and shield lie flat beside the body and partly below the ground, like the right hand ([below](#death01-ground-penetration)). |
| `Idle_Shield_Loop` 50 % | The shield stands upright in front of the chest with its face forward and its point down. Its top edge is at chin height. The sword hangs from the right hand, pointing forward and down. |

The sheets show no gross clipping. Known limits:

- The fingers are open (#115; the [grip poses](#grip-poses-285) close them since #285).
- The shield's forearm strap floats behind the board beside the wrist ([humanoid-sockets.md](humanoid-sockets.md#ranger-sockets)).
- The hanging-arm poses tilt the shield forward.
- The `Sword_Idle` stance itself is turned, and with it the guard.

## Visual check of v5

The socket sheets were rendered from the v5 bundle with the same setup as for v4, at `Sword_Idle` 50 %, `Sword_Attack` 50 %, the end of `Death01`, `Idle_Shield_Loop` 50 % and the middle of `Walk_Loop`, and compared with the v4 sheets. The legs, the pelvis and the in-place behaviour are unchanged. The chest now follows the source's middle spine bend, so the upper body changes as follows:

| Pose | Change from v4 |
| --- | --- |
| `Walk_Loop` middle | No visible change. |
| `Sword_Idle` 50 % | The upper body leans further forward and the head is lower. The blade is close to level instead of raised about 24°. The shield hangs lower in front of the left hip. |
| `Sword_Attack` 50 % | The torso is hunched forward over the lunge, with the head down. The thrust now points forward and down instead of level. The shield is raised high on the left, with its rim beside the hood. |
| `Idle_Shield_Loop` 50 % | The head is tilted further down, and the shield's top edge is at eye height instead of chin height. The sword points further down. |
| `Death01` end | The body lies the same way, but the shoulders and head are higher and both hands lie on the ground instead of below it. The sword and shield lie flat beside the body. The sheets have no ground plane, so whether their edges touch it cannot be read from them. |

The sheets show no inverted or twisted limbs and no gross clipping. The known limits of v4 (open fingers, the floating shield strap, the turned `Sword_Idle` stance) still apply.

## Death01 ground penetration

At the end of `Death01`, the right fingertip joints of the v2–v4 bundles are 8.7 cm below the ground. UAL1's own fingers are about 2 cm above it. The cause is not the retarget's height handling:

- **Hips height:** the pelvis lies 6.5 cm above the ground, which is UAL1's 6.3 cm scaled by 0.9491 / 0.9167.
- **Root translation:** in-place removes only the horizontal part.
- **Limb length:** the Ranger's upper arm (0.251 m) and forearm (0.240 m) are shorter than UAL1's (0.274 m and 0.273 m), not longer.

The cause is the bone map. UAL1 has three spine joints (`DEF-spine.001`, `.002` and `.003`). The 22-bone `HumanoidBone` vocabulary of 3d-lab `86e5fe1` had only `spine` and `chest`, and v1–v4 bind these to `spine_01` and `spine_03`. The local rotation of `DEF-spine.002` is therefore dropped, and the Ranger's `spine_02` keeps its rest pose. The chest's world orientation is off by the bend of `DEF-spine.002`. At the end of `Death01` that bend is 6.0°, and the arm hangs from the chest.

**Fix (v5, [#268](https://github.com/moritzbrantner/asset-tooling/issues/268)):** 3d-lab `4e69c0f` adds the optional `upper-chest` bone, and v5 maps all three spine joints ([Bone map](#bone-map)). IK would not have fixed this, and a fold of `DEF-spine.002` into `DEF-spine.003` before the retarget would have put animation semantics into asset-tooling.

The chest error is the angle between the world-frame rotation deltas from rest, W(t) · W(rest)⁻¹, of the Ranger's `spine_03` and the source's `DEF-spine.003` (for `Idle_Shield_Loop`, UAL2's `spine_03`). It is measured at 11 evenly spaced samples per clip, from the start to the last key:

| Clip | Maximum chest error, v4 | Maximum chest error, v5 |
| --- | --- | --- |
| `Idle_Loop` | 5.9° | 0.5° |
| `Walk_Loop` | 5.2° | 0.7° |
| `Jog_Fwd_Loop` | 16.1° | 5.5° |
| `Sprint_Loop` | 11.8° | 4.2° |
| `Sword_Idle` | 20.4° | 1.9° |
| `Sword_Attack` | 29.8° | 11.3° |
| `Death01` | 14.4° | 1.8° |
| `Idle_Shield_Loop` | 12.9° | 2.2° |

At the end of `Death01` in v5, the lowest right fingertip joint (`ring_04_leaf_r`) is 0.9 cm above the ground (v4: `middle_04_leaf_r`, 8.7 cm below). The right shoulder (`upperarm_r`) is at 6.2 cm (v4: 2.3 cm), the wrists (`hand_r`, `hand_l`) at 3.6 and 2.6 cm (v4: −4.1 and −2.8 cm), and the lowest left fingertip at 0.2 cm (v4: −7.3 cm). The pelvis stays at 6.5 cm.

**Remaining error:** in v5, the pelvis, `spine_01` and `spine_02` follow the source within 1.6°. The rest of the error appears at `spine_03`. In `Sword_Attack`, `DEF-spine.003` twists up to 75° from its rest, and the rest orientations of `spine_03` and `DEF-spine.003` differ by 11.1° in world space. The processor transfers each bone's local rotation delta onto the target's rest, so a large twist of a joint whose rest axes differ from the source's is applied about slightly different world axes. That is a property of `three-d-animation-humanoid-retarget-v1` in 3d-lab, not of the bone map.

## Not covered here

These remain open on #110 and its consumers:

- the #111 viewer snapshot set at rest, idle and walk. The v2 clips were checked with the Blender socket sheets instead (`examples/weapons/socket-sheets.py --poses=…`), with the findings below;
- the source-versus-runtime pose comparisons;
- the consumer smoke tests in mmorpg#210 and arpg;
- publishing the GitHub Release.


## Body proportions (#588)

Both rolling figures (`humanoid-ranger-male`, `humanoid-ranger-female`) author real local shape targets on their existing
CC0 Quaternius geometry. The female figure uses the existing female body and its fitted Ranger, Tanner and knight outfits;
it is available for a consumer to adopt as a player base. The recipe does not select a game's player catalog.

The `humanoid-appearance` descriptor's `physique.controls` maps a normalized 0–1 control to its `lower` and `upper`
target names, with neutral `default: 0.5`. At neutral both weights are zero. Below neutral set only the lower target
weight to `(0.5 - value) * 2`; above neutral set only the upper target to `(value - 0.5) * 2`.

| Control | Lower target | Upper target | Bases |
| --- | --- | --- | --- |
| Frame | `frame.narrow` | `frame.broad` | Both |
| Muscularity | `muscularity.soft` | `muscularity.defined` | Both |
| Shoulder width | `shoulders.narrow` | `shoulders.broad` | Both |
| Waist width | `waist.narrow` | `waist.wide` | Both |
| Hip width | `hips.narrow` | `hips.wide` | Both |
| Glute fullness | `glutes.small` | `glutes.full` | Both |
| Jaw projection | `jaw.receding` | `jaw.projected` | Both |
| Bust fullness | `bust.small` | `bust.full` | Female |

Body fat retains `build.lean` / `build.heavy`; jaw width retains the existing `face.narrow` / `face.broad` choices.
Height retains the existing 0.91–1.09 uniform root scale. The new controls deform localized geometry instead of
scaling the whole character. Jaw projection fades before the neck seam, cranium, ears and eyes. Frame and muscle
volume follow the existing rig axes; shoulder width fades before the hands. Bust, waist, hip and glute fields
change the corresponding torso regions. Fitted cloth samples the same anatomical fields with its existing skin
weights, even when its covered base region is hidden; static plates and hair borrow the nearest skinned body or garment weights.
The same targets are transferred onto every declared outfit, its plates and hair. Covered-body masks stay in effect.

The female descriptor includes Slender, Athletic, Curvy, Voluptuous and Fuller figured mixtures under
`physique.presets`. They combine the real targets continuously and retain the existing independent face options.
The existing semi-realistic illustrated female source supplies the neutral silhouette. Female age/skin overlay
and male beard catalogs are not advertised by this extension.

Only morph position/normal deltas transfer back from Blender. Skeletons, inverse bind matrices, original geometry,
UVs, clip data, sockets and existing item LOD selection remain on the original asset path. Characters continue to
ship full detail only. Resolve the look when loading/editing; game authority and collision do not consume these keys.
Both existing rolling-release jobs rebuild from this shared recipe after merge; no numbered release is introduced.

The focused real-source Blender test in `test/blender/recipes/face-variants.test.ts` checks visible bounded paired
endpoints, zero neutral weights, garment target presence and unchanged skeleton/bind matrices on both figures.
Live Blender inspection is supplementary art evidence; it does not establish published game-camera acceptance or
owner approval. Consumers still inspect the actual replacement at their gameplay camera when adopting it.


### Female knight fit (#630)

The female rolling release adds `outfit.knight` and `outfit.knight.skin.light`, with the rigid
`armor.knight` entry. It reuses the existing knight recipe and CC0 Female_Peasant geometry on the female
Ranger rig: breastplate, shoulder and arm plates, gauntlets, cuisses, greaves and sabatons,
plus the skinned faction-colour tabard. The recipe selects the female fitting landmarks from the
declared target mesh names; there is no consumer-side fit transform or second deformation path.

The existing `physique.variants` and `physique.entries` lists declare the new outfit and plates.
All female paired physique targets (including bust), build keys and the existing face keys follow
the same descriptor and morph transfer as the other female outfits. The knight outfit declares
`physiqueFit: { mode: "bounded-exterior", bodyMorphScale: 0.35, headMorphScale: 1 }`: all its
non-head garment and plate deltas use 35% of the body field, while the head and eyebrows retain
the full response. This prevents the observed pinching/bunching when additive fields all reach
their lower/upper limits; it keeps the armor exterior and exposed under-clothes continuously
responsive, with a deliberately smaller silhouette range than the Ranger/tunic base. Per-piece sockets and coverage
lists retain the existing format; no covered region is removed unless a piece declares it in `hides`.
The original female skeleton, inverse binds and shared clips remain the bundle's authority.
Characters and armor retain their existing full-detail path; equipment keeps its established LODs.

The male bascinet is omitted: its cheek rim did not fit the female head at the full combined
face/build limits. No female helmet or headwear capability is claimed.

This is one representative armor outfit, not a female class wardrobe (the Tinker's class outfit, #775, is the only one she wears). Separate female
headwear, age overlays and the other class outfits remain unavailable. CI republishes the existing
`humanoid-ranger-female` rolling release after merge. Game-camera adoption remains the consumer's
acceptance; the live Blender fit review is supplementary and does not claim consumer or owner approval.
