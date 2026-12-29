// Puts an everyday clip together from recorded and library motion (docs/humanoid-animations.md#recorded-motion): a base that
// carries the legs, layers of other motion on some joints, hands brought to what they work on, and an end that meets the
// standing pose or itself. The clips are data (src/everyday-clips.ts); nothing here knows one of them.
import {
  add, axisAngle, clipSeconds, copyPose, cross, dot, jointIndex, length, lerp, nlerp, qinv, qmul, qunit, rotate, scale, solveLimb, sub, unit, worldOf,
  type DenseClip, type Pose, type Q4, type Rig, type V3,
} from "./skeletal-clip.js";
import { HUMANOID_HIPS, HUMANOID_LEGS } from "./humanoid-retarget.js";
import { bestLoop, mirrored, mixPoses, part, placeFigure, takeOn, unlikeness, type readTake } from "./motion-capture.js";

type Side = "l" | "r";
/** A stretch of a take (`subject_trial`) or of a clip the kit already has, in seconds. */
export type Motion = { take: string; from?: number; to?: number; mirror?: boolean } | { clip: string; from?: number; to?: number; mirror?: boolean };
export type JointSet = "upper" | "spine" | "head" | "arms" | "arm.l" | "arm.r" | "legs";
/** Where a palm is and how the hand is held: round a shaft (`shaft` runs to the thumb's side) or open (`fingers`, `palm`). */
export type HandPose = { at: V3 } & ({ shaft: V3; back: V3 } | { fingers: V3; palm: V3 });
export type HandTrack = {
  /** `chest` carries the hand with the upper body from where it stands at the start; `world` leaves it where it is told. */
  on?: "chest" | "world";
  /** Keys as shares of the clip. */
  keys: readonly (readonly [number, HandPose])[];
  /** Spans of the clip the hand is brought there in, with half a second's ease; the whole clip when absent. */
  during?: readonly (readonly [number, number])[];
};
export type EverydayClip = {
  /** What the person does, in a few words. */
  what: string;
  base: Motion;
  /** Close the base into a loop of this many seconds, at least and at most: one stride of a gait, or one round of the work. */
  loop?: readonly [number, number];
  /** Repeat a base that is a loop already until it is this long. */
  seconds?: number;
  /** Play the base this many times as fast. */
  pace?: number;
  /**
   * `own`: the feet where the recording had them. `plant`: each flat on the ground where it stood on average, for work done on the
   * spot. `stand`: both on the standing pose's places, for a clip that starts and ends in it.
   */
  feet?: "own" | "plant" | "stand";
  /** Meet the standing pose at the start, at the end or both, over this many seconds each (0 leaves an end alone). */
  meet?: readonly [number, number];
  layers?: readonly { of: Motion; joints: JointSet; weight?: number; at?: number; ease?: number; loop?: readonly [number, number]; fit?: boolean }[];
  hands?: Partial<Record<Side, HandTrack>>;
  /** Fingers as a clip of the `grips` family has them. */
  grips?: Partial<Record<Side, string>>;
  /** Both fists on one shaft: the recorded hands are only near where it would be. `lead` keeps its place, the other stands `apart` metres on. */
  haft?: { lead: Side; apart: number };
  /** Turns of the trunk and of the head on top of the motion, in degrees: ahead, to the left, onto the left shoulder. Keys as shares of the clip. */
  trunk?: readonly (readonly [number, V3])[]; look?: readonly (readonly [number, V3])[];
  /** Moves of the hips, in metres; the feet stay. */
  hips?: readonly (readonly [number, V3])[];
  /** Keep only the trunk, head and arms, to be played over any legs. */
  part?: boolean;
  /** Run into a gait at the end, or out of one at the start, in its stride: the gait's phase is chosen to fit. */
  joins?: { from?: string; to?: string };
  /** Goes somewhere without being a loop: the way is kept beside the clip. */
  goes?: boolean;
  /** For the catalogue. */
  notes?: Record<string, unknown>;
};
export type Composed = {
  clip: DenseClip; loop: boolean; path?: [number, number][];
  /** Where in the gait it joins the clip leaves off or takes up, in seconds. */
  joins?: { from?: { clip: string; at: number }; to?: { clip: string; at: number } };
};

