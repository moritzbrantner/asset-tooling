/**
 * Per-joint rotation limits of the shared humanoid rig (#914): the wrists, forearms, elbows, shoulders, knees, ankles,
 * neck and spine may not turn further than the table beside the rig definition allows
 * (`assets/descriptors/humanoid.ranger.joint-limits.json`, docs/humanoid-joint-limits.md).
 *
 * A joint's rotation is measured in its own rest frame: `d = rest⁻¹ · q`, where `q` is the clip's local rotation and
 * `rest` the joint's rest local rotation, so a joint at rest reads 0 on every axis. The bone runs along local +Y (the
 * Blender convention the rig was authored in), so `d` splits into a twist about the bone (`y`) and a swing that moves the
 * bone (`d = swing · twist`); the swing's rotation vector gives `x` and `z`, the bends about the joint's local X and Z
 * axes. A limit is a `[min, max]` range in degrees per axis.
 *
 * `limitClip` keeps a clip inside the table in two steps, per key:
 *
 * 1. **Limb solve** (lossless): for each `chains` limb (upper arm, forearm, hand; thigh, shin, foot) whose joints are
 *    outside their limits, the limb is re-posed so that the hand or foot keeps exactly the position and orientation the
 *    clip gave it: the elbow or knee swings round the line from the shoulder or hip to the wrist or ankle (`ψ`), the
 *    upper limb turns about its own bone and the forearm or shin takes it back (`θ`), and the forearm or shin turns about
 *    its bone and the hand or foot takes it back (`τ`). The solve takes the pose with the least excess left, the
 *    smallest change on ties, and starts from the previous key's answer so the limb does not jump between keys. A held
 *    item, a planted foot and a strike's path stay as the clip made them. Where that cannot bring a wrist back in range
 *    (a clip that turns a weapon further than a wrist can), the hand may also roll about its chain's `keep` axis, the
 *    axis a held item lies along: the item keeps its direction and only turns about itself, its grip a few centimetres
 *    from where it was.
 * 2. **Clamp** (lossy): what no limb pose can fix, and every other limited joint's excess, is clamped axis by axis and
 *    the rotation rebuilt.
 *
 * `jointLimitViolations` names every key still outside the table, by clip, joint and frame.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Animation, Document, Node } from "@gltf-transform/core";

export type Quat = [number, number, number, number];
type Vec3 = [number, number, number];
export type Axis = "x" | "y" | "z";
export const AXES: readonly Axis[] = ["x", "y", "z"];
export type JointLimit = Record<Axis, [number, number]>;
/**
 * A three-joint limb: `root` (upper arm, thigh) → `middle` (forearm, shin) → `end` (hand, foot). `keep`, for a hand: the
 * axis (in the hand's frame) a held item lies along, about which the hand may roll when nothing else brings the wrist
 * back in range.
 */
export type JointChain = { root: string; middle: string; end: string; keep?: Vec3 };
export type JointLimitsTable = {
  schema: "humanoid-joint-limits-v1";
  rig: string;
  unit: "degree";
  joints: Record<string, JointLimit & { note?: string }>;
  chains: JointChain[];
};
/** A rig's rest pose by joint name: local rotation and translation. */
export type RestPose = Map<string, { rotation: readonly number[]; translation: readonly number[] }>;

/** The table of the shared humanoid rig, beside its sockets descriptor. */
export const HUMANOID_JOINT_LIMITS = "assets/descriptors/humanoid.ranger.joint-limits.json";
/** How far (degrees) a key may sit outside a limit before the check reports it: float32 keys and rebuilt quaternions. */
export const JOINT_LIMIT_TOLERANCE_DEGREES = 0.05;
/** An excess this small (degrees) is float rounding of a key already limited: limiting again leaves it alone. */
const SETTLED_DEGREES = 1e-3;
/** How far (degrees per key) a re-posed limb eases back towards the clip's own pose once it may. */
const RELAX_DEGREES = 5;

const ROOT = path.resolve(import.meta.dirname, "..");
const DEG = 180 / Math.PI;

