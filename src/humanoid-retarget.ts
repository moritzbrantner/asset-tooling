// Carrying the animation kit's clips to other figures (docs/humanoid-animations.md#other-bodies). `retargetClip` puts a clip on
// another skinned humanoid: its own joint names, rest pose and proportions. `rigidClip` reduces one to the fifteen turning
// parts of a rigid figure, and `fitRigidFigure` gives those to a figure with its own limb lengths. All three scale the
// body's path by leg length and then stand the feet where the clip stood them, so a short figure takes short steps, at a
// lower speed, without sliding.
import { holdFeet, type Leg, type Way } from "./foot-contacts.js";
import {
  add, copyPose, cross, jointIndex, length, qinv, qmul, qunit, restPoseOf, rotate, scale, solveLimb, sub, unit, worldOf,
  type DenseClip, type Pose, type Q4, type Rig, type V3, type World,
} from "./skeletal-clip.js";

/** The shared humanoid's joints a retarget reads. */
export const HUMANOID_LEGS: readonly Leg[] = [
  { id: "left", hip: "thigh_l", knee: "calf_l", ankle: "foot_l", ball: "ball_l" },
  { id: "right", hip: "thigh_r", knee: "calf_r", ankle: "foot_r", ball: "ball_r" },
];
export const HUMANOID_ARMS = [
  { upper: "upperarm_l", lower: "lowerarm_l", hand: "hand_l" }, { upper: "upperarm_r", lower: "lowerarm_r", hand: "hand_r" },
] as const;
export const HUMANOID_HIPS = "pelvis";

const legLength = (rig: Rig, leg: Leg) => {
  const rest = worldOf(rig, restPoseOf(rig)), [a, b, c] = [leg.hip, leg.knee, leg.ankle].map((name) => rest.p[jointIndex(rig, name)]!);
  return length(sub(b!, a!)) + length(sub(c!, b!));
};
const middle = (a: V3, b: V3) => scale(add(a, b), 0.5);

export type RetargetOptions = {
  loop: boolean;
  /** The clip's velocity over the ground on the source figure (x, z). */
  velocity?: readonly [number, number];
  /** Target joint name per source joint name; the same names when absent. */
  joints?: Readonly<Record<string, string>>;
  /** Keep the hips at the source's height (sitting on a seat of a given height) instead of scaling it. */
  keepHeight?: boolean;
  /** Stand the feet again after the scaling (off for a clip whose feet are not on the ground). */
  feet?: boolean;
  /** The way it goes when that is not at one speed: a start, a stop. */
  way?: Way;
  /** Hold the planted feet too; off when what goes over the ground is not known yet. */
  hold?: boolean;
};

/**
 * `clip` of `from` on `to`. Every joint makes the same turn from its rest in the world as the source's, so rigs with other bone
 * axes agree as long as both rest in the same stance. Returns the clip and its velocity on the new figure.
 */
