// The everyday clips of the animation kit (docs/humanoid-animations.md#recorded-motion): what people do who are not fighting.
// Each is recorded or library motion (Decision 6.1.8): a stretch of a take of the CMU motion capture database or of a clip
// of the Universal Animation Library, layered, looped and brought to what the hands work on by src/motion-composer.ts.
import type { EverydayClip, HandPose } from "./motion-composer.js";
import type { V3 } from "./skeletal-clip.js";

/** Where the right hand holds a long gun by its grip and the left by its fore-end, with the gun's barrel along `along`. */
type Hold = { at: V3; along: V3; up?: V3; fore?: number };
const gun = ({ at, along, up = [0, 1, 0] }: Hold): HandPose => ({ at, shaft: up, back: [along[2] * -1, 0, along[0]] });
const fore = ({ at, along, fore: far = 0.34 }: Hold): HandPose => ({ at: [at[0] + along[0] * far + 0.01, at[1] + along[1] * far + 0.035, at[2] + along[2] * far], shaft: along, back: [0.35, -1, 0.1] });
const SHOULDERED: Hold = { at: [-0.1, 1.36, 0.27], along: [0.06, 0.02, 1] }, LOW: Hold = { at: [-0.13, 1.08, 0.2], along: [0.42, -0.45, 0.8] }, KICKED: Hold = { at: [-0.1, 1.375, 0.235], along: [0.06, 0.075, 1] };
const TILTED: Hold = { at: [-0.12, 1.2, 0.24], along: [0.3, 0.42, 0.85], up: [0.25, 0.9, -0.35] };
const both = (keys: readonly (readonly [number, Hold])[]) => ({ r: { keys: keys.map(([u, hold]) => [u, gun(hold)] as const) }, l: { keys: keys.map(([u, hold]) => [u, fore(hold)] as const) } });
const GUN_GRIPS = { l: "Grip_Crossbow_L", r: "Grip_Weapon_R" }, GUN = { item: "long-gun", socket: "hand_r.weapon", barrelAlong: "+X", buttBehindGripMeters: 0.3 };
const LONG_GUN: Readonly<Record<string, EverydayClip>> = {
  Rifle_Ready_Loop: { what: "holds a long gun across the body, the muzzle down", base: { clip: "Stand_Easy_Loop" }, part: true, trunk: [[0, [4, -14, 0]]], look: [[0, [0, 14, 0]]], hands: both([[0, LOW]]), grips: GUN_GRIPS, notes: { gun: GUN } },
  Rifle_Aim_Loop: { what: "aims a long gun from the shoulder", base: { clip: "Stand_Easy_Loop" }, part: true, trunk: [[0, [8, -28, 0]]], look: [[0, [6, 26, -10]]], hands: both([[0, SHOULDERED]]), grips: GUN_GRIPS, notes: { gun: GUN } },
  Rifle_Raise: { what: "brings a long gun up to the shoulder", base: { clip: "Stand_Easy_Loop", from: 0, to: 0.5 }, part: true, trunk: [[0, [4, -14, 0]], [1, [8, -28, 0]]], look: [[0, [0, 14, 0]], [1, [6, 26, -10]]], hands: both([[0, LOW], [1, SHOULDERED]]), grips: GUN_GRIPS, notes: { gun: GUN, from: "Rifle_Ready_Loop", to: "Rifle_Aim_Loop" } },
  Rifle_Fire: { what: "fires a long gun", base: { clip: "Stand_Easy_Loop", from: 0, to: 0.5 }, part: true, trunk: [[0, [8, -28, 0]], [0.14, [4, -31, 0]], [1, [8, -28, 0]]], look: [[0, [6, 26, -10]], [0.14, [3, 28, -10]], [1, [6, 26, -10]]], hands: both([[0, SHOULDERED], [0.1, KICKED], [0.5, SHOULDERED], [1, SHOULDERED]]), grips: GUN_GRIPS, notes: { gun: GUN, releaseSeconds: 0.03, from: "Rifle_Aim_Loop", to: "Rifle_Aim_Loop" } },
  Rifle_Reload: {
    what: "changes a long gun's magazine and works the bolt", base: { clip: "Stand_Easy_Loop", from: 0, to: 2.6 }, part: true, trunk: [[0, [8, -28, 0]], [0.12, [6, -20, 0]], [0.85, [6, -20, 0]], [1, [8, -28, 0]]], look: [[0, [6, 26, -10]], [0.12, [22, 16, 0]], [0.8, [20, 14, 0]], [1, [6, 26, -10]]],
    hands: {
      r: { keys: ([[0, SHOULDERED], [0.12, TILTED], [0.85, TILTED], [1, SHOULDERED]] as const).map(([u, hold]) => [u, gun(hold)] as const) },
      l: { keys: [[0, fore(SHOULDERED)], [0.12, fore(TILTED)], [0.22, { at: [-0.04, 1.17, 0.36], shaft: [0.2, 0.9, -0.2], back: [0.8, -0.2, 0.5] }], [0.3, { at: [-0.02, 1.06, 0.36], shaft: [0.2, 0.9, -0.2], back: [0.8, -0.2, 0.5] }], [0.42, { at: [0.2, 0.95, 0.1], shaft: [0.1, 0.9, 0.3], back: [1, 0, 0.2] }],
        [0.5, { at: [0.2, 0.96, 0.12], shaft: [0.1, 0.9, 0.3], back: [1, 0, 0.2] }], [0.62, { at: [-0.02, 1.07, 0.36], shaft: [0.2, 0.9, -0.2], back: [0.8, -0.2, 0.5] }], [0.68, { at: [-0.04, 1.17, 0.36], shaft: [0.2, 0.9, -0.2], back: [0.8, -0.2, 0.5] }],
        [0.76, { at: [-0.03, 1.32, 0.38], shaft: [0.3, 0.3, 0.9], back: [0.6, 0.7, -0.3] }], [0.81, { at: [-0.07, 1.28, 0.27], shaft: [0.3, 0.3, 0.9], back: [0.6, 0.7, -0.3] }], [0.87, fore(TILTED)], [1, fore(SHOULDERED)]] },
    },
    grips: GUN_GRIPS, notes: { gun: GUN, magazineOutSeconds: 0.75, magazineInSeconds: 1.75, boltSeconds: 2.1, from: "Rifle_Aim_Loop", to: "Rifle_Aim_Loop" },
  },
};

