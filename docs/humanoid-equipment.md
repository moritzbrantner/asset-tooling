# Humanoid equipment kit

The humanoid equipment kit (#517) ships the items the Ranger figures hold or wear. Each item is built once and published as the rolling `humanoid-equipment` release. Before this kit, each figure's bundle carried its own copies: 22 items in the male bundle and 19 in the female one, byte-identical between the two.

## Contents

The entries keep the keys they had in the [Ranger bundles](humanoid-ranger.md#contents). A consumer that reads them by key and variant only changes where it downloads them from.

- **Weapons** ([weapon recipes](weapon-recipes.md)):
  - `equipment.sword.arming` and `equipment.shield.heater`;
  - the class set: `equipment.dagger.blackened`, `equipment.staff.bone`, `equipment.staff.gilded` and `equipment.staff.gnarled`;
  - the class starter props: `equipment.staff.crystal`, `equipment.book.tome` and `equipment.mace.flanged`.
- **Throwables (#467):** `equipment.throwing-knife`, `equipment.venom-flask` and `equipment.blasting-bomb`, each with `lod1` and `lod2` variants.
- **Archery** ([archery](weapon-recipes.md#archery)): `equipment.bow.long` and the Fenwarden's Bow `equipment.bow.fenwarden` (a `bow.recurve`, #760), both skinned to `grip` and `nock`, `equipment.arrow`, `equipment.quiver.back` and `equipment.crossbow`.
- **Headwear (#336, fitted to the male head):** `equipment.cap.ranger`, `equipment.helm.ironcrest` and `equipment.hat.straw`.
- **Held items ([#661](https://github.com/moritzbrantner/asset-tooling/issues/661)):** weapon variety and the hand tools residents carry, below, and the Tinker's flask, pot bomb and spring trap with their states ([#775](#the-tinkers-devices-775)).
- **More silhouettes ([#857](#more-silhouettes-and-material-looks-857)):** 31 more weapon, focus, shield and work-tool shapes, each with strike frames and a `humanoid-item-looks` attachment of material looks.
- **Textured ([#969](#textured-weapons-arrow-and-tome-969)):** the class two-handers `equipment.sword.great`, `equipment.axe.great`, `equipment.hammer.great` and `equipment.warhammer.maul`, `equipment.spear.leaf`, `equipment.arrow` and `equipment.book.tome` are rebuilt with painted textures and a LOD chain, in place of their factor-only builds.
- **Baked hand tools ([#1300](#the-residents-hand-tools-1300)):** the eleven tools residents carry, `equipment.tool.basket`, `broom`, `bucket`, `fishing-rod`, `hammer`, `hoe`, `lantern`, `pitchfork`, `tankard`, `walking-stick` and `wood-axe`, as simple meshes with maps baked from detailed sources and a LOD chain.

### Held items

[`adapters/blender/held_items.py`](../adapters/blender/held_items.py) builds 61 fixed-design items on the weapon recipes' grip contract ([weapon-recipes.md](weapon-recipes.md)), with the weapon recipes' material names and colours; only the hunter's spear's `wood.ash` is its own (#760). Each item's first role is one the Ranger sockets already accept, which names its socket; a second role (`two-hand-weapon`, `spear`, `tool`, `carried`) only describes it. Two-handed pieces declare a `grip.offhand` frame (identity rotation) for the other hand's IK target.

- **One-handed (`hand_r.weapon`):** the business end runs along +Y, edges and striking faces along +X, flats ±Z, as for the arming sword. The lantern, bucket and basket hang from the fist along +X with their bail along Y; the tankard's body sits on the +X side of its handle.
- **Staff (`hand_r.staff`):** the shaft runs along +Y through the grip with its foot 0.8 m below (0.85 m for the walking stick), so it stands beside the leg in the idle. The shovel's, broom's and scythe's working ends are at the foot.
- **Shield and book (`hand_l.shield`):** as the heater shield and the tome.
- **Carried loads (`chest.carry`, role `load`, [#735](https://github.com/moritzbrantner/asset-tooling/issues/735)):** the origin is the middle of the load's face against the chest, +Y up and +Z out of the chest ([humanoid-sockets.md](humanoid-sockets.md)). `Carry_Idle_Loop` and `Carry_Walk_Loop` put the palms on the load's sides at (±0.18, −0.08, 0.12), so each load is 0.36 m wide there and only flares above the forearms (hay, basket rim) or runs out from the chest (firewood).
- **Handedness ([#679](https://github.com/moritzbrantner/asset-tooling/issues/679), [#687](https://github.com/moritzbrantner/asset-tooling/issues/687)):** hang the lantern, bucket, basket and tankard (role `carried`) from `hand_r.carry` or `hand_l.carry`, with the `Grip_Weapon_R` or `Grip_Weapon_L` grip. The Ranger's `hand_l.weapon` socket, the mirror of `hand_r.weapon`, turns an item 180° about its +Y axis, so item +X points down in the right hand but up in the left: a symmetric blade looks the same in either hand, but a hanging item rises above the left fist. `hand_l.carry` keeps +X down and flips ±Z instead, the true mirror for these items, which are symmetric about their XY plane; `hand_r.carry` is `hand_r.weapon`'s frame. `hand_l.weapon` and the clips are unchanged (the off-hand dagger and the crossbow crank use it).

The [review renders](../review/humanoid-equipment/) show the items on the Ranger in its idle clips, composed by the socket contract (`jointWorld × socket × inverse(grip)`): swords, axes and the maul in `Sword_Idle` beside the arming sword they follow, the staff-socket tools in `Idle_Loop` beside the gnarled staff, and the hand tools close up. The grips sit in the fist and the sizes read true against the Ranger; the left-hand hanging items are the one problem.

| Key | Socket | Length (m) | Triangles | Notes |
| --- | --- | --- | --- | --- |
| `equipment.sword.footman` | `hand_r.weapon` | 0.90 | 126 | Straight 0.72 m blade, bar guard, ball pommel. |
| `equipment.sword.falchion` | `hand_r.weapon` | 0.78 | 126 | Single-edged blade widening and curving toward the tip. |
| `equipment.sword.longsword` | `hand_r.weapon` | 1.27 | 126 | 0.95 m blade, long grip, wheel pommel; `grip.offhand` at y −0.13. |
| `equipment.sword.bastard` | `hand_r.weapon` | 1.11 | 126 | Hand-and-a-half; `grip.offhand` at y −0.10. |
| `equipment.dagger.plain` | `hand_r.weapon` | 0.38 | 126 | 0.24 m blade, small guard. |
| `equipment.dagger.seax` | `hand_r.weapon` | 0.43 | 126 | Single-edged, dark wood grip, brass fittings. |
| `equipment.axe.battle` | `hand_r.weapon` | 0.78 | 98 | Broad crescent head toward +X. |
| `equipment.axe.bearded` | `hand_r.weapon` | 0.74 | 88 | Bearded head, dark haft. |
| `equipment.axe.hand` | `hand_r.weapon` | 0.42 | 64 | Small hatchet. |
| `equipment.mace.studded` | `hand_r.weapon` | 0.64 | 136 | Iron ball head with six studs. |
| `equipment.mace.morningstar` | `hand_r.weapon` | 0.72 | 166 | Spiked ball head. |
| `equipment.warhammer.horseman` | `hand_r.weapon` | 0.78 | 76 | Hammer face to +X, back spike, top spike. |
| `equipment.warhammer.maul` | `hand_r.weapon` | 1.05 | 76 | Heavy block head; `grip.offhand` at y −0.22. Rebuilt textured with levels by #969 (below). |
| `equipment.spear.leaf` | `hand_r.staff` | 2.29 | 96 | Leaf head at the top, iron butt cap; `grip.offhand` at y 0.45. Rebuilt textured with levels by #969 (below). |
| `equipment.spear.boar` | `hand_r.staff` | 2.26 | 98 | Broad head with lugs; `grip.offhand` at y 0.45. |
| `equipment.staff.quarter` | `hand_r.staff` | 1.80 | 96 | Iron-shod quarterstaff with a leather grip band. |
| `equipment.staff.crook` | `hand_r.staff` | 1.63 | 160 | Shepherd's crook. |
| `equipment.shield.round` | `hand_l.shield` | 0.61 | 286 | 0.6 m round plank shield, red face, iron rim and boss. |
| `equipment.shield.buckler` | `hand_l.shield` | 0.35 | 174 | Domed steel buckler with a brass rim. |
| `equipment.shield.kite` | `hand_l.shield` | 0.94 | 128 | Blue kite shield with a red cross. |
| `equipment.tool.lantern` | `hand_r.carry` | 0.33 | 132 | Horn lantern: iron tray, hipped roof and barred frames over glowing horn panes. Textured with levels by #1300 (below). |
| `equipment.tool.torch` | `hand_r.weapon` | 0.74 | 98 | Wrapped head with a glowing `ember` flame. |
| `equipment.tool.pitchfork` | `hand_r.staff` | 2.04 | 164 | Three tines up from a curved shoulder, riveted ferrule; `grip.offhand` at y 0.5. Textured with levels by #1300 (below). |
| `equipment.tool.hoe` | `hand_r.staff` | 1.54 | 116 | Forged blade at the top toward +Z on a swan neck; `grip.offhand` at y 0.5. Textured with levels by #1300 (below). |
| `equipment.tool.shovel` | `hand_r.staff` | 1.32 | 112 | Blade at the foot, D-handle on top; `grip.offhand` at y 0.47. |
| `equipment.tool.fishing-rod` | `hand_r.staff` | 2.62 | 154 | Cork butt with a brass winder, tapered rod with red whippings, line and float; butt 0.32 m below the grip. Textured with levels by #1300 (below). |
| `equipment.tool.wood-axe` | `hand_r.weapon` | 0.78 | 132 | Wedge-shaped forged head, ground bit; `grip.offhand` at y −0.12. Textured with levels by #1300 (below). |
| `equipment.tool.hammer` | `hand_r.weapon` | 0.39 | 120 | Cross-peen, face toward +X. Textured with levels by #1300 (below). |
| `equipment.tool.bucket` | `hand_r.carry` | 0.43 | 248 | Coopered staves, two iron hoops, an iron bail with a wooden grip; open and empty. Textured with levels by #1300 (below). |
| `equipment.tool.basket` | `hand_r.carry` | 0.37 | 372 | Woven willow under a twisted hoop handle, four apples on a cloth. Textured with levels by #1300 (below). |
| `equipment.tool.tankard` | `hand_r.carry` | 0.14 | 136 | Coopered staves, two brass bands, bent-wood handle; empty. Textured with levels by #1300 (below). |
| `equipment.book.ledger` | `hand_l.shield` | 0.22 | 60 | 0.16 × 0.22 m leather book with a brass clasp. |
| `equipment.tool.broom` | `hand_r.staff` | 1.45 | 114 | Besom of twigs bound with twine at the foot; `grip.offhand` at y 0.45. Textured with levels by #1300 (below). |
| `equipment.tool.walking-stick` | `hand_r.staff` | 1.09 | 92 | Blackthorn with trimmed knots, a burr handle and an iron ferrule. Textured with levels by #1300 (below). |
| `equipment.tool.pickaxe` | `hand_r.weapon` | 0.80 | 100 | Two-sided iron pick head, points curving toward the hand; `grip.offhand` at y −0.12. |
| `equipment.tool.sickle` | `hand_r.weapon` | 0.27 | 110 | Crescent blade over the top toward +X, edge inside; wooden handle. |
| `equipment.tool.skinning-knife` | `hand_r.weapon` | 0.25 | 112 | Short blade curving toward +X, antler (`bone`) handle. |
| `equipment.tool.hand-saw` | `hand_r.weapon` | 0.57 | 120 | Open pistol handle; tapering blade with its teeth along +X. |
| `equipment.tool.mallet` | `hand_r.weapon` | 0.48 | 80 | Wooden carpenter's mallet, end-grain faces toward ±X. |
| `equipment.tool.rake` | `hand_r.staff` | 1.79 | 110 | Hay rake, nine wooden teeth toward +Z; `grip.offhand` at y 0.5. |
| `equipment.tool.scythe` | `hand_r.staff` | 1.53 | 152 | Snath with two nibs toward +Z, long blade at the foot along +X; `grip.offhand` on the upper nib (0, 0.55, 0.07). |
| `equipment.sword.great` | `hand_r.weapon` | 1.60 | 178 | Zweihänder: 0.92 m blade, upswept guard, leather-wrapped ricasso with parrying lugs; `grip.offhand` at y −0.22. Rebuilt textured with levels by #969 (below). |
| `equipment.axe.great` | `hand_r.weapon` | 1.46 | 142 | Long-hafted bearded great axe, wide head toward +X, back and top spikes; `grip.offhand` at y −0.22. Rebuilt textured with levels by #969 (below). |
| `equipment.hammer.great` | `hand_r.weapon` | 1.56 | 166 | Lucerne hammer: four-pronged face toward +X, fluke behind, top spike; `grip.offhand` at y −0.22. Rebuilt textured with levels by #969 (below). |
| `equipment.polearm.halberd` | `hand_r.staff` | 2.24 | 178 | Axe blade toward +X, back hook, top spike, langets; `grip.offhand` at y 0.45. |
| `equipment.polearm.glaive` | `hand_r.staff` | 2.15 | 126 | Single-edged blade curving toward its +X edge, back spur, dark haft; `grip.offhand` at y 0.45. |
| `equipment.spear.pike` | `hand_r.staff` | 2.87 | 120 | Tapering ash shaft, small leaf head on long langets; `grip.offhand` at y 0.45. |
| `equipment.load.crate` | `chest.carry` | 0.36 | 540 | Slatted crate, 0.36 × 0.26 × 0.26 m like the clips' reference crate, dark corner posts, seven apples heaped above the rim. |
| `equipment.load.sack` | `chest.carry` | 0.46 | 254 | Slumped burlap grain sack, 0.46 m tall, gathered and tied at the neck with a tuft above the cord. |
| `equipment.load.firewood` | `chest.carry` | 0.51 | 208 | Nine split and round logs, ends out from the chest with pale end grain, tied with two ropes. |
| `equipment.load.hay` | `chest.carry` | 0.69 | 316 | Armful of hay: a ragged 0.57 m bulge above the forearms with tufts of stalks fanning out. |
| `equipment.load.basket-large` | `chest.carry` | 0.53 | 764 | Oval wicker harvest basket, 0.45 m at the rim, two loop handles, apples and turnips. |
| `equipment.load.water-jug` | `chest.carry` | 0.43 | 362 | Big clay jug: round belly, two pale slip bands, stoppered neck, strap handle on the far side. |
| `equipment.sword.garricks-cleaver` | `hand_r.weapon` | 0.79 | 354 | Garrick's Cleaver (#760): Garrick Redbrand's broad falchion, a straight iron-shod back, two notches in the edge, a clipped point, a red-wrapped grip under a short heavy guard. |
| `equipment.spear.hollowpine-hunter` | `hand_r.staff` | 2.47 | 546 | Hollowpine Hunter's Spear (#760): pale ash shaft, broad leaf blade over two bound boar tusks, feather tufts on leather thongs; `grip.offhand` at y 0.45. |
| `equipment.mace.millbrook-smith` | `hand_r.weapon` | 0.75 | 450 | Millbrook Smith's Mace (#760): seven stepped steel flanges on an iron core with a short finial, a brass plate struck with the smithy's anvil mark, a haft leather-wrapped from pommel to collar. |
| `equipment.shield.redbrand` | `hand_l.shield` | 0.59 | 624 | Redbrand shield (#773): a battered round plank shield, its outline nicked and its iron rim broken at the two deepest nicks, dark plank seams and iron nails, a raised iron boss on a red ring under the red brand (a bar over a downward chevron). |
| `equipment.tool.signal-horn` | `hand_r.weapon` | 0.47 | 378 | Redbrand signal horn (#773): a curved ox horn, dark at the narrow end and pale toward the bell, with a brass mouthpiece 0.088 m up +Y from the grip (frame `horn.mouthpiece`), two brass bands joined by a leather cord and a brass-rimmed bell curving toward +X. |

The heavy weapons (#719) are fitted to the Ranger's heavy clips. The great sword, axe and hammer ride `hand_r.weapon` with the maul's `grip.offhand` (0.22 m below the main grip), so the left hand lands where `TwoHand_Swing_A`/`B`/`C` put it on the maul (within a few millimetres in the swings). The polearms ride `hand_r.staff` like the spears: the left hand slides 0.15–0.5 m up the shaft through `Spear_Thrust_A`/`B`. They were reviewed on the male Ranger in the live Blender. The guard loops (`TwoHand_Guard_Loop`, `Spear_Guard_Loop`) were not yet published, so they were not checked.

The carried loads (#735) were fitted on the male Ranger in the live Blender through both clips, the figure posed by the published `Carry_Idle_Loop` and `Carry_Walk_Loop`. The arms, palms and chest stay within 1.3 cm of each load's surface (the clips' own reference crate: 1.7 cm). The clips' cupped fingers and thumbs sink up to 0.1 m into any load as wide as that crate, the reference crate included; that is the clips' finger pose, not the loads.

The Redbrand shield and signal horn (#773) are held by the Ranger's `guard` and `signal` clips ([humanoid-ranger.md](humanoid-ranger.md#redbrand-shield-guard-and-signal-horn-clips-773)). The horn's `one-hand-weapon` role puts it on `hand_r.weapon`: its narrow end sits in the fist and the mouthpiece reaches the lips when `Signal_Call_Loop` holds it there. Both use existing materials only. [`review/redbrand-773/Props.jpg`](../review/redbrand-773/Props.jpg) shows them.

### The Tinker's devices (#775)

The Tinker (mmorpg#950: prepare, attract, combine, detonate) carries three devices from the same recipe, each one entry whose variants are its states. Every variant shares the default's `humanoid-item` descriptor and grip, so a consumer swaps the mesh in place when the clip marks a change (the [`tinker` clips](humanoid-ranger.md#tinker-clips-775)). They are a rural inventor's kit, not clockwork: blown glass, fired clay, forged iron, planks, twine and wax.

| Key | Variants | Socket | Size (m) | Triangles | Notes |
| --- | --- | --- | --- | --- | --- |
| `equipment.tinker.flask` | `default` (held), `thrown` | `hand_r.weapon` | 0.09 × 0.16 | 648, 326 | A round-bottomed glass flask of glowing amber `volatile`, its cork tied down with twine; held, it sits in a stitched leather cradle with a paper label. `thrown` is the projectile spawned at the release: the bare glass, the cork sealed in red wax, fewer segments. |
| `equipment.tinker.bomb` | `default`, `lit` | `hand_r.weapon` | 0.12 × 0.14 | 374, 403 | A squat fired-clay pot bomb, an iron band riveted round its belly, the mouth plugged with pitch, a twine sling and a twisted fuse; `lit` adds the glowing fuse end and its sparks. |
| `equipment.tinker.trap` | `default` (closed, carried), `armed`, `triggered` | `hand_r.weapon` | base 0.32 × 0.28; 0.54 with the chain laid out | 1138, 1164, 1164 | A spring-jaw trap: two iron jaws with steel teeth on a hinge bar across a two-plank base, coiled springs at the ends, a round trigger plate and the dog that holds the jaws open, a forged D-handle and a chain to a stake. Closed: the jaws shut upright, the chain coiled and the stake tucked beside the base. Armed: the jaws open flat round the raised plate, the dog over one jaw, the chain laid out to the stake driven in. Triggered: the jaws shut, the plate down, the dog flung up. |

The flask and the bomb are held round the grip origin like the Rogue's throwables (`Grip_Flask_R`, a 4 cm sphere), roles `one-hand-weapon` and `flask`. The trap (roles `one-hand-weapon` and `trap`) hangs from its D-handle along +X, the jaws toward +Z, and declares three more frames, each turning the trap's up to the item's +Z (rotation `[0.707107, 0, 0, 0.707107]`) and carrying a scale:

- **`ground`** at (0.19, 0, −0.055): the middle of the base's underside. Set the trap down by putting this frame on the ground, its +Y up.
- **`trigger`** at (0.19, 0, −0.009), scale 0.25: the top of the trigger plate. The scale is the trigger radius, **0.25 m** about the plate on the ground (the jaws close across 0.26 m).
- **`collision`** at (0.19, 0, −0.01), scale (0.17, 0.045, 0.15): the trap's simple collider, a box with those half extents (0.34 × 0.09 × 0.30 m) in the ground frame's axes. The jaws of the closed and triggered states stand 0.12 m higher, thin enough to leave out.

The flask's `volatile` is the kit's one new material (34 in all); the rest reuse the weapon recipes' colours.

The named finds (#760) follow their family's sockets and roles: Garrick's Cleaver and the Millbrook Smith's Mace ride `hand_r.weapon`, the Hollowpine Hunter's Spear `hand_r.staff`, and the Fenwarden's Bow `hand_l.bow` with the longbow's draw contract. Each differs from its base weapon in silhouette and material, with no glow. [`named-finds-760.jpg`](../review/humanoid-equipment/named-finds-760.jpg) shows each beside its base weapon (falchion, leaf spear, flanged mace, longbow) on the male Ranger at a game-camera distance, posed by `Sword_Idle`, `Idle_Loop` and `Bow_Hold_Loop` and composed by the socket contract, then upright and broadside below. The Ranger there is untextured, because Blender cannot read its KTX2 textures. In `Sword_Idle` the blades point toward the camera, so the cleaver and the mace read mostly by their grip and head colours at that distance.

### More silhouettes and material looks (#857)

[#857](https://github.com/moritzbrantner/asset-tooling/issues/857) adds 31 shapes where mmorpg had the fewest. Before it there were no wands or foci, one crossbow, two bows and only one shape for most work tools. Each family's new items differ from the old ones in outline, not only in colour.

29 come from the held-items recipe and two from the archery recipe with other parameters. They follow their family's grip, socket and off-hand conventions, and no existing item changed: a rebuild reproduces every earlier per-entry file byte for byte.

- **Strike frames.** Every item with a business end declares `strike.base` and `strike.tip` frames (identity rotation). `strike.base` is where its blade, head or points begin. `strike.tip` is their far end: a point, or the middle of an edge or face. The segment between them is the blade or head length, and `|strike.tip|` is the reach from the grip. For staves and wands the segment runs from the grip to the head. Shields, the bow, the crossbow, the tongs, the net and the torch declare none.
- **Material looks.** Every #857 entry carries a second attachment, `humanoid-item-looks` (schema `humanoid-item-looks-v1`, `<key>.default.humanoid-item-looks.json` in the per-entry downloads). It lists `default` (the mesh as built) and the item's named looks. Each look gives replacement factors for some of the item's materials, keyed by material name: glTF `baseColorFactor`, `metallicFactor`, `roughnessFactor` and, for glows, `emissiveFactor`. Materials a look does not list keep their own factors. Item data names a look, so one mesh serves several drops at no download cost. This is the tint pattern mmorpg already applies to residents' `tints`.
  - The looks are defined once in `EQUIPMENT_LOOKS` (`scripts/humanoid-equipment.ts`). Metal pieces offer `bronze`, `blackened`, `ornate` and `worn`; foci a glow colour (`glow.frost`, `glow.ember`, `glow.venom`, `glow.moss`) and a wood (`wood.ash`, `wood.dark`); tools `worn`, `fine` and `blackened`; the tower shield `paint.crimson` and `paint.green`.
  - These items ship no textures, so there are no normal maps to vary.
- **New materials.** The held-items recipe now has the weapon recipe's `silver`, `charcoal`, `leather.dark`, `ivory` and glows under the same names and values. One new material, `bronze`, brings the kit to 35.
- **New roles.** The wands and the focus have the roles `one-hand-weapon` plus `wand` or `focus`, so they ride `hand_r.weapon`.

| Key | Socket | Length (m) | Triangles | Strike segment (m) | `strike.tip` | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `equipment.sword.short` | `hand_r.weapon` | 0.61 | 270 | 0.46 | (0, 0.52, 0) | Leaf blade swelling past its middle, knobbed bar guard, flattened pommel: a militia short sword. |
| `equipment.sword.sabre` | `hand_r.weapon` | 0.97 | 346 | 0.80 | (−0.086, 0.863, 0) | Single-edged blade sweeping back from its +X edge, brass knuckle-bow and back quillon. |
| `equipment.dagger.rondel` | `hand_r.weapon` | 0.38 | 164 | 0.25 | (0, 0.301, 0) | Disc guard and disc pommel, three-sided stiff blade. |
| `equipment.dagger.parrying` | `hand_r.weapon` | 0.45 | 450 | 0.30 | (0, 0.352, 0) | Long quillons with turned-up ends, side ring toward +Z, wire grip. |
| `equipment.sword.great.broad` | `hand_r.weapon` | 1.49 | 742 | 0.95 | (0, 1.08, 0) | Broad two-hander, quillons angled to the blade with four-lobed ends, langets; `grip.offhand` at y −0.22. |
| `equipment.axe.double` | `hand_r.weapon` | 0.77 | 198 | 0.15 | (0.13, 0.52, 0) | One-handed double-bitted axe, crescent edges both ways. |
| `equipment.mace.club` | `hand_r.weapon` | 0.77 | 404 | 0.34 | (0, 0.64, 0) | Tapered wooden club, two iron bands, twelve iron spikes. |
| `equipment.mace.ridged` | `hand_r.weapon` | 0.78 | 316 | 0.21 | (0, 0.65, 0) | Cast bronze pear head of eight ridges, bronze collar and pommel; its `steel` look is the iron version. |
| `equipment.axe.great.double` | `hand_r.weapon` | 1.43 | 228 | 0.28 | (0.24, 0.9, 0) | Double-bitted great axe, langets, top spike; `grip.offhand` at y −0.22. |
| `equipment.spear.winged` | `hand_r.staff` | 2.43 | 104 | 0.44 | (0, 1.57, 0) | Leaf head over two lugs (wings), iron butt spike; `grip.offhand` at y 0.45. |
| `equipment.spear.fishing` | `hand_r.staff` | 2.28 | 244 | 0.24 | (0, 1.46, 0) | Three barbed tines on a crossbar, twine-bound ash shaft; roles `staff`, `spear`, `tool`; `grip.offhand` at y 0.45. |
| `equipment.wand.carved` | `hand_r.weapon` | 0.40 | 276 | 0.30 | (0, 0.3, 0) | Tapered wooden wand, carved middle, brass collars, `crystal.blue` tip. |
| `equipment.wand.bone` | `hand_r.weapon` | 0.38 | 406 | 0.31 | (0, 0.31, 0) | Knuckled bone wand, leather grip, `orb.green` bead in three bone claws. |
| `equipment.focus.orb` | `hand_r.weapon` | 0.40 | 530 | 0.31 | (0, 0.312, 0) | Silver rod, four claws round a glowing `orb.gold`. |
| `equipment.staff.forked` | `hand_r.staff` | 1.88 | 544 | 1.08 | (0, 1.08, 0) | Crooked dark shaft forking round a glowing `orb.moss` stone bound with twine. |
| `equipment.staff.ringed` | `hand_r.staff` | 2.03 | 724 | 1.20 | (0, 1.2, 0) | Iron-shod staff topped by an iron loop with four rings; `grip.offhand` at y 0.55 like the quarterstaff. |
| `equipment.shield.tower` | `hand_l.shield` | 1.06 | 200 | | | Tall planked board curving round the bearer, painted stripe, iron bands and side rims. |
| `equipment.shield.targe` | `hand_l.shield` | 0.51 | 480 | | | Leather-faced round shield, two rings of brass nails, brass boss with a short spike. |
| `equipment.bow.short` | `hand_l.bow` | 1.20 | 776 | | | The longbow recipe at 1.2 m (brace 0.16 m, limbs 0.03 m), the same `grip`/`nock` skin and draw contract. |
| `equipment.crossbow.light` | `hand_r.crossbow` | 0.75 | 708 | | | The crossbow recipe with a 0.66 m stock and a 0.5 m prod, still 0.36 m ahead of the hand, so both hands sit where the crossbow's do. |
| `equipment.tool.pick.poll` | `hand_r.weapon` | 0.80 | 178 | 0.28 | (0.27, 0.51, 0) | Miner's pick: one long point toward +X, a square hammer poll toward −X; the pickaxe's `grip.offhand` (y −0.12). |
| `equipment.tool.mattock` | `hand_r.weapon` | 0.90 | 106 | 0.24 | (0.23, 0.525, 0) | Broad adze toward +X, its edge across the haft, a pick toward −X; `grip.offhand` at y −0.12. |
| `equipment.tool.axe.felling` | `hand_r.weapon` | 1.06 | 114 | 0.21 | (0.212, 0.55, 0) | Long knobbed haft, tall narrow bit; its head and `grip.offhand` (y −0.12) where the wood-axe has them, for `Gather_Chop_Loop`. |
| `equipment.tool.billhook` | `hand_r.weapon` | 0.48 | 112 | 0.28 | (0.088, 0.355, 0) | Broad blade hooked toward +X at the end, edge inside. |
| `equipment.tool.cleaver` | `hand_r.weapon` | 0.34 | 96 | 0.21 | (0.1, 0.24, 0) | Deep rectangular blade, edge toward +X, riveted handle. |
| `equipment.tool.knife.flaying` | `hand_r.weapon` | 0.27 | 94 | 0.13 | (0.045, 0.185, 0) | Broad blade with a rounded upswept end, riveted handle. |
| `equipment.tool.hammer.smith` | `hand_r.weapon` | 0.43 | 254 | 0.09 | (0.09, 0.27, 0) | Cross-peen: octagonal face toward +X, wedge peen toward −X. |
| `equipment.tool.tongs` | `hand_r.weapon` | 0.47 | 140 | | | Two forged reins crossing at a rivet, curved jaws. |
| `equipment.tool.fishing-net` | `hand_r.staff` | 1.90 | 598 | | | Landing net: ash pole, hoop and a cord bag toward +Z; `grip.offhand` at y 0.5. |
| `equipment.tool.spade` | `hand_r.staff` | 1.27 | 96 | 0.17 | (0, −0.8, 0) | Square blade with treads at the foot, T-grip on top; `grip.offhand` at y 0.455. |
| `equipment.tool.torch.cage` | `hand_r.weapon` | 0.84 | 372 | | | Cresset: iron basket of six bars round pitch, an `ember` flame. |

The review sheets in [`review/humanoid-equipment-857/`](../review/humanoid-equipment-857/) were rendered headless by [`scripts/review-held-items.py`](../scripts/review-held-items.py) and composed by [`scripts/review-held-items-sheets.py`](../scripts/review-held-items-sheets.py). They show the built GLBs on the generic bodies (`humanoid-body-male` and `humanoid-body-female` releases) posed by their published clips, with the items listed in [`items.json`](../review/humanoid-equipment-857/items.json). There is one set per family (`blades`, `heads`, `casting`, `ranged-shields`, `tools`):

- `lineup-<family>.jpg`: the items upright and broadside beside the man and a 1.8 m post.
- `close-<family>.jpg`: close-ups.
- `hand-<family>.jpg`: each item on the man and the woman, placed by the socket contract in a fitting clip, for example `Mace_Idle_Loop`, `TwoHand_Idle_Loop`, `Gather_Mine_Loop` or `Repair_Hammer_Loop`.
- `game-<family>.jpg`: crops at native pixels from the Greyhaven camera (12 m, 0.42 rad, 50°, 1280 × 720).
- `looks-<family>.jpg`: each look of each item.

The bodies are untextured, because Blender cannot read KTX2. Two-handed items show only the right hand on its grip, since the off hand's IK target `grip.offhand` is the consumer's to solve.

Length is the item's longest extent. The numbers are from the build of 2026-11-16 (the loads' of 2026-11-17; #857's of 2026-11-30). A rebuild is byte-identical: the recipe builds explicit vertex lists and triangulates them itself, in a fixed order.

Every item is a recipe preset whose origin is its grip frame. Its `humanoid-item` attachment (`humanoid-item-v2`) names its role and its `grip` frame. The throwables' attachments also list their levels and switch points. A consumer parents an item under the socket its role names, using the figure's sockets descriptor ([humanoid-sockets.md](humanoid-sockets.md)). The male figure's `humanoid-appearance.headwear` list still names the headwear entries and the parts each hides.

The items ship flat-colour materials without textures, except #969's seven items and #1300's eleven hand tools below, each with one atlas of its own. Held items load one at a time on a socket rather than being batched as scenery, so the one-atlas rule of the [kit standard](kit-standard.md) does not apply across the kit. The kit's 36 materials are its budget instead (`releases/humanoid-equipment.json`).

### Textured weapons, arrow and tome (#969)

[#969](https://github.com/moritzbrantner/asset-tooling/issues/969) replaces the provisional pieces players hold in every fight (the [inventory](provisional-models.md)'s ranks 4 and 5) with believable construction and painted textures, under the owner's decision of 2026-12-07 that retired the flat-colour rule ([style spec](style-humanlike.md#materials)). [`adapters/blender/textured_equipment.py`](../adapters/blender/textured_equipment.py) builds them; `TEXTURED_EQUIPMENT` in `scripts/humanoid-equipment.ts` puts each in its factor-only build's place, in the same selection order.

- **Compatibility.** Each keeps its key, node name, roles and frames (`grip` at the origin, `grip.offhand` where it had one) and its length within 6 mm, so hand placement, sheath poses and the strike capsules measured from the meshes (`COMBAT_ITEM_CAPSULES` in `src/combat-clip-checks.ts`) still fit. The kit test checks each extent.
- **Construction.** Lathed hafts and grips, bevelled plates and lofted sections for blades and heads, so edges catch the light. The great sword has a pear pommel, iron ferrules, grip risers, a forged guard block, octagonal quillons sweeping up to knobs, a leather-covered ricasso with parrying lugs and a fullered blade; the great axe a ground and honed bearded head, a socketed eye, back and top spikes and riveted langets; the lucerne hammer four pyramid prongs, a curved fluke and a square top spike; the maul a chamfered head with two iron bands and chamfered steel faces; the spear a leaf blade with a midrib, a collared socket with a rivet and an iron butt ferrule; the arrow a horn nock with its slot, sinew bindings, three shaped fletchings (the cock feather dyed) and a leaf broadhead; the tome oxblood boards with gilt tooling, a rounded spine with four raised bands, a hollow fore-edge, brass corners and boss, and two clasp straps.
- **Textures.** One atlas per item, every part its own island at one texel density: a 512 px base colour (256 px for the arrow) and a metallic-roughness map and a normal map at half that, painted procedurally per island from its material ([style spec](style-humanlike.md#materials)). The materials keep the palette's names (`steel`, `iron`, `leather`, `wood`, `wood.ash`, `horn`, `string`, `feather`, `cover`, `parchment`, `gold`) and all sample the item's atlas.
- **Levels.** `level` 1 to 3 of the same recipe: fewer sides and rings, plain prisms for bevelled plates, small parts (rivets, risers, bands, langets) dropped, and from `lod2` one haft lathe painted in zones (wood, wrap, iron) at a third of the density. Every level samples the same atlas, so the levels add no texture bytes. Hafts keep their sides and profile from level to level, since at the switch sizes a haft is a line two or three pixels wide. A chain ends at its first level of at most 64 triangles (the arrow at `lod2`). Each item ships its levels as variants, lists them in its `humanoid-item` `lods`, and carries a `kit-lod-chain` attachment (`{ lodPolicy, assets: [{ key, lodChain }] }`, [the policy](levels-of-detail.md#kit-lod-policy)); the build measures every silhouette and fails on any miss. The levels end where the bounding sphere is 0.12, 0.08 and 0.07 of the viewport height on the high tier (`TEXTURED_LOD_SWITCHES`), so a two-hander shows `lod1` at the 12 m game camera.

| Key | Length (m) | Triangles (lod0 / lod1 / lod2 / lod3) |
| --- | --- | --- |
| `equipment.sword.great` | 1.60 | 1,252 / 558 / 274 / 136 |
| `equipment.axe.great` | 1.46 | 716 / 358 / 170 / 68 |
| `equipment.hammer.great` | 1.56 | 514 / 252 / 124 / 60 |
| `equipment.warhammer.maul` | 1.05 | 566 / 188 / 84 / 36 |
| `equipment.spear.leaf` | 2.30 | 584 / 262 / 70 / 30 |
| `equipment.book.tome` | 0.23 | 910 / 298 / 132 / 56 |
| `equipment.arrow` | 0.77 | 328 / 128 / 48 |

[`review/humanoid-equipment-969/`](../review/humanoid-equipment-969/) compares each item with the build it replaces and shows its levels, rendered headless from the built GLBs.

### The residents' hand tools (#1300)

[#1300](https://github.com/moritzbrantner/asset-tooling/issues/1300) replaces the eleven flat-colour tools residents carry through their chores: basket, broom, bucket, fishing rod, hammer, hoe, lantern, pitchfork, tankard, walking stick and wood axe. [`adapters/blender/hand_tools.py`](../adapters/blender/hand_tools.py) builds them and `HAND_TOOLS` in `scripts/humanoid-equipment.ts` puts each in its old build's place. They follow the owner's rule of 2026-12-23 ([#1324](https://github.com/moritzbrantner/asset-tooling/issues/1324)): a simple game mesh, with everything smaller than about 5 cm in baked maps.

- **Compatibility.** Each keeps its key, node name, roles and frames, and its length within 6 mm, which the kit test checks. The material names change: a tool is one material, `hand.tool`, and one draw, where the old ones had two to five palette materials.
- **Two meshes from one description.** `Tool.solid` runs cross-sections along a path and draws both the game mesh (a few sections with a few corners) and the source (every section, about a millimetre between its points, with rounded edges and the relief of its paint). `Tool.strand` and `Tool.stud` add what only the source has: woven canes, twigs, twine, hoops, lantern bars and rivets. To add a tool, write its function and its line in `ITEMS`, then add it to `HAND_TOOLS`.
- **Maps.** The shared bake ([`skinned_bake.py`](../adapters/blender/skinned_bake.py)) writes a base colour, a tangent-space normal map and a packed occlusion, roughness and metal map, and for the lantern a glow map. The basket and the bucket have 512 px colour and normal maps, the rest 256 px; every packed map is 256 px. The normal maps are in tangent space and the tangents are in the file, not in the object space of [high to low](kit-standard.md#high-to-low): the kit's other textured items are in tangent space, and a glTF loader that ignores `extras.normalMapSpace` would shade an object-space map wrongly.
- **Lantern.** The panes are opaque horn, lit by the glow map, in place of blended glass over an `ember` candle. That keeps the lantern to one opaque draw.
- **Levels.** A coarser level leaves out sections and corners of level 0, so its remaining vertices keep their place in the atlas, and it embeds level 0's image bytes: the levels add no texture. A chain ends at its first level of at most 64 triangles. The switches are #969's.
- **Reproducibility.** Geometry, UVs, paint and levels repeat exactly. The bake is declared `approximate`, because a few texels whose rays graze an edge may differ between runs (`skinned_bake.py`).

| Key | Source triangles | Triangles (lod0 / lod1 / lod2) |
| --- | --- | --- |
| `equipment.tool.basket` | 391,000 | 372 / 176 / 60 |
| `equipment.tool.broom` | 150,000 | 114 / 56 |
| `equipment.tool.bucket` | 419,000 | 248 / 124 / 58 |
| `equipment.tool.fishing-rod` | 138,000 | 154 / 74 / 36 |
| `equipment.tool.hammer` | 49,000 | 120 / 56 |
| `equipment.tool.hoe` | 228,000 | 116 / 56 |
| `equipment.tool.lantern` | 228,000 | 132 / 62 |
| `equipment.tool.pitchfork` | 171,000 | 164 / 80 / 40 |
| `equipment.tool.tankard` | 114,000 | 136 / 62 |
| `equipment.tool.walking-stick` | 129,000 | 92 / 43 |
| `equipment.tool.wood-axe` | 182,000 | 132 / 62 |

[`before-after-hand-tools.jpg`](../review/humanoid-equipment-1300/before-after-hand-tools.jpg) shows each tool beside the one it replaces: alone, as a wireframe with its triangle count, in the man's hand and at the Greyhaven game camera (`review-held-items.py` with a `before` GLB per item). [`source-and-levels.jpg`](../review/humanoid-equipment-1300/source-and-levels.jpg) shows the source, the game mesh without and with its maps, and the levels.

## Release files

- `humanoid.equipment.tar`, its `.sha256` and `export.ref.json`: the `gltf-resources-v1` bundle.
- `humanoid-equipment.index.json` and the per-entry downloads (`<key>.<variant>.gltf`, `.bin`, `.humanoid-item.json` and, for #857's items, `.humanoid-item-looks.json`), written by [`pack-downloads.ts`](../scripts/pack-downloads.ts) like the figures'. They are byte-identical to the equipment files the figure releases serve, so a consumer that fetches per-entry downloads finds the same file names in the new release.
- `lineage.json`: the AssetRef of each item.

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-humanoid-equipment.ts --out <directory>
```

[`scripts/humanoid-equipment.ts`](../scripts/humanoid-equipment.ts) holds the item lists and builders. The kit needs only Blender: no LFS payloads and no processor. With the shared generation cache, a rebuild that leaves the recipes alone takes a few seconds. The test is [`test/blender/kits/humanoid-equipment.test.ts`](../test/blender/kits/humanoid-equipment.test.ts).

## The figures' copies, retired

Following the 2026-11-09 decision on #517, the figure releases kept their equipment entries until mmorpg (mmorpg#798), arpg (arpg#282) and 3d-lab (3d-lab#188) read them from this release. After that, the figure bundles dropped them. Both figures' `humanoid-appearance` names this kit as `equipmentKit`. The male figure's `headwear` list still names its headwear entries, which live here. The item checks of the Ranger test moved to this kit's test.
