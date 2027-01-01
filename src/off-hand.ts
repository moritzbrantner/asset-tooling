// The second hand of a two-handed weapon, kept on its shaft (#988, docs/combat-animation-standard.md#the-off-hand). A
// recipe puts both hands on the weapon, but where the joint limits or a far swing pull the supporting hand off, its arm is
// solved here: inside the limits, over the whole clip, with the weapon and the hand that leads it exactly as they were.
import { TRUNK_CAPSULES } from "./combat-clip-checks.js";
import { jointAngles, rotationFromAngles, segmentsDistance, type Axis, type JointLimitsTable } from "./humanoid-joint-limits.js";
import { offHandHold } from "./ranger-clips.js";
import { dot, length, qmul, rotate, sub, worldOf, type DenseClip, type Q4, type Rig, type V3, type World } from "./skeletal-clip.js";

/** A frame on a joint: a `humanoid-sockets` entry. */
export type Grip = { joint: string; translation: V3; rotation: Q4 };
/** The weapon's grip, whose +Y is the shaft; the supporting hand's; and the stretch of the shaft it may hold, in metres from the weapon's grip. */
export type OffHandHold = { weapon: Grip; hand: Grip; range: readonly [number, number] };

/** What holds the hand on the shaft against what moves the arm, as residuals: a centimetre off the shaft counts 1. */
const COST = {
  /** A degree between the shaft and the fist's own axis. */
  tilt: 0.02,
  /** A centimetre that the upper arm or the forearm is inside the trunk. */
  trunk: 0.5,
  /** A degree that a joint leaves the clip's pose by; the shoulder girdle moves last. */
  away: 0.004, girdle: 0.03,
  /** A degree that this leaving changes by from one key to the next, at 30 keys a second. */
  change: 0.03,
} as const;
const AXES: readonly Axis[] = ["x", "y", "z"];
const SWEEPS = 100, SETTLED_DEGREES = 0.02, DEG = 180 / Math.PI;
/** How strongly a step is held back, tried in turn until one helps. */
const DAMPING = [1e-6, 1e-3, 1e-2, 0.1, 1, 10];

const gripOf = (rig: Rig, world: World, { joint, translation, rotation }: Grip) => {
  const j = rig.index.get(joint)!, offset = rotate(world.r[j]!, translation), p = world.p[j]!;
  return { p: [p[0] + offset[0], p[1] + offset[1], p[2] + offset[2]] as V3, up: rotate(qmul(world.r[j]!, rotation), [0, 1, 0]) };
};
/** From the nearest point of the shaft the hand may hold to the hand, in metres. */
const offShaft = (at: V3, shaft: { p: V3; up: V3 }, [low, high]: readonly [number, number]): V3 => {
  const from = sub(at, shaft.p), along = Math.min(high, Math.max(low, dot(from, shaft.up)));
  return [from[0] - shaft.up[0] * along, from[1] - shaft.up[1] * along, from[2] - shaft.up[2] * along];
};

/** How far the supporting hand is off the shaft in each pose, in metres. */
export function offHandGaps(rig: Rig, poses: DenseClip["poses"], hold: OffHandHold): number[] {
  return poses.map((pose) => {
    const world = worldOf(rig, pose);
    return length(offShaft(gripOf(rig, world, hold.hand).p, gripOf(rig, world, hold.weapon), hold.range));
  });
}

/** Solves `a x = b` for a small symmetric positive matrix. */
function solve(a: number[][], b: number[]): number[] {
  const n = b.length, m = a.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c += 1) {
    for (let r = c + 1; r < n; r += 1) { const f = m[r]![c]! / m[c]![c]!; for (let k = c; k <= n; k += 1) m[r]![k]! -= f * m[c]![k]!; }
  }
  const x = Array.from({ length: n }, () => 0);
  for (let r = n - 1; r >= 0; r -= 1) { let sum = m[r]![n]!; for (let k = r + 1; k < n; k += 1) sum -= m[r]![k]! * x[k]!; x[r] = sum / m[r]![r]!; }
  return x;
}

