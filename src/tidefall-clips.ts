// What Tidefall's people do (docs/tidefall-kit.md#movements): clips of the humanoid animation kit, cut, joined and put on the
// kit's own figures. A line says which clips, in which order, and what the hands hold; `tidefallClips` carries it out.
import type { Document } from "@gltf-transform/core";
import type { openAnimationKit } from "./humanoid-animation-fit.js";
import { retargetClip } from "./humanoid-retarget.js";
import {
  add, axisAngle, copyPose, denseClip, jointIndex, lerp, nlerp, qinv, qmul, qunit, restPoseOf, rigOf, rotate, scale, solveLimb, sub, worldOf, writeClip,
  type DenseClip, type Pose, type Rig, type V3,
} from "./skeletal-clip.js";

export const TIDEFALL_FIGURES = ["vale", "orin", "guard", "archer"] as const;
export type TidefallFigure = (typeof TIDEFALL_FIGURES)[number];

/** A stretch of a clip: `from` and `to` in its own seconds, played over `seconds` of the made one. */
export type Cut = { clip: string; from?: number; to?: number; seconds?: number };
export type Movement = {
  cuts: readonly Cut[];
  /** Carries the joints the cuts leave alone (an upper-body clip's legs): a loop, or a stretch as long as the cuts. */
  under?: string;
  /** The arms, or whatever lies below these joints, of another clip, over all of it. */
  over?: { clip: string; from: readonly string[] };
  loop?: boolean;
  /** Seconds two cuts run into each other. */
  join?: number;
  /** The left hand stays on the haft, this far along it from the right one (m). */
  haft?: number;
  /** Leans the trunk back by some degrees, spread over the spine, reached and left within the clip. */
  lean?: number;
  /** When it hits, shoots or lands, in seconds of the made clip. */
  at?: number;
};

const SPINE = ["spine_01", "spine_02", "spine_03"] as const;
const LEFT_ARM = ["clavicle_l"] as const;

