# mmorpg ability icons

The icon set for the mmorpg action bar ([#1295](https://github.com/moritzbrantner/asset-tooling/issues/1295)): 80 icons in engraved metal with a bevelled bronze frame, the style the owner picked on [#1294](https://github.com/moritzbrantner/asset-tooling/issues/1294).

- **Release:** one rolling release, `ability-icons`. CI publishes it when a change to `assets/icon-sets/ability-icons/` merges ([Publishing a rolling release](../README.md#publishing-a-rolling-release)).
- **Build:** `bun scripts/build-icon-kit.ts --set assets/icon-sets/ability-icons --out <directory>`. It needs no Blender, FFmpeg or GPU. The files are those of every [icon kit](icon-kits.md#output).
- **Key:** mmorpg's numeric ability id, the key of `ABILITY_PRESENTATION`. Ability 9 is `9-64px.png`, `9.svg` and sprite `9` in the atlases.
- **Sizes:** 32, 48, 64 and 128 px, with no padding: the frame reaches the edge, so the icon fills its slot.
- **Not in the set:** abilities 1 to 4 (Heroic Strike, Shield Bash, Rallying Cry, Cleave). The owner kept their [Warden paintings](../review/warden-icons/export-selection.json), which mmorpg already ships. A client uses the painting for those four and this set for the rest.
- **Provenance:** original vector artwork, drawn from generic shapes. No third-party artwork was used or traced.

A web client should fetch the PNGs, SVGs or an atlas. The tar also holds every sprite's raw pixels and is about 24 MB.

![Every icon at 32 and 64 px in the game's slot colours, above the four Warden paintings](../review/ability-icons/sheet.jpg)

In the action bar at 1920 × 1080, one bar per class (Blink sits on the second row in the game and is left out). This is a mock with the game's own CSS, not a capture of the game:

![The icons in a mock of the mmorpg action bar](../review/ability-icons/action-bar.jpg)

## Style

- **Frame.** The same bronze frame, dark field and inner lip in every file. The field glows in the ability's accent colour from mmorpg's `ability-presentation.ts`.
- **Materials.** Steel, brass, bone, wood, stone and blood gradients, each with the light from the upper left. The parts that carry the ability's colour use the `tint` gradient or `currentColor`.
- **Lines.** A 2-unit dark outline, and engraved lines of at least 1.6 units. Finer detail disappears at 32 px.
- **Families.** Related abilities share a base shape and add what the ability does. Most shots use one arrow: in a reticle (Aimed Shot), with a snake (Serpent Sting), through plates (Piercing Shot), chained to the ground (Pinning Shot). The two heaviest are a large barbed head (Impaling Shot) and a head on a lightning bolt (Storm Shot). Fire is a flame, a burst, a wave, a pillar, an orb, a meteor or a pot.
- **Kept from the candidates.** Rapid Fire, Firebolt and Frost Nova are the drawings the owner saw on #1294, and the shared arrow comes from there too.

## Changing or adding an icon

Edit the SVG, or add one with a line in `icon-set.json`; copying a neighbour brings the frame and gradients along. For a new ability, also add it to `review/ability-icons/review.json`. Then look at the sheets again:

```sh
git lfs pull --include "review/warden-icons/approved/assets/*"
bun scripts/icon-style-review.ts --review review/ability-icons --work .artifacts/ability-icons-review
```

## Icons by ability

These are all the ids in `ability-presentation.ts` at mmorpg `f8f49a0a` (2026-12-24) except 1 to 4. Abilities 62 to 65 are combo statuses that the same table lists. mmorpg's fight moves 85 to 93 are not in that table and have no icon.

| Id | Ability | Used by | Source | Accent |
| --- | --- | --- | --- | --- |
| 5 | Aimed Shot | Ranger | [`aimed-shot.svg`](../assets/icon-sets/ability-icons/aimed-shot.svg) | `#c9b36a` |
| 6 | Serpent Sting | Ranger | [`serpent-sting.svg`](../assets/icon-sets/ability-icons/serpent-sting.svg) | `#7fc05a` |
| 7 | Concussive Shot | Ranger | [`concussive-shot.svg`](../assets/icon-sets/ability-icons/concussive-shot.svg) | `#b0a58c` |
| 8 | Rapid Fire | Ranger | [`rapid-fire.svg`](../assets/icon-sets/ability-icons/rapid-fire.svg) | `#f2c14e` |
| 9 | Firebolt | Arcanist | [`firebolt.svg`](../assets/icon-sets/ability-icons/firebolt.svg) | `#ff8a3d` |
| 10 | Frost Nova | Arcanist | [`frost-nova.svg`](../assets/icon-sets/ability-icons/frost-nova.svg) | `#8fd8ff` |
| 11 | Arcane Barrier | Arcanist | [`arcane-barrier.svg`](../assets/icon-sets/ability-icons/arcane-barrier.svg) | `#b69cff` |
| 12 | Blizzard | Arcanist | [`blizzard.svg`](../assets/icon-sets/ability-icons/blizzard.svg) | `#a8e4ff` |
| 13 | Muck Bolt | Creatures | [`muck-bolt.svg`](../assets/icon-sets/ability-icons/muck-bolt.svg) | `#7d9a4a` |
| 14 | Crude Bandage | Creatures | [`crude-bandage.svg`](../assets/icon-sets/ability-icons/crude-bandage.svg) | `#e7dcc0` |
| 15 | Crossbow Bolt | Creatures | [`crossbow-bolt.svg`](../assets/icon-sets/ability-icons/crossbow-bolt.svg) | `#8a6a4a` |
| 16 | Fire Blast | Arcanist | [`fire-blast.svg`](../assets/icon-sets/ability-icons/fire-blast.svg) | `#ff5a2a` |
| 17 | Charge | Warden | [`charge.svg`](../assets/icon-sets/ability-icons/charge.svg) | `#c98a4a` |
| 18 | Stomp | Creatures | [`stomp.svg`](../assets/icon-sets/ability-icons/stomp.svg) | `#8a7a5a` |
| 19 | Piercing Shot | Ranger | [`piercing-shot.svg`](../assets/icon-sets/ability-icons/piercing-shot.svg) | `#d8c27a` |
| 20 | Ricochet Shot | Ranger | [`ricochet-shot.svg`](../assets/icon-sets/ability-icons/ricochet-shot.svg) | `#a8c87a` |
| 21 | Frost Breath | Arcanist | [`frost-breath.svg`](../assets/icon-sets/ability-icons/frost-breath.svg) | `#9fdcff` |
| 22 | Lightning Beam | Arcanist | [`lightning-beam.svg`](../assets/icon-sets/ability-icons/lightning-beam.svg) | `#c8dcff` |
| 23 | Chain Lightning | Arcanist | [`chain-lightning.svg`](../assets/icon-sets/ability-icons/chain-lightning.svg) | `#b9a8ff` |
| 24 | Redbrand Whirl | Creatures | [`redbrand-whirl.svg`](../assets/icon-sets/ability-icons/redbrand-whirl.svg) | `#d8452c` |
| 25 | Overhead Smash | Creatures | [`overhead-smash.svg`](../assets/icon-sets/ability-icons/overhead-smash.svg) | `#a8452c` |
| 26 | Shadow Bolt | Necromancer | [`shadow-bolt.svg`](../assets/icon-sets/ability-icons/shadow-bolt.svg) | `#8a4dff` |
| 27 | Corruption | Necromancer | [`corruption.svg`](../assets/icon-sets/ability-icons/corruption.svg) | `#7dff8a` |
| 28 | Drain Life | Necromancer | [`drain-life.svg`](../assets/icon-sets/ability-icons/drain-life.svg) | `#6fe07a` |
| 29 | Bone Shield | Necromancer | [`bone-shield.svg`](../assets/icon-sets/ability-icons/bone-shield.svg) | `#e6dfc8` |
| 30 | Sinister Strike | Rogue | [`sinister-strike.svg`](../assets/icon-sets/ability-icons/sinister-strike.svg) | `#c4c9cc` |
| 31 | Poisoned Blade | Rogue | [`poisoned-blade.svg`](../assets/icon-sets/ability-icons/poisoned-blade.svg) | `#8fd14f` |
| 32 | Gouge | Rogue | [`gouge.svg`](../assets/icon-sets/ability-icons/gouge.svg) | `#d9b26a` |
| 33 | Adrenaline Rush | Rogue | [`adrenaline-rush.svg`](../assets/icon-sets/ability-icons/adrenaline-rush.svg) | `#f2d24e` |
| 34 | Smite | Cleric | [`smite.svg`](../assets/icon-sets/ability-icons/smite.svg) | `#ffd65a` |
| 35 | Renew | Cleric | [`renew.svg`](../assets/icon-sets/ability-icons/renew.svg) | `#d8f0a0` |
| 36 | Holy Beam | Cleric | [`holy-beam.svg`](../assets/icon-sets/ability-icons/holy-beam.svg) | `#ffe9a0` |
| 37 | Divine Shield | Cleric | [`divine-shield.svg`](../assets/icon-sets/ability-icons/divine-shield.svg) | `#fff3c8` |
| 38 | Wrath | Druid | [`wrath.svg`](../assets/icon-sets/ability-icons/wrath.svg) | `#7fd65a` |
| 39 | Entangling Roots | Druid | [`entangling-roots.svg`](../assets/icon-sets/ability-icons/entangling-roots.svg) | `#6b8a3a` |
| 40 | Rejuvenation | Druid | [`rejuvenation.svg`](../assets/icon-sets/ability-icons/rejuvenation.svg) | `#9ee07a` |
| 41 | Barkskin | Druid | [`barkskin.svg`](../assets/icon-sets/ability-icons/barkskin.svg) | `#a07a4a` |
| 42 | Throwing Knife | Rogue | [`throwing-knife.svg`](../assets/icon-sets/ability-icons/throwing-knife.svg) | `#c4c9cc` |
| 43 | Venom Flask | Rogue | [`venom-flask.svg`](../assets/icon-sets/ability-icons/venom-flask.svg) | `#8fe05a` |
| 44 | Blasting Bomb | Rogue | [`blasting-bomb.svg`](../assets/icon-sets/ability-icons/blasting-bomb.svg) | `#ffa23a` |
| 45 | Raise Skeleton | Necromancer | [`raise-skeleton.svg`](../assets/icon-sets/ability-icons/raise-skeleton.svg) | `#e6dfc8` |
| 46 | Call Companion | Druid | [`call-companion.svg`](../assets/icon-sets/ability-icons/call-companion.svg) | `#7fc46a` |
| 47 | Reaver's Sweep | Creatures | [`reavers-sweep.svg`](../assets/icon-sets/ability-icons/reavers-sweep.svg) | `#d8452c` |
| 48 | Last Command | Creatures | [`last-command.svg`](../assets/icon-sets/ability-icons/last-command.svg) | `#a8282c` |
| 49 | Ice Wall | Arcanist | [`ice-wall.svg`](../assets/icon-sets/ability-icons/ice-wall.svg) | `#b5e6ff` |
| 50 | Earth Pillar | Arcanist | [`earth-pillar.svg`](../assets/icon-sets/ability-icons/earth-pillar.svg) | `#a07c55` |
| 51 | Heroic Leap | Warden | [`heroic-leap.svg`](../assets/icon-sets/ability-icons/heroic-leap.svg) | `#c98a4a` |
| 52 | Grappling Hook | Ranger | [`grappling-hook.svg`](../assets/icon-sets/ability-icons/grappling-hook.svg) | `#d8c27a` |
| 53 | Blink | Arcanist | [`blink.svg`](../assets/icon-sets/ability-icons/blink.svg) | `#b69cff` |
| 54 | Raise Dead | Necromancer | [`raise-dead.svg`](../assets/icon-sets/ability-icons/raise-dead.svg) | `#9be08a` |
| 55 | Corpse Burst | Necromancer | [`corpse-burst.svg`](../assets/icon-sets/ability-icons/corpse-burst.svg) | `#b07dff` |
| 56 | Divine Reckoning | Cleric | [`divine-reckoning.svg`](../assets/icon-sets/ability-icons/divine-reckoning.svg) | `#ffcf4a` |
| 57 | Signal Horn | Creatures | [`signal-horn.svg`](../assets/icon-sets/ability-icons/signal-horn.svg) | `#c94a3a` |
| 58 | Wolf Form | Druid | [`wolf-form.svg`](../assets/icon-sets/ability-icons/wolf-form.svg) | `#9a8a6a` |
| 59 | Savage Bite | Druid | [`savage-bite.svg`](../assets/icon-sets/ability-icons/savage-bite.svg) | `#c9563a` |
| 60 | Bog Spit | Creatures | [`bog-spit.svg`](../assets/icon-sets/ability-icons/bog-spit.svg) | `#6f9a3a` |
| 61 | Smoke Bomb | Rogue | [`smoke-bomb.svg`](../assets/icon-sets/ability-icons/smoke-bomb.svg) | `#b4b2ae` |
| 62 | Chilled | Statuses | [`chilled.svg`](../assets/icon-sets/ability-icons/chilled.svg) | `#8cd2ff` |
| 63 | Exposed | Statuses | [`exposed.svg`](../assets/icon-sets/ability-icons/exposed.svg) | `#ffa03c` |
| 64 | Judged | Statuses | [`judged.svg`](../assets/icon-sets/ability-icons/judged.svg) | `#ffe178` |
| 65 | Bleed | Statuses | [`bleed.svg`](../assets/icon-sets/ability-icons/bleed.svg) | `#c8323c` |
| 66 | Quick Shot | Fight moves: bow and shots | [`quick-shot.svg`](../assets/icon-sets/ability-icons/quick-shot.svg) | `#c9b36a` |
| 67 | Split Shot | Fight moves: bow and shots | [`split-shot.svg`](../assets/icon-sets/ability-icons/split-shot.svg) | `#e0c878` |
| 68 | Sliding Shot | Fight moves: bow and shots | [`sliding-shot.svg`](../assets/icon-sets/ability-icons/sliding-shot.svg) | `#c9b36a` |
| 69 | Staggering Shot | Fight moves: bow and shots | [`staggering-shot.svg`](../assets/icon-sets/ability-icons/staggering-shot.svg) | `#d8c27a` |
| 70 | Arc Bolt | Fight moves: staff and fire | [`arc-bolt.svg`](../assets/icon-sets/ability-icons/arc-bolt.svg) | `#b9a4ff` |
| 71 | Arc Burst | Fight moves: staff and fire | [`arc-burst.svg`](../assets/icon-sets/ability-icons/arc-burst.svg) | `#cdbcff` |
| 72 | Repelling Bolt | Fight moves: staff and fire | [`repelling-bolt.svg`](../assets/icon-sets/ability-icons/repelling-bolt.svg) | `#b9a4ff` |
| 73 | Flame Wave | Fight moves: staff and fire | [`flame-wave.svg`](../assets/icon-sets/ability-icons/flame-wave.svg) | `#ff9a4a` |
| 74 | Meteor | Fight moves: staff and fire | [`meteor.svg`](../assets/icon-sets/ability-icons/meteor.svg) | `#ff8a3d` |
| 75 | Fire Orb | Fight moves: staff and fire | [`fire-orb.svg`](../assets/icon-sets/ability-icons/fire-orb.svg) | `#ff8a3d` |
| 76 | Whirlwind | Fight moves: sword and shield | [`whirlwind.svg`](../assets/icon-sets/ability-icons/whirlwind.svg) | `#dfe6ee` |
| 77 | Shield Slam | Fight moves: sword and shield | [`shield-slam.svg`](../assets/icon-sets/ability-icons/shield-slam.svg) | `#ffd27a` |
| 78 | Earthsplitter | Fight moves: sword and shield | [`earthsplitter.svg`](../assets/icon-sets/ability-icons/earthsplitter.svg) | `#ffd27a` |
| 79 | Pinning Shot | Fight moves: bow and shots | [`pinning-shot.svg`](../assets/icon-sets/ability-icons/pinning-shot.svg) | `#ffd27a` |
| 80 | Impaling Shot | Fight moves: bow and shots | [`impaling-shot.svg`](../assets/icon-sets/ability-icons/impaling-shot.svg) | `#d8c27a` |
| 81 | Storm Shot | Fight moves: bow and shots | [`storm-shot.svg`](../assets/icon-sets/ability-icons/storm-shot.svg) | `#ffd27a` |
| 82 | Firepot | Fight moves: staff and fire | [`firepot.svg`](../assets/icon-sets/ability-icons/firepot.svg) | `#ffa23a` |
| 83 | Inferno | Fight moves: staff and fire | [`inferno.svg`](../assets/icon-sets/ability-icons/inferno.svg) | `#ffd27a` |
| 84 | Flamestrike | Fight moves: staff and fire | [`flamestrike.svg`](../assets/icon-sets/ability-icons/flamestrike.svg) | `#ff8a3d` |
