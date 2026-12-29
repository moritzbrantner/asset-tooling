// The humanoid kit's clips on the toy people (docs/toy-people.md#clips). `retargetClip` turns the joints alike and stands the feet; what is
// left is what a big head and mittens need: hands that come to the toy's own mouth, eyes and hat instead of through them, both
// fists on one shaft, fingers that close, and eyes that shut.
import type { Document } from "@gltf-transform/core";
import { holdFeet, measureFeet, type FootMeasure } from "./foot-contacts.js";
import type { CatalogueClip } from "./animation-catalogue.js";
import { HUMANOID_HIPS, HUMANOID_LEGS, retargetClip } from "./humanoid-retarget.js";
import {
  add, axisAngle, copyPose, jointIndex, length, lerp, nlerp, qinv, qmul, qunit, restPoseOf, rotate, scale, solveLimb, sub, turnBetween, unit, worldOf,
  type DenseClip, type Pose, type Q4, type Rig, type V3,
} from "./skeletal-clip.js";
import type { Grip, NamedToyClip, Side, ToySkeleton } from "./toy-people-clips.js";

/** The clips the build reads (scripts/pick-toy-people-motions.ts writes it). */
export const TOY_MOTIONS = "assets/authored/toy-people/motions.glb";

/** A ball stretched along the axes that hangs on a joint: what a hand must not go through. */
type Solid = { joint: string; at: V3; half: V3 };
export type ToyFigure = {
  rig: Rig; skeleton: ToySkeleton;
  /** The head's size: 1 for a grown-up. */
  head: number;
  solids: readonly Solid[];
};

/** Half the size of the head without hair, and its middle over the joint, of a head of size 1 (`Skull` in toy_people_shapes.py). */
const SKULL = { half: [.240, .236, .222] as V3, over: [0, .232, .006] as V3, mouth: [0, .124, .236] as V3, eyes: [0, .206, .240] as V3 };
/** The same places on the person who was recorded. */
const PERSON = { half: [.080, .118, .100] as V3, over: [0, .098, .034] as V3 };
const TRUNKS: Readonly<Record<ToySkeleton, V3>> = { adult: [.150, .250, .122], broad: [.196, .260, .168], child: [.100, .150, .086] };
const HEADS: Readonly<Record<ToySkeleton, number>> = { adult: 1, broad: 1.03, child: .88 };

export function toyFigure(rig: Rig, skeleton: ToySkeleton): ToyFigure {
  const head = HEADS[skeleton], rest = worldOf(rig, restPoseOf(rig)), y = (joint: string) => rest.p[jointIndex(rig, joint)]![1];
  return { rig, skeleton, head, solids: [
    { joint: "Head", at: scale(SKULL.over, head), half: scale(SKULL.half, head) },
    { joint: "spine_02", at: [0, (y("upperarm_l") + y("thigh_l")) / 2 - y("spine_02"), 0], half: TRUNKS[skeleton] },
  ] };
}

const smooth = (a: number, b: number, x: number) => { const f = Math.min(1, Math.max(0, (x - a) / (b - a))); return f * f * (3 - 2 * f); };
const ARMS = { l: ["upperarm_l", "lowerarm_l", "hand_l"], r: ["upperarm_r", "lowerarm_r", "hand_r"] } as const;

/** Degrees the chin is lifted: these people are looked at from above, and the recorded ones look at the floor. */
const HEAD_UP = { everyday: 11, work: 5, raid: 6 } as const;

/** How far each mitten joint turns from flat, in degrees: the fingers' two joints and the thumb's two. */
const GRIPS: Readonly<Record<Grip, readonly [number, number, number, number]>> = { flat: [3, 4, 4, 4], easy: [20, 26, 12, 8], round: [48, 46, 26, 14], fist: [80, 84, 44, 22] };

/** Close the mittens of `pose`. */
function grip(rig: Rig, rest: { r: Q4[] }, pose: Pose, side: Side, how: Grip) {
  const angles = GRIPS[how].map((v) => v * Math.PI / 180), curl: V3 = [0, 0, side === "l" ? -1 : 1];
  const set = (name: string, axis: V3, radians: number) => {
    const j = rig.index.get(name);
    if (j !== undefined) pose.r[j] = qunit(qmul(qinv(rest.r[rig.parent[j]!]!), qmul(axisAngle(axis, radians), rest.r[j]!)));
  };
  set(`middle_01_${side}`, curl, angles[0]!); set(`middle_02_${side}`, curl, angles[1]!);
  set(`thumb_01_${side}`, [1, 0, 0], angles[2]!); set(`thumb_02_${side}`, [1, 0, 0], angles[3]!);
}