export function retargetClip(from: Rig, to: Rig, clip: DenseClip, { loop, velocity = [0, 0], joints = {}, keepHeight = false, feet = true, hold = true, way }: RetargetOptions): { clip: DenseClip; velocity: [number, number]; scale: number } {
  const named = (name: string) => joints[name] ?? name;
  const legsTo = HUMANOID_LEGS.map((leg) => ({ id: leg.id, hip: named(leg.hip), knee: named(leg.knee), ankle: named(leg.ankle), ...(leg.ball && to.index.has(named(leg.ball)) ? { ball: named(leg.ball) } : {}) }));
  const size = (legLength(to, legsTo[0]!) + legLength(to, legsTo[1]!)) / (legLength(from, HUMANOID_LEGS[0]!) + legLength(from, HUMANOID_LEGS[1]!));
  const restFrom = worldOf(from, restPoseOf(from)), restTo = worldOf(to, restPoseOf(to));
  const source = to.names.map((name) => { const at = from.names.findIndex((candidate) => named(candidate) === name); return at; });
  // What turns a target joint's rest into the source's, per joint.
  const change = to.names.map((_, j) => (source[j]! < 0 ? undefined : qmul(qinv(restFrom.r[source[j]!]!), restTo.r[j]!)));
  const hips = { from: jointIndex(from, HUMANOID_HIPS), to: jointIndex(to, named(HUMANOID_HIPS)) };
  const sockets = { from: HUMANOID_LEGS.map((leg) => jointIndex(from, leg.hip)), to: legsTo.map((leg) => jointIndex(to, leg.hip)) };
  const ankles = { from: HUMANOID_LEGS.map((leg) => jointIndex(from, leg.ankle)), to: legsTo.map((leg) => jointIndex(to, leg.ankle)) };
  const sole = { from: (restFrom.p[ankles.from[0]!]![1] + restFrom.p[ankles.from[1]!]![1]) / 2, to: (restTo.p[ankles.to[0]!]![1] + restTo.p[ankles.to[1]!]![1]) / 2 };
  const under = restPoseOf(to);
  const poses = clip.poses.map((pose): Pose => {
    const world = worldOf(from, pose), out = copyPose(under), turned: Q4[] = [];
    for (let j = 0; j < to.names.length; j += 1) {
      const parent = to.parent[j]!, above: Q4 = parent < 0 ? [0, 0, 0, 1] : turned[parent]!;
      if (source[j]! >= 0 && clip.turns.has(source[j]!)) out.r[j] = qunit(qmul(qinv(above), qmul(world.r[source[j]!]!, change[j]!)));
      turned.push(qmul(above, out.r[j]!));
    }
    // The point between the hip joints takes the source's place at this figure's size, over its own ankles' height.
    const wanted = middle(world.p[sockets.from[0]!]!, world.p[sockets.from[1]!]!);
    const place: V3 = [wanted[0] * size, keepHeight ? wanted[1] : sole.to + (wanted[1] - sole.from) * size, wanted[2] * size];
    const now = worldOf(to, out), at = middle(now.p[sockets.to[0]!]!, now.p[sockets.to[1]!]!);
    const parent = to.parent[hips.to]!, above: Q4 = parent < 0 ? [0, 0, 0, 1] : now.r[parent]!;
    if (clip.moves.has(hips.from)) out.t[hips.to] = add(out.t[hips.to]!, rotate(qinv(above), sub(place, at)));
    return out;
  });
  if (clip.moves.has(hips.from) && feet) {
    // Each ankle where the source's was, at this figure's size.
    poses.forEach((pose, k) => {
      const world = worldOf(from, clip.poses[k]!), now = worldOf(to, pose);
      legsTo.forEach((leg, side) => {
        const was = world.p[ankles.from[side]!]!, target: V3 = [was[0] * size, sole.to + (was[1] - sole.from) * size, was[2] * size];
        solveLimb(to, pose, [sockets.to[side]!, jointIndex(to, leg.knee), ankles.to[side]!], target, { facing: now.r[ankles.to[side]!]! });
      });
    });
  }
  const carried = (set: ReadonlySet<number>) => new Set(to.names.flatMap((_, j) => (source[j]! >= 0 && set.has(source[j]!) ? [j] : [])));
  let made: DenseClip = { name: clip.name, rate: clip.rate, poses, turns: carried(clip.turns), moves: carried(clip.moves) };
  const speed: [number, number] = [velocity[0] * size, velocity[1] * size];
  if (clip.moves.has(hips.from) && feet && hold) made = holdFeet(to, made, legsTo, { loop, velocity: speed, hips: named(HUMANOID_HIPS), ...(way ? { way: (k) => [way(k)[0] * size, way(k)[1] * size] } : {}) });
  return { clip: made, velocity: speed, scale: size };
}