export const TIDEFALL_MOVEMENTS: Readonly<Record<TidefallFigure, Readonly<Record<string, Movement>>>> = {
  vale: {
    idle: { cuts: [{ clip: "Bow_Guard_Loop" }], loop: true },
    run: { cuts: [{ clip: "Run_Easy_Loop" }], over: { clip: "Bow_Idle_Loop", from: LEFT_ARM }, loop: true },
    // One round of the bow: it begins with the shot and ends drawn, for the next.
    shoot: { cuts: [{ clip: "Bow_Release", from: 0.0333, seconds: 0.18 }, { clip: "Bow_Recovery", from: 0.495, seconds: 0.16 }, { clip: "Bow_Draw", seconds: 0.36 }], join: 0.06, at: 0 },
    pierce: { cuts: [{ clip: "Bow_Hold_Loop", to: 0.04 }, { clip: "Bow_Release", from: 0.0333, seconds: 0.62 }], join: 0.02, at: 0.04 },
    "blink-out": { cuts: [{ clip: "Blink_Out", seconds: 0.18 }] },
    "blink-in": { cuts: [{ clip: "Blink_In", seconds: 0.4 }] },
    mend: { cuts: [{ clip: "Cast_Self_Ward", from: 0.3 }], under: "Bow_Guard_Loop", at: 0.24 },
    starfall: { cuts: [{ clip: "Bow_Draw", from: 0.4, seconds: 0.16 }, { clip: "Bow_Release", from: 0.0333, seconds: 0.7 }], join: 0.02, lean: 52, at: 0.16 },
    hit: { cuts: [{ clip: "Hit_Chest" }] },
    death: { cuts: [{ clip: "Death_Back" }] },
    respawn: { cuts: [{ clip: "Respawn_Rise", seconds: 1.1 }] },
    victory: { cuts: [{ clip: "Cheer_Jump_Loop" }], loop: true },
  },
  orin: {
    idle: { cuts: [{ clip: "TwoHand_Guard_Loop" }], loop: true, haft: -0.3 },
    run: { cuts: [{ clip: "TwoHand_Run_Loop" }], loop: true, haft: -0.3 },
    "swing-a": { cuts: [{ clip: "TwoHand_Swing_A", from: 0.34, to: 1.3, seconds: 0.72 }], haft: -0.3, at: 0.255 },
    "swing-b": { cuts: [{ clip: "TwoHand_Swing_B", from: 0.34, to: 1.2, seconds: 0.72 }], haft: -0.3, at: 0.285 },
    cleave: { cuts: [{ clip: "Sword_Whirl", from: 0.36 }], haft: -0.3, at: 0.29 },
    crash: { cuts: [{ clip: "TwoHand_Jump_Strike" }], haft: -0.3 },
    mend: { cuts: [{ clip: "Warcry", from: 0.15 }], under: "TwoHand_Guard_Loop", at: 0.25 },
    rupture: { cuts: [{ clip: "Sword_Overhead_Smash", from: 0.6 }], haft: -0.3, at: 0.28 },
    hit: { cuts: [{ clip: "Hit_Heavy_Front", seconds: 0.5 }] },
    death: { cuts: [{ clip: "Death_Fwd" }] },
    respawn: { cuts: [{ clip: "Respawn_Rise", seconds: 1.1 }] },
    victory: { cuts: [{ clip: "Emote_Cheer" }], under: "Stand_Easy_Loop", loop: true },
  },
  guard: {
    idle: { cuts: [{ clip: "Shield_Guard_Loop" }], loop: true },
    run: { cuts: [{ clip: "Run_Easy_Loop" }], over: { clip: "Shield_Guard_Mid_Loop", from: LEFT_ARM }, loop: true },
    "swing-a": { cuts: [{ clip: "Sword_Regular_A", from: 0.12 }], at: 0.3 },
    "swing-b": { cuts: [{ clip: "Sword_Regular_B", from: 0.1 }] },
    hit: { cuts: [{ clip: "Hit_Light_L" }] },
    death: { cuts: [{ clip: "Death_Back" }] },
    "death-b": { cuts: [{ clip: "Death_Spin" }] },
    victory: { cuts: [{ clip: "Cheer_Jump_Loop" }], loop: true },
  },
  archer: {
    idle: { cuts: [{ clip: "Crossbow_Idle_Loop" }], under: "Idle_Loop", loop: true },
    run: { cuts: [{ clip: "Crossbow_Idle_Loop", seconds: 0.6667 }], under: "Run_Easy_Loop", loop: true },
    shoot: { cuts: [{ clip: "Crossbow_Fire", from: 0.0667 }, { clip: "Crossbow_Reload", seconds: 0.62 }], under: "Idle_Loop", join: 0.1, at: 0 },
    hit: { cuts: [{ clip: "Hit_Light_R" }] },
    death: { cuts: [{ clip: "Death_Fwd" }] },
    "death-b": { cuts: [{ clip: "Death_Spin" }] },
    victory: { cuts: [{ clip: "Emote_Cheer" }], under: "Stand_Easy_Loop", loop: true },
  },
};

const RATE = 30;
type Kit = Awaited<ReturnType<typeof openAnimationKit>>;
export type TidefallClip = { name: string; seconds: number; loop: boolean; metresPerSecond: number; at?: number };

const mixed = (a: Pose, b: Pose, f: number): Pose => ({ r: a.r.map((q, j) => nlerp(q, b.r[j]!, f)), t: a.t.map((t, j) => lerp(t, b.t[j]!, f)) });
const ease = (x: number) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };

/** A clip's pose at any of its seconds. */
function sampler(clip: DenseClip, loop: boolean) {
  const last = clip.poses.length - 1;
  return (seconds: number): Pose => {
    const at = loop ? ((seconds * clip.rate) % last + last) % last : Math.max(0, Math.min(last, seconds * clip.rate)), k = Math.min(last - 1, Math.floor(at));
    return mixed(clip.poses[k]!, clip.poses[k + 1]!, at - k);
  };
}

