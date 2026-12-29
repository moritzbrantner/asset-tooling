// Where a clip's feet stand, how fast the ground goes by under them, and holding them there (docs/humanoid-animations.md
// #feet). The animation kit measures every clip with it, states only what it measured, and refuses a travelling loop whose
// planted feet slide. A two-legged rig is described by `Leg`s, so a figure with other joint names or no toes works too.
import {
  add, angleBetween, copyPose, dot, jointIndex, length, lerp, nlerp, qinv, qmul, qunit, restPoseOf, rotate, scale, solveLimb, sub, worldOf,
  type DenseClip, type Pose, type Rig, type V3, type World,
} from "./skeletal-clip.js";

/** One leg's joints. `ball` is absent on a figure whose foot is one piece. */
export type Leg = { id: string; hip: string; knee: string; ankle: string; ball?: string };

/** How high a sole's point may be over the lowest it gets in the clip and still count as on the ground (metres). */
export const GROUND_REACH = 0.025;
/** The most a planted foot of a shipped clip may move over the ground (metres). */
export const SLIDE_LIMIT = 0.015;

type SolePoint = { leg: number; joint: number; local: V3; part: "heel" | "ball" };
/** The points of the soles: under the heel and under the ball of each foot, fixed to the joint that carries them. */
export function solePoints(rig: Rig, legs: readonly Leg[], { heelBack = 0.05, toeAhead = 0.13 }: { heelBack?: number; toeAhead?: number } = {}): SolePoint[] {
  const rest = worldOf(rig, restPoseOf(rig));
  return legs.flatMap((leg, index) => {
    const at = (name: string, x: number, z: number): SolePoint["local"] => {
      const joint = jointIndex(rig, name);
      return rotate(qinv(rest.r[joint]!), sub([x, 0, z], rest.p[joint]!));
    };
    const ankle = rest.p[jointIndex(rig, leg.ankle)]!, ball = leg.ball ? rest.p[jointIndex(rig, leg.ball)]! : [ankle[0], 0, ankle[2] + toeAhead];
    return [
      { leg: index, joint: jointIndex(rig, leg.ankle), local: at(leg.ankle, ankle[0], ankle[2] - heelBack), part: "heel" as const },
      { leg: index, joint: jointIndex(rig, leg.ball ?? leg.ankle), local: at(leg.ball ?? leg.ankle, ball[0]!, ball[2]!), part: "ball" as const },
    ];
  });
}

/** Where each sole point is in every frame. */
function trace(rig: Rig, clip: DenseClip, points: readonly SolePoint[]): V3[][] {
  const worlds = clip.poses.map((pose) => worldOf(rig, pose));
  return points.map((point) => worlds.map((world) => add(world.p[point.joint]!, rotate(world.r[point.joint]!, point.local))));
}

export type FootMeasure = {
  /** The figure's own speed over the ground (metres a second) and its direction (x, z of a unit vector), from the feet. */
  speed: number; direction: [number, number];
  /** Per leg, the spans it stands planted, in seconds; a loop's span that runs over its end ends past the clip's length. */
  contacts: Record<string, [number, number][]>;
  /** The furthest a planted foot moves over the ground, in metres. */
  slide: number;
  /** The lowest a sole point gets. */
  floor: number;
};

const horizontal = (v: readonly number[]): [number, number] => [v[0]!, v[2]!];

/** The ground's velocity under the feet: the one most samples of points on the ground agree on. */
function groundVelocity(paths: readonly V3[][], floors: readonly number[], rate: number): [number, number] {
  const samples: [number, number][] = [];
  paths.forEach((path, index) => {
    for (let k = 0; k + 1 < path.length; k += 1) {
      if (path[k]![1] > floors[index]! + GROUND_REACH || path[k + 1]![1] > floors[index]! + GROUND_REACH) continue;
      samples.push(horizontal(scale(sub(path[k + 1]!, path[k]!), rate)));
    }
  });
  if (!samples.length) return [0, 0];
  const near = (v: [number, number]) => samples.filter((s) => Math.hypot(s[0] - v[0], s[1] - v[1]) < 0.12 * Math.hypot(...v) + 0.08);
  let best = samples[0]!, votes = 0;
  // A foot that is only passing low is slow where it turns round, so a vote weighs its speed a little.
  for (const sample of samples) { const count = near(sample).length * (1 + 0.1 * Math.hypot(...sample)); if (count > votes) { votes = count; best = sample; } }
  const agreeing = near(best).sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const middle = (k: 0 | 1) => { const sorted = agreeing.map((s) => s[k]).sort((a, b) => a - b); return sorted[sorted.length >> 1]!; };
  return [middle(0), middle(1)];
}

