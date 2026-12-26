# Game sounds

The CC0 sound sets of six games. Each is a [sound bundle](sound-bundles.md) with its own recipe and its own rolling release, and replaces the generated tones the game started with.

| Release | Recipe | Clips | Tar |
| --- | --- | --- | --- |
| [`siege-sounds`](#siege-sounds) | [`src/siege-sounds.ts`](../src/siege-sounds.ts) | 33 | 2.2 MB |
| [`railhead-sounds`](#railhead-sounds) | [`src/railhead-sounds.ts`](../src/railhead-sounds.ts) | 9 | 0.6 MB |
| [`dustline-sounds`](#dustline-sounds) | [`src/dustline-sounds.ts`](../src/dustline-sounds.ts) | 22 | 1.6 MB |
| [`shade-sounds`](#shade-sounds) | [`src/shade-sounds.ts`](../src/shade-sounds.ts) | 29 | 1.0 MB |
| [`race-master-sounds`](#race-master-sounds) | [`src/race-master-sounds.ts`](../src/race-master-sounds.ts) | 27 | 2.5 MB |
| [`household-sounds`](#household-sounds) | [`src/household-sounds.ts`](../src/household-sounds.ts) | 22 | 0.8 MB |

- **Swapping the manifest.** Voice limits, cooldowns, pitch jitter, spatial flags and attenuation are the ones each game used with its tones. Cue names all have a dot (`car.skid`), as the descriptor demands, and a chord the tones built from several cues is one clip. Load the `<release>.sound-manifest` entry with game-audio's `SoundManifest::from_json`; clip URLs are relative to the extracted bundle.
- **Mix.** The gains put each cue's loudest 100 ms about 3 dB under the tone it replaces, or at 0 dB where the clip is too quiet for that. They were set by measurement; nobody has listened to the sets in the games yet.
- **Sources.** Packs and single files from OpenGameArt, previews from Freesound, and the Kenney members already in the catalog. All are CC0. [`src/game-sound-sources.ts`](../src/game-sound-sources.ts) names those the games share.
- **Release.** CI publishes each when a change to its recipe merges ([Publishing a rolling release](../README.md#publishing-a-rolling-release)).
- **Build.** `bun scripts/build-<release>.ts --out <directory>`.

In the tables below, gains are in dB, and *(at 0.7×)* means the source runs at that [rate](sound-bundles.md#the-recipe), so it is slower and lower.

## siege-sounds

For Siege. Heavy timber, falling stone, bows and people.

| Clip | ms | Gain | Sounds like | Source |
| --- | --- | --- | --- | --- |
| `engine.loosed.1` | 882 | -3 | timber creaking under load | Tree Creaking, 1.2–1.95 s (at 0.85×) + 100 CC0 metal and wood SFX — wood_squeak_01 (at 0.7×) |
| `engine.loosed.2` | 900 | -3 | timber creaking under load | Tree Creaking, 0.23–1 s (at 0.85×) + 100 CC0 metal and wood SFX — wood_squeak_02 (at 0.7×) |
| `engine.released.1` | 360 | -5 | a long, low whoosh | RPG Sound Pack — swing (at 0.45×) + 100 CC0 SFX #2 — sfx100v2_air_03 (at 0.6×) |
| `engine.released.2` | 376 | -5 | a long, low whoosh | RPG Sound Pack — swing3 (at 0.45×) + 100 CC0 SFX #2 — sfx100v2_air_03 (at 0.55×) |
| `engine.adjusted.1` | 120 | -10 | small wooden click | 80 CC0 RPG SFX — wood_01 |
| `engine.adjusted.2` | 120 | -10 | small wooden click | 80 CC0 RPG SFX — wood_02 |
| `stone.fell.1` | 450 | -5 | heavy thud with some grit | Impact Sounds — impactSoft_heavy_000 (at 0.65×) + 75 CC0 breaking / falling / hit sfx — bfh1_rock_falling_07 (at 0.7×) |
| `stone.fell.2` | 450 | -5 | heavy thud with some grit | Impact Sounds — impactSoft_heavy_001 (at 0.65×) + 75 CC0 breaking / falling / hit sfx — bfh1_rock_falling_04 (at 0.7×) |
| `stone.fell.3` | 450 | -5 | heavy thud with some grit | Impact Sounds — impactSoft_heavy_002 (at 0.65×) + 100 CC0 SFX #2 — sfx100v2_stones_03 (at 0.7×) |
| `stone.struck.1` | 1111 | 0 | deep crash with stone breaking away | Sci-Fi Sounds — explosionCrunch_000 (at 0.7×) + Impact Sounds — impactPunch_heavy_000 (at 0.5×) + 75 CC0 breaking / falling / hit sfx — bfh1_rock_breaking_02 (at 0.75×) |
| `stone.struck.2` | 1200 | 0 | deep crash with stone breaking away | Sci-Fi Sounds — explosionCrunch_001 (at 0.7×) + Impact Sounds — impactPunch_heavy_001 (at 0.5×) + 80 CC0 RPG SFX — stones_03 (at 0.75×) |
| `stone.struck.3` | 1200 | 0 | deep crash with stone breaking away | Sci-Fi Sounds — explosionCrunch_003 (at 0.7×) + Impact Sounds — impactPunch_heavy_002 (at 0.5×) + 80 CC0 RPG SFX — stones_02 (at 0.75×) |
| `block.broke.1` | 442 | 0 | stone cracking | 75 CC0 breaking / falling / hit sfx — bfh1_rock_breaking_03 |
| `block.broke.2` | 364 | 0 | stone cracking | 100 CC0 SFX #2 — sfx100v2_stones_01 |
| `block.broke.3` | 350 | 0 | stone cracking | 100 CC0 SFX #2 — sfx100v2_stones_02 |
| `block.broke.4` | 248 | 0 | stone cracking | 75 CC0 breaking / falling / hit sfx — bfh1_rock_falling_07 |
| `gate.rammed.1` | 689 | 0 | great wooden boom | Impact Sounds — impactWood_heavy_000 (at 0.45×) + 100 CC0 metal and wood SFX — wood_slam_01 (at 0.6×) |
| `gate.rammed.2` | 699 | 0 | great wooden boom | Impact Sounds — impactWood_heavy_001 (at 0.45×) + 100 CC0 metal and wood SFX — wood_slam_02 (at 0.6×) |
| `gate.rammed.3` | 646 | 0 | great wooden boom | Impact Sounds — impactWood_heavy_000 (at 0.5×) + 100 CC0 metal and wood SFX — wood_slam_03 (at 0.6×) |
| `gate.opened.1` | 1562 | 0 | timber splintering and falling, iron fittings clattering | Impact Sounds — impactWood_heavy_001 (at 0.4×) + 100 CC0 metal and wood SFX — wood_breaking_01 (at 0.7×) + 100 CC0 metal and wood SFX — wood_breaking_02 (at 0.6×) + 100 CC0 metal and wood SFX — wood_falling_05 (at 0.6×) + 100 CC0 metal and wood SFX — metal_falling_02 (at 0.8×) |
| `crew.heaved.1` | 384 | -11 | men grunting with effort | Male Grunt/Yelling sounds — 3grunt1 + Male Grunt/Yelling sounds — 1yell9 (at 0.95×) |
| `crew.heaved.2` | 450 | -11 | men grunting with effort | Male Grunt/Yelling sounds — 3yell4 + Male Grunt/Yelling sounds — 3grunt4 (at 0.9×) |
| `bow.shot.1` | 303 | -16 | bowstring | Battle Sound Effects — Bow |
| `bow.shot.2` | 272 | -16 | bowstring | Battle Sound Effects — Bow (at 1.12×) |
| `tower.shot.1` | 500 | 0 | heavy bow and the slam of its arms | Battle Sound Effects — Bow (at 0.55×) + 100 CC0 metal and wood SFX — wood_slam_04 (at 0.8×) |
| `person.hurt.1` | 491 | -17 | a man's short cry | Male Grunt/Yelling sounds — 3yell3 |
| `person.hurt.2` | 412 | -17 | a man's short cry | Male Grunt/Yelling sounds — 1yell1 |
| `person.hurt.3` | 432 | -17 | a man's short cry | Male Grunt/Yelling sounds — 2yell1 |
| `person.hurt.4` | 600 | -17 | a man's short cry | Male Grunt/Yelling sounds — yell7 |
| `garrison.mended.1` | 260 | -3 | mallet on wood | 100 CC0 metal and wood SFX — wood_hammer_01 |
| `garrison.mended.2` | 223 | -3 | mallet on wood | 100 CC0 metal and wood SFX — wood_hammer_02 |
| `siege.won.1` | 3300 | -10 | war horn | Their Coming (generic horn sound) |
| `siege.lost.1` | 3400 | -2 | war drums dying away | Horde War Drums loop, 0–3.6 s |

## railhead-sounds

For Railhead. Steam whistles, a track gang's hammers, coins and a station bell.

| Clip | ms | Gain | Sounds like | Source |
| --- | --- | --- | --- | --- |
| `train.depart.1` | 1300 | -16 | steam whistle | Steam whistle (steam_whistle) |
| `train.depart.2` | 1300 | -16 | steam whistle | Steam whistle (steamwhistle) |
| `trade.paid.1` | 341 | -1 | a few coins | 80 CC0 RPG SFX — item_coins_01 |
| `trade.paid.2` | 500 | -1 | a few coins | 80 CC0 RPG SFX — item_coins_02 |
| `trade.paid.3` | 453 | -1 | a few coins | 80 CC0 RPG SFX — item_coins_03 |
| `track.built.1` | 450 | -3 | hammer on a spike in ballast | 100 CC0 metal and wood SFX — hammer_01 + Impact Sounds — impactMining_000 (at 0.8×) |
| `track.built.2` | 450 | -3 | hammer on a spike in ballast | 100 CC0 metal and wood SFX — hammer_02 + Impact Sounds — impactMining_001 (at 0.8×) |
| `ui.refused.1` | 139 | -5 | short low denial | Interface Sounds — error_008 |
| `news.bell.1` | 1174 | -3 | station bell, struck once | 100 CC0 SFX — bell_01 |

## dustline-sounds

For Dustline. Recorded rifles, scrap-metal explosions and a siren.

| Clip | ms | Gain | Sounds like | Source |
| --- | --- | --- | --- | --- |
| `shot.rifle.1` | 380 | -14 | single rifle shot | Gunshot Sounds — mosin, 0.415–0.9 s |
| `shot.rifle.2` | 380 | -14 | single rifle shot | Gunshot Sounds — mosin, 3.545–4.03 s |
| `shot.rifle.3` | 380 | -14 | single rifle shot | Gunshot Sounds — mosin, 8.825–9.31 s |
| `shot.rifle.4` | 380 | -14 | single rifle shot | Gunshot Sounds — mosin, 12.155–12.64 s |
| `shot.gun.1` | 280 | -9 | heavier, shorter shot | Gunshot Sounds — sks, 2.265–2.6 s (at 0.85×) + Impact Sounds — impactPunch_heavy_000 (at 0.9×) |
| `shot.gun.2` | 280 | -9 | heavier, shorter shot | Gunshot Sounds — sks, 7.685–8.02 s (at 0.85×) + Impact Sounds — impactPunch_heavy_001 (at 0.9×) |
| `shot.gun.3` | 280 | -9 | heavier, shorter shot | Gunshot Sounds — sks, 11.435–11.77 s (at 0.85×) + Impact Sounds — impactPunch_heavy_002 (at 0.9×) |
| `person.fell.1` | 400 | -5 | body on dry ground | Impact Sounds — impactSoft_heavy_000 + Impact Sounds — impactSoft_medium_000 |
| `person.fell.2` | 400 | -5 | body on dry ground | Impact Sounds — impactSoft_heavy_001 + Impact Sounds — impactSoft_medium_001 |
| `person.fell.3` | 400 | -5 | body on dry ground | Impact Sounds — impactSoft_heavy_002 + Impact Sounds — impactSoft_medium_002 |
| `building.destroyed.1` | 1500 | 0 | explosion with sheet metal coming down | Sci-Fi Sounds — explosionCrunch_003 (at 0.85×) + Sci-Fi Sounds — lowFrequency_explosion_001 + 100 CC0 metal and wood SFX — metal_falling_01 (at 0.8×) |
| `building.destroyed.2` | 1500 | 0 | explosion with sheet metal coming down | Sci-Fi Sounds — explosionCrunch_001 (at 0.85×) + Sci-Fi Sounds — lowFrequency_explosion_000 + 100 CC0 metal and wood SFX — metal_falling_02 (at 0.8×) |
| `building.placed.1` | 247 | -4 | hammer on scrap metal | 100 CC0 metal and wood SFX — hammer_01 |
| `building.placed.2` | 189 | -4 | hammer on scrap metal | 100 CC0 metal and wood SFX — hammer_02 |
| `building.placed.3` | 195 | -4 | hammer on scrap metal | 100 CC0 metal and wood SFX — hammer_03 |
| `news.good.1` | 915 | -16 | two rising steel notes | 85 Short music jingles — jingles_STEEL00 |
| `news.alarm.1` | 1800 | -13 | siren winding up | Sirens and Alarm Noise, 0.14–2.1 s |
| `ui.click.1` | 47 | -9 | small click | Interface Sounds — click_001 |
| `ui.order.1` | 176 | -13 | soft tap | Interface Sounds — drop_002 |
| `ui.refused.1` | 139 | -6 | short low denial | Interface Sounds — error_008 |
| `match.won.1` | 3300 | -11 | war horn | Their Coming (generic horn sound) |
| `match.lost.1` | 3400 | -2 | war drums dying away | Horde War Drums loop, 0–3.6 s |

## shade-sounds

For Shade. A quiet workshop: floorboards, clockwork, a breath of air into the wall.

| Clip | ms | Gain | Sounds like | Source |
| --- | --- | --- | --- | --- |
| `wall.in.1` | 1500 | -3 | air drawn in over a deep, soft gong | 100 CC0 SFX #2 — sfx100v2_air_02 (at 0.45×) + 100 CC0 SFX — gong_01 (at 0.4×) |
| `wall.out.1` | 1200 | -5 | a shorter breath and a brighter gong | 100 CC0 SFX #2 — sfx100v2_air_03 (at 0.4×) + 100 CC0 SFX — gong_01 (at 0.6×) |
| `step.room.1` | 197 | -14 | shoe on floorboards | 100 CC0 SFX #2 — sfx100v2_footstep_wood_01 (at 1×) |
| `step.room.2` | 218 | -14 | shoe on floorboards | 100 CC0 SFX #2 — sfx100v2_footstep_wood_01 (at 0.9×) |
| `step.room.3` | 192 | -14 | shoe on floorboards | 100 CC0 SFX #2 — sfx100v2_footstep_wood_02 (at 1×) |
| `step.room.4` | 212 | -14 | shoe on floorboards | 100 CC0 SFX #2 — sfx100v2_footstep_wood_02 (at 0.9×) |
| `step.wall.1` | 82 | -14 | light, dry step on plaster | Impact Sounds — footstep_concrete_000 (at 1.25×) |
| `step.wall.2` | 84 | -14 | light, dry step on plaster | Impact Sounds — footstep_concrete_001 (at 1.25×) |
| `step.wall.3` | 88 | -14 | light, dry step on plaster | Impact Sounds — footstep_concrete_002 (at 1.25×) |
| `step.wall.4` | 86 | -14 | light, dry step on plaster | Impact Sounds — footstep_concrete_003 (at 1.25×) |
| `figure.land.1` | 235 | -4 | soft thud on boards | Impact Sounds — impactPlank_medium_000 (at 0.8×) + Impact Sounds — impactSoft_medium_000 (at 0.8×) |
| `figure.land.2` | 241 | -4 | soft thud on boards | Impact Sounds — impactPlank_medium_004 (at 0.8×) + Impact Sounds — impactSoft_medium_001 (at 0.8×) |
| `figure.hold.1` | 204 | -11 | leather on a handle | RPG Audio — handleSmallLeather |
| `thing.push.1` | 240 | -19 | wood dragged over boards | Scrapes — scrape-1, 0.1–0.34 s |
| `thing.push.2` | 240 | -19 | wood dragged over boards | Scrapes — scrape-1, 0.34–0.58 s |
| `thing.push.3` | 240 | -19 | wood dragged over boards | Scrapes — scrape-1, 0.58–0.82 s |
| `thing.crank.1` | 140 | -18 | clockwork ratchet | Clock Wind Sounds (singlewind1) |
| `thing.shutter.1` | 323 | -1 | wooden flap falling shut | 100 CC0 metal and wood SFX — wood_close_01 |
| `thing.shutter.2` | 274 | -1 | wooden flap falling shut | 100 CC0 metal and wood SFX — wood_close_02 |
| `clock.tick.1` | 67 | -25 | clock tick and tock | Ticking Clock — clock-1, 0.12–0.32 s |
| `clock.tick.2` | 87 | -25 | clock tick and tock | Ticking Clock — clock-1, 1.15–1.35 s |
| `thing.roll.1` | 260 | -26 | small wheels on a rail | 30 CC0 SFX loops — rolling, 0.05–0.31 s |
| `thing.roll.2` | 260 | -26 | small wheels on a rail | 30 CC0 SFX loops — rolling, 0.31–0.57 s |
| `thing.roll.3` | 260 | -26 | small wheels on a rail | 30 CC0 SFX loops — rolling, 0.57–0.83 s |
| `thing.swing.1` | 433 | -14 | slow creak of a hook | 100 CC0 metal and wood SFX — wood_squeak_01 (at 0.7×) |
| `thing.swing.2` | 370 | -14 | slow creak of a hook | 100 CC0 metal and wood SFX — wood_squeak_02 (at 0.7×) |
| `ui.refused.1` | 250 | -13 | dull knock | Impact Sounds — impactWood_medium_000 (at 0.7×) |
| `figure.back.1` | 1000 | -11 | two falling steel notes | 85 Short music jingles — jingles_STEEL06 |
| `room.solved.1` | 909 | -6 | three rising steel notes, echoed an octave up | 85 Short music jingles — jingles_STEEL10 + 85 Short music jingles — jingles_STEEL10 (at 2×) |

## race-master-sounds

For Race Master. A recorded racing engine in fourteen looping notes, tyres on tarmac and dirt, steel-drum signals. Cue `engine.A` is the lowest note, `engine.N` the highest.

| Clip | ms | Gain | Sounds like | Source |
| --- | --- | --- | --- | --- |
| `engine.a.1` to `engine.n.1` | 887 to 183 | -22 | racing engine under load (loop) | racing car engine sound loops (loop_5) (at 0.68× to 3.09×) |
| `car.wind.1` | 6200 | -25 | rush of air (loop) | 30 CC0 SFX loops — noise_01 |
| `car.skid.1` | 2100 | -28 | tyres squealing (loop) | Chrysler LHS tire squeal 04, 10.9–13.5 s |
| `car.gravel.1` | 5000 | -12 | tyres on loose gravel (loop) | auto car driving on gravel, 9–15 s |
| `car.land.1` | 450 | -4 | tyres and springs taking the weight | Impact Sounds — impactSoft_heavy_000 (at 0.6×) + Impact Sounds — impactPlate_medium_000 (at 0.7×) |
| `car.land.2` | 450 | -4 | tyres and springs taking the weight | Impact Sounds — impactSoft_heavy_002 (at 0.6×) + Impact Sounds — impactPlate_medium_000 (at 0.75×) |
| `car.hit.1` | 500 | -5 | bodywork crunching | 100 CC0 metal and wood SFX — metal_slam_01 (at 0.85×) + Impact Sounds — impactPunch_heavy_000 (at 0.7×) |
| `car.hit.2` | 500 | -5 | bodywork crunching | 100 CC0 metal and wood SFX — metal_sheet_06 (at 0.8×) + Impact Sounds — impactPunch_heavy_001 (at 0.7×) |
| `track.pad.1` | 700 | -13 | a thruster's kick | Sci-Fi Sounds — thrusterFire_002, 0.3–1 s + 100 CC0 SFX #2 — sfx100v2_air_02 (at 0.8×) |
| `race.go.1` | 500 | -11 | bright steel chord | 85 Short music jingles — jingles_STEEL08 |
| `race.split.1` | 915 | -8 | two rising steel notes | 85 Short music jingles — jingles_STEEL00 |
| `race.back.1` | 900 | -10 | two falling steel notes | 85 Short music jingles — jingles_STEEL06 |
| `race.miss.1` | 1100 | -14 | steel notes stepping down | 85 Short music jingles — jingles_STEEL07 |
| `race.won.1` | 1369 | -6 | rising steel-drum flourish | 85 Short music jingles — jingles_STEEL02 |

## household-sounds

For Household. A kitchen, running water and people who murmur.

| Clip | ms | Gain | Sounds like | Source |
| --- | --- | --- | --- | --- |
| `ui.click.1` | 47 | -10 | small click | Interface Sounds — click_001 |
| `ui.order.1` | 176 | -9 | soft tap | Interface Sounds — drop_003 |
| `ui.refused.1` | 139 | -5 | short low denial | Interface Sounds — error_008 |
| `home.money.1` | 308 | -2 | coins in a hand | RPG Audio — handleCoins2 |
| `home.money.2` | 341 | -2 | coins in a hand | 80 CC0 RPG SFX — item_coins_01 |
| `home.built.1` | 204 | 0 | wooden knock | 100 CC0 metal and wood SFX — wood_hit_01 |
| `home.built.2` | 266 | 0 | wooden knock | 100 CC0 metal and wood SFX — wood_hit_04 |
| `home.built.3` | 186 | 0 | wooden knock | 100 CC0 metal and wood SFX — wood_hit_06 |
| `kitchen.chop.1` | 101 | -9 | knife on a board | Impact Sounds — impactWood_light_000 (at 1.2×) + RPG Audio — knifeSlice, 0.18–0.3 s (at 1.4×) |
| `kitchen.chop.2` | 106 | -9 | knife on a board | Impact Sounds — impactWood_light_002 (at 1.2×) + RPG Audio — knifeSlice2, 0.2–0.32 s (at 1.4×) |
| `home.water.1` | 880 | -19 | running water | 30 CC0 SFX loops — water_flowing, 0.02–0.9 s |
| `home.water.2` | 880 | -19 | running water | 30 CC0 SFX loops — water_flowing, 0.96–1.84 s |
| `kitchen.sizzle.1` | 900 | -14 | food sizzling in a pan | Egg frying in pan, 4.2–5.1 s |
| `kitchen.sizzle.2` | 900 | -14 | food sizzling in a pan | Egg frying in pan, 4.8–5.7 s |
| `kitchen.sizzle.3` | 900 | -14 | food sizzling in a pan | Egg frying in pan, 6.3–7.2 s |
| `talk.murmur.1` | 243 | -11 | a mumbled syllable | dialogue_mumble_huh |
| `talk.murmur.2` | 247 | -11 | a mumbled syllable | dialogue_mumble_heh |
| `talk.murmur.3` | 204 | -11 | a mumbled syllable | dialogue_mumble_hah |
| `talk.murmur.4` | 216 | -11 | a mumbled syllable | dialogue_mumble_haeh |
| `talk.murmur.5` | 198 | -11 | a mumbled syllable | dialogue_mumble_huuh |
| `talk.well.1` | 562 | -18 | two plucked notes going up | 85 Short music jingles — jingles_PIZZA08 |
| `talk.badly.1` | 560 | -15 | two plucked notes going down | 85 Short music jingles — jingles_PIZZA09 |
