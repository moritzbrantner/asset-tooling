# Humanoid animation kit

Movement for people, without a game's character: the release `humanoid-animations` of [kit-characters](https://github.com/moenarch-games/kit-characters/blob/main/kits/humanoid-animations.md). It holds every clip of the [figure releases](humanoid-ranger.md) and the everyday ones they lack, on a man's, a woman's and a simple rigid figure's skeleton, a light mannequin of each to see them on, and one catalogue that says what every clip is, how fast it goes and when its feet and hands do something.

```sh
ASSET_TOOLING_PROCESSOR_CHECKOUT_3DLAB=<3d-lab checkout> ASSET_TOOLING_BLENDER=<blender> bun scripts/build-humanoid-animations.ts --out <directory>
```

## What is in the release

`humanoid-animations.kit.tar` is a `gltf-resources-v1` bundle ([asset bundles](asset-bundles.md)). The same entries are single meshopt-compressed GLBs beside it, listed in `humanoid-animations.index.json`, so a page fetches only the families it plays.

| Entry | What |
| --- | --- |
| `humanoid-animations.mannequin/male`, `/female`, `/rigid` | the figures; `male` carries the `animation-catalogue` attachment, `male` and `female` their `humanoid-sockets` |
| `humanoid-animations.clips.male/<family>` | one family of clips on the shared skeleton, no mesh |
| `humanoid-animations.clips.female/<family>` | the same clips on a woman's proportions |
| `humanoid-animations.clips.rigid/<family>` | the same clips for [rigid figures](#rigid-figures) |

A family of the man's clips is 60 to 560 kB, a rigid one 40 to 230 kB. `descriptor.json` is the catalogue again, for reading without unpacking.

Metres, +Y up, facing +Z, the figure's left at +X, 30 frames a second, the origin on the ground between the feet. Every clip is **in place**: the game moves the figure.

![The three figures, a walk and a chop](../review/humanoid-animations/overview.jpg)

![Twenty-two of the everyday clips](../review/humanoid-animations/everyday.jpg)

## Using it

### Load a clip and play it

A clip binds by joint name. It plays on any figure with the shared skeleton (`root`, `pelvis`, `spine_01` … `Head`, `upperarm_l` … `ball_r`; the catalogue's `skeleton.joints`): the mannequins, the [generic bodies](humanoid-bodies.md), the Rangers and everything dressed on them.

```ts
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const [body, moves, catalogue] = await Promise.all([
  loader.loadAsync("humanoid-animations.mannequin.male.glb"), loader.loadAsync("humanoid-animations.clips.male.locomotion.glb"),
  fetch("humanoid-animations.mannequin.male.animation-catalogue.json").then((r) => r.json()),
]);
const mixer = new THREE.AnimationMixer(body.scene);
mixer.clipAction(THREE.AnimationClip.findByName(moves.animations, "Walk_Easy_Loop")).play();
```

With render-engine, `Kit::clips("humanoid-animations.clips.male", "locomotion", &skeleton)` reads the family for a skeleton by the same names.

Use the woman's clips on a woman's body: her legs are shorter, and the man's hips would carry her feet off the ground.

### Pick clips

Every entry of `clips` in the catalogue has a `family`, `tags` (`walk`, `farm`, `strike`, `sit`, …), `seconds` and `loop`. `after` and `before` name the clips it follows on from and leads to: `Sit_Chair_Enter` is before `Sit_Chair_Loop`. `anchors` are the measures the surroundings must have (`seatHeightMeters`), `props` what is held and on which socket, `source` where the motion comes from.

`events` are the moments in seconds: `footfall` with its foot for a step sound, `strike` for the hit, `release` for the shot or the throw, `swap` for the item changing hands. They time sound and effects. When damage falls stays the game's decision.

### Drive walking from speed

`travel.metresPerSecond` is the speed the clip's own feet go at. Play it at

```ts
action.timeScale = speed / clip.travel.metresPerSecond;
```

and the feet stay where they are planted. Never set it from a guess: a stride at the wrong rate slides.

`gaits` lists the loops that blend by speed, per direction, slowest first. Between two of them, blend by how far the speed lies between theirs, and keep them in step:

```ts
const [slow, fast] = neighbours(gaits, speed), f = (speed - slow.metresPerSecond) / (fast.metresPerSecond - slow.metresPerSecond);
slow.action.setEffectiveWeight(1 - f); fast.action.setEffectiveWeight(f);
// One phase for both, 0 where the left foot comes down, going round once a stride.
phase = (phase + dt * speed / lerp(slow.travel.metresPerLoop, fast.travel.metresPerLoop, f)) % 1;
for (const gait of [slow, fast]) gait.action.time = (phase * gait.seconds + gait.phaseSeconds) % gait.seconds;
```

Here a gait has its catalogue entry's `travel` and `seconds` beside its place in `gaits`. `phaseSeconds` is when the left foot comes down. Below the slowest loop, blend with `Stand_Easy_Loop`.

For a crowd, give every figure its own starting phase and one of the crowd walks (tag `crowd`), and scale its rate by a few per cent. That is enough for nobody to be in step.

### Play an upper-body clip over the legs

A clip with `layer: "part"` keys only the joints from `from` on. Play it on top of a walk: the legs go on, the arms do something else. In three.js add its action to the same mixer at full weight and take the tracks of those joints out of the walk (or give the walk a second copy without them); with render-engine, blend it over the joints below `from`. A clip with `layer: "full"` can be cut the same way: keep the tracks from `spine_01` on.

The `grips` family closes one hand round a handle, over whatever the arm does.

## The catalogue

`animation-catalogue-v1` ([`src/animation-catalogue.ts`](../src/animation-catalogue.ts)). The animal kit ships the same format.

- `travel` has `metresPerSecond`, `direction` (x and z) and `metresPerLoop`. It is **measured on the shipped clip**, as the velocity the points of the soles agree on while they are on the ground.
- `contacts` are the spans each foot stands planted, in seconds. A loop's span may run past its end, over the seam.
- `footSlideMetres` is the furthest a planted foot moves over the ground.
- `removedTravel` is the way a start, a dodge or a climb stands for, and `removedPath` the metres gone per frame where that was recorded.

The build refuses a kit whose travelling loop goes at another speed than it says (2 %), slides a planted foot by more than 15 mm, or does not close (half a degree).

## Recorded motion

The everyday clips ([`src/everyday-clips.ts`](../src/everyday-clips.ts)) are recordings of people, not typed poses ([Decision 6.1.8](decisions/atlas.md)): takes of the [CMU motion capture database](http://mocap.cs.cmu.edu), which may be shared and used in anything, also in what is sold, but [not sold themselves](https://github.com/moenarch-games/kit-characters#recorded-movements), and clips of the Universal Animation Library. A clip is a line of data that [`src/motion-composer.ts`](../src/motion-composer.ts) carries out:

- `base` carries the legs: a stretch of a take (`{ take: "35_01" }`) or a clip made before it.
- `loop: [0.9, 1.3]` finds the part of the take, that many seconds long, that repeats best and closes it. A gait then starts at the left foot's fall.
- `feet` keeps the recorded steps (`own`), plants both feet where the person stood (`plant`) or puts them on the standing pose's places (`stand`).
- `meet` runs the ends into `Stand_Easy_Loop`'s first pose. `joins` runs a start or a stop into the gait it belongs to, at the phase that fits.
- `layers` puts another recording on some joints: drinking on a sitting figure.
- `hands` brings the palms to what they work on, where the recorded person only mimed it or no recording fits: a cart's bar, a crank, a long gun. `haft` puts both fists on one shaft. `trunk`, `look` and `hips` bend the body to it.

`Walk_Easy`, `Walk_Brisk`, `Jog_Easy` and `Run_Easy` are one matched set, with a start and a stop for the walk and the jog. A start's `removedPath` is the way it goes, frame by frame, so the game can move the figure with it; `joins.to` says where in the loop to go on.

The other walks are for crowds: casual, relaxed, tired, proud, happy, old, hurried and limping.

The older `Walk_Loop`, `Jog_Fwd_Loop` and `Sprint_Loop` move like somebody ready to fight. They are the `forward-braced` gaits.

The takes are pinned in [`motion-takes.json`](../assets/descriptors/motion-takes.json). `bun scripts/fetch-motion-takes.ts` fetches them and `--pin` pins the ones a new clip names. Subject 143's takes run at twice their real speed.

## Feet

[`src/foot-contacts.ts`](../src/foot-contacts.ts) finds where a clip's feet stand and holds them there: the heel, then the flat foot, then the ball keep their place on ground that goes by at the clip's speed, the leg follows by inverse kinematics, and the hips come down where a leg would not reach. The recordings behind the library walk slid up to 3 cm; here it is under a millimetre.

## Arms

A clip says where the wrists are. Which way the elbow points and how far the arm rolls along its length is left over, and the recipes, which solve each frame alone, let it flip between two frames in about a third of their clips. [`src/arm-twist.ts`](../src/arm-twist.ts) sets it anew: the wrists do not move, a flip becomes a swing over a few frames, the elbow's bend gives the upper arm's roll and the forearm takes half the hand's. [`src/steady-clip.ts`](../src/steady-clip.ts) does this, closes the loops and leaves out fingers that flicker between two hands. The figure releases pass their clips through it too, and then hold them to the [joint limits](humanoid-joint-limits.md). A strike keeps its arms: they turn that fast on purpose, and spreading the turn would put the blade through the body.

## The mannequin

[`humanoid_mannequin.py`](../adapters/blender/humanoid_mannequin.py) builds it along the bones: tubes of a few rings, three round an elbow and a knee, each ring shaped by rays against the generic body, with the body's own weights. 2,020 triangles, one material, vertex colours. The figure's left is blue and its right is orange, so crossed legs can be told apart.

## Other bodies

`fitClips` in [`src/humanoid-animation-fit.ts`](../src/humanoid-animation-fit.ts) puts clips on a figure of your own. A kit's build calls it; by hand:

```sh
bun scripts/fit-humanoid-clips.ts --kit <unpacked tar> --figure person.glb --out person.animated.glb \
  --clips walk=Walk_Loop,run=Run_Fwd_Loop,chop=Gather_Chop_Loop [--names limbs|names.json] [--facing 90]
```

It prints how fast each clip goes **on that figure**. Use those numbers, not the catalogue's.

### A skinned body with other proportions

Another humanoid may have other joint names (`--names`, a map from the shared name to its own), another rest pose of the bones and other limb lengths. It must rest in the same stance, a T. `retargetClip` then

1. gives every joint the same turn from its rest in the world as the source's,
2. scales the path of the hips by leg length (but keeps their height for a clip with a seat),
3. puts each ankle where the source's was at that scale, and
4. holds the planted feet, at the speed scaled the same way.

The woman's clips in the release are made exactly so. Doing only step 1, as most engines do at run time, leaves short legs in the air and long ones in the ground.

### Rigid figures

Strategy games draw people as a dozen stiff limbs that turn about their joints. The rigid clips have fifteen parts: `pelvis`, `chest`, `head`, and `upperarm`, `lowerarm`, `hand`, `thigh`, `calf`, `foot` with `_l` and `_r`. **Every part rests unturned** with the figure standing straight and its arms hanging, so a limb modelled hanging takes a clip's turn as it is.

A figure without hands or feet of its own, like the people of the [siege](https://github.com/moenarch-games/siege/blob/main/kits/siege-garrison.md) and [wasteland](https://github.com/moenarch-games/dustline/blob/main/kits/wasteland-kit.md) kits, leaves them out: the shin carries the foot, and the body is raised or lowered so the lowest sole touches the ground. `--names limbs --facing 90` is their naming and their front. For hundreds of figures, bake the few clips you need into a table of poses at 15 frames a second.

## The page

[The Animation kit page](https://moritzbrantner.github.io/asset-tooling/animations/) plays every clip on the man, the woman or the rigid figure over ground of one-metre squares that goes by at the clip's speed. Rings under the feet and the bars at the bottom show when each foot stands. One slider blends from standing to sprinting. It links to each family's download. The [animals](https://github.com/moenarch-games/kit-characters/blob/main/kits/animal-animations.md) have a tab of their own.

[`src/animation-kit-page.ts`](../src/animation-kit-page.ts) copies the releases' own downloads into the site and [`src/browser/animation-kit.ts`](../src/browser/animation-kit.ts) reads their catalogues. `ANIMATION_KITS` lists the kits, a tab each; one without a release yet has none. Locally: `ASSET_TOOLING_ANIMATION_KITS=<directory with humanoid-animations/ and animal-animations/> bun run pages:build`.

## Adding a clip

1. Take recorded or library motion where there is any ([Decision 6.1.8](decisions/atlas.md)).
2. An everyday clip is a line in [`src/everyday-clips.ts`](../src/everyday-clips.ts) ([Recorded motion](#recorded-motion)). A library clip is a name in `KIT_LIBRARY_CLIPS` ([`src/humanoid-animation-kit.ts`](../src/humanoid-animation-kit.ts)). One the figure releases need too goes into a recipe and a family of [`src/ranger-clips.ts`](../src/ranger-clips.ts).
3. Its name puts it in a family (`KIT_FAMILIES`) and gives it its words. A loop's name ends in `_Loop`. One that travels is listed in `KIT_TRAVELS` with its direction, never with a speed.
4. Clips that follow one another go into `KIT_CHAINS`, a loop that blends by speed into `KIT_GAITS`. What the game must know (a seat's height, when the nail is hit) goes into the clip's `notes`.
5. Build, and look at it as motion.