const FINGERS = ["index", "middle", "ring", "pinky", "thumb"].flatMap((finger) => ["01", "02", "03"].map((k) => `${finger}_${k}`));
const ARM = (s: Side) => [`clavicle_${s}`, `upperarm_${s}`, `lowerarm_${s}`, `hand_${s}`, ...FINGERS.map((finger) => `${finger}_${s}`)];
const SPINE = ["spine_01", "spine_02", "spine_03"], HEAD = ["neck_01", "Head"], LEGS = [HUMANOID_HIPS, ...HUMANOID_LEGS.flatMap((leg) => [leg.hip, leg.knee, leg.ankle, leg.ball!])];
const JOINTS: Readonly<Record<JointSet, readonly string[]>> = {
  spine: SPINE, head: HEAD, "arm.l": ARM("l"), "arm.r": ARM("r"), arms: [...ARM("l"), ...ARM("r")], upper: [...SPINE, ...HEAD, ...ARM("l"), ...ARM("r")], legs: LEGS,
};
const smooth = (u: number) => { const c = Math.max(0, Math.min(1, u)); return c * c * (3 - 2 * c); };

/** `clip` played over `seconds`, sampled anew. */
export function stretched(clip: DenseClip, seconds: number): DenseClip {
  const count = Math.max(2, Math.round(seconds * clip.rate)), last = clip.poses.length - 1;
  return { ...clip, poses: Array.from({ length: count + 1 }, (_, k) => {
    const x = k / count * last, a = Math.min(last, Math.floor(x));
    return x - a < 1e-6 ? copyPose(clip.poses[a]!) : mixPoses(clip.poses[a]!, clip.poses[Math.min(last, a + 1)]!, x - a);
  }) };
}
const repeated = (clip: DenseClip, seconds: number): DenseClip => {
  const times = Math.max(1, Math.round(seconds / clipSeconds(clip)));
  return { ...clip, poses: [clip.poses[0]!, ...Array.from({ length: times }, () => clip.poses.slice(1)).flat()].map(copyPose) };
};

/** Values at shares of a clip, run through smoothly (a curve that keeps its keys and does not overshoot a hold). */
export function through(keys: readonly (readonly [number, V3])[], u: number, loop: boolean): V3 {
  if (keys.length === 1) return keys[0]![1];
  const n = keys.length, at = (k: number): readonly [number, V3] => (loop ? [keys[((k % n) + n) % n]![0] + Math.floor(k / n), keys[((k % n) + n) % n]![1]] : keys[Math.max(0, Math.min(n - 1, k))]!);
  let k = loop ? -1 : 0;
  while ((loop ? k < n : k < n - 2) && at(k + 1)[0] <= u) k += 1;
  const [t0, p0] = at(k), [t1, p1] = at(k + 1), span = t1 - t0, f = span > 0 ? Math.max(0, Math.min(1, (u - t0) / span)) : 0;
  const slope = (i: number, axis: number) => {
    const [ta, a] = at(i - 1), [tb, b] = at(i), [tc, c] = at(i + 1);
    if (tb - ta <= 0 || tc - tb <= 0) return 0;
    const before = (b[axis]! - a[axis]!) / (tb - ta), after = (c[axis]! - b[axis]!) / (tc - tb);
    return before * after <= 0 ? 0 : 2 * before * after / (before + after);
  };
  const f2 = f * f, f3 = f2 * f;
  return [0, 1, 2].map((axis) => (2 * f3 - 3 * f2 + 1) * p0[axis]! + (f3 - 2 * f2 + f) * span * slope(k, axis) + (3 * f2 - 2 * f3) * p1[axis]! + (f3 - f2) * span * slope(k + 1, axis)) as V3;
}