/** How far the figure has got over the ground by frame k (x, z); a loop's frames go on past its end. */
export type Way = (frame: number) => readonly [number, number];
const steadyWay = (velocity: readonly [number, number], rate: number): Way => (k) => [velocity[0] * k / rate, velocity[1] * k / rate];

/** The frames each leg is planted while the ground goes by at `ground`: runs of [first, last], past the end over a loop's seam. */
function plantedFrames(paths: readonly V3[][], points: readonly SolePoint[], floors: readonly number[], legs: number, rate: number, gone: Way, loop: boolean): [number, number][][] {
  const count = paths[0]!.length, period = count - 1;
  return Array.from({ length: legs }, (_, leg) => {
    const down = Array.from({ length: count }, () => false);
    points.forEach((point, index) => {
      if (point.leg !== leg) return;
      const path = paths[index]!;
      for (let k = 0; k + 1 < count; k += 1) {
        if (path[k]![1] > floors[index]! + GROUND_REACH || path[k + 1]![1] > floors[index]! + GROUND_REACH) continue;
        const v = horizontal(scale(sub(path[k + 1]!, path[k]!), rate));
        const [a, b] = [gone(k), gone(k + 1)], ground = [(a[0] - b[0]) * rate, (a[1] - b[1]) * rate];
        if (Math.hypot(v[0] - ground[0]!, v[1] - ground[1]!) <= 0.25 * Math.hypot(...ground) + 0.12) { down[k] = true; down[k + 1] = true; }
      }
    });
    if (loop) down[period] = down[0]! || down[period]!, down[0] = down[period]!;
    const at = (k: number) => (loop ? down[((k % period) + period) % period]! : k >= 0 && k < count && down[k]!);
    // A frame or two lost to noise inside a stand is part of it.
    for (let k = 0; k < count; k += 1) if (!down[k] && at(k - 1) && (at(k + 1) || at(k + 2))) down[k] = true;
    if (Array.from({ length: period }, (_, k) => at(k)).every(Boolean)) return [[0, period]];
    const runs: [number, number][] = [];
    for (let k = 0; k < (loop ? period : count); k += 1) {
      if (!at(k) || at(k - 1)) continue;
      let end = k;
      while (at(end + 1) && end - k < period) end += 1;
      if (end > k) runs.push([k, end]);
    }
    return runs;
  });
}

/** Measure `clip`'s feet. `travels` says whether the figure goes anywhere: a clip that does not has the ground standing still. */
export function measureFeet(rig: Rig, clip: DenseClip, legs: readonly Leg[], { loop, travels, way }: { loop: boolean; travels: boolean; way?: Way }): FootMeasure {
  const points = solePoints(rig, legs), paths = trace(rig, clip, points);
  const lows = paths.map((path) => Math.min(...path.map((p) => p[1])));
  // A foot that never comes down (sitting on a high seat, hanging, lying) has no floor to stand on.
  const floor = Math.min(...lows), floors = lows.map((low) => (low < Math.max(floor, 0) + 0.05 ? low : -Infinity));
  const ground: [number, number] = travels ? groundVelocity(paths, floors, clip.rate) : [0, 0];
  const gone = way ?? steadyWay([-ground[0], -ground[1]], clip.rate), planted = plantedFrames(paths, points, floors, legs.length, clip.rate, gone, loop);
  const speed = Math.hypot(...ground), period = clip.poses.length - 1;
  let slide = 0;
  points.forEach((point, index) => {
    for (const [from, to] of planted[point.leg]!) {
      // The point's own stretch on the ground within the stand: the heel lifts before the ball does.
      const spots: [number, number][] = [];
      for (let k = from; k <= to; k += 1) {
        const p = paths[index]![loop ? k % period : k]!;
        if (p[1] > floors[index]! + GROUND_REACH * 0.4) continue;
        spots.push([p[0] + gone(k)[0], p[2] + gone(k)[1]]);
      }
      if (spots.length < 2) continue;
      const mean = [0, 1].map((axis) => spots.reduce((sum, s) => sum + s[axis]!, 0) / spots.length);
      slide = Math.max(slide, ...spots.map((s) => Math.hypot(s[0] - mean[0]!, s[1] - mean[1]!)));
    }
  });
  return {
    speed, direction: speed > 1e-6 ? [-ground[0] / speed + 0, -ground[1] / speed + 0] : [0, 0],
    contacts: Object.fromEntries(legs.map((leg, index) => [leg.id, planted[index]!.map(([a, b]) => [a / clip.rate, b / clip.rate] as [number, number])])),
    slide, floor,
  };
}

/** How far a loop's last pose is from its first: degrees over the joints it turns, metres over those it moves. */
export function loopGap(clip: DenseClip): { degrees: number; metres: number } {
  const first = clip.poses[0]!, last = clip.poses.at(-1)!;
  return {
    degrees: Math.max(0, ...[...clip.turns].map((joint) => angleBetween(first.r[joint]!, last.r[joint]!))),
    metres: Math.max(0, ...[...clip.moves].map((joint) => length(sub(first.t[joint]!, last.t[joint]!)))),
  };
}

