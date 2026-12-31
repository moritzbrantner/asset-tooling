# Animal animations

The rolling release `animal-animations` holds rigged animals with their whole set of clips. A game takes one release for a living farm: each animal is one entry with its mesh, one baked material, one skeleton and every clip.

- **Entries:** `animal.<name>/default`, for example `animal.cow/default`.
- **Frame:** metres, +Y up, the head faces **+Z**, the origin is on the ground at the middle of the standing animal. The size is the animal's real size; scale the root for variety.
- **Two ways to get it:** the tar holds every entry; beside it lie one meshopt GLB per animal with KTX2 textures (`animal.cow.default.glb`, 0.3 to 0.8 MB), its catalogue and `animal-animations.index.json`, so a browser game fetches only its animals.
- **Clips are made in place.** The game moves the root, at the speed or along the way the catalogue gives.
- **Attachments:** every entry carries its `animation-catalogue` (`animation-catalogue-v1`, the schema the humanoid kit uses, [`src/animation-catalogue.ts`](../src/animation-catalogue.ts)); the first entry also carries `animal-animations-descriptor` with every animal's size, mass, triangles and sockets.

**[See them all move](https://moritzbrantner.github.io/asset-tooling/animations/#kit=animals)** on the Animation kit page: pick an animal and a clip, or move one slider from standing to full speed. The ground goes by at the clip's own speed (one-metre squares, ten centimetres under the small birds), and rings and bars show which feet stand. A clip with a way of its own moves the animal over the ground instead.

## The animals

| Entry | Profile | Mesh from |
| --- | --- | --- |
| `cow`, `cow-brown`, `calf` | hoofed quadruped | Quaternius *Ultimate Animated Animals*, `Cow` (CC0) |
| `horse`, `donkey`, `camel` | hoofed quadruped | the same pack, `Horse`, `Donkey`; the camel is the horse with its own proportions and a hump |
| `goat`, `deer`, `stag` | hoofed quadruped | the same pack, `Deer`; horns, beard and antlers are the kit's |
| `sheep`, `lamb`, `pig` | hoofed quadruped | Quaternius *Farm Animals*, `Sheep`, `Pig` (CC0) |
| `dog`, `dog-small` | pawed quadruped | *Ultimate Animated Animals*, `ShibaInu` |
| `wolf`, `dog-shepherd`, `fox` | pawed quadruped | the same pack, `Wolf`, `Fox` |
| `cat` | pawed quadruped | Quaternius *Animal Pack Vol. 2*, `Cat` (CC0) |
| `chicken`, `chick`, `goose`, `crow` | bird | original |
| `zoo.animal.zebra`, `.giraffe`, `.tiger`, `.elephant`, `.capybara` (variant `gaits`) | rigid joints | the [expressive zoo animals](https://github.com/moenarch-games/zoo/blob/main/kits/zoo-animals.md) |

**Few triangles, the rest in the maps** ([the rule](kit-standard.md#creatures-and-characters)). The CC0 models and the kit's own birds are 400 to 900 triangles in the file. The CC0 mesh is only the bake source: the game mesh is rings laid along the bones, with loops at the joints, fitted to it by rays ([`animal_skins.py`](../adapters/blender/animal_skins.py)). On the dense copy the recipe then sculpts shoulder blades, haunches, ribs, tendons, eyelids, nostrils, the mouth, cloven hooves or toes and the clumps of the coat, paints the coat, and bakes all of it into one colour map, one tangent-space normal map and one packed map per animal (512 px, 256 px for the small ones).

A young animal is not a scaled adult, and a breed is not a recoloured one: `calf`, `lamb`, `goat` and the dogs give the trunk, neck, head and legs their own proportions.

## Load it and drive it

```ts
const catalogue = JSON.parse(attachment("animal.cow", "animation-catalogue"));
const gaits = catalogue.gaits[0].clips;            // [{ name: "Walk", metresPerSecond, phaseSeconds }, { name: "Trot", … }, …], slowest first
```

**Speed to gait.** Pick the two gaits the speed lies between, weigh them by how close they are, and run both at the same phase, each `phaseSeconds` into its loop: there its feet land closest to those of the gait before it. A stride takes `seconds` at `metresPerSecond`; at another speed play it `speed / metresPerSecond` times as fast. Below the walk's speed slow the walk down to about half; below that, stop. An animal looks best near a gait's own speed: change the gait at about the middle between two rather than blending them for long.

```ts
const i = Math.max(0, gaits.findLastIndex((gait) => speed >= gait.metresPerSecond));
const next = gaits[i + 1] ?? gaits[i];
const share = next === gaits[i] ? 0 : (speed - gaits[i].metresPerSecond) / (next.metresPerSecond - gaits[i].metresPerSecond);
// phase runs from 0 to 1 once a stride
play(gaits[i].name, { weight: 1 - share, time: (phase * secondsOf(gaits[i]) + gaits[i].phaseSeconds) % secondsOf(gaits[i]) });
play(next.name, { weight: share, time: (phase * secondsOf(next) + next.phaseSeconds) % secondsOf(next) });
```

**Clips that go somewhere else** carry `root`: rows of `[seconds, metres ahead, metres to the left, degrees to the left]`. Move the root along them while the clip plays, and the feet stand still. In a clip that leaves the ground (`TakeOff`, `Land`) a fifth number is the metres up. `WalkStart` ends where `Walk` begins and `WalkStop` begins there; `TurnLeft` and `TurnRight` are a quarter turn on the spot and chain. `WalkLeft` and `WalkRight` loop on a circle at `turnDegreesPerSecond`.

**Layers.** `EarFlick`, `TailSwish` and a dog's `TailWag` key only the ears or the tail and start at rest. Add them over any other clip (three.js: `AnimationUtils.makeClipAdditive(clip)`).

**What follows what.** `after` and `before` name the clips a one-shot clip continues without a blend: `Idle` > `LieDown` > `Rest` > `FallAsleep` > `Sleep` > `WakeUp` > `Rest` > `GetUp` > `Idle`; `Idle` > `SitDown` > `Sit` > `SitUp`; `Idle` > `Startle` > `Flee` > `Gallop`; `Canter` > `Jump` > `Canter`; `Idle` > `TakeOff` > `Fly` and `Glide` > `Land` > `Idle`. `Groom` and `Scratch` of dogs and cats begin and end sitting. Everything else begins and ends in `Idle`'s first pose.

**Events** mark when something happens: `strike` in an attack, `call`, `peck`, `takeoff`, `land`.

**A herd out of step:** start each animal's `Idle` at a random time and give each its own look and ear flicks.

## Clips

| | Clips |
| --- | --- |
| Every quadruped, moving | `Walk`, `Trot`, `Canter`, `Gallop`, `WalkBack`, `WalkLeft`, `WalkRight`, `WalkStart`, `WalkStop`, `TurnLeft`, `TurnRight`, `Jump`, `Flee` |
| Standing | `Idle`, `LookAround`, `Eat`, `Drink`, `Sniff`, `Shake`, `Groom`, `Petted`, `Call`, `Startle` |
| Lying | `LieDown`, `Rest`, `FallAsleep`, `Sleep`, `WakeUp`, `GetUp`; a horse or donkey sleeps standing |
| Fighting | `Butt` (cattle, sheep, goat, deer), `Kick` (horse, donkey, cow, camel), `Bite` and `Pounce` (dogs, cat, wolf, fox), `HitLeft`, `HitRight`, `Death` |
| Dogs, cat, wolf, fox | also `SitDown`, `Sit`, `SitUp`, `Scratch`; dogs `PlayBow` and `TailWag` |
| Birds | `Idle`, `LookAround`, `Walk`, `Run`, `WalkBack`, `TurnLeft`, `TurnRight`, `Eat`, `Drink`, `Preen`, `Flap`, `Shake`, `Call`, `LieDown`, `Rest`, `Brood`, `Sleep`, `GetUp`, `Startle`, `HitLeft`, `HitRight`, `Death`; the hens `ScratchGround` |
| Goose, crow | also `TakeOff`, `Fly`, `Glide`, `Land`, `Perch` |
| Layers | `EarFlick`, `TailSwish`, `TailWag` |

Animals do these in their own way. Cattle, sheep, goats, deer and camels kneel down in front and rise behind first; horses rise in front first; dogs and cats sit on the way. In `Fly` and `Glide` the origin stays where the ground was under the standing bird, so a game lifts the root to the height it flies at; in `Perch` it is the branch.

### Gaits are data

[`animal-gaits.json`](../adapters/blender/animal-gaits.json) holds one table per gait: when each foot comes down (share of the stride), how long it stands (duty factor), how high it lifts, how far it folds and rolls over its toe, the body's spring, sway, roll and nod, and how much the spine bends. The generator in [`animal_clips.py`](../adapters/blender/animal_clips.py) turns a table into a clip for an animal's own legs:

| Gait | Footfalls | Duty factor |
| --- | --- | --- |
| `Walk` | four beats, lateral sequence: each forefoot a quarter of a stride after the hind foot of its side | 0.62 |
| `Amble`, `Pace` (camel) | the two feet of a side almost together | 0.62, 0.42 |
| `Trot` | two beats, diagonal pairs | 0.39 |
| `Canter` | three beats on the left lead, one suspension | 0.36 |
| `Gallop` | four beats, transverse (horse, cattle) or rotary with two suspensions (dogs, cats, deer) | 0.21 to 0.26 |

- The speed of a gait follows the hip height *h* by the same Froude number (speed² / g·h) in every animal: 0.19 for a walk, 1 for a trot, 2.2 for a canter, 5.5 for a gallop. The stride is Alexander's: 2.3 *h* · Froude^0.3.
- Weight shows through `heft`: a heavy animal springs less, rolls and nods more, and walks slower against its size.

The numbers come from Hildebrand's gait diagrams (1965, 1977), the tables of horse gaits in Vincelette 2021 ([doi 10.5194/fr-24-151-2021](https://doi.org/10.5194/fr-24-151-2021)), Alexander 1976 and Heglund and Taylor 1988; the file names them. No CC0 motion capture of animals was found (#1324), so none is claimed.

### What fails the build

The clips are measured on the finished file, between the keys too ([`src/animal-animations.ts`](../src/animal-animations.ts)):

- a planted foot slides or lifts more than 3 mm plus 4 mm per metre of hip height (twice that in contacts under 0.2 s);
- the planted feet's speed differs from the stated one by more than 2 %;
- a loop does not close (0.75°, 2 mm);
- a leg's middle joint bends the wrong way;
- the body sinks into the ground (a lying one may press into the grass a little).

## Skeleton profiles

[`animal_rig.py`](../adapters/blender/animal_rig.py) holds them. +X is ahead while an animal is built, +Z in the file. Every joint turns about the animal's own left when it pitches.

**Hoofed and pawed quadruped**, 29 joints:

```
Body > Spine > Chest > Neck > Neck2 > Neck3 > Head > Jaw, EarL, EarR
Body > Tail > Tail2 > Tail3
Chest > ShoulderF* > LegF* > ShinF* > PawF*      (* L, R)
Body  > ShoulderH* > LegH* > ShinH* > PawH*
```

The names are the same, the anatomy is not. A hoofed foreleg's `Leg` is the forearm and `Shin` the cannon, so its middle joint is the knee and folds forward. A pawed foreleg's `Leg` is the upper arm and `Shin` the forearm, so its middle joint is the elbow and points back. In every hind leg `Leg` runs from the stifle to the hock, and `Shin` from the hock down.

**Bird**, 21 joints: `Body > Neck > Neck2 > Neck3 > Head > Jaw`, `Tail`, `Wing* > WingMid* > WingTip*` and `Shoulder* > Leg* > Shin* > Paw*`. The wings are modelled spread and folded by the clips.

Existing animals map onto it like this:

| Here | [Shared quadruped](greyhaven-wildlife.md#bear-and-boar-on-the-shared-quadruped-961) (boar, bear, badger, lynx, ram) | Quaternius *Ultimate Animated Animals* (cow, horse, deer, wolf, …) | [`quadruped-rigid`](quadruped-rigid.md) (zoo) |
| --- | --- | --- | --- |
| `Body`, `Spine`, `Chest` | the same | `Back` + `Torso`, `Torso2`, `Torso3` | `body` |
| `Neck`, `Neck2`, `Neck3` | `Neck` | `Neck1`, `Neck2`, `Neck3` | `neck` |
| `Head`, `Jaw`, `EarL/R` | the same | `Head`, –, `Ear1`–`Ear4` | `head`, –, `ear_left/right` |
| `Tail`, `Tail2`, `Tail3` | `Tail`, `Tail2` | `Tail1`–`Tail8` in thirds | `tail` |
| `Shoulder*`, `Leg*`, `Shin*`, `Paw*` | the same | `FrontShoulder` or `BackLeg`, `…UpperLeg`, `…LowerLeg`, `IK…Leg` + `FF` | `leg_N`, –, `leg_N_lower`, – |

The authoring rig puts stock Blender constraints on it: inverse kinematics with a pole target on the two middle bones of each leg, and Copy Rotation for the foot. A clip places the body and the feet; the constraints are baked to plain keys, 60 samples a second, kept only where the motion needs them.

## Cartoon animals on rigid joints

Zoo's animals are rigid parts on joints, without a skin ([`quadruped-rigid`](quadruped-rigid.md)). [`animal_zoo.py`](../adapters/blender/animal_zoo.py) lets them take the same gait tables: it builds the animal as the zoo recipe does, replaces its `walk`, and adds `trot`, `gallop`, `walk_back`, `turn_left` and `turn_right`. `idle`, `feed` and `rest` stay, and every clip keys the same joints, so they cross-fade. A leg here is a hip and a knee, so it is solved directly; a wide paw rolls over its edge.

They are the entries `zoo.animal.<name>/gaits` of this release, face **+X** as the zoo members do and pass the same profile checks. The `zoo-animals` release is unchanged; adopting them is Zoo's choice ([zoo#112](https://github.com/moenarch-games/zoo/issues/112)). The flamingo and the penguin are not covered: their two-legged profile would need the birds' tables on rigid joints.

## Add an animal, a breed or a clip

1. **An animal** is an entry in `SPECIES` ([`animal_species.py`](../adapters/blender/animal_species.py)): its source, `height`, `mass`, `heft`, temperament and coat. An *Ultimate Animated Animals* source needs nothing more; a source with a coarser rig also lists its joints in side view (`joints`). List it in `ANIMALS` ([`scripts/build-animal-animations.ts`](../scripts/build-animal-animations.ts)).
2. **A breed or an age** is `kin("dog", …)` with other `shape` factors (length and thickness of the trunk, neck, head, legs, tail) and colours.
3. **A gait** is a table in `animal-gaits.json`. **A behaviour** is a function in [`animal_behaviours.py`](../adapters/blender/animal_behaviours.py) that returns a pose for a time: where the body goes, how the spine, neck, head, ears and tail turn, and where each foot stands. Add it to the plan at the end of the file and its family to `ANIMAL_FAMILIES`.

Look at every new clip as motion: `scripts/review-creature.py --strips 10 <glb>` renders each clip as a strip.

## Build

```sh
git lfs pull --include="assets/canonical/quaternius.ultimate-animated-animals-*/**,assets/canonical/quaternius.farm-animals-*/**,assets/canonical/quaternius.animal-pack-vol2.cat-blend/**"
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-animal-animations.ts --out .artifacts/animal-animations [--only cow,horse]
```

It takes a few minutes for all animals. CI publishes the release when a change to it merges ([README](../README.md#publishing-a-rolling-release)). `test/blender/animal-animations/` builds four animals and checks that a wrong speed, a sliding foot and a leg bent the wrong way are caught.
