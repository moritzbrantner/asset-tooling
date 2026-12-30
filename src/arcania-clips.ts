// What Arcania's people do (docs/arcania-board.md#movements): clips of the humanoid animation kit, cut and put on the one skeleton
// every body, head and weapon of the kit shares. `putMovements` (src/tidefall-clips.ts) carries a line of this table out.
//
// A name is `<movement>.<stance>`: how a figure stands, runs and strikes depends on what it holds, how it falls does not.
import { add, axisAngle, jointIndex, qmul, restPoseOf, solveLimb, worldOf, type DenseClip, type Rig, type V3 } from "./skeletal-clip.js";
import type { Movement } from "./tidefall-clips.js";

const LEFT = ["clavicle_l"] as const;
/** Where the left hand holds a long haft, from the right one (m). */
const HAFT = -0.2;

export const ARCANIA_MOVEMENTS: Readonly<Record<string, Movement>> = {
  // Standing.
  "idle.arms": { cuts: [{ clip: "Shield_Guard_Mid_Loop", seconds: 3.0333 }], under: "Stand_Easy_Loop", loop: true },
  "idle.spear": { cuts: [{ clip: "Shield_Guard_Mid_Loop", seconds: 3.0333 }], under: "Stand_Easy_Loop", loop: true },
  "idle.easy": { cuts: [{ clip: "Stand_Easy_Loop" }], loop: true },
  "idle.staff": { cuts: [{ clip: "Stand_Easy_Loop" }], loop: true },
  "idle.two": { cuts: [{ clip: "TwoHand_Idle_Loop" }], under: "Stand_Easy_Loop", loop: true, haft: HAFT },
  "idle.bow": { cuts: [{ clip: "Bow_Idle_Loop" }], under: "Stand_Easy_Loop", loop: true },
  "idle.fists": { cuts: [{ clip: "Unarmed_Idle_Loop" }], under: "Stand_Easy_Loop", loop: true },
  "idle.ride": { cuts: [{ clip: "Ride_Idle_Loop" }], loop: true },
  // From one hex to the next.
  "run.arms": { cuts: [{ clip: "Run_Easy_Loop" }], over: { clip: "Shield_Guard_Mid_Loop", from: LEFT }, loop: true },
  "run.easy": { cuts: [{ clip: "Run_Easy_Loop" }], loop: true },
  "run.staff": { cuts: [{ clip: "Jog_Easy_Loop" }], loop: true },
  "run.spear": { cuts: [{ clip: "Run_Easy_Loop" }], over: { clip: "Shield_Guard_Mid_Loop", from: LEFT }, loop: true },
  "run.two": { cuts: [{ clip: "TwoHand_Run_Loop" }], loop: true, haft: HAFT },
  "run.bow": { cuts: [{ clip: "Run_Easy_Loop" }], over: { clip: "Bow_Idle_Loop", from: LEFT }, loop: true },
  "run.fists": { cuts: [{ clip: "Heavy_Run_Fwd_Loop" }], loop: true },
  "run.heavy": { cuts: [{ clip: "Walk_Proud_Loop", seconds: 1.05 }], loop: true },
  "run.ride": { cuts: [{ clip: "Ride_Canter_Loop" }], loop: true },
  // Attacks. `at` is the blow.
  "strike.arms": { cuts: [{ clip: "Sword_Regular_A", from: 0.1 }], at: 0.3167 },
  "strike.spear": { cuts: [{ clip: "Spear_Thrust_B", from: 0.12 }], at: 0.3633 },
  "strike.staff": { cuts: [{ clip: "Staff_Strike_B", from: 0.12 }], at: 0.3633 },
  "strike.two": { cuts: [{ clip: "TwoHand_Swing_A", from: 0.3, to: 1.3, seconds: 0.9 }], haft: HAFT, at: 0.345 },
  "strike.fists": { cuts: [{ clip: "Unarmed_Cross" }], at: 0.3167 },
  "strike.heavy": { cuts: [{ clip: "Sword_Overhead_Smash", from: 0.45, seconds: 1.0 }], at: 0.456 },
  "strike.bow": { cuts: [{ clip: "Bow_Draw", from: 0.25, seconds: 0.36 }, { clip: "Bow_Release", from: 0.02, seconds: 0.44 }], join: 0.05, at: 0.39 },
  "strike.throw": { cuts: [{ clip: "OverhandThrow", from: 0.05, to: 1.0, seconds: 0.85 }], at: 0.295 },
  "strike.cast": { cuts: [{ clip: "Cast_Release_Overhand" }], under: "Stand_Easy_Loop", at: 0.312 },
  "strike.ride": { cuts: [{ clip: "Sword_Slash_Mid_R", seconds: 0.7 }], under: "Ride_Idle_Loop", at: 0.29 },
  // Magic: towards somebody, and up for everybody.
  "cast.push": { cuts: [{ clip: "Cast_Release_Push", seconds: 0.7 }], under: "Stand_Easy_Loop", at: 0.308 },
  "cast.raise": { cuts: [{ clip: "Cast_Summon_Raise", from: 0.3, seconds: 1.0 }], at: 0.525 },
  // What happens to them.
  "hurt.a": { cuts: [{ clip: "Hit_Light_L" }] },
  "hurt.b": { cuts: [{ clip: "Hit_Chest", seconds: 0.4 }] },
  "death.back": { cuts: [{ clip: "Death_Back", seconds: 1.2 }] },
  "death.ahead": { cuts: [{ clip: "Death_Fwd", seconds: 1.3 }] },
  "cheer": { cuts: [{ clip: "Cheer_Jump_Loop" }], loop: true },
};

/** Movements in which the right hand carries a staff, a spear or a banner upright beside the body: where it holds it, from the hips. */
const UPRIGHT: Readonly<Record<string, V3>> = {
  "idle.staff": [-0.32, 0.10, 0.10], "idle.spear": [-0.31, 0.10, 0.10], "run.staff": [-0.27, 0.12, 0.12], "run.spear": [-0.27, 0.12, 0.10], "idle.ride": [-0.25, 0.14, 0.14], "run.ride": [-0.25, 0.14, 0.14],
};

/** Stands what the right hand holds on end. The clips' own staves lie across the body, which hides a figure seen from above. */
export function carryUpright(rig: Rig, clip: DenseClip, name: string) {
  const place = UPRIGHT[name];
  if (!place) return;
  const arm = ["upperarm_r", "lowerarm_r", "hand_r"].map((joint) => jointIndex(rig, joint)) as [number, number, number], pelvis = jointIndex(rig, "pelvis"), chest = jointIndex(rig, "spine_03");
  const rest = worldOf(rig, restPoseOf(rig));
  // A hand at rest lies flat with its grip ahead. Tipped up and turned in, the grip stands and the fingers close towards the front.
  const facing = qmul(qmul(axisAngle([0, 1, 0], 1.15), axisAngle([1, 0, 0], -Math.PI / 2 + 0.07)), rest.r[arm[2]]!);
  const first = worldOf(rig, clip.poses[0]!).p;
  for (const pose of clip.poses) {
    // It goes with the hips' height and sways a little with the chest.
    const now = worldOf(rig, pose).p, sway = (now[chest]![0] - now[pelvis]![0] - first[chest]![0] + first[pelvis]![0]) * 0.5;
    const target = add([now[pelvis]![0] * 0.5 + sway, now[pelvis]![1], 0], place);
    for (let round = 0; round < 2; round += 1) solveLimb(rig, pose, arm, target, { facing });
  }
}