const below = (rig: Rig, roots: readonly string[]) => {
  const set = new Set(roots.map((name) => jointIndex(rig, name)));
  rig.names.forEach((_, j) => { if (rig.parent[j]! >= 0 && set.has(rig.parent[j]!)) set.add(j); });
  return set;
};

async function compose(kit: Kit, name: string, movement: Movement): Promise<{ rig: Rig; clip: DenseClip; velocity: [number, number]; feet: boolean }> {
  const load = async (clip: string) => {
    const { entry, document } = await kit.clip(clip, "male"), rig = rigOf(document);
    return { entry, rig, dense: denseClip(rig, document.getRoot().listAnimations().find((candidate) => candidate.getName() === clip)!, RATE) };
  };
  const cuts = await Promise.all(movement.cuts.map(async (cut) => {
    const loaded = await load(cut.clip), from = cut.from ?? 0, to = cut.to ?? loaded.entry.seconds;
    return { ...loaded, from, to, seconds: cut.seconds ?? to - from, pose: sampler(loaded.dense, false) };
  }));
  const rig = cuts[0]!.rig, under = movement.under ? await load(movement.under) : undefined, over = movement.over ? await load(movement.over.clip) : undefined;
  const total = cuts.reduce((sum, cut) => sum + cut.seconds, 0), frames = Math.max(1, Math.round(total * RATE)), join = movement.join ?? 0;
  const base = under && sampler(under.dense, under.entry.loop), arms = over && sampler(over.dense, over.entry.loop), held = over && below(rig, movement.over!.from);
  const poses = Array.from({ length: frames + 1 }, (_, frame) => {
    const time = Math.min(total, frame / RATE);
    // An underlay that loops goes round a whole number of times in a clip that loops.
    const rounds = under && movement.loop ? Math.max(1, Math.round(total / under.entry.seconds)) * under.entry.seconds / total : 1;
    const lower = base?.(time * rounds) ?? restPoseOf(rig);
    const of = (index: number, seconds: number) => {
      const cut = cuts[index]!, pose = cut.pose(cut.from + (cut.to - cut.from) * Math.max(0, Math.min(1, seconds / cut.seconds))), out = copyPose(lower);
      // A cut keeps the underlay's joints where it has none, and its hips and legs where it is an upper-body clip.
      const partial = cut.entry.layer === "part" || under !== undefined, upper = partial ? below(rig, ["spine_01"]) : undefined;
      for (const j of cut.dense.turns) if (!upper || upper.has(j)) out.r[j] = pose.r[j]!;
      for (const j of cut.dense.moves) if (!upper) out.t[j] = pose.t[j]!;
      return out;
    };
    let start = 0, pose: Pose | undefined;
    cuts.forEach((cut, index) => {
      if (time >= start - join / 2 || index === 0) {
        const mine = of(index, time - start);
        pose = pose && join > 0 ? mixed(pose, mine, ease((time - (start - join / 2)) / join)) : mine;
      }
      start += cut.seconds;
    });
    const out = pose!;
    if (arms && held) {
      const top = arms(movement.loop ? time * Math.max(1, Math.round(total / over!.entry.seconds)) * over!.entry.seconds / total : time);
      // The arm keeps a share of the run's own swing.
      for (const j of held) if (over!.dense.turns.has(j)) out.r[j] = nlerp(out.r[j]!, top.r[j]!, 0.75);
    }
    if (movement.lean) {
      const share = ease(time / Math.max(0.05, movement.at ?? 0.1)) * (1 - ease((time - total * 0.6) / (total * 0.4)));
      SPINE.forEach((joint) => {
        const world = worldOf(rig, out), j = jointIndex(rig, joint), above = world.r[rig.parent[j]!]!;
        out.r[j] = qunit(qmul(qinv(above), qmul(axisAngle([1, 0, 0], -movement.lean! * share * Math.PI / 180 / SPINE.length), world.r[j]!)));
      });
    }
    return out;
  });
  const carrier = under ?? cuts[0]!, travel = carrier.entry.travel;
  const stretch = under ? (movement.loop ? Math.max(1, Math.round(total / under.entry.seconds)) * under.entry.seconds / total : 1) : (cuts[0]!.to - cuts[0]!.from) / cuts[0]!.seconds;
  const velocity: [number, number] = travel ? [travel.direction[0] * travel.metresPerSecond * stretch, travel.direction[1] * travel.metresPerSecond * stretch] : [0, 0];
  const turns = new Set(rig.names.map((_, j) => j)), moves = new Set([jointIndex(rig, "pelvis")]);
  return { rig, clip: { name, rate: RATE, poses, turns, moves }, velocity, feet: carrier.entry.contacts !== undefined };
}

