# Animal animations

The rolling release `animal-animations` holds rigged animals with their whole set of clips. A game takes one release for a living farm: each animal is one entry with its mesh, one baked material, one skeleton and every clip.

- **Entries:** `animal.<name>/default`, for example `animal.cow/default`.
- **Frame:** metres, +Y up, the head faces **+Z**, the origin is on the ground at the middle of the standing animal. The size is the animal's real size; scale the root for variety.
- **Clips are made in place.** The game moves the root, at the speed or along the way the catalogue gives.
- **Attachments:** every entry carries its `animation-catalogue` (`animation-catalogue-v1`, the schema the humanoid kit uses, [`src/animation-catalogue.ts`](../src/animation-catalogue.ts)); the first entry also carries `animal-animations-descriptor` with every animal's size, mass, triangles and sockets.

## The animals

| Entry | Profile | Mesh from |
| --- | --- | --- |
| `cow`, `cow-brown`, `calf` | hoofed quadruped | Quaternius *Ultimate Animated Animals*, `Cow` (CC0) |
| `horse`, `donkey` | hoofed quadruped | the same pack, `Horse`, `Donkey` |
| `goat`, `deer`, `stag` | hoofed quadruped | the same pack, `Deer`; horns, beard and antlers are the kit's |
| `sheep`, `lamb`, `pig` | hoofed quadruped | Quaternius *Farm Animals*, `Sheep`, `Pig` (CC0) |
| `dog`, `dog-small` | pawed quadruped | *Ultimate Animated Animals*, `ShibaInu` |
| `wolf`, `dog-shepherd`, `fox` | pawed quadruped | the same pack, `Wolf`, `Fox` |
| `cat` | pawed quadruped | Quaternius *Animal Pack Vol. 2*, `Cat` (CC0) |
| `chicken`, `chick` | bird | original |

**Few triangles, the rest in the maps** ([the rule](kit-standard.md#creatures-and-characters)). The CC0 models and the kit's own birds are 400 to 900 triangles in the file. The CC0 mesh is only the bake source: the game mesh is rings laid along the bones, with loops at the joints, fitted to it by rays ([`animal_skins.py`](../adapters/blender/animal_skins.py)). On the dense copy the recipe then sculpts shoulder blades, haunches, ribs, tendons, eyelids, nostrils, the mouth, cloven hooves or toes and the clumps of the coat, paints the coat, and bakes all of it into one colour map, one tangent-space normal map and one packed map per animal (512 px, 256 px for the small ones).

A young animal is not a scaled adult, and a breed is not a recoloured one: `calf`, `lamb`, `goat` and the dogs give the trunk, neck, head and legs their own proportions.

## Load it and drive it

```ts
const catalogue = JSON.parse(attachment("animal.cow", "animation-catalogue"));
const gaits = catalogue.gaits[0].clips;            // [{ name: "Walk", metresPerSecond, phaseSeconds }, { name: "Trot", … }, …], slowest first
```

**Speed to gait.** Pick the two gaits the speed lies between, weigh them by how close they are, and run both at the same phase. A stride takes `seconds` at `metresPerSecond`; at another speed play it `speed / metresPerSecond` times as fast. Below the walk's speed slow the walk down to about half; below that, stop. An animal looks best near a gait's own speed: change the gait at about the middle between two rather than blending them for long.

```ts
const i = Math.max(0, gaits.findLastIndex((gait) => speed >= gait.metresPerSecond));
const next = gaits[i + 1] ?? gaits[i];
const share = next === gaits[i] ? 0 : (speed - gaits[i].metresPerSecond) / (next.metresPerSecond - gaits[i].metresPerSecond);
play(gaits[i].name, { weight: 1 - share, rate: speed / gaits[i].metresPerSecond, phase });
play(next.name, { weight: share, rate: speed / next.metresPerSecond, phase });
```

**Clips that go somewhere else** carry `root`: rows of `[seconds, metres ahead, metres to the left, degrees to the left]`. Move the root along them while the clip plays, and the feet stand still. `WalkStart` ends where `Walk` begins and `WalkStop` begins there; `TurnLeft` and `TurnRight` are a quarter turn on the spot and chain. `WalkLeft` and `WalkRight` loop on a circle at `turnDegreesPerSecond`.

**Layers.** `EarFlick` and `TailSwish` key only the ears or the tail and start at rest. Add them over any other clip (three.js: `AnimationUtils.makeClipAdditive(clip)`).

**A herd out of step:** start each animal's `Idle` at a random time and give each its own look and ear flicks.

## Clips

Every quadruped has: `Idle`, `LookAround`, `Walk`, `Trot`, `Canter`, `Gallop`, `WalkBack`, `WalkLeft`, `WalkRight`, `WalkStart`, `WalkStop`, `TurnLeft`, `TurnRight`, `Eat`, `EarFlick`, `TailSwish`. Birds have `Idle`, `LookAround`, `Walk`, `Run`, `WalkBack`, `TurnLeft`, `TurnRight`, `Eat`.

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
- the body sinks into the ground.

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

## Add an animal, a breed or a clip

1. **An animal** is an entry in `SPECIES` ([`animal_species.py`](../adapters/blender/animal_species.py)): its source, `height`, `mass`, `heft`, temperament and coat. An *Ultimate Animated Animals* source needs nothing more; a source with a coarser rig also lists its joints in side view (`joints`). List it in `ANIMALS` ([`scripts/build-animal-animations.ts`](../scripts/build-animal-animations.ts)).
2. **A breed or an age** is `kin("dog", …)` with other `shape` factors (length and thickness of the trunk, neck, head, legs, tail) and colours.
3. **A gait** is a table in `animal-gaits.json`. **A behaviour** is a function in `animal_clips.py` that returns poses: where the body goes, how the spine, neck, head, ears and tail turn, and where each foot stands. Add it to the plan at the end of the file and its family to `ANIMAL_FAMILIES`.

Look at every new clip as motion: `scripts/review-creature.py --strips 10 <glb>` renders each clip as a strip.

## Build

```sh
git lfs pull --include="assets/canonical/quaternius.ultimate-animated-animals-*/**,assets/canonical/quaternius.farm-animals-*/**,assets/canonical/quaternius.animal-pack-vol2.cat-blend/**"
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-animal-animations.ts --out .artifacts/animal-animations [--only cow,horse]
```

It takes about two minutes for all animals. CI publishes the release when a change to it merges ([README](../README.md#publishing-a-rolling-release)). `test/blender/animal-animations/` builds three animals and checks that a wrong speed, a sliding foot and a leg bent the wrong way are caught.
