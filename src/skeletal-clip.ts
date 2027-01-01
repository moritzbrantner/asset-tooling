// A skeleton's clips as dense arrays: read from glTF, posed (forward kinematics), solved (a leg or an arm onto a point)
// and written back. The animation kits measure, retarget and bake with it (docs/humanoid-animations.md); nothing in it
// knows a humanoid. Units are the document's; quaternions are [x, y, z, w].
import type { Accessor, Animation, Document, Node } from "@gltf-transform/core";

export type V3 = [number, number, number];
export type Q4 = [number, number, number, number];

export const add = (a: readonly number[], b: readonly number[]): V3 => [a[0]! + b[0]!, a[1]! + b[1]!, a[2]! + b[2]!];
export const sub = (a: readonly number[], b: readonly number[]): V3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
export const scale = (a: readonly number[], k: number): V3 => [a[0]! * k, a[1]! * k, a[2]! * k];
export const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
export const cross = (a: readonly number[], b: readonly number[]): V3 => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
export const length = (a: readonly number[]) => Math.sqrt(dot(a, a));
export const unit = (a: readonly number[]): V3 => { const n = length(a) || 1; return [a[0]! / n, a[1]! / n, a[2]! / n]; };
export const lerp = (a: readonly number[], b: readonly number[], f: number): V3 => [a[0]! + (b[0]! - a[0]!) * f, a[1]! + (b[1]! - a[1]!) * f, a[2]! + (b[2]! - a[2]!) * f];
export const qmul = (a: readonly number[], b: readonly number[]): Q4 => [
  a[3]! * b[0]! + a[0]! * b[3]! + a[1]! * b[2]! - a[2]! * b[1]!, a[3]! * b[1]! - a[0]! * b[2]! + a[1]! * b[3]! + a[2]! * b[0]!,
  a[3]! * b[2]! + a[0]! * b[1]! - a[1]! * b[0]! + a[2]! * b[3]!, a[3]! * b[3]! - a[0]! * b[0]! - a[1]! * b[1]! - a[2]! * b[2]!,
];
export const qinv = (q: readonly number[]): Q4 => [-q[0]!, -q[1]!, -q[2]!, q[3]!];
export const qunit = (q: readonly number[]): Q4 => { const n = Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!) || 1; return [q[0]! / n, q[1]! / n, q[2]! / n, q[3]! / n]; };
export const rotate = (q: readonly number[], v: readonly number[]): V3 => {
  const t = scale(cross(q, v), 2);
  return add(add(v, scale(t, q[3]!)), cross(q, t));
};
export const axisAngle = (axis: readonly number[], radians: number): Q4 => { const u = unit(axis), s = Math.sin(radians / 2); return [u[0] * s, u[1] * s, u[2] * s, Math.cos(radians / 2)]; };
/** The shortest turn from direction `a` to direction `b`. */
export const turnBetween = (a: readonly number[], b: readonly number[]): Q4 => {
  const u = unit(a), v = unit(b), d = dot(u, v);
  if (d < -0.999999) return axisAngle(Math.abs(u[0]) < 0.9 ? cross(u, [1, 0, 0]) : cross(u, [0, 1, 0]), Math.PI);
  return qunit([...cross(u, v), 1 + d]);
};
export const nlerp = (a: readonly number[], b: readonly number[], f: number): Q4 => {
  const s = a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]! < 0 ? -1 : 1;
  return qunit([0, 1, 2, 3].map((k) => a[k]! * (1 - f) + s * b[k]! * f));
};
/** Degrees between two rotations. */
export const angleBetween = (a: readonly number[], b: readonly number[]) =>
  2 * Math.acos(Math.min(1, Math.abs(a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]!))) * 180 / Math.PI;

/** A skeleton at rest: its nodes, parents before children. */
export type Rig = { names: string[]; parent: number[]; translation: V3[]; rotation: Q4[]; index: ReadonlyMap<string, number> };

/** The nodes of `document` named in `joints` (every node above and below `root` when absent), parents first. */
export function rigOf(document: Document, root = "root"): Rig {
  const start = document.getRoot().listNodes().find((node) => node.getName() === root);
  if (!start) throw new Error(`the document has no '${root}' joint`);
  const rig: Rig = { names: [], parent: [], translation: [], rotation: [], index: new Map() };
  const visit = (node: Node, parent: number) => {
    const at = rig.names.length;
    (rig.index as Map<string, number>).set(node.getName(), at);
    rig.names.push(node.getName()); rig.parent.push(parent);
    rig.translation.push([...node.getTranslation()] as V3); rig.rotation.push([...node.getRotation()] as Q4);
    for (const child of node.listChildren()) visit(child, at);
  };
  visit(start, -1);
  return rig;
}
export const jointIndex = (rig: Rig, name: string): number => {
  const at = rig.index.get(name);
  if (at === undefined) throw new Error(`the rig has no joint '${name}'`);
  return at;
};