/** The turning parts of a rigid figure, parents first. */
export const RIGID_JOINTS = [
  "pelvis", "chest", "head", "upperarm_l", "lowerarm_l", "hand_l", "upperarm_r", "lowerarm_r", "hand_r",
  "thigh_l", "calf_l", "foot_l", "thigh_r", "calf_r", "foot_r",
] as const;
export type RigidJoint = (typeof RIGID_JOINTS)[number];
export const RIGID_PARENT: Readonly<Record<RigidJoint, RigidJoint | null>> = {
  pelvis: null, chest: "pelvis", head: "chest", upperarm_l: "chest", lowerarm_l: "upperarm_l", hand_l: "lowerarm_l", upperarm_r: "chest", lowerarm_r: "upperarm_r",
  hand_r: "lowerarm_r", thigh_l: "pelvis", calf_l: "thigh_l", foot_l: "calf_l", thigh_r: "pelvis", calf_r: "thigh_r", foot_r: "calf_r",
};
export const RIGID_LEGS: readonly Leg[] = [
  { id: "left", hip: "thigh_l", knee: "calf_l", ankle: "foot_l" }, { id: "right", hip: "thigh_r", knee: "calf_r", ankle: "foot_r" },
];

/** A right-handed frame along `y` with `x` squared up to it, as a rotation. */
function frame(y: V3, x: V3): Q4 {
  const b = unit(y), a = unit(sub(x, scale(b, x[0] * b[0] + x[1] * b[1] + x[2] * b[2]))), c = cross(a, b);
  const trace = a[0] + b[1] + c[2];
  if (trace > 0) { const s = Math.sqrt(trace + 1) * 2; return [(b[2] - c[1]) / s, (c[0] - a[2]) / s, (a[1] - b[0]) / s, s / 4]; }
  if (a[0] > b[1] && a[0] > c[2]) { const s = Math.sqrt(1 + a[0] - b[1] - c[2]) * 2; return [s / 4, (b[0] + a[1]) / s, (c[0] + a[2]) / s, (b[2] - c[1]) / s]; }
  if (b[1] > c[2]) { const s = Math.sqrt(1 + b[1] - a[0] - c[2]) * 2; return [(b[0] + a[1]) / s, s / 4, (c[1] + b[2]) / s, (c[0] - a[2]) / s]; }
  const s = Math.sqrt(1 + c[2] - a[0] - b[1]) * 2;
  return [(c[0] + a[2]) / s, (c[1] + b[2]) / s, s / 4, (a[1] - b[0]) / s];
}

/**
 * The rigid figure the reduced clips are baked on, with the shared humanoid's limb lengths: every joint rests unturned with
 * the figure standing straight, its arms hanging, facing +Z, so a limb modelled hanging takes a turn as it is.
 */
export function rigidRig(rig: Rig): Rig {
  const rest = worldOf(rig, restPoseOf(rig)), at = (name: string) => rest.p[jointIndex(rig, name)]!;
  const between = (a: string, b: string) => length(sub(at(b), at(a)));
  const hip = middle(at("thigh_l"), at("thigh_r")), sole = (at("foot_l")[1] + at("foot_r")[1]) / 2;
  const thigh = between("thigh_l", "calf_l"), calf = between("calf_l", "foot_l");
  const pelvis: V3 = [0, sole + calf + thigh, 0], place = {} as Record<RigidJoint, V3>;
  const above = (name: string): V3 => { const p = sub(at(name), hip); return [p[0], pelvis[1] + p[1], p[2]]; };
  place.pelvis = pelvis; place.chest = above("spine_01"); place.head = above("neck_01");
  for (const s of ["l", "r"] as const) {
    const shoulder = above(`upperarm_${s}`), elbow = sub(shoulder, [0, between(`upperarm_${s}`, `lowerarm_${s}`), 0]);
    place[`upperarm_${s}`] = shoulder; place[`lowerarm_${s}`] = elbow; place[`hand_${s}`] = sub(elbow, [0, between(`lowerarm_${s}`, `hand_${s}`), 0]);
    const socket: V3 = [at(`thigh_${s}`)[0], pelvis[1], 0];
    place[`thigh_${s}`] = socket; place[`calf_${s}`] = sub(socket, [0, thigh, 0]); place[`foot_${s}`] = sub(socket, [0, thigh + calf, 0]);
  }
  return rigidFrom(place);
}