/** The rotation whose Y is along `y` and whose Z is as near `z` as it can be. */
function frame(y: V3, z: V3): Q4 {
  const b = unit(y), c = unit(sub(z, scale(b, dot(z, b)))), a = cross(b, c);
  // From the axes: turn Y onto b, then about b until Z meets c.
  const first = ((): Q4 => { const d = b[1]; if (d < -0.999999) return [1, 0, 0, 0]; const w = cross([0, 1, 0], b); return qunit([...w, 1 + d]); })();
  const now = rotate(first, [0, 0, 1]), angle = Math.atan2(dot(cross(now, c), b), dot(now, c));
  void a;
  return qunit(qmul(axisAngle(b, angle), first));
}

export type Composer = {
  rig: Rig; takes: ReadonlyMap<string, ReturnType<typeof readTake>>; clip: (name: string) => DenseClip;
  /** The speed of a gait among those clips, in metres a second. */
  speed: (name: string) => number;
  /** The pose standing clips start and end in. */
  stand: Pose;
  /** `hand_l.weapon` and `hand_r.weapon` of the figure: the grip a shaft runs through, in the hand's own frame. */
  grips: Record<Side, { translation: V3; rotation: Q4 }>;
};

/** The hand's place and turn in the world for a palm at `pose`. */
function handAt({ grips }: Composer, side: Side, pose: HandPose): { wrist: V3; turn: Q4 } {
  // The grip's Y runs to the thumb's side and its Z out of the back of the hand.
  let thumb: V3, back: V3;
  if ("shaft" in pose) { thumb = pose.shaft; back = pose.back; } else { back = scale(pose.palm, -1); thumb = scale(cross(pose.fingers, pose.palm), side === "r" ? 1 : -1); }
  const turn = qunit(qmul(frame(thumb, back), qinv(grips[side].rotation)));
  return { wrist: sub(pose.at, rotate(turn, grips[side].translation)), turn };
}

function motionOn(composer: Composer, motion: Motion, sway?: number): { clip: DenseClip; path?: [number, number][] } {
  if ("take" in motion) {
    const take = composer.takes.get(motion.take);
    if (!take) throw new Error(`the take ${motion.take} is not among the recordings`);
    return takeOn(composer.rig, take, { ...(motion.from === undefined ? {} : { from: motion.from }), ...(motion.to === undefined ? {} : { to: motion.to }), ...(motion.mirror ? { mirror: true } : {}), ...(sway === undefined ? {} : { sway }) });
  }
  const own = part(composer.clip(motion.clip), motion.from ?? 0, motion.to ?? Infinity);
  return { clip: motion.mirror ? mirrored(composer.rig, own) : own };
}

/** Bring both feet onto the standing pose's places, or flat onto their own, the hips over them as they were over the recording's. */
function onFeet({ rig, stand }: Composer, clip: DenseClip, own: boolean): DenseClip {
  const legs = HUMANOID_LEGS.map((leg) => [leg.hip, leg.knee, leg.ankle].map((name) => jointIndex(rig, name)) as [number, number, number]), balls = HUMANOID_LEGS.map((leg) => jointIndex(rig, leg.ball!));
  const home = worldOf(rig, stand), worlds = clip.poses.map((pose) => worldOf(rig, pose)), middle = (points: V3[]) => scale(points.reduce(add, [0, 0, 0] as V3), 1 / points.length);
  const homes = legs.map(([, , ankle]) => {
    if (!own) return { at: home.p[ankle]!, turn: home.r[ankle]! };
    // Its own place, as high as a flat foot's ankle, turned out as it was on average.
    const at = middle(worlds.map((world) => world.p[ankle]!)), ahead = (q: Q4) => rotate(qmul(q, qinv(home.r[ankle]!)), [0, 0, 1]), out = worlds.map((world) => ahead(world.r[ankle]!)).reduce(add);
    return { at: [at[0], home.p[ankle]![1], at[2]] as V3, turn: qunit(qmul(axisAngle([0, 1, 0], Math.atan2(out[0], out[2])), home.r[ankle]!)) };
  });
  const shift = own ? [0, 0, 0] as V3 : sub(middle(homes.map(({ at }) => at)), middle(worlds.flatMap((world) => legs.map(([, , ankle]) => world.p[ankle]!))));
  return { ...clip, poses: clip.poses.map((pose) => {
    const out = placeFigure(rig, pose, 0, [shift[0], 0, shift[2]]);
    legs.forEach((leg, side) => { solveLimb(rig, out, leg, homes[side]!.at, { facing: homes[side]!.turn, pole: [0, 0, 1] }); out.r[balls[side]!] = [...stand.r[balls[side]!]!] as Q4; });
    return out;
  }) };
}