/** Validate a joint limits table (`humanoid-joint-limits-v1`). */
export function parseJointLimits(value: unknown, location = "joint limits"): JointLimitsTable {
  const table = value as JointLimitsTable;
  if (!table || typeof table !== "object" || table.schema !== "humanoid-joint-limits-v1") throw new Error(`${location}: schema must be humanoid-joint-limits-v1`);
  if (table.unit !== "degree") throw new Error(`${location}: unit must be degree`);
  if (typeof table.rig !== "string" || !table.rig) throw new Error(`${location}: rig must name the rig`);
  if (!table.joints || typeof table.joints !== "object" || !Object.keys(table.joints).length) throw new Error(`${location}: joints must list at least one joint`);
  for (const [joint, limit] of Object.entries(table.joints)) {
    for (const key of Object.keys(limit)) if (!["x", "y", "z", "note"].includes(key)) throw new Error(`${location}: ${joint} has unknown field '${key}'`);
    for (const axis of AXES) {
      const range = limit[axis];
      if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite) || range[0] > 0 || range[1] < 0 || range[0] < -180 || range[1] > 180) {
        throw new Error(`${location}: ${joint}.${axis} must be [min, max] degrees within [-180, 180] that includes the rest pose (0)`);
      }
    }
  }
  if (!Array.isArray(table.chains)) throw new Error(`${location}: chains must be a list (may be empty)`);
  for (const [index, chain] of table.chains.entries()) {
    if (!chain || Object.keys(chain).some((key) => !["root", "middle", "end", "keep", "note"].includes(key))) throw new Error(`${location}: chains[${index}] has unknown fields`);
    if (![chain.root, chain.middle, chain.end].every((joint) => table.joints[joint])) throw new Error(`${location}: chains[${index}] must name three limited joints`);
    if (chain.keep !== undefined) {
      const length = Array.isArray(chain.keep) && chain.keep.length === 3 && chain.keep.every(Number.isFinite) ? Math.hypot(...chain.keep) : 0;
      if (!(length > 0)) throw new Error(`${location}: chains[${index}].keep must be a non-zero axis [x, y, z]`);
      chain.keep = chain.keep.map((value) => value / length) as Vec3;
    }
  }
  return table;
}

/** Read the shared humanoid rig's table (or another table file). */
export function readJointLimits(file = path.join(ROOT, HUMANOID_JOINT_LIMITS)): JointLimitsTable {
  return parseJointLimits(JSON.parse(readFileSync(file, "utf8")), path.basename(file));
}

const mul = (a: readonly number[], b: readonly number[]): Quat => [
  a[3]! * b[0]! + a[0]! * b[3]! + a[1]! * b[2]! - a[2]! * b[1]!,
  a[3]! * b[1]! - a[0]! * b[2]! + a[1]! * b[3]! + a[2]! * b[0]!,
  a[3]! * b[2]! + a[0]! * b[1]! - a[1]! * b[0]! + a[2]! * b[3]!,
  a[3]! * b[3]! - a[0]! * b[0]! - a[1]! * b[1]! - a[2]! * b[2]!,
];
const conj = (q: readonly number[]): Quat => [-q[0]!, -q[1]!, -q[2]!, q[3]!];
const normalize = (q: readonly number[]): Quat => {
  const length = Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!);
  return [q[0]! / length, q[1]! / length, q[2]! / length, q[3]! / length];
};
const aboutAxis = (axis: readonly number[], degrees: number): Quat => {
  const s = Math.sin(degrees / DEG / 2);
  return [axis[0]! * s, axis[1]! * s, axis[2]! * s, Math.cos(degrees / DEG / 2)];
};
const aboutY = (degrees: number): Quat => [0, Math.sin(degrees / DEG / 2), 0, Math.cos(degrees / DEG / 2)];
const rotate = (q: readonly number[], v: readonly number[]): Vec3 => {
  const r = mul(mul(q, [v[0]!, v[1]!, v[2]!, 0]), conj(q));
  return [r[0], r[1], r[2]];
};
/** `q` on the same hemisphere as `like`, so interpolating between neighbouring keys keeps its direction. */
const hemisphere = (q: Quat, like: readonly number[]): Quat => (q[0] * like[0]! + q[1] * like[1]! + q[2] * like[2]! + q[3] * like[3]! < 0 ? [-q[0], -q[1], -q[2], -q[3]] : q);

/** The rotation `q` (a joint's local rotation) as degrees about its rest frame's axes: `x`, `z` the swing, `y` the twist. */
export function jointAngles(rest: readonly number[], q: readonly number[]): Record<Axis, number> {
  let d = normalize(mul(conj(normalize(rest)), normalize(q)));
  if (d[3] < 0) d = [-d[0], -d[1], -d[2], -d[3]];
  const twistHalf = Math.atan2(d[1], d[3]);
  // d = swing · twist; the swing has no Y part and a non-negative W.
  const swing = mul(d, [0, -Math.sin(twistHalf), 0, Math.cos(twistHalf)]);
  const w = Math.min(1, Math.max(-1, swing[3]));
  const sinHalf = Math.sqrt(Math.max(0, 1 - w * w));
  const scale = sinHalf < 1e-9 ? 2 : (2 * Math.acos(w)) / sinHalf;
  return { x: swing[0] * scale * DEG, y: 2 * twistHalf * DEG, z: swing[2] * scale * DEG };
}