function rigidFrom(place: Record<RigidJoint, V3>): Rig {
  const names = [...RIGID_JOINTS] as string[];
  return {
    names, parent: RIGID_JOINTS.map((name) => (RIGID_PARENT[name] === null ? -1 : names.indexOf(RIGID_PARENT[name]!))),
    translation: RIGID_JOINTS.map((name) => (RIGID_PARENT[name] === null ? place[name] : sub(place[name], place[RIGID_PARENT[name]!]))),
    rotation: names.map(() => [0, 0, 0, 1] as Q4), index: new Map(names.map((name, k) => [name, k])),
  };
}

/** `clip` of the shared humanoid on the rigid figure of `rigidRig`: the fifteen parts' turns and the pelvis' place. */
export function rigidClip(rig: Rig, rigid: Rig, clip: DenseClip, { loop, velocity = [0, 0], feet = true, way }: { loop: boolean; velocity?: readonly [number, number]; feet?: boolean; way?: Way }): DenseClip {
  const rest = worldOf(rig, restPoseOf(rig)), J = (name: string) => jointIndex(rig, name);
  const down: V3 = [0, -1, 0], turnOf = (world: World, name: string) => qmul(world.r[J(name)]!, qinv(rest.r[J(name)]!));
  const line = (world: World, a: string, b: string) => sub(world.p[J(b)]!, world.p[J(a)]!);
  const trunk = (world: World) => frame(line(world, "spine_01", "neck_01"), line(world, "upperarm_r", "upperarm_l"));
  const trunkRest = trunk(rest);
  // The elbow's axis at rest, and the frame of a hanging limb that bends forwards (an arm) or backwards (a leg).
  const elbow = (s: string) => unit(cross(line(rest, `upperarm_${s}`, `lowerarm_${s}`), line(rest, `lowerarm_${s}`, `hand_${s}`)));
  const hinges = { l: elbow("l"), r: elbow("r") }, armRest = frame(down, [-1, 0, 0]), legRest = frame(down, [1, 0, 0]);
  const handRest = (["l", "r"] as const).map((s) => {
    const out = s === "l" ? 1 : -1;
    // At rest the arm is held out with the palm down; hanging, the palm lies on the thigh.
    return qmul(frame([out, 0, 0], down), qinv(frame(down, [-out, 0, 0])));
  });
  const hipsRest = middle(rest.p[J("thigh_l")]!, rest.p[J("thigh_r")]!), sole = rest.p[J("foot_l")]![1];
  const poses = clip.poses.map((pose) => {
    const world = worldOf(rig, pose), turned = {} as Record<RigidJoint, Q4>;
    turned.pelvis = turnOf(world, "pelvis");
    turned.chest = qmul(trunk(world), qinv(trunkRest));
    turned.head = turnOf(world, "Head");
    (["l", "r"] as const).forEach((s, side) => {
      for (const [part, end] of [["upperarm", "lowerarm"], ["lowerarm", "hand"]] as const) {
        turned[`${part}_${s}`] = qmul(frame(line(world, `${part}_${s}`, `${end}_${s}`), rotate(turnOf(world, `${part}_${s}`), hinges[s])), qinv(armRest));
      }
      turned[`hand_${s}`] = qmul(turnOf(world, `hand_${s}`), handRest[side]!);
      for (const [part, end] of [["thigh", "calf"], ["calf", "foot"]] as const) {
        turned[`${part}_${s}`] = qmul(frame(line(world, `${part}_${s}`, `${end}_${s}`), rotate(turnOf(world, `${part}_${s}`), [1, 0, 0])), qinv(legRest));
      }
      turned[`foot_${s}`] = turnOf(world, `foot_${s}`);
    });
    const hips = middle(world.p[J("thigh_l")]!, world.p[J("thigh_r")]!);
    // The hips stand over the ankles as they did; the rigid leg is as long as the skinned one, and straight at rest.
    const place: V3 = [hips[0] - hipsRest[0], hips[1], hips[2] - hipsRest[2]];
    const out: Pose = { r: [], t: rigid.translation.map((v) => [...v] as V3) };
    out.t[0] = place;
    for (const name of RIGID_JOINTS) {
      const above = RIGID_PARENT[name];
      out.r.push(qunit(above === null ? turned[name] : qmul(qinv(turned[above]), turned[name])));
    }
    return out;
  });
  const keep = (...from: string[]) => from.some((name) => clip.turns.has(J(name)));
  const turns = new Set(RIGID_JOINTS.flatMap((name, k) => (keep(...(name === "chest" ? ["spine_01", "spine_02", "spine_03"] : name === "head" ? ["neck_01", "Head"] : [name])) ? [k] : [])));
  const made: DenseClip = { name: clip.name, rate: clip.rate, poses, turns, moves: new Set(clip.moves.has(J("pelvis")) ? [0] : []) };
  if (!clip.moves.has(J("pelvis")) || !feet) return made;
  // The ankles where they were, then the soles on the ground.
  poses.forEach((pose, k) => {
    const world = worldOf(rig, clip.poses[k]!), now = worldOf(rigid, pose);
    for (const leg of RIGID_LEGS) {
      const at = world.p[J(leg.ankle)]!, chain = [leg.hip, leg.knee, leg.ankle].map((name) => jointIndex(rigid, name)) as [number, number, number];
      solveLimb(rigid, pose, chain, [at[0], at[1] - sole + rigidAnkle(rigid), at[2] - hipsRest[2]], { facing: now.r[chain[2]]! });
    }
  });
  return holdFeet(rigid, made, RIGID_LEGS, { loop, velocity, hips: "pelvis", ...(way ? { way } : {}) });
}
const rigidAnkle = (rigid: Rig) => worldOf(rigid, restPoseOf(rigid)).p[jointIndex(rigid, "foot_l")]![1];

