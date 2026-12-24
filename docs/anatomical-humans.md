# Anatomical humans

People with real anatomy and everyday motion: six villagers on MakeHuman's CC0 body, clothed, who stand, walk, sit down, stand up, carry, hold, drink, eat, sweep, rake, chop wood, slice bread and rock a baby. A person, a garment, a clip and a source are each a data file, so another villager, another dress or another action needs no new code.

![The six villagers in three.js: drinking, walking, eating soup, carrying apples, eating bread and holding a lantern](../review/anatomical-humans/three.jpg)

```sh
bun scripts/install-anatomical-humans.ts --cloth     # once; needs ASSET_TOOLING_BLENDER (mise run setup)
bun scripts/build-anatomical-humans.ts --out <directory> [--person man,elder] [--clips Drink,Walk_Loop] [--cloth none] [--review]
```

The output is one GLB per person with every clip and KTX2 textures (`--textures png` leaves them as they are), `<id>.clips.json`, one GLB per prop and, with `--review`, an MP4 per clip and one of a blended sequence.

They are packed as the [`villagers` release](#the-release). Nothing here replaces the [generic bodies](humanoid-bodies.md) or the Ranger: that comparison is [#259](https://github.com/moritzbrantner/asset-tooling/issues/259) (Decision 1.1.6), and the owner decides it.

| | |
| --- | --- |
| People | [`adapters/blender/anatomical-humans/people/`](../adapters/blender/anatomical-humans/people/) |
| Garments and their looks | [`adapters/blender/anatomical-humans/garments/`](../adapters/blender/anatomical-humans/garments/) |
| Clips | [`clips.json`](../adapters/blender/anatomical-humans/clips.json) |
| Pinned sources | [`sources.json`](../adapters/blender/anatomical-humans/sources.json) |
| Body and clothes | [`anatomical_human.py`](../adapters/blender/anatomical_human.py) |
| Sewing patterns, looks | [`garment_patterns.py`](../adapters/blender/garment_patterns.py), [`garment_looks.py`](../adapters/blender/garment_looks.py) |
| Retargeting and layering | [`library_motion.py`](../adapters/blender/library_motion.py) |
| Props, contacts, blending | [`human_clips.py`](../adapters/blender/human_clips.py) |
| Hands and arms | [`hand_grips.py`](../adapters/blender/hand_grips.py), [`hands.ts`](../scripts/hands.ts) |
| Cloth | [`draped_garments.py`](../adapters/blender/draped_garments.py), [`nedo_cloth.py`](../adapters/blender/nedo_cloth.py), [`nedo_simulate.py`](../adapters/python/nedo_simulate.py), [`skirt_motion.py`](../adapters/blender/skirt_motion.py) |

## The body and the clothes

[MPFB](https://github.com/makehumancommunity/mpfb2), MakeHuman's Blender add-on, builds the body from a design's shape values. Its `game_engine` rig has the clip libraries' joint names. Skin, eyes, hair and shoes are MakeHuman's CC0 system assets.

Garments are cut from the base mesh's own hidden `helper-tights` and `helper-skirt` surfaces. These follow every body shape and carry its weights, so a garment fits any design. A piece has a `cut` (`top`, `skirt`, `trousers` or `belt`) and its ease in metres. The skin under it is removed, so it cannot poke through. Belts, hose and plain trousers are cut in place with a fabric and a colour. Everything else is a shared garment.

### One garment, many looks

![Looks of the five garments on the villagers](../review/anatomical-humans/looks.jpg)

A person wears `{ "garment": "gown", "look": "madder" }`. There are five garments (gown, tunic, robe, shirt, trousers) with 43 looks.

- **The pattern:** MakeHuman's surfaces have the same faces on every body. A garment is therefore cut once, on its `reference` person, seamed and laid flat as a tailor would: front, back and sleeves, a skirt opened at the back, each trouser leg along its inseam, all upright and at true size. On every other body it has the same vertices and UVs.
- **The fall:** `drape` gives it the folds of real cloth ([`draped_garments.py`](../adapters/blender/draped_garments.py)). It is cut roomy, and NeDO lets it fall once on each resting body. `seams` says which edges are drawn in and how close to the skin: the `neck` onto the shoulders, the `waist` under the belt, each `cuff` onto a wrist or ankle. The fine sheet's folds become a normal map, and the shade between them a vertex colour. Both belong to the body. `over` is the room for what is worn under it.
- **The look:** a 1024 px picture per piece that every body shares: ground colour, second colour by `halves` or `sleeves`, `stripes`, `checks`, `diamonds`, `dip`, `patches` and a `trim`.
- **The cut:** a look can also take cloth away by its alpha, so one mesh is a long gown, a short-sleeved work dress or a jester's tunic: `sleeve`, `hem`, `dags` (points or scallops), `slit`, `neck`, `vee` and `leg`, all in metres. The alpha is the distance to the edge and the material tests it at 0.5, so the edge stays clean at this size and compresses well. The trim follows whatever edge is left.
- **What a cut lays bare** lies in nodes of its own, `under.arms`, `under.chest` and `under.legs`. Draw them only with a look that shows them, or they may come through whole cloth in motion.

Another look is one line in the garment's file and needs no simulation. Another cut of the pattern, or another ease, needs every wearer's cloth simulated again.

A part can be given a `tint` (grey hair), a limit of `triangles` (the teeth) and a `texture` edge in pixels. Skin, shoes and cloth are opaque, hair is cut out, and only brows and lashes are blended.

The face has three morph targets: `mouth.open`, `blink` and `smile`. Each row of teeth and the tongue move as solid pieces.

## The motion

![Chopping wood, raking, sweeping, slicing bread and holding a baby](../review/anatomical-humans/jobs.jpg)

No pose is typed in (Decision 6.1.8). A clip has a `base` that carries the legs, `layers` that replace joint chains with another recording's, a finger `grip`, and `props`:

- **Libraries:** the CC0 Universal Animation Library 1 and 2 (standing, walking, sitting, grips).
- **Takes:** the [CMU motion capture database](http://mocap.cs.cmu.edu), subject 79, an actor's everyday activities. Eight of its 96 are used. It also has digging, sewing, making dough, planting, fishing, washing and many more.

Each joint is carried over by an anatomical frame, not by its bone axes, so rigs with other rest poses agree. Legs are solved to the recording's own ankle path. `stance` below 1 brings the library's fighting stance in to a villager's.

Contacts are solved for each person: `mouth` brings the prop's lip to this mouth when the actor's hand was at his, `level` keeps a drink upright, `other` keeps the second hand on the prop, and `between` carries a load on both palms.

Work repeats, so `loop` finds the part of a take that repeats best, at least that many seconds long, closes it and holds both feet still. The actor mimed his tools, so his fists are only near where a shaft would be:

- `haft` puts both fists on one long tool. With `ground` it reaches from the `lead` hand past the other to the ground (a broom, a rake); otherwise it carries on the forearms' line (an axe).
- `aim` points a knife where it cuts.
- `carry` holds a mug, a torch or a lantern simply before the body: where the hand is, as shares of the arm forward, up and outward from the shoulder. The library's own carrying arms are a fighter's.
- `cradle` lays a baby in the crook of the left arm, against the chest, one hand under it and the other on it, and rocks it.
- `lay` and `struck` stand something in the world: a table under a hand, a log where the axe comes lowest. Their `joint` is `null` in `<id>.clips.json`, and the matrix is the prop's place beside the person.

### Hands and arms

![The villagers' grips, each in the smallest, a middle and the largest hand: axe, bowl, broom, crate, knife, lantern, loaf, rake, spoon, a loaf held down, mug and torch](../review/anatomical-humans/hands.jpg)

Nobody in a recording holds anything, so the hands are fitted afterwards. [handhold](https://github.com/Ozbrett/handhold) (MIT, pinned in `sources.json`) does it, run without its page by [`hands.ts`](../scripts/hands.ts):

- **Grips** are measured, not posed. [KIN-MUS UJI](https://doi.org/10.5281/zenodo.3469380) (CC BY 4.0) recorded the finger joints of 22 people in everyday tasks; [`measured-hands.json`](../adapters/blender/anatomical-humans/measured-hands.json) keeps the typical hand of twelve of them. A prop's line in `HOLDS` in [`hand_grips.py`](../adapters/blender/hand_grips.py) names the task its hand is `like`: a tankard is held as a jug's handle, a broom as an iron, a knife as a knife. [`measured_grips.py`](../adapters/blender/measured_grips.py) takes that hand on this person's own bones and moves the *prop* to where palm and fingers all touch it; handhold then closes the last millimetres on the prop's mesh and keeps the skin out. Of the ways a handle may lie across the palm, the one that measures best is kept.
- **The arm's joints:** besides the `game_engine` rig's there are a forearm and an upper arm that roll along their length, and the bones of the palm, with the weights of MPFB's full rig ([`limb_joints.py`](../adapters/blender/limb_joints.py)). A palm that turns over no longer wrings the wrist and the elbow.
- **Which way round:** a bar can be taken from any side. The one is chosen that the arm reaches most easily over the whole clip.
- **Arms:** its solver finds collarbone, elbow, forearm and wrist in every frame, within a human's range. It is asked about every place the elbow could have, and the way through the whole clip is taken that stays easy and moves least; frame by frame it would jump. Where a wrist has to give way, the prop turns with it, and food is brought back to the mouth.
- An empty hand hangs a third closed, and a hand on the lap stays out of the thigh.

Another prop needs a line in `HOLDS`: where its handle runs and which task it is like. Another clip needs nothing.

#### Grips

The owner reviews the grips in the Production Studio, one task per prop (`villager.grip.<prop>`): the prop in the smallest, a middle and the largest hand. After a change to a grip:

```sh
bun scripts/build-grip-candidates.ts                # into review/villager-grips/, refused where a hand does not hold
gh workflow run production-studio-candidates.yml -f candidates='review/villager-grips/*/candidate.json'   # once merged
```

**The build fails** when a standing foot slides over 1 mm, a joint's turn changes by more than 16° from one frame to the next (a heel strike is 12°; a fingertip may change by 25°, a clip marked `strike` by 32° and a skirt joint by 50°), food misses the mouth by more than 10 mm, fewer than four fingers are on a prop, skin lies more than 1.5 mm inside it, a hand stays more than 20 mm short of its place, a loop does not close or more than 3 % of a skirt lies inside the legs.

## The cloth

A skirt keeps its fallen shape in the motion simulation. A skirt or tunic tail is a ring of joint chains (`chains: [columns, rows]`). [NeDO](https://github.com/zhojyu/nedo) simulates the garment as a sheet on the moving body, and the chains are aimed along the result. A game gets plain joints: no cloth physics, and the cloth crossfades like an arm.

- After the joints are aimed, the finished mesh is checked against the clothed legs in every frame, and the chains are moved out of them (`clear`). A knee would otherwise come through between two chains.
- The person moves from the rest pose, where the clothes fit, into the clip, so cloth never starts inside a leg. A sitting clip is preceded by sitting down (`after`).
- NeDO's up is +Y and Blender's is +Z: `nedo_simulate.py` turns everything on the way in and out. `damping_rate` stands in for the air.
- The body it lies on is the sealed torso and legs. With the arms, a hand resting on the lap lifts the gown at the next bite.
- NeDO runs on the GPU and is not promised to repeat byte for byte. How sharply a skirt joint can turn is therefore capped, not only checked. 
- `--cloth none` leaves skirts hanging from the hips.

## Blending

Every clip is on one rig, and standing actions start and end in the idle pose. `sequence` in `human_clips.py` crossfades finished clips the way a game's mixer does, joint by joint over 0.35 s, and `--review` renders it.

## For a consumer

`<id>.clips.json` gives per clip its length, whether it loops, the `props` with their joint and matrix (row by row, in glTF axes: `world = joint · matrix · prop`), when food touches the mouth (`contactSeconds`) and with which point of the prop (`lip`), and the seat a sitting clip expects.

## The release

`villagers` packs all six for the games ([`build-villagers.ts`](../scripts/build-villagers.ts)):

```sh
bun scripts/build-villagers.ts --out <directory>                 # from the kept simulations, without a graphics card
bun scripts/build-villagers.ts --out <directory> --cloth nedo    # simulates again and keeps the result
```

- **Entries:** `villager.<person>` with the variants `default` and `default.lods`, `villager.look.<garment>.<look>` and `villager.prop.<prop>`.
- **Looks:** each look's entry holds only its pictures, on a small quad per piece whose material has the piece's name. To dress a villager in it, give the villager's material of that name the look's base colour texture and alpha mode, keep the villager's own normal map and vertex colour, and draw the `under.*` nodes the descriptor lists for the look (`looks.entries[].shows`). The innkeeper in `gown.feast` is the same mesh, clips and levels as in `gown.kirtle`. A picture is 25 to 70 kB.
- **Levels:** full detail is fitted to 20,000 triangles, 6,300 of them the hands, which the simplifier leaves whole: at 16,000 for everything a hand kept a fifth of its triangles and lost its knuckles and nails. At 10,000 the eyelids close over the eyes. The levels follow the [characters' rule](levels-of-detail.md#characters): about 8,000, 4,000, 2,000, 480 and 240 triangles from 5, 10, 20, 40 and 80 m on the browser's camera. They read full detail's own vertices and clips, so they add only their indices. They leave out the face's animation.
- **Townsfolk:** the owner's budget for them is about 8,000 triangles. A crowd draws at or under that from the first level on. A game that wants it everywhere can start at `lod1`, except where the player talks to someone.
- **Clothes:** the simulations' results are kept in `assets/authored/villagers/` (Git LFS), about 2 MB a person: each fallen garment, and each clip's skirt nodes with the hips' path they belong to. The points are kept vertex by vertex, so whatever splits a garment first puts its edges in order (`draped_garments.in_order`): Blender numbers them by the machine's processors. A build refuses them when they would tear the cloth, or when the body, the garments' cut or a clip's movement has changed since. Looks do not matter to them.
- On a machine whose graphics card is shared, set `ASSET_TOOLING_GPU_LOCK` (here `heavy --gpu`). The simulations of one person then take the card once, for a few minutes, and the bakes use the processor.

## Limits

- `build-anatomical-humans.ts` leaves a person at 36,000 to 45,000 triangles; only the release is fitted and has levels.
- The joints are coarser than the simulated sheet. While someone sits, up to 3 % of a skirt's vertices are more than 5 mm inside the clothed leg (`clothInsideShare`; the build fails above that). A design avoids showing it by ending the hose or trousers under a long skirt (`top`); the rest is `under.legs`.
- A look cannot make a garment longer or wider than its pattern, and a skirt cut short still swings as the long one does.
- A draped garment is fitted over the plain body, so loose draped trousers can come through a tunic. Only the farmhand, who wears no tunic, has them.
- With `--cloth none` the garments keep their roomy, unfallen cut.
- NeDO's checkpoint is published under Apache-2.0 but was trained on data made with the SMPL body model, which has its own licence. Check that before a commercial release relies on it.