/** Where a haft lies in a hand of the figure: the joint `weapon`, whose Y runs along it. */
function onHaft(rig: Rig, clip: DenseClip, along: number) {
  const weapon = jointIndex(rig, "weapon"), arm = ["upperarm_l", "lowerarm_l", "hand_l"].map((name) => jointIndex(rig, name)) as [number, number, number];
  const rest = worldOf(rig, restPoseOf(rig)), hand = arm[2];
  // How the left hand would hold it: the right one's grip mirrored.
  const offset = rotate(qinv(rest.r[jointIndex(rig, "hand_r")]!), sub(rest.p[weapon]!, rest.p[jointIndex(rig, "hand_r")]!));
  const mirrored = rotate(qinv(rest.r[hand]!), ((world: V3): V3 => [-world[0], world[1], world[2]])(rotate(rest.r[jointIndex(rig, "hand_r")]!, offset)));
  for (const pose of clip.poses) {
    for (let round = 0; round < 3; round += 1) {
      const world = worldOf(rig, pose), axis = rotate(world.r[weapon]!, [0, 1, 0]);
      const wanted = add(world.p[weapon]!, scale(axis, along));
      const target = sub(wanted, rotate(world.r[hand]!, mirrored));
      solveLimb(rig, pose, arm, target, { facing: world.r[hand]! });
    }
  }
}

/** Puts Tidefall's movements on `figure` as its animations, and says how long and how fast each is. */
export const tidefallClips = (kit: Kit, figure: Document, who: TidefallFigure): Promise<TidefallClip[]> => putMovements(kit, figure, TIDEFALL_MOVEMENTS[who]);

/** Puts `movements` on any skinned figure with the shared joints. `finish` changes a fitted clip before it is written. */
export async function putMovements(kit: Kit, figure: Document, movements: Readonly<Record<string, Movement>>, finish: (rig: Rig, clip: DenseClip, name: string) => void = () => {}): Promise<TidefallClip[]> {
  const rig = rigOf(figure), report: TidefallClip[] = [];
  for (const [name, movement] of Object.entries(movements)) {
    const { rig: from, clip, velocity, feet } = await compose(kit, name, movement);
    const fitted = retargetClip(from, rig, clip, { loop: movement.loop ?? false, velocity, feet });
    if (movement.haft !== undefined) onHaft(rig, fitted.clip, movement.haft);
    if (movement.loop) fitted.clip.poses[fitted.clip.poses.length - 1] = copyPose(fitted.clip.poses[0]!);
    finish(rig, fitted.clip, name);
    writeClip(figure, rig, { ...fitted.clip, name }, { tolerance: 1.5e-3 });
    report.push({ name, seconds: Math.round((clip.poses.length - 1) / RATE * 1e4) / 1e4, loop: movement.loop ?? false, metresPerSecond: Math.round(Math.hypot(...fitted.velocity) * 1e4) / 1e4, ...(movement.at !== undefined ? { at: movement.at } : {}) });
  }
  return report;
}

