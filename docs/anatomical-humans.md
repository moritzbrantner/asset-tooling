# Anatomical humans

People with real anatomy and everyday motion: six villagers on MakeHuman's CC0 body, clothed, who stand, walk, sit down, stand up, carry, hold, drink, eat, sweep, rake, chop wood, slice bread and rock a baby. A person, a clip and a source are each a data file, so another villager or another action needs no new code.

![The six villagers in three.js: drinking, walking, eating soup, carrying apples, eating bread and holding a lantern](../review/anatomical-humans/three.jpg)

```sh
bun scripts/install-anatomical-humans.ts --cloth     # once; needs ASSET_TOOLING_BLENDER (mise run setup)
bun scripts/build-anatomical-humans.ts --out <directory> [--person man,elder] [--clips Drink,Walk_Loop] [--cloth none] [--review]
```

The output is one GLB per person with every clip and KTX2 textures (`--textures png` leaves them as they are), `<id>.clips.json`, one GLB per prop and, with `--review`, an MP4 per clip and one of a blended sequence.

These are candidates, not a release. Nothing here replaces the [generic bodies](humanoid-bodies.md) or the Ranger: that comparison is [#259](https://github.com/moritzbrantner/asset-tooling/issues/259) (Decision 1.1.6), and the owner decides it.

| | |
| --- | --- |
| People | [`adapters/blender/anatomical-humans/people/`](../adapters/blender/anatomical-humans/people/) |
| Clips | [`clips.json`](../adapters/blender/anatomical-humans/clips.json) |
| Pinned sources | [`sources.json`](../adapters/blender/anatomical-humans/sources.json) |
| Body and clothes | [`anatomical_human.py`](../adapters/blender/anatomical_human.py) |
| Retargeting and layering | [`library_motion.py`](../adapters/blender/library_motion.py) |
| Props, contacts, blending | [`human_clips.py`](../adapters/blender/human_clips.py) |
| Cloth | [`draped_garments.py`](../adapters/blender/draped_garments.py), [`nedo_cloth.py`](../adapters/blender/nedo_cloth.py), [`nedo_simulate.py`](../adapters/python/nedo_simulate.py), [`skirt_motion.py`](../adapters/blender/skirt_motion.py) |

## The body and the clothes

[MPFB](https://github.com/makehumancommunity/mpfb2), MakeHuman's Blender add-on, builds the body from a design's shape values. Its `game_engine` rig has the clip libraries' joint names. Skin, eyes, hair and shoes are MakeHuman's CC0 system assets.

Garments are cut from the base mesh's own hidden `helper-tights` and `helper-skirt` surfaces. These follow every body shape and carry its weights, so a garment fits any design. A garment has a `cut` (`top`, `skirt`, `trousers` or `belt`), a fabric, a colour and its ease in metres. The skin under it is removed, so it cannot poke through.

**`drape` gives a garment the folds of real cloth** ([`draped_garments.py`](../adapters/blender/draped_garments.py)). It is cut roomy, and NeDO lets it fall once on the resting body. `seams` says which edges are drawn in and how close to the skin: the `neck` onto the shoulders, the `waist` under the belt, each `cuff` onto a wrist or ankle. The fallen sheet, about 18,000 vertices, is then the detailed source for a mesh of `triangles`: its folds, weave, colour and the shade between folds are baked onto that mesh's own 2048 px texture. A skirt keeps its fallen shape in the motion simulation. `over` is the room for what is worn under it.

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
- `cradle` lays a bundle along a forearm.
- `lay` and `struck` stand something in the world: a table under a hand, a log where the axe comes lowest. Their `joint` is `null` in `<id>.clips.json`, and the matrix is the prop's place beside the person.

**The build fails** when a standing foot slides over 1 mm, a joint's turn changes by more than 16° from one frame to the next (a heel strike is 12°; a fingertip may change by 25°, a clip marked `strike` by 28° and a skirt joint by 50°), food misses the mouth by more than 6 mm, a fist leaves its tool by more than 12 mm, a loop does not close or more than 5 % of a skirt lies inside the legs.

## The cloth

A skirt or tunic tail is a ring of joint chains (`chains: [columns, rows]`). [NeDO](https://github.com/zhojyu/nedo) simulates the garment as a sheet on the moving body, and the chains are aimed along the result. A game gets plain joints: no cloth physics, and the cloth crossfades like an arm.

- After the joints are aimed, the finished mesh is checked against the clothed legs in every frame, and the chains are moved out of them (`clear`). A knee would otherwise come through between two chains.
- The person moves from the rest pose, where the clothes fit, into the clip, so cloth never starts inside a leg. A sitting clip is preceded by sitting down (`after`).
- NeDO's up is +Y and Blender's is +Z: `nedo_simulate.py` turns everything on the way in and out. `damping_rate` stands in for the air.
- The body it lies on is the sealed torso and legs. With the arms, a hand resting on the lap lifts the gown at the next bite.
- NeDO runs on the GPU and is not promised to repeat byte for byte. How sharply a skirt joint can turn is therefore capped, not only checked. On the shared development machine, run a build under its GPU lock (`heavy --gpu bun scripts/build-anatomical-humans.ts …`).
- `--cloth none` leaves skirts hanging from the hips.

## Blending

Every clip is on one rig, and standing actions start and end in the idle pose. `sequence` in `human_clips.py` crossfades finished clips the way a game's mixer does, joint by joint over 0.35 s, and `--review` renders it.

## For a consumer

`<id>.clips.json` gives per clip its length, whether it loops, the `props` with their joint and matrix (row by row, in glTF axes: `world = joint · matrix · prop`), when food touches the mouth (`contactSeconds`), and the seat a sitting clip expects.

## Limits

- 36,000 to 45,000 triangles a person and 7 to 10 MB with every clip. There are no levels of detail yet.
- The joints are coarser than the simulated sheet. While someone sits, up to 5 % of a skirt's vertices are more than 5 mm inside the clothed leg (`clothInsideShare`; the build fails above that). A design avoids showing it by ending the hose or trousers under a long skirt (`top`).
- A draped garment is fitted over the plain body, so loose draped trousers can come through a tunic. Only the farmhand, who wears no tunic, has them.
- With `--cloth none` the garments keep their roomy, unfallen cut.
- NeDO's checkpoint is published under Apache-2.0 but was trained on data made with the SMPL body model, which has its own licence. Check that before a commercial release relies on it.
