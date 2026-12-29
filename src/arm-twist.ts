// Arms without jumps (docs/humanoid-animations.md#arms). A clip says where the wrist is and how the hand is held. Which way
// the elbow points, and how far the upper arm and the forearm roll along their length, is left over, and a recipe that
// solves each frame alone lets it jump from one frame to the next. This sets the arm anew: the wrists stay exactly where
// they were; a hand or an elbow that flips within one frame swings over in several; the elbow's bend gives the upper arm's
// roll; the forearm takes half the hand's.
import {
  add, angleBetween, axisAngle, copyPose, cross, dot, jointIndex, length, qinv, qmul, qunit, restPoseOf, rotate, scale, sub, turnBetween, unit, worldOf,
  type DenseClip, type Q4, type Rig, type V3,
} from "./skeletal-clip.js";

export type Arm = { upper: string; lower: string; hand: string };

const DEGREE = Math.PI / 180;
/** Turning this much more in one frame of 1/30 s than in the frames beside it is a jump, in degrees. */
export const JUMP_DEGREES = 40;
/** A jump is spread over this many frames of 1/30 s to each side. */
const SPREAD = 3;
/** Below the first the elbow's bend (its sine) says nothing about the arm's roll, above the second it says everything. */
const BEND: readonly [number, number] = [0.12, 0.42];
/** The most a roll nothing asks for changes in a frame of 1/30 s, in radians. */
const ROLL = 0.45;

const wrapped = (radians: number) => Math.atan2(Math.sin(radians), Math.cos(radians));
/** The signed angle from `a` to `b` about `axis`, both taken across it. */
const angleAbout = (axis: V3, a: V3, b: V3) => Math.atan2(dot(axis, cross(a, b)), dot(a, b) - dot(a, axis) * dot(b, axis));
/** How far `q` turns about `axis` (the twist of its swing and twist). */
const twistAbout = (q: Q4, axis: V3) => wrapped(2 * Math.atan2(dot([q[0], q[1], q[2]], axis), q[3]));
const smooth = (x: number) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };
const across = (v: V3, axis: V3) => sub(v, scale(axis, dot(v, axis)));
const slerp = (a: Q4, b: Q4, f: number): Q4 => {
  const d = qmul(b, qinv(a)), q = d[3] < 0 ? d.map((v) => -v) as Q4 : d, angle = 2 * Math.acos(Math.min(1, q[3]));
  return angle < 1e-6 ? b : qunit(qmul(axisAngle([q[0], q[1], q[2]], angle * f), a));
};

/** The frames `steps[k]` (from frame k - 1 to k, in degrees) stands out from both its neighbours in. */
export function jumps(steps: readonly number[], rate: number): number[] {
  const limit = JUMP_DEGREES * 30 / rate;
  return steps.flatMap((step, k) => (k > 0 && step > limit + Math.max(k > 1 ? steps[k - 1]! : 0, k + 1 < steps.length ? steps[k + 1]! : 0) * 0.5 ? [k] : []));
}

function spreadTurns(turns: Q4[], rate: number): Q4[] {
  const out = turns.map((q) => [...q] as Q4), wide = Math.max(1, Math.round(SPREAD * rate / 30));
  for (const k of jumps(turns.map((q, i) => (i ? angleBetween(turns[i - 1]!, q) : 0)), rate)) {
    const from = Math.max(0, k - 1 - wide), to = Math.min(turns.length - 1, k + wide);
    const a = out[from]!, b = out[to]!;
    for (let j = from + 1; j < to; j += 1) out[j] = slerp(a, b, smooth((j - from) / (to - from)));
  }
  return out;
}

/** An angle per frame with its jumps ramped over the frames beside them. */
function spreadAngles(angles: number[], rate: number): number[] {
  const out = [...angles], wide = Math.max(1, Math.round(SPREAD * rate / 30));
  for (const k of jumps(angles.map((value, i) => (i ? Math.abs(value - angles[i - 1]!) / DEGREE : 0)), rate)) {
    const from = Math.max(0, k - 1 - wide), to = Math.min(angles.length - 1, k + wide), a = out[from]!, b = out[to]!;
    for (let j = from + 1; j < to; j += 1) out[j] = a + (b - a) * smooth((j - from) / (to - from));
  }
  return out;
}

