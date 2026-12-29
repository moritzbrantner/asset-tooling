// Recorded motion for the animation kit (docs/humanoid-animations.md#recorded-motion): takes of the CMU motion capture
// database in Bruce Hahne's BVH conversion, read onto the shared humanoid. A take is a person on a floor; what comes out is
// that motion on the kit's skeleton, facing +Z, with the way they went kept apart from the pose.
import { HUMANOID_HIPS, HUMANOID_LEGS, retargetClip } from "./humanoid-retarget.js";
import {
  add, angleBetween, axisAngle, copyPose, jointIndex, length, nlerp, qinv, qmul, qunit, restPoseOf, rotate, scale, sub, worldOf,
  type DenseClip, type Pose, type Q4, type Rig, type V3,
} from "./skeletal-clip.js";

/** The database's joint for each shared one. It recorded no fingers. */
const CMU_JOINTS: Readonly<Record<string, string>> = {
  Hips: "pelvis", LowerBack: "spine_01", Spine: "spine_02", Spine1: "spine_03", Neck: "neck_01", Head: "Head",
  ...Object.fromEntries((["Left", "Right"] as const).flatMap((side) => Object.entries({
    Shoulder: "clavicle", Arm: "upperarm", ForeArm: "lowerarm", Hand: "hand", UpLeg: "thigh", Leg: "calf", Foot: "foot", ToeBase: "ball",
  }).map(([from, to]) => [side + from, `${to}_${side === "Left" ? "l" : "r"}`]))),
};
/** The database's length unit in metres. */
const CMU_UNIT = 0.0254 / 0.45;
const RATE = 30;

/** A take on its own skeleton, at 30 frames a second. Its first recorded frame is the T-pose the conversion adds: the rest. */
export function readTake(name: string, text: string): { rig: Rig; clip: DenseClip } {
  const lines = text.replaceAll("\r", "").split("\n");
  const joints: { name: string; parent: number; offset: V3; channels: string[] }[] = [], open: number[] = [];
  let at = 0, last = -1;
  for (; at < lines.length; at += 1) {
    const words = lines[at]!.trim().split(/\s+/), [word] = words;
    if (word === "MOTION") break;
    if (word === "ROOT" || word === "JOINT" || word === "End") {
      joints.push({ name: word === "End" ? `${joints[open.at(-1)!]!.name}:end` : words[1]!, parent: open.at(-1) ?? -1, offset: [0, 0, 0], channels: [] });
      last = joints.length - 1;
    } else if (word === "{") open.push(last);
    else if (word === "}") open.pop();
    else if (word === "OFFSET") joints[open.at(-1)!]!.offset = words.slice(1, 4).map((v) => Number(v) * CMU_UNIT) as V3;
    else if (word === "CHANNELS") joints[open.at(-1)!]!.channels = words.slice(2);
  }
  const frames = Number(lines[at + 1]!.split(":")[1]), step = Math.round(1 / Number(lines[at + 2]!.split(":")[1]) / RATE);
  if (!(frames > 1) || !(step >= 1)) throw new Error(`${name} is no take: ${frames} frames, every ${step}`);
  const pose = (line: number): Pose => {
    const values = lines[at + 3 + line]!.trim().split(/\s+/).map(Number);
    let k = 0;
    const out: Pose = { r: [], t: [] };
    for (const joint of joints) {
      const t: V3 = [...joint.offset];
      let q: Q4 = [0, 0, 0, 1];
      for (const channel of joint.channels) {
        const value = values[k]!, axis = "XYZ".indexOf(channel[0]!);
        k += 1;
        if (channel.endsWith("position")) { if (joint.parent < 0) t[axis] = value * CMU_UNIT; } else q = qmul(q, axisAngle([axis === 0 ? 1 : 0, axis === 1 ? 1 : 0, axis === 2 ? 1 : 0], value * Math.PI / 180));
      }
      out.r.push(q); out.t.push(t);
    }
    return out;
  };
  const rest = pose(0), names = joints.map((joint) => CMU_JOINTS[joint.name] ?? `cmu:${joint.name}`);
  const rig: Rig = { names, parent: joints.map((joint) => joint.parent), translation: rest.t, rotation: rest.r, index: new Map(names.map((joint, k) => [joint, k])) };
  const poses = Array.from({ length: Math.floor((frames - 2) / step) + 1 }, (_, k) => pose(1 + k * step));
  // The take's floor is where its toes are when they are lowest. Bring it to zero, and stand the T-pose, which hangs from the
  // origin, on it with its toes as high.
  const toes = HUMANOID_LEGS.map((leg) => jointIndex(rig, leg.ball!)), flat = 0.02;
  const heights = poses.flatMap((each) => { const world = worldOf(rig, each); return toes.map((toe) => world.p[toe]![1]); }).sort((a, b) => a - b);
  const floor = heights[Math.floor(heights.length * 0.03)]! - flat, drawn = worldOf(rig, rest), hung = (drawn.p[toes[0]!]![1] + drawn.p[toes[1]!]![1]) / 2;
  rig.translation = rig.translation.map((v, k) => (rig.parent[k]! < 0 ? [0, v[1] - hung + flat, 0] as V3 : v));
  for (const each of poses) each.t = each.t.map((v, k) => (rig.parent[k]! < 0 ? sub(v, [0, floor, 0]) : v));
  const recorded = joints.flatMap((joint, k) => (joint.channels.length ? [k] : []));
  return { rig, clip: { name, rate: RATE, poses, turns: new Set(recorded), moves: new Set([jointIndex(rig, HUMANOID_HIPS)]) } };
}