/** The local rotation whose angles about the rest frame are `angles` (the inverse of `jointAngles`). */
export function rotationFromAngles(rest: readonly number[], angles: Record<Axis, number>): Quat {
  const sx = angles.x / DEG, sz = angles.z / DEG, swingAngle = Math.hypot(sx, sz);
  const k = swingAngle < 1e-12 ? 0.5 : Math.sin(swingAngle / 2) / swingAngle;
  const swing: Quat = [sx * k, 0, sz * k, Math.cos(swingAngle / 2)];
  return normalize(mul(normalize(rest), mul(swing, aboutY(angles.y))));
}

/** How far (degrees) each axis of `q` lies outside `limit`; 0 inside. */
export function limitExcess(rest: readonly number[], q: readonly number[], limit: JointLimit): Record<Axis, number> & { angles: Record<Axis, number> } {
  const angles = jointAngles(rest, q);
  const over = (axis: Axis) => Math.max(0, limit[axis][0] - angles[axis], angles[axis] - limit[axis][1]);
  return { x: over("x"), y: over("y"), z: over("z"), angles };
}

const totalExcess = (rest: readonly number[], q: readonly number[], limit: JointLimit) => {
  const excess = limitExcess(rest, q, limit);
  return excess.x + excess.y + excess.z;
};

/**
 * `q` kept inside `limit`: each axis is clamped to its range and the rotation rebuilt, on the same hemisphere as `q`.
 * A rotation inside its limits comes back unchanged (`null`).
 */
export function clampJointRotation(rest: readonly number[], q: readonly number[], limit: JointLimit): Quat | null {
  const angles = jointAngles(rest, q);
  const clamped = { x: 0, y: 0, z: 0 };
  let changed = false;
  for (const axis of AXES) {
    clamped[axis] = Math.min(limit[axis][1], Math.max(limit[axis][0], angles[axis]));
    if (Math.abs(clamped[axis] - angles[axis]) > SETTLED_DEGREES) changed = true;
  }
  return changed ? hemisphere(rotationFromAngles(rest, clamped), q) : null;
}

type LimbJoint = { rest: readonly number[]; limit: JointLimit };
type Limb = {
  root: LimbJoint; middle: LimbJoint;
  /** `keep`: the end joint's local axis a held item lies along (unit), about which the hand may roll; none for a foot. */
  end: LimbJoint & { translation: readonly number[]; keep?: readonly number[] };
  middleTranslation: readonly number[];
};
/**
 * The limb re-posing of one key (degrees): the swing `psi`, the upper-limb twist `theta`, the forearm/shin twist `tau`
 * (all three lossless) and the hand's `roll` about its `keep` axis (the held item keeps its direction).
 */
export type LimbAngles = [psi: number, theta: number, tau: number, roll: number];
/** What a degree of roll costs against a degree of excess: a roll is taken only where it brings the joints back in. */
const ROLL_COST = 0.01;

/**
 * #988: limbs kept out of the trunk while they are re-posed. A limb named in `roots` scores its axes' depth inside the
 * trunk `capsules` (joint to joint, metres) and `margin` beyond them as joint excess, `degreesPerCentimetre` a
 * centimetre: the solve swings the elbow round the shoulder-wrist line clear of the trunk wherever the limits allow it,
 * and the hand keeps exactly where the clip put it. A limb inside its limits that crosses the trunk is re-posed too.
 */
export type TrunkClearance = {
  roots: readonly string[];
  capsules: readonly { from: string; to: string; radius: number }[];
  margin: number;
  degreesPerCentimetre: number;
};
/** How a clip is limited beyond the table: `trunk` (#988). */
export type LimitOptions = { trunk?: TrunkClearance };
/** A joint's world frame: rotation and position. */
export type JointFrame = { q: Quat; t: Vec3 };
/** Every joint's world frame at a time of a clip, by name, and each joint's parent. */
export type ClipPose = { at: (time: number) => Map<string, JointFrame>; parent: ReadonlyMap<string, string | null> };

/** A channel's value at `time`: linear between its keys (rotations normalised, the short way), held past its ends. */
function sampleKeys(times: ArrayLike<number>, values: readonly (readonly number[])[], time: number, rotation: boolean): number[] {
  const last = times.length - 1;
  if (time <= times[0]!) return [...values[0]!];
  if (time >= times[last]!) return [...values[last]!];
  let index = 0;
  while (index < last && times[index + 1]! <= time) index += 1;
  const a = values[index]!, b = values[index + 1]!, u = (time - times[index]!) / (times[index + 1]! - times[index]!);
  const sign = rotation && a.reduce((sum, value, k) => sum + value * b[k]!, 0) < 0 ? -1 : 1;
  const mixed = a.map((value, k) => value + (sign * b[k]! - value) * u);
  return rotation ? normalize(mixed) : mixed;
}