export function steadyArms(rig: Rig, clip: DenseClip, arms: readonly Arm[], { loop }: { loop: boolean }): DenseClip {
  const rest = worldOf(rig, restPoseOf(rig)), rate = clip.rate;
  const poses = clip.poses.map(copyPose), count = poses.length, most = ROLL * 30 / rate;
  const turns = new Set(clip.turns);
  for (const arm of arms) {
    const upper = jointIndex(rig, arm.upper), lower = jointIndex(rig, arm.lower), hand = jointIndex(rig, arm.hand);
    if (![upper, lower, hand].some((joint) => clip.turns.has(joint))) continue;
    const along = unit(sub(rest.p[lower]!, rest.p[upper]!)), fore = unit(sub(rest.p[hand]!, rest.p[lower]!));
    // The elbow's axis at rest: the resting arm is a little bent, the way an elbow bends.
    if (length(cross(along, fore)) < 1e-3) throw new Error(`${arm.lower} rests straight: its hinge is unknown`);
    const hinge = unit(cross(along, fore));
    const worlds = clip.poses.map((pose) => worldOf(rig, pose));
    const hands = spreadTurns(worlds.map((world) => world.r[hand]!), rate);

    // Which way the elbow points round the line from shoulder to wrist, as an angle carried from frame to frame.
    const line = worlds.map((world) => unit(sub(world.p[hand]!, world.p[upper]!)));
    const out = worlds.map((world, k) => across(sub(world.p[lower]!, world.p[upper]!), line[k]!));
    const reference: V3[] = [];
    line.forEach((axis, k) => {
      const last = k ? rotate(turnBetween(line[k - 1]!, axis), reference[k - 1]!) : out[0]!;
      reference.push(length(across(last, axis)) > 1e-6 ? unit(across(last, axis)) : unit(cross(axis, [0.3, 0.8, 0.5])));
    });
    let known = 0;
    const swivel = out.map((v, k) => {
      const raw = length(v) < 0.004 ? known : angleAbout(line[k]!, reference[k]!, unit(v));
      known += wrapped(raw - known);
      return known;
    });
    const pointed = spreadAngles(swivel, rate);
    const elbows = worlds.map((world, k) => {
      const turn = pointed[k]! - swivel[k]!;
      return Math.abs(turn) < 1e-6 ? world.p[lower]! : add(world.p[upper]!, rotate(axisAngle(line[k]!, turn), sub(world.p[lower]!, world.p[upper]!)));
    });
    const u = worlds.map((world, k) => unit(sub(elbows[k]!, world.p[upper]!))), f = worlds.map((world, k) => unit(sub(world.p[hand]!, elbows[k]!)));

    // The hinge's direction per frame, carried from frame to frame and drawn to what the bend says.
    const step = (k: number, last: V3, at: V3): V3 => {
      const carried = unit(across(rotate(turnBetween(at, u[k]!), last), u[k]!));
      const bend = cross(u[k]!, f[k]!), sure = smooth((length(bend) - BEND[0]) / (BEND[1] - BEND[0]));
      if (sure <= 0) return carried;
      const turn = angleAbout(u[k]!, carried, unit(bend)) * sure;
      return rotate(axisAngle(u[k]!, Math.max(-most, Math.min(most, turn))), carried);
    };
    let before = length(cross(u[0]!, f[0]!)) < BEND[0] ? unit(rotate(turnBetween(along, u[0]!), hinge)) : unit(cross(u[0]!, f[0]!));
    const hinges: V3[] = [];
    // A loop is gone through twice, so its start is carried over from its end.
    for (let pass = 0; pass < (loop ? 2 : 1); pass += 1) {
      hinges.length = 0;
      let last = before, at = u[0]!;
      for (let k = 0; k < count; k += 1) { last = step(k, last, at); at = u[k]!; hinges.push(last); }
      before = hinges.at(-1)!;
    }
    if (loop) hinges[0] = hinges.at(-1)!;

    const upperWorlds = u.map((dir, k) => {
      const swing = turnBetween(along, dir);
      return qunit(qmul(qmul(axisAngle(dir, angleAbout(dir, unit(rotate(swing, hinge)), hinges[k]!)), swing), rest.r[upper]!));
    });
    // The forearm bent on the upper arm but not rolled, and how the hand is rolled against it.
    const bent = f.map((dir, k) => {
      const carry = qmul(upperWorlds[k]!, qinv(rest.r[upper]!));
      return qmul(turnBetween(rotate(carry, fore), dir), qmul(carry, rest.r[lower]!));
    });
    let rolled = 0;
    const rolls = bent.map((forearm, k) => {
      const flat = qmul(qmul(forearm, qinv(rest.r[lower]!)), rest.r[hand]!);
      const roll = twistAbout(qmul(hands[k]!, qinv(flat)), f[k]!);
      rolled = k ? rolled + wrapped(roll - rolled) : roll;
      // Nobody's hand turns more than about half round: past that the roll is told the other way.
      if (Math.abs(rolled) > 200 * DEGREE) rolled -= Math.sign(rolled) * 2 * Math.PI;
      return rolled;
    });
    const eased = spreadAngles(rolls, rate);
    for (let k = 0; k < count; k += 1) {
      const pose = poses[k]!, parent = rig.parent[upper]! < 0 ? [0, 0, 0, 1] as Q4 : worldOf(rig, pose).r[rig.parent[upper]!]!;
      const forearm = qunit(qmul(axisAngle(f[k]!, eased[k]! * 0.5), bent[k]!));
      pose.r[upper] = qunit(qmul(qinv(parent), upperWorlds[k]!));
      pose.r[lower] = qunit(qmul(qinv(upperWorlds[k]!), forearm));
      pose.r[hand] = qunit(qmul(qinv(forearm), hands[k]!));
    }
    for (const joint of [upper, lower, hand]) turns.add(joint);
  }
  return { ...clip, poses, turns };
}