/** `clip` from `from` to `to` seconds. */
export function part(clip: DenseClip, from = 0, to = Infinity): DenseClip {
  const a = Math.max(0, Math.round(from * clip.rate)), b = Math.min(clip.poses.length - 1, Math.round(Math.min(to, 1e6) * clip.rate));
  if (b <= a) throw new Error(`${clip.name} has nothing between ${from} and ${to} s`);
  return { ...clip, poses: clip.poses.slice(a, b + 1).map(copyPose) };
}

/** Turn and shift the whole figure about the vertical, in the world. */
export function placeFigure(rig: Rig, pose: Pose, turn: number, shift: V3): Pose {
  const hips = jointIndex(rig, HUMANOID_HIPS), above = rig.parent[hips]!, q = axisAngle([0, 1, 0], turn);
  const out = copyPose(pose), world = worldOf(rig, pose), parent: { r: Q4; p: V3 } = above < 0 ? { r: [0, 0, 0, 1], p: [0, 0, 0] } : { r: world.r[above]!, p: world.p[above]! };
  out.r[hips] = qunit(qmul(qinv(parent.r), qmul(q, world.r[hips]!)));
  out.t[hips] = rotate(qinv(parent.r), sub(add(rotate(q, world.p[hips]!), shift), parent.p));
  return out;
}

/** Which way the figure faces: across its hips and shoulders, as an angle about +Y from +Z. */
export function heading(rig: Rig, pose: Pose): number {
  const world = worldOf(rig, pose), across = (a: string, b: string) => sub(world.p[jointIndex(rig, a)]!, world.p[jointIndex(rig, b)]!);
  const side = add(across("thigh_l", "thigh_r"), scale(across("upperarm_l", "upperarm_r"), 0.5));
  // Its left is at +X when it faces +Z.
  return Math.atan2(-side[2], side[0]);
}
const middleHeading = (angles: readonly number[]) => Math.atan2(angles.reduce((sum, a) => sum + Math.sin(a), 0), angles.reduce((sum, a) => sum + Math.cos(a), 0));

/** Left for right: the figure mirrored across its own middle, its joints' names exchanged. The rig must be symmetrical. */
export function mirrored(rig: Rig, clip: DenseClip): DenseClip {
  const swap = rig.names.map((name) => rig.index.get(/_[lr]$/.test(name) ? name.slice(0, -1) + (name.endsWith("l") ? "r" : "l") : name)!);
  const rest = worldOf(rig, restPoseOf(rig)), flip = (q: Q4): Q4 => [q[0], -q[1], -q[2], q[3]];
  const poses = clip.poses.map((pose): Pose => {
    const world = worldOf(rig, pose), out = copyPose(pose), turned: Q4[] = [];
    rig.names.forEach((_, j) => {
      const from = swap[j]!, above: Q4 = rig.parent[j]! < 0 ? [0, 0, 0, 1] : turned[rig.parent[j]!]!;
      const wanted = qmul(flip(qmul(world.r[from]!, qinv(rest.r[from]!))), rest.r[j]!);
      out.r[j] = qunit(qmul(qinv(above), wanted));
      turned.push(wanted);
    });
    const hips = jointIndex(rig, HUMANOID_HIPS), above = rig.parent[hips]!, p = world.p[hips]!;
    out.t[hips] = above < 0 ? [-p[0], p[1], p[2]] : rotate(qinv(turned[above]!), sub([-p[0], p[1], p[2]], world.p[above]!));
    return out;
  });
  return { ...clip, poses, turns: new Set([...clip.turns].map((j) => swap[j]!)) };
}

/** Takes the markers' jitter out without softening the timing. */
export function steadied(clip: DenseClip, passes = 1): DenseClip {
  let poses = clip.poses.map(copyPose);
  for (let pass = 0; pass < passes; pass += 1) {
    const from = poses.map(copyPose);
    for (let k = 1; k < poses.length - 1; k += 1) {
      for (const j of clip.turns) poses[k]!.r[j] = nlerp(from[k]!.r[j]!, nlerp(from[k - 1]!.r[j]!, from[k + 1]!.r[j]!, 0.5), 0.5);
      for (const j of clip.moves) poses[k]!.t[j] = add(scale(from[k]!.t[j]!, 0.5), scale(add(from[k - 1]!.t[j]!, from[k + 1]!.t[j]!), 0.25));
    }
  }
  return { ...clip, poses };
}