/** How the shared humanoid holds a staff: the turn of its `hand_*.staff` sockets (docs/humanoid-sockets.md). */
const STAFF_TURN: Readonly<Record<Side, Q4>> = { r: [.68443, .296967, .652274, .133809], l: [.68443, -.296967, -.652274, .133809] };

type Motions = { rig: Rig; clip: (name: string) => DenseClip; entry: (name: string) => CatalogueClip };
/** The recorded clips of the motions file. */
export function readMotions(document: Document, rig: Rig, dense: (name: string) => DenseClip): Motions {
  const entries = new Map(((document.getRoot().getAsset().extras as { clips: CatalogueClip[] }).clips).map((entry) => [entry.name, entry]));
  return { rig, clip: dense, entry: (name) => { const entry = entries.get(name); if (!entry) throw new Error(`the motions have no ${name}: run scripts/pick-toy-people-motions.ts`); return entry; } };
}

/** The joints a clip of the upper body leaves to the clip under it. */
const STANDING = /^(root|pelvis|thigh|calf|foot|ball)/;
/** `clip` from the hips up, with the legs and the hips of `under`: both go round a whole number of times. */
function layered(rig: Rig, clip: DenseClip, under: DenseClip, travels: boolean): DenseClip {
  const standing = new Set(rig.names.flatMap((name, j) => (STANDING.test(name) ? [j] : [])));
  const last = under.poses.length - 1, frames = travels ? last : clip.poses.length - 1, own = clip.poses.length - 1;
  const poses = Array.from({ length: frames + 1 }, (_, k) => {
    const pose = copyPose(under.poses[k % last === 0 && k ? (travels ? last : 0) : k % last]!), above = clip.poses[travels ? Math.round(k / frames * own) : k]!;
    // Standing legs keep still, so the clip closes as it did.
    if (!travels) { const still = under.poses[0]!; pose.r = still.r.map((q) => [...q] as Q4); pose.t = still.t.map((v) => [...v] as V3); }
    for (const j of clip.turns) if (!standing.has(j)) pose.r[j] = [...above.r[j]!] as Q4;
    return pose;
  });
  return { name: clip.name, rate: clip.rate, poses, turns: new Set([...under.turns, ...clip.turns]), moves: under.moves };
}

/** `rig` and `clip` at `k` times their size: the measures of `foot-contacts.ts` are for a grown person, so feet are held and measured at that size. */
const sized = (rig: Rig, k: number): Rig => ({ ...rig, translation: rig.translation.map((v) => scale(v, k)) });
const sizedClip = (clip: DenseClip, k: number): DenseClip => ({ ...clip, poses: clip.poses.map(({ r, t }) => ({ r, t: t.map((v) => scale(v, k)) })) });

export type FittedToyClip = { spec: NamedToyClip; clip: DenseClip; loop: boolean; feet?: FootMeasure; velocity: [number, number]; source: CatalogueClip; size: number };