/** A rigid figure of a game, in metres, standing with hanging arms. A joint it does not have is left out. */
export type RigidFigure = {
  /** Where each joint is, facing +Z with its left at +X and its soles at y = 0. `hand` and `foot` may be missing. */
  joints: Partial<Record<RigidJoint, readonly [number, number, number]>>;
  /** The figure's own node names, where they are not the kit's. */
  names?: Partial<Record<RigidJoint, string>>;
  /** Degrees the figure's own front is turned from +Z about +Y: 90 for a figure that faces +X. */
  facing?: number;
};
export type FittedClip = {
  name: string; rate: number; seconds: number; loop: boolean;
  /** The figure's own speed at the clip's own pace (metres a second), and the metres one loop covers. */
  speed: number; stride: number;
  /** Per node: a turn per frame [x, y, z, w], and for the pelvis a place per frame. */
  nodes: Record<string, { rotation: Q4[]; translation?: V3[] }>;
};

/**
 * A rigid clip on a figure with its own limb lengths and, if it has them, its own node names and front. Where the figure has no
 * foot or hand joint the shin or the forearm carries it, and the body is lowered or raised so the lowest sole still touches
 * the ground whenever the clip has a foot down.
 */
export function fitRigidFigure(rigid: Rig, clip: DenseClip, figure: RigidFigure, { loop, velocity = [0, 0], grounded = true }: { loop: boolean; velocity?: readonly [number, number]; grounded?: boolean }): FittedClip {
  const have = (name: RigidJoint) => figure.joints[name] !== undefined;
  for (const name of RIGID_JOINTS) if (!have(name) && !/^(hand|foot)_/.test(name)) throw new Error(`the figure has no ${name}`);
  const reference = worldOf(rigid, restPoseOf(rigid));
  const place = Object.fromEntries(RIGID_JOINTS.map((name) => {
    const own = figure.joints[name];
    if (own) return [name, [...own] as V3];
    // A missing end joint stands where the limb would end: the hand at the kit's share of the arm, the foot just over the sole.
    const above = figure.joints[RIGID_PARENT[name]!]!, drop = length(sub(reference.p[jointIndex(rigid, name)]!, reference.p[jointIndex(rigid, RIGID_PARENT[name]!)]!));
    return [name, name.startsWith("foot") ? [above[0], Math.min(above[1] * 0.18, 0.09), above[2]] : [above[0], above[1] - drop, above[2]]];
  })) as Record<RigidJoint, V3>;
  const own = rigidFrom(place);
  const { clip: made, velocity: speed } = retargetRigid(rigid, own, clip, { loop, velocity, grounded });
  const poses = made.poses;
  if (!RIGID_LEGS.every((leg) => have(leg.ankle as RigidJoint)) && grounded) {
    // The sole is part of the shin: put the lowest of its corners on the ground in every frame.
    const low = poses.map((pose) => {
      const world = worldOf(own, pose);
      return Math.min(...RIGID_LEGS.flatMap((leg) => {
        const knee = jointIndex(own, leg.knee), at = own.translation[jointIndex(own, leg.ankle)]!, sole = place[leg.ankle as RigidJoint][1];
        return [-0.05, 0.14].map((z) => add(world.p[knee]!, rotate(world.r[knee]!, add(at, [0, -sole, z])))[1]);
      }));
    });
    const flight = poses.map((pose) => { const world = worldOf(own, pose); return Math.min(...RIGID_LEGS.map((leg) => world.p[jointIndex(own, leg.ankle)]![1])) - place.foot_l[1]; });
    poses.forEach((pose, k) => { pose.t[0] = add(pose.t[0]!, [0, Math.max(0, flight[k]! - 0.03) - low[k]!, 0]); });
  }
  const turn = (figure.facing ?? 0) * Math.PI / 180 / 2, front: Q4 = [0, Math.sin(turn), 0, Math.cos(turn)];
  const nodes: FittedClip["nodes"] = {};
  RIGID_JOINTS.forEach((name, k) => {
    if (!have(name) || !made.turns.has(k) && !made.moves.has(k)) return;
    // Every node of the figure rests unturned in its own axes, so a turn is told in those: before and after by its front.
    const rotation = poses.map((pose) => qunit(qmul(qmul(front, pose.r[k]!), qinv(front))));
    nodes[figure.names?.[name] ?? name] = { rotation, ...(made.moves.has(k) ? { translation: poses.map((pose) => rotate(front, pose.t[k]!)) } : {}) };
  });
  const metres = Math.hypot(...speed), seconds = (poses.length - 1) / made.rate;
  return { name: clip.name, rate: made.rate, seconds, loop, speed: metres, stride: metres * seconds, nodes };
}