/** The standing pose the clips that start or end standing meet: this clip's first. It is composed first. */
export const STANDING_CLIP = "Stand_Easy_Loop";

export const EVERYDAY_CLIPS: Readonly<Record<string, EverydayClip>> = {
  // -- standing --
  Stand_Easy_Loop: { what: "stands at ease and breathes", base: { take: "82_08", from: 0.6, to: 7 }, loop: [3, 5.5] },

  // -- walking and running: one matched set, by speed --
  Walk_Easy_Loop: { what: "walks", base: { take: "35_01" }, loop: [0.9, 1.3] },
  Walk_Brisk_Loop: { what: "walks fast", base: { take: "16_21" }, loop: [0.8, 1.2] },
  Jog_Easy_Loop: { what: "jogs", base: { take: "35_17" }, loop: [0.6, 0.85] },
  Run_Easy_Loop: { what: "runs", base: { take: "104_48" }, loop: [0.5, 0.75] },
  Walk_Easy_Start: { what: "sets off walking", base: { take: "104_19", from: 0.7, to: 2.6 }, goes: true, meet: [0.4, 0], joins: { to: "Walk_Easy_Loop" } },
  Walk_Easy_Stop: { what: "stops walking", base: { take: "104_19", from: 4.2, to: 6.6 }, goes: true, meet: [0, 0.5], joins: { from: "Walk_Easy_Loop" } },
  Jog_Easy_Start: { what: "sets off jogging", base: { take: "104_06", from: 0.45, to: 1.9 }, goes: true, meet: [0.3, 0], joins: { to: "Jog_Easy_Loop" } },
  Jog_Easy_Stop: { what: "comes to a stop from a jog", base: { take: "104_09", from: 1.1, to: 2.85 }, goes: true, meet: [0, 0.4], joins: { from: "Jog_Easy_Loop" } },

  // -- other people's walks, for a crowd --
  Walk_Casual_Loop: { what: "strolls", base: { take: "139_28", from: 20.2, to: 23.4 }, loop: [1, 1.5] },
  Walk_Relaxed_Loop: { what: "saunters", base: { take: "142_13", from: 3.4, to: 6.8 }, loop: [1.1, 1.8] },
  Walk_Tired_Loop: { what: "trudges, the head low", base: { take: "142_05", from: 30.4, to: 34 }, loop: [1.2, 2] },
  Walk_Proud_Loop: { what: "walks with the chest out", base: { take: "82_09", from: 5.9, to: 9 }, loop: [1, 1.5] },
  Walk_Happy_Loop: { what: "walks with a swing", base: { take: "142_09", from: 3.3, to: 6.3 }, loop: [0.8, 1.4] },
  Walk_Old_Loop: { what: "walks stooped, in short steps", base: { take: "142_07", from: 44.6, to: 48.6 }, loop: [1, 1.9] },
  Walk_Hurried_Loop: { what: "hurries", base: { take: "142_14", from: 10.2, to: 13 }, loop: [0.7, 1.2] },
  Walk_Limp_Loop: { what: "limps, sparing the left knee", base: { take: "142_12", from: 33.4, to: 36.6 }, loop: [0.9, 1.6] },

  // -- waiting --
  Wait_Shift_Loop: { what: "waits, shifting from foot to foot", base: { take: "139_02" }, loop: [4.5, 7] },
  Wait_Bus_Loop: { what: "waits and looks down the road", base: { take: "40_10", from: 8, to: 22 }, loop: [6, 11] },
  Wait_Hips_Loop: { what: "waits with the hands on the hips", base: { take: "137_28", from: 16, to: 26 }, feet: "plant", loop: [4, 8] },
  Check_Handheld_Loop: { what: "reads something in the hand and taps it", base: { take: "79_80" }, feet: "stand", loop: [3, 6] },
  Take_Photo: { what: "raises a camera, takes a picture and lowers it", base: { take: "79_78", from: 0.5, to: 5 }, feet: "stand", meet: [0.4, 0.5] },
  Cheer_Jump_Loop: { what: "cheers in a crowd", base: { take: "79_69" }, feet: "plant", loop: [1.4, 3] },
  Cheer_Arms_Loop: {
    what: "cheers, both arms up, bouncing on the knees", base: { clip: "Stand_Easy_Loop" }, pace: 1.8, trunk: [[0, [-6, 8, 0]], [0.5, [-6, -8, 0]]], look: [[0, [-8, 0, 4]], [0.5, [-8, 0, -4]]],
    hips: [[0, [0.03, -0.01, 0]], [0.125, [0.02, -0.07, 0]], [0.25, [0, -0.01, 0]], [0.375, [-0.02, -0.07, 0]], [0.5, [-0.03, -0.01, 0]], [0.625, [-0.02, -0.07, 0]], [0.75, [0, -0.01, 0]], [0.875, [0.02, -0.07, 0]]],
    hands: {
      l: { keys: [[0, { at: [0.34, 1.92, 0.12], fingers: [0.1, 1, 0.1], palm: [-0.4, 0, 1] }], [0.22, { at: [0.36, 1.72, 0.2], fingers: [0.1, 1, 0.2], palm: [-0.4, 0, 1] }], [0.5, { at: [0.28, 1.95, 0.08], fingers: [0, 1, 0.1], palm: [-0.4, 0, 1] }], [0.75, { at: [0.38, 1.76, 0.18], fingers: [0.1, 1, 0.2], palm: [-0.4, 0, 1] }]] },
      r: { keys: [[0.04, { at: [-0.3, 1.94, 0.08], fingers: [0, 1, 0.1], palm: [0.4, 0, 1] }], [0.29, { at: [-0.38, 1.74, 0.2], fingers: [-0.1, 1, 0.2], palm: [0.4, 0, 1] }], [0.54, { at: [-0.32, 1.96, 0.1], fingers: [-0.1, 1, 0.1], palm: [0.4, 0, 1] }], [0.8, { at: [-0.36, 1.72, 0.2], fingers: [-0.1, 1, 0.2], palm: [0.4, 0, 1] }]] },
    },
  },

  // -- eating and drinking --
  Drink_Standing: { what: "drinks", base: { clip: "Stand_Easy_Loop" }, seconds: 6, layers: [{ of: { take: "79_38", from: 0.4, to: 4.6 }, joints: "upper", at: 0.6 }] },
  Eat_Standing: { what: "eats out of the hand", base: { clip: "Stand_Easy_Loop" }, seconds: 9, layers: [{ of: { take: "79_15", from: 0.3, to: 7.2 }, joints: "upper", at: 0.6 }] },
  Drink_Seated: { what: "drinks, sitting", base: { clip: "Sit_Chair_Loop" }, seconds: 6, layers: [{ of: { take: "79_38", from: 0.4, to: 4.6 }, joints: "upper", at: 0.6 }], notes: { seatHeightMeters: 0.45 } },
  Eat_Seated: { what: "eats with a spoon, sitting", base: { clip: "Sit_Chair_Loop" }, seconds: 6, layers: [{ of: { take: "79_42", from: 0.6, to: 5.9 }, joints: "upper", at: 0.3 }], notes: { seatHeightMeters: 0.45 } },

  // -- work with tools --
  Dig_Loop: { what: "digs with a shovel", base: { take: "79_04", from: 1, to: 6.9 }, feet: "plant", loop: [1.4, 2.6], haft: { lead: "r", apart: 0.45 } },
  Rake_Long_Loop: { what: "rakes", base: { take: "80_34", from: 2, to: 15.5 }, feet: "plant", loop: [1.2, 3], haft: { lead: "r", apart: 0.33 } },
  Saw_Loop: {
    what: "saws a board on a bench", base: { take: "62_03", from: 3.2, to: 9.6 }, feet: "plant", loop: [0.8, 1.2], trunk: [[0, [-6, 6, 0]], [0.5, [0, -6, 0]]], look: [[0, [8, 0, 0]]],
    hands: {
      r: { on: "world", keys: [[0, { at: [-0.14, 1.04, 0.22], shaft: [0, 1, 0.35], back: [-1, 0, 0] }], [0.5, { at: [-0.12, 0.93, 0.5], shaft: [0, 1, 0.35], back: [-1, 0, 0] }]] },
      l: { on: "world", keys: [[0, { at: [0.16, 0.95, 0.52], fingers: [-0.4, -0.1, 0.9], palm: [0, -1, 0] }]] },
    }, grips: { r: "Grip_Weapon_R" }, notes: { tool: { item: "saw", socket: "hand_r.weapon" }, benchHeightMeters: 0.9 },
  },
  Hammer_Nail_Loop: {
    what: "hammers a nail into a bench", base: { take: "62_07", from: 2.8, to: 7.2 }, feet: "plant", loop: [0.75, 1.2], trunk: [[0, [-12, -6, 0]], [0.45, [-4, 4, 0]], [0.55, [-4, 4, 0]]], look: [[0, [12, 0, 0]], [0.5, [6, 0, 0]]],
    hands: {
      r: { on: "world", keys: [[0, { at: [-0.25, 1.3, 0.2], shaft: [0.05, 1, -0.25], back: [-1, 0, 0.2] }], [0.14, { at: [-0.25, 1.33, 0.18], shaft: [0.05, 0.95, -0.35], back: [-1, 0, 0.2] }], [0.45, { at: [-0.17, 1.02, 0.34], shaft: [0.35, 0.05, 1], back: [-0.8, 0.5, 0.3] }], [0.54, { at: [-0.17, 1.03, 0.34], shaft: [0.35, 0.1, 1], back: [-0.8, 0.5, 0.3] }]] },
      l: { on: "world", keys: [[0, { at: [0.09, 0.98, 0.5], fingers: [-0.7, -0.4, 0.6], palm: [-0.4, -0.7, -0.4] }]] },
    }, grips: { r: "Grip_Weapon_R" }, notes: { tool: { item: "hammer", socket: "hand_r.weapon" }, benchHeightMeters: 0.9 },
  },
  Load_Box: { what: "lifts a box from the ground and puts it in at chest height", base: { take: "115_06" }, feet: "stand", meet: [0.3, 0.4] },
  Coil_Rope_Loop: { what: "coils a rope", base: { take: "62_21", from: 4, to: 20 }, feet: "plant", loop: [1.5, 4] },
  Fish_Cast: { what: "casts a line", base: { take: "79_34", from: 0.6, to: 3 }, feet: "stand", meet: [0.4, 0] },
  Fish_Wait_Loop: { what: "waits with the rod and reels in a little", base: { take: "80_12", from: 5, to: 9 }, feet: "stand", loop: [1.2, 3] },
  Push_Heavy_Loop: { what: "pushes something heavy, bent low", base: { take: "81_05", from: 3, to: 9.5 }, loop: [1, 2.2] },
  Pull_Heavy_Loop: { what: "drags something heavy backwards", base: { take: "81_08", from: 5, to: 11.4 }, loop: [2, 3] },
  GetUp_Front: { what: "gets up from lying face down", base: { take: "140_01", from: 0.8, to: 5.4 }, meet: [0, 0.7] },
  GetUp_Back: { what: "gets up from lying on the back", base: { take: "140_08", from: 1, to: 6.4 }, meet: [0, 0.7] },

  // -- work the hands are brought to: the legs and the sway of the body are recorded, the hands go where the tool is --
  Push_Cart_Loop: {
    what: "walks and pushes a cart by its bar", base: { clip: "Walk_Easy_Loop" }, trunk: [[0, [7, 0, 0]]],
    hands: { l: { on: "world", keys: [[0, { at: [0.2, 1.02, 0.46], shaft: [-1, 0, 0], back: [0, 0.85, -0.5] }]] }, r: { on: "world", keys: [[0, { at: [-0.2, 1.02, 0.46], shaft: [1, 0, 0], back: [0, 0.85, -0.5] }]] } },
    grips: { l: "Grip_Staff_L", r: "Grip_Staff_R" }, notes: { barHeightMeters: 1.02, barAheadMeters: 0.46 },
  },
  Wheelbarrow_Loop: {
    what: "walks and pushes a wheelbarrow", base: { clip: "Walk_Easy_Loop" }, trunk: [[0, [9, 0, 0]]],
    hands: { l: { on: "world", keys: [[0, { at: [0.29, 0.76, 0.12], shaft: [0, 0.1, 1], back: [1, 0, 0] }]] }, r: { on: "world", keys: [[0, { at: [-0.29, 0.76, 0.12], shaft: [0, 0.1, 1], back: [-1, 0, 0] }]] } },
    grips: { l: "Grip_Staff_L", r: "Grip_Staff_R" }, notes: { handleHeightMeters: 0.76, handleApartMeters: 0.58 },
  },
  Carry_Box_Walk_Loop: {
    what: "carries a box before the body", base: { clip: "Walk_Easy_Loop" }, trunk: [[0, [-5, 0, 0]]],
    hands: { l: { keys: [[0, { at: [0.2, 1.05, 0.34], fingers: [-0.1, 0.25, 1], palm: [-1, 0, 0.1] }]] }, r: { keys: [[0, { at: [-0.2, 1.05, 0.34], fingers: [0.1, 0.25, 1], palm: [1, 0, 0.1] }]] } },
    notes: { load: { widthMeters: 0.4, at: [0, 1.05, 0.36] } },
  },
  Carry_Box_Stand_Loop: {
    what: "stands with a box before the body", base: { clip: "Stand_Easy_Loop" }, trunk: [[0, [-5, 0, 0]]],
    hands: { l: { keys: [[0, { at: [0.2, 1.05, 0.34], fingers: [-0.1, 0.25, 1], palm: [-1, 0, 0.1] }]] }, r: { keys: [[0, { at: [-0.2, 1.05, 0.34], fingers: [0.1, 0.25, 1], palm: [1, 0, 0.1] }]] } },
    notes: { load: { widthMeters: 0.4, at: [0, 1.05, 0.36] } },
  },
  Sow_Loop: {
    what: "walks and sows by hand out of a bag at the left hip", base: { clip: "Walk_Casual_Loop" }, seconds: 2.47, trunk: [[0, [4, 10, 0]], [0.45, [3, -12, 0]]], look: [[0, [6, 0, 0]], [0.45, [4, -8, 0]]],
    hands: {
      l: { keys: [[0, { at: [0.22, 1.0, 0.22], shaft: [-0.4, 0.2, 1], back: [0.6, 0.5, 0.3] }]] },
      r: { keys: [[0, { at: [0.12, 1.0, 0.24], fingers: [0.7, -0.7, 0.3], palm: [0.2, -0.3, -0.9] }], [0.14, { at: [0.02, 1.08, 0.36], fingers: [0.5, 0.1, 0.8], palm: [0, -1, 0.1] }],
        [0.42, { at: [-0.56, 1.1, 0.46], fingers: [-0.55, 0.1, 0.8], palm: [0, -1, 0] }], [0.58, { at: [-0.6, 1.0, 0.28], fingers: [-0.7, -0.3, 0.6], palm: [0.2, -0.9, 0] }], [0.86, { at: [-0.06, 1.04, 0.34], fingers: [0.5, -0.3, 0.8], palm: [0.4, -0.8, 0] }]] },
    }, notes: { releaseSeconds: [0.55, 0.8, 1.05] },
  },
  Feed_Scatter_Loop: {
    what: "scatters feed out of a bowl held at the hip", base: { clip: "Stand_Easy_Loop" }, trunk: [[0, [10, 14, 0]], [0.5, [14, -8, 0]]], look: [[0, [6, -6, 0]], [0.5, [10, 0, 0]]],
    hands: {
      l: { keys: [[0, { at: [0.25, 0.98, 0.2], fingers: [-0.7, 0, 0.7], palm: [0.1, 1, 0] }]] },
      r: { keys: [[0, { at: [0.16, 1.05, 0.26], fingers: [0.5, -0.85, 0.2], palm: [0.2, 0.1, -1] }], [0.16, { at: [0.05, 1.12, 0.34], fingers: [0.4, 0, 0.9], palm: [0, 0.9, -0.3] }],
        [0.36, { at: [-0.2, 0.95, 0.46], fingers: [-0.1, -0.2, 1], palm: [0.3, 0.9, 0.2] }], [0.52, { at: [-0.42, 1.05, 0.62], fingers: [-0.35, 0.2, 0.95], palm: [0.5, 0.2, 0.8] }], [0.72, { at: [-0.25, 1.0, 0.42], fingers: [0, -0.2, 1], palm: [0.6, -0.7, 0] }]] },
    }, notes: { releaseSeconds: [1.4] },
  },
  Pet_Loop: {
    what: "strokes an animal as high as the hips", base: { clip: "Stand_Easy_Loop" }, trunk: [[0, [22, 8, 0]], [0.45, [27, 14, 0]]], look: [[0, [4, 0, 0]]], hips: [[0, [0, -0.02, -0.05]], [0.45, [0, -0.03, -0.04]]],
    hands: {
      r: { on: "world", keys: [[0, { at: [-0.16, 0.95, 0.4], fingers: [0.35, -0.1, 0.9], palm: [0, -1, 0] }], [0.45, { at: [-0.02, 0.92, 0.66], fingers: [0.35, -0.2, 0.9], palm: [0, -1, 0] }], [0.62, { at: [-0.04, 0.99, 0.62], fingers: [0.35, 0, 0.9], palm: [0, -1, 0.1] }], [0.85, { at: [-0.17, 1.0, 0.42], fingers: [0.35, 0, 0.9], palm: [0, -1, 0] }]] },
    }, notes: { backHeightMeters: 0.9 },
  },
  Pet_Low_Loop: {
    what: "kneels and strokes a small animal", base: { clip: "Loot_Kneel_Loop" }, look: [[0, [6, 0, 0]]],
    hands: {
      r: { on: "world", keys: [[0, { at: [-0.12, 0.5, 0.42], fingers: [0.3, -0.2, 0.9], palm: [0, -1, 0] }], [0.45, { at: [0, 0.44, 0.62], fingers: [0.3, -0.35, 0.9], palm: [0, -1, 0] }], [0.62, { at: [-0.02, 0.51, 0.58], fingers: [0.3, -0.1, 0.9], palm: [0, -1, 0.1] }], [0.85, { at: [-0.13, 0.55, 0.43], fingers: [0.3, 0, 0.9], palm: [0, -1, 0] }]] },
    }, notes: { backHeightMeters: 0.42 },
  },
  Milk_Loop: {
    what: "milks, sitting on a low stool", base: { clip: "Sit_Chair_Loop" }, seconds: 3, hips: [[0, [0, -0.1, 0.02]]], trunk: [[0, [20, 0, 0]]], look: [[0, [-4, 14, 0]]],
    hands: {
      l: { on: "world", keys: [[0, { at: [0.08, 0.6, 0.42], shaft: [0, 1, 0], back: [0.8, 0, -0.5] }], [0.25, { at: [0.08, 0.52, 0.42], shaft: [0, 1, 0], back: [0.8, 0, -0.5] }], [0.5, { at: [0.08, 0.6, 0.42], shaft: [0, 1, 0], back: [0.8, 0, -0.5] }], [0.75, { at: [0.08, 0.52, 0.42], shaft: [0, 1, 0], back: [0.8, 0, -0.5] }]] },
      r: { on: "world", keys: [[0, { at: [-0.06, 0.52, 0.44], shaft: [0, 1, 0], back: [-0.8, 0, -0.5] }], [0.25, { at: [-0.06, 0.6, 0.44], shaft: [0, 1, 0], back: [-0.8, 0, -0.5] }], [0.5, { at: [-0.06, 0.52, 0.44], shaft: [0, 1, 0], back: [-0.8, 0, -0.5] }], [0.75, { at: [-0.06, 0.6, 0.44], shaft: [0, 1, 0], back: [-0.8, 0, -0.5] }]] },
    }, grips: { l: "Grip_Staff_L", r: "Grip_Staff_R" }, notes: { seatHeightMeters: 0.35, teatsAt: [0, 0.56, 0.43], squeezeSeconds: [0.75, 1.5, 2.25, 3] },
  },
  Crank_Loop: {
    what: "turns a crank with both hands", base: { clip: "Stand_Easy_Loop" }, pace: 2, trunk: [[0, [10, 0, 0]], [0.25, [20, 0, 0]], [0.5, [26, 0, 0]], [0.75, [16, 0, 0]]], hips: [[0, [0, 0, 0]], [0.25, [0, -0.02, 0.03]], [0.5, [0, -0.06, 0]], [0.75, [0, -0.03, -0.03]]],
    hands: Object.fromEntries((["l", "r"] as const).map((s) => [s, { on: "world" as const, keys: [0, 1, 2, 3, 4, 5, 6, 7].map((k) => {
      const a = k / 8 * 2 * Math.PI, x = s === "l" ? 0.09 : -0.09;
      return [k / 8, { at: [x, 0.98 + 0.19 * Math.cos(a), 0.46 + 0.19 * Math.sin(a)] as const, shaft: [s === "l" ? -1 : 1, 0, 0] as const, back: [0, 0.85, -0.5] as const }] as never;
    }) }])) as never,
    grips: { l: "Grip_Staff_L", r: "Grip_Staff_R" }, notes: { crankAt: [0, 0.98, 0.46], crankRadiusMeters: 0.19 },
  },
  Pull_Rope_Loop: {
    what: "hauls a rope in, hand over hand", base: { clip: "Idle_Loop" }, seconds: 2, trunk: [[0, [-4, 14, 0]], [0.5, [-4, -14, 0]]], hips: [[0, [0, -0.06, -0.08]], [0.25, [0, -0.05, -0.05]], [0.5, [0, -0.06, -0.08]], [0.75, [0, -0.05, -0.05]]],
    hands: {
      r: { on: "world", keys: [[0, { at: [-0.05, 1.2, 0.62], shaft: [0, 0.1, 1], back: [-0.7, 0.7, 0] }], [0.5, { at: [-0.12, 1.08, 0.14], shaft: [0, 0.15, 1], back: [-0.7, 0.7, 0] }], [0.62, { at: [-0.16, 1.18, 0.22], shaft: [0, 0.1, 1], back: [-0.6, 0.8, 0] }], [0.85, { at: [-0.1, 1.3, 0.55], shaft: [0, 0.1, 1], back: [-0.6, 0.8, 0] }]] },
      l: { on: "world", keys: [[0, { at: [0.02, 1.08, 0.14], shaft: [0, 0.15, 1], back: [0.7, 0.7, 0] }], [0.12, { at: [0.08, 1.18, 0.22], shaft: [0, 0.1, 1], back: [0.6, 0.8, 0] }], [0.35, { at: [0.04, 1.3, 0.55], shaft: [0, 0.1, 1], back: [0.6, 0.8, 0] }], [0.5, { at: [-0.03, 1.2, 0.62], shaft: [0, 0.1, 1], back: [0.7, 0.7, 0] }]] },
    }, grips: { l: "Grip_Staff_L", r: "Grip_Staff_R" }, notes: { ropeAt: [-0.03, 1.14, 0.4] },
  },

  // -- running away --
  Run_Panic_Loop: {
    what: "runs with the arms up in panic", base: { clip: "Run_Easy_Loop" }, pace: 1.1, trunk: [[0, [-6, 6, 0]], [0.5, [-6, -6, 0]]], look: [[0, [-10, 20, 0]], [0.5, [-10, -20, 0]]],
    hands: {
      l: { keys: [[0, { at: [0.36, 1.78, 0.16], fingers: [0.1, 1, 0.1], palm: [-0.3, 0, 1] }], [0.5, { at: [0.26, 1.9, 0.05], fingers: [-0.2, 1, 0], palm: [-0.3, 0, 1] }]] },
      r: { keys: [[0, { at: [-0.26, 1.9, 0.05], fingers: [0.2, 1, 0], palm: [0.3, 0, 1] }], [0.5, { at: [-0.36, 1.78, 0.16], fingers: [-0.1, 1, 0.1], palm: [0.3, 0, 1] }]] },
    },
  },
  Run_Flee_Loop: { what: "runs away and looks back over the shoulder", base: { clip: "Run_Easy_Loop" }, seconds: 2.67, pace: 1.1, trunk: [[0, [4, 0, 0]], [0.3, [4, 0, 0]], [0.5, [2, 22, 0]], [0.7, [4, 0, 0]]], look: [[0, [0, 0, 0]], [0.3, [0, 0, 0]], [0.48, [0, 62, 0]], [0.56, [0, 62, 0]], [0.72, [0, 0, 0]]] },

  // -- a long gun: held at `hand_r.weapon`, its barrel along that socket's +X. Played over any legs --
  ...LONG_GUN,
};
