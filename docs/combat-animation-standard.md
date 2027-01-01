# Combat animation standard

This is the bar every attack clip on the Ranger rig has to meet ([#737](https://github.com/moritzbrantner/asset-tooling/issues/737)). The owner's review of the first combat clips (2026-11-17) found them "functional prototypes, but they don't yet feel like convincing combat animations. The character moves through poses without conveying enough force, momentum, or physical commitment". The standard fixes what that review named, and three reference clips show it:

| Clip | Weapon | What it is the reference for |
| --- | --- | --- |
| `Sword_Regular_A` | arming sword and heater shield | fast one-handed attacks |
| `TwoHand_Swing_A` | maul | weight |
| `Spear_Thrust_B` | leaf spear | lunges |

Phase 2 ([#738](https://github.com/moritzbrantner/asset-tooling/issues/738)) applies the standard to every other attack once the owner has checked the references.

## Principles

**The whole body strikes.** Force runs up a chain: feet, hips, torso, shoulders, arms and then the weapon. Each link starts a moment before the next and the hand arrives last. The legs and hips drive every significant attack, so attacks are full-body clips, not upper-body layers. Fencing studies find the expert lunge's power in the rear leg, which extends hip, knee and then ankle ([Mulloy et al., ISBS](https://ojs.ub.uni-konstanz.de/cpa/article/view/6606)), and HEMA teachers put the cut's power in the legs, hips and core rather than the wrist ([Academie Duello](https://www.academieduello.com/?p=4434)).

**The feet do something.** They plant, shift the weight, lunge, step in or pivot. A planted foot stays locked: it does not slide while the body moves over it. The rear heel may lift about the ball as the rear leg pushes.

**Timing is never even.** The phases are:

1. **Wind-up:** readable. The body loads (the knees bend, the hips coil, the weight goes back) and the weapon draws back. A heavy weapon holds at the top for a few frames.
2. **Strike:** much faster than the wind-up. The hips fire first, the chest follows and the weapon whips through over three or four frames.
3. **Contact:** one distinct frame. The lead foot has just planted, the body is committed and the weapon is at its target.
4. **Follow-through:** the weapon carries on past the target, slowing, and drags the body with it in proportion to its weight.
5. **Recovery:** back to a combat-ready stance, which is the family's guard and never a relaxed idle. Its speed fits the weapon: quick for a sword, a heave for a maul.

The clip records the phase boundaries in its `strike` object: `windupEnd`, `contactSeconds` and `recoveryStart`. A consumer aligns hit detection with `contactSeconds` and can add hitstop there.

**The weapon stays out of the body.** The blade, haft or butt never passes through the torso, head or thighs. Only the hands touch it. A long weapon's far end (a spear's butt, a maul's haft end) needs the most care, because it swings on the far side of the hands.

## Weapon families

| Family | Style |
| --- | --- |
| Sword (one-handed, with shield) | A clean cutting arc that leads with the edge. The lead foot steps in and is planted as the blade lands. The hips turn before the chest and the arm, and the shield stays up. A light strike is short, with no long hold. |
| Dagger | Agile and close. Short steps, quick in and out, both hands working. The power comes from the hips over a short range, not big arcs. |
| Spear | Keeps its distance. The rear foot pushes (heel up, rear leg straightening) and the lead foot steps into a lunge. The front knee catches the weight. The point travels along one straight line while the shaft slides through the lead hand until the hands meet. The recovery pulls back out of range. |
| Staff | Two-handed rotational arcs. Both ends work, the hands drive in opposition and the hips turn through each arc. |
| Hammer and maul | Commits its weight. The knees bend and the hips load while the weapon goes up and back, with a hold at the top. Then the lead foot stamps, the body drops and the head accelerates. The follow-through drags the body low, and the recovery heaves it back up. The sledgehammer advice is the same: the power comes from the hips and a knee bend, not the arms ([engineerfix](https://engineerfix.com/how-to-choose-and-use-a-husky-sledge-hammer/), [stack.com](https://www.stack.com/?p=132174)). |
| Unarmed | The feet and hips throw the punch. The rear heel turns on a cross and the guard hand stays at the chin. |

## How the references are made

[`adapters/blender/strike_clips.py`](../adapters/blender/strike_clips.py) authors them as `kind: "body"` strikes. Each key places the weapon hand's grip (`g`) and the weapon's direction (`b`), the chest (`yaw`, `pitch`) and the body:

- `hy`, `hp`, `hr`: the pelvis's yaw, pitch and roll;
- `px`, `py`, `pz`: the pelvis's offset (in Blender's axes, -Y is forward);
- `lx`/`ly`/`lz` and `rx`/`ry`/`rz`: each foot's ball, moved from where it stands in the idle;
- `lw`/`rw`: each foot's turn about its ball;
- `lh`/`rh`: each heel's lift.

A field that a key leaves out holds its value from the previous key. The body tracks never overshoot a key, so a foot keyed in one place stays exactly there. The legs reach their feet with two-bone IK and the head stays on the target while the hips turn. `windup`, `contact` and `recovery` mark the phases as fractions of the clip, and `plants` lists the spans in which each foot is planted.

| Clip | Length | Layer | Wind-up ends | Contact | Recovery starts | Reach, band |
| --- | --- | --- | --- | --- | --- | --- |
| `Sword_Regular_A` | 0.9 s | full body | 0.267 s | 0.4 s | 0.533 s | 1.22 m, mid |
| `TwoHand_Swing_A` | 1.5 s | full body | 0.5 s | 0.667 s | 0.9 s | 1.07 m, mid |
| `Spear_Thrust_B` | 0.9 s | full body | 0.333 s | 0.467 s | 0.567 s | 2.25 m, high |

**For the game:** these three clips were `spine_01` upper-body layers (the library `Sword_Regular_A` was already full body) and are full body now. Play them on the whole skeleton, not over the locomotion legs. They are in place, but the body travels inside the clip (the spear's pelvis moves 0.35 m forward at contact), so blend out of a run into them and do not move the root during the attack. Each starts and ends in its family's guard: `Sword_Idle` with the shield up, `TwoHand_Guard_Loop` and `Spear_Guard_Loop` (the hands' keys match those guards), with the knees softly bent. The library `Sword_Regular_A_Rec` is no longer needed after `Sword_Regular_A`, which recovers by itself, but it stays in the bundle.

## The checks

[`src/combat-clip-checks.ts`](../src/combat-clip-checks.ts) checks a built clip. It samples each frame of the clip's glTF channels on the figure's joints. A joint that the clip does not key stands in the first `Idle_Loop` pose, which is what an upper-body clip is layered over. The checks are:

- **Weapon–body clearance:** the held item is a capsule along its grip frame's +Y (`COMBAT_ITEM_CAPSULES`, measured on the published equipment), on its hand socket. The body is four capsules (`BODY_CAPSULES`): the torso from the pelvis to the neck (radius 0.12 m), the head (0.1 m), and each thigh from the hip to the knee (0.075 m). The item is sampled every 2 cm, except within 0.1 m of either hand, where it is held. A clip passes when the deepest point is at most 2 cm inside a capsule. The report names the worst frame, the body part and how far up the item the point is.
- **Planted-foot drift:** for each span in `footPlants`, the foot's ball may move at most 2 cm from where the span starts. An in-place gait's `footPlants` (mmorpg#804) are checked against the ground moving back at its `sourceRootDisplacement` over its length.
- **Timing profile:** the strike point's peak speed between `windupEnd` and the contact must be at least three times its mean speed over the wind-up. A clip without `windupEnd` (every clip from before this standard) takes the slowest frame in the last two thirds before the contact instead, and the report says the end was inferred.

A game interpolates between the keys, so a hand that turns most of a revolution from one key to the next can whip its weapon through the body between two clean keys. With `substeps` (`CLEARANCE_SUBSTEPS`, 4) the clearance check also samples between the keys ([mmorpg#804](https://github.com/moenarch-games/mmorpg/issues/804)). A strike that records no `strike` object is checked with its role family's item (`combatCheckEntry`): the library sword strikes with the arming sword, and the cast recipe's `staff.strike.*` and `mace.strike.*` with the quarterstaff on `hand_r.staff` and the flanged mace on `hand_r.weapon`.

The Ranger build test (`test/humanoid-ranger.test.ts`) runs the checks on every strike clip of the built bundle. Every check must pass for the clips in `RANGER_COMBAT_STANDARD_CLIPS` (`src/ranger-clips.ts`). The test logs the others' reports, and a clip joins the list when phase 2 redoes it. [`test/combat-clip-checks.test.ts`](../test/combat-clip-checks.test.ts) covers the checks themselves on a small stand-in rig.

To check a build or a published release by hand:

```sh
bun scripts/check-combat-clips.ts <character .gltf/.glb or clips .glb> <humanoid-clips.json> <humanoid-sockets.json> [clip ...]
```

Without clip names, the script checks every clip with a `strike` object, the library sword strikes and the staff and mace strikes. It prints one line per clip, or JSON with `--json`. `--between` checks every clip's clearance between its keys; the clips of `RANGER_CLEARANCE_CLIPS` always are.

### The in-game clipping fixes (mmorpg#804)

The game found the weapon inside the torso in four clips that phase 2 has not redone. Each is fixed on its own, keeping its timing and contact, and the build test holds it to the clearance check between its keys (`RANGER_CLEARANCE_CLIPS`; no deeper than the first frame, `startMeters`, for the idle staff), and `Sword_Cleave` also to its planted feet. The male figure's published bundle (before) and this change (after), checked between the keys. The female figure's clips were 6.9 to 14.6 cm into the torso and now clear it too (`Sword_Cleave` by 0.9 cm; `Mace_Swing_B` touches the right thigh's capsule by 0.2 cm, within the tolerance):

| Clip | Cause | Before | After |
| --- | --- | --- | --- |
| `Sword_Cleave` | The blade's direction, eased from the wind-up (pointing back) to the contact (front-left), passed through the chest at 0.42 s. A key at 0.41 s now carries it out round the right side. | 13.4 cm into the torso | 1.3 cm clear; feet 0.1 cm; 3.8× |
| `Staff_Strike_A` | The shaft ran from the thrusting hand back through the chest, and swung through it out of and back into the idle. The guard now crosses before the chest, the thrust's grip is within reach and the staff comes forward upright before it tips into the guard. | 11.9 cm into the torso | clear (the idle staff it starts and ends with stays 2.2 cm into the right thigh's capsule, 7 cm on the female figure); 1.8× (was 0.85×) |
| `Staff_Strike_B` | As the jab, and the follow-through swung the staff's head round behind the body. The foot now sweeps low across the front while the head rises past the right shoulder. | 13.6 cm into the torso | clear (idle first frame as above); 1.8× (was 1.5×) |
| `Mace_Swing_B` | The pommel crossed the chest on the way up to the backhand's wind-up. The mace now lifts before the chest first, and holds a moment at the top. | 6.6 cm into the torso | 4.2 cm clear; 3.1× |

Checking the published references between their keys also finds `Sword_Regular_A`'s blade 11.1 cm into the torso at 0.18 s and `TwoHand_Swing_A`'s haft 3.0 cm into the left thigh at 1.02 s, from forearm turns of up to 178° between keys. Phase 2 fixes that in the recipe (below), and the build test now checks every clip of `RANGER_COMBAT_STANDARD_CLIPS` between its keys as well.

### Before and after

The published `humanoid-ranger-male` bundle (before) and this build (after), from `scripts/check-combat-clips.ts`:

| Clip | Clearance (deepest point) | Planted feet | Strike / wind-up speed |
| --- | --- | --- | --- |
| `Sword_Regular_A` before | 6.3 cm clear | none planted | 3.5× (wind-up end inferred) |
| `Sword_Regular_A` after | 1.8 cm clear | 0.0 cm (both feet) | 4.7× (wind-up 5.8 m/s, strike peak 27.2 m/s) |
| `TwoHand_Swing_A` before | 12.0 cm into the torso (haft end, follow-through) | none planted | 9.0× (inferred) |
| `TwoHand_Swing_A` after | 0.4 cm clear | 0.3 cm (lead foot after its stamp) | 8.2× (3.2 to 26.5 m/s) |
| `Spear_Thrust_B` before | 3.2 cm into the right thigh (butt) | none planted | 0.23× (inferred; the guard snaps in from the idle faster than the thrust) |
| `Spear_Thrust_B` after | 0.2 cm clear | 0.4 cm (lead foot after its recovery step) | 8.9× (1.2 to 10.8 m/s) |

The library `Sword_Regular_A` already cleared the body and struck fast. Its failings are ones the checks cannot see. It is a dashing cut made for root motion (0.83 m of travel), so in place it drops into a deep crouch and turns away. It has no planted lead foot, and it ends with the blade raised, not in a guard: its `_Rec` clip finishes it. Over all 47 strike clips (with the library sword strikes), 37 fail at least one check in the published bundle and 35 in this build, the references now passing; most failures are clearance, with the head and torso the usual victims. Phase 2 starts from that list.

## Phase 2 (#738)

Phase 2 carries the standard to the other attacks, the sword and spear families first (moenarch-games/mmorpg#914 needs distinct sword and spear movesets). They join `RANGER_COMBAT_STANDARD_CLIPS`, except the two running strikes, which have no planted feet and are held to the clearance check in `RANGER_CLEARANCE_CLIPS`.

| Clip | Weapon style | What it is now |
| --- | --- | --- |
| `Sword_Regular_B` (0.8 s) | sword counter | A flat backhand that answers the forehand: chambered over the left shoulder as the hips turn left and the shield drops out of the way, then the right heel turns out and the hips drive right ahead of the chest, the blade sweeping flat across at head height. It was a library clip that dived into a low pose. |
| `Sword_Regular_C` (1.2 s) | sword heavy strike | A stepping vertical chop: the weight back and the blade held a beat high over the head, then a long lead step, the body dropping into it and the blade coming straight down the centre line as the foot plants, staying low a moment before it heaves back into the guard. It was a 2 s library flourish with a spin. |
| `Sword_Run_Strike` | sword | The diagonal cut on the run, now from the sword-and-shield guard and back to it, with the shield swinging out to the left against the cut so it never hides it from behind. |
| `Sword_Jump_Strike` (1 s) | sword | A slash: coiled in the air with the blade cocked over the right shoulder, a diagonal cut a frame after touchdown, and a 0.2 m landing before rising into the guard. |
| `Spear_Thrust_A` (0.7 s) | spear jab | A short lunge: a small draw back on the rear leg, then the rear heel lifts and the leg pushes, the lead foot slides out and the point drives along one line at the belly; held at full reach, then back out of range. It was an upper-body arm extension. |
| `Spear_Run_Strike` | spear | A long thrust off the right shoulder on the stride, from the spear guard and back to it. |
| `Spear_Jump_Strike` (1 s) | spear | A plunge: the spear overhand in the air, driven with both arms into a target on the ground 1.3 m ahead as the feet touch, the knees taking 0.27 m with the chest over the shaft, then wrenched out and up into the guard. |

**Jumping strikes land in the guard.** Every family's jump attack used to end in `Jump_Land`'s same deep crouch (the pelvis 0.46 m down). The recipe's `leap` kind keeps the air from `Jump_Loop` and `Jump_Start`, then lets the legs reach down by IK for the idle's footing, which `Jump_Land`'s first pose stands within 4 cm of. From the touch the feet stay planted and the body keys take over, so each weapon lands as deep as it needs (the sword 0.2 m, the spear's plunge 0.27 m) and rises straight into its guard. The clip records `landSeconds`, `to` (the guard clip at 0 s), the phases and both feet planted from the touch.

**Running strikes go from the guard to the guard.** `Jog_Fwd_Loop`'s arms carry a sword up before the face and a spear back over the right shoulder. A strike that left and rejoined those arms swung the weapon through the head (the sword) or turned the spear half round past the torso, and the swing round was faster than the thrust. The reworked running strikes hold their upper body in the family's guard over the run's legs from the first frame to the last, as every other reworked attack does; the game blends its run's upper body into them.

**No more flips between frames.** Two recipe fixes apply to every strike: the forearm's half of the hand's twist is unwrapped against the last frame's, so it no longer flips half a turn when the twist passes 180°, and a blade keeps leading with the edge it led with instead of rolling half a turn when the swing reverses. The flips were what put `Sword_Regular_A` and `TwoHand_Swing_A` into the body between their keys.

The published `humanoid-ranger-male` bundle (before) and this build (after), from `scripts/check-combat-clips.ts --between` on the strike recipe's output over the published clips:

| Clip | Before | After |
| --- | --- | --- |
| `Sword_Regular_A` | 11.1 cm into the torso | 1.7 cm clear; feet 0.0 cm; 4.7× |
| `Sword_Regular_B` | 13.5 cm clear; no feet planted | 9.6 cm clear; feet 0.0 cm; 3.5× |
| `Sword_Regular_C` | 5.9 cm into the left thigh; no feet planted | 3.0 cm clear; feet 0.0 cm; 6.9× |
| `Sword_Run_Strike` | 10.0 cm into the head | 5.3 cm clear; 7.0× |
| `Sword_Jump_Strike` | 12.3 cm into the head; no feet planted | 2.7 cm clear; feet 0.0 cm; 8.5× |
| `Spear_Thrust_A` | 3.4 cm into the right thigh; 0.22× | 0.9 cm clear; feet 1.0 cm; 9.0× |
| `Spear_Run_Strike` | 10.6 cm into the torso; 0.33× | 3.0 cm clear; 11.6× |
| `Spear_Jump_Strike` | 14.5 cm into the torso; 1.4× | 0.9 cm clear; feet 1.0 cm; 12.6× |
| `TwoHand_Swing_A` | 3.0 cm into the left thigh | 0.1 cm clear (unchanged keys) |

Over the recipe's strike clips (29 before, 31 with `Sword_Regular_B` and `C`), 26 failed a check before and 19 after, and no clip that passed fails now.

### Mace, two-handed and unarmed

The second step redoes the families the owner found weakest: the mace, the maul and the bare fists. Every clip starts and ends in its family's guard (`Mace_Guard_Loop`, `TwoHand_Guard_Loop`, `Unarmed_Guard_Loop`; the hands' keys match them). The standing strikes are full body, the jumps are `leap`s that land in the guard and the running strikes hold the guard over the run's legs. On the run the body leans forward over the guard, so the mace and maul guards there sit a few centimetres lower and further out from the face. `Mace_Swing_A` and `B` were the cast recipe's upper-body blows; they move to the strike recipe with their names and roles (the cast family has 19 clips now, the strike family 33).

| Clip | Weapon style | What it is now |
| --- | --- | --- |
| `Mace_Swing_A` (0.9 s) | mace overhand | The knees load and the hips coil right as the mace goes up behind the right shoulder, the left fist out ahead; a beat, then the lead foot steps in, the hips fire ahead of the chest, the fist pulls back to the hip against the swing and the head comes over and down at chest height, carried on low past the left knee. |
| `Mace_Swing_B` (0.9 s) | mace backhand | The mace lifts before the chest (as the mmorpg#804 fix did) and chambers over the left shoulder with the hips turned left, held; then the right heel turns out, the hips drive right ahead of the chest and the head sweeps across at head height and on wide of the right side. |
| `Mace_Swing_C` (1.2 s) | mace finisher | A stepping vertical smash: the mace held high over the head, then a long lead step with the body dropping into it as the head comes down the centre line; the knees stay deep a beat under the weight before the heave back up. Was 0.9 s and upper body. |
| `Mace_Run_Strike` | mace | An overhand on the stride from the guard and back to it, the left fist reaching ahead and pulled back against the blow. |
| `Mace_Jump_Strike` (1 s) | mace | A hammer slam: the mace up behind the head in the air, slammed down low ahead as the feet touch, the knees taking 0.3 m with the chest over it. |
| `TwoHand_Swing_B` (1.3 s) | maul backhand | Wound back past the left shoulder with the hips coiled and the knees loaded, held; then the rear heel turns out, the hips unwind ahead of the chest and the head sweeps flat across at the waist, dragging the chest round after it. Was upper body. |
| `TwoHand_Swing_C` (1.5 s) | maul finisher | A stepping overhead smash: hauled overhead with the body rising on the rear leg, held; then a long lead step and the body dropping on to the blow, the head driven down into the ground ahead (low band); deep in the knees a beat, then the heave. The head no longer hangs down the back, where its haft went through the torso. |
| `TwoHand_Run_Strike` | maul | Up over the right shoulder on the stride, the head upright behind it so the haft's end stays off the chest, then down across the body; guard to guard. |
| `TwoHand_Jump_Strike` (1 s) | maul | A ground slam: overhead in the air, over the top as the feet touch, the knees taking 0.34 m; the hands land to the right of the centre line so the haft's end stays out of the chest as the body bends over it. |
| `Unarmed_Jab` (0.5 s) | fist jab | A small dip, then the left fist snaps straight out on a short slide of the lead foot, the left shoulder turning in; nearly the full arm's length. |
| `Unarmed_Cross` (0.7 s) | fist cross | The weight sinks back with the hips coiled, a beat; then the rear heel turns out and the hips fire ahead of the chest, the right fist driving straight through, the left kept at the chin. |
| `Unarmed_Hook` (0.7 s) | fist hook | The chest and hips coil left as the left fist goes out wide with the elbow up; then the lead heel turns in and the hips snap right, the fist swinging round level at head height on a lateral arc. |
| `Unarmed_Run_Strike` | fists | A shoulder barge from the guard and back to it; the shoulder is held drawn back until the right foot lands, then driven through in two frames. |
| `Unarmed_Jump_Strike` (1 s) | fists | An overhand right: cocked high behind the shoulder in the air, then over and down at a target before the knees as the feet touch. It was a two-fisted hammer, the same impact as the maul's. |

The jab, the cross and the hook were three upper-body arm swings of about the same size (0.44 to 0.65 m of reach). Now the jab is a straight snap of the lead arm (0.78 m), the cross a rear-hand drive off the hips and the rear heel (0.80 m) and the hook a lateral arc on the lead foot's pivot (0.56 m).

The published `humanoid-ranger-male` bundle (before) and this build (after), from `scripts/check-combat-clips.ts --between` on the strike recipe's output over the published clips. A bare fist holds no item, so the fists have no clearance to check; the build test holds them to the planted feet and the timing:

| Clip | Before | After |
| --- | --- | --- |
| `Mace_Swing_A` | 0.1 cm clear; upper body; 4.2× (inferred) | 5.2 cm clear; feet 0.7 cm; 5.8× |
| `Mace_Swing_B` | 4.2 cm clear; upper body; 3.1× (inferred) | 6.2 cm clear; feet 0.0 cm; 5.9× |
| `Mace_Swing_C` | 2.1 cm clear; upper body; 3.4× (inferred) | 0.5 cm into the torso (within the 2 cm tolerance); feet 0.1 cm; 9.9× |
| `Mace_Run_Strike` | 11.5 cm into the head | 2.5 cm clear; 6.9× |
| `Mace_Jump_Strike` | 11.9 cm into the head; no feet planted | 2.9 cm clear; feet 0.0 cm; 19× |
| `TwoHand_Swing_B` | 13.7 cm into the head; upper body | 0.6 cm into the torso (within tolerance); feet 0.0 cm; 8.2× |
| `TwoHand_Swing_C` | 12.9 cm into the torso; upper body | 4.2 cm clear; feet 0.0 cm; 12.6× |
| `TwoHand_Run_Strike` | 12.7 cm into the torso | 0.5 cm clear; 8.9× |
| `TwoHand_Jump_Strike` | 13.7 cm into the torso; no feet planted | 2.2 cm clear; feet 1.2 cm; 26.9× |
| `Unarmed_Jab` | 1.9× (inferred) | feet 1.1 cm; 5.4× |
| `Unarmed_Cross` | 2.9× (inferred) | feet 0.0 cm; 11.5× |
| `Unarmed_Hook` | 1.1× (inferred) | feet 0.0 cm; 5.2× |
| `Unarmed_Run_Strike` | 1.5× (inferred) | 4.9× |
| `Unarmed_Jump_Strike` | 2.2× (inferred); no feet planted | feet 1.1 cm; 18.3× |

The standing and jumping clips join `RANGER_COMBAT_STANDARD_CLIPS`, the mace and maul running strikes `RANGER_CLEARANCE_CLIPS` (`Mace_Swing_B` leaves it for the standard). Over the recipe's 33 strike clips, 8 fail a check now, all in the staff, dagger and bow families. The staff, dagger and bow attacks and the family stances follow.

### Staff, dagger and bow

The third step redoes the last three families and gives every family a guard its attacks start from and recover into. The staff jab and sweep `Staff_Strike_A` and `B` were the cast recipe's upper-body thrusts; they move to the strike recipe with their names and roles (the cast family has 17 clips now, the strike family 35). `Bow_Bash_B` was a push kick; it is a forehand bow strike now, so its role is `bow.strike.forehand` and its contact `hand_l` (it was `bow.strike.kick` on `foot_r`, with `strikeJoint` `ball_r`). A clip may now strike with another point up its item than its family's (`tip`): the staff's head (0.95 m) or the bow's lower limb. With these, no strike is an upper-body layer any more, every running strike goes from its guard back to it and every jumping strike lands in its guard.

| Clip | Weapon style | What it is now |
| --- | --- | --- |
| `Staff_Strike_A` (0.7 s) | staff jab | From the staff guard the right hand draws back to the hip on a sink into the rear leg; then the rear heel lifts, the lead foot slides out, the hips snap square and the head drives up the line at the face. |
| `Staff_Strike_B` (0.9 s) | staff sweep | The hips coil right and the knees load as the foot swings back low beside the right leg; then the right heel turns, the hips drive left and the hands work against each other, the foot sweeping across at shin height (low band) while the head goes up past the right shoulder. |
| `Staff_Strike_C` (1 s) | staff overhead | A stepping lever blow: the right hand drops and the left lifts, rocking the head up and back over the head, a beat; then the lead foot steps in, the hips fire and the hands drive in opposition, levering the head over on to a head-height target. Was 0.8 s and upper body, striking with the foot. |
| `Staff_Run_Strike` | staff | The head swung back past the right shoulder on the stride, then swept round flat at the ribs as the right foot strikes; guard to guard. |
| `Staff_Jump_Strike` (1 s) | staff | An overhead slam: the head rocked up and back in the air, levered over as the feet touch and driven into the ground ahead, the knees taking 0.28 m. |
| `Dagger_Run_Strike` | daggers | Quick in and out: the right dagger drawn to the hip on the stride, snapped out at the belly as the right foot strikes, the left pulled back across the chest; guard to guard. |
| `Dagger_Jump_Strike` (0.9 s) | daggers | A stab: both daggers up over the shoulders in the air, driven down together into a target before the knees as the feet touch; a short 0.18 m landing and a quick spring back into the light dagger guard. |
| `Bow_Bash_A` (0.8 s) | bow backhand | The bow drawn across before the right shoulder as the hips coil, a beat; then the lead foot steps in, the hips drive left and the upper limb whips out across at the head. Was upper body. |
| `Bow_Bash_B` (0.8 s) | bow forehand | The bow out wide to the left as the hips coil left; then the right heel turns out, the hips drive right and the upper limb swings in across the front at the head. Was a push kick. |
| `Bow_Run_Strike` | bow | The backhand on the stride, guard to guard. |
| `Bow_Jump_Strike` (1 s) | bow | A spike: the bow raised high and upright in the air, its lower limb's tip driven down into a target before the knees as the feet touch. |

A bow is 2 m long and held in its middle, so every bow strike keeps it near upright with the lower limb tipped forward: tipped back, the lower limb swept through the thighs (all four bow clips failed on that, 11 to 16 cm deep). A quarterstaff's ends work in opposition, so a rotational swing carries the far end round the other side of the body; the swings keep the right hand out to the side as the far end goes past.

**Stances.** Every family's guard is the first and last pose of its attacks. The bow gets one (`Bow_Guard_Loop`, `bow.guard`, in the `ready` family, now 26 clips): the bow upright before the left side of the chest like a short staff, the right fist at the chin. The staff guard is a diagonal with the head up toward the target over the left hand and the foot low beside the right hip (it was held across the body to the left); the maul guard is low and committed, the head down toward the ground ahead and the chest bent over it (it was upright before the chest; `TwoHand_Swing_A`, `B` and `C`, the run and the jump start and end there, and `A` first swings the head back low past the right side before it goes up). The dagger guard (light and forward), the spear's (at distance), the mace's and the fists' stay as they were. The guards stay `spine_01` layers, as #717 made them, so the legs are the game's: [`review/combat-standard/Stances.jpg`](../review/combat-standard/Stances.jpg) shows them all, before and after.

The published `humanoid-ranger-male` bundle (before) and this build (after), from `scripts/check-combat-clips.ts --between` on the strike recipe's output over the published clips:

| Clip | Before | After |
| --- | --- | --- |
| `Staff_Strike_A` | 2.2 cm into the right thigh (the idle staff); upper body; 1.8× (inferred) | 4.3 cm clear; feet 0.1 cm; 5.4× |
| `Staff_Strike_B` | 2.2 cm into the right thigh (the idle staff); upper body; 1.8× (inferred) | 2.6 cm clear; feet 0.0 cm; 21.8× |
| `Staff_Strike_C` | 11.2 cm into the head; upper body; 2.2× (inferred) | 6.1 cm clear; feet 0.6 cm; 5.4× |
| `Staff_Run_Strike` | 14.0 cm into the torso; 1.3× (inferred) | 0.5 cm into the right thigh (within the 2 cm tolerance); 7.0× |
| `Staff_Jump_Strike` | 12.7 cm into the torso; no feet planted; 1.2× (inferred) | 0.6 cm into the head (within tolerance); feet 1.2 cm; 14.0× |
| `Dagger_Run_Strike` | 1.5 cm into the left thigh; 4.6× (inferred) | 3.4 cm clear; 5.7× |
| `Dagger_Jump_Strike` | 9.8 cm into the head; no feet planted | 11.6 cm clear; feet 1.1 cm; 13.2× |
| `Bow_Bash_A` | 15.0 cm into the torso; upper body | 3.8 cm clear; feet 0.0 cm; 3.9× |
| `Bow_Bash_B` | 11.0 cm into the left thigh; 0.32× (inferred) | 7.9 cm clear; feet 0.0 cm; 6.5× |
| `Bow_Run_Strike` | 16.1 cm into the torso | 1.4 cm into the left thigh (within tolerance); 6.2× |
| `Bow_Jump_Strike` | 12.1 cm into the left thigh; no feet planted | 8.0 cm clear; feet 1.2 cm; 11.1× |

The low maul guard leaves the maul clips passing: `TwoHand_Swing_A` 0.1 cm clear (4.8×), `B` 0.1 cm clear (5.2×), `C` 4.2 cm clear, the run 0.4 cm into the left thigh (within tolerance), the jump 2.2 cm clear. The standing and jumping clips join `RANGER_COMBAT_STANDARD_CLIPS` and the staff, dagger and bow running strikes `RANGER_CLEARANCE_CLIPS`; the staff jab and sweep leave it for the standard. All 35 of the recipe's strike clips pass every check now.

### The daggers and the footing

The last step redoes the Rogue's dagger attacks and gives every guard its own footing.

**The dagger attacks** were the dagger recipe's upper-body arm swings from `Dagger_Idle_Loop` ([`dagger_clips.py`](../adapters/blender/dagger_clips.py), #418). They move to the strike recipe with their names and roles (the dagger family has 5 clips now, the strike family 40) and are full body from the dagger guard back to it: short quick steps, the hips driving each blade over a short range and the other dagger working against it. `Dagger_Slash_L` strikes with the left dagger (the recipe's `dagger.l`: the left hand's dagger on `hand_l.weapon` strikes, the right holds the other), so its `strike.weapon.socket` is `hand_l.weapon` and its `offhand` the right hand's `hand_r.weapon`. `Dagger_Gouge` strikes with the pommel (`strikePoint` 0.08 m below the grip).

| Clip | Weapon style | What it is now |
| --- | --- | --- |
| `Dagger_Stab_R` (0.5 s) | dagger stab | The right dagger drawn back to the hip on a sink into the rear leg; then the lead foot slips in, the hips snap left and the point goes straight in at the chest, the left dagger pulled back across the body; straight back out. Was 0.4 s. |
| `Dagger_Slash_L` (0.5 s) | off-hand slash | The left dagger wound up high over the left shoulder as the hips coil left; then the right heel turns out, the hips drive right ahead of the chest and it cuts down across the front, edge first, carried on low to the right. Was 0.4 s. |
| `Dagger_Sinister` (0.7 s) | double stab | The right dagger in at the chest on a short step, pulled back to the hip as the left cocks, then the left in on a second, longer step with the hips snapping back the other way. Was 0.6 s. |
| `Dagger_Poison` (0.9 s) | coat and slash | The left dagger turned up before the chest as the vial, the right blade laid across it and drawn back; carried out round the right side (so the point never passes the face) and cocked over the shoulder, then a short step and the hips fire left as it slashes down across. Was 0.8 s. |
| `Dagger_Gouge` (0.6 s) | pommel jab | The dagger turned point down so the pommel leads, drawn back by the ear on a sink; a short step and the hips snapping left drive the pommel up into the face. Was 0.5 s. |

**For the game:** the five clips are full body now (they were `spine_01` layers): play them on the whole skeleton from `Dagger_Guard_Loop` and back to it, not from `Dagger_Idle_Loop`. Their contacts move later (`Dagger_Stab_R` and `Dagger_Slash_L` 0.208 s to 0.233 s, `Dagger_Sinister` 0.192 s to 0.233 s, `Dagger_Poison` 0.544 s to 0.567 s, `Dagger_Gouge` 0.25 s to 0.267 s), and each records a `strike` object.

**Footing.** The guards were `spine_01` layers over the game's legs, so every family stood on the idle's feet. Now each family has a stance (`STANCES` in [`strike_clips.py`](../adapters/blender/strike_clips.py) and [`ready_clips.py`](../adapters/blender/ready_clips.py)): the pelvis moved and turned and each foot moved, turned and its heel lifted from the idle's footing. Its guard stands on it, full body (the legs by two-bone IK, the feet planted for the whole loop), and every `body` and `leap` strike of the family adds it to all its keys, so the strike starts and ends standing as the guard stands and a planted foot stays planted. The hands' keys move with the pelvis and the chest takes back the stance's hip turn, so the upper body holds its keys. The idle already stands staggered, the left foot 0.46 m ahead and the right turned out 43°:

| Family | Stance |
| --- | --- |
| Spear | Long, the weight back: the lead foot 0.14 m further out, the rear 0.1 m back and turned out further, the hips turned 14° to the right and 6 cm lower. |
| Maul | Wide and low: each foot 9 cm out to its side and 6 cm further apart, both turned out, the hips 9 cm lower. |
| Dagger | Light: the rear foot 5 cm in (a shorter stance), both heels up on the balls of the feet, the knees soft. |
| Staff | Square: the feet 6 cm further out each side and slightly closer front to back, the hips 4 cm lower. |
| Sword and shield | `Sword_Idle`'s bladed footing (the library guard): the feet a little wider and the hips 10 cm lower. |
| Mace | Bladed: the lead foot out, the rear back and turned out, the hips turned 8°. |
| Fists | Bladed: the lead foot out, the rear back and turned out with its heel up, the hips turned 10°. |
| Bow | Open: the feet apart and both turned out. |

[`Guard_Footing.jpg`](../review/combat-standard/Guard_Footing.jpg) shows every guard before (over the idle's legs) and after. **For the game:** play a guard on the whole skeleton while standing; while moving, keep layering its `spine_01` subtree over the locomotion. The running strikes keep the run's legs.

The published `humanoid-ranger-male` bundle (before) and this build (after), from the checks of `scripts/check-combat-clips.ts`, between the keys, on the strike recipe's output over the published clips. The library dagger strikes have no `strike` object, so before they are checked with the blackened dagger on the striking hand and their recorded contact:

| Clip | Before | After |
| --- | --- | --- |
| `Dagger_Stab_R` | 9.9 cm clear; upper body; 0.14× (inferred) | 10.9 cm clear; feet 0.0 cm; 4.8× |
| `Dagger_Slash_L` | 13.2 cm clear; upper body; 2.4× (inferred) | 10.6 cm clear; feet 0.0 cm; 4.1× |
| `Dagger_Sinister` | 9.8 cm clear; upper body; 1.8× (inferred) | 7.8 cm clear; feet 0.2 cm; 3.5× |
| `Dagger_Poison` | 6.3 cm into the head; upper body; 4.3× (inferred) | 9.8 cm clear; feet 0.8 cm; 3.5× |
| `Dagger_Gouge` | 1.2 cm clear; upper body; 0.16× (inferred) | 5.8 cm clear; feet 0.0 cm; 4.6× |

With the stances under them, every other strike still passes. The 35 clips of the last step keep their feet and timing; their clearance moves by at most 2.5 cm (`Staff_Strike_C` 6.1 to 3.6 cm clear, `Bow_Bash_B` 7.9 to 5.7 cm, `Bow_Bash_A` 3.8 to 5.7 cm), and the least clear is `Staff_Jump_Strike`, 1.3 cm into the head, within tolerance (was 0.6 cm). All 40 of the recipe's strike clips pass every check. The five dagger strikes join `RANGER_COMBAT_STANDARD_CLIPS`.

### The off hand

On a staff or a spear the left hand holds the shaft where it passes nearest a point ahead of and below its shoulder, or the nearest point of its range it can reach; a great weapon's left hand stays 0.22 m down the haft. That is where the recipe aims. In a far swing the arm did not follow, and the joint limits moved it again afterwards, so in the released clips the hand was up to 21 cm off the shaft, in the guards and the maul's idle too.

The figure build and the animation kit now put it back as their last step (#988, [`src/off-hand.ts`](../src/off-hand.ts)). The left arm, with the shoulder girdle, is solved over the whole clip: the grip on the shaft within the range `offHandHold` gives ([`src/ranger-clips.ts`](../src/ranger-clips.ts)), every joint inside the [limits](humanoid-joint-limits.md), the arm out of the trunk, and no jump from key to key. The weapon, the right arm and the body do not move. Draws and sheathes are left alone, as the hand takes the shaft up or lets it go there.

`checkOffHand` allows 3 cm, a shaft's radius and a little, and the Ranger build test holds every such clip to it, between the keys too. In a strike the weapon may turn by more than 50° in one frame, and two arms that go straight from key to key part by up to 14 cm for that moment; on the keys they meet. Four clips swing the weapon further out than the arm reaches, for a few frames, and have a limit of their own (`OFF_HAND_BEYOND_REACH`): `Staff_Run_Strike`, `Staff_Jump_Strike`, and the greatsword's run and run strike. To print a figure's clips: `bun scripts/check-arm-clearance.ts <clips.glb> --side l --sockets <humanoid-sockets.json>`.

## Heavy running (#823)

The owner (2026-11-22): every weapon's running strike reused the same jog legs; a heavy weapon or a heavy load should run heavier. `Heavy_Run_Fwd_Loop` (gait_clips.py) is the heavy run at the game's 6.3 m/s: a shorter stride (1.68 m steps against the run's 1.89, so a quicker cadence), a longer ground contact, a low and flat flight, the hips lower, the chest leant into it and the arms braced. The two-handed running strikes stand on its stride, held to the whole standard: two strides from the great weapon's upright carry on the heavy run (`TwoHand_Run_Loop`, `TwoHand_Sword_Run_Loop`) back to it, the third footfall the striking stride, reaching long and planting deep while the hips sink under the blow and drive round ahead of the chest. Each weapon keeps its own blow: the hammers (the maul and the great hammer, one clip) slam straight down the centre line from overhead, the great axe chops on a diagonal from high right to low left, the greatsword sweeps flat across at chest height. Every planted span holds the ball still on the ground moving back at the ground speed, which the strike records (`strike.groundSpeedMetersPerSecond`) and the planted-foot check counts. `Carry_Run_Loop` (raid_clips.py) is the loaded run's upper body over the same legs. The light weapons keep the shared jog. The spear stays on it too: it is a light thrusting weapon here.

From `scripts/check-combat-clips.ts`, between the keys, on the male (`TwoHand_Run_Strike` was 0.4 cm into the left thigh on the jog's legs); the female passes too (worst 0.6 cm into the head):

| Clip | Item | Clearance | Feet | Timing |
| --- | --- | --- | --- | --- |
| `TwoHand_Run_Strike` | maul | 0.9 cm into the head (the butt at the top of the wind-up; within tolerance) | 0.0 cm | 10.1× |
| `TwoHand_Axe_Run_Strike` | great axe | 2.3 cm clear | 0.0 cm | 10.4× |
| `TwoHand_Sword_Run_Strike` | greatsword | 0.1 cm into the head | 0.0 cm | 8.5× |
| `TwoHand_Run_Loop` | maul | 9.6 cm clear | 0.0 cm | - |
| `TwoHand_Sword_Run_Loop` | greatsword | 1.3 cm clear | 0.0 cm | - |

The capsules are coarse, so each clip was also scanned on the posed body mesh of both figures with the real item on its socket at every frame (the maul and the great hammer for `TwoHand_Run_Strike` and on `TwoHand_Run_Loop`, the great axe for the axe strike and on `TwoHand_Run_Loop`, the greatsword for its strike and loop): no item vertex inside the body in any frame, outside the haft or grip between the two hands. The crate, sack, firewood, hay, large basket and water jug on `Carry_Run_Loop` over `Heavy_Run_Fwd_Loop`: none inside the male's body or arms in any frame. On the female the bracers still graze the load's sides (2-6 vertices in most frames; 21 at worst with the crate) and the driving thighs touch the sack, firewood and water jug in one or two frames, as her walking carry already does (`Carry_Walk_Loop`: the crate 7 vertices, the sack 2, the hay 5); the hold is the walk's, sized for the male.

## Inside the joint limits (#918)

The figure build keeps every clip inside the rig's [joint limits](humanoid-joint-limits.md) (#914). The strikes had reached their weapon's angle by bending the wrist far past its range, so limiting them turned the weapons, and 16 of the 42 strikes the build test holds to this standard newly put the weapon into the body (`Staff_Jump_Strike` already did). The recipe now solves each arm inside the limits: the shoulder, the elbow and the forearm's twist carry the weapon's angle and the wrist stays in its range, and only where that is not enough does the hand turn about the weapon's own line (the weapon stays exactly where its key puts it; a blade then leads with its edge turned a little). Each clip is planned over its frames so the arm moves smoothly instead of jumping between two solutions from one frame to the next, which a game interpolating between the frames would swing through.

Eight strikes and the crossbow reload needed their keys re-authored, each keeping its family's style; every other clip keeps its weapon frames, timing and contacts:

| Clip | Change |
| --- | --- |
| `Spear_Thrust_A`, `Spear_Thrust_B` | The spear lies across the fist, so no wrist holds it along a straight arm: at full reach the lunge goes 10 cm deeper (the lead foot 10 cm further out) and the right hand stays 10 cm further back, the elbow still bent. The point reaches 10 cm less (1.92 and 2.10 m). |
| `Spear_Run_Strike` | Without a lunge on the stride, the right hand drives the butt only to the chest, 30 cm short of a straight arm; the point reaches 1.78 m (was 1.97). |
| `TwoHand_Swing_A` | The low hold after the blow: the hands 8 cm higher, the head 20° nearer the centre line and the chest turned 10° less, so the right wrist holds the haft. |
| `TwoHand_Run_Strike` | The follow-through: the head carried on low a little to the left and swung out less far, as the arms haul it round. |
| `Staff_Run_Strike` | The sweep rises: the staff comes round steep with the right hand further out and ahead, so its foot passes low before the right knee instead of through the hips. The contact's grip moves 6 cm out and 4 cm ahead. |
| `Staff_Jump_Strike` | In the air the staff comes up before the face before it rocks back (its head went through the head before #914 too), and the hands land the slam 6 cm further out and ahead, so the foot swings up clear of the head. |
| `Crossbow_Reload` (and `_Back`) | Muzzle down for the crank the stock is turned 45° further left and canted 30° back, and held level at the waist it is turned 30° further left and canted 60° on to its right side; the crank's handle turns in the left hand; the bolt is laid turned about its shaft and on a frame (`reloadedSeconds` 1.344 to 1.333 s), so it lies in the groove there. |

`scripts/check-combat-clips.ts --between` on the limited clips, the published `humanoid-body-male` bundle limited as #914 limited it (before) and this build (after), the clips that failed:

| Clip | Before | After |
| --- | --- | --- |
| `Sword_Regular_A` | 9.0 cm into the head | 1.8 cm clear; 4.7× |
| `Sword_Regular_C` | 3.9 cm into the right thigh | 2.9 cm clear; 7.1× |
| `Sword_Run_Strike` | 4.9 cm into the torso | 5.3 cm clear; 7.0× |
| `Mace_Run_Strike` | 7.5 cm into the head | 0.5 cm clear; 6.9× |
| `Dagger_Run_Strike` | 4.3 cm into the right thigh | 3.4 cm clear; 5.7× |
| `Staff_Run_Strike` | 13.0 cm into the torso | 0.3 cm into the right thigh (within the 2 cm tolerance); 6.2× |
| `Staff_Jump_Strike` | 2.8 cm into the head | 4.6 cm clear; 12.8× |
| `Spear_Run_Strike` | 13.3 cm into the torso | 2.8 cm clear; 6.8× |
| `Spear_Jump_Strike` | 4.5 cm into the torso | 0.8 cm clear; 12.7× |
| `TwoHand_Swing_A` | 11.3 cm into the torso | 1.3 cm into the torso (within tolerance); 4.8× |
| `TwoHand_Swing_C` | 8.5 cm into the torso | 1.7 cm clear; 6.8× |
| `TwoHand_Run_Strike` | 11.4 cm into the head | 0.1 cm into the head (within tolerance); 10.3× |
| `TwoHand_Jump_Strike` | 7.0 cm into the torso | 2.0 cm clear; 26.7× |
| `Bow_Bash_A` | 6.5 cm into the right thigh | 5.8 cm clear; 3.9× |
| `Bow_Run_Strike` | 5.0 cm into the head | 0.3 cm clear; 6.2× |
| `TwoHand_Axe_Run_Strike` | 10.3 cm into the head | 2.3 cm clear; 10.4× |
| `TwoHand_Sword_Run_Strike` | 4.3 cm into the head | 3.5 cm clear; 8.6× |

All 42 pass the clearance, planted-feet and timing checks, and every clip is inside the joint limits. Three-angle videos of these 17 strikes, before and after with the weapon and the body, are on the pull request.

## Arcade cleave (#1062)

The owner (2026-12-09, mmorpg#1802): the Warden "isn't slicing through the enemies, he's just awkwardly bonking them"; the chosen feel is **arcade cleave**, fast readable wide arcs that carve through groups with follow-through, and the clip, the hitbox, the hurt boxes and the effects must line up ("a horizontal wind animation when we strike from the top"). The game's strike table (mmorpg#1802, `sim-combat`'s `strike_table.rs`) names every Warden sword strike, the direction of its cut and its timing; these 14 clips are authored to it, so the blade sweep the game measures from each clip cuts the way the table declares.

They are the strike recipe's ([`strike_clips.py`](../adapters/blender/strike_clips.py), `ARC_STRIKES`) and a clip family of their own, `arc` (`RANGER_ARC_CLIPS` in [`src/ranger-clips.ts`](../src/ranger-clips.ts)), so they ship in their own `clips.arc.glb` download, last in bundle order; no existing clip changes. The chain and the directed cuts are full-body `body` strikes from the sword guard (`Sword_Idle`'s footing) back to it, the run a `run` strike over the jog's legs and the jump a `leap` that lands in the guard. Each records its `strike` object (`windupEnd`, `contactSeconds`, `recoveryStart`, `footPlants`, the strike point, band and reach), and the nine directed cuts also their `aim` cell, as the sword family's slashes do.

**The cut.** The table declares each cut as the tip's travel over the game's active frames (4 ticks before the contact to 2 after, at 60 Hz) on the figure's frontal plane: 0° flat toward its left, -90° straight down; a thrust travels forward at least 1.5 times its frontal travel. The wind-up shows that cut (raised over the head for an overhead, cocked over the right shoulder for a forehand diagonal, chambered over the left shoulder for a backhand, drawn back flat to the side for a flat cut, drawn back to the hip point first for the thrust) and holds a beat; the strike crosses in two or three frames; the follow-through carries the blade through and wide past the target line (a flat cut sweeps from behind one side round to behind the other), the chest and hips wound round after it; the return brings the blade forward and up round the outside, so the pommel never swings into the body, and settles in the guard.

**Timing.** The chain's light strikes land at 0.267 s (the game fits the wind-up to its 12-tick contact), the finisher at 0.333 s (20 ticks), the directed cuts at 0.333 s (the table's 15-tick startup and 4 ticks into the active window), each with at least 0.25 s of follow-through (the finisher 0.4 s, the jump's landing 0.4 s) before the recovery.

| Clip | Strike | Length | Wind-up / contact / recovery | Cut (measured) | Band, reach | Clearance (male; female) | Planted feet | Strike / wind-up |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `Sword_Arc_A` | First | 0.8 s | 0.2 / 0.267 / 0.533 s | -54° (table -55°) | mid, 1.28 m | 0.3 cm into the torso; 1.1 cm into the torso | 0.4 cm | 5.5x |
| `Sword_Arc_B` | Second | 0.8 s | 0.2 / 0.267 / 0.533 s | -157° (table -155°) | mid, 1.32 m | 9.7 cm clear; 3.9 cm clear | 0.0 cm | 4.6x |
| `Sword_Arc_Finisher` | Finisher | 1.1 s | 0.233 / 0.333 / 0.733 s | -90° (table -90°) | mid, 1.53 m | 3.4 cm clear; 0.4 cm into the head | 0.0 cm | 5.1x |
| `Sword_Arc_Run` | Running | 0.933 s | 0.4 / 0.5 / 0.767 s | -55° (table -55°) | mid, 1.41 m | 3.9 cm clear; 0.2 cm clear | on the run | 7.9x |
| `Sword_Arc_Jump` | Jumping | 1 s | 0.333 / 0.467 / 0.867 s | -91° (table -90°) | low, 1.37 m | 2.1 cm clear; 0.0 cm clear | 0.0 cm | 9.7x |
| `Sword_Arc_High_L` | `High_L` | 0.8 s | 0.233 / 0.333 / 0.6 s | -49° (table -55°) | high, 1.32 m | 1.0 cm clear; 0.2 cm clear | 0.0 cm | 4.4x |
| `Sword_Arc_High_C` | `High_C` | 0.8 s | 0.233 / 0.333 / 0.6 s | -89° (table -90°) | high, 1.50 m | 2.8 cm clear; 0.4 cm into the head | 0.0 cm | 4.3x |
| `Sword_Arc_High_R` | `High_R` | 0.8 s | 0.233 / 0.333 / 0.6 s | -132° (table -125°) | mid (1.27 m), 1.29 m | 4.5 cm clear; 1.1 cm into the head | 0.0 cm | 4.0x |
| `Sword_Arc_Mid_L` | `Mid_L` | 0.8 s | 0.233 / 0.333 / 0.6 s | -18° (table -25°) | mid, 1.42 m | 9.5 cm clear; 8.9 cm clear | 0.0 cm | 3.7x |
| `Sword_Arc_Mid_C` | `Mid_C` | 0.8 s | 0.233 / 0.333 / 0.6 s | a thrust: forward 3.9x its frontal travel | mid, 1.48 m | 5.6 cm clear; 4.9 cm clear | 0.0 cm | 3.2x |
| `Sword_Arc_Mid_R` | `Mid_R` | 0.8 s | 0.233 / 0.333 / 0.6 s | -158° (table -155°) | mid, 1.31 m | 10.0 cm clear; 3.9 cm clear | 0.0 cm | 3.3x |
| `Sword_Arc_Low_L` | `Low_L` | 0.8 s | 0.233 / 0.333 / 0.6 s | -50° (table -60°) | low, 1.24 m | 5.5 cm clear; 2.7 cm clear | 0.0 cm | 4.8x |
| `Sword_Arc_Low_C` | `Low_C` | 0.8 s | 0.233 / 0.333 / 0.6 s | -1° (table -5°) | low, 1.50 m | 2.3 cm clear; 3.6 cm clear | 0.0 cm | 3.2x |
| `Sword_Arc_Low_R` | `Low_R` | 0.8 s | 0.233 / 0.333 / 0.6 s | -131° (table -120°) | low, 1.30 m | 4.6 cm clear; 2.9 cm clear | 0.0 cm | 4.3x |

Renders: [`review/arcade-cleave/`](../review/arcade-cleave/). The figure is drawn as mmorpg's humanoid hurt figure, the capsules the zone hits (`sim-combat`'s hurt volumes: torso, head, arms and legs to scale on its hurt skeleton's joints), with the arming sword and the heater shield on their sockets, so the blade can be judged against what it hits and what it must miss. A sheet per clip (the game camera, from its right and three-quarter front; the start, the wind-up's end, mid-strike, the contact, mid-follow-through, the recovery's start and the end, with the tip's path: the strike in red, the follow-through in orange), a plot of the blade's path per clip on the same capsules (`<clip>.path.jpg`: behind, from the right and from above, by phase, the active window thick and the table's direction as an arrow) and three overview sheets.

The checks are this standard's (clearance between the keys, planted feet, strike against wind-up), on the strike recipe's output on the published male and female bodies; every cut is within 10° of the table's direction (its test tolerance is 30°). Beyond the standard's capsules, the blade also clears both shins and feet by at least 1.7 cm in every frame (the low cuts pass the lead knee closest), and no tip goes below the ground. The standing and jumping clips join `RANGER_COMBAT_STANDARD_CLIPS`, the run `RANGER_CLEARANCE_CLIPS`.

**For the game:** play the chain, the directed cuts and the jump on the whole skeleton (they step, lunge and drop: `Low_*` sinks the pelvis 0.2 to 0.28 m), from the sword guard, in place; the run over the run's legs as `Sword_Run_Strike` is. The stand-ins they replace keep playing until the game switches (mmorpg#1802 re-records `blade_sweeps` and the traces against these clips).

## Renders

Before and after at the game camera's angle (0.42 rad pitch from 12 m, zoomed onto the figure), from the side, three-quarter front and behind: [`review/combat-standard/`](../review/combat-standard/). Phase 2 adds a sheet per reworked clip, the columns the guard, the wind-up's end, the contact, the follow-through and the end. A running strike's columns are its start, the wind-up's end, the contact, the recovery's start and the end, and a jump's start in the air. The staff, dagger and bow step adds [`Stances.jpg`](../review/combat-standard/Stances.jpg) (every family's guard, before and after, from the side and three-quarter front) and [`TwoHand_Guard.jpg`](../review/combat-standard/TwoHand_Guard.jpg) (`TwoHand_Swing_A` from the old guard and the low one; its other sheet stays the #737 before and after). The dagger and footing step adds a sheet per dagger attack (`Dagger_Sinister`'s fourth column is the left dagger's stab) and [`Guard_Footing.jpg`](../review/combat-standard/Guard_Footing.jpg).