/**
 * A take on `target`, facing +Z. The way it went is taken out of the poses and returned beside them: `path[k]` is where the
 * hips had got to over the ground in frame k (x, z), smoothed so the sway of the hips stays in the clip.
 */
export function takeOn(target: Rig, take: { rig: Rig; clip: DenseClip }, { from, to, mirror = false, sway = 0.55 }: { from?: number; to?: number; mirror?: boolean; sway?: number } = {}): { clip: DenseClip; path: [number, number][] } {
  const cut = part(take.clip, from, to), { clip: moved } = retargetClip(take.rig, target, cut, { loop: false, hold: false });
  let clip = steadied(moved);
  const facing = middleHeading(clip.poses.map((pose) => heading(target, pose)));
  clip = { ...clip, poses: clip.poses.map((pose) => placeFigure(target, pose, -facing, [0, 0, 0])) };
  if (mirror) clip = mirrored(target, clip);
  const hips = jointIndex(target, HUMANOID_HIPS), at = clip.poses.map((pose) => worldOf(target, pose).p[hips]!);
  const wide = Math.round(sway * clip.rate), path = at.map((_, k): [number, number] => {
    // A line fitted to the hips' way round this frame, read off at the frame: the ends are not drawn inwards.
    const reach = Math.min(wide, at.length - 1), a = Math.max(0, k - reach), b = Math.min(at.length - 1, k + reach), n = b - a + 1;
    let st = 0, stt = 0, sx = 0, sz = 0, stx = 0, stz = 0;
    for (let j = a; j <= b; j += 1) { const t = j - k; st += t; stt += t * t; sx += at[j]![0]; sz += at[j]![2]; stx += t * at[j]![0]; stz += t * at[j]![2]; }
    const d = n * stt - st * st || 1;
    return [(sx * stt - st * stx) / d, (sz * stt - st * stz) / d];
  });
  const [x0, z0] = path[0]!;
  return {
    clip: { ...clip, name: take.clip.name, poses: clip.poses.map((pose, k) => placeFigure(target, pose, 0, [-path[k]![0], 0, -path[k]![1]])) },
    path: path.map(([x, z]) => [x - x0, z - z0]),
  };
}

/** How differently two poses stand, in degrees over the joints that show it. */
export function unlikeness(rig: Rig, a: Pose, b: Pose): number {
  let total = 0;
  for (const name of ["pelvis", "spine_01", "spine_02", "spine_03", "neck_01", "Head", ...["l", "r"].flatMap((s) => [`clavicle_${s}`, `upperarm_${s}`, `lowerarm_${s}`, `thigh_${s}`, `calf_${s}`, `foot_${s}`])]) {
    const j = jointIndex(rig, name);
    total += angleBetween(a.r[j]!, b.r[j]!);
  }
  return total + 400 * length(sub(a.t[jointIndex(rig, HUMANOID_HIPS)]!, b.t[jointIndex(rig, HUMANOID_HIPS)]!));
}

export const mixPoses = (a: Pose, b: Pose, f: number): Pose => ({ r: a.r.map((q, j) => nlerp(q, b.r[j]!, f)), t: a.t.map((v, j) => add(scale(v, 1 - f), scale(b.t[j]!, f))) });
const smooth = (u: number) => { const c = Math.max(0, Math.min(1, u)); return c * c * (3 - 2 * c); };

/**
 * The part of a repeated action that repeats best, `shortest` to `longest` seconds long, closed into a loop: its last frames run
 * into the ones that led up to its first. Returns the first and last frame it took as well.
 */
export function bestLoop(rig: Rig, clip: DenseClip, [shortest, longest]: readonly [number, number], fade = 0.3): { clip: DenseClip; first: number; last: number } {
  const poses = clip.poses, ease = Math.max(2, Math.round(fade * clip.rate)), least = Math.round(shortest * clip.rate), most = Math.round(longest * clip.rate);
  let best: [number, number, number] | undefined;
  for (let a = ease; a + least < poses.length; a += 1) for (let b = a + least; b < Math.min(poses.length, a + most + 1); b += 1) {
    const cost = unlikeness(rig, poses[a]!, poses[b]!) + unlikeness(rig, poses[a - 2]!, poses[b - 2]!) + unlikeness(rig, poses[a - ease >> 0]!, poses[b - ease]!) * 0.5;
    if (!best || cost < best[0]) best = [cost, a, b];
  }
  if (!best) throw new Error(`${clip.name}, ${((poses.length - 1) / clip.rate).toFixed(1)} s long, has no loop of ${shortest} to ${longest} s`);
  const [, a, b] = best, out = poses.slice(a, b + 1).map(copyPose);
  for (let k = 0; k <= ease; k += 1) out[out.length - 1 - ease + k] = mixPoses(out[out.length - 1 - ease + k]!, poses[a - ease + k]!, smooth(k / ease));
  return { clip: { ...clip, poses: out }, first: a, last: b };
}