/**
 * A clip's pose over time from its rotation and translation keys on the rig's rest pose (`joints`): a joint the clip
 * leaves alone holds its rest transform. Scale is ignored (the rig's joints are unscaled).
 */
export function clipPose(joints: ReadonlyMap<string, { parent: string | null; rotation: readonly number[]; translation: readonly number[] }>,
  channels: readonly { joint: string; kind: string; times: ArrayLike<number>; values: readonly (readonly number[])[] }[]): ClipPose {
  const parent = new Map([...joints].map(([name, joint]) => [name, joint.parent]));
  const keyed = channels.filter((channel) => joints.has(channel.joint) && channel.times.length && (channel.kind === "rotation" || channel.kind === "translation"));
  return {
    parent,
    at: (time) => {
      const local = new Map([...joints].map(([name, joint]) => [name, { q: [...joint.rotation] as Quat, t: [...joint.translation] as Vec3 }]));
      for (const channel of keyed) {
        const value = sampleKeys(channel.times, channel.values, time, channel.kind === "rotation");
        if (channel.kind === "rotation") local.get(channel.joint)!.q = value as Quat;
        else local.get(channel.joint)!.t = value as Vec3;
      }
      const world = new Map<string, JointFrame>();
      const resolve = (name: string): JointFrame => {
        const known = world.get(name);
        if (known) return known;
        const own = local.get(name)!, above = parent.get(name);
        let frame: JointFrame = own;
        if (above && local.has(above)) {
          const up = resolve(above), offset = rotate(up.q, own.t);
          frame = { q: normalize(mul(up.q, own.q)), t: [up.t[0] + offset[0], up.t[1] + offset[1], up.t[2] + offset[2]] };
        }
        world.set(name, frame);
        return frame;
      };
      for (const name of local.keys()) resolve(name);
      return world;
    },
  };
}

/** The closest two segments `a`-`b` and `c`-`d` come. */
function segmentsDistance(a: Vec3, b: Vec3, c: Vec3, d: Vec3) {
  const sub = (x: Vec3, y: Vec3): Vec3 => [x[0] - y[0], x[1] - y[1], x[2] - y[2]];
  const dot = (x: Vec3, y: Vec3) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const u = sub(b, a), w = sub(d, c), r = sub(a, c);
  const uu = dot(u, u), ww = dot(w, w), uw = dot(u, w), ur = dot(u, r), wr = dot(w, r);
  const denominator = uu * ww - uw * uw;
  let s = denominator > 1e-12 ? Math.max(0, Math.min(1, (uw * wr - ww * ur) / denominator)) : 0;
  let t = ww > 1e-12 ? (uw * s + wr) / ww : 0;
  if (t < 0 || t > 1) {
    t = Math.max(0, Math.min(1, t));
    s = uu > 1e-12 ? Math.max(0, Math.min(1, (uw * t - ur) / uu)) : 0;
  }
  return Math.hypot(...sub([a[0] + u[0] * s, a[1] + u[1] * s, a[2] + u[2] * s], [c[0] + w[0] * t, c[1] + w[1] * t, c[2] + w[2] * t]));
}

/**
 * #988: one key's trunk term: for the limb's local rotations, how deep (as degrees of excess) its upper and lower axes
 * reach into the trunk and its margin, with the limb's parent (`parent`) and the trunk where the clip has them.
 */
function trunkTerm(limb: Pick<Limb, "middleTranslation" | "end">, rootTranslation: readonly number[], parent: JointFrame,
  capsules: readonly { a: Vec3; b: Vec3; radius: number }[], trunk: TrunkClearance) {
  const offset = rotate(parent.q, rootTranslation);
  const shoulder: Vec3 = [parent.t[0] + offset[0], parent.t[1] + offset[1], parent.t[2] + offset[2]];
  return ([u, l]: readonly [Quat, Quat, Quat]) => {
    const upper = mul(parent.q, u), toElbow = rotate(upper, limb.middleTranslation);
    const elbow: Vec3 = [shoulder[0] + toElbow[0], shoulder[1] + toElbow[1], shoulder[2] + toElbow[2]];
    const toWrist = rotate(mul(upper, l), limb.end.translation);
    const wrist: Vec3 = [elbow[0] + toWrist[0], elbow[1] + toWrist[1], elbow[2] + toWrist[2]];
    let deepest = 0;
    for (const { a, b, radius } of capsules) {
      deepest = Math.max(deepest, radius + trunk.margin - segmentsDistance(shoulder, elbow, a, b), radius + trunk.margin - segmentsDistance(elbow, wrist, a, b));
    }
    return deepest * 100 * trunk.degreesPerCentimetre;
  };
}