const smooth = (u: number) => { const c = Math.max(0, Math.min(1, u)); return c * c * (3 - 2 * c); };

/** Close a loop whose ends nearly meet by spreading the difference over its last `seconds`. */
export function closeLoop(clip: DenseClip, seconds = 0.25): DenseClip {
  const poses = clip.poses.map(copyPose), first = poses[0]!, last = poses.length - 1, span = Math.min(last, Math.max(1, Math.round(seconds * clip.rate)));
  const end = copyPose(poses[last]!);
  for (let k = last - span; k <= last; k += 1) {
    const f = smooth((k - (last - span)) / span);
    for (const joint of clip.turns) {
      const rest = qunit(qmul(qinv(end.r[joint]!), first.r[joint]!));
      poses[k]!.r[joint] = qunit(qmul(poses[k]!.r[joint]!, nlerp([0, 0, 0, 1], rest, f)));
    }
    for (const joint of clip.moves) poses[k]!.t[joint] = add(poses[k]!.t[joint]!, scale(sub(first.t[joint]!, end.t[joint]!), f));
  }
  return { ...clip, poses };
}

export type LockOptions = {
  loop: boolean;
  /** The figure's velocity over the ground: x and z, metres a second. */
  velocity: readonly [number, number];
  /** The way it goes when that is not at one speed (a start, a stop); `velocity` is then not read. */
  way?: Way;
  /** The joint that carries the body, lowered where a leg would not reach. */
  hips: string;
  /** Bring the soles that stand to the ground at y = 0. */
  level?: boolean;
};

/**
 * Hold every planted foot where it stands on ground that goes by at the clip's speed: the ankle is moved by what the
 * sole's point on the ground is off by, the leg follows, the foot keeps its turn, and between two stands the correction
 * passes over smoothly. The hips come down where a leg would not reach.
 */
