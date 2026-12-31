# Provisional models in shipped kits

The inventory step of [#966](https://github.com/moritzbrantner/asset-tooling/issues/966): every model entry mmorpg and
Shooter ship or fetch, rated for the signs of a provisional model shipped as final, and ranked by how much players see it.
The bear and the boar ([#961](https://github.com/moritzbrantner/asset-tooling/issues/961)) are the known cases; this
finds the rest. It changes no asset. The owner's triage in the Production Studio (step 2) and one replacement issue per
kit (step 3) follow from it.

Measured on 2026-12-07 from mmorpg `07d4393` (`scripts/bundles.json` fetched with `scripts/fetch-bundles.sh`, and
`crates/mmorpg-presentation/placed-kits.json`) and Shooter `6bd4ad0` (its four kit pins, fetched with
`scripts/fetch-robot-kit.sh`). mmorpg's `scripts/studio-established.ts list` names the same releases (783 assets per
variant; 637 entries here once variants, LODs, clips, collision and texture carriers are folded, 563 mmorpg and 74
Shooter). Effects, terrain materials and the authored fort are out of scope: they are not stand-alone models.

## Top ten

1. **`greyhaven.wild.boar`**: rigid ellipsoids and tubes, flat colours under a shared 128 px fur tile, 996 triangles;
   the Young Boar (14 spawns), Ironback and three grazing beats. Already [#961](https://github.com/moritzbrantner/asset-tooling/issues/961).
2. **`greyhaven.wild.bear`**: the same construction, 1,096 triangles for a 2 m animal; Brown Bear ×2 and Old Scarback.
   Already #961.
3. **`greyhaven.wild.marsh-lurker`**: the same, 1,332 triangles; Marsh Lurker ×2. Replaced in
   [#968](https://github.com/moritzbrantner/asset-tooling/issues/968), with 6 and 8.
4. **`equipment.arrow`** and the class two-handers **`equipment.axe.great`** (142 triangles),
   **`equipment.hammer.great`** (166), **`equipment.sword.great`** (178) and **`equipment.warhammer.maul`** (76): a few
   boxes and cylinders in flat colour, in a player's hands in every fight.
5. **`equipment.book.tome`** (96 triangles) and **`equipment.spear.leaf`** (96): the same, class starter items.
6. **`greyhaven.wild.spider`**: rigid parts, 1,164 triangles; Cave Spider.
7. **`settlement.props.fence`**: seven boxes, 172 triangles, untextured beyond the kit's tiling wood; 990 placements, the
   most placed hand-made model in the game. Replaced in #970 ([the fence](https://github.com/moenarch-games/mmorpg/blob/main/kits/settlement-props.md#the-fence)).
8. **`greyhaven.wild.river-crayfish`**: rigid parts and flat colours, 2,460 triangles; River Crayfish ×2.
9. **`greyhaven.inn.shell`** and **`greyhaven.inn.furniture`**: the starter hub's inn, factor-only colours with no
   textures or UVs, walls and furniture of loose boxes. Replaced in #970
   with its roof, ceiling and door ([the drawn parts](https://github.com/moenarch-games/mmorpg/blob/main/kits/greyhaven-inn.md#the-drawn-parts)).
10. **The other recipe-built beasts** (`badger`, `bog-toad`, `cave-bat`, `highland-ram`, `lynx`, `marsh-adder`): rigid
    parts and flat colours; one spawn each, but fought up close. Replaced in #1298 and #1299
    ([the badger, lynx and ram](https://github.com/moenarch-games/mmorpg/blob/main/kits/greyhaven-wildlife.md#badger-lynx-and-highland-ram-on-the-shared-quadruped-1298),
    [the toad, bat and adder](https://github.com/moenarch-games/mmorpg/blob/main/kits/greyhaven-wildlife.md#bog-toad-cave-bat-and-marsh-adder-1299)).

## Contact sheet

The 24 worst entries at the Greyhaven game camera's angle (12 m, 0.42 rad pitch), zoomed onto each, in EEVEE under a sun
and a grey sky, idle where they have an `Idle` clip. Each caption gives the entry's rank, triangles, signals, presence
and how many pixels the full game view (50° vertical field of view at 1080 lines) gives it. Headless Blender 5.3,
[`review/provisional-models-966/render.py`](../review/provisional-models-966/render.py) over
[`shots.json`](../review/provisional-models-966/shots.json), tiled by
[`sheet.py`](../review/provisional-models-966/sheet.py).

![The 24 worst shipped entries at the game camera](../review/provisional-models-966/contact-sheet.jpg)

## Signals

Each entry is measured from its shipped LOD0 (the largest variant), with
[`review/provisional-models-966/analyze.py`](../review/provisional-models-966/analyze.py) over the fetched bundles:
triangles, loose pieces (connected parts after welding coincident vertices), how many of them are 12-triangle boxes,
the share of the largest piece, materials and images.

| Signal | When it is set |
| --- | --- |
| **P** stacked primitives | The kit's docs build it from rigid ellipsoid and tube parts (the recipe-authored animals), or it measures at least six loose pieces, at least three of them boxes, with no piece above 40 % of the triangles. Held items are meshopt-compressed, so there an item under 200 triangles counts. |
| **F** flat colours | No image at all, or only the wildlife and farm recipes' shared 128 px greyscale detail tiles over flat colour factors (half weight). A kit's shared tiling or trim textures count as textured. |
| **L** low triangles for its presence | Animals under 1,500 triangles (800 below 0.9 m), held items under 300, props and building modules of 1.5 m or more under 100 triangles per metre of their largest extent. |
| **D** documented as interim | Docs or decisions that call it unfinished: [`style-humanlike.md`](style-humanlike.md) for the factor-only equipment and inn ("Textures, decals and heraldry are later work"), and mmorpg Atlas 5.1.i851 for the placed settlement props ("implemented, not visually accepted"). No shipped recipe calls its output provisional, placeholder, stand-in, greybox or interim; those words only name build-time placeholder materials the recipes replace. |
| Studio | The Production Studio's task for the entry (read-only API). Of 164 tasks only six are approved, all male Ranger clothing pieces; three ask for changes (`humanoid.ranger.male.dressed`, `sandstone.kit.door`, `settlement.props.barrel`). Every other entry here has never been approved. |

**Screen presence** counts what mmorpg draws: creature spawns from `content/greyhaven/spawns/` (through
`mmorpg-presentation`'s creature-to-entry table), grazing beats in `mmorpg-presentation/src/ambient.rs`, `asset`
placements across `content/`, and for held items whether mmorpg names the item at all (class kits, loot, residents'
chores). The starter hub's inn and the Marshal's house are drawn once but seen constantly. Shooter's fighters (robot
parts, weapons, wheels and tracks) are on screen in every match; its arena modules make up every map. Kits mmorpg
places from code by collider (crag faces, the fortress) count as not placed, so their presence is underestimated; they
show few signals either way.

**Score** = signal weight × presence × owner weight. Signal weight is 3·P + 2·F + 2·L + 2·D (P weighs 1.5 for Shooter's
hard-surface modules, which are cell-grid boxes by design). Presence is 4 + 2·log2(1 + spawns) for a fought creature;
2 + log2(1 + beats) for a grazing animal; 6 for a class or loot weapon, the hub buildings and Shooter's fighters; 3 for a
resident's tool and Shooter's arena; (1 + 0.8·log2(1 + placements)) × (0.5 + 0.5·min(1, size / 2 m)) for a placed prop
or module; 0.3–0.5 when nothing draws it. The owner weight puts creatures (×1.5), held items and characters (×1.3) and
animals (×1.1) ahead of props, as #966 asks. **P1** is a score of 40 or more, **P2** 20–40, **P3** 10–20; the rest show
no provisional signs at their presence. The full ranking, 637 rows, is
[`review/provisional-models-966/inventory.json`](../review/provisional-models-966/inventory.json).

## Ranking (P1 and P2)

| # | Entry | Kit (release) | Consumer | Signals | How it is built | Tris | Screen presence | Studio | Score | Priority |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `greyhaven.wild.boar` | `greyhaven-wildlife` | mmorpg | P F L | rigid ellipsoid/tube parts (docs); flat colours × shared 128 px detail tile | 996 | 15 spawns, 3 ambient | pending | 112.5 | P1 |
| 2 | `greyhaven.wild.bear` | `greyhaven-wildlife` | mmorpg | P F L | rigid ellipsoid/tube parts (docs); flat colours × shared 128 px detail tile | 1,096 | 3 spawns | pending | 72.0 | P1 |
| 3 | `greyhaven.wild.marsh-lurker` | `greyhaven-wildlife` | mmorpg | P F L | rigid ellipsoid/tube parts (docs); flat colours × shared 128 px detail tile | 1,332 | 2 spawns | no task | 64.5 | P1 |
| 4 | `equipment.arrow` | `humanoid-equipment` | mmorpg | P F L D | a few primitives; flat colours, no textures | 142 | class/loot weapon | no task | 62.4 | P1 |
| 5 | `equipment.axe.great` | `humanoid-equipment` | mmorpg | P F L D | a few primitives; flat colours, no textures | 142 | class/loot weapon | no task | 62.4 | P1 |
| 6 | `equipment.book.tome` | `humanoid-equipment` | mmorpg | P F L D | a few primitives; flat colours, no textures | 96 | class/loot weapon | no task | 62.4 | P1 |
| 7 | `equipment.hammer.great` | `humanoid-equipment` | mmorpg | P F L D | a few primitives; flat colours, no textures | 166 | class/loot weapon | no task | 62.4 | P1 |
| 8 | `equipment.spear.leaf` | `humanoid-equipment` | mmorpg | P F L D | a few primitives; flat colours, no textures | 96 | class/loot weapon | no task | 62.4 | P1 |
| 9 | `equipment.sword.great` | `humanoid-equipment` | mmorpg | P F L D | a few primitives; flat colours, no textures | 178 | class/loot weapon | no task | 62.4 | P1 |
| 10 | `equipment.warhammer.maul` | `humanoid-equipment` | mmorpg | P F L D | a few primitives; flat colours, no textures | 76 | class/loot weapon | no task | 62.4 | P1 |
| 11 | `greyhaven.wild.spider` | `greyhaven-wildlife` | mmorpg | P F L | rigid ellipsoid/tube parts (docs); flat colours × shared 128 px detail tile | 1,164 | 1 spawn | no task | 54.0 | P1 |
| 12 | `settlement.props.fence` | `settlement-props` | mmorpg | P L D | 9 loose pieces, 7 boxes | 172 | 990 placements | no task | 53.8 | P1 |
| 13 | `greyhaven.wild.river-crayfish` | `greyhaven-wildlife` | mmorpg | P F | rigid ellipsoid/tube parts (docs); flat colours × shared 128 px detail tile | 2,460 | 2 spawns | no task | 43.0 | P1 |
| 14 | `greyhaven.inn.furniture` | `greyhaven-inn-v1` | mmorpg | P F D | 179 loose pieces; flat colours, no textures | 5,940 | starter-hub building | no task | 36.0 | P2 |
| 15 | `greyhaven.inn.shell` | `greyhaven-inn-v1` | mmorpg | P F D | 81 loose pieces, 43 boxes; flat colours, no textures | 3,304 | starter-hub building | no task | 36.0 | P2 |
| 16 | `greyhaven.wild.badger` | `greyhaven-wildlife` | mmorpg | P F | rigid parts (docs); flat colours × 128 px tile | 1,632 | 1 spawn | no task | 36.0 | P2 |
| 17 | `greyhaven.wild.bog-toad` | `greyhaven-wildlife` | mmorpg | P F | rigid parts (docs); flat colours × 128 px tile | 2,256 | 1 spawn | no task | 36.0 | P2 |
| 18 | `greyhaven.wild.cave-bat` | `greyhaven-wildlife` | mmorpg | P F | rigid parts (docs); flat colours × 128 px tile | 1,940 | 1 spawn | no task | 36.0 | P2 |
| 19 | `greyhaven.wild.highland-ram` | `greyhaven-wildlife` | mmorpg | P F | rigid parts (docs); flat colours × 128 px tile | 4,112 | 1 spawn | no task | 36.0 | P2 |
| 20 | `greyhaven.wild.lynx` | `greyhaven-wildlife` | mmorpg | P F | rigid parts (docs); flat colours × 128 px tile | 2,482 | 1 spawn | no task | 36.0 | P2 |
| 21 | `greyhaven.wild.marsh-adder` | `greyhaven-wildlife` | mmorpg | P F | rigid parts (docs); flat colours × 128 px tile | 2,686 | 1 spawn | no task | 36.0 | P2 |
| 22 | `greyhaven.farm.chicken` | `greyhaven-farm-animals` | mmorpg | P F L | rigid parts (docs); flat colours × 128 px tile | 524 | 7 grazing beats | no task | 33.0 | P2 |
| 23 | `outpost.kit.roof` | `outpost-kit` | mmorpg | P L | 44 loose pieces, 8 boxes | 350 | 92 placements | no task | 31.2 | P2 |
| 24–34 | `equipment.tool.*`: `basket`, `broom`, `bucket`, `fishing-rod`, `hammer`, `hoe`, `lantern`, `pitchfork`, `tankard`, `walking-stick`, `wood-axe` | `humanoid-equipment` | mmorpg | P F L D | a few primitives (52–198 tris); flat colours | 52–198 | residents' chores | no task | 31.2 | P2 |
| 35 | `greyhaven.wild.rabbit` | `greyhaven-wildlife` | mmorpg | P F L | rigid parts (docs); flat colours × 128 px tile | 618 | 5 grazing beats | no task | 30.3 | P2 |
| 36 | `settlement.props.standing-stone` | `settlement-props` | mmorpg | P F D | 24 loose pieces, 20 boxes; flat colours | 452 | 32 placements | no task | 30.2 | P2 |
| 37 | `greyhaven.inn.roof` | `greyhaven-inn-v1` | mmorpg | F L D | flat colours, no textures | 572 | starter-hub building | no task | 30.0 | P2 |
| 38 | `outpost.kit.gable` | `outpost-kit` | mmorpg | P L | 15 loose pieces, 9 boxes | 250 | 50 placements | no task | 27.7 | P2 |
| 39 | `outpost.kit.roof-verge` | `outpost-kit` | mmorpg | P L | 40 loose pieces | 366 | 46 placements | no task | 27.2 | P2 |
| 40 | `greyhaven.wild.crow` | `greyhaven-wildlife` | mmorpg | P F L | rigid parts (docs); flat colours × 128 px tile | 536 | 3 grazing beats | no task | 26.4 | P2 |
| 41 | `outpost.kit.roof-wide` | `outpost-kit` | mmorpg | P L | 48 loose pieces, 8 boxes | 366 | 28 placements | no task | 24.4 | P2 |
| 42 | `greyhaven.farm.goat` | `greyhaven-farm-animals` | mmorpg | P F L | rigid parts (docs); flat colours × 128 px tile | 664 | 2 grazing beats | no task | 23.7 | P2 |
| 43–58 | `equipment.*`: `blasting-bomb`, `bow.long`, `crossbow`, `dagger.blackened`, `mace.flanged`, `quiver.back`, `shield.heater`, `shield.redbrand`, `spear.hollowpine-hunter`, `staff.bone`, `staff.crystal`, `staff.gnarled`, `sword.arming`, `sword.garricks-cleaver`, `throwing-knife`, `venom-flask` | `humanoid-equipment` | mmorpg | F D | modelled shapes (354–1,706 tris); flat colours, no textures | 354–1,706 | class/loot weapons | no task | 23.4 | P2 |
| 59 | `outpost.kit.wall-window` | `outpost-kit` | mmorpg | P | 27 loose pieces, 11 boxes | 650 | 181 placements | no task | 21.0 | P2 |
| 60 | `outpost.kit.gable-wide` | `outpost-kit` | mmorpg | P L | 15 loose pieces, 9 boxes | 250 | 14 placements | no task | 20.6 | P2 |
| 61 | `outpost.kit.roof-wide-verge` | `outpost-kit` | mmorpg | P L | 44 loose pieces | 390 | 14 placements | no task | 20.6 | P2 |
| 62 | `settlement.props.lantern-post` | `settlement-props` | mmorpg | P L D | 13 loose pieces, 9 boxes | 262 | 7 placements | no task | 20.4 | P2 |

**P3** (score 10–20, rank in brackets):

- `greyhaven-wildlife`: `songbird` (63), `wolf` (74), `rat` (79), `stag` (93)
- `humanoid-equipment`: `load.firewood` (64), `load.sack` (65), `cap.ranger` (96), `hat.straw` (97), `helm.ironcrest` (98), `load.basket-large` (99), `load.crate` (100), `load.hay` (101), `load.water-jug` (102), `tool.signal-horn` (103)
- `settlement-props`: `bed` (66), `hearth` (72), `washing-line` (73), `firewood` (75), `table` (76), `bench` (78), `cart` (81), `rug` (82), `stall` (83), `chest` (84), `scarecrow` (87), `crate` (88), `chair` (89), `signpost` (91), `well` (92), `weather-vane` (94), `bunting` (104)
- `outpost-kit`: `door` (67), `wall-door` (77), `corner` (85), `wall-half` (90), `chimney` (123)
- `greyhaven-inn-v1`: `door` (68)
- `greyhaven-marshal-house`: `furniture` (69), `roof` (70), `shell` (71)
- `sandstone-kit`: `gable-6` (80)
- `greyhaven-farm-animals`: `sheep` (86), `pig` (95)
- `shooter-robot-locomotion`: `track` (105)
- `shooter-combat-robot`: `fuel-tank` (106), `generator` (107), `leg` (108), `mount-rail.20x40` (109), `mount-rail.20x80` (110), `sensor` (111)
- `shooter-weapons`: `energy-blade` (112), `energy-rifle` (113), `flamethrower` (114), `grapple-hook` (115), `laser` (116), `rail-gun` (117), `rocket-launcher` (118), `shotgun` (119)
- `shooter-arena`: `bridge-canopy` (120), `hull-side-marked` (121)
- `river-stones`: `bed-1` (122)

**No provisional signs at their presence:** the Ranger figures, generic bodies, garment library, hair and textured hair
kits and the Redbrand kit (sculpted, skinned and textured); the nature bundle (already reworked under
[#962](https://github.com/moritzbrantner/asset-tooling/issues/962)), crag kit, limestone rocks, river stones, meadow,
shrine, wolf den, gatherables and discoveries (sculpted or atlas-textured, small or rare); the monuments, masonry and the
browser-only fortress (barely or not placed); the ambient cat, dog and rodent (Quaternius, refined under #780).

## Outside the kits

mmorpg still draws some units with no kit at all, which this inventory cannot rank by triangles but which have the
strongest provisional signal of all (mmorpg Atlas 6.2.i1470, "no stand-in models"):

- **Mirefin Lurker** (4 spawns) and **Hill Ogre** (3 spawns) are `mmorpg-presentation`'s procedural low-poly humanoid
  (`units/creatures.rs`, `creatures::humanoid`) in a family palette.
- **The summoned skeleton** is "a deliberately plain bone-white placeholder humanoid until the owner's undead art exists"
  (`units/mod.rs`).

Each needs a new kit (a creature on the humanoid or a new rig, with its clips), not a rework.

## Per kit: what a replacement needs

- **`greyhaven-wildlife`, recipe-built beasts** (boar, bear, lurker, spider, crayfish, badger, toad, bat, ram, lynx,
  adder; then rabbit, crow, songbird, duck, heron): **a new body per animal** in
  `adapters/blender/wildlife.py`, not a parameter rework. One merged, sculpted or CC0-adapted mesh with
  smooth weights on the existing armature and joint names (mmorpg's hurt tracks, reactions and collision read them),
  painted or baked albedo, normal and roughness instead of colour factors over the shared 128 px tile, enough triangles
  for a 1–2 m animal seen at 1–3 m in a fight (the Quaternius stag is 3,667), a `kit-lod-chain-v1` LOD chain
  ([#960](https://github.com/moritzbrantner/asset-tooling/issues/960)), and the clips reworked to the
  [combat animation standard](combat-animation-standard.md) for the new body (whole-body force, sharp contact, no limb
  through the body). Keep clip names and lengths unless mmorpg agrees a change, and re-record mmorpg's hurt-track
  goldens after publishing, as with the rat (#953 → mmorpg#1681). The boar and bear are #961; the others want one issue
  per animal or per pair. The Quaternius wolf, rat and stag are single sculpted bodies; they rank P3 only for their
  coat texture and can wait.
- **`humanoid-equipment`**: **a rework of `adapters/blender/held_items.py` and the weapon recipes**, item by item,
  starting with the class two-handers (`warhammer.maul`, `sword.great`, `axe.great`, `hammer.great`), the starter
  `spear.leaf` and `book.tome`, and the `arrow`: modelled heads, blades and hafts with bevels, wraps and wear, and
  textures (a shared trim sheet or atlas, AO/normal bakes), which lifts [`style-humanlike.md`](style-humanlike.md)'s
  factor-only rule for this kit; that rule change is the owner's call. Keep each item's grip, sockets, roles, strike
  frames and `humanoid-item` attachment so mmorpg's gameplay geometry export and clips still fit. 68 of the kit's 112
  entries (extra weapon silhouettes and hand tools) are not referenced by mmorpg; replace those only when the game uses
  them.
- **`settlement-props`**: **a rework of `adapters/blender/settlement_props.py`**, prop by prop, fence first (990
  placements: irregular split rails and posts with wear, an LOD chain, cheap enough to repeat), then the standing stone
  and the cottage furniture (bed, hearth, table, chair, chest). The kit's tiling textures are fine; the box construction
  is what reads as provisional. Atlas 5.1.i851 records the placed props as never visually accepted.
- **`greyhaven-inn-v1`**: **a rework onto textured materials**, as the Marshal's house already has (shell, roof,
  furniture), under the same owner decision on `style-humanlike.md`'s factor-only rule. The release is immutable
  (`-v1`), so a replacement ships as a new release and mmorpg switches `scripts/bundles.json` to it.
- **`outpost-kit`**: **a rework of the roof and gable modules** in `adapters/blender/outpost.py`: roofs and
  gables are flat slabs with box battens, 250–390 triangles across 6–8 m. The walls are textured and fine at their size. Material
  names must stay, because mmorpg's wear shader reads them.
- **`greyhaven-farm-animals`**: the goat and chicken are built like the wildlife originals and want the same new-body
  treatment (no combat clips); the Quaternius pig and sheep (P3) only their materials.
- **`greyhaven-marshal-house`, `sandstone-kit`** (P3): textured, but built from loose boxes or very few triangles
  (sandstone walls are 24 triangles carried by 2,048 px textures; the studio already asked for changes to its door).
  Review in the studio before any rework.
- **Shooter's `shooter-combat-robot`, `shooter-weapons`, `shooter-robot-locomotion`, `shooter-arena`** (P3): one
  material and a KTX2 atlas per kit, hard-surface parts on Shooter's cell grid, so the box construction is the style,
  not a shortcut. The weapons (478–872 triangles, on every robot) are the likeliest to want more detail. Shooter has no
  approved style capture yet ([combat-robot-kit.md](combat-robot-kit.md)); triage needs one before any rework.