/**
 * The limb's local rotations re-posed by `angles` (see the module comment). Without a roll the end joint keeps its
 * position (to the limb's bone offsets, which lie along +Y) and its orientation in the root's parent frame exactly; a
 * roll turns it about its `keep` axis.
 */
export function reposeLimb(limb: Pick<Limb, "middleTranslation" | "end">, q: readonly [Quat, Quat, Quat], [psi, theta, tau, roll]: LimbAngles): [Quat, Quat, Quat] {
  const [u, l, h] = q;
  const reach = rotate(u, limb.middleTranslation.map((value, k) => value + rotate(l, limb.end.translation)[k]!));
  const length = Math.hypot(...reach);
  const swing = length < 1e-9 ? ([0, 0, 0, 1] as Quat) : aboutAxis(reach.map((value) => value / length), psi);
  const u1 = mul(swing, u);
  let h1 = mul(conj(mul(u1, l)), mul(mul(u, l), h));
  if (roll !== 0 && limb.end.keep) h1 = mul(h1, aboutAxis(limb.end.keep, roll));
  return [normalize(mul(u1, aboutY(theta))), normalize(mul(mul(aboutY(-theta), l), aboutY(tau))), normalize(mul(aboutY(-tau), h1))];
}

/**
 * The limb pose with the least excess over the three joints' limits that keeps the end joint where the clip put it:
 * a coarse search of the swing, the two twists and (for a hand) the roll, refined, preferring no roll and the smallest
 * change from `previous` (the previous key's answer). `clearance` adds a term of the posed limb to its excess (#988:
 * the trunk). Returns the angles and the excess left.
 */
export function solveLimb(limb: Limb, q: readonly [Quat, Quat, Quat], previous: LimbAngles = [0, 0, 0, 0],
  clearance?: (posed: readonly [Quat, Quat, Quat]) => number): { angles: LimbAngles; excess: number } {
  const excessOf = (angles: LimbAngles) => {
    const posed = reposeLimb(limb, q, angles), [u, l, h] = posed;
    return totalExcess(limb.root.rest, u, limb.root.limit) + totalExcess(limb.middle.rest, l, limb.middle.limit) + totalExcess(limb.end.rest, h, limb.end.limit)
      + (clearance ? clearance(posed) : 0);
  };
  const wrap = (degrees: number) => ((((degrees + 180) % 360) + 360) % 360) - 180;
  const change = (angles: LimbAngles) => angles.reduce((sum, value, k) => sum + Math.abs(wrap(value - previous[k]!)), 0);
  // Excess first; a roll only where it brings the joints back in; among the rest, the smaller change.
  const score = (angles: LimbAngles) => excessOf(angles) + ROLL_COST * Math.abs(angles[3]) + 1e-4 * change(angles);
  const dimensions = limb.end.keep ? [1, 2, 3] : [1, 2];
  let best: LimbAngles = [0, 0, 0, 0], bestScore = score(best);
  const consider = (angles: LimbAngles) => {
    const value = score(angles);
    if (value < bestScore - 1e-9) { best = angles; bestScore = value; }
  };
  // Back towards the clip's own pose (0) by at most RELAX_DEGREES per key, while that adds no excess: a limb re-posed
  // for a stretch of keys eases back afterwards instead of jumping.
  const relax = (angles: LimbAngles): { angles: LimbAngles; excess: number } => {
    const eased = angles.map((value) => Math.sign(value) * Math.max(0, Math.abs(value) - RELAX_DEGREES)) as LimbAngles;
    const [now, then] = [excessOf(angles), excessOf(eased)];
    return then <= now + SETTLED_DEGREES ? { angles: eased, excess: then } : { angles, excess: now };
  };
  if (previous.every((value) => value === 0) && bestScore <= SETTLED_DEGREES) return { angles: best, excess: bestScore };
  consider(previous);
  if (excessOf(best) <= SETTLED_DEGREES) return relax(best);
  for (let psi = -180; psi < 180; psi += 10) {
    // For each swing, the twists (and the roll) by alternating sweeps (each mostly moves one pair of joints).
    let angles: LimbAngles = [psi, 0, 0, 0], current = score(angles);
    for (let round = 0; round < 2; round += 1) {
      for (const index of dimensions) {
        for (let turn = -180; turn < 180; turn += 12) {
          const candidate = [...angles] as LimbAngles;
          candidate[index] = turn;
          const value = score(candidate);
          if (value < current) { angles = candidate; current = value; }
        }
      }
    }
    consider(angles);
  }
  // Pattern search round the best, halving the step.
  for (let step = 8; step > 0.02; step /= 2) {
    let improved = true;
    while (improved) {
      improved = false;
      for (const index of [0, ...dimensions]) {
        for (const sign of [1, -1]) {
          const candidate = [...best] as LimbAngles;
          candidate[index] = wrap(candidate[index]! + sign * step);
          const before = bestScore;
          consider(candidate);
          if (bestScore < before) improved = true;
        }
      }
    }
  }
  return relax(best);
}