export function holdFeet(rig: Rig, clip: DenseClip, legs: readonly Leg[], { loop, velocity, way, hips, level = true }: LockOptions): DenseClip {
  const points = solePoints(rig, legs), paths = trace(rig, clip, points), rate = clip.rate;
  const count = clip.poses.length, period = count - 1, gone = way ?? steadyWay(velocity, rate);
  const lows = paths.map((path) => Math.min(...path.map((p) => p[1]))), floor = Math.min(...lows);
  const floors = lows.map((low) => (low < Math.max(floor, 0) + 0.05 ? low : -Infinity));
  const planted = plantedFrames(paths, points, floors, legs.length, rate, gone, loop);
  const wrap = (k: number) => (loop ? ((k % period) + period) % period : k);
  // Per leg and frame, how the ankle has to move.
  const moves = legs.map((_, leg) => {
    const off: (V3 | null)[] = Array.from({ length: count }, () => null);
    const heel = points.findIndex((p) => p.leg === leg && p.part === "heel"), ball = points.findIndex((p) => p.leg === leg && p.part === "ball");
    const whole = planted[leg]!.length === 1 && planted[leg]![0]![1] - planted[leg]![0]![0] >= period;
    for (const [from, to] of planted[leg]!) {
      const frames = Array.from({ length: to - from + 1 }, (_, i) => from + i);
      // A point's place on the ground, and how much it stands on it: fully when level with the clip's floor.
      const spot = (index: number, k: number): V3 => { const p = paths[index]![wrap(k)]!, at = gone(k); return [p[0] + at[0], p[1], p[2] + at[1]]; };
      const weight = (index: number, k: number) => 1 - smooth((paths[index]![wrap(k)]![1] - Math.min(lows[heel]!, lows[ball]!) - 0.004) / (GROUND_REACH + 0.01));
      const mean = (value: (k: number) => V3, w: (k: number) => number) => {
        const total = frames.reduce((sum, k) => sum + w(k), 0);
        return total < 1e-6 ? null : scale(frames.reduce((sum, k) => add(sum, scale(value(k), w(k))), [0, 0, 0] as V3), 1 / total);
      };
      const flat = (k: number) => weight(heel, k) * weight(ball, k);
      const ballAt = mean((k) => spot(ball, k), (k) => weight(ball, k)), flatFoot = mean((k) => sub(spot(heel, k), spot(ball, k)), flat);
      const heelAt = ballAt && flatFoot ? add(ballAt, flatFoot) : mean((k) => spot(heel, k), (k) => weight(heel, k));
      for (const k of frames) {
        const w = [weight(heel, k) * (heelAt ? 1 : 0), weight(ball, k) * (ballAt ? 1 : 0)], total = w[0]! + w[1]!;
        if (total < 1e-3) continue;
        const need = add(heelAt ? scale(sub(heelAt, spot(heel, k)), w[0]! / total) : [0, 0, 0], ballAt ? scale(sub(ballAt, spot(ball, k)), w[1]! / total) : [0, 0, 0]);
        need[1] = level ? -Math.min(paths[heel]![wrap(k)]![1], paths[ball]![wrap(k)]![1]) : 0;
        off[wrap(k)] = need;
      }
    }
    if (loop) off[period] = off[0]!;
    const known = off.flatMap((value, k) => (value && (!loop || k < period) ? [k] : []));
    if (!known.length) return off.map((): V3 => [0, 0, 0]);
    // Between stands: from one correction to the next over the whole swing; a long swing lets go of it halfway.
    return off.map((value, k): V3 => {
      if (value || whole) return value ?? [0, 0, 0];
      const before = [...known].reverse().find((j) => j < k) ?? (loop ? known.at(-1)! - period : undefined);
      const after = known.find((j) => j > k) ?? (loop ? known[0]! + period : undefined);
      const fade = 0.3 * rate;
      if (before === undefined) return scale(off[after!]!, 1 - smooth((after! - k) / fade));
      if (after === undefined) return scale(off[before]!, 1 - smooth((k - before) / fade));
      const from = off[wrap(before)]!, to = off[wrap(after)]!, f = smooth((k - before) / (after - before));
      const mixed = lerp(from, to, f);
      const lift = after - before > 2 * fade ? smooth(Math.min(k - before, after - k) / fade) : 0;
      return scale(mixed, 1 - lift);
    });
  });
  const joints = legs.map((leg) => [jointIndex(rig, leg.hip), jointIndex(rig, leg.knee), jointIndex(rig, leg.ankle)] as const);
  const hip = jointIndex(rig, hips), above = rig.parent[hip]!;
  const poses: Pose[] = clip.poses.map(copyPose);
  const worlds: World[] = poses.map((pose) => worldOf(rig, pose));
  const targets = worlds.map((world, k) => joints.map(([, , ankle], leg) => add(world.p[ankle]!, moves[leg]![k]!)));
  // How far the hips must come down in each frame, spread over the frames beside it so the body does not twitch.
  const need = worlds.map((world, k) => Math.max(0, ...joints.map(([upper, lower, ankle], leg) => {
    const reach = 0.998 * (length(sub(world.p[lower]!, world.p[upper]!)) + length(sub(world.p[ankle]!, world.p[lower]!)));
    const line = sub(world.p[upper]!, targets[k]![leg]!), aside = Math.hypot(line[0], line[2]);
    const was = length(sub(world.p[upper]!, world.p[ankle]!));
    return aside >= reach || was > reach && dot(moves[leg]![k]!, moves[leg]![k]!) < 1e-8 ? 0 : line[1] - Math.sqrt(reach * reach - aside * aside);
  })));
  const wide = Math.max(2, Math.round(0.1 * rate));
  const drop = need.map((_, k) => {
    let most = 0;
    for (let j = -wide; j <= wide; j += 1) {
      const at = loop ? wrap(k + j) : Math.max(0, Math.min(count - 1, k + j));
      most = Math.max(most, need[at]! * (1 - smooth(Math.abs(j) / (wide + 1))));
    }
    return most;
  });
  poses.forEach((pose, k) => {
    if (moves.every((move) => length(move[k]!) < 1e-6) && drop[k]! < 1e-6) return;
    if (drop[k]! > 1e-6) {
      const turn = above < 0 ? [0, 0, 0, 1] : worlds[k]!.r[above]!;
      pose.t[hip] = add(pose.t[hip]!, rotate(qinv(turn), [0, -drop[k]!, 0]));
    }
    joints.forEach((chain, leg) => solveLimb(rig, pose, chain, targets[k]![leg]!, { facing: worlds[k]!.r[chain[2]]! }));
  });
  return { ...clip, poses, turns: new Set([...clip.turns, ...joints.flat()]), moves: new Set([...clip.moves, ...(drop.some((d) => d > 1e-6) ? [hip] : [])]) };
}

/** A travelling loop starting where its first leg comes down, so every gait of a set is in the same phase at its start. */
export function fromFootfall(rig: Rig, clip: DenseClip, legs: readonly Leg[]): DenseClip {
  const at = measureFeet(rig, clip, legs, { loop: true, travels: true }).contacts[legs[0]!.id]![0]?.[0] ?? 0, period = clip.poses.length - 1, first = Math.round(at * clip.rate) % period;
  return first ? { ...clip, poses: Array.from({ length: period + 1 }, (_, k) => copyPose(clip.poses[(first + k) % period]!)) } : clip;
}