/** One clip on one toy figure. */
export function fitToyClip(motions: Motions, figure: ToyFigure, spec: NamedToyClip, pace = 1): FittedToyClip {
  const from = motions.rig, to = figure.rig, source = motions.entry(spec.from), legs = spec.over ? motions.entry(spec.over) : source;
  const raw = spec.over ? layered(from, motions.clip(spec.from), motions.clip(spec.over), legs.travel !== undefined) : motions.clip(spec.from);
  const travel = legs.travel, velocity: [number, number] = travel ? [travel.direction[0] * travel.metresPerSecond, travel.direction[1] * travel.metresPerSecond] : [0, 0];
  const loop = source.loop, stands = legs.contacts !== undefined;
  const fitted = retargetClip(from, to, raw, { loop, velocity, feet: stands, hold: false });
  const rest = worldOf(to, restPoseOf(to)), restFrom = worldOf(from, restPoseOf(from)), J = (name: string) => jointIndex(to, name), F = (name: string) => jointIndex(from, name);
  const span = (rig: Rig, world: { p: V3[] }) => ["upperarm_l", "lowerarm_l", "hand_l"].map((name) => world.p[jointIndex(rig, name)]!).reduce((sum, p, i, all) => (i ? sum + length(sub(p, all[i - 1]!)) : 0), 0);
  const reach = span(to, rest) / span(from, restFrom), palm = .62 * length(sub(rest.p[J("middle_01_l")]!, rest.p[J("hand_l")]!));
  const poses = fitted.clip.poses.map(copyPose), count = poses.length;
  const HEAD = J("Head"), HEAD_FROM = F("Head"), up = axisAngle([1, 0, 0], -HEAD_UP[spec.family] * Math.PI / 180);
  // The recorded people often stood looking to one side; these look ahead, and about that.
  const gaze = poses.map((pose) => rotate(qmul(worldOf(to, pose).r[HEAD]!, qinv(rest.r[HEAD]!)), [0, 0, 1])).reduce(add), aside = spec.family === "raid" ? 0 : Math.atan2(gaze[0], gaze[2]);
  for (const pose of poses) {
    if (Math.abs(aside) > .03) {
      // Half of it with the neck.
      const back = axisAngle([0, 1, 0], -aside / 2);
      for (const j of [J("neck_01"), HEAD]) { const now = worldOf(to, pose); pose.r[j] = qunit(qmul(qinv(now.r[to.parent[j]!]!), qmul(back, now.r[j]!))); }
    }
    // A joint turned about an axis of the resting figure, on top of what the clip does.
    const turn = (j: number, by: Q4) => { pose.r[j] = qunit(qmul(pose.r[j]!, qmul(qinv(rest.r[j]!), qmul(by, rest.r[j]!)))); };
    turn(HEAD, up);
    if (spec.chin) {
      // Only as far as the trunk is bent: standing up again, the head comes back.
      const now = worldOf(to, pose), chest = rotate(qmul(now.r[J("spine_03")]!, qinv(rest.r[J("spine_03")]!)), [0, 1, 0]), bent = smooth(.12, .62, 1 - chest[1]);
      for (const j of [J("neck_01"), HEAD]) turn(j, axisAngle([1, 0, 0], -bent * spec.chin / 2 * Math.PI / 180));
    }
    for (const side of ["l", "r"] as const) if (spec.spread?.[side]) {
      const j = J(`upperarm_${side}`), above = worldOf(to, pose).r[to.parent[j]!]!, chest = qmul(worldOf(to, pose).r[J("spine_03")]!, qinv(rest.r[J("spine_03")]!));
      pose.r[j] = qunit(qmul(qmul(qinv(above), qmul(axisAngle(rotate(chest, [0, 0, 1]), (side === "l" ? -1 : 1) * spec.spread[side]! * Math.PI / 180), above)), pose.r[j]!));
    }
  }
  const around = (values: V3[]): V3[] => values.map((_, k) => {
    // A soft average over neighbouring frames, round the seam of a loop, so a hand swerves and does not jump.
    let sum: V3 = [0, 0, 0], total = 0;
    for (let d = -3; d <= 3; d += 1) {
      const at = loop ? ((k + d) % (count - 1) + count - 1) % (count - 1) : Math.max(0, Math.min(count - 1, k + d)), w = 4 - Math.abs(d);
      sum = add(sum, scale(values[at]!, w)); total += w;
    }
    return scale(sum, 1 / total);
  });
  const palmOf = (rig: Rig, rested: { p: V3[]; r: Q4[] }, side: Side, far: number): V3 => scale(unit(rotate(qinv(rested.r[jointIndex(rig, `hand_${side}`)]!), sub(rested.p[jointIndex(rig, `middle_01_${side}`)]!, rested.p[jointIndex(rig, `hand_${side}`)]!))), far);
  /** Move the wrist of `side` in frame `k` by `by`, the hand's own turn kept. */
  const move = (k: number, side: Side, target: V3) => {
    const [upper, lower, hand] = ARMS[side].map(J) as [number, number, number], pose = poses[k]!;
    solveLimb(to, pose, [upper, lower, hand], target, { facing: worldOf(to, pose).r[hand]! });
  };

  for (const side of ["l", "r"] as const) if (spec.shift?.[side]) {
    const hand = J(`hand_${side}`), SHOULDER = J(`upperarm_${side}`), CHEST = J("spine_03");
    poses.forEach((pose, k) => {
      const now = worldOf(to, pose), high = smooth(-.34, -.10, (now.p[hand]![1] - now.p[SHOULDER]![1]) / figure.head), chest = qmul(now.r[CHEST]!, qinv(rest.r[CHEST]!));
      if (high > 0) move(k, side, add(now.p[hand]!, rotate(chest, scale(spec.shift![side]!, high * reach / .79))));
    });
  }

  // A head as wide as the shoulders would sink into the ground under somebody who lies: the neck lifts it.
  const skull = figure.solids[0]!, NECK = J("neck_01");
  for (const pose of poses) {
    const now = worldOf(to, pose), turned = qmul(now.r[HEAD]!, qinv(rest.r[HEAD]!)), middle = add(now.p[HEAD]!, rotate(turned, skull.at)), low = .93 * skull.half[2] + (spec.chin ? .10 * figure.head : 0) - middle[1];
    if (low <= 0) continue;
    const arm = sub(middle, now.p[NECK]!), long = length(arm), high = Math.min(.95 * long, arm[1] + low), flat = Math.hypot(arm[0], arm[2]) || 1, level = Math.sqrt(long * long - high * high) / flat;
    const world = qmul(turnBetween(arm, [arm[0] * level, high, arm[2] * level]), now.r[NECK]!);
    pose.r[NECK] = qunit(qmul(qinv(now.r[to.parent[NECK]!]!), world));
  }

  for (const side of ["l", "r"] as const) {
    if (spec.shaft && side !== spec.shaft) continue;
    const local = palmOf(to, rest, side, palm), localFrom = palmOf(from, restFrom, side, .085), aimed = spec.face?.hands.includes(side) ? spec.face : undefined;
    const shift = poses.map((pose, k): V3 => {
      // Where the recorded palm is about the recorded head, told in that head's own size, is where the toy's belongs about its own.
      const was = worldOf(from, raw.poses[k]!), now = worldOf(to, pose), hand = J(`hand_${side}`), handFrom = F(`hand_${side}`);
      const seen = rotate(qinv(qmul(was.r[HEAD_FROM]!, qinv(restFrom.r[HEAD_FROM]!))), sub(add(was.p[handFrom]!, rotate(was.r[handFrom]!, localFrom)), was.p[HEAD_FROM]!));
      const out = sub(seen, PERSON.over), e = out.map((v, i) => v / PERSON.half[i]!) as V3, far = length(e) || 1, off = (far - 1) * .1;
      const near = 1 - smooth(.05, Math.max(.26, 1.3 * (aimed?.from ?? 0)), off);
      if (near <= 0 || (!aimed && now.p[hand]![1] > now.p[HEAD]![1])) return [0, 0, 0];
      const turned = qmul(now.r[HEAD]!, qinv(rest.r[HEAD]!)), solid = figure.solids[0]!, place = (v: V3) => add(now.p[HEAD]!, rotate(turned, v));
      let wanted = place(add(solid.at, scale(e.map((v, i) => v / far * (solid.half[i]! + Math.max(0, off) * reach)) as V3, 1)));
      if (aimed) {
        const goal = scale(SKULL[aimed.to], figure.head), beside: V3 = aimed.hands.length > 1 && aimed.to === "eyes" ? [(side === "l" ? 1 : -1) * .075 * figure.head, -.010, 0] : [0, 0, 0];
        wanted = lerp(wanted, place(add(goal, add(beside, [0, 0, aimed.off * figure.head]))), 1 - smooth(.03, aimed.from ?? .16, off));
      }
      return scale(sub(wanted, add(now.p[hand]!, rotate(now.r[hand]!, local))), near);
    });
    if (shift.some((v) => length(v) > 1e-4)) around(shift).forEach((by, k) => { if (length(by) > 1e-4) move(k, side, add(worldOf(to, poses[k]!).p[J(`hand_${side}`)]!, by)); });
  }

  // Out of the head and the trunk: the palm and the middle of the forearm.
  const thick = .046 * figure.head;
  for (let pass = 0; pass < 3; pass += 1) for (const side of ["l", "r"] as const) {
    if (spec.shaft && side !== spec.shaft) continue;
    const local = palmOf(to, rest, side, palm);
    const push = poses.map((pose): V3 => {
      const now = worldOf(to, pose), hand = J(`hand_${side}`), wrist = now.p[hand]!, points: [V3, number][] = [[add(wrist, rotate(now.r[hand]!, local)), thick], [lerp(now.p[J(`lowerarm_${side}`)]!, wrist, .62), thick * .8]];
      let most: V3 = [0, 0, 0];
      for (const [index, solid] of figure.solids.entries()) {
        const joint = J(solid.joint), turned = qmul(now.r[joint]!, qinv(rest.r[joint]!));
        for (const [p, r] of points) {
          const at = sub(rotate(qinv(turned), sub(p, now.p[joint]!)), solid.at), half = solid.half.map((v) => v + r) as V3, inside = length(at.map((v, i) => v / half[i]!) as V3);
          if (inside >= 1) continue;
          const straight = inside > 1e-3 ? scale(at, 1 / inside) : [0, 0, half[2]] as V3;
          // A hand leaves the trunk level, not over the shoulder.
          const by = rotate(turned, index ? [straight[0] - at[0], 0, straight[2] - at[2]] : sub(straight, at));
          if (length(by) > length(most)) most = by;
        }
      }
      return most;
    });
    if (!push.some((v) => length(v) > 2e-3)) continue;
    const soft = pass < 2 ? around(push).map((v, k) => (length(v) > length(push[k]!) ? v : lerp(v, push[k]!, .7))) : around(push);
    soft.forEach((by, k) => { if (length(by) > 1e-4) move(k, side, add(worldOf(to, poses[k]!).p[J(`hand_${side}`)]!, by)); });
  }

  if (spec.shaft) {
    // The other fist stays where it was on the shaft, as far along it as this arm is long.
    const lead = spec.shaft, other = lead === "r" ? "l" : "r";
    poses.forEach((pose, k) => {
      const was = worldOf(from, raw.poses[k]!), now = worldOf(to, pose), a = F(`hand_${lead}`), b = F(`hand_${other}`), hand = J(`hand_${lead}`);
      move(k, other, add(now.p[hand]!, rotate(now.r[hand]!, scale(rotate(qinv(was.r[a]!), sub(was.p[b]!, was.p[a]!)), reach))));
      if (spec.align !== undefined) {
        const then = worldOf(to, pose), line = sub(then.p[J(`hand_${other}`)]!, then.p[hand]!), level = unit([line[2], 0, -line[0]]), dipped = rotate(axisAngle(level, spec.align * Math.PI / 180), line);
        const along = rotate(qmul(then.r[hand]!, STAFF_TURN[lead]), [0, 1, 0]), turned = qmul(turnBetween(along, dipped), then.r[hand]!);
        move(k, other, add(then.p[hand]!, dipped));
        pose.r[hand] = qunit(qmul(qinv(then.r[to.parent[hand]!]!), turned));
      }
    });
  }
  for (const pose of poses) for (const side of ["l", "r"] as const) grip(to, rest, pose, side, spec.hands?.[side] ?? "easy");
  if (loop) { const first = poses[0]!, end = poses[count - 1]!; for (let j = 0; j < to.names.length; j += 1) { end.r[j] = nlerp(end.r[j]!, first.r[j]!, 1); if (!travel) end.t[j] = [...first.t[j]!] as V3; } }

  const fingers = to.names.flatMap((name, j) => (/^(middle|thumb)_/.test(name) ? [j] : []));
  let clip: DenseClip = { name: spec.name, rate: fitted.clip.rate * pace * (spec.pace ?? 1), poses, turns: new Set([...fitted.clip.turns, ...fingers]), moves: fitted.clip.moves };
  const speed: [number, number] = [fitted.velocity[0] * pace * (spec.pace ?? 1), fitted.velocity[1] * pace * (spec.pace ?? 1)];
  let feet: FootMeasure | undefined;
  if (stands) {
    const size = fitted.scale, big = sized(to, 1 / size), way: [number, number] = [speed[0] / size, speed[1] / size], options = { loop, travels: travel !== undefined };
    let large = sizedClip(clip, 1 / size), best = measureFeet(big, large, HUMANOID_LEGS, options);
    for (let pass = 0; pass < 4 && best.slide > .003; pass += 1) {
      const held = holdFeet(big, large, HUMANOID_LEGS, { loop, velocity: way, hips: HUMANOID_HIPS }), now = measureFeet(big, held, HUMANOID_LEGS, options);
      if (pass && now.slide >= best.slide) break;
      large = held; best = now;
    }
    clip = sizedClip(large, size);
    feet = { ...best, speed: best.speed * size, slide: best.slide * size, floor: best.floor * size };
  }
  return { spec, clip, loop, ...(feet ? { feet } : {}), velocity: speed, source, size: fitted.scale };
}