/** One joint's rotation keys in a clip; `values` are replaced when the joint changes. */
export type Track = { times: ArrayLike<number>; values: Quat[] };
export type ClampReport = { clip: string; joint: string; keys: number; resolved: number; clamped: number; worstDegrees: number; worstAxis: Axis; worstFrame: number };

const sameTimes = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a).every((time, index) => Math.abs(time - b[index]!) < 1e-5);

/**
 * Keep one clip's rotation tracks (by joint name) inside `table`: the limb solve, then the clamp (see the module
 * comment). Changes `tracks` in place and returns one report per joint it changed, with the worst excess it found.
 * A limb whose three joints are not all keyed at the same times is only clamped. With `trunk` (#988) the limbs it names
 * are also kept out of the trunk, with `pose` the clip's pose as it came (for the limb's parent and the trunk per key).
 */
export function limitClip(clip: string, tracks: Map<string, Track>, rest: RestPose, table: JointLimitsTable,
  { trunk, pose }: LimitOptions & { pose?: ClipPose } = {}): ClampReport[] {
  const reports = new Map<string, ClampReport>();
  const report = (joint: string) => {
    if (!reports.has(joint)) reports.set(joint, { clip, joint, keys: tracks.get(joint)!.values.length, resolved: 0, clamped: 0, worstDegrees: 0, worstAxis: "x", worstFrame: 0 });
    return reports.get(joint)!;
  };
  for (const [joint, track] of tracks) {
    const limit = table.joints[joint], restRotation = rest.get(joint)?.rotation;
    if (!limit || !restRotation) continue;
    for (const [key, q] of track.values.entries()) {
      const excess = limitExcess(restRotation, q, limit);
      for (const axis of AXES) {
        if (excess[axis] > Math.max(SETTLED_DEGREES, reports.get(joint)?.worstDegrees ?? 0)) Object.assign(report(joint), { worstDegrees: excess[axis], worstAxis: axis, worstFrame: key });
      }
    }
  }
  for (const chain of table.chains) {
    const joints = [chain.root, chain.middle, chain.end] as const;
    const limbTracks = joints.map((joint) => tracks.get(joint));
    const poses = joints.map((joint) => rest.get(joint));
    if (limbTracks.some((track) => !track) || poses.some((pose) => !pose)) continue;
    if (!sameTimes(limbTracks[0]!.times, limbTracks[1]!.times) || !sameTimes(limbTracks[0]!.times, limbTracks[2]!.times)) continue;
    const limb: Limb = {
      root: { rest: poses[0]!.rotation, limit: table.joints[chain.root]! },
      middle: { rest: poses[1]!.rotation, limit: table.joints[chain.middle]! },
      end: { rest: poses[2]!.rotation, limit: table.joints[chain.end]!, translation: poses[2]!.translation, ...(chain.keep ? { keep: chain.keep } : {}) },
      middleTranslation: poses[1]!.translation,
    };
    const clear = trunk && pose && trunk.roots.includes(chain.root) ? pose.parent.get(chain.root) : undefined;
    let previous: LimbAngles = [0, 0, 0, 0];
    for (let key = 0; key < limbTracks[0]!.values.length; key += 1) {
      const q = limbTracks.map((track) => track!.values[key]!) as [Quat, Quat, Quat];
      let clearance: ((posed: readonly [Quat, Quat, Quat]) => number) | undefined;
      if (clear) {
        const world = pose!.at(limbTracks[0]!.times[key]!);
        const capsules = trunk!.capsules.map(({ from, to, radius }) => ({ a: world.get(from)!.t, b: world.get(to)!.t, radius }));
        clearance = trunkTerm(limb, poses[0]!.translation, world.get(clear)!, capsules, trunk!);
      }
      const { angles } = solveLimb(limb, q, previous, clearance);
      previous = angles;
      if (angles.every((value) => value === 0)) continue;
      const posed = reposeLimb(limb, q, angles);
      joints.forEach((joint, index) => {
        limbTracks[index]!.values[key] = posed[index]!;
        report(joint).resolved += 1;
      });
    }
  }
  for (const [joint, track] of tracks) {
    const limit = table.joints[joint], restRotation = rest.get(joint)?.rotation;
    if (!limit || !restRotation) continue;
    track.values = track.values.map((q) => {
      const clamped = clampJointRotation(restRotation, q, limit);
      if (clamped) report(joint).clamped += 1;
      return clamped ?? q;
    });
  }
  const changed = [...reports.values()].filter((entry) => entry.resolved || entry.clamped);
  // Neighbouring keys on one hemisphere, so each segment interpolates the short way round.
  for (const { joint } of changed) {
    const values = tracks.get(joint)!.values;
    for (let key = 1; key < values.length; key += 1) values[key] = hemisphere(values[key]!, values[key - 1]!);
  }
  return changed;
}