/** One pose: a local rotation and translation per joint of the rig. */
export type Pose = { r: Q4[]; t: V3[] };
export type World = { r: Q4[]; p: V3[] };
/** A clip sampled at `rate`: `poses[k]` is k / rate seconds in. `turns` and `moves` name the joints it keys. */
export type DenseClip = { name: string; rate: number; poses: Pose[]; turns: ReadonlySet<number>; moves: ReadonlySet<number> };
export const clipSeconds = (clip: DenseClip) => (clip.poses.length - 1) / clip.rate;

export const restPoseOf = (rig: Rig): Pose => ({ r: rig.rotation.map((q) => [...q] as Q4), t: rig.translation.map((v) => [...v] as V3) });
export const copyPose = (pose: Pose): Pose => ({ r: pose.r.map((q) => [...q] as Q4), t: pose.t.map((v) => [...v] as V3) });

export function worldOf(rig: Rig, pose: Pose): World {
  const r: Q4[] = [], p: V3[] = [];
  for (let i = 0; i < rig.names.length; i += 1) {
    const above = rig.parent[i]!;
    if (above < 0) { r.push(pose.r[i]!); p.push(pose.t[i]!); continue; }
    r.push(qmul(r[above]!, pose.r[i]!));
    p.push(add(p[above]!, rotate(r[above]!, pose.t[i]!)));
  }
  return { r, p };
}

/** One joint's keys; `step` holds each until the next. */
export type KeyedChannel = { joint: number; kind: "rotation" | "translation"; times: readonly number[]; values: readonly (readonly number[])[]; step: boolean };

/** `animation` on `rig` at `rate`; a joint it leaves alone keeps `under`'s pose (the rest pose when absent). */
export function denseClip(rig: Rig, animation: Animation, rate = 30, under: Pose = restPoseOf(rig)): DenseClip {
  return denseChannels(rig, animation.getName(), animation.listChannels().flatMap((channel) => {
    const joint = rig.index.get(channel.getTargetNode()?.getName() ?? ""), kind = channel.getTargetPath();
    if (joint === undefined || (kind !== "rotation" && kind !== "translation")) return [];
    const sampler = channel.getSampler()!, input = sampler.getInput()!, output = sampler.getOutput()!;
    const times = Array.from({ length: input.getCount() }, (_, k) => input.getScalar(k));
    const values = times.map((_, k) => { const out: number[] = []; output.getElement(k, out); return out; });
    return [{ joint, kind, times, values, step: sampler.getInterpolation() === "STEP" }];
  }), rate, under);
}

/** `denseClip` of bare keys. */
export function denseChannels(rig: Rig, name: string, channels: readonly KeyedChannel[], rate = 30, under: Pose = restPoseOf(rig)): DenseClip {
  if (!channels.length) throw new Error(`${name} moves no joint of the rig`);
  const start = Math.min(...channels.map(({ times }) => times[0]!)), end = Math.max(...channels.map(({ times }) => times.at(-1)!));
  const frames = Math.max(1, Math.round((end - start) * rate));
  const poses: Pose[] = [];
  for (let frame = 0; frame <= frames; frame += 1) {
    const pose = copyPose(under), time = Math.min(end, start + frame / rate);
    for (const { joint, kind, times, values, step } of channels) {
      let k = 0;
      while (k < times.length - 1 && times[k + 1]! <= time + 1e-6) k += 1;
      const next = Math.min(k + 1, times.length - 1), span = times[next]! - times[k]!;
      const f = step || span <= 0 ? 0 : Math.max(0, Math.min(1, (time - times[k]!) / span));
      if (kind === "rotation") pose.r[joint] = f < 1e-6 ? qunit(values[k]!) : nlerp(values[k]!, values[next]!, f);
      else pose.t[joint] = lerp(values[k]!, values[next]!, f);
    }
    poses.push(pose);
  }
  const keyed = (kind: string) => new Set(channels.filter((channel) => channel.kind === kind).map((channel) => channel.joint));
  return { name, rate, poses, turns: keyed("rotation"), moves: keyed("translation") };
}

/**
 * Turn the two-bone chain `upper` > `lower` > `end` so `end` stands at `target` (world), bending the way it already
 * bends (or toward `pole` where it is straight) and never quite straight, and give `end` the world rotation `facing`.
 * Changes `pose`; returns how far the end stayed from the target (0 when it reaches).
 */