/**
 * `clip` with the supporting hand on the shaft as far as its arm reaches. `arm` lists the joints from the shoulder girdle
 * to the hand. Every key's joint angles are found together with its neighbours' (least squares, key by key, over and
 * over), and each stays in its range of `table`; the arm also keeps out of the `trunk` capsules. A clip whose hand is
 * nowhere further off than `slack` is returned as it is.
 */
export function holdOffHand(rig: Rig, clip: DenseClip, hold: OffHandHold, table: JointLimitsTable, { arm, trunk = [], loop, slack = 5e-3 }: { arm: readonly string[]; trunk?: readonly { from: string; to: string; radius: number }[]; loop: boolean; slack?: number }): DenseClip {
  if (Math.max(...offHandGaps(rig, clip.poses, hold)) <= slack) return clip;
  const joints = arm.map((name) => rig.index.get(name)!), rest = joints.map((j) => rig.rotation[j]!), limits = arm.map((name) => table.joints[name]!);
  const count = loop ? clip.poses.length - 1 : clip.poses.length, size = 3 * joints.length, last = joints.length - 1;
  const shafts = clip.poses.map((pose) => gripOf(rig, worldOf(rig, pose), hold.weapon));
  const bases = clip.poses.map((pose) => { const world = worldOf(rig, pose), parent = rig.parent[joints[0]!]!; return { p: world.p[parent]!, q: world.r[parent]! }; });
  const trunks = clip.poses.map((pose) => { const { p } = worldOf(rig, pose); return trunk.map(({ from, to, radius }) => ({ a: p[rig.index.get(from)!]!, b: p[rig.index.get(to)!]!, radius })); });
  const own = clip.poses.map((pose) => joints.flatMap((j, k) => { const angles = jointAngles(rest[k]!, pose.r[j]!); return AXES.map((axis) => angles[axis]); }));
  const low = limits.flatMap((limit) => AXES.map((axis) => limit[axis][0])), high = limits.flatMap((limit) => AXES.map((axis) => limit[axis][1]));
  const inside = (value: number, i: number) => Math.min(high[i]!, Math.max(low[i]!, value));
  const found = own.map((angles) => angles.map(inside));
  const turnsOf = (angles: readonly number[]) => joints.map((_, k) => rotationFromAngles(rest[k]!, { x: angles[3 * k]!, y: angles[3 * k + 1]!, z: angles[3 * k + 2]! }) as Q4);

  /** What the pose itself leaves: the hand off the shaft (cm), its fist's axis off the shaft's (degrees) and the arm in the trunk (cm). */
  const held = (key: number, angles: readonly number[]) => {
    let { p, q } = bases[key]!;
    const line: V3[] = [];
    for (const [k, turn] of turnsOf(angles).entries()) {
      const offset = rotate(q, clip.poses[key]!.t[joints[k]!]!);
      p = [p[0] + offset[0], p[1] + offset[1], p[2] + offset[2]];
      q = qmul(q, turn);
      line.push(p);
    }
    const offset = rotate(q, hold.hand.translation), up = rotate(qmul(q, hold.hand.rotation), [0, 1, 0]), shaft = shafts[key]!;
    const off = offShaft([p[0] + offset[0], p[1] + offset[1], p[2] + offset[2]], shaft, hold.range), way = Math.sign(dot(up, shaft.up)) || 1;
    return [...off.map((v) => 100 * v), ...up.map((v, i) => COST.tilt * DEG * (v - way * shaft.up[i]!)),
      ...trunks[key]!.flatMap(({ a, b, radius }) => [last - 2, last - 1].map((k) => COST.trunk * 100 * Math.max(0, radius - segmentsDistance(line[k]!, line[k + 1]!, a, b))))];
  };
  const weight = (i: number) => (i < 3 && last > 2 ? COST.girdle : COST.away);

  const besides = Array.from({ length: count }, (_, key) => (loop ? [(key + count - 1) % count, (key + 1) % count] : [key - 1, key + 1]).filter((other) => other >= 0 && other < count && other !== key));
  const left = (key: number, i: number) => found[key]![i]! - own[key]![i]!;
  const costOf = (key: number, x: readonly number[]) => held(key, x).reduce((sum, value) => sum + value * value, 0) + x.reduce((sum, value, i) => {
    const leaves = value - own[key]![i]!;
    return sum + (weight(i) * leaves) ** 2 + besides[key]!.reduce((change, other) => change + (COST.change * (leaves - left(other, i))) ** 2, 0);
  }, 0);

  for (let sweep = 0; sweep < SWEEPS; sweep += 1) {
    let moved = 0;
    for (let index = 0; index < count; index += 1) {
      const key = sweep % 2 ? count - 1 - index : index, beside = besides[key]!;
      // From where the key is, or from where its neighbours have gone, which gets it out of a dead end of its own.
      let x = found[key]!, cost = costOf(key, x);
      const before = x;
      for (const other of beside) {
        const tried = own[key]!.map((value, i) => inside(value + left(other, i), i)), value = costOf(key, tried);
        if (value < cost) { x = tried; cost = value; }
      }
      const r = held(key, x), slope = Array.from({ length: size }, (_, i) => {
        const to = x[i]! + 0.1 > high[i]! ? -0.1 : 0.1, tried = [...x];
        tried[i]! += to;
        return held(key, tried).map((value, k) => (value - r[k]!) / to);
      });
      const a = slope.map((row) => slope.map((other) => row.reduce((sum, value, k) => sum + value * other[k]!, 0)));
      const b = slope.map((row) => -row.reduce((sum, value, k) => sum + value * r[k]!, 0));
      for (let i = 0; i < size; i += 1) {
        const leaves = x[i]! - own[key]![i]!;
        a[i]![i]! += weight(i) ** 2 + beside.length * COST.change ** 2;
        b[i]! -= weight(i) ** 2 * leaves + beside.reduce((sum, other) => sum + COST.change ** 2 * (leaves - left(other, i)), 0);
      }
      for (const damping of DAMPING) {
        const damped = a.map((row, i) => row.map((value, k) => (i === k ? value + damping : value)));
        // An angle at the end of its range that would leave it stays there, and the others are solved without it.
        const fixed = new Set<number>();
        let step = solve(damped, b);
        for (let again = true; again;) {
          again = false;
          for (let i = 0; i < size; i += 1) if (!fixed.has(i) && ((x[i]! >= high[i]! && step[i]! > 0) || (x[i]! <= low[i]! && step[i]! < 0))) { fixed.add(i); again = true; }
          if (again) step = solve(damped.map((row, i) => row.map((value, k) => (fixed.has(i) || fixed.has(k) ? Number(i === k) : value))), b.map((value, i) => (fixed.has(i) ? 0 : value)));
        }
        const tried = x.map((value, i) => inside(value + step[i]!, i));
        if (costOf(key, tried) < cost) { x = tried; break; }
      }
      found[key] = x;
      moved = Math.max(moved, ...x.map((value, i) => Math.abs(value - before[i]!)));
    }
    if (moved < SETTLED_DEGREES) break;
  }

  if (loop) found[count] = found[0]!;
  const poses = clip.poses.map((pose, key) => {
    const r = [...pose.r];
    for (const [k, turn] of turnsOf(found[key]!).entries()) r[joints[k]!] = turn;
    return { ...pose, r };
  });
  return { ...clip, poses, turns: new Set([...clip.turns, ...joints]) };
}

type Socket = { id: string; joint: string; translation: number[]; rotation: number[] };
const ARM = ["clavicle_l", "upperarm_l", "lowerarm_l", "hand_l"];

/** `holdOffHand` for a clip of the shared humanoid rig, whose figure has `sockets`. A clip that holds no shaft is returned as it is. */
export function holdHumanoidOffHand(rig: Rig, clip: DenseClip, sockets: readonly Socket[], table: JointLimitsTable, { loop }: { loop: boolean }): DenseClip {
  const held = offHandHold(clip.name);
  if (!held) return clip;
  const grip = (id: string) => sockets.find((socket) => socket.id === id) as unknown as Grip;
  return holdOffHand(rig, clip, { weapon: grip(held.socket), hand: grip("hand_l.staff"), range: held.range }, table, { arm: ARM, trunk: TRUNK_CAPSULES, loop });
}