function rotationChannels(animation: Animation) {
  return animation.listChannels().flatMap((channel) => {
    const node = channel.getTargetNode(), sampler = channel.getSampler();
    if (!node || !sampler || channel.getTargetPath() !== "rotation") return [];
    return [{ joint: node.getName(), sampler, cubic: sampler.getInterpolation() === "CUBICSPLINE" }];
  });
}

/** The rest pose of every node of a document, by name (a clip library carries its rig). */
export function restPose(document: Document): RestPose {
  return new Map(document.getRoot().listNodes().map((node) => [node.getName(), { rotation: node.getRotation(), translation: node.getTranslation() }]));
}

/**
 * `limitClip` on a glTF clip, in place. A CUBICSPLINE key's value is limited and its tangents kept. An output accessor
 * another sampler shares is copied before it is written.
 */
export function limitAnimation(animation: Animation, table: JointLimitsTable, rest: RestPose, options: LimitOptions = {}): ClampReport[] {
  const channels = rotationChannels(animation).filter((channel) => table.joints[channel.joint]);
  const tracks = new Map<string, Track>();
  for (const { joint, sampler, cubic } of channels) {
    const output = sampler.getOutput()!;
    const keys = sampler.getInput()!.getCount();
    tracks.set(joint, { times: sampler.getInput()!.getArray()!, values: Array.from({ length: keys }, (_, key) => output.getElement(cubic ? key * 3 + 1 : key, [0, 0, 0, 0]) as Quat) });
  }
  let pose: ClipPose | undefined;
  if (options.trunk) {
    // The clip's pose as it came, on the whole tree of nodes it animates, for the trunk term.
    const nodes = new Map<string, { parent: string | null; rotation: readonly number[]; translation: readonly number[] }>();
    const visit = (node: Node, parent: string | null) => {
      nodes.set(node.getName(), { parent, rotation: node.getRotation(), translation: node.getTranslation() });
      for (const child of node.listChildren()) visit(child, node.getName());
    };
    let top = animation.listChannels().map((channel) => channel.getTargetNode()).find((node) => node) ?? null;
    while (top?.getParentNode()) top = top.getParentNode();
    if (top) visit(top, null);
    const keyed = animation.listChannels().flatMap((channel) => {
      const node = channel.getTargetNode(), sampler = channel.getSampler(), kind = channel.getTargetPath();
      if (!node || !sampler || (kind !== "rotation" && kind !== "translation")) return [];
      const output = sampler.getOutput()!, cubic = sampler.getInterpolation() === "CUBICSPLINE", count = sampler.getInput()!.getCount();
      return [{ joint: node.getName(), kind, times: sampler.getInput()!.getArray()!,
        values: Array.from({ length: count }, (_, key) => output.getElement(cubic ? key * 3 + 1 : key, [])) }];
    });
    pose = clipPose(nodes, keyed);
  }
  const reports = limitClip(animation.getName(), tracks, rest, table, { ...options, pose });
  for (const { joint, sampler, cubic } of channels) {
    if (!reports.some((entry) => entry.joint === joint)) continue;
    let output = sampler.getOutput()!;
    if (output.listParents().filter((parent) => parent.propertyType === "AnimationSampler").length > 1) {
      output = output.clone();
      sampler.setOutput(output);
    }
    for (const [key, q] of tracks.get(joint)!.values.entries()) output.setElement(cubic ? key * 3 + 1 : key, q);
  }
  return reports;
}

/** `limitAnimation` on every clip of a document, against its own nodes' rest pose. */
export function limitDocumentClips(document: Document, table: JointLimitsTable, rest = restPose(document)): ClampReport[] {
  return document.getRoot().listAnimations().flatMap((animation) => limitAnimation(animation, table, rest));
}