export function solveLimb(rig: Rig, pose: Pose, [upper, lower, end]: readonly [number, number, number], target: readonly number[], { facing, pole }: { facing?: Q4; pole?: V3 } = {}): number {
  const world = worldOf(rig, pose);
  const a = world.p[upper]!, b = world.p[lower]!, c = world.p[end]!;
  const long = length(sub(b, a)), short = length(sub(c, b));
  const reach = Math.max(Math.abs(long - short) + 1e-4, Math.min((long + short) * 0.9995, length(sub(target, a))));
  const line = unit(sub(target, a));
  // The way the joint bends now, across the line to the target.
  let bend = sub(sub(b, a), scale(line, dot(sub(b, a), line)));
  if (length(bend) < 0.02 * long && pole) bend = sub(pole, scale(line, dot(pole, line)));
  const cosine = Math.max(-1, Math.min(1, (long * long + reach * reach - short * short) / (2 * long * reach)));
  const knee = add(a, add(scale(line, long * cosine), scale(unit(bend), long * Math.sqrt(1 - cosine * cosine))));
  const turnUpper = turnBetween(sub(b, a), sub(knee, a));
  const upperWorld = qmul(turnUpper, world.r[upper]!);
  const parentWorld = (joint: number): Q4 => rig.parent[joint]! < 0 ? [0, 0, 0, 1] : worldOf(rig, pose).r[rig.parent[joint]!]!;
  pose.r[upper] = qunit(qmul(qinv(parentWorld(upper)), upperWorld));
  const lowerWorld = qmul(turnUpper, world.r[lower]!);
  const reached = add(a, scale(line, reach));
  const turned = qmul(turnBetween(rotate(qmul(lowerWorld, qinv(world.r[lower]!)), sub(c, b)), sub(reached, knee)), lowerWorld);
  pose.r[lower] = qunit(qmul(qinv(parentWorld(lower)), turned));
  pose.r[end] = qunit(qmul(qinv(parentWorld(end)), facing ?? world.r[end]!));
  return length(sub(target, reached));
}

/** The key spacings a written track may have, in frames: a clip's tracks share these few lists of times. */
const STRIDES = [1, 2, 3, 6, 12] as const;

/**
 * Write `clip` into `document` (which has the rig's nodes). Each track gets the widest of a few even key spacings whose
 * straight lines stay within `tolerance` of every frame, so a slow track is short and all of a clip's tracks share their times.
 */
export function writeClip(document: Document, rig: Rig, clip: DenseClip, { tolerance = 1e-5 }: { tolerance?: number } = {}): Animation {
  const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer(), last = clip.poses.length - 1;
  const nodes = new Map(document.getRoot().listNodes().map((node) => [node.getName(), node]));
  const animation = document.createAnimation(clip.name), inputs = new Map<number, { frames: number[]; accessor: Accessor }>();
  const spaced = (stride: number) => {
    const known = inputs.get(stride);
    if (known) return known;
    const frames = Array.from({ length: Math.ceil(last / stride) }, (_, k) => k * stride).concat(last);
    const accessor = document.createAccessor().setType("SCALAR").setArray(new Float32Array(frames.map((k) => k / clip.rate))).setBuffer(buffer);
    return inputs.set(stride, { frames, accessor }).get(stride)!;
  };
  const fits = (values: number[][], stride: number) => values.every((value, k) => {
    const from = Math.floor(k / stride) * stride, to = Math.min(last, from + stride), f = to > from ? (k - from) / (to - from) : 0;
    return value.every((v, i) => Math.abs(v - (values[from]![i]! * (1 - f) + values[to]![i]! * f)) <= tolerance);
  });
  const add = (joint: number, path: "rotation" | "translation", values: number[][]) => {
    const { frames, accessor } = spaced([last, ...[...STRIDES].reverse().filter((stride) => stride < last)].find((stride) => fits(values, stride))!);
    const output = document.createAccessor().setType(path === "rotation" ? "VEC4" : "VEC3").setArray(new Float32Array(frames.flatMap((k) => values[k]!))).setBuffer(buffer);
    const sampler = document.createAnimationSampler().setInput(accessor).setOutput(output).setInterpolation("LINEAR");
    animation.addSampler(sampler).addChannel(document.createAnimationChannel().setSampler(sampler).setTargetPath(path).setTargetNode(nodes.get(rig.names[joint]!)!));
  };
  for (const joint of [...clip.moves].sort((a, b) => a - b)) add(joint, "translation", clip.poses.map((pose) => pose.t[joint]!));
  for (const joint of [...clip.turns].sort((a, b) => a - b)) {
    const values = clip.poses.map((pose) => [...pose.r[joint]!]);
    for (let k = 1; k < values.length; k += 1) if (values[k]!.reduce((sum, v, i) => sum + v * values[k - 1]![i]!, 0) < 0) values[k] = values[k]!.map((v) => -v);
    add(joint, "rotation", values);
  }
  return animation;
}