/** One rigid clip on another rigid figure: the same turns, the body's path at its size, the feet stood again. */
function retargetRigid(from: Rig, to: Rig, clip: DenseClip, { loop, velocity, grounded }: { loop: boolean; velocity: readonly [number, number]; grounded: boolean }) {
  const leg = (rig: Rig) => length(rig.translation[jointIndex(rig, "calf_l")]!) + length(rig.translation[jointIndex(rig, "foot_l")]!);
  const size = leg(to) / leg(from), ankle = { from: rigidAnkle(from), to: rigidAnkle(to) };
  const socketY = to.translation[jointIndex(to, "thigh_l")]!;
  const speed: [number, number] = [velocity[0] * size, velocity[1] * size];
  const poses = clip.poses.map((pose): Pose => {
    const out: Pose = { r: pose.r.map((q) => [...q] as Q4), t: to.translation.map((v) => [...v] as V3) };
    if (!clip.moves.has(0)) return out;
    const p = pose.t[0]!, sockets = rotate(pose.r[0]!, [0, socketY[1], socketY[2]]);
    out.t[0] = sub([p[0] * size, ankle.to + (p[1] - ankle.from) * size, p[2] * size], sockets);
    if (!grounded) return out;
    const was = worldOf(from, pose), now = worldOf(to, out);
    for (const each of RIGID_LEGS) {
      const chain = [each.hip, each.knee, each.ankle].map((name) => jointIndex(to, name)) as [number, number, number], at = was.p[chain[2]]!;
      solveLimb(to, out, chain, [at[0] * size, ankle.to + (at[1] - ankle.from) * size, at[2] * size], { facing: now.r[chain[2]]! });
    }
    return out;
  });
  let made: DenseClip = { ...clip, poses };
  if (clip.moves.has(0) && grounded) made = holdFeet(to, made, RIGID_LEGS, { loop, velocity: speed, hips: "pelvis" });
  return { clip: made, velocity: speed };
}
