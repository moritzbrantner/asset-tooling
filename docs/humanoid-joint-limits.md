# Humanoid joint limits

[#914](https://github.com/moritzbrantner/asset-tooling/issues/914): the owner's Production Studio review of the male body (task 11) and the Ranger tunic (task 10) found wrists folded back, arms bent the wrong way and hands turned too far in the clips. The shared humanoid rig now has **per-joint rotation limits as data**, every clip the figure build ships is kept inside them, and a check fails clips that are not.

## The table

[`assets/descriptors/humanoid.ranger.joint-limits.json`](../assets/descriptors/humanoid.ranger.joint-limits.json), beside the rig's [sockets descriptor](humanoid-sockets.md): one table for the 65-joint rig the Ranger figures, the generic bodies and the garment library share (both figures; the joints and rest frames match by name).

A joint's rotation is measured in its own rest frame, `d = rest⁻¹ · q`, so the rest pose (the T-pose, palms down) reads 0. The bone runs along local +Y, so `d` splits into a **twist** about the bone (`y`) and a **swing** that moves the bone (`d = swing · twist`); the swing's rotation vector gives the bends about local X and Z (`x`, `z`). Each joint has a `[min, max]` range in degrees per axis:

| Joint | x | y (twist) | z |
| --- | --- | --- | --- |
| `hand_*` (wrist) | deviation ±35 | ±35 | flexion and extension ±80 |
| `lowerarm_*` (elbow) | flexion −5…150 | forearm: −45…170 right, −170…45 left (palm up from the palm-down rest) | sideways ±15 |
| `upperarm_*` (shoulder) | ±135 | ±100 | ±135 |
| `clavicle_*` | ±30 | ±20 | ±30 |
| `thigh_*` (hip) | flexion 135, extension 45 | ±50 | abduction 100, adduction 35 |
| `calf_*` (knee) | flexion −5…155 | ±45 | sideways ±15 |
| `foot_*` (ankle) | ±50 | ±35 | ±35 |
| `spine_01`…`03` | −45…60 | ±50 | ±35 |
| `neck_01`, `Head` | about ±50–60 | ±60, ±70 | ±40 |

The fingers, toes and root are not limited. The ranges are anatomical with some room. They were set against every clip of the published `humanoid-body-male` release (2026-12-05): idle, walk and run keep their poses within a degree, and what the table catches is in the strikes, the bow clips, the mount and the spins.

`chains` names the four limbs (upper arm, forearm, hand; thigh, shin, foot). A hand's chain also has `keep`, the axis in the hand's frame a held item lies along: the +Y of the weapon, shield, bow and carry grips of the sockets descriptor.

## Keeping a clip inside

[`src/humanoid-joint-limits.ts`](../src/humanoid-joint-limits.ts) `limitClip`, per key:

1. **Limb solve.** A limb whose joints are outside is re-posed with the hand or foot exactly where the clip put it, in position and orientation. The elbow or knee swings round the line from the shoulder or hip to the wrist or ankle, the upper limb turns about its bone and the forearm or shin takes it back, and the forearm or shin turns about its bone and the hand or foot takes it back. The whole clip is solved at once: the least excess together with the least turning from key to key, so a limb does not jump to another of two equally good poses, a turn no wrist can make in one key is begun a few keys before, and a loop ends on the pose it began with (#1501). A turn of more than 45° in one key that the clip does not make itself costs two degrees of excess for each degree beyond, so a long still clip, such as `TwoHand_Idle_Loop`, does not flip an arm for a slightly better pose (#988). In a strike turning costs a tenth, so that the weapon's path comes first. A planted foot, a held item and a strike's path stay as the clip made them.
2. **Roll about the grip.** Where no such pose brings a wrist in, the hand may also roll about its `keep` axis. The held item keeps its direction and only turns about itself, its grip a few centimetres from where it was. A roll costs a little, so it is only taken where it brings the joints back in.
3. **Clamp.** What is still outside, and every other limited joint's excess (spine, neck, clavicles), is clamped axis by axis and the rotation rebuilt.

Limiting is idempotent: a clip already inside comes back unchanged.

**Where it runs:**

- The figure build (`scripts/build-ranger-character.ts`, every Ranger figure and generic body release): every clip is [steadied](humanoid-animations.md#arms) and then limited before the final embed, whether a retargeted library clip, a Blender-authored family clip (the procedural and IK poses) or a grip pose. The `humanoid-clips` motion descriptor (contacts, gait speeds) is then measured on the limited clips. The build checks the embedded clips and **fails**, naming the joint, clip and frame, if any key is still outside, or if a loop does not close within half a degree.
- The Ranger LOD parts (`scripts/build-ranger-lod-parts.ts`): the body release's base, strike and bow libraries are limited before the parts are posed with them, and every part candidate carries the limited libraries in `clips/` ([the pilot](ranger-lod-pilot.md)).

## The check

- `bun scripts/check-joint-limits.ts <glb> ...` checks any built clips: a figure bundle, its `<key>.clips.<family>.glb` downloads or a candidate's libraries. It prints one line per key outside a limit, such as `Sword_Regular_A frame 4 (0.1333 s): lowerarm_l z 24.6° outside [-15, 15]`, and exits 1 when there is any. `--out <dir>` writes the files limited (uncompressed) and checks those.
- Production candidates: the `skinned` facet's `joint-limits` technical check ([production candidates](production-candidates.md)) measures the candidate's levels' animations and its `clip-library` artifacts. A failing check names the worst keys. The automatic submission records it as not met, so the studio shows it failing among the candidate's checks.

## What the published clips had

Before this change, the 25 clip libraries of `humanoid-body-male` had 38,199 joint keys outside the table, in nearly every combat clip. The worst cases:

- hands twisted a full 180° against the forearm (`Dagger_Poison`, `TwoHand_Jump_Strike`, `Bow_Run_Strike`);
- wrists folded back 110–150° (`Sword_Regular_A`, a studio review pose);
- elbows bent sideways up to 175° (`Bow_Run_Strike`, `Bow_Bash_A`) or over-straightened by 150° (`Mace_Jump_Strike`);
- knees bent sideways (`Kick_Front`) and legs twisted with a spin (`Hit_Shove_Spin`).

After limiting, none is outside. Renders of the worst wrist and elbow cases, before and after, from three angles: [`review/ranger-lod-parts/joint-limits/`](../review/ranger-lod-parts/joint-limits/).

## The strikes' weapons

The limb solve and the roll keep a held item where the clip had it wherever the arm can reach that pose. On the 42 strikes the Ranger build test holds to the [combat animation standard](combat-animation-standard.md), the arms, legs, spine and neck limits leave every check as it was. The test covers `RANGER_COMBAT_STANDARD_CLIPS` and `RANGER_CLEARANCE_CLIPS` in `scripts/check-combat-clips.ts --between`, on the published clips: one clearance and one timing failure before, the same after.

The **wrists** were different. Many authored weapon frames were only reachable with the wrist far outside its range: the strike recipe placed the weapon frame exactly and let the wrist take whatever turn was left. Limited, those wrists turned the weapon, and 16 of the 42 strikes newly failed the weapon–body clearance by 2.8–13 cm (into the head, torso or thigh), among them `Sword_Regular_A`, `TwoHand_Swing_A` and the running strikes; between the keys the limiter's re-posed arms also jumped from one solution to another, which swung the weapon through the body.

### Arms solved inside the limits (#918)

The strike and crossbow recipes now place each arm inside the table themselves (`arm_solve`, the same block in [`strike_clips.py`](../adapters/blender/strike_clips.py) and [`crossbow_clips.py`](../adapters/blender/crossbow_clips.py), held equal by `test/arm-solve.test.ts`), from the arms' ranges the build passes as `arguments.limits`. For each placement of a hand the elbow swings round the shoulder–wrist line, the upper arm turns so the elbow bends about its hinge (or further, sharing a nearly straight arm's twist) and the forearm turns about itself; only where none of that brings the wrist in does the hand turn about the held item's own line through the grip, so the item stays exactly where the key puts it (a fist turns about the hand's line; the crossbow and the bolt never turn, the crank's handle may). Each clip is authored twice: the first pass records every placement's candidate arms, a plan picks the sequence with the least excess and the smallest turning of the three joints from frame to frame (square in the turn, so the arm spreads a change rather than jumping), and the second pass places those. The jumping strikes blend the body in the air and the body reaching for the ground first and place the hands once on the blend.

Where no anatomical arm holds a key, the key was re-authored: the spear thrusts' full reach (the shaft lies across the fist, so it cannot run along a straight arm: the lunges go deeper and the right hand stays back, the point reaching 10 to 19 cm less), `TwoHand_Swing_A`'s low hold (the hands higher, the head nearer the centre line), `TwoHand_Run_Strike`'s follow-through, `Staff_Run_Strike`'s sweep (it rises, the foot passing low before the right knee instead of through the hips), `Staff_Jump_Strike`'s wind-up and slam, and the crossbow reload's crank and load poses (the stock turned further left and canted, so both wrists hold it; the bolt laid turned about its shaft and on a frame). The arms' keys outside the table in the strike recipe's 41 clips fell from 4,186 to 179, and all 42 strikes pass both checks after the build's limiting: [combat animation standard](combat-animation-standard.md#inside-the-joint-limits-918).

### The trunk (#988)

mmorpg's hurt skeleton (mmorpg#1718) found the two-handed clips' own right arm through the chest, up to 11.5 cm (`Spear_Draw`, `TwoHand_Sheathe`). The limb solve had swung the elbow round the shoulder–wrist line to bring the forearm and wrist inside their ranges, blind to the body. The trunk is now part of the solve for the two-handed families (`Spear_`, `Staff_`, `TwoHand_`), as the hurt skeleton draws it: the abdomen from `pelvis` to `spine_03` and the chest from there to `neck_01`, 14.1 and 13.1 cm thick (`TRUNK_CAPSULES` in [`src/combat-clip-checks.ts`](../src/combat-clip-checks.ts)). How deep the upper arm's and forearm's axes reach into it, plus a centimetre, counts as excess. The hand stays exactly where the clip put it.

- **The build** (`limitClip` with `LimitOptions.trunk`, `rangerLimitOptions` in [`src/ranger-clips.ts`](../src/ranger-clips.ts)): the right arm of the two-handed idles, guards, draws, sheathes and parries, a centimetre inside weighing 20°. Not the strikes: there it would leave more for the clamp, which turns the weapon off its path.
- **The strike recipe** (`arm_solve` with `rig.trunk`, the shared #918 block): the two-handed strikes' right arm, a centimetre inside weighing only 1°, so the weapon keeps its path. `Spear_Jump_Strike` keeps its arm as it shipped.
- **The ready recipe** now carries the same block (`test/arm-solve.test.ts` holds all three copies equal) and solves the staff, spear and maul draws and sheathes inside the limits and out of the trunk; their pull off the back is 0.32 m (was 0.16) and the hand passes over the shoulder 8 to 10 cm further out (`OVER_KEY`), so it clears the shoulder before it turns the item over it.

`bun scripts/check-arm-clearance.ts <clips.glb> [--side l|r] [--sockets <humanoid-sockets.json>] [clip or prefix ...]` prints each clip's deepest point (`checkArmClearance`, between the keys too, 5 mm tolerance); the Ranger build test holds every two-handed clip to it except `RANGER_ARM_REPORTED_CLIPS`. Before and after on the published clips (cm, positive into the trunk):

| Clip | Male | Female |
| --- | --- | --- |
| `Spear_Draw` | 11.5 → −0.6 | 9.7 → −0.5 |
| `Spear_Sheathe` | 11.1 → −0.9 | 9.3 → −0.5 |
| `Staff_Draw` | 10.7 → −0.6 | 9.7 → −0.5 |
| `Staff_Sheathe` | 6.2 → −1.0 | 9.3 → −0.5 |
| `TwoHand_Draw` | 6.8 → −1.0 | 8.1 → −0.5 |
| `TwoHand_Sheathe` | 10.8 → −1.0 | 8.4 → −0.5 |
| `TwoHand_Idle_Loop` | 8.1 → −1.0 | 6.1 → −2.8 |
| `TwoHand_Swing_B` | 8.9 → 0.5 | 11.6 → 0.6 |
| `TwoHand_Swing_C` | 6.1 → 5.4 | 4.3 → 0.8 |
| `Spear_Thrust_A` | 4.1 → −1.0 | 9.0 → −1.0 |
| `Spear_Thrust_B` | 6.0 → −0.9 | 8.3 → 0.8 |
| `Spear_Run_Strike` | −3.4 → −2.9 | 9.0 → 3.7 |
| `Spear_Jump_Strike` | 5.2 → 5.2 | 11.5 → 11.0 |
| `Spear_Parry` | 3.6 → 0.1 | 3.1 → −0.3 |
| `Staff_Strike_C` | 4.1 → 3.0 | 5.7 → 1.7 |
| `Staff_Jump_Strike` | 1.6 → 1.4 | 3.1 → 3.0 |

The female is measured against the male's trunk. Keys changed for it: `TwoHand_Swing_B`'s contact and follow-through turn the chest less (−4°, −8° and −9°, was −10°, −36° and −37°) and its follow-through hand is 6 cm further out, `Staff_Strike_C` turns the chest 8° less before contact and holds 6 cm further out after it, and `Spear_Parry`'s right hand is 5 to 8 cm further out beside the hip. No contact frame or timing changed. The off hand is left to the consumer's grip fit (mmorpg#1734); where the clips still hold it off the haft is listed on asset-tooling#988.

## Not covered

- Interpolation between keys is not checked; the clips are sampled at 30 fps.
- The game's own runtime posing reads no table yet. mmorpg-presentation bends `spine_01` for the strike aim (its pitch is limited, not the joint), solves `upperarm_r`, `lowerarm_r` and `hand_r` with two-bone IK for the `TimedSword_*` clips (reach and grip height limited, no joint ranges) and sways hair and cloth chains. It can read this table.