type RigDocument = { jointNames: string[]; nodes: { parent?: number | null; rotation: number[]; translation: number[] }[] };
type AnimationDocument = { channels: { kind: string; node: number; keyframes: { time: number; value: number[] }[] }[] };

/**
 * `limitClip` on an `animation.retarget`/`clip-reindex` clip document (channels by rig node index, keyframes
 * `{ time, value }`), against the rig document's rest pose. Returns a new document and the reports. With `trunk` (#988)
 * its limbs are also kept out of the trunk, posed on the rig document's joints.
 */
export function limitAnimationDocument(clip: string, document: AnimationDocument, rig: RigDocument, table: JointLimitsTable,
  options: LimitOptions = {}) {
  const out: AnimationDocument = { ...document, channels: document.channels.map((channel) => ({ ...channel, keyframes: channel.keyframes.map((key) => ({ ...key })) })) };
  const rest: RestPose = new Map(rig.jointNames.map((name, index) => [name, { rotation: rig.nodes[index]!.rotation, translation: rig.nodes[index]!.translation }]));
  const tracks = new Map<string, Track>();
  const byJoint = new Map<string, AnimationDocument["channels"][number]>();
  for (const channel of out.channels) {
    const joint = rig.jointNames[channel.node];
    if (channel.kind !== "rotation" || joint === undefined || !table.joints[joint]) continue;
    byJoint.set(joint, channel);
    tracks.set(joint, { times: channel.keyframes.map((key) => key.time), values: channel.keyframes.map((key) => key.value as Quat) });
  }
  const pose = options.trunk ? clipPose(
    new Map(rig.jointNames.map((name, index) => {
      const { parent, rotation, translation } = rig.nodes[index]!;
      return [name, { parent: parent === null || parent === undefined ? null : rig.jointNames[parent]!, rotation, translation }];
    })),
    document.channels.flatMap((channel) => rig.jointNames[channel.node] === undefined ? [] : [{
      joint: rig.jointNames[channel.node]!, kind: channel.kind, times: channel.keyframes.map((key) => key.time), values: channel.keyframes.map((key) => key.value),
    }]),
  ) : undefined;
  const reports = limitClip(clip, tracks, rest, table, { ...options, pose });
  for (const { joint } of reports) byJoint.get(joint)!.keyframes.forEach((key, index) => { key.value = tracks.get(joint)!.values[index]!; });
  return { document: out, reports };
}

export type JointLimitViolation = { clip: string; joint: string; frame: number; timeSeconds: number; axis: Axis; degrees: number; limit: [number, number]; excessDegrees: number };

/**
 * Every rotation key of `document`'s clips outside `table` by more than `tolerance` degrees (its worst axis).
 * `rest` defaults to the document's own node rotations.
 */
export function jointLimitViolations(document: Document, table: JointLimitsTable, options: { rest?: Map<string, readonly number[]>; tolerance?: number } = {}): JointLimitViolation[] {
  const rest = options.rest ?? restRotations(document);
  const tolerance = options.tolerance ?? JOINT_LIMIT_TOLERANCE_DEGREES;
  const violations: JointLimitViolation[] = [];
  for (const animation of document.getRoot().listAnimations()) {
    for (const { joint, sampler, cubic } of rotationChannels(animation)) {
      const limit = table.joints[joint], restRotation = rest.get(joint);
      if (!limit || !restRotation) continue;
      const times = sampler.getInput()!.getArray()!, output = sampler.getOutput()!;
      for (let key = 0; key < times.length; key += 1) {
        const excess = limitExcess(restRotation, output.getElement(cubic ? key * 3 + 1 : key, [0, 0, 0, 0]), limit);
        const axis = AXES.reduce((worst, each) => (excess[each] > excess[worst] ? each : worst), "x" as Axis);
        if (excess[axis] > tolerance) {
          violations.push({ clip: animation.getName(), joint, frame: key, timeSeconds: Math.round(times[key]! * 1e4) / 1e4, axis, degrees: Math.round(excess.angles[axis] * 10) / 10, limit: limit[axis], excessDegrees: Math.round(excess[axis] * 10) / 10 });
        }
      }
    }
  }
  return violations;
}

/** The rest rotation of every node of a document, by name. */
export function restRotations(document: Document): Map<string, Quat> {
  return new Map(document.getRoot().listNodes().map((node) => [node.getName(), node.getRotation() as Quat]));
}

/** One line per violation: `<clip> frame <n> (<t> s): <joint> <axis> <deg>° outside [min, max]`. */
export function formatViolation(violation: JointLimitViolation): string {
  return `${violation.clip} frame ${violation.frame} (${violation.timeSeconds} s): ${violation.joint} ${violation.axis} ${violation.degrees}° outside [${violation.limit.join(", ")}]`;
}