export function compose(composer: Composer, name: string, spec: EverydayClip): Composed {
  const { rig, stand } = composer, J = (joint: string) => jointIndex(rig, joint);
  let { clip, path } = motionOn(composer, spec.base), looped = "clip" in spec.base && spec.base.clip.endsWith("_Loop") && spec.base.from === undefined;
  if (spec.loop) {
    const found = bestLoop(rig, clip, spec.loop);
    clip = found.clip; path = path?.slice(found.first, found.last + 1); looped = true;
  }
  if (spec.seconds !== undefined) clip = looped ? repeated(clip, spec.seconds) : stretched(clip, spec.seconds);
  if (spec.pace) clip = stretched(clip, clipSeconds(clip) / spec.pace);
  // A recording without fingers has the standing pose's.
  if ("take" in spec.base) for (const pose of clip.poses) for (const s of ["l", "r"] as const) for (const finger of FINGERS) pose.r[J(`${finger}_${s}`)] = [...stand.r[J(`${finger}_${s}`)]!] as Q4;
  if (spec.feet === "stand" || spec.feet === "plant") clip = onFeet(composer, clip, spec.feet === "plant");

  for (const { of, joints, weight = 1, at = 0, ease = 0.4, loop, fit } of spec.layers ?? []) {
    let over = motionOn(composer, of).clip;
    if (loop) over = bestLoop(rig, over, loop).clip;
    const around = loop !== undefined || ("clip" in of && of.clip.endsWith("_Loop") && of.from === undefined);
    if (fit || around) over = stretched(over, around && !fit ? clipSeconds(clip) / Math.max(1, Math.round(clipSeconds(clip) / clipSeconds(over))) : clipSeconds(clip) - at);
    const start = Math.round(at * clip.rate), wide = Math.max(1, ease * clip.rate), last = over.poses.length - 1;
    clip = { ...clip, poses: clip.poses.map((pose, k) => {
      const local = around ? (k - start + 100 * last) % last : k - start;
      const w = weight * (around ? 1 : smooth(local / wide) * smooth((last - local) / wide));
      if (w <= 0 || local < 0 || local > last) return pose;
      const out = copyPose(pose);
      for (const joint of JOINTS[joints]) if (over.turns.has(J(joint))) out.r[J(joint)] = nlerp(pose.r[J(joint)]!, over.poses[local]!.r[J(joint)]!, w);
      return out;
    }) };
  }
  // Turns and moves on top of the motion.
  const share = (k: number) => k / (clip.poses.length - 1), turned = (pose: Pose, joints: readonly (readonly [string, number])[], [ahead, left, over]: V3) => {
    for (const [joint, part] of joints) {
      const world = worldOf(rig, pose), j = J(joint), deg = part * Math.PI / 180;
      const turn = qmul(axisAngle([0, 1, 0], left * deg), qmul(axisAngle([1, 0, 0], ahead * deg), axisAngle([0, 0, 1], -over * deg)));
      pose.r[j] = qunit(qmul(qinv(world.r[rig.parent[j]!]!), qmul(turn, world.r[j]!)));
    }
  };
  if (spec.hips) {
    const legs = HUMANOID_LEGS.map((leg) => [leg.hip, leg.knee, leg.ankle].map((joint) => J(joint)) as [number, number, number]);
    clip = { ...clip, poses: clip.poses.map((pose, k) => {
      const world = worldOf(rig, pose), out = placeFigure(rig, pose, 0, through(spec.hips!, share(k), looped));
      for (const leg of legs) solveLimb(rig, out, leg, world.p[leg[2]]!, { facing: world.r[leg[2]]!, pole: [0, 0, 1] });
      return out;
    }) };
  }
  if (spec.trunk) clip.poses.forEach((pose, k) => turned(pose, SPINE.map((joint) => [joint, 1 / 3] as const), through(spec.trunk!, share(k), looped)));
  if (spec.look) clip.poses.forEach((pose, k) => turned(pose, [["neck_01", 0.4], ["Head", 0.6]], through(spec.look!, share(k), looped)));

  const joins: NonNullable<Composed["joins"]> = {};
  for (const end of ["from", "to"] as const) {
    const gait = spec.joins?.[end];
    if (!gait) continue;
    const stride = composer.clip(gait), last = stride.poses.length - 1, count = clip.poses.length - 1, wide = Math.min(count, Math.round(0.35 * clip.rate)), at = end === "to" ? count : 0;
    const near = Math.min(3, count), cost = (phase: number) => [0, near].reduce((sum, d) => sum + unlikeness(rig, clip.poses[end === "to" ? at - d : at + d]!, stride.poses[(phase + (end === "to" ? -d : d) + last) % last]!), 0);
    const phase = Array.from({ length: last }, (_, k) => k).reduce((best, k) => (cost(k) < cost(best) ? k : best), 0);
    joins[end] = { clip: gait, at: phase / clip.rate };
    clip = { ...clip, poses: clip.poses.map((pose, k) => {
      const from = end === "to" ? count - k : k;
      return from >= wide ? pose : mixPoses(stride.poses[(phase + (end === "to" ? -from : from) + 10 * last) % last]!, pose, smooth(from / wide));
    }) };
    // The way ends, or begins, at the gait's own speed.
    const pace = composer.speed(gait), edge = path!, n = Math.min(8, count), now = Math.hypot(edge[at === 0 ? n : count]![0] - edge[at === 0 ? 0 : count - n]![0], edge[at === 0 ? n : count]![1] - edge[at === 0 ? 0 : count - n]![1]) * clip.rate / n;
    path = edge.map(([x, z]) => [x * pace / now, z * pace / now]);
  }

  if (spec.meet) {
    const [before, after] = spec.meet, count = clip.poses.length - 1;
    clip = { ...clip, poses: clip.poses.map((pose, k) => {
      const w = Math.min(before ? smooth(k / (before * clip.rate)) : 1, after ? smooth((count - k) / (after * clip.rate)) : 1);
      return w >= 1 ? pose : mixPoses(stand, pose, w);
    }) };
  }

  if (spec.haft) {
    // The line through both palms, eased over a few frames; each hand is turned as little as it takes to lie on it.
    const { lead, apart } = spec.haft, other: Side = lead === "l" ? "r" : "l", worlds = clip.poses.map((pose) => worldOf(rig, pose)), n = clip.poses.length - 1;
    const palm = (world: (typeof worlds)[number], s: Side) => add(world.p[J(`hand_${s}`)]!, rotate(world.r[J(`hand_${s}`)]!, composer.grips[s].translation));
    const lines = worlds.map((world) => unit(sub(palm(world, other), palm(world, lead)))), wide = 3;
    const along = lines.map((_, k) => unit(Array.from({ length: 2 * wide + 1 }, (_, i) => lines[looped ? (k + i - wide + n) % n : Math.max(0, Math.min(n, k + i - wide))]!).reduce(add)));
    const axes = (world: (typeof worlds)[number], s: Side) => { const q = qmul(world.r[J(`hand_${s}`)]!, composer.grips[s].rotation); return { thumb: rotate(q, [0, 1, 0]), back: rotate(q, [0, 0, 1]) }; };
    // Which way round each hand holds it is the same all through: the way its thumb mostly pointed.
    const way = (s: Side) => (worlds.reduce((sum, world, k) => sum + dot(axes(world, s).thumb, along[k]!), 0) >= 0 ? 1 : -1), ways = { l: way("l"), r: way("r") };
    clip.poses.forEach((pose, k) => {
      const at = palm(worlds[k]!, lead);
      for (const s of [lead, other]) {
        const arm = [J(`upperarm_${s}`), J(`lowerarm_${s}`), J(`hand_${s}`)] as [number, number, number], { back } = axes(worlds[k]!, s);
        const { wrist, turn } = handAt(composer, s, { at: s === lead ? at : add(at, scale(along[k]!, apart)), shaft: scale(along[k]!, ways[s]), back });
        solveLimb(rig, pose, arm, wrist, { facing: turn, pole: [s === "l" ? 0.5 : -0.5, -0.6, -0.6] });
      }
    });
  }

  const count = clip.poses.length - 1, chest = J("spine_03"), first = worldOf(rig, clip.poses[0]!), turns = new Set(clip.turns);
  for (const s of ["l", "r"] as const) {
    const track = spec.hands?.[s], arm = [J(`upperarm_${s}`), J(`lowerarm_${s}`), J(`hand_${s}`)] as [number, number, number];
    if (track) {
      const each = track.keys.map(([u, pose]) => [u, handAt(composer, s, pose)] as const), places = each.map(([u, { wrist }]) => [u, wrist] as const);
      clip.poses.forEach((pose, k) => {
        const u = k / count, seconds = k / clip.rate;
        const w = track.during ? Math.max(0, ...track.during.map(([a, b]) => Math.min(smooth((seconds - a) / 0.5 + 0.5), smooth((b - seconds) / 0.5 + 0.5)))) : 1;
        if (w <= 0) return;
        const world = worldOf(rig, pose);
        let wrist = through(places, u, looped);
        // The turn goes from key to key, eased.
        let i = each.findLastIndex(([t]) => t <= u);
        const a = i < 0 ? (looped ? each.at(-1)! : each[0]!) : each[i]!, b = each[i + 1] ?? (looped ? each[0]! : a);
        const from = i < 0 ? a[0] - 1 : a[0], to = i + 1 < each.length ? b[0] : b[0] + 1;
        let turn = each.length === 1 ? a[1].turn : nlerp(a[1].turn, b[1].turn, smooth((u - from) / Math.max(1e-6, to - from)));
        if (track.on !== "world") {
          const carry = qmul(world.r[chest]!, qinv(first.r[chest]!));
          wrist = add(world.p[chest]!, rotate(carry, sub(wrist, first.p[chest]!)));
          turn = qmul(carry, turn);
        }
        if (w < 1) { wrist = lerp(world.p[arm[2]]!, wrist, w); turn = nlerp(world.r[arm[2]]!, turn, w); }
        // The shoulder follows a hand the arm cannot reach.
        const clavicle = J(`clavicle_${s}`), long = length(sub(world.p[arm[1]]!, world.p[arm[0]]!)) + length(sub(world.p[arm[2]]!, world.p[arm[1]]!));
        const short = length(sub(wrist, world.p[arm[0]]!)) - long * 0.97;
        if (short > 0) {
          const root = world.p[clavicle]!, reach = sub(world.p[arm[0]]!, root), axis = cross(reach, sub(wrist, root));
          if (length(axis) > 1e-6) pose.r[clavicle] = qunit(qmul(qinv(world.r[rig.parent[clavicle]!]!), qmul(axisAngle(axis, Math.min(0.45, short / length(reach))), world.r[clavicle]!)));
        }
        solveLimb(rig, pose, arm, wrist, { facing: qunit(turn), pole: [s === "l" ? 0.5 : -0.5, -0.6, -0.6] });
      });
    }
    const grip = spec.grips?.[s];
    if (grip) { const held = composer.clip(grip).poses[0]!; for (const pose of clip.poses) for (const finger of FINGERS) pose.r[J(`${finger}_${s}`)] = [...held.r[J(`${finger}_${s}`)]!] as Q4; }
    for (const joint of ARM(s)) turns.add(J(joint));
  }

  for (const joint of spec.part ? [] : JOINTS.legs) turns.add(J(joint));
  for (const joint of [...SPINE, ...HEAD]) turns.add(J(joint));
  if (spec.part) for (const joint of [...turns]) if (!JOINTS.upper.includes(rig.names[joint]!)) turns.delete(joint);
  return { clip: { ...clip, name, turns, moves: new Set(spec.part ? [] : [J(HUMANOID_HIPS)]) }, loop: looped, ...(spec.goes && path ? { path } : {}), ...(spec.joins ? { joins } : {}) };
}
